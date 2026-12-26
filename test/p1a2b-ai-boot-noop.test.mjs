import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const profile = {id:'one',name:'synthetic',provider:'openai',baseUrl:'https://example.invalid',model:'test'};
function setup({boot=false,cfg={},db={}}={}) {
    const save = [];
    const saved = {activeProfileId:'one',profiles:[profile],requestTimeoutMs:300000,taskRoutes:{},searchProviders:[],networkDefaults:{},...cfg};
    const context = vm.createContext({
        window:{dispatchEvent(){}}, CustomEvent:class{}, localStorage:{getItem(){return null;}},
        data:{_bootDirty:boot,db:{aiProfiles:[profile],aiActiveId:'one',aiRequestTimeoutMs:300000,aiModels:[],aiTaskRoutes:{},aiSearchConfig:{networkDefaults:{},searchProviders:[],searchSchemaVersion:1},...db},save(options){save.push(options);}}
    });
    vm.runInContext(readFileSync('ai-store.js','utf8'),context);
    vm.runInContext(readFileSync('ai-profile.js','utf8'),context);
    const ai=context.window.ai;
    Object.assign(ai,{initDb:async()=>null,idbGet:async key=>key===ai.KEY?JSON.stringify(saved):null,loadActiveProfileToForm(){},persist:async()=>{},persistKeyMap:async()=>{},syncUI(){},checkEncrypted(){}});
    return {ai,data:context.data,save};
}

test('clean lazy AI init does not create a main working revision, including object key reordering', async()=>{
    const h=setup();await h.ai.init();assert.equal(h.save.length,0);
    assert.equal(h.data.db.aiProfiles[0].id,'one');
    h.ai.persistDataDb(false);assert.equal(h.save.length,1,'explicit save remains an explicit write');
});

test('actual AI profile and route change still persists main business state', async()=>{
    const h=setup({cfg:{profiles:[{...profile,model:'changed'}],taskRoutes:{coach:{profileId:'one',model:'changed'}}}});
    await h.ai.init();assert.equal(h.save.length,1);assert.equal(h.data.db.aiProfiles[0].model,'changed');
    assert.equal(h.data.db.aiTaskRoutes.coach.model,'changed');
});

test('pending boot normalization is not lost or consumed by preview initialization', async()=>{
    const h=setup({boot:true});await h.ai.init({saveData:false});assert.equal(h.save.length,0);
    assert.equal(h.data._bootDirty,true);await h.ai.init();assert.equal(h.save.length,1);
    assert.equal(h.data._bootDirty,true,'only store durable ACK clears the flag');
});
