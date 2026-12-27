import assert from 'node:assert/strict';
import test from 'node:test';
import {webcrypto} from 'node:crypto';
import {APPEND_PREFIX,buildAppendCommit,verifyAppendCommit,replayAppendCommits,createAppendOnlyTransport,readAppendHistory,parseS3ListPage} from '../storage/s3-append-protocol-pure.js';
const cryptoApi=/** @type {Crypto} */ (/** @type {unknown} */ (webcrypto));
/** @param {string[]} [restores] */
const op=(entity,id,value,extra={},intent='edit',restores=undefined)=>({entity,intent,record:{id,value,...extra},...(restores?{restores}:{})});
const build=(parents,ops)=>buildAppendCommit(parents,ops,cryptoApi);
const replay=async list=>replayAppendCommits(await Promise.all(list.map(commit=>verifyAppendCommit(commit.key,commit.text,cryptoApi))));

test('two independent writers keep both records, concurrent edits deterministic and conflict trace retained',async()=>{
    const a=await build([], [op('weights','a',1),op('weights','shared',3)]);
    const b=await build([], [op('weights','b',2),op('weights','shared',4)]);
    const one=await replay([a,b]), two=await replay([b,a]);
    assert.deepEqual(one,two); assert.equal(one.entities.weights.length,3);
    assert.equal(one.conflicts.length,1);
    assert.deepEqual(one.tips,[a.id,b.id].sort());
});
test('unobserved and observed ordinary stale edits never resurrect, explicit informed restore survives',async()=>{
    const base=await build([], [op('history','x',1)]);
    const del=await build([base.id],[op('history','x',1,{deleted:true},'delete')]);
    const stale=await build([base.id],[op('history','x',99,{updatedAt:99999})]);
    const mistaken=await build([del.id],[op('history','x',100,{deleted:false})]);
    assert.equal((await replay([base,del,stale,mistaken])).entities.history[0].deleted,true);
    const restore=await build([del.id],[op('history','x',7,{deleted:false},'restore',[del.id])]);
    assert.equal((await replay([base,del,stale,mistaken,restore])).entities.history[0].value,7);
    const forbidden=await build([base.id],[op('history','x',7,{deleted:false},'restore',[del.id])]);
    await assert.rejects(replay([base,del,forbidden]),/墓碑/);
    const del2=await build([stale.id],[op('history','x',1,{deleted:true},'delete')]);
    assert.equal((await replay([base,del,stale,restore,del2])).entities.history[0].deleted,true);
    const both=await build([restore.id,del2.id],[op('history','x',8,{deleted:false},'restore',[del.id,del2.id])]);
    assert.equal((await replay([base,del,stale,restore,del2,both])).entities.history[0].value,8);
});
test('missing parent, digest corruption, unknown entity and duplicate rows fail closed', async()=>{
    const a=await build([], [op('weights','a',1)]);
    const b=await build([a.id], [op('weights','a',2)]);
    await assert.rejects(replay([b]),/父提交/);
    await assert.rejects(verifyAppendCommit(a.key,a.text+' ',cryptoApi),/校验/);
    await assert.rejects(build([], [op('unknown','a',1)]),/格式/);
    await assert.rejects(build([], [op('weights','a',1),op('weights','a',2)]),/重复/);
});
function fakeS3() {
    const objects=new Map(),calls=[];
    const fetchImpl=async (request, opts)=>{
        calls.push({request,opts});
        const url=new URL(request), object=url.pathname.slice('/bucket/'.length);
        assert.ok(opts.headers.Authorization.includes('AWS4-HMAC-SHA256'));
        assert.ok(!Object.keys(opts.headers).some(key=>/^if-(none-)?match$/i.test(key)));
        if (opts.method==='PUT') {assert.ok(object.startsWith(APPEND_PREFIX));objects.set(object,opts.body);return new Response('',{status:200});}
        if (url.searchParams.get('list-type')==='2') {
            assert.equal(url.searchParams.get('prefix'),APPEND_PREFIX);
            const all=[...objects.keys()].sort(), start=url.searchParams.has('continuation-token')?Number(url.searchParams.get('continuation-token')):0;
            const keys=all.slice(start,start+1), next=start+1<all.length;
            return new Response('<ListBucketResult><IsTruncated>'+String(next)+'</IsTruncated>'+keys.map(k=>'<Contents><Key>'+k+'</Key></Contents>').join('')+(next?'<NextContinuationToken>'+String(start+1)+'</NextContinuationToken>':'')+'</ListBucketResult>');
        }
        return objects.has(object)?new Response(objects.get(object)):new Response('',{status:404});
    };
    const cfg={mode:'s3',solSyncSpace:'append-only-v3',endpoint:'https://fixture.invalid',region:'mock',bucket:'bucket',key:'fixture',secret:'fixture-secret'};
    return {objects,calls,cfg,transport:createAppendOnlyTransport(cfg,{fetchImpl,cryptoApi})};
}
test('S3 without ETag/preconditions: shared-prefix concurrent PUT, full paging, same-byte retry and readback',async()=>{
    const {transport,calls,objects}=fakeS3();
    const a=await build([], [op('weights','a',1)]), b=await build([], [op('weights','b',2)]);
    await Promise.all([transport.put(a),transport.put(b)]);
    await transport.put(a);
    const result=await readAppendHistory(transport,cryptoApi);
    assert.equal(objects.size,2); assert.equal(result.entities.weights.length,2);
    assert.equal(calls.filter(c=>c.request.includes('list-type=2')).length,2);
    assert.ok(calls.every(c=>!c.request.includes('manifest.json')));
    await assert.rejects(transport.put({...a,text:a.text+' '}),/校验/);
    assert.equal(objects.size,2);
});
test('malformed/prefix escape or looping list fails, and v2 config cannot open append transport',async()=>{
    assert.throws(()=>parseS3ListPage('<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>'),/分页/);
    assert.throws(()=>parseS3ListPage('<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>rehab/sol-v2/manifest.json</Key></Contents></ListBucketResult>'),/标识|路径/);
    await assert.rejects(readAppendHistory({listPage:async()=>({keys:[],nextToken:'loop'})},cryptoApi),/分页|列表/);
    const {cfg}=fakeS3();
    assert.throws(()=>createAppendOnlyTransport({...cfg,solSyncSpace:'isolated-v2'}),/明确启用/);
});

