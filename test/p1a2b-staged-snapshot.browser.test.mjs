// @ts-nocheck
/* global storageIdb, storageCollections, adviceCollections, dataStore, storageMigrate */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const sources=['storage/idb.js','storage/idb-collections.js','storage/idb-advice-collections.js','storage/migrate.js','data-store.js'];
const assets=new Map([...sources,'storage/local-restore-generation.js','storage/local-restore-adapter.js','storage/local-backup-ai.js','storage/working-revision.js','storage/emergency-recovery-selection.js','storage/goal-emergency-codec.js','storage/goal-emergency-journal.js','storage/working-row-commit.js','storage/staged-snapshot.js','storage/staged-facade.js'].map(name=>['/'+name,readFileSync(new URL('../'+name,import.meta.url),'utf8')]));
async function fixture(run) {
    const server=createServer((req,res)=>{const asset=assets.get(req.url);if(asset)return res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','cache-control':'no-store'}).end(asset);res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}).end('<!doctype html><title>synthetic storage fixture</title>');});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin='http://127.0.0.1:'+server.address().port;
    let browser,context;
    try{
        ({browser}=await launchAuditBrowser(chromium));
        context=await browser.newContext({serviceWorkers:'block'});
        const requests=[],errors=[];
        await context.route(url=>url.origin!==origin,async route=>{requests.push(route.request().url());await route.abort();});
        const page=await context.newPage();
        page.on('pageerror',error=>errors.push(error.message));
        const load=async()=>{await page.goto(origin);for(const name of sources)await page.addScriptTag({url:origin+'/'+name});};
        await load();
        await run(page,load);
        assert.deepEqual(requests,[]);
        assert.deepEqual(errors,[]);
    }finally{await context?.close();await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
test('native full stage retains cold advice and tombstones, rolls back quota, then reconciles exact durable cursor', {timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const {prepareSyncStorage}=await import('/storage/staged-snapshot.js');
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const cold=Array.from({length:1200},(_,i)=>({id:'a'+i,role:'assistant',content:'synthetic'+i,updatedAt:i+1,deleted:i===9}));
            const source={lastModified:1,history:[{id:'h',updatedAt:1},{id:'hd',deleted:true,updatedAt:1}],health:{aiAdviceChat:cold},syncMeta:{cursor:'before'}};
            await a.write(key,source);await a.write('cfg',{theme:'light'});
            const data=window.data={DB_KEY:key,_storage:a,_readyState:'ready',db:{...source,health:{aiAdviceChat:cold.slice(-20)}},cfg:{theme:'light'}};
            prepareSyncStorage(data);
            const fence=data.captureSyncFence(),read=await a.readTrustedSnapshot(key,'cfg');await a.assertTrustedRevision(key,read.revision);
            const next=structuredClone(read.snapshot);next.lastModified=2;next.syncMeta.cursor='after';next.health.aiAdviceChat.push({id:'remote-new',updatedAt:2});next.history.push({id:'remote-h',updatedAt:2});
            let reconciled=0;
            const staged={expectedLive:fence.live,expectedRevision:read.revision,next,stillCurrent:()=>data.isSyncFenceCurrent(fence),reconcile:committed=>{reconciled++;data.db={...committed,health:{...committed.health,aiAdviceChat:committed.health.aiAdviceChat.slice(-20)}};return true;}};
            // Abort after the native transaction has queued writes. All three
            // stores must still contain the previous complete revision.
            const original=IDBObjectStore.prototype.put;let faulted=false,failed=false;
            IDBObjectStore.prototype.put=function(row,...args){const req=original.call(this,row,...args);if(this.name==='ai_messages'&&!faulted){faulted=true;this.transaction.abort();}return req;};
            try{await a.commitStagedSnapshot(key,staged);}catch{failed=true;}finally{IDBObjectStore.prototype.put=original;}
            const rollback=await a.readTrustedSnapshot(key);
            const rollbackFence=data.isSyncFenceCurrent(fence),ack=await a.commitStagedSnapshot(key,staged);
            const final=await a.readTrustedSnapshot(key);
            const staleRead=read.revision;let oldFence=false;try{await a.assertTrustedRevision(key,staleRead);}catch(error){oldFence=error.code==='STALE_SYNC_FENCE';}
            return {readCount:read.snapshot.health.aiAdviceChat.length,cfg:read.cfg,failed,faulted,rollbackCount:rollback.snapshot.health.aiAdviceChat.length,rollbackCursor:rollback.snapshot.syncMeta.cursor,rollbackFence,ack,reconciled,finalCount:final.snapshot.health.aiAdviceChat.length,deleted:final.snapshot.health.aiAdviceChat.find(r=>r.id==='a9').deleted,history:final.snapshot.history.map(r=>r.id),cursor:final.snapshot.syncMeta.cursor,oldFence,blocked:a.blocked,currentCount:data.db.health.aiAdviceChat.length,revision:final.revision};
        });
        assert.equal(result.readCount,1200);assert.deepEqual(result.cfg,{theme:'light'});assert.equal(result.failed,true);assert.equal(result.faulted,true);
        assert.equal(result.rollbackCount,1200);assert.equal(result.rollbackCursor,'before');assert.equal(result.rollbackFence,true);
        assert.equal(result.ack.reconciled,true);assert.equal(result.reconciled,1);assert.equal(result.finalCount,1201);assert.equal(result.deleted,true);
        assert.deepEqual(result.history.sort(),['h','hd','remote-h']);assert.equal(result.cursor,'after');assert.equal(result.currentCount,20);
        assert.equal(result.oldFence,true);assert.equal(result.blocked,false);assert.deepEqual(result.ack.revision,result.revision);
    });
});
test('native staged write rejects missing cold rows/resurrection; concurrent local draft after queued commit blocks reconciliation and broad saves', {timeout:60000},async()=>{
    await fixture(async page=>{
        const outcome=await page.evaluate(async()=>{
            const {prepareSyncStorage}=await import('/storage/staged-snapshot.js');
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const source={lastModified:1,cursor:'old',history:[{id:'h',updatedAt:1}],health:{aiAdviceChat:[{id:'a',deleted:true,updatedAt:1},{id:'cold',updatedAt:1}]}};
            await a.write(key,source);
            const data=window.data={DB_KEY:key,_storage:a,_readyState:'ready',db:source,cfg:{}};
            prepareSyncStorage(data);
            const fence=data.captureSyncFence(),read=await a.readTrustedSnapshot(key);
            const build=next=>({expectedLive:fence.live,expectedRevision:read.revision,next,stillCurrent:()=>data.isSyncFenceCurrent(fence),reconcile:committed=>{data.db=committed;return true;}});
            const partial=structuredClone(read.snapshot);partial.health.aiAdviceChat.pop();let rejectedPartial=false;
            try{await a.commitStagedSnapshot(key,build(partial));}catch{rejectedPartial=true;}
            const resurrect=structuredClone(read.snapshot);resurrect.health.aiAdviceChat.find(r=>r.id==='a').deleted=false;let rejectedResurrection=false;
            try{await a.commitStagedSnapshot(key,build(resurrect));}catch{rejectedResurrection=true;}
            const durableBefore=await a.readTrustedSnapshot(key),next=structuredClone(read.snapshot);next.lastModified=2;next.cursor='committed';
            const original=IDBObjectStore.prototype.put;let mutated=false;
            IDBObjectStore.prototype.put=function(row,...args){const req=original.call(this,row,...args);if(this.name==='kv'&&row?.cursor==='committed'&&!mutated){mutated=true;data.db.localDraft='keep unsaved';}return req;};
            let ack;try{ack=await a.commitStagedSnapshot(key,build(next));}finally{IDBObjectStore.prototype.put=original;}
            let readRejected=false,writeRejected=false;
            try{await a.readTrustedSnapshot(key);}catch{readRejected=true;}
            try{await a.write(key,data.db);}catch{writeRejected=true;}
            const fresh=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return{rejectedPartial,rejectedResurrection,unchanged:durableBefore.revision.stamp===read.revision.stamp,ack,mutated,live:data.db,blocked:a.blocked,readRejected,writeRejected,fresh};
        });
        assert.equal(outcome.rejectedPartial,true);assert.equal(outcome.rejectedResurrection,true);assert.equal(outcome.unchanged,true);
        assert.equal(outcome.mutated,true);assert.equal(outcome.ack.durable,true);assert.equal(outcome.ack.reconciled,false);
        assert.equal(outcome.live.localDraft,'keep unsaved');assert.equal(outcome.live.cursor,'old');
        assert.equal(outcome.blocked,true);assert.equal(outcome.readRejected,true);assert.equal(outcome.writeRejected,true);
        assert.equal(outcome.fresh.cursor,'committed');assert.equal(outcome.fresh.localDraft,undefined);assert.equal(outcome.fresh.health.aiAdviceChat.find(r=>r.id==='a').deleted,true);
    });
});
test('native trusted read and lightweight revision validation refuse clean stale tab, retain genuine same-tab save', {timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const {prepareSyncStorage}=await import('/storage/staged-snapshot.js');
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const source={lastModified:1,history:[{id:'h'}],health:{aiAdviceChat:[]}};await a.write(key,source);
            const b=storageMigrate.createIdbAdapter({dbKey:key}),stale=await b.read(key);
            const data=window.data={DB_KEY:key,_storage:b,_readyState:'ready',db:stale,cfg:{}};
            prepareSyncStorage(data);
            const read=await b.readTrustedSnapshot(key);
            source.lastModified=2;source.history.push({id:'new'});await a.write(key,source);
            let rejected=false,readRejected=false;
            try{await b.assertTrustedRevision(key,read.revision);}catch(error){rejected=error.code==='STALE_WORKING_SNAPSHOT';}
            try{await b.readTrustedSnapshot(key);}catch{readRejected=true;}
            const fresh=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return{rejected,readRejected,blocked:b.blocked,ids:fresh.history.map(r=>r.id)};
        });
        assert.equal(result.rejected,true);assert.equal(result.readRejected,true);assert.equal(result.blocked,true);assert.deepEqual(result.ids,['h','new']);
    });
});
test('verified named restored generation can immediately back up before any ordinary save, then first staged commit stamps it', {timeout:60000},async()=>{
    await fixture(async(page,load)=>{
        await page.evaluate(async()=>{
            const {captureLocalRestoreFence,publishLocalRestore}=await import('/storage/local-restore-generation.js');
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            await a.write(key,{lastModified:1,history:[{id:'old'}],health:{aiAdviceChat:[]}});
            const fence=await captureLocalRestoreFence(storageIdb,key,'cfg');
            const result=await publishLocalRestore(storageIdb,{dbKey:key,cfgKey:'cfg',cfg:{theme:'dark'},fence,snapshot:{lastModified:2,history:[{id:'restored'}],health:{aiAdviceChat:[{id:'cold',updatedAt:1}]},cursor:'restored'}});
            if(!result.ok)throw new Error('restore failed');
        });
        await load();
        const outcome=await page.evaluate(async()=>{
            const {prepareSyncStorage}=await import('/storage/staged-snapshot.js');
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key}),source=await a.read(key);
            const data=window.data={DB_KEY:key,_storage:a,_readyState:'ready',db:source,cfg:{theme:'dark'}};
            prepareSyncStorage(data);
            const fence=data.captureSyncFence(),read=await a.readTrustedSnapshot(key,'cfg');
            const before=await storageIdb.get(key+':working-revision-v1');
            const next=structuredClone(read.snapshot);next.lastModified=3;next.cursor='after';next.health.aiAdviceChat.push({id:'new',updatedAt:2});
            const ack=await a.commitStagedSnapshot(key,{expectedLive:fence.live,expectedRevision:read.revision,next,stillCurrent:()=>data.isSyncFenceCurrent(fence),reconcile:committed=>{data.db=committed;return true;}});
            const final=await a.readTrustedSnapshot(key);
            return{named:storageIdb.isLocalRestoreGeneration,before,read,ack,final};
        });
        assert.equal(outcome.named,true);assert.equal(outcome.before,null);assert.equal(outcome.read.revision.stamp,null);
        assert.match(outcome.read.revision.generation,/^rehab_pro_restore_/);assert.ok(outcome.read.revision.ready);
        assert.deepEqual(outcome.read.cfg,{theme:'dark'});assert.equal(outcome.read.snapshot.health.aiAdviceChat.length,1);
        assert.equal(outcome.ack.reconciled,true);assert.ok(outcome.ack.revision.stamp);assert.equal(outcome.ack.revision.ready,outcome.read.revision.ready);
        assert.equal(outcome.final.snapshot.cursor,'after');assert.deepEqual(outcome.final.snapshot.health.aiAdviceChat.map(r=>r.id),['cold','new']);
    });
});
test('native target switch commits held queue and exact prior cfg atomically; optional encrypted pending backup key is fenced and never implicit',{timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const {prepareSyncStorage}=await import('/storage/staged-snapshot.js');
            const key='db',cfgKey='cfg',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const old={lastModified:1,history:[],health:{aiAdviceChat:[{id:'cold'}]},syncMeta:{pendingQueue:['old'],heldQueue:[]}};
            await a.write(key,old);await a.write(cfgKey,{target:'one'});
            const cipher={s:btoa('1'.repeat(16)),i:btoa('2'.repeat(12)),d:btoa('3'.repeat(16))};
            await storageIdb.set('__rehabLocalBackupAi',cipher);
            const data=window.data={DB_KEY:key,CFG_KEY:cfgKey,_storage:a,_readyState:'ready',db:old,cfg:{target:'one'}};
            prepareSyncStorage(data);
            const ordinary=await a.readTrustedSnapshot(key,cfgKey),requested=await a.readTrustedSnapshot(key,cfgKey,true);
            let fence=data.captureSyncFence();
            const next=structuredClone(ordinary.snapshot);next.lastModified=2;next.syncMeta={pendingQueue:[],heldQueue:['old']};
            const build=expectedCfg=>({expectedLive:fence.live,expectedRevision:ordinary.revision,next,stillCurrent:()=>data.isSyncFenceCurrent(fence),cfgKey,expectedCfg,nextCfg:{target:'two'},reconcile:(committed,cfg)=>{data.db=committed;data.cfg=cfg;return true;}});
            // Independent cfg changes do not bump the working root token.
            await storageIdb.set(cfgKey,{target:'external'});let wrongCfgRejected=false;
            try{await a.commitStagedSnapshot(key,build(ordinary.cfg));}catch{wrongCfgRejected=true;}
            const unchanged=await a.readTrustedSnapshot(key,cfgKey);
            data.cfg=unchanged.cfg;fence=data.captureSyncFence();
            const original=IDBObjectStore.prototype.put;let faulted=false,aborted=false;
            IDBObjectStore.prototype.put=function(row,...args){const req=original.call(this,row,...args);if(this.name==='kv'&&args[0]===cfgKey&&!faulted){faulted=true;this.transaction.abort();}return req;};
            try{await a.commitStagedSnapshot(key,build(unchanged.cfg));}catch{aborted=true;}finally{IDBObjectStore.prototype.put=original;}
            const rollback=await a.readTrustedSnapshot(key,cfgKey),ack=await a.commitStagedSnapshot(key,build(unchanged.cfg));
            const final=await a.readTrustedSnapshot(key,cfgKey,true);
            // A malformed pending value must fail the requested full backup
            // rather than be silently omitted or copied as clear text.
            await storageIdb.set('__rehabLocalBackupAi',{unexpected:'not ciphertext'});
            let invalidCipherRejected=false;try{await a.readTrustedSnapshot(key,cfgKey,true);}catch{invalidCipherRejected=true;}
            return{implicit:'localBackupAi' in ordinary,requested:requested.localBackupAi,cipher,wrongCfgRejected,unchanged,aborted,faulted,rollback,ack,final,live:data.cfg,invalidCipherRejected};
        });
        assert.equal(result.implicit,false);assert.deepEqual(result.requested,result.cipher);assert.equal(result.wrongCfgRejected,true);
        assert.deepEqual(result.unchanged.cfg,{target:'external'});assert.deepEqual(result.unchanged.snapshot.syncMeta,{pendingQueue:['old'],heldQueue:[]});
        assert.equal(result.aborted,true);assert.equal(result.faulted,true);assert.deepEqual(result.rollback.cfg,{target:'external'});assert.deepEqual(result.rollback.snapshot.syncMeta,{pendingQueue:['old'],heldQueue:[]});
        assert.equal(result.ack.reconciled,true);assert.deepEqual(result.final.cfg,{target:'two'});assert.deepEqual(result.live,{target:'two'});
        assert.deepEqual(result.final.snapshot.syncMeta,{pendingQueue:[],heldQueue:['old']});assert.deepEqual(result.final.localBackupAi,result.cipher);assert.equal(result.invalidCipherRejected,true);
    });
});

