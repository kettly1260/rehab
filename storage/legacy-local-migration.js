// @ts-nocheck
// Migration payload, loaded only when this device still has a legacy store.
(function () {
    function collectFields(value, prefix, set) {
        if (value == null) return;
        if (Array.isArray(value)) {
            const arrayPath = prefix ? prefix + '[]' : '[]';
            set.add(arrayPath);
            for (let i = 0; i < value.length; i++) collectFields(value[i], arrayPath, set);
            return;
        }
        if (Object.prototype.toString.call(value) !== '[object Object]') return;
        const keys = Object.keys(value).sort();
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i];
            const path = prefix ? prefix + '.' + key : key;
            set.add(path);
            collectFields(value[key], path, set);
        }
    }

    function diffFieldSet(source, target) {
        const sourceSet = new Set();
        const targetSet = new Set();
        collectFields(source, '', sourceSet);
        collectFields(target, '', targetSet);
        const missing = [];
        const extra = [];
        sourceSet.forEach(function (item) { if (!targetSet.has(item)) missing.push(item); });
        targetSet.forEach(function (item) { if (!sourceSet.has(item)) extra.push(item); });
        return { missing: missing.sort(), extra: extra.sort() };
    }

    window.migrateLegacyLocalRecords = async function (options, localAdapter, helpers) {
        const { dbKey, cfgKey, storageVersionKey, migrationFailedKey } = options;
        const targetVersion = Number(options.targetVersion || 2);
        const { safeSet, largeKeys, stripInternalStorageFields, splitLargeCollections, hydrateLargeCollections,
            readBackupState, hasBackupAuthority } = helpers;
        // Another tab can migrate or seal storage while the script loads.
        if (Number(localStorage.getItem(storageVersionKey) || 0) >= targetVersion ||
            hasBackupAuthority(await readBackupState(dbKey))) return { ok: true, reason: '' };
        const sourceDbRaw = localStorage.getItem(dbKey);
        const sourceDb = stripInternalStorageFields(localAdapter.read(dbKey));
        const sourceCfg = localAdapter.read(cfgKey);

        try {
            await window.storageIdb.open();
            if (sourceDb != null) {
                const split = splitLargeCollections(sourceDb);
                window.errorBus?.event?.('storage.migration', 'split', {
                    historyCount: split.history.length,
                    adviceCount: split.advice.length,
                    schemaVersion: Number(sourceDb.schemaVersion || 0)
                });
                const keys = largeKeys(dbKey);
                if (sourceDbRaw != null && !localStorage.getItem(dbKey + ':legacy-full')) {
                    safeSet(dbKey + ':legacy-full', sourceDbRaw);
                    safeSet(dbKey + ':legacy-full:createdAt', String(Date.now()));
                }
                await window.storageIdb.set(dbKey, split.meta);
                await window.storageIdb.set(keys.history, split.history);
                await window.storageIdb.set(keys.advice, split.advice);
            }
            if (sourceCfg != null) await window.storageIdb.set(cfgKey, sourceCfg);

            const keys = largeKeys(dbKey);
            const targetDbMeta = await window.storageIdb.get(dbKey);
            const targetDb = targetDbMeta == null ? null : hydrateLargeCollections(targetDbMeta, {
                history: await window.storageIdb.get(keys.history),
                advice: await window.storageIdb.get(keys.advice)
            });
            const targetCfg = await window.storageIdb.get(cfgKey);
            const dbDiff = diffFieldSet(sourceDb, targetDb);
            const cfgDiff = diffFieldSet(sourceCfg, targetCfg);
            const hasDbDiff = dbDiff.missing.length || dbDiff.extra.length;
            const hasCfgDiff = cfgDiff.missing.length || cfgDiff.extra.length;
            if (hasDbDiff || hasCfgDiff) {
                throw new Error(
                    '迁移校验字段不一致'
                    + (hasDbDiff ? ' [db missing:' + dbDiff.missing.length + ', extra:' + dbDiff.extra.length + ']' : '')
                    + (hasCfgDiff ? ' [cfg missing:' + cfgDiff.missing.length + ', extra:' + cfgDiff.extra.length + ']' : '')
                );
            }

            try { safeSet(storageVersionKey, String(targetVersion)); } catch {}
            localStorage.removeItem(migrationFailedKey);
            return { ok: true, reason: '' };
        } catch (e) {
            const reason = e && e.message ? e.message : '未知迁移错误';
            if (Number(localStorage.getItem(storageVersionKey) || 0) < targetVersion) safeSet(migrationFailedKey, reason);
            return { ok: false, reason: reason };
        }
    };
})();
