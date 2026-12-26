// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { installSettlementFixture } from './workout-settlement-fixture.mjs';
import { fileURLToPath } from 'node:url';
import * as trainingDosePure from '../training-dose-pure.js';
import * as trainingCompilerPure from '../training-compiler-pure.js';
import * as cardioPure from '../workout-cardio-pure.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function createSharedBus() {
    const store = new Map();
    const channels = new Set();
    const windowTargets = new Set();

    // Spec-compliant Web Locks simulator (exclusive, ifAvailable, signal, steal, query)
    const locks = new Map(); // name -> { owner: { name, clientId, holdPromise, rejectHold, resolveHold }, queue: [] }

    function tryGrantNext(name) {
        const entry = locks.get(name);
        if (!entry || entry.owner || entry.queue.length === 0) return;
        const next = entry.queue.shift();
        if (next.aborted) {
            tryGrantNext(name);
            return;
        }
        next.grant();
    }

    function requestWebLock(clientId, name, opts = {}, cb) {
        if (typeof opts === 'function') { cb = opts; opts = {}; }
        if (!locks.has(name)) locks.set(name, { owner: null, queue: [] });
        const entry = locks.get(name);

        if (opts.steal && entry.owner) {
            const stolen = entry.owner;
            entry.owner = null;
            entry.queue.forEach((q) => {
                if (!q.aborted) q.abort(new DOMException('Lock stolen', 'AbortError'));
            });
            entry.queue.length = 0;
            stolen.rejectHold(new DOMException('Lock broken by steal', 'AbortError'));
        }

        if (opts.ifAvailable && entry.owner) {
            return Promise.resolve().then(() => cb(null));
        }

        return new Promise((resolve, reject) => {
            if (opts.signal?.aborted) {
                reject(new DOMException('Aborted', 'AbortError'));
                return;
            }
            const item = {
                aborted: false,
                abort(err) {
                    if (this.aborted) return;
                    this.aborted = true;
                    reject(err || new DOMException('Aborted', 'AbortError'));
                },
                grant() {
                    if (this.aborted) return;
                    let rejectHold;
                    const stolenPromise = new Promise((_, rej) => { rejectHold = rej; });
                    const holder = { name, clientId, rejectHold };
                    entry.owner = holder;
                    Promise.resolve()
                        .then(() => cb({ name, mode: 'exclusive' }))
                        .then((val) => {
                            if (entry.owner === holder) {
                                entry.owner = null;
                                tryGrantNext(name);
                            }
                            resolve(val);
                        }, (err) => {
                            if (entry.owner === holder) {
                                entry.owner = null;
                                tryGrantNext(name);
                            }
                            reject(err);
                        });
                    stolenPromise.catch((err) => {
                        reject(err);
                    });
                }
            };

            if (opts.signal) {
                opts.signal.addEventListener('abort', () => {
                    const idx = entry.queue.indexOf(item);
                    if (idx >= 0) entry.queue.splice(idx, 1);
                    item.abort(new DOMException('Timed out', 'AbortError'));
                }, { once: true });
            }

            if (!entry.owner) {
                item.grant();
            } else {
                entry.queue.push(item);
            }
        });
    }

    function queryWebLocks() {
        const held = [];
        for (const [name, entry] of locks.entries()) {
            if (entry.owner) held.push({ name, mode: 'exclusive', clientId: entry.owner.clientId });
        }
        return Promise.resolve({ held, pending: [] });
    }

    // Spec-compliant serialized IndexedDB mock with async microtask/timer interleaving
    const idbTables = new Map(); // storeName -> Map<key, value>
    let idbTxTail = Promise.resolve();

    function createMockIndexedDB() {
        return {
            open(name) {
                const req = { onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null, result: null };
                queueMicrotask(() => {
                    if (!idbTables.has('locks')) idbTables.set('locks', new Map());
                    const db = {
                        objectStoreNames: { contains: (s) => idbTables.has(s) },
                        createObjectStore(s) {
                            if (!idbTables.has(s)) idbTables.set(s, new Map());
                            return {};
                        },
                        transaction(storeNames) {
                            const storeName = Array.isArray(storeNames) ? storeNames[0] : storeNames;
                            const tx = { oncomplete: null, onerror: null, onabort: null, _aborted: false, _ops: [], _started: false };
                            const storeObj = {
                                get(key) {
                                    const r = { onsuccess: null, onerror: null, result: undefined };
                                    tx._ops.push(async () => {
                                        await new Promise((res) => setTimeout(res, 2));
                                        if (tx._aborted) return;
                                        const map = idbTables.get(storeName) || new Map();
                                        const v = map.get(key);
                                        r.result = v === undefined ? undefined : JSON.parse(JSON.stringify(v));
                                        r.onsuccess?.({ target: r });
                                    });
                                    return r;
                                },
                                put(val) {
                                    const r = { onsuccess: null, onerror: null, result: val?.key };
                                    tx._ops.push(async () => {
                                        if (tx._aborted) return;
                                        if (!idbTables.has(storeName)) idbTables.set(storeName, new Map());
                                        idbTables.get(storeName).set(val.key, JSON.parse(JSON.stringify(val)));
                                        r.onsuccess?.({ target: r });
                                    });
                                    return r;
                                },
                                delete(key) {
                                    const r = { onsuccess: null, onerror: null, result: undefined };
                                    tx._ops.push(async () => {
                                        if (tx._aborted) return;
                                        idbTables.get(storeName)?.delete(key);
                                        r.onsuccess?.({ target: r });
                                    });
                                    return r;
                                }
                            };
                            tx.objectStore = () => storeObj;
                            tx.abort = () => {
                                tx._aborted = true;
                            };

                            const prev = idbTxTail;
                            const nextTx = prev.catch(() => {}).then(async () => {
                                // Drain all queued synchronous & callback-chained operations atomically for this transaction
                                for (let i = 0; i < tx._ops.length; i += 1) {
                                    if (tx._aborted) break;
                                    await tx._ops[i]();
                                }
                                if (tx._aborted) {
                                    tx.onabort?.({});
                                } else {
                                    tx.oncomplete?.({});
                                }
                            });
                            idbTxTail = nextTx;
                            return tx;
                        }
                    };
                    req.result = db;
                    req.onupgradeneeded?.({ target: req });
                    req.onsuccess?.({ target: req });
                });
                return req;
            }
        };
    }

    function createStorageApi(ownerWindow, isFrozenFn) {
        return {
            getItem(k) { return store.has(k) ? store.get(k) : null; },
            setItem(k, v) {
                const prev = store.has(k) ? store.get(k) : null;
                const val = String(v);
                store.set(k, val);
                for (const w of windowTargets) {
                    if (w === ownerWindow || w._isFrozen?.()) continue;
                    w._dispatch('storage', { key: k, oldValue: prev, newValue: val });
                }
            },
            removeItem(k) {
                const prev = store.has(k) ? store.get(k) : null;
                store.delete(k);
                for (const w of windowTargets) {
                    if (w === ownerWindow || w._isFrozen?.()) continue;
                    w._dispatch('storage', { key: k, oldValue: prev, newValue: null });
                }
            }
        };
    }

    return { store, channels, locks, idbTables, windowTargets, requestWebLock, queryWebLocks, createMockIndexedDB, createStorageApi };
}

