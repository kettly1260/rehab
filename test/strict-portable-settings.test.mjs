import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { bindSyncAuthority } from './fixtures/sync-authority.mjs';
import * as policy from '../sync-pure.js';

const code = readFileSync(new URL('../sync.js', import.meta.url),'utf8');
const copy = x=>structuredClone(x);
const quiet={quiet:true,rethrow:true};
/** @returns {any} */
const fixture=()=>({schemaVersion:3,syncMeta:{},actions:[],history:[],routines:[],rate:1.1,prefs:{haptics:true,healthBridge:{autoPullInbox:true}},health:{profile:{id:'profile',age:31,updatedAt:1},weights:[],foodAliasGroups:[]},planAdjustments:[],voice:{fixture:'original'},libraryView:'actions'});
/** @returns {any} */
function fakeServer() {
    const objects=new Map(), calls=[];let etag=0;
    const server=/** @type {any} */ ({objects,calls,
        put(path,value){objects.set(path,{value:copy(value),etag:'"'+ ++etag+'"'});},
        get:path=>copy(objects.get(path)?.value),
        writes:()=>calls.filter(c=>c.method==='PUT'&&!c.path.includes('sol-probe-')),
        request(method,path,body,headers={}){
            calls.push({method,path,headers});
            const value=body?JSON.parse(body):null;
            const injected=server.before?.(method,path,value);if(injected)return injected;
            const current=objects.get(path);
            if(method==='GET')return current?Response.json(current.value,{headers:{ETag:current.etag}}):new Response(null,{status:404});
            assert.equal(method,'PUT');
            if(headers['If-None-Match']==='*'&&current || headers['If-Match']&&headers['If-Match']!==current?.etag)return new Response(null,{status:412});
            server.put(path,value);return new Response(null,{status:201});
        }});
    return server;
}
/** @returns {any} */
function client(server, mode='webdav', {db=fixture(),confirm=()=>true}={}) {
    let covers=0,commits=0;
    const cfg={mode,solSyncSpace:'isolated-v2',dav:{url:'https://fixture.invalid',path:'fixture'},s3:{endpoint:'https://fixture.invalid',region:'fixture',bucket:'fixture',key:'fixture',secret:'fixture'}};
    const data={cfg,db,SCHEMA_VERSION:3,normalizeDb(){},render(){},touchRecord(){},flush:async()=>{}};
    const statuses=[];
    const window=/** @type {any} */ ({syncPure:policy,syncUi:{setStatus(a,b){statuses.push([a,b]);}},
        dataSyncDebt:{get:()=>({seq:1}),cover(){covers++;},arm(){}},
        syncAdapters:{davReq:(method,path,body,headers)=>server.request(method,'sol-v2/'+path,body,headers),s3Req:(sync,method,path,body,headers)=>server.request(method,sync.s3ObjectKey(path),body,headers)}});
    bindSyncAuthority(data,{onCommit(){commits++;}});
    vm.runInNewContext(code,{window,data,TextEncoder,crypto:webcrypto,structuredClone,console,alert(){},confirm,clearTimeout(){},setTimeout(){}});
    window.sync.delay=async()=>{};window.sync.triggerHealthBridgeCheck=()=>{};
    const prefix=mode==='webdav'?'sol-v2/':'rehab/sol-v2/';
    return {data,window,sync:window.sync,statuses,prefix,manifest:()=>server.get(prefix+'manifest.json'),
        snapshot:()=>server.get(prefix+server.get(prefix+'manifest.json').snapshotPath),
        counts:()=>({covers,commits})};
}
const pull=c=>c.sync.pullChanges(quiet), push=c=>c.sync.pushChanges(quiet);
async function seedAndJoin(mode='webdav') {
    const server=fakeServer(),a=client(server,mode),b=client(server,mode);
    await push(a); await pull(b); return {server,a,b};
}
for(const mode of ['webdav','s3']) {
    test(mode+': settings and old full-only collections publish compatible snapshot; no new wire entity, no repeat',async()=>{
        const {server,a,b}=await seedAndJoin(mode);
        const old=a.manifest().snapshotPath;
        a.data.db.rate=1.3;
        a.data.db.planAdjustments=[{id:'draft',note:'synthetic plan edit',updatedAt:10}];
        a.data.db.health.foodAliasGroups=[{canonical:'synthetic fruit',aliases:['synthetic'] } ];
        a.data.db.libraryView='prescriptionActions';
        a.data.db.prescriptionActionSearch='local-search';
        a.data.db.prefs.healthBridge.inboxCursors={fixture:123};
        await push(a);
        const manifest=a.manifest(),snapshot=a.snapshot();
        assert.notEqual(manifest.snapshotPath,old);
        assert.deepEqual(manifest.entities,{});
        assert.equal(snapshot.rate,1.3);assert.equal(snapshot.planAdjustments.length,1);assert.equal(snapshot.health.foodAliasGroups.length,1);
        assert.equal(snapshot.libraryView,'actions');assert.equal(snapshot.prescriptionActionSearch,undefined);
        assert.equal(snapshot.prefs.healthBridge.inboxCursors,undefined);
        assert.equal(snapshot.syncMeta,undefined);
        const receipt=a.data.db.syncMeta.portableSettingsReceipt;
        assert.equal(receipt.local['top:rate'],receipt.remote['top:rate']);
        assert.ok(Object.values(receipt.local).every(h=>/^[0-9a-f]{64}$/.test(h)));
        assert.doesNotMatch(JSON.stringify(receipt),/synthetic plan edit|synthetic fruit|local-search/);
        const writes=server.writes().length;await push(a);assert.equal(server.writes().length,writes);
        b.data.db.libraryView='routines';b.data.db.prescriptionActionSearch='b-search';
        b.data.db.prefs.healthBridge.inboxCursors={fixture:456};
        await pull(b);
        assert.equal(b.data.db.rate,1.3);assert.equal(b.data.db.planAdjustments[0].id,'draft');
        assert.equal(b.data.db.health.foodAliasGroups[0].canonical,'synthetic fruit');
        assert.equal(b.data.db.libraryView,'routines');assert.equal(b.data.db.prescriptionActionSearch,'b-search');
        assert.deepEqual(b.data.db.prefs.healthBridge.inboxCursors,{fixture:456});
    });
}
test('disjoint edits across stale manifest: block unsafe push; verified pull merges, next snapshot preserves both and records',async()=>{
    const {server,a,b}=await seedAndJoin();
    a.data.db.rate=1.4;
    a.data.db.history.push({id:'new-record',updatedAt:200,note:'synthetic'});
    await push(a);
    b.data.db.prefs.haptics=false;
    const writes=server.writes().length;await assert.rejects(push(b),/先完整拉取/);assert.equal(server.writes().length,writes);
    await pull(b);
    assert.equal(b.data.db.rate,1.4);assert.equal(b.data.db.prefs.haptics,false);
    const receipt=b.data.db.syncMeta.portableSettingsReceipt;
    assert.equal(receipt.local['pref:haptics'],receipt.remote['pref:haptics']); // still baseline for local dirty setting
    await push(b);
    assert.equal(b.snapshot().prefs.haptics,false);assert.equal(b.snapshot().rate,1.4);
    assert.ok(b.snapshot().history.find(r=>r.id==='new-record'));
});
test('same setting concurrent edits: quiet pull blocks, manual confirms keep local or use remote',async()=>{
    const {a,b}=await seedAndJoin();
    a.data.db.rate=1.5;await push(a);
    b.data.db.rate=1.8;const before=copy(b.data.db);
    await assert.rejects(pull(b),/差异/);assert.deepEqual(b.data.db,before);
    await b.sync.pullChanges({rethrow:true});
    assert.equal(b.data.db.rate,1.8);
    await push(b);assert.equal(b.snapshot().rate,1.8);
});
test('same full-only collection conflict never overwrites nonempty differing collections',async()=>{
    const {a,b}=await seedAndJoin();
    a.data.db.planAdjustments.push({id:'a',updatedAt:1});await push(a);
    b.data.db.planAdjustments.push({id:'b',updatedAt:1});const before=copy(b.data.db);
    await assert.rejects(b.sync.pullChanges({rethrow:true}),/计划调整或食物别名/);
    assert.deepEqual(b.data.db,before);
});
test('legacy omission/default does not become new write; explicit new nondefault reviewed even with unchanged manifest',async()=>{
    const server=fakeServer(),a=client(server);
    delete a.data.db.prefs.healthBridge;
    await push(a);
    const b=client(server);await pull(b);
    assert.equal(b.data.db.prefs.healthBridge.autoPullInbox,true);
    const before=server.writes().length;await push(b);assert.equal(server.writes().length,before);
    b.data.db.prefs.healthBridge.includeWorkouts=false;
    await assert.rejects(push(b),/先手动完整拉取/);
    await assert.rejects(pull(b),/云端旧快照/);
    await b.sync.pullChanges({rethrow:true});
    await push(b);
    assert.equal(b.snapshot().prefs.healthBridge.includeWorkouts,false);
    assert.equal(b.snapshot().prefs.healthBridge.autoPullInbox,undefined);
});
test('upgraded receipt absent: differing old settings need manual review; same hash cannot bypass it',async()=>{
    const {server,a}=await seedAndJoin();
    delete a.data.db.syncMeta.portableSettingsReceipt;
    a.data.db.rate=1.9; const old=a.manifest().snapshotPath, before=server.writes().length;
    await assert.rejects(push(a),/先手动完整拉取/);assert.equal(server.writes().length,before);
    await assert.rejects(pull(a),/差异/);
    await a.sync.pullChanges({rethrow:true});assert.equal(a.data.db.rate,1.9);
    await push(a);assert.notEqual(a.manifest().snapshotPath,old);assert.equal(a.snapshot().rate,1.9);
});
test('unknown prefs on either local or remote block new automatic publication before any cloud write',async()=>{
    for(const side of ['local','remote']){
        const {server,a,b}=await seedAndJoin();
        let c=a;
        if(side==='remote'){a.data.db.prefs.customFixture='unknown';await a.sync.fullBackup();await pull(b);c=b;}
        else c.data.db.prefs.customFixture='unknown';
        c.data.db.rate=1.6;const before=server.writes().length;
        await assert.rejects(push(c),/尚未分类/);assert.equal(server.writes().length,before);
        assert.equal(c.data.db.rate,1.6);
    }
});
test('protected config stays remote during auto rebuild, local draft/debt preserved until explicit legacy full backup',async()=>{
    const {server,a}=await seedAndJoin();
    a.data.db.voice={fixture:'safe-local-voice'};
    a.data.db.aiProfiles=[{id:'local-only'}];a.data.db.rate=1.2;
    const covers=a.counts().covers;
    await push(a);
    assert.equal(a.snapshot().voice.fixture,'safe-local-voice');
    assert.equal(a.snapshot().aiProfiles,undefined);
    assert.equal(a.data.db.aiProfiles[0].id,'local-only');
    assert.equal(a.data.db.syncMeta.portableSettingsNonportablePending,true);
    assert.equal(a.counts().covers,covers);
    const writes=server.writes().length;await push(a);assert.equal(server.writes().length,writes);assert.equal(a.counts().covers,covers);
    await pull(a);assert.equal(a.data.db.aiProfiles[0].id,'local-only');
    await a.sync.fullBackup();assert.equal(a.snapshot().aiProfiles[0].id,'local-only');
    assert.equal(a.data.db.syncMeta.portableSettingsNonportablePending,undefined);
});
test('manifest race at publication does not acknowledge own settings or change prior manifest',async()=>{
    const {server,a}=await seedAndJoin();
    a.data.db.rate=1.7;
    const priorReceipt=copy(a.data.db.syncMeta.portableSettingsReceipt);
    const manifestPath=a.prefix+'manifest.json',prior=a.manifest();
    server.before=(method,path)=>{
        if(method==='PUT'&&path===manifestPath){server.before=null;server.put(path,{...prior,lastIncrementalTs:prior.lastIncrementalTs+10});}
    };
    await assert.rejects(push(a),/冲突/);
    assert.equal(a.manifest().snapshotPath,prior.snapshotPath);
    assert.deepEqual(a.data.db.syncMeta.portableSettingsReceipt,priorReceipt);
    assert.equal(a.data.db.rate,1.7);
});
test('missing field policy fails closed before uploading snapshot',async()=>{
    const server=fakeServer(),a=client(server);
    a.window.syncPure={};
    await assert.rejects(push(a),/字段策略尚未加载/);
    assert.equal(server.writes().length,0);
});

