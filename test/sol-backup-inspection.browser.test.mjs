// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const origin = 'http://127.0.0.1:38517';
const html = `<!doctype html><meta charset="utf-8"><title>Isolated backup inspection</title>
<input id="fixture" type="file" onchange="backup.importFile(event)">
<script>
const rejectWrite = () => { window.writes++; throw new Error('unexpected data write'); };
window.writes = 0;
window.data = { db: { history: [{id:'original'}] }, save: rejectWrite, flush: rejectWrite, normalizeDb: rejectWrite };
window.adviceCollections = { clear: rejectWrite, putMany: rejectWrite };
window.ai = { init: rejectWrite };
window.sync = { scheduleAutoPush: rejectWrite };
window.alert = (message) => window.result = message;
</script>
<script type="module" src="/backup-import-pure.js"></script><script src="/backup.js" defer></script>`;

test('Sol backup inspection: actual browser reads old archive without touching data, storage or network', { timeout: 18000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        const unexpected = [];
        const allowed = new Map([['/', { body: html, contentType: 'text/html' }]]);
        for (const file of ['backup.js', 'backup-import-pure.js']) {
            const body = await readFile(new URL(`../${file}`, import.meta.url));
            allowed.set(`/${file}`, { body, contentType: 'text/javascript' });
        }
        await context.route('**/*', (route) => {
            const url = new URL(route.request().url());
            const file = url.origin === origin && allowed.get(url.pathname);
            if (file) return route.fulfill(file);
            unexpected.push(`${url.origin}${url.pathname}`);
            return route.abort();
        });
        const page = await context.newPage();
        await page.goto(origin + '/');
        await page.waitForFunction(() => window.backup && window.backupImportPure);
        const input = page.locator('input');
        await input.setInputFiles({ name: 'synthetic-old-backup', mimeType: 'application/octet-stream',
            buffer: gzipSync(JSON.stringify({ history: [{ duration: 0 }], health: { aiAdviceChat: [{ content: 'fixture' }] } })) });
        await page.waitForFunction(() => window.result?.includes('暂停覆盖导入'));
        assert.deepEqual(await page.evaluate(async () => ({
            history: window.data.db.history, writes: window.writes,
            databaseCount: (await indexedDB.databases()).length, localCount: localStorage.length,
        })), { history: [{ id: 'original' }], writes: 0, databaseCount: 0, localCount: 0 });
        assert.deepEqual(unexpected, []);
        await context.close();
    } finally { await browser.close(); }
});

