// Explicit Profile encrypted backup only. The caller captures the payload,
// owns busy/validation/catch/finally and awaits the same durable flush.
/** @param {any} ai @param {string} password @param {string} payload @param {any} data @param {any} db @param {number} profileCount @param {any} host */
export async function commitEncryptedAiExport(ai, password, payload, data, db, profileCount, host = window) {
    const cipher = await ai.encryptData(payload, password);
    if (data._dbWriteBlocked || data.db !== db) return { ok: false, reason: 'stale' };
    if (data._readyState !== 'ready') return { ok: false, reason: 'storage' };
    data.db.encryptedAi = cipher;
    data.db.aiCipher = {
        id: 'ai-cipher',
        payload: cipher,
        updatedAt: Date.now(),
        deleted: false
    };
    data.save();
    try {
        const sync = host.sync;
        const meta = sync?.getSyncMeta?.();
        if (meta) {
            meta.pendingQueue = Array.isArray(meta.pendingQueue) ? meta.pendingQueue : [];
            meta.pendingQueue.push({
                remotePath: `${sync.REMOTE_INCREMENTAL_DIR}/aiCipher/${sync.incrementalWindowTs(Date.now())}.json`,
                payload: { ts: sync.incrementalWindowTs(Date.now()), entity: 'aiCipher', records: [data.db.aiCipher] },
                etagKey: `${sync.REMOTE_INCREMENTAL_DIR}/aiCipher/${sync.incrementalWindowTs(Date.now())}.json`,
                queuedAt: Date.now(),
                reason: 'ai_cipher_local_change',
                attempts: 0
            });
            sync.saveSyncMeta?.();
        }
    } catch {}
    await data.flush();
    return { ok: true, profiles: profileCount };
}
