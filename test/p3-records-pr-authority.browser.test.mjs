// @ts-nocheck
// Actual Tide manual record CRUD + native restore; synthetic data only.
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
const tab=(page,key)=>page.locator('#tr-tab-'+key);
const lens=(page,key)=>page.locator('[data-rc-training-lens="'+key+'"]');
async function ready(page){
    await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb'&&
        window.rehabV7?.lifecycle?.activeId==='records'&&document.querySelector('#records')?.dataset.tideRecordsReady==='true');
}
async function quiet(page){
    await page.evaluate(async()=>{await window.data.flush({sync:false});});
    await page.waitForFunction(()=>!window.data._dbDirty);
}
async function authority(page){
    return page.evaluate(async()=>{
        const d=window.data,{captureLocalRestoreFence}=await import('/storage/local-restore-generation.js');
        const f=await captureLocalRestoreFence(window.storageIdb,d.DB_KEY,d.CFG_KEY);
        const map=window.prTracker.compute(d.db.health.exerciseLogs);
        const rank=Object.values(map).sort((a,b)=>b.oneRm-a.oneRm||b.maxWeight-a.maxWeight).slice(0,8);
        return {rank:rank.map(r=>({name:r.action,oneRm:r.oneRm.toFixed(1),weight:r.maxWeight.toFixed(1),
            latest:r.history.slice(-6).reverse().map(x=>x.weightKg.toFixed(1)+' kg × '+Number(x.repsPerSet).toFixed(0))})),
            cached:JSON.stringify(d.db.cache?.prByAction||{}),cachedAt:d.db.cache?.prUpdatedAt,
            memory:JSON.stringify(d.db.health.exerciseLogs),stamp:d.db.lastModified,
            native:JSON.stringify({metadata:f.metadata,history:f.history,advice:f.advice,revision:f.workingRevision,cfg:f.cfg})};
    });
}
async function observe(page,stage,errors,expectedNames){
    await quiet(page);
    const before=await authority(page);
    assert.deepEqual(before.rank.map(r=>r.name),expectedNames,stage+' reference rank');
    await lens(page,'insights').click();
    await page.locator('.tr-volume-map').waitFor();
    const rows=await page.locator('.tr-pr-row').evaluateAll(nodes=>nodes.map(n=>({name:n.querySelector('summary b').textContent,
        label:n.querySelector('summary span').textContent,latest:[...n.querySelectorAll('.tr-row small')].map(x=>x.textContent)})));
    const expected=before.rank.map(r=>({name:r.name,label:'1RM '+r.oneRm+' · '+r.weight+' kg',latest:r.latest}));
    if(JSON.stringify(rows)!==JSON.stringify(expected))errors.push({stage,expected,actual:rows});
    console.log('PR AUTHORITY',JSON.stringify({stage,expected,actual:rows}));
    const after=await authority(page);
    assert.equal(after.memory,before.memory,stage+' no row mutation');
    assert.equal(after.cached,before.cached,stage+' no derived cache mutation');
    assert.equal(after.cachedAt,before.cachedAt,stage+' no cache stamp');
    assert.equal(after.stamp,before.stamp,stage+' no business stamp');
    assert.equal(after.native,before.native,stage+' no native write');
    await lens(page,'history').click();
    await page.getByRole('heading',{name:'当天手动运动'}).waitFor();
}
async function add(page,{type='strength',name,weight,reps=8}){
    const before=await page.evaluate(()=>window.data.db.health.exerciseLogs.length);
    await page.locator('#recordsTideRoot [data-rc-action="add-exercise"]').click();
    const m=page.locator('#exerciseModal');await m.waitFor();
    await m.locator('#manualExerciseType').selectOption(type);
    if(type==='strength'){
        await m.locator('#manualExerciseCustom').fill(name);
        await m.locator('#manualExerciseWeight').fill(String(weight));
        await m.locator('#manualExerciseSets').fill('3');
        await m.locator('#manualExerciseReps').fill(String(reps));
    }
    if(type==='custom')await m.locator('#manualExerciseCustom').fill(name);
    await m.locator('#manualExerciseMinutes').fill('12');
    await m.getByRole('button',{name:'保存补录记录',exact:true}).click();await m.waitFor({state:'hidden'});
    await page.waitForFunction(n=>window.data.db.health.exerciseLogs.length===n+1,before);
    await quiet(page);
    return page.evaluate(()=>window.data.db.health.exerciseLogs.at(-1).id);
}