test('legacy default materialized after a verified absent-field receipt remains local until edited',async()=>{
    const {server,a}=await seedAndJoin();
    const before=server.writes().length;
    a.data.db.prefs.healthBridge.includeWorkouts=true;
    await push(a);assert.equal(server.writes().length,before);
    assert.ok(a.data.db.syncMeta.portableSettingsReceipt.local['bridge:includeWorkouts']);
    assert.equal(a.data.db.syncMeta.portableSettingsReceipt.remote['bridge:includeWorkouts'],undefined);
    a.data.db.prefs.healthBridge.includeWorkouts=false;await push(a);
    assert.equal(a.snapshot().prefs.healthBridge.includeWorkouts,false);
});

test('manual conflict permits explicit remote choice; declining both choices does not commit',async()=>{
    const server=fakeServer(),a=client(server),choices=[];
    const b=client(server,'webdav',{confirm:()=>choices.shift()??true});
    await push(a); await pull(b);
    a.data.db.rate=1.7;await push(a);b.data.db.rate=1.9;const before=copy(b.data.db);
    choices.push(false,false);
    await assert.rejects(b.sync.pullChanges({rethrow:true}),/取消设置冲突/);
    assert.deepEqual(b.data.db,before);
    choices.push(false,true);await b.sync.pullChanges({rethrow:true});
    assert.equal(b.data.db.rate,1.7);
    const writes=server.writes().length;await push(b);assert.equal(server.writes().length,writes);
});

