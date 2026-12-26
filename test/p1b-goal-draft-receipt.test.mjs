// @ts-nocheck
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {goalReceiptProjection} from './helpers/goal-receipt-fixture.mjs';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const copy=value=>JSON.parse(JSON.stringify(value));
function gate(){let resolve,reject;const promise=new Promise((ok,fail)=>{resolve=ok;reject=fail;});return{promise,resolve,reject};}
function fixture(){
    const values={CurrentWeight:'80',TargetWeight:'72',CycleDays:'',CycleWeeks:'',TargetDate:'',CycleHint:'',Status:'',IntentSummary:'',
        Height:'170',Activity:'sedentary',TrainMin:'30',WeeklyFreq:'3',Intensity:'moderate',SportType:'mixed',Experience:'beginner',Notes:''};
    const pane={isConnected:true},fields=Object.fromEntries(Object.entries(values).map(([k,value])=>[k,{value,textContent:'',closest:()=>pane,remove(){}}]));
    const ticks=new Map(),mirrors=[],writes=[],goalWrites=[],goalMirrors=[],reads=[],calls=[],alerts=[];
    let nextTimer=0,generation='',native,delay=null,readDelay=null,alternatives=[],route={profileId:'synthetic',modelId:'text',provider:'openai',baseUrl:'https://synthetic.invalid',apiKey:'synthetic-private',enabled:true,acpCwd:'',reasoningDepth:'auto',route:{fallbackMode:'manual'},network:{mode:'off'}};
    const window={localStorage:{getItem:()=>generation},errorBus:{event(){}}};
    const ai={resolveTaskConfig:()=>({...route}),getTaskRequestSequence:()=>[{...route},...alternatives.map(r=>({...r}))],bodyGoalPlan:async (...args)=>{calls.push(args);throw Error('synthetic provider error');}};
    const sandbox=vm.createContext({window,ai,console,AbortController,document:{getElementById:id=>fields[id.slice(4)]},alert:msg=>alerts.push(msg),
        setTimeout(fn){ticks.set(++nextTimer,fn);return nextTimer;},clearTimeout(id){ticks.delete(id);}});
    for(const name of ['data-store.js','storage/persist-drain.js','health-summary-pure.js','src/features/profile/goal-draft-mirror.js','src/features/profile/goal-draft-scope.js','src/features/profile/goal-draft-receipt.js','goal-plan.js'])vm.runInContext(read(name),sandbox);
    const health={goalType:'loss',profile:{},weights:[],dietGoal:{dailyCal:1800,proteinGoal:100,carbGoal:200,fatGoal:50}};
    const data=Object.assign(window.dataStore,window.dataGoalPlan,{_readyState:'ready',_storageMode:'idb',DB_KEY:'db',CFG_KEY:'cfg',cfg:{mode:'none'},db:{health,history:[]},logicalDateKey:()=> '2026-12-28',renderHistory(){},render(){}});
    native=copy(data.db);
    data._storage={
        flushSync(key,value){mirrors.push({key,value:copy(value)});},
        async write(key,db){assert.equal(key,'db');const snapshot=copy(db);writes.push(snapshot);const waiting=delay;delay=null;if(waiting)await waiting.promise;native=snapshot;},
        async writeGoal(key,db,scope){assert.equal(key,'db');const snapshot=copy(db);goalWrites.push(copy(scope));const waiting=delay;delay=null;if(waiting)await waiting.promise;
            native=snapshot;},
        async staged(op,key){reads.push(op);assert.equal(key,'db');const waiting=readDelay;readDelay=null;if(waiting)await waiting.promise;
            if(op==='goal')return{goal:goalReceiptProjection(native),revision:{generation:'rehab_pro_storage',stamp:'synthetic'}};
            assert.equal(op,'read');return {snapshot:copy(native),revision:{localOnly:true}};}
    };
    const input=(key,value)=>{fields[key].value=String(value);data.editBodyGoal('plan'+key,String(value));};
    return {data,health,fields,input,mirrors,writes,goalWrites,goalMirrors,reads,calls,alerts,ticks,pane,mirrorApi:window.goalDraftMirror,enableGoal(){data._storage.goalCas=true;},enableCompact(handled=true){data._storage.goalCas=true;data._storage.flushGoalSync=(key,db,command)=>{assert.equal(key,'db');assert.equal(db,data.db);goalMirrors.push(copy(command));return handled;};},delayWrite(){return delay=gate();},delayRead(){return readDelay=gate();},setGeneration:v=>generation=v,setRoute:v=>route=v,changeRoute:v=>Object.assign(route,v),setAlternatives:v=>alternatives=v,get native(){return native;},mutateNative(fn){fn(native);}};
}

