import { captureLocalRestoreFence, writeRestoredWorking } from './local-restore-generation.js';

// Native collection adapters remain the owners for Records and Coach queries.
/** @param {any} host */
export function createRestoredAdapter(dbKey, split, hydrate, host = window) {
    const store = host.storageIdb;
    return {
        async read(key) {
            if (key !== dbKey) return store.get(key);
            if ((!host.storageCollections || !host.adviceCollections) && host.loadAppScript) {
                await Promise.all(['storage/idb-collections', 'storage/idb-advice-collections'].map(name => host.loadAppScript(name)));
            }
            const saved = await captureLocalRestoreFence(store, dbKey);
            if (!saved.metadata) throw new Error('恢复后的本机数据不可读取。');
            return hydrate(saved.metadata, saved);
        },
        write(key, value) {
            return key === dbKey ? writeRestoredWorking(store, key, split(value)) : store.set(key, value);
        }
    };
}
