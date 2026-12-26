// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
import { tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));

test('actual goal UI coalesced inputs, durable status and exact KV proof, abort and retry before real mock AI dispatch', {timeout:90000},async()=>{
    const temp=await mkdtemp(path.join(root,'.tmp-goal-receipt-'));
    let browser,preview,context;
    try {
        const release=path.join(temp,'release');
        await prepareWebRelease(root,release);preview=await startCoachPreview(release);
        ({browser}=await launchAuditBrowser(chromium));
        context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
        const errors=[],out=[];
        await context.route(url=>url.origin!==preview.origin,route=>{if(['xhr','fetch'].includes(route.request().resourceType()))out.push(route.request().url());return route.abort();});
        const posts=[];
        let goalResponse={custom:{days:30,feasibility:'feasible',dailyCal:1800,proteinGoal:100,carbGoal:200,fatGoal:50},tips:['合成建议']};
        await context.route(preview.origin+'/synthetic-goal/v1/chat/completions',r=>{
            const req=r.request();
            posts.push({body:req.postDataJSON(),keyMatches:req.headers().authorization==='Bearer synthetic-key'});
            return r.fulfill({contentType:'application/json',body:JSON.stringify({choices:[{message:{content:JSON.stringify(goalResponse)},finish_reason:'stop'}]})});
        });
        const page=await context.newPage();
        page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
        await page.goto(preview.url('profile'));
        await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb');
        await tapProfileEntry(page,'goals','click');
        const form=page.locator('[data-tide-goals]');await form.waitFor();
        const seeded=await page.evaluate(async baseUrl=>{
            const d=window.data, ai=window.ai;
            d.db.health.goalType='loss';
            d.db.health.dietGoal={dailyCal:1900,proteinGoal:110,carbGoal:210,fatGoal:55};
            d.save({render:false,sync:false});await d.flush({sync:false});
            ai.cfg.profiles=[{id:'synthetic',name:'Synthetic',provider:'openai',baseUrl,model:'',enabled:true}];
            ai.cfg.activeProfileId='synthetic';ai.cfg.taskRoutes={'goal.body':{primary:{profileId:'synthetic',modelId:'synth-text'}}};
            ai.models=[{id:'synth-text',profileId:'synthetic',provider:'openai',enabled:true,capabilities:{text:true,json:true}}];
            ai.keyMap={synthetic:'synthetic-key'};ai.loadActiveProfileToForm();
            await ai.persist();await ai.persistKeyMap();await ai.persistModelCache();
            await d.flush({sync:false});
            return {cfg:await window.storageIdb.get(d.CFG_KEY),diet:JSON.stringify(d.db.health.dietGoal)};
        },preview.origin+'/synthetic-goal/v1');
        await form.locator('#planCurrentWeight').fill('80');
        await form.locator('#planTargetWeight').fill('79');
        await form.locator('#planCycleDays').fill('30');
        await page.evaluate(()=>window.data.flush({sync:false}));
        // Hold an ordinary native write before invoking its original adapter.
        // This probes UI ACK timing without changing production debounce.
        await page.evaluate(()=>{
            const d=window.data,adapter=d._storage,save=d.save,write=adapter.write,writeGoal=adapter.writeGoal,mirror=adapter.flushSync,goalMirror=adapter.flushGoalSync,staged=adapter.staged;
            window.__goalCounts={saves:0,writes:0,goalWrites:0,goalMirrors:0,mirrorDb:0,mirrorCfg:0,proof:0};
            window.__holdGoalWrite=true;
            d.save=function(...args){window.__goalCounts.saves++;return save.apply(this,args);};
            adapter.flushSync=function(key,...args){window.__goalCounts[key===d.DB_KEY?'mirrorDb':'mirrorCfg']++;return mirror.call(this,key,...args);};
            if(goalMirror)adapter.flushGoalSync=function(key,...args){if(key===d.DB_KEY)window.__goalCounts.goalMirrors++;return goalMirror.call(this,key,...args);};
            adapter.write=async function(key,value){if(key===d.DB_KEY)window.__goalCounts.writes++;return write.call(this,key,value);};
            adapter.writeGoal=async function(key,value,command){if(key===d.DB_KEY){window.__goalCounts.goalWrites++;if(window.__holdGoalWrite){window.__holdGoalWrite=false;await new Promise(resolve=>window.__releaseGoalWrite=resolve);}}return writeGoal.call(this,key,value,command);};
            adapter.staged=function(op,...args){if(op==='goal')window.__goalCounts.proof++;return staged.call(this,op,...args);};
        });
        // One user event burst with 20 distinct values and 20 identical inputs.
        const counts=await page.evaluate(()=>{
            const el=document.getElementById('planNotes');el.focus();
            for(let i=0;i<20;i++){el.value='synthetic note '+i;el.dispatchEvent(new Event('input',{bubbles:true}));}
            const changed={...window.__goalCounts};
            for(let i=0;i<20;i++)el.dispatchEvent(new Event('input',{bubbles:true}));
            return {changed,after:{...window.__goalCounts},focus:document.activeElement===el};
        });
        assert.deepEqual(counts.changed,counts.after);assert.equal(counts.focus,true);
        await page.waitForFunction(()=>typeof window.__releaseGoalWrite==='function');
        assert.match(await form.locator('#planStatus').innerText(),/等待本机保存/);
        assert.doesNotMatch(await form.locator('#planStatus').innerText(),/输入已保存/);
        await page.evaluate(()=>window.__releaseGoalWrite());
        await page.waitForFunction(()=>document.getElementById('planStatus')?.textContent?.includes('输入已保存。'));
        const first=await page.evaluate(async()=>({counts:{...window.__goalCounts},native:(await window.storageIdb.get(window.data.DB_KEY)).health.bodyGoalDrafts[0].notes,cfg:await window.storageIdb.get(window.data.CFG_KEY)}));
        assert.equal(first.native,'synthetic note 19');assert.equal(first.counts.writes,0);assert.equal(first.counts.goalWrites,1);assert.equal(first.counts.goalMirrors,20);assert.equal(first.counts.mirrorDb,0);assert.equal(first.counts.proof,0);assert.deepEqual(first.cfg,seeded.cfg);
        const save=form.getByRole('button',{name:'保存期望目标',exact:true});
        await save.click();await page.waitForFunction(()=>document.getElementById('planStatus')?.textContent==='期望目标已确认保存，营养目标未改变。');
        const afterSave=await page.evaluate(()=>({...window.__goalCounts}));
        await save.click();await page.waitForFunction(()=>document.getElementById('planStatus')?.textContent==='期望目标已确认保存，营养目标未改变。');
        await page.waitForFunction(n=>window.__goalCounts.proof===n+1,afterSave.proof);
        const repeated=await page.evaluate(()=>({...window.__goalCounts}));
        assert.equal(repeated.saves,afterSave.saves);assert.equal(repeated.writes,afterSave.writes);assert.equal(repeated.goalWrites,afterSave.goalWrites);assert.equal(repeated.goalMirrors,afterSave.goalMirrors);
        // A real IDB transaction abort: local intent must retain input and refuse provider.
        await page.evaluate(()=>{
            const original=IDBObjectStore.prototype.put;
            window.__abortGoal=true;window.__goalAborts=0;
            IDBObjectStore.prototype.put=function(value,key,...rest){
                if(window.__abortGoal&&this.name==='kv'&&key===window.data.DB_KEY&&value?.health?.bodyGoalDrafts?.some(r=>r.notes==='blocked synthetic note')){
                    window.__goalAborts++;this.transaction.abort();throw new DOMException('injected goal abort','QuotaExceededError');
                }
                return original.call(this,value,key,...rest);
            };
        });
        await form.locator('#planNotes').fill('blocked synthetic note');
        await form.getByRole('button',{name:'AI 预览减重方案',exact:true}).click();
        await page.waitForFunction(()=>window.__goalAborts>0&&!window.data._bodyPending);
        assert.equal(posts.length,0);assert.equal(await form.locator('#planNotes').inputValue(),'blocked synthetic note');
        assert.match(await form.locator('#planStatus').innerText(),/未确认/);
        const failed=await page.evaluate(async()=>({dirty:window.data._dbDirty,native:(await window.storageIdb.get(window.data.DB_KEY)).health.bodyGoalDrafts[0].notes,live:window.data.db.health.bodyGoalDrafts[0].notes}));
        assert.deepEqual(failed,{dirty:true,native:'synthetic note 19',live:'blocked synthetic note'});
        await page.evaluate(()=>window.__abortGoal=false);
        await form.getByRole('button',{name:'AI 预览减重方案',exact:true}).click();
        await page.waitForFunction(()=>!window.data._bodyPending&&window.data.db.health.bodyPlan);
        assert.equal(posts.length,1);assert.equal(posts[0].keyMatches,true);assert.equal(posts[0].body.model,'synth-text');
        assert.match(JSON.stringify(posts[0].body.messages),/blocked synthetic note/);
        assert.deepEqual(await page.evaluate(()=>({goal:window.data.db.health.dietGoal.dailyCal,notes:window.data.db.health.bodyGoalDrafts[0].notes})),{goal:1900,notes:'blocked synthetic note'});
        await page.evaluate(()=>window.data.flush({sync:false}));
        assert.deepEqual(await page.evaluate(()=>window.storageIdb.get(window.data.CFG_KEY)),seeded.cfg);
        // Actual wire and rendered cards: local speed hint is not a hard
        // interval override. Only explicit application changes diet budget.
        await form.locator('#planTargetWeight').fill('75');
        await form.locator('#planCycleDays').fill('14');
        goalResponse={custom:{days:14,feasibility:'feasible',dailyCal:1850,proteinGoal:105,carbGoal:210,fatGoal:55},recommended:{days:70,feasibility:'feasible',dailyCal:1800,proteinGoal:105,carbGoal:200,fatGoal:55},tips:[]};
        await form.getByRole('button',{name:'AI 预览减重方案',exact:true}).click();
        await form.locator('#planPreview').getByText(/我的期望：14 天/).waitFor();
        assert.match(JSON.stringify(posts.at(-1).body.messages),/自定义周期：14 天/);
        assert.ok(await form.locator('#planPreview').getByRole('button',{name:'确认应用参考营养预算'}).isVisible());
        assert.match(await form.locator('#planPreview').innerText(),/70 天/);
        await form.getByRole('button',{name:'确认应用参考营养预算'}).click();
        await page.waitForFunction(()=>window.data.db.health.dietGoal.days===14);
        await page.evaluate(()=>window.data.flush({sync:false}));
        assert.deepEqual(await page.evaluate(()=>({days:window.data.db.health.dietGoal.days,reference:window.data.db.health.dietGoal.referenceOnly,requested:window.data.db.health.bodyGoalDrafts[0].intent.desiredDurationDays,rate:window.data.db.health.dietGoal.weeklyLoss})),{days:14,reference:true,requested:14,rate:null});
        // When the model cannot reach the final target safely, an independent
        // stage retains the entered date rather than silently extending it.
        await form.locator('#planCycleDays').fill('7');
        goalResponse={custom:{days:7,feasibility:'conflict',desc:'最终目标不保证'},stage:{days:7,targetWeight:79.5,feasibility:'feasible',dailyCal:1850,proteinGoal:105,carbGoal:210,fatGoal:55},recommended:{days:70,feasibility:'feasible',dailyCal:1800,proteinGoal:105,carbGoal:200,fatGoal:55},tips:[]};
        await form.getByRole('button',{name:'AI 预览减重方案',exact:true}).click();
        await form.locator('#planPreview').getByText(/我的期望：7 天/).waitFor();
        assert.match(await form.locator('#planPreview').innerText(),/同期阶段目标：79.5 kg/);
        assert.ok(await form.locator('#planPreview [data-apply-pace="stage"]').isVisible());
        await form.locator('#planPreview [data-apply-pace="stage"]').click();
        await page.waitForFunction(()=>window.data.db.health.dietGoal.pace==='stage');
        await page.evaluate(()=>window.data.flush({sync:false}));
        assert.deepEqual(await page.evaluate(async()=>{const h=(await window.storageIdb.get(window.data.DB_KEY)).health;return{days:h.dietGoal.days,stage:h.dietGoal.targetWeight,requested:h.bodyGoalDrafts[0].intent.targetWeight,requestedDays:h.bodyGoalDrafts[0].intent.desiredDurationDays}}),{days:7,stage:79.5,requested:75,requestedDays:7});

        assert.deepEqual(errors,[]);assert.deepEqual(out,[]);console.log('goal input batch/counts',counts,first.counts,repeated,'native abort, no AI until exact retry ACK PASS');
    }finally{await context?.close();await browser?.close();await preview?.close();await rm(temp,{recursive:true,force:true});}
});
