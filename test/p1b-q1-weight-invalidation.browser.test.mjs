// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:18068';
const types = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'};
const hero = page => page.locator('#recordsTideRoot .tr-hero .tr-metric strong');
const point = (page, label) => page.locator('#recordsTideRoot [data-rc-weight-point][aria-label="'+label+'"]');
const pause = ms => new Promise(r=>setTimeout(r,ms));
async function quiescent(page) {
    const until=Date.now()+20000;
    while(Date.now()<until) {
        if(await page.evaluate(()=>window.data?._readyState==='ready'&&!window.data._dbDirty&&!window.data._persisting&&!window.data._pendingPersistPromise)) return;
        await pause(50);
    }
    throw Error('native storage did not quiesce');
}
async function ready(page) {
    await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.rehabV7?.lifecycle?.activeId==='records'&&document.querySelector('#records')?.dataset.tideRecordsReady==='true');
}
async function view(page, key) {
    await page.locator('[data-rc-view="'+key+'"]').click();
    await page.waitForFunction(k=>document.querySelector('[data-rc-view="'+k+'"]')?.getAttribute('aria-selected')==='true'&&document.querySelector('#tr-panel')?.getAttribute('aria-busy')!=='true',key);
}
async function metric(page,n) {
    await page.waitForFunction(expected=>document.querySelector('#recordsTideRoot .tr-hero .tr-metric strong')?.textContent===expected,n.toFixed(2));
    assert.equal(await hero(page).innerText(),n.toFixed(2));
}

