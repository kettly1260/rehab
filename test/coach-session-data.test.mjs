import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildLocalRestoreSnapshot } from '../storage/local-restore-merge.js';
import { LEGACY_COACH_SESSION_ID, createCoachSessionRepository, getCoachSessionId, newCoachSessionId } from '../src/features/coach/session-data.js';

test('blank legacy reply links do not create phantom versions, even with stale imported counters', async () => {
    const rows = Array.from({length:256}, (_,i)=>msg('reply-'+i, i+1, {
        role:'assistant', replyToId:i === 1 ? '  ' : '', versionIdx:i, versionActive:true,
        ...(i === 254 ? {versionGroup:[{id:'stale'}]} : {})
    }));
    const {repo}=fixture(rows);
    const page=await repo.getPage('legacy');
    assert.equal(page.total,256);
    assert.ok(page.records.every(row=>row.versionGroup == null));
    const versions=await repo.getVersionRecords('legacy','reply-254');
    assert.deepEqual(versions.map(row=>row.id),['reply-254']);
});

test('prompts precede tied or explicitly linked replies, and oldest/latest paging remains bounded', async () => {
    const rows = [
        msg('advice-pending-10',10,{role:'assistant',replyToId:''}),
        msg('advice-user-10',10),
        msg('reply-early-clock',19,{role:'assistant',replyToId:'user-explicit'}),
        msg('user-explicit',20),
        ...Array.from({length:75},(_,i)=>msg('later-'+i,30+i))
    ];
    const {repo,reads}=fixture(rows);
    const first=await repo.getPage('legacy',{edge:'oldest'});
    assert.deepEqual(first.records.slice(0,4).map(row=>row.id),['advice-user-10','advice-pending-10','user-explicit','reply-early-clock']);
    assert.equal(first.records.length,30);
    assert.equal(first.hasOlder,false);
    assert.equal(first.hasNewer,true);
    const last=await repo.getPage('legacy');
    assert.equal(last.newestId,'later-74');
    assert.deepEqual(reads.keys.map(ids=>ids.length),[30,30]);
});

function msg(id, t, fields = {}) { return { id, role: 'user', updatedAt: t, createdAt: t, content: id, ...fields }; }
function numbered(n, sessionId) {
    return Array.from({length:n}, (_,i)=>msg('m'+i, i+1, sessionId ? {coachSessionId:sessionId} : {}));
}
/** @param {any[]} rows @param {any[]} [working] */
function fixture(rows, working = []) {
    /** @type {{meta:number,keys:(string|number)[][],full:number}} */
    const reads = {meta:0,keys:[],full:0};
    const store = {
        sessionIndexRevision: 0,
        async getSessionIndexRows() {
            reads.meta++;
            return rows.map(({content, ...metadata})=>({...metadata,titleSnippet:metadata.role==='user'?content:''}));
        },
        async getByIds(ids) {
            reads.keys.push(ids.slice());
            return ids.map(id=>rows.find(row=>row.id===id));
        },
        async getAll() { reads.full++; throw new Error('test forbids full collection hydration'); },
        async searchSessionRows(term, limit) {
            return rows.filter(row=>!row.deleted&&row.versionActive!==false&&row.content?.toLowerCase().includes(term)).slice(0,limit);
        }
    };
    return {reads,store,repo:createCoachSessionRepository({getStore:()=>store,getWorkingSet:()=>working,cacheMs:100000})};
}

test('1234 untagged messages remain untouched; list reads only metadata and each page reads at most 30 bodies', async () => {
    const legacy = numbered(1234);
    const rows = legacy.concat(msg('new-1',5000,{coachSessionId:'coach-new'}));
    const before = JSON.stringify(rows);
    const {reads,repo}=fixture(rows);
    const sessions=await repo.listSessions();
    assert.deepEqual(sessions.map(row=>[row.id,row.messageCount]),[['coach-new',1],[LEGACY_COACH_SESSION_ID,1234]]);
    assert.equal(reads.meta,1);
    assert.equal(reads.keys.length,0);
    const last=await repo.getPage(LEGACY_COACH_SESSION_ID);
    assert.equal(last.records.length,30);
    assert.equal(last.oldestId,'m1204');
    assert.equal(last.newestId,'m1233');
    assert.equal(last.hasOlder,true);
    const older=await repo.getPage(LEGACY_COACH_SESSION_ID,{beforeId:last.oldestId});
    assert.equal(older.oldestId,'m1174');
    assert.equal(older.newestId,'m1203');
    assert.equal(older.hasNewer,true);
    assert.deepEqual(reads.keys.map(ids=>ids.length),[30,30]);
    assert.equal(reads.meta,1);
    assert.equal(reads.full,0);
    assert.equal(JSON.stringify(rows),before);
});

