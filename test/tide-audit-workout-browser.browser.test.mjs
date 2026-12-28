import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:39551';
const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav'
};
let browser;

before(async () => {
    const locations = [root, path.resolve(root, '../../..'), path.resolve(root, '../../../.claude/tools/playwright')];
    const candidate = locations.map((directory) => path.join(directory, 'node_modules/playwright')).find(existsSync);
    ({ browser } = await launchAuditBrowser(require(candidate || 'playwright').chromium));
});
after(async () => { await browser?.close(); });

/** @param {{mode:string,seed:string,colorMode:string}|undefined} [theme] */
async function app(width, height, theme = undefined) {
    const context = await browser.newContext({
        viewport: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: 'block'
    });
    const outside = /** @type {string[]} */ ([]);
    const preparationRequests = /** @type {string[]} */ ([]);
    await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const relative = decodeURIComponent(url.pathname.slice(1) || 'index.html');
        if (url.origin !== origin || request.method() !== 'GET' || relative.split('/').some((part) => part.startsWith('.'))) {
            if (['xhr', 'fetch'].includes(request.resourceType())) outside.push(url.origin);
            return route.abort();
        }
        const file = path.resolve(root, relative);
        if (path.relative(root, file).startsWith('..')) return route.abort();
        if (relative === 'src/features/workout/tide-preparation.js') preparationRequests.push(relative);
        try {
            await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' });
        } catch {
            await route.fulfill({ status: 404 });
        }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    if (theme) await page.addInitScript((preset) => localStorage.setItem('rehab_pro_theme_cfg', JSON.stringify(preset)), theme);
    const errors = /** @type {string[]} */ ([]);
    const prompts = /** @type {string[]} */ ([]);
    const promptTypes = /** @type {string[]} */ ([]);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('dialog', async (dialog) => {
        prompts.push(dialog.message());
        promptTypes.push(dialog.type());
        await dialog.accept();
    });
    await page.goto(origin + '/index.html#/workout', { waitUntil: 'domcontentloaded' });
    const workout = page.locator('#workout.active.tide-workout');
    await workout.locator('.tw-hub').waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
        const host = /** @type {any} */ (window);
        return host.data?._readyState === 'ready' && Boolean(host.trainingRuntime && host.workoutTabLock);
    });
    return { context, page, workout, outside, errors, prompts, promptTypes, preparationRequests };
}

async function seedFree(page, name, work, setCount = 1) {
    await page.evaluate(({ label, duration, sets }) => {
        const host = /** @type {any} */ (window);
        const data = host.data;
        data.db.dailyPlans = [];
        data.db.workoutDrafts = [];
        data.db.actions = [{ id: 'audit-free', name: label, nature: 'strength', phase: 'main',
            work: duration, sets, reps: duration ? 1 : 3, repRest: 0, actionRest: 0, groupRest: 0,
            deleted: false, updatedAt: Date.now() }];
        data.save();
    }, { label: name, duration: work, sets: setCount });
    await page.locator('#workout .tw-draft-entry:visible').filter({ hasText: name }).waitFor({ state: 'visible' });
}

const nav = (page, id) => page.locator('.nav-item[data-v7-page="' + id + '"]');
const live = (page) => page.locator('#workout.active .tw-live:not([hidden])');
async function captureWorkout(page, name, width) {
    if (process.env.TIDE_AUDIT_CAPTURE !== '1') return;
    const dir = path.join(root, '.tmp', 'workout-only-acceptance');
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, name + '-' + width + '.png'), animations: 'disabled' });
}

test('Workout action history preserves the unsaved manual log and queries actual set data read-only', async () => {
    for (const [width, height] of [[390, 844], [820, 1180]]) {
        const { context, page, workout, errors } = await app(width, height);
        try {
            await page.evaluate(() => {
                const h = /** @type {any} */ (window);
                for (const [age, note, kg] of [[0, '合成近期组', 8], [50, '合成早期组', 4]]) {
                    const date = new Date(Date.now() - Number(age) * 86400000).toISOString();
                    h.data.db.history.push({ id: 'audit-action-history-' + age, date, deleted: false,
                        actions: [{ name: '合成查阅动作' }],
                        actualSets: [{ action: '合成查阅动作', weightKg: kg, reps: 7, note }] });
                }
            });
            const snapshot = () => page.evaluate(() => {
                const d = (/** @type {any} */ (window)).data.db;
                return JSON.stringify([d.history, d.health.exerciseLogs]);
            });
            const before = await snapshot();
            await workout.getByRole('button', { name: /补录一次/ }).tap();
            const log = page.getByTestId('tide-workout-manual-log');
            await log.getByLabel('动作名称', { exact: true }).fill('合成查阅动作');
            await log.getByLabel('组数', { exact: true }).fill('3');
            await log.getByRole('button', { name: '查看动作历史', exact: true }).tap();
            const history = page.getByTestId('tide-workout-action-history');
            await history.waitFor();
            assert.equal(await page.locator('#actionHistorySheet:not(.hidden)').count(), 0);
            assert.match(await history.innerText(), /最大重量 8kg/);
            await history.getByText('合成早期组', { exact: true }).waitFor();
            await history.getByRole('button', { name: '30天', exact: true }).tap();
            assert.equal(await history.getByText('合成早期组', { exact: true }).count(), 0);
            await history.getByRole('button', { name: '单组最大次数', exact: true }).tap();
            assert.equal(await history.getByRole('button', { name: '单组最大次数', exact: true }).getAttribute('aria-pressed'), 'true');
            await history.getByText('合成近期组', { exact: true }).waitFor();
            await captureWorkout(page, 'action-history', width);
            await page.goBack();
            await log.waitFor();
            assert.equal(await log.getByLabel('动作名称', { exact: true }).inputValue(), '合成查阅动作');
            assert.equal(await log.getByLabel('组数', { exact: true }).inputValue(), '3');
            assert.equal(await snapshot(), before);
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    }
});

test('Workout native plan feedback saves the current task exactly once without a duplicate receipt', { timeout: 75000 }, async () => {
    for (const [width, height] of [[390, 844], [820, 1180]]) {
        const { context, page, workout, errors } = await app(width, height);
        try {
            await page.evaluate(() => {
                const h = /** @type {any} */ (window);
                h.data.createDailyPlan({
                    id: 'audit-tide-plan', date: h.data.logicalDateKey(), type: 'custom', title: '合成计划反馈',
                    source: 'manual', items: [{ id: 'audit-tide-task', name: '合成计划计时动作', category: 'main', status: 'todo',
                        spec: { mode: 'hold', sets: 1, reps: 1, work: 4, repRest: 0, actionRest: 0, groupRest: 0 } }]
                }, { save: true, render: true });
            });
            await nav(page, 'today').tap();
            await page.waitForFunction(() => location.hash === '#/today');
            await nav(page, 'workout').tap();
            await workout.locator('.tw-planpick').getByText('合成计划反馈', { exact: true }).waitFor();
            await workout.locator('#playBtn').tap();
            const sheet = page.getByTestId('tide-workout-plan-feedback');
            await sheet.waitFor({ timeout: 20000 });
            const records = () => page.evaluate(() => (/** @type {any} */ (window)).data.db.history.length);
            const before = await records();
            assert.equal(await sheet.locator('.md-card, .md-modal, .md-modal-card').count(), 0);
            assert.equal(await page.locator('#planFeedbackSheet:not(.hidden)').count(), 0);
            assert.equal(await page.locator('#planFeedbackPainScore').count(), 1);
            const save = sheet.getByRole('button', { name: '保存反馈', exact: true });
            assert.equal(await save.isDisabled(), true);
            const feel = sheet.getByRole('button', { name: '合适', exact: true });
            await feel.tap();
            assert.equal(await feel.getAttribute('aria-pressed'), 'true');
            await sheet.getByLabel('疼痛分数').selectOption('0');
            await sheet.getByLabel('疼痛部位').fill('测试部位');
            await sheet.getByLabel('备注（可选）').fill('合成第一行\n合成第二行');
            await sheet.getByLabel('不要再加量').check();
            await captureWorkout(page, 'plan-feedback', width);
            if (width < 640) {
                await page.setViewportSize({ width, height: 590 });
                await page.waitForFunction(() => {
                    const sheet = document.getElementById('tide-workout-plan-feedback');
                    const footer = sheet?.querySelector('footer')?.getBoundingClientRect();
                    return Boolean(footer && footer.height > 0 && footer.bottom <= innerHeight + 1);
                });
                await page.setViewportSize({ width, height });
            }
            await save.tap();
            await sheet.waitFor({ state: 'detached' });
            const task = await page.evaluate(() => (/** @type {any} */ (window)).data.findTask('audit-tide-plan', 'audit-tide-task').task);
            assert.equal(task.status, 'done');
            assert.equal(task.feedback.rpe, 2);
            assert.equal(task.feedback.painScore, 0);
            assert.equal(task.feedback.painPart, '测试部位');
            assert.equal(task.feedback.note, '合成第一行\n合成第二行');
            assert.equal(task.feedback.noIncrease, true);
            assert.equal(await records(), before);
            assert.equal(new URL(page.url()).hash, '#/workout');
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    }
});

test('Workout recovery uses the real paused journal and clears it only on explicit discard', { timeout: 65000 }, async () => {
    for (const [width, height] of [[390, 844], [820, 1180]]) {
        const { context, page, workout, errors, promptTypes } = await app(width, height);
        try {
            await seedFree(page, '恢复入口合成动作', 120);
            await workout.locator('#playBtn').tap();
            await live(page).getByRole('button', { name: '暂停训练', exact: true }).tap();
            const key = 'rehab_active_session';
            await page.waitForFunction(key => JSON.parse(localStorage.getItem(key) || 'null')?.isPaused, key);
            const runId = await page.evaluate(() => (/** @type {any} */ (window)).trainingRuntime.getSession()?.runId);
            assert.ok(runId);
            await page.reload({ waitUntil: 'domcontentloaded' });
            const trigger = workout.getByRole('button', { name: '继续上次训练', exact: true });
            await trigger.waitFor();
            assert.deepEqual(promptTypes.filter(type => type !== 'beforeunload'), []);
            const saved = await page.evaluate(key => localStorage.getItem(key), key);
            await trigger.tap();
            const sheet = page.getByRole('dialog', { name: '恢复未完成的训练' });
            await sheet.waitFor();
            await captureWorkout(page, 'recovery', width);
            await page.keyboard.press('Escape');
            await sheet.waitFor({ state: 'detached' });
            assert.equal(await page.evaluate(key => localStorage.getItem(key), key), saved);
            await trigger.tap();
            if (width < 640) {
                await sheet.getByRole('button', { name: '继续这次训练', exact: true }).tap();
                await live(page).waitFor();
                assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).trainingRuntime.getSession()?.runId), runId);
                assert.equal(await workout.getAttribute('data-v7-workout-state'), 'paused');
            } else {
                await sheet.getByRole('button', { name: '丢弃未完成会话', exact: true }).tap();
                await page.waitForFunction(key => localStorage.getItem(key) === null, key);
                assert.equal(await live(page).isVisible(), false);
                assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.db.history.length), 0);
            }
            assert.deepEqual(promptTypes.filter(type => type !== 'beforeunload'), []);
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    }
});

