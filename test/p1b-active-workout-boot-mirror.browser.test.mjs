// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp,rm,stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function idle(page) {
    const until=Date.now()+15000;
    while(Date.now()<until){
        if(await page.evaluate(()=>window.data?._readyState==='ready'&&!window.data._dbDirty&&!window.data._persisting&&!window.data._pendingPersistPromise)) return;
        await pause(50);
    }throw Error('native persistence not quiescent');
}
async function contextFor(browser, origin, release, secure){
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),external=[];
    await context.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin!==origin){if(['fetch','xhr'].includes(route.request().resourceType()))external.push(url.origin);return route.abort();}
        if(secure)return route.continue();
        const file=path.resolve(release,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
        if(!file.startsWith(release+path.sep))return route.abort();
        try{if(!(await stat(file)).isFile())throw Error('missing');return route.fulfill({path:file,contentType:mime[path.extname(file)]||'application/octet-stream'});}
        catch{return route.fulfill({status:404,body:'missing'});}
    });
    await context.addInitScript(()=>{
        if(!localStorage.getItem('storageVersion'))localStorage.setItem('storageVersion','4');
        Object.defineProperty(window,'speechSynthesis',{configurable:true,value:undefined});
        Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:undefined});
        const put=IDBObjectStore.prototype.put;
        window.__bootWrites=[];
        IDBObjectStore.prototype.put=function(value,key){
            if(this.name==='kv'&&(String(key).endsWith(':working-revision-v1')||key==='rehab_pro_universal_db'))window.__bootWrites.push(String(key));
            return put.call(this,value,key);
        };
    });
    return {context,external};
}
async function pageFor(context,origin,route='workout'){
    const page=await context.newPage(),errors=[],dialogs=[],loads=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>{dialogs.push(d.message());void d.dismiss();});
    page.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/storage/boot-main-mirror.js'))loads.push(r.url());});
    page.setDefaultTimeout(15000);
    await page.goto(origin+'/index.html#/'+route,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(id=>window.data?._readyState==='ready'&&window.data._storageMode==='idb'&&window.rehabV7?.lifecycle?.activeId===id,route);
    return {page,errors,dialogs,loads};
}
async function aiReady(p){
    // In Today actual idle preloading may not request AI on slow devices. The
    // subsequent actual Records navigation exercises that same lazy boot path.
    const pHas=await p.evaluate(()=>!!window.data._aiRuntimeReady);
    if(!pHas&&await p.evaluate(()=>window.rehabV7.lifecycle.activeId==='today')){
        await p.locator('.nav-item[data-v7-page="records"]').click();
        await p.waitForFunction(()=>window.rehabV7.lifecycle.activeId==='records');
    }
    await p.waitForFunction(()=>window.data._aiRuntimeReady===true);
}
async function proof(p){
    return p.evaluate(async()=>{
        const d=window.data,db=await window.storageIdb.open(),key=d.DB_KEY,tx=db.transaction(['kv','history','ai_messages'],'readonly');
        const root=tx.objectStore('kv').get(key),rev=tx.objectStore('kv').get(key+':working-revision-v1'),history=tx.objectStore('history').getAll(),advice=tx.objectStore('ai_messages').getAll();
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error);});
        return {root:root.result,revision:rev.result,history:history.result,advice:advice.result};
    });
}
async function seed(page,manual=false){
    await page.evaluate(async manual=>{
        const dose=window.trainingDosePure,d=window.data;
        const item=dose.createWorkoutItem({itemId:'boot-a',name:'合成训练',category:'training',phase:'main',sourceRef:{kind:'personal',actionId:'boot-a'},
            dose:dose.createDoseV2({mode:manual?'manual-reps':'timed-set',sets:[dose.createSetSpec({setId:'boot-s',common:manual?{reps:1}:{setDurationSec:120}})],restAfterItemSec:0})});
        d.db.workoutDrafts=[dose.createWorkoutDraft({id:'draft-free',context:{kind:'free'},items:[item]})];
        // Deliberately the existing writer shape, missing boot-added action
        // metadata; do not normalize it away before the foreign-open test.
        d.db.actions=[dose.projectDoseV2ToLegacyFields(item.dose,{id:item.itemId,name:item.name,nature:item.category,category:item.category,libOnly:false,doseV2:item.dose,updatedAt:Date.now()})];
        d.db.history=[{id:'boot-old-history',date:'2026-06-01',dayKey:'2026-06-01',duration:75,deleted:false,updatedAt:1}];
        d.save({render:false,sync:false});await d.flush({sync:false});
        d.render('workout');window.trainingUi.renderWorkbench();
    },manual);
}
async function start(page){
    await page.locator('#workout #playBtn').click();
    await page.waitForFunction(()=>window.trainingRuntime.getSession()?.runId&&window.workout.isPlaying&&window.workoutTabLock.hasOwnership());
    return page.evaluate(()=>window.trainingRuntime.getSession().runId);
}
async function noForeignWrite(page,expected,other){
    await aiReady(other.page);
    await other.page.waitForFunction(()=>window.data._bootHadRoot===true);
    await idle(other.page);
    // Actual debounce opportunity, then explicit native read; no forced flush.
    await other.page.waitForTimeout(500);
    const info=await other.page.evaluate(()=>({dirty:window.data._dbDirty,bootDirty:window.data._bootDirty,owned:!!window.workoutTabLock?.hasOwnership?.(),playing:!!window.workout?.isPlaying,writes:window.__bootWrites}));
    assert.equal(info.bootDirty,true,'the old/default root really needs normalization');
    assert.equal(info.dirty,false);assert.equal(info.owned,false);assert.equal(info.playing,false);assert.deepEqual(info.writes,[]);
    assert.ok(other.loads.length,'changed init actually loads the lazy owner');
    assert.deepEqual(await proof(other.page),expected);
    assert.deepEqual(other.dialogs,[]);assert.deepEqual(other.errors,[]);
    const route=await other.page.evaluate(()=>window.rehabV7.lifecycle.activeId);
    await other.page.close();
    assert.deepEqual(await proof(page),expected,'pagehide did not schedule a fallback save');
    console.log('FOREIGN NO ROOT WRITE',route);
}
async function finishManual(page,run){
    await page.bringToFront();
    await page.locator('[data-testid="training-runtime-confirm-step"]').click({noWaitAfter:true});
    await page.waitForFunction(()=>!window.workout.isPlaying&&!window.workoutState.readPendingSettlement()&&!window.data._dbDirty,null,{timeout:15000});
    const receipt=await proof(page);
    assert.equal(receipt.history.filter(r=>r.finalizeId===run).length,1);
    assert.ok(receipt.history.some(r=>r.id==='boot-old-history'&&!r.deleted));
    const owner=await page.evaluate(()=>({journal:window.workoutState.readJournal(),owned:window.workoutTabLock.hasOwnership()}));
    assert.equal(owner.journal,null);assert.equal(owner.owned,false);
}
test('actual foreign startup does not advance authoritative root; Web Locks and HTTP IDB owner each durably settle one receipt', {timeout:180000},async()=>{
    const stage=await mkdtemp(path.join(root,'.tmp-active-boot-'));let preview,browser;
    try{
        const release=path.join(stage,'release');await prepareWebRelease(root,release);preview=await startCoachPreview(release);
        ({browser}=await launchAuditBrowser(chromium));
        for(const secure of [true,false]){
            const origin=secure?preview.origin:'http://rehab-active-boot.test';
            const {context,external}=await contextFor(browser,origin,release,secure);
            try{
                let owner=await pageFor(context,origin);await owner.page.evaluate(()=>window.data.flush({sync:false}));await idle(owner.page);
                // Ensure the regular current-format root is canonical before
                // proving no optional helper request on a clean startup.
                await owner.page.close();owner=await pageFor(context,origin);await owner.page.evaluate(()=>window.data.flush({sync:false}));await idle(owner.page);
                const clean=await pageFor(context,origin);await aiReady(clean.page);await idle(clean.page);
                console.log('CLEAN BOOT',secure,clean.loads);
                assert.deepEqual(clean.loads,[],'clean canonical boot must not fetch mirror helper');await clean.page.close();
                const page=owner.page;
                assert.equal(await page.evaluate(()=>!!navigator.locks),secure,'actual browser lock backend');
                await seed(page,true);const run=await start(page);
                await page.locator('[data-testid="training-runtime-confirm-step"]').waitFor();
                const before=await proof(page);assert.ok(before.revision);
                // Positive-running foreign first boot, then paused-owner route
                // exercise. Old/default root stays byte-exact until explicit ACK.
                await noForeignWrite(page,before,await pageFor(context,origin,'workout'));
                await page.bringToFront();
                await page.locator('#workout #playBtn').click();
                await page.waitForFunction(()=>window.workout.isPaused);
                for(const route of ['today','records','profile','ai-coach'])await noForeignWrite(page,before,await pageFor(context,origin,route));
                assert.equal(await page.evaluate(()=>window.workoutTabLock.hasOwnership()),true);
                assert.equal(await page.evaluate(()=>window.trainingRuntime.getSession().runId),run);
                await page.bringToFront();
                await page.locator('#workout #playBtn').click();
                await page.waitForFunction(()=>!window.workout.isPaused);
                await finishManual(page,run);
                assert.deepEqual(owner.errors,[]);assert.deepEqual(external,[]);
                console.log('FOREIGN STARTUP NATIVE PASS',secure?'Web Locks':'HTTP IDB');
            }finally{await context.close();}
        }
        // A deliberate foreign business write must remain a real save, not be
        // hidden by the startup gate. The old owner retains rejected settlement.
        const {context,external}=await contextFor(browser,preview.origin,release,true);
        try{
            const {page}=await pageFor(context,preview.origin);await page.evaluate(()=>window.data.flush({sync:false}));await idle(page);await seed(page,true);
            const run=await start(page),before=await proof(page),other=await pageFor(context,preview.origin,'records');
            await aiReady(other.page);await idle(other.page);await other.page.waitForTimeout(500);assert.deepEqual(await proof(other.page),before);
            await other.page.evaluate(async()=>{window.data.db.health.profile.note='显式外页合成改动';window.data.save({render:false,sync:false});await window.data.flush({sync:false});});
            const committed=await proof(other.page);assert.notEqual(committed.revision,before.revision);
            assert.equal(committed.root.health.profile.note,'显式外页合成改动');
            await other.page.close();
            await page.locator('[data-testid="training-runtime-confirm-step"]').click();
            // Pending is written before the lazy settlement handler starts; await the real finalizer's completion, not that intermediate gap.
            await page.waitForFunction(()=>!!window.workoutState.readPendingSettlement()?.runId&&!window.workoutState._settlementSaving&&!window.workout._isFinishing,null,{timeout:15000});
            const pending=await page.evaluate(()=>({entry:window.workoutState.readPendingSettlement(),journal:window.workoutState.readJournal(),dirty:window.data._dbDirty,blocked:window.data._storage?.blocked||window.data._dbWriteBlocked}));
            console.log('EXPLICIT FOREIGN TERMINAL STATE',{id:pending.entry?.record?.id,journal:!!pending.journal,dirty:pending.dirty,blocked:pending.blocked});
            assert.equal(pending.entry.runId,run);assert.ok(pending.entry.record.id&&pending.journal&&pending.dirty);
            const after=await proof(page);assert.deepEqual(after,committed);
            assert.equal(after.history.filter(r=>r.finalizeId===run).length,0);
            assert.ok(after.history.some(r=>r.id==='boot-old-history'));
            assert.deepEqual(external,[]);
            console.log('EXPLICIT FOREIGN WRITE REMAINS REAL; OWNER STALE RECEIPT RETAINED',run);
        }finally{await context.close();}
    }finally{await browser?.close();await preview?.close();await rm(stage,{recursive:true,force:true});}
});
