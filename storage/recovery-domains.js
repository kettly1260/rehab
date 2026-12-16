import { readBackupRecovery, replaceBackupRecovery } from './backup-recovery.js';

// A recovery generation never uses the live application's fixed database name.
// No production caller selects this registry yet.
const domainPrefix = 'rehab_sol_recovery_gen_';
const registry = 'rehab_sol_recovery_registry';
const key = 'active';
const dataKey = 'snapshot';

function open(factory, name, initialize) {
    return new Promise((resolve, reject) => {
        const request = factory.open(name, 1);
        request.onupgradeneeded = () => initialize(request.result);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function openRegistry(factory) {
    return open(factory, registry, (db) => db.createObjectStore('pointer'));
}

function openDomain(factory, id) {
    if (!/^[a-f0-9-]{36}$/.test(id || '')) throw new Error('隔离恢复标识无效');
    return open(factory, domainPrefix + id, (db) => {
        db.createObjectStore('kv');
        db.createObjectStore('history', { keyPath: 'id' });
        db.createObjectStore('ai_messages', { keyPath: 'id' });
    });
}

function checkPointer(pointer) {
    if (!pointer) return { epoch: 0, id: null };
    if (!Number.isSafeInteger(pointer.epoch) || pointer.epoch < 1 || !/^[a-f0-9-]{36}$/.test(pointer.id || '')) {
        throw new Error('无法核对已确认的恢复数据域');
    }
    return pointer;
}

async function usePointer(factory, action, mode = 'readonly') {
    const db = await openRegistry(factory);
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction('pointer', mode);
            const store = tx.objectStore('pointer');
            const lookup = store.get(key);
            let value;
            let callbackError;
            lookup.onsuccess = () => {
                try { value = action(checkPointer(lookup.result), store); }
                catch (error) { callbackError = error; tx.abort(); }
            };
            tx.oncomplete = () => resolve(value);
            tx.onabort = () => reject(callbackError || tx.error || new Error('恢复选择未保存'));
        });
    } finally {
        db.close();
    }
}

function activePointer(factory) {
    return usePointer(factory, (pointer) => pointer);
}

export async function readRecoveryEpoch(factory) {
    return (await activePointer(factory)).epoch;
}

export async function prepareRecoveryDomain(factory, snapshot, expectedEpoch = null) {
    const before = await activePointer(factory);
    if (expectedEpoch !== null && before.epoch !== expectedEpoch) return null;
    const id = crypto.randomUUID();
    const db = await openDomain(factory, id);
    try {
        const wrote = await replaceBackupRecovery(db, dataKey, snapshot, 0);
        if (!wrote.ok) throw new Error('未能准备隔离恢复数据');
        const readback = await readBackupRecovery(db, dataKey);
        if (!readback.snapshot || readback.revision !== wrote.revision) throw new Error('隔离数据读回不一致');
        // A prepared domain is not visible to the active reader until the
        // separate activation transaction has compared and advanced its epoch.
        return { id, baseEpoch: before.epoch, revision: wrote.revision };
    } finally {
        db.close();
    }
}

export async function activateRecoveryDomain(factory, candidate) {
    const db = await openDomain(factory, candidate?.id);
    try {
        const readback = await readBackupRecovery(db, dataKey);
        if (!readback.snapshot || readback.revision !== candidate.revision) {
            return { ok: false, reason: 'unverified_candidate' };
        }
        return usePointer(factory, (pointer, store) => {
            if (pointer.epoch !== candidate.baseEpoch || pointer.epoch === Number.MAX_SAFE_INTEGER) {
                return { ok: false, reason: 'stale_activation' };
            }
            const next = { id: candidate.id, epoch: pointer.epoch + 1 };
            store.put(next, key);
            return { ok: true, ...next };
        }, 'readwrite');
    } finally {
        db.close();
    }
}

function mergeAdvice(stored, incoming) {
    const byId = new Map(stored.map((row) => [row.id, row]));
    for (const row of incoming) {
        if (row.id == null || row.id === '') throw new Error('本机建议记录缺少 ID');
        const previous = byId.get(row.id);
        if (!previous || Number(row.updatedAt || 0) > Number(previous.updatedAt || 0)) byId.set(row.id, row);
    }
    return [...byId.values()];
}

// Each page retains the generation selected when it booted. A stale page cannot
// target the new DB via a changing global pointer, even during a cross-tab race.
export async function openActiveRecoveryAdapter(factory) {
    const bound = await activePointer(factory);
    if (!bound.id) return null;
    const db = await openDomain(factory, bound.id);
    return {
        read: () => readBackupRecovery(db, dataKey),
        async writeWorking(snapshot, revision) {
            const active = await activePointer(factory);
            if (active.epoch !== bound.epoch || active.id !== bound.id) return { ok: false, reason: 'stale_domain' };
            const current = await readBackupRecovery(db, dataKey);
            if (current.revision !== revision) return { ok: false, reason: 'stale_revision' };
            if (!current.snapshot || !Array.isArray(snapshot?.history) || !Array.isArray(snapshot?.health?.aiAdviceChat)) {
                return { ok: false, reason: 'incomplete_snapshot' };
            }
            const advice = mergeAdvice(current.snapshot.health.aiAdviceChat, snapshot.health.aiAdviceChat);
            return replaceBackupRecovery(db, dataKey, {
                ...snapshot, health: { ...snapshot.health, aiAdviceChat: advice }
            }, revision);
        },
        close: () => db.close()
    };
}
