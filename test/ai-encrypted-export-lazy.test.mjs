import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const profile = {id:'synthetic',name:'Test profile',provider:'openai',baseUrl:'https://example.invalid',model:'test'};
const password = 'synthetic-export-password';
const key = 'synthetic-secret-key';
/** @param {{flush?: () => unknown | Promise<unknown>}} [options] */
function setup({flush}={}) {
    const meta={pendingQueue:/** @type {any[]} */([])};
    const counts={save:0,flush:0,queue:0};
    const data={_readyState:'ready',db:{},save(){counts.save++;},async flush(){counts.flush++;await flush?.();}};
    const ai={cfg:{profiles:[profile],activeProfileId:profile.id,requestTimeoutMs:300000,taskRoutes:{}},keyMap:{[profile.id]:key},models:[]};
    const sync={REMOTE_INCREMENTAL_DIR:'local-test',incrementalWindowTs(){return 1;},getSyncMeta(){return meta;},saveSyncMeta(){counts.queue++;}};
    const context=vm.createContext({ai,data,window:{crypto:webcrypto,sync},crypto:webcrypto,TextEncoder,TextDecoder,btoa,atob,Uint8Array});
    const file=path.resolve('ai-profile.js');
    new vm.Script(readFileSync(file,'utf8'),{filename:file,importModuleDynamically:vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER}).runInContext(context);
    return {ai,data,meta,counts};
}

function deferred() {
    /** @type {(value?: any) => void} */
    let resolve=()=>{};
    const promise=new Promise(r=>{resolve=r;});
    return {promise,resolve};
}

test('explicit lazy encrypted export keeps real AES roundtrip and waits for durable ACK', async()=>{
    const reached=deferred(),ack=deferred();
    const h=setup({flush:()=>{reached.resolve();return ack.promise;}});
    let complete=false;
    const operation=h.ai.exportToSync(password).then(result=>{complete=true;return result;});
    await reached.promise;
    assert.equal(complete,false,'success waits for actual flush');
    assert.equal((await h.ai.exportToSync(password)).reason,'busy');
    assert.deepEqual(h.counts,{save:1,flush:1,queue:1});
    assert.equal(h.meta.pendingQueue.length,1);
    assert.equal(h.meta.pendingQueue[0].payload.records[0],h.data.db.aiCipher);
    assert.equal(h.data.db.aiCipher.payload,h.data.db.encryptedAi);
    assert.equal(JSON.stringify([h.data.db,h.meta]).includes(key),false,'only encrypted data enters pending queue');
    const payload=JSON.parse(await h.ai.decryptData(h.data.db.encryptedAi,password));
    assert.equal(payload.profiles[0].apiKey,key);
    assert.equal(payload.activeProfileId,profile.id);
    assert.equal(payload.supplierSchemaVersion,2);
    ack.resolve();
    assert.equal((await operation).ok,true);
    assert.equal(h.ai._encryptedExportBusy,false);
});

test('guards and stale source after asynchronous encryption cannot persist or enqueue',async()=>{
    const h=setup();
    assert.equal((await h.ai.exportToSync('x')).reason,'missing-password');
    h.data._dbWriteBlocked=true;
    assert.equal((await h.ai.exportToSync(password)).reason,'stale');
    h.data._dbWriteBlocked=false;
    const entered=deferred(),resume=deferred();
    h.ai.encryptData=()=>{entered.resolve();return resume.promise;};
    const operation=h.ai.exportToSync(password);
    await entered.promise;
    const previous=h.data.db;h.data.db={existing:true};
    resume.resolve({s:'synthetic',i:'synthetic',d:'synthetic'});
    assert.equal((await operation).reason,'stale');
    assert.deepEqual(previous,{});
    assert.deepEqual(h.data.db,{existing:true});
    assert.deepEqual(h.counts,{save:0,flush:0,queue:0});
    assert.equal(h.ai._encryptedExportBusy,false);
});

test('failed durable flush never returns success and clears the existing busy guard',async()=>{
    const h=setup({flush(){throw new Error('synthetic native rejection');}});
    h.ai.encryptData=async()=>({s:'synthetic',i:'synthetic',d:'synthetic'});
    const result=await h.ai.exportToSync(password);
    assert.equal(result.ok,false);assert.equal(result.reason,'storage');
    assert.equal(h.counts.flush,1);assert.equal(h.ai._encryptedExportBusy,false);
});
