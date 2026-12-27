// Loaded only after an explicit confirmation in Profile.
import { planLocalBackupAi } from './local-backup-ai.js';
import { buildLocalRestoreSnapshot } from './local-restore-merge.js';
import { captureLocalRestoreFence, publishLocalRestore } from './local-restore-generation.js';

const changeKey = 'rehab:local-restore-generation';
const staleTab = 'RESTORE_STALE_TAB';
const trainingActive = 'RESTORE_TRAINING_ACTIVE';
const syncActive = 'RESTORE_SYNC_ACTIVE';
const restoreMessages = {
    [staleTab]: '本机数据已在另一页更新，请关闭其他标签页并刷新后再试。',
    [trainingActive]: '请先结束进行中的训练，再恢复备份。',
    [syncActive]: '请先结束进行中的同步，再恢复备份。'
};

function restoreError(code) {
    return Object.assign(new Error(restoreMessages[code]), { code });
}

function hasActiveTraining(host) {
    const { workout, cardio, trainingRuntime: runtime, workoutTabLock: lock } = host;
    if (workout?.isPlaying || workout?._isStarting || workout?._isFinishing
        || cardio?.isRunning || cardio?._isStarting || cardio?._isSavingEdit) return true;
    if (lock?.getActiveForeignLock?.()) return true;

    // Persisted contexts and raw run IDs can outlive playback. A runtime-only
    // session counts only while it still owns the matching, unexpired lease.
    const session = runtime?.getSession?.();
    if (!session?.runId || session.finalized || !lock?.hasOwnership?.()) return false;
    const state = lock.getState?.();
    const held = state?.lock;
    const shared = lock.readTabLock?.();
    return Boolean(held?.tabId && shared?.tabId === held.tabId && held.runId === session.runId
        && shared.runId === held.runId && shared.epoch === held.epoch && state.persistedEpoch <= held.epoch
        && lock.isLockExpired?.(shared) === false && !runtime.isFinalized?.(session.runId));
}

function requireRestoreIdle(host, ownsWriteFence = false) {
    if (!ownsWriteFence && host.data?._dbWriteBlocked) throw restoreError(staleTab);
    if (hasActiveTraining(host)) throw restoreError(trainingActive);
    // Both fields are scoped to actual in-flight operations and cleared in sync.js finally blocks.
    if (host.sync?._activeTarget || host.sync?._probePath) throw restoreError(syncActive);
}

/** @param {any} host A production window or an isolated test adapter. */
export async function applyLocalBackup(owner, file, mode, host = window) {
    const d = host.data;
    const store = host.storageIdb;
    if (!['merge', 'replace'].includes(mode) || !file) throw new Error('未确认恢复方式或备份来源。');
    if (d?._readyState !== 'ready' || d._storageMode !== 'idb' || !store?.open) {
        throw new Error('本机数据库尚未就绪，请重新打开应用后重试。原数据未更改。');
    }
    requireRestoreIdle(host);
    // Profile can be the first route: enforce the same foreign lease check
    // without mounting Workout or pulling its whole dependency graph.
    if (!host.workoutTabLock && typeof host.loadAppScript === 'function') {
        try { await host.loadAppScript('workout-tab-lock'); }
        catch { throw new Error('未能核实训练状态，请重新打开应用后重试。'); }
        if (!host.workoutTabLock?.getActiveForeignLock) throw new Error('未能核实训练状态，请重新打开应用后重试。');
        requireRestoreIdle(host);
    }
    const { db, plan } = await owner.validateBackupText(await owner.readBackupFileText(file), file.name);
    if (plan.schemaRisk) throw new Error('备份来自较新版本，当前版本不能恢复。');
    if (mode === 'replace' && !plan.canReplace) {
        throw new Error('覆盖需要完整的训练助手备份。不完整的备份可尝试合并。');
    }
    await d.flush();
    requireRestoreIdle(host);
    const source = d.db;
    const stamp = Number(source.lastModified || 0);
    d._dbWriteBlocked = true;
    clearTimeout(host.sync?.__pushTimer);
    let committed = false;
    try {
        const fence = await captureLocalRestoreFence(store, d.DB_KEY, d.CFG_KEY);
        if (Number(fence.metadata?.lastModified || 0) !== stamp || d.db !== source) {
            throw restoreError(staleTab);
        }
        const local = structuredClone(source);
        // Cold Coach messages are not all in the active memory window.
        if (fence.history.length) local.history = fence.history;
        if (fence.advice.length) local.health.aiAdviceChat = fence.advice;
        const snapshot = buildLocalRestoreSnapshot(local, db, mode);
        const stagedAi = planLocalBackupAi(local, fence.backupAi, db);
        snapshot.lastModified = Math.max(Date.now(), stamp + 1);
        const syncMeta = local.syncMeta || {};
        const appendArchive=syncMeta.appendReceipt||syncMeta.appendScopeArchive
            ? (await import('./s3-append-scope-pure.js')).parkAppendScope(syncMeta):null;
        snapshot.syncMeta = {
            ...(appendArchive?{appendScopeArchive:appendArchive}:{}),
            ...(syncMeta.appendCredentialQuarantine?{appendCredentialQuarantine:syncMeta.appendCredentialQuarantine}:{}),
            heldQueue: [...(syncMeta.heldQueue || []), ...(syncMeta.pendingQueue || [])],
            pendingQueue: [],
            ...(syncMeta.conflictLog ? { conflictLog: syncMeta.conflictLog } : {})
        };
        const cfg = { ...structuredClone(d.cfg || {}), mode: 'none' };
        const prior = await owner.buildArchive({ restoreSnapshot: local, localBackupAi: fence.backupAi });
        await owner.snapshotToRing(prior.blob, prior.filename, 'pre-import');
        if (d.db !== source || Number(source.lastModified || 0) !== stamp) {
            throw new Error('确认后本机数据发生了变化，未恢复。请重新检查。');
        }
        requireRestoreIdle(host, true);
        const result = await publishLocalRestore(store, { dbKey: d.DB_KEY, cfgKey: d.CFG_KEY, snapshot, cfg, fence, backupAi: stagedAi.pending });
        if (!result.ok) throw new Error('未能安全启用恢复数据。原数据未更改，请重新检验后再试。');
        committed = true;
        // Stay read-only until reload; the current page still owns the old data generation.
        try { host.localStorage.setItem(changeKey, result.databaseName); } catch {}
        return { ok: true, mode, aiBackupStatus: stagedAi.status };
    } finally {
        if (!committed) d._dbWriteBlocked = false;
    }
}