test('Records PR insights use current eligible manual strength rows after CRUD and native restore, read-only view',{timeout:120000},async()=>{
    const stage=await mkdtemp(path.join(root,'.tmp-pr-'));
    let preview,browser,context;const failures=[],errors=[],external=[];
    try{
        await prepareWebRelease(root,path.join(stage,'release'));preview=await startCoachPreview(path.join(stage,'release'));
        ({browser}=await launchAuditBrowser(chromium));
        context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
        await context.route(url=>url.origin!==preview.origin,r=>{if(['fetch','xhr'].includes(r.request().resourceType()))external.push(r.request().url());return r.abort();});
        await context.addInitScript(origin=>{if(location.origin===origin&&!localStorage.getItem('storageVersion'))localStorage.setItem('storageVersion','4');},preview.origin);
        const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
        page.on('dialog',d=>d.accept());page.setDefaultTimeout(14000);
        await page.goto(preview.url('records'));await ready(page);await quiet(page);
        // Actual persisted native root, one strength-history/plan row is not a manually
        // logged eligible PR. Keep existing compute's semantics, no inferred sets.
        await page.evaluate(async()=>{
            const d=window.data,date=d.logicalDateKey();d.db.health.exerciseLogs=[];
            d.db.history=[{id:'pr-history-noneligible',dayKey:date,date:date+' 09:00',type:'strength',duration:60,
                actions:[{name:'不计计划负重',weightKg:99,sets:3,reps:8}],actualSets:[],deleted:false,updatedAt:Date.now()}];
            d.db.cache ||= {};d.db.cache.prByAction={};d.save({render:false,sync:false});await d.flush({sync:false});
            d.renderRecordsPage();
        });
        await tab(page,'training').click();await lens(page,'history').click();
        await observe(page,'empty',failures,[]);
        const a=await add(page,{name:'合成推举',weight:20,reps:8});
        await observe(page,'native Tide add A',failures,['合成推举']);
        const b=await add(page,{name:'合成划船',weight:30,reps:6});
        await add(page,{type:'custom',name:'合成非力量',weight:100});
        await observe(page,'native Tide add B, nonstrength omitted',failures,['合成划船','合成推举']);
        // Establish prior valid cache via the existing refresh API as a synthetic
        // historical legacy action; production view must never refresh/write it.
        await page.evaluate(async()=>{const d=window.data;window.prTracker.refresh(d.db);d.save({render:false,sync:false});await d.flush({sync:false});});
        await observe(page,'valid previous cache',failures,['合成划船','合成推举']);
        await page.locator('[data-rc-edit="'+a+'"]').click();
        const editor=page.locator('.diet-log-editor');await editor.waitFor();
        await editor.locator('input[oninput*="weightKg"]').fill('40');
        await editor.locator('button[onclick*="saveEditManualExercise"]').click();await editor.waitFor({state:'hidden'});
        await quiet(page);
        await observe(page,'same-length native Tide edit A',failures,['合成推举','合成划船']);
        await page.locator('[data-rc-delete="'+a+'"]').click();
        await page.getByRole('button',{name:'确认删除',exact:true}).click();
        await page.waitForFunction(id=>window.data.db.health.exerciseLogs.find(x=>x.id===id)?.deleted,a);
        await quiet(page);
        await observe(page,'native tombstone A',failures,['合成划船']);
        // Real undo action is time-bounded; delete a different record and undo immediately.
        await page.locator('[data-rc-delete="'+b+'"]').click();
        await page.getByRole('button',{name:'确认删除',exact:true}).click();
        await page.getByRole('button',{name:'撤销',exact:true}).click();
        await page.waitForFunction(id=>window.data.db.health.exerciseLogs.find(x=>x.id===id)?.deleted===false,b);
        await observe(page,'actual delete+undo B',failures,['合成划船']);
        // Actual native local restore-generation publication; stale cache travels
        // with backup while authoritative rows are replaced at same length.
        const published=await page.evaluate(async()=>{
            const d=window.data,idb=window.storageIdb,{captureLocalRestoreFence,publishLocalRestore}=await import('/storage/local-restore-generation.js');
            const fence=await captureLocalRestoreFence(idb,d.DB_KEY,d.CFG_KEY),snapshot=structuredClone(fence.metadata);
            snapshot.history=fence.history;snapshot.health.aiAdviceChat=fence.advice;
            const date=d.logicalDateKey();
            snapshot.health.exerciseLogs=[
                {id:'pr-restore-live',date,type:'strength',customName:'合成恢复力量',weightKg:50,repsPerSet:5,sets:3,minutes:12,deleted:false,updatedAt:1},
                {id:'pr-restore-tombstone',date,type:'strength',customName:'合成删除负重',weightKg:100,repsPerSet:8,sets:3,minutes:12,deleted:true,updatedAt:2},
                {id:'pr-restore-reps-limit',date,type:'strength',customName:'合成高次数',weightKg:80,repsPerSet:13,sets:3,minutes:12,deleted:false,updatedAt:3}
            ];
            return publishLocalRestore(idb,{dbKey:d.DB_KEY,cfgKey:d.CFG_KEY,cfg:fence.cfg,fence,snapshot});
        });
        assert.equal(published.ok,true);
        await page.reload();await ready(page);await quiet(page);
        assert.equal(await page.evaluate(()=>window.storageIdb.isLocalRestoreGeneration),true);
        await tab(page,'training').click();await lens(page,'history').click();
        await observe(page,'native same-length old-cache restore',failures,['合成恢复力量','合成高次数']);
        // User-visible original manual logging flow still uses refresh/diff, not a
        // read-only view's cache, and emits the existing new-PR toast.
        await page.locator('.nav-item[onclick*="\'workout\'"]').click();
        await page.waitForFunction(()=>window.rehabV7?.lifecycle?.activeId==='workout');
        await page.locator('#modeStrengthLogBtn').click();
        const log=page.getByTestId('tide-workout-manual-log');await log.waitFor();
        await log.locator('#slName').fill('合成PR提醒');
        await log.locator('#slWeight').fill('60');await log.locator('#slSets').fill('3');await log.locator('#slReps').fill('8');
        await log.locator('#slMinutes').fill('12');
        await log.getByRole('button',{name:'保存到今日记录',exact:true}).click();
        await page.getByText(/新 PR：合成PR提醒/).waitFor();
        await log.waitFor({state:'hidden'});await quiet(page);
        assert.equal(await page.evaluate(()=>window.data.db.cache.prByAction['合成PR提醒'].oneRm),76);
        await page.locator('.nav-item[onclick*="\'records\'"]').click();await ready(page);
        await tab(page,'training').click();await lens(page,'history').click();
        await observe(page,'existing Workout manual PR toast and refresh',failures,['合成PR提醒','合成恢复力量','合成高次数']);
        const ownKeys=await page.evaluate(()=>Object.getOwnPropertyNames(Object.prototype));
        await add(page,{name:'constructor',weight:15,reps:5});
        await add(page,{name:'__proto__',weight:10,reps:5});
        await observe(page,'native custom names without prototype collision',failures,['合成PR提醒','合成恢复力量','constructor','__proto__','合成高次数']);
        assert.deepEqual(await page.evaluate(()=>Object.getOwnPropertyNames(Object.prototype)),ownKeys);
        assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
        console.log('PR AUTHORITY FAILURES',JSON.stringify(failures));
        assert.deepEqual(failures,[],'actual PR view must match current prTracker.compute rows');
    }finally{await context?.close();await browser?.close();await preview?.close();await rm(stage,{recursive:true,force:true});}
});
