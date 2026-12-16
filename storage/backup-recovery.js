// Transaction primitives for recovery rehearsal. No file importer or live app uses
// this path yet; the caller provides an already isolated and explicitly opened DB.
import { readBackupEnvelope } from '../backup-import-pure.js';

const storeNames = ['kv', 'history', 'ai_messages'];
const markerKey = (key) => key + ':backup-recovery-v1';
const validId = (id) => (typeof id === 'string' && id.length > 0) || Number.isFinite(id);

function normalizedRows(records, kind) {
    const occupied = new Set();
    for (const row of records) {
        if (row.id == null || row.id === '') continue;
        if (!validId(row.id) || occupied.has(row.id)) throw new Error('备份存在无效或重复的记录 ID');
        occupied.add(row.id);
    }
    return records.map((row, index) => {
        if (row.id != null && row.id !== '') return row;
        let id = 'legacy-' + kind + '-' + (index + 1);
        while (occupied.has(id)) id += '-copy';
        occupied.add(id);
        return { ...row, id };
    });
}

/** Pure preparation, separate from validation of the original archive checksum. */
export function prepareBackupRecovery(snapshot) {
    const { db } = readBackupEnvelope({ db: structuredClone(snapshot) });
    const history = normalizedRows(db.history || [], 'history');
    const advice = normalizedRows(db.health?.aiAdviceChat || [], 'advice');
    const meta = { ...db, history: [], health: { ...db.health, aiAdviceChat: [] } };
    return { meta, history, advice };
}

/** @param {IDBTransaction} tx */
function finished(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve(undefined);
        tx.onabort = () => reject(tx.error || new Error('备份恢复已回滚'));
        // Individual request errors bubble and cause the transaction to abort.
        // Never preventDefault: otherwise earlier requests may commit.
    });
}

function revision(marker) {
    if (marker == null) return 0;
    if (marker.version !== 1 || !Number.isSafeInteger(marker.revision) || marker.revision < 1) {
        throw new Error('无法确认备份恢复版本');
    }
    return marker.revision;
}

/** @param {Pick<IDBDatabase,'transaction'>} db */
export async function replaceBackupRecovery(db, key, snapshot, expectedRevision) {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision === Number.MAX_SAFE_INTEGER) {
        throw new Error('缺少有效的恢复基线');
    }
    const bundle = prepareBackupRecovery(snapshot);
    const tx = db.transaction(storeNames, 'readwrite');
    const done = finished(tx);
    let result = 'aborted';
    const state = tx.objectStore('kv').get(markerKey(key));
    state.onsuccess = () => {
        try {
            if (revision(state.result) !== expectedRevision) {
                result = 'stale_revision';
                tx.abort();
                return;
            }
            const kv = tx.objectStore('kv');
            const history = tx.objectStore('history');
            const advice = tx.objectStore('ai_messages');
            kv.put(bundle.meta, key);
            kv.put({ version: 1, revision: expectedRevision + 1 }, markerKey(key));
            kv.delete(key + ':history');
            kv.delete(key + ':advice');
            history.clear();
            advice.clear();
            for (const row of bundle.history) history.add(row);
            for (const row of bundle.advice) advice.add(row);
        } catch {
            tx.abort();
        }
    };
    try {
        await done;
        return { ok: true, revision: expectedRevision + 1 };
    } catch {
        return { ok: false, reason: result };
    }
}

/** Same-transaction readback; deliberately never consults legacy copies. */
export async function readBackupRecovery(db, key) {
    const tx = db.transaction(storeNames, 'readonly');
    const done = finished(tx);
    const kv = tx.objectStore('kv');
    const state = kv.get(markerKey(key));
    const meta = kv.get(key);
    const history = tx.objectStore('history').getAll();
    const advice = tx.objectStore('ai_messages').getAll();
    await done;
    return {
        revision: revision(state.result),
        snapshot: meta.result ? {
            ...meta.result,
            history: history.result,
            health: { ...meta.result.health, aiAdviceChat: advice.result }
        } : null
    };
}
