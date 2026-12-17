import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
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

async function seedFree(page, name, work) {
    await page.evaluate(({ label, duration }) => {
        const host = /** @type {any} */ (window);
        const data = host.data;
        data.db.dailyPlans = [];
        data.db.workoutDrafts = [];
        data.db.actions = [{ id: 'audit-free', name: label, nature: 'strength', phase: 'main',
            work: duration, sets: 1, reps: duration ? 1 : 3, repRest: 0, actionRest: 0, groupRest: 0,
            deleted: false, updatedAt: Date.now() }];
        data.save();
    }, { label: name, duration: work });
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
        await review.locator('summary').tap();
        await review.locator('[data-rpe="7"]').tap();
        await review.locator('[data-rir="2"]').tap();
        await review.locator('#setReviewNote').fill('合成复验反馈');
        await review.getByRole('button', { name: '保存', exact: true }).tap();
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

test('Tide audit: real cardio pause, route return, calibration and one saved record', { timeout: 65000 }, async (t) => {
    const { context, page, workout, errors, outside, prompts } = await app(531, 890,
        { mode: 'blue', seed: '#0061a4', colorMode: 'dark' });
    try {
        await workout.locator('[data-tw-mode="cardio"]').tap();
        await workout.locator('#cardioType').selectOption('cycling');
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
        await edit.getByRole('button', { name: /保存记录/ }).tap();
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

test('Tide audit: owned preparation reads data and preserves touch focus, Back and theme', { timeout: 90000 }, async () => {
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
                const dialog = page.getByRole('dialog', { name: '训练准备与体感', exact: true });
                await dialog.waitFor({ state: 'visible' });
                assert.equal(await dialog.count(), 1);
                assert.equal(preparationRequests.length, 1);
                assert.equal(await dialog.locator('.tw-prepare-checks li').count(), 4);
                if (width === 390) {
                    assert.match(await dialog.locator('.tw-prepare-overview').innerText(), /合成准备计划.*1 项待执行/s);
                    assert.match(await dialog.locator('.tw-prepare-metrics').innerText(), /今日已记疼痛\s*2 \/ 10/);
                    assert.match(await dialog.locator('.tw-prepare-metrics').innerText(), /所需器械（已填）\s*弹力带/);
                } else assert.match(await dialog.locator('.tw-prepare-metrics').innerText(), /今日已记疼痛\s*未记录/);
                const measured = await dialog.locator('.md-modal-card').evaluate((card) => {
                    const r = card.getBoundingClientRect();
                    return { x: r.x, y: r.y, right: r.right, bottom: r.bottom,
                        fits: card.scrollWidth <= card.clientWidth + 1,
                        radius: Number.parseFloat(getComputedStyle(card).borderTopLeftRadius) };
                });
                assert.ok(measured.fits && measured.x >= -1 && measured.y >= -1 &&
                    measured.right <= width + 1 && measured.bottom <= height + 1);
                assert.ok(measured.radius >= 24, 'Workout-owned generated Tide shape');
                if (process.env.TIDE_AUDIT_CAPTURE === '1' && selector.startsWith('.tw-top') && [390, 820].includes(width)) {
                    await page.screenshot({ path: path.join(root, '.tmp', `audit-workout-prepare-${width}x${height}.png`),
                        animations: 'disabled', scale: 'css' });
                }
                if (selector.startsWith('.tw-top')) await dialog.getByRole('button', { name: '返回训练', exact: true }).tap();
                else await page.goBack();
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
            const shell = node.closest('.tu-task-shell');
            const footer = shell?.querySelector('.tu-shell-footer');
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
        await editor.locator('[data-dose-field="mode"]').selectOption('timed-set');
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
