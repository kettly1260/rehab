import test from 'node:test';
import assert from 'node:assert/strict';
import {projectBusinessSnapshot, applyBusinessProjection,auditBusinessSnapshot} from '../storage/s3-append-business-projection-pure.js';

/** @returns {any} */
const blank=()=>({
    schemaVersion:3,deviceId:'local-device',cfg:{s3:{secret:'NEVER_SYNC'}},syncMeta:{pendingQueue:['local']},
    actions:[],routines:[],history:[],dailyPlans:[],workoutDrafts:[],progressionChains:[],planAdjustments:[],
    rate:1.1,voice:{priority:'online-first',engines:[],cache:true,timeoutMs:4000},cardio:{weight:70,target:30,type:'walk'},
    weeklyPlan:{},planAdjustmentPrefs:{shortTermRejects:[],longTermPrefs:[]},
    prefs:{haptics:true,experiments:{miScaleBle:true},healthBridge:{mode:'auto',includeWorkouts:true,autoPullInbox:true,crossSourceDedup:true,inboxCursors:{private:'NEVER_SYNC'}}},
    health:{weights:[],foodLogs:[],exerciseLogs:[],dailyActivity:[],reports:[],rehabWeekly:[],prescriptionActions:[],aiAdviceChat:[],foodAliasGroups:[],bodyGoalDrafts:[],
      profile:{id:'default-generated',updatedAt:1700000000000,deleted:false,gender:'male',age:null,conditions:[],examResults:[],allergies:[],preferences:{equipment:[],sports:[]},vitals:{restingHR:null}},
      goalType:'loss',bodyPlan:null,weightPlan:null,dietGoal:null,weeklyGoalSessions:5,dayCutoffHour:4,dietInputMode:'ai',trainingLabelClassifications:{}},
    aiProfiles:[],aiActiveId:'',aiRequestTimeoutMs:300000,aiTaskRoutes:{},aiSearchConfig:{searchSchemaVersion:1,searchProviders:[],networkDefaults:{}},aiModels:[],aiTemplates:[],aiTemplateActiveId:'',aiRetryMode:'versioned',aiTrash:[],
    cache:{prByAction:{}},lastActionDraft:null
});
test('blank normalized client joins existing space without seeding defaults, later unchanged local defaults suppressed',()=>{
    const local=blank();
    const first=projectBusinessSnapshot(local,{joinClean:true});
    assert.ok(Object.values(first.entities).every(rows=>rows.length===0));
    assert.ok(Object.keys(first.localDefaults).length>5);
    const next=applyBusinessProjection(local,{weights:[{id:'w1',weight:68}],settings:[{id:'health:weeklyGoalSessions',value:3}]},{scope:'fixture'}, {localDefaults:first.localDefaults});
    assert.equal(next.health.weights[0].weight,68);
    assert.equal(next.health.weeklyGoalSessions,3);
    assert.equal(next.cfg.s3.secret,'NEVER_SYNC');
    assert.equal(next.prefs.healthBridge.inboxCursors.private,'NEVER_SYNC');
    assert.equal(next.deviceId,'local-device');
    const recapture=projectBusinessSnapshot(next,{localDefaults:next.syncMeta.appendReceipt.localDefaults});
    assert.equal(recapture.entities.settings.length,1);
});
test('settings, health fields, plan adjustments, aliases and AI nonsecret config all appear in explicit migration; credentials blocked',()=>{
    const db=blank();
    db.rate=1.2; db.health.weeklyGoalSessions=3;db.health.height=175;
    db.planAdjustments=[{id:'pa',updatedAt:1}];
    db.health.foodAliasGroups=[{canonical:'苹果',aliases:['苹果','红苹果']}];
    db.aiProfiles=[{id:'provider',provider:'openai',baseUrl:'https://fixture.invalid/v1',model:'model'}];
    assert.throws(()=>projectBusinessSnapshot(db,{joinClean:true}),/空白/);
    const result=projectBusinessSnapshot(db,{seed:true});
    assert.equal(result.entities.planAdjustments.length,1);
    assert.equal(result.entities.foodAliasGroups[0].id,'food-alias:'+encodeURIComponent('苹果'));
    assert.ok(result.entities.settings.some(row=>row.id==='health:height'&&row.value===175));
    assert.ok(result.entities.settings.some(row=>row.id==='top:rate'&&row.value===1.2));
    assert.doesNotMatch(JSON.stringify(result.entities),/NEVER_SYNC|local-device|pendingQueue|inboxCursors/);
    db.aiProfiles[0].apiKey='secret';
    assert.ok(projectBusinessSnapshot(db,{seed:true}).excludedSettings.includes('top:aiProfiles'));
    delete db.aiProfiles[0].apiKey;
    db.voice.engines=[{id:'voice',url:'https://fixture.invalid/say?api_key=secret'}];
    assert.deepEqual(projectBusinessSnapshot(db,{seed:true}).entities.settings.find(r=>r.id==='top:voice')?.value,db.voice);
    db.voice.engines=[];
    db.voice.engines=[{id:'voice',url:'https://fixture.invalid/say',header:{'X-Special':'secret'}}];
    assert.ok(projectBusinessSnapshot(db,{seed:true}).excludedSettings.includes('top:voice'));
});
test('unknown fields stop migration; unapproved configuration cannot be applied',()=>{
    const local=blank();
    local.health.unknownFutureField=1;
    assert.deepEqual(auditBusinessSnapshot(local).unknownHealth,['unknownFutureField']);
    assert.throws(()=>projectBusinessSnapshot(local),/未纳入/);
    assert.throws(()=>applyBusinessProjection(local,{settings:[{id:'top:cfg',value:{s3:{secret:'x'}}}]},{scope:'s'}),/未授权/);
});
test('nested rehabilitation stop, advice versions and tombstones survive projection without local credential replacement',()=>{
    const local=blank();
    local.health.rehabWeekly=[{id:'week',weekStart:'2026-12-26',updatedAt:1,actions:[{prescriptionActionId:'a',status:'stopped'}]}];
    local.health.aiAdviceChat=[{id:'chat',updatedAt:1,versions:[{id:'v1',createdAt:1}]}];
    local.health.weights=[{id:'w',weight:70,updatedAt:100}];
    const next=applyBusinessProjection(local,{rehabWeekly:[{id:'week',weekStart:'2026-12-26',updatedAt:2,actions:[{prescriptionActionId:'a',status:'continued'}]}],
        aiAdviceChat:[{id:'chat',updatedAt:2,versions:[{id:'v2',createdAt:2}]}],weights:[{id:'w',deleted:true}]},{scope:'s'});
    assert.equal(next.health.rehabWeekly[0].actions[0].status,'stopped');
    assert.deepEqual(next.health.aiAdviceChat[0].versions.map(v=>v.id),['v1','v2']);
    assert.ok(next.health.weights[0].deleted);
    assert.equal(next.cfg.s3.secret,'NEVER_SYNC');
});