function createTabEnv(bus, { confirmResult = true, confirmFn = null, useWebLocks = true, useIndexedDb = true, useFailingIdb = false, loadCardio = false, loadCore = false, clientId = '' } = {}) {
    const listeners = new Map();
    const docListeners = new Map();
    const activeTimers = new Set();
    let frozen = false;
    const cid = clientId || `client-${Math.random().toString(36).slice(2, 7)}`;

    const windowObj = {
        confirm: confirmFn || (() => confirmResult),
        alert() {},
        location: { hash: '#/workout' },
        toast: { msgs: [], show(m, t) { this.msgs.push({ m, t }); } },
        dispatchEvent() {},
        _isFrozen: () => frozen,
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        _dispatch(type, ev = {}) {
            if (frozen) return;
            for (const fn of listeners.get(type) || []) fn(ev);
        }
    };
    bus.windowTargets.add(windowObj);

    const localStorage = bus.createStorageApi(windowObj, () => frozen);

    class MockBroadcastChannel {
        constructor(name) {
            this.name = name;
            this.onmessage = null;
            this.closed = false;
            this._isFrozen = () => frozen;
            bus.channels.add(this);
        }
        postMessage(data) {
            if (this.closed || frozen) return;
            for (const ch of bus.channels) {
                if (ch === this || ch.closed || ch.name !== this.name || ch._isFrozen?.()) continue;
                ch.onmessage?.({ data: JSON.parse(JSON.stringify(data)) });
            }
        }
        close() { this.closed = true; bus.channels.delete(this); }
    }

    const navigatorObj = useWebLocks ? {
        locks: {
            request(name, opts, cb) { return bus.requestWebLock(cid, name, opts, cb); },
            query() { return bus.queryWebLocks(); }
        }
    } : {};

    const history = [];
    const dataObj = {
        db: { actions: [], routines: [], history, workoutDrafts: [], actualSetsBuffer: [], health: { dailyPlans: [] }, rehabPolicy: {}, cardio: { type: 'walk', weight: 70, target: 30 } },
        save() {},
        saveAndBackup() {},
        render() {},
        logicalDateKey: () => '2026-12-08',
        activeRecords: (arr) => (arr || []).filter((x) => x && !x.deleted),
        generateRecordId: (p) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    };

    const domMap = new Map();
    const getDom = (id) => {
        if (!domMap.has(id)) {
            const defaults = {
                cardioType: 'walk',
                cardioWeight: '70',
                cardioTarget: '30',
                cardioEditType: 'walk',
                cardioEditMin: '1',
                cardioEditSec: '0',
                cardioEditWeight: '70',
                cardioEditTarget: '30',
                cardioEditCal: '10'
            };
            domMap.set(id, {
                id,
                value: defaults[id] || '',
                innerText: '',
                textContent: '',
                style: {},
                classList: { add() {}, remove() {}, toggle() {} },
                setAttribute() {},
                appendChild() {},
                querySelector() { return loadCore ? { style: {} } : null; }
            });
        }
        return domMap.get(id);
    };

    const workoutObj = {
        mode: 'strength',
        isPlaying: false,
        isPaused: false,
        totalSec: 0,
        _runToken: 1,
        timer: null,
        sessionInt: null,
        _phaseLeft: null,
        _lastActiveAt: null,
        _workoutActionsSnapshot: null,
        setMode(m) { this.mode = m; },
        updateStateClasses() {},
        updateUI() {},
        resetMainPanel() {},
        renderPip() {},
        keepAudioAlive() {},
        initBackGuard() {},
        acquireWakeLock() {},
        releaseWakeLock() {},
        setupMediaSession() {},
        closePip() {},
        speak() { return Promise.resolve(); },
        playCue() {},
        showToast() {},
        haltPlaybackForYield() {
            this._runToken += 1;
            try { ctx.cardio?.haltForYield?.(); } catch {}
            this.isPlaying = false;
            this.isPaused = false;
            this.timer = null;
            this.sessionInt = null;
            this._phaseLeft = null;
            this._lastActiveAt = null;
        }
    };

    const documentObj = {
        hidden: false,
        body: { classList: { add() {}, remove() {}, toggle() {} } },
        // Lock/journal simulations have no mounted timer; browser tests own timer rendering.
        getElementById(id) { return id === 'twTimerSurface' ? null : getDom(id); },
        querySelector() { return null; },
        querySelectorAll(sel) {
            if (sel === '.stat-label') return [{ innerText: '' }, { innerText: '' }, { innerText: '' }];
            return [];
        },
        createElement() { return { className: '', value: '', textContent: '', setAttribute() {}, addEventListener() {}, appendChild() {}, replaceChildren() {}, remove() {} }; },
        addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, new Set());
            docListeners.get(type).add(fn);
        },
        _dispatch(type, ev = {}) {
            for (const fn of docListeners.get(type) || []) fn(ev);
        }
    };

    const workoutEngineObj = {
        _runToken: 1,
        state: { phase: 'hold', actionIndex: 0, setIndex: 0, repIndex: 0, sideIndex: 0, phaseLeft: 20 },
        currentActions: () => [],
        isRunActive: (tok) => workoutObj.isPlaying && workoutObj._runToken === tok,
        snapshot: () => workoutEngineObj.state,
        restore() {},
        compensateElapsed() {}
    };

    const failingIndexedDb = {
        open() {
            const req = { onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null, result: null };
            queueMicrotask(() => { req.onerror?.({}); });
            return req;
        }
    };

    const ctx = {
        window: windowObj,
        document: documentObj,
        navigator: navigatorObj,
        indexedDB: useFailingIdb ? failingIndexedDb : (useIndexedDb ? bus.createMockIndexedDB() : undefined),
        speechSynthesis: { cancel() {}, speak() {}, resume() {} },
        SpeechSynthesisUtterance: function SpeechSynthesisUtterance(t) { this.text = t; },
        localStorage,
        BroadcastChannel: MockBroadcastChannel,
        CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d?.detail; },
        AbortController,
        DOMException,
        confirm: (...args) => windowObj.confirm(...args),
        alert: (...args) => windowObj.alert(...args),
        data: dataObj,
        workout: workoutObj,
        cardio: { isRunning: false, isPaused: false, seconds: 0 },
        workoutEngine: workoutEngineObj,
        trainingDosePure: undefined,
        trainingCompilerPure: undefined,
        console,
        Date,
        Math,
        JSON,
        Set,
        Map,
        Promise,
        setInterval(fn, ms) {
            const h = globalThis.setInterval(() => { if (!frozen) fn(); }, ms);
            activeTimers.add(h);
            return h;
        },
        clearInterval(h) { activeTimers.delete(h); globalThis.clearInterval(h); },
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout
    };
    windowObj.data = dataObj;
    windowObj.workout = workoutObj;
    windowObj.cardio = ctx.cardio;
    windowObj.workoutEngine = workoutEngineObj;
    windowObj.speechSynthesis = ctx.speechSynthesis;
    windowObj.SpeechSynthesisUtterance = ctx.SpeechSynthesisUtterance;
    windowObj.workoutVoice = { unlockAudio() {}, speak: () => Promise.resolve(), cancel() {} };
    ctx.globalThis = ctx;

    ctx.trainingDosePure = trainingDosePure;
    ctx.trainingCompilerPure = trainingCompilerPure;
    ctx.cardioPure = cardioPure;
    windowObj.trainingDosePure = trainingDosePure;
    windowObj.trainingCompilerPure = trainingCompilerPure;
    windowObj.cardioPure = cardioPure;
    installSettlementFixture(ctx, dataObj, localStorage);
    vm.createContext(ctx);
    if (loadCore) {
        dataObj.saveAndBackup = () => {};
        dataObj.activeRecords = (arr) => (arr || []).filter((x) => x && !x.deleted);
        ctx.errorBus = { event() {}, report() {} };
        ctx.haptics = { light() {}, medium() {}, success() {} };
        ctx.workoutState = { clear() { localStorage.removeItem('rehab_active_session'); }, markActive() {} };
        vm.runInContext(fs.readFileSync(path.join(root, 'workout-core.js'), 'utf8'), ctx);
        workoutObj.speak = () => Promise.resolve();
        workoutObj.showToast = () => {};
        workoutObj.acquireWakeLock = () => Promise.resolve();
        workoutObj.releaseWakeLock = () => {};
        workoutObj.keepAudioAlive = () => {};
        workoutObj.initBackGuard = () => {};
        workoutObj.setupMediaSession = () => {};
        workoutObj.closePip = () => {};
        workoutObj.renderPip = () => {};
        workoutObj.updatePipButton = () => {};
    }
    if (loadCardio) {
        ctx.cardio = undefined;
        vm.runInContext(fs.readFileSync(path.join(root, 'workout-cardio.js'), 'utf8'), ctx);
        ctx.cardio = windowObj.cardio;
    }
    vm.runInContext(fs.readFileSync(path.join(root, 'workout-tab-lock.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(root, 'training-runtime.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(root, 'workout-state.js'), 'utf8'), ctx);

    return {
        ctx,
        window: windowObj,
        document: documentObj,
        workout: workoutObj,
        cardio: ctx.cardio,
        data: dataObj,
        workoutTabLock: windowObj.workoutTabLock,
        trainingRuntime: windowObj.trainingRuntime,
        workoutState: windowObj.workoutState,
        freeze() { frozen = true; documentObj.hidden = true; },
        unfreeze() { frozen = false; documentObj.hidden = false; },
        destroy() {
            frozen = true;
            for (const h of activeTimers) globalThis.clearInterval(h);
            activeTimers.clear();
            for (const ch of bus.channels) {
                if (ch._isFrozen === undefined || ch === null) continue;
            }
            bus.windowTargets.delete(windowObj);
        }
    };
}

