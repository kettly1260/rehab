import assert from 'node:assert/strict';
import test from 'node:test';
import { createCoachIndexReader, waitForCoachRead } from '../storage/coach-index-read.js';
import { createCoachSessionRepository } from '../src/features/coach/session-data.js';
const key='rehab_pro_universal_db', stampKey=key+':working-revision-v1';
const stampA='a'.repeat(32), stampB='b'.repeat(32);
/** @returns {{promise:Promise<any>,resolve:(value:any)=>void,reject:(reason:any)=>void}} */
const deferred=()=>{let resolve=(value)=>{},reject=(reason)=>{};const promise=new Promise((r,j)=>{resolve=r;reject=j});return {promise,resolve,reject};};
async function until(fn){for(let i=0;i<50;i++){if(fn())return;await new Promise(r=>setTimeout(r,2));}assert.fail('condition did not settle');}
function authority(name='rehab_pro_storage',stamp=stampA){
 /** @type {Map<string,any>} */ const kv=new Map([[stampKey,stamp]]);
 if(name!=='rehab_pro_storage')kv.set('__rehabLocalRestoreReady',{version:1,from:'rehab_pro_storage'});
 const db={name,reads:/** @type {string[]} */ ([]),transaction(store,mode){assert.equal(store,'kv');assert.equal(mode,'readonly');const tx={objectStore(){return {get(id){db.reads.push(id);return {result:kv.get(id)};}}}};queueMicrotask(()=>tx.oncomplete());return tx;}};
 const storage={get activeDatabaseName(){return db.name},open:async()=>db};return {db,kv,storage};
}
function storeFixture(){
 const calls=[];const store={sessionIndexRevision:0,getSessionIndexRows(db){const d=deferred();calls.push({...d,db});return d.promise;},getByIds:async ids=>ids.map(id=>({id,role:'user',content:'body '+id,updatedAt:1}))};return {store,calls};
}
const reader=(s,a)=>createCoachIndexReader({getStore:()=>s,getStorage:()=>a.storage,key,cacheMs:4000});
const row=id=>({id,role:'user',updatedAt:1,titleSnippet:id});
test('same verified native handle and stamp share only in-flight read; disposed waiter aborts immediately, live view completes', async()=>{
 const a=authority(),{store,calls}=storeFixture(),old=reader(store,a),live=reader(store,a),abort=new AbortController();
 const p=old.load(abort.signal),q=live.load();await until(()=>calls.length===1);assert.equal(calls[0].db,a.db);
 const reject=assert.rejects(p,{name:'AbortError'});abort.abort();await reject;assert.equal(calls.length,1);
 calls[0].resolve([row('live')]);assert.deepEqual((await q).rows,[row('live')]);
 assert.deepEqual((await live.load()).rows,[row('live')]);assert.equal(calls.length,1,'same live reader may use verified TTL');
 const later=reader(store,a).load();await until(()=>calls.length===2);calls[1].resolve([row('later')]);assert.deepEqual((await later).rows,[row('later')],'no shared settled cache');
 assert.ok(a.db.reads.every(x=>[stampKey,'__rehabLocalRestoreNext','__rehabLocalRestoreReady',key+':backup-recovery-v1'].includes(x)),'no root metadata read');
});
test('new durable cross-tab stamp fences old scan even with unchanged local counter, exactly one retry and fresh TTL', async()=>{
 const a=authority(),{store,calls}=storeFixture(),old=reader(store,a);
 const p=old.load();await until(()=>calls.length===1);a.kv.set(stampKey,stampB);
 const fresh=reader(store,a).load();await until(()=>calls.length===2);calls[0].resolve([row('old')]);calls[1].resolve([row('new')]);
 await until(()=>calls.length>=2);if(calls.length===2)await new Promise(r=>setTimeout(r,10));if(calls.length===3)calls[2].resolve([row('new')]);
 assert.deepEqual((await p).rows,[row('new')]);assert.deepEqual((await fresh).rows,[row('new')]);assert.ok(calls.length<=3);
 const count=calls.length;a.kv.set(stampKey,'c'.repeat(32));const hit=old.load();await until(()=>calls.length===count+1);calls.at(-1).resolve([row('latest')]);assert.deepEqual((await hit).rows,[row('latest')]);
});
test('new database handle or named generation never adopts old in-flight native read',async()=>{
 const a=authority(),b=authority('rehab_pro_restore_'+'c'.repeat(32)),{store,calls}=storeFixture();
 const p=reader(store,a).load(),q=reader(store,b).load();await until(()=>calls.length===2);assert.notEqual(calls[0].db,calls[1].db);
 calls.find(x=>x.db===a.db).resolve([row('old')]);calls.find(x=>x.db===b.db).resolve([row('new')]);assert.deepEqual((await p).rows,[row('old')]);assert.deepEqual((await q).rows,[row('new')]);
});
test('restore pointer appearing mid-read blocks old result and does not re-scan invalid generation',async()=>{
 const a=authority(),{store,calls}=storeFixture(),p=reader(store,a).load();await until(()=>calls.length===1);
 a.kv.set('__rehabLocalRestoreNext',{name:'next'});calls[0].resolve([row('old')]);await assert.rejects(p,{code:'STALE_COACH_INDEX'});assert.equal(calls.length,1);
});
test('legacy unstamped reads not shared across readers; failures release flight for retry',async()=>{
 const a=authority('rehab_pro_storage',undefined);a.kv.delete(stampKey);const {store,calls}=storeFixture();
 const p=reader(store,a).load(),q=reader(store,a).load();await until(()=>calls.length===2);calls[0].resolve([row('old')]);calls[1].resolve([row('new')]);await Promise.all([p,q]);
 a.kv.set(stampKey,stampA);const r=reader(store,a),bad=r.load();await until(()=>calls.length===3);calls[2].reject(new Error('native fault'));await assert.rejects(bad,/native fault/);
 const retry=r.load();await until(()=>calls.length===4);calls[3].resolve([row('good')]);assert.deepEqual((await retry).rows,[row('good')]);
});
test('page view abort detaches selected-body wait, preserves explicit unscoped user operation and oldest paging',async()=>{
 const a=authority(),{store,calls}=storeFixture(),body=deferred(),ids=[];
 store.getByIds=keys=>{ids.push(keys);return ids.length===1?body.promise:Promise.resolve(keys.map(id=>({id,role:'user',content:id,updatedAt:1})))};
 const repo=createCoachSessionRepository({getStore:()=>store,getStorage:()=>a.storage,key});
 const ctrl=new AbortController(),p=repo.getPage('legacy',{edge:'oldest',signal:ctrl.signal});await until(()=>calls.length===1);calls[0].resolve([row('a'),row('b')]);await until(()=>ids.length===1);
 const canceled=assert.rejects(p,{name:'AbortError'});ctrl.abort();await canceled;
 const next=await repo.getPage('legacy',{edge:'oldest'});assert.equal(next.oldestId,'a');assert.equal(next.records.length,2);body.resolve([]);
});
test('already aborted waiter handles later native rejection without unhandled promise',async()=>{
 const d=deferred(),ctrl=new AbortController();ctrl.abort();await assert.rejects(waitForCoachRead(d.promise,ctrl.signal),{name:'AbortError'});d.reject(new Error('late'));await new Promise(r=>setTimeout(r,5));
});
test('multiple aborted subscribers detach listeners before rejection, while remaining subscriber completes',async()=>{
 const d=deferred(),controls=Array.from({length:6},()=>new AbortController()),removed=controls.map(()=>0);
 const waits=controls.map((ctrl,i)=>{const old=ctrl.signal.removeEventListener.bind(ctrl.signal);ctrl.signal.removeEventListener=(...args)=>{removed[i]++;return old(...args);};return waitForCoachRead(d.promise,ctrl.signal);});
 const canceled=waits.slice(0,5).map(p=>assert.rejects(p,{name:'AbortError'}));controls.slice(0,5).forEach(ctrl=>ctrl.abort('synthetic view disposed'));await Promise.all(canceled);
 assert.deepEqual(removed,[1,1,1,1,1,0]);d.resolve('fresh');assert.equal(await waits[5],'fresh');assert.deepEqual(removed,[1,1,1,1,1,1]);
});
test('new revision B can finish before disposed A; late A result or rejection cannot clear a newer flight/cache',async()=>{
 for(const fails of [false,true]){
    const a=authority(),{store,calls}=storeFixture(),old=reader(store,a),ctrl=new AbortController();const p=old.load(ctrl.signal);await until(()=>calls.length===1);const canceled=assert.rejects(p,{name:'AbortError'});ctrl.abort('view disposed');await canceled;
    a.kv.set(stampKey,stampB);const newest=reader(store,a),b=newest.load();await until(()=>calls.length===2);calls[1].resolve([row('new')]);assert.deepEqual((await b).rows,[row('new')]);
    const c=reader(store,a).load();await until(()=>calls.length===3);if(fails)calls[0].reject(new Error('retired A'));else calls[0].resolve([row('deleted-old')]);await new Promise(r=>setTimeout(r,5));
    assert.deepEqual((await newest.load()).rows,[row('new')],'B cache unchanged');const d=reader(store,a).load();await new Promise(r=>setTimeout(r,5));assert.equal(calls.length,3,'late A cannot clear C flight');calls[2].resolve([row('new')]);assert.deepEqual((await c).rows,[row('new')]);assert.deepEqual((await d).rows,[row('new')]);
 }
});

