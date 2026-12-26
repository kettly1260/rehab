// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const origin = 'http://127.0.0.1:39571';
const root = fileURLToPath(new URL('../', import.meta.url));
const url = origin + '/index.html#/workout';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

test('Workout settlement edits only its finalized record, and never writes on cancellation', { timeout: 50000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 },
        isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const writes = [];
    try {
        await context.route('**/*', async route => {
            const req = route.request();
            const target = new URL(req.url());
            if (req.method() !== 'GET') writes.push(req.url());
            if (target.origin !== origin || req.method() !== 'GET') return route.abort();
            const file = path.resolve(root, '.' + target.pathname);
            if (path.relative(root, file).startsWith('..')) return route.abort();
            try { await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
            catch { await route.fulfill({ status: 404 }); }
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(url);
        const ready = tab => tab.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb' &&
            Boolean(window.storageCollections?.updateExistingHistory && document.querySelector('#workout.active .tw-hub')));
        await ready(page);
        await page.evaluate(async () => {
            const data = window.data;
            const old = { id: 'other-receipt', finalizeId: 'other-run', sessionId: 'other-session', duration: 123,
                dayKey: '2024-02-01', actions: [{ name: '另一条合成训练' }], actualSets: [], updatedAt: 200, deleted: false };
            data.history.append(old);
            data.history.append({ id: 'target-receipt', finalizeId: 'target-run', sessionId: 'target-session', duration: 43,
                dayKey: '2024-02-11', actions: [{ name: '本次合成训练' }], actualSets: [], updatedAt: Date.now(), deleted: false });
            data.normalizeDb(); // production normalization assigns nested action identity once, before either tab edits.
            await data.saveAndBackup();
        });
        const run = 'target-run';
        const sheet = page.getByRole('dialog', { name: '训练结算', exact: true });
        const reopen = () => page.evaluate(async runId => {
            const [{ showWorkoutSettlement }, { tideView }] = await Promise.all([
                import('../src/features/workout/tide-settlement.js'), import('../src/features/workout/tide-view.js')
            ]);
            const view = tideView(document.querySelector('#workout'));
            view.summaryRunId = null;
            return showWorkoutSettlement(view, runId, () => true);
        }, run);
        await reopen();
        await sheet.waitFor();
        await sheet.getByRole('button', { name: 'RPE 7', exact: true }).tap();
        await sheet.getByLabel('备注（可选）').fill('不应保存');
        await sheet.getByRole('button', { name: '完成', exact: true }).tap();
        await sheet.waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(async runId => (await window.storageCollections.getAll())
            .find(h => h.finalizeId === runId)?.settlementFeedback, run), undefined);
        await reopen();
        await sheet.waitFor();
        await sheet.getByRole('button', { name: 'RPE 8', exact: true }).tap();
        await sheet.getByRole('button', { name: '0 分', exact: true }).tap();
        const note = '训练反馈第一行\n训练反馈第二行';
        await sheet.getByLabel('备注（可选）').fill(note);
        const other = await context.newPage();
        await other.goto(url);
        await ready(other);
        await Promise.all([page, other].map(tab => tab.evaluate(async () => { await window.data._pendingPersistPromise; })));
        // The editor's memory is stale with respect to this update in another tab.
        const observedElsewhere = await other.evaluate(async () => {
            const update = await window.storageCollections.updateExistingHistory('other-receipt',
                record => ({ ...record, duration: 321, updatedAt: Date.now() }));
            const rowIndex = window.data.db.history.findIndex(h => h.id === 'other-receipt');
            if (update && rowIndex >= 0) window.data.db.history[rowIndex] = update;
            return { saved: update?.duration, readback: (await window.storageCollections.getAll())
                .find(h => h.id === 'other-receipt')?.duration };
        });
        assert.deepEqual(observedElsewhere, { saved: 321, readback: 321 }, 'other tab committed its edit');
        const readOther = () => page.evaluate(async () => (await window.storageCollections.getAll())
            .find(h => h.id === 'other-receipt')?.duration);
        assert.equal(await readOther(), 321, 'main tab reads the other tab edit durably');
        // A normalized receipt has stable nested action identity. Booting B
        // must change only the explicitly modified other row, not normalize A's
        // target record as a side effect of an incomplete synthetic fixture.
        assert.equal(await page.evaluate(async()=>JSON.stringify(window.data.db.history.find(r=>r.id==='target-receipt'))===JSON.stringify((await window.storageCollections.getAll()).find(r=>r.id==='target-receipt'))),true);
        await sheet.getByRole('button', { name: '保存反馈', exact: true }).tap();
        await sheet.waitFor({ state: 'detached' });
        assert.equal(await readOther(), 321, 'saving feedback did not overwrite the other tab edit');
        await page.reload();
        await ready(page);
        assert.equal(await readOther(), 321, 'the other tab edit is still durable after reload');
        const count = await page.evaluate(runId => {
            const history = window.data.db.history;
            return { runs: history.filter(h => h.finalizeId === runId).map(h => h.settlementFeedback),
                other: history.filter(h => h.finalizeId === 'other-run').map(h => h.duration) };
        }, run);
        assert.deepEqual(count, { runs: [{ rpe: 8, pain: 0, note }], other: [321] });
        await reopen();
        await sheet.waitFor();
        assert.equal(await sheet.getByRole('button', { name: '0 分', exact: true }).getAttribute('aria-pressed'), 'true');
        assert.equal(await sheet.getByLabel('备注（可选）').inputValue(), note);
        await sheet.getByRole('button', { name: '围绕本次训练问 AI 教练', exact: true }).tap();
        const draft = page.locator('#advicePrompt');
        await draft.waitFor();
        await page.waitForFunction(()=>/本次合成训练.*RPE 8.*疼痛 0/.test(document.querySelector('#advicePrompt')?.value||''));
        assert.match(await draft.inputValue(), /本次合成训练.*RPE 8.*疼痛 0/);
        assert.doesNotMatch(await draft.inputValue(), /训练反馈第二行/);
        assert.deepEqual(writes, []);
        assert.deepEqual(errors, []);
    } finally { await context.close(); await browser.close(); }
});