test('Sol backup settings: phone and tablet touch UI inspect and rehearse isolated recovery', { timeout: 85000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const root = fileURLToPath(new URL('../', import.meta.url));
        const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
            '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
        const assets = new Map();
        const devices = [{ name: 'phone', widths: [{ width: 390, height: 844 }] },
            { name: 'tablet', widths: [{ width: 820, height: 1180 }, { width: 1180, height: 820 }] }];
        for (const { name, widths } of devices) {
            const context = await browser.newContext({ viewport: widths[0], isMobile: true, hasTouch: true, serviceWorkers: 'block' });
            const external = [];
            await context.route('**/*', async (route) => {
                const url = new URL(route.request().url());
                const key = url.pathname;
                const file = path.resolve(root, '.' + key);
                if (url.origin !== origin || path.relative(root, file).startsWith('..')) {
                    if (['fetch', 'xhr'].includes(route.request().resourceType())) external.push(url.origin);
                    return route.abort();
                }
                try {
                    if (!assets.has(key)) assets.set(key, await readFile(file));
                    return route.fulfill({ body: assets.get(key), contentType: mime[path.extname(file)] || 'application/octet-stream' });
                } catch { return route.fulfill({ status: 404 }); }
            });
            const page = await context.newPage();
            page.setDefaultTimeout(8000);
            const errors = [];
            page.on('pageerror', (err) => errors.push(err.message));
            await page.goto(origin + '/index.html');
            const openBackupSettings = async (tab = page) => {
                await tab.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7);
                await tab.locator('.nav-item[data-v7-page="profile"]').tap();
                await tab.getByRole('button', { name: /设备与同步/ }).tap();
                await tab.getByRole('button', { name: /检查备份/ }).waitFor();
            };
            await openBackupSettings();
            const trigger = page.getByRole('button', { name: /检查备份/ });
            await page.evaluate(() => { window.__solBackupBefore = JSON.stringify(window.data.db.history); });
            for (const [index, viewport] of widths.entries()) {
                if (index) await page.setViewportSize(viewport);
                await trigger.scrollIntoViewIfNeeded();
                const box = await trigger.boundingBox();
                assert.ok(box && box.width > 20 && box.x >= -1 && box.x + box.width <= viewport.width + 1, `${name}: ${JSON.stringify(box)}`);
                const choosing = page.waitForEvent('filechooser');
                await trigger.tap();
                const chooser = await choosing;
                const outcome = page.waitForEvent('dialog', async (dialog) => { await dialog.accept(); return true; });
                const buffer = index
                    ? Buffer.from('{"db":[]}')
                    : gzipSync(JSON.stringify({ history: [{ duration: 0 }], health: { aiAdviceChat: [{ content: 'fixture' }] } }));
                await chooser.setFiles({ name: 'synthetic-old-backup', mimeType: 'application/octet-stream', buffer });
                const dialog = await outcome;
                assert.match(dialog.message(), index ? /检查未通过，原数据未更改/ : /暂停覆盖导入。原数据未更改/);
                assert.equal(await page.evaluate(() => JSON.stringify(window.data.db.history) === window.__solBackupBefore), true);
            }
            const attach = (tab = page) => tab.evaluate(async () => {
                const { mountProfileRestorePilot } = await import('/test/fixtures/sol-profile-restore-pilot.mjs');
                window.__isolatedPilot = await mountProfileRestorePilot();
            });
            const snapshot = () => page.evaluate(() => window.__isolatedPilot.read());
            const select = async (buffer, label, tab = page) => {
                const picking = tab.waitForEvent('filechooser');
                await tab.getByRole('button', { name: /检查备份/ }).tap();
                await (await picking).setFiles({ name: label, mimeType: 'application/octet-stream', buffer });
            };
            const normal = gzipSync(JSON.stringify({ history: [{ duration: 0 }], health: { weeklyGoalSessions: 0, aiAdviceChat: [{}] } }));
            const pilotDialog = page.getByRole('dialog').filter({ hasText: '隔离恢复确认' });
            await attach();
            await select(normal, 'synthetic-cancel.gz');
            await pilotDialog.getByRole('button', { name: '取消' }).tap();
            await page.getByRole('status').filter({ hasText: '已取消，未改动测试数据' }).waitFor();
            assert.deepEqual(await snapshot(), { revision: 0, snapshot: null });
            await select(Buffer.from('{"db":[]}'), 'synthetic-invalid.json');
            await page.getByRole('status').filter({ hasText: '备份检查未通过' }).waitFor();
            assert.deepEqual(await snapshot(), { revision: 0, snapshot: null });
            await select(normal, 'synthetic-confirm.gz');
            await pilotDialog.getByRole('button', { name: '确认隔离恢复' }).tap();
            await page.getByRole('status').filter({ hasText: '隔离恢复已完成' }).waitFor();
            const saved = await snapshot();
            assert.equal(saved.revision, 1);
            assert.equal(saved.snapshot.health.weeklyGoalSessions, 0);
            assert.equal(saved.snapshot.history[0].duration, 0);
            assert.equal(await page.evaluate(() => JSON.stringify(window.data.db.history) === window.__solBackupBefore), true);
            await page.reload();
            await openBackupSettings();
            await attach();
            assert.deepEqual(await snapshot(), saved);

            // Two real Profile surfaces now race to confirm different backups.
            const nextTab = await context.newPage();
            nextTab.setDefaultTimeout(8000);
            nextTab.on('pageerror', (err) => errors.push(err.message));
            await nextTab.setViewportSize(widths.at(-1));
            await nextTab.goto(origin + '/index.html');
            await openBackupSettings(nextTab);
            await attach(nextTab);
            const normalWrite = await page.evaluate(async () => {
                const adapter = window.__oldRecovery = await window.__isolatedPilot.bind();
                const { revision, snapshot } = await adapter.read();
                snapshot.health.aiAdviceChat.push({ id: 'working', content: 'fixture' });
                return adapter.writeWorking(snapshot, revision);
            });
            assert.equal(normalWrite.ok, true);
            assert.equal((await snapshot()).snapshot.health.aiAdviceChat.length, 2);

            await select(normal, 'synthetic-stale.gz');
            await pilotDialog.getByRole('button', { name: '确认隔离恢复' }).waitFor();
            const empty = gzipSync(JSON.stringify({ history: [], health: { weeklyGoalSessions: 1, aiAdviceChat: [] } }));
            await select(empty, 'synthetic-newer.gz', nextTab);
            await nextTab.getByRole('dialog').filter({ hasText: '隔离恢复确认' })
                .getByRole('button', { name: '确认隔离恢复' }).tap();
            await nextTab.getByRole('status').filter({ hasText: '隔离恢复已完成' }).waitFor();
            await page.bringToFront();
            await pilotDialog.getByRole('button', { name: '确认隔离恢复' }).tap();
            await page.getByRole('status').filter({ hasText: '已有更新的恢复，未覆盖' }).waitFor();
            const staleWrite = await page.evaluate(async () => {
                const adapter = window.__oldRecovery;
                const { revision, snapshot } = await adapter.read();
                try { return await adapter.writeWorking(snapshot, revision); }
                finally { adapter.close(); }
            });
            assert.deepEqual(staleWrite, { ok: false, reason: 'stale_domain' });
            const newest = await snapshot();
            assert.deepEqual(newest.snapshot.history, []);
            assert.deepEqual(newest.snapshot.health.aiAdviceChat, []);
            assert.equal(newest.snapshot.health.weeklyGoalSessions, 1);
            await page.reload();
            await openBackupSettings();
            await attach();
            assert.deepEqual(await snapshot(), newest);
            assert.deepEqual(errors, [], name);
            assert.deepEqual(external, [], name);
            await context.close();
        }
    } finally { await browser.close(); }
});

