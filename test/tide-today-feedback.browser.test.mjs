import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:38732';
const output = path.join('.tmp', 'tide-today-feedback');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const readOnly = '#tideTodayFeedback:modal';
const frozenDialog = '#quickSheet:modal';

async function geometry(page, selector, frozen) {
    return page.locator(selector).evaluate((node, reference) => {
        const bounds = el => {
            if (!el) throw new Error('Missing frozen feedback geometry anchor');
            const r = el.getBoundingClientRect();
            return [r.x, r.y, r.width, r.height];
        };
        const dialog = bounds(node);
        const inner = selector => {
            const [x, y, width, height] = bounds(node.querySelector(selector));
            return [x - dialog[0], y - dialog[1], width, height];
        };
        const style = getComputedStyle(node);
        return {
            shape: [dialog[0], dialog[2], innerWidth - dialog[0] - dialog[2]],
            edge: innerHeight - dialog[1] - dialog[3], radius: style.borderRadius,
            grip: inner(reference ? '#handle span' : '.ttr-grip span'),
            close: inner(reference ? '#close' : '.ttr-close'),
            first: inner(reference ? '#sheet label select' : '.ttr-feedback-field span')
        };
    }, frozen);
}

async function snapshot(page) {
    return page.evaluate(() => {
        const host = /** @type {any} */ (window);
        const d = host.data;
        return { calls: [...host.__feedbackAudit], plans: JSON.stringify(d.db.dailyPlans),
            history: JSON.stringify(d.db.history), active: JSON.stringify(d.activeRun ?? null),
            ctx: JSON.stringify(d._planFeedbackCtx ?? null) };
    });
}

