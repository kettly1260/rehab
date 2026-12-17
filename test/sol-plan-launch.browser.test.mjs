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

async function newSolContext(browser, unexpected = [], options = {}) {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, ...options });
    await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        const file = path.resolve(root, '.' + url.pathname);
        if (url.origin !== origin || path.relative(root, file).startsWith('..')) {
            if (['fetch', 'xhr'].includes(route.request().resourceType())) unexpected.push(url.origin);
            return route.abort();
        }
        try {
            const body = await readFile(file);
            await route.fulfill({ body, contentType: mime[path.extname(file)] || 'application/octet-stream' });
        } catch { await route.fulfill({ status: 404 }); }
    });
    return context;
}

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
        const context = await newSolContext(browser);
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

test('Sol: local form value gates the real confirmation button and preserves the existing prescription', { timeout: 30000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const unexpected = [];
        const context = await newSolContext(browser, unexpected);
        const page = await context.newPage();
        page.setDefaultTimeout(6000);
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(origin + '/index.html');
        await page.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7 &&
            typeof window.data.openPlanTodayAiSheet === 'function');
        await page.evaluate(() => window.data.openPlanTodayAiSheet());
        await page.waitForFunction(() => typeof window.dataPlanAi?.confirmPlanAiPlans === 'function' &&
            window.data?._storageMode === 'idb', null, { timeout: 15000 });
        await page.evaluate(async () => {
            const { assessSchedule, readScheduleForm } = await import('/test/fixtures/sol-local-schedule.mjs');
            const data = window.data;
            const day = data.logicalDateKey();
            data.closePlanAiSheet();
            const spec = { mode: 'hold', sets: 1, reps: 1, work: 60, actionRest: 0, repRest: 0 };
            data.db.dailyPlans = [
                { id: 'fixture-rx-plan', date: day, type: 'rehab', source: 'manual', items: [
                    { id: 'fixture-rx-task', name: '处方验收动作', prescriptionActionId: 'fixture-rx', status: 'todo', spec }
                ] }
            ];
            await data.saveAndBackup();
            data.previewPlanAiPlans([{ date: day, type: 'custom', items: [
                { name: '多目标验收动作', category: 'main', spec, requiresUserConfirm: true }
            ] }]);
            const form = document.createElement('form');
            form.id = 'sol-fixture-form';
            form.innerHTML = `<label>可用分钟<input type="number" min="0" name="minutes:${day}"></label>
                <input type="hidden" name="goal:strength" value="active">
                <input type="hidden" name="goal:cardio" value="active">`;
            document.querySelector('.plan-ai-preview').prepend(form);
            // Only the fixture wires the form/goal assignments; the shipped preview renderer,
            // collector, confirmation button, validation, and database writes are unchanged.
            data.confirmPlanAiPlans = (force) => window.dataPlanAi.confirmPlanAiPlans.call(data, {
                forceUserPlanOverwrite: force,
                checkLocalSchedule(change) {
                    const settings = readScheduleForm(new FormData(form));
                    const planned = change.planned.map((plan) => plan.type !== 'custom' ? plan : ({
                        ...plan, items: plan.items.map((item) => ({ ...item, goalIds: ['strength', 'cardio'] }))
                    }));
                    window.__solAssessment = assessSchedule({ ...change, planned }, settings);
                    return window.__solAssessment;
                }
            });
        });
        const formMinutes = page.locator('#sol-fixture-form input[type="number"]');
        const confirm = page.locator('[data-plan-ai-confirm-save]');
        const risk = page.locator('[data-plan-ai-confirm-all]');
        assert.equal(await page.locator('[data-sol-preview-goals]').count(), 0, 'ordinary preview does not show the pilot');
        if (await risk.count()) await risk.check();
        const plans = () => page.evaluate(async () => ({
            inMemory: JSON.stringify(window.data.db.dailyPlans),
            persisted: JSON.stringify((await window.storageIdb.get(window.data.DB_KEY))?.dailyPlans)
        }));
        const before = await plans();
        assert.match(before.persisted, /fixture-rx-task/);
        await formMinutes.fill('0');
        await confirm.click();
        const issue = page.locator('[data-plan-ai-preview-error]');
        assert.equal(await issue.isVisible(), true);
        assert.match(await issue.innerText(), /本批计划未保存/);
        assert.deepEqual(await plans(), before, 'rejection cannot mutate memory or IndexedDB');
        const denied = await page.evaluate(() => window.__solAssessment);
        assert.deepEqual(denied.issues.map(({ code }) => code), ['zero_budget']);
        assert.equal(Object.values(denied.daily)[0].exactSec, 120, JSON.stringify(denied));
        await formMinutes.fill('2');
        await confirm.click();
        await page.waitForFunction(async () => {
            const { data, storageIdb } = window;
            return (await storageIdb.get(data.DB_KEY))?.dailyPlans.some((p) => !p.deleted && p.id !== 'fixture-rx-plan');
        });
        const passed = await page.evaluate(() => window.__solAssessment);
        assert.equal(passed.ok, true);
        assert.deepEqual(passed.goalSessions, { strength: 1, cardio: 1 });
        assert.equal(Object.values(passed.daily)[0].exactSec, 120);
        assert.deepEqual(JSON.parse((await plans()).persisted).find((p) => p.id === 'fixture-rx-plan'),
            JSON.parse(before.persisted).find((p) => p.id === 'fixture-rx-plan'));
        assert.deepEqual(errors, []);
        assert.deepEqual(unexpected, []);
        await context.close();
    } finally {
        await browser.close();
    }
});

test('Sol: real tabs serialize device settings without touching the legacy snapshot', { timeout: 15000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await newSolContext(browser);
        await context.route(origin + '/sol-settings-fixture', (route) => route.fulfill({
            body: '<!doctype html><meta charset="utf-8"><title>Isolated storage</title>', contentType: 'text/html'
        }));
        const a = await context.newPage();
        const b = await context.newPage();
        await Promise.all([a.goto(origin + '/sol-settings-fixture'), b.goto(origin + '/sol-settings-fixture')]);
        const importPath = '/src/features/profile/training-schedule-settings.js';
        await a.evaluate(() => localStorage.setItem('legacy-sync-fixture', '{"weeklyGoalSessions":5}'));
        const saveInTab = (page, minutes) => page.evaluate(async ({ importPath, minutes }) => {
            const { saveTrainingScheduleSettings } = await import(importPath);
            return saveTrainingScheduleSettings(localStorage, navigator.locks, 0, {
                goals: [{ id: 'strength', state: 'active' }],
                availability: [{ date: '2026-12-16', minutes }]
            });
        }, { importPath, minutes });
        const results = await Promise.all([saveInTab(a, 0), saveInTab(b, 20)]);
        assert.equal(results.filter((result) => result.ok).length, 1);
        assert.equal(results.find((result) => !result.ok).reason, 'stale_revision');
        await b.reload();
        const output = await b.evaluate(async (importPath) => {
            const { readTrainingScheduleSettings } = await import(importPath);
            return { snapshot: readTrainingScheduleSettings(localStorage), legacy: JSON.parse(localStorage.getItem('legacy-sync-fixture')) };
        }, importPath);
        assert.equal(output.snapshot.state, 'ready');
        assert.deepEqual(output.snapshot.settings, results.find((result) => result.ok).settings);
        assert.deepEqual(output.legacy, { weeklyGoalSessions: 5 });
        await context.close();
    } finally {
        await browser.close();
    }
});