test('Workout strength stop uses a run-bound Tide confirmation and saves only after tap', { timeout: 100_000 }, async () => {
    for (const [width, height] of [[390, 844], [820, 1180]]) {
        const { context, page, workout, errors, prompts } = await app(width, height);
        try {
            await seedFree(page, '停止确认用合成力量动作', 120);
            await workout.locator('#playBtn').tap();
            await live(page).waitFor();
            const read = () => page.evaluate(() => {
                const h = /** @type {any} */ (window);
                return { run: h.trainingRuntime.getSession()?.runId, playing: h.workout.isPlaying, total: h.data.db.history.length };
            });
            const atStart = await read();
            assert.ok(atStart.run);
            await live(page).locator('[data-tw="min"]').tap();
            assert.equal(await workout.locator('#playBtn').isVisible(), false);
            await page.locator('.tw-minibar').tap();
            assert.deepEqual(await read(), atStart);
            const stop = live(page).getByRole('button', { name: '结束训练', exact: true });
            const dialog = page.getByTestId('tide-workout-stop');
            await stop.tap();
            await dialog.getByRole('button', { name: '继续训练', exact: true }).tap();
            await dialog.waitFor({ state: 'hidden' });
            assert.deepEqual(await read(), atStart);
            await stop.tap();
            await dialog.waitFor();
            await page.goBack();
            await dialog.waitFor({ state: 'hidden' });
            assert.equal(new URL(page.url()).hash, '#/workout');
            assert.deepEqual(await read(), atStart);
            await page.waitForFunction(() => (/** @type {any} */ (window)).workout.totalSec >= 20, null, { timeout: 27000 });
            await stop.tap();
            await dialog.getByRole('button', { name: '确认结束', exact: true }).tap();
            await dialog.waitFor({ state: 'detached' });
            await live(page).waitFor({ state: 'hidden' });
            // UI playback stops before the durable settlement transaction.
            // Wait for its actual receipt-driven confirmation, not a timer.
            await page.getByRole('dialog', { name: '训练结算' }).waitFor();
            const after = await read();
            assert.equal(after.playing, false);
            assert.equal(after.total, atStart.total + 1);
            const matching = await page.evaluate(runId => (/** @type {any} */ (window)).data.db.history
                .filter(row => row.finalizeId === runId && row.manualStop), atStart.run);
            assert.equal(matching.length, 1);
            const summary = page.getByRole('dialog', { name: '训练结算' });
            await summary.waitFor();
            await captureWorkout(page, 'settlement', width);
            await summary.getByText('停止确认用合成力量动作', { exact: true }).waitFor();
            await summary.getByRole('button', { name: '完成', exact: true }).tap();
            await summary.waitFor({ state: 'detached' });
            assert.equal(await workout.locator('#playBtn').evaluate(node => node === document.activeElement), true);
            assert.equal((await read()).total, atStart.total + 1);
            assert.deepEqual(prompts, []);
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    }
});

test('Workout settlement uses the newly finalized receipt and never writes a second record', async () => {
    const { context, page, workout, errors } = await app(390, 844);
    try {
        await seedFree(page, '本次自然完成合成动作', 4);
        await page.evaluate(() => {
            const h = /** @type {any} */ (window);
            h.data.db.history.push({ id: 'old-receipt', finalizeId: 'old-run', duration: 999,
                date: new Date().toISOString(), dayKey: h.data.logicalDateKey(), deleted: false,
                actions: [{ name: '不应出现在本次小结的旧动作' }], actualSets: [] });
        });
        await workout.locator('#playBtn').tap();
        const summary = page.getByRole('dialog', { name: '训练结算' });
        await summary.waitFor({ timeout: 18000 });
        assert.match(await summary.innerText(), /本次自然完成合成动作/);
        assert.doesNotMatch(await summary.innerText(), /不应出现在本次小结的旧动作/);
        await summary.getByRole('button', { name: '查看训练记录', exact: true }).tap();
        await page.waitForFunction(() => location.hash === '#/records/training');
        assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.db.history.length), 2);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Workout queue management is a separate Tide dialog with no legacy fold', async () => {
    for (const [width, height] of [[390, 844], [820, 1180]]) {
        const { context, page, workout, errors } = await app(width, height);
        try {
            await seedFree(page, '管理菜单合成动作', 23);
            const tools = workout.locator('.tw-draft-tools').first();
            await tools.waitFor({ state: 'hidden' });
            const trigger = workout.getByRole('button', { name: '管理', exact: true });
            const menu = page.getByRole('dialog', { name: '管理本次训练清单' });
            await trigger.tap();
            await menu.waitFor();
            assert.equal(await workout.locator('details.tw-manage').count(), 0);
            assert.equal(await menu.locator('.md-card,.md-modal-card').count(), 0);
            assert.equal(await menu.getByRole('button', { name: /批量调整参数/ }).isDisabled(), true);
            assert.equal(await menu.getByRole('button', { name: /撤销上一步/ }).isDisabled(), true);
            await menu.getByRole('button', { name: /整理动作顺序与选择/ }).tap();
            await tools.waitFor();
            await tools.getByRole('checkbox', { name: '选中 管理菜单合成动作' }).check();
            await trigger.tap();
            await menu.waitFor();
            assert.equal(await menu.getByRole('button', { name: /批量调整参数/ }).isEnabled(), true);
            await menu.getByRole('button', { name: '完成清单整理', exact: false }).tap();
            await tools.waitFor({ state: 'hidden' });
            await trigger.tap();
            await menu.getByRole('button', { name: /存为个人方案/ }).tap();
            const routine = page.getByRole('dialog', { name: '存为个人方案' });
            await routine.getByLabel('方案名称', { exact: true }).fill('不应保存');
            await page.keyboard.press('Escape');
            await routine.waitFor({ state: 'hidden' });
            assert.equal(await trigger.evaluate(node => document.activeElement === node), true);
            assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.db.routines.length), 0);
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    }
});

