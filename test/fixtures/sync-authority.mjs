// VM-only authority contract. Native transaction and fault tests are separate.
export function bindSyncAuthority(data, options = {}) {
    let revision = 0;
    const adapter = {
        snapshotCas: true,
        async readTrustedSnapshot(_key, cfgKey = '', _includeBackupAi = false) {
            return { snapshot: structuredClone(data.db), revision, ...(cfgKey ? { cfg: structuredClone(data.cfg ?? null) } : {}) };
        },
        async assertTrustedRevision(_key, expected) {
            if (expected !== revision) throw new Error('stale fixture revision');
        },
        async commitStagedSnapshot(_key, { expectedLive, expectedRevision, next, stillCurrent, reconcile, cfgKey, expectedCfg, nextCfg }) {
            if (expectedLive !== data.db || expectedRevision !== revision || !stillCurrent()) {
                throw new Error('stale fixture revision');
            }
            if (cfgKey && JSON.stringify(expectedCfg) !== JSON.stringify(data.cfg ?? null)) throw new Error('stale fixture config');
            options.onCommit?.(next, nextCfg);
            revision++;
            const reconciled = reconcile(structuredClone(next), cfgKey ? structuredClone(nextCfg) : undefined) === true;
            return { reconciled, revision };
        }
    };
    Object.assign(data, {
        DB_KEY: 'fixture', CFG_KEY: 'fixture-config',
        resolveStorageAdapter: () => adapter,
        captureSyncFence: () => ({ live: data.db, serialized: JSON.stringify(data.db), cfg: JSON.stringify(data.cfg) }),
        isSyncFenceCurrent: fence => data.db === fence.live && JSON.stringify(data.db) === fence.serialized && JSON.stringify(data.cfg) === fence.cfg
    });
    return adapter;
}
