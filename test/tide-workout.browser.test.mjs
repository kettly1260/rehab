// @ts-nocheck
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    const full = path.resolve(root, pathname.slice(1) || 'index.html');
    const rel = path.relative(root, full);
    if (rel.startsWith('..') || path.isAbsolute(rel) || !existsSync(full) || !(await stat(full)).isFile()) {
        res.writeHead(404).end();
        return;
    }
    res.setHeader('Content-Type', mime[path.extname(full)] || 'application/octet-stream');
    createReadStream(full).pipe(res);
});
let browser, origin;
before(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
    ({ browser } = await launchAuditBrowser(chromium));
});
after(async () => {
    try { await browser?.close(); } finally {
        server.closeAllConnections();
        if (server.listening) await new Promise((resolve) => server.close(resolve));
    }
});

const dims = [[390, 844], [820, 1180], [1180, 820]];
async function isolatedPage(width, height) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await context.route('**/*', (route) => {
        return new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ status: 204 });
    });
    const page = await context.newPage();
    await page.addInitScript(() => {
        const canvasProto = CanvasRenderingContext2D.prototype;
        const stroke = canvasProto.stroke;
        window.__workoutWaveStrokes = 0;
        window.__clockObservers = 0;
        const Watch = MutationObserver;
        window.MutationObserver = class extends Watch {
            observe(target, options) {
                super.observe(target, options);
                if (target.id === 'mainTime' && !this.onClock) {
                    this.onClock = true;
                    window.__clockObservers += 1;
                }
            }
            disconnect() {
                super.disconnect();
                if (this.onClock) {
                    this.onClock = false;
                    window.__clockObservers -= 1;
                }
            }
        };
        canvasProto.stroke = function (...args) {
            if (this.canvas.matches('#workout .tw-ambient canvas')) window.__workoutWaveStrokes += 1;
            return Reflect.apply(stroke, this, args);
        };
    });
    const errors = [];
    const requests = [];
    page.setDefaultTimeout(11_000);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
        if (message.type() === 'error' || /Blocked aria-hidden/.test(message.text())) errors.push(message.text());
    });
    page.on('request', (request) => requests.push(new URL(request.url()).pathname));
    return { context, page, errors, requests };
}
async function shot(page, suffix) {
    if (process.env.TIDE_WORKOUT_CAPTURE !== '1') return;
    const dir = path.join(root, '.tmp', 'tide-workout');
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, suffix + '.png') });
}
const viewRequests = (requests) => requests.filter((request) => request.endsWith('/src/features/workout/tide-view.js'));
const dialRequests = (requests) => requests.filter((request) => request.endsWith('/src/features/workout/tide-progress.js'));
const waveRequests = (requests) => requests.filter((request) => /\/(?:today\/wave|effects\/tide-wave)\.js$/.test(request));
const activate = (page, name) => page.locator('.nav-item[onclick*="' + "'" + name + "'" + '"]').tap();