test('Sol: Profile settings survive reload and real plan confirmation rejects stale settings', { timeout: 45000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const unexpected = [];
        const context = await newSolContext(browser, unexpected);
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addInitScript(() => sessionStorage.setItem('rehab_sol_local_schedule_pilot', 'enabled'));
        await page.goto(origin + '/index.html');
        const openProfile = async () => {
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7);
            await page.locator('.nav-item[data-v7-page="profile"]').click();
            await page.locator('[data-sol-settings-open]').click();
        };
        await openProfile();
        const form = page.locator('[data-sol-settings]');
        await form.locator('[name="strength"]').selectOption('active');
        await form.locator('[name="cardio"]').selectOption('active');
        await form.locator('[name="minutes"]').fill('0');
        const day = await form.locator('[name="date"]').inputValue();
        assert.ok(day);
        await page.getByRole('button', { name: '保存此设备设置' }).click();
        await form.waitFor({ state: 'hidden' });
        await page.reload();
        await openProfile();
        assert.equal(await form.locator('[name="minutes"]').inputValue(), '0');
        assert.equal(await form.locator('[name="strength"]').inputValue(), 'active');
        await page.getByRole('button', { name: '取消', exact: true }).last().click();
        await page.locator('.nav-item[data-v7-page="today"]').click();
        await page.evaluate(() => window.data.openPlanTodayAiSheet());
        await page.waitForFunction(() => window.dataPlanAi?.confirmPlanAiPlans && window.data?._storageMode === 'idb', null, { timeout: 15000 });
        await page.evaluate(async () => {
            const data = window.data;
            data.closePlanAiSheet();
            const spec = { mode: 'hold', sets: 1, reps: 1, work: 60, actionRest: 0, repRest: 0 };
            data.db.dailyPlans = [{ id: 'sol-pilot-rx', date: data.logicalDateKey(), type: 'rehab', source: 'manual',
                items: [{ id: 'sol-pilot-rx-task', name: '处方审核动作', prescriptionActionId: 'synthetic-rx', status: 'todo', spec }] }];
            await data.saveAndBackup();
            window.__solShowPreview = () => data.previewPlanAiPlans([{ date: data.logicalDateKey(), type: 'custom',
                items: [{ name: '训练审核动作', category: 'main', spec, requiresUserConfirm: true }] }]);
            window.__solNotices = [];
            window.toast.show = (text) => window.__solNotices.push(text);
            window.__solShowPreview();
        });
        const prepare = async () => {
            await page.locator('[data-sol-preview-goals] input[value="strength"]').check();
            await page.locator('[data-sol-preview-goals] input[value="cardio"]').check();
            const confirmAll = page.locator('[data-plan-ai-confirm-all]');
            if (await confirmAll.count()) await confirmAll.check();
        };
        const confirm = page.locator('[data-plan-ai-confirm-save]');
        const issue = page.locator('[data-plan-ai-preview-error]');
        const snapshot = () => page.evaluate(async () => (await window.storageIdb.get(window.data.DB_KEY)).dailyPlans);
        const before = await snapshot();
        await prepare();
        await confirm.click();
        await issue.filter({ hasText: '可用 0 分钟' }).waitFor();
        assert.deepEqual(await snapshot(), before);
        const other = await context.newPage();
        await other.goto(origin + '/index.html');
        assert.equal(await other.evaluate(async (day) => {
            const settings = await import('/src/features/profile/training-schedule-settings.js');
            const snap = settings.readTrainingScheduleSettings(localStorage);
            return (await settings.saveTrainingScheduleSettings(localStorage, navigator.locks, snap.revision, {
                goals: snap.settings.goals, availability: [{ date: day, minutes: 2 }]
            })).ok;
        }, day), true);
        await confirm.click();
        await issue.filter({ hasText: '设置有变更' }).waitFor();
        assert.deepEqual(await snapshot(), before);
        await page.getByRole('button', { name: '取消', exact: true }).last().click();
        await confirm.waitFor({ state: 'detached' });
        await page.evaluate(() => window.__solShowPreview());
        await prepare();
        await confirm.click();
        await confirm.waitFor({ state: 'detached' });
        await page.evaluate(() => window.data.flush());
        const after = await snapshot();
        assert.deepEqual(after.find((plan) => plan.id === 'sol-pilot-rx'), before[0]);
        assert.ok(after.find((plan) => plan.type === 'custom').items.every((item) => !Object.hasOwn(item, 'goalIds')));
        assert.match((await page.evaluate(() => window.__solNotices)).join(' '), /力量训练 1 次、有氧训练 1 次/);
        assert.deepEqual(errors, []);
        assert.deepEqual(unexpected, []);
        await context.close();
    } finally { await browser.close(); }
});

