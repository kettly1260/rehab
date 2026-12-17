// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../data-store.js', import.meta.url), 'utf8');
function gate() {
    let resolve, reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    return { promise, resolve, reject };
}

function harness() {
    const ticks = new Map(), handlers = new Map(), notices = [];
    const addEventListener = (key, handler) => handlers.set(key, handler);
    const window = { addEventListener, errorBus: { event: (...args) => notices.push(args[1]) } };
    let id = 0;
    const doc = { addEventListener, visibilityState: 'visible' };
    const context = vm.createContext({
        window, document: doc, console,
        setTimeout(fn) { ticks.set(++id, fn); return id; },
        clearTimeout(id) { ticks.delete(id); }
    });
    vm.runInContext(source, context);
    const store = window.dataStore;
    const samples = [];
    Object.assign(store, {
        _readyState: 'ready', _storageMode: 'idb', DB_KEY: 'test', db: { note: '' },
        _storage: { flushSync(_, value) { samples.push(value.note); }, async write() {} }
    });
    const save = note => { store.db.note = note; store.save({ render: false, sync: false }); };
    return { store, save, samples, ticks, handlers, notices, window };
}

test('save during an asynchronous write is drained in order; concurrent flush callers share completion', async () => {
    const { store, save, samples, ticks, handlers } = harness();
    const entries = [], write = gate();
    store._storage.write = (_key, db) => {
        entries.push(db.note);
        if (entries.length === 1) return write.promise;
    };
    store.bindFlushHooks();
    save('first');
    const first = store.flush();
    const joined = store.flush();
    handlers.get('pagehide')();
    assert.deepEqual(samples, ['first', 'first'], 'existing synchronous exit snapshot remains available');
    save('second');
    save('last');
    assert.deepEqual(entries, ['first']);
    assert.equal(store._dbDirty, true);
    assert.ok(store._pendingPersistPromise);
    write.resolve();
    await Promise.all([first, joined]);
    assert.deepEqual(entries, ['first', 'last']);
    assert.equal(store._dbDirty, false);
    assert.equal(store._pendingPersistPromise, null);
    assert.equal(ticks.size, 0);
});

test('save during advice flush shares the same drain and only queues a completed snapshot', async () => {
    const { store, save, window } = harness();
    const writes = [], entered = gate(), tail = gate();
    const pushes = [];
    window.sync = { scheduleAutoPush: () => pushes.push(writes.slice()) };
    store._storage.write = (_key, db) => writes.push(db.note);
    let tails = 0;
    store.advice = { flush() {
        if (++tails === 1) { entered.resolve(); return tail.promise; }
    } };
    save('initial');
    const first = store.flush();
    await entered.promise;
    const pending = store._pendingPersistPromise;
    save('while the advice collection writes');
    assert.equal(store._pendingPersistPromise, pending);
    assert.deepEqual(pushes, []);
    tail.resolve();
    await Promise.all([first, pending]);
    assert.deepEqual(writes, ['initial', 'while the advice collection writes']);
    assert.deepEqual(pushes, [writes]);
    assert.equal(tails, 2);
    assert.equal(store._dbDirty, false);
});

test('a failed adapter write keeps dirty and settles callers without retrying forever', async () => {
    const { store, save, ticks, notices, window } = harness();
    let pushes = 0;
    window.sync = { scheduleAutoPush() { pushes++; } };
    store._storage.isolated = true;
    const failure = new Error('atomic write failed');
    const rejected = gate(), writes = [];
    store._storage.write = (_key, db) => {
        writes.push(db.note);
        if (writes.length === 1) return rejected.promise;
    };
    save('not yet saved');
    const first = store.flush(), joined = store.flush();
    rejected.reject(failure);
    const outs = await Promise.allSettled([first, joined]);
    assert.ok(outs.every(result => result.status === 'rejected' && result.reason === failure));
    assert.equal(store._dbDirty, true);
    assert.equal(store._pendingPersistPromise, null);
    assert.deepEqual(notices, ['flush:failed']);
    assert.equal(ticks.size, 0);
    assert.deepEqual(writes, ['not yet saved']);
    await store.flush(); // An explicit retry uses the current unsaved state.
    assert.deepEqual(writes, ['not yet saved', 'not yet saved']);
    assert.equal(store._dbDirty, false);
    assert.equal(pushes, 0, 'isolated writes never queue live sync');
});
