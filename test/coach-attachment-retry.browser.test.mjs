// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { syntheticHeicBase64 } from './fixtures/goal-synthetic-heic.mjs';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const app = 'http://127.0.0.1:38639';
const gateway = 'https://attachment-retry.invalid';
const root = fileURLToPath(new URL('../', import.meta.url));
const mime = { '.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2' };
const ORIGINAL_TEXT = 'SYNTHETIC_ORIGINAL_ATTACHMENT_6139';
const OTHER_TEXT = 'SYNTHETIC_UNRELATED_DRAFT_6118';

for (const width of [390,1180]) test('Coach attachment retries preserve original wire payload, explicit reselect after reload '+width, { timeout:100000 }, async()=>{
    const {browser}=await launchAuditBrowser(chromium);
    const context=await browser.newContext({viewport:{width,height:840},isMobile:width===390,hasTouch:width===390,serviceWorkers:'block'});
    const calls=[], outside=[], errors=[];
    let fail=false;
    await context.route('**/*',async route=>{
        const req=route.request(),url=new URL(req.url());
        if(url.origin===gateway && url.pathname==='/v1/chat/completions'){
            const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST, OPTIONS'};
            if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
            const body=req.postDataJSON(); const parts=body.messages.at(-1).content;
            calls.push({model:body.model,images:Array.isArray(parts)?parts.filter(p=>p.type==='image_url').map(p=>p.image_url.url):[], text:Array.isArray(parts)?parts.find(p=>p.type==='text')?.text:parts});
            if(fail)return route.fulfill({status:400,headers,contentType:'application/json',body:JSON.stringify({error:{message:'synthetic fixture failure'}})});
            const text='合成回答 '+calls.length;
            if(body.stream)return route.fulfill({headers,contentType:'text/event-stream',body:'data: '+JSON.stringify({choices:[{index:0,delta:{content:text},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n'});
            return route.fulfill({headers,contentType:'application/json',body:JSON.stringify({choices:[{message:{content:text},finish_reason:'stop'}]})});
        }
        if(url.origin!==app){if(['xhr','fetch'].includes(req.resourceType()))outside.push(url.origin);return route.abort();}
        const file=path.resolve(root,'.'+url.pathname);
        if(path.relative(root,file).startsWith('..'))return route.abort();
        try{return route.fulfill({body:await readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
    });
    const page=await context.newPage();page.setDefaultTimeout(14000);page.on('pageerror',e=>errors.push(e.message));
    await context.addInitScript(()=>localStorage.setItem('storageVersion','4'));
    async function setup(){
        await page.waitForFunction(()=>window.rehabV7?.lifecycle?.activeId==='ai-coach'&&window.data?._readyState==='ready');
        await page.evaluate(async gateway=>{
            await window.data.ensureAiRuntime();
            const {ai,data}=window;
            ai.cfg.enabled=true;ai.cfg.profiles=[{id:'attachment',name:'附件合成',provider:'openai',baseUrl:gateway+'/v1',model:'vision'}];
            ai.keyMap={attachment:'synthetic-key'};ai.cfg.activeProfileId='attachment';
            const catalog=await ai.loadModelCatalogPure();
            ai.models=[catalog.normalizeCatalogModel({id:'vision',capabilities:{text:true,vision:true}},{profileId:'attachment',baseUrl:gateway+'/v1',provider:'openai'}),
                catalog.normalizeCatalogModel({id:'text',capabilities:{text:true,vision:false}},{profileId:'attachment',baseUrl:gateway+'/v1',provider:'openai'})];
            ai.cfg.taskRoutes={'advice.chat':{primary:{profileId:'attachment',modelId:'text'},fallbackMode:'manual',network:{mode:'off'}},
                'advice.vision':{primary:{profileId:'attachment',modelId:'vision'},fallbackMode:'manual',network:{mode:'off'}}};
            data.adviceContextMode='none';
            data.rerenderAdvicePanel();
        },gateway);
    }
    const png=async color=>Buffer.from(await page.evaluate(color=>{
        const c=document.createElement('canvas');c.width=44;c.height=56;const g=c.getContext('2d');g.fillStyle=color;g.fillRect(0,0,44,56);return c.toDataURL().split(',')[1];
    },color),'base64');
    const exact=async expected=>{
        await page.waitForFunction(n=>!window.data._adviceSending&&window.data.db.health.aiAdviceChat.some(r=>r.role==='assistant'&&r.content==='合成回答 '+n),expected);
        const native=await page.evaluate(async n=>{
            const d=window.data,row=d.db.health.aiAdviceChat.find(r=>r.role==='assistant'&&r.content==='合成回答 '+n);
            const saved=await window.adviceCollections.getById(row.id);
            return {pending:saved?.pending,content:saved?.content,unsaved:!!d._adviceUnsavedReplies?.has(row.id)};
        },expected);
        assert.deepEqual(native,{pending:false,content:'合成回答 '+expected,unsaved:false});
    };
    const latestId=async()=>page.evaluate(()=>window.data.db.health.aiAdviceChat.filter(r=>r.role==='assistant'&&!r.deleted&&!r.pending&&r.versionActive!==false).at(-1).id);
    const retry=async id=>{
        const bubble=page.locator('[data-advice-id="'+id+'"]');
        // New Coach exposes direct actions. Wait for the durable reply to render rather than invoking the removed popover.
        try { await bubble.getByRole('button',{name:'重试',exact:true}).click(); } catch (error) {
            console.log('retry UI diagnostic',id,JSON.stringify(await page.evaluate(()=>({rows:window.data.db.health.aiAdviceChat.map(r=>({id:r.id,active:r.versionActive,pending:r.pending,error:r.error})), visible:[...document.querySelectorAll('[data-advice-id]')].map(el=>({id:el.dataset.adviceId,buttons:[...el.querySelectorAll('button')].map(b=>b.ariaLabel)})), sending:window.data._adviceSending}))));
            throw error;
        }
    };
    function assertWire(first, second){
        assert.equal(second.model,'vision');assert.deepEqual(second.images,first.images);
        assert.equal(second.images.length,2);assert.match(second.text,new RegExp(ORIGINAL_TEXT));assert.doesNotMatch(second.text,new RegExp(OTHER_TEXT));
        assert.match(second.text,/原创问题/);
    }
    try{
        await page.goto(app+'/index.html#/ai-coach');await setup();
        const images=[{name:'synthetic.HEIC',mimeType:'application/octet-stream',buffer:Buffer.from(syntheticHeicBase64,'base64')},{name:'blue.png',mimeType:'image/png',buffer:await png('#3244a1')}];
        const textFile={name:'example.txt',mimeType:'text/plain',buffer:Buffer.from(ORIGINAL_TEXT)};
        await page.locator('#adviceImageInput').setInputFiles(images);
        await page.waitForFunction(()=>window.data._adviceAttachments?.length===2&&window.data._adviceAttachments.every(a=>a.status==='ready'));
        assert.equal(await page.evaluate(()=>window.data._adviceAttachments[0].thumb.startsWith('data:image/jpeg;base64,/9j/')),true);
        await page.locator('#adviceFileInput').setInputFiles(textFile);
        await page.waitForFunction(()=>window.data._adviceAttachments?.length===3&&window.data._adviceAttachments.every(a=>a.status==='ready'));
        await page.locator('#advicePrompt').fill('原创问题');
        // Failed initial request must preserve both images and the original parsed text.
        fail=true;await page.locator('#adviceSendBtn').click();
        await page.waitForFunction(()=>!window.data._adviceSending&&window.data.db.health.aiAdviceChat.some(r=>r.error&&r.retryPrompt==='原创问题'));
        const failedId=await latestId();assert.equal(calls.length,1);assert.equal(calls[0].images.length,2);assert.notEqual(...calls[0].images);assert.ok(calls[0].images.every(url=>url.startsWith('data:image/jpeg;base64,/9j/')));
        fail=false;
        await page.locator('#adviceFileInput').setInputFiles({name:'draft.txt',mimeType:'text/plain',buffer:Buffer.from(OTHER_TEXT)});
        await page.waitForFunction(()=>window.data._adviceAttachments?.[0]?.status==='ready');
        await retry(failedId);await exact(2);
        assertWire(calls[0],calls[1]);
        const successfulId=await latestId();
        await retry(successfulId);await exact(3);assertWire(calls[0],calls[2]);
        assert.equal(await page.evaluate(()=>window.data._adviceAttachments[0].name),'draft.txt');
        const retryId=await latestId();
        // Incompatible text route must not send the original images as text.
        await page.evaluate(()=>{window.ai.cfg.taskRoutes['advice.vision'].primary.modelId='text';});
        await retry(retryId);await page.waitForTimeout(150);assert.equal(calls.length,3);
        await page.evaluate(()=>{window.ai.cfg.taskRoutes['advice.vision'].primary.modelId='vision';window.data.clearAdviceAttachments();});
        // Session switch must not make attachment payload available to different conversation.
        const session=await page.evaluate(()=>window.data._coachSessions.currentSessionId());
        const payloadId=await page.evaluate(id=>window.data.findAdviceMessage(-1,id).attachmentPayloadId,retryId);
        await page.evaluate(()=>window.data._coachSessions.newSession());
        assert.equal(await page.evaluate(id=>window.data.getAdviceAttachmentPayload(id),payloadId),null);
        await page.evaluate(id=>window.data._coachSessions.switchTo(id),session);
        assert.ok(await page.evaluate(id=>!!window.data.getAdviceAttachmentPayload(id),payloadId));
        // Raw attachment bytes never appear in stored conversation objects or web storage.
        assert.equal(await page.evaluate(({ORIGINAL_TEXT})=>JSON.stringify(window.data.db).includes(ORIGINAL_TEXT)||JSON.stringify(localStorage).includes(ORIGINAL_TEXT)||JSON.stringify(sessionStorage).includes(ORIGINAL_TEXT),{ORIGINAL_TEXT}),false);
        await page.reload();await setup();
        assert.equal(await page.evaluate(id=>window.data.getAdviceAttachmentPayload(id),payloadId),null);
        await page.waitForFunction(id=>document.querySelector('[data-advice-id="'+id+'"]'),retryId);
        await retry(retryId);
        await page.getByText('重新选择原附件',{exact:true}).waitFor();
        await page.getByRole('button',{name:'取消',exact:true}).last().click();assert.equal(calls.length,3);
        await retry(retryId);
        await page.locator('[data-retry-file="0"]').setInputFiles(images[0]);
        await page.locator('[data-retry-file="1"]').setInputFiles(images[1]);
        await page.locator('[data-retry-file="2"]').setInputFiles(textFile);
        await page.getByRole('button',{name:'确认并重试'}).click();await exact(4);
        assertWire(calls[0],calls[3]);
        assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
    }finally{await context.close();await browser.close();}
});