test('Sol: naturally finalized browser workout projects goals without adding a history row', { timeout: 35000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await newSolContext(browser);
        const page = await openWorkout(context);
        await page.evaluate(async () => {
            const data = window.data;
            const spec = { mode: 'hold', sets: 1, reps: 1, work: 2, actionRest: 0, repRest: 0 };
            data.db.dailyPlans = [{ id: 'sol-goal-plan', date: data.logicalDateKey(), type: 'custom', source: 'manual',
                items: [{ id: 'sol-goal-task', name: '单机归属验收动作', status: 'todo', userConfirmed: true, spec }] }];
            await data.saveAndBackup();
            const started = await data.runPlanTask('sol-goal-plan', 'sol-goal-task', { continuous: true });
            if (!started) throw new Error(JSON.stringify(window.__notices));
        });
        await page.waitForFunction(() => window.data.db.history.some((row) => row.__planCtx?.planId === 'sol-goal-plan'), null, { timeout: 13000 });
        await page.evaluate(() => window.data.flush());
        const before = await page.evaluate(async () => {
            for (let attempt = 0; attempt < 20; attempt++) {
                const rows = (await window.storageCollections.getAll()).filter((row) => row.__planCtx?.planId === 'sol-goal-plan');
                if (rows.length) return rows;
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            return [];
        });
        assert.equal(before.length, 1);
        assert.equal(before[0].manualStop, false);
        assert.ok(before[0].finalizeId);
        const outcome = await page.evaluate(async (record) => {
            const { saveGoalCompletionReceipt, projectLocalGoalCompletions } = await import('/src/features/records/training-goal-completions.js');
            // Synthetic launch-time authorization, read against a genuinely finalized stored history record.
            const proof = { completedWork: true, runId: record.finalizeId, planId: 'sol-goal-plan',
                sessionId: record.sessionId, taskIds: ['sol-goal-task'], goalIdsByTask: { 'sol-goal-task': ['strength', 'cardio'] } };
            return Promise.all([
                saveGoalCompletionReceipt(localStorage, navigator.locks, record, proof),
                saveGoalCompletionReceipt(localStorage, navigator.locks, record, proof),
            ]).then((writes) => ({ writes, stats: projectLocalGoalCompletions(localStorage, [record]) }));
        }, before[0]);
        assert.equal(outcome.writes.filter((entry) => entry.ok && !entry.duplicate).length, 1, JSON.stringify(outcome));
        assert.equal(outcome.writes.filter((entry) => entry.ok && entry.duplicate).length, 1);
        assert.deepEqual(outcome.stats, { sessions: 1, seconds: before[0].duration, goalSessions: { cardio: 1, strength: 1 } });
        await page.close();
        const next = await openWorkout(context);
        const reopened = await next.evaluate(async () => {
            await window.loadAppScript('storage/idb-collections');
            const { projectLocalGoalCompletions } = await import('/src/features/records/training-goal-completions.js');
            const all = await window.storageCollections.getAll();
            return { rows: all.filter((row) => row.__planCtx?.planId === 'sol-goal-plan'),
                stats: projectLocalGoalCompletions(localStorage, all) };
        });
        assert.deepEqual(reopened.rows, before);
        assert.deepEqual(reopened.stats, outcome.stats);
        assert.ok(!Object.hasOwn(reopened.rows[0], 'goalIds'));
        await context.close();
    } finally { await browser.close(); }
});

test('Sol continuous results: touch stop and skip never give another task completed sets', { timeout: 70000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            for (const variant of ['stop', 'skip', 'natural']) {
                const outside = [];
                const layout = viewport.width > 800 && variant === 'natural' ? { width: 1180, height: 820 } : viewport;
                const context = await newSolContext(browser, outside, { viewport: layout, isMobile: true, hasTouch: true });
                const page = await openWorkout(context);
                page.setDefaultTimeout(5000);
                const errors = [];
                page.on('pageerror', (error) => errors.push(error.message));
                await page.evaluate(() => { window.confirm = () => true; });
                await page.evaluate(async (variant) => {
                    const data = window.data;
                    const base = { mode: 'hold', reps: 1, actionRest: 0, repRest: 0 };
                    data.db.dailyPlans = [{ id: 'settle-plan', date: data.logicalDateKey(), type: 'custom', source: 'manual',
                        items: [{ id: 'one', name: '单组验收动作', status: 'todo', spec: { ...base, sets: 1, work: 1 } },
                            { id: 'three', name: '三组验收动作', status: 'todo', spec: { ...base, sets: 3,
                                work: variant === 'stop' ? 8 : variant === 'skip' ? 2 : 1 } }] }];
                    await data.saveAndBackup();
                    if (!(await data.runPlanTask('settle-plan', 'one', { continuous: true }))) {
                        throw new Error('synthetic continuous workout did not start');
                    }
                }, variant);
                if (variant !== 'natural') {
                    await page.waitForFunction(() => {
                        const s = window.trainingRuntime.getSession();
                        const phase = s?.phases[s.cursor];
                        return phase?.kind === 'work' && s.draftSnapshot.items.some((item) =>
                            item.itemId === phase.itemId && item.taskId === 'three') &&
                            s.events.some((event) => event.reason === 'timer-finished');
                    }, null, { timeout: 8000 });
                    if (variant === 'stop') {
                        await page.locator('#stopBtn').tap();
                        await page.getByTestId('tide-workout-stop').getByRole('button', { name: '确认结束', exact: true }).tap();
                    } else await page.getByRole('button', { name: '跳过当前阶段', exact: true }).tap();
                }
                await page.waitForFunction(() => !window.trainingRuntime.getSession() && !window.workout.isPlaying, null, { timeout: 9500 });
                const tasks = await page.evaluate(() => window.data.findTask('settle-plan', 'one').plan.items
                    .map(({ status, doneSets }) => [status, doneSets || 0]));
                assert.deepEqual(tasks, [['done', 1], variant === 'stop' ? ['todo', 0]
                    : variant === 'skip' ? ['in-progress', 2] : ['done', 3]], variant);
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
                await context.close();
            }
        }
    } finally { await browser.close(); }
});