test('Workout manual log is a native Tide sheet and writes only on valid explicit save', async () => {
    for (const [width, height] of [[390, 844], [820, 1180]]) {
        const { context, page, workout, errors } = await app(width, height);
        try {
            const count = () => page.evaluate(() => {
                const h = /** @type {any} */ (window);
                return h.data.db.health.exerciseLogs.length;
            });
            const before = await count();
            const open = width < 640 ? workout.getByRole('button', { name: /补录一次/ }) : page.locator('#quickRecordFab');
            const openLog = async () => {
                await open.tap();
                if (width >= 640) await page.getByRole('dialog', { name: '训练快捷操作' })
                    .getByRole('button', { name: /补录一次训练/ }).tap();
            };
            const sheet = page.getByRole('dialog', { name: '补录一次训练' });
            await openLog();
            await sheet.waitFor();
            assert.equal(await sheet.evaluate(node => node.tagName), 'DIALOG');
            assert.equal(await sheet.locator('.md-modal, .md-card').count(), 0);
            await sheet.getByLabel('动作名称', { exact: true }).fill('未保存合成样例');
            await page.goBack();
            await sheet.waitFor({ state: 'hidden' });
            assert.equal(await count(), before);
            assert.equal(new URL(page.url()).hash, '#/workout');
            assert.equal(await open.evaluate(node => node === document.activeElement), true);
            await openLog();
            const save = sheet.getByRole('button', { name: '保存到今日记录' });
            await save.tap();
            assert.equal(await count(), before);
            assert.equal(await sheet.isVisible(), true);
            assert.equal(await sheet.getByLabel('动作名称', { exact: true }).inputValue(), '');
            for (const [id, value] of Object.entries({ slName: '合成力量补录', slSets: '2', slReps: '8', slWeight: '4', slMinutes: '5' })) {
                await sheet.locator('#' + id).fill(value);
            }
            await save.tap();
            await sheet.waitFor({ state: 'hidden' });
            const final = await page.evaluate(() => {
                const h = /** @type {any} */ (window);
                const rows = h.data.db.health.exerciseLogs;
                const { customName, sets, repsPerSet, weightKg, minutes } = rows.at(-1);
                return { total: rows.length, customName, sets, repsPerSet, weightKg, minutes, playing: h.workout.isPlaying };
            });
            assert.deepEqual(final, { total: before + 1, customName: '合成力量补录', sets: 2, repsPerSet: 8, weightKg: 4, minutes: 5, playing: false });
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    }
});

test('Workout owns the whole live clock; read-only queue exits do not leave a session', async () => {
    const { context, page, workout, errors } = await app(390, 844);
    try {
        await seedFree(page, '合成连续训练 120 秒', 120);
        await workout.locator('#playBtn').tap();
        await live(page).locator('#twTimerSurface .tw-ring output[role="timer"]').waitFor();
        assert.equal(await live(page).locator('.timer-panel, .timer-stats, .md-card, .md-fab, .workout-controls').count(), 0);
        const play = live(page).getByRole('group', { name: '训练控制' }).getByRole('button', { name: '暂停训练' });
        assert.equal(await play.getAttribute('data-v7-liquid'), 'primary');
        const playBox = await play.boundingBox();
        assert.ok(playBox && playBox.width >= 44 && playBox.height >= 44);
        const readiness = live(page).locator('.tw-live-foot + #workoutReadiness');
        assert.match(await readiness.innerText(), /后台保持/);
        assert.equal(await page.locator('.app-toast, .md-toast').filter({ hasText: '后台保持有风险' }).count(), 0);
        await page.waitForFunction(() => {
            const clock = document.querySelector('#twTimerSurface output[role="timer"]');
            const raw = Number(clock?.textContent);
            const display = String(Math.floor(raw / 60)).padStart(2, '0') + ':' + String(raw % 60).padStart(2, '0');
            return raw > 0 && clock?.getAttribute('aria-label') === display &&
                getComputedStyle(clock, '::after').content === JSON.stringify(display);
        });
        const run = () => page.evaluate(() => {
            const h = /** @type {any} */ (window);
            const active = h.trainingRuntime.getSession();
            return { id: active?.runId, cursor: active?.cursor, playing: h.workout.isPlaying };
        });
        const before = await run();
        assert.ok(before.id && before.playing);
        await live(page).locator('[data-tw="queue"]').tap();
        const queue = page.getByRole('dialog', { name: '训练队列 · 1 项' });
        await queue.waitFor();
        assert.equal(await queue.locator('[aria-current="step"]').count(), 1);
        await page.keyboard.press('Escape');
        await queue.waitFor({ state: 'hidden' });
        assert.deepEqual(await run(), before);
        await live(page).locator('[data-tw="detail"]').tap();
        const notes = page.getByRole('dialog', { name: '动作要点' });
        await notes.waitFor();
        await page.goBack();
        await notes.waitFor({ state: 'hidden' });
        assert.deepEqual(await run(), before);
        assert.deepEqual(errors, []);
    } finally {
        await context.close();
    }
});
const session = (page) => page.evaluate(() => {
    const host = /** @type {any} */ (window);
    const run = host.trainingRuntime.getSession();
    return { id: run?.runId, cursor: run?.cursor, paused: host.workout.isPaused,
        phase: run?.phases?.[run.cursor]?.completion };
});
const finished = (page, id) => page.waitForFunction((runId) => {
    const host = /** @type {any} */ (window);
    return !host.workout.isPlaying && !host.trainingRuntime.hasActiveSession() &&
        host.data.db.history.some((row) => row.finalizeId === runId);
}, id, { timeout: 18000 });

test('Tide audit: natural completion off-route settles once and leaves no visible return strip', { timeout: 42000 }, async (t) => {
    const { context, page, workout, errors, outside, prompts } = await app(531, 844);
    try {
        await seedFree(page, '审计合成计时动作', 8);
        await workout.locator('#playBtn').tap();
        await live(page).waitFor();
        const active = await session(page);
        assert.ok(active.id);
        await live(page).locator('[data-tw="min"]').tap();
        const minibar = page.locator('.tw-minibar');
        await minibar.waitFor({ state: 'visible' });
        await nav(page, 'today').tap();
        await page.waitForFunction(() => document.documentElement.dataset.activePage === 'today');
        assert.equal(await minibar.isVisible(), true);
        assert.equal((await session(page)).id, active.id);
        await finished(page, active.id);
        const afterRun = await page.evaluate((id) => {
            const host = /** @type {any} */ (window);
            const pill = /** @type {HTMLElement|null} */ (document.querySelector('.tw-minibar'));
            return { route: location.hash, classTraining: document.body.classList.contains('is-training'),
                hidden: pill?.hidden, display: pill && getComputedStyle(pill).display,
                records: host.data.db.history.filter((row) => row.finalizeId === id).length };
        }, active.id);
        t.diagnostic(JSON.stringify(afterRun));
        assert.equal(afterRun.route, '#/today');
        assert.equal(afterRun.display, 'none');
        assert.equal(afterRun.records, 1);
        assert.deepEqual(prompts, []);
        await nav(page, 'workout').tap();
        await page.locator('#workout.active .tw-hub').waitFor({ state: 'visible' });
        assert.equal(await minibar.isVisible(), false);
        assert.equal(await page.locator('#workout #mainTime').count(), 1);
        await page.goBack();
        await page.waitForFunction(() => location.hash === '#/today' &&
            document.documentElement.dataset.activePage === 'today');
        assert.equal(await minibar.isVisible(), false, 'normal idle Browser Back is not blocked by the live guard');
        assert.equal(await page.evaluate((id) => (/** @type {any} */ (window)).data.db.history.filter(
            (row) => row.finalizeId === id).length, active.id), 1);
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, []);
    } finally {
        await context.close();
    }
});

test('Tide audit: real feedback addresses the current set and survives pause, return and completion', { timeout: 55000 }, async (t) => {
    const { context, page, workout, errors, outside } = await app(390, 844);
    try {
        await seedFree(page, '审计合成手动动作', 0);
        await workout.locator('#playBtn').tap();
        await live(page).locator('[data-tw="complete"]').waitFor();
        const active = await session(page);
        assert.ok(active.id);
        assert.equal(active.phase, 'user');
        const review = page.locator('#setReviewModal');
        await live(page).locator('[data-tw="feedback"]').tap();
        await review.waitFor({ state: 'visible' });
        const title = await review.locator('#setReviewTitle').innerText();
        t.diagnostic('Feedback: ' + title);
        await review.locator('[data-rpe="7"]').tap();
        await review.locator('[data-rir="2"]').tap();
        await review.locator('#setReviewNote').fill('合成复验反馈');
        await review.getByRole('button', { name: '保存本组反馈', exact: true }).tap();
        await review.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => !(/** @type {any} */ (window)).navStack?._suppress);

        await workout.locator('#playBtn').tap();
        await page.waitForFunction(() => (/** @type {any} */ (window)).workout.isPaused);
        await live(page).locator('[data-tw="min"]').tap();
        await nav(page, 'records').tap();
        await page.waitForFunction(() => document.documentElement.dataset.activePage === 'records');
        await page.locator('.tw-minibar').tap();
        await live(page).waitFor();
        assert.deepEqual(await session(page), { ...active, paused: true });
        await workout.locator('#playBtn').tap();
        for (let rep = 1; rep <= 3; rep++) {
            const complete = live(page).getByRole('button', { name: '完成本次 · ' + rep + '/3', exact: true });
            await complete.tap();
            if (rep < 3) {
                await page.waitForFunction((cursor) =>
                    (/** @type {any} */ (window)).trainingRuntime.getSession()?.cursor === cursor, active.cursor + rep);
            }
        }
        await finished(page, active.id);
        const saved = await page.evaluate((id) => {
            const host = /** @type {any} */ (window);
            const records = host.data.db.history.filter((row) => row.finalizeId === id);
            return records.map((row) => row.actualSets.filter((entry) => entry.note === '合成复验反馈')
                .map(({ setIdx, rpe, rir }) => ({ setIdx, rpe, rir })));
        }, active.id);
        t.diagnostic('Saved feedback: ' + JSON.stringify(saved));
        assert.equal(title, '审计合成手动动作 第1组');
        assert.deepEqual(saved, [[{ setIdx: 1, rpe: 7, rir: 2 }]]);
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, []);
    } finally {
        await context.close();
    }
});

