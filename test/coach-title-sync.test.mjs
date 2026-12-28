import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto,createHash} from 'node:crypto';
import * as pure from '../sync-pure.js';
import {coachPromptProof,makeCoachTitle,readCoachTitle,mergeCoachTitle} from '../storage/coach-title-metadata.js';
import {latestAdvice} from '../storage/working-row-commit.js';
import {buildLocalRestoreSnapshot} from '../storage/local-restore-merge.js';
import {projectBusinessSnapshot,applyBusinessProjection} from '../storage/s3-append-business-projection-pure.js';
import {buildAppendCommit,verifyAppendCommit,replayAppendCommits,revisionMap,captureOperations,APPEND_SCHEMA} from '../storage/s3-append-protocol-pure.js';
import {executeAppendEpoch} from '../storage/s3-append-epoch-pure.js';
import {CHECKPOINT_PREFIX} from '../storage/s3-append-protocol-pure.js';
import {createCoachSessionRepository} from '../src/features/coach/session-data.js';

const cryptoApi = /** @type {Crypto} */ (/** @type {unknown} */ (webcrypto));
const body={id:'first',coachSessionId:'coach-one',role:'user',content:'原问题',deleted:false,updatedAt:100,at:'2026-01-01T00:00:00Z'};
const titled={...body,...makeCoachTitle(body,'原题标题',300)};
const edited={...body,content:'修改的问题',editedAt:200,updatedAt:200};
const deleted={...body,deleted:true,deletedAt:200,updatedAt:200};
const packet=row=>({health:{aiAdviceChat:[row]}});
const cloned=row=>JSON.parse(JSON.stringify(row));
const newSync=()=>{
    const data={db:packet(body),cfg:{},SCHEMA_VERSION:3,normalizeDb(){}};
    const ctx=vm.createContext({window:{syncPure:pure},data,console,Date,JSON,Map});
    vm.runInContext(readFileSync(new URL('../sync.js',import.meta.url),'utf8'),ctx);
    return ctx.window.sync;
};

test('derived title proof matches full prompt SHA-256, preserves body clock, copied metadata cannot survive edited source',async()=>{
    const proof = createHash('sha256').update(JSON.stringify([body.id,body.coachSessionId,body.updatedAt,body.at,null,body.content])).digest('hex');
    assert.equal(coachPromptProof(body),proof);
    assert.equal(titled.updatedAt,body.updatedAt);
    assert.equal(readCoachTitle(titled)?.coachSessionTitle,'原题标题');
    const copied={...titled,...edited};
    assert.equal(readCoachTitle(copied),null);
    assert.equal(readCoachTitle({...titled,content:'同一毫秒内容变更'}),null);
    assert.equal(readCoachTitle({...titled,coachSessionId:'different'}),null);
    const repo=createCoachSessionRepository({getWorkingSet:()=>[copied]});
    assert.equal((await repo.listSessions({}))[0].title,'修改的问题');
});

