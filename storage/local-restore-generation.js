import { revisionKey, assertWorkingRevision } from './working-revision.js';
import { latestAdvice } from './working-row-commit.js';
import { LOCAL_BACKUP_AI_KEY, normalizeBackupAiCipher } from './local-backup-ai.js';

const DB_NAME = 'rehab_pro_storage';
const DB_VERSION = 4;
const STORE_NAME = 'kv';
const HISTORY_STORE_NAME = 'history';
const AI_MESSAGES_STORE_NAME = 'ai_messages';
const RESTORE_PREFIX = 'rehab_pro_restore_';
const RESTORE_NAME = /^rehab_pro_restore_[a-f0-9]{32}$/;
export const RESTORE_NEXT = '__rehabLocalRestoreNext';
const RESTORE_READY = '__rehabLocalRestoreReady';
const RESTORE_LIMIT = 32;
const RESTORE_STORES = [STORE_NAME, HISTORY_STORE_NAME, AI_MESSAGES_STORE_NAME];
const restoreFences = new WeakMap();
const browseDepths = new WeakMap();

export async function destroyLegacyOnly(storage) {
    const db = await storage.open();
    if (storage.isLocalRestoreGeneration || !(await storage.isCurrentLocalRestoreGeneration())) {
        throw new Error('不能清空已有恢复数据区');
    }
    db.close();
    storage._openPromise = null;
    await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(DB_NAME);
        request.onsuccess = request.onblocked = () => resolve(undefined);
        request.onerror = () => reject(request.error || new Error('Delete IndexedDB failed'));
    });
}

function requestToPromise(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('IDB request failed'));
    });
}

function txDone(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve(undefined);
        tx.onabort = () => reject(tx.error || new Error('事务已回滚，原数据未覆盖'));
    });
}

// A native request may already have aborted the transaction before a
// subsequent synchronous operation throws. Do not mask that failure with
// a second InvalidStateError; txDone still reports the actual rollback.
function abortIfActive(tx) {
    try { tx.abort(); }
    catch (error) { if (error?.name !== 'InvalidStateError') throw error; }
}

