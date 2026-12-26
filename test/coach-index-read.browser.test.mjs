// @ts-nocheck -- browser-only synthetic native IDB hooks and runtime imports.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {chromium} from 'playwright';
import {launchAuditBrowser} from './helpers/browser-launch.mjs';
const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
const key='rehab_pro_universal_db', A='a'.repeat(32), B='b'.repeat(32);
test('native Coach index coalesces only verified authority and discards cross-tab/restore stale reads', {timeout:90000},async()=>{
 const server=createServer(async(req,res)=>{const u=new URL(req.url||'/','http://localhost');if(u.pathname==='/')return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><script src="/storage/idb.js"></script><script src="/storage/idb-advice-collections.js"></script>');const file=path.resolve(root,'.'+u.pathname);if(!file.startsWith(root+path.sep))return res.writeHead(403).end();try{return res.writeHead(200,{'content-type':'text/javascript'}).end(await readFile(file));}catch{return res.writeHead(404).end();}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(undefined)));const address=server.address();assert.ok(address&&typeof address==='object');const origin='http://127.0.0.1:'+address.port;let browser,ctx;
 try{
  ({browser}=await launchAuditBrowser(chromium));ctx=await browser.newContext({serviceWorkers:'block'});await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());const a=await ctx.newPage(),b=await ctx.newPage(),errors=[];a.on('pageerror',e=>errors.push(e.message));b.on('pageerror',e=>errors.push(e.message));await a.goto(origin);await b.goto(origin);
  await a.evaluate(async({key,A})=>{const w=window,db=await w.storageIdb.open(),tx=db.transaction(['kv','ai_messages'],'readwrite'),done=new Promise((r,j)=>{tx.oncomplete=r;tx.onabort=()=>j(tx.error)});tx.objectStore('kv').put(A,key+':working-revision-v1');tx.objectStore('ai_messages').put({id:'old',role:'user',coachSessionId:'test',content:'old original',updatedAt:1});await done;
   const {createCoachSessionRepository}=await import('/src/features/coach/session-data.js');const store=w.adviceCollections,orig=store.getSessionIndexRows.bind(store);const state=w.__coachIndexTest={calls:[],holds:[],repos:[],out:{}};
   store.getSessionIndexRows=function(database){const item={name:database?.name,done:false};state.calls.push(item);const native=orig(database);return native.then(rows=>new Promise(resolve=>{item.done=true;state.holds.push(()=>resolve(rows));}));};
   state.repo=()=>createCoachSessionRepository({getStore:()=>store,getStorage:()=>w.storageIdb,key});state.run=(name,repo,signal)=>{repo.getPage('test',{edge:'oldest',signal}).then(x=>{state.out[name]={ids:x.records.map(r=>r.id),body:x.records.map(r=>r.content)};},e=>{state.out[name]={error:e.name,code:e.code};});};const ctrl=new AbortController();state.ctrl=ctrl;state.run('oldView',state.repo(),ctrl.signal);state.run('live',state.repo());}, {key,A});
  await a.waitForFunction(()=>window.__coachIndexTest.holds.length===1);await a.evaluate(()=>window.__coachIndexTest.ctrl.abort());await a.waitForFunction(()=>window.__coachIndexTest.out.oldView?.error==='AbortError');assert.equal(await a.evaluate(()=>window.__coachIndexTest.calls.length),1);
  await b.evaluate(async({key,B})=>{const db=await window.storageIdb.open(),tx=db.transaction(['kv','ai_messages'],'readwrite'),done=new Promise((r,j)=>{tx.oncomplete=r;tx.onabort=()=>j(tx.error)});tx.objectStore('kv').put(B,key+':working-revision-v1');tx.objectStore('ai_messages').put({id:'old',role:'user',coachSessionId:'test',content:'old original',deleted:true,updatedAt:2});tx.objectStore('ai_messages').put({id:'new',role:'user',coachSessionId:'test',content:'new committed',updatedAt:3});await done;},{key,B});
  await a.evaluate(()=>{const s=window.__coachIndexTest;s.run('fresh',s.repo());});await a.waitForFunction(()=>window.__coachIndexTest.holds.length===2);await a.evaluate(()=>window.__coachIndexTest.holds[0]());await a.waitForTimeout(150);assert.equal(await a.evaluate(()=>window.__coachIndexTest.calls.length),2);await a.evaluate(()=>window.__coachIndexTest.holds[1]());await a.waitForFunction(()=>window.__coachIndexTest.out.live&&window.__coachIndexTest.out.fresh);const out=await a.evaluate(()=>window.__coachIndexTest.out);assert.deepEqual(out.live,{ids:['new'],body:['new committed']});assert.deepEqual(out.fresh,out.live);
  await a.evaluate(()=>{
   const s=window.__coachIndexTest,store=window.adviceCollections,original=store.getByIds.bind(store);
   s.bodyHolds=[];s.bodyCalls=[];store.getByIds=async ids=>{s.bodyCalls.push(ids);const rows=await original(ids);if(s.bodyCalls.length===1)return new Promise(resolve=>s.bodyHolds.push(()=>resolve(rows)));return rows;};
   s.run('bodyRetry',s.repo());
  });
  await a.waitForFunction(()=>window.__coachIndexTest.holds.length===3);
  await a.evaluate(()=>window.__coachIndexTest.holds[2]());
  await a.waitForFunction(()=>window.__coachIndexTest.bodyHolds.length===1);
  await b.evaluate(async({key})=>{
   const db=await window.storageIdb.open(),tx=db.transaction(['kv','ai_messages'],'readwrite'),done=new Promise((r,j)=>{tx.oncomplete=r;tx.onabort=()=>j(tx.error)});
   tx.objectStore('kv').put('c'.repeat(32),key+':working-revision-v1');
   tx.objectStore('ai_messages').put({id:'new',role:'user',coachSessionId:'test',content:'new committed',deleted:true,updatedAt:4});
   tx.objectStore('ai_messages').put({id:'latest',role:'user',coachSessionId:'test',content:'latest committed',updatedAt:5});
   await done;
  },{key});
  await a.evaluate(()=>window.__coachIndexTest.bodyHolds[0]());
  await a.waitForFunction(()=>window.__coachIndexTest.holds.length===4);
  await a.evaluate(()=>window.__coachIndexTest.holds[3]());
  await a.waitForFunction(()=>window.__coachIndexTest.out.bodyRetry);
  const bodyProof=await a.evaluate(()=>({result:window.__coachIndexTest.out.bodyRetry,calls:window.__coachIndexTest.bodyCalls}));
  assert.deepEqual(bodyProof,{result:{ids:['latest'],body:['latest committed']},calls:[['new'],['latest']]});
  await a.evaluate(()=>{const s=window.__coachIndexTest;s.run('restoring',s.repo());});await a.waitForFunction(()=>window.__coachIndexTest.holds.length===5);await b.evaluate(async()=>{const db=await window.storageIdb.open(),tx=db.transaction('kv','readwrite'),done=new Promise((r,j)=>{tx.oncomplete=r;tx.onabort=()=>j(tx.error)});tx.objectStore('kv').put({name:'synthetic-next'},'__rehabLocalRestoreNext');await done;});await a.evaluate(()=>window.__coachIndexTest.holds[4]());await a.waitForFunction(()=>window.__coachIndexTest.out.restoring);assert.equal(await a.evaluate(()=>window.__coachIndexTest.out.restoring.code),'STALE_COACH_INDEX');assert.equal(await a.evaluate(()=>window.__coachIndexTest.calls.length),5);assert.deepEqual(errors,[]);
 }finally{await ctx?.close();await browser?.close();await new Promise(r=>server.close(()=>r(undefined)));}
});
