// @ts-nocheck
// Read-only display characterization on actual V11 runtime; only synthetic
// exercise/receipt data, real browser timers, no model, network or hardware.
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
const tray=page=>page.getByRole('complementary',{name:'正在进行的训练'});
const live=page=>page.locator('#workout .tw-live');
const mmss=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
async function snapshot(page){
    return page.evaluate(()=>{
        const w=window.workout,c=window.cardio,rt=window.trainingRuntime,s=rt?.getSession(),p=s?.phases?.[s.cursor],j=window.workoutState.readJournal(),text=id=>document.getElementById(id)?.textContent?.trim();
        return {wall:Date.now(),visibility:document.visibilityState,mode:w.mode,runId:c.isRunning?c.runId:s?.runId||w._legacyRunId,
            owned:window.workoutTabLock.hasOwnership(),playing:w.isPlaying,paused:w.isPaused,cardioRunning:c.isRunning,cardioSeconds:c.seconds,
            totalSec:w.totalSec,left:w._phaseLeft,sessionLeft:s?.phaseLeftSec,phase:p?.kind,phaseId:p?.phaseId,item:p?.itemName,
            mainTime:text('mainTime'),sessionTime:text('sessionTime'),statsLabel:document.querySelector('#twTimerSurface .stat-label')?.textContent,
            tray:document.querySelector('.tw-minibar-copy small')?.textContent,trayTitle:document.querySelector('.tw-minibar-copy strong')?.textContent,
            trayHidden:document.querySelector('.tw-minibar')?.hidden,page:document.documentElement.dataset.activePage,
            journalRun:j?.trainingRuntime?.runId||j?.cardio?.runId||j?.runId,journalSec:j?.totalSec,journalPaused:j?.isPaused,
            journalSessionTime:j?.labels?.sessionTime,journalPhaseLeft:j?.trainingRuntime?.phaseLeftSec,
            history:window.data.db.history.length,sessionTimer:!!w.sessionInt,cardioTimer:!!c.timer,phaseTimer:!!w.timer};
    });
}
async function openPage(context,origin){
    const page=await context.newPage();
    const errors=[],dialogs=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',async d=>{dialogs.push(d.message());await d.accept();});
    await page.goto(origin+'/index.html#/workout');
    await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb'&&
        window.rehabV7?.lifecycle?.activeId==='workout'&&window.trainingUi&&window.trainingRuntime&&window.workoutState);
    await page.locator('#workout[data-v7-mounted="true"]').waitFor();
    page.setDefaultTimeout(14000);
    return {page,errors,dialogs};
}
async function prepareContext(browser,origin){
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const external=[];
    await context.route(url=>url.origin!==origin,r=>{if(['fetch','xhr'].includes(r.request().resourceType()))external.push(r.request().url());return r.abort();});
    await context.addInitScript(origin=>{
        if(location.origin!==origin)return;
        if(!localStorage.getItem('storageVersion'))localStorage.setItem('storageVersion','4');
        // No actual hardware speech available in headless, as prior accepted fixture.
        Object.defineProperty(window,'speechSynthesis',{configurable:true,value:undefined});
        Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:undefined});
    },origin);
    return {context,external};
}
async function seedStrength(page){
    await page.evaluate(async()=>{
        const d=window.trainingDosePure, data=window.data;
        const make=(id,name,category,seconds)=>d.createWorkoutItem({itemId:id,name,category,phase:'main',
            sourceRef:{kind:'personal',actionId:id},dose:d.createDoseV2({mode:'timed-set',sets:[d.createSetSpec({setId:id+'-s1',common:{setDurationSec:seconds}})],restAfterItemSec:4})});
        const items=[make('p3a-strength','合成力量动作','training',24),make('p3a-rehab','合成康复动作','recovery',30)];
        data.db.workoutDrafts=[d.createWorkoutDraft({id:'draft-free',context:{kind:'free'},items})];
        data.db.actions=items.map(item=>d.projectDoseV2ToLegacyFields(item.dose,{id:item.itemId,name:item.name,nature:item.category,category:item.category,libOnly:false,doseV2:item.dose,updatedAt:Date.now()}));
        data.db.history=[];
        data.save({render:false,sync:false});await data.flush();
        data.render('workout');window.trainingUi.renderWorkbench();
    });
}
async function nav(page,key){
    await page.locator('.nav-item[onclick*="\''+key+'\'"]').click();
    await page.waitForFunction(id=>window.rehabV7?.lifecycle?.activeId===id,key);
}
async function pauseResume(page){
    await tray(page).getByRole('button',{name:'暂停',exact:true}).click();
    await page.waitForFunction(()=>window.workout.isPaused);
    const before=await snapshot(page);await page.waitForTimeout(1300);
    const after=await snapshot(page);
    assert.equal(after.totalSec,before.totalSec);assert.equal(after.runId,before.runId);assert(after.owned&&after.journalPaused);
    await tray(page).getByRole('button',{name:'继续',exact:true}).click();
    await page.waitForFunction(n=>!window.workout.isPaused&&window.workout.totalSec>n,before.totalSec);
    return {before,after};
}
async function freeze(page){
    const cdp=await page.context().newCDPSession(page);
    const before=await snapshot(page),start=Date.now();
    await cdp.send('Page.setWebLifecycleState',{state:'frozen'});
    await new Promise(resolve=>setTimeout(resolve,2100));
    await cdp.send('Page.setWebLifecycleState',{state:'active'});
    await page.waitForFunction(()=>window.workout.isPlaying);
    await page.waitForTimeout(1100);
    const after=await snapshot(page);
    assert(after.owned&&after.playing&&after.runId===before.runId);
    // Characterize native elapsed, not an artificial clock or presupposed fix.
    console.log('NATIVE FREEZE',JSON.stringify({mode:before.mode,wallMs:Date.now()-start,browserWallMs:after.wall-before.wall,
        elapsed:after.totalSec-before.totalSec,remainingBefore:before.left,remainingAfter:after.left,phaseBefore:before.phase,phaseAfter:after.phase}));
}
async function pipDispatch(page){
    await page.evaluate(()=>{window.__p3aPip=0;window.workout.togglePip=()=>{window.__p3aPip++;};});
    await tray(page).getByRole('button',{name:'小窗',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.__p3aPip),1);
}
async function characterizeTray(page,stage,violations){
    await page.waitForTimeout(100);
    const state=await snapshot(page);
    console.log('P3A BASELINE',stage,JSON.stringify(state));
    assert(!state.trayHidden&&state.playing&&state.owned&&state.journalRun===state.runId);
    // Display can be one second behind a captured tick. It must not expose kcal
    // as elapsed time; collect violation and continue through durable settlement.
    const elapsed=state.cardioRunning?state.cardioSeconds:state.totalSec;
    if(!state.tray?.includes('总用时 '+mmss(elapsed))&&!state.tray?.includes('总用时 '+mmss(Math.max(0,elapsed-1))))
        violations.push({stage,expected: mmss(elapsed),actual:state.tray,legacySessionTime:state.sessionTime});
    return state;
}
async function finish(page,runId,cardio){
    await tray(page).getByRole('button',{name:'结束',exact:true}).click();
    await page.getByTestId('tide-workout-stop').getByRole('button',{name:'确认结束',exact:true}).click();
    if(cardio){
        const edit=page.locator('#cardioEditModal');await edit.waitFor();
        await edit.getByRole('button',{name:'保存有氧记录',exact:true}).click();
        await edit.waitFor({state:'hidden'});
    }
    try { await page.waitForFunction(()=>!window.workout.isPlaying&&!window.workoutState.readPendingSettlement()&&!window.data._dbDirty); } catch(error) { console.log('P3A SETTLEMENT DIAGNOSTIC',JSON.stringify(await page.evaluate(()=>({playing:window.workout.isPlaying,dirty:window.data._dbDirty,pending:window.workoutState.readPendingSettlement()?.runId,owned:window.workoutTabLock.hasOwnership(),history:window.data.db.history.length,body:document.body.innerText.slice(-1800)})))); throw error; }
    const receipt=await page.evaluate(async id=>({rows:(await window.storageCollections.getAll()).filter(r=>r.finalizeId===id).map(r=>({id:r.id,duration:r.duration,type:r.type})),
        finalized:await window.workoutTabLock.isFinalizedAsync(id),journal:!!window.workoutState.readJournal(),sessionInt:!!window.workout.sessionInt,cardioTimer:!!window.cardio.timer}),runId);
    assert.equal(receipt.rows.length,1);assert(receipt.finalized&&!receipt.journal&&!receipt.sessionInt&&!receipt.cardioTimer);
    console.log('P3A DURABLE',JSON.stringify({cardio,receipt}));
    assert.equal(await tray(page).isVisible(),false);
}
test('P3a runtime minibar: modern strength/rehab and cardio minbar vs owned runtime and real native receipt', {timeout:150000}, async()=>{
    const stage=await mkdtemp(path.join(root,'.tmp-p3a-'));
    let preview,browser,context;const violations=[];
    try{
        await prepareWebRelease(root,path.join(stage,'release'));preview=await startCoachPreview(path.join(stage,'release'));
        ({browser}=await launchAuditBrowser(chromium));
        let fixture=await prepareContext(browser,preview.origin);context=fixture.context;
        let pageInfo=await openPage(context,preview.origin),page=pageInfo.page;
        await seedStrength(page);
        await page.locator('#workout #playBtn').click();
        await page.waitForFunction(()=>window.trainingRuntime.getSession()?.phases?.[window.trainingRuntime.getSession().cursor]?.itemName==='合成力量动作'&&window.workout.isPlaying);
        const run=await page.evaluate(()=>window.trainingRuntime.getSession().runId);
        await live(page).locator('[data-tw="min"]').click();await tray(page).waitFor();
        await characterizeTray(page,'strength minimized',violations);
        await nav(page,'today');await characterizeTray(page,'strength Today',violations);
        await pauseResume(page);await pipDispatch(page);
        await freeze(page);
        for(const key of ['records','ai-coach','profile']){await nav(page,key);await characterizeTray(page,'strength/rehab '+key,violations);}
        await tray(page).getByRole('button',{name:'回到训练',exact:true}).click();await live(page).waitFor();
        assert.equal((await snapshot(page)).runId,run);
        await page.waitForFunction(()=>window.trainingRuntime.getSession()?.phases?.[window.trainingRuntime.getSession().cursor]?.itemName==='合成康复动作',undefined,{timeout:40000});
        await live(page).locator('[data-tw="min"]').click();await tray(page).waitFor();
        await characterizeTray(page,'rehab minimized',violations);
        await nav(page,'today');await characterizeTray(page,'rehab Today',violations);
        await page.waitForFunction(()=>window.workout.totalSec>=21);
        await finish(page,run,false);
        assert.deepEqual(pageInfo.errors,[]);assert.deepEqual(fixture.external,[]);
        await context.close();context=null;

        fixture=await prepareContext(browser,preview.origin);context=fixture.context;
        pageInfo=await openPage(context,preview.origin);page=pageInfo.page;
        await page.locator('[data-tw-mode="cardio"]').click();
        await page.locator('[data-tw-cardio="cycling"]').click();
        await page.locator('#cardioTarget').fill('2');
        await page.locator('#workout #playBtn').click();await live(page).waitFor();
        await page.waitForFunction(()=>window.cardio.isRunning&&window.cardio.seconds>=2);
        const cardioRun=await page.evaluate(()=>window.cardio.runId);
        await live(page).locator('[data-tw="min"]').click();await tray(page).waitFor();
        await characterizeTray(page,'cardio minimized',violations);
        await nav(page,'today');await characterizeTray(page,'cardio Today',violations);
        await pauseResume(page);await pipDispatch(page);await freeze(page);
        await nav(page,'records');await characterizeTray(page,'cardio Records',violations);
        await tray(page).getByRole('button',{name:'回到训练',exact:true}).click();await live(page).waitFor();
        assert.equal((await snapshot(page)).runId,cardioRun);
        await page.waitForFunction(()=>window.cardio.seconds>=21,undefined,{timeout:30000});
        await live(page).locator('[data-tw="min"]').click();await tray(page).waitFor();
        await characterizeTray(page,'cardio after return',violations);
        await finish(page,cardioRun,true);
        assert.deepEqual(pageInfo.errors,[]);assert.deepEqual(fixture.external,[]);
        console.log('P3A LABEL VIOLATIONS',JSON.stringify(violations));
        assert.deepEqual(violations,[],'minibar display units/time');
    }finally{await context?.close();await browser?.close();await preview?.close();await rm(stage,{recursive:true,force:true});}
});