function openNamed(storage, name, mode) {
    return new Promise((resolve, reject) => {
        let created = false;
        let failed = false;
        const rejectOpen = error => { failed = true; reject(error); };
        const request = indexedDB.open(name, DB_VERSION);
        request.onupgradeneeded = event => {
            const db = request.result;
            const tx = request.transaction;
            const fromVersion = event.oldVersion || 0;
            if (mode === 'existing' && fromVersion === 0 || mode === 'new' && fromVersion > 0) {
                tx?.abort();
                return;
            }
            created = fromVersion === 0;
            for (let version = fromVersion + 1; version <= DB_VERSION; version++) {
                const migrate = storage.migrations[version];
                if (typeof migrate !== 'function') throw new Error('Missing migration step: ' + version);
                migrate(db, tx);
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            if (failed || mode === 'new' && !created) {
                db.close();
                rejectOpen(new Error('无法独占新的恢复数据区'));
                return;
            }
            resolve(db);
        };
        request.onblocked = () => rejectOpen(new Error('数据库被其他页面占用，请关闭后重试'));
        request.onerror = () => rejectOpen(request.error || new Error('Open IndexedDB failed'));
    });
}

export async function followRestores(storage) {
    let name = DB_NAME;
    let previous = null;
    const seen = new Set();
    for (let depth = 0; depth <= RESTORE_LIMIT; depth++) {
        if (seen.has(name)) throw new Error('恢复指针存在循环，已阻止载入');
        seen.add(name);
        const db = await openNamed(storage, name, depth ? 'existing' : 'root');
        let keepOpen = false;
        try {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const done = txDone(tx);
            const store = tx.objectStore(STORE_NAME);
            const [next, ready] = await Promise.all([
                requestToPromise(store.get(RESTORE_NEXT)),
                requestToPromise(store.get(RESTORE_READY)),
                done
            ]);
            if (depth > 0 && (!ready || ready.version !== 1 || ready.from !== previous)) {
                throw new Error('恢复数据区未完成校验，已阻止载入');
            }
            if (next === undefined) {
                browseDepths.set(storage, depth);
                keepOpen = true;
                return db;
            }
            if (!next || next.version !== 1 || !RESTORE_NAME.test(next.databaseName)) {
                throw new Error('恢复指针无效，已阻止载入');
            }
            previous = name;
            name = next.databaseName;
        } finally {
            if (!keepOpen) db.close();
        }
    }
    throw new Error('恢复数据链超过安全上限');
}

function restoreReads(tx, dbKey, cfgKey) {
    const kv = tx.objectStore(STORE_NAME);
    return {
        next: kv.get(RESTORE_NEXT),
        workingRevision: kv.get(revisionKey(dbKey)),
        metadata: kv.get(dbKey),
        cfg: cfgKey ? kv.get(cfgKey) : null,
        backupAi: kv.get(LOCAL_BACKUP_AI_KEY),
        kvHistory: kv.get(dbKey + ':history'),
        kvAdvice: kv.get(dbKey + ':advice'),
        history: tx.objectStore(HISTORY_STORE_NAME).getAll(),
        advice: tx.objectStore(AI_MESSAGES_STORE_NAME).getAll()
    };
}

function restoreValues(requests) {
    return Object.fromEntries(Object.entries(requests).map(([key, req]) => [key, req?.result]));
}

function freezeSource(values) {
    return JSON.stringify(values);
}

function fullCollection(rows, older, embedded) {
    if (Array.isArray(rows) && rows.length) return rows;
    if (Array.isArray(older) && older.length) return older;
    return Array.isArray(embedded) ? embedded : [];
}

function nextDatabaseName() {
    // getRandomValues is available on ordinary LAN HTTP as well as HTTPS.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return RESTORE_PREFIX + Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
}

function orderById(records) {
    return [...records].sort((a, b) => indexedDB.cmp(a.id, b.id));
}

async function stageRestore(db, dbKey, cfgKey, snapshot, cfg, backupAi, from) {
    if (!snapshot || !Array.isArray(snapshot.history) || !Array.isArray(snapshot.health?.aiAdviceChat)) {
        throw new Error('缺少完整的训练记录或 AI 对话数据');
    }
    const history = snapshot.history;
    const advice = snapshot.health.aiAdviceChat;
    const metadata = { ...snapshot, history: [], health: { ...snapshot.health, aiAdviceChat: [] } };
    delete metadata.__backupRecoveryRevision;
    const ready = { version: 1, from };
    const tx = db.transaction(RESTORE_STORES, 'readwrite');
    const done = txDone(tx);
    try {
        const kv = tx.objectStore(STORE_NAME);
        kv.add(metadata, dbKey);
        if (cfgKey && cfg !== undefined) kv.add(cfg, cfgKey);
        if (backupAi) kv.add(backupAi, LOCAL_BACKUP_AI_KEY);
        const historyStore = tx.objectStore(HISTORY_STORE_NAME);
        const adviceStore = tx.objectStore(AI_MESSAGES_STORE_NAME);
        for (const row of history) historyStore.add(row);
        for (const row of advice) adviceStore.add(row);
        kv.add(ready, RESTORE_READY);
    } catch (error) {
        abortIfActive(tx);
        await done.catch(() => {});
        throw error;
    }
    await done;
    const readback = db.transaction(RESTORE_STORES, 'readonly');
    const readDone = txDone(readback);
    const reads = restoreReads(readback, dbKey, cfgKey);
    const marker = readback.objectStore(STORE_NAME).get(RESTORE_READY);
    await readDone;
    const verified = restoreValues(reads);
    if (verified.next !== undefined || verified.kvHistory !== undefined || verified.kvAdvice !== undefined ||
        freezeSource([verified.metadata, verified.cfg, verified.backupAi, verified.history, verified.advice, marker.result]) !==
            freezeSource([metadata, cfg, backupAi || undefined, orderById(history), orderById(advice), ready])) {
        throw new Error('恢复数据读回核对未通过');
    }
}

async function publishRestorePointer(db, dbKey, cfgKey, fence, databaseName) {
    const tx = db.transaction(RESTORE_STORES, 'readwrite');
    const done = txDone(tx);
    const reads = restoreReads(tx, dbKey, cfgKey);
    let wrote = false;
    let stale = false, failure;
    const check = () => {
        if (wrote || stale || failure || Object.values(reads).some(req => req?.readyState === 'pending')) return;
        try {
            const current = restoreValues(reads);
            if (current.next !== undefined || freezeSource(current) !== fence.signature) {
                stale = true;
                abortIfActive(tx);
                return;
            }
            tx.objectStore(STORE_NAME).add({ version: 1, databaseName }, RESTORE_NEXT);
            wrote = true;
        } catch (error) {
            failure = error;
            abortIfActive(tx);
        }
    };
    for (const req of Object.values(reads)) if (req) req.onsuccess = check;
    try {
        await done;
        if (failure) throw failure;
        if (!wrote) throw new Error('恢复指针未提交');
        return { ok: true, databaseName };
    } catch (error) {
        if (stale) return { ok: false, reason: 'stale_source' };
        throw failure || error;
    }
}

function discardStaged(name) {
    return new Promise(resolve => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = request.onerror = request.onblocked = () => resolve(undefined);
    });
}