test('cold all-session search returns target session and locate enables forward paging', async () => {
    const rows=numbered(75,'training');
    rows[1].content='Needle unique older history';
    rows.push(msg('other',100,{coachSessionId:'other',content:'different'}));
    const {repo}=fixture(rows);
    const [hit]=await repo.search('ＮＥＥＤＬＥ');
    assert.deepEqual([hit.sessionId,hit.messageId],['training','m1']);
    const page=await repo.getPage(hit.sessionId,{aroundId:hit.messageId});
    assert.equal(page.targetFound,true);
    assert.equal(page.oldestId,'m0');
    assert.equal(page.hasNewer,true);
    const newer=await repo.getPage(hit.sessionId,{afterId:page.newestId});
    assert.equal(newer.oldestId,'m30');
    assert.equal(newer.newestId,'m59');
    assert.equal((await repo.getPage('other',{aroundId:hit.messageId})).targetFound,false);
});

test('deduplicates in-memory pending rows, does not let stale working rows revive tombstones or hidden replies', async () => {
    const rows=[
        msg('u',1,{coachSessionId:'A'}), msg('retry-old',2,{role:'assistant',replyToId:'u',coachSessionId:'A',versionActive:false,content:'HiddenToken'}),
        msg('pending',3,{role:'assistant',replyToId:'u',coachSessionId:'A',pending:true,content:''}),
        msg('deleted',4,{coachSessionId:'A',deleted:true,content:'SecretDelete'}),
        msg('later',5,{coachSessionId:'A'}),
        msg('foreign',2,{role:'assistant',replyToId:'u',coachSessionId:'B',content:'should be B'})
    ];
    const local=[
        msg('pending',100,{createdAt:3,role:'assistant',replyToId:'u',coachSessionId:'A',pending:true,content:'stream progress'}),
        msg('deleted',8,{coachSessionId:'A',content:'SecretDelete'}),
        msg('retry-old',1,{role:'assistant',replyToId:'u',coachSessionId:'A',content:'HiddenToken'}),
        msg('unsaved',6,{coachSessionId:'A',pending:true})
    ];
    const {repo}=fixture(rows,local);
    assert.deepEqual((await repo.getPage('A')).records.map(row=>row.id),['u','pending','later','unsaved']);
    assert.equal((await repo.getPage('A')).records[1].content,'stream progress');
    assert.deepEqual((await repo.getPage('B')).records.map(row=>row.id),['foreign']);
    assert.deepEqual(await repo.search('SecretDelete'),[]);
    assert.deepEqual(await repo.search('HiddenToken'),[]);
    assert.equal((await repo.search('stream progress')).length,1);
});

test('record session survives plain JSON and localStorage-backed repository; unrelated legacy sessionId is ignored', async () => {
    const created = newCoachSessionId();
    assert.notEqual(created,newCoachSessionId());
    const rows=JSON.parse(JSON.stringify([msg('new',2,{coachSessionId:created}),msg('legacy',1,{sessionId:'not-Coach'})]));
    const repo=createCoachSessionRepository({getWorkingSet:()=>rows});
    assert.equal(getCoachSessionId(rows[1]),LEGACY_COACH_SESSION_ID);
    assert.deepEqual((await repo.getPage(created)).records.map(row=>row.id),['new']);
    assert.deepEqual((await repo.getPage(LEGACY_COACH_SESSION_ID)).records.map(row=>row.id),['legacy']);
    assert.equal((await repo.search('legacy'))[0].sessionId,LEGACY_COACH_SESSION_ID);
});

test('same-tab write revision invalidates the lightweight index when a new conversation is stored', async () => {
    const rows=numbered(3);
    const {reads,repo,store}=fixture(rows);
    await repo.listSessions();
    rows.push(msg('new',10,{coachSessionId:'fresh'}));
    store.sessionIndexRevision++;
    assert.equal((await repo.listSessions())[0].id,'fresh');
    assert.equal(reads.meta,2);
});

test('classic collection cursor includes imported rows with no byUpdatedAt, projects only metadata and searches all sessions', async () => {
    const records=[
        {id:'a',role:'user',at:'2024-09-20',content:'old matching Chinese 中文',privateExtra:'unneeded',versions:[{content:'big'}]},
        msg('b',55,{coachSessionId:'B',role:'assistant',content:'匹配 中文'}),
        msg('c',60,{coachSessionId:'C',role:'assistant',content:'filter 中文',versionActive:false}),
        msg('d',80,{coachSessionId:'B',content:'filter 中文',deleted:true})
    ];
    const store={
        transaction() {
            const tx={objectStore(){ return {
                index() { throw new Error('a byUpdatedAt cursor would miss old rows'); },
                openCursor() {
                    let at=0;
                    const req={};
                    function advance() {
                        req.result=at<records.length?{value:records[at++],continue(){queueMicrotask(advance);}}:null;
                        req.onsuccess?.();
                        if (!req.result) queueMicrotask(()=>tx.oncomplete?.());
                    }
                    queueMicrotask(advance);
                    return req;
                }
            };}};
            return tx;
        }
    };
    const window={storageIdb:{open:async()=>store}};
    vm.runInNewContext(readFileSync(new URL('../storage/idb-advice-collections.js',import.meta.url),'utf8'),{window,queueMicrotask});
    const projected=await window.adviceCollections.getSessionIndexRows();
    assert.equal(projected.length,4);
    assert.equal(projected[0].titleSnippet,'old matching Chinese 中文');
    assert.equal('content' in projected[0],false);
    assert.equal('versions' in projected[0],false);
    assert.equal('privateExtra' in projected[0],false);
    assert.deepEqual(Array.from(await window.adviceCollections.searchSessionRows('中文',30),row=>row.id),['a','b']);
});

