// @ts-nocheck
// Fresh controlled worker, disconnected server and synthetic local history only.
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {prepareWebRelease} from '../scripts/prepare-web-release.mjs';
import {startCoachPreview} from '../scripts/serve-coach-preview.mjs';
import {launchAuditBrowser} from './helpers/browser-launch.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const heavy=['volume-heatmap.js','report-metrics-pure.js','report-panel.js','weekly-summary.js'];
const isHeavy=url=>heavy.includes(new URL(url).pathname.split('/').at(-1));
const tab=(page,key)=>page.locator('#tr-tab-'+key);
const report=(page)=>page.locator('#recordsTideRoot .tr-header [data-rc-action="report"]');
const lens=(page)=>page.locator('[data-rc-training-lens="insights"]');
const room=(page)=>page.getByRole('region',{name:'阶段报告'});
const business=(page)=>page.evaluate(()=>({stamp:window.data.db.lastModified,reports:JSON.stringify(window.data.db.health.reports)}));
const installed=async page=>page.evaluate(async()=>{
    const name=(await caches.keys()).find(n=>n.startsWith('training-assistant-v'));
    const cache=await caches.open(name),v=name.slice('training-assistant-v'.length);
    return Object.fromEntries(await Promise.all(['__release_ready__','health-weight.js','pr-tracker.js','volume-heatmap.js','report-metrics-pure.js','report-panel.js','weekly-summary.js'].map(async n=>[n,!!await cache.match(n+'?v='+v)])));
});
async function seed(page){
    await page.evaluate(async()=>{
        const d=window.data,date=d.logicalDateKey(),yesterday=d.dateKey(new Date(d.dateFromKey(date).getTime()-86400000));
        d.db.health.weights=[{id:'offline-w1',date:yesterday,weight:70.8,updatedAt:Date.now()},{id:'offline-w2',date,weight:70.4,updatedAt:Date.now()}];
        d.db.health.exerciseLogs=[{id:'offline-strength',date,type:'strength',customName:'合成力量记录',weightKg:20,repsPerSet:8,sets:3,minutes:12,updatedAt:Date.now()}];
        d.db.history=[{id:'offline-train',date:date+' 09:30',dayKey:date,type:'strength',duration:600,actions:[],updatedAt:Date.now()}];
        d.db.health.reports=[];
        d.db.cache ||= {};
        d.db.cache.prByAction={'合成力量记录':{action:'合成力量记录',oneRm:25.3,maxWeight:20,maxReps:8,history:[{date,weightKg:20,repsPerSet:8}]}};
        d.save({render:false,sync:false}); await d.flush();
    });
}
test('Records lazy local insight/report modules retry safely and first-ever offline Records opens',{timeout:120000},async()=>{
    const stage=await mkdtemp(path.join(root,'.tmp-records-offline-'));
    let preview,browser,online,cold;
    try{
        await prepareWebRelease(root,path.join(stage,'release'));
        preview=await startCoachPreview(path.join(stage,'release'));
        ({browser}=await launchAuditBrowser(chromium));
        online=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
        const onlineErrors=[],external=[],requests=[];
        await online.route(url=>url.origin!==preview.origin,r=>{if(['xhr','fetch'].includes(r.request().resourceType()))external.push(r.request().url());return r.abort();});
        await online.addInitScript(origin=>{if(location.origin===origin&&!localStorage.getItem('storageVersion'))localStorage.setItem('storageVersion','4');},preview.origin);
        const live=await online.newPage(); live.on('pageerror',e=>onlineErrors.push(e.message));live.on('request',r=>{if(isHeavy(r.url()))requests.push(new URL(r.url()).pathname);});
        let volumeFailed=false;
        await online.route('**/volume-heatmap.js?*',r=>{if(!volumeFailed){volumeFailed=true;return r.abort();}return r.continue();});
        live.setDefaultTimeout(14000);
        await live.goto(preview.url('records'));
        await live.locator('#records[data-tide-records-ready="true"]').waitFor();
        await seed(live);
        const onlineBefore=await business(live);
        assert.deepEqual(requests,[]);
        await tab(live,'training').click();
        await lens(live).click();
        await live.getByText('暂时无法载入训练量，记录未改动。').waitFor();
        assert.equal(await live.locator('.tr-volume-map').count(),0);
        await live.getByRole('button',{name:'重试',exact:true}).click();
        await live.locator('.tr-volume-map').waitFor();
        assert.equal(await live.locator('.tr-volume-map button').count(),182);
        assert.match(await live.locator('.tr-pr-row').innerText(),/合成力量记录/);
        let failedCss=false,failedReport=false,resolveReportAbort;
        const reportAbort=new Promise(resolve=>{resolveReportAbort=resolve;});
        await online.route(url=>url.pathname.endsWith('/66-tide-report.css'),r=>{
            if(!failedCss){failedCss=true;return r.abort();}return r.continue();
        });
        await online.route(url=>url.pathname.endsWith('/report-panel.js'),r=>{
            if(!failedReport){failedReport=true;resolveReportAbort();return r.abort();}return r.continue();
        });
        await report(live).click();
        await Promise.all([live.getByText('记录入口暂时打不开，稍后可重试。').waitFor(),reportAbort]);
        assert(failedCss&&failedReport);assert.equal(await room(live).count(),0);
        // Delay only report runtime promise on retry: actual navigation must invalidate its UI.
        await live.evaluate(()=>{
            const load=window.loadAppScript;
            window.__recordReportGate={original:load};
            window.loadAppScript=function(name,...args){
                if(name==='report-panel')return new Promise(resolve=>window.__recordReportGate.release=()=>resolve(load.call(this,name,...args).then(()=>{window.__recordReportGate.finished=true;})));
                return load.call(this,name,...args);
            };
        });
        await report(live).click();
        await live.waitForFunction(()=>typeof window.__recordReportGate.release==='function');
        await tab(live,'overview').click();
        await live.evaluate(()=>window.__recordReportGate.release());
        await live.waitForFunction(()=>window.__recordReportGate.finished&&!!window.dataReport);
        assert.equal(await room(live).count(),0);
        // Second explicit report opens normally; exactly one actual module request.
        await live.evaluate(()=>{
            window.loadAppScript=window.__recordReportGate.original;
        });
        await report(live).click();await room(live).waitFor();
        assert.deepEqual(await business(live),onlineBefore,'insights and report opening must not write business data');
        await room(live).getByRole('button',{name:'生成离线复盘',exact:true}).click();
        await room(live).locator('.tr-report-current').waitFor();
        assert.match(await room(live).innerText(),/离线规则/);
        assert(!requests.some(url=>url.includes('weekly-summary')));
        assert.equal(requests.filter(url=>url.endsWith('/report-panel.js')).length,2,'one aborted attempt and one accepted retry');
        assert.deepEqual(onlineErrors,[]);assert.deepEqual(external,[]);
        console.log('ONLINE Records overview no optional downloads, insight retry, delayed report route guard and actual offline-rule report PASS',requests);
        await online.close();online=null;
        // Install SW only on Today; Records has never been visited in this profile.
        cold=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow'});
        await cold.route(url=>url.origin!==preview.origin,r=>{if(['xhr','fetch'].includes(r.request().resourceType()))external.push(r.request().url());return r.abort();});
        await cold.addInitScript(origin=>{if(location.origin===origin&&!localStorage.getItem('storageVersion'))localStorage.setItem('storageVersion','4');},preview.origin);
        const today=await cold.newPage(),todayRequests=[];
        today.on('request',r=>{if(isHeavy(r.url()))todayRequests.push(r.url());});
        await today.goto(preview.url('today'));
        await today.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb'&&navigator.serviceWorker.controller,undefined,{timeout:30000});
        assert.deepEqual(todayRequests,[]);
        assert.deepEqual(await installed(today),{'__release_ready__':true,'health-weight.js':true,'pr-tracker.js':true,'volume-heatmap.js':true,'report-metrics-pure.js':true,'report-panel.js':true,'weekly-summary.js':false});
        await seed(today);
        await today.close();preview.disconnect();await cold.setOffline(true);
        const offline=await cold.newPage(),coldErrors=[],coldRequests=[];
        offline.on('pageerror',e=>coldErrors.push(e.message));offline.on('request',r=>{if(isHeavy(r.url()))coldRequests.push(new URL(r.url()).pathname);});
        offline.setDefaultTimeout(18000);
        await offline.goto(preview.url('records'));
        await offline.locator('#records[data-tide-records-ready="true"]').waitFor();
        const coldBefore=await business(offline);
        assert.deepEqual(coldRequests,[]);
        assert.match(await offline.locator('.tr-hero').innerText(),/70.40? kg|70.4/);
        await tab(offline,'weight').click();
        await offline.locator('.tr-weight-figure').waitFor();
        assert.match(await offline.locator('.tr-hero').innerText(),/70.40/);
        assert.deepEqual(coldRequests,[]);
        await tab(offline,'training').click();await lens(offline).click();
        await offline.locator('.tr-volume-map').waitFor();
        assert.equal(await offline.locator('.tr-volume-map button').count(),182);
        assert.match(await offline.locator('.tr-pr-row').innerText(),/合成力量记录/);
        assert.deepEqual(coldRequests,['/volume-heatmap.js']);
        await report(offline).click();await room(offline).waitFor();
        assert.deepEqual(await business(offline),coldBefore,'offline overview/weight/insights/report opening is read-only');
        await room(offline).getByRole('button',{name:'生成离线复盘',exact:true}).click();
        await room(offline).locator('.tr-report-current').waitFor();
        assert.match(await room(offline).innerText(),/离线规则/);
        const durable=await offline.evaluate(async()=>{await window.data.flush();const stored=await window.storageIdb.get(window.data.DB_KEY);return stored.health.reports.some(r=>!r.deleted&&r.versions?.some(v=>v.ai?.model==='offline'));});
        assert.equal(durable,true);
        assert.equal(await offline.evaluate(()=>navigator.onLine),false);
        assert.equal(coldRequests.filter(url=>url.endsWith('/report-metrics-pure.js')).length,1);
        assert.equal(coldRequests.filter(url=>url.endsWith('/report-panel.js')).length,1);
        assert(!coldRequests.some(url=>url.includes('weekly-summary')));
        assert.deepEqual(coldErrors,[]);assert.deepEqual(external,[]);
        console.log('FIRST cold offline Records overview/weight/insights/report with durable receipt PASS',coldRequests);
    }finally{await cold?.close();await online?.close();await browser?.close();await preview?.close();await rm(stage,{recursive:true,force:true});}
});
