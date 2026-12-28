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
                assert.equal(await page.getByRole('group', { name: '对话快速跳转' }).count(), 0, 'empty state has no jump controls');
                await page.waitForFunction(() => {
                    const rect = document.querySelector('.v7-bottom-nav')?.getBoundingClientRect();
                    return rect && Math.abs(rect.left + rect.right - innerWidth) <= 2;
                });
                const layout = await geometry(page);
                const label = `${width}×${height} ${JSON.stringify(layout)}`;
                assert.equal(layout.oldTitle, 0, label);
                assert.equal(await page.locator('#aiCoachContent > .coCenter[data-coach-native]').count(), 1, 'Tide mounts its own scaffold');
                assert.equal(await page.locator('#aiCoachContent .advice-v6-page, #aiCoachContent .advice-v6-filter-bar').count(), 0, 'normal route never mounts legacy view');
                assert.equal(await page.locator('.coComposer > .coInputRow > #advicePrompt').count(), 1);
                assert.equal(await page.locator('.coComposer > .coComposerMeta > .advice-attach-actions > #adviceAttachButton').count(), 1);
                assert.equal(await page.locator('.coComposerMeta .v7-coach-model-entry, .coComposerMeta .v7-coach-reasoning-entry').count(), 2);
                assert.equal(await page.locator('.coTimeline > .coMessages').count(), 1);
                const modelBox = await page.locator('.v7-coach-model-entry').boundingBox();
                const toolBox = await page.locator('.coComposerMeta').boundingBox();
                assert.ok(modelBox.width > toolBox.width / 2, 'model pill fills main row like design');
                assert.equal(layout.composers, 1, label);
                assert.equal(layout.titleIds, 1, label);
                assert.ok(layout.app.w >= width - 2 && layout.overflow <= 1, label);
                const aligned = width >= 1024 ? layout.top.y >= layout.nav.bottom && layout.top.y <= layout.nav.bottom + 30 : layout.top.y <= 35;
                assert.ok(aligned && layout.top.h <= 62 && layout.prompt.w >= 140, label);
                const controls = await page.locator('.tc-bar button:visible').evaluateAll(rows => rows.map(row => ({...row.getBoundingClientRect().toJSON(), label:row.getAttribute('aria-label')})));
                const navControls = controls.filter(row => !row.label?.includes('更多操作') || row.width > 0);
                assert.ok(navControls.every(row=>row.left>=layout.top.x-1 && row.right<=layout.top.right+1 && row.height>=44), JSON.stringify(navControls));
                assert.ok(layout.send.w >= 44 && layout.model.y >= layout.prompt.bottom - 1, label);
                if (width < 1024) {
                    assert.ok(layout.composer.h <= 108 && layout.composer.h >= 90, label);
                    assert.ok(layout.nav.y - layout.composer.bottom >= 2 && layout.nav.y - layout.composer.bottom <= 8, label);
                }
                assert.equal(layout.welcomeButtons.length, 2, label);
                assert.ok(layout.welcomeButtons.every(size => size >= 44 && size <= 58), label);
                assert.match(layout.composer.backdrop, /blur\(8px\)/, label);
                if (width >= 1024) {
                    assert.ok(layout.history.w >= 150 && layout.history.right < layout.timeline.x
                        && layout.timeline.right < layout.evidence.x, label);
                    const left = page.getByRole('button', { name: '会话管理' });
                    const right = page.getByRole('button', { name: '依据检查边栏' });
                    const stable = await page.locator('#advicePrompt').elementHandle();
                    await page.locator('#advicePrompt').fill('侧栏切换不会丢失草稿');
                    await left.tap();
                    assert.equal(await left.getAttribute('aria-expanded'), 'false');
                    assert.equal(await right.getAttribute('aria-expanded'), 'true');
                    assert.equal(await page.locator('#tc-history').isHidden(), true);
                    await right.tap();
                    assert.equal(await right.getAttribute('aria-expanded'), 'false');
                    assert.equal(await page.locator('#tc-evidence').isHidden(), true);
                    assert.ok((await geometry(page)).timeline.w > layout.timeline.w);
                    assert.equal(await stable.evaluate(node => node === document.querySelector('#advicePrompt')), true);
                    assert.equal(await page.locator('#advicePrompt').inputValue(), '侧栏切换不会丢失草稿');
                    await page.locator('#advicePrompt').fill('');
                    await page.getByRole('button', { name: '搜历史', exact: true }).tap();
                    const independentSearch = page.getByRole('dialog', { name: '搜索聊天记录' });
                    await independentSearch.waitFor();
                    assert.equal(await left.getAttribute('aria-expanded'), 'false', 'search must not expand management rail');
                    assert.equal(await independentSearch.locator('.tc-session-entry').count(), 0);
                    await independentSearch.getByRole('button', { name: '关闭搜索' }).tap();
                    await independentSearch.waitFor({ state: 'hidden' });
                    await left.tap();
                    assert.equal(await left.getAttribute('aria-expanded'), 'true');
                    assert.equal(await page.locator('#tc-history').getByRole('searchbox').count(), 0);
                    await page.getByRole('button', { name: '上下文与分析依据', exact: true }).tap();
                    assert.equal(await right.getAttribute('aria-expanded'), 'true');
                    await page.getByRole('button', { name: '回答证据', exact: true }).tap();
                    await page.getByText(/获得回答后，可检查这条回答/).waitFor();
                    await page.getByRole('button', { name: '发送前依据', exact: true }).tap();
                } else {
                    assert.equal(await page.getByRole('button', { name: '会话管理' }).count(), 1, label);
                    assert.equal(await page.getByRole('button', { name: '依据检查边栏' }).count(), 0, label);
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
                const searchDialog = page.getByRole('dialog', { name: '搜索聊天记录' });
                await searchDialog.getByText('没有匹配的消息。', { exact: true }).waitFor();
                assert.equal(await searchDialog.locator('.tc-session-entry').count(), 0);
                await searchDialog.getByRole('button', { name: '关闭搜索', exact:true }).tap();
                await searchDialog.waitFor({state:'hidden'});
                assert.equal(await search.evaluate(button => document.activeElement === button), true, label);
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
                // The real stream owns the same native content node throughout the turn.
                assert.equal(await page.locator('article.coAiPaper > .coProse.advice-bubble-content').count(), 1);
                assert.equal(await page.evaluate(() => window.data._adviceSending), true);
                await page.locator('#appToast.show').waitFor({ state:'hidden' });
                await page.screenshot({path:path.join(output,`native-stream-${width}x${height}.png`),animations:'disabled'});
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
                // Real Tide article order (not a rearranged legacy message header).
                assert.equal(await page.locator('article.coUserBubble > .coUserFoot > .advice-bubble-actions').count(), 1);
                assert.equal(await page.locator('article.coUserBubble > .advice-bubble-head').count(), 0);
                assert.equal(await page.locator('article.coAiPaper > .coAiHead > .coAiAuthor').count(), 1);
                assert.equal(await page.locator('article.coAiPaper > .coProse.advice-bubble-content').count(), 1);
                assert.equal(await page.locator('article.coAiPaper > .coAiFoot > .advice-bubble-actions').count(), 1);
                const nativeOrder = await page.locator('article.coUserBubble').evaluate(node => [...node.children].map(n => n.className));
                assert.ok(nativeOrder[0].includes('advice-message-attachments') && nativeOrder[1].includes('coUserText') && nativeOrder.at(-1).includes('coUserFoot'));
                assert.equal(await page.locator('link[data-app-css="67-tide-coach-messages"][data-loaded="true"]').count(),1);
                await page.locator('#appToast.show').waitFor({ state: 'hidden' });
                await page.screenshot({ path: path.join(output, `chat-${width}x${height}.png`), animations: 'disabled' });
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

test('Tide Coach jumps stay above the composer and operate on real saved turns', { timeout: 60000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const [width, height] of [[390, 844], [820, 1180]]) {
            const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true,
                reducedMotion: 'reduce', serviceWorkers: 'block' });
            try {
                const requests = [], errors = [];
                await serve(context, requests);
                await context.addInitScript(() => {
                    localStorage.setItem('storageVersion', '4');
                    const start = Date.now() - 60000;
                    const records = Array.from({ length: 16 }, (_, index) => {
                        const role = index % 2 ? 'assistant' : 'user', at = start + index * 1000;
                        return { id: 'tide-jump-' + index, role, at: new Date(at).toISOString(), updatedAt: at,
                            content: role === 'user' ? '离线定位锚点 ' + index : Array(8).fill('离线草稿段落，只用于验证阅读位置。').join('\n\n') };
                    });
                    localStorage.setItem('rehab_pro_universal_db', JSON.stringify({
                        schemaVersion: 1, lastModified: start, actions: [], routines: [], history: [],
                        health: { aiAdviceChat: records }
                    }));
                });
                const page = await context.newPage();
                page.setDefaultTimeout(7500);
                page.on('pageerror', error => errors.push(error.message));
                await page.goto(origin + '/index.html#/ai-coach?range=week');
                const jump = page.getByRole('group', { name: '对话快速跳转' });
                await page.getByText('离线定位锚点 8', { exact: true }).waitFor({ state: 'attached' });
                const scroll = () => page.evaluate(() => window.data._adviceScrollContainer().scrollTop);
                await page.waitForFunction(() => {
                    const data = window.data, root = document.querySelector('#ai-coach[data-tide-coach="true"].active');
                    const timeline = root?.querySelector('.tc-session-timeline');
                    return data?._readyState === 'ready' && data._storageMode === 'idb' && !data._adviceResetOnNextRender
                        && window.rehabV7?.lifecycle?.activeId === 'ai-coach' && data._coachSessions && timeline?.isConnected
                        && data._adviceScrollEl === root && data._adviceScrollContainer() === root
                        && timeline.querySelectorAll('.advice-bubble').length === 16;
                });
                // Legacy bubbles can already exist while Tide is still mounting.
                // Target the actual visible transcript after its layout has settled;
                // physically wheel towards the middle from its actual starting edge.
                // A large stored transcript may still be settling content-visibility's
                // intrinsic height. Require a hit on the live timeline, not a fixed
                // number of animation frames (the wheel still acts on the actual DOM).
                await page.waitForFunction(() => {
                    const root=window.data._adviceScrollContainer(), timeline=root.querySelector('.tc-session-timeline');
                    const r=timeline.getBoundingClientRect(),v=root.getBoundingClientRect();
                    const top=Math.max(r.top,v.top,root.querySelector('.tc-bar').getBoundingClientRect().bottom+12);
                    const bottom=Math.min(r.bottom,v.bottom,root.querySelector('.advice-composer-stack').getBoundingClientRect().top-12);
                    const x=(Math.max(r.left,v.left)+Math.min(r.right,v.right))/2,y=(top+bottom)/2;
                    return bottom>top && timeline.contains(document.elementFromPoint(x,y));
                });
                const point = await page.evaluate(() => {
                    const root=window.data._adviceScrollContainer(), timeline=root.querySelector('.tc-session-timeline');
                    const r=timeline.getBoundingClientRect(),v=root.getBoundingClientRect();
                    const top=Math.max(r.top,v.top,root.querySelector('.tc-bar').getBoundingClientRect().bottom+12);
                    const bottom=Math.min(r.bottom,v.bottom,root.querySelector('.advice-composer-stack').getBoundingClientRect().top-12);
                    const x=(Math.max(r.left,v.left)+Math.min(r.right,v.right))/2,y=(top+bottom)/2;
                    return {x,y,scroll:root.scrollTop,max:root.scrollHeight-root.clientHeight,valid:bottom>top&&timeline.contains(document.elementFromPoint(x,y))};
                });
                assert.ok(point.valid&&point.max>900,JSON.stringify(point));
                const delta=point.scroll>point.max/2?-860:860;
                await page.mouse.move(point.x,point.y);
                await page.mouse.wheel(0,delta);
                await page.waitForFunction(({from,delta})=>{
                    const y=window.data._adviceScrollContainer().scrollTop;
                    return delta>0?y>from+90:y<from-90;
                },{from:point.scroll,delta});
                await jump.waitFor().catch(async error => {
                    const details = await page.evaluate(() => {
                        const s = window.data._adviceScrollContainer();
                        return { id: s.id, scroll: s.scrollTop, height: s.scrollHeight, view: s.clientHeight,
                            rail: !!document.querySelector('.tc-composer-rail'), count: document.querySelectorAll('.advice-bubble').length,
                            hidden: document.querySelector('.tc-jump-dock')?.hidden };
                    });
                    throw new Error(JSON.stringify(details), { cause: error });
                });
                assert.ok(await scroll() > 90, 'the actual wheel scroll persists after controls are visible');
                assert.equal(await jump.getByRole('button').count(), 4);
                const dock = await jump.boundingBox(), composer = await page.locator('.advice-composer-stack').boundingBox();
                assert.ok(dock.y + dock.height <= composer.y && Math.abs(dock.x + dock.width - composer.x - composer.width) <= 2);
                const mid = await scroll();
                await jump.getByRole('button', { name: '上一段对话' }).tap();
                await page.waitForFunction(from => window.data._adviceScrollContainer().scrollTop < from - 5, mid);
                const previous = await scroll();
                await jump.getByRole('button', { name: '下一段对话' }).tap();
                await page.waitForFunction(from => window.data._adviceScrollContainer().scrollTop > from + 5, previous);
                await jump.getByRole('button', { name: '回到最新', exact: true }).tap();
                await page.waitForFunction(() => {
                    const scroll = window.data._adviceScrollContainer();
                    return scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 2;
                });
                await jump.getByRole('button', { name: '回到顶部', exact: true }).tap();
                await page.waitForFunction(() => window.data._adviceScrollContainer().scrollTop <= 2);
                await jump.waitFor({ state: 'hidden' });
                assert.deepEqual(errors, []);
                assert.deepEqual(requests, []);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

// Preserve existing legacy read only on entire bridge failure; stylesheet/layout failure above stays readable/fail-closed.
test('whole Tide bootstrap failure retains the existing legacy Coach read', { timeout: 30000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        await serve(context, []);
        await context.route('**/src/app/bootstrap.js*', route => route.abort());
        const page = await context.newPage(), errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.addInitScript(() => {const now=Date.now();localStorage.setItem('rehab_pro_universal_db',JSON.stringify({schemaVersion:1,actions:[],history:[],dailyPlans:[],routines:[],health:{rehabWeekly:[],aiAdviceChat:[{id:'legacy-bootstrap-u',role:'user',content:'独立合成旧界面验证',createdAt:now,updatedAt:now,at:new Date(now).toISOString()}]}}));});
        await page.goto(origin + '/index.html#/ai-coach');
        await page.waitForFunction(() => document.documentElement.dataset.rehabV7BootstrapFailed === 'true' && window.data?._readyState === 'ready' && window.data._adviceSearchRequestId > 0 && !window.data._coachSessions);
        await page.getByText('独立合成旧界面验证',{exact:true}).waitFor();
        assert.equal(await page.locator('#ai-coach .tc-bar').count(),0,'not a second canonical tree');
        assert.equal(await page.locator('#advicePrompt').count(),1);assert.deepEqual(errors,[]);await context.close();
    } finally { await browser.close(); }
});

// The original coModelPill flexes across the remaining toolbar area. Verify both
// source and production at narrow and wide sizes, including long names/aria labels.
test('Tide native composer matches the frozen model row contract with short and long names', { timeout: 45000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    const output = path.join(root, '.tmp', 'tide-coach');
    await mkdir(output, { recursive: true });
    try {
        for (const [width,height,mode] of [[320,700,'light'],[390,844,'dark'],[1180,820,'light']]) {
            const context = await browser.newContext({ viewport:{width,height}, hasTouch:true, isMobile:true, serviceWorkers:'block', colorScheme:mode });
            const requests=[], errors=[];
            try {
                await serve(context,requests);
                await context.addInitScript(()=>localStorage.setItem('storageVersion','4'));
                const reference=await context.newPage();
                await reference.goto(origin+'/docs/rehab-today-tide/coach.html');
                await reference.locator('#coModelBtn').waitFor();
                const original=await reference.locator('.coComposerMeta').evaluate(row=>{
                    const model=row.querySelector('#coModelBtn'),r=row.getBoundingClientRect(),m=model.getBoundingClientRect();
                    return {ratio:m.width/r.width,modelFlex:getComputedStyle(model).flexGrow,font:getComputedStyle(model).fontSize};
                });
                assert.equal(original.modelFlex,'1'); assert.ok(original.ratio>0.5);
                await reference.screenshot({path:path.join(output,`composer-original-${width}-${mode}.png`), animations:'disabled'});
                const page=await context.newPage();
                page.on('pageerror',e=>errors.push(e.message));
                await page.goto(origin+'/index.html#/ai-coach');
                await page.locator('.coComposerMeta .v7-coach-model-entry').waitFor();
                await page.waitForFunction(()=>window.ai?.resolveTaskConfig && window.data?._coachSessions);
                for (const label of ['合成模型','这是用于检验模型名称不遮挡附件和推理设置的合成超长名称']) {
                    await page.evaluate(name=>{
                        const peer='tidelayout-fixture', model='tidelayout-fixture-model';
                        window.ai.resolveTaskConfig=()=>({profileId:peer,provider:'openai',model,enabled:true});
                        window.ai.models=[{profileId:peer,id:model,displayName:name}];
                        window.ai.listSelectableModels=()=>[{profileId:peer,modelId:model,displayName:name,provider:'openai'}];
                        window.dispatchEvent(new Event('ai:catalog-changed'));
                    },label);
                    await page.waitForFunction(name=>document.querySelector('.coComposerMeta .v7-coach-model-entry')?.getAttribute('aria-label')?.includes(name),label);
                    const now=await page.locator('.coComposerMeta').evaluate(row=>{
                        const rr=row.getBoundingClientRect(), buttons=['#adviceAttachButton','.v7-coach-model-entry','.v7-coach-reasoning-entry'].map(sel=>{
                            const b=row.querySelector(sel),r=b.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,w:r.width,h:r.height,font:parseFloat(getComputedStyle(b).fontSize)};
                        });
                        const name=row.querySelector('.v7-coach-model-name'),model=row.querySelector('.v7-coach-model-entry');
                        return {buttons,rr:rr.toJSON(),ratio:buttons[1].w/rr.width,labelWidth:name.getBoundingClientRect().width,modelWidth:model.getBoundingClientRect().width,overflow:document.documentElement.scrollWidth-innerWidth};
                    });
                    assert.ok(now.ratio>0.5 && Math.abs(now.ratio-original.ratio)<=0.12,JSON.stringify({width,mode,original,now}));
                    assert.ok(now.buttons.every(b=>b.w>=44 && b.h>=44 && b.font<=15 && b.left>=now.rr.left-1 && b.right<=now.rr.right+1),JSON.stringify(now));
                    assert.ok(now.buttons[0].right<=now.buttons[1].left && now.buttons[1].right<=now.buttons[2].left && now.labelWidth>0 && now.labelWidth<now.modelWidth && now.overflow<=1,JSON.stringify(now));
                    await page.locator('#appToast.show').waitFor({state:'hidden'});
                    await page.screenshot({path:path.join(output,`composer-native-${width}-${mode}-${label.length>8?'long':'short'}.png`),animations:'disabled'});
                    console.log('model-layout',width,mode, label.length,JSON.stringify({original:original.ratio,native:now.ratio,widths:now.buttons.map(b=>b.w)}));
                }
                assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
            } finally {await context.close();}
        }
    } finally {await browser.close();}
});