test('Sol planning: touch confirmation counts retained plans, undoes exact changes and rejects the seventh stopped action', { timeout: 65000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            const outside = [];
            const context = await newSolContext(browser, outside, { viewport, isMobile: true, hasTouch: true });
            const page = await context.newPage();
            page.setDefaultTimeout(8000);
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await page.addInitScript(() => sessionStorage.setItem('rehab_sol_local_schedule_pilot', 'enabled'));
            await page.goto(origin + '/index.html');
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7);
            await page.evaluate(() => window.data.openPlanTodayAiSheet());
            await page.waitForFunction(() => window.dataPlanAi?.confirmPlanAiPlans && window.data?._storageMode === 'idb', null, { timeout: 15000 });
            await page.evaluate(async () => {
                const data = window.data;
                const day = data.logicalDateKey();
                const spec = { mode: 'hold', sets: 1, reps: 1, work: 60, actionRest: 0, repRest: 0 };
                window.__solSetMinutes = async (minutes) => {
                    const mod = await import('/src/features/profile/training-schedule-settings.js');
                    const { revision } = mod.readTrainingScheduleSettings(localStorage);
                    return mod.saveTrainingScheduleSettings(localStorage, navigator.locks, revision, {
                        goals: [], availability: [{ date: day, minutes }]
                    });
                };
                await window.__solSetMinutes(1);
                data.closePlanAiSheet();
                data.db.dailyPlans = [{ id: 'retained-bulk', date: day, type: 'bulk', source: 'ai', items: [
                    { id: 'bulk-item', name: '原有 1 分钟练习', category: 'main', status: 'todo', spec }
                ] }, { id: 'empty-auto', date: day, type: 'cut', source: 'ai', items: [] }];
                await data.saveAndBackup();
                window.__solPlanPreview = () => data.previewPlanAiPlans([{ date: day, type: 'custom', items: [
                    { name: '新建 1 分钟练习', category: 'main', spec, requiresUserConfirm: true }
                ] }]);
                window.__solStoppedPreview = async () => {
                    const name = '测试停做动作';
                    const rx = { name, prescriptionActionId: 'rx-p7', status: 'stopped', spec };
                    data.db.health.rehabWeekly = [{ weekStart: day, id: 'week-p7', updatedAt: 8, actions: [rx] }];
                    await data.saveAndBackup();
                    data.previewPlanAiPlans([{ date: day, type: 'custom', items: [
                        ...Array.from({ length: 6 }, (_, pos) => ({ name: `可确认动作 ${pos}`, category: 'main', spec, requiresUserConfirm: true })),
                        { name, prescriptionActionId: 'rx-p7', category: 'main', spec }
                    ] }]);
                };
                window.__solPlanPreview();
            });
            const confirm = page.locator('[data-plan-ai-confirm-save]');
            const err = page.locator('[data-plan-ai-preview-error]');
            const arm = async () => {
                const all = page.locator('[data-plan-ai-confirm-all]');
                if (await all.count()) await all.check();
            };
            const actives = () => page.evaluate(() => window.data.db.dailyPlans.filter((p) => !p.deleted).map((p) => p.id).sort());
            await arm();
            await confirm.tap();
            await err.filter({ hasText: '至少超出 1 分钟' }).waitFor();
            assert.deepEqual(await actives(), ['empty-auto', 'retained-bulk']);
            await page.getByRole('button', { name: '取消', exact: true }).last().tap();
            await confirm.waitFor({ state: 'detached' });
            if (viewport.width > 800) await page.setViewportSize({ width: 1180, height: 820 });
            await page.evaluate(async () => { await window.__solSetMinutes(2); window.__solPlanPreview(); });
            await arm();
            await confirm.tap();
            await confirm.waitFor({ state: 'detached' });
            const applied = await page.evaluate(() => {
                const batch = window.data.db.planAdjustments.find((entry) => entry.status === 'applied');
                const actual = window.data.db.dailyPlans;
                return { id: batch.id, before: batch.beforePlans.map((p) => p.id),
                    after: batch.afterPlans.map((p) => [p.id, p.deleted]),
                    mismatch: batch.afterPlans.some((p) => !actual.some((a) => a.id === p.id && a.deleted === p.deleted)),
                    retained: actual.find((p) => p.id === 'retained-bulk')?.items.length };
            });
            assert.deepEqual(applied.before, ['empty-auto']);
            assert.ok(applied.after.some(([id, deleted]) => id === 'empty-auto' && deleted));
            assert.equal(applied.retained, 1);
            assert.equal(applied.mismatch, false);
            await page.evaluate((id) => window.data.undoLastPlanAdjustment(id), applied.id);
            assert.deepEqual(await actives(), ['empty-auto', 'retained-bulk']);
            await page.evaluate(() => window.__solStoppedPreview());
            assert.equal(await page.locator('[data-preview-name]').count(), 7);
            await arm();
            await confirm.tap();
            await err.filter({ hasText: '测试停做动作' }).filter({ hasText: '本批计划未保存' }).waitFor();
            assert.deepEqual(await actives(), ['empty-auto', 'retained-bulk']);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
            await context.close();
        }
    } finally { await browser.close(); }
});

