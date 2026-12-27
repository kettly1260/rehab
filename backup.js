// @ts-nocheck

async function sha256Hex(str) {
    const buf = new TextEncoder().encode(str);
    if (!globalThis.crypto?.subtle?.digest) return sha256HexFallback(buf);
    const h = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function sha256HexFallback(bytes) {
    const k = [
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    const h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    const msg = [...bytes, 0x80];
    while ((msg.length % 64) !== 56) msg.push(0);
    const bitLen = bytes.length * 8;
    const high = Math.floor(bitLen / 0x100000000);
    const low = bitLen >>> 0;
    msg.push((high >>> 24) & 255, (high >>> 16) & 255, (high >>> 8) & 255, high & 255);
    msg.push((low >>> 24) & 255, (low >>> 16) & 255, (low >>> 8) & 255, low & 255);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    const w = new Array(64);
    for (let i = 0; i < msg.length; i += 64) {
        for (let t = 0; t < 16; t++) {
            const j = i + t * 4;
            w[t] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) >>> 0;
        }
        for (let t = 16; t < 64; t++) {
            const s0 = (rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3)) >>> 0;
            const s1 = (rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10)) >>> 0;
            w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
        }
        let [a, b, c, d, e, f, g, hh] = h;
        for (let t = 0; t < 64; t++) {
            const s1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
            const ch = ((e & f) ^ (~e & g)) >>> 0;
            const temp1 = (hh + s1 + ch + k[t] + w[t]) >>> 0;
            const s0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
            const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
            const temp2 = (s0 + maj) >>> 0;
            hh = g; g = f; f = e; e = (d + temp1) >>> 0;
            d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
        }
        h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
        h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    return h.map(v => v.toString(16).padStart(8, '0')).join('');
}

async function gzipBlob(text) {
    const blob = await new Response(
        new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
    ).blob();
    return new Blob([blob], { type: 'application/gzip' });
}

const MAX_BACKUP_BYTES = 128 * 1024 * 1024;

async function readBoundedBackupStream(stream, maxBytes) {
    const reader = stream.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const chunks = [];
    let bytes = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > maxBytes) throw new Error('备份内容超过检查大小上限');
            chunks.push(decoder.decode(value, { stream: true }));
        }
        chunks.push(decoder.decode());
        return chunks.join('');
    } catch (err) {
        await reader.cancel().catch(() => {});
        throw err;
    } finally {
        reader.releaseLock();
    }
}

async function ungzipText(blob, maxBytes = MAX_BACKUP_BYTES) {
    if (typeof DecompressionStream !== 'function') {
        throw new Error('当前浏览器不支持解压 .gz 备份，请升级 Chrome 或导入未压缩 .json 备份');
    }
    return readBoundedBackupStream(blob.stream().pipeThrough(new DecompressionStream('gzip')), maxBytes);
}

function isGzipBackupFile(file, bytes) {
    const name = String(file?.name || '').toLowerCase();
    const type = String(file?.type || '').toLowerCase();
    return name.endsWith('.gz')
        || name.endsWith('.gzip')
        || type === 'application/gzip'
        || type === 'application/x-gzip'
        || type === 'application/gzip-compressed'
        || type === 'application/octet-stream+gzip'
        || type.includes('gzip')
        || (!!bytes && bytes[0] === 0x1f && bytes[1] === 0x8b);
}

async function readBackupFileText(file, maxBytes = MAX_BACKUP_BYTES) {
    if (file.size > maxBytes) throw new Error('备份文件超过检查大小上限');
    const bytes = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    if (isGzipBackupFile(file, bytes)) {
        return ungzipText(file, maxBytes);
    }
    return readBoundedBackupStream(file.stream(), maxBytes);
}

function backupCounts(dbObj = {}) {
    const health = dbObj.health || {};
    return {
        actions: dbObj.actions?.length || 0,
        routines: dbObj.routines?.length || 0,
        history: dbObj.history?.length || 0,
        dailyPlans: dbObj.dailyPlans?.length || 0,
        workoutDrafts: dbObj.workoutDrafts?.length || 0,
        food: health.foodLogs?.length || 0,
        ...(Array.isArray(health.dailyActivity) ? { dailyActivity: health.dailyActivity.length } : {}),
        exercise: health.exerciseLogs?.length || 0,
        weight: health.weights?.length || 0,
        rehabWeekly: health.rehabWeekly?.length || 0,
        prescriptionActions: health.prescriptionActions?.length || 0,
        advice: health.aiAdviceChat?.length || 0
    };
}