test('Tide cardio: frozen responsive hub, real fields and one owner on both start paths', { timeout: 72000 }, async (t) => {
    for (const [width, height] of [[390, 844], [531, 1213], [820, 1180], [1180, 820]]) {
        const { page, workout, context, errors, outside, prompts } = await app(width, height);
        try {
            await workout.locator('[data-tw-mode="cardio"]').tap();
            const card = workout.locator('#twCardio');
            await card.locator('[data-tw-cardio="walk"]').waitFor({ state: 'visible' });
            await page.waitForFunction(() => {
                const card = document.querySelector('#twCardio');
                return card != null && getComputedStyle(card).display === 'grid';
            });
            assert.equal(await workout.locator('.cardio-card,.tw-config .md-card:visible').count(), 0);
            assert.equal(await workout.locator('[data-tw-text="title"]').innerText(), '低冲击有氧训练');
            assert.match(await workout.locator('[data-tw-text="queueTitle"]').innerText(), /低冲击有氧 · 10 项 MET/);
            assert.equal(await card.locator('[data-tw-cardio]').count(), 10);
            assert.equal(await card.locator('#cardioType').isVisible(), false);
            assert.equal(await card.locator('.tw-cardio-rx').isVisible(), false);
            assert.equal(await workout.locator('.tw-meta [data-tw="rx"]').isVisible(), false);
            assert.equal(await workout.locator('.tw-principle[data-tw="rx"]').isVisible(), true);
            assert.deepEqual(await card.locator('.tw-cardio-metrics strong').allTextContents(), ['3.5', '123 kcal', '20 秒']);
            const pos = await workout.evaluate((w) => {
                const rect = (s) => w.querySelector(s).getBoundingClientRect();
                return { x: rect('.tw-content').left, y: rect('.tw-content').top, chips: rect('.tw-chips').top,
                    stacked: rect('#cardioTarget').top > rect('#cardioWeight').bottom,
                    secondColumn: rect('.tw-library').left > rect('.tw-queue').right,
                    overflow: document.documentElement.scrollWidth - innerWidth };
            });
            assert.ok(pos.overflow <= 1 && pos.stacked === (width <= 400) && pos.secondColumn === (width >= 861));
            if (width === 390) assert.ok(Math.abs(pos.x - 20) <= 1 && Math.abs(pos.y - 277) <= 3 && Math.abs(pos.chips - 332) <= 3);
            t.diagnostic(width + 'px: ' + JSON.stringify(pos));
            if (process.env.TIDE_WORKOUT_CAPTURE === '1') await page.screenshot({
                path: path.join(root, '.tmp', 'tide-workout-rebuild', 'after' + width + '.png') });
            await card.locator('#cardioWeight').fill('68');
            await card.locator('#cardioTarget').fill('25');
            await card.locator('[data-tw-cardio="cycling"]').tap();
            assert.deepEqual(await card.locator('.tw-cardio-metrics strong').allTextContents(), ['6.8', '193 kcal', '20 秒']);
            assert.equal(await workout.locator('[data-tw="progress"] span').innerText(), '骑行 · 193 kcal');
            assert.deepEqual(await page.evaluate(() => (/** @type {any} */ (window)).data.db.cardio),
                { type: 'cycling', weight: 68, target: 25 });
            if (width === 390) {
                await card.locator('#cardioTarget').fill('0');
                assert.equal(await card.locator('.tw-start-cardio').isDisabled(), true);
                await workout.locator('#playBtn').tap();
                assert.equal(await live(page).isVisible(), false);
                await card.locator('#cardioTarget').fill('25');
                await card.locator('.tw-start-cardio').tap();
                await live(page).waitFor({ state: 'visible' });
                const runId = await page.evaluate(() => {
                    const host = /** @type {any} */ (window);
                    return host.workoutTabLock.hasOwnership() && host.cardio.isRunning && host.cardio.runId;
                });
                assert.ok(runId);
                await live(page).locator('[data-tw="min"]').tap();
                assert.equal(await card.locator('#cardioWeight').isDisabled(), true);
                assert.equal(await card.locator('[data-tw-cardio="walk"]').isDisabled(), true);
                assert.equal(await card.locator('.tw-start-cardio').isVisible(), false);
                await page.locator('.tw-minibar').tap();
                assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).cardio.runId), runId);
                await live(page).locator('#stopBtn').tap();
                await live(page).waitFor({ state: 'hidden' });
                assert.deepEqual(prompts, ['结束有氧训练？', '有氧时间低于20秒，无法保存记录']);
                assert.equal(await page.locator('#cardioEditModal').isVisible(), false);
                assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.db.history.length), 0);
            }
            assert.deepEqual(outside, []);
            assert.deepEqual(errors, []);
        } finally {
            await context.close();
        }
    }
});

test('Tide cardio: Escape, browser Back and discard dismiss native calibration without writes', { timeout: 45000 }, async () => {
    const { page, workout, context, errors, outside } = await app(390, 844);
    try {
        await workout.locator('[data-tw-mode="cardio"]').tap();
        for (const method of ['Escape', 'Back', 'discard']) {
            await page.evaluate(() => {
                const c = (/** @type {any} */ (window)).cardio;
                c.showEditModal(c.currentPlan(), 42, 3);
            });
            const modal = page.locator('dialog#cardioEditModal[open]');
            await modal.waitFor({ state: 'visible' });
            assert.equal(await modal.evaluate(node => node.matches(':modal') && node.contains(document.activeElement)), true);
            assert.equal(await modal.locator('#cardioEditSec').inputValue(), '42');
            if (process.env.TIDE_WORKOUT_CAPTURE === '1' && method === 'Escape') await page.screenshot({
                path: path.join(root, '.tmp', 'tide-workout-rebuild', 'calibration390.png') });
            if (method === 'Escape') await page.keyboard.press('Escape');
            else if (method === 'Back') await page.goBack();
            else await modal.locator('.tw-discard').tap();
            await modal.waitFor({ state: 'hidden' });
            await page.waitForFunction(() => !(/** @type {any} */ (window)).navStack?._suppress);
            assert.equal(await page.locator('#cardioEditModal').getAttribute('aria-hidden'), 'true');
            assert.equal(await page.evaluate(() => document.activeElement?.id), 'playBtn');
            assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.db.history.length), 0);
            assert.equal(await page.evaluate(() => location.hash), '#/workout');
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, []);
    } finally {
        await context.close();
    }
});

test('Tide audit: real cardio pause, route return, calibration and one saved record', { timeout: 65000 }, async (t) => {
    const { context, page, workout, errors, outside, prompts } = await app(531, 890,
        { mode: 'blue', seed: '#0061a4', colorMode: 'dark' });
    try {
        await workout.locator('[data-tw-mode="cardio"]').tap();
        await workout.locator('[data-tw-cardio="cycling"]').tap();
        await workout.locator('#cardioTarget').fill('2');
        await workout.locator('#playBtn').tap();
        await live(page).waitFor({ state: 'visible' });
        await page.waitForFunction(() => {
            const cardio = (/** @type {any} */ (window)).cardio;
            return cardio.isRunning && cardio.seconds >= 2;
        });
        await workout.locator('#playBtn').tap();
        const paused = await page.waitForFunction(() => {
            const cardio = (/** @type {any} */ (window)).cardio;
            return cardio.isPaused && { id: cardio.runId, seconds: cardio.seconds,
                plan: cardio.currentPlan().type, target: cardio.currentPlan().target };
        });
        const checkpoint = await paused.jsonValue();
        assert.ok(checkpoint.id);
        assert.equal(checkpoint.plan, 'cycling');
        assert.equal(checkpoint.target, 2);
        await live(page).locator('[data-tw="min"]').tap();
        await nav(page, 'today').tap();
        await page.waitForFunction(() => document.documentElement.dataset.activePage === 'today');
        await page.locator('.tw-minibar').tap();
        await live(page).waitFor({ state: 'visible' });
        assert.deepEqual(await page.evaluate(() => {
            const cardio = (/** @type {any} */ (window)).cardio;
            return { id: cardio.runId, seconds: cardio.seconds, paused: cardio.isPaused };
        }), { id: checkpoint.id, seconds: checkpoint.seconds, paused: true });
        await workout.locator('#playBtn').tap();
        await page.waitForFunction(() => {
            const cardio = (/** @type {any} */ (window)).cardio;
            return cardio.isRunning && cardio.seconds >= 20;
        }, undefined, { timeout: 30000 });
        await workout.locator('#stopBtn').tap();
        const edit = page.locator('#cardioEditModal');
        await edit.waitFor({ state: 'visible' });
        t.diagnostic('Calibration shell=' + (await edit.getAttribute('class')) + '; dialog role=' + (await edit.getAttribute('role')));
        assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.db.history.length), 0);
        assert.equal(await edit.locator('#cardioEditType').inputValue(), 'cycling');
        assert.equal(await edit.locator('#cardioEditTarget').inputValue(), '2');
        await edit.locator('#cardioEditMin').fill('0');
        await edit.locator('#cardioEditSec').fill('42');
        await edit.locator('#cardioEditCal').fill('12');
        await edit.getByRole('button', { name: '保存有氧记录', exact: true }).tap();
        await edit.waitFor({ state: 'hidden' });
        await page.waitForFunction((id) => (/** @type {any} */ (window)).data.db.history.some(
            (row) => row.finalizeId === id), checkpoint.id);
        const stored = await page.evaluate((id) => (/** @type {any} */ (window)).data.db.history.filter(
            (row) => row.finalizeId === id).map((row) => ({ type: row.type, duration: row.duration,
            kind: row.cardio?.type, calories: row.cardio?.calories, target: row.cardio?.target })), checkpoint.id);
        assert.deepEqual(stored, [{ type: 'cardio', duration: 42, kind: 'cycling', calories: 12, target: 2 }]);
        assert.deepEqual(prompts, ['结束有氧训练？']);
        assert.equal(await page.locator('.tw-minibar').isVisible(), false);
        assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('rehab_pro_theme_cfg') || '{}')),
            { mode: 'blue', seed: '#0061a4', colorMode: 'dark' });
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, []);
    } finally {
        await context.close();
    }
});