test('incremental-only old cloud records can pull without inventing a settings snapshot or dropping local edits',async()=>{
    const server=fakeServer(),a=client(server);
    a.data.db.rate=1.8;
    server.put(a.prefix+'manifest.json',{schemaVersion:3,lastIncrementalTs:10,entities:{history:{windows:[10],count:1}}});
    server.put(a.prefix+'incremental/history/10.json',{ts:10,entity:'history',records:[{id:'legacy',updatedAt:10}]});
    await pull(a);
    assert.equal(a.data.db.rate,1.8);
    assert.ok(a.data.db.history.find(x=>x.id==='legacy'));
    assert.equal(a.data.db.syncMeta.portableSettingsReceipt,undefined);
    // A local health profile absent from the old manifest still uploads as a
    // regular legacy entity; it must not make the settings appear mirrored.
    await push(a);assert.ok(!a.manifest().snapshotPath);
    assert.equal(a.data.db.syncMeta.portableSettingsReceipt,undefined);
    await assert.rejects(push(a),/先手动完整拉取/);
    await a.sync.fullBackup();
    assert.equal(a.snapshot().rate,1.8);
    assert.ok(a.data.db.syncMeta.portableSettingsReceipt);
});

test('protected-only config change does not independently trigger settings snapshot',async()=>{
    const {server,a}=await seedAndJoin();
    const before=server.writes().length;
    a.data.db.aiProfiles=[{id:'new-provider'}];
    await push(a);
    assert.equal(server.writes().length,before);
    assert.equal(a.snapshot().voice.fixture,'original');
    assert.equal(a.snapshot().aiProfiles,undefined);
});