test('local CAS stores verified record collection and causal frontier atomically; dirty pull, stale local revision and missing object fail closed',async()=>{
    const {transport,objects}=fakeS3();
    const {executeAppendSync}=await import('../storage/s3-append-protocol-pure.js');
    const scope='fixture-scope';
    function client(entities) {
        let state=/** @type {any} */ ({entities,receipt:null,version:0});
        return {get state(){return state;},
            edit(entities){state={...state,entities,version:state.version+1};},
            async exec(mode,seedApproved=false,overrides={}) {
                return executeAppendSync({mode,seedApproved,transport,scope,cryptoApi,
                    capture:async()=>({...structuredClone(state),complete:true}),
                    assertCurrent:c=>{if(c.version!==state.version)throw new Error('revision changed');},
                    commitLocal:async(c,update)=>{if(c.version!==state.version)return false;state={...update,version:state.version+1};return true;},
                    ...overrides});
            }};
    }
    const a=client({weights:[{id:'a',value:1}]}), b=client({});
    await assert.rejects(a.exec('push'),/确认迁移/);
    await a.exec('push',true);
    assert.equal(a.state.receipt.tips.length,1);
    await b.exec('pull');
    assert.equal(b.state.entities.weights[0].value,1);
    b.edit({weights:[{id:'a',value:1},{id:'b',value:3}]});
    await assert.rejects(b.exec('pull'),/待上传/);
    assert.equal(b.state.entities.weights.length,2);
    // Simulate cloud PUT success but native ACK failure. Repeated exact pending
    // transaction must reuse content-addressed identity.
    await assert.rejects(b.exec('push',false,{commitLocal:async()=>false}),/事务未确认/);
    const committedKeys=objects.size;
    await b.exec('push');
    assert.equal(objects.size,committedKeys);
    assert.equal(b.state.entities.weights.length,2);
    await a.exec('pull');
    assert.equal(a.state.entities.weights.length,2);
    objects.delete([...objects.keys()][0]);
    await assert.rejects(a.exec('pull'),/父提交|缺少/);
    assert.equal(a.state.entities.weights.length,2);
});

test('a previously observed independent tip omitted by LIST cannot replace the local frontier or baseline',async()=>{
    const {transport,objects}=fakeS3();
    const {executeAppendSync}=await import('../storage/s3-append-protocol-pure.js');
    const a=await build([], [op('weights','a',1)]),b=await build([], [op('weights','b',2)]);
    await transport.put(a);await transport.put(b);
    let local=/** @type {any} */ ({entities:{},receipt:null});
    let commits=0;
    const pull=()=>executeAppendSync({mode:'pull',scope:'fixture',cryptoApi,transport,assertCurrent:()=>{},
        capture:async()=>({complete:true,...structuredClone(local)}),commitLocal:async(_,next)=>{commits++;local=next;return true;}});
    await pull();
    assert.equal(local.receipt.commits.length,2);
    const before=JSON.stringify(local);
    objects.delete(b.key); // DAG still complete for remaining root!
    await assert.rejects(pull(),/缺少已确认提交/);
    assert.equal(commits,1);
    assert.equal(JSON.stringify(local),before);
});

test('same key with different preexisting bytes is rejected; malformed or truncated XML cannot pass',async()=>{
    const {transport,objects}=fakeS3();
    const a=await build([], [op('weights','a',1)]);
    objects.set(a.key,'corrupted');
    await assert.rejects(transport.put(a),/冲突/);
    assert.equal(objects.get(a.key),'corrupted');
    for(const xml of [
        '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>'+a.key+'</Key></ListBucketResult>',
        '<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>2</KeyCount><Contents><Key>'+a.key+'</Key></Contents></ListBucketResult>',
        '<!DOCTYPE invalid><ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>'
    ]) assert.throws(()=>parseS3ListPage(xml),/格式|闭合|数量/);
});

