import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {CHECKPOINT_PREFIX,createAppendOnlyTransport,buildAppendCommit} from '../storage/s3-append-protocol-pure.js';
import {executeAppendEpoch} from '../storage/s3-append-epoch-pure.js';
const cryptoApi=/** @type {Crypto} */(/** @type {unknown} */(webcrypto));
function fixture(){
    const objects=new Map(),calls=[];
    const fetchImpl=async(url,options)=>{
        const u=new URL(url),key=u.pathname.slice('/bucket/'.length);
        calls.push({url,method:options.method});
        assert.ok(!Object.keys(options.headers).some(k=>/^if-(none-)?match$/i.test(k)));
        if(options.method==='PUT'){assert.ok(key.startsWith('rehab/sync-v3/'));objects.set(key,options.body);return new Response('');}
        if(u.searchParams.get('list-type')==='2'){
            const all=[...objects.keys()].filter(k=>k.startsWith(u.searchParams.get('prefix'))).sort(),offset=Number(u.searchParams.get('continuation-token')||0),more=offset+100<all.length;
            return new Response('<ListBucketResult><IsTruncated>'+String(more)+'</IsTruncated>'+all.slice(offset,offset+100).map(k=>'<Contents><Key>'+k+'</Key></Contents>').join('')+(more?'<NextContinuationToken>'+String(offset+100)+'</NextContinuationToken>':'')+'</ListBucketResult>');
        }
        return objects.has(key)?new Response(objects.get(key)):new Response(null,{status:404});
    };
    const transport=createAppendOnlyTransport({mode:'s3',solSyncSpace:'append-only-v3',endpoint:'https://mock.invalid',region:'test',bucket:'bucket',key:'fixture',secret:'fixture'}, {fetchImpl,cryptoApi});
    const client=(initial={},scope='fixture')=>{
        let local=/** @type {any} */({entities:initial,receipt:null});
        const run=(mode,review,extra={})=>executeAppendEpoch({mode,review,scope,transport,cryptoApi,
            capture:async()=>({complete:true,...structuredClone(local)}),assertCurrent:()=>{},
            commitLocal:async(_,result)=>{local=result;return true;},...extra});
        return {run,get local(){return local;},edit(entities){local={...local,entities};}};
    };
    return {objects,calls,transport,client};
}
test('explicit checkpoint seals 600 commits without deletion, clean joining device verifies old chain, stale upgraded writer blocked, tombstone remains',async()=>{
    const {client,transport,objects}=fixture(),a=client({weights:[{id:'x',value:1},{id:'dead',deleted:true}]});
    await a.run('push',null,{seedApproved:true});
    const stale=client();await stale.run('pull');
    let parents=a.local.receipt.tips;
    for(let i=0;i<600;i++){
        const commit=await buildAppendCommit(parents,[{entity:'weights',intent:'edit',record:{id:'x',value:i}}],cryptoApi);
        // Synthetic immutable old history; avoids 1,800 HTTP roundtrips in fixture.
        objects.set(commit.key,commit.text);parents=[commit.id];
    }
    await a.run('pull');const old=[...objects.keys()].sort();
    assert.equal(a.local.receipt.commits.length,601);
    const inspection=await a.run('checkpoint-inspect');assert.equal(inspection.canCreate,true);
    await assert.rejects(a.run('checkpoint-create',{token:inspection.token}),/明确确认/);
    await a.run('checkpoint-create',{token:inspection.token,approved:true});
    assert.ok(a.local.receipt.epoch!=='root');assert.equal(a.local.receipt.commits.length,1);
    assert.ok(old.every(key=>objects.has(key)));assert.ok(objects.size===old.length+2);
    assert.equal(a.local.entities.weights.find(r=>r.id==='x').value,599);
    assert.ok(a.local.entities.weights.find(r=>r.id==='dead').deleted);
    stale.edit({weights:[{id:'x',value:200},{id:'dead',deleted:true}]});
    const count=objects.size;await assert.rejects(stale.run('push'),/旧分代/);assert.equal(objects.size,count);
    await assert.rejects(stale.run('checkpoint-inspect'),/未上传/);
    // Different local credential scope can verify the shared immutable genesis.
    const b=client({},'another-local-scope');const join=await b.run('checkpoint-inspect');
    assert.equal(join.canJoin,true);await b.run('checkpoint-join',{token:join.token,approved:true});
    assert.equal(b.local.receipt.epoch,a.local.receipt.epoch);
    assert.equal(b.local.entities.weights.find(r=>r.id==='x').value,599);
    b.edit({weights:[{id:'x',value:600},{id:'dead',deleted:false}]});
    await assert.rejects(b.run('push'),/恢复/);
    b.edit({weights:[{id:'x',value:600},{id:'dead',deleted:true}]});await b.run('push');
    await a.run('pull');assert.equal(a.local.entities.weights.find(r=>r.id==='x').value,600);
    // A genuinely old pre-epoch client can still write immutable old objects,
    // but every updated reader detects it and refuses to acknowledge new state.
    const late=await buildAppendCommit(parents,[{entity:'weights',intent:'edit',record:{id:'late',value:7}}],cryptoApi);
    await transport.put(late);const before=JSON.stringify(a.local);
    await assert.rejects(a.run('pull'),/切换后发生变化/);
    assert.equal(JSON.stringify(a.local),before);assert.ok(objects.has(late.key));
});

test('two simultaneous approvals of the same exact history are deterministic; missing marker blocks previously joined device',async()=>{
    const {client,objects}=fixture(),a=client({weights:[{id:'x',value:1}]}),b=client();
    await a.run('push',null,{seedApproved:true});await b.run('pull');
    const [one,two]=await Promise.all([a.run('checkpoint-inspect'),b.run('checkpoint-inspect')]);
    assert.equal(one.token,two.token);
    const outcomes=await Promise.allSettled([a.run('checkpoint-create',{token:one.token,approved:true}),b.run('checkpoint-create',{token:two.token,approved:true})]);
    assert.ok(outcomes.some(r=>r.status==='fulfilled'));
    const markers=[...objects.keys()].filter(k=>k.startsWith(CHECKPOINT_PREFIX));
    assert.equal(markers.length,1);
    const winner=a.local.receipt.epoch==='root'?b:a;
    const baseline=JSON.stringify(winner.local);
    const marker=objects.get(markers[0]);objects.delete(markers[0]);
    await assert.rejects(winner.run('pull'),/覆盖范围|分代/);assert.equal(JSON.stringify(winner.local),baseline);
    objects.set(markers[0],marker);
    await winner.run('pull');
});

test('late prior-epoch writes block publication and inspection without deleting or altering local data',async()=>{
    const {client,transport,objects}=fixture(),a=client({weights:[{id:'x',value:1}]});
    await a.run('push',null,{seedApproved:true});
    const parents=a.local.receipt.tips;
    const r=await a.run('checkpoint-inspect');await a.run('checkpoint-create',{token:r.token,approved:true});
    const late=await buildAppendCommit(parents,[{entity:'weights',intent:'edit',record:{id:'late',value:2}}],cryptoApi);
    await transport.put(late);
    const before=JSON.stringify(a.local),keys=[...objects.keys()].sort();
    await assert.rejects(a.run('checkpoint-inspect'),/原始记录保留/);
    await assert.rejects(a.run('push'),/原始记录保留/);
    assert.equal(JSON.stringify(a.local),before);assert.deepEqual([...objects.keys()].sort(),keys);
});
