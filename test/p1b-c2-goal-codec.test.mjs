import assert from 'node:assert/strict';
import test from 'node:test';
import { projectGoal, applyGoalMetadata, composeGoalCommands, encodeGoalSlot, decodeGoalSlot, goalSlotCandidate, emergencyCandidate, decideEmergency, GOAL_SLOT_MAX_BYTES } from '../storage/goal-emergency-codec.js';
const generation='rehab_pro_storage',stamp='a'.repeat(32),parent='b'.repeat(32),foreign='c'.repeat(32);
const root=()=>({lastModified:10,deviceId:'synthetic',history:[],health:{goalType:'loss',aiAdviceChat:[],
    bodyGoalDrafts:[{id:'loss',updatedAt:1,notes:'old',unknown:{keep:'值'}},{id:'gain',updatedAt:1,notes:'other'}],
    dietGoal:{dailyCal:1700,needsReeval:false},foodLogs:[{id:'food'}]},syncMeta:{cursor:'keep'}});
function command(r,n,at) {
    const before=projectGoal(r),after={...before,draft:{...before.draft,notes:n,updatedAt:at},
        reeval:[true,before.reeval?.[1]??'legacy_recommended']};
    return {before,after};
}
const native=(r=root(),s=stamp)=>({root:r,stamp:s,lastModified:r.lastModified,generation});
const input=(r=root(),cmd=command(r,'新输入',11))=>({generation,baseStamp:stamp,baseLastModified:r.lastModified,
    ...cmd,lastModified:11,deviceId:r.deviceId});
const apply=(r,c,at)=>applyGoalMetadata(r,{lastModified:at,deviceId:r.deviceId},c);

