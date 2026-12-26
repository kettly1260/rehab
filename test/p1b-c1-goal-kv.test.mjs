import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGoalMetadata } from '../storage/goal-kv-write.js';

const base = () => ({lastModified:10,deviceId:'synthetic',history:[],health:{goalType:'loss',aiAdviceChat:[],
    bodyGoalDrafts:[{id:'loss',updatedAt:1,notes:'before',unknown:'keep'},{id:'gain',updatedAt:1,notes:'other'}],
    dietGoal:{dailyCal:1700,needsReeval:false},foodLogs:[{id:'food'}]},syncMeta:{cursor:'c'}});
const project = d => ({direction:d.health.goalType,draft:d.health.bodyGoalDrafts.find(row=>row.id===d.health.goalType&&!row.deleted)||null,
    reeval:d.health.dietGoal?[d.health.dietGoal.needsReeval===true,d.health.dietGoal.source??null]:null});
function edit(root) {
    const next=structuredClone(root);
    next.lastModified++;
    next.health.bodyGoalDrafts=[next.health.bodyGoalDrafts[1],{...next.health.bodyGoalDrafts[0],updatedAt:2,notes:'after'}];
    next.health.dietGoal={source:'legacy_recommended',...next.health.dietGoal,needsReeval:true};
    return next;
}
const apply=(root,next,before=project(root),after=project(next))=>buildGoalMetadata(root,next,{before,after});
test('C1 exact goal projection preserves unrelated root and unknown draft fields without key-order dependence',()=>{
    const root=base(), next=edit(root), reordered={health:next.health,syncMeta:next.syncMeta,deviceId:next.deviceId,history:[],lastModified:next.lastModified};
    assert.deepEqual(apply(root,reordered),next);
    assert.deepEqual(root,base());
    const review=base(); review.lastModified++;
    review.health.dietGoal={source:'legacy_recommended',...review.health.dietGoal,needsReeval:true};
    assert.deepEqual(apply(root,review),review);
});
test('C1 exact scope rejects prior mismatch, duplicate/tombstone, unrelated config/history/diet/direction, missing fields and unchanged goals',()=>{
    const root=base();
    for(const change of [
        n=>n.syncMeta.cursor='foreign',n=>n.health.foodLogs.push({id:'new'}),n=>n.health.dietGoal.dailyCal=2000,
        n=>n.health.goalType='gain',n=>n.health.bodyGoalDrafts[0].notes='different-other',
        n=>delete n.health.bodyGoalDrafts[1].unknown,n=>n.health.bodyGoalDrafts[1].deleted=true,
        n=>n.history.push({id:'h'}),n=>n.health.aiAdviceChat.push({id:'a'}),n=>n.deviceId='other',n=>n.lastModified=10
    ]) {const next=edit(root);change(next);assert.throws(()=>apply(root,next),{code:'GOAL_SCOPE_MISMATCH'});}
    const next=edit(root);assert.throws(()=>apply(root,next,{...project(root),draft:{...project(root).draft,notes:'wrong'}}),{code:'GOAL_SCOPE_MISMATCH'});
    for(const variant of [r=>r.health.bodyGoalDrafts[0].deleted=true,r=>r.health.bodyGoalDrafts.push({...r.health.bodyGoalDrafts[0]})]){
        const invalid=base();variant(invalid);assert.throws(()=>apply(invalid,edit(invalid)),{code:'GOAL_SCOPE_MISMATCH'});
    }
    const unchanged=base();unchanged.lastModified++;assert.throws(()=>apply(root,unchanged),{code:'GOAL_SCOPE_MISMATCH'});
});
