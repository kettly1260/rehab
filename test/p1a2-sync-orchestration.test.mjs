import * as fieldPolicy from '../storage/sync-field-policy-pure.js';
// Read-only sync orchestration fault contract. Real sync.js in VM; mocked storage/transport,
// not a substitute for native IDB CAS integration. No network, no real user data.
import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const code=readFileSync(new URL('../sync.js',import.meta.url),'utf8');
const copy=x=>JSON.parse(JSON.stringify(x));
const localAdvice=Array.from({length:67},(_,i)=>({id:'local-chat-'+i,role:'user',content:'synthetic '+i,updatedAt:i+100,deleted:i===0}));
const localDb={schemaVersion:3,lastModified:1234,syncMeta:{},history:[{id:'local-history',updatedAt:100}],health:{aiAdviceChat:localAdvice.slice(-50),weights:[{id:'local-weight',updatedAt:100,kg:70}]}};
const remoteChat={id:'remote-chat',role:'assistant',content:'remote synthetic',updatedAt:900};
const remoteHistory={id:'remote-history',updatedAt:900};
const manifest={snapshotTs:900,lastIncrementalTs:901,entities:{aiAdviceChat:{windows:[901]}}};
const remoteDb={schemaVersion:3,history:[remoteHistory],health:{aiAdviceChat:[],weights:[]}};
const inc={entity:'aiAdviceChat',ts:901,records:[remoteChat]};
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
/** @param {{fault?:string,onGet?:(path:string,context:any)=>any,flushGate?:(count:number)=>any}} [options] */
function setup({fault='',onGet,flushGate}={}){
 const log=[],calls=[],puts=[],status=[],db=copy(localDb),advice=copy(localAdvice),durable=copy({...localDb,health:{...localDb.health,aiAdviceChat:localAdvice}});
 let flushCount=0,dirty=false,fail=false,revision=0,commits=0;
 const state={durable,advice,db,cfg:/** @type {any} */ (null)};
 const data={cfg:{mode:'webdav',solSyncSpace:'isolated-v2',dav:{url:'https://invalid.example',path:'synthetic'}},SCHEMA_VERSION:3,db,DB_KEY:'rehab_pro_universal_db',CFG_KEY:'rehab_pro_universal_cfg',
  normalizeDb(){},render(){log.push('render');},touchRecord(){},
  save(opts){dirty=true;log.push(['save',opts]);},
  async flush(){
    flushCount++;log.push(['flush',flushCount,dirty]);
    if(flushGate)await flushGate(flushCount);
    if((fault==='start'&&flushCount===1)||(fault==='commit'&&dirty)||(fault==='cursor'&&dirty&&data.db.syncMeta?.appliedManifest)||fail){
      throw Object.assign(new Error('synthetic stale write rejected'),{code:'STALE_WORKING_SNAPSHOT'});
    }
    if(dirty){state.durable=copy(data.db);dirty=false;log.push('durable');}
  }
 };
 state.cfg=copy(data.cfg);
 const alerts=[];
 const adapter={
  snapshotCas:true,
  async readTrustedSnapshot(_key,cfgKey=''){log.push('trusted-read');if(fault==='read')throw Error('synthetic authority read rejected');return{snapshot:copy(state.durable),revision,...(cfgKey?{cfg:copy(state.cfg)}:{})};},
  async assertTrustedRevision(_,expected){if(expected!==revision||fault==='stale-read')throw Error('synthetic stale write rejected');},
  async commitStagedSnapshot(_,{expectedLive,expectedRevision,next,stillCurrent,reconcile,cfgKey,expectedCfg,nextCfg}){
   log.push('staged-commit');
   if(expectedLive!==data.db||expectedRevision!==revision||!stillCurrent()||fault==='commit'||fault==='cursor'&&next.syncMeta?.appliedManifest)throw Object.assign(Error('synthetic stale write rejected'),{code:'STALE_WORKING_SNAPSHOT'});
   if(cfgKey&&JSON.stringify(expectedCfg)!==JSON.stringify(state.cfg))throw Error('synthetic cfg fence rejected');
   state.durable=copy(next);state.advice=copy(next.health.aiAdviceChat);if(cfgKey)state.cfg=copy(nextCfg);revision++;commits++;
   if(fault==='reconcile')return{reconciled:false,durable:true,revision};
   return{reconciled:reconcile(copy(next),cfgKey?copy(nextCfg):undefined)===true,durable:true,revision};
  }
 };
 Object.assign(data,{
   resolveStorageAdapter:()=>adapter,
   captureSyncFence:()=>({live:data.db,serialized:JSON.stringify(data.db),cfg:JSON.stringify(data.cfg)}),
   isSyncFenceCurrent:f=>f.live===data.db&&f.serialized===JSON.stringify(data.db)&&f.cfg===JSON.stringify(data.cfg)
 });
 const window={syncUi:{setStatus(a,b){status.push([a,b]);},toggleFields(){}},adviceCollections:{
   async getAll(){log.push('cold-read');return copy(state.advice);},
   async putMany(rows){log.push('RAW-ADVICE-WRITE');state.advice=copy(rows);puts.push(copy(rows));}
 },syncPure:{...fieldPolicy},syncAdapters:{
   async davReq(method,path,body,headers){
    calls.push({method,path,body,headers});
    if(method==='PUT')return new Response(null,{status:201});
    await onGet?.(path,{data,log,state,fail:()=>{fail=true;}});
    const obj=path==='manifest.json'?manifest:path==='rehab_pro_data.json'?remoteDb:path==='incremental/aiAdviceChat/901.json'?inc:null;
    return obj?Response.json(obj,{headers:{ETag:'"fixture"'}}):new Response(null,{status:404});
   }
 }};
 const context={window,data,TextEncoder,crypto:webcrypto,console,alert(message){alerts.push(message);},confirm:()=>true,clearTimeout(){},setTimeout(){log.push('schedule');}};
 vm.runInNewContext(code,context);
 window.sync.delay=async()=>{};
 return {data,state,window,log,calls,puts,status,adapter,alerts,get commits(){return commits;}};
}
const opts={quiet:true,rethrow:true};
test('initial flush failure blocks all transport writes/reads',async()=>{
 const c=setup({fault:'start'});await assert.rejects(c.window.sync.pushChanges(opts),/synthetic stale/);assert.equal(c.calls.length,0);assert.equal(c.puts.length,0);
});
test('failed full pull must not persist raw cold advice or advance local cursor',async()=>{
 const c=setup({fault:'commit'}),before=copy(c.state.durable),rows=copy(c.state.advice);
 await assert.rejects(c.window.sync.pullChanges(opts),/synthetic stale/);
 assert.deepEqual(c.state.durable,before,'durable DB unchanged');
 assert.equal(c.puts.length,0,'no direct row writes before durable full CAS');
 assert.deepEqual(c.state.advice,rows,'cold advice incl tombstones unchanged');
 assert.equal(c.data.db.syncMeta?.appliedManifest,undefined);
 assert.equal(c.calls.filter(x=>x.method==='PUT').length,0);
});
test('failed cursor commit must not announce successful pull before durable ACK',async()=>{
 const c=setup({fault:'cursor'});await assert.rejects(c.window.sync.pullChanges(opts),/synthetic stale/);
 assert.notEqual(c.status.at(-1)?.[0],'cloud','no success status after local cursor/metadata commit rejection');
 assert.equal(c.status.some(([a,b])=>a==='cloud'&&b==='拉取完成'),false,'cannot ever show premature pull-success status');
 assert.equal(c.commits,0);
});
test('successful pull preserves cold history and suppresses network echo',async()=>{
 const c=setup();const r=await c.window.sync.pullChanges(opts);assert.equal(r.ok,true);
 // Baseline exposes a split: raw rows in advice store, trimmed metadata fake persisted. Candidate
 // native integration must commit complete rows plus cursor in one transaction; this VM models full DB.
 assert.equal(c.puts.length,0,'no raw row writes');
 assert.equal(c.commits,1,'complete data + cursor in one staged commit');
 const rows=c.state.durable.health.aiAdviceChat;
 assert.equal(rows.length,localAdvice.length+1);assert.ok(rows.some(x=>x.id==='local-chat-0'&&x.deleted));
 assert.ok(rows.some(x=>x.id===remoteChat.id));assert.ok(c.state.durable.syncMeta.appliedManifest);
 assert.ok(c.state.durable.history.some(x=>x.id==='local-history'));
 assert.ok(c.state.durable.history.some(x=>x.id==='remote-history'));
 assert.equal(c.calls.filter(x=>x.method==='PUT').length,0);
});

