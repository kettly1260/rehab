// Status labels are pure; protocol, projection and cache remain lazy-loaded
// only by explicitly selected S3 compatibility operations.
// User-facing labels only; technical IDs never appear in routine status.
export function appendQuarantineNotice(ids=[]){
    if(!ids.length)return '';
    const labels=[];
    if(ids.includes('top:voice'))labels.push('训练语音');
    if(ids.some(id=>['top:aiProfiles','top:aiActiveId','top:aiTaskRoutes','top:aiSearchConfig','top:aiTrash'].includes(id)))labels.push('AI 配置');
    if(ids.some(id=>!['top:voice','top:aiProfiles','top:aiActiveId','top:aiTaskRoutes','top:aiSearchConfig','top:aiTrash'].includes(id)))labels.push('其他配置');
    return '含认证信息或不安全地址的'+labels.join('、')+'仅保留在本机，可通过敏感配置加密备份迁移。';
}
/** @param {any} owner @param {any} data @param {string} mode @param {any} options */
export async function dispatchAppendOperation(owner,data,mode,options={}) {
    if (!owner.isAppendSpace()) throw new Error('追加模式尚未启用');
    try {
        if(mode==='push'&&options.manual){
            const seedApproved=!data.db.syncMeta?.appendReceipt;
            if(seedApproved&&!window.confirm('将本机已核验的完整记录加入新的追加同步空间？旧空间不会改变；请先停止其他设备的旧模式写入。'))return {ok:false,cancelled:true};
            const resumeApproved=!data.db.syncMeta?.appendNeedsReview||window.confirm('已返回之前的同步目标。确认把本机待上传修改同步到该目标？若仅查看历史，请先下载。');
            if(!resumeApproved)return {ok:false,cancelled:true};
            options={...options,seedApproved,resumeApproved};
        }
        if(mode==='push'&&data.db.syncMeta?.appendNeedsReview&&!options.resumeApproved)throw Error('已返回旧同步目标，请手动确认上传或先下载核对');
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
                if(!['inspect','checkpoint-inspect'].includes(mode)){
                    const usage='receipt' in outcome?outcome.receipt?.usage:null,notice=appendQuarantineNotice(outcome.excludedSettings);
                    owner.setStatus('cloud',(notice?'记录已同步；'+notice:'追加同步完成')+
                        (usage&&(usage.commits>=usage.maxCommits*.75||usage.bytes>=usage.maxBytes*.75)?'；历史容量接近上限，需要备份迁移':''));
                    data.render?.();
                }
                else {const hasConflict='conflicts' in outcome&&outcome.conflicts?.length;owner.setStatus(hasConflict?'error':'isolated',hasConflict?'存在需审阅的同步记录':'审阅已完成，未写入云端。'+appendQuarantineNotice(outcome.excludedSettings));}
                return outcome;
            } finally {await cache.close();}
        },true);
        if(result?.ok&&!['inspect','checkpoint-inspect'].includes(mode))owner.triggerHealthBridgeCheck();
        return result;
    } catch(error) {
        owner.setStatus('error', (mode==='push'?'追加上传失败: ':'追加下载失败: ')+error.message);
        if(!options.quiet)alert(error.message);
        if(options.rethrow)throw error;
        return {ok:false,reason:error.message,...(error.name==='AppendSchemaUnsupportedError'&&error.schemaAudit?
            {code:'APPEND_SCHEMA_UNSUPPORTED',schemaAudit:error.schemaAudit}:{})};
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