test('20 distinct input changes coalesce existing native drain, 20 identical inputs zero additional writes, status only after ACK',async()=>{
    const c=fixture();
    for(let i=0;i<20;i++)c.input('Notes','note '+i);
    const count=c.mirrors.length;
    assert.equal(count,40,'existing DB+cfg emergency mirror, not optimized in Stage A');
    for(let i=0;i<20;i++)c.input('Notes','note 19');
    assert.equal(c.mirrors.length,count);assert.equal(c.writes.length,0);assert.equal(c.reads.length,0);
    assert.match(c.fields.Status.textContent,/等待本机保存/);assert.doesNotMatch(c.fields.Status.textContent,/输入已保存/);
    const hold=c.delayWrite(),saving=c.data.flush();
    assert.equal(c.writes.length,1);assert.match(c.fields.Status.textContent,/等待/);
    hold.resolve();await saving;
    assert.equal(c.writes.length,1);assert.equal(c.native.health.bodyGoalDrafts[0].notes,'note 19');
    assert.match(c.fields.Status.textContent,/输入已保存/);assert.deepEqual(c.reads,[]);
});

test('unchanged draft with changed reeval bit persists once, no old diet values altered',async()=>{
    const c=fixture();
    c.input('TargetWeight','72');await c.data.flush();
    const first=c.health.bodyGoalDrafts[0];
    c.health.dietGoal.needsReeval=false; // synthetic just-applied old nutrition metadata
    const before=c.writes.length;
    c.input('TargetWeight','72');
    assert.equal(c.health.bodyGoalDrafts[0],first);assert.equal(c.health.dietGoal.needsReeval,true);
    await c.data.flush();assert.equal(c.writes.length,before+1);assert.equal(c.native.health.dietGoal.needsReeval,true);
    assert.equal(c.native.health.dietGoal.dailyCal,1800);
});

test('explicit repeated intent uses KV-only proof with no duplicate logical write; mismatched native draft cannot claim confirmed',async()=>{
    const c=fixture();
    assert.ok(await c.data.saveBodyGoalIntent());
    assert.equal(c.writes.length,1);assert.deepEqual(c.reads,['goal']);
    assert.match(c.fields.Status.textContent,/确认保存/);
    assert.ok(await c.data.saveBodyGoalIntent());
    assert.equal(c.writes.length,1);assert.deepEqual(c.reads,['goal','goal']);
    c.mutateNative(db=>{db.health.bodyGoalDrafts[0].notes='foreign';});
    assert.equal(await c.data.saveBodyGoalIntent(),null);
    assert.equal(c.writes.length,1);assert.match(c.fields.Status.textContent,/未确认/);
    assert.notEqual(c.data.db.health.bodyGoalDrafts[0].notes,'foreign');
});

test('failed local intent cannot send AI or photos; retry drains current dirty draft once before explicit provider',async()=>{
    const c=fixture();
    c.input('Notes','keep private input');const old=copy(c.health.dietGoal);
    const hold=c.delayWrite();
    const sending=c.data.requestWeightLossPlan({bodyPhotos:[{angle:'正面',file:{name:'synthetic-image'}}]});
    assert.equal(c.calls.length,0);assert.equal(c.data._bodyPending,true);
    assert.match(c.fields.Status.textContent,/等待/);
    hold.reject(Error('native refused'));await sending;
    assert.equal(c.calls.length,0);assert.equal(c.data._dbDirty,true);assert.equal(c.data._bodyPending,false);
    assert.match(c.fields.Status.textContent,/未确认/);assert.deepEqual(copy(c.health.dietGoal),old);
    assert.equal(c.health.bodyGoalDrafts[0].notes,'keep private input');assert.doesNotMatch(JSON.stringify(c.data.db),/synthetic-image/);
    const before=c.writes.length;
    await c.data.requestWeightLossPlan();
    assert.equal(c.writes.length,before+1);assert.equal(c.calls.length,1);
    assert.equal(c.calls[0][0].notes,'keep private input');assert.equal(c.data._dbDirty,false);
});

