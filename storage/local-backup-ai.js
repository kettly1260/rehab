// A package restored from a file is deliberately not part of data.db.
// Both incremental sync and full cloud snapshots read that DB.
export const LOCAL_BACKUP_AI_KEY = '__rehabLocalBackupAi';

const maxEncodedCipherBytes = 4 * Math.ceil(1024 * 1024 / 3);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const tombstone = record => Boolean(record?.deleted || record?.deletedAt);

function base64Size(value, max) {
    if (typeof value !== 'string' || !value.length || value.length > max || value.length % 4) return -1;
    try {
        const decoded = atob(value);
        return btoa(decoded) === value ? decoded.length : -1;
    } catch {
        return -1;
    }
}

export function normalizeBackupAiCipher(value) {
    if (!object(value) || !['s', 'i', 'd'].every(key => Object.hasOwn(value, key))
        || base64Size(value.s, 24) !== 16 || base64Size(value.i, 16) !== 12
        || base64Size(value.d, maxEncodedCipherBytes) < 16) return null;
    // Never copy surrounding record metadata, arbitrary fields or clear text.
    return { s: value.s, i: value.i, d: value.d };
}

function sameCipher(left, right) {
    return Boolean(left && right && left.s === right.s && left.i === right.i && left.d === right.d);
}

export function inspectBackupAiCipher(db) {
    const record = db?.aiCipher;
    if (tombstone(record)) return { status: 'deleted', cipher: null };
    if (record != null && !object(record)) return { status: 'invalid', cipher: null };
    const candidates = [record?.payload, db?.encryptedAi].filter(value => value != null);
    if (!candidates.length) return { status: 'none', cipher: null };
    const [first, second] = candidates.map(normalizeBackupAiCipher);
    if (!first || (candidates.length > 1 && !second)) return { status: 'invalid', cipher: null };
    if (second && !sameCipher(first, second)) return { status: 'conflict', cipher: null };
    return { status: 'present', cipher: first };
}

export function planLocalBackupAi(db, pending, incoming) {
    const saved = normalizeBackupAiCipher(pending);
    const archive = inspectBackupAiCipher(incoming);
    if (!archive.cipher) return { status: archive.status, pending: saved };
    const live = inspectBackupAiCipher(db);
    if ((live.status !== 'present' && live.status !== 'none')
        || (live.cipher && !sameCipher(live.cipher, archive.cipher))
        || (saved && !sameCipher(saved, archive.cipher))) {
        return { status: 'kept-local', pending: saved };
    }
    if (live.cipher || saved) return { status: 'already-local', pending: saved };
    return { status: 'restored', pending: archive.cipher };
}

export function currentSyncAiCipher(db) {
    const record = db?.aiCipher;
    // Existing synchronized packages still go through the unchanged password check.
    const value = tombstone(record) ? null : (record?.payload || db?.encryptedAi);
    return value ? { s: value.s, i: value.i, d: value.d } : null;
}

export async function currentRestoreAiCipher(host) {
    const live = currentSyncAiCipher(host.data?.db);
    if (live) return { source: 'sync', cipher: live };
    if (tombstone(host.data?.db?.aiCipher)) return null;
    const raw = await host.storageIdb?.get?.(LOCAL_BACKUP_AI_KEY);
    // A cloud result or a tombstone can arrive during the read.
    const latest = currentSyncAiCipher(host.data?.db);
    if (latest) return { source: 'sync', cipher: latest };
    if (tombstone(host.data?.db?.aiCipher)) return null;
    const cipher = normalizeBackupAiCipher(raw);
    return cipher ? { source: 'backup', cipher } : null;
}

export function sameRestoreAiCipher(left, right) {
    return Boolean(left && right && left.source === right.source && sameCipher(left.cipher, right.cipher));
}
