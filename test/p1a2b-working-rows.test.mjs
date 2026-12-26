import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkingRevision, revisionState } from '../storage/working-revision.js';
import { prepareCoachRows } from '../storage/working-row-commit.js';

const old={id:'reply',role:'assistant',pending:true,updatedAt:1,content:''};
const final={...old,pending:false,updatedAt:2,content:'answer'};
test('Coach proof requires absent new row or exact prior, conflict is all-or-nothing and identical retry idempotent',()=>{
    assert.deepEqual(prepareCoachRows([old],[null],[null]),[old]);
    assert.deepEqual(prepareCoachRows([final],[old],[old]),[final]);
    assert.deepEqual(prepareCoachRows([final],[old],[final]),[final]);
    assert.throws(()=>prepareCoachRows([final],[old],[{...old,deleted:true}]),{code:'STALE_WORKING_ROW'});
    assert.throws(()=>prepareCoachRows([final,{id:'user'}],[old,null],[old,{id:'user',content:'other'}]),{code:'STALE_WORKING_ROW'});
});
function manager() {
    const host={};const notices=[];Object.assign(host,{toast:{show:message=>notices.push(message)}});
    const ls=/** @type {Storage} */ (/** @type {unknown} */ ({}));
    const value=createWorkingRevision('db',host,ls,()=>true);value.setTrusted('before',{lastModified:10});
    return {value,notices};
}
test('same-tab queued full split is captured only after row ACK and reconciled working row',async()=>{
    const {value}=manager(),working={row:old};let release=()=>{},started=()=>{};
    const waiting=new Promise(resolve=>{started=()=>resolve(undefined);});
    const row=value.commitRows(async opts=>{started();await new Promise(resolve=>{release=()=>resolve(undefined);});return {prior:opts.expectedRevision,stamp:opts.nextRevision,foreign:false,changed:true,rows:[final]};},rows=>{working.row=rows[0];return true;},false);
    await waiting;
    const full=value.serialize(()=>{assert.deepEqual(working.row,final);return value.commit({lastModified:11},'root',async opts=>{assert.notEqual(opts.expectedRevision.stamp,'before');},false);});
    release();await row;await full;
    assert.equal(value.expected().lastModified,11);
});
test('foreign receipt ACK reconciles only named row and never adopts foreign stamp for stale whole save',async()=>{
    const {value}=manager();let applied=false;
    const ack=await value.commitRows(async opts=>({prior:revisionState('foreign',{lastModified:20}),stamp:opts.nextRevision,foreign:true,changed:true,rows:[final]}),()=>{applied=true;return true;},true);
    assert.equal(applied,true);assert.equal(ack.foreign,true);assert.equal(value.blocked,true);
    assert.throws(()=>value.expected(),{code:'STALE_WORKING_SNAPSHOT'});
});
test('post-ACK reconciliation failure blocks future whole save instead of adopting new trust',async()=>{
    const {value}=manager();const ack=await value.commitRows(async opts=>({prior:opts.expectedRevision,stamp:opts.nextRevision,foreign:false,changed:true,rows:[final]}),()=>false,false);
    assert.equal(ack.reconciled,false);assert.equal(value.blocked,true);
    assert.throws(()=>value.expected(),{code:'STALE_WORKING_SNAPSHOT'});
});

test('first-run pending native root missing requires a full durable snapshot and exact row readback',async()=>{
    const {createCoachTurnPersistence}=await import('../src/features/coach/turn-persistence.js');
    const user={id:'u',role:'user',content:'new question'},pending={id:'p',role:'assistant',pending:true};
    let writes=0,flushed=false,mismatch=false;
    const data={DB_KEY:'db',_storageMode:'idb',db:{health:{aiAdviceChat:[user,pending]}},save(){writes++;},async flush(){flushed=true;}};
    const host={adviceCollections:{async putCoachTurn(){throw Object.assign(new Error('missing root'),{code:'MISSING_WORKING_ROOT'});},async getByIds(){assert.equal(flushed,true);return mismatch?[]:[user,pending];}}};
    const state={pendingId:'p',userMessageId:'u',priorRows:[],coachSessionId:'s',options:{},trashEntry:null,prompt:user.content,checkTurnPrescription:async()=>false,isStale:()=>false};
    const first=createCoachTurnPersistence(data,host,state);
    assert.equal(await first.saveTurn(false),true);assert.equal(first.acknowledged(),true);assert.equal(writes,1);
    mismatch=true;flushed=false;
    const broken=createCoachTurnPersistence(data,host,state);
    assert.equal(await broken.saveTurn(false),false);assert.equal(broken.acknowledged(),false);assert.equal(writes,2);
    assert.deepEqual(data.db.health.aiAdviceChat,[]);
});
