// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