test('numeric archive IDs, including 0, survive local merge and can be located from a DOM string', () => {
    const incoming = {health:{aiAdviceChat:[msg(0,12,{coachSessionId:'coach-numeric',content:'imported stable'}),msg(34,15,{content:'legacy numeric'})]}};
    const restored = buildLocalRestoreSnapshot({}, incoming, 'replace');
    const repo = createCoachSessionRepository({getWorkingSet:()=>restored.health.aiAdviceChat});
    return repo.getPage('coach-numeric',{aroundId:'0'}).then(page=>{
        assert.equal(page.targetFound,true);
        assert.equal(page.records[0].id,0);
        assert.equal(page.records[0].coachSessionId,'coach-numeric');
        assert.equal(restored.health.aiAdviceChat.find(row=>row.id===34).coachSessionId,undefined);
    });
});

test('cold visible reply includes version metadata only; explicit per-turn hydration excludes other sessions', async () => {
    const rows = [
        msg('ask',1,{coachSessionId:'A'}),
        msg('r1',2,{role:'assistant',replyToId:'ask',coachSessionId:'A',versionActive:false,versionIdx:0,content:'old hidden full body'}),
        msg('r2',3,{role:'assistant',replyToId:'ask',coachSessionId:'A',versionActive:true,versionIdx:1,versionPinned:true}),
        msg('r3',4,{role:'assistant',replyToId:'ask',coachSessionId:'B',versionActive:false,versionIdx:2,content:'different session hidden body'}),
        msg('deleted',5,{role:'assistant',replyToId:'ask',coachSessionId:'A',versionActive:false,versionIdx:3,deleted:true})
    ];
    const {repo,reads}=fixture(rows);
    const page=await repo.getPage('A');
    assert.deepEqual(reads.keys,[['ask','r2']]);
    assert.deepEqual(page.records.map(row=>row.id),['ask','r2']);
    const meta=page.records[1].versionGroup;
    assert.deepEqual(meta.map(row=>[row.id,row.versionIdx,row.versionPinned]),[['r1',0,undefined],['r2',1,true]]);
    assert.equal('content' in meta[0],false);
    assert.equal(Object.hasOwn(rowCopy(page.records[1]),'versionGroup'),false);
    assert.equal(Object.hasOwn(rows[2],'versionGroup'),false);
    const versions=await repo.getVersionRecords('A','r2');
    assert.deepEqual(reads.keys,[['ask','r2'],['r1','r2']]);
    assert.deepEqual(versions.map(row=>row.id),['r1','r2']);
    assert.equal(versions[0].content,'old hidden full body');
    assert.deepEqual(await repo.getVersionRecords('B','r2'),[]);
});

function rowCopy(row) { return JSON.parse(JSON.stringify(row)); }
test('cold Coach context matches only the authorized session and excludes recent/deleted/invalid answers', async () => {
    const rows = [
        msg('old-local',1,{coachSessionId:'mine',content:'康复训练旧记录'}),
        msg('recent',100,{coachSessionId:'mine',content:'康复训练最新记录'}),
        msg('other-secret',999,{coachSessionId:'other',content:'康复训练OTHER_PRIVATE'}),
        msg('deleted',30,{coachSessionId:'mine',content:'康复训练DELETED',deleted:true}),
        msg('pending',20,{coachSessionId:'mine',content:'康复训练PENDING',pending:true,role:'assistant'}),
        msg('inactive',15,{coachSessionId:'mine',content:'康复训练INACTIVE',versionActive:false,role:'assistant'})
    ];
    const {repo,store,reads}=fixture(rows);
    store.searchContextSessionRows=async (sid,terms,limit,excluded)=>{
        assert.equal(sid,'mine'); assert.ok(terms.includes('康复')); assert.equal(limit,24); assert.deepEqual(excluded,['recent']);
        // Deliberately return an erroneous broad result: repository still
        // checks session, record validity, recent IDs and current tombstones.
        return rows;
    };
    const found=await repo.getContextMatches('mine','分析康复训练',{excludeIds:['recent']});
    assert.deepEqual(found.map(r=>r.id),['old-local']);
    assert.equal(reads.full,0);
});
