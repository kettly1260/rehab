// Transaction primitives for recovery rehearsal. No file importer or live app uses
// this path yet; the caller provides an already isolated and explicitly opened DB.
import { readBackupEnvelope } from '../backup-import-pure.js';

const storeNames = ['kv', 'history', 'ai_messages'];
const markerKey = (key) => key + ':backup-recovery-v1';
export const BACKUP_RECOVERY_REVISION = '__backupRecoveryRevision';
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
    delete meta[BACKUP_RECOVERY_REVISION];
    return { meta, history, advice };
}

function byId(left, right) {
    if (typeof left.id !== typeof right.id) return typeof left.id === 'number' ? -1 : 1;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

async function sealBundle(meta, history, advice) {
    const bytes = new TextEncoder().encode(JSON.stringify([meta, [...history].sort(byId), [...advice].sort(byId)]));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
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
    const seal = await sealBundle(bundle.meta, bundle.history, bundle.advice);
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
            kv.put({ ...bundle.meta, [BACKUP_RECOVERY_REVISION]: expectedRevision + 1 }, key);
            kv.put({ version: 1, revision: expectedRevision + 1, seal }, markerKey(key));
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
    const generation = revision(state.result);
    const metadata = meta.result;
    if (generation || metadata?.[BACKUP_RECOVERY_REVISION] !== undefined) {
        if (!generation || metadata?.[BACKUP_RECOVERY_REVISION] !== generation ||
            typeof state.result?.seal !== 'string') throw new Error('已恢复的备份版本不一致，需要核对');
        delete metadata[BACKUP_RECOVERY_REVISION];
        if (await sealBundle(metadata, history.result, advice.result) !== state.result.seal) {
            throw new Error('已恢复的备份内容与确认版本不一致，需要核对');
        }
    }
    return {
        revision: generation,
        snapshot: metadata ? {
            ...metadata,
            history: history.result,
            health: { ...metadata.health, aiAdviceChat: advice.result }
        } : null
    };
}
