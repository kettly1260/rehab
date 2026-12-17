// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const origin = 'http://127.0.0.1:38546';
const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, '.tmp', 'tide-coach-theme');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const transcript = '## 合成回顾\n\n这是离线验收的教练答复。\n\n> 这里仅检查纸面正文、证据折叠和阅读位置。\n\n' +
    Array.from({ length: 22 }, (_, i) => `第 ${i + 1} 段合成文字。打开分析依据不能把正在阅读的内容滚走。`).join('\n\n');
const box = page => page.evaluate(() => {
    const measure = selector => {
        const node = document.querySelector(selector);
        const rect = node.getBoundingClientRect();
        return { x: rect.x, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height };
    };
    return {
        prompt: measure('#advicePrompt'), send: measure('#adviceSendBtn'), model: measure('.v7-coach-model-entry'),
        composer: measure('.advice-composer-stack'), nav: measure('.v7-bottom-nav'), history: measure('.tc-history'),
        evidence: measure('.tc-evidence'), insight: measure('.tc-insight-button'), reading: measure('.advice-v6-chat-list'),
        overflow: document.documentElement.scrollWidth - innerWidth, width: innerWidth,
        scroll: window.data._adviceScrollContainer()?.scrollTop
    };
});

const inspectPaint = ({ pairs, settled = false }) => {
    const sample = document.createElement('i');
    document.querySelector('#ai-coach').append(sample);
    const differences = [];
    for (const [selector, property, expected] of pairs) {
        const node = document.querySelector(selector);
        if (!node) { differences.push({ selector, missing: true }); continue; }
        sample.style.setProperty(property, expected);
        const want = getComputedStyle(sample).getPropertyValue(property);
        const actual = getComputedStyle(node).getPropertyValue(property);
        if (actual !== want) differences.push({ selector, property, actual, want });
        sample.style.removeProperty(property);
    }
    sample.remove();
    return settled ? differences.length === 0 : differences;
};
const paint = (page, pairs) => page.evaluate(inspectPaint, { pairs });

const field = ['#ai-coach', 'background-color', 'var(--tide-base)'];
const actualChrome = [
    field,
    ['#appShell', 'background-color', 'var(--tide-base)'],
    ['.tc-bar', 'background-color', 'var(--tide-veil)'],
    ['.advice-composer-stack', 'background-color', 'var(--tide-sheet)'],
    ['#advicePrompt', 'color', 'var(--tide-ink)'],
    ['.v7-coach-model-entry', 'background-color', 'var(--tide-inlay)'],
    ['.v7-coach-reasoning-entry', 'background-color', 'var(--tide-inlay)']
];
const readingPaint = [
    ['.advice-bubble.user', 'background-color', 'var(--tc-user-bg)'],
    ['.advice-bubble.assistant', 'background-color', 'var(--tide-surface)'],
    ['.advice-bubble.assistant .advice-bubble-content', 'color', 'var(--tide-ink)'],
    ['.advice-bubble.assistant', 'backdrop-filter', 'none'],
    ['.advice-evidence-card', 'background-color', 'var(--tide-inlay)'],
    ['.advice-bubble.assistant blockquote', 'background-color', 'var(--tide-inlay)']
];

