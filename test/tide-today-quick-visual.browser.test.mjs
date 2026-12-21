import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:38731';
const frozen = '/docs/rehab-today-tide/index.html';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const sourceLabels = ['记饮食', '记体重', '记运动', '问 AI'];

async function setup(browser, width, height) {
    const ctx = await browser.newContext({
        viewport: { width, height }, isMobile: true, hasTouch: true,
        colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block'
    });
    const outside = [];
    await ctx.route('**/*', async route => {
        const url = new URL(route.request().url());
        const name = url.pathname.slice(1) || 'index.html';
        if (url.origin !== origin || name.split('/').some(part => part.startsWith('.'))) {
            outside.push(url.origin);
            return route.abort();
        }
        try { return route.fulfill({ body: await readFile(name), contentType: mime[path.extname(name)] || 'application/octet-stream' }); }
        catch { return route.fulfill({ status: 404 }); }
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(9000);
    await page.addInitScript(() => localStorage.setItem('storageVersion', '4'));
    return { ctx, page, outside };
}

async function geometry(dialog, reference) {
    return dialog.evaluate((node, ref) => {
        const pick = (selector) => node.querySelector(selector);
        const rows = [...node.querySelectorAll(ref ? '.quickItem' : '.tide-quick-option:not([hidden])')];
        const rect = el => {
            const {x, y, width, height} = el.getBoundingClientRect();
            return [x, y, width, height];
        };
        const inks = el => {
            const style = getComputedStyle(el);
            return [style.backgroundColor, style.color, style.borderRadius, style.fontSize];
        };
        const title = pick('header h2, .sheetHead h2');
        const close = pick(ref ? '#close' : '[data-quick-close]');
        const grip = pick(ref ? '#handle span' : '.tide-quick-grip span');
        const icons = rows.map(r => r.querySelector(ref ? 'i' : '.tide-quick-emblem'));
        const scroller = ref ? document.body : document.querySelector('.page.active');
        if (!scroller) throw new Error('quick-record backdrop has no page owner');
        return {
            modal: node.matches(':modal'), locked: getComputedStyle(scroller).overflowY === 'hidden',
            structure: [node, title, close, grip, ...rows, ...icons].map(rect),
            surface: [node, ...icons].map(inks),
            title: title.textContent, labels: rows.map(r => r.querySelector('strong').textContent),
        };
    }, reference);
}

test('Today native quick sheet matches the frozen route at phone and tablet sizes', { timeout: 90000 }, async () => {
    const { chromium } = require('playwright');
    const { browser } = await launchAuditBrowser(chromium);
    const evidence = path.join('.tmp', 'tide-today-quick');
    await mkdir(evidence, { recursive: true });
    try {
        for (const [width, height] of [[390, 844],[531, 1213],[820, 1180]]) {
            const measures = [];
            for (const reference of [true, false]) {
                const { ctx, page, outside } = await setup(browser, width, height);
                try {
                    const loaded = [];
                    page.on('request', request => {
                        const asset = new URL(request.url()).pathname;
                        if (asset.endsWith('tide-quick-dialog.js') || asset.endsWith('64-tide-quick-record.css')) loaded.push(asset);
                    });
                    await page.goto(origin + (reference ? frozen : '/#/today'));
                    const fab = page.locator(reference ? 'button[data-action="quick"]' : '#quickRecordFab');
                    const dialog = page.locator(reference ? '#quickSheet' : '#quickRecordSheet');
                    const scroller = page.locator(reference ? 'body' : '.page.active');
                    const priorOverflow = await scroller.evaluate(el => getComputedStyle(el).overflowY);
                    assert.deepEqual(loaded, [], 'no extra JS or CSS request on initial Today rendering');
                    await fab.tap();
                    await dialog.waitFor({ state: 'visible' });
                    await page.evaluate(() => document.fonts.ready);
                    const snapshot = await geometry(dialog, reference);
                    assert.equal(snapshot.modal, true);
                    assert.equal(snapshot.locked, true);
                    assert.equal(snapshot.title, '快捷记录');
                    assert.deepEqual(snapshot.labels, sourceLabels);
                    if (!reference) assert.equal(await dialog.locator('.md-modal, .quick-record-panel').count(), 0);
                    await page.screenshot({ path: path.join(evidence, (reference ? 'frozen-' : 'app-') + width + '.png') });
                    await page.keyboard.press('Escape');
                    await dialog.waitFor({ state: 'hidden' });
                    if (!reference) {
                        await page.waitForFunction(() => document.activeElement?.id === 'quickRecordFab');
                        assert.equal(await scroller.evaluate(el => getComputedStyle(el).overflowY), priorOverflow);
                        assert.deepEqual(loaded.sort(), ['/css-src/64-tide-quick-record.css', '/src/ui/navigation/tide-quick-dialog.js']);
                        if (width === 390) {
                            await page.locator('nav [data-v7-page="records"]').tap();
                            await page.waitForURL(/#\/records$/);
                            await page.locator('#records.page.active').waitFor({ state: 'visible' });
                            await fab.tap();
                            await dialog.waitFor({ state: 'visible' });
                            assert.equal(await dialog.locator('[data-q="ask"]').getAttribute('hidden'), '');
                            assert.equal(await dialog.locator('[data-q="ask"]').isHidden(), true);
                            assert.equal(await dialog.locator('[data-q]:visible').count(), 3, 'Records retains only its three implemented record actions');
                            assert.equal(loaded.length, 2, 'opening on a second route reuses both assets');
                        }
                    }
                    assert.deepEqual(outside.filter(x => !x.includes('kaspersky')), [], 'no external service required');
                    measures.push(snapshot);
                } finally { await ctx.close(); }
            }
            const [reference, current] = measures;
            for (const [i, row] of reference.structure.entries()) {
                row.forEach((want, axis) => assert.ok(Math.abs(want - current.structure[i][axis]) <= 2,
                    width + ' node ' + i + ' axis ' + axis + ': ' + want + ' vs ' + current.structure[i][axis]));
            }
            assert.deepEqual(current.surface, reference.surface, width + ' frozen background, colors and radius');
        }
    } finally { await browser.close(); }
});
