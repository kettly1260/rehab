// @ts-nocheck
// One-time localStorage -> native migration. A per-attempt intent marker
// survives marker-write failure/crash and prevents stale local writes.
(function () {
    window.migrateLegacyLocalRecords = async function (options, localAdapter, helpers) {
        const { dbKey, cfgKey, storageVersionKey, migrationFailedKey } = options;
        const targetVersion = Number(options.targetVersion || 2);
        const { safeSet, stripInternalStorageFields, splitLargeCollections, readBackupState, hasBackupAuthority } = helpers;
        if (Number(localStorage.getItem(storageVersionKey) || 0) >= targetVersion) return { ok: true, reason: '' };
        const existing = await readBackupState(dbKey);
        if (hasBackupAuthority(existing)) return { ok: true, reason: '' };
        // Recovery after the native commit but before final local marker. Do
        // not parse/replay the potentially stale legacy source again.
        if (existing.revision != null) {
            if (!existing.value || !safeSet(storageVersionKey, String(targetVersion))) return { ok: false, authority: true, reason: '本机迁移版本标记未保存，请刷新核对' };
            return { ok: true, authority: true, reason: '' };
        }
        let slot = '', authority = false, committed;
        try {
            const sourceRaw = localStorage.getItem(dbKey), cfgRaw = localStorage.getItem(cfgKey);
            const sourceDb = stripInternalStorageFields(localAdapter.read(dbKey)), sourceCfg = localAdapter.read(cfgKey);
            let legacyRaw = localStorage.getItem(dbKey + ':legacy-full');
            const verify = () => localStorage.getItem(dbKey) === sourceRaw && localStorage.getItem(cfgKey) === cfgRaw && localStorage.getItem(dbKey + ':legacy-full') === legacyRaw &&
                (!options.verifyLocalSource || options.verifyLocalSource(sourceRaw));
            if (!verify()) throw Object.assign(new Error('本机迁移源已变化，未覆盖'), { noCommit: true });
            slot = storageVersionKey + ':migration-pending:' + Date.now() + '-' + Math.random().toString(36).slice(2);
            if (!safeSet(slot, '1')) { slot = ''; throw Object.assign(new Error('本机迁移预标记未保存，原始本地数据已保留'), { noCommit: true }); }
            if (sourceRaw != null && !localStorage.getItem(dbKey + ':legacy-full')) {
                if (safeSet(dbKey + ':legacy-full', sourceRaw)) safeSet(dbKey + ':legacy-full:createdAt', String(Date.now()));
            }
            legacyRaw = localStorage.getItem(dbKey + ':legacy-full');
            const split = sourceDb == null ? null : splitLargeCollections(sourceDb);
            const payload = { key: dbKey, cfgKey, split, cfg: sourceCfg, verifySource: verify, rawBackup: sourceRaw != null && legacyRaw !== sourceRaw ? sourceRaw : null };
            committed = window.storageIdb.commitLegacyMigration ? await window.storageIdb.commitLegacyMigration(payload)
                : await (await import('./legacy-migration-native.js')).commitLegacyMigration(window.storageIdb, payload);
            authority = committed.authority;
            if (committed.unverified) throw new Error('本机迁移已提交但读回核对失败，请刷新核对。');
            if (!safeSet(storageVersionKey, String(targetVersion))) throw new Error('本机迁移版本标记未保存，原始本地数据已保留');
            try { localStorage.removeItem(slot); localStorage.removeItem(migrationFailedKey); } catch {}
            return { ok: true, reason: '', authority, proof: committed.own ? committed.proof : undefined };
        } catch (e) {
            if (!authority && e?.noCommit && slot) {
                const blocked = storageVersionKey + ':migration-pending:blocked';
                const safeToRemove = !e.unknownAuthority || (safeSet(blocked, '1') && localStorage.getItem(blocked) === '1');
                if (safeToRemove) try { localStorage.removeItem(slot); } catch {}
            }
            const reason = e?.message || '未知迁移错误';
            if (Number(localStorage.getItem(storageVersionKey) || 0) < targetVersion) safeSet(migrationFailedKey, reason);
            return { ok: false, reason, authority, proof: committed?.own ? committed.proof : undefined };
        }
    };
})();
