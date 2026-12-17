// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:38518';
const cache = new Map();
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
    '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const bar = '#ai-coach .tc-bar';
const question = '这是手机和平板的离线恢复验证提问';
const head = '正在整理离线测试回复';
const done = '这是保存后会再次出现的合成教练回复';
const tail = Array.from({ length: 25 }, (_, index) => `第 ${index + 1} 段长文只验证阅读、滚动和底部输入区，不包含任何真实健康数据。`).join('\n\n');
const fullAnswer = done + '\n\n' + tail;

async function serve(context, unexpected, { withCoachStyle = true } = {}) {
    return context.route('**/*', async route => {
        const url = new URL(route.request().url());
        const pathname = url.pathname;
        const filename = path.resolve(root, '.' + pathname);
        if (url.origin !== origin || path.relative(root, filename).startsWith('..')) {
            if (['fetch', 'xhr'].includes(route.request().resourceType())) unexpected.push(url.origin);
            return route.abort();
        }
        try {
            if (!cache.has(pathname)) cache.set(pathname, await readFile(filename));
            let body = cache.get(pathname);
            if (pathname === '/build/generated.css' && !withCoachStyle) {
                body = body.toString('utf8').replaceAll('--tide-coach-ready', '--disabled-tide-fixture-marker');
            }
            return route.fulfill({ body, contentType: mime[path.extname(filename)] || 'application/octet-stream' });
        } catch { return route.fulfill({ status: 404 }); }
    });
}

const geometry = page => page.evaluate(() => {
    const box = selector => {
        const node = document.querySelector(selector), rect = node?.getBoundingClientRect();
        return rect ? { x: rect.left, y: rect.top, w: rect.width, right: rect.right, bottom: rect.bottom,
            h: rect.height, display: node.getClientRects().length ? getComputedStyle(node).display : 'none',
            backdrop: getComputedStyle(node).backdropFilter } : null;
    };
    return {
        vw: innerWidth, vh: innerHeight, app: box('#appShell'),
        overflow: document.documentElement.scrollWidth - innerWidth,
        top: box('#ai-coach .tc-bar'), timeline: box('#ai-coach .advice-v6-chat-list'),
        history: box('#tc-history'), evidence: box('#tc-evidence'),
        prompt: box('#advicePrompt'), send: box('#adviceSendBtn'), model: box('#ai-coach .v7-coach-model-entry'),
        composer: box('#ai-coach .advice-composer-stack'), nav: box('.v7-bottom-nav'),
        welcomeButtons: [...document.querySelectorAll('#ai-coach .tc-welcome button')].map(node => node.getBoundingClientRect().height),
        oldTitle: document.querySelectorAll('#ai-coach .md-top-app-bar, #ai-coach .sect-head').length,
        composers: document.querySelectorAll('#advicePrompt').length,
        titleIds: document.querySelectorAll('#aiCoachPageTitle').length
    };
});

