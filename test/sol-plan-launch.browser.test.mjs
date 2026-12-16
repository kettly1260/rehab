// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:38273';
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.mjs': 'application/javascript',
    '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

async function openWorkout(context) {
    const p = await context.newPage();
    p.setDefaultTimeout(30000);
    await p.goto(origin + '/index.html');
    await p.waitForFunction(() => window.data?._readyState === 'ready' && window.ui?.tab && window.rehabV7);
    await p.locator('.nav-item[data-v7-page="workout"]').click();
    await p.waitForFunction(() => document.documentElement.dataset.activePage === 'workout' && window.trainingRuntime && window.workoutTabLock && window.data?.runPlanTask && window.data._storageMode === 'idb');
    await p.evaluate(() => {
        window.confirm = () => false;
        window.__notices = [];
        window.toast.show = (msg) => window.__notices.push(msg);
        Object.assign(window.workout, { speak: async () => {}, playCue() {}, acquireWakeLock: async () => {}, releaseWakeLock() {},
            setupMediaSession() {}, keepAudioAlive() {}, initBackGuard() {}, closePip() {} });
    });
    return p;
}

const snapshot = (p) => p.evaluate(() => ({
    plans: window.data.db.dailyPlans,
    actions: window.data.db.actions,
    history: window.data.db.history,
    activeRun: window.data.activeRun ?? null,
    context: window.workout.planContext ?? null,
    running: window.workout.isPlaying,
    session: window.trainingRuntime.getSession()?.runId || null,
    lease: window.workoutTabLock.getState().lock?.runId ?? null,
    epoch: window.workoutTabLock.getState().lock?.epoch ?? null,
    elapsed: window.workout.totalSec,
    paused: window.workout.isPaused,
    cardio: [window.cardio.runId, window.cardio.isRunning, window.cardio.seconds],
    owns: window.workoutTabLock.hasOwnership(),
    modified: window.data.db.lastModified
}));