test('Sol restore domains: phone and tablet switch only verified generations without old-tab writes', { timeout: 45000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
            <h1>隔离恢复切换演练</h1><label>合成备份<select><option value="one">一条训练</option><option value="empty">空训练集合</option></select></label>
            <button data-prepare>准备恢复</button><button data-activate>确认切换</button><p role="status"></p>
            <script src="/storage/idb.js"></script><script type="module" src="/test/fixtures/sol-recovery-domains-browser.mjs"></script>`;
        const assets = new Map([['/domains', { body: html, contentType: 'text/html' }]]);
        for (const f of ['storage/idb.js', 'storage/backup-recovery.js', 'storage/recovery-domains.js', 'backup-import-pure.js',
            'test/fixtures/sol-recovery-domains-browser.mjs']) {
            assets.set('/' + f, { body: await readFile(new URL(`../${f}`, import.meta.url)), contentType: 'text/javascript' });
        }
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
            const outside = [];
            await context.route('**/*', (route) => {
                const url = new URL(route.request().url());
                const file = url.origin === origin && assets.get(url.pathname);
                if (file) return route.fulfill(file);
                outside.push(url.origin);
                return route.abort();
            });
            const open = async () => {
                const page = await context.newPage();
                page.setDefaultTimeout(5500);
                await page.goto(origin + '/domains');
                await page.waitForFunction(() => document.documentElement.dataset.ready === '1');
                return page;
            };
            const old = await open();
            await old.evaluate(() => window.putLegacy());
            const active = await open();
            const prepare = async (page, variant) => {
                await page.bringToFront();
                await page.getByLabel('合成备份').selectOption(variant);
                await page.getByRole('button', { name: '准备恢复' }).tap();
                await page.getByRole('status').filter({ hasText: '已准备，未切换' }).waitFor();
            };
            const activate = async (page, succeeds) => {
                await page.bringToFront();
                await page.getByRole('button', { name: '确认切换' }).tap();
                await page.getByRole('status').filter({ hasText: succeeds ? '已切换到独立恢复库' : '原恢复库不变' }).waitFor();
            };
            await prepare(active, 'one');
            assert.deepEqual(await active.evaluate(() => window.attemptReject()), { ok: false, reason: 'unverified_candidate' });
            assert.equal(await active.evaluate(async () => { await window.adopt(); return window.boundRead(); }), null);
            await activate(active, true);
            const baseline = await active.evaluate(async () => { await window.adopt(); return window.boundRead(); });
            await old.evaluate(() => window.putLegacy());
            assert.equal(baseline.snapshot.history[0].id, 'new-domain-only');
            assert.deepEqual(await active.evaluate(() => window.boundRead()), baseline);
            const activity = await active.evaluate(async () => {
                const { snapshot, revision } = await window.boundRead();
                const advice = [{ id: 'working-advice', updatedAt: 3 }];
                return window.boundWrite({ ...snapshot, health: { ...snapshot.health, aiAdviceChat: advice } }, revision);
            });
            assert.equal(activity.ok, true);
            const working = await active.evaluate(() => window.boundRead());
            assert.equal(working.snapshot.health.aiAdviceChat.length, 3, 'working set keeps advice outside the visible window');
            assert.equal(working.snapshot.health.aiAdviceChat.find((item) => item.id === 'working-advice').updatedAt, 3);
            await prepare(active, 'one');
            if (viewport.width > 800) await old.setViewportSize({ width: 1180, height: 820 });
            await prepare(old, 'empty');
            await activate(old, true);
            await activate(active, false);
            assert.deepEqual(await active.evaluate(({ snapshot, revision }) => window.boundWrite(snapshot, revision), working),
                { ok: false, reason: 'stale_domain' });
            await old.reload();
            await old.waitForFunction(() => document.documentElement.dataset.ready === '1');
            const reopened = await old.evaluate(async () => ({ current: await window.boundRead(), legacy: await window.legacyRead() }));
            assert.equal(reopened.current.revision, 1);
            assert.deepEqual(reopened.current.snapshot.history, []);
            assert.equal(reopened.current.snapshot.health.weeklyGoalSessions, 0);
            assert.deepEqual(reopened.legacy.history, [{ id: 'old-tab-only' }]);
            assert.deepEqual(outside, []);
            await context.close();
        }
    } finally { await browser.close(); }
});

test('Sol recovery rehearsal: phone and tablet roll back all stores, then reopen the smaller snapshot', { timeout: 40000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const rehearsal = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
            <title>合成备份恢复演练</title><main><h1>合成备份恢复演练</h1>
            <label>选择合成备份 <input type="file"></label>
            <p><label><input data-abort type="checkbox">演练中途失败</label></p>
            <button data-apply disabled>确认合成恢复</button><p role="status" aria-live="polite"></p></main>
            <script src="/storage/idb.js"></script><script src="/storage/migrate.js"></script><script src="/backup.js"></script>
            <script type="module" src="/test/fixtures/sol-backup-recovery-browser.mjs"></script>`;
        const assets = new Map([['/rehearsal', { body: rehearsal, contentType: 'text/html' }]]);
        for (const file of ['storage/idb.js', 'storage/migrate.js', 'backup.js', 'backup-import-pure.js', 'storage/backup-recovery.js',
            'test/fixtures/sol-backup-recovery-browser.mjs']) {
            assets.set('/' + file, { body: await readFile(new URL(`../${file}`, import.meta.url)), contentType: 'text/javascript' });
        }
        const selectArchive = async (page, snapshot) => {
            await page.bringToFront();
            const choosing = page.waitForEvent('filechooser');
            await page.getByLabel('选择合成备份').tap();
            await (await choosing).setFiles({ name: 'synthetic-old.json.gz', mimeType: 'application/gzip',
                buffer: gzipSync(JSON.stringify(snapshot)) });
            const status = page.getByRole('status');
            await status.filter({ hasText: '等待确认' }).waitFor().catch(async (error) => {
                throw new Error(`合成文件状态：${await status.textContent()} / ${await page.evaluate(() => window.__syntheticReadError)}`, { cause: error });
            });
        };
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
            const unexpected = [];
            await context.route('**/*', (route) => {
                const url = new URL(route.request().url());
                const file = url.origin === origin && assets.get(url.pathname);
                if (file) return route.fulfill(file);
                unexpected.push(url.origin);
                return route.abort();
            });
            const page = await context.newPage();
            page.setDefaultTimeout(6000);
            await page.goto(origin + '/rehearsal');
            await page.waitForFunction(() => window.seed && window.snapshot);
            assert.deepEqual(await page.evaluate(() => window.seed()), { ok: true, revision: 1 });
            const original = await page.evaluate(() => window.snapshot());
            const other = await context.newPage();
            await other.goto(origin + '/rehearsal');
            await other.waitForFunction(() => window.snapshot);
            assert.equal((await other.evaluate(() => window.snapshot())).revision, 1);
            const oldArchive = { schemaVersion: 1, history: [{ duration: 0 }],
                health: { weeklyGoalSessions: 0, aiAdviceChat: [{ content: 'synthetic' }] } };
            await selectArchive(page, oldArchive);
            await page.getByLabel('演练中途失败').tap();
            await page.getByRole('button', { name: '确认合成恢复' }).tap();
            await page.getByRole('status').filter({ hasText: '完整回滚' }).waitFor();
            assert.deepEqual(await page.evaluate(() => window.snapshot()), original);
            await page.getByLabel('演练中途失败').tap();
            await page.getByRole('button', { name: '确认合成恢复' }).tap();
            await page.getByRole('status').filter({ hasText: '已提交' }).waitFor();
            const imported = await page.evaluate(() => window.snapshot());
            assert.equal(imported.revision, 2);
            assert.deepEqual(await other.evaluate(() => window.staleWrite()), { ok: false, reason: 'stale_revision' });
            assert.equal(await other.evaluate(() => window.ordinaryWrite()), false);
            await other.close();
            assert.equal(imported.snapshot.history[0].duration, 0);
            assert.equal(imported.snapshot.health.weeklyGoalSessions, 0);
            assert.equal(imported.snapshot.health.aiAdviceChat[0].id, 'legacy-advice-1');
            if (viewport.width > 800) await page.setViewportSize({ width: 1180, height: 820 });
            await selectArchive(page, { schemaVersion: 1, history: [], health: { weeklyGoalSessions: 0, aiAdviceChat: [] } });
            await page.getByRole('button', { name: '确认合成恢复' }).tap();
            await page.getByRole('status').filter({ hasText: '已提交' }).waitFor();
            await page.reload();
            await page.waitForFunction(() => window.snapshot && window.staleWrite);
            const reopened = await page.evaluate(async () => ({ current: await window.snapshot(),
                oldCount: JSON.parse(localStorage.getItem('synthetic-sol-backup:legacy-full')).history.length,
                staleResult: await window.staleWrite() }));
            assert.equal(reopened.oldCount, 3);
            assert.deepEqual(reopened.staleResult, { ok: false, reason: 'stale_revision' });
            assert.deepEqual(reopened.current, {
                revision: 3, snapshot: { schemaVersion: 1, history: [], health: { weeklyGoalSessions: 0, aiAdviceChat: [] } }
            });
            assert.deepEqual(await page.evaluate(() => window.snapshot()), reopened.current);
            // Even malformed or apparently newer local data must not be parsed or selected here.
            const ordinary = await page.evaluate(async () => {
                localStorage.setItem('synthetic-sol-backup', '{broken old local fixture');
                const migration = await window.migrateWithoutReplaying();
                const read = await window.ordinaryRead();
                const write = await window.ordinaryWrite();
                return { migration, read, write };
            });
            assert.equal(ordinary.migration.ok, true);
            assert.deepEqual(ordinary.read, reopened.current.snapshot);
            assert.equal(ordinary.write, false);
            const rejectedReplay = await page.evaluate(async () => {
                await window.simulateOldCollectionWrite();
                try { await window.ordinaryRead(); return false; }
                catch (error) { return /内容与确认版本不一致/.test(error.message); }
            });
            assert.equal(rejectedReplay, true);
            assert.deepEqual(unexpected, []);
            await context.close();
        }
    } finally { await browser.close(); }
});
