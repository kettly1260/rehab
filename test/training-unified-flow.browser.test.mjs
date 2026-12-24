// @ts-nocheck
import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(root, '../../..');

async function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            server.close(() => resolve(addr.port));
        });
    });
}

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2'
};

async function startServer() {
    const port = await freePort();
    const server = createServer(async (req, res) => {
        try {
            const cleanUrl = (req.url || '/').split('?')[0];
            const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
            const fullPath = path.resolve(root, rel);
            if (!fullPath.startsWith(root) || !existsSync(fullPath)) {
                res.statusCode = 404;
                res.end('Not Found');
                return;
            }
            const info = await stat(fullPath);
            if (info.isDirectory()) {
                res.statusCode = 404;
                res.end('Not Found');
                return;
            }
            const ext = path.extname(fullPath).toLowerCase();
            res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
            createReadStream(fullPath).pipe(res);
        } catch {
            res.statusCode = 500;
            res.end('Error');
        }
    });
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
    return { server, base: `http://127.0.0.1:${port}` };
}

function loadPlaywright() {
    const candidates = [
        path.join(root, 'node_modules', 'playwright', 'package.json'),
        path.join(repoRoot, 'node_modules', 'playwright', 'package.json')
    ];
    for (const pkg of candidates) {
        if (existsSync(pkg)) return createRequire(pkg)('playwright');
    }
    return createRequire(path.join(root, 'package.json'))('playwright');
}

const todayPlanFixture = {
    id: 'plan-p06',
    type: 'rehab',
    title: '今日康复',
    deleted: false,
    items: [
        {
            id: 't-a', name: '计划手动动作', category: 'main', status: 'todo',
            spec: { sets: 1, reps: 1, work: 0, repRest: 0, actionRest: 0, groupRest: 90, mode: 'reps' }
        },
        {
            id: 't-b', name: '计划计时动作', category: 'main', status: 'todo',
            spec: { sets: 1, reps: 1, work: 1, repRest: 0, actionRest: 0, groupRest: 0, mode: 'hold' }
        }
    ]
};

async function openTouchContext(browser, base, viewport) {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    // Synthetic fixtures must never talk to external services.
    await context.route('**/*', (route) => new URL(route.request().url()).origin === base
        ? route.continue()
        : route.fulfill({ status: 204 }));
    return context;
}

