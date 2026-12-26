const invalid = () => new Error('本机完整数据库尚未核对，无法同步或生成完整备份。');

// Local-only archives retain their existing compatibility behavior, but cloud
// staged writes are deliberately unsupported. Two samples detect obvious
// localStorage changes; this is not an atomic cross-tab multi-key guarantee.
export function readLocalTrustedSnapshot(ls, options, key, cfgKey = '') {
    const migrated = () => Number(ls.getItem(options.storageVersionKey || 'storageVersion') || 0) >= Number(options.targetVersion || 4)
        || !!ls.getItem('rehab:local-restore-generation');
    if (migrated() || key !== options.dbKey) throw invalid();
    const first = ls.getItem(key), cfg = cfgKey ? ls.getItem(cfgKey) : null;
    if (!first || migrated() || first !== ls.getItem(key) || (cfgKey && cfg !== ls.getItem(cfgKey))) throw invalid();
    const snapshot = JSON.parse(first);
    if (!Array.isArray(snapshot.history) || !Array.isArray(snapshot.health?.aiAdviceChat)) throw invalid();
    return { snapshot, revision: { localOnly: true, stamp: null, lastModified: Number(snapshot.lastModified || 0) }, ...(cfgKey ? { cfg: cfg ? JSON.parse(cfg) : null } : {}) };
}

// Sync/backup alone installs the facade; ordinary route/first paint pays no
// import or serialization cost, and a migrated adapter can be re-prepared.
export function prepareSyncStorage(data) {
    const adapter = data._storage;
    if (!adapter?.staged || adapter.blocked || data._dbWriteBlocked) throw invalid();
    adapter.readTrustedSnapshot = async (key, cfgKey = '', includeBackupAi = false) => {
        const snapshot = await adapter.staged('read', key, adapter.mode === 'idb' ? { cfgKey, includeBackupAi } : cfgKey);
        if (snapshot.revision.localOnly && (data._storage !== adapter || JSON.stringify(snapshot.snapshot) !== JSON.stringify(data.db))) throw invalid();
        return snapshot.revision.localOnly && includeBackupAi ? { ...snapshot, localBackupAi: null } : snapshot;
    };
    if (adapter.snapshotCas && adapter.mode === 'idb') {
        adapter.assertTrustedRevision = (key, revision) => adapter.staged('assert', key, revision);
        adapter.commitStagedSnapshot = (key, options) => adapter.staged('commit', key, options);
    }
    data.captureSyncFence = () => {
        if (data._readyState !== 'ready' || data._storage !== adapter || adapter.blocked || data._dbWriteBlocked || data._dbDirty || data._persisting || data._adviceSending) throw invalid();
        return { live: data.db, serialized: JSON.stringify(data.db), cfg: JSON.stringify(data.cfg) };
    };
    data.isSyncFenceCurrent = fence => data._readyState === 'ready' && data._storage === adapter && !adapter.blocked && !data._dbWriteBlocked &&
        !data._dbDirty && !data._persisting && !data._adviceSending && data.db === fence?.live &&
        JSON.stringify(data.db) === fence.serialized && JSON.stringify(data.cfg) === fence.cfg;
    return adapter;
}