for (const [width, height] of dims) {
    test('Tide workout ' + width + '×' + height + ': one tree, exact mode scope, pause and return', { timeout: 45_000 }, async (t) => {
        const { context, page, errors, requests } = await isolatedPage(width, height);
        try {
            await page.goto(origin + '/index.html', { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7?.lifecycle?.activeId === 'today');
            assert.equal(viewRequests(requests).length, 0);
            await page.evaluate(() => {
                window.__tideInitialClock = document.getElementById('mainTime');
                window.__tideInitialLive = document.querySelector('[data-tw-owner="tide-live"]');
                window.__tideInitialTimer = document.getElementById('twTimerSurface');
                window.__tideInitialTimerParent = window.__tideInitialTimer.parentElement;
                window.theme.setPreset('tide');
                window.theme.setMode('light');
            });
            await activate(page, 'workout');
            const workout = page.locator('#workout.active.tide-workout');
            await workout.locator('.tw-hub').waitFor({ state: 'visible' });
            assert.equal(await page.evaluate(() =>
                document.querySelector('[data-tw-owner="tide-live"]') === window.__tideInitialLive &&
                document.getElementById('twTimerSurface') === window.__tideInitialTimer &&
                window.__tideInitialTimer.parentElement === window.__tideInitialTimerParent
            ), true, 'Tide execution surface exists before lazy feature mount and is never reparented');
            assert.equal(viewRequests(requests).length, 1);
            assert.equal(dialRequests(requests).length, 0);
            assert.equal(await page.evaluate(() => window.__clockObservers), 0);
            await page.waitForFunction(() => window.data._storageMode === 'idb');
            const cards = workout.locator('#currentActionList .tw-draft-entry:visible strong');
            const heading = workout.locator('[data-tw-text="title"]');
            const empty = workout.locator('[data-tw-text="freeEmpty"]');
            for (const [mode, label] of [['strength', '力量'], ['recovery', '康复']]) {
                const tab = workout.locator(`[data-tw-mode="${mode}"]`);
                await tab.tap();
                assert.equal(await tab.getAttribute('aria-selected'), 'true');
                assert.equal(await heading.innerText(), '自由训练 · ' + label);
                assert.equal(await empty.isVisible(), true);
                assert.match(await empty.innerText(), new RegExp('还没有' + label + '动作'));
                assert.equal(await workout.locator('.tw-actions button[data-tw] span:last-child').innerText(),
                    mode === 'strength' ? '补录力量' : '查看处方');
                assert.equal(await cards.count(), 0);
            }
            await workout.locator('[data-tw-mode="all"]').tap();
            assert.equal(await empty.isVisible(), false);
            assert.equal(await heading.innerText(), '自由训练');
            // Seed synthetic data only; every step that affects the live session is a visible tap.
            await page.evaluate(() => {
                const ms = Date.now();
                window.data.db.dailyPlans = [];
                window.data.db.workoutDrafts = [];
                window.data.db.actions = [
                    { id: 'tide-a', name: '测试动作甲', nature: 'strength', work: 4 },
                    { id: 'tide-b', name: '康复测试动作乙', nature: 'recovery', work: 7 },
                    { id: 'tide-c', name: '拉伸测试动作丙', nature: 'stretch', work: 4 }
                ].map((x) => ({ ...x, phase: 'main', sets: 1, reps: 1, repRest: 0, actionRest: 0, groupRest: 0, deleted: false, updatedAt: ms }));
                window.data.save();
            });
            await page.waitForFunction(() => document.querySelectorAll('#workout .tw-draft-entry[data-item-id]').length === 3);
            assert.match(await workout.locator('[data-tw-text="queueTitle"]').innerText(), /3 项/);
            const categoryRows = await workout.locator('#currentActionList .tw-draft-entry').evaluateAll(rows =>
                rows.map(row => ({ kind: row.dataset.twKind, text: row.querySelector('.tw-draft-kind')?.textContent,
                    path: row.querySelector('.tw-draft-emblem svg path')?.getAttribute('d'),
                    tint: getComputedStyle(row.querySelector('.tw-draft-emblem')).color })));
            assert.deepEqual(categoryRows.map(row => row.kind), ['strength','recovery','stretch']);
            assert.deepEqual(categoryRows.map(row => row.text), ['力量','康复','拉伸']);
            assert.equal(new Set(categoryRows.map(row => row.path)).size, 3);
            assert.notEqual(categoryRows[0].tint, categoryRows[1].tint);

            await page.waitForFunction(() => window.__workoutWaveStrokes >= 200);
            const visual = await page.evaluate(() => {
                const w = document.getElementById('workout');
                const rect = (s) => w.querySelector(s).getBoundingClientRect();
                const modes = [...w.querySelectorAll('.tw-modes button')].map((button) => ({ label: button.textContent, bounds: button.getBoundingClientRect().height }));
                const canvas = w.querySelector('.tw-ambient canvas');
                const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
                let visibleWaveSamples = 0;
                for (let i = 3; i < rgba.length; i += 76) if (rgba[i] > 30) visibleWaveSamples += 1;
                const log = rect('.tw-log button');
                const fab = document.getElementById('quickRecordFab').getBoundingClientRect();
                return {
                    visibleWaveSamples, waveIsDecoration: canvas.closest('.tw-ambient').getAttribute('aria-hidden') === 'true' &&
                        getComputedStyle(canvas).pointerEvents === 'none',
                    desktopLogClearance: fab.left - log.right,
                    modes, dualAction: Math.abs(rect('#playBtn').top - rect('.tw-actions [data-tw="prepare"]').top) < 3,
                    heroBeforeQueue: rect('.tw-hero').bottom <= rect('.tw-content').top + 2,
                    split: rect('.tw-library').left > rect('.tw-queue').left + 20 &&
                        Math.abs(rect('.tw-library').top - rect('.tw-queue').top) < 3,
                    noOverflow: document.documentElement.scrollWidth === document.documentElement.clientWidth,
                    noLegacyTree: !w.querySelector('.v7-workout-idle-shell,.v7-workout-running-context,#workoutPlanCard,.mode-tabs'),
                    singleClock: document.querySelectorAll('#mainTime').length === 1 && window.__tideInitialClock === document.getElementById('mainTime'),
                    canvasFits: rect('.tw-content').width >= innerWidth * .75
                };
            });
            assert.deepEqual(visual.modes.map((entry) => entry.label), ['全部', '力量', '康复', '有氧', '拉伸']);
            assert.ok(visual.modes.every((entry) => entry.bounds >= 44));
            assert.equal(visual.split, width >= 861, 'Frozen Tide uses a stacked tablet portrait and a split wide layout');
            assert.ok(visual.visibleWaveSamples >= 250, 'The shared canvas must contain a visible wave, not merely a mount marker');
            if (width >= 1024) assert.ok(visual.desktopLogClearance >= 8, 'Global FAB must not obscure the training log button');
            if (process.env.TIDE_WORKOUT_CAPTURE === '1') {
                t.diagnostic(`wave samples: ${visual.visibleWaveSamples}; FAB clearance: ${Math.round(visual.desktopLogClearance)}px`);
            }
            assert.equal(waveRequests(requests).length, 1, 'Workout must reuse the already-loaded Today wave module');
            for (const name of ['dualAction', 'heroBeforeQueue', 'noOverflow', 'noLegacyTree', 'singleClock', 'canvasFits', 'waveIsDecoration']) {
                assert.equal(visual[name], true, name);
            }
            const scrollProof = await workout.evaluate((el) => {
                const chrome = el.querySelector(':scope > .tide-chrome');
                const dock = document.querySelector('.md-nav-rail');
                const y = node => node?.getBoundingClientRect().top;
                const start = el.scrollTop;
                const top = y(chrome);
                const dockTop = y(dock);
                el.scrollTop = start + 160;
                const moved = el.scrollTop - start;
                const result = { moved, headerTravel: top - y(chrome), dockTravel: dockTop - y(dock),
                    appTopPadding: getComputedStyle(el.parentElement).paddingBlockStart };
                el.scrollTop = start;
                return result;
            });
            assert.ok(scrollProof.moved > 30);
            assert.ok(Math.abs(scrollProof.headerTravel - scrollProof.moved) <= 1, 'Tide header follows the actual page scroll');
            assert.equal(scrollProof.dockTravel, 0, 'Navigation stays in its original dock');
            assert.equal(scrollProof.appTopPadding, '0px', 'The header spacing must live with the Workout content');
            await shot(page, width + 'x' + height + '-hub');
            await workout.locator('[data-tw-mode="strength"]').tap();
            assert.deepEqual(await cards.allTextContents(), ['测试动作甲']);
            assert.equal(await workout.locator('#playBtn').getAttribute('aria-label'), '开始力量训练');
            await workout.locator('[data-tw-mode="recovery"]').tap();
            assert.deepEqual(await cards.allTextContents(), ['康复测试动作乙']);
            assert.equal(await workout.locator('#playBtn').getAttribute('aria-label'), '开始康复训练');
            assert.equal(await empty.isVisible(), false);
            assert.equal(await page.evaluate(() => window.workoutEngine?.supportsCanonicalIntent === true), true);
            const expectedNames = ['康复测试动作乙'];
            const expectedWork = [7];
            const idleWaveStrokes = await page.evaluate(() => window.__workoutWaveStrokes);
            await workout.locator('#playBtn').tap();
            await workout.locator('.tw-live:not([hidden])').waitFor({ state: 'visible' });
            assert.equal(await page.locator('#quickRecordFab').isVisible(), false);
            await page.getByTestId('training-runtime-phase').waitFor({ state: 'visible' });
            const session = await page.evaluate(() => {
                const run = window.trainingRuntime.getSession();
                return { id: run.runId, items: run.draftSnapshot.items.map((row) => row.name),
                    work: run.phases.filter((phase) => phase.kind === 'work').map((phase) => phase.durationSec),
                    clock: Number(document.getElementById('mainTime').textContent) };
            });
            assert.equal(await workout.locator('[data-tw-text="category"]').innerText(), '康复');
            assert.deepEqual(session.items, expectedNames);
            assert.deepEqual(session.work, expectedWork);
            assert.ok(session.clock >= expectedWork[0] - 1 && session.clock <= expectedWork[0]);
            assert.equal(await workout.locator('.tw-live').evaluate((node) => getComputedStyle(node).position), 'fixed');
            const atClock = (value) => page.waitForFunction((sec) => Number(document.getElementById('mainTime').textContent) === sec
                && document.querySelector('.tw-arc circle')?.getAttribute('stroke-dashoffset') === String(100 - Math.round(sec / 7 * 100)), value, { timeout: 4500 });
            await atClock(5);
            assert.equal(dialRequests(requests).length, 1);
            assert.equal(await page.evaluate(() => window.__clockObservers), 1);
            await shot(page, width + 'x' + height + '-live');
            assert.equal(await workout.locator('.tw-ambient').isVisible(), false);
            assert.equal(await page.evaluate(() => window.__workoutWaveStrokes), idleWaveStrokes, 'The live countdown must not repaint its hidden wave');
            await workout.locator('#playBtn').tap();
            await page.waitForFunction(() => window.workout.isPaused);
            const pausedArc = await workout.locator('.tw-arc circle').getAttribute('stroke-dashoffset');
            const pausedClock = await workout.locator('#mainTime').textContent();
            assert.equal(pausedArc, String(100 - Math.round(Number(pausedClock) / 7 * 100)));
            await workout.locator('[data-tw="min"]').tap();
            await page.locator('.tw-minibar').waitFor({ state: 'visible' });
            assert.equal(await page.evaluate(() => window.__clockObservers), 0);
            await activate(page, 'today');
            await page.locator('#today.active > .tide-chrome').waitFor({ state: 'attached' });
            assert.equal(await page.locator('.tide-chrome').count(), 1, 'Today receives the same header after leaving Workout');
            await page.waitForFunction(() => window.rehabV7.lifecycle.activeId === 'today');
            assert.equal(await page.evaluate(() => window.workout.isPaused && !window.workout._kbdBound), true);
            const tray = page.getByRole('complementary', { name: '正在进行的训练' });
            assert.ok(await tray.getByRole('button', { name: '继续', exact: true }).isVisible());
            assert.ok(await tray.getByRole('button', { name: '小窗', exact: true }).isVisible());
            await page.evaluate(() => {
                window.__trayPipCalls = 0;
                window.__originalTrayPip = window.workout.togglePip;
                window.workout.togglePip = () => { window.__trayPipCalls++; };
            });
            await tray.getByRole('button', { name: '小窗', exact: true }).tap();
            assert.equal(await page.evaluate(() => {
                window.workout.togglePip = window.__originalTrayPip;
                return window.__trayPipCalls;
            }), 1);
            await tray.getByRole('button', { name: '结束', exact: true }).tap();
            const stop = page.getByRole('dialog', { name: '结束本次训练？', exact: true });
            await stop.getByRole('button', { name: '继续训练', exact: true }).tap();
            await stop.waitFor({ state: 'hidden' });
            await tray.getByRole('button', { name: '继续', exact: true }).tap();
            await page.waitForFunction(() => !window.workout.isPaused);
            await tray.getByRole('button', { name: '暂停', exact: true }).tap();
            await page.waitForFunction(() => window.workout.isPaused);
            const trayClock = await page.locator('#workout #mainTime').textContent();
            await tray.getByRole('button', { name: '回到训练', exact: true }).tap();
            await workout.locator('.tw-live:not([hidden])').waitFor({ state: 'visible' });
            assert.equal(await page.evaluate(() => window.trainingRuntime.getSession()?.runId), session.id);
            assert.equal(await page.evaluate(() => window.workout.isPaused), true);
            await page.waitForFunction(() => window.__clockObservers === 1);
            assert.equal(await workout.locator('#mainTime').textContent(), trayClock);
            assert.equal(await workout.locator('.tw-arc circle').getAttribute('stroke-dashoffset'), String(100 - Math.round(Number(trayClock) / 7 * 100)));
            assert.equal(viewRequests(requests).length, 1);
            assert.equal(dialRequests(requests).length, 1);
            await workout.locator('#playBtn').tap();
            await page.waitForFunction((id) => !window.workout.isPlaying
                && window.data.db.history.some((row) => row.finalizeId === id), session.id, { timeout: 19_000 });
            const records = await page.evaluate((id) => window.data.db.history.filter((row) => row.finalizeId === id)
                .map((row) => row.actions.map((action) => action.name)), session.id);
            assert.deepEqual(records, [expectedNames]);
            assert.equal(await page.evaluate(() => window.__clockObservers), 0);
            assert.deepEqual(errors, []);
        } finally {
            await context.close();
        }
    });
}

test('Running and resting Workout can minimize without rebuilding the idle workbench', { timeout: 30_000 }, async () => {
    const { context, page, errors } = await isolatedPage(390, 844);
    try {
        await page.addInitScript(() => {
            window.__wakeRequests = 0;
            Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: {
                request() {
                    window.__wakeRequests++;
                    return new Promise((resolve, reject) => {
                        window.__denyWake = () => reject(new DOMException('Synthetic permission denial', 'NotAllowedError'));
                    });
                }
            } });
            localStorage.setItem('rehab_pro_universal_db', JSON.stringify({ schemaVersion: 1,
                actions: [{ id: 'tray-freeze', name: '缩小切换回归', nature: 'strength', mode: 'hold', work: 8,
                    sets: 2, reps: 1, repRest: 0, actionRest: 15, groupRest: 15 }],
                dailyPlans: [], history: [], routines: [], health: { rehabWeekly: [] }
            }));
        });
        await page.goto(origin + '/index.html#/workout', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' &&
            window.rehabV7?.lifecycle?.activeId === 'workout' && window.trainingUi && window.trainingRuntime);
        // Simulate dismissing the install notice while its own action still has focus.
        await page.waitForFunction(() => Boolean(window.pwaSupport));
        await page.evaluate(() => {
            window.__rehabInstallPrompt = { prompt() {} };
            window.dispatchEvent(new CustomEvent('rehab:install-prompt'));
        });
        const banner = page.locator('#appInstallBanner');
        await banner.getByRole('button').last().focus();
        await page.evaluate(() => window.pwaSupport.dismissInstall());
        assert.ok(await banner.evaluate(el => el.inert && !el.contains(document.activeElement)));
        await page.locator('#workout #playBtn').tap();
        const live = page.locator('#workout .tw-live');
        await page.getByTestId('training-runtime-phase').waitFor();
        const runId = await page.evaluate(() => {
            const render = window.trainingUi.renderWorkbench;
            window.__minimizedIdleRender = 0;
            window.trainingUi.renderWorkbench = (...a) => { window.__minimizedIdleRender++; return render(...a); };
            window.__tideLiveOwner = document.querySelector('[data-tw-owner="tide-live"]');
            window.__tideTimerParent = document.getElementById('twTimerSurface').parentElement;
            return window.trainingRuntime.getSession().runId;
        });
        const tray = page.getByRole('complementary', { name: '正在进行的训练' });
        const minimize = async () => {
            await live.locator('[data-tw="min"]').tap();
            await tray.waitFor();
            assert.match(await tray.locator('.tw-minibar-copy strong').innerText(), /缩小切换回归/);
            assert.match(await tray.locator('.tw-minibar-copy small').innerText(), /总用时/);
            assert.equal(await tray.locator('[data-tray="stop"] svg').count(), 1);
            assert.equal(await tray.locator('.tw-minibar-rail').isVisible(), true);
            await page.evaluate(() => window.dispatchEvent(new CustomEvent('training:draft-changed')));
            assert.equal(await page.evaluate(() => window.__minimizedIdleRender), 0);
            const elapsed = await page.evaluate(() => window.workout.totalSec);
            await page.waitForFunction(n => window.workout.totalSec > n, elapsed);
            assert.equal(await tray.locator('[data-tray="return"]').evaluate(el => document.activeElement === el), true);
            await tray.locator('.tw-minibar-copy').tap();
            await live.waitFor();
            assert.equal(await page.evaluate(() => window.trainingRuntime.getSession().runId), runId);
            assert.equal(await page.evaluate(() =>
                document.querySelector('[data-tw-owner="tide-live"]') === window.__tideLiveOwner &&
                document.getElementById('twTimerSurface').parentElement === window.__tideTimerParent
            ), true, 'Minimize and return preserve the native execution owner');
        };
        await minimize();
        assert.equal(await page.evaluate(() => window.__wakeRequests), 1, 'A pending wake lock must not block minimizing or retry every tick');
        await page.evaluate(() => window.__denyWake());
        await page.getByTestId('training-runtime-rest-plus').waitFor();
        await minimize();
        assert.equal(await page.evaluate(() => window.__wakeRequests), 1, 'A denied wake lock is not retried on each phase change');
        assert.equal(await live.locator('.tw-live-tools button > svg:visible').count(), 3);
        assert.equal(await live.locator('#playBtn > svg:visible').count(), 1);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Workout completes a timed session with no Web Speech API', { timeout: 30_000 }, async () => {
    const { context, page, errors } = await isolatedPage(390, 844);
    try {
        await page.addInitScript(() => {
            Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined });
            Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: undefined });
            localStorage.setItem('rehab_pro_universal_db', JSON.stringify({ schemaVersion: 1,
                actions: [{ id: 'no-native-speech', name: '无语音计时回归', nature: 'strength', mode: 'hold', work: 4,
                    sets: 2, reps: 1, repRest: 0, actionRest: 8, groupRest: 8 }],
                dailyPlans: [], history: [], routines: [], health: { rehabWeekly: [] }
            }));
        });
        await page.goto(origin + '/index.html#/workout', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' &&
            window.rehabV7?.lifecycle?.activeId === 'workout' && window.trainingUi && window.trainingRuntime);
        const pageRoot = page.locator('#workout');
        await pageRoot.locator('#playBtn').tap();
        await page.getByTestId('training-runtime-phase').waitFor();
        const run = await page.evaluate(() => window.trainingRuntime.getSession().runId);
        await pageRoot.locator('#playBtn').tap();
        await page.waitForFunction(() => window.workout.isPaused && document.querySelector('#workout').dataset.v7WorkoutState === 'paused');
        await pageRoot.locator('#playBtn').tap();
        await page.waitForFunction(() => !window.workout.isPaused && document.querySelector('#workout').dataset.v7WorkoutState === 'running');
        await page.getByTestId('training-runtime-rest-plus').waitFor();
        await pageRoot.locator('.tw-live [data-tw="min"]').tap();
        const tray = page.getByRole('complementary', { name: '正在进行的训练' });
        await tray.getByRole('button', { name: '回到训练' }).tap();
        await pageRoot.locator('.tw-live [data-tw="complete"]').tap();
        await page.waitForFunction((id) => !window.workout.isPlaying &&
            window.data.db.history.some(row => row.finalizeId === id), run, { timeout: 13000 });
        assert.equal(await page.evaluate(id => window.data.db.history.filter(row => row.finalizeId === id).length, run), 1);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Tide workout cold deep link loads exactly one view', { timeout: 30_000 }, async () => {
    const { context, page, errors, requests } = await isolatedPage(390, 844);
    try {
        await page.goto(origin + '/index.html#/workout', { waitUntil: 'domcontentloaded' });
        const root = page.locator('#workout.active.tide-workout');
        await root.locator('.tw-hub').waitFor({ state: 'visible' });
        assert.equal(await page.evaluate(() => window.rehabV7.lifecycle.activeId), 'workout');
        assert.equal(viewRequests(requests).length, 1);
        assert.equal(waveRequests(requests).length, 1);
        assert.equal(dialRequests(requests).length, 0);
        assert.equal(await root.locator('.tw-hub').count(), 1);
        const modes = root.getByRole('tablist', { name: '训练模式' });
        await modes.getByRole('tab', { name: '全部' }).focus();
        await page.keyboard.press('ArrowRight');
        assert.equal(await modes.getByRole('tab', { name: '力量' }).getAttribute('aria-selected'), 'true');
        await page.keyboard.press('Home');
        assert.equal(await modes.getByRole('tab', { name: '全部' }).getAttribute('aria-selected'), 'true');
        const library = root.getByRole('tablist', { name: '库分类' });
        await library.getByRole('tab', { name: '方案库' }).tap();
        assert.equal(await root.locator('.tw-search').isVisible(), false);
        await library.getByRole('tab', { name: '动作库' }).tap();
        assert.equal(await root.locator('.tw-search').isVisible(), true);
        await root.locator('.tw-principle').tap();
        await page.getByRole('dialog', { name: '已保存的康复处方' }).waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog', { name: '已保存的康复处方' }).waitFor({ state: 'hidden' });
        await root.locator('.tw-history > [data-tw="history"]').tap();
        await page.getByRole('dialog', { name: '训练历史', exact: true }).waitFor();
        assert.equal(new URL(page.url()).hash, '#/workout');
        await page.keyboard.press('Escape');
        await page.getByRole('dialog', { name: '训练历史', exact: true }).waitFor({ state: 'hidden' });
        const fab = page.locator('#quickRecordFab');
        assert.equal(await fab.count(), 1);
        assert.equal(await fab.getAttribute('aria-label'), '训练快捷操作');
        await fab.tap();
        const picker = page.getByRole('dialog', { name: '训练快捷操作' });
        await picker.waitFor({ state: 'visible' });
        assert.equal(await page.locator('#quickRecordSheet').isVisible(), false);
        assert.equal(await picker.locator('.tw-info-option').count(), 5);
        await picker.getByRole('button', { name: '关闭', exact: true }).tap();
        await picker.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement?.id === 'quickRecordFab');
        assert.deepEqual(errors, []);
    } finally {
        await context.close();
    }
});


