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

test('Profile summary explicitly loads, routes AI, and reopens offline; cold offline shows truthful retry', {timeout:120000}, async()=>{
    const temp=await mkdtemp(path.join(root,'.tmp-summary-lazy-'));
    let browser,preview,cold,warm;
    try {
        const release=path.join(temp,'release');
        await prepareWebRelease(root,release);
        preview=await startCoachPreview(release);
        ({browser}=await launchAuditBrowser(chromium));
        const profileUrl=preview.url('profile');
        const openHealth=async page=>{await page.goto(profileUrl);await tapProfileEntry(page,'health-profile','click');await page.locator('[data-tide-health]').waitFor();};
        const noSummary=page=>page.evaluate(()=>!window.dataWeeklySummary&&!performance.getEntriesByType('resource').some(r=>r.name.includes('weekly-summary.js')));
        const cached=page=>page.evaluate(async()=>{
            const name=(await caches.keys()).find(n=>n.startsWith('training-assistant-v'));
            return !!name&&!!await (await caches.open(name)).match('weekly-summary.js?v='+name.slice('training-assistant-v'.length));
        });
        const makeContext=async()=>{
            const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow'});
            await ctx.route(url=>url.origin!==preview.origin,route=>route.abort());
            return ctx;
        };
        cold=await makeContext();
        const coldPage=await cold.newPage(),coldErrors=[];
        coldPage.on('pageerror',e=>coldErrors.push(e.message));
        await openHealth(coldPage);
        await coldPage.waitForFunction(()=>navigator.serviceWorker.controller);
        assert.equal(await noSummary(coldPage),true);assert.equal(await cached(coldPage),false);
        await cold.setOffline(true);
        await coldPage.getByRole('button',{name:'训练周总结',exact:true}).click();
        await coldPage.getByText('训练总结加载失败，请联网后重试。',{exact:true}).waitFor();
        assert.equal(await coldPage.locator('#summarySheetOverlay').count(),0);
        assert.equal(await coldPage.evaluate(()=>window.data.isActionBusy?.('summary-sheet')||false),false);
        assert.deepEqual(coldErrors,[]);
        await cold.close();cold=null;

        warm=await makeContext();
        const page=await warm.newPage(),errors=[],calls=[];
        page.on('pageerror',e=>errors.push(e.message));
        await warm.route(preview.origin+'/synthetic-summary/v1/chat/completions',async route=>{
            const body=route.request().postDataJSON();
            calls.push({model:body.model,keyCorrect:route.request().headers().authorization==='Bearer synthetic-summary-key'});
            return route.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify({choices:[{delta:{content:'合成周总结'},finish_reason:null}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n'});
        });
        await openHealth(page);
        await page.waitForFunction(()=>navigator.serviceWorker.controller);
        assert.equal(await noSummary(page),true);assert.equal(await cached(page),false);
        await page.evaluate(async baseUrl=>{
            const ai=window.ai,id='summary-profile',modelId='summary-exact';
            ai.cfg.profiles=[{id,provider:'openai',baseUrl,name:'合成连接',enabled:true,model:''}];
            ai.cfg.activeProfileId=id;ai.cfg.taskRoutes={'summary.weekly':{primary:{profileId:id,modelId}}};
            ai.models=[{profileId:id,id:modelId,provider:'openai',enabled:true,capabilities:{text:true,streaming:true}}];
            ai.keyMap={[id]:'synthetic-summary-key'};
            ai.loadActiveProfileToForm();await ai.persist();await ai.persistKeyMap();await ai.persistModelCache();
        },preview.origin+'/synthetic-summary/v1');
        await page.getByRole('button',{name:'训练周总结',exact:true}).click();
        const sheet=page.locator('#summarySheetOverlay');
        await sheet.locator('#summaryWeekInput').waitFor();
        assert.equal(await page.evaluate(()=>window.data.openWeeklySummarySheet===window.dataWeeklySummary.openWeeklySummarySheet),true);
        assert.equal(await cached(page),true);
        assert.equal(calls.length,0);
        await sheet.locator('.summary-ai-actions .summary-ai-btn').first().click();
        await sheet.getByText('合成周总结',{exact:true}).waitFor({timeout:12000}).catch(async e=>{console.log('summary diag', {calls, errors, sheet:await sheet.innerText(), summary:await page.evaluate(()=>({reports:window.data.db.health.reports.map(r=>({kind:r.kind,content:r.content})), readiness:window.ai.getTaskReadiness('summary.weekly').ready}))});throw e;});
        assert.deepEqual(calls,[{model:'summary-exact',keyCorrect:true}]);
        await sheet.locator('.summary-sheet-close').click();await sheet.waitFor({state:'detached'});
        await page.getByRole('button',{name:'训练月总结',exact:true}).click();await sheet.locator('#summaryMonthInput').waitFor();
        await sheet.locator('.summary-sheet-close').click();await sheet.waitFor({state:'detached'});
        assert.deepEqual(errors,[]);
        await warm.setOffline(true);
        const offline=await warm.newPage();
        offline.on('pageerror',e=>errors.push(e.message));
        await openHealth(offline);
        await offline.getByRole('button',{name:'训练周总结',exact:true}).click();
        await offline.locator('#summarySheetOverlay #summaryWeekInput').waitFor();
        assert.equal(await offline.evaluate(()=>navigator.onLine),false);
        assert.deepEqual(calls,[{model:'summary-exact',keyCorrect:true}]);assert.deepEqual(errors,[]);
        console.log('Profile summary cold offline retry, live exact task route and cached offline summary PASS');
    } finally {await cold?.close();await warm?.close();await browser?.close();await preview?.close();await rm(temp,{recursive:true,force:true});}
});
