// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:39558';
const beforeCutoff = new Date('2026-12-17T03:59:55+08:00');
const afterCutoff = new Date('2026-12-17T04:00:05+08:00');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

async function boot(browser) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
        timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
    await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        const file = path.resolve(root, '.' + url.pathname);
        if (url.origin !== origin || path.relative(root, file).startsWith('..')) return route.abort();
        try { await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
        catch { await route.fulfill({ status: 404 }); }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(beforeCutoff);
    await page.goto(origin + '/index.html#/workout');
    await page.waitForFunction(() => window.data?._storageMode === 'idb' && window.data.runPlanTask
        && window.rehabV7?.lifecycle.activeId === 'workout' && window.trainingRuntime && window.workoutTabLock);
    return { page, context };
}

async function fixture(page) {
    return page.evaluate(async () => {
        const d = window.data;
        const date = d.logicalDateKey();
        const spec = { mode: 'hold', sets: 1, reps: 1, work: 30, repRest: 0, actionRest: 0 };
        d.createDailyPlan({ id: 'date-guard-plan', date, title: '合成日期测试', items: [
            { id: 'one', name: '合成日期动作甲', spec },
            { id: 'two', name: '合成日期动作乙', spec }
        ] }, { save: false });
        await d.saveAndBackup();
        return date;
    });
}

const status = (page) => page.evaluate(() => {
    const d = window.data, w = window.workout, lock = window.workoutTabLock;
    const plan = d.findTask('date-guard-plan', 'one').plan;
    return {
        plan,
        actions: d.db.actions, history: d.db.history, lastModified: d.db.lastModified,
        selected: d.selectedPlanId, active: d.activeRun ?? null, context: w.planContext ?? null,
        activeSession: window.trainingRuntime.getSession()?.runId ?? null, playing: w.isPlaying,
        owner: lock.hasOwnership(), heldRun: lock.getState().lock?.runId ?? null
    };
});

async function delayRealLease(page) {
    await page.evaluate(() => {
        const lock = window.workoutTabLock;
        const original = lock.acquire;
        window.__dateProbe = {};
        lock.acquire = async (...args) => {
            const result = await original(...args);
            lock.acquire = original;
            if (result.ok) await new Promise(resolve => { window.__dateProbe.resume = resolve; });
            return result;
        };
        const run = window.__realRunPlanTask || window.data.runPlanTask;
        window.__realRunPlanTask = run;
        window.data.runPlanTask = function (...args) {
            const pending = window.__realRunPlanTask.apply(this, args);
            window.__dateProbe.attempt = pending;
            return pending;
        };
    });
}

async function atCandidate(page) {
    await page.waitForFunction(() => Boolean(window.__dateProbe.resume));
    const candidate = await status(page);
    assert.equal(candidate.owner, true);
    assert.ok(candidate.heldRun);
    assert.equal(candidate.playing, false);
    assert.equal(candidate.activeSession, null);
}

test('Studio single-task and continuous launches guard logical-day rollover and latest persisted date after the real lease', { timeout: 60000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    const { page, context } = await boot(browser);
    try {
        const date = await fixture(page);
        assert.equal(date, '2026-12-16');
        const before = await status(page);
        await delayRealLease(page);
        await page.evaluate(date => {
            void window.data.handlePlanTaskTap('date-guard-plan', 'one', { expectedPlanDate: date });
        }, date);
        await atCandidate(page);
        await page.clock.setFixedTime(afterCutoff);
        assert.equal(await page.evaluate(() => window.data.logicalDateKey()), '2026-12-17');
        assert.equal(await page.evaluate(() => {
            window.__dateProbe.resume();
            return window.__dateProbe.attempt;
        }), false, 'a task selected before the cutover cannot publish after the logical day changes');
        assert.deepEqual(await status(page), before, 'cutover preserves plan, free queue, history and releases only the candidate');
        const invalid = await page.evaluate(async (date) => {
            const d = window.data, lock = window.workoutTabLock;
            const acquire = lock.acquire;
            let attempts = 0;
            lock.acquire = (...args) => { attempts++; return acquire(...args); };
            try {
                const task = await d.handlePlanTaskTap('date-guard-plan', 'one', { expectedPlanDate: date });
                const continuous = await d.runPlanTask('date-guard-plan', 'one', {
                    continuous: true, expectedPlanDate: d.logicalDateKey()
                });
                return { attempts, task, continuous };
            } finally { lock.acquire = acquire; }
        }, date);
        assert.deepEqual(invalid, { attempts: 0, task: false, continuous: false }, 'wrong logical day or stored plan date cannot request a lease');
        assert.deepEqual(await status(page), before);

        await page.clock.setFixedTime(beforeCutoff);
        await delayRealLease(page);
        await page.evaluate(date => {
            void window.data.runPlanTask('date-guard-plan', 'one', { continuous: true, expectedPlanDate: date });
        }, date);
        await atCandidate(page);
        await page.evaluate(async () => {
            const key = window.data.DB_KEY;
            const other = await window.storageIdb.get(key);
            other.dailyPlans.find(plan => plan.id === 'date-guard-plan').date = '2026-12-18';
            // Model an already committed other tab with a stale local view and shadow.
            await window.storageIdb.set(key, other);
        });
        assert.equal(await page.evaluate(() => {
            window.__dateProbe.resume();
            return window.__dateProbe.attempt;
        }), false, 'the persisted plan dates are authoritative even if the in-page date and shadow are unchanged');
        assert.deepEqual(await status(page), before);
        assert.equal(await page.evaluate(async () => (await window.storageIdb.get(window.data.DB_KEY))
            .dailyPlans.find(plan => plan.id === 'date-guard-plan').date), '2026-12-18', 'the losing attempt never overwrites the newer date');

        await page.evaluate(async () => {
            const d = window.data;
            Object.assign(d.findTask('date-guard-plan', 'one').task, { requiresUserConfirm: true, userConfirmed: false });
            await d.saveAndBackup();
        });
        const beforeConfirmation = await status(page);
        await delayRealLease(page);
        await page.evaluate(date => {
            void window.data.handlePlanTaskTap('date-guard-plan', 'one', { expectedPlanDate: date });
        }, date);
        await page.getByRole('button', { name: '确认并开始', exact: true }).tap();
        await atCandidate(page);
        await page.clock.setFixedTime(afterCutoff);
        assert.equal(await page.evaluate(() => {
            window.__dateProbe.resume();
            return window.__dateProbe.attempt;
        }), false, 'the real risk-confirmation modal must carry the expected date into the final check');
        assert.deepEqual(await status(page), beforeConfirmation, 'a rejected start does not persist consent');

        await page.clock.setFixedTime(beforeCutoff);
        await page.evaluate(async () => {
            const d = window.data;
            Object.assign(d.findTask('date-guard-plan', 'one').task, { requiresUserConfirm: false, userConfirmed: true });
            await d.saveAndBackup();
        });
        await delayRealLease(page);
        await page.evaluate(() => { void window.data.handlePlanTaskTap('date-guard-plan', 'one'); });
        await atCandidate(page);
        await page.clock.setFixedTime(afterCutoff);
        assert.equal(await page.evaluate(() => {
            window.__dateProbe.resume();
            return window.__dateProbe.attempt;
        }), true, 'the existing unscoped Today path keeps its previous contract');
        const started = await status(page);
        assert.equal(started.playing, true);
        assert.equal(started.active.taskId, 'one');
        assert.equal(started.plan.items[0].status, 'in-progress');
    } finally { await context.close(); await browser.close(); }
});