test('concurrent edit while first ACK drains never sends superseded form; repeated click starts no second operation',async()=>{
    const c=fixture();
    c.input('Notes','old');
    const hold=c.delayWrite(),first=c.data.requestWeightLossPlan();
    const second=c.data.requestWeightLossPlan();
    c.input('Notes','new');
    hold.resolve();await Promise.all([first,second]);
    assert.equal(c.calls.length,0);assert.equal(c.native.health.bodyGoalDrafts[0].notes,'new');assert.equal(c.data._bodyPending,false);
    assert.match(c.fields.Status.textContent,/输入已保存/);
    await c.data.requestWeightLossPlan();assert.equal(c.calls.length,1);assert.equal(c.calls[0][0].notes,'new');
});

test('direction/restore-generation/route change and cancelled photograph during explicit proof never request model',async()=>{
    for(const change of ['generation','direction','route','cancel']){
        const c=fixture();const wait=c.delayRead(),abort=new AbortController();
        const sending=c.data.requestWeightLossPlan({signal:abort.signal,bodyPhotos:change==='cancel'?[{angle:'正面',file:{name:'synthetic'}}]:[]});
        while(!c.reads.length)await Promise.resolve();
        if(change==='generation')c.setGeneration('restore-other');
        if(change==='direction')c.health.goalType='gain';
        if(change==='route')c.setRoute({profileId:'other',modelId:'text',provider:'openai',baseUrl:'https://other.invalid'});
        if(change==='cancel')abort.abort();
        wait.resolve();await sending;
        assert.equal(c.calls.length,0,change);assert.equal(c.data._bodyPending,false,change);
    }
});

test('blocked authority keeps draft in memory with no write and no false ACK; genuine local-only exact proof works',async()=>{
    const c=fixture();c.data._dbWriteBlocked=true;
    c.input('Notes','retained');
    assert.equal(c.health.bodyGoalDrafts[0].notes,'retained');assert.equal(c.mirrors.length,0);assert.match(c.fields.Status.textContent,/未确认/);
    await c.data.requestWeightLossPlan();assert.equal(c.calls.length,0);assert.equal(c.writes.length,0);assert.equal(c.reads.length,0);
    const local=fixture();local.data._storageMode='localStorage';
    assert.ok(await local.data.saveBodyGoalIntent());assert.deepEqual(local.reads,['read']);
    local.data._storage.staged=async()=>{throw Error('migrated authority unavailable');};
    assert.equal(await local.data.saveBodyGoalIntent(),null);assert.match(local.fields.Status.textContent,/未确认/);
});


test('pre-send fence rejects credential, enabled, reasoning/network, ACP and configured fallback change without exposing credential',async()=>{
    const fallback={profileId:'fallback',modelId:'f',provider:'openai',baseUrl:'https://fallback.invalid',apiKey:'fallback-private',enabled:true};
    for(const change of ['credential','enabled','reasoning','network','acp','fallback-credential']){
        const c=fixture();c.setAlternatives([fallback]);const wait=c.delayRead();
        const sending=c.data.requestWeightLossPlan();
        while(!c.reads.length)await Promise.resolve();
        if(change==='credential')c.changeRoute({apiKey:'different-private'});
        if(change==='enabled')c.changeRoute({enabled:false});
        if(change==='reasoning')c.changeRoute({reasoningDepth:'high'});
        if(change==='network')c.changeRoute({network:{mode:'required'}});
        if(change==='acp')c.changeRoute({acpCwd:'synthetic-changed'});
        if(change==='fallback-credential')c.setAlternatives([{...fallback,apiKey:'changed-fallback'}]);
        wait.resolve();await sending;
        assert.equal(c.calls.length,0,change);assert.match(c.fields.Status.textContent,/模型已变化/);
        assert.doesNotMatch(JSON.stringify([c.data.db,c.fields.Status.textContent]),/synthetic-private|different-private|fallback-private|changed-fallback/);
    }
});

test('DB replacement makes old receipt state unreachable to current pane and old ACK cannot overwrite new screen',async()=>{
    const c=fixture();
    c.input('Notes','old root');const hold=c.delayWrite(),saving=c.data.flush();
    const old=c.data.db,newDb=copy(old);
    newDb.health.bodyGoalDrafts[0].notes='new root';newDb.health.bodyGoalDrafts[0].updatedAt++;
    c.data.db=newDb;
    c.fields.Status.textContent='new pane status';
    hold.resolve();await saving;
    assert.equal(c.data.db,newDb);
    assert.equal(c.fields.Status.textContent,'new pane status');
    assert.equal(c.data.bodyPlanFormState().params.notes,'new root');
    assert.doesNotMatch(c.data.bodyPlanFormState().draftStatus,/输入已保存|未确认/);
});

