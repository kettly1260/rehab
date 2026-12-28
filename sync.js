// @ts-nocheck
/**
 * @typedef {'none' | 's3' | 'webdav'} SyncMode
 * @typedef {{ endpoint?: string, region?: string, bucket?: string, key?: string, secret?: string }} SyncS3Config
 * @typedef {{ url?: string, user?: string, pass?: string, path?: string }} SyncDavConfig
 * @typedef {{ mode?: SyncMode, solSyncSpace?: string, s3?: SyncS3Config, dav?: SyncDavConfig }} SyncConfig
 */

function computeRetryDelay(attempt, opts = {}) {
    const baseDelay = Number(opts.baseDelay || 800);
    const factor = Number(opts.factor || 2);
    const jitter = Number(opts.jitter || 0.2);
    const base = baseDelay * (factor ** Math.max(0, attempt - 1));
    const delta = base * jitter;
    return Math.max(0, Math.round(base + delta));
}

function isRetryableError(error) {
    const status = Number(error && typeof error === 'object' && 'status' in error ? error.status : 0);
    if (status === 429 || status >= 500) return true;
    if (status >= 400 && status < 500) return false;
    const message = String(error && typeof error === 'object' && 'message' in error ? error.message : error || '');
    return /fetch|network|timeout|load failed|failed to fetch/i.test(message);
}

function mergeAdviceVersions(localVersions, remoteVersions) {
    const map = new Map();
    (localVersions || []).forEach(item => {
        if (!item?.id) return;
        map.set(item.id, item);
    });
    (remoteVersions || []).forEach(item => {
        if (!item?.id) return;
        const current = map.get(item.id);
        if (!current) {
            map.set(item.id, item);
            return;
        }
        const currentTs = Number(current.createdAt || 0);
        const nextTs = Number(item.createdAt || 0);
        if (nextTs >= currentTs) map.set(item.id, item);
    });
    return Array.from(map.values()).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
}

function mergeAdviceRecord(local, remote) {
    const lTs = Number(local?.updatedAt || 0);
    const rTs = Number(remote?.updatedAt || 0);
    const base = rTs >= lTs ? { ...local, ...remote } : { ...remote, ...local };
    base.versions = mergeAdviceVersions(local?.versions || [], remote?.versions || []);
    if (rTs >= lTs) {
        base.activeVersionId = remote?.activeVersionId || base.activeVersionId || '';
        base.pinnedVersionId = remote?.pinnedVersionId || base.pinnedVersionId || '';
    } else {
        base.activeVersionId = local?.activeVersionId || base.activeVersionId || '';
        base.pinnedVersionId = local?.pinnedVersionId || base.pinnedVersionId || '';
    }
    base.updatedAt = Math.max(lTs, rTs);
    return base;
}