test('Tide Workout: catalog solo and start-here plan keep exact canonical scope', { timeout: 35000 }, async () => {
    const http = await startServer();
    const { browser } = await launchAuditBrowser(loadPlaywright().chromium);
    const errors = [];
    try {
        for (const scenario of ['solo', 'start-here']) {
            const context = await openTouchContext(browser, http.base, { width: 390, height: 844 });
            try {
                const page = await context.newPage();
                page.on('pageerror', e => errors.push(String(e)));
                await page.goto(http.base + '/index.html#/workout');
                await page.waitForFunction(() => window.data?._readyState === 'ready' &&
                    document.querySelector('#workout.active.tide-workout') && window.trainingRuntime && window.trainingCatalogPure);
                await page.evaluate(async () => {
                    const d = window.data;
                    const day = d.logicalDateKey();
                    const spec = { mode: 'hold', sets: 1, reps: 1, work: 28, repRest: 0, actionRest: 0, groupRest: 0 };
                    const tasks = ['a','b','c'].map(id => ({ id, name: '动作 ' + id, category: 'main', status: 'todo', spec: { ...spec } }));
                    d.db.actions = tasks.map(item => ({ ...spec, id: item.id, name: item.name, libOnly: true, updatedAt: 100 }));
                    d.db.dailyPlans = [{ id: 'plan-launch', title: '三项训练', type: 'rehab', date: day, items: tasks, updatedAt: Date.now() }];
                    await d.saveAndBackup();
                });
                const freeBefore = await readFreeItems(page);
                if (scenario === 'solo') {
                    await page.locator('button.tw-library-row', { hasText: '动作 b' }).tap();
                    await page.getByRole('button', { name: '单独开练此项' }).tap();
                } else {
                    await page.locator('#workout [data-tw="plans"]').tap();
                    await page.getByRole('button', { name: '三项训练' }).tap();
                    await page.locator('#workout [data-tw-task="b"]').tap();
                    await page.getByRole('button', { name: '从这项开练' }).tap();
                }
                await page.waitForFunction(() => window.workout?.isPlaying && window.trainingRuntime?.getSession());
                const active = await page.evaluate(() => {
                    const s = window.trainingRuntime.getSession();
                    return {
                        names: s.draftSnapshot.items.map(item => item.name),
                        current: s.phases[s.cursor].itemName,
                        completed: s.completedPhaseIds.size,
                        statuses: window.data.db.dailyPlans[0]?.items.map(item => item.status) || [],
                        count: window.data.db.history.length
                    };
                });
                if (scenario === 'solo') {
                    assert.deepEqual(active.names, ['动作 b']);
                    assert.equal(active.current, '动作 b');
                    const guard = await page.evaluate(async () => {
                        const s = window.trainingRuntime.getSession();
                        const capture = window.trainingRuntime.capturePlanReplacement;
                        let captures = 0;
                        window.trainingRuntime.capturePlanReplacement = () => { captures++; return capture(); };
                        try {
                            const outcome = await window.data.runPlanTask('plan-launch','b', {
                                continuous: true, startHere: true, expectedPlanDate: window.data.logicalDateKey()
                            });
                            return { refused: outcome === false, same: s === window.trainingRuntime.getSession(), captures };
                        } finally {
                            window.trainingRuntime.capturePlanReplacement = capture;
                        }
                    });
                    assert.deepEqual(guard, { refused: true, same: true, captures: 0 });
                } else {
                    assert.deepEqual(active.names, ['计划·动作 a', '计划·动作 b', '计划·动作 c']);
                    assert.equal(active.current, '计划·动作 b');
                    assert.deepEqual(active.statuses, ['todo', 'in-progress', 'in-progress']);
                }
                assert.equal(active.completed, 0);
                assert.equal(active.count, 0);
                assert.equal(await readFreeItems(page), freeBefore);
            } finally {
                await context.close();
            }
        }
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        http.server.close();
    }
});

function readFreeItems(page) {
    return page.evaluate(() => JSON.stringify(window.data.db.workoutDrafts.find((draft) => draft.id === 'draft-free')?.items));
}

async function openAdvancedTodayDrawer(page) {
    await page.locator('#today.active .tide-today-more').filter({ hasText: /查看全部/ }).tap();
    const native = page.locator('#tideTodayTaskRoom');
    await native.locator('.ttr-option').filter({ hasText: '管理计划' }).tap();
    await page.getByRole('dialog', { name: '切换今日计划' }).getByRole('button', { name: '任务管理：编辑与批量', exact: true }).tap();
    await page.locator('#planTaskDrawer').waitFor({ state: 'visible' });
}

