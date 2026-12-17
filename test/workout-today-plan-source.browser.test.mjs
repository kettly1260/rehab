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

const AI_SEED = {
    KEY: 'rehab_pro_ai_cfg',
    MODELS_KEY: 'rehab_pro_ai_models',
    KEYS_KEY: 'rehab_pro_ai_keys',
    IDB_NAME: 'rehab_ai_store',
    IDB_STORE: 'kv',
    cfg: {
        activeProfileId: 'p-main',
        enabled: true,
        provider: 'openai',
        model: 'gpt-text',
        baseUrl: 'https://example.test/v1',
        profiles: [
            {
                id: 'p-main',
                name: 'Main OpenAI',
                provider: 'openai',
                model: 'gpt-text',
                baseUrl: 'https://example.test/v1',
                enabled: true,
                archived: false
            }
        ],
        taskRoutes: {
            'plan.today': {
                primary: { profileId: 'p-main', modelId: 'gpt-plan' },
                reasoningDepth: 'medium',
                fallbackMode: 'manual',
                fallbacks: []
            }
        }
    },
    models: [
        {
            id: 'gpt-text',
            profileId: 'p-main',
            displayName: 'Text Model',
            capabilities: { text: true, json: true, streaming: true }
        },
        {
            id: 'gpt-plan',
            profileId: 'p-main',
            displayName: 'Plan Model',
            capabilities: { text: true, json: true, streaming: true }
        }
    ],
    keys: {
        'p-main': 'test-key-not-real'
    }
};

async function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = typeof address === 'object' && address ? address.port : 0;
            server.close(() => resolve(port));
        });
    });
}

function mimeFor(file) {
    if (file.endsWith('.html')) return 'text/html; charset=utf-8';
    if (file.endsWith('.js') || file.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
    if (file.endsWith('.css')) return 'text/css; charset=utf-8';
    if (file.endsWith('.json') || file.endsWith('.webmanifest')) return 'application/json; charset=utf-8';
    if (file.endsWith('.svg')) return 'image/svg+xml';
    if (file.endsWith('.png')) return 'image/png';
    if (file.endsWith('.woff2')) return 'font/woff2';
    return 'application/octet-stream';
}

async function startServer() {
    const server = createServer(async (req, res) => {
        try {
            const rawUrl = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(rawUrl.pathname === '/' ? '/index.html' : rawUrl.pathname);
            const resolved = path.resolve(root, `.${pathname}`);
            if (!resolved.startsWith(root)) throw new Error('forbidden');
            const info = await stat(resolved);
            if (!info.isFile()) throw new Error('not found');
            res.writeHead(200, { 'content-type': mimeFor(resolved), 'cache-control': 'no-store' });
            createReadStream(resolved).pipe(res);
        } catch {
            res.writeHead(404);
            res.end('Not found');
        }
    });
    const port = await freePort();
    await new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(undefined)));
    return { server, base: `http://127.0.0.1:${port}` };
}

function loadPlaywright() {
    const candidates = [
        path.join(root, 'node_modules', 'playwright', 'package.json'),
        path.join(repoRoot, 'node_modules', 'playwright', 'package.json')
    ];
    for (const pkg of candidates) {
        if (!existsSync(pkg)) continue;
        return createRequire(pkg)('playwright');
    }
    return createRequire(path.join(root, 'package.json'))('playwright');
}