const sync = {
    MAX_REPLAY_KEYS: 512,
    COMPACTION_THRESHOLD: 50,
    S3_PREFIX: 'rehab',
    REMOTE_SNAPSHOT: 'rehab_pro_data.json',
    REMOTE_MANIFEST: 'manifest.json',
    REMOTE_INCREMENTAL_DIR: 'incremental',
    RETRY_DEFAULTS: { retries: 3, baseDelay: 800, factor: 2, jitter: 0.2 },
    __pushTimer: null,
    __pushDebounceMs: 8000,

    isIsolatedSpace(cfg = data.cfg) {
        return cfg?.solSyncSpace === 'isolated-v2' && (cfg.mode === 's3' || cfg.mode === 'webdav');
    },

    isAppendSpace(cfg = data.cfg) {
        return cfg.mode==='s3'&&cfg.solSyncSpace==='append-only-v3';
    },

    isWritableSpace(cfg = data.cfg) {
        return this.isIsolatedSpace(cfg) || this.isAppendSpace(cfg);
    },

    // The fingerprint never includes a password. Only its digest may enter syncMeta.
    targetIdentity(cfg = data.cfg) {
        const { mode, solSyncSpace, s3 = {}, dav = {} } = cfg;
        const target = mode === 's3' ? [s3.endpoint, s3.region, s3.bucket, s3.key] : [dav.url, dav.path, dav.user];
        return JSON.stringify([mode, solSyncSpace, ...target]);
    },

    assertTarget(target = this._activeTarget) {
        if (this._configSaving) throw new Error('同步配置正在保存，请稍后重试');
        if (!this.isWritableSpace()) throw new Error('旧空间只读，请先保存已验收的独立同步空间配置');
        if (target && target !== this.targetIdentity()) throw new Error('同步目标已改变，已中止本次操作');
        this.assertLocalReady();
    },

    assertLocalReady() {
        if (data._dbWriteBlocked || data._readyState === 'pending' || data._readyState === 'failed') {
            throw new Error('本地数据库未就绪，已暂停同步');
        }
    },

    async runScoped(operation, releaseDebt = false) {
        this.assertTarget();
        if (this._activeTarget) throw new Error('同步正在进行中，请稍后重试');
        const target = this._activeTarget = this.targetIdentity();
        let success = false;
        try {
            this._scope = await this.sha256(this._activeTarget);
            this.assertTarget();
            await data.flush({ sync: false });
            this.assertTarget();
            const result = await operation();
            success = result?.ok !== false && !result?.deferred;
            return result;
        } finally {
            // A failed staged write must not be retried implicitly.
            this._scope = this._activeTarget = '';
            if (success && releaseDebt && target === this.targetIdentity()) window.dataSyncDebt?.arm(data);
        }
    },

    async captureLocal(configuration = false) {
        await data.flush({ sync: false });
        if (configuration) this.assertLocalReady(); else this.assertTarget();
        if (!data.resolveStorageAdapter().readTrustedSnapshot || !data.captureSyncFence) {
            (await import('./storage/staged-snapshot.js')).prepareSyncStorage(data);
        }
        const adapter = data.resolveStorageAdapter();
        if (!adapter.snapshotCas || !adapter.readTrustedSnapshot || !adapter.commitStagedSnapshot) {
            throw new Error('本机数据库尚未完成迁移，已暂停云同步');
        }
        const fence = data.captureSyncFence();
        const { snapshot, revision, cfg } = await adapter.readTrustedSnapshot(data.DB_KEY, configuration ? data.CFG_KEY : '');
        const captured = { adapter, fence, snapshot, revision, configuration, cfg, debt: configuration ? null : window.dataSyncDebt?.get(data) };
        this.assertCaptureCurrent(captured);
        return captured;
    },

    assertCaptureCurrent(captured) {
        if (captured.configuration) {
            this.assertLocalReady();
            if (!this._configSaving) throw new Error('配置保存已取消');
        } else this.assertTarget();
        if (data.resolveStorageAdapter() !== captured.adapter || !data.isSyncFenceCurrent(captured.fence)) {
            throw new Error('本页数据已改变，未应用同步结果，请重新同步');
        }
    },

    async assertCaptureTrusted(captured) {
        this.assertCaptureCurrent(captured);
        await captured.adapter.assertTrustedRevision(data.DB_KEY, captured.revision);
        this.assertCaptureCurrent(captured);
    },

    normalizeStage(db) {
        // Reuse the existing normalizer on a detached receiver, never swap live db
        // around awaits. Its instance-only dayCutoffHour belongs to the receiver.
        data.normalizeDb.call(Object.assign(Object.create(data), { db }));
        return db;
    },

    async commitLocal(captured, next, metadataOnly = false, nextCfg = undefined) {
        this.assertCaptureCurrent(captured);
        next.lastModified = Math.max(Date.now(), Number(captured.snapshot.lastModified || 0) + 1, Number(next.lastModified || 0) + 1);
        data.touchRecord(next.syncMeta);
        const result = await captured.adapter.commitStagedSnapshot(data.DB_KEY, {
            expectedLive: captured.fence.live,
            expectedRevision: captured.revision,
            next,
            ...(nextCfg === undefined ? {} : { cfgKey: data.CFG_KEY, expectedCfg: captured.cfg ?? null, nextCfg }),
            stillCurrent: () => {
                try { this.assertCaptureCurrent(captured); return true; } catch { return false; }
            },
            reconcile: (committed, committedCfg) => {
                if (nextCfg !== undefined) {
                    if (!committedCfg || typeof committedCfg !== 'object') return false;
                    data.cfg = committedCfg;
                }
                if (metadataOnly) {
                    // Upload receipts change only metadata, not live business/UI
                    // record identity or the Coach recent working set.
                    data.db.syncMeta = committed.syncMeta;
                    data.db.lastModified = committed.lastModified;
                    return true;
                }
                data.db = committed;
                data.dayCutoffHour = committed.health?.dayCutoffHour ?? data.dayCutoffHour;
                if (data.advice) data.advice.workingSet = committed.health?.aiAdviceChat || [];
                return true;
            }
        });
        if (!result?.reconciled) throw new Error('数据库已提交，但本页有更新的草稿，请保留草稿后刷新核对');
        return result;
    },

    randomId() {
        if (typeof crypto === 'undefined' || !crypto.getRandomValues) throw new Error('同步需要安全上下文，请使用 HTTPS 打开应用');
        return Array.from(crypto.getRandomValues(new Uint8Array(16)), v => v.toString(16).padStart(2, '0')).join('');
    },

    async ensureConditionalWrites() {
        this.assertTarget();
        const target = this.targetIdentity();
        if (this._verifiedTarget === target) return true;
        if (this._probePath) throw new Error('正在检查条件写支持，请稍后重试');
        // Never probe the user's manifest. Use a unique, non-personal object per handshake.
        const id = this.randomId();
        const path = this._probePath = `sol-probe-${id}.json`;
        const fail = () => { throw new Error('无法验证云端条件写保护，已停止上传；请检查服务器和 CORS 的 ETag、If-Match、If-None-Match 支持'); };
        const request = async (method, value, headers) => {
            this.assertTarget(target);
            const res = await this.syncReq(method, path, value ? JSON.stringify({ id, value }) : null, headers);
            this.assertTarget(target);
            return res;
        };
        const check = async (value) => {
            const res = await request('GET');
            const etag = res.headers.get('ETag') || '';
            if (!res.ok || !this.strongETag(etag)) fail();
            const found = JSON.parse(await res.text());
            if (found?.id !== id || found.value !== value) fail();
            return etag;
        };
        try {
            if (!(await request('PUT', 1, { 'If-None-Match': '*' })).ok) fail();
            const first = await check(1);
            if ((await request('PUT', 2, { 'If-None-Match': '*' })).status !== 412 || await check(1) !== first) fail();
            if (!(await request('PUT', 3, { 'If-Match': first })).ok) fail();
            const next = await check(3);
            if (first === next || (await request('PUT', 4, { 'If-Match': first })).status !== 412 || await check(3) !== next) fail();
            this.assertTarget(target);
            this._verifiedTarget = target;
            return true;
        } finally {
            this._probePath = '';
        }
    },

    strongETag(value) {
        return /^"[^"\r\n]+"$/.test(value);
    },

    guardRequest(method, path, options = {}) {
        if (this._activeTarget) this.assertTarget();
        if (this.isAppendSpace()) throw new Error('追加空间禁止使用旧版读写接口');
        if (this.isIsolatedSpace() && (options.s3Root || !/^[\w./-]+$/.test(path) || path.split('/').some(p => !p || p === '..' || p === '.'))) {
            throw new Error('同步路径不在独立空间内');
        }
        if (method === 'GET' || method === 'HEAD') return;
        this.assertTarget();
        if (method !== 'PUT' || options.s3Root || (!this._probePath || path !== this._probePath) && this._verifiedTarget !== this.targetIdentity()) {
            throw new Error('写入前必须验证独立空间的条件写支持');
        }
    },

    debugEvent(type, meta = {}) {
        try {
            window.errorBus?.event?.('sync', type, {
                mode: data?.cfg?.mode || 'none',
                pendingQueue: Number(data?.db?.syncMeta?.pendingQueue?.length || 0),
                ...meta
            });
        } catch {}
    },

    scheduleAutoPush(opts = {}) {
        const intent = opts.intent || window.dataSyncDebt?.get(data);
        const current = () => window.dataSyncDebt?.get(data)?.seq === intent?.seq && !!intent
            && this.isWritableSpace() && !this._activeTarget && !this._configSaving;
        if (!current() || this.__attemptedIntent === intent.seq || this.__pushIntent === intent.seq || this.__autoBusyIntent === intent.seq) return;
        clearTimeout(this.__pushTimer);
        this.__pushIntent = intent.seq;
        const ms = Number(opts.debounceMs ?? this.__pushDebounceMs);
        this.__pushTimer = setTimeout(() => {
            this.__pushIntent = this.__pushTimer = null;
            if (!current()) return;
            if (data._dbDirty || data._persisting) return window.dataSyncDebt.arm(data);
            if (data._adviceSending || data._adviceUnsavedReplies?.size) return;
            this.__autoBusyIntent = intent.seq;
            this.autoBackup('auto-save', intent).catch(e => console.warn('autoBackup failed', e)).finally(() => {
                if (this.__autoBusyIntent === intent.seq) this.__autoBusyIntent = null;
            });
        }, ms);
    },

    async sha256(s) {
        if (typeof crypto === 'undefined' || !crypto.subtle?.digest) {
            throw new Error('同步需要安全上下文，请使用 HTTPS 打开应用；手机通过局域网 HTTP 地址访问时无法校验数据');
        }
        let input;
        if (s instanceof Uint8Array || s instanceof ArrayBuffer) {
            input = s instanceof ArrayBuffer ? new Uint8Array(s) : s;
        } else {
            input = new TextEncoder().encode(s);
        }
        const b = await crypto.subtle.digest('SHA-256', input);
        return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join('');
    },

    async hmac(k, d) {
        const cK = typeof k === 'string' ? new TextEncoder().encode(k) : k;
        const key = await crypto.subtle.importKey('raw', cK, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        return crypto.subtle.sign('HMAC', key, new TextEncoder().encode(d));
    },

    getSyncMeta(db = data.db) {
        db.syncMeta = db.syncMeta || {};
        const current = db.syncMeta;
        if (this._scope && current.solScope !== this._scope) {
            // Keep legacy failures available locally, never replay them against a new destination.
            db.syncMeta = {
                solScope: this._scope,
                heldQueue: [...(Array.isArray(current.heldQueue) ? current.heldQueue : []),
                    ...(Array.isArray(current.pendingQueue) ? current.pendingQueue : [])],
                conflictLog: current.conflictLog,
                ...(current.appendScopeArchive?{appendScopeArchive:current.appendScopeArchive}:{}),
                ...(current.appendCredentialQuarantine?{appendCredentialQuarantine:current.appendCredentialQuarantine}:{})
            };
        }
        db.syncMeta.lastSyncAt = Number(db.syncMeta.lastSyncAt || 0);
        db.syncMeta.lastIncrementalTs = Number(db.syncMeta.lastIncrementalTs || 0);
        db.syncMeta.etags = db.syncMeta.etags || {};
        db.syncMeta.pendingQueue = Array.isArray(db.syncMeta.pendingQueue) ? db.syncMeta.pendingQueue : [];
        db.syncMeta.aiCipherLastResolvedAt = Number(db.syncMeta.aiCipherLastResolvedAt || 0);
        db.syncMeta.lastArchiveDate = db.syncMeta.lastArchiveDate || '';
        db.syncMeta.lastArchiveChecksum = db.syncMeta.lastArchiveChecksum || '';
        db.syncMeta.sourceLastIncrementalTs = db.syncMeta.sourceLastIncrementalTs && typeof db.syncMeta.sourceLastIncrementalTs === 'object'
            ? db.syncMeta.sourceLastIncrementalTs
            : {};
        db.syncMeta.conflictLog = Array.isArray(db.syncMeta.conflictLog) ? db.syncMeta.conflictLog : [];
        return db.syncMeta;
    },

    async exportAiCipherBackup(payload) {
        return (await import('./storage/sync-conflict-review.mjs')).exportAiCipherBackup(payload);
    },
    async resolveConflictChoice(...args) {
        return (await import('./storage/sync-conflict-review.mjs')).resolveConflictChoice(this,...args);
    },
    async resolveAiCipherConflict(localCipher, remoteCipher) {
        const localTs = Number(localCipher?.updatedAt || 0);
        const remoteTs = Number(remoteCipher?.updatedAt || 0);
        if (!localCipher) return remoteCipher;
        if (!remoteCipher) return localCipher;
        if (localTs === remoteTs) return remoteCipher;
        const result = await this.resolveConflictChoice('AI 加密配置', localCipher, remoteCipher);
        return result.value;
    },

    async writeRawBlob(remotePath, blob, contentType = 'application/octet-stream') {
        this.guardRequest('PUT', remotePath);
        if (data.cfg.mode === 's3') {
            const result = await window.syncAdapters.s3PutBlob(this, remotePath, blob, contentType);
            if (result?.ok === false) throw new Error(`S3 归档失败: ${result.status}`);
            return result;
        }
        if (data.cfg.mode === 'webdav') {
            return window.syncAdapters.webdavPutBlob(remotePath, blob, contentType);
        }
        throw new Error('未配置同步模式');
    },

    remoteEntityMapFromDb(dbObj) {
        const db = dbObj || {};
        const health = db.health || {};
        return {
            actions: db.actions || [],
            routines: db.routines || [],
            history: db.history || [],
            dailyPlans: db.dailyPlans || [],
            workoutDrafts: db.workoutDrafts || [],
            progressionChains: db.progressionChains || [],
            prescriptionActions: health.prescriptionActions || [],
            weights: health.weights || [],
            foodLogs: health.foodLogs || [],
            exerciseLogs: health.exerciseLogs || [],
            dailyActivity: health.dailyActivity || [],
            reports: health.reports || [],
            rehabWeekly: health.rehabWeekly || [],
            bodyGoalDrafts: Array.isArray(health.bodyGoalDrafts) ? health.bodyGoalDrafts : [],
            healthProfile: health.profile && typeof health.profile === 'object' ? [health.profile] : [],
            aiAdviceChat: health.aiAdviceChat || [],
            aiInsightCache: health.aiInsightCache ? [health.aiInsightCache] : [],
            aiCipher: db.aiCipher ? [db.aiCipher] : []
        };
    },

    remoteSnapshotDb(dbObj = data.db, excluded=[]) {
        const pure = window.syncPure || {};
        const snapshot = pure.prepareRemoteSnapshotDb
            ? pure.prepareRemoteSnapshotDb(dbObj, excluded)
            : JSON.parse(JSON.stringify(dbObj || {}));
        delete snapshot.syncMeta;
        delete snapshot.cfg;
        return this.fieldSettingsPolicy().omitSensitiveSettings(snapshot, this.fieldSettingsPolicy().classifySensitiveSettings(dbObj, excluded));
    },

    remoteEntityMap() {
        return this.remoteEntityMapFromDb(data.db);
    },

    ensureManifestShape(raw) {
        const manifest = raw || {};
        const snapshotPath = String(manifest.snapshotPath || '');
        if (snapshotPath && !/^snapshot-[a-f0-9]{32}\.json$/.test(snapshotPath)) throw new Error('快照路径无效');
        const result = {
            snapshotPath,
            snapshotTs: Number(manifest.snapshotTs || 0),
            snapshotHash: String(manifest.snapshotHash || ''),
            lastIncrementalTs: Number(manifest.lastIncrementalTs || 0),
            entities: JSON.parse(JSON.stringify(manifest.entities || {})),
            schemaVersion: Number(manifest.schemaVersion || data.SCHEMA_VERSION || 2)
        };
        if (raw && (!raw.entities || typeof raw.entities !== 'object' || Array.isArray(raw.entities)
            || !Number.isSafeInteger(result.snapshotTs) || !Number.isSafeInteger(result.lastIncrementalTs)
            || result.schemaVersion > Number(data.SCHEMA_VERSION || 2)
            || snapshotPath && !/^[a-f0-9]{64}$/.test(result.snapshotHash))) throw new Error('云端清单无效或版本过高');
        this.replayKeys(result);
        return result;
    },

    replayKeys(manifest) {
        const keys = [];
        for (const [entity, info] of Object.entries(manifest.entities)) {
            if (!this.getEntityRef(data.db, entity) || !Array.isArray(info?.windows)
                || (info.count != null && info.count !== info.windows.length)) throw new Error('清单含未知实体或不完整的增量索引');
            // A window is an object identity, not a watermark. A legacy bucket may have
            // been rewritten after the snapshot, or after a previous read of this key.
            if (keys.length + info.windows.length > this.MAX_REPLAY_KEYS) throw new Error('云端增量过多，已暂停同步以避免不完整合并');
            for (const ts of info.windows) {
                if (!Number.isSafeInteger(ts) || ts <= 0) throw new Error('清单包含无效的增量键');
                keys.push({ entity, ts });
            }
        }
        return keys.sort((a, b) => a.ts - b.ts || a.entity.localeCompare(b.entity));
    },

    incrementalWindowTs(base = 0) {
        const ts = Math.max(Date.now(), Number(base) + 1, (this._lastWindowTs || 0) + 1);
        if (!Number.isSafeInteger(ts)) throw new Error('增量时间戳超出有效范围');
        this._lastWindowTs = ts;
        return ts;
    },

    restrictiveTie(local, remote) {
        if (local?.updatedAt !== remote?.updatedAt) return null;
        if (local.deleted || remote.deleted) return local.deleted ? local : remote;
        const stopped = item => item?.status === 'dropped' || item?.status === 'stopped';
        if (stopped(local) || stopped(remote)) return stopped(local) ? local : remote;
        if (!Array.isArray(local.actions) || !Array.isArray(remote.actions)) return null;
        const stops = new Map();
        for (const action of [...remote.actions, ...local.actions]) {
            if (action?.prescriptionActionId && stopped(action)) stops.set(action.prescriptionActionId, action);
        }
        if (!stops.size) return null;
        const actions = local.actions.map(action => {
            const id = action?.prescriptionActionId;
            const stop = stops.get(id);
            stops.delete(id);
            return stop || action;
        });
        return { ...local, actions: [...actions, ...stops.values()] };
    },

    // A form draft and its saved intent are an atomic, per-direction record.
    // Do not fieldwise mix dates, weight targets or independent user notes.
    mergeBodyGoalDraftLists(localList, remoteList) {
        const byId = new Map();
        for (const row of [...(localList || []), ...(remoteList || [])]) {
            if (!row || !['loss', 'gain'].includes(row.id)) continue;
            const previous = byId.get(row.id);
            if (!previous || Number(row.updatedAt || 0) > Number(previous.updatedAt || 0)
                || (Number(row.updatedAt || 0) === Number(previous.updatedAt || 0) && JSON.stringify(row) > JSON.stringify(previous))) byId.set(row.id, row);
        }
        return [...byId.values()];
    },

    mergeRecordLists(localList, remoteList, db = data.db) {
        const merged = new Map();
        const pure = window.syncPure || {};
        const fieldwiseMerge = typeof pure.mergeRecordsFieldwise === 'function' ? pure.mergeRecordsFieldwise : null;
        (localList || []).forEach(item => {
            if (!item || !item.id) return;
            merged.set(item.id, item);
        });
        (remoteList || []).forEach(item => {
            if (!item || !item.id) return;
            const local = merged.get(item.id);
            if (!local) {
                merged.set(item.id, item);
                return;
            }
            const withTitle = body => pure.mergeCoachTitle?.(body, local, item) || body;
            const restrictive = this.restrictiveTie(local, item);
            if (restrictive) {
                merged.set(item.id, withTitle(restrictive));
                return;
            }
            const localTs = Number(local.updatedAt || 0);
            const remoteTs = Number(item.updatedAt || 0);
            if (item.versions || local.versions) {
                merged.set(item.id, withTitle(mergeAdviceRecord(local, item)));
                return;
            }
            if (fieldwiseMerge && Math.abs(remoteTs - localTs) < 60000 && (local.__fieldUpdatedAt || item.__fieldUpdatedAt)) {
                const fieldMerged = fieldwiseMerge(local, item);
                merged.set(item.id, withTitle(fieldMerged));
                try {
                    const meta = this.getSyncMeta(db);
                    meta.conflictLog = Array.isArray(meta.conflictLog) ? meta.conflictLog : [];
                    meta.conflictLog.push({
                        id: item.id,
                        entity: '',
                        mergedAt: Date.now(),
                        fields: Object.keys(item.__fieldUpdatedAt || {})
                    });
                    if (meta.conflictLog.length > 50) meta.conflictLog = meta.conflictLog.slice(-50);
                } catch {}
                return;
            }
            if (remoteTs > localTs) {
                try {
                    const meta = this.getSyncMeta(db);
                    meta.conflictLog = Array.isArray(meta.conflictLog) ? meta.conflictLog : [];
                    meta.conflictLog.push({
                        id: item.id,
                        entity: item.__entity || '',
                        mergedAt: Date.now(),
                        localUpdatedAt: localTs,
                        remoteUpdatedAt: remoteTs,
                        strategy: 'remote-lww'
                    });
                    if (meta.conflictLog.length > 50) meta.conflictLog = meta.conflictLog.slice(-50);
                } catch {}
                merged.set(item.id, withTitle(item));
            } else merged.set(item.id, withTitle(local));
        });
        return Array.from(merged.values());
    },

    mergeHealthProfileLists(localList, remoteList) {
        const pure = window.syncPure || {};
        const local = (localList || []).find(item => item && !item.deleted) || (localList || [])[0] || null;
        const remote = (remoteList || []).find(item => item && !item.deleted) || (remoteList || [])[0] || null;
        if (!local && !remote) return [];
        const merged = typeof pure.mergeHealthProfileRecord === 'function'
            ? pure.mergeHealthProfileRecord(local, remote)
            : (Number(remote?.updatedAt || 0) >= Number(local?.updatedAt || 0) ? remote : local);
        return merged ? [merged] : [];
    },

    getEntityRef(dbObj, entity) {
        const db = dbObj || data.db;
        switch (entity) {
            case 'actions':
                return {
                    get: () => db.actions || [],
                    set: (value) => { db.actions = value; }
                };
            case 'routines':
                return {
                    get: () => db.routines || [],
                    set: (value) => { db.routines = value; }
                };
            case 'history':
                return {
                    get: () => db.history || [],
                    set: (value) => { db.history = value; }
                };
            case 'dailyPlans':
                return {
                    get: () => db.dailyPlans || [],
                    set: (value) => { db.dailyPlans = value; }
                };
            case 'workoutDrafts':
                return {
                    get: () => db.workoutDrafts || [],
                    set: (value) => { db.workoutDrafts = value; }
                };
            case 'progressionChains':
                return {
                    get: () => db.progressionChains || [],
                    set: (value) => { db.progressionChains = value; }
                };
            case 'prescriptionActions':
                return {
                    get: () => (db.health || {}).prescriptionActions || [],
                    set: (value) => {
                        db.health = db.health || {};
                        db.health.prescriptionActions = value;
                    }
                };
            case 'weights':
                return {
                    get: () => (db.health || {}).weights || [],
                    set: (value) => {
                        db.health = db.health || {};
                        db.health.weights = value;
                    }
                };
            case 'foodLogs':
                return {
                    get: () => (db.health || {}).foodLogs || [],
                    set: (value) => {
                        db.health = db.health || {};
                        db.health.foodLogs = value;
                    }
                };
            case 'dailyActivity':
                return {
                    get: () => db.health?.dailyActivity || [],
                    set: value => { db.health = db.health || {}; db.health.dailyActivity = value; }
                };
            case 'exerciseLogs':
                return {
                    get: () => (db.health || {}).exerciseLogs || [],
                    set: (value) => {
                        db.health = db.health || {};
                        db.health.exerciseLogs = value;
                    }
                };
            case 'reports':
                return {
                    get: () => (db.health || {}).reports || [],
                    set: (value) => {
                        db.health = db.health || {};
                        db.health.reports = value;
                    }
                };
            case 'rehabWeekly':
                return {
                    get: () => (db.health || {}).rehabWeekly || [],
                    set: (value) => {
                        db.health = db.health || {};
                        db.health.rehabWeekly = value;
                    }
                };
            case 'bodyGoalDrafts':
                return {
                    get: () => (db.health || {}).bodyGoalDrafts || [],
                    set: (value) => {
                        db.health = db.health || {};
                        db.health.bodyGoalDrafts = (Array.isArray(value) ? value : []).filter(item => item && ['loss', 'gain'].includes(item.id));
                    }
                };
            case 'healthProfile':
                return {
                    get: () => {
                        const profile = (db.health || {}).profile;
                        return profile && typeof profile === 'object' ? [profile] : [];
                    },
                    set: (value) => {
                        db.health = db.health || {};
                        const next = (value || []).find(item => item && !item.deleted) || (value || [])[0] || {};
                        db.health.profile = next;
                    }
                };
            case 'aiAdviceChat':
                return {
                    get: () => (db.health || {}).aiAdviceChat || [],
                    set: (value) => {
                        db.health = db.health || {};
                        db.health.aiAdviceChat = value;
                    }
                };
            case 'aiInsightCache':
                return {
                    get: () => (db.health || {}).aiInsightCache ? [db.health.aiInsightCache] : [],
                    set: (value) => {
                        db.health = db.health || {};
                        db.health.aiInsightCache = (value || [])[0] || null;
                    }
                };
            case 'aiCipher':
                return {
                    get: () => db.aiCipher ? [db.aiCipher] : [],
                    set: (value) => {
                        db.aiCipher = (value || [])[0] || null;
                    }
                };

            default:
                return null;
        }
    },

    async mergeEntityRecords(entity, remoteRecords, db) {
        const ref = this.getEntityRef(db, entity);
        if (!ref) return false;
        if (entity === 'dailyActivity' && window.syncPure?.mergeDailyActivityLists) {
            ref.set(window.syncPure.mergeDailyActivityLists(ref.get(), remoteRecords || []));
            return true;
        }
        if (entity === 'bodyGoalDrafts') {
            ref.set(this.mergeBodyGoalDraftLists(ref.get(), remoteRecords));
            return true;
        }
        if (entity === 'aiCipher') {
            const local = ref.get()[0] || null;
            const remote = (remoteRecords || [])[0] || null;
            const meta = this.getSyncMeta(db);
            const localChangedSinceResolve = Number(local?.updatedAt || 0) > Number(meta.aiCipherLastResolvedAt || 0);
            const remoteChangedSinceResolve = Number(remote?.updatedAt || 0) > Number(meta.aiCipherLastResolvedAt || 0);
            if (local && remote && localChangedSinceResolve && remoteChangedSinceResolve && local.updatedAt !== remote.updatedAt) {
                return this.resolveAiCipherConflict(local, remote).then(chosen => {
                    ref.set(chosen ? [chosen] : []);
                    db.encryptedAi = chosen?.payload || null;
                    meta.aiCipherLastResolvedAt = Number(chosen?.updatedAt || Date.now());
                    return true;
                });
            }
            const merged = this.mergeRecordLists(ref.get(), remoteRecords || [], db);
            ref.set(merged);
            db.encryptedAi = merged?.[0]?.payload || null;
            meta.aiCipherLastResolvedAt = Number(merged?.[0]?.updatedAt || meta.aiCipherLastResolvedAt || 0);
            return true;
        }
        if (entity === 'healthProfile') {
            ref.set(this.mergeHealthProfileLists(ref.get(), remoteRecords || []));
            return true;
        }
        if (entity === 'workoutDrafts' && window.trainingMigrationPure?.mergeWorkoutDraftRecord) {
            const localMap = new Map((ref.get() || []).filter(i => i?.id).map(i => [i.id, i]));
            for (const item of (remoteRecords || [])) {
                if (!item?.id) continue;
                const res = window.trainingMigrationPure.mergeWorkoutDraftRecord(localMap.get(item.id), item);
                localMap.set(item.id, res.draft);
                if (res.conflicts?.length) {
                    const meta = this.getSyncMeta(db);
                    meta.conflictLog = [...(meta.conflictLog || []), ...res.conflicts.map(c => ({ ...c, entity: 'workoutDrafts', id: item.id, mergedAt: Date.now() }))].slice(-50);
                }
            }
            ref.set(Array.from(localMap.values()));
            return true;
        }
        if ((entity === 'actions' || entity === 'routines' || entity === 'dailyPlans') && window.trainingMigrationPure?.mergeDoseV2Records) {
            const localMap = new Map((ref.get() || []).filter(i => i?.id).map(i => [i.id, i]));
            for (const item of (remoteRecords || [])) {
                if (!item?.id) continue;
                const local = localMap.get(item.id);
                if (!local) { localMap.set(item.id, item); continue; }
                const restrictive = this.restrictiveTie(local, item);
                if (restrictive) { localMap.set(item.id, restrictive); continue; }
                if (item.doseV2 || local.doseV2) {
                    const res = window.trainingMigrationPure.mergeDoseV2Records(local, item);
                    localMap.set(item.id, res.record);
                    if (res.conflicts?.length) {
                        const meta = this.getSyncMeta(db);
                        meta.conflictLog = [...(meta.conflictLog || []), ...res.conflicts.map(c => ({ ...c, entity, id: item.id, mergedAt: Date.now() }))].slice(-50);
                    }
                } else if (Number(item.updatedAt || 0) >= Number(local.updatedAt || 0)) {
                    localMap.set(item.id, item);
                }
            }
            ref.set(Array.from(localMap.values()));
            return true;
        }
        const merged = this.mergeRecordLists(ref.get(), remoteRecords || [], db);
        ref.set(merged);
        return true;
    },

    async applySnapshot(remoteDb, localBefore) {
        const pure = window.syncPure || {};

        const isWrapped = remoteDb && typeof remoteDb === 'object' && remoteDb.db && !Array.isArray(remoteDb.db);
        if (isWrapped) {
            const payload = remoteDb;
            if (pure.validatePayload) {
                const check = pure.validatePayload(payload, data.SCHEMA_VERSION || 1);
                if (!check.ok && check.code === 'SCHEMA_HIGHER') {
                    if (!confirm(`远端 schemaVersion 高于本地，导入可能导致兼容问题，是否继续？`)) {
                        throw new Error('用户拒绝远端覆盖');
                    }
                } else if (!check.ok) {
                    throw new Error(`远端数据校验失败：${check.reason}`);
                }
            } else if (payload.checksum && typeof payload.checksum === 'string') {
                const dbStr = JSON.stringify(payload.db);
                const recomputed = await this.sha256(dbStr);
                if (recomputed !== payload.checksum) {
                    throw new Error('远端快照校验失败：checksum 不匹配');
                }
            }
            if (payload.itemCounts && typeof payload.itemCounts === 'object') {
                const localDb = localBefore;
                const remoteCounts = payload.itemCounts;
                let warns = [];
                if (pure.compareCounts) {
                    warns = pure.compareCounts(remoteCounts, localDb, 0.5);
                } else {
                    const map = {
                        actions:  () => localDb?.actions?.length || 0,
                        routines: () => localDb?.routines?.length || 0,
                        history:  () => localDb?.history?.length || 0,
                        food:     () => localDb?.health?.foodLogs?.length || 0,
                        exercise: () => localDb?.health?.exerciseLogs?.length || 0,
                        weight:   () => localDb?.health?.weights?.length || 0,
                        rehabWeekly: () => localDb?.health?.rehabWeekly?.length || 0,
                        prescriptionActions: () => localDb?.health?.prescriptionActions?.length || 0,
                        aiInsightCache: () => localDb?.health?.aiInsightCache ? 1 : 0
                    };
                    for (const k of Object.keys(remoteCounts)) {
                        const r = Number(remoteCounts[k] || 0);
                        const lFn = map[k];
                        if (!lFn) continue;
                        const l = lFn();
                        if (l > 0 && r < l * 0.5) warns.push({ entity: k, remote: r, local: l });
                    }
                }
                for (const w of warns) {
                    if (!confirm(`远端 ${w.entity} 数量(${w.remote})远小于本地(${w.local})，继续覆盖可能导致数据丢失，是否继续？`)) {
                        throw new Error('用户拒绝远端覆盖');
                    }
                }
            }
            remoteDb = payload.db;
        }

        const remoteSchema = Number(remoteDb?.schemaVersion || 0);
        const localSchema = Number(data.SCHEMA_VERSION || 1);
        if (remoteSchema > 0 && remoteSchema < localSchema) {
            const gap = localSchema - remoteSchema;
            if (gap > 2) {
                if (!confirm(`远端数据版本过低(v${remoteSchema})，本地为 v${localSchema}，跨度较大可能导致兼容问题，是否继续覆盖？`)) {
                    throw new Error('用户拒绝远端覆盖');
                }
                try {
                    if (window.backup && typeof window.backup.buildArchive === 'function') {
                        const { blob, filename } = await window.backup.buildArchive({ restoreSnapshot: localBefore });
                        await window.backup.snapshotToRing(blob, filename, 'pre-downgrade');
                    }
                } catch {}
            }
            if (window.storageMigrate?.runMigrations) {
                remoteDb = window.storageMigrate.runMigrations(remoteDb, remoteSchema, localSchema);
            }
        }

        try {
            if (window.backup && typeof window.backup.buildArchive === 'function') {
                const { blob, filename } = await window.backup.buildArchive({ restoreSnapshot: localBefore });
                await window.backup.snapshotToRing(blob, filename, 'pre-pull');
            }
        } catch (e) {
            console.warn('pre-pull snapshot failed', e);
        }

        if (this._activeTarget) this.assertTarget();
        const excluded=this.strictQuarantine(localBefore,remoteDb).ids;
        const next = { ...(remoteDb || {}), syncMeta: localBefore.syncMeta || {} };
        this.fieldSettingsPolicy().preserveSensitiveSettingsOnPull(localBefore,next,excluded);
        const remoteHealth = next.health && typeof next.health === 'object' && !Array.isArray(next.health) ? next.health : {};
        const localHealth = localBefore.health || {};
        // A snapshot from an older writer may omit goal settings entirely. An
        // explicit remote value (including null or 0) is not an omission.
        for (const key of ['weeklyGoalSessions', 'bodyPlan', 'weightPlan', 'dietGoal']) {
            if (!Object.hasOwn(remoteHealth, key) && Object.hasOwn(localHealth, key)) remoteHealth[key] = localHealth[key];
        }
        next.health = remoteHealth;
        this.normalizeStage(next);
        if (!next.aiCipher && localBefore.aiCipher) next.aiCipher = localBefore.aiCipher;
        if (!next.encryptedAi && localBefore.encryptedAi) next.encryptedAi = localBefore.encryptedAi;
        if (next.aiCipher?.payload && !next.encryptedAi) next.encryptedAi = next.aiCipher.payload;
        
        const entities = Object.keys(this.remoteEntityMapFromDb(next));
        
        for (let i = 0; i < entities.length; i++) {
            const entity = entities[i];
            const localRef = this.getEntityRef(localBefore, entity);
            const remoteRef = this.getEntityRef(next, entity);
            if (!localRef || !remoteRef) continue;
            
            if (entity === 'dailyActivity' && window.syncPure?.mergeDailyActivityLists) remoteRef.set(window.syncPure.mergeDailyActivityLists(localRef.get(), remoteRef.get()));
            else if (entity === 'bodyGoalDrafts') remoteRef.set(this.mergeBodyGoalDraftLists(localRef.get(), remoteRef.get()));
            else if (entity === 'healthProfile') remoteRef.set(this.mergeHealthProfileLists(localRef.get(), remoteRef.get()));
            else remoteRef.set(this.mergeRecordLists(localRef.get(), remoteRef.get(), next));
        }
        this.normalizeStage(next);
        this.fieldSettingsPolicy().preserveLocalSyncPreferences(localBefore, next);
        return next;
    },

    s3ObjectKey(remotePath) {
        const pure = window.syncPure || {};
        const prefix = this.isIsolatedSpace() ? `${this.S3_PREFIX}/sol-v2` : this.S3_PREFIX;
        return pure.buildS3ObjectKey
            ? pure.buildS3ObjectKey(remotePath, prefix)
            : `${prefix}/${String(remotePath || '').replace(/^\/+/, '')}`;
    },

    remoteReadSources() {
        if (this.isIsolatedSpace()) return [{ key: 'isolated-v2', label: '独立空间', options: {} }];
        if (data.cfg.mode === 's3') {
            return [
                { key: 's3:prefixed', label: 'rehab目录', options: { s3Root: false } },
                { key: 's3:root', label: '根目录', options: { s3Root: true } }
            ];
        }
        return [{ key: data.cfg.mode || 'local', label: '默认目录', options: {} }];
    },

    async s3Req(method, remotePath, body = null, extraHeaders = {}, options = {}) {
        this.guardRequest(method, remotePath, options);
        return window.syncAdapters.s3Req(this, method, remotePath, body, extraHeaders, options);
    },

    davRoot() {
        return window.syncAdapters.davRoot();
    },

    davUrl(remotePath) {
        return window.syncAdapters.davUrl(remotePath);
    },

    basicAuth(user, pass) {
        return window.syncAdapters.basicAuth(user, pass);
    },

    davHeaders(extraHeaders = {}) {
        return window.syncAdapters.davHeaders(extraHeaders);
    },

    async davReq(method, remotePath, body = null, extraHeaders = {}) {
        this.guardRequest(method, remotePath);
        return window.syncAdapters.davReq(method, remotePath, body, extraHeaders);
    },

    async syncReq(method, remotePath, body = null, extraHeaders = {}, options = {}) {
        if(this.isAppendSpace()){
            const {requestAppendInbox}=await import('./storage/s3-append-dispatch-pure.js');
            return requestAppendInbox(this,data,method,remotePath);
        }
        this.guardRequest(method, remotePath, options);
        if (data.cfg.mode === 's3') return this.s3Req(method, remotePath, body, extraHeaders, options);
        if (data.cfg.mode === 'webdav') return this.davReq(method, remotePath, body, extraHeaders);
        throw new Error('请先选择并保存同步方式');
    },

    async fetchJson(remotePath, allow404 = false, options = {}) {
        const res = await this.syncReq('GET', remotePath, null, {}, options);
        if (res.status === 404 && allow404) return { data: null, etag: '' };
        if (!res.ok) throw new Error(`远端读取失败(${remotePath}): ${res.status}`);
        const etag = res.headers.get('ETag') || '';
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        // Read results are operation-local. A later GET must never authorize an older PUT.
        if (this._activeTarget) this.assertTarget();
        if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('云端 JSON 对象无效');
        return { data, etag };
    },

    async queueFreshPush(reason, captured) {
        this.assertTarget();
        const snapshot = captured.snapshot;
        this.getSyncMeta(snapshot).pendingQueue = [{ kind: 'fresh-push', scope: this._scope, reason, queuedAt: Date.now() }];
        // Preserve the original operation's error if this local receipt also fails.
        try { await this.commitLocal(captured, snapshot, true); }
        catch (error) { this.debugEvent('queue:local-receipt-failed', { error }); }
    },

    async delay(ms) {
        await new Promise(resolve => setTimeout(resolve, ms));
    },

    async withRetry(fn, opts = {}) {
        const retries = Number(opts.retries ?? this.RETRY_DEFAULTS.retries);
        for (let attempt = 1; attempt <= retries; attempt++) {
            try {
                return await fn();
            } catch (error) {
                if (!isRetryableError(error) || attempt >= retries) throw error;
                this.setStatus('syncing', `重试中… (${attempt}/${retries})`);
                await this.delay(computeRetryDelay(attempt, opts));
            }
        }
    },

    async writeJson(remotePath, payload, base = null) {
        this.assertTarget();
        if (base?.data && !this.strongETag(base.etag)) throw new Error('云端清单没有可用的强 ETag，已停止写入');
        const headers = base?.data ? { 'If-Match': base.etag } : { 'If-None-Match': '*' };
        const res = await this.syncReq('PUT', remotePath, JSON.stringify(payload), headers);
        this.assertTarget();
        if (res.status === 412 || res.status === 409) throw new Error('写入冲突，旧清单不会重放，请重新同步');
        if (!res.ok) throw Object.assign(new Error(`远端写入失败: ${res.status}`), { status: res.status });
        return res.headers.get('ETag') || '';
    },

    async processRetryQueue() {
        if(this.isAppendSpace()){
            if(!data.db.syncMeta?.appendReceipt||data.db.syncMeta.appendNeedsReview)return {attempted:0,remaining:0};
            const result=await this.pushChanges({quiet:true});
            return {attempted:1,remaining:result?.ok?0:1};
        }
        const queue = data.db.syncMeta?.pendingQueue || [];
        if (!this.isIsolatedSpace() || this._activeTarget || this._configSaving || !queue.length) return { attempted: 0, remaining: queue.length };
        const target = this.targetIdentity();
        const scope = await this.sha256(target);
        if (target !== this.targetIdentity() || !queue.some(i => i?.kind === 'fresh-push' && i.scope === scope)) {
            return { attempted: 0, remaining: queue.length };
        }
        await this.pushChanges({ quiet: true });
        return { attempted: 1, remaining: data.db.syncMeta?.pendingQueue?.length || 0 };
    },

    recordRevision(entity, item) {
        const ts = Number(item.updatedAt || 0);
        const title = entity === 'aiAdviceChat' && window.syncPure?.readCoachTitle?.(item);
        if (title) return JSON.stringify([ts,title]);
        if (entity === 'dailyActivity') return JSON.stringify([ts, !!item.deleted, item.observedAt, item.steps, item.walkingAvgHeartRate, item.floors, item.distanceMeters, item.exerciseMinutes, item.activeCaloriesKcal]);
        const statuses = entity === 'rehabWeekly' ? item.actions?.map(a => [a.prescriptionActionId, a.status]) : null;
        return item.deleted || item.status || statuses ? JSON.stringify([ts, !!item.deleted, item.status, statuses]) : ts;
    },

    async collectChanges(previous = {}, db) {
        db ||= (await this.captureLocal()).snapshot;
        const changes = {}, versions = {};
        const entities = this.remoteEntityMapFromDb(db);
        for (const [entity, records] of Object.entries(entities)) {
            // Compare the last published revision of each local record, not remote clocks.
            const byId = versions[entity] = Object.create(null);
            changes[entity] = records.filter(item => {
                if (!item) return false;
                const id = item.id || entity;
                const revision = this.recordRevision(entity, item);
                byId[id] = revision;
                return revision !== previous[entity]?.[id];
            });
        }
        return { changes, versions };
    },

    snapshotItemCounts(snapshotData = {}) {
        const pure = window.syncPure || {};
        if (typeof pure.countSnapshotItems === 'function') return pure.countSnapshotItems(snapshotData);
        if (snapshotData?.itemCounts && typeof snapshotData.itemCounts === 'object') return { ...snapshotData.itemCounts };
        const dbObj = snapshotData?.db && typeof snapshotData.db === 'object' && !Array.isArray(snapshotData.db)
            ? snapshotData.db
            : snapshotData;
        const health = dbObj?.health || {};
        return {
            actions: dbObj?.actions?.length || 0,
            routines: dbObj?.routines?.length || 0,
            history: dbObj?.history?.length || 0,
            dailyPlans: dbObj?.dailyPlans?.length || 0,
            workoutDrafts: dbObj?.workoutDrafts?.length || 0,
            prescriptionActions: health.prescriptionActions?.length || 0,
            food: health.foodLogs?.length || 0,
            ...(Array.isArray(health.dailyActivity) ? { dailyActivity: health.dailyActivity.length } : {}),
            exercise: health.exerciseLogs?.length || 0,
            weight: health.weights?.length || 0,
            rehabWeekly: health.rehabWeekly?.length || 0,
            advice: health.aiAdviceChat?.length || 0,
            aiInsightCache: health.aiInsightCache ? 1 : 0
        };
    },

    compareSnapshotCountDrop(localCounts = {}, remoteCounts = {}, dropRatio = 0.5) {
        const pure = window.syncPure || {};
        if (typeof pure.compareSnapshotCountDrop === 'function') {
            return pure.compareSnapshotCountDrop(localCounts, remoteCounts, dropRatio);
        }
        const warns = [];
        const keys = new Set([...Object.keys(localCounts || {}), ...Object.keys(remoteCounts || {})]);
        for (const key of keys) {
            const remote = Number(remoteCounts?.[key] || 0);
            const local = Number(localCounts?.[key] || 0);
            if (remote > 0 && local < remote * dropRatio) warns.push({ entity: key, remote, local });
        }
        return warns;
    },

    formatSnapshotDropWarning(warns) {
        return (warns || []).map(w => `${w.entity}: 本地 ${w.local} / 云端 ${w.remote}`).join('；');
    },

    async readSnapshot(manifest) {
        const result = await this.withRetry(() => this.fetchJson(manifest.snapshotPath || this.REMOTE_SNAPSHOT, true));
        const snapshot = result.data;
        if ((manifest.snapshotTs || manifest.snapshotHash) && (!snapshot || !Object.keys(snapshot).length)) {
            throw new Error('清单引用的快照缺失');
        }
        if (manifest.snapshotHash && await this.sha256(JSON.stringify(snapshot)) !== manifest.snapshotHash) {
            throw new Error('清单与快照校验不一致');
        }
        return snapshot;
    },

    fieldSettingsPolicy() {
        const policy = window.syncPure;
        if (!policy?.strictPortableProjection || !policy.applyStrictPortableProjection || !policy.stableFieldValue ||
            !policy.isStrictPortableDefault || !policy.auditPreferenceFields || !policy.auditSyncRootFields || !policy.preserveLocalSyncPreferences ||
            !policy.classifySensitiveSettings || !policy.omitSensitiveSettings || !policy.safeSettingsView || !policy.preserveSensitiveSettingsOnPull || !policy.preserveExcludedRemoteSafeSettings || !policy.assertEncryptedSyncState) {
            throw new Error('同步字段策略尚未加载，请刷新后重新同步');
        }
        return policy;
    },

    strictQuarantine(db, remote = null) {
        const policy=this.fieldSettingsPolicy(), meta=this.getSyncMeta(db);
        const previous=meta.appendCredentialQuarantine || [];
        let ids=policy.classifySensitiveSettings(db,previous);
        if(remote)ids=policy.classifySensitiveSettings(remote,ids);
        if(ids.length)meta.appendCredentialQuarantine=ids;
        return {ids,changed:policy.stableFieldValue(previous)!==policy.stableFieldValue(ids)};
    },

    strictProjected(db, excluded = db?.syncMeta?.appendCredentialQuarantine||[]) {
        const policy=this.fieldSettingsPolicy();
        const view=policy.safeSettingsView(db,excluded).view;
        return policy.strictPortableProjection(view);
    },

    strictReceiptWithoutQuarantine(receipt,ids=[]) {
        if(!receipt)return null;
        const without=map=>Object.fromEntries(Object.entries(map).filter(([id])=>!ids.includes(id)));
        return {...receipt,local:without(receipt.local),remote:without(receipt.remote)};
    },

    portableSnapshotDb(snapshot) {
        return snapshot?.db && typeof snapshot.db === 'object' && !Array.isArray(snapshot.db) ? snapshot.db : snapshot;
    },

    async portableSettingsHashes(values) {
        const policy = this.fieldSettingsPolicy();
        const pairs = await Promise.all(Object.entries(values).map(async ([id, value]) =>
            [id, await this.sha256(policy.stableFieldValue(value))]));
        return Object.fromEntries(pairs);
    },

    portableSettingsReceipt(meta) {
        const receipt = meta?.portableSettingsReceipt;
        const hashMap = value => value && typeof value === 'object' && !Array.isArray(value)
            && Object.values(value).every(hash => /^[0-9a-f]{64}$/.test(hash));
        return receipt?.version === 1 && receipt.scope === this._scope && meta.solScope === this._scope
            && hashMap(receipt.local) && hashMap(receipt.remote) ? this.strictReceiptWithoutQuarantine(receipt,meta.appendCredentialQuarantine||[]) : null;
    },

    portableSettingsNeedReview(db, receipt) {
        if (!receipt) return true;
        const policy = this.fieldSettingsPolicy();
        const projected = this.strictProjected(db);
        return Object.entries(projected).some(([id, value]) => !Object.hasOwn(receipt.local, id) && !policy.isStrictPortableDefault(id, value))
            || Object.keys(receipt.local).some(id => !Object.hasOwn(projected, id));
    },

    newPortableReceipt(local, remote) {
        return { version: 1, scope: this._scope, local, remote };
    },

    async strictSettingsPushPlan(meta, base, manifest, captured) {
        const policy = this.fieldSettingsPolicy();
        const quarantine=this.strictQuarantine(captured.snapshot);
        let localValues = this.strictProjected(captured.snapshot);
        let localHashes = await this.portableSettingsHashes(localValues);
        const latest = meta.appliedManifest === await this.sha256(JSON.stringify(base.data));
        let receipt = this.portableSettingsReceipt(meta);
        let receiptChanged = quarantine.changed;
        if(receiptChanged&&receipt)meta.portableSettingsReceipt=receipt;
        if (!receipt) {
            // First upgraded run: establish a baseline only from the previous
            // exact, verified cloud receipt and its actual snapshot. Don't
            // turn an existing unclassified local preference into a new write.
            if (!latest) return { needsReview: true, dirty: [] };
            const remote = this.portableSnapshotDb(await this.readSnapshot(manifest));
            if (!remote) return { needsReview: true, dirty: [] };
            const reviewed=this.strictQuarantine(captured.snapshot,remote);
            receiptChanged ||= reviewed.changed;
            localValues=this.strictProjected(captured.snapshot,reviewed.ids);
            localHashes=await this.portableSettingsHashes(localValues);
            const remoteHashes = await this.portableSettingsHashes(this.strictProjected(remote,reviewed.ids));
            const mismatch = Object.keys(remoteHashes).some(id => localHashes[id] !== remoteHashes[id])
                || Object.keys(localValues).some(id => !Object.hasOwn(remoteHashes, id) && !policy.isStrictPortableDefault(id, localValues[id]));
            if (mismatch) return { needsReview: true, dirty: [] };
            receipt = this.newPortableReceipt(localHashes, remoteHashes);
            meta.portableSettingsReceipt = receipt;
            receiptChanged = true;
        }
        const dirty = [];
        let needsReview = false;
        const nextLocal = { ...receipt.local };
        for (const [id, hash] of Object.entries(localHashes)) {
            if (receipt.local[id] === hash) continue;
            if (!Object.hasOwn(receipt.local, id)) {
                // A new registry key or a materialized default is not evidence
                // of deliberate editing. An actual pull can establish it.
                if (!policy.isStrictPortableDefault(id, localValues[id])) needsReview = true;
                else if (latest && !Object.hasOwn(receipt.remote, id)) {
                    // This known default was materialized after an exact receipt
                    // that already established absence from the remote snapshot.
                    // A later edit can now be recognized, without uploading it.
                    nextLocal[id] = hash;
                    receiptChanged = true;
                }
                continue;
            }
            if (receipt.remote[id] === hash) {
                nextLocal[id] = hash;
                receiptChanged = true;
            } else dirty.push(id);
        }
        if (Object.keys(receipt.local).some(id => !Object.hasOwn(localHashes, id))) needsReview = true;
        if (receiptChanged) meta.portableSettingsReceipt = this.newPortableReceipt(nextLocal, receipt.remote);
        return { dirty, needsReview, latest, receiptChanged, receipt, localValues, localHashes };
    },

    async strictSettingsPullPlan(local, snapshot, next, options = {}) {
        const policy = this.fieldSettingsPolicy();
        const excluded=local.syncMeta?.appendCredentialQuarantine||[];
        const localValues = this.strictProjected(local,excluded);
        const remoteValues = this.strictProjected(this.portableSnapshotDb(snapshot) || {},excluded);
        const localHashes = await this.portableSettingsHashes(localValues);
        const remoteHashes = await this.portableSettingsHashes(remoteValues);
        const receipt = this.portableSettingsReceipt(local.syncMeta);
        const pendingLocal = new Set(), conflicts = [], additions = [];
        const selected = {};
        for (const id of new Set([...Object.keys(localValues), ...Object.keys(remoteValues)])) {
            if (!Object.hasOwn(remoteValues, id)) {
                // Legacy writer omitted this setting. Omission isn't a delete
                // nor proof of a user change. Keep the local value.
                if (Object.hasOwn(localValues, id)) selected[id] = localValues[id];
                if (receipt && Object.hasOwn(receipt.local, id)) {
                    if (localHashes[id] !== receipt.local[id]) pendingLocal.add(id);
                } else if (Object.hasOwn(localValues, id) && !policy.isStrictPortableDefault(id, localValues[id])) additions.push(id);
                continue;
            }
            if (!Object.hasOwn(localValues, id) || localHashes[id] === remoteHashes[id]) {
                selected[id] = remoteValues[id];
                continue;
            }
            const known = receipt && Object.hasOwn(receipt.local, id);
            if (!known) {
                // A clean client can adopt remote settings; a populated,
                // different setting without causal evidence needs a choice.
                if (policy.isStrictPortableDefault(id, localValues[id])) selected[id] = remoteValues[id];
                else conflicts.push(id);
                continue;
            }
            const localChanged = localHashes[id] !== receipt.local[id];
            const remoteChanged = remoteHashes[id] !== receipt.remote[id];
            if (!localChanged) selected[id] = remoteValues[id];
            else if (!remoteChanged) { selected[id] = localValues[id]; pendingLocal.add(id); }
            else conflicts.push(id);
        }
        if (additions.length) {
            const title = '云端旧快照未记录以下本机业务设置：' + additions.join('、');
            if (options.quiet || typeof confirm !== 'function' || !confirm(title + '\n确定保留本机设置并在下一次同步上传；取消则中止拉取。')) {
                throw new Error(title + '。已保留本机，请手动拉取并核对');
            }
            for (const id of additions) pendingLocal.add(id);
        }
        if (conflicts.some(id => id === 'top:planAdjustments' || id === 'health:foodAliasGroups')) {
            throw new Error('计划调整或食物别名两端均有尚未核对的记录，本机未更改。请保留两端备份并人工合并后再拉取');
        }
        if (conflicts.length) {
            const title = '以下业务设置在本机和云端存在无法自动判断的差异：' + conflicts.join('、');
            if (options.quiet || typeof confirm !== 'function') {
                throw new Error(title + '。本机未更改，请手动拉取并选择保留本机或使用云端设置');
            }
            const useLocal = confirm(title + '\n确定：保留本机这些设置（其他数据仍正常合并）。\n取消：选择是否使用云端设置。');
            if (!useLocal && !confirm('确定使用云端上述设置？取消则中止拉取，本机数据不变。')) {
                throw new Error('用户取消设置冲突审阅，本机数据未修改');
            }
            for (const id of conflicts) {
                selected[id] = useLocal ? localValues[id] : remoteValues[id];
                if (useLocal) pendingLocal.add(id);
            }
        }
        policy.applyStrictPortableProjection(next, selected);
        // The caller normalizes before calculating the acknowledged local
        // hashes. Only explicit retained edits remain dirty for the next push.
        return { remoteHashes, pendingLocal, receipt };
    },

    async finishStrictSettingsPull(next, plan) {
        const localHashes = await this.portableSettingsHashes(this.strictProjected(next));
        for (const id of plan.pendingLocal) {
            // Explicitly keep the old baseline to retain a pending local edit,
            // except a true conflict choice where the user has now reviewed
            // the current remote value. Its hash becomes the comparison base.
            const old = plan.receipt?.local[id];
            if (Object.hasOwn(plan.remoteHashes, id)) localHashes[id] = plan.remoteHashes[id];
            else if (old) localHashes[id] = old;
            // An explicitly reviewed new field, absent from the old protocol,
            // remains a local edit, not a false acknowledgment of mirroring.
            else localHashes[id] = await this.sha256('rehab-portable-absent-v1');
        }
        return this.newPortableReceipt(localHashes, plan.remoteHashes);
    },

    portableSettingsPolicyInput(snapshot, excluded=[]) {
        const policy = this.fieldSettingsPolicy(), db = this.portableSnapshotDb(snapshot);
        const result = {};
        policy.applyStrictPortableProjection(result, this.strictProjected(db || {},excluded));
        if (db?.syncMeta) result.syncMeta = { solScope: db.syncMeta.solScope, portableSettingsReceipt: db.syncMeta.portableSettingsReceipt, appendCredentialQuarantine: db.syncMeta.appendCredentialQuarantine };
        return result;
    },

    strictProtectedKeys() {
        return ['aiProfiles','aiActiveId','aiRequestTimeoutMs','aiTaskRoutes','aiSearchConfig','aiTrash'];
    },

    strictNonportablePending(local, snapshot) {
        const stable = this.fieldSettingsPolicy().stableFieldValue;
        // Separately managed integration config must not be falsely acknowledged.
        const excluded=local?.syncMeta?.appendCredentialQuarantine||[];
        return this.strictProtectedKeys().some(k => !excluded.includes('top:'+k)&&stable(local[k]) !== stable(snapshot[k]));
    },

    preserveStrictPendingConfig(local, next) {
        for (const key of this.strictProtectedKeys()) {
            if (Object.hasOwn(local, key) && local[key] !== undefined) next[key] = JSON.parse(JSON.stringify(local[key]));
            else delete next[key];
        }
    },

    async strictSettingsSnapshot(captured, remote, plan, excluded=[]) {
        const policy = this.fieldSettingsPolicy();
        const old = this.portableSnapshotDb(remote);
        if (!old || typeof old !== 'object' || Array.isArray(old)) throw Error('设置同步需要完整云端快照，请先拉取');
        for (const source of [captured.snapshot, old]) {
            const audit = policy.auditPreferenceFields(source);
            const root = policy.auditSyncRootFields(source);
            if (audit.unknownPrefs.length || audit.unknownBridge.length || root.unknownTop.length || root.unknownHealth.length) {
                throw new Error('存在尚未分类的业务或偏好字段（顶层 ' + root.unknownTop.length
                    + '，健康 ' + root.unknownHealth.length + '，偏好 ' + audit.unknownPrefs.length
                    + '，健康桥 ' + audit.unknownBridge.length + '），已暂停自动重建。请保留本机备份并审阅兼容字段');
            }
        }
        const remoteHashes = await this.portableSettingsHashes(this.strictProjected(old,excluded));
        if (policy.stableFieldValue(remoteHashes) !== policy.stableFieldValue(this.strictReceiptWithoutQuarantine(plan.receipt,excluded).remote)) {
            throw new Error('云端设置快照已改变，请先完整拉取并审阅设置；本机修改仍保留');
        }
        const snapshotDb = this.remoteSnapshotDb(old);
        // Rebuild from the acknowledged prior snapshot and complete record
        // authority. This preserves remote nonportable/unknown config and
        // avoids exporting a newly materialized local-only/default preference.
        const current = this.remoteEntityMapFromDb(captured.snapshot);
        for (const [entity, records] of Object.entries(current)) {
            this.getEntityRef(snapshotDb, entity).set(JSON.parse(JSON.stringify(records)));
        }
        if (captured.snapshot.aiCipher) {
            snapshotDb.encryptedAi = captured.snapshot.aiCipher.deleted || captured.snapshot.aiCipher.deletedAt ? null : captured.snapshot.aiCipher.payload || null;
        }
        policy.applyStrictPortableProjection(snapshotDb, Object.fromEntries(plan.dirty.filter(id=>!excluded.includes(id)).map(id => [id, plan.localValues[id]])));
        snapshotDb.schemaVersion = Math.max(Number(snapshotDb.schemaVersion || 0), Number(captured.snapshot.schemaVersion || data.SCHEMA_VERSION || 2));
        return snapshotDb;
    },

    async publishSnapshot(base, manifest, captured, settingsPlan = null) {
        const remote = await this.readSnapshot(manifest);
        const meta = this.getSyncMeta(captured.snapshot);
        if ((remote && !base.data) || base.data && meta.appliedManifest !== await this.sha256(JSON.stringify(base.data))) {
            throw new Error('当前设备尚未完整拉取最新清单，已阻止自动全量覆盖');
        }
        const excluded=this.strictQuarantine(captured.snapshot,this.portableSnapshotDb(remote)).ids;
        const snapshotDb = settingsPlan ? await this.strictSettingsSnapshot(captured, remote, settingsPlan, excluded) : this.remoteSnapshotDb(captured.snapshot,excluded);
        this.fieldSettingsPolicy().preserveExcludedRemoteSafeSettings(this.portableSnapshotDb(remote),snapshotDb,excluded);
        if (remote) {
            const warns = this.compareSnapshotCountDrop(this.snapshotItemCounts(snapshotDb), this.snapshotItemCounts(remote));
            if (warns.length) throw new Error(`已阻止自动全量覆盖：${this.formatSnapshotDropWarning(warns)}`);
        }
        const snapshotTs = this.incrementalWindowTs(manifest.lastIncrementalTs);
        const snapshotPath = `snapshot-${this.randomId()}.json`;
        this.fieldSettingsPolicy().assertEncryptedSyncState(snapshotDb);
        const snapshotHash = await this.sha256(JSON.stringify(snapshotDb));
        const { versions } = await this.collectChanges({}, snapshotDb);
        const next = {
            snapshotTs, snapshotPath, snapshotHash, lastIncrementalTs: snapshotTs,
            schemaVersion: Number(data.SCHEMA_VERSION || 2), entities: {}
        };
        const policy = this.fieldSettingsPolicy();
        const settingsReceipt = this.newPortableReceipt(
            await this.portableSettingsHashes(this.strictProjected(captured.snapshot,excluded)),
            await this.portableSettingsHashes(this.strictProjected(snapshotDb,excluded)));
        // Local-only/credential-oriented config did not participate in a
        // settings-triggered rebuild. Preserve any outstanding unsent work.
        const deferred = settingsPlan && this.strictNonportablePending(captured.snapshot, snapshotDb);
        await this.ensureConditionalWrites();
        await this.withRetry(async () => {
            await this.assertCaptureTrusted(captured);
            return this.writeJson(snapshotPath, snapshotDb);
        });
        await this.commitManifest(base, next, versions, captured, { settingsReceipt, nonportablePending: Boolean(deferred), coverDebt: !deferred });
        this.setStatus('cloud', settingsPlan ? (deferred ? '业务设置同步完成；其他配置或全量专属记录仍需单独处理' : '业务设置同步完成') : '全量备份完成');
    },

    async commitManifest(base, next, versions, captured, options = {}) {
        const meta = this.getSyncMeta(captured.snapshot);
        const caughtUp = !base.data || meta.appliedManifest === await this.sha256(JSON.stringify(base.data));
        const hash = await this.sha256(JSON.stringify(next));
        try {
            await this.withRetry(async () => {
                await this.assertCaptureTrusted(captured);
                return this.writeJson(this.REMOTE_MANIFEST, next, base);
            });
        } catch (e) {
            // An ambiguous response may already have committed. Re-read next time; never
            // substitute a newer ETag into this transaction's manifest.
            await this.queueFreshPush('manifest_commit_failed', captured);
            throw e;
        }
        this.assertTarget();
        meta.lastSyncAt = Date.now();
        meta.lastIncrementalTs = next.lastIncrementalTs;
        if (caughtUp) meta.appliedManifest = hash;
        if (options.settingsReceipt && caughtUp) {
            meta.portableSettingsReceipt = options.settingsReceipt;
            if (options.nonportablePending) meta.portableSettingsNonportablePending = true;
            else delete meta.portableSettingsNonportablePending;
        }
        meta.uploadedVersions = versions;
        meta.pendingQueue = [];
        try { await this.commitLocal(captured, captured.snapshot, true); }
        catch (error) { throw new Error('云端清单可能已提交，但本机同步回执未保存，请刷新后拉取核对：' + error.message); }
        if (options.coverDebt !== false && !meta.portableSettingsNonportablePending) window.dataSyncDebt?.cover(data, captured.debt);
    },

    markAppendRestore(owner,list,record) {
            if(this.isAppendSpace()){
                const receipt=owner.db?.syncMeta?.appendReceipt;
                if(receipt){
                    const entry=Object.entries(this.remoteEntityMapFromDb(owner.db)).find(([,rows])=>rows===list);
                    const key=entry?JSON.stringify([entry[0],record.id]):'';
                    const tombstones=receipt.tombstones?.[key];
                    if(tombstones?.length){
                        owner.db.syncMeta.appendRestoreIntents ||= {};
                        owner.db.syncMeta.appendRestoreIntents[key]={scope:receipt.scope,tombstones:[...tombstones]};
                    }
                }
            }
    },

    async appendOperation(mode, options = {}) {
        const {dispatchAppendOperation}=await import('./storage/s3-append-dispatch-pure.js');
        return dispatchAppendOperation(this,data,mode,options);
    },

    async fullBackup() {
        if (this.isAppendSpace()) throw new Error('追加空间不支持旧式全量重建，请使用追加上传');
        return this.runScoped(async () => {
            const captured = await this.captureLocal();
            const base = await this.fetchJson(this.REMOTE_MANIFEST, true);
            await this.publishSnapshot(base, this.ensureManifestShape(base.data), captured);
        });
    },

    async pushChanges(options = {}) {
        if(this.isAppendSpace())return this.appendOperation('push',options);
        const started = Date.now();
        try {
            return await this.runScoped(async () => {
                this.setStatus('syncing', '正在上传增量变更');
                const captured = await this.captureLocal();
                const base = await this.withRetry(() => this.fetchJson(this.REMOTE_MANIFEST, true));
                const manifest = this.ensureManifestShape(base.data);
                if (!base.data) return this.publishSnapshot(base, manifest, captured);
                const meta = this.getSyncMeta(captured.snapshot);
                const { changes, versions } = await this.collectChanges(meta.uploadedVersions, captured.snapshot);
                const entities = Object.keys(changes).filter(entity => changes[entity].length > 0);
                if(changes.aiCipher?.length)this.fieldSettingsPolicy().assertEncryptedSyncState(captured.snapshot);
                const settingsPlan = await this.strictSettingsPushPlan(meta, base, manifest, captured);
                if (settingsPlan.dirty.length) {
                    if (!settingsPlan.latest || settingsPlan.needsReview) throw new Error('设置存在未同步修改，已保留本机。请先完整拉取并审阅云端设置');
                    return this.publishSnapshot(base, manifest, captured, settingsPlan);
                }
                if (!entities.length && settingsPlan.needsReview)
                    throw new Error('尚未核对同步设置，请先手动完整拉取。本机数据未更改');
                if (!entities.length) {
                    await this.assertCaptureTrusted(captured);
                    if (meta.pendingQueue.length || settingsPlan.receiptChanged) {
                        meta.pendingQueue = [];
                        await this.commitLocal(captured, captured.snapshot, true);
                    }
                    if (!meta.portableSettingsNonportablePending) window.dataSyncDebt?.cover(data, captured.debt);
                    this.setStatus('cloud', meta.portableSettingsNonportablePending
                        ? '业务数据已同步，其他配置仍需按独立流程处理' : '没有待上传的增量变更');
                    return;
                }
                const keys = this.replayKeys(manifest);
                if (keys.length + entities.length > this.MAX_REPLAY_KEYS) {
                    throw new Error('云端增量过多，请先拉取，再主动重建快照');
                }
                const ts = this.incrementalWindowTs(Math.max(manifest.lastIncrementalTs, manifest.snapshotTs, keys.at(-1)?.ts || 0));
                await this.ensureConditionalWrites();
                for (const entity of entities) {
                    const path = `${this.REMOTE_INCREMENTAL_DIR}/${entity}/${ts}.json`;
                    const payload = { ts, entity, records: changes[entity] };
                    try {
                        await this.withRetry(async () => {
                            await this.assertCaptureTrusted(captured);
                            return this.writeJson(path, payload);
                        });
                    } catch (e) {
                        await this.queueFreshPush('incremental_upload_failed', captured);
                        throw e;
                    }
                    const info = manifest.entities[entity] || { windows: [] };
                    info.windows = [...info.windows, ts];
                    info.lastTs = ts;
                    info.count = info.windows.length;
                    manifest.entities[entity] = info;
                }
                manifest.lastIncrementalTs = ts;
                await this.commitManifest(base, manifest, versions, captured, { coverDebt: !settingsPlan.needsReview });
                // Compaction must be explicit and follow a complete pull; never publish
                // an incomplete snapshot just because the local clock looks newer.
                if (keys.length + entities.length >= this.COMPACTION_THRESHOLD) {
                    this.setStatus('cloud', settingsPlan.needsReview ? '记录增量已上传，设置仍需先完整拉取核对' : '增量上传完成，未自动重建快照');
                    return;
                }
                try {
                    const ymd = new Date().toISOString().slice(0, 10);
                    if (window.backup?.buildArchive && meta.lastArchiveDate !== ymd) {
                        const archiveCapture = await this.captureLocal();
                        const { blob, filename, checksum } = await window.backup.buildArchive({ omitSyncMeta: true, restoreSnapshot: captured.snapshot });
                        const remotePath = `backup/${ymd.replaceAll('-', '/')}/${filename}`;
                        await this.withRetry(async () => {
                            await this.assertCaptureTrusted(archiveCapture);
                            return this.writeRawBlob(remotePath, blob, 'application/gzip');
                        });
                        const archiveMeta = this.getSyncMeta(archiveCapture.snapshot);
                        archiveMeta.lastArchiveDate = ymd;
                        archiveMeta.lastArchiveChecksum = checksum;
                        await this.commitLocal(archiveCapture, archiveCapture.snapshot, true);
                    }
                } catch (e) {
                    console.warn('daily archive failed', e);
                }
                this.setStatus('cloud', settingsPlan.needsReview ? '记录增量已上传，设置仍需先完整拉取核对' : `增量上传完成（${entities.length} 个实体）`);
                this.debugEvent('push:success', { changedEntities: entities, elapsedMs: Date.now() - started });
            });
        } catch (e) {
            this.setStatus('error', `增量上传失败: ${e.message}`);
            this.debugEvent('push:failed', { elapsedMs: Date.now() - started, error: e });
            if (!options.quiet) alert(`增量上传失败: ${e.message}`);
            if (options.rethrow) throw e;
            return { ok: false, reason: e.message };
        }
    },

    async pullChanges(options = {}) {
        if(this.isAppendSpace())return this.appendOperation('pull',options);
        const started = Date.now();
        try {
            this.assertTarget();
            if (window.workout?.isPlaying && !options.forceDuringActiveWorkout) {
                this._pendingRemotePull = true;
                this.setStatus('isolated', '训练进行中，远端更新已排队等待结束后应用');
                return { deferred: true };
            }
            return await this.runScoped(async () => {
                this.setStatus('syncing', '正在拉取独立空间');
                const captured = await this.captureLocal();
                const base = await this.withRetry(() => this.fetchJson(this.REMOTE_MANIFEST, true));
                if (!base.data) {
                    this.setStatus('isolated', '独立空间暂无已发布清单，本地数据未改动');
                    return { ok: false, reason: 'empty' };
                }
                const manifest = this.ensureManifestShape(base.data);
                const hash = await this.sha256(JSON.stringify(base.data));
                const local = captured.snapshot.syncMeta;
                const quarantine=this.strictQuarantine(captured.snapshot);
                if (!quarantine.changed && manifest.snapshotPath && local?.solScope === this._scope && local?.appliedManifest === hash && !local.portableSettingsNonportablePending && !this.portableSettingsNeedReview(captured.snapshot, this.portableSettingsReceipt(local))) {
                    await this.assertCaptureTrusted(captured);
                    this.setStatus('cloud', '清单未变化，无需重复拉取');
                    this.triggerHealthBridgeCheck?.();
                    return { ok: true, unchanged: true };
                }
                const snapshot = await this.readSnapshot(manifest);
                if(snapshot)this.fieldSettingsPolicy().assertEncryptedSyncState(this.portableSnapshotDb(snapshot));
                const staged = [];
                for (const { entity, ts } of this.replayKeys(manifest)) {
                    const path = `${this.REMOTE_INCREMENTAL_DIR}/${entity}/${ts}.json`;
                    const { data: inc } = await this.withRetry(() => this.fetchJson(path));
                    if (inc?.entity !== entity || inc?.ts !== ts || !Array.isArray(inc?.records)
                        || inc.records.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
                        throw new Error('清单引用的增量缺失或内容不一致');
                    }
                    if(entity==='aiCipher')for(const item of inc.records)this.fieldSettingsPolicy().assertEncryptedSyncState({aiCipher:item});
                    staged.push(inc);
                }
                if (!snapshot && !staged.length) throw new Error('清单没有可用快照或增量');
                const { versions } = await this.collectChanges({}, snapshot || {});
                for (const { entity, records } of staged) {
                    for (const item of records) versions[entity][item.id || entity] = this.recordRevision(entity, item);
                }
                this.assertTarget();
                // Every reference is validated before detached merging. Commit
                // complete business rows AND cursor in one native transaction.
                // Take settings evidence from the raw, hash-verified snapshot
                // before applySnapshot can materialize defaults or merge aliases.
                const excluded=this.strictQuarantine(captured.snapshot,this.portableSnapshotDb(snapshot)).ids;
                const rawSettings = snapshot ? this.portableSettingsPolicyInput(snapshot,excluded) : null;
                const beforeSettings = this.portableSettingsPolicyInput(captured.snapshot,excluded);
                const preservePendingConfig = local?.solScope === this._scope && local.portableSettingsNonportablePending;
                const pendingConfig = preservePendingConfig && (!snapshot || this.strictNonportablePending(captured.snapshot, this.portableSnapshotDb(snapshot)));
                const next = snapshot ? await this.applySnapshot(snapshot, captured.snapshot) : captured.snapshot;
                if (pendingConfig) this.preserveStrictPendingConfig(captured.snapshot, next);
                // An older incremental-only manifest contains no evidence of
                // portable settings at all. Keep previous receipt (if any)
                // and local settings; apply only its validated record deltas.
                const settingsPull = snapshot ? await this.strictSettingsPullPlan(beforeSettings, rawSettings, next, options) : null;
                for (const { entity, records } of staged) {
                    this.assertCaptureCurrent(captured);
                    await this.mergeEntityRecords(entity, records, next);
                }
                this.normalizeStage(next);
                const meta = this.getSyncMeta(next);
                if (settingsPull) meta.portableSettingsReceipt = await this.finishStrictSettingsPull(next, settingsPull);
                if (pendingConfig) meta.portableSettingsNonportablePending = true;
                else delete meta.portableSettingsNonportablePending;
                meta.sourceLastIncrementalTs['isolated-v2'] = manifest.lastIncrementalTs;
                meta.appliedManifest = hash;
                meta.uploadedVersions = versions;
                meta.lastSyncAt = Date.now();
                await this.commitLocal(captured, next);
                this.assertTarget();
                data.advice?.setActiveRecords?.(data.activeRecords(data.advice.workingSet), 'recent');
                if (typeof ai !== 'undefined') await ai.init({ saveData: false, renderData: false });
                data.render();
                this.setStatus('cloud', settingsPull ? '拉取完成' : '记录已拉取；云端尚无可核对业务设置快照');
                this.debugEvent('pull:success', { elapsedMs: Date.now() - started });
                this.triggerHealthBridgeCheck?.();
                return { ok: true };
            }, true);
        } catch (e) {
            this.setStatus('error', `拉取失败: ${e.message}`);
            this.debugEvent('pull:failed', { elapsedMs: Date.now() - started, error: e });
            if (!options.quiet) alert(`拉取失败: ${e.message}`);
            if (options.rethrow) throw e;
            return { ok: false, reason: e.message };
        }
    },

    triggerHealthBridgeCheck() {
        if (typeof window === 'undefined' || data.db?.prefs?.healthBridge?.mode === 'local-only') return;
        import('./src/features/records/tide-health-import.js')
            .then(m => m.checkHealthBridgeInbox?.({ host: window, data, silent: true }))
            .catch(() => {});
    },

    async verifyRemote() {
        if (data.cfg.mode === 'none') return { ok: false, reason: '未配置同步' };
        const target = this.targetIdentity();
        const isolated = this.isIsolatedSpace();
        for (const source of this.remoteReadSources()) {
            if (target !== this.targetIdentity()) throw new Error('配置已改变');
            const manifest = isolated ? this.ensureManifestShape((await this.fetchJson(this.REMOTE_MANIFEST, true)).data) : null;
            if (target !== this.targetIdentity()) throw new Error('配置已改变');
            const snapshot = manifest ? await this.readSnapshot(manifest) : (await this.fetchJson(this.REMOTE_SNAPSHOT, true, source.options)).data;
            if (!snapshot) continue;
            const body = JSON.stringify(snapshot);
            return { ok: true, hash: await this.sha256(body), size: body.length, snapshotTs: manifest?.snapshotTs || 0 };
        }
        return { ok: false, reason: '远端无快照' };
    },

    async fullRestore() {
        await this.pullChanges();
    },

    async push() {
        if(this.isAppendSpace())return this.appendOperation('push',{manual:true});
        await this.pushChanges();
    },

    async pull() {
        await this.fullRestore();
    },

    async autoBackup(reason = 'auto', intent) {
        if (intent && window.dataSyncDebt?.get(data)?.seq !== intent.seq) return;
        if (!this.isWritableSpace() || this._activeTarget || this._configSaving) return;
        if (data.cfg.mode === 's3') {
            const { endpoint, region, bucket, key, secret } = data.cfg.s3 || {};
            if (!endpoint || !region || !bucket || !key || !secret) return;
        }
        if (data.cfg.mode === 'webdav') {
            const { url } = data.cfg.dav || {};
            if (!url) return;
        }
        try {
            const target = this.targetIdentity();
            const scope = await this.sha256(target);
            const local = data.db.syncMeta;
            // Saving settings is not consent to seed a new destination. Require a successful
            // explicit backup or pull on this exact target before enabling background pushes.
            if (target !== this.targetIdentity() || this._activeTarget || this._configSaving || local?.solScope !== scope || !(this.isAppendSpace()?local.appendReceipt&&!local.appendNeedsReview:local.appliedManifest)
                || intent && window.dataSyncDebt?.get(data)?.seq !== intent.seq) return;
            if (intent && (data._dbDirty || data._persisting)) return window.dataSyncDebt.arm(data);
            if (intent && (data._adviceSending || data._adviceUnsavedReplies?.size)) return;
            if (intent) this.__attemptedIntent = intent.seq;
            this.debugEvent('autoBackup:start', { reason });
            await this.pushChanges({ quiet: true, rethrow: true });
            this.debugEvent('autoBackup:success', { reason });
        } catch (e) {
            this.debugEvent('autoBackup:failed', { reason, error: e });
            console.warn('Auto incremental backup failed', reason, e);
        }
    },

    async flushQueue() {
        await this.processRetryQueue();
    },

    async saveConfig() {
        if (this._activeTarget || this._probePath || this._configSaving) {
            alert('同步或配置保存进行中，请结束后重试');
            return { ok: false };
        }
        this._configSaving = true;
        clearTimeout(this.__pushTimer);
        this.__pushIntent = this.__pushTimer = null;
        try {
            const previous = this.targetIdentity();
            const previousCfg = JSON.stringify(data.cfg);
            const form = window.syncUi.readConfigForm(data.cfg);
            const nextCfg = {
                ...data.cfg, ...form,
                solSyncSpace: form.solSyncSpace === 'append-only-v3' && this.isAppendSpace(form) ? 'append-only-v3' : form.solSyncSpace === 'isolated-v2' ? 'isolated-v2' : 'legacy-readonly'
            };
            const captured = await this.captureLocal(true);
            if (JSON.stringify(data.cfg) !== previousCfg) throw new Error('配置已改变，请重新保存');
            const next = captured.snapshot;
            if (previous !== this.targetIdentity(nextCfg)) {
                const meta = this.getSyncMeta(next);
                const heldQueue = [...(Array.isArray(meta.heldQueue) ? meta.heldQueue : []), ...meta.pendingQueue];
                const appendMeta=this.isAppendSpace()||this.isAppendSpace(nextCfg)||meta.appendScopeArchive
                    ? await (await import('./storage/s3-append-scope-pure.js')).transitionAppendScope(this,previous,nextCfg,meta):{};
                next.syncMeta = { heldQueue, conflictLog: meta.conflictLog, pendingQueue: [], ...appendMeta,
                    ...(meta.appendCredentialQuarantine?{appendCredentialQuarantine:meta.appendCredentialQuarantine}:{}) };
            }
            // Same native transaction commits settings + scoped queue metadata.
            // No live target change, cloud PUT or success until durable ACK.
            await this.commitLocal(captured, next, true, nextCfg);
            this._verifiedTarget = '';
            try { this.toggleFields(nextCfg.mode); this.renderSpaceStatus(); }
            catch (error) { this.debugEvent('config:render-failed', { error }); }
            alert('配置已本地保存');
            return { ok: true };
        } catch (error) {
            alert('同步配置保存未确认：' + error.message);
            return { ok: false, reason: error.message };
        } finally {
            this._configSaving = false;
        }
    },

    setStatus(state, detail = '') {
        window.syncUi.setStatus(state, detail);
    },

    toggleFields(m) {
        window.syncUi.toggleFields(m);
    },

    renderSpaceStatus() {
        window.syncUi.renderSpaceControls?.(data.cfg);
        this.setStatus(data.cfg.mode === 'none' ? 'local' : this.isWritableSpace() ? 'isolated' : 'legacy', data.cfg.mode === 'none' ? '当前仅保存本地数据'
            : this.isAppendSpace()?'追加同步空间已配置，尚未同步':this.isIsolatedSpace() ? '独立空间已配置，尚未同步' : '旧空间只读，未启用自动上传');
    },

    initUI() {
        data.cfg.s3 = data.cfg.s3 || {};
        data.cfg.dav = data.cfg.dav || {};
        const mode = data.cfg.mode || 'none';
        window.syncUi.writeConfigForm(data.cfg);
        this.toggleFields(mode);
        this.renderSpaceStatus();
        window.dataSyncDebt?.arm(data);
        if (!this.__onlineBound) {
            this.__onlineBound = true;
            window.addEventListener('online', () => this.processRetryQueue());
            window.addEventListener('offline', () => this.setStatus('local', '网络离线'));
        }
    }
};

if (typeof window !== 'undefined') window.sync = sync;
