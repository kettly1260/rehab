// Loaded only after an explicit confirmation in Profile.
import { buildLocalRestoreSnapshot } from './local-restore-merge.js';
import { captureLocalRestoreFence, publishLocalRestore } from './local-restore-generation.js';

const changeKey = 'rehab:local-restore-generation';
const busy = host => host.workout?.isPlaying || host.workout?._legacyRunId || host.cardio?.isRunning
    || host.data?.activeRun || host.trainingRuntime?.getSession?.() || host.sync?._activeTarget || host.sync?._probePath;

export async function applyLocalBackup(owner, file, mode, host = window) {
    const d = host.data;
    const store = host.storageIdb;
    if (!['merge', 'replace'].includes(mode) || !file) throw new Error('未确认恢复方式或备份来源。');
    if (d?._readyState !== 'ready' || d._storageMode !== 'idb' || !store?.open) {
        throw new Error('本机数据库尚未就绪，请重新打开应用后重试。原数据未更改。');
    }
    if (d._dbWriteBlocked || busy(host)) throw new Error('请先结束进行中的训练或同步，再恢复备份。');
    const { db, plan } = await owner.validateBackupText(await owner.readBackupFileText(file), file.name);
    if (plan.schemaRisk) throw new Error('备份来自较新版本，当前版本不能恢复。');
    if (mode === 'replace' && !plan.canReplace) {
        throw new Error('覆盖需要完整的训练助手备份。不完整的备份可尝试合并。');
    }
    await d.flush();
    if (d._dbWriteBlocked || busy(host)) throw new Error('本机数据正在变更，请稍后重试。');
    const source = d.db;
    const stamp = Number(source.lastModified || 0);
    d._dbWriteBlocked = true;
    clearTimeout(host.sync?.__pushTimer);
    let committed = false;
    try {
        const fence = await captureLocalRestoreFence(store, d.DB_KEY, d.CFG_KEY);
        if (Number(fence.metadata?.lastModified || 0) !== stamp || d.db !== source) {
            throw new Error('本机数据已在另一页修改。请关闭其他标签页并刷新后再试。');
        }
        const local = structuredClone(source);
        // Cold Coach messages are not all in the active memory window.
        if (fence.history.length) local.history = fence.history;
        if (fence.advice.length) local.health.aiAdviceChat = fence.advice;
        const snapshot = buildLocalRestoreSnapshot(local, db, mode);
        snapshot.lastModified = Math.max(Date.now(), stamp + 1);
        const syncMeta = local.syncMeta || {};
        snapshot.syncMeta = {
            heldQueue: [...(syncMeta.heldQueue || []), ...(syncMeta.pendingQueue || [])],
            pendingQueue: [],
            ...(syncMeta.conflictLog ? { conflictLog: syncMeta.conflictLog } : {})
        };
        const cfg = { ...structuredClone(d.cfg || {}), mode: 'none' };
        const prior = await owner.buildArchive({ restoreSnapshot: local });
        await owner.snapshotToRing(prior.blob, prior.filename, 'pre-import');
        if (d.db !== source || Number(source.lastModified || 0) !== stamp || busy(host)) {
            throw new Error('确认后本机数据发生了变化，未恢复。请重新检查。');
        }
        const result = await publishLocalRestore(store, { dbKey: d.DB_KEY, cfgKey: d.CFG_KEY, snapshot, cfg, fence });
        if (!result.ok) throw new Error('未能安全启用恢复数据。原数据未更改，请重新检验后再试。');
        committed = true;
        // Stay read-only until reload; the current page still owns the old data generation.
        try { host.localStorage.setItem(changeKey, result.databaseName); } catch {}
        return { ok: true, mode };
    } finally {
        if (!committed) d._dbWriteBlocked = false;
    }
}
