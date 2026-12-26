// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));

test('actual cold offline drain helper: no clean request, one business ACK, sync:false suppression and native abort retry', {timeout:90000},async()=>{
    const temp=await mkdtemp(path.join(root,'.tmp-sync-intent-'));
    let browser,preview,context;
    const errors=[],offOrigin=[];
    try {
        const release=path.join(temp,'release');
        await prepareWebRelease(root,release);preview=await startCoachPreview(release);
        ({browser}=await launchAuditBrowser(chromium));
        context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow'});
        await context.route(url=>url.origin!==preview.origin,r=>{offOrigin.push(r.request().url());return r.abort();});
        const seed=await context.newPage();seed.on('pageerror',e=>errors.push(e.message));seed.on('dialog',d=>d.accept());
        await seed.goto(preview.url('today'));
        await seed.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb');
        await seed.evaluate(async()=>{
            const d=window.data;
            d.db.health.weights.push({id:'synthetic-before',kg:70,updatedAt:Date.now()});
            d.save({sync:false,render:false});await d.flush({sync:false});
            await navigator.serviceWorker.ready;
        });
        await seed.waitForFunction(()=>!!navigator.serviceWorker.controller);
        await seed.close();await context.setOffline(true);
        const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
        await page.goto(preview.url('today'));
        await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb');
        const result=await page.evaluate(async()=>{
            const d=window.data, requests=()=>performance.getEntriesByType('resource').filter(e=>e.name.includes('storage/persist-drain.js')).length;
            const before=requests();
            await d.flush({sync:false});
            const afterNoop=requests();
            d.cfg={...d.cfg,mode:'webdav',solSyncSpace:'isolated-v2',dav:{url:'https://synthetic.invalid',path:'fixture',user:'fixture'}};
            const armed=[];
            window.sync={scheduleAutoPush(opts){armed.push(opts.intent.seq);}};
            d.db.health.weights.push({id:'synthetic-business',kg:71,updatedAt:Date.now()});
            d.save({render:false});
            const a=d.flush(),b=d.flush({sync:false});
            await Promise.all([a,b]);
            const suppressed=armed.length, first=window.dataSyncDebt.get(d);
            const original=IDBObjectStore.prototype.put;
            let aborts=0,fail=true;
            IDBObjectStore.prototype.put=function(value,key,...rest){
                if(fail&&this.name==='kv'&&key===d.DB_KEY&&value?.health?.weights?.some(row=>row.id==='synthetic-abort')){
                    aborts++;this.transaction.abort();throw new DOMException('fixture native abort','QuotaExceededError');
                }
                return original.call(this,value,key,...rest);
            };
            d.db.health.weights.push({id:'synthetic-abort',kg:72,updatedAt:Date.now()});
            d.save({render:false});
            const failed=await Promise.allSettled([d.flush(),d.flush()]);
            const old=await window.storageIdb.get(d.DB_KEY);
            const afterFail={armed:armed.length,dirty:d._dbDirty,aborts,oldHad:old.health.weights.some(row=>row.id==='synthetic-abort'),rejected:failed.every(x=>x.status==='rejected')};
            fail=false;await d.flush();
            IDBObjectStore.prototype.put=original;
            const saved=await window.storageIdb.get(d.DB_KEY);
            return{before,afterNoop,afterWrite:requests(),suppressed,first:!!first,afterFail,armed:armed.length,rows:saved.health.weights.map(x=>x.id),dirty:d._dbDirty};
        });
        assert.equal(result.afterNoop,result.before);
        assert.ok(result.afterWrite>result.before,'cold lazy drain served offline');
        assert.equal(result.suppressed,0);assert.equal(result.first,true);
        assert.deepEqual(result.afterFail,{armed:0,dirty:true,aborts:1,oldHad:false,rejected:true});
        assert.equal(result.armed,1);
        for(const id of ['synthetic-before','synthetic-business','synthetic-abort'])assert.ok(result.rows.includes(id),id);
        assert.equal(result.dirty,false);assert.deepEqual(errors,[]);assert.deepEqual(offOrigin,[]);
    }finally{await context?.close();await browser?.close();await preview?.close();await rm(temp,{recursive:true,force:true});}
});

test('actual delayed cold hydration reserves one pending action, cancels stale route and loads waiter only on demand', {timeout:90000},async()=>{
    const temp=await mkdtemp(path.join(root,'.tmp-ready-waiter-'));
    let browser,preview,context,releaseGate;
    try{
        const release=path.join(temp,'release');
        await prepareWebRelease(root,release);preview=await startCoachPreview(release);
        ({browser}=await launchAuditBrowser(chromium));
        context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
        await context.route(url=>url.origin!==preview.origin,r=>r.abort());
        // Establish a stamped real authority so the next cold boot must load
        // the native revision manager before it can mark ready.
        const seed=await context.newPage();
        await seed.goto(preview.url('today'));
        await seed.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb');
        await seed.evaluate(async()=>{const d=window.data;d.save({render:false,sync:false});await d.flush({sync:false});});
        await seed.close();
        const gate=new Promise(resolve=>releaseGate=resolve);
        let enter;
        const entered=new Promise(resolve=>enter=resolve);
        await context.route('**/storage/working-revision.js*',async route=>{enter();await gate;await route.continue();});
        const page=await context.newPage(),errors=[];
        page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
        await page.goto(preview.url('today'),{waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>window.data?._readyState==='pending'&&typeof window.data.whenReady==='function');
        // Hold actual native boot dependency until pending actions reserve their keys.
        const first=await page.evaluate(()=>{
            const d=window.data;window.__readyRuns=0;window.__cancelRuns=0;
            const before=performance.getEntriesByType('resource').filter(e=>e.name.includes('storage/ready-waiter.js')).length;
            const action=()=>++window.__readyRuns;
            window.__readyResult=Promise.all([
                d.whenReady(action,{busyKey:'fixture-ready',requireRoute:false}),
                d.whenReady(action,{busyKey:'fixture-ready',requireRoute:false}),
                d.whenReady(()=>++window.__cancelRuns,{busyKey:'fixture-cancel',routeAtClick:'not-the-current-page'})
            ]);
            return {before,ready:!!d._readyWaiters['fixture-ready'],cancel:!!d._readyWaiters['fixture-cancel'],runs:window.__readyRuns};
        });
        assert.equal(first.before,0);assert.equal(first.ready,true);assert.equal(first.cancel,true);assert.equal(first.runs,0);
        await Promise.race([entered,new Promise((_,reject)=>setTimeout(()=>reject(Error('actual cold storage revision import not reached')),10000))]);
        assert.deepEqual(await page.evaluate(()=>({state:window.data._readyState,loaded:typeof window.dataReadyWaiter==='function'})),{state:'pending',loaded:false});
        releaseGate();
        await page.waitForFunction(()=>window.data._readyState==='ready');
        const after=await page.evaluate(async()=>({results:await window.__readyResult,runs:window.__readyRuns,cancelRuns:window.__cancelRuns,waiters:Object.keys(window.data._readyWaiters).filter(k=>k.startsWith('fixture-')),loads:performance.getEntriesByType('resource').filter(e=>e.name.includes('storage/ready-waiter.js')).length}));
        assert.equal(after.results[0],1);assert.equal(after.results[1],1);assert.equal(after.results[2],undefined);
        assert.equal(after.runs,1);assert.equal(after.cancelRuns,0);assert.deepEqual(after.waiters,[]);assert.equal(after.loads,1);
        assert.deepEqual(errors,[]);
    }finally{releaseGate?.();await context?.close();await browser?.close();await preview?.close();await rm(temp,{recursive:true,force:true});}
});