for (const [width, height, mode, seed, colorMode] of [
    [390, 844, 'tide', '#43674d', 'light'],
    [531, 1213, 'tide', '#43674d', 'light'],
    [820, 1180, 'blue', '#0061a4', 'dark'],
    [1180, 820, 'custom', '#a74871', 'light']
]) {
    test(`Tide Coach inner palette and drawer ${width}×${height} ${mode} ${colorMode}`, { timeout: 45000 }, async () => {
        const { browser } = await launchAuditBrowser(chromium);
        const resettable = width === 531;
        const wide = width >= 1024;
        const caption = `${width}x${height}-${mode}-${colorMode}`;
        const external = [], errors = [], files = new Map();
        try {
            await mkdir(output, { recursive: true });
            const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true,
                serviceWorkers: 'block', colorScheme: colorMode });
            await context.route('**/*', async route => {
                const url = new URL(route.request().url());
                const file = path.resolve(root, '.' + url.pathname);
                if (url.origin !== origin || path.relative(root, file).startsWith('..')) {
                    if (['fetch', 'xhr'].includes(route.request().resourceType())) external.push(url.origin);
                    return route.abort();
                }
                try {
                    if (!files.has(file)) files.set(file, await readFile(file));
                    return route.fulfill({ body: files.get(file), contentType: types[path.extname(file)] || 'application/octet-stream' });
                } catch { return route.fulfill({ status: 404 }); }
            });
            await context.addInitScript(({ mode, seed, colorMode }) => {
                localStorage.setItem('storageVersion', '4');
                localStorage.setItem('rehab_pro_theme_cfg', JSON.stringify({ mode, seed, colorMode }));
            }, { mode, seed, colorMode });
            const page = await context.newPage();
            page.on('pageerror', error => errors.push(error.message));
            page.setDefaultTimeout(7500);
            await page.goto(origin + '/index.html');
            await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'today');
            await page.locator('.nav-item[data-v7-page="ai-coach"]').tap();
            await page.locator('.tc-welcome').waitFor();
            assert.match(page.url(), /#\/ai\/advice/);
            assert.equal(await page.title(), '训练助手');
            assert.deepEqual(await paint(page, [...actualChrome, ['.tc-welcome', 'background-color', 'var(--tide-surface)']]), []);
            const tones = await page.evaluate(() => {
                const scheme = getComputedStyle(document.documentElement);
                return Object.fromEntries(['base', 'surface', 'inlay', 'ink', 'sheet', 'nav-active'].map(key =>
                    [key, scheme.getPropertyValue('--tide-' + key).trim()]));
            });
            console.log(caption, tones);
            await page.screenshot({ path: path.join(output, `empty-${caption}.png`) });

            await page.evaluate(reply => {
                const probe = window.__coachThemeTest = { calls: 0, fail: false };
                const profile = { profileId: 'tide-coach-model', provider: 'openai', model: 'offline-coach' };
                window.ai.resolveTaskConfig = () => ({ ...profile, enabled: true });
                window.ai.listSelectableModels = () => [{ ...profile, modelId: profile.model, displayName: '合成 Coach 模型', profileName: '离线夹具' }];
                window.ai.run = async () => { throw new Error('意外非流式推理'); };
                window.ai.runStream = async () => {
                    probe.calls++;
                    if (probe.fail) throw Object.assign(new Error('Synthetic rate limit'), { status: 429 });
                    return { text: reply, meta: { finishReason: 'stop' } };
                };
                const day = window.data.logicalDateKey();
                window.data.db.history.push({ id: 'coach-theme-fixture', dayKey: day, date: day,
                    duration: 360, actions: [{ name: '合成历史记录' }] });
                window.data.refreshAdviceModelChip?.();
            }, transcript);
            await page.locator('#advicePrompt').fill('合成提问：回顾我的训练和康复记录。');
            await page.locator('#adviceSendBtn').tap();
            await page.getByText('这是离线验收的教练答复。', { exact: true }).waitFor();
            await page.waitForFunction(() => !window.data._adviceSending);
            const evidenceFold = page.locator('.advice-bubble.assistant .advice-evidence-card');
            await evidenceFold.locator('summary').tap();
            assert.ok(await evidenceFold.getAttribute('open') !== null);
            await evidenceFold.getByText('训练记录 1 条', { exact: true }).waitFor();
            assert.deepEqual(await paint(page, readingPaint), []);
            assert.ok((await box(page)).insight.height >= 44 && (await box(page)).insight.height <= 52);
            await page.locator('.tc-insight-button').tap();
            assert.equal(await page.locator('.tc-insight-button').getAttribute('aria-expanded'), 'true');
            await page.locator('.tc-insight-button').tap();
            assert.equal(await page.locator('.tc-insight-button').getAttribute('aria-expanded'), 'false');

            await page.evaluate(() => { window.data._adviceScrollContainer().scrollTop = 240; });
            const layout = await box(page);
            assert.ok(layout.overflow <= 1 && layout.composer.x >= 0 && layout.composer.right <= width, JSON.stringify(layout));
            assert.ok(layout.prompt.bottom <= layout.model.top && layout.send.height >= 44, JSON.stringify(layout));
            if (wide) {
                assert.ok(layout.history.right < layout.reading.x && layout.reading.right < layout.evidence.x, JSON.stringify(layout));
            } else {
                assert.ok(layout.composer.bottom + 1 < layout.nav.top, JSON.stringify(layout));
            }
            await page.screenshot({ path: path.join(output, `chat-${caption}.png`) });

            const entry = page.locator('.tc-bar [data-tc-action="context"]');
            const drawer = page.locator('#tc-context-drawer');
            const inspector = page.locator('#tc-evidence');
            assert.equal(await page.locator('#ai-coach [data-tc-action="context"]').count(), 1);
            await entry.tap();
            const chips = inspector.locator('.advice-context-section');
            await chips.first().waitFor();
            if (!wide) {
                assert.equal(await drawer.evaluate(dialog => dialog.open && dialog.matches(':modal')), true);
                assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '关闭分析依据');
            }
            assert.deepEqual(await paint(page, [
                ['.advice-context-section', 'background-color', 'var(--tide-inlay)'],
                ['.advice-context-mode-row .advice-pill.active', 'background-color', 'var(--tide-nav-active)'],
                ['.advice-context-mode-row .advice-pill.active', 'backdrop-filter', 'none'],
                ...(wide ? [] : [['#tc-context-drawer', 'background-color', 'var(--tide-sheet)']])
            ]), []);
            await page.screenshot({ path: path.join(output, `context-${caption}.png`) });
            await inspector.getByRole('button', { name: '回答证据', exact: true }).tap();
            await inspector.getByText('最近一条回答的依据', { exact: true }).waitFor();
            await inspector.getByRole('button', { name: '发送前依据', exact: true }).tap();
            if (!wide) {
                await page.evaluate(() => history.back());
                await drawer.waitFor({ state: 'hidden' });
                assert.equal(await entry.evaluate(node => document.activeElement === node), true);
                const afterBack = await box(page);
                assert.ok(Math.abs(afterBack.scroll - layout.scroll) <= 3, `reading position ${layout.scroll} → ${afterBack.scroll}`);
                await entry.tap();
            }
            const dimension = inspector.getByRole('button', { name: /训练与康复/ });
            await dimension.tap();
            await inspector.locator('.advice-context-toggles [aria-pressed="false"]').first().waitFor();
            await inspector.locator('.advice-context-mode-row').getByRole('button', { name: /仅提问/ }).tap();
            await inspector.locator('.advice-context-toggles button:disabled').first().waitFor();
            assert.equal(await page.evaluate(() => window.data.adviceContexts.training), false);
            await inspector.locator('.advice-context-mode-row').getByRole('button', { name: /自动/ }).tap();
            await inspector.locator('.advice-context-toggles button:not(:disabled)').first().waitFor();
            assert.equal(await dimension.getAttribute('aria-pressed'), 'false');
            if (!wide) {
                await drawer.getByRole('button', { name: '关闭分析依据', exact: true }).tap();
                await drawer.waitFor({ state: 'hidden' });
                assert.equal(await entry.evaluate(node => document.activeElement === node), true);
            }

            // Both production sheets are opened by their original handlers and remain local.
            const picker = page.locator('#aiModelPickerSheet');
            await page.locator('.v7-coach-model-entry').tap();
            await picker.locator('.model-picker-tabs').waitFor();
            assert.deepEqual(await paint(page, [
                ['#aiModelPickerSheet .md-modal-sheet-card', 'background-color', 'var(--tide-sheet)'],
                ['.model-picker-tabs', 'background-color', 'var(--tide-inlay)']
            ]), []);
            await page.screenshot({ path: path.join(output, `model-${caption}.png`) });
            await picker.getByRole('button', { name: '关闭', exact: true }).tap();
            await picker.waitFor({ state: 'hidden' });
            await page.locator('.v7-coach-reasoning-entry').tap();
            await picker.locator('.ai-reasoning-menu-item').first().waitFor();
            assert.deepEqual(await paint(page, [
                ['#aiModelPickerSheet .md-modal-sheet-card', 'background-color', 'var(--tide-sheet)'],
                ['.ai-reasoning-menu-item', 'background-color', 'var(--tide-inlay)']
            ]), []);
            await picker.getByRole('button', { name: '关闭', exact: true }).tap();
            await picker.waitFor({ state: 'hidden' });
            assert.equal(await page.evaluate(() => window.__coachThemeTest.calls), 1);

            if (resettable || colorMode === 'dark') {
                await page.evaluate(() => { window.__coachThemeTest.fail = true; });
                await page.locator('#advicePrompt').fill('合成模拟限流。');
                await page.locator('#adviceSendBtn').tap();
                const error = page.locator('.advice-error-recovery');
                await error.waitFor();
                assert.deepEqual(await paint(page, [
                    ['.advice-error-recovery', 'background-color', 'var(--tc-error-bg)'],
                    ['.advice-error-recovery', 'backdrop-filter', 'none'],
                    ['.advice-error-hint', 'color', 'var(--tide-error)'],
                    ['.advice-error-actions button', 'background-color', 'var(--tide-surface)']
                ]), []);
                await error.locator('summary').tap();
                assert.equal(await error.locator('details').evaluate(node => node.open), true);
                await page.screenshot({ path: path.join(output, `error-${caption}.png`) });
                assert.equal(await page.evaluate(() => window.__coachThemeTest.calls), 2);
            }
            if (resettable) {
                await page.evaluate(() => { window.theme.setMode('dark'); window.theme.setCustom('#a74871'); });
                await page.waitForFunction(() => document.documentElement.dataset.themeMode === 'dark'
                    && document.documentElement.dataset.tidePreset === 'legacy');
                await page.waitForFunction(inspectPaint, { pairs: [...actualChrome, ...readingPaint], settled: true });
                assert.deepEqual(await paint(page, [...actualChrome, ...readingPaint]), []);
                await page.setViewportSize({ width: 600, height });
                await page.waitForFunction(() => innerWidth === 600);
                assert.ok((await box(page)).overflow <= 1);
                await page.screenshot({ path: path.join(output, 'chat-600x1213-custom-dark.png') });
                // Reposition the actual inspector across the breakpoint without recreating it or clearing settings.
                await entry.tap();
                await drawer.waitFor();
                const original = await inspector.elementHandle();
                await page.setViewportSize({ width: 1180, height: 820 });
                await page.waitForFunction(() => document.querySelector('.tc-page > #tc-evidence'));
                await drawer.waitFor({ state: 'hidden' });
                await page.waitForFunction(() => window.navStack?.top()?.id === 'ai-coach' && !window.navStack?._suppress);
                assert.equal(await original.evaluate(node => node === document.querySelector('#tc-evidence')), true);
                assert.equal(await dimension.getAttribute('aria-pressed'), 'false');
                await page.setViewportSize({ width: 531, height });
                await page.waitForFunction(() => document.querySelector('#tc-context-drawer > #tc-evidence'));
                await entry.tap();
                assert.equal(await dimension.getAttribute('aria-pressed'), 'false');
                await drawer.getByRole('button', { name: '关闭分析依据', exact: true }).tap();
                await page.locator('.nav-item[data-v7-page="records"]').tap();
                await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'records');
                await page.locator('.nav-item[data-v7-page="ai-coach"]').tap();
                await page.locator('.tc-bar').waitFor();
                assert.equal(await page.locator('#tc-context-drawer').count(), 1);
                assert.equal(await page.locator('#ai-coach [data-tc-action="context"]').count(), 1);
            }
            assert.deepEqual(external, []);
            assert.deepEqual(errors, []);
            await context.close();
        } finally { await browser.close(); }
    });
}
