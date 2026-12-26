// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/features/workout/settlement-commit.js', import.meta.url), 'utf8');
function harness({kind='strength', plan=false, short=false, includeLive=false, deleted=false, livePlan=false, altered=false}={}) {
    const runId='synthetic-run', receipt={id:'native-history',finalizeId:runId,duration:35,updatedAt:100,deleted};
    const record={id:'pending-history',finalizeId:runId,...(plan?{__planCtx:{planId:'p'}}:{})};
    const entry={kind,runId,generation:'g',record,shortPlan:short};
    const live={history:includeLive?[{...receipt,...(altered?{duration:36}:{})}]:[],dailyPlans:plan?[{id:'p',lastSettlementRunId:livePlan?runId:'old'}]:[],otherDraft:'unsaved-local-value'};
    const native={history:short?[]:[receipt],dailyPlans:plan?[{id:'p',lastSettlementRunId:runId}]:[]};
    const calls=[],toasts=[],events=[];
    let pending=entry,owned=true;
    const host={
        data:{_storageMode:'localStorage',DB_KEY:'db',db:live,_dbDirty:true,save(){calls.push('UNEXPECTED_SAVE');},flush(){calls.push('UNEXPECTED_FLUSH');},render(){calls.push('render');}},
        workoutState:{settlementGeneration:()=> 'g', readPendingSettlement:()=>pending, readJournal:()=>null, clear(){calls.push('clear-journal');}, _settlementAfterCommit:{runId,fn:()=>calls.push('cooldown')}},
        trainingRuntime:{markFinalized:()=>calls.push('ledger'),getSession:()=>({runId}),clearSession:()=>calls.push('clear-session')},
        workoutTabLock:{markFinalized:()=>calls.push('ledger'),hasOwnership:()=>owned,readTabLock:()=>({runId}),release:()=>{owned=false;calls.push('release');}},
        workout:{speak:()=>calls.push('speak'),cleanupSettlement:()=>calls.push('cleanup')},
        cardio:{speak:()=>calls.push('speak'),closeEditModal:()=>calls.push('close-cardio')},
        haptics:{success:()=>calls.push('haptic')},
        toast:{show:(...args)=>toasts.push(args)},
        dispatchEvent:e=>events.push(e.detail),errorBus:{report:(...args)=>calls.push(['error',...args])}
    };
    const localStorage={getItem:key=>key==='db'?JSON.stringify(native):null,removeItem(){calls.push('remove-pending');pending=null;}};
    const context=vm.createContext({window:host,localStorage,structuredClone,CustomEvent:class {constructor(_name,opts){this.detail=opts.detail;}}});
    vm.runInContext(source,context);
    const state=host.workoutState;
    state.clearPendingSettlement=()=>{calls.push('clear-pending');pending=null;};
    return {host,state,entry,live,native,calls,toasts,events};
}

for (const kind of ['strength','cardio']) test('foreign durable '+kind+' receipt returns true but preserves stale draft and never signals ordinary completion',async()=>{
    const c=harness({kind});
    const before=JSON.stringify(c.live);
    assert.equal(await c.state.commitPendingSettlementImpl(c.entry),true);
    assert.equal(JSON.stringify(c.live),before);
    assert.equal(c.state.readPendingSettlement(),null);
    assert.ok(c.calls.includes('ledger'));assert.ok(c.calls.includes('release'));
    assert.ok(c.calls.includes('clear-journal'));
    assert.equal(c.host.data._dbDirty,true);
    assert.equal(c.events.length,0);
    assert.equal(c.calls.some(x=>['UNEXPECTED_SAVE','UNEXPECTED_FLUSH','cooldown','speak','haptic'].includes(x)),false);
    assert.match(c.toasts[0][0],/结算已确认.*保留草稿.*刷新/);
    assert.equal(c.toasts[0][1],'warn');
});
test('exact live durable strength receipt follows normal completion without new save', async()=>{
    const c=harness({includeLive:true});
    assert.equal(await c.state.commitPendingSettlementImpl(c.entry),true);
    assert.ok(c.calls.includes('speak'));assert.ok(c.calls.includes('haptic'));assert.ok(c.calls.includes('cooldown'));
    assert.equal(c.events[0].phase,'completed');
    assert.equal(c.toasts.length,0);assert.equal(c.calls.includes('UNEXPECTED_SAVE'),false);
});
test('same receipt ID with altered live record is stale and never silently overwritten',async()=>{
    const c=harness({includeLive:true,altered:true});
    assert.equal(await c.state.commitPendingSettlementImpl(c.entry),true);
    assert.equal(c.live.history[0].duration,36);
    assert.equal(c.events.length,0);assert.equal(c.calls.includes('cooldown'),false);assert.match(c.toasts[0][0],/刷新/);
});
test('durably deleted receipt cannot be resurrected; matching live tombstone never announces completion',async()=>{
    for (const includeLive of [true,false]) {
        const c=harness({deleted:true,includeLive});
        const before=JSON.stringify(c.live);
        assert.equal(await c.state.commitPendingSettlementImpl(c.entry),true);
        assert.equal(JSON.stringify(c.live),before);assert.equal(c.events.length,0);
        assert.equal(c.calls.some(x=>['UNEXPECTED_SAVE','UNEXPECTED_FLUSH','cooldown','speak','haptic'].includes(x)),false);
        assert.equal(c.toasts.length,includeLive?0:1);
    }
});
test('short plan requires exact local marker, no receipt fabricated; stale loses no draft or cooldown',async()=>{
    for(const livePlan of [false,true]){
        const c=harness({plan:true,short:true,livePlan});
        assert.equal(await c.state.commitPendingSettlementImpl(c.entry),true);
        assert.equal(c.live.history.length,0);assert.equal(c.live.dailyPlans[0].lastSettlementRunId,livePlan?c.entry.runId:'old');
        assert.equal(c.events.length,livePlan?1:0);assert.equal(c.calls.includes('cooldown'),livePlan);
        assert.match(c.toasts[0][0],livePlan?/未保存过短训练记录/:/刷新/);
        assert.equal(c.calls.includes('UNEXPECTED_SAVE'),false);
    }
});