test('Tide Coach replicates the frozen responsive hierarchy and saves one streamed touch turn', { timeout: 85000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    const output = path.join(root, '.tmp', 'tide-coach');
    await mkdir(output, { recursive: true });
    try {
        for (const [width, height] of [[390, 844], [820, 1180], [1180, 820]]) {
            const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true,
                serviceWorkers: 'block', reducedMotion: 'no-preference' });
            const requests = [], errors = [];
            try {
                await serve(context, requests);
                await context.addInitScript(() => localStorage.setItem('storageVersion', '4'));
                const page = await context.newPage();
                page.on('pageerror', error => errors.push(error.message));
                page.setDefaultTimeout(6500);
                await page.goto(origin + '/index.html#/ai-coach');
                await page.waitForFunction(() => window.data?._storageMode === 'idb' && window.rehabV7?.lifecycle.activeId === 'ai-coach');
                await page.getByRole('region', { name: 'AI 教练', exact: true }).getByRole('heading', { name: 'AI 教练', exact: true }).waitFor();
                await page.getByRole('heading', { name: 'Rehab 个人健康教练' }).waitFor();
                await page.waitForFunction(() => {
                    const rect = document.querySelector('.v7-bottom-nav')?.getBoundingClientRect();
                    return rect && Math.abs(rect.left + rect.right - innerWidth) <= 2;
                });
                const layout = await geometry(page);
                const label = `${width}×${height} ${JSON.stringify(layout)}`;
                assert.equal(layout.oldTitle, 0, label);
                assert.equal(layout.composers, 1, label);
                assert.equal(layout.titleIds, 1, label);
                assert.ok(layout.app.w >= width - 2 && layout.overflow <= 1, label);
                const aligned = width >= 1024 ? layout.top.y >= layout.nav.bottom && layout.top.y <= layout.nav.bottom + 30 : layout.top.y <= 35;
                assert.ok(aligned && layout.top.h <= 62 && layout.prompt.w >= 140, label);
                assert.ok(layout.send.w >= 44 && layout.model.y >= layout.prompt.bottom - 1, label);
                assert.equal(layout.welcomeButtons.length, 2, label);
                assert.ok(layout.welcomeButtons.every(size => size >= 44 && size <= 58), label);
                assert.match(layout.composer.backdrop, /blur\(8px\)/, label);
                if (width >= 1024) {
                    assert.ok(layout.history.w >= 150 && layout.history.right < layout.timeline.x
                        && layout.timeline.right < layout.evidence.x, label);
                    await page.getByRole('button', { name: '回答证据', exact: true }).tap();
                    await page.getByText('还没有可查看的回答。', { exact: true }).waitFor();
                    await page.getByRole('button', { name: '发送前依据', exact: true }).tap();
                } else {
                    assert.equal(layout.history.display, 'none', label);
                    assert.equal(layout.evidence.display, 'none', label);
                    assert.ok(layout.timeline.y - layout.top.bottom <= 20, label);
                    assert.ok(layout.composer.bottom + 1 < layout.nav.y, label);
                }
                await page.screenshot({ path: path.join(output, `empty-${width}x${height}.png`) });

                await page.evaluate(({ head, fullAnswer }) => {
                    const probe = window.__tideCoach = { calls: 0, unexpected: 0 };
                    window.ai.resolveTaskConfig = () => ({ enabled: true, provider: 'openai', model: 'sol-coach-offline' });
                    window.ai.run = async () => { probe.unexpected++; throw new Error('Browsing controls must not request inference'); };
                    window.ai.runStream = async (_task, _messages, _budget, onToken) => {
                        probe.calls++;
                        onToken?.(head, head);
                        await new Promise(resolve => { probe.finish = resolve; });
                        onToken?.(fullAnswer, head + '\n\n' + fullAnswer);
                        return { text: fullAnswer, meta: { finishReason: 'stop' } };
                    };
                }, { head, fullAnswer });
                const search = page.locator(bar + ' [data-tc-action="search"]');
                await search.tap();
                const searchInput = page.locator('#adviceSearchInput');
                await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
                assert.equal(await page.evaluate(() => document.activeElement?.id), 'adviceSearchInput', label);
                await searchInput.fill('未匹配的合成查询');
                await page.getByText('没有匹配的聊天记录', { exact: true }).waitFor();
                if (width < 1024) {
                    await search.tap();
                    assert.equal(await search.evaluate(button => document.activeElement === button), true, label);
                } else await searchInput.fill('');
                await page.getByRole('heading', { name: 'Rehab 个人健康教练' }).waitFor();

                await page.locator('#adviceAttachButton').tap();
                const opening = page.waitForEvent('filechooser');
                await page.getByRole('button', { name: /添加文件/ }).tap();
                await (await opening).setFiles({ name: 'coach-fixture.txt', mimeType: 'text/plain', buffer: Buffer.from('合成附件') });
                await page.getByText('coach-fixture.txt', { exact: true }).waitFor();
                assert.deepEqual(await page.evaluate(() => [window.__tideCoach.calls, window.__tideCoach.unexpected]), [0, 0]);

                await page.locator('#advicePrompt').fill(question);
                await page.locator('#advicePrompt').evaluate(node => node.dispatchEvent(new KeyboardEvent('keydown',
                    { key: 'Enter', isComposing: true, bubbles: true })));
                assert.equal(await page.locator('#advicePrompt').inputValue(), question);
                assert.equal(await page.evaluate(() => window.__tideCoach.calls), 0);
                await page.evaluate(() => {
                    Object.defineProperty(visualViewport, 'height', { configurable: true, value: innerHeight - 254 });
                    visualViewport.dispatchEvent(new Event('resize'));
                });
                await page.waitForFunction(() => document.documentElement.dataset.v7Keyboard === 'visible');
                assert.ok((await geometry(page)).composer.bottom <= height - 254, 'composer clears simulated keyboard');
                await page.evaluate(() => {
                    delete visualViewport.height;
                    visualViewport.dispatchEvent(new Event('resize'));
                });
                await page.waitForFunction(() => document.documentElement.dataset.v7Keyboard !== 'visible');
                await page.locator('#adviceSendBtn').tap();
                await page.getByText(head, { exact: true }).waitFor();
                await page.locator('#adviceSendBtn[aria-label="停止生成"]').waitFor();
                await page.evaluate(() => window.__tideCoach.finish());
                await page.getByText(done, { exact: true }).waitFor();
                await page.waitForFunction(() => !window.data._adviceSending);
                const saved = await page.evaluate(async () => await window.adviceCollections.getAll());
                assert.equal(saved.filter(row => row.content === question && row.role === 'user').length, 1, label);
                assert.equal(saved.filter(row => row.content === fullAnswer && row.role === 'assistant').length, 1, label);
                assert.equal(await page.evaluate(() => window.__tideCoach.calls), 1, label);
                await page.locator('.tc-insight-button').tap();
                assert.equal(await page.locator('.tc-insight-button').getAttribute('aria-expanded'), 'true');
                assert.equal(await page.evaluate(() => window.__tideCoach.unexpected), 0);
                await page.locator('.tc-insight-button').tap();
                const paper = await page.evaluate(() => {
                    const user = document.querySelector('.advice-bubble.user');
                    const assistant = document.querySelector('.advice-bubble.assistant');
                    const measure = bubble => {
                        const style = getComputedStyle(bubble);
                        return { ...bubble.getBoundingClientRect().toJSON(), className: bubble.className,
                            leftMargin: style.marginLeft, rightMargin: style.marginRight, maxWidth: style.maxWidth };
                    };
                    return { user: measure(user), assistant: measure(assistant), blur: getComputedStyle(assistant).backdropFilter };
                });
                assert.ok(paper.user.left > paper.assistant.left && Math.abs(paper.user.right - paper.assistant.right) <= 3,
                    `${label} ${JSON.stringify(paper)}`);
                assert.equal(paper.blur, 'none', label);
                await page.screenshot({ path: path.join(output, `chat-${width}x${height}.png`) });
                await page.evaluate(() => window.data.scrollAdviceToLatest(true, 'auto'));
                await page.waitForFunction(() => {
                    const content = document.querySelector('#ai-coach .advice-bubble.assistant');
                    const composer = document.querySelector('#ai-coach .advice-composer-stack');
                    const scroller = window.data._adviceScrollContainer();
                    return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2
                        && content.getBoundingClientRect().bottom <= composer.getBoundingClientRect().top + 3;
                }).catch(async error => {
                    const scroll = await page.evaluate(() => {
                        const scroller = window.data._adviceScrollContainer();
                        const last = document.querySelector('#ai-coach .advice-bubble.assistant');
                        return { scrollTop: scroller.scrollTop, remaining: scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
                            messageBottom: last.getBoundingClientRect().bottom };
                    });
                    throw new Error(`${width}x${height}: ${JSON.stringify({ scroll, layout: await geometry(page) })}`, { cause: error });
                });
                await page.screenshot({ path: path.join(output, `latest-${width}x${height}.png`) });
                await page.reload();
                await page.getByText(done, { exact: true }).waitFor();
                assert.deepEqual(errors, [], label);
                assert.deepEqual(requests, [], label);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

test('Tide Coach fails readably without the layout stylesheet instead of mounting a second tree', { timeout: 15000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        await serve(context, [], { withCoachStyle: false });
        const page = await context.newPage();
        await page.goto(origin + '/index.html#/ai-coach');
        await page.getByText('AI 教练界面暂未加载，请刷新后重试。', { exact: true }).waitFor();
        assert.equal(await page.locator('#advicePrompt').count(), 0);
        await context.close();
    } finally { await browser.close(); }
});