test('Sol: real plan launch rechecks prescription after the lease; rejects stale actions without taking or losing a session', { timeout: 40000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
        // Serve only local assets in the isolated context. Neither a listening server nor actual user storage is needed.
        await context.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            const file = path.resolve(root, '.' + url.pathname);
            if (url.origin !== origin || !file.startsWith(root)) return route.abort();
            try {
                const body = await readFile(file);
                await route.fulfill({ body, contentType: mime[path.extname(file)] || 'application/octet-stream' });
            } catch { await route.fulfill({ status: 404 }); }
        });
        const a = await openWorkout(context);
        await a.evaluate(async () => {
            const data = window.data;
            const day = data.logicalDateKey();
            const spec = { mode: 'hold', sets: 1, reps: 1, work: 10, actionRest: 0, repRest: 0 };
            const rx = { name: '处方测试甲', prescriptionActionId: 'rx-a', status: 'active', spec };
            data.db.health.rehabWeekly = [{ weekStart: day, id: 'rx-week', updatedAt: 8, actions: [rx] }];
            const live = window.planPolicy.buildPlanPolicyContext({ db: data.db, targetDate: day }).allPrescriptionActions.find((x) => x.prescriptionActionId === 'rx-a');
            const task = { id: 'task-a', name: rx.name, prescriptionActionId: 'rx-a', status: 'todo', spec: { ...spec },
                prescriptionDose: window.planPolicy.prescriptionDoseSnapshot(live), policy: { source: 'prescription' } };
            data.db.dailyPlans = [{ id: 'p-a', date: day, type: 'rehab', items: [
                { id: 'safe', name: '常规测试动作', status: 'todo', spec: { mode: 'reps', sets: 1, reps: 3, work: 0 } }, task
            ] }];
            data.db.actions = [{ id: 'free', name: '保留自由训练', sets: 2, reps: 8, work: 0 }];
            await data.saveAndBackup();
        });
        const b = await openWorkout(context);
        const writeRx = (status, updatedAt) => b.evaluate(async ({ status, updatedAt }) => {
            const week = window.data.db.health.rehabWeekly.find((w) => w.id === 'rx-week');
            week.actions[0].status = status;
            week.updatedAt = updatedAt;
            await window.data.saveAndBackup();
        }, { status, updatedAt });
        await a.evaluate(() => { window.data.findTask('p-a', 'task-a').task.spec.work = 30; });
        const stale = await snapshot(a);
        assert.equal(await a.evaluate(() => window.data.runPlanTask('p-a', 'task-a')), false, 'same-version duration drift');
        assert.deepEqual(await snapshot(a), stale);
        await a.evaluate(() => { window.data.findTask('p-a', 'task-a').task.spec.work = 10; });
        const before = await snapshot(a);
        await a.evaluate(() => {
            const lock = window.workoutTabLock;
            const acquire = lock.acquire;
            lock.acquire = async (...args) => {
                const result = await acquire(...args);
                lock.acquire = acquire;
                if (result.ok) await new Promise((resolve) => { window.__resume = resolve; });
                return result;
            };
            window.__attempt = window.data.runPlanTask('p-a', 'task-a');
            window.__attempt.then(() => { window.__settled = true; }, (e) => { window.__settled = e.message; });
        });
        await a.waitForFunction(() => !!window.__resume || !!window.__settled);
        const stage = await a.evaluate(() => ({ waiting: !!window.__resume, settled: window.__settled, notices: window.__notices }));
        assert.ok(stage.waiting, JSON.stringify(stage));
        await writeRx('stopped', 9);
        assert.equal(await a.evaluate(() => { window.__resume(); return window.__attempt; }), false);
        assert.deepEqual(await snapshot(a), before, 'no in-progress, queue mutation, history, save or lease after rejection');
        await a.evaluate(() => {
            window.data.confirmPlanTaskSuggestion('p-a', 'task-a');
            window.data.markPlanTaskDone('p-a', 'task-a');
        });
        assert.equal(await a.evaluate(() => window.trainingUi.startTodayPlanContinuous('p-a')), false);
        assert.deepEqual(await snapshot(a), before, 'stale confirmation, manual completion and continuous launch rejected');
        const migration = await a.evaluate(async () => {
            const d = window.data;
            const status = (db) => db.health.rehabWeekly.find((week) => week.id === 'rx-week').actions[0].status;
            const read = async () => [
                status(d.db), status(JSON.parse(localStorage.getItem(d.DB_KEY))), status(await window.storageIdb.get(d.DB_KEY))
            ];
            const before = await read();
            await d.runDeferredStoreTask('runStorageMigration', d._storageMigrationOptions());
            const after = await read();
            window.dispatchEvent(new Event('pagehide'));
            return { before, after, hidden: await read() };
        });
        assert.deepEqual(migration.before, ['active', 'stopped', 'stopped']);
        assert.deepEqual(migration.after, migration.before, 'delayed migration may not replay an old tab over the newer prescription');
        assert.deepEqual(migration.hidden, migration.before, 'pagehide must not flush a clean stale tab');
        // Revert only the synthetic fixture to the original R8 to exercise the success path.
        await writeRx('active', 8);
        const cold = await a.evaluate(async () => {
            window.workout.setMode('cardio');
            window.cardio.speak = () => {};
            await window.workout.toggle();
            window.cardio.seconds = window.workout.totalSec = 37;
            window.workout.setTrainingPaused(true);
            window.cardio.updateUI();
            const ticket = window.workoutTabLock.captureOwnedRun();
            if (!ticket) throw Error('No exclusive lease');
            const invalid = window.workoutTabLock.transferOwnedRun({ ...ticket, epoch: ticket.epoch + 1 }, 'stale');
            return { invalid, storage: window.data._storageMode };
        });
        assert.deepEqual(cold, { invalid: false, storage: 'idb' });
        const active = await snapshot(a);
        assert.equal(active.elapsed, 37);
        assert.equal(active.paused, true);
        const unsupported = await a.evaluate(async () => {
            Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
            try { return await window.data.runPlanTask('p-a', 'safe'); }
            finally { delete navigator.locks; }
        });
        assert.equal(unsupported, false);
        assert.deepEqual(await snapshot(a), active, 'no in-place replacement without Web Locks');
        const request = async () => {
            await a.evaluate(() => { window.__attempt = window.data.runPlanTask('p-a', 'task-a'); });
            await a.locator('[data-rl-modal] [data-rl-ok]').waitFor();
        };
        await request();
        await a.locator('[data-rl-modal] .modal-actions [data-modal-close]').click();
        assert.equal(await a.evaluate(() => window.__attempt), false);
        assert.deepEqual(await snapshot(a), active, 'cancel must not change the owned cardio session');
        await a.evaluate(() => {
            const get = window.storageIdb.get;
            window.__publishCount = 0;
            const transfer = window.workoutTabLock.transferOwnedRun;
            window.workoutTabLock.transferOwnedRun = (...args) => {
                const ok = transfer(...args);
                if (ok) ++window.__publishCount;
                return ok;
            };
            window.storageIdb.get = async function (key) {
                const result = await get.call(this, key);
                if (key === window.data.DB_KEY) {
                    window.storageIdb.get = get;
                    await new Promise((resolve) => { window.__resumeRxRead = resolve; });
                }
                return result;
            };
        });
        await request();
        await a.locator('[data-rl-modal] [data-rl-ok]').click();
        await a.waitForFunction(() => Boolean(window.__resumeRxRead));
        await writeRx('stopped', 9);
        assert.equal(await a.evaluate(() => { window.__resumeRxRead(); return window.__attempt; }), false);
        assert.deepEqual(await snapshot(a), active, 'R9 saved during IDB read must preserve the old session, timer, queue and lock');
        assert.equal(await a.evaluate(() => window.__publishCount), 0);
        await writeRx('active', 8);
        await request();
        await a.locator('[data-rl-modal] [data-rl-ok]').evaluate((button) => { button.click(); button.click(); });
        const ok = await a.evaluate(async () => {
            const result = await window.__attempt;
            const s = window.trainingRuntime.getSession();
            return { result, seconds: s?.phases.find((x) => x.kind === 'work')?.durationSec, id: s?.draftSnapshot.items[0]?.prescriptionActionId,
                taskId: window.data.activeRun?.taskId, publishes: window.__publishCount, notices: window.__notices };
        });
        assert.equal(ok.result, true, JSON.stringify(ok));
        assert.equal(ok.seconds, 10);
        assert.equal(ok.id, 'rx-a');
        assert.equal(ok.taskId, 'task-a');
        assert.equal(ok.publishes, 1);
        const playing = await snapshot(a);
        assert.equal(playing.owns, true);
        assert.equal(playing.running, true);
        assert.equal(playing.epoch, active.epoch);
        assert.notEqual(playing.lease, active.lease);
        assert.equal(playing.session, playing.lease);
        assert.equal(playing.cardio[1], false);
        assert.deepEqual(playing.history, active.history);
        assert.equal(await b.evaluate(() => window.workoutTabLock.getActiveForeignLock()?.runId), playing.lease);
        // Use the real phase controller to skip any lead-in, never the work timer itself.
        const clock = await a.evaluate(async () => {
            const runtime = window.trainingRuntime;
            const session = runtime.getSession();
            while (session.phases[session.cursor]?.kind !== 'work') {
                if (!runtime.skipCurrentPhase()) throw Error('Could not reach work phase');
                await Promise.resolve();
            }
            return { runId: session.runId, phase: session.phaseLeftSec, left: window.workout._phaseLeft,
                display: document.getElementById('mainTime').innerText };
        });
        assert.equal(clock.runId, playing.lease);
        assert.equal(clock.phase, 10);
        assert.ok([9, 10].includes(clock.left), JSON.stringify(clock));
        assert.equal(clock.display, String(clock.left));
        await context.close();
    } finally {
        await browser.close();
    }
});
