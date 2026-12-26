import assert from 'node:assert/strict';
import test from 'node:test';
import {createWorkingRevision} from '../storage/working-revision.js';
import {readLocalTrustedSnapshot, prepareSyncStorage} from '../storage/staged-snapshot.js';

test('staged ACK adopts complete new root timestamp only after successful projection reconciliation', async()=>{
    const manager=createWorkingRevision('db',{},/** @type {Storage} */ (/** @type {unknown} */ ({})),()=>true);
    manager.setTrusted('old',{lastModified:1});
    await manager.serialize(()=>manager.commit({lastModified:2},'root',async opts=>{assert.equal(opts.expectedRevision.stamp,'old');},false));
    assert.equal(manager.expected().lastModified,2);
    await assert.rejects(manager.serialize(()=>manager.commit({lastModified:3},'root',async ()=>{throw Object.assign(new Error('durable but unreconciled'),{code:'STALE_WORKING_SNAPSHOT'});},false)),{code:'STALE_WORKING_SNAPSHOT'});
    assert.equal(manager.blocked,true);
    assert.throws(()=>manager.expected(),{code:'STALE_WORKING_SNAPSHOT'});
});
test('staged in-flight token is never emergency parent for old in-memory local edits',async()=>{
    /** @type {any} */ let slot;
    const manager=createWorkingRevision('db',{},/** @type {Storage} */ (/** @type {unknown} */ ({})),(_key,value)=>{slot=JSON.parse(value);return true;});
    manager.setTrusted('old',{lastModified:1});
    let release=()=>{},start=()=>{};
    const started=new Promise(resolve=>{start=()=>resolve(undefined);});
    const work=manager.serialize(()=>manager.commit({lastModified:2},'root',async()=>{start();await new Promise(resolve=>{release=()=>resolve(undefined);});throw Object.assign(new Error('durable conflict'),{code:'STALE_WORKING_SNAPSHOT'});},false));
    await started;
    manager.writePending({lastModified:3},'root');
    assert.equal(slot.baseStamp,'old');assert.equal(slot.parentCommit,null);
    release();await assert.rejects(work,{code:'STALE_WORKING_SNAPSHOT'});assert.equal(manager.blocked,true);
});
test('local-only archive verifies complete root and refuses migrated authority or malformed data',()=>{
    const raw={lastModified:1,history:[{id:'h'}],health:{aiAdviceChat:[{id:'a'}]}};
    const values=new Map([['db',JSON.stringify(raw)],['cfg','{"mode":"none"}']]);
    const ls={getItem:k=>values.get(k)??null};
    const opts={dbKey:'db',storageVersionKey:'version',targetVersion:4};
    const result=readLocalTrustedSnapshot(ls,opts,'db','cfg');
    assert.deepEqual(result.snapshot,raw);assert.deepEqual(result.cfg,{mode:'none'});assert.equal(result.revision.localOnly,true);
    values.set('version','4');assert.throws(()=>readLocalTrustedSnapshot(ls,opts,'db','cfg'));
    values.delete('version');values.set('db','{"health":{}}');assert.throws(()=>readLocalTrustedSnapshot(ls,opts,'db','cfg'));
});

test('lazy sync fence pins adapter identity and exact live business/config values; local-only backup rejects a divergent working draft',async()=>{
    const stored={lastModified:1,history:[],health:{aiAdviceChat:[]}};
    /** @type {any} */ const adapter={mode:'localStorage',staged:async()=>({snapshot:structuredClone(stored),revision:{localOnly:true}})};
    /** @type {any} */ const data={_storage:adapter,_readyState:'ready',db:structuredClone(stored),cfg:{theme:'light'}};
    prepareSyncStorage(data);
    const fence=data.captureSyncFence();assert.equal(data.isSyncFenceCurrent(fence),true);
    assert.deepEqual((await adapter.readTrustedSnapshot('db')).snapshot,stored);
    data.cfg.theme='dark';assert.equal(data.isSyncFenceCurrent(fence),false);
    data.cfg.theme='light';data.db.health.aiAdviceChat.push({id:'unsaved'});
    assert.equal(data.isSyncFenceCurrent(fence),false);
    await assert.rejects(adapter.readTrustedSnapshot('db'));
    data._storage={...adapter};assert.equal(data.isSyncFenceCurrent(fence),false);
});