test('strict conditional S3/WebDAV detects title-only change and merges independent title without reviving or overwriting real body',async()=>{
    const sync=newSync();
    const before=await sync.collectChanges({},packet(body));
    const after=await sync.collectChanges(before.versions,packet(titled));
    assert.equal(after.changes.aiAdviceChat.length,1);
    assert.ok(Object.keys(after.changes).every(name=>name==='aiAdviceChat'||!after.changes[name].length));
    for(const variant of [edited,deleted]){
        for(const [left,right] of [[variant,titled],[titled,variant]]){
            const db=packet(cloned(left));
            await sync.mergeEntityRecords('aiAdviceChat',[cloned(right)],db);
            assert.deepEqual(cloned(db.health.aiAdviceChat[0]),variant);
            assert.deepEqual(buildLocalRestoreSnapshot(packet(left),packet(right),'merge').health.aiAdviceChat[0],variant);
            assert.deepEqual(cloned((await sync.applySnapshot(packet(right),packet(left))).health.aiAdviceChat[0]),variant);
        }
    }
    const db=packet(body);
    await sync.mergeEntityRecords('aiAdviceChat',[titled],db);
    assert.deepEqual(cloned(db.health.aiAdviceChat[0]),titled);
    assert.deepEqual(cloned((await sync.applySnapshot(packet(titled),packet(body))).health.aiAdviceChat[0]),titled);
    assert.deepEqual(buildLocalRestoreSnapshot(packet(body),packet(titled),'merge').health.aiAdviceChat[0],titled);
    const higher={...body,...makeCoachTitle(body,'并发新标题',301)};
    for(const [left,right] of [[higher,titled],[titled,higher]]){
        const db=packet(left);
        await sync.mergeEntityRecords('aiAdviceChat',[right],db);
        assert.deepEqual(cloned(db.health.aiAdviceChat[0]),higher);
        assert.deepEqual(buildLocalRestoreSnapshot(packet(left),packet(right),'merge').health.aiAdviceChat[0],higher);
    }
    // Restored-generation native write reconciles a compatible title even
    // when an ordinary equal-clock snapshot lacks title metadata.
    assert.deepEqual(latestAdvice(titled,body),titled);
    assert.equal(latestAdvice(deleted,titled),null);
    assert.deepEqual(latestAdvice(titled,edited),edited);
});

/** @param {string[]} [restores] */
const build=(parents,record,intent='edit',restores=undefined)=>buildAppendCommit(parents,[{entity:'aiAdviceChat',intent,record,...(restores?{restores}:{})}],cryptoApi);
const replay=async list=>replayAppendCommits(await Promise.all(list.map(commit=>verifyAppendCommit(commit.key,commit.text,cryptoApi))));
async function fixture(){
    const parent=await build([],body);
    const receipt={schema:APPEND_SCHEMA,scope:'synthetic',tips:[parent.id],commits:[parent.id],
        revisions:await revisionMap(projectBusinessSnapshot(packet(body)).entities,cryptoApi),tombstones:{}};
    const ops=await captureOperations({receipt,entities:projectBusinessSnapshot(packet(titled)).entities},'synthetic',cryptoApi);
    assert.equal(ops.length,1);
    assert.equal(ops[0].record.updatedAt,100);
    const title=await buildAppendCommit([parent.id],ops,cryptoApi);
    return {parent,title};
}

test('append replay projects concurrent title-only operations independently and preserves deterministic title on same body',async()=>{
    const {parent,title}=await fixture();
    const higher={...body,...makeCoachTitle(body,'另一设备标题',301)};
    const second=await build([parent.id],higher);
    const result=await replay([parent,title,second]);
    assert.equal(result.conflicts.length,0);
    assert.deepEqual(result.entities.aiAdviceChat,[higher]);
    assert.deepEqual(await replay([second,title,parent]),result);
    const chain=await build([second.id,title.id],{...body,...makeCoachTitle(body,'更新的标题',302)});
    assert.equal((await replay([parent,second,title,chain])).entities.aiAdviceChat[0].coachSessionTitle,'更新的标题');
});

test('append title-only operation cannot become conflicting body alternative, resurrect a tombstone or override subsequent causal edit',async()=>{
    const {parent,title}=await fixture();
    const realEdit=await build([parent.id],edited);
    const realDelete=await build([parent.id],deleted,'delete');
    for(const [operation,expected] of [[realEdit,edited],[realDelete,deleted]]){
        const result=await replay([parent,title,operation]);
        assert.deepEqual(result.entities.aiAdviceChat,[expected]);
        assert.equal(result.conflicts.length,0);
        assert.deepEqual(await replay([operation,title,parent]),result);
        const applied=applyBusinessProjection(packet(titled),result.entities,{});
        assert.deepEqual(applied.health.aiAdviceChat,[expected]);
    }
    const laterEdit=await build([title.id],edited);
    assert.deepEqual((await replay([parent,title,laterEdit])).entities.aiAdviceChat,[edited]);
    const restored={...body,updatedAt:400};
    const restore=await build([realDelete.id,title.id],restored,'restore',[realDelete.id]);
    const result=await replay([parent,realDelete,title,restore]);
    assert.deepEqual(result.entities.aiAdviceChat,[restored]);
    assert.equal(result.conflicts.length,0);
});