function makeDraft(tab, id = 'draft-free') {
    const dose = tab.ctx.trainingDosePure;
    return dose.createWorkoutDraft({
        id,
        items: [dose.createWorkoutItem({
            itemId: 'i1',
            name: '深蹲保持',
            dose: dose.createDoseV2({ mode: 'timed-set', sets: [dose.createSetSpec({ setId: 's1', common: { setDurationSec: 25 }, restAfterSetSec: 0 })] })
        })]
    });
}

test('Scenario 1: Simultaneous concurrent acquire() under shared Web Locks allows strictly 1 winner and 0 dual owners', async () => {
    const bus = createSharedBus();
    const tabA = createTabEnv(bus, { useWebLocks: true, useIndexedDb: true });
    const tabB = createTabEnv(bus, { useWebLocks: true, useIndexedDb: true });

    try {
        const [resA, resB] = await Promise.all([
            tabA.workoutTabLock.acquire('run-race-wl', { force: false }),
            tabB.workoutTabLock.acquire('run-race-wl', { force: false })
        ]);
        const winners = [
            { name: 'A', tab: tabA, res: resA },
            { name: 'B', tab: tabB, res: resB }
        ].filter((x) => x.res.ok);
        const losers = [
            { name: 'A', tab: tabA, res: resA },
            { name: 'B', tab: tabB, res: resB }
        ].filter((x) => !x.res.ok);

        assert.equal(winners.length, 1, 'Strictly one tab can acquire global Web Lock concurrently');
        assert.equal(losers.length, 1);
        assert.equal(winners[0].res.backend, 'web-locks');
        assert.equal(winners[0].tab.workoutTabLock.hasOwnership(), true);
        assert.equal(losers[0].tab.workoutTabLock.hasOwnership(), false);
        assert.equal(winners[0].res.lock.globalWebLock, 'rehab_training_active_owner');

        const activeOwners = [tabA, tabB].filter((t) => t.workoutTabLock.hasOwnership()).length;
        assert.equal(activeOwners, 1);
    } finally {
        tabA.destroy();
        tabB.destroy();
    }
});

test('Scenario 2: Simultaneous concurrent acquire() under IndexedDB readwrite fallback (no Web Locks) with deliberate async delay allows strictly 1 winner', async () => {
    const bus = createSharedBus();
    const tabA = createTabEnv(bus, { useWebLocks: false, useIndexedDb: true });
    const tabB = createTabEnv(bus, { useWebLocks: false, useIndexedDb: true });

    try {
        const [resA, resB] = await Promise.all([
            tabA.workoutTabLock.acquire('run-race-idb', { force: false }),
            tabB.workoutTabLock.acquire('run-race-idb', { force: false })
        ]);
        const okCount = [resA.ok, resB.ok].filter(Boolean).length;
        assert.equal(okCount, 1, 'IndexedDB readwrite transaction must serialize interleaved concurrent acquire() calls');
        const winner = resA.ok ? resA : resB;
        assert.equal(winner.backend, 'indexeddb');
        assert.equal([tabA, tabB].filter((t) => t.workoutTabLock.hasOwnership()).length, 1);
    } finally {
        tabA.destroy();
        tabB.destroy();
    }
});

test('Scenario 3: Concurrent TTL expiry boundary race allows strictly 1 winner with epoch > expiredEpoch under both Web Locks and IDB', async () => {
    for (const useWebLocks of [true, false]) {
        const bus = createSharedBus();
        const expired = {
            tabId: 'tab-expired-xyz',
            runId: 'run-ttl-race',
            epoch: 7,
            updatedAt: Date.now() - 30000,
            expiresAt: Date.now() - 1
        };
        bus.store.set('rehab_training_tab_lock', JSON.stringify(expired));
        bus.store.set('rehab_training_lock_epoch', JSON.stringify(7));

        const tabA = createTabEnv(bus, { useWebLocks, useIndexedDb: true });
        const tabB = createTabEnv(bus, { useWebLocks, useIndexedDb: true });
        try {
            assert.equal(tabA.trainingRuntime.getActiveForeignLock(), null);
            assert.equal(tabB.trainingRuntime.getActiveForeignLock(), null);
            const [resA, resB] = await Promise.all([
                tabA.trainingRuntime.acquireForRestore({ runId: 'run-ttl-race', phases: [] }, { force: false }),
                tabB.trainingRuntime.acquireForRestore({ runId: 'run-ttl-race', phases: [] }, { force: false })
            ]);
            assert.equal([resA.ok, resB.ok].filter(Boolean).length, 1, `mode(webLocks=${useWebLocks}) must allow strictly 1 winner at TTL boundary`);
            const win = resA.ok ? resA : resB;
            assert.ok(win.lock.epoch > 7, 'Winning epoch must strictly exceed expired epoch 7');
        } finally {
            tabA.destroy();
            tabB.destroy();
        }
    }
});