test('Tide audit: frozen native preparation reads real data without writing and restores touch focus, Back and theme', { timeout: 90000 }, async () => {
    const layouts = [
        { width: 390, height: 844, mode: 'tide', seed: '#43674d', colorMode: 'light' },
        { width: 531, height: 890, mode: 'blue', seed: '#0061a4', colorMode: 'dark' },
        { width: 820, height: 1180, mode: 'tide', seed: '#43674d', colorMode: 'dark' },
        { width: 1180, height: 820, mode: 'blue', seed: '#0061a4', colorMode: 'light' }
    ];
    for (const { width, height, ...theme } of layouts) {
        const { context, page, workout, outside, errors, preparationRequests } = await app(width, height, theme);
        try {
            if (width === 390) {
                await page.evaluate(async () => {
                    const host = /** @type {any} */ (window);
                    await host.loadAppScript('plan-store');
                    const data = host.data;
                    data.refreshModules();
                    const day = data.logicalDateKey();
                    const spec = { mode: 'hold', sets: 1, reps: 1, work: 15 };
                    data.db.dailyPlans = [{ id: 'audit-preparation', date: day, title: '合成准备计划', type: 'rehab', items: [
                        { id: 'intro-done', name: '已有反馈动作', status: 'done', spec,
                            feedback: { painScore: 2, doneAt: Date.now() } },
                        { id: 'intro-next', name: '待执行动作', status: 'todo', equipment: ['弹力带'], spec }
                    ] }];
                    data.selectedPlanId = 'audit-preparation';
                    data.ensurePlanBootstrap?.();
                    data.save();
                });
                await workout.locator('[data-tw="plans"]').tap();
                await page.locator('#tide-workout-info').getByRole('button', { name: '合成准备计划', exact: true }).tap();
                await workout.locator('[data-tw-text="title"]').filter({ hasText: '合成准备计划' }).waitFor();
            }
            const snapshot = () => page.evaluate(() => {
                const data = (/** @type {any} */ (window)).data;
                return JSON.stringify([data.db.dailyPlans, data.db.workoutDrafts, data.db.history, data.activeRun]);
            });
            const before = await snapshot();
            assert.equal(preparationRequests.length, 0);
            for (const selector of ['.tw-top [data-tw="prepare"]', '.tw-actions [data-tw="prepare"]']) {
                const trigger = workout.locator(selector);
                await trigger.tap();
                const dialog = page.locator('dialog.tide-workout-preparation:modal');
                await dialog.waitFor({ state: 'visible' });
                assert.equal(await dialog.getByRole('heading', { name: '训练准备与体感', exact: true }).count(), 1);
                assert.equal(await dialog.count(), 1);
                assert.equal(preparationRequests.length, 1);
                assert.equal(await dialog.locator('.md-modal-card,.tw-prepare-overlay').count(), 0);
                assert.equal(await dialog.locator('.twp-checks li').count(), 4);
                assert.deepEqual(await dialog.locator('.twp-chips').evaluateAll((groups) => groups.map(g => g.children.length)), [3, 4]);
                const pain = dialog.getByRole('slider');
                const reopened = !selector.startsWith('.tw-top');
                if (width === 390) {
                    assert.equal(await pain.getAttribute('aria-valuetext'), reopened ? '3 / 10' : '2 / 10');
                    assert.match(await dialog.locator('.twp-gear').innerText(), /当前范围所需器械：弹力带/);
                } else assert.equal(await pain.getAttribute('aria-valuetext'), reopened ? '1 / 10' : '未记录');
                await dialog.evaluate((node) => Promise.allSettled(node.getAnimations().map(a => a.finished)));
                const measured = await dialog.evaluate((card) => {
                    const r = card.getBoundingClientRect();
                    return { x: r.x, y: r.y, width: r.width, right: r.right, bottom: r.bottom, height: r.height,
                        fits: card.scrollWidth <= card.clientWidth + 1,
                        radius: Number.parseFloat(getComputedStyle(card).borderTopLeftRadius) };
                });
                assert.ok(measured.fits && measured.x >= -1 && measured.y >= -1 &&
                    measured.right <= width + 1 && measured.bottom <= height + 1);
                assert.ok(Math.abs(measured.width - Math.min(460, width)) <= 1);
                if (width <= 640) assert.ok(Math.abs(measured.bottom - height) <= 1 && measured.radius === 27);
                else assert.ok(Math.abs(measured.y * 2 + measured.height - height) <= 2 && measured.radius === 29);
                if (process.env.TIDE_AUDIT_CAPTURE === '1' && selector.startsWith('.tw-top') && [390, 820].includes(width)) {
                    await page.screenshot({ path: path.join(root, '.tmp', `tide-workout-rebuild/prepare-after${width}.png`),
                        animations: 'disabled', scale: 'css' });
                }
                await dialog.getByRole('button', { name: '微疲劳', exact: true }).tap();
                const note = dialog.getByRole('button', { name: '晨僵', exact: true });
                assert.equal(await note.getAttribute('aria-pressed'), String(reopened));
                if (reopened) {
                    await note.tap();
                    assert.equal(await note.getAttribute('aria-pressed'), 'false');
                }
                await note.tap();
                await pain.press('ArrowRight');
                assert.equal(await dialog.getByRole('button', { name: '晨僵', exact: true }).getAttribute('aria-pressed'), 'true');
                if (!selector.startsWith('.tw-top')) await page.goBack();
                else if (width === 531) await page.keyboard.press('Escape');
                else await dialog.getByRole('button', { name: '关闭', exact: true }).tap();
                await dialog.waitFor({ state: 'detached' });
                await page.waitForFunction(() => !(/** @type {any} */ (window)).navStack?._suppress);
                assert.equal(await trigger.evaluate((node) => node.ownerDocument.activeElement === node), true);
                assert.equal(new URL(page.url()).hash, '#/workout');
            }
            assert.equal(await snapshot(), before);
            assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('rehab_pro_theme_cfg') || '{}')), theme);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally {
            await context.close();
        }
    }
});

test('Tide native preparation delegates an explicit start to the real Workout owner', { timeout: 25000 }, async () => {
    const { context, page, workout, errors, outside } = await app(390, 844);
    try {
        await seedFree(page, '准备入口验证动作', 4);
        await workout.locator('.tw-top [data-tw="prepare"]').tap();
        const dialog = page.locator('dialog.tide-workout-preparation:modal');
        await dialog.waitFor();
        assert.equal((await session(page)).id, undefined);
        assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.db.history.length), 0);
        await dialog.getByRole('button', { name: '开始训练', exact: true }).tap();
        await dialog.waitFor({ state: 'detached' });
        await live(page).waitFor();
        assert.equal(new URL(page.url()).hash, '#/workout');
        const run = await session(page);
        assert.ok(run.id);
        await finished(page, run.id);
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, []);
    } finally {
        await context.close();
    }
});