// Route-specific message CSS can fail without removing the restored local transcript;
// a subsequent mount retries the exact versioned asset and swaps to one native owner.
test('Coach message stylesheet is route-only and failure keeps readable local history', { timeout: 30000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await browser.newContext({viewport:{width:390,height:844}, hasTouch:true, isMobile:true, serviceWorkers:'block'});
        const requests=[], errors=[];
        await serve(context,requests);
        let fail=true, cssRequests=0;
        await context.route('**/css-src/67-tide-coach-messages.css*', route=>{cssRequests++;return fail?route.abort():route.fallback();});
        await context.addInitScript(()=>{
            localStorage.setItem('storageVersion','4');
            const now=Date.now();
            localStorage.setItem('rehab_pro_universal_db',JSON.stringify({schemaVersion:1,actions:[],history:[],dailyPlans:[],routines:[],health:{aiAdviceChat:[{id:'tide-style-reader',role:'user',content:'本地旧记录仅用于离线样式测试',createdAt:now,updatedAt:now,at:new Date(now).toISOString()}]}}));
        });
        const page = await context.newPage(); page.on('pageerror',e=>errors.push(e.message));
        await page.goto(origin+'/index.html');
        await page.waitForFunction(()=>window.rehabV7?.lifecycle.activeId==='today');
        assert.equal(cssRequests,0);
        await page.locator('.nav-item[data-v7-page="ai-coach"]').tap();
        await page.locator('.coCenter[data-coach-native]').waitFor();
        await page.getByText('本地旧记录仅用于离线样式测试',{exact:true}).waitFor();
        assert.equal(await page.locator('#advicePrompt').count(),1);
        assert.equal(await page.locator('article.coUserBubble').count(),0);
        assert.equal(cssRequests,1);
        await page.locator('.nav-item[data-v7-page="today"]').tap();
        await page.waitForFunction(()=>window.rehabV7?.lifecycle.activeId==='today'&&!window.data?._tideRenderMessage);
        fail=false;
        await page.locator('.nav-item[data-v7-page="ai-coach"]').tap();
        await page.locator('article.coUserBubble').waitFor();
        await page.getByText('本地旧记录仅用于离线样式测试',{exact:true}).waitFor();
        assert.equal(await page.locator('article.coUserBubble').count(),1);
        assert.equal(await page.locator('#advicePrompt').count(),1);
        assert.equal(cssRequests,2); assert.deepEqual(errors,[]); assert.deepEqual(requests,[]);
        await context.close();
    } finally { await browser.close(); }
});