test('Sol AI hooks: touch plan and Coach receive actual history and current prescription, then render output', { timeout: 65000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            const outside = [];
            const context = await newSolContext(browser, outside, { viewport, isMobile: true, hasTouch: true });
            const page = await context.newPage();
            page.setDefaultTimeout(7000);
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await page.goto(origin + '/index.html');
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7);
            await page.evaluate(() => window.data.openPlanTodayAiSheet());
            await page.waitForFunction(() => window.dataPlanAi && window.ai?.runStream && window.data._storageMode === 'idb');
            await page.evaluate(async () => {
                const data = window.data;
                const day = data.logicalDateKey();
                const yesterday = new Date(Date.parse(`${day}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
                const spec = { mode: 'hold', sets: 1, reps: 0, work: 10, actionRest: 0, repRest: 0, isAlt: false };
                const active = { name: '短保持验收动作', prescriptionActionId: 'hook-short', status: 'continued', spec };
                const stopped = { name: '禁止验收动作', prescriptionActionId: 'hook-stop', status: 'stopped', spec };
                data.db.health.rehabWeekly = [
                    { id: 'hook-old', weekStart: yesterday, updatedAt: 1, actions: [
                        { ...active, spec: { ...spec, work: 30 } }, { ...stopped, status: 'continued' }
                    ] }, { id: 'hook-now', weekStart: day, updatedAt: 2, actions: [active, stopped] }
                ];
                data.db.actions = [{ id: 'hook-lib', name: '动作库验收候选', libOnly: true, sets: 1, reps: 5, work: 2 }];
                data.db.history = [{ id: 'hook-real', dayKey: yesterday, date: `${yesterday}T12:00:00Z`,
                    manualStop: true, stopReason: '合成中止证据', duration: 23, actions: [{ name: '上次实际验收动作' }] },
                    { id: 'hook-deleted', deleted: true, dayKey: yesterday, actions: [{ name: '不应发送的已删除历史' }] }];
                await data.saveAndBackup();
                window.__solCapture = [];
                window.__solInstallHook = () => {
                    window.ai.resolveTaskConfig = () => ({ enabled: true, provider: 'openai', model: 'gpt-synthetic-hook' });
                    window.ai.runStream = async (taskId, messages, _limit, onToken) => {
                        const calls = window.__solCapture;
                        calls.push({ taskId, messages: JSON.parse(JSON.stringify(messages)) });
                        const count = calls.filter((call) => call.taskId === taskId).length;
                        if (taskId === 'advice.chat' && count === 3) return { text: ' ' };
                        if (taskId === 'advice.chat' && count === 4) throw Object.assign(new Error('HOOK 教练服务 429'), { status: 429 });
                        if (taskId === 'advice.chat' && count === 5) return { text: 'HOOK 部分回复待续。', meta: { finishReason: 'length' } };
                        const reply = taskId === 'plan.today'
                            ? JSON.stringify({ date: count === 1 ? yesterday : day, type: 'rehab', items: [
                                { name: active.name, prescriptionActionId: active.prescriptionActionId, category: 'main',
                                    spec: { ...spec, work: 30 }, aiReasoning: '检查是否会被当前正式处方修正。' }
                            ] })
                            : (count === 1 ? 'HOOK 教练答复：已区分当前处方、历史训练和中止记录。' : 'HOOK 仅提问答复：未引用档案。');
                        onToken?.(reply.slice(0, 8), reply.slice(0, 8));
                        onToken?.(reply.slice(8), reply);
                        return { text: reply, meta: { provider: 'openai', modelId: 'gpt-synthetic-hook', finishReason: 'stop' } };
                    };
                    window.ai.run = async (request) => {
                        window.__solCapture.push({ taskId: 'advice.continue', messages: structuredClone(request.messages) });
                        return { text: ' ' };
                    };
                };
                window.__solInstallHook();
            });
            await page.locator('#planAiPrompt').fill('请按最近一周实际训练记录和当前康复处方排今日训练计划。');
            await page.locator('#planAiSubmitBtn').tap();
            const preview = page.locator('[data-plan-ai-confirm-save]');
            await preview.waitFor({ timeout: 10000 }).catch(async (error) => {
                throw new Error(`Plan preview unavailable: ${await page.locator('#planAiStatus').textContent()}`, { cause: error });
            });
            assert.equal(await page.locator('[data-preview-work]').first().inputValue(), '10', 'AI output reused old 30 s; current 10 s wins');
            const calls = () => page.evaluate(() => window.__solCapture);
            const planCalls = (await calls()).filter((call) => call.taskId === 'plan.today');
            assert.equal(planCalls.length, 2);
            const sentPlan = planCalls[0].messages.map((entry) => entry.content).join('\n');
            assert.match(sentPlan, /合成中止证据/);
            assert.match(sentPlan, /上次实际验收动作/);
            assert.match(sentPlan, /动作库验收候选/);
            assert.match(sentPlan, /"prescriptionActionId":"hook-stop"[^\n]+"executionPolicy":"hard_block"/);
            assert.doesNotMatch(sentPlan, /不应发送的已删除历史/);
            assert.match(planCalls[1].messages.at(-1).content, /修正/);
            assert.match(planCalls[1].messages.at(-1).content, /超出要求的日期或类型/);
            await page.locator('.md-modal[data-rl-modal="1"]').getByRole('button', { name: '取消', exact: true }).tap();
            await preview.waitFor({ state: 'detached' });
            const planSheet = page.locator('#planAiSheet');
            if (await planSheet.isVisible()) await planSheet.locator('.icon-btn[onclick*="closePlanAiSheet"]').tap();
            await planSheet.waitFor({ state: 'hidden' });
            if (viewport.width > 800) await page.setViewportSize({ width: 1180, height: 820 });
            await page.goto(origin + '/index.html#/ai-coach');
            await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'ai-coach' && window.data?.buildAdviceMessages);
            await page.evaluate(() => {
                // Register after the lazy route has finished loading, then use the actual composer.
                window.__solInstallHook();
                window.data.adviceRange = 'week';
                window.data.adviceContextMode = 'auto';
            });
            const composer = page.locator('#advicePrompt');
            await composer.fill('查看最近7天训练记录和康复处方：上次为何停止，今天怎样安排训练动作？');
            await page.locator('#adviceSendBtn').tap();
            await page.getByText('HOOK 教练答复：已区分当前处方、历史训练和中止记录。', { exact: true }).waitFor();
            const coachCalls = (await calls()).filter((call) => call.taskId === 'advice.chat');
            assert.equal(coachCalls.length, 1);
            const sentCoach = coachCalls[0].messages.map((entry) => entry.content).join('\n');
            assert.match(sentCoach, /当前有效处方/);
            assert.match(sentCoach, /合成中止证据/);
            assert.match(sentCoach, /动作库验收候选/);
            assert.match(sentCoach, /"prescriptionActionId":"hook-stop"[^\n]+"executionPolicy":"hard_block"/);
            assert.doesNotMatch(sentCoach, /不应发送的已删除历史/);
            await page.evaluate(() => { window.data.adviceContextMode = 'none'; });
            await composer.fill('只回答一个训练术语，不要读取记录。');
            await page.locator('#adviceSendBtn').tap();
            await page.getByText('HOOK 仅提问答复：未引用档案。', { exact: true }).waitFor();
            const none = (await calls()).filter((call) => call.taskId === 'advice.chat')[1];
            assert.doesNotMatch(none.messages.map((entry) => entry.content).join('\n'),
                /合成中止证据|上次实际验收动作|禁止验收动作|短保持验收动作|动作库验收候选/);
            await page.waitForFunction(() => !window.data._adviceSending);
            await composer.fill('空回复验收');
            await page.locator('#adviceSendBtn').tap();
            await page.getByText(/AI 返回为空，已删除空回复/).waitFor();
            await page.waitForFunction(() => !window.data._adviceSending);
            await composer.fill('服务错误验收');
            await page.locator('#adviceSendBtn').tap();
            await page.getByText('AI 请求被限流或额度不足，请稍后重试。', { exact: true }).waitFor();
            await page.waitForFunction(() => !window.data._adviceSending);
            assert.equal(await page.evaluate(() => window.data.db.health.aiAdviceChat.findLast((row) => row.error)?.errorInfo?.status), 429);
            await composer.fill('截断回复验收');
            await page.locator('#adviceSendBtn').tap();
            await page.getByText('HOOK 部分回复待续。', { exact: true }).waitFor();
            await page.locator('.advice-limit-notice').filter({ hasText: '结尾可能不完整' }).waitFor();
            const continued = (await calls()).filter((call) => call.taskId === 'advice.continue');
            assert.equal(continued.length, 1);
            assert.match(continued[0].messages.at(-1).content, /从断点处/);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
            await context.close();
        }
    } finally { await browser.close(); }
});

test('Sol AI cross-tab: empty and failed replies do not save; stale prescriptions block the plan and Coach', { timeout: 105000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const [index, viewport] of [{ width: 390, height: 844 }, { width: 820, height: 1180 }].entries()) {
            const outside = [];
            const context = await newSolContext(browser, outside, { viewport, isMobile: true, hasTouch: true });
            const a = await context.newPage();
            const errors = [];
            a.setDefaultTimeout(12000);
            a.on('pageerror', (error) => errors.push(error.message));
            await a.goto(origin + '/index.html');
            await a.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb');
            await a.evaluate(async () => {
                const data = window.data;
                const day = data.logicalDateKey();
                const item = { name: '跨页处方动作', prescriptionActionId: 'cross-rx', status: 'continued', category: 'main',
                    spec: { mode: 'hold', sets: 1, reps: 0, work: 10, actionRest: 0, repRest: 0, isAlt: false } };
                data.db.health.rehabWeekly = [{ id: 'cross-v1', weekStart: day, updatedAt: Date.now(), actions: [item] }];
                await data.saveAndBackup();
                window.__hookPlanResult = JSON.stringify({ date: day, type: 'rehab', items: [item] });
            });
            const b = await context.newPage();
            await b.goto(origin + '/index.html');
            await b.waitForFunction(() => window.data?._readyState === 'ready' && window.data.db.health.rehabWeekly[0]?.id === 'cross-v1');
            await a.bringToFront();
            await a.evaluate(() => window.data.openPlanTodayAiSheet());
            await a.waitForFunction(() => window.dataPlanAi && window.ai?.runStream);
            await a.evaluate(() => {
                window.__calls = [];
                window.__notices = [];
                const show = window.toast.show.bind(window.toast);
                window.toast.show = (msg, ...rest) => { window.__notices.push(msg); return show(msg, ...rest); };
                window.__hook = () => {
                    window.ai.resolveTaskConfig = () => ({ enabled: true, provider: 'openai', model: 'gpt-offline-cross' });
                    window.ai.runStream = async (task, messages) => {
                        window.__calls.push({ task, messages: structuredClone(messages) });
                        if (window.__hookMode === 'failure') throw new Error('验收服务 429');
                        if (window.__hookMode === 'empty') return { text: ' ' };
                        return { text: task === 'plan.today' ? window.__hookPlanResult : '当前状态已核对。' };
                    };
                };
                window.__hook();
            });
            const planPrompt = a.locator('#planAiPrompt');
            const prompt = '按当前处方安排今天';
            await planPrompt.fill(prompt);
            const submit = a.locator('#planAiSubmitBtn');
            const status = a.locator('#planAiStatus');
            const preview = a.locator('[data-plan-ai-confirm-save]');
            for (const [mode, expected] of [['empty', 'AI 返回为空'], ['failure', '验收服务 429']]) {
                await a.evaluate((mode) => { window.__hookMode = mode; }, mode);
                await submit.tap();
                await status.filter({ hasText: expected }).waitFor();
                assert.equal(await planPrompt.inputValue(), prompt);
                assert.equal(await preview.count(), 0);
            }
            assert.equal(await a.evaluate(() => window.__calls.length), 2, 'no hidden retries on empty or transport failure');
            await a.evaluate(() => { window.__hookMode = ''; });
            await submit.tap();
            await preview.waitFor();
            const before = await a.evaluate(() => JSON.stringify(window.data.db.dailyPlans));
            await b.evaluate(async () => {
                const data = window.data;
                const previous = data.db.health.rehabWeekly[0];
                data.db.health.rehabWeekly.push({ ...previous, id: 'cross-v2', updatedAt: Date.now(),
                    actions: [{ ...previous.actions[0], status: 'stopped' }] });
                await data.saveAndBackup();
            });
            await a.bringToFront();
            await preview.tap();
            await a.locator('[data-plan-ai-preview-error]').filter({ hasText: '处方已在此页或其他页面更新' }).waitFor();
            assert.equal(await a.evaluate(() => JSON.stringify(window.data.db.dailyPlans)), before);
            await a.locator('.md-modal[data-rl-modal="1"]').getByRole('button', { name: '取消', exact: true }).tap();
            await preview.waitFor({ state: 'detached' });
            await submit.tap();
            await status.filter({ hasText: '处方已在此页或其他页面更新' }).waitFor();
            assert.equal(await a.evaluate(() => window.__calls.length), 3);
            assert.equal(await planPrompt.inputValue(), prompt);
            await a.locator('#planAiSheet .icon-btn[onclick*="closePlanAiSheet"]').tap();
            if (index) await a.setViewportSize({ width: 1180, height: 820 });
            await a.evaluate(() => window.ui.tab('ai-coach', document.querySelector(".nav-item[onclick*='ai-coach']")));
            await a.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'ai-coach' && window.data?.buildAdviceMessages);
            await a.evaluate(() => window.__hook());
            const composer = a.locator('#advicePrompt');
            const send = a.locator('#adviceSendBtn');
            const question = '按当前康复处方，跨页处方动作还能做吗？';
            await composer.fill(question);
            await send.tap();
            await a.waitForFunction(() => window.__notices.some((message) => String(message).includes('处方已在此页或其他页面更新')));
            assert.equal(await composer.inputValue(), question);
            assert.equal(await a.evaluate(() => window.__calls.length), 3, 'stale Coach never contacts the model');
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
            await context.close();
        }
    } finally { await browser.close(); }
});

test('Sol AI dose preview: touch only fills missing Rx fields, preserves values on save/reload, and rejects newer Rx', { timeout: 95000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            const outside = [];
            const context = await newSolContext(browser, outside, { viewport, isMobile: true, hasTouch: true });
            const page = await context.newPage();
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            page.setDefaultTimeout(12000);
            const start = async () => {
                await page.goto(origin + '/index.html');
                await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb');
                await page.evaluate(() => window.data.openPlanTodayAiSheet());
                await page.waitForFunction(() => window.dataPlanAi && window.data?.confirmPlanAiPlans);
                await page.evaluate(() => window.data.closePlanAiSheet());
            };
            const showPreview = () => page.evaluate(() => {
                const data = window.data;
                const items = data.db.health.rehabWeekly.at(-1).actions.slice(0, 2).map(({ name, prescriptionActionId }) => ({
                    name, prescriptionActionId, category: 'main'
                }));
                items.push({ name: '本次自选活动', category: 'main', userOverride: true, spec: { mode: 'reps', sets: 1, reps: 8, work: 3 } });
                data.previewPlanAiPlans([{ date: data.logicalDateKey(), type: 'rehab', items }]);
            });
            const save = page.locator('[data-plan-ai-confirm-save]');
            const issue = page.locator('[data-plan-ai-preview-error]:not([hidden])');
            const row = (name) => page.locator(`.plan-ai-preview-item[data-original-name="${name}"]`);
            const field = (item, name) => item.locator(`[data-preview-${name}]`);
            const strength = async (item) => await Promise.all(['weight', 'weight-unit', 'target-rpe'].map((name) => field(item, name).inputValue()));
            const fillStrength = async (item, weight, unit, rpe) => {
                await field(item, 'weight').fill(weight);
                await field(item, 'weight-unit').selectOption(unit);
                await field(item, 'target-rpe').fill(rpe);
            };
            const persisted = () => page.evaluate(async () => (await window.storageIdb.get(window.data.DB_KEY)).dailyPlans);
            const fixed = row('处方固定强度');
            const open = row('处方未指定强度');
            const picked = row('处方候选动作');
            const custom = row('本次自选活动');
            await start();
            await page.evaluate(async () => {
                const data = window.data;
                data.db.health.rehabWeekly = [{
                    id: 'dose-preview-r1', weekStart: data.logicalDateKey(), updatedAt: Date.now(), actions: [
                        { name: '处方固定强度', prescriptionActionId: 'rx-fixed', status: 'continued', spec: {
                            mode: 'alt-hold', sets: 2, actionRest: 0, weight: 4.25, weightUnit: 'lb', targetRpe: 6.5
                        } },
                        { name: '处方未指定强度', prescriptionActionId: 'rx-open', status: 'continued', spec: { mode: 'hold', sets: 1 } },
                        // Imported status is not auto-added, so this row exercises explicit selection.
                        { name: '处方候选动作', prescriptionActionId: 'rx-picked', status: 'pending-review', spec: { mode: 'reps', sets: 1, reps: 5, work: 0 } }
                    ]
                }];
                await data.saveAndBackup();
            });
            await showPreview();
            await fillStrength(open, '5', 'kg', '4.5');
            await fillStrength(custom, '7.5', 'band', '5');
            const add = page.getByRole('button', { name: '添加动作', exact: true });
            await add.tap();
            const newRow = row('新训练动作');
            await field(newRow, 'name').fill('处方候选动作');
            await newRow.getByRole('button', { name: /处方候选动作/ }).first().tap();
            await picked.waitFor();
            assert.equal(await picked.evaluate((el) => el === document.activeElement), true, 'keep focus on the selected row without reopening the text keyboard');
            assert.equal(await field(picked, 'work').inputValue(), '0', 'known zero must stay zero in the preview');
            assert.equal(await field(picked, 'weight-unit').inputValue(), '', 'complete prescriptions are not supplemented');
            assert.equal(await field(picked, 'weight-unit').isDisabled(), true);

            for (const key of ['sets', 'rest', 'weight', 'weight-unit', 'target-rpe']) assert.equal(await field(fixed, key).isEditable(), false);
            await fixed.locator('[data-preview-rx-dose-note]').filter({ hasText: '只能补填' }).waitFor();
            assert.deepEqual(await strength(fixed), ['4.25', 'lb', '6.5']);
            assert.equal(await field(fixed, 'work').isEditable(), true);
            assert.equal(await field(open, 'weight').isEditable(), true);
            await save.tap();
            await issue.filter({ hasText: '待补充剂量' }).waitFor();
            assert.deepEqual(await persisted(), []);
            assert.deepEqual(await strength(fixed), ['4.25', 'lb', '6.5']);
            assert.deepEqual(await strength(open), ['5', 'kg', '4.5'], 'missing-duration validation must not lose local unlocked edits');
            assert.deepEqual(await strength(custom), ['7.5', 'band', '5']);

            if (viewport.width > 800) await page.setViewportSize({ width: 1180, height: 820 });
            await field(fixed, 'work').fill('25');
            await field(open, 'work').fill('15');
            const readCollected = await page.evaluate(() => window.data.collectPlanAiPreviewPlans()[0].items.find((item) => item.name === '处方固定强度').confirmedPrescriptionDose.spec);
            assert.deepEqual([readCollected.sets, readCollected.work, readCollected.actionRest, readCollected.weight, readCollected.weightUnit, readCollected.targetRpe], [2, 25, 0, 4.25, 'lb', 6.5]);
            // Readonly is for usability; after direct DOM edits the policy must still use the prescription.
            await fixed.evaluate((row) => {
                for (const [field, value] of [['weight', '8'], ['weight-unit', 'kg'], ['target-rpe', '9']]) {
                    row.querySelector(`[data-preview-${field}]`).value = value;
                }
            });
            assert.deepEqual(await strength(fixed), ['8', 'kg', '9']);
            await page.evaluate(() => {
                const data = window.data;
                const realSave = data.saveDailyPlan;
                window.__dosePlanWrites = 0;
                data.saveDailyPlan = function (...args) { window.__dosePlanWrites++; return realSave.apply(this, args); };
            });
            const risk = page.locator('[data-plan-ai-confirm-all]');
            if (await risk.count()) await risk.check();
            await save.tap();
            await save.waitFor({ state: 'detached' });
            await page.evaluate(() => window.data.flush());
            assert.equal(await page.evaluate(() => window.__dosePlanWrites), 1);
            const doseFacts = (plans) => Object.fromEntries(plans[0].items.map(({ name, prescriptionActionId, spec }) => [
                name, [prescriptionActionId, spec.work, spec.weight, spec.weightUnit, spec.targetRpe]
            ]));
            const saved = await persisted();
            const expected = {
                '处方固定强度': ['rx-fixed', 25, 4.25, 'lb', 6.5],
                '处方未指定强度': ['rx-open', 15, 5, 'kg', 4.5],
                '处方候选动作': ['rx-picked', 0, undefined, undefined, undefined],
                '本次自选活动': ['', 3, 7.5, 'band', 5]
            };
            assert.deepEqual(doseFacts(saved), expected);
            await start();
            assert.deepEqual(doseFacts(await page.evaluate(() => window.data.getTodayDailyPlans())), expected);

            await showPreview();
            const revision = await page.evaluate(() => window.data._planAiPreviewRxRevision);
            const other = await context.newPage();
            await other.goto(origin + '/index.html');
            await other.waitForFunction(() => window.data?._readyState === 'ready' && window.data.db.health.rehabWeekly[0]?.id === 'dose-preview-r1');
            await other.evaluate(async () => {
                const data = window.data;
                const v1 = data.db.health.rehabWeekly[0];
                data.db.health.rehabWeekly.push({ ...v1, id: 'dose-preview-r2', updatedAt: Date.now(),
                    actions: v1.actions.map((item) => item.prescriptionActionId === 'rx-fixed'
                        ? { ...item, spec: { ...item.spec, weight: 3, weightUnit: 'kg', targetRpe: 5 } } : item) });
                await data.saveAndBackup();
            });
            await page.bringToFront();
            // Model a local domain refresh while the old preview remains open.
            await page.evaluate(async () => {
                const data = window.data;
                data.db.health.rehabWeekly = (await window.storageIdb.get(data.DB_KEY)).health.rehabWeekly;
            });
            await add.tap();
            await field(newRow, 'name').fill('处方候选动作');
            await newRow.getByRole('button', { name: /处方候选动作/ }).first().tap();
            await picked.getByRole('button', { name: '删除动作' }).tap();
            assert.deepEqual(await strength(fixed), ['3', 'kg', '5']);
            assert.equal(await page.evaluate(() => window.data._planAiPreviewRxRevision), revision);
            await save.tap();
            await issue.filter({ hasText: '处方已在此页或其他页面更新' }).waitFor();
            assert.deepEqual(doseFacts(await persisted()), expected);
            await start();
            await showPreview();
            assert.deepEqual(await strength(fixed), ['3', 'kg', '5']);
            assert.equal(await field(fixed, 'weight').isEditable(), false);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
            await context.close();
        }
    } finally { await browser.close(); }
});

test('Sol Coach in-flight: a stop in another tab preserves new Rx and prevents stale continuation or routine saving', { timeout: 95000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            const external = [];
            const context = await newSolContext(browser, external, { viewport, isMobile: true, hasTouch: true });
            const a = await context.newPage();
            const errors = [];
            a.on('pageerror', (error) => errors.push(error.message));
            await a.goto(origin + '/index.html');
            await a.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb' && window.rehabV7);
            await a.evaluate(() => window.ui.tab('ai-coach', document.querySelector(".nav-item[onclick*='ai-coach']")));
            await a.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'ai-coach' && window.data?.buildAdviceMessages);
            await a.evaluate(() => window.loadAppScript('storage/idb-advice-collections'));
            await a.evaluate(async () => {
                const day = window.data.logicalDateKey();
                window.data.db.health.rehabWeekly = [{ id: 'coach-r1', weekStart: day, updatedAt: Date.now(),
                    actions: [{ name: '并发处方动作', prescriptionActionId: 'coach-race', status: 'continued',
                        spec: { mode: 'hold', sets: 1, reps: 0, work: 10, actionRest: 0, repRest: 0 } }] }];
                await window.data.saveAndBackup();
                window.__coachRequests = 0;
                window.ai.resolveTaskConfig = () => ({ enabled: true, provider: 'openai', model: 'gpt-offline-race' });
                window.ai.runStream = async (_task, _messages, _budget, onToken) => {
                    window.__coachRequests++;
                    const head = '教练已回复的部分。';
                    onToken(head, head);
                    await new Promise((resolve) => { window.__finishCoach = resolve; });
                    const fence = String.fromCharCode(96).repeat(3);
                    return { text: head + '\n' + fence + 'routine\n' + JSON.stringify({
                        name: '旧处方方案', actions: [{ name: '并发处方动作', work: 10 }]
                    }) + '\n' + fence, meta: { finishReason: 'length' } };
                };
                window.ai.run = async () => { window.__coachRequests++; return { text: '不该发出的续写' }; };
            });
            const b = await context.newPage();
            b.on('pageerror', (error) => errors.push(error.message));
            await b.goto(origin + '/index.html');
            await b.waitForFunction(() => window.data?._storageMode === 'idb' && window.data.db.health.rehabWeekly[0]?.id === 'coach-r1');
            await a.bringToFront();
            if (viewport.width > 800) await a.setViewportSize({ width: 1180, height: 820 });
            await a.locator('#advicePrompt').fill('请根据当前处方安排并发处方动作');
            await a.locator('#adviceSendBtn').tap();
            await a.waitForFunction(() => typeof window.__finishCoach === 'function');
            await a.evaluate(() => window.data.flush());
            await b.evaluate(async () => {
                const data = window.data;
                const previous = data.db.health.rehabWeekly[0];
                data.db.health.rehabWeekly.push({ ...previous, id: 'coach-r2', updatedAt: Date.now(),
                    actions: [{ ...previous.actions[0], status: 'stopped' }] });
                await data.saveAndBackup();
            });
            await a.evaluate(() => window.__finishCoach());
            await a.waitForFunction(() => !window.data._adviceSending);
            await a.evaluate(() => window.data.flush());
            const result = await b.evaluate(async () => {
                await window.loadAppScript('storage/idb-advice-collections');
                const saved = await window.storageIdb.get(window.data.DB_KEY);
                const chat = await window.adviceCollections.getAll();
                return {
                    rx: saved.health.rehabWeekly.at(-1).actions[0].status,
                    question: chat.find((row) => String(row.content).includes('请根据当前处方安排'))?.content,
                    reply: chat.find((row) => String(row.content).includes('教练已回复的部分'))?.content,
                    stale: chat.find((row) => String(row.content).includes('教练已回复的部分'))?.prescriptionStale
                };
            });
            assert.equal(result.rx, 'stopped', 'finishing Coach must not replay the old core snapshot');
            assert.match(result.question, /并发处方动作/);
            assert.match(result.reply, /教练已回复的部分/);
            assert.equal(result.stale, true);
            assert.equal(await a.evaluate(() => window.__coachRequests), 1);
            await a.getByText(/该回复基于旧处方/).waitFor({ timeout: 5000 });
            assert.equal(await a.getByRole('button', { name: /保存到方案库/ }).count(), 0);
            assert.deepEqual(await a.evaluate(async () => {
                const data = window.data;
                const reply = data.db.health.aiAdviceChat.find((row) => row.prescriptionStale);
                const saved = data.saveAdviceRoutine(reply.id);
                await data.retryAdviceFrom(0, reply.id);
                return { saved, requests: window.__coachRequests, recycled: data.adviceConversationContext().some(
                    (message) => message.content.includes('旧处方方案')) };
            }), { saved: false, requests: 1, recycled: false });
            assert.deepEqual(errors, []);
            assert.deepEqual(external, []);
            await context.close();
        }
    } finally { await browser.close(); }
});

test('Sol dose editor: phone and tablet preserve the plan task and prescription link', { timeout: 50000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            const outside = [];
            const context = await newSolContext(browser, outside, { viewport, isMobile: true, hasTouch: true });
            const page = await openWorkout(context);
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await page.evaluate(async () => {
                const data = window.data;
                const day = data.logicalDateKey();
                const spec = { mode: 'hold', sets: 2, reps: 1, work: 30, actionRest: 0, repRest: 0 };
                const rx = { name: '合成处方动作', prescriptionActionId: 'edit-rx', status: 'active', spec };
                data.db.health.rehabWeekly = [{ weekStart: day, id: 'edit-week', updatedAt: 8, actions: [rx] }];
                const live = window.planPolicy.buildPlanPolicyContext({ db: data.db, targetDate: day }).allPrescriptionActions
                    .find((entry) => entry.prescriptionActionId === 'edit-rx');
                data.db.dailyPlans = [{ id: 'edit-plan', date: day, type: 'rehab', items: [
                    { id: 'edit-task', name: rx.name, prescriptionActionId: 'edit-rx', status: 'todo', spec,
                        prescriptionDose: window.planPolicy.prescriptionDoseSnapshot(live), policy: { source: 'prescription' } }
                ] }];
                await data.saveAndBackup();
                if (!(await data.runPlanTask('edit-plan', 'edit-task', { continuous: true }))) {
                    throw new Error('synthetic workout did not start');
                }
            });
            const get = () => page.evaluate(() => {
                const session = window.trainingRuntime.getSession();
                const action = window.workout._workoutActionsSnapshot[0];
                return { id: session.runId, revision: session.planRevision, task: action.taskId,
                    rx: action.prescriptionActionId, source: action.sourceRef, paused: window.workout.isPaused };
            });
            const orientations = viewport.width > 800 ? [viewport, { width: 1180, height: 820 }] : [viewport];
            for (const layout of orientations) {
                await page.setViewportSize(layout);
                const before = await get();
                assert.equal(before.task, 'edit-task');
                assert.equal(before.rx, 'edit-rx');
                await page.locator('[data-testid="training-runtime-edit-remaining"]').tap();
                const editor = page.locator('[data-testid="training-dose-editor"]');
                await editor.waitFor();
                await page.locator('[data-testid="training-editor-save"]').tap();
                await editor.waitFor({ state: 'hidden' });
                assert.deepEqual(await get(), { ...before, revision: before.revision + 1, paused: true });
            }
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
            await context.close();
        }
    } finally { await browser.close(); }
});
