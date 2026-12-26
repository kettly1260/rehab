// Full cold snapshot boundaries, loaded only for explicit sync/archive operations.
import { assertWorkingRevision, revisionKey, revisionState, staleWorkingSnapshot } from './working-revision.js';
import { LOCAL_BACKUP_AI_KEY, normalizeBackupAiCipher } from './local-backup-ai.js';

const stores = ['kv', 'history', 'ai_messages'];
const sameRevision = (a, b) => a && b && a.stamp === b.stamp && a.lastModified === b.lastModified;
const invalid = () => new Error('本机完整数据库尚未核对，无法同步或生成完整备份。');
const isStale = error => error?.code === 'STALE_WORKING_SNAPSHOT';
const changedLive = () => Object.assign(new Error('同步期间本页数据已更新，未继续操作，请重试。'), { code: 'STALE_SYNC_FENCE' });

function done(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve(undefined);
        tx.onabort = () => reject(tx.error || new Error('本机快照事务已回滚'));
    });
}
function abort(tx) {
    try { tx.abort(); } catch (error) { if (error?.name !== 'InvalidStateError') throw error; }
}
async function open(storage) {
    const db = await storage.open();
    if (db.name !== 'rehab_pro_storage' && !/^rehab_pro_restore_[a-f0-9]{32}$/.test(db.name)) throw invalid();
    return db;
}
function fence(kv, key) {
    return { root: kv.get(key), stamp: kv.get(revisionKey(key)), marker: kv.get(key + ':backup-recovery-v1'), next: kv.get('__rehabLocalRestoreNext'), ready: kv.get('__rehabLocalRestoreReady') };
}
function validate(read, expected, generation) {
    const named = generation !== 'rehab_pro_storage', marker = read.ready.result;
    const ready = named && marker?.version === 1 && /^rehab_pro_(storage|restore_[a-f0-9]{32})$/.test(marker.from) ? JSON.stringify(marker) : null;
    if (!read.root.result || (!read.stamp.result && !ready)) throw invalid();
    if (read.marker.result != null || read.next.result !== undefined || read.root.result.__backupRecoveryRevision !== undefined ||
        (named && !ready) || (expected?.generation && (expected.generation !== generation || expected.ready !== ready))) throw staleWorkingSnapshot();
    assertWorkingRevision(expected, read.stamp.result, read.root.result);
    return { ...revisionState(read.stamp.result, read.root.result), generation, ready };
}
async function readNative(storage, key, expected, full, { cfgKey = '', includeBackupAi = false, goal = false } = {}) {
    const db = await open(storage);
    const tx = db.transaction(full ? stores : ['kv'], 'readonly'), completed = done(tx);
    const kv = tx.objectStore('kv'), read = fence(kv, key);
    const history = full && tx.objectStore('history').getAll(), advice = full && tx.objectStore('ai_messages').getAll();
    const config = full && cfgKey && kv.get(cfgKey), pending = full && includeBackupAi && kv.get(LOCAL_BACKUP_AI_KEY);
    await completed;
    const revision = validate(read, expected, db.name);
    if (goal) {
        const h = read.root.result.health || {}, direction = h.goalType === 'gain' ? 'gain' : 'loss';
        return { revision, goal: { direction, draft: h.bodyGoalDrafts?.find(row => row?.id === direction && !row.deleted) || null,
            reeval: h.dietGoal ? [h.dietGoal.needsReeval === true, h.dietGoal.source ?? null] : null } };
    }
    const cipher = pending && normalizeBackupAiCipher(pending.result);
    if (pending && pending.result != null && !cipher) throw invalid();
    return full ? { metadata: read.root.result, history: history.result, advice: advice.result, revision, ...(config ? { cfg: config.result ?? null } : {}), ...(pending ? { localBackupAi: cipher } : {}) } : { revision };
}
function ensureComplete(previous, next) {
    const byId = new Map(next.map(row => [row?.id, row]));
    if (byId.size !== next.length || byId.has(undefined) || byId.has('') || byId.has(null)) throw invalid();
    for (const old of previous) {
        const row = byId.get(old.id);
        if (!row || old.deleted && !row.deleted || old.deletedAt && !row.deletedAt || Number(old.updatedAt || 0) > Number(row.updatedAt || 0)) throw invalid();
    }
}
/** @returns {Promise<{stamp:string,prior:any}>} */
async function writeNative(storage, key, split, expectedRevision, nextRevision, stillCurrent, config) {
    if (!stillCurrent()) throw changedLive();
    const db = await open(storage);
    if (!stillCurrent()) throw changedLive();
    const tx = db.transaction(stores, 'readwrite'), completed = done(tx);
    const kv = tx.objectStore('kv'), read = fence(kv, key);
    const history = tx.objectStore('history'), advice = tx.objectStore('ai_messages');
    const oldHistory = history.getAll(), oldAdvice = advice.getAll();
    const oldCfg = config && kv.get(config.key);
    const requests = [...Object.values(read), oldHistory, oldAdvice, ...(oldCfg ? [oldCfg] : [])];
    let failure, ack;
    const check = () => {
        if (failure || ack || requests.some(request => request.readyState !== 'done')) return;
        try {
            const prior = validate(read, expectedRevision, db.name);
            if (!stillCurrent()) throw changedLive();
            ensureComplete(oldHistory.result, split.history);
            ensureComplete(oldAdvice.result, split.advice);
            if (oldCfg && JSON.stringify(oldCfg.result ?? null) !== JSON.stringify(config.expected)) throw changedLive();
            // One native transaction: cursor and all merged metadata, history,
            // cold advice/tombstones. No initial localStorage mirror of remote data.
            kv.put(split.meta, key);kv.put(nextRevision, revisionKey(key));
            if (config) kv.put(config.next, config.key);
            history.clear();advice.clear();
            for (const row of split.history) history.put(row);
            for (const row of split.advice) advice.put(row);
            ack = { prior, stamp: nextRevision, lastModified: Number(split.meta.lastModified || 0), foreign: false, changed: true, rows: [] };
        } catch (error) { failure = error;abort(tx); }
    };
    for (const request of requests) request.onsuccess = check;
    try { await completed; } catch (error) { throw failure || error; }
    if (failure || !ack) throw failure || invalid();
    return /** @type {{stamp:string,prior:any}} */ (ack);
}

