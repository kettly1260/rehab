import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nameCoachSession} from '../src/features/coach/session-title.js';
import {createCoachSessionRepository} from '../src/features/coach/session-data.js';
import {projectBusinessSnapshot} from '../storage/s3-append-business-projection-pure.js';
import {buildLocalRestoreSnapshot} from '../storage/local-restore-merge.js';

function fixture() {
    const user = {id:'u',coachSessionId:'one',role:'user',content:'如何安排骑行训练',at:'2026-12-28T08:00:00Z',updatedAt:1,attachments:[{name:'private.txt'}]};
    const answer = {id:'a',coachSessionId:'one',role:'assistant',content:'秘密健康数据',at:'2026-12-28T08:00:01Z',updatedAt:2};
    const rows = [user,answer,{...user,id:'old',coachSessionId:'other',content:'其他会话秘密'}];
    const db = {health:{aiAdviceChat:rows}};
    const stored = JSON.parse(JSON.stringify(rows));
    const calls = [];
    const data = {db,DB_KEY:'test',_storageMode:'idb',captureSyncIntent:()=>1,acknowledgeSyncIntent(){},
        _storage:{async commitRows(key,collection,ids,prepare,reconcile){
            assert.equal(collection,'ai_messages');
            const next=prepare(ids.map(id=>stored.find(row=>row.id===id)));
            if (!next.length) return {changed:false,reconciled:true};
            for (const row of next) stored[stored.findIndex(item=>item.id===row.id)]=row;
            return {changed:true,reconciled:reconcile(next)};
        }}};
    const ai={cfg:{},listSelectableModels:()=>[{profileId:'primary',modelId:'mini',sizeTier:'small'},{profileId:'foreign',modelId:'smaller',sizeTier:'small'}],
        resolveTaskConfig:(_task,route)=>({enabled:true,provider:'openai-responses',reasoningDepth:route.reasoningDepth}),
        _prepareReasoningRequestOptions:async effective=>({effectiveDepth:effective.reasoningDepth}),
        async run(opts){calls.push(opts);return '骑行训练安排';}};
    const host={ai};
    const source={profileId:'primary',modelId:'big'};
    return {data,stored,rows,host,source,calls};
}

test('title request is low-effort, scope-limited, and durable on first user row',async()=>{
    const {data,stored,rows,host,source,calls}=fixture();
    assert.equal(await nameCoachSession(data,host,'one',source),true);
    assert.equal(calls.length,1);
    const [{taskId,routeOverride,messages,disableNetworkSearch,disableNativeSearch,networkPolicy,stream}]=calls;
    assert.equal(taskId,'advice.title');
    assert.deepEqual(routeOverride,{primary:{profileId:'primary',modelId:'big'},reasoningDepth:'low',fallbackMode:'manual',fallbacks:[]});
    assert.equal(disableNetworkSearch,true);
    assert.equal(disableNativeSearch,true);
    assert.deepEqual(networkPolicy,{mode:'off'});
    assert.equal(stream,false);
    assert.equal(messages.length,2);
    assert.deepEqual(messages[1],{role:'user',content:'如何安排骑行训练'});
    assert.equal(stored[0].coachSessionTitle,'骑行训练安排');
    assert.equal(rows[0].coachSessionTitle,'骑行训练安排');
    assert.equal(rows[1].coachSessionTitle,undefined);
    const reopened = createCoachSessionRepository({getWorkingSet:()=> JSON.parse(JSON.stringify(stored))});
    assert.equal((await reopened.listSessions({})).find(row=>row.id==='one')?.title,'骑行训练安排');
    assert.equal(await nameCoachSession(data,host,'one',source),false);
    assert.equal(calls.length,1);
});

test('in-flight duplicate, edit and legacy archive do not issue duplicate or destructive title writes',async()=>{
    const {data,stored,rows,host,source,calls}=fixture();
    /** @type {{fn?: (value:string)=>void}} */ const release = {};
    host.ai.run = opts => {calls.push(opts); return new Promise(resolve=>release.fn=resolve);};
    const first=nameCoachSession(data,host,'one',source);
    while(!release.fn) await new Promise(resolve=>setTimeout(resolve,1));
    assert.equal(await nameCoachSession(data,host,'one',source),false);
    assert.equal(await nameCoachSession(data,host,'legacy',source),false);
    rows[0]={...rows[0],coachSessionTitle:'用户手工标题'};
    release.fn('旧请求返回的新标题');
    assert.equal(await first,false);
    assert.equal(rows[0].coachSessionTitle,'用户手工标题');
    assert.equal(stored[0].coachSessionTitle,undefined);
    assert.equal(calls.length,1);
});