test('Scenario 4 & 5: Polite takeover ack, frozen-tab steal:true takeover, and woken frozen tab MUST NOT reclaim transferred lock (while held OR after release)', async () => {
    const bus = createSharedBus();
    const tabA = createTabEnv(bus, { confirmResult: true });
    let tabB = null;
    let tabC = null;

    try {
        const draft = makeDraft(tabA);
        tabA.data.db.workoutDrafts.push(draft);
        const prepA = await tabA.trainingRuntime.prepareSession([], { draft, runId: 'run-freeze-1' });
        assert.equal(prepA.ok, true);
        tabA.workout.isPlaying = true;
        tabA.workout.timer = 1;
        tabA.workoutState.saveJournal();
        const lockA = tabA.workoutTabLock.readTabLock();
        assert.equal(lockA.epoch, 1);

        // Polite takeover by Tab B (Tab A active & responsive)
        tabB = createTabEnv(bus, { confirmResult: true });
        const politeRes = await tabB.trainingRuntime.acquireTabLock('run-freeze-1', { force: true, takeoverTimeoutMs: 250 });
        assert.equal(politeRes.ok, true);
        assert.equal(politeRes.acked, true, 'Polite takeover receives yield-ack from original tab');
        assert.equal(politeRes.stolen, false);
        assert.ok(politeRes.lock.epoch > lockA.epoch);
        assert.equal(tabA.workout.isPlaying, false);
        assert.equal(tabA.trainingRuntime.hasOwnership(), false);
        assert.equal(tabA.trainingRuntime.isYielded(), true);

        // Freeze Tab B in background, then Tab C takes over via steal: true
        tabB.workout.isPlaying = true;
        tabB.workoutState.saveJournal();
        tabB.freeze();

        tabC = createTabEnv(bus, { confirmResult: true });
        const stealRes = await tabC.trainingRuntime.acquireTabLock('run-freeze-1', { force: true, takeoverTimeoutMs: 80 });
        assert.equal(stealRes.ok, true);
        assert.equal(stealRes.stolen, true, 'Frozen tab unresponsiveness falls back to Web Locks steal: true');
        assert.ok(stealRes.lock.epoch > politeRes.lock.epoch);
        assert.equal(tabC.trainingRuntime.hasOwnership(), true);

        // Wake Tab B back to foreground while Tab C holds lock -> Tab B MUST yield immediately and NEVER reclaim
        tabB.unfreeze();
        tabB.document._dispatch('visibilitychange');
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(tabB.trainingRuntime.hasOwnership(), false, 'Woken frozen tab must immediately lose ownership');
        assert.equal(tabB.trainingRuntime.isYielded(), true, 'Woken frozen tab must enter yielded state');
        assert.equal(tabB.workout.isPlaying, false, 'Woken frozen tab must halt playback');
        assert.equal(tabC.trainingRuntime.hasOwnership(), true, 'Tab C must remain sole owner');

        // Even if Tab C later releases lock, stale verify on Tab B cannot self-reclaim
        tabC.workoutTabLock.release({ reason: 'done' });
        assert.equal(tabB.trainingRuntime.verifyOwnership({ allowSelfReclaim: true }), false);
        assert.equal(tabB.trainingRuntime.hasOwnership(), false);
    } finally {
        tabA.destroy();
        tabB?.destroy();
        tabC?.destroy();
    }
});

test('Scenario 6 & 7: Epoch stays globally monotonic across release -> close -> reopen, and finalized ledger blocks stale restore + crash probe works', async () => {
    for (const useWebLocks of [true, false]) {
        const bus = createSharedBus();
        const t1 = createTabEnv(bus, { useWebLocks, useIndexedDb: !useWebLocks });
        const r1 = await t1.workoutTabLock.acquire('run-ep-1');
        assert.equal(r1.ok, true);
        assert.equal(r1.lock.epoch, 1);
        t1.workoutTabLock.release({ reason: 'finished' });
        assert.equal(bus.store.has('rehab_training_tab_lock'), false, 'Active lock key cleared on release');
        assert.equal(JSON.parse(bus.store.get('rehab_training_lock_epoch')), 1, 'Epoch high-water mark MUST persist after release');
        t1.destroy();

        const t2 = createTabEnv(bus, { useWebLocks, useIndexedDb: !useWebLocks });
        const r2 = await t2.workoutTabLock.acquire('run-ep-2');
        assert.equal(r2.ok, true);
        assert.equal(r2.lock.epoch, 2, `Second tab after release+close+reopen (webLocks=${useWebLocks}) MUST advance epoch to 2, not reset to 1`);
        t2.workoutTabLock.release({ reason: 'finished' });
        t2.destroy();

        const t3 = createTabEnv(bus, { useWebLocks, useIndexedDb: !useWebLocks });
        const r3 = await t3.workoutTabLock.acquire('run-ep-3');
        assert.equal(r3.ok, true);
        assert.equal(r3.lock.epoch, 3, 'Third reopen MUST advance epoch to 3');

        // Finalized ledger blocks stale restore across tabs
        t3.trainingRuntime.markFinalized('run-done-x');
        t3.workoutTabLock.release({ reason: 'close' });
        t3.destroy();

        const t4 = createTabEnv(bus, { useWebLocks, useIndexedDb: !useWebLocks });
        assert.equal(t4.trainingRuntime.isFinalized('run-done-x'), true);
        const blocked = await t4.trainingRuntime.acquireForRestore({ runId: 'run-done-x', phases: [] });
        assert.equal(blocked.ok, false);
        assert.equal(blocked.reason, 'already-finalized');

        // Dead globalWebLock crash probe removes orphan lock cleanly
        if (useWebLocks) {
            bus.store.set('rehab_training_tab_lock', JSON.stringify({
                tabId: 'tab-crashed-xyz',
                runId: 'run-crashed-9',
                epoch: 9,
                updatedAt: Date.now(),
                expiresAt: Date.now() + 60000,
                globalWebLock: 'rehab_training_active_owner'
            }));
            const probe = await t4.trainingRuntime.probeForeignLockAlive();
            assert.equal(probe.alive, false);
            assert.equal(probe.reason, 'crashed');
            assert.equal(bus.store.has('rehab_training_tab_lock'), false);
        }
        t4.destroy();
    }
});

test('Scenario 8: Lock-first startup order in workout-core & workout-state never sets isPlaying=true or starts sessionInt before lock is acquired', async () => {
    const bus = createSharedBus();
    const tabA = createTabEnv(bus, { confirmResult: false });
    const tabB = createTabEnv(bus, { confirmResult: false });

    try {
        // Hold lock in Tab A
        await tabA.workoutTabLock.acquire('run-order-1');
        const rtSnap = {
            runId: 'run-order-1',
            phases: [{ phaseId: 'p1', kind: 'work', itemId: 'i1', durationSec: 10 }],
            cursor: 0,
            planRevision: 1
        };
        const journal = {
            schemaVersion: 2,
            journal: 'rehab-session',
            mode: 'strength',
            isPlaying: true,
            isPaused: false,
            totalSec: 5,
            updatedAt: new Date().toISOString(),
            strength: { phase: 'hold', actionIndex: 0, setIndex: 0, repIndex: 0, sideIndex: 0 },
            trainingRuntime: rtSnap
        };
        bus.store.set('rehab_active_session', JSON.stringify(journal));

        // Tab B declines/loses lock acquire -> MUST NEVER set isPlaying=true or start sessionInt
        const restored = await tabB.workoutState.restoreStrength(journal, { forceTakeover: false });
        assert.equal(restored, false);
        assert.equal(tabB.workout.isPlaying, false);
        assert.equal(tabB.workout.sessionInt, null);

        // Also test prepareAndAcquireSession failure with promptTakeover:false
        const draft = makeDraft(tabB);
        tabB.data.db.workoutDrafts.push(draft);
        const prepFail = await tabB.trainingRuntime.prepareAndAcquireSession([], { draft, promptTakeover: false });
        assert.ok(prepFail.error);
        assert.equal(prepFail.blockedByLock, true);
        assert.equal(tabB.trainingRuntime.hasOwnership(), false);
    } finally {
        tabA.destroy();
        tabB.destroy();
    }
});