test('unsafe setting quarantined without blocking unrelated business payload',async()=>{
    const server=fakeServer(),a=client(server);
    a.data.db.prefs.plan={apiKey:'synthetic-blocked-secret'};
    a.data.db.health.weights.push({id:'w',weight:70,updatedAt:2});
    await push(a);
    assert.equal(a.snapshot().prefs.plan,undefined);
    assert.equal(a.snapshot().health.weights[0].weight,70);
    assert.deepEqual(a.data.db.prefs.plan,{apiKey:'synthetic-blocked-secret'});
    assert.ok(a.data.db.syncMeta.appendCredentialQuarantine.includes('pref:plan'));
});

test('unknown top/health fields on either side block auto settings rebuild without deleting them',async()=>{
    for (const side of ['local','remote']) {
        const {server,a,b}=await seedAndJoin();
        let c=a;
        if(side==='remote'){
            a.data.db.futureFixtureRoot={value:123};
            a.data.db.health.futureFixtureHealth=['synthetic'];
            await a.sync.fullBackup();await pull(b);c=b;
        } else {
            c.data.db.futureFixtureRoot={value:111};
            c.data.db.health.futureFixtureHealth=['synthetic-local'];
        }
        c.data.db.rate=1.5;const before=server.writes().length,prior=copy(c.data.db);
        await assert.rejects(push(c),/尚未分类.*顶层 1.*健康 1/);
        assert.equal(server.writes().length,before);
        assert.deepEqual(c.data.db,prior);
    }
});

