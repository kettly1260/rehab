// @ts-nocheck
(function () {
    let nextIntent = 0;
    const state = data => data._syncIntentState ||= {};
    // Pending merges only occur in chronological order.
    function merge(a, b) {
        if (!b) return a;
        if (a?.target === b.target && a.adapter === b.adapter && a.generation === b.generation) b.immediate ||= a.immediate;
        return b;
    }
    window.dataStore = {
        STORAGE_VERSION_KEY: 'storageVersion',
        STORAGE_TARGET_VERSION: 4,
        MIGRATION_FAILED_KEY: 'migration.failed',
        FLUSH_DEBOUNCE_MS: 300,
        _storage: null,
        _storageMode: 'localStorage',
        _flushHooksBound: false,
        _persistTimer: null,
        _pendingPersistPromise: null,
        _persisting: false,
        _resolvePersist: null,
        _rejectPersist: null,
        _dbDirty: false,
        _storageMigrationScheduled: false,
        // FIND-12: first-paint write barrier until data.init settles.
        _readyState: 'pending',
        _readyPromise: null,
        _resolveReady: null,
        _rejectReady: null,
        _readyWaiters: null,

        createLocalStorageAdapter() {
            const failures = new Map();
            const write = (key, value, sync) => {
                const json = JSON.stringify(value), failed = failures.get(key);
                failures.delete(key);
                if (!sync && failed?.json === json) throw failed.error;
                try { localStorage.setItem(key, json); }
                catch (error) { if (sync) failures.set(key, { json, error }); throw error; }
            };
            return {
                mode: 'localStorage',
                read(key) {
                    const raw = localStorage.getItem(key);
                    return raw ? JSON.parse(raw) : null;
                },
                async write(key, value) { write(key, value, false); },
                flushSync(key, value) { write(key, value, true); },
                remove(key) { localStorage.removeItem(key); }
            };
        },

        resolveStorageAdapter() {
            return this._storage ||= this.createLocalStorageAdapter();
        },

        _bootPerf(label) {
            if (typeof performance === 'undefined' || typeof performance.mark !== 'function') {
                return () => {};
            }
            const safeLabel = String(label || 'step');
            const start = `boot:data-init:${safeLabel}:start`;
            const end = `boot:data-init:${safeLabel}:end`;
            try {
                performance.mark(start);
            } catch (_) {
                return () => {};
            }
            return () => {
                try {
                    performance.mark(end);
                    performance.measure(`boot:data-init:${safeLabel}`, start, end);
                    performance.clearMarks(start);
                    performance.clearMarks(end);
                } catch (_) {}
            };
        },

        _storageMigrationOptions() {
            return {
                dbKey: this.DB_KEY,
                cfgKey: this.CFG_KEY,
                storageVersionKey: this.STORAGE_VERSION_KEY,
                migrationFailedKey: this.MIGRATION_FAILED_KEY,
                targetVersion: this.STORAGE_TARGET_VERSION
            };
        },

        scheduleDeferredStorageMigration(options) {
            if (this._storageMigrationScheduled || !window.storageMigrate?.migrateLocalToIdb) return;
            this._storageMigrationScheduled = true;
            setTimeout(() => {
                const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 0));
                idle(() => {
                    this.runDeferredStoreTask('runStorageMigration', options).catch((error) => {
                        window.errorBus?.event?.('storage.migration', 'exception:deferred', { error });
                    });
                }, { timeout: 5000 });
            }, 3000);
        },

        async runDeferredStoreTask(method, ...args) {
            if (!window.dataStoreDeferred?.[method]) {
                if (typeof window.loadAppScript !== 'function') throw new Error('延迟存储加载器尚未就绪');
                await window.loadAppScript('data-store-deferred');
            }
            const task = window.dataStoreDeferred?.[method];
            if (typeof task !== 'function') throw new Error(`延迟存储任务未注册: ${method}`);
            return task.apply(this, args);
        },

        _ensureReadyDeferred() {
            return this._readyPromise ||= new Promise((res, rej) => {
                this._resolveReady = res;
                this._rejectReady = rej;
            });
        },

        async ensureDataReady() {
            if (this._readyState === 'ready') return true;
            this._ensureReadyDeferred();
            try {
                await this._readyPromise;
                return this._readyState === 'ready';
            } catch {
                return false;
            }
        },

        /**
         * FIND-12 unified write/action gate for first-paint handlers.
         * Queues a single-flight action until init is ready; cancels on failure / route change.
         * @param {Function} action
         * @param {{ busyKey?: string, busyLabel?: string, routeAtClick?: string, navigationGeneration?: number, requireRoute?: boolean }} [options]
         */
        async whenReady(action, options = {}) {
            if (typeof action !== 'function') return undefined;
            const busyKey = options.busyKey || 'whenReady';
            const routeAtClick = options.routeAtClick
                || this._activePageId
                || document.querySelector?.('.page.active')?.id
                || '';
            const navAtClick = options.navigationGeneration
                ?? (Number.isFinite(window.ui?._navigationToken) ? window.ui._navigationToken : 0);

            if (this._readyState === 'ready') {
                return action.call(this);
            }
            if (this._readyState === 'failed') {
                window.toast?.show?.('数据初始化失败，请刷新页面后重试。已阻止写入，避免覆盖已有数据。', 'error');
                return undefined;
            }

            // Single-flight queue per busyKey so rapid double-clicks share one run.
            this._readyWaiters ||= Object.create(null);
            if (this._readyWaiters[busyKey]) {
                return this._readyWaiters[busyKey];
            }

            if (this.beginActionBusy) {
                this.beginActionBusy(busyKey, options.busyLabel || '数据加载中');
            }

            const run = (async () => {
                try {
                    if (!await this.ensureDataReady()) {
                        window.toast?.show?.('数据初始化失败，请刷新页面后重试。已阻止写入，避免覆盖已有数据。', 'error');
                        return undefined;
                    }
                    if (!window.dataReadyWaiter) await window.loadAppScript('storage/ready-waiter');
                    return await window.dataReadyWaiter.call(this, action, options, routeAtClick, navAtClick);
                } finally {
                    if (this._readyWaiters && this._readyWaiters[busyKey] === run) {
                        delete this._readyWaiters[busyKey];
                    }
                    this.endActionBusy?.(busyKey);
                }
            })();

            this._readyWaiters[busyKey] = run;
            return run;
        },

        markDataReady() {
            if (this._readyState === 'ready') return;
            this._readyState = 'ready';
            this._ensureReadyDeferred();
            this._resolveReady?.(true);
        },

        markDataFailed(error) {
            if (this._readyState === 'ready') return;
            this._readyState = 'failed';
            this._ensureReadyDeferred();
            this._rejectReady?.(error || new Error('data.init failed'));
            // Allow ensureDataReady to settle as false instead of throwing forever.
            this._readyPromise = Promise.resolve(false);
        },

        async init() {
            if (this._readyState === 'ready' || this._readyState === 'failed') {
                this._readyPromise = this._resolveReady = this._rejectReady = null;
                this._readyWaiters = Object.create(null);
            }
            this._readyState = 'pending';
            this._readyWaiters ||= Object.create(null);
            this._ensureReadyDeferred();

            const started = Date.now();
            window.errorBus?.event?.('storage', 'init:start');
            let readingAuthoritative = false;
            try {
                let done = this._bootPerf('storage-adapter');
                let migrationResult = null;
                const migrationOptions = this._storageMigrationOptions();
                if (window.storageMigrate && typeof window.storageMigrate.createAdapter === 'function') {
                    migrationResult = await window.storageMigrate.createAdapter({
                        ...migrationOptions,
                        deferMigration: true
                    });
                    this._storage = migrationResult.adapter;
                    this._storageMode = migrationResult.mode;
                    window.errorBus?.event?.('storage', 'adapter:resolved', {
                        mode: migrationResult.mode,
                        migrationOk: !!migrationResult.migration?.ok,
                        migrationReason: migrationResult.migration?.reason || ''
                    });
                    if (migrationResult.migration && !migrationResult.migration.ok && migrationResult.migration.reason) {
                        if (window.toast) toast.show(`本机迁移提示：${migrationResult.migration.reason}`, 'error');
                    }
                } else {
                    if (Number(localStorage.getItem(this.STORAGE_VERSION_KEY) || 0) >= this.STORAGE_TARGET_VERSION
                        || localStorage.getItem('rehab:local-restore-generation')) {
                        throw Object.assign(new Error('本机数据库暂不可用'), { code: 'AUTHORITATIVE_IDB_UNAVAILABLE' });
                    }
                    this._storage = this.createLocalStorageAdapter();
                    this._storageMode = this._storage.mode;
                }
                done();

                done = this._bootPerf('storage-read');
                readingAuthoritative = this._storageMode === 'idb';
                const storage = this.resolveStorageAdapter();
                const localDb = await Promise.resolve(storage.read(this.DB_KEY));
                const localCfg = await Promise.resolve(storage.read(this.CFG_KEY));
                this._bootHadRoot = readingAuthoritative && !!localDb && !storage.blocked;
                readingAuthoritative = false;
                if (storage.blocked) this._dbWriteBlocked = true;
                done();
                const before = JSON.stringify(localDb);
                if (localDb) this.db = localDb;
                else {
                    done = this._bootPerf('legacy-migrate');
                    await this.migrateLegacy();
                    done();
                }
                if (window.storageMigrate?.migrateAdviceToVersioned) {
                    done = this._bootPerf('advice-migrate');
                    this.db = await window.storageMigrate.migrateAdviceToVersioned(this.db);
                    done();
                }
                if (localCfg) this.cfg = localCfg;
                done = this._bootPerf('normalize');
                this.normalizeDb();
                this._bootDirty = before !== JSON.stringify(this.db);
                done();
                done = this._bootPerf('api-init');
                this._initHistoryApi();
                this._initAdviceApi();
                done();
                done = this._bootPerf('advice-active-records');
                this.advice.setActiveRecords(this.activeRecords(this.db.health.aiAdviceChat || []), 'recent');
                done();
                done = this._bootPerf('startup-hooks');
                this.scheduleAdviceColdStart?.();
                if (migrationResult?.migration?.deferred) this.scheduleDeferredStorageMigration(migrationOptions);
                this.bindFlushHooks();
                if (window.sync && typeof sync.initUI === 'function') sync.initUI();
                done();
                done = this._bootPerf('ai-init');
                if (typeof ai !== 'undefined') await ai.init({ saveData: true, renderData: false });
                done();
                done = this._bootPerf('render');
                this.render();
                done();
                done = this._bootPerf('post-render');
                this.restoreActionDraft();
                if (window.cardio) cardio.initUI();
                done();
                window.errorBus?.event?.('storage', 'init:success', {
                    mode: this._storageMode,
                    elapsedMs: Date.now() - started,
                    hasDb: !!localDb,
                    hasCfg: !!localCfg,
                    schemaVersion: Number(this.db?.schemaVersion || 0),
                    counts: this.storageDebugCounts?.()
                });

                this.markDataReady();

                setTimeout(() => {
                    if (window.sync) {
                        sync.processRetryQueue?.().catch(() => {});
                    }
                }, 3000);
            } catch (error) {
                if (readingAuthoritative || error?.code === 'AUTHORITATIVE_IDB_UNAVAILABLE') {
                    // Gate even if the rarely-used recovery UI cannot load offline.
                    const fail = () => { throw error; };
                    this._storage = { blocked: true, read: fail, write: fail, flushSync: fail, remove: fail };
                    this._storageMode = 'unavailable';
                    this._dbWriteBlocked = true;
                    await import('./storage/authority-unavailable.js').then(m => m.showAuthorityUnavailable(this)).catch(() => {});
                    void this._readyPromise?.catch(() => {});
                }
                this.markDataFailed(error);
                window.errorBus?.event?.('storage', 'init:failed', {
                    mode: this._storageMode,
                    elapsedMs: Date.now() - started,
                    error
                });
                throw error;
            }
        },

        restoreActionDraft() {
            const draft = this.db.lastActionDraft;
            if (!draft) return;
            const fields = { sets: 'sets', reps: 'reps', work: 'work', repRest: 'repRest', actionRest: 'actionRest', groupRest: 'groupRest' };
            Object.entries(fields).forEach(([key, id]) => {
                const el = document.getElementById(id);
                if (el && draft[key] != null) el.value = draft[key];
            });
        },

        storageDebugCounts() {
            const health = this.db?.health || {};
            return {
                actions: this.db?.actions?.length || 0,
                routines: this.db?.routines?.length || 0,
                history: this.db?.history?.length || 0,
                dailyPlans: this.db?.dailyPlans?.length || 0,
                food: health.foodLogs?.length || 0,
                exercise: health.exerciseLogs?.length || 0,
                weight: health.weights?.length || 0,
                advice: health.aiAdviceChat?.length || 0
            };
        },

        _initHistoryApi() {
            const self = this;
            this.history = {
                get store() { return self._storageMode === 'idb' ? window.storageCollections : null; },
                append(record) {
                    if (!record || typeof record !== 'object') return;
                    if (!record.id) record.id = self.generateRecordId('history');
                    if (!record.updatedAt) record.updatedAt = Date.now();
                    if (typeof record.deleted !== 'boolean') record.deleted = false;
                    self.db.history.unshift(record);
                    if (this.store && !self._storage?.snapshotCas) {
                        this.store.append(record).catch(function (e) {
                            console.warn('history.append store write failed', e);
                        });
                    }
                },
                update(record) {
                    if (!record || !record.id) return;
                    const idx = self.db.history.findIndex(r => r && r.id === record.id);
                    if (idx >= 0) self.db.history[idx] = record;
                    if (this.store && !self._storage?.snapshotCas) {
                        this.store.update(record).catch(function (e) {
                            console.warn('history.update store write failed', e);
                        });
                    }
                },
                deleteById(id) {
                    const record = self.db.history.find(r => r && r.id === id);
                    if (!record || record.deleted) return false;
                    record.deleted = true;
                    record.updatedAt = Date.now();
                    if (this.store && !self._storage?.snapshotCas) {
                        this.store.update(record).catch(function (e) {
                            console.warn('history.deleteById store write failed', e);
                        });
                    }
                    return true;
                },
                queryRecent(limit) {
                    limit = typeof limit === 'number' ? limit : 10;
                    if (this.store) {
                        return this.store.getPage(0, limit).catch(function () {
                            return self.activeRecords(self.db.history).slice(0, limit);
                        });
                    }
                    return Promise.resolve(self.activeRecords(self.db.history).slice(0, limit));
                },
                getAll() {
                    if (this.store) {
                        return this.store.getAll().catch(function () {
                            return self.db.history || [];
                        });
                    }
                    return Promise.resolve(self.db.history || []);
                },
                count() {
                    if (this.store) {
                        return this.store.count().catch(function () {
                            return (self.db.history || []).length;
                        });
                    }
                    return Promise.resolve((self.db.history || []).length);
                }
            };
        },

        _initAdviceApi() {
            const self = this;
            if (!self.db.health) self.db.health = {};
            if (!Array.isArray(self.db.health.aiAdviceChat)) self.db.health.aiAdviceChat = [];

            function adviceTimestamp(record) {
                const updatedAt = Number(record?.updatedAt || 0);
                if (Number.isFinite(updatedAt) && updatedAt > 0) return updatedAt;
                const at = new Date(record?.at || record?.date || 0).getTime();
                return Number.isFinite(at) ? at : 0;
            }

            function mergeChronological() {
                const byId = new Map();
                Array.from(arguments).forEach(function (records) {
                    (Array.isArray(records) ? records : []).forEach(function (record) {
                        if (!record || !record.id) return;
                        byId.set(record.id, record);
                    });
                });
                return Array.from(byId.values()).sort(function (a, b) {
                    return adviceTimestamp(a) - adviceTimestamp(b);
                });
            }

            function localSearch(records, keyword, limit) {
                const max = Math.max(1, Number(limit) || 20);
                const term = String(keyword || '').trim().toLowerCase();
                if (!term) return [];
                return self.activeRecords(records || []).filter(function (record) {
                    return [record.content, record.model, record.provider, record.role, record.id, record.at]
                        .some(value => String(value || '').toLowerCase().includes(term));
                }).sort((a, b) => adviceTimestamp(b) - adviceTimestamp(a)).slice(0, max);
            }

            let adviceApi = null;
            const virtualStore = window.adviceVirtualList?.createStore?.({
                cacheCapacity: 6,
                segmentSize: 100,
                missThreshold: 3,
                cooldownMs: 700,
                fetchByIds: ids => adviceApi.getByIds(ids)
            }) || null;
            // Tide session search uses the local advice collection directly. Do not
            // eagerly build the legacy all-history worker index for this shell.
            const tideSessions = window.document?.documentElement?.classList.contains('rehab-v7-shell');
            const searchClient = tideSessions ? null :
                window.adviceVirtualList?.createSearchWorkerClient?.({ workerUrl: 'advice-search.worker.js' }) || null;

            adviceApi = {
                get store() { return self._storageMode === 'idb' ? window.adviceCollections : null; },
                workingSet: self.db.health.aiAdviceChat || [],
                mode: virtualStore?.mode || 'recent',
                version: virtualStore?.version || 0,
                activeIdsRef: virtualStore?.activeIdsRef || [],
                virtualStore,
                searchClient,
                _timestamp: adviceTimestamp,
                _mergeChronological: mergeChronological,
                _syncVirtualSnapshot(snapshot) {
                    if (!snapshot) return snapshot;
                    this.mode = snapshot.mode;
                    this.version = snapshot.version;
                    this.activeIdsRef = snapshot.activeIdsRef || [];
                    return snapshot;
                },
                initSearchWorker() {
                    if (!this.searchClient) return;
                    this.searchClient.init(self.activeRecords(this.workingSet || []));
                },
                setActiveIds(ids, mode, seedRecords) {
                    if (!this.virtualStore) {
                        this.mode = mode || this.mode || 'recent';
                        this.version = Number(this.version || 0) + 1;
                        this.activeIdsRef = (Array.isArray(ids) ? ids : []).slice();
                        return { mode: this.mode, version: this.version, activeIdsRef: this.activeIdsRef };
                    }
                    return this._syncVirtualSnapshot(this.virtualStore.setActiveIds(ids, mode, seedRecords));
                },
                setActiveRecords(records, mode) {
                    const clean = self.activeRecords(records || []);
                    if (!this.virtualStore) return this.setActiveIds(clean.map(record => record.id), mode, clean);
                    return this._syncVirtualSnapshot(this.virtualStore.setActiveRecords(clean, mode));
                },
                getItem(index, renderVersion) {
                    if (this.virtualStore) return this.virtualStore.getItem(index, renderVersion);
                    const id = this.activeIdsRef[Math.max(0, Number(index) || 0)];
                    return self.activeRecords(this.workingSet || []).find(record => record.id === id) || { skeleton: true, id: 'skel-' + index };
                },
                prefetchAround(rangeOrIndex, radius, reason) {
                    return this.virtualStore?.prefetchAround?.(rangeOrIndex, radius, reason) || Promise.resolve([]);
                },
                append(record) {
                    if (!record || typeof record !== 'object') return;
                    if (!record.id) record.id = self.generateRecordId('advice');
                    if (!record.updatedAt) record.updatedAt = Date.now();
                    if (typeof record.deleted !== 'boolean') record.deleted = false;
                    this.workingSet.push(record);
                    self.db.health.aiAdviceChat = this.workingSet;
                    this._syncVirtualSnapshot(this.virtualStore?.upsertRecord?.(record));
                    this.searchClient?.add?.(record);
                    if (this.store && !self._storage?.snapshotCas) {
                        this.store.append(record).catch(function (e) {
                            console.warn('advice.append store write failed', e);
                        });
                    }
                },
                update(record) {
                    if (!record || !record.id) return;
                    const idx = this.workingSet.findIndex(r => r && r.id === record.id);
                    if (idx >= 0) this.workingSet[idx] = record;
                    else if (!record.deleted) this.workingSet.push(record);
                    self.db.health.aiAdviceChat = this.workingSet;
                    this._syncVirtualSnapshot(this.virtualStore?.upsertRecord?.(record));
                    this.searchClient?.update?.(record);
                    if (this.store && !self._storage?.snapshotCas) {
                        this.store.update(record).catch(function (e) {
                            console.warn('advice.update store write failed', e);
                        });
                    }
                },
                deleteById(id) {
                    const record = this.workingSet.find(r => r && r.id === id);
                    if (!record || record.deleted) return false;
                    record.deleted = true;
                    record.updatedAt = Date.now();
                    this._syncVirtualSnapshot(this.virtualStore?.deleteId?.(id));
                    this.searchClient?.remove?.(id);
                    if (this.store && !self._storage?.snapshotCas) {
                        this.store.update(record).catch(function (e) {
                            console.warn('advice.deleteById store write failed', e);
                        });
                    }
                    return true;
                },
                getRecent(limit) {
                    limit = typeof limit === 'number' ? limit : 50;
                    if (this.store) {
                        return this.store.getPage(0, limit).catch(function () {
                            return self.activeRecords(adviceApi.workingSet).slice(-limit).reverse();
                        });
                    }
                    return Promise.resolve(self.activeRecords(this.workingSet).slice(-limit).reverse());
                },
                getPage(offset, limit) {
                    if (this.store) return this.store.getPage(offset, limit);
                    return Promise.resolve([]);
                },
                getAllIds() {
                    if (this.store?.getAllIds) {
                        return this.store.getAllIds().catch(function () {
                            return self.activeRecords(adviceApi.workingSet).sort((a, b) => adviceTimestamp(a) - adviceTimestamp(b)).map(record => record.id);
                        });
                    }
                    return Promise.resolve(self.activeRecords(this.workingSet).sort((a, b) => adviceTimestamp(a) - adviceTimestamp(b)).map(record => record.id));
                },
                getByIds(ids) {
                    const requested = (Array.isArray(ids) ? ids : []).map(id => String(id || '').trim()).filter(Boolean);
                    if (!requested.length) return Promise.resolve([]);
                    const byId = new Map();
                    self.activeRecords(this.workingSet || []).forEach(function (record) { byId.set(record.id, record); });
                    const missing = requested.filter(id => !byId.has(id));
                    const finish = function () { return requested.map(id => byId.get(id)).filter(Boolean); };
                    if (!missing.length || !this.store?.getByIds) return Promise.resolve(finish());
                    return this.store.getByIds(missing).then(function (records) {
                        self.activeRecords(records || []).forEach(function (record) { byId.set(record.id, record); });
                        return finish();
                    }).catch(function () { return finish(); });
                },
                getById(id) {
                    return this.getByIds([id]).then(function (records) { return records[0] || null; });
                },
                getAll() {
                    if (this.store) {
                        return this.store.getAll().catch(function () { return adviceApi.workingSet || []; });
                    }
                    return Promise.resolve(this.workingSet || []);
                },
                count() {
                    if (this.store) {
                        return this.store.count().catch(function () { return (adviceApi.workingSet || []).length; });
                    }
                    return Promise.resolve((this.workingSet || []).length);
                },
                async searchIds(keyword, limit) {
                    const term = String(keyword || '').trim();
                    if (!term) return [];
                    try {
                        if (this.searchClient) {
                            const result = await this.searchClient.search(term, limit || 20);
                            if (Array.isArray(result.results)) return result.results;
                        }
                    } catch (e) {
                        console.warn('advice.searchIds worker fallback', e);
                    }
                    const records = await this.search(term, limit || 20);
                    return records.map(record => record.id);
                },
                search(keyword, limit) {
                    if (this.store) {
                        return this.store.search(keyword, limit).catch(function () {
                            return localSearch(adviceApi.workingSet, keyword, limit);
                        });
                    }
                    return Promise.resolve(localSearch(this.workingSet, keyword, limit));
                },
                flush() {
                    if (self._storage?.snapshotCas || !this.store || !this.workingSet?.length) return Promise.resolve();
                    return this.store.putMany(this.workingSet).catch(function (e) {
                        console.warn('advice.flush store write failed', e);
                    });
                }
            };
            this.advice = adviceApi;
            adviceApi.setActiveRecords(adviceApi.workingSet, 'recent');
        },

        scheduleAdviceColdStart() {
            if (this._adviceColdStartScheduled) return;
            this._adviceColdStartScheduled = true;
            const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 1500));
            idle(() => {
                this.runDeferredStoreTask('loadRecentAdviceColdStart')
                    .catch((e) => console.error('Load recent advice failed', e));
            }, { timeout: 5000 });
        },

        migrateLegacy() { return this.runDeferredStoreTask('migrateLegacy'); },

        bindFlushHooks() {
            if (this._flushHooksBound || typeof window === 'undefined') return;
            this._flushHooksBound = true;
            const flushDirty = () => (this._dbDirty || this._persisting) && this.flushSync();
            window.addEventListener('pagehide', flushDirty);
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') flushDirty();
            });
        },

        ensurePersistPromise() {
            if (this._pendingPersistPromise) return this._pendingPersistPromise;
            this._pendingPersistPromise = new Promise((resolve, reject) => {
                this._resolvePersist = resolve;
                this._rejectPersist = reject;
            });
            // The timer or flush reports write failures.
            void this._pendingPersistPromise.catch(() => {});
            return this._pendingPersistPromise;
        },

        clearPersistState() {
            this._persisting = false;
            this._pendingPersistPromise = null;
            this._resolvePersist = null;
            this._rejectPersist = null;
        },

        schedulePersist() {
            this.ensurePersistPromise();
            clearTimeout(this._persistTimer);
            this._persistTimer = setTimeout(() => {
                this.flush().catch((e) => {
                    if (window.toast) toast.show(`数据保存失败：${toast.sanitize(e)}`, 'error');
                    else console.error('flush failed', e);
                });
            }, this.FLUSH_DEBOUNCE_MS);
        },

        captureSyncIntent(immediate = false) {
            if (this._readyState !== 'ready' || this._dbWriteBlocked || this._storage?.blocked || this._storage?.isolated || !this._storage?.snapshotCas) return null;
            try {
                const { mode, solSyncSpace, s3 = {}, dav = {} } = this.cfg || {};
                if (solSyncSpace !== 'isolated-v2' && !(window.rehabAppendOnlyEnabled===true&&solSyncSpace==='append-only-v3'&&mode==='s3') || !['s3', 'webdav'].includes(mode)) return null;
                const target = JSON.stringify([mode, solSyncSpace, ...(mode === 's3'
                    ? [s3.endpoint, s3.region, s3.bucket, s3.key] : [dav.url, dav.path, dav.user])]);
                return { seq: ++nextIntent, target, adapter: this._storage, generation: window.localStorage?.getItem('rehab:local-restore-generation') || '', immediate };
            } catch {}
            return null;
        },

        async acknowledgeSyncIntent(intent) {
            if (!intent) return;
            const current = state(this);
            if (!current.direct || current.direct.seq < intent.seq) current.direct = intent;
            try {
                if (!window.dataPersistDrain) await window.loadAppScript('storage/persist-drain');
                window.dataSyncDebt?.arm(this);
            } catch {}
        },

        save(options = {}) {
            if (this._dbWriteBlocked) return;
            // Block empty-default writes while init is still pending or has failed (FIND-12).
            if (this._readyState === 'pending') {
                window.errorBus?.event?.('storage', 'save:blocked-pending');
                return this.whenReady(() => this.save(options), {
                    busyKey: options.busyKey || 'save',
                    busyLabel: options.busyLabel || '数据加载中',
                    requireRoute: false
                });
            }
            if (this._readyState === 'failed') {
                window.errorBus?.event?.('storage', 'save:blocked-failed');
                window.toast?.show?.('数据初始化失败，请刷新页面后重试。已阻止写入，避免覆盖已有数据。', 'error');
                return undefined;
            }
            const shouldRender = options.render !== false;
            this.db.lastModified = Math.max(Date.now(), Number(this.db.lastModified || 0) + 1);
            this.db.deviceId ||= `dev-${Math.random().toString(36).slice(2,10)}`;
            const current = state(this);
            current.goal = options.goalScope && window.goalDraftScope?.queue(this, current, options.goalScope) || null;
            this._dbDirty = true;
            if (options.sync !== false) current.pending = merge(current.pending, this.captureSyncIntent(options.immediateSync === true));
            this.flushSync(options.goalScope);
            this.schedulePersist();
            if (shouldRender) this.render();

        },

        flushSync(goalEvent) {
            const storage = this.resolveStorageAdapter();
            try {
                if (!window.goalDraftScope?.mirror(this, this._syncIntentState, goalEvent)) storage.flushSync(this.DB_KEY, this.db);
                if (this.cfg) storage.flushSync(this.CFG_KEY, this.cfg);
            } catch (e) {
                window.errorBus?.event?.('storage', 'flushSync:failed', { mode: this._storageMode, error: e });
                if (window.toast) toast.show(`本地快照写入失败：${toast.sanitize(e)}`, 'error');
                else console.error('flushSync failed', e);
            }
        },

        async flush(options = {}) {
            if (this._storageMigrationPromise) await this._storageMigrationPromise;
            if (this._storage?.blocked) throw new Error('本机草稿待核对，未保存');
            const current = state(this);
            if (this._persisting) {
                if (options.sync === false) current.suppress = true;
                return this._pendingPersistPromise;
            }
            if (!this._dbDirty && !this._pendingPersistPromise) return;
            this.ensurePersistPromise();
            this._persisting = true;
            current.suppress = options.sync === false;
            try {
                if (!window.dataPersistDrain) await window.loadAppScript('storage/persist-drain');
                if (!window.dataPersistDrain) throw Error('存储模块尚未就绪');
            } catch (error) {
                clearTimeout(this._persistTimer);
                this._persistTimer = null;
                this._rejectPersist?.(error);
                this.clearPersistState();
                throw error;
            }
            return window.dataPersistDrain.call(this, current, merge);
        },

        async saveAndBackup() {
            this.save({ immediateSync: true });
            await this.flush();
        }
    };

    Object.defineProperty(window.dataStore, '__runtimeStateKeys', {
        value: [
            '_storage',
            '_storageMode',
            '_flushHooksBound',
            '_persistTimer',
            '_pendingPersistPromise',
            '_persisting',
            '_resolvePersist',
            '_rejectPersist',
            '_dbDirty',
            '_syncIntentState',
            '_storageMigrationScheduled',
        '_storageMigrationPromise',
            '_adviceColdStartScheduled',
            '_readyState',
            '_readyPromise',
            '_resolveReady',
            '_rejectReady',
            '_readyWaiters'
        ],
        enumerable: false
    });
})();
