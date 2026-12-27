// Local-only causal receipts must never travel with a different target or an
// imported backup. Preserve them when the owner deliberately changes settings.
const ID=/^[a-f0-9]{64}$/;
const MAX_ARCHIVED_SCOPES=8;
const fail=message=>{throw Error(message);};
const valid=(scope,entry)=>ID.test(scope)&&entry&&typeof entry==='object'&&
    (!entry.receipt||(entry.receipt.schema==='rehab-append-v1'&&entry.receipt.scope===scope&&Array.isArray(entry.receipt.commits)));
export function parkAppendScope(meta,scope=meta?.appendReceipt?.scope){
    const archive=structuredClone(meta?.appendScopeArchive||{});
    if(typeof archive!=='object'||Array.isArray(archive)||Object.entries(archive).some(([key,entry])=>!valid(key,entry)))
        fail('本机同步目标回执存档无效，请先备份并核对');
    if(meta?.appendReceipt){
        if(!valid(scope,{receipt:meta.appendReceipt})||meta.solScope!==scope)
            fail('本机兼容同步回执与原目标不一致，请先备份并核对');
        archive[scope]={receipt:structuredClone(meta.appendReceipt),restoreIntents:structuredClone(meta.appendRestoreIntents||{})};
    }
    if(meta?.legacyAppliedManifest&&scope&&ID.test(scope)){
        archive[scope]={...(archive[scope]||{}),legacyAppliedManifest:structuredClone(meta.legacyAppliedManifest)};
    }
    return archive;
}
/** @param {any} owner @param {any} cfg @param {any} meta */
export async function transitionAppendScope(owner,previous,cfg,meta){
    if(!meta.appendReceipt&&!meta.appendScopeArchive&&!meta.legacyAppliedManifest&&!meta.appliedManifest)return {};
    const from=await owner.sha256(previous),to=await owner.sha256(owner.targetIdentity(cfg));
    const archive=parkAppendScope(meta,owner.isAppendSpace()?from:undefined);
    const resumed=owner.isAppendSpace(cfg)?archive[to]:null;
    if(resumed)delete archive[to];
    if(Object.keys(archive).length>MAX_ARCHIVED_SCOPES)
        fail('已保存的兼容同步目标过多，请先备份并核对原目标；不会丢弃旧回执');
    let legacyAppliedManifest=resumed?.legacyAppliedManifest;
    if(owner.isAppendSpace(cfg)&&owner.isIsolatedSpace()&&previous===owner.targetIdentity({...cfg,solSyncSpace:'isolated-v2'})&&meta.solScope===from&&meta.appliedManifest)
        legacyAppliedManifest={scope:from,hash:meta.appliedManifest};
    return {...(Object.keys(archive).length?{appendScopeArchive:archive}:{}),
        ...(resumed?.receipt?{appendReceipt:resumed.receipt,appendRestoreIntents:resumed.restoreIntents||{},solScope:to,appendNeedsReview:true}:{}),
        ...(legacyAppliedManifest?{legacyAppliedManifest}:{})};
}