test('Tide audit: Workout library creates and joins a real dose; picker handles the viewport inset', { timeout: 52000 }, async (t) => {
    const { context, page, workout, errors, outside } = await app(531, 890);
    try {
        await workout.locator('.tw-queue [data-tw="add"]').tap();
        const picker = page.getByTestId('training-action-picker');
        await picker.waitFor({ state: 'visible' });
        assert.equal(await picker.count(), 1);
        assert.equal(await page.locator('nav.md-nav-rail').getAttribute('inert'), '');
        await picker.getByTestId('training-picker-search').focus();
        await page.evaluate(() => {
            const viewport = window.visualViewport;
            if (!viewport) throw new Error('Visual viewport unavailable in the touch browser');
            Object.defineProperty(viewport, 'height', { configurable: true, value: innerHeight - 270 });
            viewport.dispatchEvent(new Event('resize'));
        });
        await page.waitForFunction(() => document.documentElement.dataset.v7Keyboard === 'visible' &&
            document.documentElement.style.getPropertyValue('--v7-keyboard-inset') === '270px');
        assert.equal(await page.locator('nav.md-nav-rail').isVisible(), false);
        const ime = await picker.evaluate((node) => {
            const shell = node.closest('dialog.tide-action-picker');
            const footer = shell?.querySelector('footer');
            return { viewport: window.visualViewport?.height, footerBottom: footer?.getBoundingClientRect().bottom };
        });
        t.diagnostic('Picker viewport: ' + JSON.stringify(ime));
        assert.ok(ime.footerBottom <= ime.viewport + 1, 'picker footer stays above the simulated keyboard');
        await page.evaluate(() => {
            const viewport = window.visualViewport;
            if (!viewport) throw new Error('Visual viewport unavailable in the touch browser');
            Reflect.deleteProperty(viewport, 'height');
            viewport.dispatchEvent(new Event('resize'));
        });
        await page.waitForFunction(() => document.documentElement.dataset.v7Keyboard === 'hidden');
        await page.goBack();
        await picker.waitFor({ state: 'detached' });
        assert.equal(new URL(page.url()).hash, '#/workout');
        assert.equal(await page.locator('nav.md-nav-rail').getAttribute('inert'), null);

        const catalog = workout.locator('.tw-library');
        await catalog.getByRole('button', { name: '新建动作', exact: true }).tap();
        const editor = page.getByTestId('training-dose-editor');
        await editor.waitFor({ state: 'visible' });
        await editor.locator('[data-item-field="name"]').fill('合成自定义训练测试');
        await editor.locator('[data-dose-fold="advanced"] > summary').tap();
        await editor.locator('[data-dose-choice="mode"][value="timed-set"]').tap();
        await editor.locator('[data-dose-field="setCount"]').fill('1');
        await editor.locator('[data-dose-field="setDurationSec"]').fill('35');
        await page.getByTestId('training-editor-save').tap();
        await editor.waitFor({ state: 'detached' });
        const search = catalog.getByRole('searchbox');
        await search.fill('合成自定义训练测试');
        const choice = catalog.locator('button.tw-library-row[data-tw-choice]').filter({ hasText: '合成自定义训练测试' });
        await choice.locator('b').tap();
        const details = page.getByRole('dialog', { name: '合成自定义训练测试', exact: true });
        await details.getByRole('button', { name: '导入至自由训练' }).tap();
        const preview = page.getByTestId('training-import-preview');
        await preview.waitFor({ state: 'visible' });
        assert.match(await preview.innerText(), /合成自定义训练测试/);
        await page.locator('[data-imp-commit]').tap();
        await preview.waitFor({ state: 'detached' });
        await workout.locator('#currentActionList .tw-draft-entry').filter({ hasText: '合成自定义训练测试' }).waitFor();
        const saved = await page.evaluate(() => {
            const data = (/** @type {any} */ (window)).data;
            const rows = data.db.actions.filter((entry) => entry.name === '合成自定义训练测试' && !entry.deleted);
            return rows.map((entry) => ({ library: Boolean(entry.libOnly), spec: entry.doseV2?.sets?.[0]?.common?.setDurationSec }))
                .sort((a, b) => Number(b.library) - Number(a.library));
        });
        assert.deepEqual(saved, [{ library: true, spec: 35 }, { library: false, spec: 35 }]);
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, []);
    } finally {
        await context.close();
    }
});

