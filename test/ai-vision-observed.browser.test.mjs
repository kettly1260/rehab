// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const app = 'http://127.0.0.1:38638';
const primary='https://vision-observed-a.invalid';
const duplicate='https://vision-observed-b.invalid';
const root = fileURLToPath(new URL('../', import.meta.url));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

test('successful Coach image transport clears unknown warning for exact gateway/model, survives reload without claiming read verification', { timeout: 70000 }, async()=>{
    const {browser}=await launchAuditBrowser(chromium);
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const calls=[], outside=[], errors=[];
    let mode='success';
    await context.route('**/*',async route=>{
        const req=route.request(),url=new URL(req.url());
        if ([primary,duplicate].includes(url.origin) && url.pathname==='/v1/chat/completions'){
            const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST, OPTIONS'};
            if(req.method()==='OPTIONS') return route.fulfill({status:204,headers});
            const body=req.postDataJSON(),image=JSON.stringify(body.messages).includes('image_url');
            calls.push({profile:url.origin,model:body.model,image});
            const text=mode==='refusal' && image ? '我无法查看图片。' : '合成回复 '+calls.length;
            if(mode==='fallback' && url.origin===primary && image) return route.fulfill({status:503,headers,body:'{}'});
            if(body.stream){
                return route.fulfill({headers,contentType:'text/event-stream',body:`data: ${JSON.stringify({choices:[{index:0,delta:{content:text},finish_reason:'stop'}]})}\n\ndata: [DONE]\n\n`});
            }
            return route.fulfill({headers,contentType:'application/json',body:JSON.stringify({choices:[{message:{content:text},finish_reason:'stop'}]})});
        }
        if (url.origin!==app){ if(['xhr','fetch'].includes(req.resourceType())) outside.push(url.origin); return route.abort(); }
        const file=path.resolve(root,'.'+url.pathname);
        if(path.relative(root,file).startsWith('..')) return route.abort();
        try{return route.fulfill({body:await readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
    });
    const page=await context.newPage(); page.setDefaultTimeout(12000); page.on('pageerror',e=>errors.push(e.message));
    await context.addInitScript(()=>localStorage.setItem('storageVersion','4'));
    const routeSetup=async preserve=>page.evaluate(async ({primary,duplicate,preserve})=>{
        await window.data.ensureAiRuntime();
        const {ai,data}=window;
        ai.cfg.enabled=true; ai.cfg.profiles=[{id:'a',name:'接口 A',provider:'openai',baseUrl:primary+'/v1',model:'shared'},
            {id:'b',name:'接口 B',provider:'openai',baseUrl:duplicate+'/v1',model:'shared'}];
        ai.keyMap={a:'synthetic-a',b:'synthetic-b'}; ai.cfg.activeProfileId='a';
        if(!preserve){
            const catalog=await ai.loadModelCatalogPure();
            ai.models=ai.cfg.profiles.flatMap(p=>['shared','text','refused'].map(id=>catalog.normalizeCatalogModel({id,displayName:p.name+' '+id,capabilities:{text:true}},
                {profileId:p.id,baseUrl:p.baseUrl,provider:p.provider})));
            await ai.persist(); await ai.persistKeyMap();
            await ai.persistModelCache();
        }
        ai.cfg.taskRoutes={'advice.chat':{primary:{profileId:'a',modelId:'text'},fallbackMode:'manual',network:{mode:'off'}},
            'advice.vision':{primary:{profileId:'a',modelId:'shared'},fallbackMode:'manual',network:{mode:'off'}}};
        await ai.persist(); await ai.persistKeyMap();
        const orig=window.toast.show.bind(window.toast);
        window.__visionWarnings=[];
        window.toast.show=(message,...rest)=>{if(/图片输入待确认|当前模型未验证支持图片/.test(message))window.__visionWarnings.push(message);return orig(message,...rest);};
        data.rerenderAdvicePanel();
    },{primary,duplicate,preserve});
    const status=(profile='a',model='shared')=>page.evaluate(({profile,model})=>{
        const ai=window.ai, effective=ai.resolveTaskConfig('advice.vision',{primary:{profileId:profile,modelId:model}});
        const item=ai.models.find(v=>v.profileId===profile&&v.id===model);
        return {vision:effective.capabilities.vision??null,state:effective.visionInputStatus?.status,probe:item?.connectionChecks?.imageVerifiedAt||null,stored:item?.transportEvidence?.observed?.vision||null};
    },{profile,model});
    const attach=async()=>{const png=Buffer.from(await page.evaluate(()=>{
        const c=document.createElement('canvas');c.width=48;c.height=68;c.getContext('2d').fillRect(0,0,48,68);return c.toDataURL().split(',')[1];
    }),'base64');await page.locator('#adviceImageInput').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:png});
        await page.waitForFunction(()=>window.data._adviceAttachments?.[0]?.status==='ready');};
    const send=async (prompt,image=true)=>{
        if(image)await attach();
        const n=calls.length;
        await page.locator('#advicePrompt').fill(prompt);await page.locator('#adviceSendBtn').tap();
        await page.waitForFunction(n=>!window.data._adviceSending && window.data.db.health.aiAdviceChat.some(row=>row.role==='assistant'&&(row.content?.includes('合成回复 '+n)||row.content?.includes('合成回复 '+(n+1)))), n+1);
        assert.ok(calls.length>n, 'actual mocked wire request');
    };
    try{
        await page.goto(app+'/index.html#/ai-coach');
        await page.waitForFunction(()=>window.rehabV7?.lifecycle?.activeId==='ai-coach'&&window.data?._readyState==='ready');
        await routeSetup(false);
        assert.deepEqual(await status(),{vision:null,state:'unknown',probe:null,stored:null});
        await send('合成文字问题',false);
        assert.equal((await status('a','text')).stored,null);
        await send('合成附件问题');
        assert.equal((await status()).state,'observed');
        assert.equal((await status()).probe,null);
        assert.ok((await status()).stored);
        assert.equal((await status('b')).state,'unknown');
        assert.equal(await page.evaluate(()=>window.__visionWarnings.length),1);
        // Next request for same image route should not repeat unknown warning.
        await send('同连接再次发送');
        assert.equal(await page.evaluate(()=>window.__visionWarnings.length),1);
        await attach();
        await page.locator('.v7-coach-model-entry').tap();
        const badge=page.locator('#tideCoachModels').getByText('图片调用成功',{exact:true});
        await badge.waitFor();
        assert.match(await badge.getAttribute('title'),/未做专项读图校验/);
        await page.keyboard.press('Escape');
        // Image mode route with a plain refusal must remain unconfirmed.
        await page.evaluate(async()=>{window.ai.cfg.taskRoutes['advice.vision'].primary.modelId='refused';await window.ai.persist();});
        mode='refusal';
        await page.locator('#advicePrompt').fill('拒绝回复测试');
        const before=calls.length; await page.locator('#adviceSendBtn').tap();await page.waitForFunction(()=>!window.data._adviceSending && window.data.db.health.aiAdviceChat.some(row=>row.role==='assistant'&&row.content?.includes('我无法查看图片。')));
        assert.ok(calls.length>before);
        assert.equal((await status('a','refused')).stored,null);
        // Fallback only teaches the actual fallback gateway, not failed primary.
        mode='fallback';
        await page.evaluate(async()=>{window.ai.cfg.taskRoutes['advice.vision']={primary:{profileId:'a',modelId:'refused'},
            fallbackMode:'automatic',fallbacks:[{profileId:'b',modelId:'shared'}],network:{mode:'off'}};await window.ai.persist();});
        await send('备用连接测试');
        assert.equal((await status('a','refused')).stored,null);
        await page.waitForFunction(()=>JSON.parse(localStorage.getItem(window.ai.MODELS_KEY)||'[]').find(m=>m.profileId==='b'&&m.id==='shared')?.transportEvidence?.observed?.vision);
        assert.equal((await status('b')).state,'observed');
        assert.equal(calls.at(-1).profile,duplicate);
        await page.reload();
        await page.waitForFunction(()=>window.rehabV7?.lifecycle?.activeId==='ai-coach'&&window.data?._readyState==='ready');
        await routeSetup(true);
        assert.equal((await status()).state,'observed');
        assert.equal((await status('b')).state,'observed');
        assert.equal((await status()).probe,null);
        assert.equal((await status('a','refused')).state,'unknown');
        assert.deepEqual(outside,[]);
        assert.deepEqual(errors,[]);
    }finally{await context.close();await browser.close();}
});