test('native append adapter publishes scoped receipt with the complete snapshot in one CAS; stale capture preserves local DB',async()=>{
    const {executeNativeAppend}=await import('../storage/s3-append-native-adapter-pure.js');
    const {webcrypto}=await import('node:crypto');
    const cryptoApi=/** @type {Crypto} */ (/** @type {unknown} */ (webcrypto));
    const objects=new Map();
    const transport={legacyRead:async()=>null,listCheckpoints:async()=>({keys:[],nextToken:''}),forEpoch:()=>transport,listPage:async()=>({keys:[...objects.keys()],nextToken:''}),
        get:async key=>objects.get(key),put:async c=>{objects.set(c.key,c.text);}};
    const scope='fixture';
    function client(snapshot) {
        const data={cfg:{mode:'s3',solSyncSpace:'append-only-v3'},db:snapshot};
        let revision=1,commits=0;
        const sync={_scope:scope,captureLocal:async()=>({snapshot:structuredClone(data.db),adapter:{snapshotCas:true},revision}),
            assertCaptureCurrent:c=>{if(c.revision!==revision)throw Error('stale native revision');},
            assertCaptureTrusted:async c=>sync.assertCaptureCurrent(c),normalizeStage:()=>{},
            commitLocal:async(c,next)=>{sync.assertCaptureCurrent(c);data.db=next;revision++;commits++;return {reconciled:true};}};
        return {data,sync,exec:(mode,seedApproved=false)=>executeNativeAppend({sync,data,transport,mode,scope,seedApproved,cryptoApi}),
            commits:()=>commits,change:()=>{revision++;}};
    }
    const first=blank();first.health.weights=[{id:'w1',weight:70}];
    const a=client(first),b=client(blank());
    await a.exec('push',true);
    assert.equal(a.commits(),1);
    assert.equal(a.data.db.syncMeta.appendReceipt.scope,scope);
    assert.equal(a.data.db.syncMeta.appendReceipt.commits.length,1);
    await b.exec('pull');
    assert.equal(b.commits(),1); assert.equal(b.data.db.health.weights[0].weight,70);
    assert.equal(b.data.db.cfg.s3.secret,'NEVER_SYNC');
    // Fault after capture before durable commit: keep both local business data and receipt.
    const before=JSON.stringify(b.data.db);
    const original=b.sync.commitLocal;
    b.sync.commitLocal=async(c,next)=>{b.change();return original(c,next);};
    await assert.rejects(b.exec('pull'),/stale native revision/);
    assert.equal(JSON.stringify(b.data.db),before);
});
test('v2 migration requires exact previously-applied scope/hash and all snapshot+incremental references; never writes old objects',async()=>{
    const {verifyLegacyMigration}=await import('../storage/s3-append-native-adapter-pure.js');
    const {createHash,webcrypto}=await import('node:crypto');
    const cryptoApi=/** @type {Crypto} */ (/** @type {unknown} */ (webcrypto));
    const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const snapshot={health:{weights:[{id:'w1',weight:70}]}};
    const path='snapshot-'+ 'a'.repeat(32)+'.json';
    const manifest={schemaVersion:3,snapshotPath:path,snapshotHash:hash(snapshot),snapshotTs:1,entities:{weights:{windows:[2],count:1}}};
    const oldScope='verified-old';
    const config={legacyScope:oldScope,legacyAppliedManifest:{scope:oldScope,hash:hash(manifest)},cryptoApi};
    const objects=new Map([['manifest.json',JSON.stringify(manifest)],[path,JSON.stringify(snapshot)],
        ['incremental/weights/2.json',JSON.stringify({entity:'weights',ts:2,records:[{id:'w2',weight:69}]})]]);
    const transport={legacyRead:async (key,missing=false)=>{if(!objects.has(key)&&!missing)throw Error('404');return objects.get(key)??null;}};
    assert.equal((await verifyLegacyMigration(transport,config)).references,1);
    await assert.rejects(verifyLegacyMigration(transport,{...config,legacyAppliedManifest:{scope:'wrong',hash:hash(manifest)}}),/未完整拉取/);
    objects.set(path,JSON.stringify({health:{}}));
    await assert.rejects(verifyLegacyMigration(transport,config),/校验失败/);
    objects.set(path,JSON.stringify(snapshot));
    let reads=0;
    const unstable={legacyRead:async (key)=>key==='manifest.json'&&++reads===2?JSON.stringify({...manifest,snapshotTs:10}):objects.get(key)};
    await assert.rejects(verifyLegacyMigration(unstable,config),/有变化/);
    objects.delete('manifest.json');objects.set('rehab_pro_data.json','{}');
    await assert.rejects(verifyLegacyMigration(transport,config),/未登记/);
});