for(const mode of ['webdav','s3']){
    test(mode+': strict seed, pull, automatic rebuild and full restore preserve quarantined settings; old plaintext history never copied',async()=>{
        const server=fakeServer(),initial=fixture();
        initial.voice={engines:[{id:'v',url:'https://fixture.invalid/speak?token=AUTHORIZED_URL'}]};
        initial.aiProfiles=[{id:'p',apiKey:'PRIVATE_PROFILE'}];initial.aiActiveId='p';initial.aiTaskRoutes={task:'p'};
        initial.aiSearchConfig={searchProviders:[{headers:{Authorization:'PRIVATE_SEARCH'}}]};
        initial.cfg={s3:{secret:'PRIVATE_CONNECTION'}};
        initial.health.weights=[{id:'w',weight:70,updatedAt:1}];
        const empty=fixture();empty.voice={priority:'online-first',engines:[],cache:true,timeoutMs:4000};
        const a=client(server,mode,{db:initial}), b=client(server,mode,{db:empty});
        await push(a);
        assert.deepEqual(a.snapshot().voice,initial.voice);
        for(const k of ['aiProfiles','aiActiveId','aiTaskRoutes','aiSearchConfig','cfg','syncMeta'])assert.equal(a.snapshot()[k],undefined);
        assert.equal(a.data.db.aiProfiles[0].apiKey,'PRIVATE_PROFILE');
        await pull(b);assert.deepEqual(b.data.db.voice,initial.voice);
        b.data.db.aiProfiles=[{id:'b',apiKey:'PRIVATE_B'}];
        b.data.db.voice.engines[0].header={Cookie:'PRIVATE_COOKIE'};
        b.data.db.health.weights.push({id:'w2',weight:69,updatedAt:2});
        await push(b);await pull(a);
        assert.equal(a.data.db.health.weights.length,2);
        assert.equal(a.data.db.aiProfiles[0].apiKey,'PRIVATE_PROFILE');
        b.data.db.rate=1.3;await push(b);assert.deepEqual(b.snapshot().voice,initial.voice);
        assert.equal(b.data.db.voice.engines[0].header.Cookie,'PRIVATE_COOKIE');
        await pull(a);assert.match(a.data.db.voice.engines[0].url,/AUTHORIZED_URL/);
        for(const row of server.objects.values())assert.doesNotMatch(JSON.stringify(row.value),/PRIVATE_PROFILE|PRIVATE_SEARCH|PRIVATE_CONNECTION|PRIVATE_COOKIE|PRIVATE_B/);
        // Simulate an older client publishing a snapshot that already contains
        // credentials. Neither local pull nor next auto rebuild copies them.
        const old=structuredClone(b.snapshot()); old.voice={engines:[{id:'old',url:'https://fixture.invalid/speak',header:{Authorization:'PRIVATE_REMOTE_HEADER'}}]};
        old.aiSearchConfig={searchProviders:[{headers:{Authorization:'PRIVATE_REMOTE_SEARCH'}}]};
        const oldManifest=structuredClone(b.manifest()),originalPath=b.prefix+oldManifest.snapshotPath;
        server.put(originalPath,old);oldManifest.snapshotHash=await b.sync.sha256(JSON.stringify(old));
        server.put(b.prefix+'manifest.json',oldManifest);
        await pull(b);
        assert.equal(b.data.db.voice.engines[0].header.Cookie,'PRIVATE_COOKIE');
        assert.equal(b.data.db.aiSearchConfig,undefined);
        b.data.db.rate=1.4;await push(b);
        assert.equal(b.snapshot().voice,undefined);
        assert.equal(b.snapshot().aiSearchConfig,undefined);
        assert.equal(server.get(originalPath).voice.engines[0].header.Authorization,'PRIVATE_REMOTE_HEADER');
        assert.doesNotMatch(JSON.stringify(b.snapshot()),/PRIVATE_REMOTE|PRIVATE_COOKIE|PRIVATE_B/);
        await b.sync.fullBackup();
        assert.doesNotMatch(JSON.stringify(b.snapshot()),/PRIVATE_REMOTE|PRIVATE_COOKIE|PRIVATE_B/);
        assert.equal(b.data.db.voice.engines[0].header.Cookie,'PRIVATE_COOKIE');
        assert.ok(b.data.db.syncMeta.appendCredentialQuarantine.includes('top:voice'));
    });
}