test('goal notes IME never stages interim text, unrelated goal edit preserves durable note, commit once and cancellation no-op',async()=>{
    const c=fixture(), n=c.fields.Notes;
    n.id='planNotes';n.value='原备注';
    const event=(type,isComposing=false)=>c.data.editBodyGoalNote({target:n,type,isComposing});
    assert.equal(event('input'),true);
    await c.data.flush();
    const before={writes:c.writes.length,mirrors:c.mirrors.length,stamp:c.native.lastModified};
    event('compositionstart');
    n.value='yuan';assert.equal(event('input',true),false);
    n.value='yuanbei';assert.equal(event('input',true),false);
    assert.equal(await c.data.saveBodyGoalIntent({quiet:true}),null);
    await c.data.requestWeightLossPlan();
    assert.equal(c.calls.length,0);
    assert.equal(c.health.bodyGoalDrafts[0].notes,'原备注');
    assert.equal(c.writes.length,before.writes);
    assert.equal(c.mirrors.length,before.mirrors);
    assert.equal(c.native.lastModified,before.stamp);
    c.input('Height','171');await c.data.flush();
    assert.equal(c.native.health.bodyGoalDrafts[0].notes,'原备注');
    assert.equal(c.native.health.bodyGoalDrafts[0].height,'171');
    const beforeCommit=c.writes.length;
    n.value='最终备注';event('input',true);
    assert.equal(event('compositionend'),true);
    assert.equal(event('input'),false,'a following noncomposing final input must not stage twice');
    await c.data.flush();
    assert.equal(c.writes.length,beforeCommit+1);
    assert.equal(c.native.health.bodyGoalDrafts[0].notes,'最终备注');
    const afterCommit={writes:c.writes.length,mirrors:c.mirrors.length,stamp:c.native.lastModified};
    event('compositionstart');n.value='最终备注ceshi';event('input',true);
    n.value='最终备注';event('input',true);assert.equal(event('compositionend'),false);
    assert.equal(event('input'),false);
    assert.deepEqual({writes:c.writes.length,mirrors:c.mirrors.length,stamp:c.native.lastModified},afterCommit);
    assert.equal(c.native.health.bodyGoalDrafts[0].notes,'最终备注');
    assert.match(read('goal-plan.js'),/oncompositionstart="data.editBodyGoalNote\(event\)" oncompositionend="data.editBodyGoalNote\(event\)"/);
    assert.match(read('src/features/profile/tide-goals.js'),/\['input', 'compositionstart', 'compositionend'\]/);
});

test('C1 explicit committed goal edits coalesce first prior and latest draft, no generic write on ordinary clean authority',async()=>{
    const c=fixture();c.enableGoal();
    for(let i=0;i<20;i++)c.input('Notes','goal '+i);
    assert.equal(c.goalWrites.length,0);assert.equal(c.writes.length,0);
    assert.equal(c.data._syncIntentState.goal.before.draft,null);
    await c.data.flush();
    assert.equal(c.goalWrites.length,1);assert.equal(c.writes.length,0);
    assert.equal(c.goalWrites[0].before.draft,null);assert.equal(c.goalWrites[0].after.draft.notes,'goal 19');
    assert.equal(c.native.health.bodyGoalDrafts[0].notes,'goal 19');
    assert.match(c.fields.Status.textContent,/输入已保存/);
    assert.equal(c.mirrors.length,40,'C1 deliberately keeps old recovery mirrors; C2 later');
});

test('C1 generic pending or full in-flight dominates accepted later goal notes',async()=>{
    const c=fixture();c.enableGoal();
    c.input('Notes','first narrow');
    c.data.db.health.profile.nickname='synthetic profile';
    c.data.save({render:false});
    c.input('Notes','full pending');
    const wait=c.delayWrite(),save=c.data.flush();
    assert.equal(c.goalWrites.length,0);assert.equal(c.writes.length,1);
    c.input('Notes','full in-flight');
    wait.resolve();await save;
    assert.equal(c.goalWrites.length,0);assert.equal(c.writes.length,2);
    assert.equal(c.native.health.bodyGoalDrafts[0].notes,'full in-flight');
    assert.equal(c.native.health.profile.nickname,'synthetic profile');
});