test('health inbox defaults materialized after seed are not accidental edits; known setting reset to default stays explicit',()=>{
    const db=blank();
    const absent=projectBusinessSnapshot(db,{priorRevisions:{}});
    assert.ok(!absent.entities.settings.some(r=>r.id.startsWith('bridge:')));
    const known=projectBusinessSnapshot(db,{priorRevisions:{'["settings","bridge:mode"]':'prior'}});
    assert.ok(known.entities.settings.some(r=>r.id==='bridge:mode'&&r.value==='auto'));
});

test('native nested projection converges after preserving stopped actions, advice versions, known daily values and local-only fields',async()=>{
    const {executeNativeAppend}=await import('../storage/s3-append-native-adapter-pure.js');
    const {webcrypto}=await import('node:crypto');
    const cryptoApi=/** @type {Crypto} */(/** @type {unknown} */(webcrypto));
    const objects=new Map(),plane={listPage:async()=>({keys:[...objects.keys()].sort(),nextToken:''}),
        get:async key=>objects.get(key),put:async commit=>{objects.set(commit.key,commit.text);}};
    const transport={legacyRead:async()=>null,listCheckpoints:async()=>({keys:[],nextToken:''}),forEpoch:()=>plane};
    const scope='nested-fixture';
    function client(db){
        const data={cfg:{mode:'s3',solSyncSpace:'append-only-v3'},db};
        const sync={_scope:scope,captureLocal:async()=>({snapshot:structuredClone(data.db),adapter:{snapshotCas:true}}),
            assertCaptureCurrent(){},async assertCaptureTrusted(){},normalizeStage(){},
            async commitLocal(_,next){data.db=structuredClone(next);return {reconciled:true};}};
        return {data,run:(mode,seedApproved=false)=>executeNativeAppend({sync,data,transport,mode,scope,seedApproved,cryptoApi}),
            reload(){data.db=JSON.parse(JSON.stringify(data.db));}};
    }
    const initial=blank();
    initial.health.rehabWeekly=[{id:'week',weekStart:'2026-12-26',updatedAt:1,actions:[{prescriptionActionId:'a',status:'stopped'}]}];
    initial.health.aiAdviceChat=[{id:'chat',updatedAt:1,versions:[{id:'v1',createdAt:1}]}];
    initial.health.dailyActivity=[{id:'day',source:'zepp-life',sourceId:'zepp-life:2026-12-26',date:'2026-12-26',steps:8,floors:0,observedAt:100,updatedAt:1}];
    const a=client(initial),b=client(blank());
    await a.run('push',true);await b.run('pull');
    b.data.db.health.rehabWeekly[0]={id:'week',weekStart:'2026-12-26',updatedAt:2,actions:[{prescriptionActionId:'a',status:'continued'}]};
    b.data.db.health.aiAdviceChat[0]={id:'chat',updatedAt:2,versions:[{id:'v2',createdAt:2}]};
    b.data.db.health.dailyActivity[0]={id:'day',source:'zepp-life',sourceId:'zepp-life:2026-12-26',date:'2026-12-26',steps:11,observedAt:200,updatedAt:2};
    b.data.db.health.weeklyGoalSessions=3;
    await b.run('push');await a.run('pull');
    assert.equal(a.data.db.health.rehabWeekly[0].actions[0].status,'stopped');
    assert.deepEqual(a.data.db.health.aiAdviceChat[0].versions.map(v=>v.id),['v1','v2']);
    assert.equal(a.data.db.health.dailyActivity[0].steps,11);
    assert.equal(a.data.db.health.dailyActivity[0].floors,0);
    assert.equal(a.data.db.health.weeklyGoalSessions,3);
    assert.equal(a.data.db.cfg.s3.secret,'NEVER_SYNC');
    assert.equal(a.data.db.prefs.healthBridge.inboxCursors.private,'NEVER_SYNC');
    await a.run('push');await b.run('pull');
    const count=objects.size;
    for(let i=0;i<3;i++){
        for(const client of [a,b]){client.reload();await client.run('push');await client.run('pull');}
    }
    assert.equal(objects.size,count,'nested merge must converge, not create endless synthetic changes');
    assert.deepEqual(a.data.db.health.rehabWeekly,b.data.db.health.rehabWeekly);
    assert.deepEqual(a.data.db.health.aiAdviceChat,b.data.db.health.aiAdviceChat);
    assert.deepEqual(a.data.db.health.dailyActivity,b.data.db.health.dailyActivity);
});

