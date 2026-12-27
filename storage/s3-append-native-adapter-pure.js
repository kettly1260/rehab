// Native CAS/migration adapters for experimental append-only protocol.
// No default app registration: production dispatch/settings and conflict
// review must opt into this module only after complete acceptance.
import { validateExcludedSettings } from './sync-field-policy-pure.js';
import { APPEND_SCHEMA } from './s3-append-protocol-pure.js';
import { executeAppendEpoch } from './s3-append-epoch-pure.js';
import { projectBusinessSnapshot, applyBusinessProjection } from './s3-append-business-projection-pure.js';

const fail=message=>{throw new Error(message);};
const hex=arr=>Array.from(new Uint8Array(arr),v=>v.toString(16).padStart(2,'0')).join('');
const digest=async (value,cryptoApi)=>hex(await cryptoApi.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))));
const isObj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);

/** @param {any} transport @param {any} [options] */
export async function verifyLegacyMigration(transport,{legacyScope,legacyAppliedManifest,cryptoApi=globalThis.crypto}={}){
    const raw=await transport.legacyRead('manifest.json',true);
    if(raw===null){
        if(await transport.legacyRead('rehab_pro_data.json',true)!==null)fail('旧空间存在未登记快照，请先手动检查旧数据');
        return {empty:true};
    }
    const first=JSON.parse(raw);
    if(!isObj(first)||!isObj(first.entities)||Number(first.schemaVersion||0)>3)fail('旧云端清单格式或版本无效');
    const hash=await digest(first,cryptoApi);
    // The prior complete v2 native receipt binds the migration to the same
    // bucket and exact, already-imported manifest. Merely reading remote data
    // or checking the config is not an applied receipt.
    if(!legacyScope||legacyAppliedManifest?.scope!==legacyScope||legacyAppliedManifest?.hash!==hash)
        fail('旧空间未完整拉取或迁移后又有变更，请先回旧模式拉取并关闭旧设备写入');
    if(first.snapshotPath&&!/^snapshot-[a-f0-9]{32}\.json$/.test(first.snapshotPath))fail('旧快照路径无效');
    const snapshotText=await transport.legacyRead(first.snapshotPath||'rehab_pro_data.json',true);
    if(first.snapshotPath||first.snapshotHash||first.snapshotTs){
        if(snapshotText===null)fail('旧清单引用的快照缺失');
    }
    if(snapshotText!==null){
        const snapshot=JSON.parse(snapshotText);
        if(!isObj(snapshot))fail('旧快照结构无效');
        if(first.snapshotHash&&await digest(snapshot,cryptoApi)!==first.snapshotHash) fail('旧快照校验失败');
    }
    let references=0;
    for(const [entity,info] of Object.entries(first.entities)){
        if(!/^[A-Za-z]+$/.test(entity)||!Array.isArray(info?.windows)||new Set(info.windows).size!==info.windows.length||
            (info.count!=null&&info.count!==info.windows.length))fail('旧增量清单无效');
        for(const ts of info.windows){
            if(!Number.isSafeInteger(ts)||ts<=0||++references>512)fail('旧增量窗口超限或无效');
            const text=await transport.legacyRead('incremental/'+entity+'/'+ts+'.json');
            const inc=JSON.parse(text);
            if(inc?.entity!==entity||inc.ts!==ts||!Array.isArray(inc.records)||inc.records.some(row=>!isObj(row)))fail('旧增量对象与清单不符');
        }
    }
    const after=await transport.legacyRead('manifest.json');
    if(await digest(JSON.parse(after),cryptoApi)!==hash)fail('迁移期间旧空间有变化，请暂停旧设备后重试');
    return {empty:false,hash,references};
}