test('native goal proof reads only kv on current trusted revision, leaves collections/cfg unchanged and rejects clean stale tab', {timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const key='db',cfgKey='cfg';
            const a=storageMigrate.createIdbAdapter({dbKey:key}),draft={id:'loss',updatedAt:1,notes:'synthetic goal',intent:{targetWeight:70}};
            await a.read(key);
            const source={lastModified:1,history:[{id:'h',deleted:false},{id:'hd',deleted:true}],health:{goalType:'loss',bodyGoalDrafts:[draft,{id:'gain',updatedAt:1,notes:'unrelated'}],dietGoal:{needsReeval:true,source:'legacy_recommended',dailyCal:1800},aiAdviceChat:[{id:'a'},{id:'ad',deleted:true}]}};
            await a.write(key,source);await a.write(cfgKey,{mode:'none',sentinel:'unchanged'});
            const b=storageMigrate.createIdbAdapter({dbKey:key});await b.read(key);
            const txScopes=[],collectionOps=[];
            const nativeTx=IDBDatabase.prototype.transaction, getAll=IDBObjectStore.prototype.getAll;
            IDBDatabase.prototype.transaction=function(names,...args){txScopes.push(Array.from(typeof names==='string'?[names]:names));return nativeTx.call(this,names,...args);};
            const originals={};
            for(const method of ['getAll','clear','put','delete','add']){
                const original=IDBObjectStore.prototype[method];originals[method]=original;
                IDBObjectStore.prototype[method]=function(...args){if(this.name!=='kv')collectionOps.push([this.name,method]);return original.apply(this,args);};
            }
            let proof,scopes,ops;
            try{proof=await b.staged('goal',key);scopes=txScopes.slice();ops=collectionOps.slice();}
            finally{IDBDatabase.prototype.transaction=nativeTx;for(const [name,method] of Object.entries(originals))IDBObjectStore.prototype[name]=method;}
            const cfg=await storageIdb.get(cfgKey);
            // Another writer confirms a new exact goal, clean stale adapter must not read/adopt it.
            source.health.bodyGoalDrafts[0]={...draft,updatedAt:2,notes:'newer'};
            source.lastModified=2;await a.write(key,source);
            let stale=false;try{await b.staged('goal',key);}catch(e){stale=e.code==='STALE_WORKING_SNAPSHOT';}
            const fresh=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return {proof,scopes,ops,cfg,stale,blocked:b.blocked,fresh:{history:fresh.history.map(r=>[r.id,!!r.deleted]),advice:fresh.health.aiAdviceChat.map(r=>[r.id,!!r.deleted]),draft:fresh.health.bodyGoalDrafts[0].notes}};
        });
        assert.deepEqual(result.scopes,[['kv']]);assert.deepEqual(result.ops,[]);
        assert.deepEqual(result.proof.goal,{direction:'loss',draft:{id:'loss',updatedAt:1,notes:'synthetic goal',intent:{targetWeight:70}},reeval:[true,'legacy_recommended']});
        assert.match(result.proof.revision.stamp,/^[a-f0-9]{32}$/);
        assert.deepEqual(Object.keys(result.proof).sort(),['goal','revision']);
        assert.deepEqual(result.cfg,{mode:'none',sentinel:'unchanged'});assert.equal(result.stale,true);assert.equal(result.blocked,true);
        assert.deepEqual(result.fresh,{history:[['h',false],['hd',true]],advice:[['a',false],['ad',true]],draft:'newer'});
    });
});