test('legacy prescription action search preference is kept locally without blocking or crossing append sync',()=>{
    const local=blank();
    local.prescriptionActionSearch='fixture-private-search-text';
    const result=projectBusinessSnapshot(local,{joinClean:true});
    assert.ok(result.audit.localOnlyTop.includes('prescriptionActionSearch'));
    assert.ok(Object.values(result.entities).every(rows=>rows.length===0));
    assert.doesNotMatch(JSON.stringify(result.entities),/fixture-private-search-text|prescriptionActionSearch/);
    const next=applyBusinessProjection(local,{weights:[{id:'fixture-weight',weight:70}]},{scope:'fixture'});
    assert.equal(next.prescriptionActionSearch,local.prescriptionActionSearch);
    assert.equal(next.health.weights.length,1);
    assert.deepEqual(auditBusinessSnapshot(next).unknownTop,[]);
    assert.throws(()=>applyBusinessProjection(local,{settings:[{id:'top:prescriptionActionSearch',value:'remote value'}]},{scope:'fixture'}),/未授权/);
});

test('schema blocker retains fail closed and exposes only bounded safe field names, not values or suspicious names',()=>{
    const local=blank();
    local.ordinaryLegacyField='FIXTURE_SECRET_VALUE';
    local.health.apiTokenHint='FIXTURE_SECRET_VALUE';
    local.health['https://fixture.invalid/private']='FIXTURE_SECRET_VALUE';
    local.health.anotherLegacyField='FIXTURE_SECRET_VALUE';
    assert.throws(()=>projectBusinessSnapshot(local),error=>{
        const typed=/** @type {any} */ (error);
        assert.equal(typed.name,'AppendSchemaUnsupportedError');
        assert.deepEqual(typed.schemaAudit,{top:{count:1,names:['ordinaryLegacyField']},health:{count:3,names:['anotherLegacyField']},prefs:{count:0,names:[]},bridge:{count:0,names:[]}});
        assert.doesNotMatch(JSON.stringify(typed.schemaAudit),/FIXTURE_SECRET_VALUE|apiTokenHint|https:/);
        return true;
    });
});

