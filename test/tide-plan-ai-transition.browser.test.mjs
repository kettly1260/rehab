// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:39557';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
    '.woff2': 'font/woff2' };
const picker = '#tidePlanCreateDialog[open]:has(#planCreateSheetBody)';
const aiSheet = '#planAiSheet:not(.hidden)';
const touch = (width, height) => ({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
const archive = (page) => page.evaluate(() => JSON.stringify({
    plans: window.data.db.dailyPlans, batches: window.data.db.planAdjustments
}));
const placement = (page) => page.evaluate(() => ({
    route: location.hash, length: history.length, index: history.state?.navIndex, historyId: history.state?.id,
    top: window.navStack.top().id, pop: window.__transitionPops,
    picker: Boolean(document.querySelector('#tidePlanCreateDialog[open] #planCreateSheetBody')),
    ai: !document.getElementById('planAiSheet')?.classList.contains('hidden')
}));
const nextPaint = (page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function serve(context, outside, planAsset, cssAsset) {
    await context.route('**/*', async (route) => {
        const req = route.request(), url = new URL(req.url());
        const file = path.resolve(root, '.' + url.pathname);
        if (url.origin !== origin || path.relative(root, file).startsWith('..')) {
            if (['xhr', 'fetch'].includes(req.resourceType())) outside.push(url.origin);
            return route.abort();
        }
        if (url.pathname === '/plan-ai.js' && (await planAsset?.()) === false) return route.abort();
        if (url.pathname === '/css-src/69-tide-plan-ai.css' && (await cssAsset?.()) === false) return route.abort();
        try {
            let body = await readFile(file);
            if (url.pathname === '/build/generated.css' && !body.includes('--tide-plan-studio-ready')) {
                body = body.toString() + '\n@layer v7 {\n'
                    + await readFile(path.join(root, 'src/features/plan-studio/tide.css'), 'utf8') + '\n}\n';
            }
            await route.fulfill({ body, contentType: mime[path.extname(file)] || 'application/octet-stream' });
        } catch { await route.fulfill({ status: 404 }); }
    });
}

async function boot(page) {
    page.setDefaultTimeout(6000);
    await page.addInitScript(() => {
        window.__transitionPops = 0;
        window.addEventListener('popstate', () => { window.__transitionPops++; });
    });
    await page.goto(origin + '/index.html#/today');
    await page.waitForFunction(() => window.data?._storageMode === 'idb' && window.rehabV7?.lifecycle.activeId === 'today');
}

async function expectReplacement(page, old, range) {
    const sheet = page.locator(aiSheet);
    await sheet.waitFor();
    assert.equal(await sheet.locator('[data-plan-ai-mode][aria-pressed="true"]').textContent(), range);
    await nextPaint(page);
    assert.deepEqual(await placement(page), {
        ...old, top: 'planAiSheet', historyId: 'planAiSheet', picker: false, ai: true
    }, 'same browser history slot, no pending Back, visible AI sheet only');
    await page.evaluate(() => new Promise(resolve => {
        window.addEventListener('popstate', () => resolve(), { once: true });
        history.back();
    }));
    await sheet.waitFor({ state: 'hidden' });
    const after = await placement(page);
    assert.equal(after.route, old.route, 'one browser Back stays on the originating route');
    assert.equal(after.index, old.index - 1);
    assert.equal(after.pop, old.pop + 1);
    assert.equal(after.picker, false);
    assert.equal(after.ai, false);
}

test('cold Today choice and warm Plan Studio week choice reuse exactly one history slot on touch', { timeout: 65000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const [width, height] of [[390, 844], [820, 1180], [1180, 820]]) {
            const context = await browser.newContext(touch(width, height));
            const errors = [], outside = [];
            try {
                await serve(context, outside);
                const page = await context.newPage();
                page.on('pageerror', error => errors.push(error.message));
                await boot(page);
                const before = await archive(page);
                await page.getByRole('button', { name: '手动创建计划', exact: true }).tap();
            await page.locator(picker).waitFor();
                const cold = await placement(page);
                assert.equal(cold.picker, true);
                assert.equal(await page.evaluate(() => typeof window.dataPlanAi?.openPlanAiSheet), 'undefined', 'cold entry');
                await page.locator(picker).getByRole('button', { name: 'AI 今日', exact: true }).tap();
                await expectReplacement(page, cold, '今日');

                await page.locator('.nav-item[data-v7-page="workout"]').tap();
                await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'workout');
                await page.evaluate(async () => {
                    const { mountPlanStudio, createPlanStudioRoomActions } = await import('/src/features/plan-studio/index.js');
                    const host = document.createElement('div');
                    host.id = 'testPlanAiTransition';
                    document.getElementById('workout').prepend(host);
                    mountPlanStudio(host, { data: window.data, view: 'brief', policy: window.planPolicy,
                        roomActions: createPlanStudioRoomActions(window.data) });
                });
                const brief = page.locator('#testPlanAiTransition');
                await brief.getByRole('button', { name: '从今天起生成 7 天', exact: true }).tap();
                const warm = await placement(page);
                assert.equal(warm.picker, true);
                const weekButton = page.locator(picker).getByRole('button', { name: 'AI 7天', exact: true });
                if (width === 390) {
                    const state = () => page.evaluate(() => JSON.stringify({
                        draft: window.data._planAiDraft,
                        body: document.getElementById('planAiSheetBody').innerHTML
                    }));
                    const beforeFailure = await state();
                    await page.evaluate(() => {
                        const replace = history.replaceState;
                        history.replaceState = function (state, ...args) {
                            if (state?.id === 'planAiSheet') {
                                history.replaceState = replace;
                                throw new DOMException('Synthetic History rejection', 'SecurityError');
                            }
                            return replace.call(this, state, ...args);
                        };
                    });
                    await weekButton.tap();
                    await page.locator('.app-toast-text').filter({ hasText: 'AI 计划暂时无法打开' }).waitFor();
                    assert.deepEqual(await placement(page), warm, 'failed history replacement keeps the prior layer');
                    assert.equal(await state(), beforeFailure, 'failed replacement does not publish a different draft or hidden body');
                    assert.equal(await weekButton.isEnabled(), true);
                }
                await weekButton.tap();
                await expectReplacement(page, warm, '7天');
                assert.equal(await brief.getByRole('tab', { name: '简报' }).getAttribute('aria-selected'), 'true');
                assert.equal(await archive(page), before, 'opening and Back must not save plans or batches');
                assert.deepEqual(outside, []);
                assert.deepEqual(errors, []);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

test('failed lazy load retains the Today choice and a late reopen cannot overwrite a user closing it', { timeout: 42000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await browser.newContext(touch(390, 844));
        const outside = [], observed = [], errors = [];
        const { promise: pending, resolve: requested } = Promise.withResolvers();
        const { promise: resume, resolve: release } = Promise.withResolvers();
        try {
            await serve(context, outside, async () => {
                if (observed.push('plan-ai') === 1) return false;
                requested();
                await resume;
                return true;
            });
            const page = await context.newPage();
            page.on('pageerror', error => errors.push(error.message));
            await boot(page);
            const before = await archive(page);
            await page.getByRole('button', { name: '手动创建计划', exact: true }).tap();
            await page.locator(picker).waitFor();
            const original = await placement(page);
            const aiButton = page.locator(picker).getByRole('button', { name: 'AI 今日', exact: true });
            await aiButton.tap();
            await page.locator('.app-toast-text').filter({ hasText: /AI 计划(加载失败|模块尚未加载完成)/ }).waitFor();
            await nextPaint(page);
            assert.deepEqual(observed, ['plan-ai']);
            assert.deepEqual(await placement(page), original, 'failed load keeps the same operable picker and history');
            assert.equal(await aiButton.isEnabled(), true);
            await aiButton.tap();
            await pending;
            try {
                await page.locator(picker).getByRole('button', { name: '关闭', exact: true }).last().tap();
                await page.waitForFunction(() => history.state?.navIndex === 0 && !window.navStack._suppress);
            } finally { release(); }
            await page.waitForFunction(() => typeof window.dataPlanAi?.openPlanAiSheet === 'function');
            await nextPaint(page);
            assert.equal((await placement(page)).top, 'today');
            assert.equal((await placement(page)).ai, false, 'a late load does not reopen after deliberate cancel');
            assert.equal(await archive(page), before);
            assert.deepEqual(outside, []);
            assert.deepEqual(errors, []);
        } finally { release(); await context.close(); }
    } finally { await browser.close(); }
});


test('AI plan styles are lazy and failing or delayed styles never open an unstyled or cancelled sheet', { timeout: 45000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await browser.newContext(touch(390, 844));
        const outside = [], observed = [], errors = [];
        const { promise: pending, resolve: requested } = Promise.withResolvers();
        const { promise: resume, resolve: release } = Promise.withResolvers();
        try {
            await serve(context, outside, undefined, async () => {
                observed.push('styles');
                if (observed.length === 1) return false;
                requested(); await resume; return true;
            });
            const page = await context.newPage();
            page.on('pageerror', error => errors.push(error.message));
            await boot(page);
            assert.deepEqual(observed, []);
            await page.getByRole('button', { name: '手动创建计划', exact: true }).tap();
            await page.locator(picker).waitFor();
            const prior = await placement(page);
            const launch = page.locator(picker).getByRole('button', { name: 'AI 今日', exact: true });
            await launch.tap();
            await page.locator('.app-toast-text').filter({ hasText: /AI 计划暂时无法打开/ }).waitFor();
            assert.deepEqual(await placement(page), prior);
            assert.equal(await launch.isEnabled(), true);
            await launch.tap();
            await pending;
            assert.equal((await placement(page)).ai, false);
            await page.locator(picker).getByRole('button', { name: '关闭', exact: true }).last().tap();
            await page.waitForFunction(() => history.state?.navIndex === 0 && !window.navStack._suppress);
            release();
            await page.waitForFunction(() => !!document.querySelector('link[data-app-css="69-tide-plan-ai"][data-loaded="true"]'));
            await nextPaint(page);
            assert.equal((await placement(page)).ai, false);
            assert.equal((await placement(page)).top, 'today');
            await page.getByRole('button', { name: '手动创建计划', exact: true }).tap();
            await page.locator(picker).waitFor();
            await page.locator(picker).getByRole('button', { name: 'AI 今日', exact: true }).tap();
            await page.locator(aiSheet).waitFor();
            assert.equal(await page.locator('#planAiStatus').evaluate(el => getComputedStyle(el).display), 'flex');
            assert.deepEqual(observed, ['styles','styles']);
            assert.deepEqual(outside, []);
            assert.deepEqual(errors, []);
        } finally { release(); await context.close(); }
    } finally { await browser.close(); }
});
