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

test('actual Coach draft isolation, native IME, route-owned resize and exact initial ACK consumption', {timeout:120000}, async()=>{
    const tmp=await mkdtemp(path.join(root,'.tmp-p1b-coach-composer-'));
    let browser,preview,context;
    try {
        const release=path.join(tmp,'release');await prepareWebRelease(root,release);preview=await startCoachPreview(release);({browser}=await launchAuditBrowser(chromium));
        context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});const errors=[],external=[];
        await context.route(url=>url.origin!==preview.origin,r=>{if(['fetch','xhr'].includes(r.request().resourceType()))external.push(new URL(r.request().url()).origin);return r.abort();});
        await context.addInitScript(origin=>{if(location.origin===origin&&!localStorage.getItem('storageVersion'))localStorage.setItem('storageVersion','4');},preview.origin);
        const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
        const ready=()=>page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb'&&window.data._coachSessions&&document.getElementById('advicePrompt'));
        await page.goto(preview.url('ai-coach'));await ready();
        const input=page.locator('#advicePrompt'),send=page.locator('#adviceSendBtn');
        const a=await page.evaluate(()=>window.data._coachSessions.currentSessionId());await input.fill('甲会话原始草稿');
        const b=await page.evaluate(async()=>{await window.data._coachSessions.newSession();return window.data._coachSessions.currentSessionId();});assert.notEqual(a,b);await input.fill('乙会话原始草稿');
        await page.reload();await ready();assert.equal(await input.inputValue(),'乙会话原始草稿');assert.equal(await page.evaluate(()=>window.data._coachSessions.currentSessionId()),b);
        await input.fill('');await page.reload();await ready();assert.equal(await input.inputValue(),'');assert.equal(await page.evaluate(()=>window.data._coachSessions.currentSessionId()),b);
        await page.evaluate(a=>window.data._coachSessions.switchTo(a),a);assert.equal(await input.inputValue(),'甲会话原始草稿');await page.evaluate(b=>window.data._coachSessions.switchTo(b),b);
        const key=await page.evaluate(()=>window.data.DRAFT_KEY+':'+window.data._coachSessions.currentSessionId());const stored=()=>page.evaluate(k=>sessionStorage.getItem(k),key);
        await input.fill('已提交');await input.focus();await input.evaluate(el=>el.setSelectionRange(el.value.length,el.value.length));
        const cdp=await context.newCDPSession(page);const composition=text=>cdp.send('Input.imeSetComposition',{text,selectionStart:text.length,selectionEnd:text.length});
        await composition('nihao');assert.equal(await stored(),'已提交');assert.equal(await send.isDisabled(),true);await page.evaluate(()=>window.data.captureAdviceDraft());assert.equal(await stored(),'已提交');assert.equal(await page.evaluate(()=>window.data.sendAiAdvice()),false);
        await composition('');assert.equal(await stored(),'已提交');assert.equal(await send.isEnabled(),true);
        await composition('nihao');await cdp.send('Input.insertText',{text:'你好'});assert.equal(await stored(),'已提交你好');assert.equal(await send.isEnabled(),true);
        // Changing route cancels ownership of the old composer; no stale interim text may survive.
        await composition('ceshi');assert.equal(await stored(),'已提交你好');await page.goto(preview.url('today'));await page.waitForFunction(()=>document.querySelector('.page.active')?.id==='today');
        assert.equal(await stored(),'已提交你好');await page.goto(preview.url('ai-coach'));await ready();assert.equal(await input.inputValue(),'已提交你好');await cdp.detach();
        await input.fill('合成文本\n'.repeat(30));await page.waitForFunction(()=>{const el=document.getElementById('advicePrompt');return el.classList.contains('is-scrollable')&&parseInt(el.style.height)===160;});
        await input.fill('短');await page.waitForFunction(()=>{const el=document.getElementById('advicePrompt');return !el.classList.contains('is-scrollable')&&parseInt(el.style.height)===44;});
        await page.evaluate(async()=>{const d=window.data;d.save({render:false,sync:false});await d.flush({sync:false});await d.ensureAiRuntime();const profileId='fixture',provider='openai-responses';window.ai.cfg.enabled=true;window.ai.cfg.profiles=[{id:profileId,name:'Synthetic',provider,baseUrl:'https://mock.invalid/v1',model:'gemma-fixture'}];window.ai.cfg.activeProfileId=profileId;window.ai.keyMap={[profileId]:'fake-synthetic-only'};window.ai.models=[{id:'gemma-fixture',profileId,provider,capabilities:{text:true}}];window.ai.cfg.taskRoutes={'advice.chat':{primary:{profileId,modelId:'gemma-fixture'},fallbackMode:'manual'}};d.adviceContextMode='none';if(!window.adviceCollections?.putCoachTurn)await window.loadAppScript('storage/idb-advice-collections');const orig=window.adviceCollections.putCoachTurn;let held=false,release;const gate=new Promise(r=>release=r);window.__release=release;window.adviceCollections.putCoachTurn=async function(...args){if(!held){held=true;window.__held=true;await gate;}return orig.apply(this,args);};window.__calls=0;window.ai.runStream=(_task,_messages,_max,onToken)=>{window.__calls++;onToken('合成回答','合成回答');return new Promise(resolve=>{window.__complete=()=>resolve({text:'合成回答',meta:{finishReason:'stop'}});});};});
        const attach=async name=>{await page.locator('#adviceFileInput').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from('synthetic attachment body')});await page.waitForFunction(name=>window.data._adviceAttachments?.some(a=>a.name===name&&a.status==='ready'),name);};
        await input.fill('');await attach('sent.txt');assert.equal(await send.isEnabled(),true);await input.fill('原发送问题');await page.getByRole('button',{name:'发送问题',exact:true}).click();
        await page.waitForFunction(()=>window.__held&&window.data._adviceInitialSaving);const ids=await page.evaluate(()=>{const d=window.data,p=d.db.health.aiAdviceChat.find(x=>x.id===d._activeAdvicePendingId);return [p.replyToId,p.id];});
        await input.fill('下一条草稿');await attach('next.txt');await input.focus();await input.evaluate(el=>el.setSelectionRange(1,3));await page.evaluate(()=>window.__release());await page.waitForFunction(()=>!!window.__complete);
        assert.equal(await input.inputValue(),'下一条草稿');assert.equal(await stored(),'下一条草稿');assert.deepEqual(await input.evaluate(el=>[document.activeElement===el,el.selectionStart,el.selectionEnd]),[true,1,3]);
        assert.deepEqual(await page.evaluate(()=>window.data._adviceAttachments.map(a=>a.name)),['next.txt']);assert.equal(await page.evaluate(()=>Object.values(sessionStorage).some(x=>x.includes('synthetic attachment body'))),false);
        await page.evaluate(()=>window.__complete());await page.waitForFunction(()=>!window.data._adviceSending&&!window.data._activeAdvicePendingId);let rows=[];const deadline=Date.now()+15000;while(Date.now()<deadline){rows=await page.evaluate(ids=>window.adviceCollections.getByIds(ids),ids);if(rows.length===2&&rows.find(r=>r.id===ids[1])?.pending===false)break;await page.waitForTimeout(100);}
        assert.equal(rows.find(r=>r.id===ids[0])?.content,'原发送问题');assert.equal(rows.find(r=>r.id===ids[1])?.content,'合成回答');assert.equal(rows.find(r=>r.id===ids[1])?.pending,false);assert.equal(await input.inputValue(),'下一条草稿');assert.equal(await page.evaluate(()=>window.__calls),1);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    }finally{await context?.close();await browser?.close();await preview?.close();await rm(tmp,{recursive:true,force:true});}
});
