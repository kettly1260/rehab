// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {launchAuditBrowser} from './helpers/browser-launch.mjs';
import {tapProfileEntry} from './helpers/tide-profile-nav.mjs';
import {prepareWebRelease} from '../scripts/prepare-web-release.mjs';
import {startCoachPreview} from '../scripts/serve-coach-preview.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const first='合成初始说明', committed='合成最终说明', canceled='ceshi';

test('actual Chromium CDP Chinese IME: goal notes only persist committed text; library remains local', {timeout:120000}, async()=>{
    const temp=await mkdtemp(path.join(root,'.tmp-ime-'));
    let browser,preview,context;
    try {
        const release=path.join(temp,'release');
        await prepareWebRelease(root,release);preview=await startCoachPreview(release);
        ({browser}=await launchAuditBrowser(chromium));
        context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
        const errors=[],outside=[];
        await context.route(url=>url.origin!==preview.origin,route=>{if(['xhr','fetch'].includes(route.request().resourceType()))outside.push(new URL(route.request().url()).origin);return route.abort();});
        await context.addInitScript(origin=>{if(location.origin===origin&&!localStorage.getItem('storageVersion'))localStorage.setItem('storageVersion','4');},preview.origin);
        const page=await context.newPage(),goalRequests=[];
        page.on('request',r=>{const p=new URL(r.url()).pathname;if(/(?:goal-plan|goal-draft-receipt|goal-draft-scope|goal-draft-mirror|goal-emergency-journal|goal-emergency-codec)\.js$/.test(p))goalRequests.push(p);});
        page.on('pageerror',e=>errors.push(e.message));
        page.setDefaultTimeout(12000);await page.goto(preview.url('profile'));
        await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb');
        await page.waitForTimeout(500);
        assert.deepEqual(goalRequests,[],'generic Profile does not load Goal editor');
        await page.goto(preview.url('records'));
        await page.waitForFunction(()=>window.data?._readyState==='ready');
        await page.waitForTimeout(500);
        assert.deepEqual(goalRequests,[],'generic Records does not load Goal editor');
        await page.goto(preview.url('profile'));
        await page.waitForFunction(()=>window.data?._readyState==='ready');
        await tapProfileEntry(page,'goals','click');
        const note=page.locator('#planNotes');await note.waitFor();
        assert.equal(goalRequests.length,6);
        assert.equal(new Set(goalRequests).size,6);
        assert(await page.evaluate(()=>typeof window.data.renderWeightLossPlanCard==='function'&&window.data.renderWeightLossPlanCard().includes('planNotes')));
        console.log('GOAL LAZY',JSON.stringify(await page.evaluate(()=>performance.getEntriesByType('resource').filter(r=>/(?:goal-plan|goal-draft-receipt|goal-draft-scope|goal-draft-mirror|goal-emergency-journal|goal-emergency-codec)\.js/.test(r.name)).map(r=>({name:new URL(r.name).pathname,decoded:r.decodedBodySize})))));
        await note.fill(first);
        await page.waitForFunction(()=>document.getElementById('planStatus')?.textContent.includes('输入已保存。'));
        await page.evaluate(async()=>{await window.data.flush();});
        const session=await context.newCDPSession(page);
        const startAudit = async id => {
            await page.evaluate(id=>{
                const d=window.data,el=document.getElementById(id);
                window.__imeEvents=[];window.__imeCounts={save:0,push:0,write:0,goalWrite:0,goalMirror:0};
                const already=window.__imeNode===el;window.__imeNode=el;
                if(!already)for(const type of ['compositionstart','compositionupdate','compositionend','beforeinput','input'])el.addEventListener(type,e=>{
                    window.__imeEvents.push({type,isComposing:e.isComposing,inputType:e.inputType,value:el.value,data:e.data,t:Math.round(performance.now()),focus:document.activeElement===el,connected:el.isConnected});
                });
                if(!window.__imeWrapped){
                    window.__imeWrapped=true;
                    const save=d.save;d.save=function(...a){window.__imeCounts.save++;return save.apply(this,a);};
                    const write=d._storage.write;d._storage.write=function(key,...a){if(key===d.DB_KEY)window.__imeCounts.write++;return write.call(this,key,...a);};
                    const writeGoal=d._storage.writeGoal;if(writeGoal)d._storage.writeGoal=function(key,...a){if(key===d.DB_KEY)window.__imeCounts.goalWrite++;return writeGoal.call(this,key,...a);};
                    const goalMirror=d._storage.flushGoalSync;if(goalMirror)d._storage.flushGoalSync=function(key,...a){if(key===d.DB_KEY)window.__imeCounts.goalMirror++;return goalMirror.call(this,key,...a);};
                    const push=window.sync?.scheduleAutoPush;if(push)window.sync.scheduleAutoPush=function(...a){window.__imeCounts.push++;return push.apply(this,a);};
                }
            },id);
        }
        const state = async id => {
            return page.evaluate(async id=>{
                const d=window.data,n=document.getElementById(id),stored=await window.storageIdb.get(d.DB_KEY);
                const draft=stored?.health?.bodyGoalDrafts?.find(r=>r.id==='loss');
                return {value:n?.value,focus:document.activeElement===n,identity:n===window.__imeNode,
                    live:d.db.health.bodyGoalDrafts?.find(r=>r.id==='loss')?.notes??null,native:draft?.notes??null,
                    stamp:stored?.lastModified,counts:{...window.__imeCounts},events:[...window.__imeEvents],
                    results:document.querySelectorAll('[data-tide-library] .pfListRow').length};
            },id);
        }
        const composition=(text)=>session.send('Input.imeSetComposition',{text,selectionStart:text.length,selectionEnd:text.length});
        await startAudit('planNotes');await note.focus();await page.keyboard.press('Control+A');
        const before=await state('planNotes');
        await composition('he');
        await composition('hecheng');
        assert.equal(await page.evaluate(()=>window.data.saveBodyGoalIntent({quiet:true})),null);
        await page.waitForTimeout(650);
        const interim=await state('planNotes');
        await session.send('Input.insertText',{text:committed});
        await page.waitForTimeout(650);
        const final=await state('planNotes');
        // Separate cancelled composition, with no replace of previously committed phrase.
        await note.focus();await page.keyboard.press('End');await startAudit('planNotes');
        await composition(canceled);await page.waitForTimeout(650);
        const cancelInterim=await state('planNotes');
        await composition('');await page.waitForTimeout(650);
        const cancelFinal=await state('planNotes');
        await page.reload();await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb');
        await note.waitFor();
        const reload=await note.inputValue();
        console.log('GOAL IME',JSON.stringify({before,interim,final,cancelInterim,cancelFinal,reload}));
        // Navigate to the actual resource library and seed two synthetic records.
        await page.getByRole('button',{name:'返回我的'}).click();
        await page.evaluate(async()=>{
            const d=window.data;const at=Date.now();
            d.db.actions=[{id:'ime-a',name:'合成髋部动作',category:'training',libOnly:true,tags:['合成'],updatedAt:at,sets:1,reps:1},
                {id:'ime-b',name:'合成踝部动作',category:'training',libOnly:true,tags:['合成'],updatedAt:at,sets:1,reps:1}];
            d.save({render:false,sync:false});await d.flush();
        });
        await tapProfileEntry(page,'actions','click');
        const search=page.locator('#pfActionSearchInp');await search.waitFor();await startAudit('pfActionSearchInp');await search.focus();
        const searchBefore=await state('pfActionSearchInp');
        await composition('kuan');await composition('kuanbu');await page.waitForTimeout(650);
        const searchInterim=await state('pfActionSearchInp');
        await session.send('Input.insertText',{text:'髋部'});await page.waitForTimeout(650);
        const searchFinal=await state('pfActionSearchInp');
        await page.keyboard.press('End');await startAudit('pfActionSearchInp');
        await composition('ceshi');await page.waitForTimeout(400);await composition('');await page.waitForTimeout(400);
        const searchCancel=await state('pfActionSearchInp');
        console.log('LIBRARY IME',JSON.stringify({before:searchBefore,interim:searchInterim,final:searchFinal,cancel:searchCancel}));
        // Verify this is true IME, not JS synthetic input events.
        for(const s of [interim,searchInterim,cancelInterim]) {
            assert(s.events.some(e=>e.type==='compositionstart'&&e.connected));
            assert(s.events.some(e=>e.type==='input'&&e.isComposing));
        }
        const violations=[];
        if(interim.native!==first||interim.live!==first||interim.stamp!==before.stamp||interim.counts.save||interim.counts.write||interim.counts.goalWrite||interim.counts.goalMirror||interim.counts.push)violations.push('Goal interim persisted/pushed');
        if(final.native!==committed||reload!==committed||final.counts.save!==1||final.counts.write!==0||final.counts.goalWrite!==1||final.counts.goalMirror!==1||final.stamp<=before.stamp)violations.push('Goal commit/reload mismatch');
        if(cancelInterim.native!==committed||cancelFinal.native!==committed||cancelInterim.live!==committed||cancelFinal.live!==committed||cancelInterim.stamp!==final.stamp||cancelFinal.stamp!==final.stamp||Object.values(cancelInterim.counts).some(Boolean)||Object.values(cancelFinal.counts).some(Boolean))violations.push('Goal cancellation persisted intermediate');
        for(const [label,s] of [['goal interim',interim],['goal final',final],['goal cancel',cancelFinal],['search interim',searchInterim],['search final',searchFinal],['search cancel',searchCancel]])
            if(!s.focus||!s.identity)violations.push(label+' focus/identity lost');
        for(const [label,s] of [['search interim',searchInterim],['search final',searchFinal],['search cancel',searchCancel]])
            if(s.counts.save||s.counts.write||s.counts.goalWrite||s.counts.goalMirror||s.counts.push||s.stamp!==searchBefore.stamp)violations.push(label+' saved or pushed');
        if(searchFinal.value!=='髋部'||searchFinal.results!==1||searchCancel.value!=='髋部')violations.push('Search commit/cancel filter mismatch');
        assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
        assert.deepEqual(violations,[]);
        // Install worker on Today without visiting Goal. After disconnect, open the
        // old goal route directly for the first time: exact cached scripts must work.
        const cold=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow'});
        try {
            await cold.route(url=>url.origin!==preview.origin,route=>route.abort());
            await cold.addInitScript(origin=>{if(location.origin===origin&&!localStorage.getItem('storageVersion'))localStorage.setItem('storageVersion','4');},preview.origin);
            const today=await cold.newPage(),requests=[];
            today.on('request',r=>{if(/(?:goal-plan|goal-draft-receipt|goal-draft-scope|goal-draft-mirror|goal-emergency-journal|goal-emergency-codec)\.js$/.test(new URL(r.url()).pathname))requests.push(r.url());});
            await today.goto(preview.url('today'));
            await today.waitForFunction(()=>window.data?._readyState==='ready'&&navigator.serviceWorker.controller,undefined,{timeout:25000});
            assert.deepEqual(requests,[]);
            assert(await today.evaluate(async()=>{
                const name=(await caches.keys()).find(n=>n.startsWith('training-assistant-v')),cache=await caches.open(name),v=name.slice('training-assistant-v'.length);
                return (await Promise.all(['__release_ready__','goal-plan.js','src/features/profile/goal-draft-receipt.js','src/features/profile/goal-draft-scope.js','src/features/profile/goal-draft-mirror.js','storage/goal-emergency-journal.js','storage/goal-emergency-codec.js'].map(async p=>!!await cache.match(p+'?v='+v)))).every(Boolean);
            }));
            await today.close();preview.disconnect();await cold.setOffline(true);
            const offline=await cold.newPage(),offlineErrors=[];
            offline.on('pageerror',e=>offlineErrors.push(e.message));
            await offline.goto(preview.url('profile/weightloss'));
            await offline.locator('#planNotes').waitFor();
            assert(await offline.evaluate(()=>!navigator.onLine&&typeof window.data.renderWeightLossPlanCard==='function'));
            await offline.locator('#planNotes').fill('离线合成说明');
            await offline.waitForFunction(()=>document.getElementById('planStatus')?.textContent.includes('输入已保存。'));
            assert.deepEqual(offlineErrors,[]);
            console.log('FIRST offline deep-link goal pane/native save PASS');
        } finally {await cold.close();}
    } finally {await context?.close();await browser?.close();await preview?.close();await rm(temp,{recursive:true,force:true});}
});