test('Tide audit: live set feedback follows the frozen sheet on phones and tablets without crossing groups', { timeout: 72000 }, async (t) => {
    const output = path.join(root, '.tmp', 'tide-set-feedback');
    await mkdir(output, { recursive: true });
    for (const [width, height] of [[390, 844], [820, 1180]]) {
        const { context, page, workout, errors, outside } = await app(width, height, {
            mode: 'tide', seed: '#43674d', colorMode: 'light'
        });
        try {
            const reference = await context.newPage();
            await reference.emulateMedia({ reducedMotion: 'reduce' });
            await reference.goto(origin + '/docs/rehab-today-tide/workout.html');
            await reference.locator('#libSearch').fill('壶铃直腿硬拉');
            await reference.locator('#libList .row').filter({ hasText: '壶铃直腿硬拉' }).tap();
            await reference.locator('#quickSheet[open]').getByRole('button', { name: '单独开练此项', exact: true }).tap();
            await reference.locator('#liveOverlay:not([hidden]) #liveRpeBtn').tap();
            const frozen = reference.locator('#quickSheet[open]');
            await frozen.waitFor({ state: 'visible' });
            const refPaper = await frozen.boundingBox();
            const refChips = await frozen.locator('.tideChips .tideChip').count();
            const refColumns = await frozen.locator('.tideGrid2').evaluate(el => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length);
            assert.equal(await frozen.locator('.tideGrid2 input').count(), 2);
            assert.equal(refChips, 10);
            await reference.screenshot({ path: path.join(output, 'frozen-' + width + '.png') });
            await reference.close();

            await seedFree(page, '合成双组反馈', 0, 2);
            await workout.locator('#playBtn').tap();
            await live(page).locator('[data-tw="complete"]').waitFor();
            const active = await session(page);
            const feedback = live(page).locator('[data-tw="feedback"]');
            const review = page.locator('#setReviewModal');
            await feedback.tap();
            await review.waitFor({ state: 'visible' });
            const realPaper = await review.locator('.tw-review-paper').boundingBox();
            assert.ok(refPaper && realPaper);
            assert.ok(Math.abs(refPaper.width - realPaper.width) <= 1);
            assert.ok(Math.abs(refPaper.x - realPaper.x) <= 1);
            assert.ok(Math.abs(refPaper.height - realPaper.height) <= 9);
            assert.ok(width <= 640 ? Math.abs(realPaper.y + realPaper.height - height) <= 1
                : Math.abs(realPaper.y * 2 + realPaper.height - height) <= 1);
            assert.equal(await review.locator('.tw-review-chips button').count(), refChips);
            const placement = await review.locator('.tw-review-grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length);
            assert.equal(placement, width <= 400 ? 1 : 2);
            assert.equal(placement, refColumns);
            t.diagnostic(width + 'px sheet heights (frozen / production): ' + refPaper.height + ' / ' + realPaper.height);
            await page.screenshot({ path: path.join(output, 'production-' + width + '.png') });

            await review.locator('[data-rpe="8"]').tap();
            await review.locator('#setReviewNote').fill('不得保存的第一组');
            await review.getByRole('button', { name: '关闭', exact: true }).tap();
            await review.waitFor({ state: 'hidden' });
            await page.waitForFunction(() => !(/** @type {any} */ (window)).navStack?._suppress);
            const buffer = () => page.evaluate(() =>
                (/** @type {any} */ (window)).data.db.actualSetsBuffer || []);
            assert.equal((await buffer()).length, 0, 'closing must not save first-group feedback');
            assert.equal((await session(page)).id, active.id);
            for (let rep = 1; rep <= 3; rep++) {
                await live(page).getByRole('button', { name: '完成本次 · ' + rep + '/3', exact: true }).tap();
            }
            const rest = live(page).getByRole('button', { name: '结束休息', exact: true });
            if (await rest.isVisible()) await rest.tap();
            await page.waitForFunction(() => {
                const run = (/** @type {any} */ (window)).trainingRuntime.getSession();
                return run?.phases?.[run.cursor]?.setIndex === 1 && run.phases[run.cursor].completion === 'user';
            });
            const second = await session(page);
            await feedback.tap();
            await review.waitFor({ state: 'visible' });
            assert.match(await review.locator('#setReviewTitle').textContent(), /合成双组反馈.*第2组/);
            assert.equal(await review.locator('#setReviewRpe').inputValue(), '');
            const rpe = review.getByRole('button', { name: '7 可控', exact: true });
            const rir = review.getByRole('button', { name: 'RIR 0', exact: true });
            await rpe.press('Enter');
            await rir.press('Enter');
            assert.equal(await rpe.getAttribute('aria-pressed'), 'true');
            assert.equal(await rir.getAttribute('aria-pressed'), 'true');
            await review.locator('#setReviewNote').fill('只保存第二组');
            await review.getByRole('button', { name: '保存本组反馈', exact: true }).tap();
            await review.waitFor({ state: 'hidden' });
            assert.deepEqual(await session(page), second, 'explicit feedback save does not change the active phase');
            assert.deepEqual((await buffer()).map(({ setIdx, rpe, rir, note }) => ({ setIdx, rpe, rir, note })),
                [{ setIdx: 2, rpe: 7, rir: 0, note: '只保存第二组' }]);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
            t.diagnostic(width + 'px reference / production: width ' + refPaper.width + ', alignment matched; only set 2 stored');
        } finally {
            await context.close();
        }
    }
});

test('Tide routine import: frozen pair rows preserve duplicate, missing-dose and replace contracts', { timeout: 60000 }, async () => {
    for (const [width, height] of [[390, 844], [820, 1180]]) {
        const { context, page, workout, errors, outside, prompts } = await app(width, height,
            { mode: 'tide', seed: '#43674d', colorMode: width === 820 ? 'dark' : 'light' });
        try {
            await seedFree(page, '审计导入前动作', 4);
            await page.evaluate(() => {
                const host = /** @type {any} */ (window);
                const d = host.trainingDosePure;
                host.data.db.routines = [{ id: 'import-audit', name: '合成剂量导入方案', updatedAt: Date.now(),
                    actions: [
                        { id: 'routine-ok', name: '合成完整时长', doseV2: d.createDoseV2({ mode: 'timed-set',
                            sets: [d.createSetSpec({ common: { setDurationSec: 16 }, restAfterSetSec: 0 })] }) },
                        { id: 'routine-missing', name: '合成缺量时长', doseV2: d.createDoseV2({ mode: 'timed-set',
                            sets: [d.createSetSpec({ common: { setDurationSec: null }, restAfterSetSec: 0 })] }) }
                    ]
                }];
                host.data.save();
            });
            await workout.locator('[data-tw-library="routine"]').tap();
            const invoke = () => workout.locator('[data-tw-routine]').first().tap();
            const sheet = page.locator('dialog.tide-import-sheet:modal');
            const draft = () => page.evaluate(() => {
                const data = (/** @type {any} */ (window)).data;
                return data.db.workoutDrafts.find(d => d.id === 'draft-free')?.items;
            });
            const initial = await draft();
            await invoke();
            await sheet.getByRole('heading', { name: /合成剂量导入方案/ }).waitFor();
            assert.equal(await sheet.locator('.tu-import-preview,.tu-item-card,.tu-task-shell').count(), 0);
            assert.equal(await sheet.locator('.ti-row').count(), 2);
            assert.match(await sheet.locator('.ti-row').nth(0).innerText(), /合成完整时长.*16\s*秒/s);
            assert.match(await sheet.locator('.ti-row').nth(1).innerText(), /待补充剂量/);
            assert.equal(await sheet.locator('.td-grip span').evaluate(el => el.getBoundingClientRect().width), 36);
            const box = await sheet.boundingBox();
            assert.ok(box && Math.abs(box.width - Math.min(460, width)) < 1);
            if (process.env.TIDE_AUDIT_CAPTURE === '1') await page.screenshot({
                path: path.join(root, '.tmp', 'tide-workout-rebuild', 'import-after' + width + '.png'),
                animations: 'disabled', scale: 'css'
            });
            await page.goBack();
            await sheet.waitFor({ state: 'detached' });
            assert.deepEqual(await draft(), initial);
            await invoke();
            await sheet.locator('[data-imp-commit]').tap();
            await sheet.waitFor({ state: 'detached' });
            await workout.locator('.tw-draft-entry').filter({ hasText: '合成完整时长' }).waitFor();
            const appended = await draft();
            assert.deepEqual(appended.map(item => item.name), ['审计导入前动作', '合成完整时长', '合成缺量时长']);
            assert.equal(appended[1].dose.sets[0].common.setDurationSec, 16);
            assert.ok(appended[2].validation.missingPaths.length > 0);
            await workout.locator('[data-tw-library="routine"]').tap();
            await invoke();
            await sheet.locator('[data-imp-commit]').waitFor();
            assert.equal(await sheet.locator('[data-imp-commit]').isDisabled(), true);
            await sheet.locator('[data-imp-dup="add-duplicate"]').tap();
            assert.equal(await sheet.locator('[data-imp-commit]').isDisabled(), false);
            assert.deepEqual(await draft(), appended);
            await sheet.locator('[data-imp-mode="replace"]').tap();
            await sheet.locator('[data-imp-commit]').tap();
            assert.match(await sheet.getByRole('alert').innerText(), /将替换当前 3 个动作/);
            assert.deepEqual(await draft(), appended);
            const [replaceRect, reviewRect] = await sheet.locator('.ti-actions button').evaluateAll(buttons =>
                buttons.map(button => {
                    const { top, bottom, height } = button.getBoundingClientRect();
                    return { top, bottom, height };
                }));
            assert.ok(reviewRect.top - replaceRect.bottom >= 6, 'replace and review must be separate controls');
            assert.ok(replaceRect.height >= 44 && reviewRect.height >= 44);
            await sheet.getByRole('button', { name: '返回核对', exact: true }).tap();
            assert.equal(await sheet.getByRole('alert').count(), 0);
            assert.deepEqual(await draft(), appended);
            await sheet.locator('[data-imp-commit]').tap();
            await sheet.getByRole('button', { name: /确认替换/ }).tap();
            await sheet.waitFor({ state: 'detached' });
            const replaced = await draft();
            assert.deepEqual(replaced.map(item => item.name), ['合成完整时长', '合成缺量时长']);
            assert.deepEqual(prompts, []);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally {
            await context.close();
        }
    }
});

test('Tide audit: live feedback Browser Back closes one layer and protects the real run', { timeout: 43000 }, async (t) => {
    const { context, page, workout, errors, outside, prompts } = await app(390, 844);
    try {
        await seedFree(page, '审计返回手动动作', 0);
        await workout.locator('#playBtn').tap();
        await live(page).locator('[data-tw="complete"]').waitFor();
        const active = await session(page);
        await live(page).locator('[data-tw="feedback"]').tap();
        const review = page.locator('#setReviewModal');
        await review.waitFor({ state: 'visible' });
        const historyEntries = await page.evaluate(() => history.length);
        const browserBack = () => page.evaluate(() => new Promise((resolve) => {
            window.addEventListener('popstate', () => requestAnimationFrame(() => resolve(undefined)), { once: true });
            history.back();
        }));
        await browserBack();
        const afterBack = await page.evaluate(() => {
            const host = /** @type {any} */ (window);
            return { open: !document.getElementById('setReviewModal')?.classList.contains('hidden'),
                top: host.navStack.top().id, length: history.length, hash: location.hash };
        });
        t.diagnostic('Live Back: ' + JSON.stringify({ ...afterBack, historyEntries }));
        assert.deepEqual(afterBack, { open: false, top: 'workout', length: historyEntries, hash: '#/workout' });
        assert.equal((await session(page)).id, active.id);

        await live(page).locator('[data-tw="feedback"]').tap();
        await review.waitFor({ state: 'visible' });
        await page.keyboard.press('Escape');
        await review.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => !(/** @type {any} */ (window)).navStack?._suppress);
        assert.equal((await session(page)).id, active.id);

        await live(page).locator('[data-tw="feedback"]').tap();
        await review.waitFor({ state: 'visible' });
        await review.locator('.md-modal-head button').tap();
        await review.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => !(/** @type {any} */ (window)).navStack?._suppress);
        await browserBack();
        assert.equal(await live(page).isVisible(), true);
        assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).navStack.top().id), 'workout');
        assert.equal(new URL(page.url()).hash, '#/workout', 'the guarded hash must not replay as a Today route');
        assert.equal((await session(page)).id, active.id);
        await live(page).locator('[data-tw="min"]').tap();
        const fab = page.locator('#quickRecordFab');
        const minibar = page.locator('.tw-minibar');
        await minibar.waitFor({ state: 'visible' });
        assert.equal(await fab.isVisible(), false);
        const dock = await page.locator('nav.md-nav-rail').boundingBox();
        assert.ok(dock && Math.abs(dock.width - 362) < 1.2, 'no dead FAB and no unused space in the minimized dock');
        await minibar.tap();
        await live(page).waitFor({ state: 'visible' });
        assert.equal((await session(page)).id, active.id);
        assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.db.history.length), 0);
        assert.deepEqual(prompts, []);
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, []);
    } finally {
        await context.close();
    }
});