function backupPreviewText(label, dbObj, meta = {}) {
    const counts = backupCounts(dbObj);
    return `${label}\n\n` + [
        `导出时间：${meta.exportedAt ? new Date(meta.exportedAt).toLocaleString() : '未知'}`,
        `schemaVersion：${meta.schemaVersion || dbObj?.schemaVersion || '未知'}`,
        `动作：${counts.actions}`,
        `方案：${counts.routines}`,
        `训练记录：${counts.history}`,
        `每日计划：${counts.dailyPlans}`,
        `训练草稿：${counts.workoutDrafts}`,
        `饮食：${counts.food}`,
        `手动运动：${counts.exercise}`,
        counts.dailyActivity !== undefined ? `每日活动：${counts.dailyActivity}` : '',
        `体重：${counts.weight}`,
        `康复周处方：${counts.rehabWeekly}`,
        `处方动作：${counts.prescriptionActions}`,
        `AI 对话：${counts.advice}`,
        meta.checksum ? `checksum：${String(meta.checksum).slice(0, 16)}...` : ''
    ].filter(Boolean).join('\n');
}

async function readCompleteBackupSnapshot(includeLocalBackupAi = false) {
    await data.flush({ sync: false });
    if (!data.resolveStorageAdapter().readTrustedSnapshot || !data.captureSyncFence) {
        (await import('./storage/staged-snapshot.js')).prepareSyncStorage(data);
    }
    const adapter = data.resolveStorageAdapter();
    const fence = data.captureSyncFence();
    const captured = await adapter.readTrustedSnapshot(data.DB_KEY, '', includeLocalBackupAi);
    const { snapshot } = captured;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)
        || data.resolveStorageAdapter() !== adapter || !data.isSyncFenceCurrent(fence)) {
        throw new Error('本机数据库已改变或不可完整读取，已暂停备份，请重试');
    }
    return captured;
}