test('Q1 actual Records projection invalidates on same-length row edit, day cutoff, route and native restore generation', {timeout:100000}, async () => {
    const {browser}=await launchAuditBrowser(chromium);
    const ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Shanghai',locale:'zh-CN',serviceWorkers:'block'});
    const external=[], errors=[];
    try {
        await ctx.route('**/*',async route=>{
            const req=route.request(),u=new URL(req.url());
            if(u.origin!==origin||req.method()!=='GET'){external.push(req.method()+' '+u.origin);return route.abort();}
            if(u.pathname==='/__seed')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Q1 synthetic seed</title>'});
            const file=path.resolve(root,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));
            if(!file.startsWith(root))return route.abort();
            try{if(!(await stat(file)).isFile())throw Error('missing');return route.fulfill({path:file,contentType:types[path.extname(file)]||'application/octet-stream'});}
            catch{return route.fulfill({status:404,body:'not found'});}
        });
        const page=await ctx.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
        await page.clock.setFixedTime(new Date('2026-12-26T03:59:00+08:00'));
        await page.goto(origin+'/__seed');
        await page.evaluate(async()=>{
            localStorage.setItem('storageVersion','4');
            const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('rehab_pro_storage',4);r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('kv');const h=d.createObjectStore('history',{keyPath:'id'});h.createIndex('byUpdatedAt','updatedAt');h.createIndex('byDateKey','dayKey');const a=d.createObjectStore('ai_messages',{keyPath:'id'});a.createIndex('byUpdatedAt','updatedAt');a.createIndex('byRole','role');};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
            const tx=db.transaction(['kv','history','ai_messages'],'readwrite'),done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error);});
            tx.objectStore('kv').put({schemaVersion:3,lastModified:7,deviceId:'q1-synthetic',actions:[],routines:[],dailyPlans:[],health:{
                height:175,dietGoal:{goalType:'loss',targetWeight:68,dailyCal:2100},
                weights:[{id:'sep',date:'2026-09-01',weight:90,updatedAt:1},{id:'oct',date:'2026-10-31',weight:85,updatedAt:1},
                    {id:'nov1',date:'2026-11-01',weight:84,updatedAt:1},{id:'nov24',date:'2026-11-24',weight:80,updatedAt:1},{id:'nov30',date:'2026-11-30',weight:78,updatedAt:1,source:'heytap-health'},
                    {id:'older',date:'2026-12-24',weight:74,updatedAt:1},{id:'previous',date:'2026-12-25',weight:72,updatedAt:2},{id:'new',date:'2026-12-26',weight:70,updatedAt:3}],
                foodLogs:[{id:'food',date:'2026-12-25',name:'Q1独立饮食',meal:'lunch',cal:321,updatedAt:3}],exerciseLogs:[],aiAdviceChat:[]}
            },'rehab_pro_universal_db');
            tx.objectStore('kv').put({mode:'none',s3:{},dav:{}},'rehab_pro_universal_cfg');
            tx.objectStore('history').put({id:'old-history',date:'2026-12-25',dayKey:'2026-12-25',duration:300,updatedAt:4});
            tx.objectStore('ai_messages').put({id:'old-chat',role:'user',content:'Q1冷历史',updatedAt:4});
            await done;db.close();
        });
        await page.goto(origin+'/#/records');await ready(page);await quiescent(page);
        await view(page,'weight');await metric(page,72);
        const before=await page.evaluate(async()=>{
            const d=window.data,idb=window.storageIdb;
            const {captureLocalRestoreFence}=await import('/storage/local-restore-generation.js');
            const f=await captureLocalRestoreFence(idb,d.DB_KEY,d.CFG_KEY);
            return JSON.stringify({metadata:f.metadata,history:f.history,advice:f.advice,revision:f.workingRevision,cfg:f.cfg});
        });
        await page.evaluate(()=>{
            const d=window.data;
            window.__q1NoWrites=0;
            const save=d.save;d.save=function(...args){window.__q1NoWrites++;return save.apply(this,args);};
            d.db.health.weights.find(w=>w.id==='previous').weight=71;
            d.renderHistory();
        });
        await metric(page,71);assert.equal(await point(page,'2026-12-25 71.00 kg').count(),1);
        await page.clock.setFixedTime(new Date('2026-12-26T04:01:00+08:00'));
        await page.evaluate(()=>window.data.renderHistory());await metric(page,70);
        await view(page,'overview');await view(page,'diet');
        assert.match(await page.locator('#recordsTideRoot').innerText(),/饮食/);
        await view(page,'weight');await metric(page,70);
        // Real DOM interactions: arbitrary historical end + exact inclusive duration,
        // explicit date pair, no samples, no auto-snap, and existing preset reset.
        const custom=page.locator('[data-rc-weight-custom]');
        const field=key=>page.locator('[data-rc-weight-date="'+key+'"]');
        const form=page.locator('[data-rc-weight-interval]');
        const summary=page.locator('.tr-weight-interval-summary');
        const count=page.locator('.tr-weight-figure [data-rc-weight-point]');
        const apply=async()=>{await form.getByRole('button',{name:'查看趋势'}).click();await form.waitFor({state:'hidden'});};
        for(const [days,start,total,delta] of [[7,'2026-11-24',2,'-2.00 kg'],[30,'2026-11-01',3,'-6.00 kg'],[90,'2026-09-02',4,'-7.00 kg'],[11,'2026-11-20',2,'-2.00 kg']]) {
            await custom.click();
            await field('end').fill('2026-11-30');
            await field('days').fill(String(days));
            assert.equal(await field('start').inputValue(),start);
            await apply();
            assert.match(await summary.innerText(),new RegExp(start+' 至 2026-11-30 · '+days+' 天'));
            assert.equal(await count.count(),total);
            assert.match(await page.locator('.tr-weight-stage').innerText(),new RegExp(delta));
            assert.equal(await point(page,'2026-12-26 70.00 kg').count(),0);
        }
        await custom.click();
        for(const width of [280,390,820]){
            await page.setViewportSize({width,height:844});
            const layout=await form.evaluate(el=>{
                const box=el.getBoundingClientRect();
                return [...el.querySelectorAll('input,button')].every(v=>{const r=v.getBoundingClientRect();return r.left>=box.left-1&&r.right<=box.right+1&&r.width>0;});
            });
            assert.equal(layout,true,'custom date controls fit '+width+'px');
        }
        await page.setViewportSize({width:390,height:844});
        if(process.env.REHAB_WEIGHT_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.REHAB_WEIGHT_SCREENSHOT_DIR,'weight-interval-editor.png')});
        await field('start').fill('2026-11-25');await field('end').fill('2026-11-01');
        await form.getByRole('button',{name:'查看趋势'}).click();
        assert.match(await form.locator('[role="status"]').innerText(),/有效起止日期/);
        assert.equal(await summary.innerText(),'2026-11-20 至 2026-11-30 · 11 天');
        await field('start').fill('2025-01-01');await field('end').fill('2025-01-07');await apply();
        assert.equal(await count.count(),0);
        assert.match(await page.locator('.tr-weight-figure').innerText(),/该时间范围暂无测量记录/);
        assert.equal(await summary.innerText(),'2025-01-01 至 2025-01-07 · 7 天');
        await custom.click();await field('start').fill('2026-11-24');await field('end').fill('2026-11-24');await apply();
        assert.equal(await count.count(),1);
        assert.match(await page.locator('.tr-weight-stage').innerText(),/样本不足/);
        await custom.click();await field('end').fill('2026-11-30');await field('days').fill('30');await apply();
        if(process.env.REHAB_WEIGHT_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.REHAB_WEIGHT_SCREENSHOT_DIR,'weight-interval-applied.png')});
        assert.match(await page.locator('.tr-weight-readout').innerText(),/欢太健康/);
        // The v555 bridge refreshes an active historical chart without changing its selected dates.
        await page.evaluate(()=>{
            const d=window.data;
            d.db.health.weights.push({id:'sync-probe',date:'2026-11-28',weight:79,source:'zepp-life',updatedAt:10});
            window.dispatchEvent(new CustomEvent('rehab:health-bridge-updated'));
        });
        await page.waitForFunction(()=>document.querySelectorAll('.tr-weight-figure [data-rc-weight-point]').length===4);
        assert.equal(await summary.innerText(),'2026-11-01 至 2026-11-30 · 30 天');
        await page.evaluate(()=>{
            const d=window.data;
            d.db.health.weights=d.db.health.weights.filter(r=>r.id!=='sync-probe');
            window.dispatchEvent(new CustomEvent('rehab:health-imported'));
        });
        await page.waitForFunction(()=>document.querySelectorAll('.tr-weight-figure [data-rc-weight-point]').length===3);

        await page.locator('[data-rc-weight-granularity="month"]').click();
        await page.waitForFunction(()=>document.querySelector('[data-rc-weight-granularity="month"]')?.getAttribute('aria-pressed')==='true');
        assert.match(await page.locator('.tr-weight-stage').innerText(),/-6.00 kg/);
        await page.locator('[data-rc-weight-range="month"]').click();
        await summary.waitFor({state:'hidden'});
        assert.equal(await custom.getAttribute('aria-pressed'),'false');
        await metric(page,70);
        await page.evaluate(()=>window.theme.setMode('dark'));
        await custom.click();
        await form.waitFor({state:'visible'});
        assert.equal(await field('end').evaluate(el=>getComputedStyle(el).color!==getComputedStyle(el).backgroundColor),true);
        if(process.env.REHAB_WEIGHT_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.REHAB_WEIGHT_SCREENSHOT_DIR,'weight-interval-dark.png')});
        await custom.click();
        await form.waitFor({state:'hidden'});
        await page.evaluate(()=>window.theme.setMode('light'));
        const old=await page.evaluate(async()=>{
            const d=window.data,idb=window.storageIdb,{captureLocalRestoreFence}=await import('/storage/local-restore-generation.js');
            const f=await captureLocalRestoreFence(idb,d.DB_KEY,d.CFG_KEY);
            return {stored:JSON.stringify({metadata:f.metadata,history:f.history,advice:f.advice,revision:f.workingRevision,cfg:f.cfg}),writes:window.__q1NoWrites};
        });
        assert.equal(old.stored,before,'rendering/working edit did not acknowledge or mutate durable native data');
        assert.equal(old.writes,0);
        const publication=await page.evaluate(async()=>{
            const d=window.data,idb=window.storageIdb,{captureLocalRestoreFence,publishLocalRestore}=await import('/storage/local-restore-generation.js');
            const fence=await captureLocalRestoreFence(idb,d.DB_KEY,d.CFG_KEY),snapshot=structuredClone(fence.metadata);
            snapshot.history=fence.history;snapshot.health.aiAdviceChat=fence.advice;
            snapshot.health.weights=[{id:'restore-older',date:'2026-12-24',weight:66,updatedAt:1},{id:'restore-mid',date:'2026-12-25',weight:64,updatedAt:2},{id:'restore-new',date:'2026-12-26',weight:63,updatedAt:3}];
            return publishLocalRestore(idb,{dbKey:d.DB_KEY,cfgKey:d.CFG_KEY,cfg:fence.cfg,fence,snapshot});
        });
        assert.equal(publication.ok,true);
        await page.reload();await ready(page);await quiescent(page);
        assert.equal(await page.evaluate(()=>window.storageIdb.isLocalRestoreGeneration),true);
        await view(page,'weight');await metric(page,63);
        assert.equal(await point(page,'2026-12-26 63.00 kg').count(),1);
        assert.equal(await point(page,'2026-12-26 70.00 kg').count(),0);
        const durable=await page.evaluate(async()=>{
            const d=window.data,{captureLocalRestoreFence}=await import('/storage/local-restore-generation.js');
            const f=await captureLocalRestoreFence(window.storageIdb,d.DB_KEY,d.CFG_KEY);
            return {ids:f.metadata.health.weights.map(w=>w.id),history:f.history.map(r=>r.id),chat:f.advice.map(r=>r.id)};
        });
        assert.deepEqual(durable,{ids:['restore-older','restore-mid','restore-new'],history:['old-history'],chat:['old-chat']});
        assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    } finally {await ctx.close();await browser.close();}
});