test('both review screens explain schema blockage with names only and do not offer cloud mutations',async()=>{
    const {openAppendConflictReview}=await import('../src/features/profile/tide-append-conflict-review-pure.js');
    const {openEpochReview}=await import('../src/features/profile/tide-append-epoch-review-pure.js');
    /** @type {any} */
    const doc={createElement:tag=>({tag,textContent:'',className:''})};
    /** @type {any} */
    const container={ownerDocument:doc,hidden:true,children:[],replaceChildren(...nodes){this.children=nodes;}};
    const audit={top:{count:1,names:['oldSearchField']},health:{count:2,names:['legacyMetric']}};
    const modes=[];
    const sync={appendOperation:async mode=>{modes.push(mode);return {ok:false,reason:'本机存在未纳入新增协议的字段，同步已暂停',code:'APPEND_SCHEMA_UNSUPPORTED',schemaAudit:audit};}};
    for(const open of [openAppendConflictReview,openEpochReview]){
        await open({host:{},sync,container});
        assert.equal(container.hidden,false);
        assert.deepEqual(container.children.map(n=>n.tag),['p','p','pre']);
        assert.match(container.children[2].textContent,/oldSearchField/);
        assert.match(container.children[2].textContent,/legacyMetric/);
        assert.deepEqual(JSON.parse(container.children[2].textContent),audit);
    }
    assert.deepEqual(modes,['inspect','checkpoint-inspect']);
});

test('future preference additions need intentional classification rather than silently disappearing; local consent/cursors remain local',()=>{
    const local=blank();
    local.prefs.healthBridge.directMergeFromHash=true;
    let audit=auditBusinessSnapshot(local);
    assert.deepEqual(audit.unknownPrefs,[]);
    assert.deepEqual(audit.unknownBridge,[]);
    assert.ok(audit.localOnlyBridge.includes('directMergeFromHash'));
    const wire=JSON.stringify(projectBusinessSnapshot(local,{seed:true}).entities);
    assert.doesNotMatch(wire,/directMergeFromHash|inboxCursors/);
    local.prefs.futurePortablePreference='future-value';
    local.prefs.healthBridge.futurePortableBridge='future-value';
    audit=auditBusinessSnapshot(local);
    assert.deepEqual(audit.unknownPrefs,['futurePortablePreference']);
    assert.deepEqual(audit.unknownBridge,['futurePortableBridge']);
    assert.throws(()=>projectBusinessSnapshot(local),error=>{
        const typed=/** @type {any} */(error);
        assert.equal(typed.name,'AppendSchemaUnsupportedError');
        assert.deepEqual(typed.schemaAudit.prefs,{count:1,names:['futurePortablePreference']});
        assert.deepEqual(typed.schemaAudit.bridge,{count:1,names:['futurePortableBridge']});
        assert.doesNotMatch(JSON.stringify(typed.schemaAudit),/future-value/);
        return true;
    });
});