test('Today feedback compares with the frozen sheet without entering the workout settlement path', { timeout: 100000 }, async () => {
    await mkdir(output, { recursive: true });
    const { browser } = await launchAuditBrowser(require('playwright').chromium);
    try {
        for (const width of [390, 820]) {
            const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1180 },
                isMobile: true, hasTouch: true, reducedMotion: 'reduce', colorScheme: 'light', serviceWorkers: 'block' });
            try {
                const outside = [], errors = [], assets = [];
                await ctx.route('**/*', async route => {
                    const url = new URL(route.request().url());
                    const name = url.pathname.slice(1) || 'index.html';
                    if (url.origin !== origin || name.split('/').some(part => part.startsWith('.'))) {
                        if (['fetch', 'xhr'].includes(route.request().resourceType())) outside.push(url.origin);
                        return route.abort();
                    }
                    try { await route.fulfill({ body: await readFile(name), contentType: types[path.extname(name)] || 'application/octet-stream' }); }
                    catch { await route.fulfill({ status: 404 }); }
                });
                const ref = await ctx.newPage();
                ref.on('pageerror', error => errors.push(error.message));
                await ref.goto(origin + '/docs/rehab-today-tide/index.html');
                await ref.getByRole('button', { name: '今日恢复' }).tap();
                await ref.getByRole('button', { name: /疼痛反馈/ }).tap();
                await ref.locator(frozenDialog).waitFor();
                await ref.evaluate(() => document.fonts.ready);
                const model = await geometry(ref, frozenDialog, true);
                assert.equal(await ref.locator(frozenDialog).getByRole('button', { name: '保存反馈' }).count(), 1);
                await ref.screenshot({ path: path.join(output, 'frozen-' + width + '.png'), animations: 'disabled' });
                await ref.close();

                const page = await ctx.newPage();
                page.on('pageerror', error => errors.push(error.message));
                page.on('request', request => {
                    if (new URL(request.url()).pathname.endsWith('/feedback-room.js')) assets.push(request.url());
                });
                await page.addInitScript(() => localStorage.setItem('storageVersion', '4'));
                await page.goto(origin + '/#/today');
                await page.locator('#todayTideRoot[data-tide-today-ready="true"]').waitFor();
                assert.equal(assets.length, 0, 'feedback does not add a cold Today request');
                await page.evaluate(useHistory => {
                    const host = /** @type {any} */ (window);
                    const d = host.data;
                    const day = d.logicalDateKey();
                    const earlier = new Date(day + 'T10:00:00').getTime();
                    d.db.dailyPlans = [{ id: 'feedback-fixture', date: day, title: '测试训练', items: [
                        { id: 'finished', name: '动作', status: 'done', feedback: { painScore: 2, painPart: '右髋', doneAt: earlier } },
                        { id: 'newer-missing-score', name: '动作二', status: 'done', feedback: { painPart: '不应借用的部位', doneAt: earlier + 60 } }
                    ] }];
                    d.db.history = useHistory ? [{ id: 'feedback-history', dayKey: day, date: day, ts: earlier + 30,
                        duration: 120, discomfort: { painScore: 0, painPart: '左膝' } }] : [];
                    host.__feedbackAudit = [];
                    for (const method of ['openPlanFeedback', 'afterPlanFeedback', 'finishPlanSession', 'addFeedback', 'runPlanTask']) {
                        d[method] = (...args) => host.__feedbackAudit.push([method, ...args]);
                    }
                    d.renderTodayPage();
                }, width === 820);
                await page.getByRole('button', { name: '今日恢复' }).tap();
                const trigger = page.locator('#todayTideRoot [data-today-focus="stat-feedback"]');
                const before = await snapshot(page);
                await trigger.tap();
                const dialog = page.locator(readOnly);
                await dialog.waitFor();
                await page.evaluate(() => document.fonts.ready);
                assert.match(await dialog.innerText(), width === 820 ? /左膝[\s\S]*0 \/ 10/ : /右髋[\s\S]*2 \/ 10/);
                assert.match(await dialog.innerText(), /此处仅查看/);
                assert.equal(await dialog.locator('input, select, textarea, [contenteditable]').count(), 0);
                assert.equal(assets.length, 1);
                const live = await geometry(page, readOnly, false);
                assert.equal(live.radius, model.radius);
                for (const key of ['shape', 'grip', 'close', 'first']) {
                    live[key].forEach((value, i) => assert.ok(Math.abs(value - model[key][i]) <= 3,
                        width + ' ' + key + ':' + i + ', actual ' + value + ', frozen ' + model[key][i]));
                }
                if (width === 390) assert.ok(Math.abs(live.edge - model.edge) <= 1);
                await page.screenshot({ path: path.join(output, 'app-' + width + '.png'), animations: 'disabled' });

                await page.goBack();
                await dialog.waitFor({ state: 'hidden' });
                await page.waitForFunction(() => document.activeElement?.getAttribute('data-today-focus') === 'stat-feedback');
                assert.equal(new URL(page.url()).hash, '#/today');
                assert.deepEqual(await snapshot(page), before, 'Back is read-only and calls no settlement');
                await trigger.tap();
                await dialog.waitFor();
                await page.keyboard.press('Escape');
                await dialog.waitFor({ state: 'hidden' });
                assert.deepEqual(await snapshot(page), before, 'Escape is read-only and calls no settlement');

                await page.evaluate(() => {
                    const d = /** @type {any} */ (window).data;
                    d.db.dailyPlans[0].items[0].feedback.painScore = null;
                    d.db.history = [];
                    d.renderTodayPage();
                });
                const empty = await snapshot(page);
                await trigger.tap();
                await dialog.waitFor();
                assert.deepEqual(await dialog.locator('.ttr-feedback-field span').allTextContents(), ['未记录', '未记录']);
                await dialog.getByRole('button', { name: '查看训练记录', exact: true }).tap();
                await page.waitForURL(/#\/records\/training/);
                assert.equal(await dialog.count(), 0);
                assert.deepEqual(await snapshot(page), empty, 'viewing Records calls no workout or write owner');
                assert.equal(assets.length, 1);
                assert.deepEqual(outside.filter(x => !x.includes('kaspersky')), []);
                assert.deepEqual(errors, []);
            } finally { await ctx.close(); }
        }
    } finally { await browser.close(); }
});