async function completeContinuousFromTodayDrawer(page) {
    const drawer = page.locator('#planTaskDrawer');
    const start = drawer.locator('[data-plan-start-continuous="plan-p06"]');
    const progress = page.getByTestId('training-runtime-phase');
    const confirm = page.getByTestId('training-runtime-confirm-step');
    await start.waitFor({ state: 'visible' });
    const preLaunch = await page.evaluate(() => ({ length: history.length, index: history.state.navIndex }));
    await start.tap();
    await drawer.waitFor({ state: 'detached' });
    await page.waitForFunction(() => window.workout?.isPlaying && window.data.activeRun?.planId === 'plan-p06');
    await confirm.waitFor({ state: 'visible', timeout: 5_000 });
    const { id, ...navigation } = await page.evaluate(() => ({
        hash: location.hash,
        active: document.querySelector('.page.active')?.id,
        length: history.length,
        index: history.state.navIndex,
        layer: [history.state.type, history.state.id],
        id: window.trainingRuntime.getSession()?.runId
    }));
    assert.deepEqual(navigation, {
        hash: '#/workout', active: 'workout', length: preLaunch.length, index: preLaunch.index, layer: ['tab', 'workout']
    }, 'The drawer history slot becomes the active Workout, not a second browser history entry');
    assert.ok(id);

    const play = page.locator('#workout #playBtn');
    await play.tap();
    await page.waitForFunction(() => window.workout?.isPaused);
    assert.match(await progress.textContent(), /已暂停/);
    await play.tap();
    await page.waitForFunction(() => !window.workout?.isPaused);
    assert.equal(await page.locator('#workout.active').isVisible(), true, 'Pause/resume redraw must retain the Workout page');
    assert.equal(new URL(page.url()).hash, '#/workout');
    assert.equal(await page.evaluate(() => window.trainingRuntime.getSession()?.runId), id);

    await confirm.tap();
    await page.getByTestId('training-runtime-rest-end').tap({ timeout: 5_000 });
    await page.waitForFunction((runId) => !window.workout?.isPlaying
        && window.data.db.history.some((row) => row.finalizeId === runId && row.planId === 'plan-p06'), id);
    const settled = await page.evaluate((runId) => ({
        tasks: window.data.db.dailyPlans.find((plan) => plan.id === 'plan-p06').items.map((task) => [task.status, task.doneSets]),
        records: window.data.db.history.filter((row) => row.planId === 'plan-p06').map((row) => [row.finalizeId === runId, row.manualStop])
    }), id);
    assert.deepEqual(settled, { tasks: [['done', 1], ['done', 1]], records: [[true, false]] },
        'One actual completion settles both tasks exactly once');
    const fbSkip = page.getByTestId('tide-workout-plan-feedback').getByRole('button', { name: '跳过', exact: true });
    await fbSkip.first().tap({ timeout: 5_000 });
    try {
        await page.waitForFunction(() => history.state?.rehabNav === true && history.state.navIndex === 1 && location.hash === '#/workout' && window.navStack.top()?.id === 'workout' && !window.navStack._suppress, null, { timeout: 10000 });
    } catch (failure) {
        const snap = await page.evaluate(() => ({ hash: location.hash, history: history.state, stack: window.navStack.stack.map(f => [f.type, f.id]), suppress: window.navStack._suppress, dialogs: [...document.querySelectorAll('dialog[open]')].map(d => d.id), legacy: [...document.querySelectorAll('.md-modal:not(.hidden)')].map(d=>d.id) }));
        throw new Error('Post-feedback route did not settle: ' + JSON.stringify(snap), {cause:failure});
    }
    await page.evaluate(() => history.back());
    await page.waitForFunction(() => location.hash === '#/today' && document.querySelector('#today.active')
        && history.state?.navIndex === 0 && window.navStack.top()?.id === 'today');
    assert.equal(await drawer.count(), 0, 'Back should return directly to Today without reopening the drawer');
}