test('scoped URL allowance, all credential settings quarantine, structural errors remain fatal',()=>{
    const db=blank();
    const allowed='https://fixture.invalid/say?api_key=VOICE_AUTHORIZED&text={{speakText}}&rate={{speakSpeed/10}}';
    db.voice.engines=[{id:'v',url:allowed,header:{Accept:'audio/mp3'}}];
    db.aiProfiles=[{id:'a',apiKey:'PRIVATE_PROFILE'}]; db.aiActiveId='a'; db.aiTaskRoutes={test:'a'};
    const result=projectBusinessSnapshot(db,{seed:true});
    assert.equal(result.entities.settings.find(x=>x.id==='top:voice')?.value.engines[0].url,allowed);
    assert.deepEqual(result.excludedSettings,['top:aiActiveId','top:aiProfiles','top:aiTaskRoutes']);
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE_PROFILE/);
    for(const url of ['https://user:pass@fixture.invalid/say','javascript:alert(1)','https://{{speakText}}.fixture.invalid/say','https://fixture.invalid\\@else.invalid/say']){
        db.voice.engines=[{id:'v',url}];
        assert.ok(projectBusinessSnapshot(db,{seed:true}).excludedSettings.includes('top:voice'));
    }
    db.voice.engines=[{id:'v',url:allowed,header:{Authorization:'Bearer PRIVATE_HEADER'}}];
    assert.ok(projectBusinessSnapshot(db,{seed:true}).excludedSettings.includes('top:voice'));
    db.voice.engines=[{id:'v',url:allowed,header:{Authorization:'Bearer PRIVATE_HEADER'},cfg:{bad:true}}];
    assert.throws(()=>projectBusinessSnapshot(db,{seed:true}),/凭据字段/);
    db.voice.engines=[{id:'v',url:allowed,other:'https://fixture.invalid/say?token=PRIVATE_OTHER'}];
    assert.ok(projectBusinessSnapshot(db,{seed:true}).excludedSettings.includes('top:voice'));
    db.voice.engines=[{id:'v',url:allowed,header:[['Authorization','PRIVATE_NESTED']]}];
    assert.ok(projectBusinessSnapshot(db,{seed:true}).excludedSettings.includes('top:voice'));
    db.voice.engines=[];db.aiSearchConfig={searchProviders:[{baseUrl:'https://fixture.invalid/search?%6bey=PRIVATE_ENCODED'}]};
    assert.ok(projectBusinessSnapshot(db,{seed:true}).excludedSettings.includes('top:aiSearchConfig'));
});