test('append true concurrent body edits still require review; a title op cannot conceal conflict',async()=>{
    const {parent,title}=await fixture();
    const a=await build([parent.id],edited);
    const b=await build([parent.id],{...edited,content:'另一个实质编辑'});
    const result=await replay([parent,title,a,b]);
    assert.equal(result.conflicts.length,1);
    assert.deepEqual(new Set(result.conflictVariants[0].versions.map(v=>v.id)),new Set([a.id,b.id]));
    const del=await build([parent.id],deleted,'delete');
    const deletion=await replay([parent,title,a,del]);
    assert.equal(deletion.entities.aiAdviceChat[0].deleted,true);
    assert.equal(deletion.conflicts.length,1);
    assert.deepEqual(new Set(deletion.conflictVariants[0].versions.map(v=>v.id)),new Set([a.id,del.id]));
});

test('checkpoint genesis retains valid title and following epoch body edit wins over concurrent title-only update',async()=>{
    const planes=new Map(), markers=new Map();
    const transport={
        forEpoch(epoch){
            if(!planes.has(epoch))planes.set(epoch,new Map());
            const objects=planes.get(epoch);
            return {async listPage(){return {keys:[...objects.keys()].sort(),nextToken:''};},
                async get(key){return objects.get(key);},async put(commit){objects.set(commit.key,commit.text);}};
        },
        async listCheckpoints(){return {keys:[...markers.keys()].map(id=>CHECKPOINT_PREFIX+id+'.json').sort(),nextToken:''};},
        async getCheckpoint(id){return markers.get(id);},async putCheckpoint(id,text){markers.set(id,text);}
    };
    function client(initial={}){
        let current=/** @type {any} */({entities:initial,receipt:null});
        return {get current(){return current;},edit(row){current={...current,entities:{aiAdviceChat:[row]}};},
            /** @param {string} mode @param {any} [review] */
            run(mode,review=undefined,seedApproved=false){
                return executeAppendEpoch({mode,review,seedApproved,scope:'synthetic',cryptoApi,transport,
                    capture:async()=>({complete:true,...structuredClone(current)}),assertCurrent(){},
                    commitLocal:async(_,result)=>{current=result;return true;}});
            }};
    }
    const a=client({aiAdviceChat:[body]});
    await a.run('push',undefined,true);
    a.edit(titled); await a.run('push');
    const pre=await a.run('checkpoint-inspect');
    await a.run('checkpoint-create',{token:pre.token,approved:true});
    assert.notEqual(a.current.receipt.epoch,'root');
    const b=client();
    const review=await b.run('checkpoint-inspect');
    await b.run('checkpoint-join',{token:review.token,approved:true});
    assert.deepEqual(b.current.entities.aiAdviceChat,[titled]);
    a.edit({...body,...makeCoachTitle(body,'设备后续标题',500)});
    b.edit(edited);
    await b.run('push'); await a.run('push');
    assert.deepEqual(a.current.entities.aiAdviceChat,[edited]);
    await b.run('pull');
    assert.deepEqual(b.current.entities.aiAdviceChat,[edited]);
});

test('blank or invalid source cannot create a title or silently classify an unproven body edit',async()=>{
    const invalid={...body,coachSessionTitle:'非法来源',coachSessionTitleSource:'wrong',coachSessionTitleAt:300};
    assert.equal(readCoachTitle(invalid),null);
    assert.equal(readCoachTitle({...titled,coachSessionTitle:''}),null);
    assert.deepEqual(mergeCoachTitle(body,invalid),body);
    const base=await build([],invalid);
    assert.deepEqual((await replay([base])).entities.aiAdviceChat,[body]);
    const later=await build([base.id],{...edited,coachSessionTitle:'非法来源',coachSessionTitleSource:'wrong',coachSessionTitleAt:300});
    const valid=await build([base.id],titled);
    const result=await replay([base,later,valid]);
    assert.deepEqual(result.entities.aiAdviceChat,[edited]);
    assert.equal(result.conflicts.length,0);
});
