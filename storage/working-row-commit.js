import {mergeCoachTitle} from './coach-title-metadata.js';
import { assertWorkingRevision, revisionKey, revisionState, staleWorkingSnapshot } from './working-revision.js';

const stores = ['history', 'ai_messages'];
const groupLimit = 256;
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const conflict = () => Object.assign(new Error('本机这条记录已变更，未覆盖；请刷新核对后重试。'), { code: 'STALE_WORKING_ROW' });
function done(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve(undefined);
        tx.onabort = () => reject(tx.error || new Error('记录事务已回滚'));
    });
}
function abort(tx) {
    try { tx.abort(); } catch (error) { if (error?.name !== 'InvalidStateError') throw error; }
}

// Only registered narrow row intents use this native transaction. prepare is
// synchronous: no await, timers or other work can escape the active transaction.
export async function commitWorkingRows(storage, key, store, ids, prepare, { expectedRevision, nextRevision, allowForeign = false }) {
    if (!key || !stores.includes(store) || !expectedRevision || !nextRevision || typeof prepare !== 'function' ||
        !ids.length || ids.length > groupLimit || new Set(ids).size !== ids.length || ids.some(id => !id)) throw conflict();
    const db = await storage.open();
    if (db.name !== 'rehab_pro_storage' && !/^rehab_pro_restore_[a-f0-9]{32}$/.test(db.name)) throw conflict();
    const tx = db.transaction(['kv', store], 'readwrite');
    const completion = done(tx), kv = tx.objectStore('kv'), target = tx.objectStore(store);
    const root = kv.get(key), marker = kv.get(key + ':backup-recovery-v1'), pointer = kv.get('__rehabLocalRestoreNext'), revision = kv.get(revisionKey(key));
    const records = ids.map(id => target.get(id));
    const requests = [root, marker, pointer, revision, ...records];
    let handled = false, failure, ack;
    const check = () => {
        if (handled || requests.some(req => req.readyState !== 'done')) return;
        handled = true;
        try {
            if (pointer.result !== undefined || marker.result != null || root.result?.__backupRecoveryRevision !== undefined) throw staleWorkingSnapshot();
            if (!root.result) throw Object.assign(new Error('本机主数据尚未保存'), { code: 'MISSING_WORKING_ROOT' });
            const prior = revisionState(revision.result, root.result);
            const foreign = prior.stamp !== expectedRevision.stamp || prior.lastModified !== expectedRevision.lastModified;
            if (!allowForeign) assertWorkingRevision(expectedRevision, revision.result, root.result);
            const current = records.map(req => req.result ?? null);
            const proposed = prepare(current);
            if (!Array.isArray(proposed) || proposed.some(row => !row || !ids.includes(row.id)) || new Set(proposed.map(row => row.id)).size !== proposed.length) throw conflict();
            const changed = proposed.filter(row => !same(row, current[ids.indexOf(row.id)]));
            // The direct row route never resurrects a tombstone. Explicit undo
            // remains an ordinary trusted snapshot operation, not stream replay.
            if (changed.some(row => {
                const old = current[ids.indexOf(row.id)];
                return old?.deleted && !row.deleted || old?.deletedAt && !row.deletedAt || old && Number(old.updatedAt || 0) > Number(row.updatedAt || 0);
            })) throw conflict();
            for (const row of changed) target.put(row);
            if (changed.length) kv.put(nextRevision, revisionKey(key));
            ack = { prior, stamp: changed.length ? nextRevision : prior.stamp, foreign, rows: proposed, changed: changed.length > 0 };
        } catch (error) { failure = error; abort(tx); }
    };
    for (const req of requests) req.onsuccess = check;
    try { await completion; } catch (error) { throw failure || error; }
    if (failure) throw failure;
    if (!ack) throw conflict();
    return ack;
}

// A retry can acknowledge an already-identical logical write; every other row
// needs the supplied prior record (null means verified creation).
export function prepareCoachRows(rows, before, current) {
    if (before.length !== rows.length) throw conflict();
    for (let i = 0; i < rows.length; i++) {
        if (!same(current[i], rows[i]) && !same(current[i], before[i])) throw conflict();
    }
    return rows;
}

export function sameWorkingRow(a, b) { return same(a, b); }

export function latestAdvice(saved, incoming) {
    if (!saved) return incoming;
    if (saved.deleted && !incoming.deleted) return null;
    const oldTime = Number(saved.updatedAt) || 0;
    const nextTime = Number(incoming.updatedAt) || 0;
    if (nextTime < oldTime || nextTime === oldTime && saved.deleted && !incoming.deleted) return null;
    if (!Array.isArray(saved.versions)) return mergeCoachTitle(incoming,saved);
    const merged = new Map(saved.versions.map(version => [version.id, version]));
    for (const version of incoming.versions || []) {
        const previous = merged.get(version.id);
        if (!previous || Number(version.createdAt || 0) >= Number(previous.createdAt || 0)) merged.set(version.id, version);
    }
    return mergeCoachTitle({ ...incoming, versions: [...merged.values()] },saved,incoming);
}

export async function commitAdapterRows(revisions, storage, key, collection, ids, prepare, reconcile, allowForeign = false) {
    const ack = await revisions.commitRows(options => commitWorkingRows(storage, key, collection, ids, prepare, options), reconcile, allowForeign);
    if (ack.changed && !ack.reconciled) window.toast?.show?.('单条已保存，请刷新核对其他记录。', 'warn');
    return ack;
}

export function splitLiveSnapshot(host, split, value) {
    if (host.data && host.data.db !== value) throw new Error('本机工作数据已切换');
    return split(value);
}