export async function captureLocalRestoreFence(storage, dbKey, cfgKey = '') {
    if (!dbKey || dbKey === cfgKey || [RESTORE_NEXT, RESTORE_READY, LOCAL_BACKUP_AI_KEY].includes(dbKey) ||
        [RESTORE_NEXT, RESTORE_READY, LOCAL_BACKUP_AI_KEY].includes(cfgKey)) throw new Error('恢复数据键无效');
    const db = await storage.open();
    const tx = db.transaction(RESTORE_STORES, 'readonly');
    const done = txDone(tx);
    const reads = restoreReads(tx, dbKey, cfgKey);
    await done;
    const values = restoreValues(reads);
    if (values.next !== undefined) throw new Error('另一页面已经完成恢复，请刷新后继续');
    const fence = {
        metadata: values.metadata,
        workingRevision: values.workingRevision ?? null,
        cfg: values.cfg,
        backupAi: values.backupAi,
        history: fullCollection(values.history, values.kvHistory, values.metadata?.history),
        advice: fullCollection(values.advice, values.kvAdvice, values.metadata?.health?.aiAdviceChat)
    };
    restoreFences.set(fence, { source: db.name, dbKey, cfgKey, signature: freezeSource(values) });
    return fence;
}

export async function publishLocalRestore(storage, { dbKey, cfgKey = '', snapshot, cfg, fence, backupAi = fence?.backupAi }) {
    const proof = restoreFences.get(fence);
    const source = await storage.open();
    if (!proof || proof.source !== source.name || proof.dbKey !== dbKey || (proof.cfgKey && proof.cfgKey !== cfgKey)) {
        throw new Error('恢复预检已失效，请重新开始');
    }
    if ((browseDepths.get(storage) || 0) >= RESTORE_LIMIT) throw new Error('恢复次数达到安全上限；原数据未更改');
    const name = nextDatabaseName();
    let stage = await openNamed(storage, name, 'new');
    let published = false;
    try {
        await stageRestore(stage, dbKey, cfgKey, snapshot, cfg, normalizeBackupAiCipher(backupAi), source.name);
        stage.close();
        stage = null;
        const result = await publishRestorePointer(source, dbKey, proof.cfgKey, proof, name);
        published = result.ok;
        return result;
    } finally {
        if (stage) stage.close();
        if (!published) await discardStaged(name);
    }
}

