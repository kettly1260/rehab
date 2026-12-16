// @ts-nocheck
(function () {
    const GLOBAL_WEB_LOCK = 'rehab_training_active_owner';
    const TAB_LOCK_KEY = 'rehab_training_tab_lock';
    const EPOCH_KEY = 'rehab_training_lock_epoch';
    const FINALIZED_RUNS_KEY = 'rehab_training_finalized_runs';
    const TAKEOVER_REQ_KEY = 'rehab_training_takeover_req';
    const TAKEOVER_ACK_KEY = 'rehab_training_takeover_ack';
    const IDB_NAME = 'rehab_training_lock_db';
    const IDB_VERSION = 1;
    const IDB_STORE = 'locks';
    const DEFAULT_LOCK_TTL_MS = 12000;
    const DEFAULT_TAKEOVER_WAIT_MS = 600;
    const IDB_TX_TIMEOUT_MS = 1200;
    const UNSUPPORTED_LOCK_ERROR = '当前浏览器不支持安全的多标签训练互斥控制，已禁止启动训练';
    const TAB_ID = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

    const state = {
        lock: null,
        timer: null,
        channel: null,
        lastSeenEpoch: 0,
        ownershipState: 'idle',
        yieldedTo: null,
        webLockRelease: null,
        webLockHoldId: 0,
        webLockSeq: 0,
        acquiringPromise: null,
        idbPromise: null,
        pendingAckWaiters: new Map(),
        listenersBound: false,
        finalizedRunIds: new Set(),
        hooks: null
    };

    const lsGet = (k) => { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : null; } catch { return null; } };
    const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    const hasWebLocks = () => typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function';
    const hasIndexedDb = () => typeof indexedDB !== 'undefined' && typeof indexedDB?.open === 'function';
    const isAtomicLockSupported = () => hasWebLocks() || hasIndexedDb();
    const postMsg = (msg) => { try { state.channel?.postMessage?.(msg); } catch {} };

    function getLockTtlMs() {
        const v = Number(typeof window !== 'undefined' && window.__TRAINING_LOCK_TTL_MS__);
        return Number.isFinite(v) && v >= 200 ? v : DEFAULT_LOCK_TTL_MS;
    }

    function getTakeoverWaitMs(options = {}) {
        const opt = Number(options.takeoverTimeoutMs);
        if (Number.isFinite(opt) && opt >= 50) return opt;
        const win = Number(typeof window !== 'undefined' && window.__TRAINING_TAKEOVER_TIMEOUT_MS__);
        return Number.isFinite(win) && win >= 50 ? win : DEFAULT_TAKEOVER_WAIT_MS;
    }

    function readPersistedEpoch() {
        const rawEpoch = lsGet(EPOCH_KEY);
        const epVal = Number(rawEpoch && typeof rawEpoch === 'object' ? rawEpoch.value : rawEpoch) || 0;
        const curLockEp = Number(lsGet(TAB_LOCK_KEY)?.epoch || 0) || 0;
        const best = Math.max(0, state.lastSeenEpoch, epVal, curLockEp, Number(state.lock?.epoch || 0) || 0);
        state.lastSeenEpoch = best;
        return best;
    }

    function writePersistedEpoch(ep) {
        const next = Math.max(readPersistedEpoch(), Number(ep) || 0);
        state.lastSeenEpoch = next;
        lsSet(EPOCH_KEY, next);
        return next;
    }

    const bumpEpoch = (ep) => {
        const n = Number(ep);
        if (Number.isFinite(n) && n > state.lastSeenEpoch) {
            state.lastSeenEpoch = n;
            const stored = lsGet(EPOCH_KEY);
            const curStored = Number(stored && typeof stored === 'object' ? stored.value : stored) || 0;
            if (n > curStored) lsSet(EPOCH_KEY, n);
        }
    };

    function readTabLock() {
        const parsed = lsGet(TAB_LOCK_KEY);
        if (parsed?.epoch) bumpEpoch(parsed.epoch);
        return parsed;
    }

    function isLockExpired(lock, now = Date.now()) {
        if (!lock?.tabId) return true;
        const exp = Number(lock.expiresAt || (Number(lock.updatedAt || 0) + getLockTtlMs()));
        return !Number.isFinite(exp) || exp <= now;
    }

    function isHigherLock(a, b) {
        if (!a?.tabId) return false;
        if (!b?.tabId) return true;
        const ae = Number(a.epoch || 0);
        const be = Number(b.epoch || 0);
        return ae !== be ? ae > be : a.tabId !== b.tabId && String(a.tabId) > String(b.tabId);
    }

    function getActiveForeignLock(now = Date.now()) {
        const cur = readTabLock();
        return cur && cur.tabId !== TAB_ID && !isLockExpired(cur, now) ? cur : null;
    }

    function readFinalizedLedger() {
        const arr = lsGet(FINALIZED_RUNS_KEY);
        return Array.isArray(arr) ? arr : [];
    }

    function isFinalized(runId) {
        if (!runId) return false;
        if (state.finalizedRunIds.has(runId)) return true;
        if (readFinalizedLedger().some((e) => e?.runId === runId)) {
            state.finalizedRunIds.add(runId);
            return true;
        }
        return false;
    }

    function idbMarkFinalized(runId) {
        if (!runId || !hasIndexedDb()) return;
        openLockDb().then((db) => {
            if (!db) return;
            try {
                const tx = db.transaction([IDB_STORE], 'readwrite');
                tx.objectStore(IDB_STORE).put({ key: `finalized:${runId}`, runId, tabId: TAB_ID, at: Date.now() });
            } catch {}
        }).catch(() => {});
    }

    function markFinalized(runId) {
        if (!runId) return;
        state.finalizedRunIds.add(runId);
        const next = readFinalizedLedger().filter((e) => e?.runId !== runId);
        next.unshift({ runId, tabId: TAB_ID, at: Date.now() });
        lsSet(FINALIZED_RUNS_KEY, next.slice(0, 50));
        idbMarkFinalized(runId);
        postMsg({ type: 'finalized', runId, tabId: TAB_ID });
    }

    async function isFinalizedAsync(runId) {
        if (!runId) return false;
        if (isFinalized(runId)) return true;
        if (!hasIndexedDb()) return false;
        const db = await openLockDb();
        if (!db) return isFinalized(runId);
        let timer = null;
        let tx = null;
        try {
            tx = db.transaction([IDB_STORE], 'readonly');
            const req = tx.objectStore(IDB_STORE).get(`finalized:${runId}`);
            const rec = await Promise.race([
                idbRequestPromise(req),
                new Promise((resolve) => {
                    timer = setTimeout(() => {
                        try { tx?.abort?.(); } catch {}
                        resolve(null);
                    }, IDB_TX_TIMEOUT_MS);
                })
            ]);
            if (rec?.runId === runId) {
                state.finalizedRunIds.add(runId);
                return true;
            }
        } catch {} finally {
            if (timer) clearTimeout(timer);
        }
        return isFinalized(runId);
    }

    async function claimFinalized(runId) {
        if (!runId) return { ok: true, claimed: true, reason: 'no-run-id' };
        if (isFinalized(runId)) return { ok: false, claimed: false, reason: 'already-finalized' };
        if (hasIndexedDb()) {
            const db = await openLockDb();
            if (!db) {
                if (!hasWebLocks()) {
                    return { ok: false, claimed: false, reason: 'atomic-lock-unsupported', error: UNSUPPORTED_LOCK_ERROR, backend: 'indexeddb' };
                }
            } else {
                const res = await new Promise((resolve) => {
                    let settled = false;
                    let outcome = { ok: false, claimed: false, reason: 'idb-aborted' };
                    const done = (v) => {
                        if (settled) return;
                        settled = true;
                        resolve(v);
                    };
                    try {
                        const tx = db.transaction([IDB_STORE], 'readwrite');
                        const store = tx.objectStore(IDB_STORE);
                        tx.oncomplete = () => done(outcome);
                        tx.onerror = () => done({ ok: false, claimed: false, reason: 'idb-error' });
                        tx.onabort = () => done(outcome.reason === 'already-finalized' ? outcome : { ok: false, claimed: false, reason: 'idb-aborted' });
                        const req = store.get(`finalized:${runId}`);
                        req.onsuccess = () => {
                            if (req.result?.runId === runId) {
                                outcome = { ok: false, claimed: false, reason: 'already-finalized', claimedBy: req.result.tabId || '' };
                                try { tx.abort?.(); } catch {}
                                return;
                            }
                            outcome = { ok: true, claimed: true, backend: 'indexeddb' };
                            try {
                                store.put({ key: `finalized:${runId}`, runId, tabId: TAB_ID, at: Date.now() });
                            } catch {
                                outcome = { ok: false, claimed: false, reason: 'idb-write-error' };
                            }
                        };
                        req.onerror = () => { outcome = { ok: false, claimed: false, reason: 'idb-error' }; };
                    } catch {
                        done({ ok: false, claimed: false, reason: 'idb-error' });
                    }
                });
                if (res.ok) {
                    markFinalized(runId);
                    return res;
                }
                if (res.reason === 'already-finalized') {
                    state.finalizedRunIds.add(runId);
                    return res;
                }
                if (!hasWebLocks()) return res;
            }
        }
        if (hasWebLocks()) {
            try {
                return await navigator.locks.request(`rehab_training_finalize_${runId}`, { mode: 'exclusive' }, async () => {
                    if (isFinalized(runId)) return { ok: false, claimed: false, reason: 'already-finalized', backend: 'web-locks' };
                    markFinalized(runId);
                    return { ok: true, claimed: true, backend: 'web-locks' };
                });
            } catch {
                return { ok: false, claimed: false, reason: 'web-lock-error', backend: 'web-locks' };
            }
        }
        return { ok: false, claimed: false, reason: 'atomic-lock-unsupported', error: UNSUPPORTED_LOCK_ERROR, backend: 'unsupported' };
    }

    function hasOwnership() {
        return state.ownershipState === 'owner' && state.lock?.tabId === TAB_ID;
    }

    function clearMatchingLock(cur) {
        const again = readTabLock();
        if (again && again.tabId === cur.tabId && Number(again.epoch || 0) <= Number(cur.epoch || 0)) {
            try { localStorage.removeItem(TAB_LOCK_KEY); } catch {}
        }
    }

    function openLockDb() {
        if (!hasIndexedDb()) return Promise.resolve(null);
        if (state.idbPromise) return state.idbPromise;
        state.idbPromise = new Promise((resolve) => {
            let settled = false;
            const finish = (db) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                if (!db) state.idbPromise = null;
                resolve(db);
            };
            const timer = setTimeout(() => finish(null), 1500);
            try {
                const req = indexedDB.open(IDB_NAME, IDB_VERSION);
                req.onupgradeneeded = (ev) => {
                    try {
                        const db = ev?.target?.result || req.result;
                        if (db && !db.objectStoreNames?.contains?.(IDB_STORE)) {
                            db.createObjectStore(IDB_STORE, { keyPath: 'key' });
                        }
                    } catch {}
                };
                req.onsuccess = () => finish(req.result || null);
                req.onerror = () => finish(null);
                req.onblocked = () => finish(null);
            } catch {
                finish(null);
            }
        });
        return state.idbPromise;
    }

    function idbRequestPromise(req) {
        return new Promise((resolve, reject) => {
            if (!req) { resolve(undefined); return; }
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('idb-request-error'));
        });
    }

    async function idbAcquireOrCommit(lockTemplate, { allowForce = false, expectedFloor = 0, ignoreLocalForeign = false, timeoutMs = 0 } = {}) {
        const db = await openLockDb();
        if (!db) return { ok: false, reason: 'idb-unavailable' };
        return new Promise((resolve) => {
            let settled = false;
            let tx = null;
            let timer = null;
            let outcome = { ok: false, reason: 'idb-aborted' };
            const done = (res) => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                resolve(res);
            };
            try {
                tx = db.transaction([IDB_STORE], 'readwrite');
                if (timeoutMs > 0) {
                    timer = setTimeout(() => {
                        try { tx?.abort?.(); } catch {}
                        done({ ok: false, reason: 'idb-timeout' });
                    }, timeoutMs);
                }
                const store = tx.objectStore(IDB_STORE);
                tx.oncomplete = () => done(outcome);
                tx.onerror = () => done({ ok: false, reason: 'idb-error' });
                tx.onabort = () => done(outcome.reason === 'locked-by-other-tab' ? outcome : { ok: false, reason: 'idb-aborted' });

                const epochReq = store.get('epoch');
                const ownerReq = store.get('owner');
                let gotEpoch = false;
                let gotOwner = false;
                let epochRec;
                let ownerRec;

                const onBoth = () => {
                    if (!gotEpoch || !gotOwner) return;
                    const now = Date.now();
                    const owner = ownerRec && ownerRec.tabId ? ownerRec : null;
                    if (!allowForce) {
                        if (owner && owner.tabId !== TAB_ID && !isLockExpired(owner, now)) {
                            outcome = { ok: false, holder: owner, reason: 'locked-by-other-tab' };
                            try { tx.abort?.(); } catch {}
                            return;
                        }
                        if (!ignoreLocalForeign) {
                            const lsForeign = getActiveForeignLock(now);
                            if (lsForeign && (!owner || Number(lsForeign.epoch || 0) >= Number(owner.epoch || 0))) {
                                outcome = { ok: false, holder: lsForeign, reason: 'locked-by-other-tab' };
                                try { tx.abort?.(); } catch {}
                                return;
                            }
                        }
                    }
                    const lsCur = readTabLock();
                    const baseEpoch = Math.max(
                        Number(epochRec?.value || 0),
                        Number(owner?.epoch || 0),
                        Number(lsCur?.epoch || 0),
                        readPersistedEpoch(),
                        Number(expectedFloor || 0)
                    );
                    const nextEpoch = baseEpoch + 1;
                    const committed = {
                        ...lockTemplate,
                        epoch: nextEpoch,
                        updatedAt: now,
                        expiresAt: now + getLockTtlMs()
                    };
                    outcome = { ok: true, lock: committed };
                    try {
                        store.put({ key: 'epoch', value: nextEpoch, updatedAt: now });
                        store.put({ key: 'owner', ...committed });
                    } catch {
                        outcome = { ok: false, reason: 'idb-write-error' };
                    }
                };

                epochReq.onsuccess = () => { gotEpoch = true; epochRec = epochReq.result; onBoth(); };
                ownerReq.onsuccess = () => { gotOwner = true; ownerRec = ownerReq.result; onBoth(); };
                epochReq.onerror = () => { outcome = { ok: false, reason: 'idb-error' }; };
                ownerReq.onerror = () => { outcome = { ok: false, reason: 'idb-error' }; };
            } catch {
                done({ ok: false, reason: 'idb-error' });
            }
        });
    }

    async function idbReadState() {
        const db = await openLockDb();
        if (!db) return null;
        let timer = null;
        let tx = null;
        try {
            tx = db.transaction([IDB_STORE], 'readonly');
            const store = tx.objectStore(IDB_STORE);
            const [epochRec, ownerRec] = await Promise.race([
                Promise.all([
                    idbRequestPromise(store.get('epoch')),
                    idbRequestPromise(store.get('owner'))
                ]),
                new Promise((resolve) => {
                    timer = setTimeout(() => {
                        try { tx?.abort?.(); } catch {}
                        resolve([null, null]);
                    }, IDB_TX_TIMEOUT_MS);
                })
            ]);
            if (!epochRec && !ownerRec) return null;
            return {
                epoch: Number(epochRec?.value || 0),
                owner: ownerRec && ownerRec.tabId ? ownerRec : null
            };
        } catch {
            return null;
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    function idbReleaseOwner(held) {
        if (!hasIndexedDb()) return;
        openLockDb().then((db) => {
            if (!db) return;
            try {
                const tx = db.transaction([IDB_STORE], 'readwrite');
                const store = tx.objectStore(IDB_STORE);
                const req = store.get('owner');
                req.onsuccess = () => {
                    const cur = req.result;
                    if (cur?.tabId === TAB_ID && (!held || Number(cur.epoch || 0) <= Number(held.epoch || 0))) {
                        try { store.delete('owner'); } catch {}
                    }
                };
            } catch {}
        }).catch(() => {});
    }

    function idbUpdateOwnerLease(updated) {
        if (!hasIndexedDb() || !updated?.tabId) return;
        openLockDb().then((db) => {
            if (!db) return;
            try {
                const tx = db.transaction([IDB_STORE], 'readwrite');
                const store = tx.objectStore(IDB_STORE);
                const req = store.get('owner');
                req.onsuccess = () => {
                    const cur = req.result;
                    if (cur?.tabId === TAB_ID && Number(cur.epoch || 0) === Number(updated.epoch || 0)
                        && state.lock?.runId === updated.runId && state.lock.epoch === updated.epoch) {
                        try { store.put({ key: 'owner', ...updated }); } catch {}
                    }
                };
            } catch {}
        }).catch(() => {});
    }

    function releaseWebLock() {
        const rel = state.webLockRelease;
        state.webLockRelease = null;
        state.webLockHoldId = 0;
        if (rel) try { rel(); } catch {}
    }

    // Only the existing exclusive Web Lock can be carried through a synchronous
    // handoff. IDB-only clients must finish their current workout first.
    function captureOwnedRun() {
        if (!hasWebLocks() || !state.webLockRelease || !state.webLockHoldId || !hasOwnership() || state.acquiringPromise) return null;
        const held = state.lock;
        const shared = readTabLock();
        if (!held.runId || !shared || shared.tabId !== TAB_ID || shared.epoch !== held.epoch
            || shared.runId !== held.runId || isLockExpired(shared) || readPersistedEpoch() !== held.epoch
            || state.hooks?.getRunId?.() !== held.runId || isFinalized(held.runId)) return null;
        return { tabId: TAB_ID, epoch: held.epoch, runId: held.runId, holdId: state.webLockHoldId };
    }

    function transferOwnedRun(ticket, runId) {
        const current = captureOwnedRun();
        if (!ticket || !current || !runId || isFinalized(runId) || runId === current.runId
            || current.tabId !== ticket.tabId || current.epoch !== ticket.epoch
            || current.runId !== ticket.runId || current.holdId !== ticket.holdId) return false;
        const now = Date.now();
        const next = { ...state.lock, runId, state: 'running', updatedAt: now, expiresAt: now + getLockTtlMs() };
        try { localStorage.setItem(TAB_LOCK_KEY, JSON.stringify(next)); } catch { return false; }
        state.lock = next;
        // As with a Web Lock heartbeat, IDB is a mirror only. Never release/reacquire here.
        idbUpdateOwnerLease(next);
        return true;
    }

    function requestGlobalWebLock({ ifAvailable = false, steal = false, signal = undefined } = {}) {
        if (!hasWebLocks()) return Promise.resolve({ granted: false, reason: 'unsupported' });
        const holdId = ++state.webLockSeq;
        return new Promise((resolve) => {
            let settled = false;
            const settle = (val) => {
                if (settled) return;
                settled = true;
                resolve(val);
            };
            const opts = { mode: 'exclusive' };
            if (ifAvailable) opts.ifAvailable = true;
            if (steal) opts.steal = true;
            if (signal) opts.signal = signal;

            try {
                const reqPromise = navigator.locks.request(GLOBAL_WEB_LOCK, opts, (lock) => {
                    if (!lock) {
                        settle({ granted: false, reason: 'busy' });
                        return;
                    }
                    let releaseFn = null;
                    const holdPromise = new Promise((r) => { releaseFn = r; });
                    releaseWebLock();
                    state.webLockRelease = releaseFn;
                    state.webLockHoldId = holdId;
                    settle({ granted: true, holdId, releaseHold: releaseFn });
                    return holdPromise;
                });
                Promise.resolve(reqPromise).catch((err) => {
                    if (!settled) {
                        settle({ granted: false, reason: err?.name === 'AbortError' ? 'timeout' : 'error', error: err });
                        return;
                    }
                    if (state.webLockHoldId === holdId) {
                        state.webLockRelease = null;
                        state.webLockHoldId = 0;
                        if (hasOwnership()) triggerYield('web-lock-stolen');
                    }
                });
            } catch (err) {
                settle({ granted: false, reason: 'error', error: err });
            }
        });
    }

    function sendTakeoverAndPrepareAck(runId, targetEpoch) {
        const requestId = `tk-${TAB_ID}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        let resolveAck = null;
        let receivedAck = false;
        const ackPromise = new Promise((resolve) => {
            resolveAck = (m) => { receivedAck = true; resolve(m); };
        });
        state.pendingAckWaiters.set(requestId, resolveAck);
        const cleanup = () => { state.pendingAckWaiters.delete(requestId); };
        const msg = {
            type: 'takeover-request',
            requestId,
            tabId: TAB_ID,
            runId: runId || '',
            targetEpoch,
            at: Date.now()
        };
        postMsg(msg);
        lsSet(TAKEOVER_REQ_KEY, msg);
        return { requestId, ackPromise, isAcked: () => receivedAck, cleanup };
    }

    function resolveAckWaiter(msg) {
        if (!msg || msg.tabId === TAB_ID) return;
        if (msg.requestId && state.pendingAckWaiters.has(msg.requestId)) {
            const fn = state.pendingAckWaiters.get(msg.requestId);
            state.pendingAckWaiters.delete(msg.requestId);
            try { fn(msg); } catch {}
            return;
        }
        if (msg.toTabId === TAB_ID && state.pendingAckWaiters.size > 0) {
            for (const [id, fn] of state.pendingAckWaiters.entries()) {
                state.pendingAckWaiters.delete(id);
                try { fn(msg); } catch {}
            }
        }
    }

    async function probeForeignLockAlive() {
        const cur = readTabLock();
        if (!cur || cur.tabId === TAB_ID) return { alive: !!cur, lock: cur };
        if (isLockExpired(cur)) {
            clearMatchingLock(cur);
            return { alive: false, reason: 'expired' };
        }
        try {
            const lockName = cur.globalWebLock || cur.webLock;
            if (lockName && navigator.locks?.query) {
                const info = await navigator.locks.query();
                if (!info?.held?.some((h) => h?.name === lockName)) {
                    clearMatchingLock(cur);
                    return { alive: false, reason: 'crashed' };
                }
            }
        } catch {}
        return { alive: true, lock: cur };
    }

    function triggerYield(reason = 'takeover', incoming = null) {
        const prevHeld = state.lock;
        const prevRunId = state.hooks?.getRunId?.() || prevHeld?.runId || '';
        const incomingEpoch = Number(incoming?.epoch || incoming?.targetEpoch || 0);
        if (incoming?.epoch) bumpEpoch(incoming.epoch);
        clearInterval(state.timer);
        state.timer = null;
        state.lock = null;
        state.ownershipState = 'yielded';
        state.yieldedTo = { tabId: incoming?.tabId || '', epoch: incomingEpoch, reason };
        try { state.hooks?.onYield?.(reason, incoming); } catch {}
        const cur = readTabLock();
        if (cur?.tabId === TAB_ID && (!prevHeld || Number(cur.epoch || 0) <= Number(prevHeld.epoch || 0))) {
            try { localStorage.removeItem(TAB_LOCK_KEY); } catch {}
        }
        idbReleaseOwner(prevHeld);
        releaseWebLock();
        const ack = {
            type: 'yield-ack',
            requestId: incoming?.requestId || '',
            tabId: TAB_ID,
            toTabId: incoming?.tabId || '',
            runId: prevRunId,
            epoch: readPersistedEpoch(),
            reason,
            at: Date.now()
        };
        postMsg(ack);
        lsSet(TAKEOVER_ACK_KEY, ack);
        return true;
    }

    function handleIncomingLock(incoming, reason = 'takeover') {
        if (!incoming || incoming.tabId === TAB_ID) return;
        if (incoming.epoch) bumpEpoch(incoming.epoch);
        if (incoming.type !== 'takeover-request' && isLockExpired(incoming)) return;
        const active = hasOwnership() || Boolean(state.hooks?.isActive?.());
        if (!active) return;
        if (incoming.type === 'takeover-request' || !state.lock || isHigherLock(incoming, state.lock)) {
            triggerYield(reason, incoming);
        } else if (hasOwnership() && state.lock) {
            postMsg({ type: 'claim', ...state.lock });
        }
    }

    function startHeartbeat(ttl) {
        clearInterval(state.timer);
        state.timer = setInterval(() => {
            if (state.hooks?.isActive?.()) {
                verify({ allowSelfReclaim: true });
            } else {
                release({ reason: 'idle' });
            }
        }, Math.max(150, Math.min(3000, Math.floor(ttl / 3))));
    }

    function verify({ allowSelfReclaim = false } = {}) {
        if (!hasOwnership()) return false;
        const runId = state.hooks?.getRunId?.() || state.lock?.runId || '';
        if (runId && isFinalized(runId)) {
            triggerYield('finalized-remotely');
            return false;
        }
        if (hasWebLocks() && !state.webLockRelease) {
            triggerYield('web-lock-lost');
            return false;
        }
        const heldEpoch = Number(state.lock?.epoch || 0);
        const cur = readTabLock();
        if (readPersistedEpoch() > heldEpoch) {
            triggerYield('epoch-superseded', cur && cur.tabId !== TAB_ID ? cur : null);
            return false;
        }
        if (cur && cur.tabId !== TAB_ID) {
            triggerYield('lock-lost', cur);
            return false;
        }
        if (!cur) {
            triggerYield('lock-cleared');
            return false;
        }
        const now = Date.now();
        const exp = isLockExpired(cur, now);
        if (exp && !allowSelfReclaim) {
            triggerYield('lock-expired');
            return false;
        }
        const ttl = getLockTtlMs();
        const updated = {
            ...state.lock,
            epoch: heldEpoch,
            updatedAt: now,
            expiresAt: now + ttl,
            state: state.hooks?.isPaused?.() ? 'paused' : 'running'
        };
        state.lock = updated;
        lsSet(TAB_LOCK_KEY, updated);
        if (!hasWebLocks()) idbUpdateOwnerLease(updated);
        return true;
    }

    async function verifyWithBackend({ allowSelfReclaim = true } = {}) {
        if (!verify({ allowSelfReclaim })) return false;
        const heldEpoch = Number(state.lock?.epoch || 0);
        try {
            if (hasWebLocks() && navigator.locks?.query) {
                const info = await navigator.locks.query();
                if (!hasOwnership()) return false;
                if (!info?.held?.some((h) => h?.name === GLOBAL_WEB_LOCK)) {
                    triggerYield('web-lock-not-held', readTabLock());
                    return false;
                }
            }
            if (hasIndexedDb()) {
                const idb = await idbReadState();
                if (!hasOwnership()) return false;
                if (idb) {
                    const idbOwnerForeign = Boolean(idb.owner && idb.owner.tabId !== TAB_ID);
                    const idbOwnerInvalid = !hasWebLocks()
                        ? (!idb.owner || idbOwnerForeign)
                        : (idbOwnerForeign && Number(idb.owner.epoch || 0) >= heldEpoch);
                    if (idb.epoch > heldEpoch || idbOwnerInvalid) {
                        triggerYield('idb-lock-lost', idb.owner || null);
                        return false;
                    }
                }
            }
        } catch {}
        return hasOwnership();
    }

    function release(options = {}) {
        clearInterval(state.timer);
        state.timer = null;
        const held = state.lock;
        state.lock = null;
        if (state.ownershipState === 'owner') state.ownershipState = 'idle';
        const cur = readTabLock();
        if (cur?.tabId === TAB_ID && (!held || Number(cur.epoch || 0) <= Number(held.epoch || 0))) {
            try { localStorage.removeItem(TAB_LOCK_KEY); } catch {}
            postMsg({ type: 'release', tabId: TAB_ID, reason: options.reason || 'release' });
        }
        idbReleaseOwner(held);
        releaseWebLock();
    }

    function bindListeners() {
        if (state.listenersBound) return;
        state.listenersBound = true;
        try {
            if (!state.channel && typeof BroadcastChannel === 'function') {
                state.channel = new BroadcastChannel('rehab_training_lock');
                state.channel.onmessage = (ev) => {
                    const msg = ev?.data;
                    if (!msg || msg.tabId === TAB_ID) return;
                    if (msg.epoch) bumpEpoch(msg.epoch);
                    if (msg.type === 'takeover-request') {
                        handleIncomingLock(msg, 'takeover-request');
                    } else if (msg.type === 'yield-ack') {
                        resolveAckWaiter(msg);
                    } else if (msg.type === 'claim') {
                        handleIncomingLock(msg, 'takeover-broadcast');
                    } else if (msg.type === 'finalized' && msg.runId) {
                        state.finalizedRunIds.add(msg.runId);
                        const myRun = state.hooks?.getRunId?.() || state.lock?.runId || '';
                        if (myRun && myRun === msg.runId && (hasOwnership() || state.hooks?.isActive?.())) {
                            triggerYield('finalized-remotely', msg);
                        }
                    } else if (msg.type === 'ping' && hasOwnership() && state.lock) {
                        postMsg({ type: 'pong', ...state.lock });
                    }
                };
            }
            window.addEventListener('storage', (e) => {
                if (e.key === TAB_LOCK_KEY) {
                    if (e.newValue) {
                        try { handleIncomingLock(JSON.parse(e.newValue), 'takeover-storage'); } catch {}
                    } else if (hasOwnership()) {
                        verify({ allowSelfReclaim: false });
                    }
                } else if (e.key === EPOCH_KEY && e.newValue) {
                    try { bumpEpoch(JSON.parse(e.newValue)); } catch {}
                } else if (e.key === TAKEOVER_REQ_KEY && e.newValue) {
                    try { handleIncomingLock(JSON.parse(e.newValue), 'takeover-request'); } catch {}
                } else if (e.key === TAKEOVER_ACK_KEY && e.newValue) {
                    try { resolveAckWaiter(JSON.parse(e.newValue)); } catch {}
                } else if (e.key === FINALIZED_RUNS_KEY) {
                    const runId = state.hooks?.getRunId?.() || state.lock?.runId || '';
                    if (runId && isFinalized(runId) && (hasOwnership() || state.hooks?.isActive?.())) {
                        triggerYield('finalized-remotely');
                    }
                }
            });
            window.addEventListener('pagehide', () => {
                if (!hasOwnership()) return;
                try { state.hooks?.onFlushJournal?.(); } catch {}
                release({ reason: 'pagehide' });
            });
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden && (hasOwnership() || state.hooks?.isActive?.())) {
                    verifyWithBackend({ allowSelfReclaim: true }).catch(() => {});
                }
            });
        } catch {}
        probeForeignLockAlive().catch(() => {});
    }

    function commitLocalOwnership(lockObj, force, extra = {}) {
        writePersistedEpoch(lockObj.epoch);
        lsSet(TAB_LOCK_KEY, lockObj);
        state.lock = lockObj;
        state.ownershipState = 'owner';
        state.yieldedTo = null;
        startHeartbeat(getLockTtlMs());
        postMsg({ type: 'claim', ...lockObj, force: !!force });
        return { ok: true, lock: lockObj, ...extra };
    }

    async function doAcquire(runId, options = {}) {
        bindListeners();
        if (!isAtomicLockSupported()) {
            return {
                ok: false,
                holder: readTabLock(),
                reason: 'atomic-lock-unsupported',
                error: UNSUPPORTED_LOCK_ERROR,
                backend: 'unsupported'
            };
        }
        const now = Date.now();
        const ttl = getLockTtlMs();
        const force = !!options.force;
        const lockTemplate = {
            tabId: TAB_ID,
            runId: runId || '',
            epoch: 0,
            updatedAt: now,
            expiresAt: now + ttl,
            state: state.hooks?.isPaused?.() ? 'paused' : 'running',
            globalWebLock: GLOBAL_WEB_LOCK,
            webLock: GLOBAL_WEB_LOCK
        };

        if (hasOwnership() && (!hasWebLocks() || state.webLockRelease)) {
            if (!verify({ allowSelfReclaim: false })) {
                return { ok: false, holder: readTabLock(), reason: 'lost-ownership' };
            }
            const res = hasIndexedDb()
                ? await idbAcquireOrCommit(lockTemplate, { allowForce: true, ignoreLocalForeign: true, timeoutMs: hasWebLocks() ? IDB_TX_TIMEOUT_MS : 0 })
                : { ok: true, lock: { ...lockTemplate, epoch: readPersistedEpoch() + 1 } };
            if (!res.ok) {
                if (res.reason === 'idb-unavailable' && !hasWebLocks()) {
                    return { ok: false, holder: readTabLock(), reason: 'atomic-lock-unsupported', error: UNSUPPORTED_LOCK_ERROR, backend: 'indexeddb' };
                }
                return res;
            }
            return commitLocalOwnership(res.lock, force, { backend: hasWebLocks() ? 'web-locks' : 'indexeddb' });
        }

        if (hasWebLocks()) {
            let acked = false;
            let usedSteal = false;
            let grant = null;

            if (!force) {
                grant = await requestGlobalWebLock({ ifAvailable: true });
                if (!grant.granted) {
                    return { ok: false, holder: readTabLock(), reason: 'locked-by-other-tab', backend: 'web-locks' };
                }
                const existing = readTabLock();
                if (existing && existing.tabId !== TAB_ID && !isLockExpired(existing) && !existing.globalWebLock && !existing.webLock) {
                    releaseWebLock();
                    return { ok: false, holder: existing, reason: 'locked-by-other-tab', backend: 'web-locks' };
                }
            } else {
                const targetEpoch = readPersistedEpoch() + 1;
                const waitMs = getTakeoverWaitMs(options);
                const tk = sendTakeoverAndPrepareAck(runId, targetEpoch);
                const ac = typeof AbortController === 'function' ? new AbortController() : null;
                const waitTimer = ac ? setTimeout(() => { try { ac.abort(); } catch {} }, waitMs) : null;
                grant = await Promise.race([
                    requestGlobalWebLock(ac ? { signal: ac.signal } : {}),
                    delay(waitMs + 25).then(() => ({ granted: false, reason: 'timeout' }))
                ]);
                if (waitTimer) clearTimeout(waitTimer);
                if (grant.granted && !tk.isAcked()) {
                    await Promise.race([tk.ackPromise, delay(40)]);
                }
                acked = tk.isAcked();
                if (!grant.granted) {
                    grant = await requestGlobalWebLock({ steal: true });
                    usedSteal = !!grant.granted;
                }
                tk.cleanup();
                if (!grant.granted) {
                    return { ok: false, holder: readTabLock(), reason: grant.reason || 'takeover-failed', backend: 'web-locks' };
                }
            }

            let committed = null;
            if (hasIndexedDb()) {
                const idbRes = await idbAcquireOrCommit(lockTemplate, { allowForce: true, ignoreLocalForeign: true, timeoutMs: IDB_TX_TIMEOUT_MS });
                if (idbRes.ok) committed = idbRes.lock;
            }
            if (!committed) {
                const ts = Date.now();
                committed = {
                    ...lockTemplate,
                    epoch: readPersistedEpoch() + 1,
                    updatedAt: ts,
                    expiresAt: ts + getLockTtlMs()
                };
            }
            return commitLocalOwnership(committed, force, { backend: 'web-locks', acked, stolen: usedSteal });
        }

        let acked = false;
        if (force) {
            const targetEpoch = readPersistedEpoch() + 1;
            const waitMs = getTakeoverWaitMs(options);
            const tk = sendTakeoverAndPrepareAck(runId, targetEpoch);
            if (!tk.isAcked()) await Promise.race([tk.ackPromise, delay(waitMs)]);
            acked = tk.isAcked();
            tk.cleanup();
        }
        const idbRes = await idbAcquireOrCommit(lockTemplate, { allowForce: force });
        if (!idbRes.ok) {
            if (idbRes.reason === 'idb-unavailable') {
                return {
                    ok: false,
                    holder: readTabLock(),
                    reason: 'atomic-lock-unsupported',
                    error: UNSUPPORTED_LOCK_ERROR,
                    backend: 'indexeddb'
                };
            }
            return { ok: false, holder: idbRes.holder || readTabLock(), reason: idbRes.reason || 'locked-by-other-tab', backend: 'indexeddb' };
        }
        return commitLocalOwnership(idbRes.lock, force, { backend: 'indexeddb', acked });
    }

    function acquire(runId, options = {}) {
        const prev = state.acquiringPromise || Promise.resolve();
        const task = prev.catch(() => {}).then(() => doAcquire(runId, options));
        const guarded = task.finally(() => {
            if (state.acquiringPromise === guarded) state.acquiringPromise = null;
        });
        state.acquiringPromise = guarded;
        return guarded;
    }

    function configure(hooks) {
        state.hooks = hooks || null;
        bindListeners();
    }

    bindListeners();

    window.workoutTabLock = {
        GLOBAL_WEB_LOCK,
        TAB_LOCK_KEY,
        EPOCH_KEY,
        FINALIZED_RUNS_KEY,
        configure,
        isAtomicLockSupported,
        acquire,
        acquireAsync: acquire,
        captureOwnedRun,
        transferOwnedRun,
        release,
        verify,
        verifyWithBackend,
        hasOwnership,
        isYielded: () => state.ownershipState === 'yielded',
        triggerYield,
        readTabLock,
        readPersistedEpoch,
        isLockExpired,
        isHigherLock,
        getActiveForeignLock,
        probeForeignLockAlive,
        markFinalized,
        isFinalized,
        isFinalizedAsync,
        claimFinalized,
        getTabId: () => TAB_ID,
        getState: () => ({
            tabId: TAB_ID,
            ownershipState: state.ownershipState,
            lock: state.lock,
            yieldedTo: state.yieldedTo,
            persistedEpoch: readPersistedEpoch()
        })
    };
})();