test('clean authority read failure rejects push before network or partial payload',async()=>{
 const c=setup({fault:'read'});await assert.rejects(c.window.sync.pushChanges(opts),/authority read rejected/);assert.equal(c.calls.length,0);assert.equal(c.commits,0);
});
test('same-tab draft mutation during remote download aborts detached pull, retains prior live identity',async()=>{
 const c=setup({onGet(path,{data}){if(path.includes('incremental/'))data.db.health.weights.push({id:'unsaved',kg:71});}});
 const live=c.data.db, before=copy(c.state.durable);
 await assert.rejects(c.window.sync.pullChanges(opts),/数据已改变/);
 assert.equal(c.data.db,live);assert.ok(live.health.weights.some(x=>x.id==='unsaved'));assert.deepEqual(c.state.durable,before);assert.equal(c.commits,0);assert.equal(c.puts.length,0);
});
test('durable staged ACK with refused live reconciliation does not claim successful pull',async()=>{
 const c=setup({fault:'reconcile'}),live=c.data.db;
 await assert.rejects(c.window.sync.pullChanges(opts),/本页有更新的草稿/);
 assert.equal(c.data.db,live);assert.equal(c.commits,1);assert.ok(c.state.durable.syncMeta.appliedManifest);assert.equal(c.status.some(([a])=>a==='cloud'),false);
});

