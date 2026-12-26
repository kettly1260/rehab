// Read-only, short-lived Coach metadata coordination. Shared work owns native
// handles, never a route/DOM or a view's abort signal.
import { revisionKey } from './working-revision.js';

const flights = new WeakMap();
const stale = () => Object.assign(new Error('本机对话已更新，请重新读取。'), { code: 'STALE_COACH_INDEX' });
const aborted = () => new DOMException('Coach view disposed', 'AbortError');

const queues = new WeakMap();

function readQueue(promise) {
    let queue = queues.get(promise);
    if (queue) return queue;
    queue = new Set();
    queues.set(promise, queue);
    const settle = (ok, value) => {
        queues.delete(promise);
        for (const waiter of queue) waiter(ok, value);
        queue.clear();
    };
    // Native promise reactions own only this set, never a view's signal.
    promise.then(value => settle(true, value), error => settle(false, error));
    return queue;
}

export function waitForCoachRead(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) { Promise.resolve(promise).catch(() => {}); return Promise.reject(aborted()); }
    const queue = readQueue(Promise.resolve(promise));
    return new Promise((resolve, reject) => {
        const finish = (ok, value) => {
            queue.delete(finish);
            signal.removeEventListener('abort', cancel);
            (ok ? resolve : reject)(value);
        };
        const cancel = () => finish(false, aborted());
        queue.add(finish);
        signal.addEventListener('abort', cancel, { once: true });
    });
}

async function readFence(storage, store, key) {
    if (!storage) return { store, local: store.sessionIndexRevision };
    const db = await storage.open();
    const named = /^rehab_pro_restore_[a-f0-9]{32}$/.test(db.name);
    if (db.name !== storage.activeDatabaseName || (!named && db.name !== 'rehab_pro_storage')) throw stale();
    const tx = db.transaction('kv', 'readonly'), kv = tx.objectStore('kv');
    const stamp = kv.get(revisionKey(key)), next = kv.get('__rehabLocalRestoreNext');
    const recovery = kv.get(key + ':backup-recovery-v1'), marker = kv.get('__rehabLocalRestoreReady');
    await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || stale());
    });
    const ready = named && marker.result?.version === 1 &&
        /^rehab_pro_(storage|restore_[a-f0-9]{32})$/.test(marker.result.from)
        ? JSON.stringify(marker.result) : null;
    if (next.result !== undefined || recovery.result != null || (named && !ready) ||
        (stamp.result != null && (typeof stamp.result !== 'string' || !/^[a-f0-9]{32}$/.test(stamp.result)))) throw stale();
    return { store, storage, db, key, stamp: stamp.result ?? null, ready, local: store.sessionIndexRevision };
}

const sameFence = (a, b) => a && b && a.store === b.store && a.storage === b.storage &&
    a.db === b.db && a.key === b.key && a.stamp === b.stamp && a.ready === b.ready && a.local === b.local;

function scan(fence) {
    const { store, db } = fence;
    const task = () => store.getSessionIndexRows ? store.getSessionIndexRows(db) : store.getAll ? store.getAll() : [];
    if (!db || !fence.stamp) return Promise.resolve().then(task);
    const existing = flights.get(db);
    if (sameFence(existing?.fence, fence)) return existing.promise;
    /** @type {{fence:any,promise:any}} */ const entry = { fence, promise: null };
    entry.promise = Promise.resolve().then(task).then(async rows => {
        if (!sameFence(fence, await readFence(fence.storage, store, fence.key))) throw stale();
        return rows;
    }).finally(() => { if (flights.get(db) === entry) flights.delete(db); });
    flights.set(db, entry);
    return entry.promise;
}

// Per-view TTL preserves existing metadata cache behavior. It begins only
// after successful completion. The shared flight does not retain this reader.
function makeEntry(fence, cacheMs) {
    /** @type {{fence:any,expires:number,promise:any}} */ const entry = { fence, expires: Infinity, promise: null };
    entry.promise = scan(fence).then(rows => {
        entry.expires = Date.now() + cacheMs;
        return rows;
    }, error => { entry.expires = 0; throw error; });
    return entry;
}

export function createCoachIndexReader({ getStore, getStorage, key, cacheMs }) {
    let cached = null;
    const proof = async (store, signal) => {
        if (signal?.aborted) throw aborted();
        return waitForCoachRead(readFence(getStorage?.(store), store, key), signal);
    };
    async function validate(fence, signal) {
        if (!fence) return;
        if (getStore() !== fence.store || !sameFence(fence, await proof(fence.store, signal))) throw stale();
    }
    async function load(signal) {
        for (let attempt = 0; attempt < 2; attempt++) {
            if (signal?.aborted) throw aborted();
            const store = getStore();
            if (!store) return { store, rows: [], fence: null };
            try {
                const fence = await proof(store, signal);
                if (getStore() !== store) throw stale();
                if (!sameFence(cached?.fence, fence) || cached.expires <= Date.now()) cached = makeEntry(fence, cacheMs);
                const rows = await waitForCoachRead(cached.promise, signal);
                await validate(fence, signal);
                return {store, rows, fence};
            } catch (error) {
                if (error?.code !== 'STALE_COACH_INDEX' || attempt || signal?.aborted) throw error;
                cached = null;
            }
        }
        throw stale();
    }
    return { load, validate, invalidate() { cached = null; } };
}
