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

test('Sol backup settings: phone and tablet touch UI inspect old synthetic files without writes', { timeout: 55000 }, async () => {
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
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7);
            await page.locator('.nav-item[data-v7-page="profile"]').tap();
            await page.getByRole('button', { name: /设备与同步/ }).tap();
            const trigger = page.getByRole('button', { name: /检查备份/ });
            await trigger.waitFor();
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
            assert.deepEqual(errors, [], name);
            assert.deepEqual(external, [], name);
            await context.close();
        }
    } finally { await browser.close(); }
});
