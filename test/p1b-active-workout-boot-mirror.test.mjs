import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import path from 'node:path';
const profile={id:'one',name:'synthetic',provider:'openai',baseUrl:'https://example.invalid',model:'test'};
/** @param {{existing?:boolean,pending?:boolean,lease?:any,held?:{name:string}[],own?:boolean,unsupported?:boolean,readThrows?:boolean,queryThrows?:boolean,native?:boolean,moduleUnavailable?:boolean}} [options] */
function setup({existing=true,pending=false,lease=null,held=[],own=false,unsupported=false,readThrows=false,queryThrows=false,native=true,moduleUnavailable=false}={}) {
    const saves=[],nativeWrites=[],queries=[],diagnostics=[];
    const saved={activeProfileId:'one',profiles:[{...profile,model:'new'}],requestTimeoutMs:300000,taskRoutes:{},searchProviders:[],networkDefaults:{sourcePolicy:'official-preferred'}};
    let resolveReady;
    const ready=new Promise(resolve=>{resolveReady=resolve;});
    const state={lease};
    const d={_bootHadRoot:existing,_bootDirty:true,_readyState:pending?'pending':'ready',db:{aiProfiles:[profile],aiActiveId:'one',aiRequestTimeoutMs:300000,aiModels:[],aiTaskRoutes:{},aiSearchConfig:{networkDefaults:{},searchProviders:[],searchSchemaVersion:1}},
        ensureDataReady(){return ready;},save(options){saves.push(options);}};
    const host=/** @type {any} */ ({dispatchEvent(){},errorBus:{report(name){diagnostics.push(name);}},navigator:unsupported?{}:{locks:{async query(){queries.push('read');if(queryThrows)throw Error('query unavailable');return {held};}}}});
    if(own) host.workoutTabLock={getTabId:()=> 'self',hasOwnership:()=>true};
    host.localStorage={getItem(key){if(key==='rehab_training_tab_lock'&&readThrows)throw Error('blocked');return key==='rehab_training_tab_lock'&&state.lease?JSON.stringify(state.lease):null;}};
    const context=vm.createContext({window:host,CustomEvent:class{},localStorage:host.localStorage,data:d});
    vm.runInContext(readFileSync('ai-store.js','utf8'),context,{filename:path.resolve('ai-store.js'),importModuleDynamically:moduleUnavailable?undefined:vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER});
    vm.runInContext(readFileSync('ai-profile.js','utf8'),context);
    const ai=context.window.ai;
    Object.assign(ai,{initDb:async()=>null,idbGet:async key=>native&&key===ai.KEY?JSON.stringify(saved):null,
        loadActiveProfileToForm(){},persist:async()=>{nativeWrites.push('cfg');},persistKeyMap:async()=>{nativeWrites.push('keys');},syncUI(){},checkEncrypted(){}});
    return {ai,d,saves,nativeWrites,queries,diagnostics,state,ready(ok=true){d._readyState=ok?'ready':'failed';resolveReady(ok);}};
}
const fresh=()=>({tabId:'other',runId:'synthetic',state:'paused',expiresAt:Date.now()+60000});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('known foreign active lease defers only automatic main publication; keeps actual projection and native keys',async()=>{
    const h=setup({lease:fresh(),native:false});
    await h.ai.init();
    assert.deepEqual(h.nativeWrites,['cfg','keys']);
    assert.equal(h.saves.length,0);
    assert.equal(h.d._bootDirty,true);
    assert.equal(h.d.db.aiProfiles[0].id,'one');
    assert.equal(h.queries.length,0);
    h.state.lease=null;await tick();
    assert.equal(h.saves.length,0,'no replay after release');
    h.ai.persistDataDb(false);
    assert.equal(h.saves.length,1,'explicit main save is not gated');
});
test('known Web Lock without lease and genuine local-only hint both defer, unknown/expired/own do not',async()=>{
    for(const opts of [{held:[{name:'rehab_training_active_owner'}]},{lease:fresh(),unsupported:true},{lease:fresh(),queryThrows:true}]) {
        const h=setup(opts);await h.ai.init();assert.equal(h.saves.length,0);assert.equal(h.d.db.aiProfiles[0].model,'new');
    }
    for(const opts of [{lease:{...fresh(),expiresAt:Date.now()-1000}},{lease:{...fresh(),tabId:'self'},own:true,held:[{name:'rehab_training_active_owner'}]},
        {held:[{name:'not-workout'}]},{unsupported:true},{readThrows:true,queryThrows:true},{lease:{tabId:'other',expiresAt:'not-a-time'}}]) {
        const h=setup(opts);await h.ai.init();assert.equal(h.saves.length,1);
    }
});
test('new or legacy authority still publishes normalization despite unrelated positive hint',async()=>{
    for(const pending of [false,true]) {
        const h=setup({existing:false,lease:fresh(),pending});
        await h.ai.init();if(pending){assert.equal(h.saves.length,0);h.ready();await tick();}
        assert.equal(h.saves.length,1);
        assert.equal(h.queries.length,0);
    }
});
test('pending hydration evaluates actual ready-time lease and cannot consume explicit queued save or replay',async()=>{
    const h=setup({pending:true});
    await h.ai.init();assert.equal(h.saves.length,0);
    const explicit=h.d.ensureDataReady().then(ok=>ok&&h.ai.persistDataDb(true));
    h.state.lease=fresh();h.ready();await explicit;await tick();
    assert.equal(h.saves.length,1);
    assert.equal(h.saves[0].render,true);
    h.state.lease=null;await tick();assert.equal(h.saves.length,1);
    const expired=setup({pending:true,lease:fresh()});
    await expired.ai.init();expired.state.lease=null;expired.ready();await tick();
    assert.equal(expired.saves.length,1,'normal publication when lease ended before readiness');
    const failed=setup({pending:true});await failed.ai.init();failed.ready(false);await tick();assert.equal(failed.saves.length,0);
});

test('missing optional mirror helper is diagnosed without publishing established root; new/legacy unchanged',async()=>{
    const h=setup({moduleUnavailable:true});await h.ai.init();assert.equal(h.saves.length,0);
    assert.deepEqual(h.diagnostics,['ai.boot-mirror']);assert.equal(h.d._bootDirty,true);
    const blank=setup({moduleUnavailable:true,existing:false});await blank.ai.init();
    assert.equal(blank.saves.length,1);assert.deepEqual(blank.diagnostics,['ai.boot-mirror']);
});
