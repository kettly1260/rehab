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
    for (const [selector, property, expected, pseudo] of pairs) {
        const node = document.querySelector(selector);
        if (!node) { differences.push({ selector, missing: true }); continue; }
        sample.style.setProperty(property, expected);
        const want = getComputedStyle(sample).getPropertyValue(property);
        const actual = getComputedStyle(node, pseudo || null).getPropertyValue(property);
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
    ['.v7-coach-model-entry', 'background-color', 'var(--tide-inlay)', '::after'],
    ['.v7-coach-reasoning-entry', 'background-color', 'var(--tide-inlay)', '::after']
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
            const prompt = page.locator('#advicePrompt'), attach = page.locator('#adviceAttachButton');
            const verifyFocusedPrompt = () => page.evaluate(() => {
                const field = document.querySelector('#advicePrompt'), composer = field.closest('.advice-composer-stack');
                const style = getComputedStyle(composer), fieldStyle = getComputedStyle(field);
                const tone = document.createElement('i');
                composer.append(tone);
                tone.style.color = 'var(--tide-accent)';
                const accent = getComputedStyle(tone).color;
                tone.remove();
                return document.activeElement === field && fieldStyle.outlineStyle === 'none'
                    && parseFloat(style.borderTopLeftRadius) >= 18 && style.borderTopColor === accent;
            });
            await prompt.tap();
            assert.equal(await verifyFocusedPrompt(), true, 'touch focus is on the rounded composer, not a square textarea outline');
            await attach.focus();
            await page.keyboard.press('Shift+Tab');
            assert.equal(await verifyFocusedPrompt(), true, 'keyboard focus is clearly indicated by the same Tide composer ring');
            const focused = await box(page);
            assert.ok(focused.composer.x >= 1 && focused.composer.right <= width - 1
                && focused.composer.top >= 1 && focused.composer.bottom <= height - 1, JSON.stringify(focused));
            if (width < 1024) assert.ok(focused.composer.bottom + 1 < focused.nav.top, JSON.stringify(focused));
            const controls = await page.locator('.tc-composer-controls').evaluate(row => {
                const buttons = ['#adviceAttachButton', '.v7-coach-model-entry', '.v7-coach-reasoning-entry'];
                return buttons.map(selector => {
                    const button = row.querySelector(selector), rect = button.getBoundingClientRect();
                    const skin = getComputedStyle(button, '::after');
                    return { w: rect.width, h: rect.height, skinH: rect.height - parseFloat(skin.top) - parseFloat(skin.bottom) };
                });
            });
            assert.ok(controls.every(({ w, h, skinH }) => w >= 44 && h >= 44 && skinH >= 31 && skinH <= 34), JSON.stringify(controls));
            // Frozen coModelPill fills the free space; the other two controls keep their touch targets.
            const metaWidth = await page.locator('.coComposerMeta').evaluate(node => node.getBoundingClientRect().width);
            assert.ok(controls[1].w > metaWidth / 2, 'model pill takes the main remaining portion of the row like Tide');
            assert.ok(controls[0].w + controls[1].w + controls[2].w <= metaWidth, 'all three controls fit on one row');
            await page.screenshot({ path: path.join(output, `composer-focused-${caption}.png`) });
            await prompt.blur();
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
                    return { text: reply, meta: { finishReason: 'stop', searchEvidence: [{
                        id: 'coach-synthetic-source', title: '合成联网来源', url: 'https://example.com/tide-visual-test',
                        readStatus: 'deep-read', contentExcerpt: '正文不进入已存依据'
                    }, { id: 'invalid-source', title: '不安全来源', url: 'http://localhost/private' }] } };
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
            await evidenceFold.getByText('训练记录 1 条（明细 1 · 摘要 0）', { exact: true }).waitFor();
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
            const chips = inspector.locator('.coCtxCard');
            await chips.first().waitFor();
            assert.equal(await inspector.locator('.advice-context-popover, .advice-context-section').count(), 0);
            if (!wide) {
                assert.equal(await drawer.evaluate(dialog => dialog.open && dialog.matches(':modal')), true);
                assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '关闭分析依据');
            }
            assert.deepEqual(await paint(page, [
                ['.coCtxCard', 'background-color', 'var(--tide-inlay)'],
                ['.coCtxMode [aria-pressed="true"]', 'background-color', 'var(--tide-nav-active)'],
                ['.coCtxMode [aria-pressed="true"]', 'backdrop-filter', 'none'],
                ...(wide ? [] : [['#tc-context-drawer', 'background-color', 'var(--tide-sheet)']])
            ]), []);
            await page.screenshot({ path: path.join(output, `context-${caption}.png`) });
            if (width === 390 || width === 820) {
                const reference = await context.newPage();
                await reference.goto(origin + '/docs/rehab-today-tide/coach.html');
                await reference.locator('#coTopCtxBtn').tap();
                const original = reference.locator('#quickSheet[open]');
                await original.locator('.coCtxInspector').waitFor();
                await reference.waitForFunction(() =>
                    document.querySelector('#quickSheet[open]')?.getAnimations().every(a => a.playState !== 'running'));
                const shape = (locator, selector) => locator.evaluate((node, select) => {
                    const box = node.getBoundingClientRect();
                    const item = node.querySelector(select);
                    const c = getComputedStyle(item);
                    const r = item.getBoundingClientRect();
                    return [Math.round(box.left), Math.round(box.width), c.padding, c.borderRadius, c.gap, Math.round(r.left), Math.round(r.width)];
                }, selector);
                assert.deepEqual(await shape(drawer, '.coCtxCard'), await shape(original, '.coSheetCard'));
                await reference.screenshot({ path: path.join(output, `context-reference-${caption}.png`) });
                await reference.close();
            }
            if (!wide) {
                await page.evaluate(() => history.back());
                await drawer.waitFor({ state: 'hidden' });
                assert.equal(await entry.evaluate(node => document.activeElement === node), true);
                const afterBack = await box(page);
                assert.ok(Math.abs(afterBack.scroll - layout.scroll) <= 3, `reading position ${layout.scroll} → ${afterBack.scroll}`);
                await entry.tap();
            }
            const closeDrawer = async () => {
                await drawer.getByRole('button', { name: '关闭分析依据', exact: true }).tap();
                await drawer.waitFor({ state: 'hidden' });
                await page.waitForFunction(() => !window.navStack?._suppress);
            };
            const selectAnswer = async () => {
                if (wide) return inspector.getByRole('button', { name: '回答证据', exact: true }).tap();
                await closeDrawer();
                const bubble = page.locator('.advice-bubble.assistant').last();
                assert.equal(await bubble.getByRole('button', { name: '消息操作', exact: true }).count(), 0);
                await bubble.getByRole('button', { name: '查看回答详情与快照依据', exact: true }).tap();
            };
            const selectPreview = async () => {
                if (wide) return inspector.getByRole('button', { name: '发送前依据', exact: true }).tap();
                await closeDrawer();
                await entry.tap();
            };
            await selectAnswer();
            const snapshotView = inspector.locator('.tc-evidence-answer');
            await snapshotView.getByText(/依据快照/).waitFor();
            assert.match(await snapshotView.innerText(), /训练记录\s*1 条（明细 1 · 摘要 0）/);
            const sourceLink = snapshotView.getByRole('link', { name: '合成联网来源', exact: true });
            assert.equal(await sourceLink.getAttribute('href'), 'https://example.com/tide-visual-test');
            assert.equal(await sourceLink.getAttribute('rel'), 'noopener noreferrer');
            assert.doesNotMatch(await snapshotView.innerText(), /正文不进入已存依据|不安全来源/);
            const snapshot = await snapshotView.innerText();
            await selectPreview();
            const dimension = inspector.getByRole('button', { name: /训练与康复/ });
            await dimension.tap();
            await inspector.locator('.coCtxDimensions [aria-pressed="false"]').first().waitFor();
            await inspector.locator('.coCtxMode').getByRole('button', { name: /仅提问/ }).tap();
            await inspector.locator('.coCtxDimensions button:disabled').first().waitFor();
            await selectAnswer();
            assert.equal(await snapshotView.innerText(), snapshot, 'Stored evidence stays unchanged after switching scope');
            await selectPreview();
            assert.equal(await page.evaluate(() => window.data.adviceContexts.training), false);
            await inspector.locator('.coCtxMode').getByRole('button', { name: /自动/ }).tap();
            await inspector.locator('.coCtxDimensions button:not(:disabled)').first().waitFor();
            assert.equal(await dimension.getAttribute('aria-pressed'), 'false');
            if (!wide) {
                await drawer.getByRole('button', { name: '关闭分析依据', exact: true }).tap();
                await drawer.waitFor({ state: 'hidden' });
                assert.equal(await entry.evaluate(node => document.activeElement === node), true);
            }

            const picker = page.locator('#tideCoachModels');
            if (width === 390) {
                await page.evaluate(() => {
                    const id = 'other-offline';
                    const ids = [id, 'other-offline-two'];
                    window.ai.cfg.profiles.push(...ids.map(profileId => ({ id: profileId, name: '离线备用连接', provider: 'openai',
                        enabled: true, baseUrl: 'https://example.com' })));
                    const original = window.ai.listSelectableModels;
                    window.ai.listSelectableModels = (...args) => [...original(...args),
                        ...ids.map(profileId => ({ profileId, profileName: '离线备用连接', provider: 'openai', modelId: 'alt-local',
                            displayName: '合成备用', capabilities: { reasoning: true } }))];
                    const check = window.ai.hasProfileCredentials?.bind(window.ai);
                    window.ai.hasProfileCredentials = profile => ids.includes(profile?.id) || check?.(profile);
                });
            }
            await page.locator('.v7-coach-model-entry').tap();
            await picker.getByRole('heading', { name: '选择模型与任务路由' }).waitFor();
            await picker.locator('.coModelRow').first().waitFor();
            assert.deepEqual(await paint(page, [
                ['#tideCoachModels', 'background-color', 'var(--tide-sheet)'],
                ['.coModelRow.is-selected', 'background-color', 'var(--tide-nav-active)']
            ]), []);
            assert.equal(await picker.getByText('仅本次请求临时覆盖', { exact: true }).count(), 0);
            await page.screenshot({ path: path.join(output, `model-${caption}.png`) });
            if (width === 390 || width === 820) {
                const reference = await context.newPage();
                await reference.goto(origin + '/docs/rehab-today-tide/coach.html');
                await reference.locator('#coModelBtn').tap();
                const original = reference.locator('#quickSheet[open]');
                await original.locator('.coModelRow').first().waitFor();
                await reference.waitForFunction(() =>
                    document.querySelector('#quickSheet[open]')?.getAnimations().every(a => a.playState !== 'running'));
                const sizing = loc => loc.evaluate(n => {
                    const shape = n.getBoundingClientRect();
                    const row = n.querySelector('.coModelRow');
                    const card = getComputedStyle(row), rect = row.getBoundingClientRect();
                    return [Math.round(shape.left), Math.round(shape.width), Math.round(rect.width), card.padding, card.borderRadius];
                });
                assert.deepEqual(await sizing(picker), await sizing(original));
                await reference.screenshot({ path: path.join(output, `model-reference-${caption}.png`) });
                await reference.close();
            }
            if (width === 390) {
                const first = picker.getByRole('button', { name: '离线备用连接（1）', exact: true });
                const second = picker.getByRole('button', { name: '离线备用连接（2）', exact: true });
                const all = picker.getByRole('button', { name: '全部供应商', exact: true });
                const favorite = picker.getByRole('button', { name: '仅收藏', exact: true });
                assert.equal(await picker.getByRole('button', { name: '其他连接', exact: true }).count(), 0);
                assert.equal(await picker.locator('.coPickerTabs').evaluate(node => {
                    const rail = node.querySelector('.coProviderRail');
                    const starButton = node.querySelector('.coPickerFavorite');
                    if (!rail || !starButton) return false;
                    const star = starButton.getBoundingClientRect();
                    const panel = node.getBoundingClientRect();
                    return getComputedStyle(node).flexWrap === 'nowrap' && rail.scrollWidth > rail.clientWidth
                        && star.right <= panel.right + 1 && star.width >= 44;
                }), true);
                await first.tap();
                await picker.getByRole('searchbox', { name: '搜索模型' }).fill('合成备用');
                await picker.getByRole('button', { name: '收藏 合成备用' }).tap();
                await favorite.tap();
                assert.equal(await picker.locator('.coModelRow').count(), 1);
                await second.tap();
                assert.equal(await favorite.getAttribute('aria-pressed'), 'true');
                assert.equal(await picker.locator('.coModelRow').count(), 0);
                await all.tap();
                assert.equal(await picker.locator('.coModelRow').count(), 1);
                await favorite.tap();
                assert.equal(await picker.locator('.coModelRow').count(), 2);
                await second.tap();
                assert.equal(await picker.locator('.coModelRow').count(), 1);
                await picker.getByRole('button', { name: '关闭', exact: true }).tap();
                await picker.waitFor({ state: 'hidden' });
                await page.locator('.v7-coach-model-entry').tap();
                await picker.waitFor({ state: 'visible' });
                assert.equal(await second.getAttribute('aria-pressed'), 'true');
                await picker.getByRole('searchbox', { name: '搜索模型' }).fill('合成备用');
                await picker.getByRole('button', { name: '选择 合成备用', exact: true }).tap();
                await page.waitForFunction(() => window.ai.cfg.taskRoutes?.['advice.chat']?.primary?.modelId === 'alt-local'
                    && window.ai.cfg.taskRoutes?.['advice.chat']?.primary?.profileId === 'other-offline-two');
                assert.equal(await page.evaluate(() => window.ai.cfg.taskRoutes?.['advice.vision']?.primary?.modelId || ''), '');
            } else await picker.getByRole('button', { name: '关闭', exact: true }).tap();
            await picker.waitFor({ state: 'hidden' });
            await page.waitForFunction(() => !window.navStack?._suppress);
            const reasoningEntry = page.locator('.v7-coach-reasoning-entry');
            const settings = page.locator('#tideCoachReasoning[open]');
            await reasoningEntry.tap();
            await settings.getByRole('heading', { name: '综合设置 · 推理、联网与依据' }).waitFor();
            assert.equal(await settings.locator('.coTunePanel > .coSheetCard').count(), 3);
            assert.equal(await settings.locator('.md-modal, .ai-reasoning-menu-slot, .ai-reasoning-menu-item').count(), 0);
            assert.deepEqual(await paint(page, [
                ['#tideCoachReasoning', 'background-color', 'var(--tide-sheet)'],
                ['#tideCoachReasoning .coSheetCard', 'background-color', 'var(--tide-inlay)']
            ]), []);
            await page.screenshot({ path: path.join(output, `reasoning-${caption}.png`) });
            if (width === 390 || width === 820) {
                const reference = await context.newPage();
                await reference.goto(origin + '/docs/rehab-today-tide/coach.html');
                await reference.locator('#coTuneBtn').tap();
                const original = reference.locator('#quickSheet[open]');
                await original.getByRole('heading', { name: '综合设置 · 推理、联网与依据' }).waitFor();
                await reference.waitForFunction(() =>
                    document.querySelector('#quickSheet[open]')?.getAnimations().every(a => a.playState !== 'running'));
                const shape = (sheet, cfg) => sheet.evaluate((el, arg) => {
                    const dim = el.getBoundingClientRect();
                    const card = el.querySelector('.coSheetCard');
                    const s = getComputedStyle(card);
                    const bounds = card.getBoundingClientRect();
                    return { w: Math.round(dim.width), left: Math.round(dim.left), cardX: Math.round(bounds.left),
                        cardW: Math.round(bounds.width), cardRadius: s.borderRadius, padding: s.padding, gap: s.gap,
                        handleW: Math.round(el.querySelector(arg.handle).getBoundingClientRect().width),
                        center: Math.round((dim.top + dim.bottom) / 2),
                        bottom: Math.round(dim.bottom) };
                }, cfg);
                const result = await shape(settings, { handle: '.coTuneHandle > span' });
                const expected = await shape(original, { handle: '#handle > span' });
                for (const prop of ['w', 'left', 'cardX', 'cardW', 'cardRadius', 'padding', 'gap', 'handleW']) {
                    assert.equal(result[prop], expected[prop], caption + ' ' + prop);
                }
                assert.equal(width <= 640 ? result.bottom : result.center, width <= 640 ? expected.bottom : expected.center);
                await reference.screenshot({ path: path.join(output, `reasoning-reference-${caption}.png`) });
                await reference.close();
            }
            await settings.getByRole('button', { name: '依据与模板', exact: true }).tap();
            await settings.getByText('选择提示词模板', { exact: true }).waitFor();
            await settings.getByRole('button', { name: '在「我的」编辑模板与长期偏好', exact: true }).waitFor();
            await settings.getByRole('button', { name: '仅提问', exact: true }).tap();
            assert.equal(await settings.getByRole('button', { name: '训练与康复', exact: true }).isDisabled(), true);
            await settings.getByRole('button', { name: '自动', exact: true }).tap();
            if (width === 390) {
                // Record actual route persistence without running any real provider.
                await page.evaluate(() => {
                    window.aiTaskSettings.resolveTargetContext = () => ({
                        modelId: 'offline-coach',
                        profile: { supported: true, options: [{ value: 'auto', label: '自动' }, { value: 'high', label: '深入' }] }
                    });
                    window.searchRegistry.nativeCapabilityState = () => ({ usable: true, reason: '仅用于离线验收' });
                });
                await settings.getByRole('button', { name: '推理与联网', exact: true }).tap();
                await settings.getByRole('button', { name: '深入', exact: true }).tap();
                await page.waitForFunction(() => window.ai.cfg.taskRoutes?.['advice.chat']?.reasoningDepth === 'high');
                await settings.locator('[data-tune-value="high"][aria-pressed="true"]').waitFor();
                await settings.getByRole('button', { name: '自动按需', exact: true }).tap();
                await page.waitForFunction(() => window.ai.cfg.taskRoutes?.['advice.chat']?.network?.mode === 'auto');
                await settings.getByRole('group', { name: '联网模式' })
                    .locator('[data-tune-value="network-mode:auto"][aria-pressed="true"]').waitFor();
                assert.equal(await page.evaluate(() => window.ai.cfg.taskRoutes['advice.chat'].reasoningDepth), 'high');
            }
            await page.keyboard.press('Escape');
            await settings.waitFor({ state: 'detached' });
            assert.equal(await reasoningEntry.evaluate(el => document.activeElement === el), true);
            assert.equal(await page.evaluate(() => window.__coachThemeTest.calls), 1);

            if (resettable || colorMode === 'dark') {
                await page.evaluate(() => { window.__coachThemeTest.fail = true; });
                await page.locator('#advicePrompt').fill('合成模拟限流。');
                await page.locator('#adviceSendBtn').tap();
                const error = page.locator('article.coAiPaper > .advice-error-recovery');
                await error.waitFor();
                assert.deepEqual(await paint(page, [
                    ['.advice-error-recovery', 'background-color', 'var(--tc-error-bg)'],
                    ['.advice-error-recovery', 'backdrop-filter', 'none'],
                    ['.advice-error-hint', 'color', 'var(--tide-error)'],
                    ['.advice-error-actions button', 'background-color', 'var(--tide-surface)']
                ]), []);
                await error.locator('summary').tap();
                assert.equal(await error.locator('details').evaluate(node => node.open), true);
                await page.locator('#appToast.show').waitFor({ state: 'hidden' });
                await page.screenshot({ path: path.join(output, `error-${caption}.png`), animations: 'disabled' });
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
