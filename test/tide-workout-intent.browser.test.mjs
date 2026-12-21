// @ts-nocheck
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import test, { before, after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (req, res) => {
    const file = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
    try {
        if (path.relative(root, file).startsWith('..')) throw new Error();
        const body = await readFile(file);
        res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
});
let browser, origin;
before(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
    ({ browser } = await launchAuditBrowser(chromium));
});
after(async () => {
    await browser?.close();
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
});

const action = (id, name, nature, work, extra = {}) => ({
    id, name, nature, work, mode: 'hold', sets: 1, reps: 1, repRest: 0, actionRest: 0, groupRest: 0, ...extra
});
const oldQueue = [
    action('old-s', '测试动作甲', 'strength', 1),
    action('old-r1', '测试动作乙', 'recovery', 2),
    action('old-t', '测试动作丙', 'stretch', 3, { sourceActionId: 'old-routine-row' }),
    action('old-r2', '测试动作丁', 'recovery', 1)
];

async function makeContext(queue = oldQueue) {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await c.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.fulfill({ status: 204 }));
    await c.addInitScript((actions) => {
        const key = 'rehab_pro_universal_db';
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
            schemaVersion: 1, actions, dailyPlans: [], history: [], routines: [], health: { rehabWeekly: [] }
        }));
    }, queue);
    return c;
}

async function open(c) {
    const p = await c.newPage();
    p.setDefaultTimeout(10_000);
    await p.goto(origin + '/index.html#/workout');
    await p.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7?.lifecycle?.activeId === 'workout'
        && window.workoutEngine && window.trainingRuntime && window.data?.checkAiPrescriptionRevision);
    await p.locator('#workout.active .tw-hub').waitFor();
    await p.evaluate(() => {
        window.confirm = () => true;
        const noop = () => {};
        Object.assign(window.workout, { speak: async () => {}, playCue: noop, acquireWakeLock: async () => {},
            setupMediaSession: noop, keepAudioAlive: noop, initBackGuard: noop, closePip: noop });
    });
    return p;
}

test('Tide live queue jumps within the same owned session without crediting bypassed phases', { timeout: 36000 }, async () => {
    const c = await makeContext([
        action('jump-a', '队列动作甲', 'strength', 1),
        action('jump-b', '队列动作乙', 'strength', 30),
        action('jump-c', '队列动作丙', 'strength', 30)
    ]);
    try {
        const p = await open(c);
        const live = p.locator('#workout .tw-live');
        await p.locator('#workout #playBtn').tap();
        await p.waitForFunction(() => {
            const s = window.trainingRuntime.getSession();
            return s?.phases[s.cursor]?.itemName === '队列动作乙' && s.completedPhaseIds.size > 0;
        });
        const snap = () => p.evaluate(() => {
            const s = window.trainingRuntime.getSession();
            const phase = s.phases[s.cursor];
            return { id: s.runId, index: s.cursor, name: phase.itemName, itemId: phase.itemId,
                done: [...s.completedPhaseIds], events: structuredClone(s.events),
                time: document.getElementById('sessionTime').textContent };
        });
        const before = await snap();
        assert.notEqual(before.time, '00:00');
        const stale = await p.evaluate(({ id, itemId }) =>
            window.trainingRuntime.jumpToQueueItem({ runId: id + '-stale', itemId, stillCurrent: () => true }), before);
        assert.equal(stale.ok, false);
        await live.locator('[data-tw="queue"]').tap();
        const list = p.getByRole('dialog', { name: '训练队列 · 3 项' });
        await list.waitFor();
        assert.equal(await list.getByRole('button', { name: '跳转至 队列动作甲' }).count(), 0);
        const toC = list.getByRole('button', { name: '跳转至 队列动作丙' });
        await p.evaluate(() => {
            window.__verifyQueueRx = window.workoutEngine.freeRxCurrent;
            window.workoutEngine.freeRxCurrent = async () => false;
        });
        await toC.tap();
        await list.getByText('处方或剂量已变化，未跳转。').waitFor();
        assert.deepEqual((await snap()).events, before.events);
        await p.evaluate(() => { window.workoutEngine.freeRxCurrent = window.__verifyQueueRx; });
        await toC.tap();
        await list.waitFor({ state: 'hidden' });
        await p.waitForFunction(() => window.workoutEngine.state.activeAction?.name === '队列动作丙');
        const after = await snap();
        assert.equal(after.id, before.id);
        assert.ok(after.time >= before.time);
        assert.deepEqual(after.done, before.done);
        assert.deepEqual(after.events, before.events);
        await live.locator('#playBtn').tap();
        await p.waitForFunction(() => window.workout.isPaused);
        const paused = await snap();
        await live.locator('[data-tw="queue"]').tap();
        await list.getByRole('button', { name: '跳转至 队列动作乙' }).tap();
        await p.waitForFunction(() => window.workoutEngine.state.activeAction?.name === '队列动作乙');
        const back = await snap();
        assert.equal(back.id, before.id);
        assert.equal(back.index, before.index);
        assert.equal(back.time, paused.time);
        assert.equal(await p.evaluate(() => window.workout.isPaused), true);
        assert.deepEqual(back.done, before.done);
        assert.deepEqual(back.events, before.events);
    } finally { await c.close(); }
});