test('native prior revision quarantine preserves remote setting, local value, full receipt and no tombstone; remote URL works across devices',async()=>{
    const {executeNativeAppend}=await import('../storage/s3-append-native-adapter-pure.js');
    const {readAppendHistory}=await import('../storage/s3-append-protocol-pure.js');
    const {webcrypto}=await import('node:crypto');
    const cryptoApi=/** @type {Crypto} */(/** @type {unknown} */(webcrypto));
    const objects=new Map(),plane={listPage:async()=>({keys:[...objects.keys()].sort(),nextToken:''}),
        get:async key=>objects.get(key),put:async commit=>{objects.set(commit.key,commit.text);}};
    const transport={legacyRead:async()=>null,listCheckpoints:async()=>({keys:[],nextToken:''}),forEpoch:()=>plane};
    const scope='quarantine-fixture';
    function client(db){
        const data={cfg:{mode:'s3',solSyncSpace:'append-only-v3'},db};
        const sync={_scope:scope,captureLocal:async()=>({snapshot:structuredClone(data.db),adapter:{snapshotCas:true}}),
            assertCaptureCurrent(){},async assertCaptureTrusted(){},normalizeStage(){},
            async commitLocal(_,next){data.db=structuredClone(next);return {reconciled:true};}};
        return {data,run:(mode,seedApproved=false)=>executeNativeAppend({sync,data,transport,mode,scope,seedApproved,cryptoApi})};
    }
    const initial=blank();
    initial.voice.engines=[{id:'v',url:'https://fixture.invalid/say?api_key=AUTHORIZED_URL&text={{speakText}}'}];
    const a=client(initial), b=client(blank());
    await a.run('push',true);await b.run('pull');
    assert.deepEqual(b.data.db.voice,initial.voice);
    const privateVoice=structuredClone(a.data.db.voice);
    privateVoice.engines[0].header={Authorization:'Bearer PRIVATE_HEADER'};
    a.data.db.voice=privateVoice;a.data.db.health.weights=[{id:'w',weight:70}];
    const response=await a.run('push');
    const key=JSON.stringify(['settings','top:voice']);
    assert.deepEqual(response.excludedSettings,['top:voice']);
    assert.ok(a.data.db.syncMeta.appendReceipt.revisions[key]);
    assert.equal(a.data.db.syncMeta.appendReceipt.tombstones[key],undefined);
    assert.deepEqual(a.data.db.voice,privateVoice);
    assert.ok(!JSON.stringify([...objects.values()]).includes('PRIVATE_HEADER'));
    await b.run('pull');assert.equal(b.data.db.health.weights[0].weight,70);
    b.data.db.voice.engines[0].url='https://fixture.invalid/say?token=NEW_AUTHORIZED';
    await b.run('push');await a.run('pull');
    assert.deepEqual(a.data.db.voice,privateVoice);
    const cloud=await readAppendHistory(plane,cryptoApi);
    assert.match(cloud.entities.settings.find(r=>r.id==='top:voice')?.value.engines[0].url,/NEW_AUTHORIZED/);
    const count=objects.size;
    delete a.data.db.voice.engines[0].header;
    await a.run('push');assert.equal(objects.size,count);
    assert.ok(a.data.db.syncMeta.appendCredentialQuarantine.includes('top:voice'));
    assert.match(a.data.db.voice.engines[0].url,/AUTHORIZED_URL/);
    const cdb=blank();cdb.voice.engines=[{id:'private',url:'https://fixture.invalid/say',header:{Cookie:'PRIVATE_COOKIE'}}];
    const c=client(cdb);await c.run('pull');assert.deepEqual(c.data.db.voice,cdb.voice);
    a.data.db.health.weights=[];await a.run('push');
    assert.ok((await readAppendHistory(plane,cryptoApi)).entities.weights[0].deleted);
    assert.doesNotMatch(JSON.stringify([...objects.values()]),/PRIVATE_HEADER|PRIVATE_COOKIE/);
});

test('invalid historical credential operation is rejected before caching or replay; local credential not sent during settings resolution',async()=>{
    const {readAppendHistory,APPEND_PREFIX,buildAppendCommit}=await import('../storage/s3-append-protocol-pure.js');
    const {createHash,webcrypto}=await import('node:crypto');
    const cryptoApi=/** @type {Crypto} */(/** @type {unknown} */(webcrypto));
    const text=JSON.stringify({schema:'rehab-append-v1',nonce:'0'.repeat(32),parents:[],operations:[{entity:'settings',intent:'edit',record:{id:'top:voice',value:{engines:[{id:'v',url:'https://fixture.invalid',header:{Authorization:'PRIVATE_HEADER'}}]}}}]});
    const key=APPEND_PREFIX+createHash('sha256').update(text).digest('hex')+'.json';
    let admitted=0;
    const plane={listPage:async()=>({keys:[key],nextToken:''}),get:async()=>text};
    await assert.rejects(readAppendHistory(plane,cryptoApi,{get:async()=>null,put:async()=>{admitted++;}}),/不安全配置/);
    assert.equal(admitted,0);
    await assert.rejects(buildAppendCommit([],JSON.parse(text).operations,cryptoApi),/不安全配置/);
});