export async function trustedOperation(revisions, storage, split, hydrate, host, operation, key, arg) {
    // Separate queue for same-tab operations is the existing manager queue;
    // no network requests or user prompts execute inside it.
    if (operation === 'commit') {
        const { expectedLive, expectedRevision, next, stillCurrent, reconcile, cfgKey, expectedCfg, nextCfg } = arg;
        const current = () => host.data?.db === expectedLive && stillCurrent() === true;
        if (!expectedRevision?.generation || !current()) throw changedLive();
        let config;
        if (cfgKey || expectedCfg !== undefined || nextCfg !== undefined) {
            if (!cfgKey || cfgKey !== host.data?.CFG_KEY || cfgKey === key || expectedCfg === undefined || !nextCfg || typeof nextCfg !== 'object') throw invalid();
            config = JSON.parse(JSON.stringify({ key: cfgKey, expected: expectedCfg, next: nextCfg }));
        }
        const staged = split(next);
        return revisions.serialize(async () => {
            let committed;
            try {
                await revisions.commit(staged.meta, '', async opts => {
                    if (!sameRevision(expectedRevision, opts.expectedRevision)) throw changedLive();
                    const ack = await writeNative(storage, key, staged, expectedRevision, opts.nextRevision, current, config);
                    committed = { ...ack.prior, ...revisionState(ack.stamp, staged.meta) };
                    let coherent = false;
                    try { coherent = current() && reconcile(hydrate(staged.meta, staged), config?.next) === true; } catch {}
                    // Native commit cannot be rolled back at this point. Keep
                    // the old working draft, and block future broad saves.
                    if (!coherent) throw staleWorkingSnapshot();
                }, false);
                return { reconciled: true, durable: true, revision: committed };
            } catch (error) {
                if (!committed) throw error;
                return { reconciled: false, durable: true, revision: committed };
            }
        });
    }
    return revisions.serialize(async () => {
        try {
            const expected = revisions.expected();
            if (operation === 'assert' && (!arg?.generation || !sameRevision(expected, arg))) throw changedLive();
            if (operation === 'read' && arg?.cfgKey && host.data?.CFG_KEY && arg.cfgKey !== host.data.CFG_KEY) throw invalid();
            const result = await readNative(storage, key, operation === 'assert' ? arg : expected, operation === 'read', operation === 'read' ? arg : operation === 'goal' ? { goal: true } : undefined);
            if (operation === 'goal') return result;
            if (operation === 'assert') return result.revision;
            if (!('metadata' in result)) throw invalid();
            return { snapshot: hydrate(result.metadata, result), revision: result.revision, ...('cfg' in result ? { cfg: result.cfg } : {}), ...('localBackupAi' in result ? { localBackupAi: result.localBackupAi } : {}) };
        } catch (error) {
            if (isStale(error)) revisions.block();
            throw error;
        }
    });
}


export { readLocalTrustedSnapshot, prepareSyncStorage } from './staged-facade.js';