test('C1 narrow in-flight successor uses contiguous exact previous and after; abort merges first-before and latest after on explicit retry',async()=>{
    const c=fixture();c.enableGoal();
    c.input('Notes','first');const hold=c.delayWrite(),run=c.data.flush();
    c.input('Notes','second');
    assert.equal(c.goalWrites.length,1);
    hold.reject(Object.assign(Error('queued pass superseded'),{code:'GOAL_SCOPE_SUPERSEDED'}));
    await assert.rejects(run,/superseded/);
    assert.equal(c.writes.length,0);assert.equal(c.data._dbDirty,true);
    assert.equal(c.data._syncIntentState.goal.before.draft,null);
    assert.equal(c.data._syncIntentState.goal.after.draft.notes,'second');
    await c.data.flush();
    assert.equal(c.goalWrites.length,2);assert.equal(c.writes.length,0);
    assert.equal(c.goalWrites[1].before.draft,null);
    assert.equal(c.native.health.bodyGoalDrafts[0].notes,'second');
    c.input('Notes','third');
    const waiting=c.delayWrite(),third=c.data.flush();
    c.input('Notes','fourth');
    waiting.resolve();await third;
    assert.equal(c.goalWrites.length,4);
    assert.equal(c.goalWrites[3].before.draft.notes,'third');
    assert.equal(c.goalWrites[3].after.draft.notes,'fourth');
});

test('C1 mismatch requires explicit full retry; stale blocked never falls back; unsupported named/local uses full',async()=>{
    const c=fixture();c.enableGoal();
    c.input('Notes','retain');const hold=c.delayWrite(),run=c.data.flush();
    hold.reject(Object.assign(Error('scope mismatch'),{code:'GOAL_SCOPE_MISMATCH'}));
    await assert.rejects(run,/scope mismatch/);
    assert.equal(c.writes.length,0);assert.equal(c.data._dbDirty,true);assert.equal(c.data._syncIntentState.goal,null);
    await c.data.flush();assert.equal(c.writes.length,1);assert.equal(c.native.health.bodyGoalDrafts[0].notes,'retain');
    c.input('Notes','stale');const pending=c.delayWrite(),stale=c.data.flush();
    c.data._storage.blocked=true;pending.reject(Object.assign(Error('stale'),{code:'STALE_WORKING_SNAPSHOT'}));
    await assert.rejects(stale,/stale/);await assert.rejects(c.data.flush(),/草稿/);
    assert.equal(c.writes.length,1);assert.equal(c.native.health.bodyGoalDrafts[0].notes,'retain');
    const local=fixture();local.input('Notes','ordinary fallback');await local.data.flush();
    assert.equal(local.goalWrites.length,0);assert.equal(local.writes.length,1);
});

test('C2 changed goal commits mirror latest exact event, never full metadata; identical input mirrors nothing',async()=>{
    const c=fixture();c.enableCompact();
    for(let i=0;i<20;i++)c.input('Notes','compact '+i);
    assert.equal(c.goalMirrors.length,20);
    assert.equal(c.goalMirrors[0].before.draft,null);
    for(let i=1;i<20;i++)assert.deepEqual(c.goalMirrors[i].before,c.goalMirrors[i-1].after);
    assert.equal(c.goalMirrors.at(-1).after.draft.notes,'compact 19');
    assert.equal(c.mirrors.filter(x=>x.key==='db').length,0);
    assert.equal(c.mirrors.filter(x=>x.key==='cfg').length,20,'existing config mirror unchanged');
    for(let i=0;i<20;i++)c.input('Notes','compact 19');
    assert.equal(c.goalMirrors.length,20);assert.equal(c.goalWrites.length,0);
    assert.match(c.fields.Status.textContent,/等待/);
    await c.data.flush();
    assert.equal(c.goalWrites.length,1);assert.equal(c.native.health.bodyGoalDrafts[0].notes,'compact 19');
    assert.match(c.fields.Status.textContent,/输入已保存/);
});

