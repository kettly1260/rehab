// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
import { tapProfileEntry } from './helpers/tide-profile-nav.mjs';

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
        for (const file of ['backup.js', 'backup-import-pure.js', 'storage/local-backup-ai.js']) {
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
                await tapProfileEntry(tab, 'backup');
                await tab.locator('#pfImportPickBtn').waitFor();
            };
            await openBackupSettings();
            const trigger = page.locator('#pfImportPickBtn');
            await page.evaluate(() => { window.__solBackupBefore = JSON.stringify(window.data.db.history); });
            for (const [index, viewport] of widths.entries()) {
                if (index) await page.setViewportSize(viewport);
                await trigger.scrollIntoViewIfNeeded();
                const box = await trigger.boundingBox();
                assert.ok(box && box.width > 20 && box.x >= -1 && box.x + box.width <= viewport.width + 1, `${name}: ${JSON.stringify(box)}`);
                const choosing = page.waitForEvent('filechooser');
                await trigger.tap();
                const chooser = await choosing;
                const pane = page.locator('[data-profile-backup]');
                const buffer = index
                    ? Buffer.from('{"db":[]}')
                    : gzipSync(JSON.stringify({ history: [{ duration: 0 }], health: { aiAdviceChat: [{ content: 'fixture' }] } }));
                await chooser.setFiles({ name: 'synthetic-old-backup', mimeType: 'application/octet-stream', buffer });
                await pane.getByText(index ? '校验失败 · 已阻止导入' : '第 2 步：摘要与差异对比', { exact: true }).waitFor();
                await pane.getByText(index ? '未能验证备份文件。现有数据没有改动。' : '请选择恢复方式。确认前不会改动本机数据。', { exact: true }).waitFor();
                assert.equal(await page.evaluate(() => JSON.stringify(window.data.db.history) === window.__solBackupBefore), true);
                await page.locator('#pfImportCancelBtn').tap();
            }
            const attach = (tab = page) => tab.evaluate(async () => {
                const { mountProfileRestorePilot } = await import('/test/fixtures/sol-profile-restore-pilot.mjs');
                window.__isolatedPilot = await mountProfileRestorePilot();
            });
            const snapshot = () => page.evaluate(() => window.__isolatedPilot.read());
            const select = async (buffer, label, tab = page) => {
                const picking = tab.waitForEvent('filechooser');
                await tab.locator('#pfImportPickBtn').tap();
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

test('Sol recovered boot: real Records, Profile and Coach read the bound generation and Profile edits survive reload', { timeout: 115000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const root = fileURLToPath(new URL('../', import.meta.url));
        const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
            '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
            '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
        const bytes = new Map();
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
            const requests = [];
            await context.route('**/*', async (route) => {
                const url = new URL(route.request().url());
                const key = url.pathname;
                const file = path.resolve(root, '.' + key);
                if (url.origin !== origin || path.relative(root, file).startsWith('..')) {
                    if (['fetch', 'xhr'].includes(route.request().resourceType())) requests.push(url.origin);
                    return route.abort();
                }
                try {
                    if (!bytes.has(key)) bytes.set(key, await readFile(file));
                    const original = bytes.get(key);
                    const body = key === '/storage/migrate.js' ? original.toString('utf8') + `
                        if (new URLSearchParams(location.search).get('solRecoveryBoot') === 'fixture') {
                            window.storageMigrate.createAdapter = async (options) => {
                                const fixture = await import('/test/fixtures/sol-recovery-boot-adapter.mjs');
                                const result = await fixture.createRecoveryBootAdapter(options);
                                window.__solRecoveredBoot = result.probe;
                                return result;
                            };
                        }
                    ` : original;
                    return route.fulfill({ body, contentType: mime[path.extname(file)] || 'application/octet-stream' });
                } catch { return route.fulfill({ status: 404 }); }
            });
            const errors = [];
            const newTab = async (url) => {
                const tab = await context.newPage();
                tab.on('pageerror', (error) => errors.push(error.message));
                tab.setDefaultTimeout(9500);
                await tab.goto(origin + url);
                await tab.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7);
                return tab;
            };
            const nav = async (tab, pageId) => {
                await tab.locator(`.nav-item[data-v7-page="${pageId}"]`).tap();
                await tab.waitForFunction((pageId) => window.rehabV7?.lifecycle?.activeId === pageId, pageId);
            };
            const importer = await newTab('/index.html');
            await importer.waitForFunction(() => window.data._storageMode === 'idb');
            const legacyFields = () => importer.evaluate(async () => {
                const key = window.data.DB_KEY;
                const normalize = (db) => [db?.health?.profile?.age || null, (db?.history || []).map((item) => item.id),
                    (db?.health?.aiAdviceChat || []).map((item) => item.id)];
                return [normalize(await window.storageIdb.get(key)), normalize(JSON.parse(localStorage.getItem(key) || 'null'))];
            });
            const legacyBefore = await legacyFields();
            await nav(importer, 'profile');
            const day = await importer.evaluate(() => window.data.logicalDateKey());
            await tapProfileEntry(importer, 'backup');
            await importer.locator('#pfImportPickBtn').waitFor();
            await importer.evaluate(async () => {
                const fixture = await import('/test/fixtures/sol-profile-restore-pilot.mjs');
                window.__solImporter = await fixture.mountProfileRestorePilot();
            });
            const file = (age, history, chat, rehabWeekly = []) => ({
                schemaVersion: 1,
                history,
                health: { weeklyGoalSessions: 0, profile: { age, gender: 'female' }, aiAdviceChat: chat, rehabWeekly },
            });
            const restore = async (snapshot, ordinal) => {
                await importer.bringToFront();
                const chooser = importer.waitForEvent('filechooser');
                await importer.locator('#pfImportPickBtn').tap();
                await (await chooser).setFiles({ name: `synthetic-boot-${ordinal}.gz`, mimeType: 'application/octet-stream',
                    buffer: gzipSync(JSON.stringify(snapshot)) });
                const confirm = importer.getByRole('dialog').filter({ hasText: '隔离恢复确认' });
                await confirm.getByRole('button', { name: '确认隔离恢复' }).tap();
                await confirm.waitFor({ state: 'detached' });
                await importer.getByRole('status').filter({ hasText: '隔离恢复已完成' }).waitFor();
            };
            const history = [{ id: 'fixture-session', date: `${day}T08:00:00`, dayKey: day, duration: 62,
                actions: [{ name: '恢复后训练记录验收', sets: 1, reps: 2 }] }];
            const chat = [{ id: 'fixture-user', role: 'user', at: `${day}T08:10:00`, content: '合成对话问题' },
                { id: 'fixture-coach', role: 'assistant', at: `${day}T08:11:00`, content: '恢复后教练答复验收' }];
            const prescription = [{ id: 'fixture-rx', weekStart: day, actions: [{ name: '恢复后康复处方验收',
                prescriptionActionId: 'fixture-rx-action', status: 'continued',
                spec: { mode: 'hold', sets: 1, reps: 0, work: 10 } }] }];
            await restore(file(37, history, chat, prescription), 1);
            const startupUrl = '/index.html?solRecoveryBoot=fixture';
            const restored = await newTab(startupUrl);
            const observe = () => restored.evaluate(() => window.__solRecoveredBoot());
            assert.deepEqual(await observe(), { reads: 1, revision: 1, lastResult: null });
            await nav(restored, 'profile');
            const openEdit = async () => {
                await tapProfileEntry(restored, 'health-profile');
                await restored.locator('#profAge').waitFor();
            };
            await openEdit();
            const age = restored.locator('#profAge');
            assert.equal(await age.inputValue(), '37');
            await age.fill('38');
            await restored.locator('#pfHealthSaveBtn').tap();
            await restored.waitForFunction(() => window.__solRecoveredBoot().lastResult?.ok);
            await restored.getByText('档案已保存', { exact: true }).waitFor();
            assert.equal((await observe()).reads, 1);
            await restored.reload();
            await restored.waitForFunction(() => window.data?._readyState === 'ready' && window.__solRecoveredBoot);
            assert.equal(await restored.evaluate(() => window.data.db.health.profile.age), 38);
            assert.equal((await observe()).reads, 1);
            await nav(restored, 'records');
            await restored.locator('[data-tide-records]').getByText('恢复后训练记录验收', { exact: false }).first().waitFor();
            await restored.locator('[data-rc-view="training"]').tap();
            await restored.locator('[data-rc-training-lens="rehab"]').tap();
            const prescriptionRow = restored.locator('[data-tide-records] .tr-row').filter({ hasText: '恢复后康复处方验收' });
            await prescriptionRow.waitFor();
            assert.match(await prescriptionRow.innerText(), /10\s*秒/, 'restored prescription dose must be displayed with its unit');
            if (viewport.width > 800) await restored.setViewportSize({ width: 1180, height: 820 });
            await nav(restored, 'ai-coach');
            await restored.getByText('恢复后教练答复验收', { exact: true }).waitFor();
            await restored.evaluate(() => {
                window.ai.resolveTaskConfig = () => ({ enabled: true, provider: 'openai', model: 'sol-offline-recovery' });
                window.ai.runStream = async (_task, _messages, _budget, onToken) => {
                    const text = '恢复后新增教练回复验收';
                    onToken?.(text, text);
                    return { text, meta: { finishReason: 'stop' } };
                };
                window.ai.run = async () => { throw new Error('此测试不应调用额外模型请求'); };
            });
            await restored.locator('#advicePrompt').fill('恢复后新增教练问题验收');
            await restored.locator('#adviceSendBtn').tap();
            await restored.getByText('恢复后新增教练回复验收', { exact: true }).waitFor();
            await restored.waitForFunction(() => !window.data._adviceSending);
            await restored.waitForFunction(() => !window.data._dbDirty && !window.data._pendingPersistPromise);
            const working = await importer.evaluate(() => window.__solImporter.read());
            assert.equal(working.snapshot.health.aiAdviceChat.length, 4);
            assert.ok(working.snapshot.health.aiAdviceChat.some((row) => row.content === '恢复后教练答复验收'));
            assert.ok(working.snapshot.health.aiAdviceChat.some((row) => row.content === '恢复后新增教练回复验收'));
            await nav(restored, 'profile');
            await restore(file(44, [], []), 2);
            await restored.bringToFront();
            await openEdit();
            assert.equal(await age.inputValue(), '38', 'existing tab stays bound to its original generation');
            await age.fill('55');
            await restored.locator('#pfHealthSaveBtn').tap();
            await restored.waitForFunction(() => window.__solRecoveredBoot().lastResult?.reason === 'stale_domain');
            await restored.getByText(/档案未完成保存，编辑内容仍在本页/).waitFor();
            assert.equal(await age.inputValue(), '55');
            const newest = await importer.evaluate(() => window.__solImporter.read());
            assert.equal(newest.snapshot.health.profile.age, 44);
            assert.deepEqual(newest.snapshot.history, []);
            assert.deepEqual(newest.snapshot.health.aiAdviceChat, []);
            assert.deepEqual(newest.snapshot.health.rehabWeekly, []);
            assert.deepEqual(await legacyFields(), legacyBefore);
            await restored.reload();
            await restored.waitForFunction(() => window.data?._readyState === 'ready' && window.__solRecoveredBoot);
            assert.deepEqual(await restored.evaluate(() => ({
                age: window.data.db.health.profile.age, history: window.data.db.history.length,
                advice: window.data.db.health.aiAdviceChat.length, reads: window.__solRecoveredBoot().reads
            })), { age: 44, history: 0, advice: 0, reads: 1 });
            assert.deepEqual(errors, []);
            assert.deepEqual(requests, []);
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
            'storage/local-backup-ai.js', 'test/fixtures/sol-backup-recovery-browser.mjs']) {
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
