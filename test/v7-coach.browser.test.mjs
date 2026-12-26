// @ts-nocheck
/* global theme */
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const evidenceRoot = path.join(root, '.tmp', 'v7-coach');

async function freePort() {
    return await new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = typeof address === 'object' && address ? address.port : 0;
            server.close(() => resolve(port));
        });
    });
}

async function startServer() {
    const server = createServer(async (req, res) => {
        try {
            const rawUrl = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(rawUrl.pathname === '/' ? '/index.html' : rawUrl.pathname);
            const resolved = path.resolve(root, `.${pathname}`);
            const info = await stat(resolved);
            if (!resolved.startsWith(root) || !info.isFile()) throw new Error('not found');
            const type = resolved.endsWith('.html') ? 'text/html; charset=utf-8'
                : resolved.endsWith('.js') || resolved.endsWith('.mjs') ? 'text/javascript; charset=utf-8'
                    : resolved.endsWith('.css') ? 'text/css; charset=utf-8' : resolved.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream';
            res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
            createReadStream(resolved).pipe(res);
        } catch {
            res.writeHead(404);
            res.end('Not found');
        }
    });
    const port = await freePort();
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
    return { server, url: `http://127.0.0.1:${port}/index.html` };
}

test('V7 Coach renders a stable chat surface and survives active-stream route changes', { timeout: 25000 }, async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    const pw = await import('playwright');
    const { browser } = await launchAuditBrowser(pw.chromium);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
        await page.goto(`${http.url}#/ai-coach`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => document.querySelector('#ai-coach.v7-feature-coach') && window.rehabV7?.lifecycle?.activeId === 'ai-coach', null, { timeout: 45000 });

        await page.evaluate(async () => {
            await window.data.ensureAiRuntime();
            const profileId = 'v7-test-deepseek';
            window.ai.cfg.enabled = true;
            window.ai.cfg.profiles = [{ id: profileId, name: 'Fixture', provider: 'deepseek', baseUrl: 'https://mock.invalid/v1', model: 'deepseek-chat' }];
            window.ai.cfg.activeProfileId = profileId;
            window.ai.keyMap = { [profileId]: 'fake-test-only' };
            window.ai.models = [{ id: 'deepseek-chat', profileId, provider: 'deepseek', capabilities: { text: true } }];
            window.ai.cfg.taskRoutes = { 'advice.chat': { primary: { profileId, modelId: 'deepseek-chat' }, fallbackMode: 'manual' } };
            const day = window.data.logicalDateKey();
            window.data.db.health.aiAdviceChat = [
                { id: 'v7-user', role: 'user', content: '今天肩部有一点紧，训练要调整吗？', at: `${day}T08:00:00.000Z`, updatedAt: 1 },
                { id: 'v7-assistant', role: 'assistant', content: '建议轻微调整，不需要取消训练。\n\n- 主训练负荷降低约 10%\n- 保留核心稳定与下肢动作\n- 肩部推举改为疼痛范围内活动\n- 结束后增加 8-10 分钟放松', at: `${day}T08:01:00.000Z`, updatedAt: 2, searchEvidence: [{ title: '训练证据', url: 'https://example.com/evidence' }] }
            ];
            window.data.adviceRange = 'today';
            window.data.renderAiCoachPage();
        });
        await page.waitForSelector('#ai-coach .advice-bubble');
        await page.waitForFunction(() => document.querySelectorAll('#ai-coach .advice-bubble-actions').length >= 2);
        await page.waitForFunction(() => { const image = document.querySelector('#ai-coach .v7-coach-model-entry .v7-coach-model-mark[data-model-art] img'); return image?.complete && image.naturalWidth > 0; }).catch(async error => { throw new Error(await page.locator('.v7-coach-model-entry').evaluate(el=>el.outerHTML), { cause:error }); });
        const initial = await page.evaluate(() => ({
            bubbles: document.querySelectorAll('#ai-coach .advice-bubble').length,
            root: document.querySelector('#ai-coach')?.dataset.v7Feature,
            bubbleBackdrop: getComputedStyle(document.querySelector('#ai-coach .advice-bubble')).backdropFilter,
            overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth,
            legacyRail: document.querySelectorAll('#ai-coach .advice-scroll-rail').length,
            legacyModelChip: document.querySelectorAll('#ai-coach .advice-composer-stack .advice-model-chip').length,
            modelVisible: document.querySelector('#ai-coach .v7-coach-model-entry')?.getClientRects().length > 0,
            modelHasIcon: !!document.querySelector('#ai-coach .v7-coach-model-entry .v7-coach-model-mark[data-model-art] img'),
            modelText: document.querySelector('#ai-coach .v7-coach-model-entry .v7-coach-model-name')?.textContent?.trim() || '',
            composerReasoning: document.querySelectorAll('#ai-coach .advice-composer-stack .advice-reasoning-chip').length,
            promptLabels: [...document.querySelectorAll('#ai-coach #tc-more .v7-coach-suggestion-controls > button')].map((button) => button.textContent.trim()),
            actionToggles: document.querySelectorAll('#ai-coach .v7-coach-action-toggle').length,
            actionsDisplay: getComputedStyle(document.querySelector('#ai-coach .advice-bubble-actions')).display,
            composerClearance: (() => {
                const composer = document.querySelector('#ai-coach .advice-composer-stack');
                const nav = document.querySelector('.v7-bottom-nav');
                return composer && nav ? nav.getBoundingClientRect().top - composer.getBoundingClientRect().bottom : -1;
            })()
        }));
        assert.equal(initial.root, 'ai-coach');
        assert.ok(initial.bubbles >= 2);
        assert.equal(initial.bubbleBackdrop, 'none');
        assert.ok(initial.overflow <= 1);
        assert.equal(initial.legacyRail, 0);
        assert.equal(initial.legacyModelChip, 0);
        assert.equal(initial.modelVisible, true);
        assert.equal(initial.modelHasIcon, true);
        assert.ok(initial.modelText.length > 0);
        assert.equal(initial.composerReasoning, 1);

        await page.evaluate(() => {
            if (window.ai?.cfg) {
                window.ai.cfg.provider = 'deepseek';
                window.ai.cfg.model = 'deepseek-chat';
            }
            window.data.adviceApi.modelPicker.refresh();
        });
        await page.waitForFunction(() => document.querySelector('#ai-coach .v7-coach-model-entry .v7-coach-model-name')?.textContent?.includes('deepseek-chat'));
        assert.equal(await page.evaluate(() => document.querySelector('#ai-coach .v7-coach-model-entry .v7-coach-model-name')?.textContent?.trim()), 'deepseek-chat');
        assert.match(await page.evaluate(() => document.querySelector('#ai-coach .v7-coach-model-entry .v7-coach-model-mark[data-model-art] img')?.getAttribute('src') || ''), /deepseek/i);

        // Model badges now use local SVGs with theme-specific contrast
        // metadata, not the removed provider-colored inline style.
        const modelEntry = page.locator('#ai-coach .v7-coach-model-entry');
        const mark = modelEntry.locator('.v7-coach-model-mark');
        const icon = mark.locator('img');
        const assertBadge = async () => {
            await icon.waitFor();
            assert.match(await icon.getAttribute('src'), /deepseek\.svg$/i);
            assert.equal(await icon.evaluate(img => img.complete && img.naturalWidth > 0), true);
            assert.equal(await mark.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
            assert.equal(await modelEntry.isVisible(), true);
            assert.match(await modelEntry.getAttribute('aria-label'), /deepseek-chat/);
        };
        await page.evaluate(() => theme.setMode('dark'));
        await page.waitForFunction(() => document.documentElement.dataset.themeMode === 'dark');
        await assertBadge();
        assert.equal(await mark.evaluate(node => getComputedStyle(node).getPropertyValue('--badge-edge-normal').trim()), '#f9fafb');
        await page.evaluate(() => theme.setPreset('teal'));
        await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--theme-seed') === theme.presets.teal);
        await assertBadge();
        await page.evaluate(() => { theme.setPreset('blue'); theme.setMode('light'); });
        await page.waitForFunction(() => document.documentElement.dataset.themeMode === 'light');
        await assertBadge();
        assert.equal(initial.promptLabels.length, 4);
        assert.ok(initial.promptLabels.every(label => label.length > 0));
        assert.equal(initial.actionToggles, 0);
        assert.equal(initial.actionsDisplay, 'flex');
        assert.ok(initial.composerClearance >= 3.5, `Coach composer/nav clearance below the 4px target: ${initial.composerClearance}`);

        const directActions = page.locator('#ai-coach .advice-bubble-actions').first();
        assert.equal(await directActions.getByRole('button', { name: '复制', exact: true }).isVisible(), true);
        assert.equal(await directActions.getByRole('button', { name: '删除', exact: true }).isVisible(), true);

        const themeBefore = await page.evaluate(() => {
            const send = document.querySelector('#ai-coach .ai-send');
            const rootStyles = getComputedStyle(document.documentElement);
            return {
                primary: rootStyles.getPropertyValue('--tide-cta').trim(),
                send: getComputedStyle(send).backgroundImage
            };
        });
        await page.evaluate(() => theme.setCustom('#d04a7a'));
        await page.waitForTimeout(350);
        const themeResponse = await page.evaluate(() => {
            const send = document.querySelector('#ai-coach .ai-send');
            const rootStyles = getComputedStyle(document.documentElement);
            const after = getComputedStyle(send).backgroundImage;
            document.documentElement.dataset.v7Effects = 'economy';
            const composerBackdrop = getComputedStyle(document.querySelector('#ai-coach .advice-composer-stack')).backdropFilter;
            document.documentElement.dataset.v7Effects = 'balanced';
            return { primary: rootStyles.getPropertyValue('--tide-cta').trim(), after, composerBackdrop };
        });
        assert.notEqual(themeBefore.primary, themeResponse.primary);
        assert.notEqual(themeBefore.send, themeResponse.after);
        assert.match(themeResponse.after, /linear-gradient/);
        assert.equal(themeResponse.composerBackdrop, 'none');
        await page.evaluate(() => theme.setPreset('green'));
        await page.waitForTimeout(350);

        await page.evaluate(() => window.data.openAdviceModelPicker());
        await page.waitForSelector('#tideCoachModels[open]');
        await page.evaluate(() => window.data.closeAdviceModelPicker());
        await page.waitForFunction(() => !window.navStack?._suppress);

        assert.equal(await page.locator('#ai-coach .tc-bar #aiCoachPageTitle').textContent(), 'AI 教练');
        assert.equal(await page.locator('#ai-coach .v7-coach-advanced-tools').count(), 0);
        assert.equal(await page.locator('#ai-coach .v7-coach-more-btn').count(), 0);
        assert.equal(await page.locator('#ai-coach .v7-coach-usage-btn').count(), 0);
        // The only live usage entry is now covered in the Profile Tide route test.
        assert.equal(await page.locator('#profileAiUsageBtn').count(), 0);
        assert.equal(await page.locator('#ai-coach .v7-coach-model-capsule .advice-reasoning-chip').isVisible(), true);
        await page.locator('#ai-coach .tc-more-trigger').click();
        assert.equal(await page.locator('#tc-more [data-tc-action="regenerate"]').isVisible(), true);
        await page.locator('#ai-coach .tc-more-trigger').click();
        const coachLayout = await page.evaluate(() => {
            const entry = document.querySelector('#ai-coach .v7-coach-model-entry')?.getBoundingClientRect();
            const reasoning = document.querySelector('#ai-coach .v7-coach-model-capsule .advice-reasoning-chip')?.getBoundingClientRect();
            const composer = document.querySelector('#ai-coach .advice-composer-stack');
            const prompt = document.querySelector('#advicePrompt')?.getBoundingClientRect();
            return {
                entryHeight: entry?.height || 0,
                reasoningHeight: reasoning?.height || 0,
                reasoningWidth: reasoning?.width || 0,
                composerPosition: composer ? getComputedStyle(composer).position : '',
                composerBottomBeforeScroll: composer?.getBoundingClientRect().bottom || 0,
                promptBottom: prompt?.bottom || 0,
                modelTop: entry?.top || 0
            };
        });
        assert.ok(coachLayout.entryHeight >= 44, `coach model entry height=${coachLayout.entryHeight}`);
        assert.ok(coachLayout.reasoningHeight >= 44 && coachLayout.reasoningWidth >= 44, `coach reasoning chip=${coachLayout.reasoningWidth}x${coachLayout.reasoningHeight}`);
        assert.equal(coachLayout.composerPosition, 'fixed');
        assert.ok(coachLayout.promptBottom <= coachLayout.modelTop, 'model controls sit on the second composer row');

        await page.evaluate(() => {
            const pageEl = document.getElementById('ai-coach');
            if (pageEl) pageEl.scrollTop = 180;
        });
        const composerBottomAfterScroll = await page.evaluate(() => document.querySelector('#ai-coach .advice-composer-stack')?.getBoundingClientRect().bottom || 0);
        assert.ok(Math.abs(composerBottomAfterScroll - coachLayout.composerBottomBeforeScroll) <= 1, `composer moved on scroll: before=${coachLayout.composerBottomBeforeScroll} after=${composerBottomAfterScroll}`);
        await page.evaluate(() => {
            const pageEl = document.getElementById('ai-coach');
            if (pageEl) pageEl.scrollTop = 0;
        });

        // Attachment tools contain images and files; context has one top-bar entry.
        await page.locator('#ai-coach #adviceAttachButton').click();
        const attachments = page.getByRole('dialog', { name: '附件与读取状态' });
        await attachments.waitFor();
        assert.equal(await attachments.getByRole('button', { name: /^添加(?:图片|文件)$/ }).count(), 2);
        await attachments.getByRole('button', { name: '关闭附件' }).click();
        await attachments.waitFor({ state: 'hidden' });

        await page.getByRole('button', { name: '搜历史' }).click();
        const search = page.getByRole('dialog', { name: '搜索聊天记录' });
        await search.waitFor();
        await search.getByRole('searchbox', { name: '搜索聊天记录' }).fill('训练');
        await page.waitForTimeout(350);
        await search.getByRole('button', { name: '关闭搜索' }).click();
        await search.waitFor({ state: 'hidden' });

        await page.evaluate(async () => {
            const file = new File(['coach attachment'], 'coach.txt', { type: 'text/plain' });
            await window.data.handleAdviceSelectedFiles([file], 'file');
        });
        assert.equal(await page.locator('#ai-coach .advice-attachment-chip').count() > 0, true);
        await page.evaluate(() => window.data.clearAdviceAttachments());

        await page.evaluate(() => {
            const list = document.querySelector('#ai-coach .advice-v6-chat-list');
            const pending = window.data.db.health.aiAdviceChat.find((item) => item.role === 'assistant');
            window.data._adviceSending = true;
            window.data._activeAdvicePendingId = pending.id;
            window.data._adviceAbortController = { abort() { window.__v7AbortCalls = (window.__v7AbortCalls || 0) + 1; } };
            const bubble = document.createElement('div');
            bubble.className = 'v7-stream-test-target';
            list.append(bubble);
            const renderer = window.adviceStreamRenderer.create(bubble, { renderMarkdown: (text) => `<span>${text}</span>` });
            renderer.seed('流式');
            renderer.enqueue(' 输出');
            window.data._activeStreamRenderer = renderer;
            window.data._streamRenderers = { [pending.id]: renderer };
            list.scrollTop = 0;
            window.data._adviceUserScrollIntent = true;
            window.data.pauseStreamForScroll();
        });
        await page.waitForTimeout(100);
        assert.equal(await page.evaluate(() => window.data._adviceUserScrollPaused), true);

        await page.evaluate(async () => {
            const nav = [...document.querySelectorAll('.nav-item')].find((item) => item.dataset.v7Page === 'today');
            await window.ui.tab('today', nav);
        });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today', null, { timeout: 30000 });
        const away = await page.evaluate(() => ({ aborts: window.__v7AbortCalls || 0, renderer: !!window.data._activeStreamRenderer }));
        assert.equal(away.aborts, 0);
        assert.equal(away.renderer, false);

        await page.evaluate(async () => {
            const nav = [...document.querySelectorAll('.nav-item')].find((item) => item.dataset.v7Page === 'ai-coach');
            await window.ui.tab('ai-coach', nav);
        });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'ai-coach', null, { timeout: 30000 });
        await page.evaluate(() => window.data.renderAiCoachPage());
        await page.waitForSelector('#ai-coach .advice-bubble');
        assert.equal(await page.locator('#ai-coach .advice-bubble').count() >= 2, true);
        await page.screenshot({ path: path.join(evidenceRoot, 'coach-390x844.png'), fullPage: true });
        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('V7 Coach stays idle and opens one reasoning picker per touch or keyboard activation', { timeout: 35000 }, async () => {
    const http = await startServer();
    const { chromium } = await import('playwright');
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await browser.newContext({
            viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block'
        });
        const origin = new URL(http.url).origin;
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await context.addInitScript(() => {
            const listeners = new Set();
            window.__coachUiProbe = { listeners, opens: 0, sends: 0, refreshes: 0 };
            const add = window.addEventListener.bind(window);
            const remove = window.removeEventListener.bind(window);
            window.addEventListener = (type, listener, options) => {
                if (type === 'acp:remote-state') {
                    listeners.add(listener);
                    options?.signal?.addEventListener('abort', () => listeners.delete(listener), { once: true });
                }
                return add(type, listener, options);
            };
            window.removeEventListener = (type, listener, options) => {
                if (type === 'acp:remote-state') listeners.delete(listener);
                return remove(type, listener, options);
            };
        });
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(http.url + '#/ai-coach', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'ai-coach' && window.aiTaskSettings?.openReasoningMenu);
        await page.addScriptTag({ url: origin + '/acp-client.js' });
        await page.evaluate(() => {
            const probe = window.__coachUiProbe;
            const open = window.aiTaskSettings.openReasoningMenu;
            window.aiTaskSettings.openReasoningMenu = (...args) => { probe.opens += 1; return open(...args); };
            window.data.sendAiAdvice = () => { probe.sends += 1; };
            window.ai.call = async () => { probe.sends += 1; throw Error('A picker must not start inference'); };
            window.data.isAcpPluginEnabled = () => true;
            const effective = { profileId: 'coach-offline-acp', provider: 'acp', model: 'test-reasoning' };
            window.ai.cfg.profiles = [...(window.ai.cfg.profiles || []), { id: effective.profileId, provider: 'acp', name: '测试连接' }];
            const originalResolve = window.ai.resolveTaskConfig.bind(window.ai);
            window.ai.resolveTaskConfig = (task, ...args) => task === 'advice.chat' ? effective : originalResolve(task, ...args);
            window.ai._acp = async () => window.acpClient;
            const cached = { profileId: effective.profileId, currentModelId: effective.model, mappedReasoningDepth: 'high' };
            window.acpClient.getCachedRemoteState = () => cached;
            window.acpClient.fetchRemoteState = () => {
                probe.refreshes += 1;
                return new Promise(resolve => { probe.finishRefresh = () => resolve({ ...cached, modelsChanged: true }); });
            };
        });

        const legacyControls = await page.evaluate(() => {
            const root = document.documentElement;
            root.classList.remove('rehab-v7-shell');
            try {
                const template = document.createElement('template');
                template.innerHTML = window.data.renderAdvicePanel();
                return {
                    rail: template.content.querySelectorAll('.advice-scroll-rail button').length,
                    model: template.content.querySelectorAll('.advice-model-chip').length
                };
            } finally { root.classList.add('rehab-v7-shell'); }
        });
        assert.deepEqual(legacyControls, { rail: 4, model: 1 });

        const badgeSelector = '#ai-coach .tc-bar [data-tc-action="context"] > span:last-child';
        const badge = page.locator(badgeSelector);
        await badge.waitFor({ state: 'attached' });
        assert.equal(await badge.textContent(), '自动');
        const idleWrites = await badge.evaluate(node => new Promise(resolve => {
            let writes = 0;
            const observer = new MutationObserver(records => { writes += records.length; });
            observer.observe(node, { childList: true });
            setTimeout(() => { observer.disconnect(); resolve(writes); }, 1000);
        }));
        assert.equal(idleWrites, 0);
        await page.locator('#ai-coach .tc-bar [data-tc-action="context"]').tap();
        await page.locator('.coCtxMode [data-ctx-value="light"]').tap();
        await page.waitForFunction(selector => document.querySelector(selector)?.textContent === '轻量', badgeSelector);
        await page.locator('.coCtxMode [data-ctx-value="auto"]').tap();
        await page.locator('.coCtxDimensions [data-ctx-value="diet"]').tap();
        await page.waitForFunction(selector => document.querySelector(selector)?.textContent === '3/4', badgeSelector);
        await page.locator('#tc-context-drawer [aria-label="关闭分析依据"]').tap();
        await page.locator('#tc-context-drawer').waitFor({ state: 'hidden' });
        await page.waitForFunction(() => !window.navStack?._suppress);

        const sheet = page.locator('#tideCoachReasoning');
        const reasoning = page.locator('#ai-coach .v7-coach-reasoning-entry');
        const close = sheet.getByRole('button', { name: '关闭', exact: true });
        const baseline = await page.evaluate(() => window.__coachUiProbe.listeners.size);
        for (const [width, height] of [[390, 844], [820, 1180], [1180, 820]]) {
            await page.setViewportSize({ width, height });
            for (const input of ['touch', 'keyboard']) {
                if (input === 'touch') await reasoning.tap();
                else await reasoning.press('Enter');
                await sheet.locator('[data-acp-live-bar]').waitFor();
                const label = [width, height, input].join(' ');
                assert.deepEqual(await page.evaluate(() => ({
                    opens: window.__coachUiProbe.opens,
                    listeners: window.__coachUiProbe.listeners.size,
                    sends: window.__coachUiProbe.sends,
                    refreshes: window.__coachUiProbe.refreshes,
                    focused: document.activeElement?.matches('#tideCoachReasoning .coTuneClose')
                })), { opens: 0, listeners: baseline + 1, sends: 0, refreshes: 0, focused: true }, label);
                if (input === 'touch') await close.tap();
                else await close.press('Escape');
                await sheet.waitFor({ state: 'hidden' });
                assert.equal(await reasoning.evaluate(node => node === document.activeElement), true, label);
                assert.equal(await page.evaluate(() => window.__coachUiProbe.listeners.size), baseline, label);
                await page.waitForFunction(() => !window.navStack?._suppress);
            }
        }

        await reasoning.tap();
        await sheet.locator('[data-acp-live-bar]').getByRole('button', { name: /刷新/ }).tap();
        await page.waitForFunction(() => window.__coachUiProbe.refreshes === 1);
        await close.tap();
        await sheet.waitFor({ state: 'hidden' });
        await page.evaluate(async () => {
            window.__coachUiProbe.finishRefresh();
            await new Promise(requestAnimationFrame);
        });
        assert.equal(await sheet.locator('[data-acp-live-bar]').count(), 0);
        assert.equal(await sheet.isHidden(), true);
        assert.equal(await page.evaluate(() => window.__coachUiProbe.listeners.size), baseline);
        await page.waitForFunction(() => !window.navStack?._suppress);

        await page.evaluate(() => {
            window.ai._acp = () => new Promise(resolve => {
                window.__coachUiProbe.finishLoad = () => resolve(window.acpClient);
            });
        });
        await reasoning.tap();
        await page.waitForFunction(() => typeof window.__coachUiProbe.finishLoad === 'function');
        await close.tap();
        await sheet.waitFor({ state: 'hidden' });
        await page.evaluate(async () => {
            window.__coachUiProbe.finishLoad();
            await new Promise(requestAnimationFrame);
        });
        assert.equal(await sheet.locator('[data-acp-live-bar]').count(), 0);
        assert.equal(await page.evaluate(() => window.__coachUiProbe.listeners.size), baseline);
        await page.waitForFunction(() => !window.navStack?._suppress);

        await page.evaluate(() => {
            window.ai._acp = async () => window.acpClient;
            window.acpClient.getCachedRemoteState = () => null;
            window.acpClient.fetchRemoteState = async () => {
                window.__coachUiProbe.refreshes += 1;
                return { currentModelId: 'test-reasoning', currentModelName: '测试模型' };
            };
        });
        const modelSheet = page.locator('#tideCoachModels');
        await page.locator('#ai-coach .v7-coach-model-entry').tap();
        await modelSheet.locator('[data-acp-live-bar]').waitFor();
        assert.equal(await page.evaluate(() => window.__coachUiProbe.refreshes), 1, 'opening either selector does not query ACP');
        await modelSheet.locator('[data-acp-live-bar]').getByRole('button', { name: '刷新', exact: true }).tap();
        await page.waitForFunction(() => window.__coachUiProbe.refreshes === 2);
        await modelSheet.getByText('已实时同步远端状态').waitFor();
        await modelSheet.getByRole('button', { name: '关闭', exact: true }).tap();
        await modelSheet.waitFor({ state: 'hidden' });

        const prompt = page.locator('#advicePrompt');
        await prompt.fill('肩部恢复情况');
        await prompt.evaluate(node => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
        assert.equal(await prompt.inputValue(), '肩部恢复情况');
        assert.equal(await page.evaluate(() => window.__coachUiProbe.sends), 0);
        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise(resolve => http.server.close(resolve));
    }
});