// Bridge to actual captureLocal/assertCaptureTrusted/commitLocal APIs.
// Caller must enter scoped target guard through an explicitly approved S3
// mode; this module never mutates cfg itself or releases old protocol guards.
/** @param {any} options */
export async function executeNativeAppend({sync,data,transport,mode,scope,legacyScope,seedApproved=false,explicitRestores=[],verifiedCache,review,cryptoApi=globalThis.crypto}){
    if(data.cfg?.mode!=='s3'||data.cfg?.solSyncSpace!=='append-only-v3'||sync._scope!==scope||!scope)
        fail('需先明确进入无条件写 S3 同步空间');
    let native, projection;
    /** @type {string[]} */ let outcomeExcluded=[];
    const assertCurrent=()=>sync.assertCaptureCurrent(native);
    const guardedTransport={
        listCheckpoints:token=>transport.listCheckpoints(token),getCheckpoint:id=>transport.getCheckpoint(id),
        putCheckpoint:async(id,text)=>{await sync.assertCaptureTrusted(native);assertCurrent();return transport.putCheckpoint(id,text);},
        forEpoch:epoch=>{
            const plane=transport.forEpoch(epoch);
            return {listPage:token=>plane.listPage(token),get:key=>plane.get(key),
                put:async commit=>{await sync.assertCaptureTrusted(native);assertCurrent();return plane.put(commit);}};
        }
    };
    const outcome=await executeAppendEpoch({mode,scope,seedApproved,cryptoApi,transport:guardedTransport,cacheFor:()=>verifiedCache,review,
        capture:async()=>{
            native=await sync.captureLocal();
            const ready=native.snapshot;
            if(!ready||!isObj(ready.health)||!native.adapter?.snapshotCas)fail('本机完整可信数据库未就绪');
            const receipt=ready.syncMeta?.appendReceipt;
            if(receipt&&receipt.scope!==scope)fail('追加同步回执与目标不一致');
            if(!receipt&&mode==='push'){
                if(!seedApproved)fail('首次追加同步需要确认');
                await verifyLegacyMigration(transport,{legacyScope,legacyAppliedManifest:ready.syncMeta?.legacyAppliedManifest,cryptoApi});
                await sync.assertCaptureTrusted(native);
            }
            projection=projectBusinessSnapshot(ready,{seed:!receipt&&mode==='push',joinClean:!receipt&&['pull','checkpoint-inspect','checkpoint-join'].includes(mode),
                localDefaults:receipt?.localDefaults||{},priorRevisions:receipt?.revisions||{},excludedSettings:[...validateExcludedSettings(ready.syncMeta?.appendCredentialQuarantine),...validateExcludedSettings(receipt?.excludedSettings)]});
            outcomeExcluded=projection.excludedSettings;
            const marks=ready.syncMeta?.appendRestoreIntents||{};
            const marked=Object.entries(marks).filter(([key,mark])=>mark?.scope===scope&&
                JSON.stringify(mark.tombstones)===JSON.stringify(receipt?.tombstones?.[key]||[])&&mark.tombstones?.length).map(([key])=>key);
            return {complete:true,entities:projection.entities,receipt,excludedSettings:projection.excludedSettings,explicitRestores:[...explicitRestores,...marked]};
        },
        assertCurrent,
        commitLocal:async(_,result)=>{
            await sync.assertCaptureTrusted(native);
            const next=applyBusinessProjection(native.snapshot,result.entities,result.receipt,{localDefaults:projection.localDefaults,excludedSettings:projection.excludedSettings});
            // Native normalizeStage preserves schema invariants without swapping live db.
            sync.normalizeStage(next);
            if(next.syncMeta.appendReceipt.scope!==scope||next.syncMeta.appendReceipt.schema!==APPEND_SCHEMA)
                fail('本机因果回执损坏');
            // Preserve unrelated local sync metadata and set verified scope receipt.
            next.syncMeta.appendRestoreIntents={};
            delete next.syncMeta.appendNeedsReview;
            next.syncMeta.lastSyncAt=Date.now();
            next.syncMeta.solScope=scope;
            const committed=await sync.commitLocal(native,next,false);
            return committed?.reconciled===true;
        }
    });
    return {...outcome,excludedSettings:outcomeExcluded};
}
