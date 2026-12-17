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
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('dialog', async (dialog) => {
        prompts.push(dialog.message());
        await dialog.accept();
    });
    await page.goto(origin + '/index.html#/workout', { waitUntil: 'domcontentloaded' });
    const workout = page.locator('#workout.active.tide-workout');
    await workout.locator('.tw-hub').waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
        const host = /** @type {any} */ (window);
        return host.data?._readyState === 'ready' && Boolean(host.trainingRuntime && host.workoutTabLock);
    });
    return { context, page, workout, outside, errors, prompts, preparationRequests };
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
    await page.locator('#workout .tu-item-card:visible').filter({ hasText: name }).waitFor({ state: 'visible' });
}

const nav = (page, id) => page.locator('.nav-item[data-v7-page="' + id + '"]');
const live = (page) => page.locator('#workout.active .tw-live:not([hidden])');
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
            assert.equal(await workout.locator('[data-tw="rx"]').isVisible(), false);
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
                await workout.locator('.tw-planpick summary').tap();
                await workout.getByRole('button', { name: '合成准备计划', exact: true }).tap();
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
                if (width === 390) {
                    assert.equal(await pain.getAttribute('aria-valuetext'), '2 / 10');
                    assert.match(await dialog.locator('.twp-gear').innerText(), /当前范围所需器械：弹力带/);
                } else assert.equal(await pain.getAttribute('aria-valuetext'), '未记录');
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
                await dialog.getByRole('button', { name: '晨僵', exact: true }).tap();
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
        const fab = page.locator('#quickRecordFab');
        await fab.tap();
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
        const choice = catalog.locator('.tw-row').filter({ hasText: '合成自定义训练测试' });
        await choice.locator('[data-tw-choice]').tap();
        const preview = page.getByTestId('training-import-preview');
        await preview.waitFor({ state: 'visible' });
        assert.match(await preview.innerText(), /合成自定义训练测试/);
        await page.locator('[data-imp-commit]').tap();
        await preview.waitFor({ state: 'detached' });
        await workout.locator('#currentActionList .tu-item-card').filter({ hasText: '合成自定义训练测试' }).waitFor();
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
            await workout.locator('.tu-item-card').filter({ hasText: '合成完整时长' }).waitFor();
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
            await sheet.waitFor({ state: 'detached' });
            const replaced = await draft();
            assert.deepEqual(replaced.map(item => item.name), ['合成完整时长', '合成缺量时长']);
            assert.equal(prompts.length, 1);
            assert.match(prompts[0], /将替换当前 3 个动作/);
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
            const manage = workout.locator('.tw-manage summary');
            await manage.tap();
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
        await workout.locator('.tw-manage summary').tap();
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
        assert.deepEqual(await workout.locator('#currentActionList .tu-item-card strong').allTextContents(), ['审计目标乙']);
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