// Ordinary writes share the generation and recovery fences with restored
// writes, but keep their existing history replacement/advice-upsert semantics.
// Load this transactional writer only when persistence is needed, not at boot.
let warnedEmergencyRecovery = false;
/** @param {any} storage @param {string} key @param {any} split @param {{replaceAdvice?: boolean, expectedLastModified?: number, expectedRevision?: any, nextRevision?: string, mirror?: any}} [options] @param {any} [host] */
export async function writeOrdinarySnapshot(storage, key, { meta, history, advice }, { replaceAdvice = false, expectedLastModified, expectedRevision, nextRevision, mirror } = {}, host = window) {
    if (!expectedRevision || !nextRevision) throw new Error('缺少本机保存版本，未写入');
    const db = await storage.open();
    if (storage.isLocalRestoreGeneration || db.name !== DB_NAME) throw new Error('本机数据已在另一页面恢复，请刷新后再保存');
    if (!Array.isArray(history) || !Array.isArray(advice) || !meta) throw new Error('本机快照不完整');
    const tx = db.transaction(RESTORE_STORES, 'readwrite');
    const done = txDone(tx);
    const kv = tx.objectStore(STORE_NAME);
    const root = kv.get(key);
    const marker = kv.get(key + ':backup-recovery-v1');
    const next = kv.get(RESTORE_NEXT), revision = kv.get(revisionKey(key));
    let failure, wrote = false;
    const check = () => {
        if (wrote || failure || [root, marker, next, revision].some(request => request.readyState !== 'done')) return;
        try {
            if (next.result !== undefined || marker.result != null || root.result?.__backupRecoveryRevision !== undefined) {
                throw new Error('已确认的恢复快照暂不能由旧保存路径覆盖');
            }
            if (expectedLastModified !== undefined && Number(root.result?.lastModified || 0) !== expectedLastModified) {
                throw new Error('本机数据已在另一页面更新，请刷新后再保存');
            }
            assertWorkingRevision(expectedRevision, revision.result, root.result);
            if (nextRevision) kv.put(nextRevision, revisionKey(key));
            kv.put(meta, key);
            const historyStore = tx.objectStore(HISTORY_STORE_NAME);
            const adviceStore = tx.objectStore(AI_MESSAGES_STORE_NAME);
            historyStore.clear();
            for (const row of history) historyStore.put(row);
            if (replaceAdvice) adviceStore.clear();
            for (const row of advice) adviceStore.put(row);
            // Preserve the fallback keys when the optional collection
            // module has not loaded. Usual native writes do not duplicate
            // these large collections; no prior fallback is deleted.
            if (!host.storageCollections) kv.put(history, key + ':history');
            if (!host.adviceCollections) kv.put(advice, key + ':advice');
            wrote = true;
        } catch (error) {
            failure = error;
            abortIfActive(tx);
        }
    };
    root.onsuccess = marker.onsuccess = next.onsuccess = revision.onsuccess = check;
    try { await done; }
    catch (error) { throw failure || error; }
    if (failure) throw failure;
    if (!wrote) throw new Error('本机快照未提交');
    if (replaceAdvice || advice.length) host.adviceCollections?.notifySnapshotCommitted?.();
    if (mirror && !mirror.history?.length && !mirror.health?.aiAdviceChat?.length) {
        host.errorBus?.event?.('storage', 'emergency-metadata-recovered', { historyCount: history.length, adviceCount: advice.length });
        if (!warnedEmergencyRecovery) {
            warnedEmergencyRecovery = true;
            host.toast?.show?.('已恢复较新的应急设置快照；训练历史和 AI 对话仍以数据库上次完整保存为准。上次未保存的新增记录无法保证恢复。', 'warn');
        }
    }
}

/** @param {any} storage @param {string} dbKey @param {any} split @param {{expectedRevision?: any, nextRevision?: string}} [options] */
export async function writeRestoredWorking(storage, dbKey, { meta, history, advice }, { expectedRevision, nextRevision } = {}) {
    if (!expectedRevision || !nextRevision) throw new Error('缺少本机保存版本，未写入');
    const db = await storage.open();
    if (!RESTORE_NAME.test(db.name) || !Array.isArray(history) || !Array.isArray(advice)) {
        throw new Error('恢复后的本地存储尚未就绪');
    }
    const tx = db.transaction(RESTORE_STORES, 'readwrite');
    const done = txDone(tx);
    const kv = tx.objectStore(STORE_NAME);
    const next = kv.get(RESTORE_NEXT), revision = kv.get(revisionKey(dbKey)), root = kv.get(dbKey);
    let stale = false, failure, wrote = false;
    const fail = error => { failure ||= error; abortIfActive(tx); };
    const check = () => {
        if (wrote || failure || stale || [next, revision, root].some(req => req.readyState !== 'done')) return;
        if (next.result !== undefined) {
            stale = true;
            abortIfActive(tx);
            return;
        }
        try {
            const historyStore = tx.objectStore(HISTORY_STORE_NAME);
            const adviceStore = tx.objectStore(AI_MESSAGES_STORE_NAME);
            assertWorkingRevision(expectedRevision, revision.result, root.result);
            if (nextRevision) kv.put(nextRevision, revisionKey(dbKey));
            kv.put(meta, dbKey);
            wrote = true;
            historyStore.clear();
            for (const row of history) historyStore.add(row);
            for (const row of advice) {
                const previous = adviceStore.get(row.id);
                previous.onsuccess = () => {
                    try {
                        const candidate = latestAdvice(previous.result, row);
                        if (candidate) adviceStore.put(candidate);
                    } catch (error) { fail(error); }
                };
            }
        } catch (error) { fail(error); }
    };
    next.onsuccess = revision.onsuccess = root.onsuccess = check;
    try {
        await done;
    } catch (error) {
        if (stale) throw new Error('本机数据已在另一页面恢复，请刷新后再保存');
        throw failure || error;
    }
    if (failure) throw failure;
}