test('Scenario 9: Fail-closed when both Web Locks and IndexedDB are unavailable or IDB open fails (zero non-atomic localStorage lock)', async () => {
    const bus = createSharedBus();
    let confirmCalls = 0;
    const tabA = createTabEnv(bus, { useWebLocks: false, useIndexedDb: false, loadCardio: true, confirmFn: () => { confirmCalls += 1; return true; } });
    const tabB = createTabEnv(bus, { useWebLocks: false, useIndexedDb: false, loadCardio: true, confirmFn: () => { confirmCalls += 1; return true; } });
    const tabFailingIdb = createTabEnv(bus, { useWebLocks: false, useIndexedDb: true, useFailingIdb: true, loadCardio: true });

    try {
        assert.equal(tabA.workoutTabLock.isAtomicLockSupported(), false);
        const [resA, resB, resFailIdb] = await Promise.all([
            tabA.workoutTabLock.acquire('run-unsupported-1', { force: false }),
            tabB.workoutTabLock.acquire('run-unsupported-2', { force: true }),
            tabFailingIdb.workoutTabLock.acquire('run-fail-idb', { force: false })
        ]);

        assert.equal(resA.ok, false);
        assert.equal(resA.reason, 'atomic-lock-unsupported');
        assert.equal(resA.backend, 'unsupported');
        assert.equal(resB.ok, false);
        assert.equal(resB.reason, 'atomic-lock-unsupported');
        assert.equal(resFailIdb.ok, false);
        assert.equal(resFailIdb.reason, 'atomic-lock-unsupported');
        assert.equal(bus.store.has('rehab_training_tab_lock'), false, 'Fail-closed path must never write lock record');
        assert.equal(tabA.workoutTabLock.hasOwnership(), false);
        assert.equal(tabB.workoutTabLock.hasOwnership(), false);
        assert.equal(tabFailingIdb.workoutTabLock.hasOwnership(), false);

        // prepareAndAcquireSession and cardio.toggle() must fail closed without prompting takeover
        const draft = makeDraft(tabA);
        tabA.data.db.workoutDrafts.push(draft);
        const prep = await tabA.trainingRuntime.prepareAndAcquireSession([], { draft });
        assert.equal(prep.blockedByUnsupported, true);
        assert.equal(confirmCalls, 0);

        await tabA.cardio.toggle();
        assert.equal(tabA.cardio.isRunning, false);
        assert.equal(tabA.cardio.timer, null);
        assert.equal(tabA.workout.isPlaying, false);
    } finally {
        tabA.destroy();
        tabB.destroy();
        tabFailingIdb.destroy();
    }
});

test('Scenario 10: Cardio unified mutex, cross-mode Strength <-> Cardio takeover, simultaneous Cardio restore & idempotent settlement', async () => {
    const bus = createSharedBus();
    const tabA = createTabEnv(bus, { useWebLocks: false, useIndexedDb: true, loadCardio: true, confirmResult: false });
    const tabB = createTabEnv(bus, { useWebLocks: false, useIndexedDb: true, loadCardio: true, confirmResult: false });
    let tabC = null;

    try {
        tabA.workout.setMode('cardio');
        tabB.workout.setMode('cardio');

        // 1. Concurrent Cardio start across 2 tabs under IDB atomic fallback -> strictly 1 winner
        await Promise.all([tabA.cardio.toggle(), tabB.cardio.toggle()]);
        const cardioWinners = [tabA, tabB].filter((t) => t.cardio.isRunning && t.workout.isPlaying && t.workoutTabLock.hasOwnership());
        const cardioLoser = [tabA, tabB].find((t) => !t.workoutTabLock.hasOwnership());
        assert.equal(cardioWinners.length, 1, 'Simultaneous cardio toggle must yield strictly 1 owner');
        assert.equal(cardioLoser.cardio.isRunning, false);
        assert.equal(cardioLoser.cardio.timer, null);
        assert.equal(cardioLoser.workout.isPlaying, false);

        const cardioOwner = cardioWinners[0];
        const cardioEpoch = cardioOwner.workoutTabLock.readTabLock().epoch;
        const cardioRunId = cardioOwner.cardio.runId;
        assert.ok(cardioRunId.startsWith('cardio-'));

        // 2. Cross-mode takeover: other tab starts Strength with takeover confirmed -> Cardio owner halts automatically
        cardioLoser.workout.setMode('strength');
        const strengthDraft = makeDraft(cardioLoser);
        cardioLoser.data.db.workoutDrafts.push(strengthDraft);
        cardioLoser.window.confirm = () => true;
        const prepStrength = await cardioLoser.trainingRuntime.prepareAndAcquireSession([], { draft: strengthDraft, runId: 'run-cross-1' });
        assert.equal(prepStrength.ok, true);
        cardioLoser.workout.isPlaying = true;
        const strengthEpoch = cardioLoser.workoutTabLock.readTabLock().epoch;
        assert.ok(strengthEpoch > cardioEpoch, 'Strength takeover over cardio must advance epoch');
        assert.equal(cardioOwner.cardio.isRunning, false, 'Yielded cardio tab must stop running');
        assert.equal(cardioOwner.cardio.timer, null, 'Yielded cardio tab must clear timer');
        assert.equal(cardioOwner.workout.isPlaying, false);
        assert.equal(cardioOwner.workoutTabLock.isYielded(), true);

        // 3. Reverse cross-mode takeover: Tab C starts Cardio with takeover confirmed -> Strength tab yields cleanly
        tabC = createTabEnv(bus, { useWebLocks: false, useIndexedDb: true, loadCardio: true, confirmResult: true });
        tabC.workout.setMode('cardio');
        await tabC.cardio.toggle();
        assert.equal(tabC.cardio.isRunning, true);
        assert.equal(tabC.workoutTabLock.hasOwnership(), true);
        assert.ok(tabC.workoutTabLock.readTabLock().epoch > strengthEpoch);
        assert.equal(cardioLoser.trainingRuntime.hasOwnership(), false);
        assert.equal(cardioLoser.workout.isPlaying, false);

        // 4. Reset Tab C (clears lock), seed cardio journal, and race two tabs restoring simultaneously
        tabC.cardio.seconds = 25;
        tabC.workout.totalSec = 25;
        tabC.workoutState.saveJournal();
        const savedCardioJournal = JSON.parse(bus.store.get('rehab_active_session'));
        savedCardioJournal.cardio.runId = 'cardio-race-restore-1';
        bus.store.set('rehab_active_session', JSON.stringify(savedCardioJournal));
        tabC.cardio.reset();

        // restoreJournal in fresh tabs A & B (reset doesn't clear seeded journal if protected; re-seed cleanly to be explicit)
        bus.store.set('rehab_active_session', JSON.stringify(savedCardioJournal));
        tabA.window.confirm = () => true;
        tabB.window.confirm = () => true;
        const [rA, rB] = await Promise.all([
            tabA.workoutState.restoreIfNeeded(),
            tabB.workoutState.restoreIfNeeded()
        ]);
        assert.equal([rA, rB].filter((v) => v === true).length, 1, 'Simultaneous cardio journal restore must have strictly 1 winner');
        const restoredTab = rA ? tabA : tabB;
        const idleTab = rA ? tabB : tabA;
        assert.equal(restoredTab.cardio.isRunning, true);
        assert.equal(restoredTab.workoutTabLock.hasOwnership(), true);
        assert.equal(idleTab.cardio.isRunning, false);
        assert.equal(idleTab.cardio.timer, null);

        // 5. Idempotent cardio saveCardioEdit(): duplicate call with same finalizeId produces strictly 1 history record
        restoredTab.cardio.seconds = 30;
        restoredTab.window.confirm = () => true;
        await restoredTab.cardio.stop();
        assert.equal(restoredTab.cardio.isRunning, false);
        assert.equal(restoredTab.workoutTabLock.hasOwnership(), false);

        restoredTab.ctx.document.getElementById('cardioEditMin').value = '0';
        restoredTab.ctx.document.getElementById('cardioEditSec').value = '30';
        await restoredTab.cardio.saveCardioEdit();
        restoredTab.cardio._pendingFinalizeRunId = 'cardio-race-restore-1';
        await restoredTab.cardio.saveCardioEdit();
        assert.equal(restoredTab.data.db.history.length, 1, 'Duplicate cardio saveCardioEdit must write strictly 1 record');
        assert.equal(restoredTab.data.db.history[0].finalizeId, 'cardio-race-restore-1');
        assert.equal(tabA.workoutTabLock.isFinalized('cardio-race-restore-1'), true);
    } finally {
        tabA.destroy();
        tabB.destroy();
        tabC?.destroy();
    }
});

