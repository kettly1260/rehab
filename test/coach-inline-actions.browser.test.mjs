// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const answer=Array.from({length:26},(_,i)=>'长篇测试第'+i+'段，模拟阅读后检查底部操作按钮。').join('\n\n');
for(const [width,height,mobile] of [[390,844,true],[1180,820,false]]) {
 test('long message inline actions remain usable after scrolling at '+width+'px',{timeout:65000},async()=>{
  const parent=path.join(root,'.tmp');await mkdir(parent,{recursive:true});const stage=await mkdtemp(path.join(parent,'coach-inline-actions-'));
  let browser,preview,context;
  try{
   const pack=path.join(stage,'app');await prepareWebRelease(root,pack);preview=await startCoachPreview(pack);
   ({browser}=await launchAuditBrowser(chromium));
   context=await browser.newContext({viewport:{width,height},hasTouch:mobile,isMobile:mobile,serviceWorkers:'block',reducedMotion:'reduce'});
   const requests=[],errors=[];await context.route(url=>url.origin!==preview.origin,async route=>{requests.push(route.request().url());await route.abort();});
   await context.addInitScript(answer=>{localStorage.setItem('storageVersion','4');const at0=Date.now()-86400000;const rows=[{id:'inline-user',role:'user',content:'模拟问题',at:new Date(at0).toISOString(),updatedAt:at0},{id:'inline-answer',role:'assistant',content:answer,at:new Date(at0+1000).toISOString(),updatedAt:at0+1000}];localStorage.setItem('rehab_pro_universal_db',JSON.stringify({schemaVersion:1,lastModified:at0,actions:[],routines:[],history:[],health:{aiAdviceChat:rows}}));Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}},configurable:true});},answer);
   const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
   await page.goto(preview.url('ai-coach'));await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data?._coachSessions);
   const bubble=page.locator('[data-advice-id="inline-answer"]');await bubble.waitFor();
   const actions=bubble.locator('.advice-bubble-actions');
   assert.equal(await bubble.getByRole('button',{name:'消息操作'}).count(),0);
   for(const name of ['复制','重试','删除','查看回答详情与快照依据'])assert.equal(await actions.getByRole('button',{name,exact:true}).count(),1);
   const user=page.locator('[data-advice-id="inline-user"]');
   for(const name of ['复制','编辑重问','删除'])assert.equal(await user.getByRole('button',{name,exact:true}).count(),1);
   const geometry=await actions.evaluate(el=>({display:getComputedStyle(el).display,top:el.getBoundingClientRect().top,bodyBottom:el.closest('.advice-bubble').querySelector('.advice-bubble-content').getBoundingClientRect().bottom,buttons:[...el.querySelectorAll('button')].map(b=>b.getBoundingClientRect().width)}));
   assert.equal(geometry.display,'flex');assert.ok(geometry.top>=geometry.bodyBottom);assert.ok(geometry.buttons.every(w=>w>=32&&w<=40),JSON.stringify(geometry));
   await page.evaluate(()=>{document.getElementById('ai-coach').scrollTop=0;});
   const before=await page.evaluate(()=>document.getElementById('ai-coach').scrollTop);
   if(mobile){
    const client=await page.context().newCDPSession(page);const x=180,y=590;
    await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});for(let i=1;i<=8;i++){await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-i*42}]});await page.waitForTimeout(20);}await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await client.detach();
   }else{await page.mouse.move(650,380);await page.mouse.wheel(0,550);}
   await page.waitForTimeout(300);assert.ok(await page.evaluate(()=>document.getElementById('ai-coach').scrollTop)>before,'real reading scroll');
   await actions.getByRole('button',{name:'复制',exact:true}).click();assert.equal(await page.evaluate(()=>window.copied),answer);
   await actions.getByRole('button',{name:'查看回答详情与快照依据',exact:true}).click();
   const details=page.locator(mobile?'#tc-context-drawer[open]':'#tc-evidence');
   await details.waitFor({state:'visible'});
   if(mobile){await page.getByRole('button',{name:'关闭分析依据'}).click();await page.waitForFunction(()=>!window.navStack?._suppress);}
   await actions.getByRole('button',{name:'删除',exact:true}).click();
   await bubble.waitFor({state:'detached'});await user.waitFor({state:'attached'});await page.waitForFunction(()=>window.data.db.health.aiAdviceChat.find(row=>row.id==='inline-answer')?.deleted===true);
   assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  }finally{await context?.close();await browser?.close();await preview?.close();await rm(stage,{recursive:true,force:true});}
 });
}
