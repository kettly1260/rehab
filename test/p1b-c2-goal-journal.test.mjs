import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGoalPending } from '../storage/goal-emergency-journal.js';
const generation='rehab_pro_storage',old='a'.repeat(32),parent='b'.repeat(32),other='c'.repeat(32);
const goal=(n,updatedAt)=>({direction:'loss',draft:{id:'loss',notes:n,updatedAt},reeval:null});
const before=goal('old',1),first=goal('first',2),second=goal('second',3),third=goal('third',4);
const build=(state,command,clock)=>buildGoalPending(state,command,clock,'synthetic',generation);
test('C2 journal exact own parent rebase and same-event dedupe; unrelated revision and full pending fail compact',()=>{
    const trusted={stamp:old,lastModified:1};
    const one=build({trusted},{before,after:first},2);assert.ok(one);
    const two=build({trusted,pending:one,inFlight:parent,goalFlight:{command:{before,after:first},clock:2}},{before:first,after:second},3);assert.ok(two);
    assert.equal(two.goal.parentCommit,parent);assert.deepEqual(two.goal.parentGoal,first);
    assert.equal(build({trusted:{stamp:other,lastModified:2},pending:two},{before:second,after:third},4),null);
    const three=build({trusted:{stamp:parent,lastModified:2},pending:two},{before:second,after:third},4);assert.ok(three);
    assert.equal(three.goal.baseStamp,parent);assert.deepEqual(three.goal.before,first);assert.deepEqual(three.goal.after,third);assert.equal(three.goal.parentCommit,null);
    const duplicate=build({trusted:{stamp:parent,lastModified:2},pending:three},{before:second,after:third},4);assert.deepEqual(duplicate,three);
    assert.equal(build({trusted,pending:{metadata:'full'}},{before,after:first},2),null);
    assert.equal(build({trusted,inFlight:parent},{before,after:first},2),null);
});

test('C2 exceptional selector actual storage access failure after matching prefix is read-only, malformed data is not access failure',async()=>{
    const {selectEmergency}=await import('../storage/emergency-recovery-selection.js');
    const key='db:emergency-v2:other',native={generation,stamp:old,lastModified:1,root:{lastModified:1}};
    const notices=[],host={toast:{show:m=>notices.push(m)},confirm:()=>{throw new Error('must not confirm malformed/unavailable');}};
    for(const ls of [
        {length:1,key:()=>key,getItem:()=>{throw new Error('unavailable');}},
        {length:2,key:i=>i===0?key:(()=>{throw new Error('unavailable');})(),getItem:()=>'{bad'}
    ]) assert.deepEqual(await selectEmergency(ls,'db:emergency-v2:',host,native,{},'db'),{candidate:false,blocked:true});
    assert.ok(notices.every(m=>m.includes('本页暂不保存')));
    assert.deepEqual(await selectEmergency({length:1,key:()=>key,getItem:()=>'{bad'},'db:emergency-v2:',host,native,{},'db'),{candidate:null,blocked:false});
});