test('remote successful manifest but local metadata commit rejection is explicitly partial, not cloud success',async()=>{
 const c=setup({fault:'commit'});
 c.window.sync.ensureConditionalWrites=async()=>{c.window.sync._verifiedTarget=c.window.sync.targetIdentity();return true;};
 c.window.sync.randomId=()=> '00000000000000000000000000000000';
 await assert.rejects(c.window.sync.pushChanges(opts),/云端清单可能已提交.*本机同步回执未保存/);
 assert.ok(c.calls.some(x=>x.method==='PUT'&&x.path==='manifest.json'));
 assert.equal(c.commits,0);assert.equal(c.status.some(([a])=>a==='cloud'),false);
 assert.equal(c.data.db.syncMeta.appliedManifest,undefined);
});

test('foreign revision change after capture stops payload and manifest writes',async()=>{
 const c=setup({fault:'stale-read'});
 c.window.sync.ensureConditionalWrites=async()=>{c.window.sync._verifiedTarget=c.window.sync.targetIdentity();return true;};
 await assert.rejects(c.window.sync.pushChanges(opts),/synthetic stale write rejected/);
 assert.equal(c.calls.filter(x=>x.method==='PUT').length,0);
});

test('failed config transaction keeps old target and scoped pending queue, no successful alert or PUT',async()=>{
 const c=setup({fault:'commit'});
 const queue=[{kind:'fresh-push',scope:'old',reason:'retry'}];
 c.data.db.syncMeta.pendingQueue=copy(queue);c.state.durable.syncMeta.pendingQueue=copy(queue);
 const before=copy(c.state.durable),cfg=copy(c.data.cfg),live=c.data.db;
 c.window.syncUi.readConfigForm=x=>({...x,dav:{url:'https://new.invalid/',path:'new'}});
 const result=await c.window.sync.saveConfig();
 assert.equal(result.ok,false);assert.equal(c.data.db,live);assert.deepEqual(c.data.cfg,cfg);assert.deepEqual(c.state.cfg,cfg);
 assert.deepEqual(c.state.durable,before);assert.deepEqual(c.data.db.syncMeta.pendingQueue,queue);
 assert.equal(c.calls.length,0);assert.equal(c.alerts.some(x=>x==='配置已本地保存'),false);
});

test('config target + heldQueue commit together, success only after local ACK, no upload',async()=>{
 const c=setup(),queue=[{kind:'fresh-push',scope:'old',reason:'retry'}];
 c.data.db.syncMeta.pendingQueue=copy(queue);c.state.durable.syncMeta.pendingQueue=copy(queue);
 c.window.syncUi.readConfigForm=x=>({...x,dav:{url:'https://new.invalid/',path:'new'}});
 const result=await c.window.sync.saveConfig();assert.equal(result.ok,true);assert.equal(c.commits,1);
 assert.equal(c.state.cfg.dav.url,'https://new.invalid/');assert.deepEqual(c.state.cfg,c.data.cfg);
 assert.deepEqual(c.state.durable.syncMeta.heldQueue,queue);assert.deepEqual(c.state.durable.syncMeta.pendingQueue,[]);
 assert.deepEqual(c.data.db.syncMeta.heldQueue,queue);assert.equal(c.calls.length,0);assert.equal(c.alerts.at(-1),'配置已本地保存');
});