const backup = {
    async buildArchive({ omitSyncMeta = false, restoreSnapshot = null, includeLocalBackupAi = false, localBackupAi = null } = {}) {
        const started = Date.now();
        window.errorBus?.event?.('backup', 'build:start');
        // A complete read (including genuinely empty cold collections) is
        // mandatory. Never emit a partial archive after a failed row read.
        const captured = restoreSnapshot ? null : await readCompleteBackupSnapshot(!omitSyncMeta && includeLocalBackupAi);
        let dbToExport = restoreSnapshot || captured.snapshot;

        // Only a user-requested local download or a local rollback snapshot
        // may carry forward ciphertext staged by a prior file restore.
        if (!omitSyncMeta && (includeLocalBackupAi || restoreSnapshot && localBackupAi)) {
            const { inspectBackupAiCipher, normalizeBackupAiCipher } = await import('./storage/local-backup-ai.js');
            if (inspectBackupAiCipher(dbToExport).status === 'none') {
                const pending = normalizeBackupAiCipher(restoreSnapshot ? localBackupAi : captured.localBackupAi);
                if (pending) dbToExport = { ...dbToExport, encryptedAi: pending };
            }
        }
        if (omitSyncMeta) {
            dbToExport = { ...dbToExport };
            delete dbToExport.syncMeta;
        }
        const { archivePublicIntegrationConfig } = await import('./storage/local-ai-config-export.js');
        const prepared = archivePublicIntegrationConfig(dbToExport);
        dbToExport = prepared.snapshot;
        const dbStr = JSON.stringify(dbToExport);
        const sizeMB = dbStr.length / (1024 * 1024);
        if (sizeMB > 8) console.warn('[backup] db over 8MB, consider purge');
        const header = {
            app: '训练助手',
            exportedAt: new Date().toISOString(),
            schemaVersion: dbToExport.schemaVersion || data.SCHEMA_VERSION || 1,
            ...(prepared.omitted.length ? { sensitiveConfigOmitted: prepared.omitted } : {}),
            itemCounts: {
                actions: dbToExport.actions?.length || 0,
                routines: dbToExport.routines?.length || 0,
                history: dbToExport.history?.length || 0,
                dailyPlans: dbToExport.dailyPlans?.length || 0,
                workoutDrafts: dbToExport.workoutDrafts?.length || 0,
                food: dbToExport.health?.foodLogs?.length || 0,
                ...(Array.isArray(dbToExport.health?.dailyActivity) ? { dailyActivity: dbToExport.health.dailyActivity.length } : {}),
                exercise: dbToExport.health?.exerciseLogs?.length || 0,
                weight: dbToExport.health?.weights?.length || 0,
                prescriptionActions: dbToExport.health?.prescriptionActions?.length || 0,
                advice: dbToExport.health?.aiAdviceChat?.length || 0
            }
        };
        const checksum = await sha256Hex(dbStr);
        // Hash and encode the same immutable bytes; no second read of the live DB.
        const jsonStr = JSON.stringify({ ...header, checksum }).slice(0, -1) + ',"db":' + dbStr + '}';
        const blob = await gzipBlob(jsonStr);
        const ts = new Date().toISOString().replace(/[:\-\.]/g, '').slice(0, 19);
        const filename = `rehab-${ts}-${checksum.slice(0, 8)}.json.gz`;
        window.errorBus?.event?.('backup', 'build:success', {
            elapsedMs: Date.now() - started,
            blobBytes: blob.size || 0,
            jsonBytes: jsonStr.length,
            checksumPrefix: checksum.slice(0, 8),
            itemCounts: header.itemCounts
        });
        return { blob, filename, checksum, sensitiveConfigOmitted: prepared.omitted };
    },

    async snapshotToRing(blob, filename, source) {
        const started = Date.now();
        window.errorBus?.event?.('backup', 'ring:start', { source, blobBytes: blob?.size || 0 });

        if (navigator.storage?.persist) {
            navigator.storage.persist().catch(() => {});
        }

        return new Promise((resolve, reject) => {
            const req = indexedDB.open('rehab_backup_ring', 1);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('snapshots')) {
                    const store = db.createObjectStore('snapshots', { keyPath: 'id', autoIncrement: true });
                    store.createIndex('createdAt', 'createdAt', { unique: false });
                }
            };
            req.onsuccess = (e) => {
                const db = e.target.result;
                const tx = db.transaction('snapshots', 'readwrite');
                const store = tx.objectStore('snapshots');
                store.add({
                    createdAt: Date.now(),
                    source: source || 'manual',
                    filename: filename || '',
                    size: blob?.size || 0,
                    checksum: '',
                    blob
                });
                tx.oncomplete = () => {
                    const doPrune = async () => {
                        const allItems = await new Promise((res, rej) => {
                            const readTx = db.transaction('snapshots', 'readonly');
                            const readStore = readTx.objectStore('snapshots');
                            const r = readStore.getAll();
                            r.onsuccess = () => res(r.result || []);
                            r.onerror = () => rej(r.error);
                        });

                        let quotaLow = false;
                        if (navigator.storage?.estimate) {
                            try {
                                const est = await navigator.storage.estimate();
                                if (est.quota && est.usage > est.quota * 0.9) quotaLow = true;
                            } catch {}
                        }

                        const finalDelete = window.backupRingPure?.planBackupRingPrune
                            ? window.backupRingPure.planBackupRingPrune(allItems, { quotaLow }).deleteItems
                            : [];

                        if (finalDelete.length > 0) {
                            const delTx = db.transaction('snapshots', 'readwrite');
                            const delStore = delTx.objectStore('snapshots');
                            for (const item of finalDelete) {
                                delStore.delete(item.id);
                            }
                            await new Promise((res, rej) => {
                                delTx.oncomplete = () => res();
                                delTx.onerror = () => rej(delTx.error);
                            });
                        }
                        db.close();
                    };

                    doPrune().then(() => {
                        window.errorBus?.event?.('backup', 'ring:success', { source, elapsedMs: Date.now() - started, blobBytes: blob?.size || 0 });
                        resolve();
                    }).catch((err) => {
                        window.errorBus?.event?.('backup', 'ring:pruneFailed', { source, elapsedMs: Date.now() - started, error: err });
                        db.close(); resolve();
                    });
                };
                tx.onerror = tx.onabort = () => { window.errorBus?.event?.('backup', 'ring:failed', { source, elapsedMs: Date.now() - started, error: tx.error }); db.close(); reject(tx.error || new Error('备份快照未写入')); };
            };
            req.onerror = () => { window.errorBus?.event?.('backup', 'ring:failed', { source, elapsedMs: Date.now() - started, error: req.error }); reject(req.error); };
        });
    },

    async listRingSnapshots() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open('rehab_backup_ring', 1);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('snapshots')) {
                    const store = db.createObjectStore('snapshots', { keyPath: 'id', autoIncrement: true });
                    store.createIndex('createdAt', 'createdAt', { unique: false });
                }
            };
            req.onsuccess = (e) => {
                const db = e.target.result;
                const tx = db.transaction('snapshots', 'readonly');
                const store = tx.objectStore('snapshots');
                const allReq = store.getAll();
                allReq.onsuccess = () => {
                    db.close();
                    const items = (allReq.result || [])
                        .map(r => ({
                            id: r.id,
                            createdAt: r.createdAt,
                            source: r.source,
                            filename: r.filename,
                            size: r.size,
                            checksum: r.checksum
                        }));
                    const sortNewest = window.backupRingPure?.sortSnapshotsNewestFirst;
                    const sorted = sortNewest ? sortNewest(items) : items.sort((a, b) => b.createdAt - a.createdAt);
                    resolve(sorted);
                };
                allReq.onerror = () => { db.close(); reject(allReq.error); };
            };
            req.onerror = () => reject(req.error);
        });
    },

    async readRingSnapshotFile(id) {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open('rehab_backup_ring', 1);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('snapshots')) {
                    const store = db.createObjectStore('snapshots', { keyPath: 'id', autoIncrement: true });
                    store.createIndex('createdAt', 'createdAt', { unique: false });
                }
            };
            req.onsuccess = (e) => {
                const db = e.target.result;
                const tx = db.transaction('snapshots', 'readonly');
                const store = tx.objectStore('snapshots');
                const getReq = store.get(id);
                getReq.onsuccess = () => {
                    db.close();
                    const record = getReq.result;
                    if (!record || !record.blob) {
                        reject(new Error('快照不存在'));
                        return;
                    }
                    try {
                        resolve(new File([record.blob], record.filename || 'snapshot.json', { type: record.blob.type }));
                    } catch (err) {
                        reject(err);
                    }
                };
                getReq.onerror = () => { db.close(); reject(getReq.error); };
            };
            req.onerror = () => reject(req.error);
        });
    },

    async inspectRingSnapshot(id) {
        const file = await this.readRingSnapshotFile(id);
        return this.inspectBackupText(await readBackupFileText(file), file.name);
    },

    async applyRingRestore(id, mode) {
        return this.applyLocalRestore(await this.readRingSnapshotFile(id), mode);
    },

    async applyLocalRestore(file, mode) {
        if (this._restoreActive) throw new Error('已有备份正在恢复，请等待完成。');
        this._restoreActive = true;
        try {
            const { applyLocalBackup } = await import('./storage/local-backup-restore.js');
            return await applyLocalBackup(this, file, mode);
        } finally {
            this._restoreActive = false;
        }
    },

    async restoreFromRing(id) {
        await this.inspectRingSnapshot(id);
        throw new Error('快照已通过预检；当前版本暂停覆盖恢复，原数据未更改。');
    },

    async exportData() {
        const started = Date.now();
        window.errorBus?.event?.('backup', 'export:start');
        try {
            const { blob, filename, sensitiveConfigOmitted } = await this.buildArchive({ includeLocalBackupAi: true });
            await this.snapshotToRing(blob, filename, 'manual');
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            window.errorBus?.event?.('backup', 'export:success', { elapsedMs: Date.now() - started, blobBytes: blob.size || 0 });
            if (sensitiveConfigOmitted.length) {
                const warning = '已导出普通数据。部分敏感配置仅保留在本机，明文备份不会携带；请使用「敏感配置加密备份」重新加密后再导出，才能迁移该入口支持的最新配置。';
                if (window.toast?.show) window.toast.show(warning, 'warn'); else alert(warning);
            }
        } catch (e) {
            window.errorBus?.event?.('backup', 'export:failed', { elapsedMs: Date.now() - started, error: e });
            alert('导出备份失败: ' + e.message);
        }
    },

    async previewCurrentData() {
        try {
            const { snapshot } = await readCompleteBackupSnapshot();
            alert(backupPreviewText('当前本地数据预览', snapshot, {
                exportedAt: new Date().toISOString(),
                schemaVersion: snapshot.schemaVersion || data.SCHEMA_VERSION || 1
            }));
        } catch (e) {
            alert('预览失败: ' + e.message);
        }
    },

    async exportCSV(kind) {
        const { snapshot } = await readCompleteBackupSnapshot();
        let rows = [];
        if (kind === 'food') {
            rows.push(['date','meal','name','grams','cal','pro','carb','fat']);
            (snapshot.health.foodLogs||[]).forEach(f =>
                rows.push([f.date,f.meal,f.name,f.grams,f.cal,f.pro,f.carb,f.fat]));
        } else if (kind === 'exercise') {
            rows.push(['date','type','name','minutes','calories','distance','weightKg','sets','reps']);
            (snapshot.health.exerciseLogs||[]).forEach(e =>
                rows.push([e.date,e.type,e.customName||'',e.minutes,e.calories,e.distance||0,
                           e.weightKg||'',e.sets||'',e.repsPerSet||'']));
        }
        const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `${kind}-${data.logicalDateKey()}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    },

    promptImport() {
        document.getElementById('backupImportInput')?.click();
    },

    async validateBackupText(text, fileName = '') {
        const api = window.backupImportPure;
        if (!api?.readBackupEnvelope || !api?.buildBackupImportPlan) throw new Error('备份校验组件不可用');
        const { db, meta } = api.readBackupEnvelope(JSON.parse(text));
        if (meta.checksum && (await sha256Hex(JSON.stringify(db))) !== meta.checksum.toLowerCase()) {
            throw new Error('备份文件校验失败：checksum 不匹配');
        }
        const current = typeof data === 'undefined' ? null : data;
        const plan = api.buildBackupImportPlan({
            fileName, nextDb: db, meta, localDb: current?.db || {},
            localSchemaVersion: current?.SCHEMA_VERSION || 1, checksumStatus: meta.checksum ? 'verified' : 'missing'
        });
        plan.canReplace = ['history', 'actions', 'routines', 'dailyPlans'].every(key => Array.isArray(db[key]))
            && Object.hasOwn(db, 'health');
        const { LOCAL_BACKUP_AI_KEY, planLocalBackupAi } = await import('./storage/local-backup-ai.js');
        const pending = await window.storageIdb?.get?.(LOCAL_BACKUP_AI_KEY).catch(() => null);
        plan.aiBackupStatus = planLocalBackupAi(current?.db || {}, pending, db).status;
        return { db, plan };
    },

    async inspectBackupText(text, fileName = '') {
        // Keep raw archive data out of the preview.
        const { plan } = await this.validateBackupText(text, fileName);
        return { plan };
    },

    async importFile(event) {
        const file = event?.target?.files?.[0];
        if (!file) return;
        const started = Date.now();
        window.errorBus?.event?.('backup', 'import:start', { fileBytes: file.size || 0, fileType: file.type || '' });
        try {
            const { plan } = await this.inspectBackupText(await readBackupFileText(file), file.name || '备份文件');
            const lines = [
                '已检查备份，当前版本暂停覆盖导入。原数据未更改。',
                plan.checksumStatus === 'verified' ? '校验和匹配。' : '旧备份未提供校验和，无法验证完整性。',
                `备份中有 ${plan.remoteCounts.history} 条训练记录、${plan.remoteCounts.dailyPlans} 份计划。`
            ];
            if (plan.schemaRisk) lines.push('备份格式版本比当前应用新。');
            if (plan.countRisks.length) lines.push('备份记录数量比本机少；覆盖可能造成数据缺失。');
            if (plan.newerSessionRisk) lines.push('本机有比备份更新的训练记录。');
            window.errorBus?.event?.('backup', 'import:preview', { elapsedMs: Date.now() - started, fileBytes: file.size || 0 });
            alert(lines.join('\n'));
        } catch (e) {
            window.errorBus?.event?.('backup', 'import:failed', { elapsedMs: Date.now() - started, fileBytes: file.size || 0 });
            alert('备份检查未通过，原数据未更改。');
        } finally {
            if (event?.target) event.target.value = '';
        }
    },

    isGzipBackupFile,
    readBackupFileText,
    backupCounts,
    backupPreviewText,
    sha256Hex
};

if (typeof window !== 'undefined') window.backup = backup;