test('Workout category stylesheet gates cold route mount and keeps the fallback operable', {timeout: 45000}, async () => {
    for (const fail of [false, true]) {
        const {context,page,requests} = await isolatedPage(390,844);
        let release;
        let signal;
        const requested = new Promise(resolve => { signal = resolve; });
        const gate = new Promise(resolve => { release = resolve; });
        try {
            await page.route('**/css-src/65-tide-workout-hub.css?*', async route => {
                signal();
                await gate;
                if (fail) await route.abort(); else await route.continue();
            });
            await page.goto(origin + '/index.html', {waitUntil:'domcontentloaded'});
            await page.waitForFunction(() => window.data?._readyState === 'ready' &&
                window.rehabV7?.lifecycle?.activeId === 'today');
            const path = '/css-src/65-tide-workout-hub.css';
            assert.equal(requests.filter(x=>x===path).length,0);
            await activate(page,'workout');
            await requested;
            assert.equal(await page.locator('#workout .tw-hub').count(),0,
                'Cold hub must not mount while route CSS is unresolved');
            release();
            const hub=page.locator('#workout.active .tw-hub');
            await hub.waitFor({state:'visible'});
            assert.equal(await page.locator('link[data-app-css="65-tide-workout-hub"][data-loaded="true"]').count(),fail?0:1);
            await hub.locator('[data-tw-mode="strength"]').tap();
            assert.equal(await hub.locator('[data-tw-mode="strength"]').getAttribute('aria-selected'),'true');
            assert.equal(await hub.locator('[data-tw-text="title"]').innerText(),'自由训练 · 力量');
            if (!fail) {
                await activate(page,'today');
                await page.waitForFunction(()=>window.rehabV7?.lifecycle?.activeId==='today');
                await activate(page,'workout');
                await hub.waitFor();
                assert.equal(requests.filter(x=>x===path).length,1);
            }
        } finally {
            release?.();
            await context.close();
        }
    }
});