test('Old free queue cold-starts, then category taps execute only the shown ordered canonical sets', { timeout: 55_000 }, async () => {
    const c = await makeContext();
    try {
        const p = await open(c);
        const draft = () => p.evaluate(() => window.data.db.workoutDrafts.find(d => d.id === 'draft-free'));
        const base = await draft();
        assert.deepEqual(base.items.map(i => i.sourceRef.sourceItemId), oldQueue.map(i => i.id));
        assert.ok(base.items.every(i => i.itemId !== i.sourceRef.sourceItemId));
        const selector = '#workout.active #currentActionList .tw-draft-entry:visible strong';
        for (const intent of ['strength', 'recovery', 'stretch', 'all']) {
            const planned = oldQueue.filter(a => intent === 'all' || a.nature === intent);
            await p.locator('#workout .tw-modes [data-tw-mode="' + intent + '"]').tap();
            assert.deepEqual(await p.locator(selector).allTextContents(), planned.map(a => a.name));
            await p.locator('#workout #playBtn').tap();
            await p.waitForFunction(() => window.workout?.isPlaying && !!window.trainingRuntime.getSession());
            const run = await p.evaluate(() => {
                const s = window.trainingRuntime.getSession();
                return { id: s.runId, rows: s.draftSnapshot.items.map(i => [i.itemId, i.sourceRef.sourceItemId]),
                    work: s.phases.filter(x => x.kind === 'work').map(x => [x.itemName, x.durationSec]) };
            });
            assert.deepEqual(run.rows, planned.map(a => {
                const item = base.items.find(i => i.sourceRef.sourceItemId === a.id);
                return [item.itemId, a.id];
            }));
            assert.deepEqual(run.work, planned.map(a => [a.name, a.work]));
            await p.waitForFunction((id) => !window.workout.isPlaying
                && window.data.db.history.some(h => h.finalizeId === id), run.id, { timeout: 13_000 });
            const records = await p.evaluate(id => window.data.db.history.filter(h => h.finalizeId === id), run.id);
            const names = records.map(h => h.actions.map(a => a.name));
            assert.deepEqual(names, [planned.map(a => a.name)]);
            if (intent !== 'all') {
                assert.deepEqual(records[0].actions.map(a => [a.itemId, a.sourceRef.sourceItemId, a.doseV2.sets[0].common.setDurationSec]),
                    run.rows.map(([id, sourceId], i) => [id, sourceId, planned[i].work]));
            }
            assert.deepEqual((await draft()).items, base.items, 'Classification and settlement cannot edit the base free queue');
        }
    } finally { await c.close(); }
});

test('An explicit intent rejects disjoint IDs, ambiguity and empty canonical drafts before the compiler or lease', async () => {
    const c = await makeContext();
    try {
        const p = await open(c);
        const results = await p.evaluate(async () => {
            const d = window.data;
            const runtime = window.trainingRuntime;
            const lock = window.workoutTabLock;
            const compiler = window.trainingCompilerPure;
            const base = structuredClone(d.db.workoutDrafts.find(r => r.id === 'draft-free'));
            const old = d.db.actions.find(a => a.id === 'old-r1');
            const matching = base.items.find(i => i.sourceRef.sourceItemId === old.id);
            let compileCount = 0, leaseCount = 0;
            const compile = compiler.compileWorkout;
            const acquire = lock.acquire;
            compiler.compileWorkout = (...a) => { compileCount++; return compile(...a); };
            lock.acquire = (...a) => { leaseCount++; return acquire.apply(lock, a); };
            const opts = { freeIntent: 'recovery', stillCurrent: () => true };
            const out = [];
            for (const [label, items, rows, blocks = []] of [
                ['equal-length-disjoint', [{ ...matching, itemId: 'other', sourceRef: { kind: 'manual' } }], [old]],
                ['ambiguous-alias', [matching, { ...matching, itemId: old.id }], [old]],
                ['external-alias', [{ ...matching, sourceRef: { ...matching.sourceRef, kind: 'confirmed-ai' } }], [old]],
                ['empty-canonical-queue', [], [old]],
                ['no-visible-selection', [matching], []],
                ['partial-circuit', base.items, [old], [{ blockId: 'mixed', kind: 'circuit', itemIds: base.items.map(i => i.itemId), rounds: 2 }]]
            ]) {
                d.db.workoutDrafts = [{ ...base, items, blocks }];
                const outResult = await runtime.prepareAndAcquireSession(rows, opts);
                out.push([label, outResult?.code]);
            }
            d.db.workoutDrafts = [base];
            compiler.compileWorkout = compile;
            lock.acquire = acquire;
            return { out, compileCount, leaseCount, hasSession: runtime.hasActiveSession(), history: d.db.history.length };
        });
        assert.equal(results.out.length, 6);
        assert.ok(results.out.every(([, code]) => code === 'free_intent_mismatch'), JSON.stringify(results));
        assert.deepEqual({ ...results, out: [] }, { out: [], compileCount: 0, leaseCount: 0, hasSession: false, history: 0 });
    } finally { await c.close(); }
});