test('native conflict review and checkpoint do not discard quarantined local config or cloud revisions',async()=>{
    const {executeNativeAppend}=await import('../storage/s3-append-native-adapter-pure.js');
    const {buildAppendCommit,readAppendHistory,CHECKPOINT_PREFIX}=await import('../storage/s3-append-protocol-pure.js');
    const {webcrypto}=await import('node:crypto');
    const cryptoApi=/** @type {Crypto} */(/** @type {unknown} */(webcrypto));
    const spaces=new Map(),markers=new Map();
    const transport={
        legacyRead:async()=>null,listCheckpoints:async()=>({keys:[...markers.keys()].map(id=>CHECKPOINT_PREFIX+id+'.json'),nextToken:''}),
        getCheckpoint:async id=>markers.get(id),putCheckpoint:async(id,body)=>{markers.set(id,body);},
        forEpoch(epoch){
            if(!spaces.has(epoch))spaces.set(epoch,new Map());
            const objects=spaces.get(epoch);
            return {listPage:async()=>({keys:[...objects.keys()].sort(),nextToken:''}),get:async key=>objects.get(key),
                put:async commit=>{objects.set(commit.key,commit.text);}};
        }
    };
    const scope='checkpoint-quarantine';
    function client(db){
        const data={cfg:{mode:'s3',solSyncSpace:'append-only-v3'},db};
        const sync={_scope:scope,captureLocal:async()=>({snapshot:structuredClone(data.db),adapter:{snapshotCas:true}}),
            assertCaptureCurrent(){},async assertCaptureTrusted(){},normalizeStage(){},
            async commitLocal(_,next){data.db=structuredClone(next);return {reconciled:true};}};
        return {data,run:(mode,review,seedApproved=false)=>executeNativeAppend({sync,data,transport,mode,scope,seedApproved,review,cryptoApi})};
    }
    const db=blank();db.voice.engines=[{id:'v',url:'https://fixture.invalid/say?token=AUTHORIZED_URL'}];
    db.health.weights=[{id:'w',weight:70}];
    const a=client(db);await a.run('push',undefined,true);
    const parents=a.data.db.syncMeta.appendReceipt.tips;
    const plane=transport.forEpoch('root');
    for(const weight of [71,72])await plane.put(await buildAppendCommit(parents,[{entity:'weights',intent:'edit',record:{id:'w',weight}}],cryptoApi));
    a.data.db.voice.engines[0].header={Authorization:'Bearer PRIVATE_HEADER'};
    const privateVoice=structuredClone(a.data.db.voice);
    const inspection=await a.run('inspect');
    assert.ok('unsent' in inspection);
    assert.equal(inspection.unsent,false);assert.equal(inspection.conflicts.length,1);
    const conflict=inspection.conflicts[0];
    const resolution=await a.run('resolve',{token:inspection.token,choices:[{entity:conflict.entity,recordId:conflict.recordId,commitId:conflict.versions[0].id}]});
    assert.ok(resolution.ok);assert.deepEqual(a.data.db.voice,privateVoice);
    const checkpoint=await a.run('checkpoint-inspect');
    assert.ok('token' in checkpoint);
    await a.run('checkpoint-create',{token:checkpoint.token,approved:true});
    assert.deepEqual(a.data.db.voice,privateVoice);
    const active=a.data.db.syncMeta.appendReceipt.epoch;
    assert.ok(active!=='root');
    assert.ok(a.data.db.syncMeta.appendReceipt.revisions[JSON.stringify(['settings','top:voice'])]);
    const remote=await readAppendHistory(transport.forEpoch(active),cryptoApi);
    assert.match(remote.entities.settings.find(r=>r.id==='top:voice')?.value.engines[0].url,/AUTHORIZED_URL/);
    const bdb=blank();bdb.voice.engines=[{id:'local',url:'https://fixture.invalid',header:{Cookie:'PRIVATE_COOKIE'}}];
    const b=client(bdb),join=await b.run('checkpoint-inspect');
    assert.ok('token' in join);
    await b.run('checkpoint-join',{token:join.token,approved:true});assert.deepEqual(b.data.db.voice,bdb.voice);
    assert.ok(b.data.db.syncMeta.appendReceipt.revisions[JSON.stringify(['settings','top:voice'])]);
    assert.doesNotMatch(JSON.stringify([...spaces.values()].flatMap(m=>[...m.values()])),/PRIVATE_HEADER|PRIVATE_COOKIE/);
});
