// Loaded only by explicit QA-compatible S3 operations; strict v2 and startup
// do not fetch the new protocol, projection, cache or review modules.
/** @param {any} owner @param {any} data @param {string} mode @param {any} options */
export async function dispatchAppendOperation(owner,data,mode,options={}) {
    if (!owner.isAppendSpace()) throw new Error('追加模式尚未启用');
    try {
        if (['pull','resolve','checkpoint-create','checkpoint-join'].includes(mode) && window.workout?.isPlaying && !options.forceDuringActiveWorkout) {
            owner._pendingRemotePull = true;
            return { deferred: true };
        }
        const result=await owner.runScoped(async () => {
            const {createAppendOnlyTransport}=await import('./s3-append-protocol-pure.js');
            const {executeNativeAppend}=await import('./s3-append-native-adapter-pure.js');
            const {createAppendVerifiedCache}=await import('./s3-append-verified-cache-pure.js');
            const target=owner._activeTarget;
            const transport=createAppendOnlyTransport({...data.cfg.s3,mode:'s3',solSyncSpace:'append-only-v3'},
                {assertCurrent:()=>owner.assertTarget(target)});
            const legacyScope=await owner.sha256(owner.targetIdentity({...data.cfg,solSyncSpace:'isolated-v2'}));
            const cache=createAppendVerifiedCache(owner._scope);
            try {
                owner.setStatus('syncing', mode==='push'?'追加上传中':'追加下载中');
                const outcome=await executeNativeAppend({sync:owner,data,mode,scope:owner._scope,legacyScope,transport,
                    seedApproved:options.seedApproved===true,verifiedCache:cache,review:options.review});
                if(!['inspect','checkpoint-inspect'].includes(mode)){const usage=outcome.receipt?.usage;owner.setStatus('cloud',usage&&(usage.commits>=usage.maxCommits*.75||usage.bytes>=usage.maxBytes*.75)?'追加同步完成；历史容量接近上限，需要备份迁移':'追加同步完成');data.render?.();}
                else owner.setStatus(outcome.conflicts?.length?'error':'isolated',outcome.conflicts?.length?'存在需审阅的同步记录':'审阅已完成，未写入云端');
                return outcome;
            } finally {await cache.close();}
        },true);
        if(result?.ok&&!['inspect','checkpoint-inspect'].includes(mode))owner.triggerHealthBridgeCheck();
        return result;
    } catch(error) {
        owner.setStatus('error', (mode==='push'?'追加上传失败: ':'追加下载失败: ')+error.message);
        if(!options.quiet)alert(error.message);
        if(options.rethrow)throw error;
        return {ok:false,reason:error.message};
    }
}

/** @param {any} owner @param {any} data */
export async function requestAppendInbox(owner,data,method,remotePath){
    if(method!=='GET'||!/^inbox\/(zepp-life|heytap-health)\.json$/.test(remotePath))
        throw new Error('追加空间禁止旧同步读写，仅允许健康收件箱读取');
    const target=owner.targetIdentity();
    const {createAppendOnlyTransport}=await import('./s3-append-protocol-pure.js');
    const transport=createAppendOnlyTransport({...data.cfg.s3,mode:'s3',solSyncSpace:'append-only-v3'},
        {assertCurrent:()=>owner.assertTarget(target)});
    const content=await transport.legacyRead(remotePath,true);
    return new Response(content,{status:content===null?404:200});
}
/** @param {any} owner @param {any} nextCfg @param {any} meta */
export async function legacyMigrationReceipt(owner,previous,nextCfg,meta){
    const sameOldTarget=owner.isIsolatedSpace()&&previous===owner.targetIdentity({...nextCfg,solSyncSpace:'isolated-v2'});
    if(!sameOldTarget)return undefined;
    const hash=await owner.sha256(previous);
    return meta.solScope===hash&&meta.appliedManifest?{scope:hash,hash:meta.appliedManifest}:undefined;
}