test('selected-body revision changes retry page once and never show a retired row',async()=>{
 const a=authority(),{store,calls}=storeFixture(),body=deferred(),bodies=[];
 store.getByIds=keys=>{bodies.push(keys);return bodies.length===1?body.promise:Promise.resolve(keys.map(id=>({id,role:'user',content:'body '+id,updatedAt:3})));};
 const repo=createCoachSessionRepository({getStore:()=>store,getStorage:()=>a.storage,key});
 const p=repo.getPage('legacy',{edge:'oldest'});
 await until(()=>calls.length===1);calls[0].resolve([row('old')]);await until(()=>bodies.length===1);
 a.kv.set(stampKey,stampB);body.resolve([{id:'old',role:'user',content:'retired',updatedAt:1}]);
 await until(()=>calls.length===2);calls[1].resolve([{...row('old'),deleted:true},row('new')]);
 const result=await p;assert.deepEqual(result.records.map(x=>[x.id,x.content]),[['new','body new']]);assert.deepEqual(bodies,[['old'],['new']]);assert.equal(calls.length,2);
});
test('repeated post-body drift fails closed, and disposed waiter never retries',async()=>{
 for(const dispose of [false,true]){
  const a=authority(),{store,calls}=storeFixture(),held=[],controller=new AbortController();
  store.getByIds=keys=>{const d=deferred();held.push({...d,keys});return d.promise;};
  const repo=createCoachSessionRepository({getStore:()=>store,getStorage:()=>a.storage,key});
  const p=repo.getPage('legacy',{edge:'oldest',signal:controller.signal});const rejected=assert.rejects(p,dispose?{name:'AbortError'}:{code:'STALE_COACH_INDEX'});
  await until(()=>calls.length===1);calls[0].resolve([row('first')]);await until(()=>held.length===1);
  a.kv.set(stampKey,stampB);
  if(dispose){controller.abort('view disposed');await rejected;held[0].resolve([{id:'first',role:'user'}]);await new Promise(r=>setTimeout(r,5));assert.equal(calls.length,1);continue;}
  held[0].resolve([{id:'first',role:'user'}]);await until(()=>calls.length===2);calls[1].resolve([row('second')]);await until(()=>held.length===2);
  a.kv.set(stampKey,'c'.repeat(32));held[1].resolve([{id:'second',role:'user'}]);await rejected;assert.equal(calls.length,2);
 }
});