test('strict validated ciphertext still crosses snapshot and incremental without admitting malformed plaintext envelope',async()=>{
    const server=fakeServer(),a=client(server),b=client(server);
    const cipher={s:Buffer.alloc(16).toString('base64'),i:Buffer.alloc(12).toString('base64'),d:Buffer.alloc(32,1).toString('base64')};
    a.data.db.aiCipher={id:'ai-cipher',payload:cipher,updatedAt:10,deleted:false};
    a.data.db.encryptedAi=cipher;
    await push(a);await pull(b);assert.deepEqual(b.data.db.aiCipher.payload,cipher);
    // A previous explicit cipher conflict choice has acknowledged this revision.
    b.data.db.syncMeta.aiCipherLastResolvedAt=10;
    const next={...cipher,d:Buffer.alloc(32,2).toString('base64')};
    a.data.db.aiCipher={id:'ai-cipher',payload:next,updatedAt:20,deleted:false};a.data.db.encryptedAi=next;
    await push(a);await pull(b);assert.deepEqual(b.data.db.aiCipher.payload,next);
    const writes=server.writes().length;
    a.data.db.aiCipher={id:'ai-cipher',payload:{...next,secret:'PRIVATE_MALFORMED'},updatedAt:30,deleted:false};
    await assert.rejects(push(a),/加密配置格式无效/);assert.equal(server.writes().length,writes);
    assert.ok(a.data.db.aiCipher.payload.secret);
});

test('device-local quarantine IDs persist through scope reset without carrying old receipts or credentials',async()=>{
    const server=fakeServer(),a=client(server);
    a.data.db.voice={engines:[{id:'local',url:'https://fixture.invalid',header:{Authorization:'PRIVATE_SCOPE'}}]};
    await push(a);
    const prior=a.data.db.syncMeta.portableSettingsReceipt.scope;
    a.sync._scope='different-scope';
    const meta=a.sync.getSyncMeta(a.data.db);
    assert.equal(meta.solScope,'different-scope');assert.notEqual(meta.solScope,prior);
    assert.equal(meta.portableSettingsReceipt,undefined);
    assert.deepEqual(meta.appendCredentialQuarantine,['top:voice']);
    assert.doesNotMatch(JSON.stringify(meta),/PRIVATE_SCOPE/);
});

for(const mode of ['webdav','s3']){
    test(mode+': safe voice-only edits auto publish old full snapshot with causal receipt; auth header excluded',async()=>{
        const {server,a,b}=await seedAndJoin(mode);
        const original=a.manifest().snapshotPath;
        const voice={priority:'online-first',cache:true,timeoutMs:4000,engines:[{id:'v',url:'https://fixture.invalid/speak?token=AUTHORIZED&text={{speakText}}'}]};
        a.data.db.voice=voice;
        await push(a);assert.notEqual(a.manifest().snapshotPath,original);
        assert.deepEqual(a.manifest().entities,{});
        assert.deepEqual(a.snapshot().voice,voice);
        assert.ok(a.data.db.syncMeta.portableSettingsReceipt.local['top:voice']);
        const writes=server.writes().length;await push(a);assert.equal(server.writes().length,writes);
        await pull(b);assert.deepEqual(b.data.db.voice,voice);
        b.data.db.voice.engines[0].header={Authorization:'PRIVATE_HEADER'};
        b.data.db.health.weights.push({id:'w',weight:70,updatedAt:10});
        await push(b);
        assert.equal(b.data.db.syncMeta.portableSettingsReceipt.local['top:voice'],undefined);
        await pull(a); assert.equal(a.data.db.health.weights[0].weight,70);
        assert.deepEqual(a.data.db.voice,voice);
        for(const row of server.objects.values())assert.doesNotMatch(JSON.stringify(row.value),/PRIVATE_HEADER/);
    });
}
test('concurrent safe voice updates use causal review; a v557 pre-voice receipt must first pull before updating voice',async()=>{
    const {server,a,b}=await seedAndJoin();
    // Simulate v557 receipt before the voice lane existed.
    delete a.data.db.syncMeta.portableSettingsReceipt.local['top:voice'];
    delete a.data.db.syncMeta.portableSettingsReceipt.remote['top:voice'];
    const writes=server.writes().length;
    await assert.rejects(push(a),/尚未核对/);assert.equal(server.writes().length,writes);
    await pull(a);assert.ok(a.data.db.syncMeta.portableSettingsReceipt.local['top:voice']);
    a.data.db.voice={engines:[{id:'v',url:'https://fixture.invalid/speak?token=A'}]};
    b.data.db.voice={engines:[{id:'v',url:'https://fixture.invalid/speak?token=B'}]};
    await push(a);
    await assert.rejects(push(b),/完整拉取/);
    await assert.rejects(pull(b),/无法自动判断/);
    assert.match(b.data.db.voice.engines[0].url,/token=B/);
    const c=client(server,'webdav',{db:b.data.db,confirm:()=>true});
    await c.sync.pullChanges({quiet:false,rethrow:true});await push(c);
    assert.match(c.snapshot().voice.engines[0].url,/token=B/);
});