test('Scenario 11: Cardio & Strength end + delayed takeover race NEVER resurrects ended session and clears journal BEFORE releasing lock', async () => {
    const bus = createSharedBus();
    const tabA = createTabEnv(bus, { useWebLocks: true, useIndexedDb: true, loadCardio: true, confirmResult: true });
    const tabB = createTabEnv(bus, { useWebLocks: true, useIndexedDb: true, loadCardio: true, confirmResult: true });
    const tabC = createTabEnv(bus, { useWebLocks: true, useIndexedDb: true, loadCardio: true, confirmResult: true });

    try {
        // 1. Tab A starts Cardio, verifies journal is cleared BEFORE lock is released during reset()
        tabA.workout.setMode('cardio');
        await tabA.cardio.toggle();
        assert.equal(tabA.cardio.isRunning, true);
        tabA.workoutState.saveJournal();
        const capturedCardioSnap = JSON.parse(bus.store.get('rehab_active_session'));

        let journalPresentAtRelease = null;
        const origRelease = tabA.workoutTabLock.release;
        tabA.workoutTabLock.release = (opts) => {
            journalPresentAtRelease = bus.store.has('rehab_active_session');
            return origRelease(opts);
        };
        tabA.cardio.reset();
        tabA.workoutTabLock.release = origRelease;
        assert.equal(journalPresentAtRelease, false, 'cardio.reset() must clear rehab_active_session BEFORE releasing global lock');
        assert.equal(bus.store.has('rehab_training_tab_lock'), false);

        // 2. Delayed takeover: Tab B tries restoreCardio(capturedCardioSnap, { forceTakeover: true }) after A already ended
        const delayedRes = await tabB.workoutState.restoreCardio(capturedCardioSnap, { forceTakeover: true });
        assert.equal(delayedRes, false, 'Delayed restore with stale snapshot must abort cleanly');
        assert.equal(tabB.cardio.isRunning, false);
        assert.equal(tabB.cardio.timer, null);
        assert.equal(tabB.workout.isPlaying, false);
        assert.equal(tabB.workoutTabLock.hasOwnership(), false);
        assert.equal(bus.store.has('rehab_training_tab_lock'), false, 'Aborted restore must not leave orphan lock');
        assert.equal(bus.store.has('rehab_active_session'), false, 'Ended journal must never be resurrected');

        // 3. Tight post-lock race: journal existed during pre-check, disappeared right as Tab B acquired lock
        bus.store.set('rehab_active_session', JSON.stringify(capturedCardioSnap));
        const origAcquire = tabB.workoutTabLock.acquire;
        tabB.workoutTabLock.acquire = async (...args) => {
            const r = await origAcquire(...args);
            bus.store.delete('rehab_active_session');
            return r;
        };
        const tightRaceRes = await tabB.workoutState.restoreCardio(capturedCardioSnap, { forceTakeover: true });
        tabB.workoutTabLock.acquire = origAcquire;
        assert.equal(tightRaceRes, false, 'Post-lock missing journal must trigger lock release and abort');
        assert.equal(tabB.cardio.isRunning, false);
        assert.equal(tabB.cardio.timer, null);
        assert.equal(tabB.workoutTabLock.hasOwnership(), false, 'Lock acquired on stale journal must be immediately released');
        assert.equal(bus.store.has('rehab_training_tab_lock'), false);

        // 4. Mismatched runId race: Tab A started a newer cardio run, Tab B tries restoring old runId -> must abort without disturbing new run
        await tabA.cardio.toggle();
        const newerRunId = tabA.cardio.runId;
        tabA.workoutState.saveJournal();
        const oldWrongRunSnap = JSON.parse(JSON.stringify(capturedCardioSnap));
        oldWrongRunSnap.cardio.runId = 'cardio-old-ended-xyz';
        const mismatchRes = await tabC.workoutState.restoreCardio(oldWrongRunSnap, { forceTakeover: true });
        assert.equal(mismatchRes, false, 'Mismatched runId stale snapshot must never hijack newer active run');
        assert.equal(tabC.cardio.isRunning, false);
        assert.equal(tabA.cardio.isRunning, true);
        assert.equal(tabA.cardio.runId, newerRunId);
        tabA.cardio.reset();

        // 5. Same post-lock stale journal guard applies to Strength restoreStrengthAsync
        const staleStrengthSnap = {
            schemaVersion: 2,
            journal: 'rehab-session',
            mode: 'strength',
            isPaused: false,
            isPlaying: true,
            totalSec: 12,
            updatedAt: new Date().toISOString(),
            strength: { phase: 'hold', actionIndex: 0, setIndex: 0, repIndex: 0, sideIndex: 0 },
            trainingRuntime: { runId: 'run-strength-ended-1', phases: [{ phaseId: 'p1', kind: 'work', itemId: 'i1', durationSec: 10 }], cursor: 0, planRevision: 1 }
        };
        bus.store.set('rehab_active_session', JSON.stringify(staleStrengthSnap));
        const origAcquireC = tabC.workoutTabLock.acquire;
        tabC.workoutTabLock.acquire = async (...args) => {
            const r = await origAcquireC(...args);
            bus.store.delete('rehab_active_session');
            return r;
        };
        const staleStrRes = await tabC.workoutState.restoreStrength(staleStrengthSnap, { forceTakeover: true });
        tabC.workoutTabLock.acquire = origAcquireC;
        assert.equal(staleStrRes, false, 'Strength post-lock missing journal must also abort and release lock');
        assert.equal(tabC.workout.isPlaying, false);
        assert.equal(tabC.workoutTabLock.hasOwnership(), false);
        assert.equal(bus.store.has('rehab_training_tab_lock'), false);

        // 6. Reload takeover race guard: during in-flight restoreStrength (_restoring=true) after Tab A yields
        // and before Tab B commits the new lock, idle cardio.initUI()/updatePlan()/updateUI()/markActive()
        // must NEVER delete rehab_active_session
        tabA.workout.setMode('strength');
        tabB.workout.setMode('strength');
        const reloadDraft = makeDraft(tabA);
        tabA.data.db.workoutDrafts.push(reloadDraft);
        const prepReloadA = await tabA.trainingRuntime.prepareAndAcquireSession([], { draft: reloadDraft, runId: 'run-reload-race-1' });
        assert.equal(prepReloadA.ok, true);
        tabA.workout.isPlaying = true;
        tabA.workoutState.saveJournal();
        const reloadSnap = JSON.parse(bus.store.get('rehab_active_session'));

        const origAcquireB = tabB.workoutTabLock.acquire;
        let injectedConcurrentInit = false;
        tabB.workoutTabLock.acquire = async (...args) => {
            const pendingAcq = origAcquireB(...args);
            if (!injectedConcurrentInit) {
                injectedConcurrentInit = true;
                // Simulate data.init() -> cardio.initUI() / updatePlan() / updateUI() & workoutState.markActive()
                // running in the window after Tab A yielded (ls lock removed) while Tab B's acquire is in flight
                bus.store.delete('rehab_training_tab_lock');
                tabB.cardio.initUI();
                tabB.cardio.updatePlan();
                tabB.cardio.updateUI();
                tabB.workoutState.markActive();
                assert.equal(bus.store.has('rehab_active_session'), true, 'In-flight restore + idle cardio init/updateUI must NEVER wipe rehab_active_session');
            }
            return await pendingAcq;
        };
        const reloadRaceRes = await tabB.workoutState.restoreStrength(reloadSnap, { forceTakeover: true });
        tabB.workoutTabLock.acquire = origAcquireB;
        assert.equal(reloadRaceRes, true, 'Reload takeover must succeed despite concurrent idle cardio UI init');
        assert.equal(tabB.workout.isPlaying, true);
        assert.equal(tabB.trainingRuntime.hasOwnership(), true);
        tabB.trainingRuntime.clearSession({ finalized: true });
        tabB.workout.isPlaying = false;
        tabB.workoutState.clear();
    } finally {
        tabA.destroy();
        tabB.destroy();
        tabC.destroy();
    }
});

