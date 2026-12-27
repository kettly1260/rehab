import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {parkAppendScope,transitionAppendScope} from '../storage/s3-append-scope-pure.js';
const hash=value=>createHash('sha256').update(value).digest('hex');
const target=cfg=>JSON.stringify([cfg.mode,cfg.solSyncSpace,cfg.s3?.endpoint,cfg.s3?.region,cfg.s3?.bucket,cfg.s3?.key,cfg.dav?.url]);
const append=(bucket='a',key='account1')=>({mode:'s3',solSyncSpace:'append-only-v3',s3:{endpoint:'https://fixture.invalid',region:'test',bucket,key}});
const strict=(cfg)=>({...cfg,solSyncSpace:'isolated-v2'});
const none={mode:'none',solSyncSpace:'legacy-readonly'};
function owner(cfg){
    return {targetIdentity:target,sha256:async value=>hash(value),
        isAppendSpace(next=cfg){return next.mode==='s3'&&next.solSyncSpace==='append-only-v3';},
        isIsolatedSpace(next=cfg){return next.solSyncSpace==='isolated-v2';}};
}
const metaFor=cfg=>{
    const scope=hash(target(cfg));return {solScope:scope,appendReceipt:{schema:'rehab-append-v1',scope,epoch:'root',commits:['a'.repeat(64)],tips:['a'.repeat(64)],revisions:{x:'old'},tombstones:{x:['a'.repeat(64)]}},
        appendRestoreIntents:{x:{scope,tombstones:['a'.repeat(64)]}}};
};
test('return preserves exact receipt and restore marks after different bucket/account/strict mode, with manual reactivation required',async()=>{
    const a=append(),b=append('b'),different=append('a','account2'),v2=strict(a),initial=metaFor(a),scope=initial.solScope;
    let next=await transitionAppendScope(owner(a),target(a),b,initial);
    assert.equal(next.appendReceipt,undefined);
    assert.deepEqual(next.appendScopeArchive[scope].receipt,initial.appendReceipt);
    next=await transitionAppendScope(owner(b),target(b),different,next);
    assert.equal(next.appendReceipt,undefined);
    next=await transitionAppendScope(owner(different),target(different),v2,next);
    assert.equal(next.appendReceipt,undefined);
    assert.ok(next.appendScopeArchive[scope]);
    next=await transitionAppendScope(owner(v2),target(v2),a,next);
    assert.deepEqual(next.appendReceipt,initial.appendReceipt);
    assert.deepEqual(next.appendRestoreIntents,initial.appendRestoreIntents);
    assert.equal(next.solScope,scope);
    assert.equal(next.appendNeedsReview,true);
    assert.equal(next.appendScopeArchive,undefined);
});
test('legacy migration receipt stays tied to target through configuration switches; unrelated accounts cannot reuse it',async()=>{
    const a=append(),v2=strict(a),oldScope=hash(target(v2)),manifest='digest';
    let next=await transitionAppendScope(owner(v2),target(v2),a,{solScope:oldScope,appliedManifest:manifest});
    assert.deepEqual(next.legacyAppliedManifest,{scope:oldScope,hash:manifest});
    next=await transitionAppendScope(owner(a),target(a),none,next);
    assert.equal(next.legacyAppliedManifest,undefined);
    const other=await transitionAppendScope(owner(none),target(none),append('a','account2'),next);
    assert.equal(other.legacyAppliedManifest,undefined);
    next=await transitionAppendScope(owner(none),target(none),a,next);
    assert.deepEqual(next.legacyAppliedManifest,{scope:oldScope,hash:manifest});
});
test('local-only receipt archive rejects invalid scope and retains prior state without destructive eviction',async()=>{
    const a=append(),m=metaFor(a);
    const archive=parkAppendScope(m);
    assert.deepEqual(archive[m.solScope].receipt,m.appendReceipt);
    assert.throws(()=>parkAppendScope({...m,solScope:'wrong'}),/不一致/);
    assert.throws(()=>parkAppendScope({appendScopeArchive:{bad:{receipt:{scope:'bad'}}}}),/无效/);
    let full={};
    for(let i=0;i<8;i++){
        const cfg=append('bucket'+i);const entry=metaFor(cfg);
        full={...full,...parkAppendScope(entry)};
    }
    const local={...m,appendScopeArchive:full};
    const before=JSON.stringify(local);
    await assert.rejects(transitionAppendScope(owner(a),target(a),none,local),/过多/);
    assert.equal(JSON.stringify(local),before);
});