test('stored conflict does not overwrite newer title or mutate local draft',async()=>{
    const {data,stored,rows,host,source}=fixture();
    stored[0].coachSessionTitle='设备另一端已命名';
    assert.equal(await nameCoachSession(data,host,'one',source),false);
    assert.equal(stored[0].coachSessionTitle,'设备另一端已命名');
    assert.equal(rows[0].coachSessionTitle,undefined);
});

test('no usable low-compute route, no request; fallback local title remains',async()=>{
    const {data,host,source,calls,rows}=fixture();
    host.ai.listSelectableModels=()=>[];
    host.ai._prepareReasoningRequestOptions=async()=>{throw Error('unsupported');};
    assert.equal(await nameCoachSession(data,host,'one',source),false);
    assert.equal(calls.length,0);
    const repo=createCoachSessionRepository({getWorkingSet:()=>rows});
    assert.equal((await repo.listSessions({})).find(row=>row.id==='one')?.title,'如何安排骑行训练');
});

test('session title survives append projection and existing local backup merge',()=>{
    const row={id:'u',coachSessionId:'session-one',role:'user',content:'问题',coachSessionTitle:'命名',updatedAt:2};
    const route={primary:{profileId:'route-one',modelId:'small'},reasoningDepth:'low'};
    const packet={health:{aiAdviceChat:[row]},aiTaskRoutes:{'advice.title':route}};
    const projected=projectBusinessSnapshot(packet).entities;
    assert.deepEqual(projected.aiAdviceChat,[row]);
    assert.deepEqual(projected.settings.find(item=>item.id==='top:aiTaskRoutes')?.value,packet.aiTaskRoutes);
    const merged=buildLocalRestoreSnapshot({health:{aiAdviceChat:[]}},packet,'merge');
    assert.equal(merged.health.aiAdviceChat[0].coachSessionTitle,'命名');
    assert.equal(merged.health.aiAdviceChat[0].coachSessionId,'session-one');
});

test('busy subsequent turn preserves generated title and next call commits without another provider request',async()=>{
    const {data,host,source,calls,rows}=fixture();
    /** @type {{fn?: (value:string)=>void}} */ const release = {};
    host.ai.run=opts=>{calls.push(opts);return new Promise(resolve=>release.fn=resolve);};
    const first=nameCoachSession(data,host,'one',source);
    while(!release.fn) await new Promise(resolve=>setTimeout(resolve,1));
    Object.assign(data,{_adviceSending:true});
    release.fn('延迟命名');
    assert.equal(await first,false);
    assert.equal(rows[0].coachSessionTitle,undefined);
    Object.assign(data,{_adviceSending:false});
    assert.equal(await nameCoachSession(data,host,'one',source),true);
    assert.equal(rows[0].coachSessionTitle,'延迟命名');
    assert.equal(calls.length,1);
});

test('cold explicit session uses verified oldest question instead of a newer working-set prompt',async()=>{
    const {data,host,source,calls,stored,rows}=fixture();
    rows.shift();
    rows.push({...stored[0],id:'u2',content:'更新的一条问题'});
    Object.assign(data,{_coachSessions:{repo:{async getPage(sid,opts){
        assert.equal(sid,'one'); assert.equal(opts.edge,'oldest');
        return {records:[stored[0]]};
    },invalidate(){}}}});
    assert.equal(await nameCoachSession(data,host,'one',source),true);
    assert.equal(calls[0].messages[1].content,'如何安排骑行训练');
    assert.equal(stored[0].coachSessionTitle,'骑行训练安排');
    assert.equal(rows.find(row=>row.id==='u2')?.coachSessionTitle,undefined);
});

test('late naming after navigation commits only the original session, without changing body revision',async()=>{
    const {data,host,source,calls,stored,rows}=fixture();
    /** @type {{fn?: (value:string)=>void}} */ const release = {};
    let active='one';
    Object.assign(data,{_coachSessions:{currentSessionId:()=>active,
        repo:{async getPage(sid){return {records:stored.filter(r=>r.coachSessionId===sid)};},invalidate(){}}}});
    host.ai.run=opts=>{calls.push(opts);return new Promise(resolve=>release.fn=resolve);};
    const first=nameCoachSession(data,host,'one',source);
    while(!release.fn) await new Promise(resolve=>setTimeout(resolve,1));
    active='other';
    release.fn('原会话命名');
    assert.equal(await first,true);
    assert.equal(rows[0].coachSessionTitle,'原会话命名');
    assert.equal(rows[0].updatedAt,1);
    assert.equal(rows[2].coachSessionTitle,undefined);
    assert.equal(active,'other');
});