test('Scenario 12: Concurrent cross-tab saveCardioEdit() atomically claims finalization so strictly 1 history record is written (IDB & Web Locks)', async () => {
    for (const [useWebLocks, useIndexedDb, runId] of [[false, true, 'cardio-conc-fin-idb'], [true, false, 'cardio-conc-fin-wl']]) {
        const bus = createSharedBus();
        const tabA = createTabEnv(bus, { useWebLocks, useIndexedDb, loadCardio: true });
        const tabB = createTabEnv(bus, { useWebLocks, useIndexedDb, loadCardio: true });
        const tabC = createTabEnv(bus, { useWebLocks, useIndexedDb, loadCardio: true });
        try {
            for (const t of [tabA, tabB]) {
                t.cardio._pendingFinalizeRunId = runId;
                t.ctx.document.getElementById('cardioEditMin').value = '0';
                t.ctx.document.getElementById('cardioEditSec').value = '40';
            }
            await Promise.all([tabA.cardio.saveCardioEdit(), tabB.cardio.saveCardioEdit()]);
            const totalSaved = tabA.data.db.history.length + tabB.data.db.history.length;
            assert.equal(totalSaved, 1, `Concurrent saveCardioEdit (webLocks=${useWebLocks}, idb=${useIndexedDb}) must write strictly 1 history entry across both tabs`);
            const saved = tabA.data.db.history[0] || tabB.data.db.history[0];
            assert.equal(saved.finalizeId, runId);
            assert.equal(await tabC.workoutTabLock.isFinalizedAsync(runId), true);
        } finally {
            tabA.destroy();
            tabB.destroy();
            tabC.destroy();
        }
    }
});

test('Scenario 13: Legacy schemaVersion 1 strength journal (no trainingRuntime) enforces global mutex, takeover, stale abort, yield timer stop & fail-closed cleanup', async () => {
    for (const [useWebLocks, useIndexedDb] of [[true, true], [false, true]]) {
        const bus = createSharedBus();
        let confirmA = true;
        let confirmB = true;
        const tabA = createTabEnv(bus, { useWebLocks, useIndexedDb, confirmFn: () => confirmA });
        const tabB = createTabEnv(bus, { useWebLocks, useIndexedDb, confirmFn: () => confirmB });
        const tabC = createTabEnv(bus, { useWebLocks, useIndexedDb, confirmFn: () => true });

        try {
            const legacyJournal = {
                schemaVersion: 1,
                journal: 'rehab-session',
                mode: 'strength',
                isPlaying: true,
                isPaused: false,
                totalSec: 42,
                updatedAt: new Date().toISOString(),
                labels: { subText: '旧版深蹲' },
                strength: { phase: 'hold', actionIndex: 0, setIndex: 0, repIndex: 0, sideIndex: 0, phaseLeft: 10 }
            };
            const expectedLegacyId = tabA.workoutState.getStrengthJournalId(legacyJournal);
            assert.ok(expectedLegacyId.startsWith('legacy-str-'), 'Legacy journal must receive deterministic fingerprint');
            assert.equal(tabB.workoutState.getStrengthJournalId(legacyJournal), expectedLegacyId);

            // 1. Two tabs concurrently restore the same schema v1 strength journal -> strictly 1 winner
            bus.store.set('rehab_active_session', JSON.stringify(legacyJournal));
            const [resA, resB] = await Promise.all([
                tabA.workoutState.restoreIfNeeded(),
                tabB.workoutState.restoreIfNeeded()
            ]);
            assert.equal([resA, resB].filter((v) => v === true).length, 1, 'Simultaneous schema v1 restore must yield strictly 1 owner');
            const v1Winner = resA ? tabA : tabB;
            const v1Loser = resA ? tabB : tabA;
            assert.equal(v1Winner.workout.isPlaying, true);
            assert.ok(v1Winner.workout.sessionInt != null, 'Winner must have active sessionInt');
            assert.equal(v1Winner.workout._legacyRunId, expectedLegacyId);
            assert.equal(v1Winner.workoutTabLock.hasOwnership(), true);
            assert.equal(v1Winner.workoutTabLock.readTabLock().runId, expectedLegacyId);
            assert.equal(v1Loser.workout.isPlaying, false, 'Losing tab must NEVER set isPlaying=true');
            assert.equal(v1Loser.workout.sessionInt, null, 'Losing tab must NEVER start sessionInt');
            assert.equal(v1Loser.workoutTabLock.hasOwnership(), false);

            // Persisted journal after upgrade retains same legacy runId fingerprint across ticks
            v1Winner.workout.totalSec = 55;
            v1Winner.workoutState.saveJournal();
            const upgraded = JSON.parse(bus.store.get('rehab_active_session'));
            assert.equal(upgraded.runId, expectedLegacyId);
            assert.equal(v1Loser.workoutState.getStrengthJournalId(upgraded), expectedLegacyId);

            // 2. While v1Winner holds lock, another tab takes over -> old legacy session MUST stop ticking & yield
            const prevV1Epoch = v1Winner.workoutTabLock.readTabLock().epoch;
            const draftC = makeDraft(tabC);
            tabC.data.db.workoutDrafts.push(draftC);
            const prepC = await tabC.trainingRuntime.prepareAndAcquireSession([], { draft: draftC, runId: 'run-v2-takeover-v1' });
            assert.equal(prepC.ok, true);
            tabC.workout.isPlaying = true;
            assert.ok(tabC.workoutTabLock.readTabLock().epoch > prevV1Epoch);
            assert.equal(v1Winner.workout.isPlaying, false, 'Yielded legacy tab must stop playing');
            assert.equal(v1Winner.workout.sessionInt, null, 'Yielded legacy tab must clear sessionInt');
            assert.equal(v1Winner.workoutTabLock.hasOwnership(), false);
            assert.equal(v1Winner.workoutTabLock.isYielded(), true);

            // 3. Running v2 tab C + tab A attempts restoring legacy schema v1 journal -> MUST require takeover confirmation
            const legacyV1Second = {
                ...legacyJournal,
                updatedAt: new Date().toISOString(),
                totalSec: 60
            };
            bus.store.set('rehab_active_session', JSON.stringify(legacyV1Second));
            confirmB = false;
            const declinedTakeover = await v1Loser.workoutState.restoreIfNeeded();
            assert.equal(Boolean(declinedTakeover), false);
            assert.equal(v1Loser.workout.isPlaying, false);
            assert.equal(v1Loser.workout.sessionInt, null);
            assert.equal(tabC.workout.isPlaying, true, 'Declining legacy restore must leave v2 owner running');
            assert.equal(tabC.trainingRuntime.hasOwnership(), true);

            // Now confirm takeover on v1Loser -> v2 tab C yields & v1Loser restores legacy session with lock
            confirmB = true;
            const acceptedTakeover = await v1Loser.workoutState.restoreIfNeeded();
            assert.equal(acceptedTakeover, true);
            assert.equal(v1Loser.workout.isPlaying, true);
            assert.equal(v1Loser.workoutTabLock.hasOwnership(), true);
            assert.equal(tabC.workout.isPlaying, false);
            assert.equal(tabC.trainingRuntime.hasOwnership(), false);

            // Clean up v1Loser lock
            v1Loser.workoutTabLock.release({ reason: 'done' });
            clearInterval(v1Loser.workout.sessionInt);
            v1Loser.workout.sessionInt = null;
            v1Loser.workout.isPlaying = false;
            bus.store.delete('rehab_active_session');
            assert.equal(bus.store.has('rehab_training_tab_lock'), false);

            // 4. Delayed restore after legacy journal was deleted -> MUST fail with zero orphan lock
            const delayedV1 = await v1Loser.workoutState.restoreStrength(legacyV1Second, { forceTakeover: true });
            assert.equal(delayedV1, false, 'Deleted legacy journal must fail restore cleanly');
            assert.equal(v1Loser.workout.isPlaying, false);
            assert.equal(v1Loser.workout.sessionInt, null);
            assert.equal(v1Loser.workoutTabLock.hasOwnership(), false);
            assert.equal(bus.store.has('rehab_training_tab_lock'), false, 'Failed legacy restore must leave ZERO orphan lock');

            // 5. Tight post-lock deletion race during legacy restore -> MUST release acquired lock & abort
            const legacyV1Tight = {
                ...legacyJournal,
                updatedAt: new Date(Date.now() - 1000).toISOString(),
                totalSec: 77
            };
            bus.store.set('rehab_active_session', JSON.stringify(legacyV1Tight));
            const origAcqA = tabA.workoutTabLock.acquire;
            tabA.workoutTabLock.acquire = async (...args) => {
                const r = await origAcqA(...args);
                bus.store.delete('rehab_active_session');
                return r;
            };
            const tightV1Res = await tabA.workoutState.restoreStrength(legacyV1Tight, { forceTakeover: true });
            tabA.workoutTabLock.acquire = origAcqA;
            assert.equal(tightV1Res, false);
            assert.equal(tabA.workout.isPlaying, false);
            assert.equal(tabA.workout.sessionInt, null);
            assert.equal(tabA.workoutTabLock.hasOwnership(), false);
            assert.equal(bus.store.has('rehab_training_tab_lock'), false, 'Post-lock aborted legacy restore must leave ZERO orphan lock');
        } finally {
            tabA.destroy();
            tabB.destroy();
            tabC.destroy();
        }
    }
});