test('verified cache avoids repeated object GETs but full listing still controls presence; corrupted cache repaired from cloud',async()=>{
    const {transport,calls}=fakeS3();
    const a=await build([], [op('weights','a',1)]),b=await build([], [op('weights','b',2)]);
    await transport.put(a);await transport.put(b);
    const cache=new Map();
    const verifiedCache={get:key=>cache.get(key),put:(key,text)=>cache.set(key,text)};
    const offset=calls.length;
    await readAppendHistory(transport,cryptoApi,verifiedCache);
    assert.equal(calls.slice(offset).filter(c=>!c.request.includes('list-type')).length,2);
    const nextOffset=calls.length;
    await readAppendHistory(transport,cryptoApi,verifiedCache);
    assert.equal(calls.slice(nextOffset).filter(c=>!c.request.includes('list-type')).length,0);
    assert.equal(calls.slice(nextOffset).filter(c=>c.request.includes('list-type')).length,2);
    cache.set(a.key,'corrupt');
    const repairOffset=calls.length;
    await readAppendHistory(transport,cryptoApi,verifiedCache);
    assert.equal(calls.slice(repairOffset).filter(c=>!c.request.includes('list-type')).length,1);
    assert.equal(cache.get(a.key),a.text);
});

test('byte-equivalent logical edits coalesce without erasing genuinely different concurrent edits',async()=>{
    const one=await build([], [op('settings','bridge:mode',{a:1,b:2})]);
    const two=await build([], [op('settings','bridge:mode',{b:2,a:1})]);
    assert.equal((await replay([one,two])).conflicts.length,0);
    const different=await build([], [op('settings','bridge:mode',{b:3,a:1})]);
    const merged=await replay([one,two,different]);assert.equal(merged.conflicts.length,1);
    assert.equal(merged.commits.length,3);
});

test('causal conflict review requires exact uploaded batch, fresh cloud token and explicit delete restore consent',async()=>{
    const {transport}=fakeS3(), scope='review';
    const {executeAppendSync}=await import('../storage/s3-append-protocol-pure.js');
    let local=/** @type {any} */({entities:{weights:[{id:'x',value:1}]},receipt:null});
    const run=(mode,opts={})=>executeAppendSync({mode,scope,cryptoApi,transport,assertCurrent:()=>{},
        capture:async()=>({complete:true,...structuredClone(local)}),commitLocal:async(_,next)=>{local=next;return true;},...opts});
    await run('push',{seedApproved:true});
    const base=local.receipt.tips[0];
    local.entities.weights[0].value=2;
    const del=await build([base],[op('weights','x',1,{deleted:true},'delete')]);await transport.put(del);
    await assert.rejects(run('push'),/并发/);
    const review=await run('inspect');assert.equal(review.unsent,false);assert.equal(review.conflicts.length,1);
    const edit=review.conflicts[0].versions.find(v=>!v.record.deleted);
    const selection={token:review.token,choices:[{entity:'weights',recordId:'x',commitId:edit.id}]};
    await assert.rejects(run('resolve',{review:selection}),/恢复/);
    local.entities.weights[0].value=1; // old exact value is not uploaded intent if local baseline recognizes unchanged
    local.entities.weights.push({id:'unsent',value:3});
    await assert.rejects(run('resolve',{review:{...selection,choices:[{...selection.choices[0],confirmRestore:true}]}}),/未上传/);
    local.entities.weights=[{id:'x',value:2}];
    const other=await build([base],[op('history','other',1)]);await transport.put(other);
    await assert.rejects(run('resolve',{review:{...selection,choices:[{...selection.choices[0],confirmRestore:true}]}}),/过期/);
    const updated=await run('inspect');
    await run('resolve',{review:{token:updated.token,choices:[{...selection.choices[0],confirmRestore:true}]}});
    assert.equal(local.entities.weights[0].value,2);assert.equal(local.entities.weights[0].deleted,false);
    assert.equal(local.entities.history.length,1);
    assert.equal((await run('inspect')).conflicts.length,0);
});

test('long incremental chain (>512) replays deterministically using bounded ancestry bitsets, no recursive stack',async()=>{
    const commits=[];let tip=[];
    for(let i=0;i<1024;i++){
        const next=await build(tip,[op('weights','same',i),op('history','row-'+i,i)]);
        commits.push(next);tip=[next.id];
    }
    const state=await replay(commits.reverse());
    assert.equal(state.entities.weights[0].value,1023);
    assert.equal(state.entities.history.length,1024);
    assert.equal(state.commits.length,1024);
    assert.equal(state.conflicts.length,0);
});

test('list access denied and incomplete continuation cannot be interpreted as empty remote space',async()=>{
    const {cfg}=fakeS3();
    const deny=createAppendOnlyTransport(cfg,{cryptoApi,fetchImpl:async()=>new Response('<Error><Code>AccessDenied</Code></Error>',{status:403})});
    await assert.rejects(readAppendHistory(deny,cryptoApi),/403|列表/);
    await assert.rejects(readAppendHistory({listPage:async token=>{if(token)throw Error('HTTP 503');return {keys:[],nextToken:'not-empty'};}},cryptoApi),/503/);
});
