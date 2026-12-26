// @ts-nocheck
import assert from 'node:assert/strict';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { stat, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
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

async function startServer(releaseRoot = root) {
    const port = await freePort();
    const server = createServer(async (req, res) => {
        try {
            const cleanUrl = (req.url || '/').split('?')[0];
            const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
            const fullPath = path.resolve(releaseRoot, rel);
            if (!fullPath.startsWith(releaseRoot) || !existsSync(fullPath)) {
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
            if (rel === 'sw.js') res.setHeader('Cache-Control', 'no-store');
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

test('O01-O09: SW precaches all training modules, offline full workflow runs, and active session defers SW update', async () => {
    const swSrc = readFileSync(path.join(root, 'sw.js'), 'utf8');
    const cacheNameMatch = swSrc.match(/const CACHE = ['"]([^'"]+)['"]/);
    assert.ok(cacheNameMatch, 'sw.js CACHE constant must exist');
    const cacheName = cacheNameMatch[1];
    const cacheVersion = cacheName.match(/-v(\d+)$/)?.[1];
    assert.ok(cacheVersion, 'SW cache must identify its release version');

    const stage = await mkdtemp(path.join(os.tmpdir(), 'rehab-workout-release-'));
    const releaseRoot = path.join(stage, 'public');
    await prepareWebRelease(root, releaseRoot);
    const http = await startServer(releaseRoot);
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    const consoleErrors = [];
    const pageErrors = [];

    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'allow' });
        const page = await context.newPage();
        page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
        page.on('pageerror', (e) => pageErrors.push(String(e)));

        await page.goto(`${http.base}/index.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab)
            && window.rehabV7?.lifecycle?.activeId === 'today' && !window.navStack?._suppress);

        // O01: Wait for SW active + controlled and verify all training-*.js precached
        await page.waitForFunction(async () => {
            if (!('serviceWorker' in navigator)) return false;
            const reg = await navigator.serviceWorker.ready;
            return Boolean(reg?.active && navigator.serviceWorker.controller);
        }, null, { timeout: 15000 });

        const cachedAssets = await page.evaluate(async (targetCache) => {
            const cache = await caches.open(targetCache);
            const keys = await cache.keys();
            return keys.map((req) => new URL(req.url).pathname + new URL(req.url).search);
        }, cacheName);

        for (const mod of ['workout-tab-lock.js', 'training-dose-pure.js', 'training-catalog-pure.js', 'training-migration-pure.js', 'training-compiler-pure.js', 'training-ui.js', 'training-runtime.js', 'src/features/workout/settlement-commit.js?v=' + cacheVersion]) {
            assert.ok(cachedAssets.some((k) => k.includes(mod)), `SW cache must include ${mod}`);
        }

        // Seed 1 library action while online, then go completely offline
        await page.evaluate(() => {
            const now = Date.now();
            window.data.db.actions = [{
                id: 'offline-act-1',
                name: '离线直腿抬高',
                category: 'recovery',
                phase: 'main',
                sets: 1,
                reps: 1,
                work: 0,
                repRest: 0,
                actionRest: 0,
                groupRest: 0,
                libOnly: true,
                deleted: false,
                updatedAt: now
            }];
            window.data.save();
            return window.data.saveAndBackup?.();
        });

        // O02-O05: Go offline -> reload -> verify Library, Picker, Dose Editor, Workbench, and Execution work completely offline
        await context.setOffline(true);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab)
            && window.rehabV7?.lifecycle?.activeId === 'today' && !window.navStack?._suppress);

        await page.locator('.nav-item[onclick*="\'workout\'"]').click();
        await page.waitForSelector('#workout.active');
        await page.locator('[data-v7-workout-editor-toggle]').click();
        await page.waitForSelector('[data-testid="training-action-picker"]');
        await page.locator('[data-choice-id]:has-text("离线直腿抬高") [data-picker-toggle]').first().click();
        await page.locator('[data-testid="training-picker-confirm"]').click();
        await page.waitForSelector('.tw-draft-entry:has-text("离线直腿抬高")');

        // Edit dose offline
        await page.locator('.tw-draft-entry').first().locator('[data-wb-edit]').last().click();
        await page.waitForSelector('[data-testid="training-dose-editor"]');
        await page.locator('[data-dose-fold="advanced"] > summary').click();
        await page.locator('[data-item-field="note"]').fill('离线编辑备注');
        await page.locator('[data-testid="training-editor-save"]').click();
        await page.waitForFunction(() => !document.querySelector('[data-testid="training-task-shell"]'));

        // Start offline workout & verify Journal v2 is recognized as recoverable by appUpdate (O06-O08 active-session update defer)
        await page.locator('#playBtn').click();
        await page.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        const updateDeferState = await page.evaluate(async () => {
            if (!window.appUpdate && window.loadAppScript) await window.loadAppScript('app-update');
            window.workoutState?.saveJournal?.();
            const j = window.workoutState?.readJournal?.();
            return {
                journalV2: j?.schemaVersion === 2,
                appUpdateRecognizes: Boolean(window.appUpdate?.isRecoverableSessionJournal?.(j)),
                blockReason: window.appUpdate?.getUpdateBlockReason?.() || ''
            };
        });
        assert.equal(updateDeferState.journalV2, true);
        assert.equal(updateDeferState.appUpdateRecognizes, true, 'O07: appUpdate must treat Journal v2 as active session and defer SW swap');
        assert.equal(updateDeferState.blockReason, 'active-session');

        // Complete offline workout. The visual end and durable write are distinct:
        // intentionally hold the actual persistence call, not a timer or fake record.
        assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(entry => entry.name.includes('src/features/workout/settlement-commit.js'))), false, 'No page request for settlement code before first settlement');
        const runId = await page.evaluate(async () => {
            const d = window.data;
            await d.flush();
            const runId = window.trainingRuntime.getSession().runId;
            const adapter = d.resolveStorageAdapter(), original = adapter.write;
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            const probe = window.__offlineO08Probe = { entered: false, release, restore: () => { adapter.write = original; } };
            adapter.write = async function (key, value, ...args) {
                if (key === d.DB_KEY && value.history?.some(h => h.finalizeId === runId)) {
                    probe.entered = true;
                    await gate;
                }
                return original.call(this, key, value, ...args);
            };
            return runId;
        });
        let afterFinish, pendingReceiptId;
        try {
            await page.locator('[data-testid="training-runtime-confirm-step"]').click();
            await page.waitForFunction(() => !window.workout?.isPlaying && window.__offlineO08Probe.entered,
                null, { timeout: 5000 });
            const during = await page.evaluate(() => ({
                pending: Boolean(window.workoutState?.readPendingSettlement?.()),
                pendingReceiptId: window.workoutState?.readPendingSettlement?.()?.record?.id,
                lazyLoaded: performance.getEntriesByType('resource').some(entry => entry.name.includes('src/features/workout/settlement-commit.js')),
                active: Boolean(window.appUpdate?.isRecoverableSessionJournal?.(window.workoutState?.readJournal?.())),
                blockReason: window.appUpdate?.getUpdateBlockReason?.(),
                histCount: (window.data?.db?.history || []).filter(h => !h.deleted).length
            }));
            assert.equal(during.active, true, 'O08: previous recovery journal remains until durable write');
            assert.equal(during.pending, true, 'O08: stopped run preserves its pending settlement intent');
            pendingReceiptId = during.pendingReceiptId;
            assert.ok(pendingReceiptId, 'O08: original receipt identity retained before durable save');
            assert.equal(during.lazyLoaded, true, 'First actual offline settlement loads the dedicated cached script');
            assert.equal(during.blockReason, 'pending-write', 'O08: a genuine pending persistence must still defer SW update');
            assert.equal(during.histCount, 1, 'O08: exactly one in-memory completion before releasing disk write');
            await page.evaluate(async () => {
                const probe = window.__offlineO08Probe;
                const pending = window.data._pendingPersistPromise;
                if (!pending) throw new Error('O08: pending write promise disappeared before release');
                probe.release();
                await pending;
            });
            await page.waitForFunction(() => !window.appUpdate?.getUpdateBlockReason?.(), null, { timeout: 5000 });
            afterFinish = await page.evaluate(async id => {
                const d = window.data;
                let durable;
                if (d._storageMode === 'idb') {
                    const db = await window.storageIdb.open();
                    const tx = db.transaction('history', 'readonly');
                    durable = await new Promise((resolve, reject) => {
                        const request = tx.objectStore('history').getAll();
                        request.onsuccess = () => resolve(request.result);
                        request.onerror = () => reject(request.error);
                    });
                } else durable = JSON.parse(localStorage.getItem(d.DB_KEY) || '{}').history || [];
                return {
                    blockReason: window.appUpdate?.getUpdateBlockReason?.() || '',
                    histCount: (d.db.history || []).filter(h => !h.deleted).length,
                    persisted: durable.filter(h => !h.deleted && h.finalizeId === id).length,
                    receiptIds: durable.filter(h => !h.deleted && h.finalizeId === id).map(row=>row.id),
                    lazyBytes: performance.getEntriesByType('resource').filter(entry=>entry.name.includes('src/features/workout/settlement-commit.js')).reduce((sum,entry)=>sum+entry.decodedBodySize,0),
                    journal: Boolean(window.workoutState.readJournal()), pending: Boolean(window.workoutState.readPendingSettlement())
                };
            }, runId);
        } finally {
            // Unblock even when an assertion fails; never leave a detached promise.
            await page.evaluate(() => {
                window.__offlineO08Probe?.release();
                window.__offlineO08Probe?.restore();
            }).catch(() => {});
        }
        assert.equal(afterFinish.journal, false);
        assert.equal(afterFinish.pending, false);
        assert.ok(afterFinish.lazyBytes > 0, 'Offline first settlement loads bytes from cache');
        console.log('first offline settlement loaded bytes', afterFinish.lazyBytes);
        assert.equal(afterFinish.persisted, 1, 'O08: completed run is durably present exactly once');
        assert.deepEqual(afterFinish.receiptIds, [pendingReceiptId]);
        assert.equal(afterFinish.blockReason, '', 'O08: active-session SW update block must clear after workout finishes');
        assert.equal(afterFinish.histCount, 1);

        assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('; ')}`);
        assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('; ')}`);
        await context.close();
    } finally {
        await browser.close();
        http.server.closeAllConnections();
        await new Promise(resolve=>http.server.close(resolve));
        await rm(stage,{recursive:true,force:true});
    }
});