test('C2 pagehide while only goal in flight reuses aggregate active command; later generic full dominates',async()=>{
    const c=fixture();c.enableCompact();
    c.input('Notes','first');c.input('Notes','aggregate');
    const hold=c.delayWrite(),run=c.data.flush();
    c.data.flushSync(); // existing visibility/pagehide hook invokes same method
    assert.equal(c.goalMirrors.at(-1).before.draft,null);
    assert.equal(c.goalMirrors.at(-1).after.draft.notes,'aggregate');
    assert.equal(c.mirrors.filter(x=>x.key==='db').length,0);
    c.input('Notes','newer');
    assert.equal(c.goalMirrors.at(-1).before.draft.notes,'aggregate');
    assert.equal(c.goalMirrors.at(-1).after.draft.notes,'newer');
    c.data.db.health.profile.nickname='other draft';
    c.data.save({render:false,sync:false});
    assert.equal(c.mirrors.filter(x=>x.key==='db').length,1);
    c.input('Notes','mixed');c.data.flushSync();
    assert.equal(c.goalMirrors.length,4,'no compact slot after mixed full');
    assert.equal(c.mirrors.filter(x=>x.key==='db').length,3);
    hold.resolve();await run;
    assert.equal(c.goalWrites.length,1);assert.equal(c.writes.length,1);
    assert.equal(c.native.health.profile.nickname,'other draft');
    assert.equal(c.native.health.bodyGoalDrafts[0].notes,'mixed');
});

test('C2 handled compact quota attempt never triggers duplicate large fallback or false ACK; unsupported scope keeps old full mirror',async()=>{
    const c=fixture();c.enableCompact(true);
    c.input('Notes','keep private');
    assert.equal(c.goalMirrors.length,1);
    assert.equal(c.mirrors.filter(x=>x.key==='db').length,0);
    const hold=c.delayWrite(),run=c.data.flush();
    hold.reject(Error('synthetic native fault'));
    await assert.rejects(run,/native fault/);
    assert.equal(c.data._dbDirty,true);assert.match(c.fields.Status.textContent,/未确认/);
    assert.equal(c.data.db.health.bodyGoalDrafts[0].notes,'keep private');
    await c.data.flush();
    assert.equal(c.native.health.bodyGoalDrafts[0].notes,'keep private');
    const unsupported=fixture();unsupported.enableCompact(false);
    unsupported.input('Notes','ordinary fallback');
    assert.equal(unsupported.goalMirrors.length,1);
    assert.equal(unsupported.mirrors.filter(x=>x.key==='db').length,1);
    await unsupported.data.flush();assert.equal(unsupported.native.health.bodyGoalDrafts[0].notes,'ordinary fallback');
});

test('C2 generation/adapter changes reject stale active compact scope, keep conservative full mirror',async()=>{
    const c=fixture();c.enableCompact();
    c.input('Notes','generation A');
    c.setGeneration('new restore');
    c.data.flushSync();
    assert.equal(c.goalMirrors.length,1);
    assert.equal(c.mirrors.filter(x=>x.key==='db').length,1);
});

test('C2 actual owner prepares once for same adapter, awaits before editing, adapter replacement requires fresh preparation',async()=>{
    const c=fixture(),api=c.mirrorApi,hold=gate(),firstAdapter=c.data._storage;
    let calls=0;
    firstAdapter.prepareGoalMirror=async function(...args){
        assert.equal(args.length,0,'no caller-supplied module/manager');
        calls++;await hold.promise;this.flushGoalSync=()=>true;return true;
    };
    assert.equal(api.prepared(c.data),false);
    const one=api.prepare(c.data),two=api.prepare(c.data);
    assert.equal(one,two);await Promise.resolve();assert.equal(calls,1);
    assert.equal(api.prepared(c.data),false);
    hold.resolve();await Promise.all([one,two]);
    assert.equal(api.prepared(c.data),true);
    await api.prepare(c.data);assert.equal(calls,1);
    const second={...firstAdapter};delete second.flushGoalSync;second.prepareGoalMirror=async function(){calls++;this.flushGoalSync=()=>true;return true;};
    c.data._storage=second;assert.equal(api.prepared(c.data),false);
    await api.prepare(c.data);assert.equal(calls,2);assert.equal(api.prepared(c.data),true);
});

test('C2 prepare failure never blocks safe old full-mirror goal editing; no retry/import from changed input',async()=>{
    const c=fixture(),api=c.mirrorApi;let calls=0;
    c.data._storage.goalCas=true;
    c.data._storage.prepareGoalMirror=async()=>{calls++;throw Error('offline codec unavailable');};
    await api.prepare(c.data);assert.equal(calls,1);assert.equal(api.prepared(c.data),true);
    c.input('Notes','fallback');assert.equal(calls,1);
    assert.equal(c.mirrors.filter(x=>x.key==='db').length,1);
    await c.data.flush();
    assert.equal(c.native.health.bodyGoalDrafts[0].notes,'fallback');
});
