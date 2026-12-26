import { commitAdapterRows, splitLiveSnapshot } from './working-row-commit.js';
import { createWorkingRevision } from './working-revision.js';
import { captureLocalRestoreFence, writeRestoredWorking } from './local-restore-generation.js';

// Native collection adapters remain the owners for Records and Coach queries.
/** @param {any} host */
export function createRestoredAdapter(dbKey, split, hydrate, host = window) {
    const store = host.storageIdb;
    const revisions = createWorkingRevision(dbKey, host, host.localStorage, () => false);
    return {
        get blocked() { return revisions.blocked; },
        get workingRevision() { return revisions; },
        async read(key) {
            if (key !== dbKey) return store.get(key);
            if ((!host.storageCollections || !host.adviceCollections) && host.loadAppScript) {
                await Promise.all(['storage/idb-collections', 'storage/idb-advice-collections'].map(name => host.loadAppScript(name)));
            }
            const saved = await captureLocalRestoreFence(store, dbKey);
            if (!saved.metadata) throw new Error('无法读取恢复数据。');
            revisions.setTrusted(saved.workingRevision, saved.metadata);
            return hydrate(saved.metadata, saved);
        },
        async write(key, value) {
            if (key !== dbKey) return store.set(key, value);
            return revisions.serialize(() => {
                const current = splitLiveSnapshot(host, split, value);
                return revisions.commit(current.meta, '', options => writeRestoredWorking(store, key, current, options), false);
            });
        },
        commitRows(key, collection, ids, prepare, reconcile, allowForeign) {
            return commitAdapterRows(revisions, store, key, collection, ids, prepare, reconcile, allowForeign);
        }
    };
}
