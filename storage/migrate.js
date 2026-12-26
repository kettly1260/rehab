// @ts-nocheck
(function () {
    async function migrateAdviceToVersioned(db) {
        const health = db?.health, rows = health?.aiAdviceChat;
        // Equivalent to the original map's unchanged-row branch. Preserve the
        // shallow array copy and schema normalization even for old schema IDs.
        if (Array.isArray(rows) && typeof db === 'object' && typeof health === 'object'
            && rows.every(row => !row || typeof row !== 'object' || Array.isArray(row.versions))) {
            health.aiAdviceChat = rows.slice();
            db.schemaVersion = Math.max(Number(db.schemaVersion || 0), 3);
            return db;
        }
        return (await import('./legacy-advice-version.js')).migrateAdviceToVersioned(db);
    }
    function safeParse(raw, keyName) {
        if (!raw) return null;
        try {
            return JSON.parse(raw);
        } catch (e) {
            throw new Error(keyName + ' JSON 解析失败');
        }
    }

    function stripInternalStorageFields(value) {
        if (!value || Object.prototype.toString.call(value) !== '[object Object]') return value;
        const next = JSON.parse(JSON.stringify(value));
        delete next.largeCollections;
        return next;
    }

    function safeSet(key, serialized) {
        try {
            localStorage.setItem(key, serialized);
            return true;
        } catch (error) {
            window.errorBus?.event?.('storage.migrate', 'local-copy:unavailable', {
                key, reason: error?.name || 'Error'
            });
            return false;
        }
    }

    function readLocalSnapshot(key) {
        try {
            return safeParse(localStorage.getItem(key), key);
        } catch (_) {
            return null;
        }
    }

    function readLegacyFullSnapshot(dbKey) {
        return dbKey ? readLocalSnapshot(dbKey + ':legacy-full') : null;
    }

    function recoverLocalDbSnapshot(dbKey, localSnapshot) {
        const legacyFull = readLegacyFullSnapshot(dbKey);
        if (!localSnapshot && legacyFull) return legacyFull;
        if (!localSnapshot) return null;
        return recoverLargeCollections(localSnapshot, {
            legacyHistory: legacyFull?.history,
            legacyAdvice: legacyFull?.health?.aiAdviceChat
        });
    }

    function knownMigrationAuthority({ storageVersionKey = 'storageVersion', targetVersion = 4 } = {}) {
        if (+localStorage.getItem(storageVersionKey) >= +targetVersion || localStorage.getItem('rehab:local-restore-generation')) return true;
        const prefix = storageVersionKey + ':migration-pending:';
        for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith(prefix)) return true;
        return false;
    }

    function createLocalAdapter(options = {}) {
        const dbKey = options?.dbKey || '', failures = new Map();
        let localProof;
        const write = (key, value, sync) => {
            if (dbKey && knownMigrationAuthority(options)) {
                if (sync) return false;
                throw new Error('存储已迁移，草稿仍在，请刷新核对');
            }
            const json = JSON.stringify(value), failed = failures.get(key);
            failures.delete(key);
            if (!sync && failed?.json === json) throw failed.error;
            try { localStorage.setItem(key, json); if (key === dbKey) localProof = json; return true; }
            catch (error) { if (sync) failures.set(key, { json, error }); throw error; }
        };
        return {
            mode: 'localStorage',
            get localProof() { return localProof; },
            read(key) {
                const raw = localStorage.getItem(key);
                if (key === dbKey && localProof === undefined) localProof = raw;
                const value = safeParse(raw, key);
                return dbKey && key === dbKey ? recoverLocalDbSnapshot(dbKey, value) : value;
            },
            staged(_op, key, cfgKey) { return import('./staged-snapshot.js').then(m => m.readLocalTrustedSnapshot(localStorage, options, key, cfgKey)); },
            async write(key, value) { return write(key, value, false); },
            flushSync(key, value) { return write(key, value, true); },
            remove(key) { localStorage.removeItem(key); }
        };
    }

    function projectLargeMetadata(db) {
        const source = db && typeof db === 'object' ? db : {};
        const health = source.health && typeof source.health === 'object' ? source.health : {};
        const meta = { ...source, history: [], health: { ...health, aiAdviceChat: [] } };
        delete meta.largeCollections;
        return meta;
    }

    function splitLargeCollections(db) {
        const source = db && typeof db === 'object' ? db : {};
        const history = Array.isArray(source.history) ? source.history : [];
        const advice = Array.isArray(source.health?.aiAdviceChat) ? source.health.aiAdviceChat : [];
        return {
            meta: JSON.parse(JSON.stringify(projectLargeMetadata(source))),
            history: JSON.parse(JSON.stringify(history)),
            advice: JSON.parse(JSON.stringify(advice))
        };
    }

    function hydrateLargeCollections(meta, large) {
        const next = stripInternalStorageFields(meta) || {};
        next.health = next.health && typeof next.health === 'object' ? next.health : {};
        next.history = Array.isArray(large?.history) ? large.history : (Array.isArray(next.history) ? next.history : []);
        next.health.aiAdviceChat = Array.isArray(large?.advice) ? large.advice : (Array.isArray(next.health.aiAdviceChat) ? next.health.aiAdviceChat : []);
        return next;
    }

    function pickLargestCollection() {
        return Array.from(arguments)
            .filter(Array.isArray)
            .reduce(function (best, item) { return item.length > best.length ? item : best; }, []);
    }

    function recoverLargeCollections(meta, sources) {
        sources = sources || {};
        return hydrateLargeCollections(meta, {
            history: pickLargestCollection(
                meta?.history,
                sources.idbHistory,
                sources.localHistory,
                sources.legacyHistory,
                sources.idbMetaHistory
            ),
            advice: pickLargestCollection(
                meta?.health?.aiAdviceChat,
                sources.idbAdvice,
                sources.localAdvice,
                sources.legacyAdvice,
                sources.idbMetaAdvice
            )
        });
    }

    function largeKeys(dbKey) {
        return { history: dbKey + ':history', advice: dbKey + ':advice' };
    }

    function hasBackupAuthority(state) {
        return state.marker != null || state.value?.__backupRecoveryRevision !== undefined;
    }

    function readBackupState(key) { return window.storageIdb.getBackupState(key); }

    function createIdbAdapter(options) {
        const dbKey = options?.dbKey;
        const keys = dbKey ? largeKeys(dbKey) : null;
        let openedRecovered = false;
        const restored = () => window.storageIdb.isLocalRestoreGeneration === true;
        let adapter, restoredAdapter, revisions;
        const generation = 'rehab_pro_storage';
        const revisionManager = async () => revisions ||= (await import('./working-revision.js')).createWorkingRevision(dbKey, window, localStorage, safeSet);
        const isolated = () => adapter ||= import('./local-restore-adapter.js')
            .then(m => restoredAdapter = m.createRestoredAdapter(dbKey, splitLargeCollections, hydrateLargeCollections));

        function isNewerSnapshot(localValue, idbValue) {
            if (!localValue || Object.prototype.toString.call(localValue) !== '[object Object]') return false;
            if (!idbValue || Object.prototype.toString.call(idbValue) !== '[object Object]') return true;
            return Number(localValue.lastModified || 0) > Number(idbValue.lastModified || 0);
        }

        async function readHybrid(collection, legacyKey, authoritative, discardLegacy) {
            const rows = await collection?.getAll();
            if (Array.isArray(rows) && (authoritative || rows.length)) return rows;
            const fallback = await window.storageIdb.get(legacyKey);
            if (!Array.isArray(fallback) || !fallback.length) return null;
            if (collection) try {
                if (!(await collection.count())) {
                    await collection.putMany(fallback);
                    if (discardLegacy) await window.storageIdb.remove(legacyKey);
                }
            } catch (_) {}
            return fallback;
        }

        const writeSnapshot = (key, split, replaceAdvice, mirror) => revisions.commit(split.meta, generation,
            options => window.storageIdb.writeWorkingSnapshot(key, split, { ...options, replaceAdvice, mirror }), !mirror);
        const staged = async (operation, key, arg) => {
            if (key !== dbKey) throw new Error('本机记录键无效');
            const manager = restored() ? (await isolated()).workingRevision : await revisionManager();
            return (await import('./staged-snapshot.js')).trustedOperation(manager, window.storageIdb, splitLargeCollections, hydrateLargeCollections, window, operation, key, arg);
        };

        return {
            mode: 'idb',
            snapshotCas: true,
            get goalCas() { return !openedRecovered && !restored() && !!revisions?.stamped; },
            staged,
            get blocked() { return !!(revisions?.blocked || restoredAdapter?.blocked); },
            async read(key, { nativeOnly = false } = {}) {
                const state = key === dbKey ? await readBackupState(key) : { value: await window.storageIdb.get(key) };
                if (restored()) return (await isolated()).read(key);
                if (key === dbKey && hasBackupAuthority(state)) {
                    openedRecovered = true;
                    const { readBackupRecovery } = await import('./backup-recovery.js');
                    const result = await readBackupRecovery(await window.storageIdb.open(), key);
                    if (!result.revision || !result.snapshot) throw new Error('无法核对恢复快照');
                    return result.snapshot;
                }
                if (key === dbKey && openedRecovered) throw new Error('恢复标记已变更，请重新核对');
                // Ordinary IDB cold boots hydrate split stores; sealed recovery is separate.
                if (key === dbKey && (!window.storageCollections || !window.adviceCollections) && window.loadAppScript) {
                    await Promise.all(['storage/idb-collections', 'storage/idb-advice-collections'].map(name => window.loadAppScript(name)));
                }
                const idbValue = state.value;
                const manager = key === dbKey ? await revisionManager() : null;
                if (manager) manager.setTrusted(state.revision, idbValue);
                const candidate = nativeOnly ? false : await manager?.candidates(generation,idbValue);
                if (candidate===true) return this.read(key,{nativeOnly:true});
                const pending = candidate?.kind === 'full' ? candidate.meta : candidate;
                const authoritative = state.revision != null || nativeOnly;
                const localSnapshot = pending ?? (authoritative ? null : readLocalSnapshot(key));
                if (key === dbKey && idbValue) {
                    const storeOrKvHistory = await readHybrid(window.storageCollections, keys.history, authoritative, false);
                    const idbHistory = storeOrKvHistory || await window.storageIdb.get(keys.history);
                    const storeOrKvAdvice = await readHybrid(window.adviceCollections, keys.advice, authoritative, true);
                    const idbAdvice = storeOrKvAdvice || await window.storageIdb.get(keys.advice);
                    manager.verifyRead(await readBackupState(key));
                    const legacyFull = readLegacyFullSnapshot(dbKey);
                    const hydrated = authoritative ? hydrateLargeCollections(idbValue, { history: idbHistory, advice: idbAdvice }) : recoverLargeCollections(idbValue, {
                        idbHistory,
                        idbAdvice,
                        localHistory: localSnapshot?.history,
                        localAdvice: localSnapshot?.health?.aiAdviceChat,
                        legacyHistory: legacyFull?.history,
                        legacyAdvice: legacyFull?.health?.aiAdviceChat,
                        idbMetaHistory: idbValue.history,
                        idbMetaAdvice: idbValue.health?.aiAdviceChat
                    });
                    if (!manager.blocked && isNewerSnapshot(localSnapshot, hydrated)) {
                        const recoveredLocal = authoritative ? hydrateLargeCollections(localSnapshot, { history: idbHistory, advice: idbAdvice }) : recoverLargeCollections(localSnapshot, {
                            idbHistory,
                            idbAdvice,
                            legacyHistory: legacyFull?.history,
                            legacyAdvice: legacyFull?.health?.aiAdviceChat,
                            idbMetaHistory: idbValue.history,
                            idbMetaAdvice: idbValue.health?.aiAdviceChat
                        });
                        const split = splitLargeCollections(recoveredLocal);
                        await writeSnapshot(key, split, true, localSnapshot);
                        return recoveredLocal;
                    }
                    return hydrated;
                }
                if (!nativeOnly && key === dbKey && !idbValue && !localSnapshot) {
                    const legacyFull = readLegacyFullSnapshot(dbKey);
                    if (legacyFull) {
                        const split = splitLargeCollections(legacyFull);
                        await writeSnapshot(key, split, true, legacyFull);
                        return legacyFull;
                    }
                }
                if (!manager?.blocked && isNewerSnapshot(localSnapshot, idbValue)) {
                    const legacyFull = readLegacyFullSnapshot(dbKey);
                    const value = key === dbKey
                        ? recoverLargeCollections(localSnapshot, {
                            legacyHistory: legacyFull?.history,
                            legacyAdvice: legacyFull?.health?.aiAdviceChat
                        })
                        : localSnapshot;
                    if (key === dbKey) {
                        const split = splitLargeCollections(value);
                        await writeSnapshot(key, split, true, localSnapshot);
                    } else {
                        await window.storageIdb.set(key, value);
                    }
                    return value;
                }
                return idbValue;
            },
            async prepareGoalMirror() { return (await import('./goal-emergency-journal.js')).prepareGoalMirror(this,revisions,dbKey,generation); },
            writeGoal(key, value, command) {
                const meta = JSON.parse(JSON.stringify(projectLargeMetadata(value))), intent = JSON.parse(JSON.stringify(command));
                return revisions.serialize(() => import('./goal-kv-write.js').then(m =>
                    m.commitGoal(revisions, this, key, dbKey, value, meta, intent, generation, window)));
            },
            async write(key, value) {
                if (restored()) return (await isolated()).write(key, value);
                if (key === dbKey) {
                    await revisionManager();
                    return revisions.serialize(() => {
                        if (window.data?._storage === this && window.data.db !== value) throw new Error('本机工作数据已切换');
                        return writeSnapshot(key, splitLargeCollections(value));
                    });
                }
                if (revisions?.blocked) revisions.expected();
                safeSet(key, JSON.stringify(value));
                return window.storageIdb.set(key, value);
            },
            flushSync(key, value) {
                if (revisions?.blocked) return;
                if (key === dbKey) {
                    if (openedRecovered || restored()) return;
                    return revisions?.writePending(projectLargeMetadata(value), generation) || false;
                }
                if (restored()) return;
                return safeSet(key, JSON.stringify(value));
            },
            async commitRows(key, ...args) {
                if (key !== dbKey) throw new Error('本机记录键无效');
                if (restored()) return (await isolated()).commitRows(key, ...args);
                return (await import('./working-row-commit.js')).commitAdapterRows(await revisionManager(), window.storageIdb, key, ...args);
            },
            async remove(key) {
                if (key === dbKey) throw new Error('请通过本机恢复替换数据');
                return window.storageIdb.remove(key);
            }
        };
    }

    const storageMigrate = {
        migrateAdviceToVersioned: migrateAdviceToVersioned,
        createLocalAdapter: createLocalAdapter,
        createIdbAdapter: createIdbAdapter,

        async createAdapter(options = {}) {
            const localAdapter = createLocalAdapter(options);
            const targetVersion = Number(options?.targetVersion || 2);
            const refuseFallback = () => {
                if (knownMigrationAuthority(options)) throw Object.assign(new Error('本机数据库暂不可用，兼容快照可能不完整。'), { code: 'AUTHORITATIVE_IDB_UNAVAILABLE' });
            };
            const hasIdb = typeof indexedDB !== 'undefined' && window.storageIdb;
            if (!hasIdb) {
                refuseFallback();
                window.errorBus?.event?.('storage.migration', 'idb:unavailable');
                return {
                    adapter: localAdapter,
                    mode: 'localStorage',
                    migration: { ok: false, reason: 'IndexedDB 不可用，继续使用 localStorage' }
                };
            }

            if (options?.deferMigration && !knownMigrationAuthority(options)) {
                window.errorBus?.event?.('storage.migration', 'deferred', { currentVersion: Number(localStorage.getItem(options?.storageVersionKey) || 0), targetVersion });
                return {
                    adapter: localAdapter,
                    mode: 'localStorage',
                    migration: { ok: true, deferred: true, reason: '' }
                };
            }

            let migration;
            try {
                window.errorBus?.event?.('storage.migration', 'start', { targetVersion: Number(options.targetVersion || 2) });
                migration = await this.migrateLocalToIdb(options, localAdapter);
                window.errorBus?.event?.('storage.migration', migration.ok ? 'success' : 'failed', {
                    targetVersion: Number(options.targetVersion || 2),
                    reason: migration.reason || ''
                });
            } catch (e) {
                const reason = e && e.message ? e.message : '迁移流程异常';
                window.errorBus?.event?.('storage.migration', 'exception', { targetVersion: Number(options.targetVersion || 2), error: e });
                // Other tabs may have already committed the migration.
                try {
                    if (Number(localStorage.getItem(options.storageVersionKey) || 0) < targetVersion) {
                        localStorage.setItem(options.migrationFailedKey, reason);
                    }
                } catch (_) {}
                migration = { ok: false, reason: reason };
            }
            if (!migration.ok && !migration.authority) {
                // The migration marker can change while another tab is writing.
                refuseFallback();
                return { adapter: localAdapter, mode: 'localStorage', migration: migration };
            }
            return { adapter: createIdbAdapter(options), mode: 'idb', migration: migration };
        },

        async migrateLocalToIdb(options, localAdapter) {
            const dbKey = options.dbKey;
            const cfgKey = options.cfgKey;
            const storageVersionKey = options.storageVersionKey;
            const migrationFailedKey = options.migrationFailedKey;
            const targetVersion = Number(options.targetVersion || 2);
            const currentVersion = Number(localStorage.getItem(storageVersionKey) || 0);

            if (currentVersion >= targetVersion) {
                window.errorBus?.event?.('storage.migration', 'skip', { currentVersion, targetVersion });
                return { ok: true, reason: '' };
            }

            if (hasBackupAuthority(await readBackupState(dbKey)) || window.storageIdb.isLocalRestoreGeneration) return { ok: true, reason: '' };
            if (!window.migrateLegacyLocalRecords) await window.loadAppScript('storage/legacy-local-migration');
            return window.migrateLegacyLocalRecords(options, localAdapter, {
                safeSet, stripInternalStorageFields, splitLargeCollections, readBackupState, hasBackupAuthority
            });
        }
    };

    if (typeof window !== 'undefined') window.storageMigrate = storageMigrate;
})();