test('Scenario 14: Legacy schemaVersion 1 strength normal finish() & manual stop() preserve finalizeId, register finalized ledger, block duplicate finish() & reject stale re-restore', async () => {
    const bus = createSharedBus();
    const tabA = createTabEnv(bus, { useWebLocks: true, useIndexedDb: true, loadCore: true, confirmFn: () => true });
    const tabB = createTabEnv(bus, { useWebLocks: true, useIndexedDb: true, loadCore: true, confirmFn: () => true });

    try {
        // Part 1: Normal finish() on restored schema v1 strength session
        const legacyFinishSnap = {
            schemaVersion: 1,
            journal: 'rehab-session',
            mode: 'strength',
            isPlaying: true,
            isPaused: false,
            totalSec: 25,
            updatedAt: new Date().toISOString(),
            labels: { subText: '旧版正常完成深蹲' },
            strength: { phase: 'hold', actionIndex: 0, setIndex: 0, repIndex: 0, sideIndex: 0, phaseLeft: 8 }
        };
        const expectedId1 = tabA.workoutState.getStrengthJournalId(legacyFinishSnap);
        assert.ok(expectedId1.startsWith('legacy-str-'));
        bus.store.set('rehab_active_session', JSON.stringify(legacyFinishSnap));

        assert.equal(await tabA.workoutState.restoreIfNeeded(), true);
        assert.equal(tabA.workout._legacyRunId, expectedId1);
        assert.equal(tabA.workoutTabLock.hasOwnership(), true);

        tabA.workout.totalSec = 60;
        await tabA.workout.finish();

        assert.equal(tabA.data.db.history.length, 1, 'Legacy normal finish() must append 1 history record');
        assert.equal(tabA.data.db.history[0].finalizeId, expectedId1, 'Legacy history record must preserve non-null finalizeId');
        assert.equal(tabA.data.db.history[0].manualStop, false);
        assert.equal(tabA.workout._legacyRunId, '');
        assert.equal(tabA.workoutTabLock.hasOwnership(), false);
        assert.equal(bus.store.has('rehab_training_tab_lock'), false);
        assert.equal(tabA.workoutTabLock.isFinalized(expectedId1), true, 'Finalized ledger must record legacy finalizeId');
        assert.equal(await tabB.workoutTabLock.isFinalizedAsync(expectedId1), true, 'IDB finalized store must record legacy finalizeId');

        // Duplicate finish() calls must write 0 extra entries
        tabA.workout._manualStopRequested = true;
        tabA.workout.totalSec = 60;
        await tabA.workout.finish();
        tabA.workout.totalSec = 60;
        await tabA.workout.finish();
        assert.equal(tabA.data.db.history.length, 1, 'Duplicate legacy finish() must not append duplicate history');

        // Re-injecting the original schema v1 snapshot must be blocked by finalized ledger
        bus.store.set('rehab_active_session', JSON.stringify(legacyFinishSnap));
        assert.equal(Boolean(await tabB.workoutState.restoreIfNeeded()), false, 'Re-restoring finalized legacy snapshot via restoreIfNeeded must fail');
        assert.equal(bus.store.has('rehab_active_session'), false, 'Stale finalized legacy journal must be cleared');
        bus.store.set('rehab_active_session', JSON.stringify(legacyFinishSnap));
        assert.equal(await tabB.workoutState.restoreStrength(legacyFinishSnap, { forceTakeover: true }), false);
        assert.equal(tabB.workout.isPlaying, false);
        assert.equal(tabB.workoutTabLock.hasOwnership(), false);

        // Part 2: Manual stop() on restored schema v1 strength session
        const legacyStopSnap = {
            schemaVersion: 1,
            journal: 'rehab-session',
            mode: 'strength',
            isPlaying: true,
            isPaused: false,
            totalSec: 18,
            updatedAt: new Date(Date.now() - 2000).toISOString(),
            labels: { subText: '旧版手动停止拉伸' },
            strength: { phase: 'hold', actionIndex: 0, setIndex: 0, repIndex: 0, sideIndex: 0, phaseLeft: 6 }
        };
        const expectedId2 = tabA.workoutState.getStrengthJournalId(legacyStopSnap);
        assert.notEqual(expectedId2, expectedId1);
        bus.store.set('rehab_active_session', JSON.stringify(legacyStopSnap));
        assert.equal(tabA.workoutState.restoreIfNeeded({ intent: 'discard', runId: expectedId1, updatedAt: legacyStopSnap.updatedAt }), false);
        assert.equal(tabA.workoutState.restoreIfNeeded({ intent: 'resume', runId: expectedId2, updatedAt: legacyFinishSnap.updatedAt }), false);
        assert.equal(bus.store.get('rehab_active_session'), JSON.stringify(legacyStopSnap), 'Stale native actions must preserve the current journal');

        assert.equal(await tabA.workoutState.restoreIfNeeded(), true);
        tabA.workout.totalSec = 45;
        assert.equal(tabA.workout.stop('旧确认不得污染新会话', { confirmedRunId: expectedId1 }), false);
        assert.equal(tabA.workout.isPlaying, true);
        assert.equal(tabA.workoutTabLock.hasOwnership(), true);
        assert.equal(tabA.data.db.history.length, 1);
        assert.equal(tabA.workout._stopReason == null, true);
        await tabA.workout.stop();

        assert.equal(tabA.data.db.history.length, 2, 'Legacy manual stop() must append 1 history record');
        assert.equal(tabA.data.db.history[0].finalizeId, expectedId2, 'Manual stop history must preserve legacy finalizeId');
        assert.equal(tabA.data.db.history[0].manualStop, true);
        assert.equal(tabA.workoutTabLock.isFinalized(expectedId2), true);
        assert.equal(await tabB.workoutTabLock.isFinalizedAsync(expectedId2), true);
        assert.equal(bus.store.has('rehab_training_tab_lock'), false);

        tabA.workout._manualStopRequested = true;
        tabA.workout.totalSec = 45;
        await tabA.workout.finish();
        assert.equal(tabA.data.db.history.length, 2, 'Duplicate finish() after manual stop must write 0 extra entries');

        bus.store.set('rehab_active_session', JSON.stringify(legacyStopSnap));
        assert.equal(await tabB.workoutState.restoreStrength(legacyStopSnap, { forceTakeover: true }), false, 'Stale re-restore after manual stop must fail');
        assert.equal(tabB.workout.isPlaying, false);
        assert.equal(bus.store.has('rehab_training_tab_lock'), false);
    } finally {
        tabA.destroy();
        tabB.destroy();
    }
});
