// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)), origin='http://127.0.0.1:38647', gateway='https://coach-durable.invalid';
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
test('Coach native initial ACK gates actual wire requests and final retry only saves, stale tab keeps text and image', {timeout:100000}, async()=>{
    const {browser}=await launchAuditBrowser(chromium),ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    let page;const calls=[],errors=[],outside=[],loaded=new Map();
    try{
        await ctx.route('**/*',async route=>{
            const req=route.request(),url=new URL(req.url());
            if(url.origin===gateway&&url.pathname==='/v1/chat/completions'){
                const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST, OPTIONS'};
                if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
                const readback=await page.evaluate(async()=>window.adviceCollections.getAll());
                const body=req.postDataJSON();calls.push({body,readback});
                if(!body.stream)return route.fulfill({headers,contentType:'application/json',body:JSON.stringify({choices:[{message:{content:'真实持久化验收回答'}}]})});
                return route.fulfill({headers,contentType:'text/event-stream',body:'data: '+JSON.stringify({choices:[{index:0,delta:{content:'真实持久化验收回答'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n'});
            }
            if(url.origin!==origin){if(['fetch','xhr'].includes(req.resourceType()))outside.push(url.origin);return route.abort();}
            const file=path.resolve(root,'.'+url.pathname);if(path.relative(root,file).startsWith('..'))return route.abort();
            try{return route.fulfill({body:await readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
        });
        await ctx.addInitScript(()=>localStorage.setItem('storageVersion','4'));
        const setup = async tab => {
            tab.setDefaultTimeout(14000);tab.on('pageerror',e=>errors.push(e.message));
            await tab.goto(origin+'/index.html#/ai-coach');
            await tab.waitForFunction(()=>window.rehabV7?.lifecycle?.activeId==='ai-coach'&&window.data?._readyState==='ready');
            await tab.evaluate(async gateway=>{
                await window.data.ensureAiRuntime();const {ai,data}=window;
                ai.cfg.enabled=true;ai.cfg.profiles=[{id:'qa',name:'耐久测试',provider:'openai',baseUrl:gateway+'/v1',model:'vision'}];ai.keyMap={qa:'synthetic'};ai.cfg.activeProfileId='qa';
                const catalog=await ai.loadModelCatalogPure();ai.models=[catalog.normalizeCatalogModel({id:'vision',capabilities:{text:true,vision:true}},{profileId:'qa',baseUrl:gateway+'/v1',provider:'openai'})];
                ai.cfg.taskRoutes={'advice.chat':{primary:{profileId:'qa',modelId:'vision'},fallbackMode:'manual',network:{mode:'off'}},'advice.vision':{primary:{profileId:'qa',modelId:'vision'},fallbackMode:'manual',network:{mode:'off'}}};
                data.adviceContextMode='none';data.rerenderAdvicePanel();
                if(data._pendingPersistPromise)await data._pendingPersistPromise;
            },gateway);
        };
        page=await ctx.newPage();
        page.on('response', response=>{const name=new URL(response.url()).pathname;if(name.endsWith('/turn-persistence.js')||name.endsWith('/working-row-commit.js'))loaded.set(name,response.body());});
        await setup(page);
        await page.evaluate(async()=>{window.data.save({sync:false});await window.data.flush();});
        const png=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=40;c.height=40;c.getContext('2d').fillRect(0,0,40,40);return c.toDataURL().split(',')[1];}),'base64');
        const attach = async tab => {await tab.locator('#adviceImageInput').setInputFiles({name:'qa.png',mimeType:'image/png',buffer:png});await tab.waitForFunction(()=>window.data._adviceAttachments?.[0]?.status==='ready');};
        await attach(page);await page.locator('#advicePrompt').fill('未提交问题');
        await page.evaluate(()=>{
            window.__nativeAdvicePut=IDBObjectStore.prototype.put;window.__failMode='pending';window.__faults=0;
            IDBObjectStore.prototype.put=function(row,...args){if(this.name==='ai_messages'&&row?.role==='assistant'&&((window.__failMode==='pending'&&row.pending)||(window.__failMode==='final'&&!row.pending&&row.content==='真实持久化验收回答'))){window.__faults++;throw new DOMException('synthetic quota failure','QuotaExceededError');}return window.__nativeAdvicePut.call(this,row,...args);};
        });
        await page.locator('#adviceSendBtn').tap();
        await page.waitForFunction(()=>window.__faults===1&&!window.data._adviceSending);
        assert.equal(calls.length,0);assert.equal(await page.locator('#advicePrompt').inputValue(),'未提交问题');
        assert.equal(await page.evaluate(()=>window.data._adviceAttachments[0].name),'qa.png');
        assert.equal(await page.evaluate(async()=> (await window.adviceCollections.getAll()).some(row=>row.content==='未提交问题')),false);
        await page.evaluate(()=>window.__failMode='final');await page.locator('#adviceSendBtn').tap();
        await page.waitForFunction(()=>window.__faults===2&&!window.data._adviceSending&&window.data._adviceUnsavedReplies?.size===1).catch(async error=>{console.log('diagnostic',calls.length,await page.evaluate(()=>({faults:window.__faults,sending:window.data._adviceSending,blocked:window.data._storage.blocked,rows:window.data.db.health.aiAdviceChat.map(({role,pending,content})=>({role,pending,content})),unsaved:window.data._adviceUnsavedReplies?.size})),errors);throw error;});
        assert.equal(calls.length,1);assert.ok(calls[0].readback.some(row=>row.role==='user'&&row.content==='未提交问题'));assert.ok(calls[0].readback.some(row=>row.pending));
        const answer=page.locator('[data-advice-id]').filter({hasText:'真实持久化验收回答'});
        await answer.getByRole('button',{name:'重新保存回答'}).waitFor();
        assert.equal(await page.evaluate(async()=> (await window.adviceCollections.getAll()).some(row=>row.content==='真实持久化验收回答')),false);
        await page.evaluate(()=>{IDBObjectStore.prototype.put=window.__nativeAdvicePut;});await answer.getByRole('button',{name:'重新保存回答'}).tap();
        await page.waitForFunction(async()=>!window.data._adviceUnsavedReplies?.size&&(await window.adviceCollections.getAll()).some(row=>row.content==='真实持久化验收回答'));
        assert.equal(calls.length,1);
        // Fresh second tab shares exact committed revision; first tab advances it.
        const other=await ctx.newPage();await setup(other);await attach(other);await other.locator('#advicePrompt').fill('旧页未发送问题');
        // Second boot can legitimately normalize metadata. Rehydrate A from its
        // new durable baseline, then explicitly advance it after B's read.
        await page.reload();await page.waitForFunction(()=>window.data?._readyState==='ready');
        await page.evaluate(async()=>{if(window.data._pendingPersistPromise)await window.data._pendingPersistPromise;window.data.db.health.weeklyGoalSessions=7;window.data.save({sync:false});await window.data.flush();});
        await other.locator('#adviceSendBtn').tap();await other.waitForFunction(()=>window.data._storage.blocked&&!window.data._adviceSending);
        assert.equal(calls.length,1);assert.equal(await other.locator('#advicePrompt').inputValue(),'旧页未发送问题');assert.equal(await other.evaluate(()=>window.data._adviceAttachments[0].name),'qa.png');
        assert.equal(await page.evaluate(async()=> (await window.adviceCollections.getAll()).some(row=>row.content==='旧页未发送问题')),false);
        for(const name of ['/src/features/coach/turn-persistence.js','/storage/working-row-commit.js']){assert.ok(loaded.has(name));const body=await loaded.get(name);assert.deepEqual(body,await readFile(path.resolve(root,'.'+name)));console.log('Native Coach helper bytes',name,body.length);}
        assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
    }finally{await ctx.close();await browser.close();}
});