test('compact goal codec preserves exact bounded draft and unrelated metadata, no automatic replay',()=>{
    const r=root(),i=input(r),raw=encodeGoalSlot(i),snapshot=structuredClone(r);
    assert.ok(raw);assert.ok(new TextEncoder().encode(raw).byteLength<GOAL_SLOT_MAX_BYTES);
    assert.deepEqual(decodeGoalSlot(raw).after,i.after);
    const selected=goalSlotCandidate(raw,native(r));assert.ok(selected);assert.equal(selected.kind,'goal-v1');
    assert.deepEqual(r,snapshot);
    assert.deepEqual(decideEmergency([selected]),{action:'choose'});
    assert.deepEqual(decideEmergency([selected],'cancel'),{action:'read-only'});
    const decision=decideEmergency([selected],'recover');assert.equal(decision.action,'recover');
    const recovered=applyGoalMetadata(r,{lastModified:decision.candidate.lastModified,deviceId:decision.candidate.deviceId},decision.candidate.command);
    assert.equal(recovered.health.bodyGoalDrafts[1].notes,'新输入');
    assert.deepEqual(recovered.health.bodyGoalDrafts[0],r.health.bodyGoalDrafts[1]);
    assert.deepEqual(recovered.health.bodyGoalDrafts[1].unknown,r.health.bodyGoalDrafts[0].unknown);
    assert.deepEqual(recovered.health.dietGoal,{source:'legacy_recommended',dailyCal:1700,needsReeval:true});
    assert.deepEqual(recovered.health.foodLogs,r.health.foodLogs);assert.deepEqual(recovered.syncMeta,r.syncMeta);
    assert.deepEqual(r,snapshot);
});
test('contiguous compose and actual parent token require exact base and parent projection',()=>{
    const r=root(),first=command(r,'one',11),middle=apply(r,first,11),second=command(middle,'two',12);
    const composed=composeGoalCommands(first,second);assert.deepEqual(composed,{before:first.before,after:second.after});
    assert.equal(composeGoalCommands(first,{before:first.before,after:second.after}),null);
    assert.equal(composeGoalCommands({kind:'full'},second),null);
    assert.equal(composeGoalCommands(first,{kind:'full'}),null);
    assert.equal(composeGoalCommands({...first,kind:'full'},second),null);
    const raw=encodeGoalSlot({...input(r,composed),lastModified:12,parentCommit:parent,parentLastModified:11,parentGoal:first.after});
    assert.ok(raw);
    assert.deepEqual(goalSlotCandidate(raw,native(r))?.command,composed);
    assert.deepEqual(goalSlotCandidate(raw,native(middle,parent))?.command,second);
    assert.equal(goalSlotCandidate(raw,native(middle,foreign)),null);
    assert.equal(goalSlotCandidate(raw,native({...middle,lastModified:10},parent)),null);
    const wrong=structuredClone(middle);wrong.health.bodyGoalDrafts[1].notes='foreign';
    assert.equal(goalSlotCandidate(raw,native(wrong,parent)),null);
    assert.equal(goalSlotCandidate(raw,{...native(middle,parent),generation:'rehab_pro_restore_'+'d'.repeat(32)}),null);
    assert.equal(goalSlotCandidate(raw,native(apply(middle,second,12),parent)),null);
});
test('invalid/malformed/oversize and unknown changed extension never become compact recovery',()=>{
    const make=()=>{const i=input();return {...i,before:structuredClone(i.before),after:structuredClone(i.after)};};
    for(const change of [
        i=>i.baseStamp='not-token',i=>i.generation='foreign',i=>i.lastModified=i.baseLastModified,
        i=>i.after.direction='gain',i=>i.after.draft.deleted=true,i=>i.after.draft.deletedAt=1,
        i=>i.after.draft.unknown.keep='modified',i=>delete i.after.draft.unknown,
        i=>i.after.draft.newUnknown='extension',i=>i.after.draft.notes='字'.repeat(2001),
        i=>i.after.draft.updatedAt=1,i=>i.after.reeval=[true,'invented'],
        i=>i.parentCommit=parent,i=>i.after.draft.extra=undefined,i=>i.kind='full',i=>i.meta={foreign:true}
    ]) {const i=make();change(i);assert.equal(encodeGoalSlot(i),null);}
    const huge=make();huge.before=structuredClone(huge.before);huge.after=structuredClone(huge.after);
    huge.before.draft.unknown=huge.after.draft.unknown={large:'字'.repeat(15000)};
    assert.equal(encodeGoalSlot(huge),null);assert.equal(huge.after.draft.unknown.large.length,15000);
    const sparse=make();sparse.after.draft.unknown=Array(1);assert.equal(encodeGoalSlot(sparse),null);
    const raw=encodeGoalSlot(make());assert.ok(raw);assert.equal(decodeGoalSlot(raw.slice(0,-1)),null);
    const ext=JSON.parse(raw);ext.unexpected='invalid';assert.equal(decodeGoalSlot(JSON.stringify(ext)),null);
    const bad=root();bad.health.bodyGoalDrafts[0].deleted=true;
    assert.equal(goalSlotCandidate(raw,native(bad)),null);
    const duplicate=root();duplicate.health.bodyGoalDrafts.push({...duplicate.health.bodyGoalDrafts[0]});
    assert.equal(goalSlotCandidate(raw,native(duplicate)),null);
    assert.equal(goalSlotCandidate(raw,native({...root(),deviceId:'other'})),null);
    assert.equal(goalSlotCandidate(raw,native({...root(),lastModified:11})),null);
    assert.equal(goalSlotCandidate(raw,native({...root(),__backupRecoveryRevision:'sealed'})),null);
    const changed=root();changed.health.dietGoal.source=null;
    // Source projection null matches absent source, but original Stage A
    // spread preserves explicit null, so the requested default is rejected.
    assert.equal(goalSlotCandidate(raw,native(changed)),null);
});
test('mixed old full and compact candidates count jointly; cancel/multiple retain untouched data',()=>{
    const r=root(),s=native(r),raw=encodeGoalSlot(input(r));assert.ok(raw);const compact=emergencyCandidate(raw,s);assert.ok(compact);
    const old=JSON.stringify({generation,baseStamp:stamp,baseLastModified:10,parentCommit:null,meta:{...r,lastModified:12}});
    const full=emergencyCandidate(old,s);assert.ok(full);assert.equal(full.kind,'full');
    const all=[full,compact],snapshot=structuredClone(all);
    assert.deepEqual(decideEmergency(all,'recover'),{action:'choose'});
    assert.deepEqual(decideEmergency(all,'keep'),{action:'read-only'});
    assert.deepEqual(decideEmergency(all,'cancel'),{action:'read-only'});
    assert.deepEqual(all,snapshot);
    assert.equal(emergencyCandidate(old,{...s,stamp:foreign}),null);
    const bad=JSON.parse(raw);bad.after.draft.deleted=true;bad.meta={lastModified:99};
    assert.equal(emergencyCandidate(JSON.stringify(bad),s),null);
    const parentFull=JSON.stringify({generation,baseStamp:foreign,baseLastModified:1,parentCommit:stamp,meta:{...r,lastModified:12}});
    assert.equal(emergencyCandidate(parentFull,s)?.kind,'full');
    const legacy={...s,stamp:null};assert.equal(emergencyCandidate(JSON.stringify({generation,baseStamp:null,baseLastModified:10,parentCommit:null,meta:{...r,lastModified:12}}),legacy)?.kind,'full');
});

test('legacy-only emergency decisions keep previous writable full-only behavior',()=>{
    const old={kind:'full',meta:{lastModified:2}},other={kind:'full',meta:{lastModified:3}};
    assert.deepEqual(decideEmergency([old],'cancel'),{action:'durable'});
    assert.deepEqual(decideEmergency([old,other],'keep'),{action:'durable'});
    assert.deepEqual(decideEmergency([old,other],'cancel'),{action:'read-only'});
});
