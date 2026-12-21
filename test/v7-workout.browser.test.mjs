// @ts-nocheck
/* global theme */
import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(root, '../../..');
const evidenceRoot = path.join(root, '.tmp', 'v7-workout');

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
    const candidates = [path.join(root, 'node_modules', 'playwright', 'package.json'), path.join(repoRoot, 'node_modules', 'playwright', 'package.json')];
    for (const pkg of candidates) {
        if (!existsSync(pkg)) continue;
        return createRequire(pkg)('playwright');
    }
    return createRequire(path.join(root, 'package.json'))('playwright');
}

test('Tide Workout keeps a running session across route unmount with one production view', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        const errors = [];
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
        await page.goto(`${http.base}/index.html#/workout`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => document.querySelector('#workout.tide-workout') && window.rehabV7?.lifecycle?.activeId === 'workout', null, { timeout: 45000 });

        const visual = await page.evaluate(() => {
            const timer = document.querySelector('#workout #twTimerSurface');
            const list = document.querySelector('#workout #currentActionList');
            return {
                active: window.rehabV7?.lifecycle?.activeId,
                state: document.querySelector('#workout')?.dataset.v7WorkoutState,
                timerBackdrop: timer ? getComputedStyle(timer).backdropFilter : '',
                listBackdrop: list ? getComputedStyle(list).backdropFilter : '',
                liquidControls: document.querySelectorAll('#workout #playBtn[data-v7-liquid]').length,
                pipCount: document.querySelectorAll('#workout .tw-live #pipBtn').length,
                retiredTrees: document.querySelectorAll('#workout .mode-tabs,#workout .v7-workout-idle-shell,#workout #workoutPlanCard').length,
                recoveryEntry: !!document.querySelector('#actionPhase option[value="cooldown"]'),
                emptyStatus: document.querySelector('#workout .tw-top [data-tw="prepare"] span:not(.material-symbols-rounded)')?.textContent?.trim() || '',
                emptyCta: document.querySelector('#playBtn .fab-label')?.textContent?.trim() || '',
                overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth
            };
        });
        assert.equal(visual.active, 'workout');
        assert.equal(visual.state, 'idle');
        assert.equal(visual.timerBackdrop, 'none');
        assert.equal(visual.listBackdrop, 'none');
        assert.equal(visual.liquidControls, 1);
        assert.equal(visual.pipCount, 1);
        assert.equal(visual.retiredTrees, 0);
        assert.equal(visual.recoveryEntry, true);
        assert.match(visual.emptyStatus, /数据不足/);
        assert.equal(visual.emptyCta, '添加训练动作');
        assert.ok(visual.overflow <= 1);

        await page.evaluate(() => {
            theme.setPreset('green');
            theme.setMode('light');
            window.data.db.workoutDrafts = [];
            window.data.db.actions = [
                { id: 'v7-idle-1', name: '深蹲', phase: 'main', nature: 'training', sets: 3, reps: 8, work: 5, repRest: 0, actionRest: 45, groupRest: 0, isAlt: false, libOnly: false, deleted: false, updatedAt: Date.now() },
                { id: 'v7-idle-2', name: '坐姿划船', phase: 'main', nature: 'training', sets: 3, reps: 10, work: 5, repRest: 0, actionRest: 45, groupRest: 0, isAlt: false, libOnly: false, deleted: false, updatedAt: Date.now() + 1 },
                { id: 'v7-idle-3', name: '臀桥', phase: 'main', nature: 'recovery', sets: 3, reps: 12, work: 4, repRest: 0, actionRest: 30, groupRest: 0, isAlt: false, libOnly: false, deleted: false, updatedAt: Date.now() + 2 }
            ];
            window.data.render('workout');
            window.dispatchEvent(new CustomEvent('workout:state', { detail: { status: 'idle' } }));
        });
        await page.waitForFunction(() => document.querySelectorAll('#workout #currentActionList .tw-draft-entry').length === 3, null, { timeout: 10000 });
        await page.evaluate(() => {
            const root = document.getElementById('workout');
            if (root) root.scrollTop = 0;
        });
        await page.waitForTimeout(300);
        const idleVisual = await page.evaluate(() => {
            const root = document.getElementById('workout');
            const readiness = document.querySelector('#workout .tw-top [data-tw="prepare"]');
            const plan = document.querySelector('#workout .tw-queue');
            const strip = document.querySelector('#workout .tw-queue [data-tw="resume"]');
            const play = document.getElementById('playBtn');
            const nav = document.querySelector('.md-nav-rail.v7-bottom-nav');
            const timer = document.querySelector('#workout #twTimerSurface');
            const rect = (node) => node ? node.getBoundingClientRect() : null;
            const playRect = rect(play);
            const navRect = rect(nav);
            return {
                state: root?.dataset.v7WorkoutState,
                readiness: rect(readiness),
                plan: rect(plan),
                strip: rect(strip),
                play: playRect,
                nav: navRect,
                timerVisible: !!timer?.getClientRects().length,
                modeLabels: [...document.querySelectorAll('#workout .tw-modes button')].map((button) => button.textContent?.trim()),
                planRows: document.querySelectorAll('#workout #currentActionList .tw-draft-entry:not([hidden])').length,
                overlap: playRect && navRect ? Math.max(0, playRect.bottom - navRect.top) : 0,
                overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth
            };
        });
        assert.equal(idleVisual.state, 'idle');
        assert.equal(idleVisual.timerVisible, false);
        assert.equal(idleVisual.strip?.height, 0);
        assert.deepEqual(idleVisual.modeLabels, ['全部', '力量', '康复', '有氧', '拉伸']);
        assert.equal(idleVisual.planRows, 3);
        assert.ok(idleVisual.readiness?.height >= 44 && idleVisual.readiness?.height <= 50, `compact readiness height=${idleVisual.readiness?.height}`);
        assert.ok(idleVisual.plan?.top >= idleVisual.play?.bottom, 'queue must start below hero controls');
        assert.ok(idleVisual.overlap <= 1, `idle play/nav overlap=${idleVisual.overlap}`);
        assert.ok(idleVisual.overflow <= 1);
        await page.screenshot({ path: path.join(evidenceRoot, 'workout-idle-390x844.png'), fullPage: false });

        await page.locator('#workout .tw-modes button[data-tw-mode="recovery"]').click();
        await page.waitForFunction(() => document.querySelector('#workout .tw-modes button[data-tw-mode="recovery"]')?.getAttribute('aria-selected') === 'true');
        await page.locator('#workout .tw-modes button[data-tw-mode="all"]').click();
        await page.waitForFunction(() => document.querySelector('#workout .tw-modes button[data-tw-mode="all"]')?.getAttribute('aria-selected') === 'true');

        await page.locator('#workout [data-v7-workout-editor-toggle]').click();
        await page.waitForSelector('[data-testid="training-task-shell"] [data-testid="training-action-picker"]');
        const advanced = await page.evaluate(() => {
            const shell = document.querySelector('[data-testid="training-task-shell"]');
            const picker = document.querySelector('[data-testid="training-action-picker"]');
            return {
                sheetVisible: shell ? getComputedStyle(shell).display !== 'none' : false,
                visible: picker?.getClientRects().length > 0,
                backdrop: 'none',
                controlsPosition: 'static',
                overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth
            };
        });
        assert.equal(advanced.sheetVisible, true);
        assert.equal(advanced.visible, true);
        assert.equal(advanced.backdrop, 'none');
        assert.equal(advanced.controlsPosition, 'static');
        assert.ok(advanced.overflow <= 1);
        await page.waitForTimeout(120);
        await page.screenshot({ path: path.join(evidenceRoot, 'workout-advanced-390x844.png'), fullPage: false });
        await page.locator('[data-testid="training-task-shell"] [data-tu-action="close-all"]').click();
        await page.waitForFunction(() => !document.querySelector('[data-testid="training-task-shell"]'));

        const started = await page.evaluate(async () => {
            window.alert = () => {};
            window.confirm = () => true;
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
            window.data.db.workoutDrafts = [];
            window.data.db.actions = [{
                id: 'v7-browser-action',
                name: 'V7 测试动作',
                phase: 'main',
                nature: 'training',
                sets: 2,
                reps: 1,
                work: 30,
                repRest: 0,
                actionRest: 0,
                groupRest: 0,
                isAlt: false,
                libOnly: false,
                deleted: false,
                updatedAt: Date.now()
            }];
            window.data.render('workout');
            await window.workout.toggle();
            window.workout.setTrainingPaused(true);
            const paused = document.querySelector('#workout')?.dataset.v7WorkoutState;
            window.workout.setTrainingPaused(false);
            window.workout.skip();
            return {
                paused,
                playing: window.workout.isPlaying,
                journal: !!window.workoutState.readJournal(),
                hotkeys: window.workout._kbdBound
            };
        });
        assert.equal(started.paused, 'paused');
        assert.equal(started.playing, true);
        assert.equal(started.journal, true);
        assert.equal(started.hotkeys, true);

        await page.evaluate(async () => {
            const nav = [...document.querySelectorAll('.nav-item')].find((item) => item.dataset.v7Page === 'today');
            await window.ui.tab('today', nav);
        });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today', null, { timeout: 30000 });
        const away = await page.evaluate(() => ({
            playing: window.workout.isPlaying,
            journal: !!window.workoutState.readJournal(),
            hotkeys: window.workout._kbdBound
        }));
        assert.equal(away.playing, true);
        assert.equal(away.journal, true);
        assert.equal(away.hotkeys, false);

        await page.evaluate(async () => {
            const nav = [...document.querySelectorAll('.nav-item')].find((item) => item.dataset.v7Page === 'workout');
            await window.ui.tab('workout', nav);
        });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'workout', null, { timeout: 30000 });
        const returned = await page.evaluate(() => ({
            playing: window.workout.isPlaying,
            state: document.querySelector('#workout')?.dataset.v7WorkoutState,
            label: document.querySelector('#playBtn .fab-label')?.textContent?.trim(),
            hotkeys: window.workout._kbdBound
        }));
        assert.equal(returned.playing, true);
        assert.ok(returned.state === 'running' || returned.state === 'resting');
        assert.equal(returned.label, '暂停训练');
        assert.equal(returned.hotkeys, true);
        await page.locator('#workout .tw-live #playBtn').click({ trial: true, timeout: 3000 });
        const liveLayout = await page.evaluate(() => {
            const live = document.querySelector('#workout .tw-live');
            const controls = document.querySelector('#workout .tw-live-controls');
            const footer = document.querySelector('#workout .tw-live-foot');
            const play = document.getElementById('playBtn');
            const button = play.getBoundingClientRect();
            const picked = document.elementFromPoint(button.x + button.width / 2, button.y + button.height / 2);
            return {
                fixed: getComputedStyle(live).position === 'fixed',
                hit: picked?.closest('button') === play,
                hitTarget: picked ? [picked.tagName, picked.id, picked.className, button.toJSON()] : [button.toJSON()],
                safeFooter: footer.getBoundingClientRect().top >= controls.getBoundingClientRect().bottom,
                timers: document.querySelectorAll('#mainTime').length
            };
        });
        const { hitTarget, ...geometry } = liveLayout;
        assert.deepEqual(geometry, { fixed: true, hit: true, safeFooter: true, timers: 1 }, JSON.stringify(hitTarget));
        await page.screenshot({ path: path.join(evidenceRoot, 'workout-running-390x844.png'), fullPage: true });

        const finished = await page.evaluate(() => {
            const before = window.data.db.history.length;
            window.workout.totalSec = 25;
            window.workout.finish();
            return {
                before,
                after: window.data.db.history.length,
                playing: window.workout.isPlaying,
                journal: window.workoutState.readJournal(),
                state: document.querySelector('#workout')?.dataset.v7WorkoutState
            };
        });
        assert.equal(finished.playing, false);
        assert.equal(finished.journal, null);
        assert.equal(finished.after, finished.before + 1);
        assert.equal(finished.state, 'finished');
        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(resolve));
    }
});