test('Tide Dose editor: native responsive steppers, three actual modes, explicit save/reload and discard', { timeout: 95000 }, async () => {
    const cases = [
        { mode: 'timed-set', fields: [['setDurationSec', '17']] },
        { mode: 'repeated-hold', fields: [['reps', '3'], ['holdSec', '7']] },
        { mode: 'paced-reps', fields: [['reps', '4'], ['repDurationSec', '6']] }
    ];
    for (const [width, height] of [[390, 844], [820, 1180]]) {
        const { context, page, workout, errors, outside } = await app(width, height,
            { mode: 'tide', seed: '#43674d', colorMode: width === 820 ? 'dark' : 'light' });
        try {
            await seedFree(page, '审计剂量模式动作', 0);
            const open = workout.getByRole('button', { name: '编辑 审计剂量模式动作', exact: true });
            const sheet = page.locator('dialog.tide-dose-sheet:modal');
            const state = () => page.evaluate(() => {
                const data = (/** @type {any} */ (window)).data;
                const item = data.db.workoutDrafts.find((d) => d.id === 'draft-free')?.items?.[0];
                return item?.dose;
            });
            for (const { mode, fields } of cases) {
                await open.tap();
                await sheet.getByRole('heading', { name: /编辑剂量.*审计剂量模式动作/ }).waitFor();
                assert.equal(await sheet.locator('.tu-task-shell,.md-modal-card,.tu-editor-section').count(), 0);
                assert.equal(await sheet.locator('.td-grip span').evaluate(el => el.getBoundingClientRect().width), 36);
                const columns = await sheet.locator('.td-form > .td-grid').first().evaluate(el => (
                    getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length
                ));
                assert.equal(columns, width <= 400 ? 1 : 2);
                if (mode === 'paced-reps') {
                    const bounds = await sheet.boundingBox();
                    assert.ok(bounds && Math.abs(bounds.width - Math.min(width, 460)) < 1);
                    if (process.env.TIDE_AUDIT_CAPTURE === '1') {
                        await page.screenshot({ path: path.join(root, '.tmp', 'tide-workout-rebuild', 'dose-after' + width + '.png'),
                            animations: 'disabled', scale: 'css' });
                    }
                }
                await sheet.locator('[data-dose-fold="advanced"] > summary').tap();
                await sheet.locator('[data-dose-choice="mode"][value="' + mode + '"]').tap();
                assert.equal(await sheet.locator('[data-dose-choice="mode"][value="' + mode + '"]').getAttribute('aria-pressed'), 'true');
                for (const [key, value] of fields) await sheet.locator('[data-dose-field="' + key + '"]').fill(value);
                await sheet.locator('[data-dose-field="restAfterSetSec"]').fill('0');
                if (mode === 'paced-reps') {
                    await sheet.getByRole('button', { name: '保存剂量', exact: true }).tap();
                    await sheet.locator('.td-error[role="alert"]').waitFor();
                    await sheet.getByRole('button', { name: '不包含保持时间', exact: true }).tap();
                }
                await sheet.getByRole('button', { name: '保存剂量', exact: true }).tap();
                await sheet.waitFor({ state: 'detached', timeout: 3500 }).catch(async cause => {
                    const details = await sheet.locator('.td-error').allTextContents();
                    throw new Error(mode + ': ' + details.join(' / ') + '; page errors: ' + errors.join(' / '), { cause });
                });
                await page.waitForFunction(() => !(/** @type {any} */ (window)).navStack?._suppress);
                const saved = await state();
                assert.equal(saved.mode, mode);
                assert.equal(saved.sets[0].restAfterSetSec, 0);
                for (const [key, value] of fields) assert.equal(saved.sets[0].common[key], Number(value));
                if (mode === 'paced-reps') assert.equal(saved.sets[0].common.repDurationIncludesHold, false);
            }
            const before = await state();
            for (const dismiss of ['关闭', 'Back']) {
                await open.tap();
                await sheet.waitFor();
                await sheet.locator('[data-dose-field="reps"]').fill('12');
                if (dismiss === 'Back') await page.goBack();
                else await sheet.getByRole('button', { name: dismiss, exact: true }).tap();
                await sheet.waitFor({ state: 'detached' });
                await page.waitForFunction(() => !(/** @type {any} */ (window)).navStack?._suppress);
                assert.deepEqual(await state(), before);
                assert.equal(await open.evaluate(el => document.activeElement === el), true);
                assert.equal(new URL(page.url()).hash, '#/workout');
            }
            await page.reload({ waitUntil: 'domcontentloaded' });
            await workout.locator('.tw-hub').waitFor();
            assert.deepEqual(await state(), before);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally {
            await context.close();
        }
    }
});

test('Tide picker: history Back restores search, selection and focus before a real replacement and settlement', { timeout: 40000 }, async () => {
    const { context, page, workout, errors, outside } = await app(390, 844);
    try {
        await seedFree(page, '审计替换原项', 4);
        await page.evaluate(() => {
            const data = (/** @type {any} */ (window)).data;
            const choices = [{ id: 'audit-pick-one', name: '审计目标甲', work: 3 }, { id: 'audit-pick-two', name: '审计目标乙', work: 4 }];
            for (const choice of choices) {
                data.db.actions.push({ ...choice, nature: 'strength', phase: 'main', sets: 1, reps: 1,
                    repRest: 0, actionRest: 0, groupRest: 0, libOnly: true, deleted: false, updatedAt: Date.now() });
            }
            data.save();
        });
        const before = await page.evaluate(() => JSON.stringify((/** @type {any} */ (window)).data.db.workoutDrafts));
        await workout.locator('[data-tw="manage"]').tap();
        await page.getByRole('dialog', { name: '管理本次训练清单' }).getByRole('button', { name: /整理动作顺序与选择/ }).tap();
        const replace = workout.getByRole('button', { name: '替换 审计替换原项', exact: true });
        await replace.tap();
        const sheet = page.locator('dialog.tide-action-picker:modal');
        await sheet.getByRole('heading', { name: '替换动作', exact: true }).waitFor();
        const search = sheet.getByRole('searchbox');
        await search.fill('审计目标');
        const row = (name) => sheet.locator('[data-choice-id]', { hasText: name });
        await row('审计目标甲').locator('[data-picker-toggle]').tap();
        assert.equal(await row('审计目标甲').locator('[data-picker-toggle]').getAttribute('aria-pressed'), 'true');
        const detail = row('审计目标乙').locator('[data-picker-detail]');
        const toggle = row('审计目标乙').locator('[data-picker-toggle]');
        const [detailBox, toggleBox] = await Promise.all([detail.boundingBox(), toggle.boundingBox()]);
        assert.ok(detailBox && toggleBox && detailBox.width >= 44 && detailBox.height >= 44 && toggleBox.height >= 44);
        assert.ok(toggleBox.x - detailBox.x - detailBox.width >= 6, 'detail and select must be separate controls');
        await detail.tap();
        await sheet.getByRole('heading', { name: '审计目标乙', exact: true }).waitFor();
        await page.goBack();
        await sheet.getByRole('heading', { name: '替换动作', exact: true }).waitFor();
        assert.equal(await search.inputValue(), '审计目标');
        assert.equal(await row('审计目标甲').locator('[data-picker-toggle]').getAttribute('aria-pressed'), 'true');
        assert.equal(await detail.evaluate((button) => document.activeElement === button), true);
        assert.equal(await page.evaluate(() => JSON.stringify((/** @type {any} */ (window)).data.db.workoutDrafts)), before);
        await row('审计目标乙').locator('[data-picker-toggle]').tap();
        assert.equal(await sheet.locator('[data-picker-toggle][aria-pressed="true"]').count(), 1);
        assert.equal(await row('审计目标甲').locator('[data-picker-toggle]').getAttribute('aria-pressed'), 'false');
        await sheet.getByRole('button', { name: '确认替换', exact: true }).tap();
        await sheet.waitFor({ state: 'detached' });
        assert.deepEqual(await workout.locator('#currentActionList .tw-draft-entry strong').allTextContents(), ['审计目标乙']);
        assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.db.history.length), 0);
        await workout.locator('#playBtn').tap();
        await live(page).waitFor({ state: 'visible' });
        const { id } = await session(page);
        assert.ok(id);
        await finished(page, id);
        assert.equal(await page.evaluate((runId) => (/** @type {any} */ (window)).data.db.history
            .filter((record) => record.finalizeId === runId).length, id), 1);
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, []);
    } finally {
        await context.close();
    }
});

test('Tide plan hub keeps compact category rows, actual per-action controls and honest timed dose labels', {timeout: 45000}, async () => {
 for (const [width,height,mode] of /** @type {const} */ ([[320,844,'light'],[390,844,'light'],[390,844,'dark'],[820,1180,'dark']])) {
  const {context,page,workout,errors,outside}=await app(width,height,{mode:'tide',seed:'#43674d',colorMode:mode});
  try {
   await page.evaluate(()=> {
    const h=window;
    const base={mode:'hold',sets:3,reps:1,work:40,repRest:0,actionRest:60,groupRest:0};
    h.data.createDailyPlan({id:'visual-plan',date:h.data.logicalDateKey(),type:'custom',title:'膝关节稳定训练',source:'manual',items:[
      ['visual-r1','康复臀桥','todo'],['visual-s1','靠墙静蹲','todo'],['visual-r2','康复站姿提踵','todo'],['visual-s2','单腿硬拉','todo']
    ].map(([id,name,status])=>({id,name,status,category:'main',spec:id==='visual-s2'?{...base,mode:'reps',work:0,reps:8}:base}))},{save:true,render:true});
   });
   await nav(page,'today').tap(); await page.waitForFunction(()=>location.hash==='#/today');
   await nav(page,'workout').tap();
   await workout.locator('[data-tw-text="title"]').filter({hasText:'膝关节稳定训练'}).waitFor();
   assert.equal(await workout.locator('[data-tw-slot=queue] [data-tw-task]').count(),4);
   assert.deepEqual(await workout.locator('[data-tw-slot=queue] .tw-row').evaluateAll(rows=>rows.map(x=>x.dataset.twKind)),['recovery','strength','recovery','strength']);
   assert.equal(await workout.locator('[data-tw-slot=queue] .v7-workout-plan-row').count(),0);
   assert.deepEqual(await workout.locator('[data-tw-slot=queue] .tw-plan-duration').allTextContents(),Array(3).fill('约 4 分钟'));
   assert.equal(await workout.locator('.tw-plan-row[data-tw-first="true"]').count(),1);
   assert.equal(await workout.locator('.tw-plan-row').last().locator('.tw-plan-duration').count(),0);
   const measured = await workout.locator('.tw-plan-row').evaluateAll(rows=>rows.map(row=>{
      const r=row.getBoundingClientRect(), title=row.querySelector('.tw-plan-title b').getBoundingClientRect(),
        badge=row.querySelector('.tw-plan-title em').getBoundingClientRect(),
        action=row.querySelector('[data-tw-task]').getBoundingClientRect(),
        detail=row.querySelector('.tw-row-main > small').getBoundingClientRect();
      return {badgeInline: badge.width < row.querySelector('.tw-row-main').getBoundingClientRect().width,
        noClip:detail.bottom <= r.bottom+1, tap:action.width>=44&&action.height>=44};
   }));
   assert.ok(measured.every(x=>x.badgeInline&&x.noClip&&x.tap));
   await captureWorkout(page,'plan-hub-'+mode,width);
   assert.deepEqual(errors,[]); assert.deepEqual(outside,[]);
  } finally {await context.close();}
 }
});
