// @ts-nocheck
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const modes = [
    { mode: 'merge', width: 390, height: 844, allowed: ['archived', 'local-only'] },
    { mode: 'replace', width: 820, height: 1180, allowed: ['archived'] }
];

function archive(mode) {
    const db = {
        schemaVersion: 3, deviceId: 'archive-device',
        syncMeta: { pendingQueue: [{ id: 'must-not-import' }] },
        actions: [], routines: [], dailyPlans: [],
        history: [{ id: 'archived', dayKey: '2026-11-10', date: '2026-11-10', updatedAt: 1200, sets: 1 }],
        health: { aiAdviceChat: [{ id: 'archived-chat', role: 'user', content: '仅存在于备份', updatedAt: 1200 }] }
    };
    const checksum = createHash('sha256').update(JSON.stringify(db)).digest('hex');
    const buffer = Buffer.from(JSON.stringify({ db, checksum }));
    return mode === 'replace'
        ? { name: 'old.json.gz', mimeType: 'application/gzip', buffer: gzipSync(buffer) }
        : { name: 'old.json', mimeType: 'application/json', buffer };
}

test('Profile restores synthetic JSON and GZIP into durable app data only after confirmation', { timeout: 120_000 }, async () => {
    const server = createServer(async (req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        const file = url.pathname.slice(1) || 'index.html';
        if (!file.split('/').every(part => /^[a-z0-9_.-]+$/i.test(part) && !part.startsWith('.'))) return res.writeHead(404).end();
        const type = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css',
            '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' }[path.extname(file)] || 'application/octet-stream';
        try {
            const body = await readFile(file);
            res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
            res.end(body);
        } catch { res.writeHead(404).end(); }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const { mode, width, height, allowed } of modes) {
            const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
            const outbound = [];
            try {
                await ctx.route('**/*', async req => {
                    const url = new URL(req.request().url());
                    if (url.origin !== origin) {
                        if (['fetch', 'xhr'].includes(req.request().resourceType())) outbound.push(url.origin);
                        return req.abort();
                    }
                    return req.continue();
                });
                const page = await ctx.newPage();
                page.setDefaultTimeout(14000);
                const errors = [];
                page.on('pageerror', err => errors.push(err.message));
                await page.addInitScript(() => localStorage.setItem('storageVersion', '4'));
                const ready = async () => {
                    try { await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data?._storageMode === 'idb'); }
                    catch (error) {
                        const state = await page.evaluate(() => ({ ready: window.data?._readyState,
                            mode: window.data?._storageMode, version: localStorage.getItem('storageVersion'),
                            href: location.href, idb: Boolean(window.storageIdb), app: Boolean(window.rehabV7) }));
                        throw new Error(JSON.stringify({ state, errors }), { cause: error });
                    }
                };
                await page.goto(origin + '/#/profile');
                await ready();
                await page.evaluate(async () => {
                    const d = window.data;
                    d.db.deviceId = 'local-device';
                    d.db.history = [{ id: 'local-only', dayKey: '2026-11-09', date: '2026-11-09', updatedAt: 1400, sets: 1 }];
                    d.db.health.aiAdviceChat = [];
                    d.save({ sync: false, render: false });
                    await d.flush();
                    await window.adviceCollections.putMany([{ id: 'cold-local-chat', role: 'user', content: '旧本机对话', updatedAt: 1400 }]);
                });
                await page.locator('[data-profile-entry="backup"]:visible').first().tap();
                const pane = page.locator('[data-profile-backup]');
                await pane.waitFor();
                const before = async () => page.evaluate(async () => (await window.storageCollections.getAll()).map(row => row.id));
                const button = pane.locator(mode === 'merge' ? '#pfRestoreMergeBtn' : '#pfRestoreReplaceBtn');
                const confirm = page.locator('#pfConfirmLocalRestoreBtn');
                const chooseAndConfirm = async () => {
                    await pane.locator('#backupImportInput').setInputFiles(archive(mode));
                    await pane.getByText('校验和匹配。', { exact: true }).waitFor();
                    assert.deepEqual(await before(), ['local-only'], 'preflight does not write');
                    await button.tap();
                    await confirm.waitFor();
                    assert.deepEqual(await before(), ['local-only'], 'selecting a mode does not write');
                    await confirm.tap();
                };
                if (mode === 'merge') {
                    await page.evaluate(() => { window.data._dbWriteBlocked = true; });
                    await chooseAndConfirm();
                    await pane.getByText(/关闭其他标签页/).waitFor();
                    assert.equal(await pane.locator('#pfRestoreRefreshBtn').isVisible(), true);
                    assert.deepEqual(await before(), ['local-only'], 'write fence does not allow restore');
                    await page.evaluate(() => {
                        window.data._dbWriteBlocked = false;
                        localStorage.setItem('rehab_training_tab_lock', JSON.stringify({
                            tabId: 'synthetic-other-tab', runId: 'synthetic-foreign-run', epoch: 1,
                            updatedAt: Date.now(), expiresAt: Date.now() + 60_000
                        }));
                    });
                    await chooseAndConfirm();
                    await pane.getByText(/先结束训练/).waitFor();
                    assert.deepEqual(await before(), ['local-only'], 'fresh foreign training lease on Profile must block restore');
                    await page.evaluate(() => {
                        const lock = JSON.parse(localStorage.getItem('rehab_training_tab_lock'));
                        lock.expiresAt = Date.now() - 500;
                        localStorage.setItem('rehab_training_tab_lock', JSON.stringify(lock));
                        window.workout.isPlaying = true;
                        window.workout.isPaused = true;
                    });
                    await chooseAndConfirm();
                    await pane.getByText(/先结束训练/).waitFor();
                    assert.deepEqual(await before(), ['local-only'], 'a paused training must still block restore');
                    await page.evaluate(() => {
                        window.workout.isPlaying = false;
                        window.workout.isPaused = false;
                        window.sync._activeTarget = 'synthetic-real-sync-in-progress';
                    });
                    await chooseAndConfirm();
                    await pane.getByText(/正在同步或检查连接/).waitFor();
                    assert.deepEqual(await before(), ['local-only'], 'active sync must still block restore');
                    await page.evaluate(() => {
                        window.sync._activeTarget = '';
                        window.workout._legacyRunId = 'synthetic-residual-run-id';
                        window.data.activeRun = { runId: 'organizer-only', planId: 'expired' };
                    });
                }
                await chooseAndConfirm();
                const reload = pane.locator('#pfRestoreReloadBtn');
                await reload.waitFor();
                assert.deepEqual(await before(), ['local-only'], 'the old tab remains bound to the previous data');
                await reload.tap();
                await page.waitForFunction(() => window.storageIdb?.isLocalRestoreGeneration === true);
                await ready();
                const report = await page.evaluate(async () => ({
                    history: (await window.storageCollections.getAll()).map(r => r.id).sort(),
                    advice: (await window.adviceCollections.getAll()).map(r => r.id).sort(),
                    device: window.data.db.deviceId, sync: window.data.cfg.mode,
                    ring: (await (window.backup || await window.loadAppScript('backup').then(() => window.backup))
                        .listRingSnapshots()).some(row => row.source === 'pre-import')
                }));
                assert.deepEqual(report.history, allowed);
                assert.deepEqual(report.advice, mode === 'merge' ? ['archived-chat', 'cold-local-chat'] : ['archived-chat']);
                assert.equal(report.device, 'local-device');
                assert.equal(report.sync, 'none');
                assert.equal(report.ring, true);
                await page.evaluate(async () => {
                    const d = window.data;
                    d.db.history.push({ id: 'new-edit', dayKey: '2026-11-11', date: '2026-11-11', updatedAt: Date.now() });
                    d.save({ sync: false, render: false });
                    await d.flush();
                });
                await page.reload();
                await ready();
                assert.deepEqual((await before()).sort(), [...allowed, 'new-edit'].sort(), 'the restored app remains writable across reboot');
                if (mode === 'replace') {
                    await page.goto(origin + '/#/profile');
                    await page.locator('[data-profile-entry="backup"]:visible').first().tap();
                    await pane.locator('#pfBackupRefreshRingBtn').tap();
                    await pane.getByRole('button', { name: /恢复前回退快照/ }).first().tap();
                    await page.locator('#pfRingRestoreReplaceBtn').tap();
                    await confirm.tap();
                    await reload.tap();
                    await ready();
                    assert.deepEqual(await before(), ['local-only'], 'automatic rollback snapshot can be restored in the app');
                    assert.deepEqual(await page.evaluate(async () => (await window.adviceCollections.getAll()).map(row => row.id)), ['cold-local-chat']);
                }
                assert.deepEqual(errors, []);
                assert.deepEqual(outbound, []);
            } finally { await ctx.close(); }
        }
    } finally {
        await browser.close();
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});