async function seedAiStorage(page) {
    await page.addInitScript((seed) => {
        const openDb = () => new Promise((resolve, reject) => {
            const req = indexedDB.open(seed.IDB_NAME, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(seed.IDB_STORE)) {
                    db.createObjectStore(seed.IDB_STORE);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        const put = (db, key, value) => new Promise((resolve, reject) => {
            const tx = db.transaction(seed.IDB_STORE, 'readwrite');
            tx.objectStore(seed.IDB_STORE).put(value, key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        window.__rehabSeedAi = async () => {
            localStorage.setItem(seed.KEY, JSON.stringify(seed.cfg));
            localStorage.setItem(seed.MODELS_KEY, JSON.stringify(seed.models));
            localStorage.setItem(seed.KEYS_KEY, JSON.stringify(seed.keys));
            const db = await openDb();
            await put(db, seed.KEY, JSON.stringify(seed.cfg));
            await put(db, seed.MODELS_KEY, JSON.stringify(seed.models));
            await put(db, seed.KEYS_KEY, JSON.stringify(seed.keys));
            db.close();
        };
    }, AI_SEED);
}

async function stubWorkoutHardware(page) {
    await page.evaluate(() => {
        window.alert = () => {};
        window.confirm = () => true;
        if (window.workout) {
            Object.assign(window.workout, {
                speak: async () => {},
                playCue: () => {},
                acquireWakeLock: async () => {},
                releaseWakeLock: () => {},
                setupMediaSession: () => {},
                keepAudioAlive: () => {},
                initBackGuard: () => {},
                closePip: () => {}
            });
        }
    });
}

async function newTouchContext(browser, base) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await context.route('**/*', (route) => new URL(route.request().url()).origin === base
        ? route.continue()
        : route.fulfill({ status: 204 }));
    return context;
}

test('Workout page executes selected Today Plan consistently with Today card, preserves free queue, and supports multi-plan switching', async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    try {
        const context = await newTouchContext(browser, http.base);
        const page = await context.newPage();
        const errors = [];
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
        page.on('pageerror', (err) => errors.push(err.message));

        await seedAiStorage(page);
        await page.goto(`${http.base}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && typeof window.data?.openPlanTodayAiSheet === 'function', null, { timeout: 45000 });
        await page.evaluate(() => window.__rehabSeedAi());

        // 1. Cold start -> Today direct AI flow -> generate 2x6 -> edit to 2x7 -> confirm save
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).tap();
        await page.waitForSelector('#planAiSubmitBtn', { state: 'visible', timeout: 15000 });
        await page.evaluate(() => {
            window.__aiRunCalls = 0;
            window.ai.runStream = async () => {
                window.__aiRunCalls += 1;
                const today = window.data.logicalDateKey();
                return {
                    text: JSON.stringify({
                        plans: [{
                            date: today,
                            type: 'rehab',
                            title: '康复计划',
                            notes: 'E2E 计划',
                            items: [{
                                name: '单腿臀桥',
                                category: 'main',
                                spec: { sets: 2, reps: 6, work: 1, repRest: 0, actionRest: 45, isAlt: false, mode: 'reps' },
                                aiReasoning: '测试动作'
                            }]
                        }]
                    }),
                    meta: { provider: 'openai', modelId: 'gpt-plan' }
                };
            };
        });
        await page.locator('#planAiSubmitBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { state: 'visible', timeout: 15000 });

        const repsInput = page.locator('[data-preview-reps]').first();
        await repsInput.fill('7');
        const confirmAll = page.locator('[data-plan-ai-confirm-all]');
        if (await confirmAll.count()) {
            await confirmAll.check();
        }
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });

        const savedTaskMeta = await page.evaluate(() => {
            const plan = window.data.getTodayDailyPlans()[0];
            return {
                planId: plan.id,
                title: plan.title,
                taskId: plan.items[0].id,
                reps: plan.items[0].spec.reps,
                actionsCount: (window.data.db.actions || []).filter((a) => !a.deleted && !a.libOnly).length
            };
        });
        assert.equal(savedTaskMeta.reps, 7);
        assert.equal(savedTaskMeta.actionsCount, 0);

        // 2. Enter Workout via bottom nav with empty free queue -> shows Today Plan & launches 7-rep task without opening editor
        await page.locator('.nav-item[data-v7-page="workout"]').click();
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'workout', null, { timeout: 30000 });
        await page.waitForFunction(() => document.querySelector('.tw-hero #playBtn .fab-label')?.textContent?.trim() === '开始训练', null, { timeout: 10000 });

        const workoutIdle = await page.evaluate(() => ({
            source: document.getElementById('workout')?.dataset.v7WorkoutSource,
            head: document.querySelector('#workout [data-tw-text="title"]')?.textContent?.trim(),
            rowName: document.querySelector('#workout .tw-queue .tw-row b')?.textContent?.trim(),
            rowSpec: document.querySelector('#workout .tw-queue .tw-row small')?.textContent?.trim(),
            cta: document.querySelector('#playBtn .fab-label')?.textContent?.trim(),
            overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth
        }));
        assert.equal(workoutIdle.source, 'plan');
        assert.equal(workoutIdle.head, savedTaskMeta.title);
        assert.equal(workoutIdle.rowName, '单腿臀桥');
        assert.match(workoutIdle.rowSpec || '', /2 组 × 7 次/);
        assert.equal(workoutIdle.cta, '开始训练');
        assert.ok(workoutIdle.overflow <= 1, `workout horizontal overflow=${workoutIdle.overflow}`);

        await stubWorkoutHardware(page);
        await page.locator('#playBtn').tap();
        await page.waitForFunction(() => Boolean(window.workout?.isPlaying && window.data?.activeRun), null, { timeout: 15000 });

        const launchFromWorkout = await page.evaluate(() => ({
            editor: document.getElementById('workout')?.dataset.v7WorkoutEditor,
            planId: window.data.activeRun?.planId,
            taskId: window.data.activeRun?.taskId,
            runningReps: window.workoutEngine?.currentActions?.()?.[0]?.reps
        }));
        assert.notEqual(launchFromWorkout.editor, 'open');
        assert.equal(launchFromWorkout.planId, savedTaskMeta.planId);
        assert.equal(launchFromWorkout.taskId, savedTaskMeta.taskId);
        assert.equal(launchFromWorkout.runningReps, 7);

        // Pause/resume, then stop before completing a set. Stopping cannot fabricate plan progress.
        await page.locator('#playBtn').tap();
        await page.waitForFunction(() => document.getElementById('workout')?.dataset.v7WorkoutState === 'paused');
        await page.locator('#playBtn').tap();
        await page.locator('#stopBtn').tap();
        await page.waitForSelector('#planFeedbackSheet:not(.hidden)', { timeout: 10000 });
        await page.locator('#planFeedbackSheet button:has-text("跳过")').click();
        await page.waitForFunction(() => document.getElementById('planFeedbackSheet')?.classList.contains('hidden'), null, { timeout: 10000 });

        const progress = page.locator('#workout.active .tw-meta [data-tw="progress"]');
        await progress.getByText('待完成 1 / 1 项', { exact: true }).waitFor();
        const afterFinish = await page.evaluate(() => ({
            actionsCount: (window.data.db.actions || []).filter((a) => !a.deleted && !a.libOnly).length,
            cta: document.querySelector('#playBtn .fab-label')?.textContent?.trim(),
            progress: document.querySelector('#workout .tw-meta [data-tw="progress"] span')?.textContent?.trim(),
            tasks: window.data.getTodayDailyPlans()[0].items.map((item) => [item.status, item.doneSets])
        }));
        assert.deepEqual(afterFinish, {
            actionsCount: 0, cta: '开始训练', progress: '待完成 1 / 1 项', tasks: [['todo', 0]]
        });

        // 3. Set up the competing free queue through the real form. Direct writes to
        // db.actions bypass the canonical draft and no longer represent user entry.
        const workoutSource = page.locator('#workout .tw-planpick');
        const manage = page.locator('#workout .tw-manage summary');
        const form = page.locator('#workout #strengthCard');
        await manage.tap();
        for (const [id, value] of Object.entries({ name: '杠铃深蹲', sets: 4, reps: 12, work: 5, repRest: 0, actionRest: 90, groupRest: 0 })) {
            await form.locator('#' + id).fill(String(value));
        }
        await form.locator('button[onclick="data.addAction()"]').tap();
        await page.locator('#workout #currentActionList .tu-item-card').getByText('杠铃深蹲', { exact: true }).waitFor();
        await manage.tap();
        await workoutSource.locator('summary').tap();
        await workoutSource.getByRole('button', { name: savedTaskMeta.title, exact: true }).tap();
        await page.waitForFunction(() => document.querySelector('.tw-hero #playBtn .fab-label')?.textContent?.trim() === '开始训练', null, { timeout: 10000 });

        await page.locator('.nav-item[data-v7-page="today"]').click();
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today', null, { timeout: 30000 });
        await page.locator('#today [data-today-primary]').tap();
        await page.waitForFunction(() => Boolean(window.workout?.isPlaying && window.data?.activeRun), null, { timeout: 15000 });

        const launchFromToday = await page.evaluate(() => ({
            planId: window.data.activeRun?.planId,
            taskId: window.data.activeRun?.taskId,
            runningReps: window.workoutEngine?.currentActions?.()?.[0]?.reps,
            runId: window.trainingRuntime.getSession()?.runId
        }));
        assert.equal(launchFromToday.planId, savedTaskMeta.planId);
        assert.equal(launchFromToday.taskId, savedTaskMeta.taskId);
        assert.equal(launchFromToday.runningReps, 7);

        // Let the real timers complete the two 7-rep sets, skipping only the between-set rest.
        assert.ok(launchFromToday.runId);
        const restEnd = page.getByTestId('training-runtime-rest-end');
        await restEnd.waitFor({ timeout: 20_000 });
        const restPhase = await page.evaluate(() => {
            const active = window.trainingRuntime.getSession();
            return active.phases[active.cursor].phaseId;
        });
        await page.waitForFunction(() => {
            const active = window.trainingRuntime.getSession();
            const phase = active?.phases[active.cursor];
            const sec = Number(document.getElementById('mainTime').textContent);
            return phase?.kind === 'set-rest' && sec > 0 &&
                document.querySelector('.tw-arc circle')?.getAttribute('stroke-dashoffset') ===
                String(100 - Math.round(100 * sec / phase.durationSec));
        });
        await page.getByTestId('training-runtime-rest-plus').tap();
        const runningRest = { runId: launchFromToday.runId, phaseId: restPhase };
        await page.waitForFunction(({ runId, phaseId }) => {
            const active = window.trainingRuntime.getSession();
            const phase = active?.phases[active.cursor];
            const edit = active?.events.findLast((e) => e.type === 'rest-adjusted' && e.phaseId === phaseId);
            const now = Number(document.getElementById('mainTime').textContent);
            return active?.runId === runId && phase?.phaseId === phaseId && edit?.afterSec > edit?.beforeSec &&
                document.querySelector('.tw-arc circle')?.getAttribute('stroke-dashoffset') ===
                String(100 - Math.round(100 * now / (phase.durationSec + edit.afterSec - edit.beforeSec)));
        }, runningRest);
        await restEnd.tap();
        await page.waitForFunction(({ runId, phaseId }) => {
            const active = window.trainingRuntime.getSession();
            const phase = active?.phases[active.cursor];
            return active?.runId === runId && phase?.kind === 'work' && phase.phaseId !== phaseId &&
                document.querySelector('.tw-arc circle')?.getAttribute('stroke-dashoffset') === '0';
        }, runningRest);
        await page.waitForFunction(() => !window.workout?.isPlaying && window.data.getTodayDailyPlans()[0].items[0].status === 'done',
            null, { timeout: 20_000 });
        await page.waitForSelector('#planFeedbackSheet:not(.hidden)', { timeout: 10000 });
        const completeProgress = progress.getByText('待完成 0 / 1 项', { exact: true });
        // The underlying projection must settle without relying on the feedback click.
        await completeProgress.waitFor({ timeout: 4_000 });
        await page.locator('#planFeedbackSheet button:has-text("跳过")').click();
        await page.waitForFunction(() => document.getElementById('planFeedbackSheet')?.classList.contains('hidden'), null, { timeout: 10000 });

        await completeProgress.waitFor({ timeout: 4_000 });
        const naturalFinish = await page.evaluate(({ planId, runId }) => ({
            sets: window.data.getTodayDailyPlans()[0].items[0].doneSets,
            cta: document.querySelector('#playBtn .fab-label')?.textContent?.trim(),
            progress: document.querySelector('#workout .tw-meta [data-tw="progress"] span')?.textContent?.trim(),
            history: window.data.db.history.filter((row) => row.planId === planId).map((row) => [row.finalizeId === runId, row.manualStop])
        }), launchFromToday);
        assert.deepEqual(naturalFinish, {
            sets: 2, cta: '查看计划', progress: '待完成 0 / 1 项', history: [[true, false]]
        });

        // Verify free queue ('杠铃深蹲') restores intact, then switch to 自由训练 and start it.
        await workoutSource.locator('summary').tap();
        await workoutSource.locator('[data-tw="free"]').tap();
        await page.waitForFunction(() => document.getElementById('workout')?.dataset.v7WorkoutSource === 'free', null, { timeout: 10000 });
        const freeView = await page.evaluate(() => ({
            head: document.querySelector('#workout [data-tw-text="title"]')?.textContent?.trim(),
            rowName: document.querySelector('#workout #currentActionList .tu-item-card strong')?.textContent?.trim(),
            cta: document.querySelector('#playBtn .fab-label')?.textContent?.trim()
        }));
        assert.equal(freeView.head, '自由训练');
        assert.equal(freeView.rowName, '杠铃深蹲');
        assert.equal(freeView.cta, '开始训练');

        await page.locator('#playBtn').click();
        await page.waitForFunction(() => Boolean(window.workout?.isPlaying), null, { timeout: 10000 });
        const freeRun = await page.evaluate(() => ({
            activeRun: window.data.activeRun,
            runningName: window.workoutEngine?.currentActions?.()?.[0]?.name
        }));
        assert.equal(freeRun.activeRun, null);
        assert.equal(freeRun.runningName, '杠铃深蹲');
        await page.locator('#stopBtn').tap();
        await page.waitForFunction(() => !window.workout?.isPlaying);

        // 4. Multi-plan switching between Today and Workout + Cardio mode preserved
        await page.evaluate(() => {
            const today = window.data.logicalDateKey();
            window.data.createDailyPlan({
                id: 'plan-bulk-e2e',
                date: today,
                type: 'bulk',
                title: '增肌日程',
                source: 'manual',
                items: [{
                    id: 'task-bulk-1',
                    name: '哑铃卧推',
                    category: 'main',
                    status: 'todo',
                    spec: { sets: 3, reps: 10, work: 0, repRest: 0, actionRest: 60, isAlt: false, mode: 'reps' }
                }]
            }, { save: true, render: true });
        });

        await page.locator('.nav-item[data-v7-page="today"]').click();
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today', null, { timeout: 30000 });
        await page.locator('#today .tide-today-switch-plan').tap();
        await page.getByRole('dialog').getByRole('button', { name: '增肌日程', exact: true }).tap();

        await page.locator('.nav-item[data-v7-page="workout"]').click();
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'workout', null, { timeout: 30000 });
        await page.waitForFunction(() => document.querySelector('#workout .tw-queue .tw-row b')?.textContent?.trim() === '哑铃卧推', null, { timeout: 10000 });
        await page.locator('#playBtn').click();
        await page.waitForFunction(() => Boolean(window.workout?.isPlaying && window.data?.activeRun), null, { timeout: 15000 });
        const secondPlanRun = await page.evaluate(() => ({
            planId: window.data.activeRun?.planId,
            taskId: window.data.activeRun?.taskId
        }));
        assert.equal(secondPlanRun.planId, 'plan-bulk-e2e');
        assert.equal(secondPlanRun.taskId, 'task-bulk-1');

        await page.locator('#stopBtn').tap();
        await page.waitForSelector('#planFeedbackSheet:not(.hidden)', { timeout: 10000 });
        await page.locator('#planFeedbackSheet button:has-text("跳过")').click();
        await page.waitForFunction(() => document.getElementById('planFeedbackSheet')?.classList.contains('hidden'), null, { timeout: 10000 });

        await workoutSource.locator('summary').tap();
        await workoutSource.getByRole('button', { name: savedTaskMeta.title, exact: true }).tap();
        await page.locator('.nav-item[data-v7-page="today"]').click();
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today', null, { timeout: 30000 });
        await page.locator('#today .tide-today-switch-plan').getByText(savedTaskMeta.title, { exact: true }).waitFor();

        await page.locator('.nav-item[data-v7-page="workout"]').click();
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'workout', null, { timeout: 30000 });
        await page.locator('#workout [data-tw-mode="cardio"]').click();
        await page.waitForFunction(() => document.getElementById('workout')?.dataset.v7WorkoutMode === 'cardio', null, { timeout: 10000 });
        assert.equal(await page.evaluate(() => document.querySelector('#playBtn .fab-label')?.textContent?.trim()), '开始训练');
        await workoutSource.locator('summary').tap();
        await workoutSource.getByRole('button', { name: '增肌日程', exact: true }).tap();
        await page.locator('#workout .tw-queue .tw-row').getByText('哑铃卧推', { exact: true }).waitFor();
        assert.equal(await page.locator('#workout [data-tw-mode="all"]').getAttribute('aria-pressed'), 'true');

        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('Cardio projects a visible timer after its lease, without reviving an unmounted Workout', { timeout: 40_000 }, async () => {
    const http = await startServer();
    const { browser } = await launchAuditBrowser(loadPlaywright().chromium);
    try {
        const context = await newTouchContext(browser, http.base);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (err) => errors.push(err.message));
        await page.goto(http.base + '/index.html#/workout');
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'workout' && window.workoutTabLock);
        await stubWorkoutHardware(page);
        await page.locator('#workout button[data-tw-mode="cardio"]').tap();
        const play = page.locator('#workout #playBtn');
        const timer = page.locator('#workout.active .timer-panel');
        const stop = async () => {
            await page.locator('#workout #stopBtn').tap();
            await page.waitForFunction(() => !window.cardio?.isRunning && document.getElementById('workout').dataset.v7WorkoutState === 'idle');
        };
        await page.evaluate(() => {
            const lock = window.workoutTabLock;
            const acquire = lock.acquire;
            lock.acquire = async () => {
                lock.acquire = acquire;
                return { ok: false, reason: 'atomic-lock-unsupported', error: '测试：没有训练租约' };
            };
        });
        await play.tap();
        await page.getByText('测试：没有训练租约', { exact: true }).waitFor({ timeout: 5_000 });
        assert.equal(await page.evaluate(() => !!window.cardio.isRunning), false);
        assert.equal(await timer.isVisible(), false);
        assert.equal(await play.getAttribute('aria-label'), '开始训练');

        await play.tap();
        await page.waitForFunction(() => window.cardio?.isRunning && window.cardio.seconds >= 1);
        await timer.waitFor({ timeout: 4_000 });
        assert.equal(await play.getAttribute('aria-label'), '暂停训练');
        await stop();

        await page.evaluate(() => {
            const lock = window.workoutTabLock;
            const acquire = lock.acquire;
            lock.acquire = async (...args) => {
                lock.acquire = acquire;
                await new Promise((resolve) => { window.__allowCardioLease = resolve; });
                return acquire.apply(lock, args);
            };
        });
        await play.tap();
        await page.waitForFunction(() => typeof window.__allowCardioLease === 'function');
        await page.locator('.nav-item[data-v7-page="today"]').tap();
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today');
        await page.evaluate(() => {
            window.__lateWorkoutMounts = 0;
            window.rehabV7.events.on('feature:mounted', ({ id }) => {
                if (id === 'workout') window.__lateWorkoutMounts += 1;
            });
            window.__allowCardioLease();
        });
        // The current lifecycle record changes before the lazy mount and canonical URL commit.
        await page.waitForFunction(() => window.cardio?.isRunning && location.hash === '#/today');
        assert.equal(new URL(page.url()).hash, '#/today');
        assert.equal(await page.evaluate(() => window.__lateWorkoutMounts), 0);
        assert.equal(await page.locator('#workout .tw-live').isVisible(), false);
        assert.equal(await page.locator('#workout .tw-hub').count(), 1);
        await page.locator('.nav-item[data-v7-page="workout"]').tap();
        await timer.waitFor({ timeout: 4_000 });
        assert.equal(await play.getAttribute('aria-label'), '暂停训练');
        await stop();
        assert.equal(await page.evaluate(() => window.data.db.history.length), 0, 'Stopping a short session must not create a record');
        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(resolve));
    }
});
