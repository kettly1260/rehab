// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { identity, planBatch, commitBatch } from '../src/features/profile/model-batch.js';
import * as catalog from '../ai-model-catalog-pure.mjs';
function fixture() {
    const profiles = ['a','b'].map(id => ({id, provider:'openai', baseUrl:'https://'+id+'.test', model: 'default'}));
    const models = profiles.flatMap(p => ['same:v1','default','primary','backup','once','free'].map(id => ({id,profileId:p.id,provider:p.provider})));
    const cfg = { profiles, activeProfileId:'a',model:'default',taskRoutes:{chat:{primary:{profileId:'a',modelId:'primary'},fallbacks:[{profileId:'b',modelId:'backup'}]}} };
    const ai = { cfg,models,_catalogBase:JSON.stringify(models),keyMap:{},MODELS_KEY:'m',KEY:'c',KEYS_KEY:'k',IDB_STORE:'kv',findProfile:id=>profiles.find(p=>p.id===id),loadModelCatalogPure:async()=>catalog };
    const saved = new Map([['m',JSON.stringify(models)],['c',JSON.stringify(cfg)],['k','{}']]);
    let aborted=false, writes=0, emits=0;
    ai.initDb = async()=>({transaction(){const tx={abort(){aborted=true; tx.onabort();},objectStore(){return {
        get(key){ const req={readyState:'pending'}; queueMicrotask(()=>{if(aborted)return; req.readyState='done';req.result=saved.get(key);req.onsuccess();});return req; },
        put(value,key){queueMicrotask(()=>{if(aborted)return;if(tx.fail)return tx.abort();saved.set(key,value);writes++;ai.afterDurable?.();tx.oncomplete();});tx.fail=ai.fail;}
    };}}; return tx;}});
    const host={ai,aiModelCatalogPure:catalog,data:{adviceModelDraft:{get:id=>id==='advice.chat'?{profileId:'a',modelId:'once'}:null}},localStorage:{getItem:()=>null,setItem(){}},CustomEvent:class{},dispatchEvent(){emits++;}};
    return {host,ai,saved,counts:()=>[writes,emits]};
}
const k=(profileId,id)=>identity({profileId,id});
test('batch isolates mixed gateway/raw IDs and skips every referenced default/task primary/backup/once',()=>{
    const {host}=fixture();
    const r=planBatch(host,[k('a','same:v1'),k('a','default'),k('a','primary'),k('b','backup'),k('a','once')],'remove');
    assert.deepEqual(r.changed,[k('a','same:v1')]);
    assert.equal(Object.values(r.reasons).reduce((a,b)=>a+b,0),4);
    assert(r.next.some(m=>m.profileId==='b'&&m.id==='same:v1'));
});
test('native batch acknowledgement and one catalog publication only',async()=>{
    const {host,ai,saved,counts}=fixture();
    const r=await commitBatch(host,[k('a','same:v1'),k('b','free')],'disable');
    assert.equal(r.changed.length,2);
    assert.deepEqual(counts(),[1,1]);
    assert.deepEqual(JSON.parse(saved.get('m')),ai.models);
    assert.equal(ai.models.find(m=>m.profileId==='b'&&m.id==='same:v1').enabled,undefined);
});
test('stale catalog/config, actual abort and cancel are not published',async()=>{
    for (const reason of ['catalog','config','native','cancel']) {
        const {host,ai,saved,counts}=fixture(), before=JSON.stringify(ai.models);
        if(reason==='catalog') saved.set('m','[]');
        if(reason==='config') saved.set('c','{}');
        if(reason==='native') ai.fail=true;
        if(reason==='cancel') assert.equal(await commitBatch(host,[k('a','free')],'remove',()=>false),null);
        else await assert.rejects(commitBatch(host,[k('a','free')],'remove'));
        assert.equal(JSON.stringify(ai.models),before);
        assert.deepEqual(counts(),[0,0]);
    }
});
test('global selector rejects ambiguous and mismatched gateways, enables valid explicit default once', async()=>{
    const {ai}=fixture();
    ai.cfg.profiles[1].model='';ai.cfg.enabled=false;
    let saves=0;
    Object.assign(ai,{normalizeProvider:x=>x||'openai',hasProfileCredentials:()=>true,isProviderPluginEnabled:()=>true});
    const context={ai,document:{getElementById:()=>null},window:{aiModelCatalogPure:catalog}};
    vm.runInNewContext(readFileSync(new URL('../ai-profile.js',import.meta.url),'utf8'),context);
    Object.assign(ai,{persist:async()=>{saves++;},persistDataDb(){},syncUI(){}});
    vm.runInNewContext(readFileSync(new URL('../ai-models.js',import.meta.url),'utf8'),context);
    await ai.selectModel('same:v1','openai');
    await ai.selectModel('same:v1','claude','b');
    assert.equal(saves,0);
    await ai.selectModel('same:v1','openai','b');
    assert.equal(ai.cfg.activeProfileId,'b');assert.equal(ai.cfg.enabled,true);assert.equal(saves,1);
    assert.equal(ai.cfg.profiles[0].model,'default');assert.equal(ai.cfg.taskRoutes.chat.primary.profileId,'a');
    for (const bad of ['disabled-profile','archived','disabled-model','missing-model']) {
        const p=ai.findProfile('b'),m=ai.models.find(m=>m.profileId==='b'&&m.id==='same:v1');
        p.enabled=bad!=='disabled-profile';p.archived=bad==='archived';m.enabled=bad!=='disabled-model';
        p.model=bad==='missing-model'?'missing':'same:v1';
        ai.loadActiveProfileToForm();assert.equal(ai.cfg.enabled,false,bad);
    }
});

test('durable native commit does not overwrite a same-page draft changed before ACK',async()=>{
    const {host,ai,saved,counts}=fixture();
    let mirror=0;host.localStorage.setItem=()=>mirror++;
    ai.afterDurable=()=>ai.models.push({profileId:'a',id:'local-draft'});
    await assert.rejects(commitBatch(host,[k('a','free')],'remove'),/目录已写入/);
    assert(!JSON.parse(saved.get('m')).some(m=>m.profileId==='a'&&m.id==='free'));
    assert(ai.models.some(m=>m.id==='local-draft'));
    assert(ai.models.some(m=>m.profileId==='a'&&m.id==='free'));
    assert.equal(ai._catalogBatchNeedsRefresh,true);
    assert.deepEqual(counts(),[1,0]);assert.equal(mirror,0);
    await assert.rejects(commitBatch(host,[k('b','free')],'remove'),/刷新核对/);
});