test('P06 multi-source convergence: Weekly Prescription V04, Routine V04, Today continuous + note rest preservation, and AI safety gate', async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    const consoleErrors = [];
    const pageErrors = [];

    try {
        const context = await openTouchContext(browser, http.base, { width: 390, height: 844 });
        const page = await context.newPage();
        page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
        page.on('pageerror', (e) => pageErrors.push(String(e)));

        await page.goto(`${http.base}/index.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab));

        // Seed weekly rehab prescription (1 complete, 1 partial dose, 1 cautious/watch), 1 routine, and 1 Today plan
        const todayKey = await page.evaluate((fixture) => {
            const now = Date.now();
            const tk = window.data.logicalDateKey();
            window.data.db.health.rehabWeekly = [{
                id: 'wk-p06',
                weekStart: '2026-12-07',
                deleted: false,
                updatedAt: now,
                actions: [
                    { actionId: 'rx-comp', prescriptionActionId: 'rx-comp', name: '处方完整手动', dosage: '1组x1次', status: 'continued', spec: { sets: 1, reps: 1, actionRest: 0, repRest: 0 }, updatedAt: now },
                    { actionId: 'rx-part', prescriptionActionId: 'rx-part', name: '处方缺量动作', dosage: '1组', status: 'new', updatedAt: now },
                    { actionId: 'rx-risk', prescriptionActionId: 'rx-risk', name: '慎用风险动作', dosage: '1组x1次', status: 'watch', painLevel: 5, coachNote: '仅无痛时执行', spec: { sets: 1, reps: 1 }, updatedAt: now }
                ]
            }];
            window.data.db.routines = [{
                id: 'rt-p06',
                name: '个人拉伸方案',
                actions: [{ id: 'rta-1', name: '晚间拉伸A', category: 'stretch', sets: 1, reps: 1, work: 1, repRest: 0, actionRest: 0, groupRest: 0 }],
                deleted: false,
                updatedAt: now
            }];
            window.data.db.dailyPlans = [{ ...fixture, date: tk, updatedAt: now }];
            window.data.save();
            return tk;
        }, todayPlanFixture);

        // B1: Records -> Training subview -> Rehab weekly card -> V04 Import Preview.
        await page.waitForFunction(() => window.rehabV7?.diagnostics?.snapshot?.().features?.today?.mounted
            && document.documentElement.dataset.v7ActivePage === 'today' && !window.navStack?._suppress);
        await page.locator('.nav-item[data-v7-page="records"]').tap();
        await page.waitForFunction(() => window.rehabV7?.diagnostics?.snapshot?.().features?.records?.mounted
            && document.documentElement.dataset.v7ActivePage === 'records');
        await page.locator('#tr-tab-training').tap();
        await page.locator('[data-rc-training-lens="rehab"]').tap();
        await page.locator('[data-rc-action="rx-import-week"][data-rc-week="2026-12-07"][data-rc-week-id="wk-p06"]').tap();
        await page.waitForSelector('[data-testid="training-import-preview"]');

        const previewHtml = await page.locator('[data-testid="training-import-preview"]').textContent();
        assert.ok(previewHtml.includes('待补充剂量'), 'partial-dose prescription must be flagged without auto-fill');
        assert.ok(previewHtml.includes('含风险限制'), 'watch/cautious prescription must be flagged');
        await page.locator('[data-imp-commit]').click();
        await page.waitForSelector('#workout.active[data-v7-workout-source="free"]');
        await page.waitForSelector('.tw-draft-entry');

        // Verify original weekly prescription was NOT mutated/auto-filled and partial item cannot start workout
        await page.locator('#playBtn').click();
        await page.waitForTimeout(300);
        assert.equal(await page.evaluate(() => window.workout?.isPlaying), false, 'incomplete/unacknowledged imported items must block workout start');

        const rxPartUntouched = await page.evaluate(() => {
            const w = window.data.db.health.rehabWeekly[0];
            return { partSpec: w.actions[1].spec || null, count: w.actions.length };
        });
        assert.equal(rxPartUntouched.partSpec, null, 'B: weekly prescription original spec must remain null');

        // Fill partial-dose item via V03 & remove cautious item, then run and verify Journey B finishes
        const partCard = page.locator('.tw-draft-entry:has-text("处方缺量动作")');
        await partCard.locator('[data-wb-edit]').last().click();
        await page.waitForSelector('[data-testid="training-dose-editor"]');
        assert.equal(await page.locator('[data-dose-field="reps"]').first().inputValue(), '', 'partial missing reps must not be auto-filled');
        await page.locator('[data-dose-field="reps"]').first().fill('1');
        await page.locator('[data-testid="training-editor-save"]').click();
        await page.waitForFunction(() => !document.querySelector('[data-testid="training-task-shell"]'));
        await page.waitForSelector('.tw-draft-entry');

        await page.locator('#workout [data-tw="manage"]').tap();
        await page.getByRole('dialog', { name: '管理本次训练清单' }).getByRole('button', { name: /整理动作顺序与选择/ }).tap();
        await page.locator('.tw-draft-entry:has-text("慎用风险动作") [data-testid^="training-item-remove-"]').click();
        await page.locator('#workout [data-tw="manage"]').tap();
        await page.getByRole('dialog', { name: '管理本次训练清单' }).getByRole('button', { name: /完成清单整理/ }).tap();
        await page.locator('#playBtn').click();
        await page.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        await page.locator('[data-testid="training-runtime-confirm-step"]').click();
        await page.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        await page.locator('[data-testid="training-runtime-confirm-step"]').click();
        await page.waitForFunction(() => !window.workout?.isPlaying, null, { timeout: 5000 });
        await page.locator('#tide-workout-summary').getByRole('button', { name: '完成', exact: true }).tap();
        await page.locator('#tide-workout-summary').waitFor({ state: 'detached' });

        // Routine import via V04 preview (replace existing draft after accepting confirm)
        await page.evaluate(() => window.data.loadRoutine(0));
        await page.waitForSelector('[data-testid="training-import-preview"]');
        await page.locator('[data-imp-mode="replace"]').click();
        await page.locator('[data-imp-commit]').click();
        await page.getByRole('button', { name: /确认替换/ }).tap();
        await page.waitForSelector('.tw-draft-entry:has-text("晚间拉伸A")');

        // Today Plan: Note-only edit preserves 0/90 rest, and Continuous execution marks both tasks done without touching draft-free
        const freeBefore = await readFreeItems(page);
        assert.match(freeBefore, /晚间拉伸A/);
        await page.locator('.nav-item[onclick*="\'today\'"]').click();
        await page.waitForSelector('#today.active');
        await openAdvancedTodayDrawer(page);
        await page.locator('[data-menu-action="edit-task"], .plan-task-row button:has-text("编辑"), [data-plan-task-action="edit"]').first().click();
        await page.waitForSelector('#planEditReason');
        await page.locator('#planEditReason').fill('仅修改备注保留休息');
        await page.locator('[data-save-task-edit]').click();
        await page.waitForFunction(() => !document.getElementById('planEditReason'));

        const taskRestCheck = await page.evaluate(() => {
            const p = window.data.db.dailyPlans.find((d) => d.id === 'plan-p06');
            return { repRest: p.items[0].spec.repRest, groupRest: p.items[0].spec.groupRest, reason: p.items[0].aiReasoning };
        });
        assert.equal(taskRestCheck.repRest, 0);
        assert.equal(taskRestCheck.groupRest, 90);
        assert.equal(taskRestCheck.reason, '仅修改备注保留休息');

        // Start continuous execution of Today plan -> complete task A (manual) + task B (1s timer) -> verify writeback & draft-free intact
        await completeContinuousFromTodayDrawer(page);
        assert.equal(await page.evaluate(() => window.data.db.dailyPlans.find((d) => d.id === 'plan-p06').date), todayKey);
        assert.equal(await readFreeItems(page), freeBefore, 'Journey C daily plan must leave draft-free completely untouched');

        // S01-S14 AI Preview safety check: partial dose + userConfirmed:true from AI is never auto-confirmed or auto-filled
        await page.evaluate(async () => {
            if (window.loadAppScript) await window.loadAppScript('plan-ai');
            window.data.previewPlanAiPlans([{
                date: window.data.logicalDateKey(),
                type: 'rehab',
                items: [{
                    name: 'AI缺量动作',
                    dosage: '3组',
                    requiresUserConfirm: true,
                    userConfirmed: true,
                    partialSpec: { sets: 3 },
                    policy: { missingDose: true, riskConfirmRequired: true }
                }]
            }]);
        });
        await page.waitForSelector('[data-plan-ai-confirm-save]');
        await page.locator('[data-plan-ai-confirm-save]').click();
        const aiBlockedStillOpen = await page.locator('[data-plan-ai-confirm-save]').isVisible();
        assert.equal(aiBlockedStillOpen, true, 'AI preview with missingDose / unconfirmed risk must stay blocked from committing');
        await page.locator('.md-modal:not(.hidden) [data-modal-close], .md-modal-overlay:not(.hidden) [data-modal-close]').last().click();

        assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('; ')}`);
        assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('; ')}`);
        await context.close();
    } finally {
        await browser.close();
        http.server.close();
    }
});

for (const [width, height] of [[820, 1180], [1180, 820]]) {
    test('Today drawer supports close, Android Back, and continuous touch execution at ' + width + '×' + height, async () => {
        const http = await startServer();
        const { browser } = await launchAuditBrowser(loadPlaywright().chromium);
        try {
            const context = await openTouchContext(browser, http.base, { width, height });
            const page = await context.newPage();
            const errors = [];
            page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
            page.on('pageerror', (err) => errors.push(err.message));
            await page.goto(http.base + '/index.html#/today');
            await page.waitForFunction(() => window.data?._readyState === 'ready' && !!window.ui?.tab);
            await page.evaluate(async (fixture) => {
                await window.loadAppScript('training-dose-pure');
                const item = { itemId: 'free-original-p06', name: '原自由训练', sourceRef: { kind: 'manual' } };
                item.dose = window.trainingDosePure.normalizeDose({ mode: 'hold', sets: 1, reps: 1, work: 8 }).dose;
                window.data.db.workoutDrafts = [window.trainingDosePure.createWorkoutDraft({ items: [item] })];
                window.data.db.dailyPlans = [{ ...fixture, date: window.data.logicalDateKey(), updatedAt: Date.now() }];
                window.data.save();
            }, todayPlanFixture);
            const freeBefore = await readFreeItems(page);
            assert.match(freeBefore, /free-original-p06/);
            const open = page.locator('#today button:has-text("查看全部")').first();
            const nativeDrawer = page.locator('#tideTodayTaskRoom');
            const drawer = page.locator('#planTaskDrawer');
            const waitForDrawerClose = () => page.waitForFunction(() => !document.getElementById('tideTodayTaskRoom')
                && !document.getElementById('planTaskDrawer')
                && history.state?.navIndex === 0 && window.navStack.top()?.id === 'today' && !window.navStack._suppress);

            await open.tap();
            await nativeDrawer.getByRole('button', { name: '关闭', exact: true }).tap();
            await waitForDrawerClose();
            await open.tap();
            await nativeDrawer.waitFor({ state: 'visible' });
            await page.evaluate(() => history.back());
            await waitForDrawerClose();
            assert.equal(new URL(page.url()).hash, '#/today');

            if (width < height) {
                // A navigation that cannot open Workout must not start a session in the background.
                await page.locator('.nav-item[data-v7-page="workout"]').tap();
                await page.waitForFunction(() => document.querySelector('#workout.active') && window.trainingRuntime?.prepareAndAcquireSession);
                await page.locator('.nav-item[data-v7-page="today"]').tap();
                await open.waitFor({ state: 'visible' });
                for (const navResult of [false, undefined]) {
                    await page.evaluate((result) => {
                        const original = window.ui.tab;
                        window.ui.tab = function (id, ...params) {
                            if (id === 'workout') {
                                window.ui.tab = original;
                                return result;
                            }
                            return original.call(this, id, ...params);
                        };
                    }, navResult);
                    await openAdvancedTodayDrawer(page);
                    await drawer.locator('[data-plan-start-continuous]').tap();
                    await page.getByText('训练模块尚未就绪，请重试。', { exact: true }).first().waitFor();
                    await waitForDrawerClose();
                    const rejected = await page.evaluate(() => ({
                        active: document.querySelector('.page.active')?.id,
                        running: !!window.workout?.isPlaying || !!window.data.activeRun,
                        tasks: window.data.db.dailyPlans[0].items.map((task) => task.status),
                        history: window.data.db.history.length
                    }));
                    assert.deepEqual(rejected, { active: 'today', running: false, tasks: ['todo', 'todo'], history: 0 });
                    assert.equal(new URL(page.url()).hash, '#/today');
                    assert.equal(await readFreeItems(page), freeBefore);
                }
            }

            await openAdvancedTodayDrawer(page);
            await completeContinuousFromTodayDrawer(page);
            assert.equal(await readFreeItems(page), freeBefore);
            assert.deepEqual(errors, []);
            await context.close();
        } finally {
            await browser.close();
            http.server.close();
        }
    });
}