test('A second tab stopping a selected prescription blocks the candidate and releases only its lease', { timeout: 45_000 }, async () => {
    const rxName = '验收处方动作';
    const fixture = action('old-rx-link', rxName, 'recovery', 12, { prescriptionActionId: 'sample-rx' });
    const c = await makeContext([fixture, oldQueue[0]]);
    try {
        const a = await open(c);
        await a.waitForFunction(() => window.data._storageMode === 'idb');
        await a.evaluate(async ({ rxName }) => {
            const d = window.data;
            d.db.health.rehabWeekly = [{ id: 'rx-r8', weekStart: d.logicalDateKey(), updatedAt: 8, actions: [{
                name: rxName, prescriptionActionId: 'sample-rx', status: 'active',
                spec: { mode: 'hold', sets: 1, reps: 1, work: 12, actionRest: 0, repRest: 0 }
            }] }];
            await d.saveAndBackup();
        }, { rxName });
        const b = await open(c);
        const read = (page) => page.evaluate(() => ({
            draft: window.data.db.workoutDrafts.find(d => d.id === 'draft-free')?.items,
            active: !!window.workout.isPlaying || window.trainingRuntime.hasActiveSession(),
            hasLease: window.workoutTabLock.hasOwnership(),
            history: window.data.db.history.length
        }));
        const before = await read(a);
        await a.evaluate(() => {
            const lock = window.workoutTabLock;
            const acquire = lock.acquire;
            lock.acquire = async (...args) => {
                lock.acquire = acquire;
                const r = await acquire.apply(lock, args);
                if (r.ok) await new Promise(resolve => { window.__resumeIntentLease = resolve; });
                return r;
            };
        });
        await a.locator('#workout [data-tw-mode="recovery"]').tap();
        await a.locator('#workout #playBtn').tap();
        await a.waitForFunction(() => typeof window.__resumeIntentLease === 'function');
        const candidate = await read(a);
        assert.equal(candidate.hasLease, true);
        assert.equal(candidate.active, false);
        await b.evaluate(async () => {
            const week = window.data.db.health.rehabWeekly[0];
            week.id = 'rx-r9';
            week.updatedAt = 9;
            week.actions[0].status = 'stopped';
            await window.data.saveAndBackup();
        });
        await a.evaluate(() => window.__resumeIntentLease());
        const error = a.getByText('处方已更新，请刷新并核对。本次未启动训练。', { exact: true });
        await error.waitFor();
        assert.deepEqual(await read(a), before);
        await a.evaluate(() => {
            const lock = window.workoutTabLock;
            const acquire = lock.acquire;
            window.__intentAcquisitions = 0;
            lock.acquire = (...args) => { window.__intentAcquisitions++; return acquire.apply(lock, args); };
        });
        await a.locator('#workout #playBtn').tap();
        await a.waitForFunction(() => !window.workout._isStarting);
        assert.equal(await a.evaluate(() => window.__intentAcquisitions), 0, 'Stale prescription must reject before a new lease attempt');
        assert.deepEqual(await read(a), before);
    } finally { await c.close(); }
});

test('A filtered attempt never force-takes another tab running a real workout', { timeout: 35_000 }, async () => {
    const c = await makeContext([action('old-hold', '原训练动作', 'strength', 15), oldQueue[1]]);
    try {
        const old = await open(c);
        const next = await open(c);
        await old.locator('#workout [data-tw-mode="strength"]').tap();
        await old.locator('#workout #playBtn').tap();
        await old.waitForFunction(() => window.workout.isPlaying && window.workoutTabLock.hasOwnership());
        const former = await old.evaluate(() => window.trainingRuntime.getSession().runId);
        const candidate = await next.evaluate(async () => {
            const lock = window.workoutTabLock;
            const acquire = lock.acquire;
            const attempts = [];
            let confirms = 0;
            window.confirm = () => { confirms++; return true; };
            lock.acquire = (id, opts) => { attempts.push(opts.force); return acquire.call(lock, id, opts); };
            const row = window.data.db.actions.find(a => a.id === 'old-r1');
            const result = await window.trainingRuntime.prepareAndAcquireSession([row], {
                freeIntent: 'recovery', stillCurrent: () => true, forceLock: true, promptTakeover: true
            });
            return { attempts, confirms, blocked: result?.blockedByLock, active: window.trainingRuntime.hasActiveSession() };
        });
        assert.deepEqual(candidate, { attempts: [false], confirms: 0, blocked: true, active: false });
        assert.deepEqual(await old.evaluate(() => [window.workout.isPlaying, window.workoutTabLock.hasOwnership(),
            window.trainingRuntime.getSession()?.runId]), [true, true, former]);
    } finally { await c.close(); }
});
