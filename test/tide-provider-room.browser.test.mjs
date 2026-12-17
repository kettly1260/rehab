import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:38637';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

async function picture(page, tag) {
    await page.bringToFront();
    await page.screenshot({ path: path.join(root, '.tmp', 'tide-provider-room', tag + '.png'), animations: 'disabled' });
}

async function metrics(page) {
    return page.locator('#pfAddProviderBtn').evaluate(button => {
        const card = button.closest('.pfCard');
        if (!card) throw Error('Missing native Tide card');
        const tab = document.getElementById('pfAiTab_providers');
        const row = card.querySelector('.pfListRow');
        const icon = row?.querySelector('.pfRowIcon');
        if (!tab || !row || !icon) throw Error('Missing tabs or actual rows');
        return { top: card.getBoundingClientRect().top, width: card.getBoundingClientRect().width,
            tab: tab.getBoundingClientRect().height, row: row.getBoundingClientRect().height,
            icon: icon.getBoundingClientRect().width, radius: parseFloat(getComputedStyle(card).borderRadius) };
    });
}

test('Profile provider room matches the frozen direct list and uses the real keyed model directory',
    { timeout: 60000 }, async () => {
        const { browser } = await launchAuditBrowser(chromium);
        await mkdir(path.join(root, '.tmp', 'tide-provider-room'), { recursive: true });
        try {
            for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
                const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true,
                    colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
                const outside = [];
                const errors = [];
                await context.route('**/*', async route => {
                    const request = route.request();
                    const address = new URL(request.url());
                    if (address.origin !== origin || request.method() !== 'GET') {
                        if (!/kaspersky/i.test(address.hostname)) outside.push(address.origin);
                        return route.abort();
                    }
                    const file = path.resolve(root, '.' + decodeURIComponent(address.pathname));
                    if (path.relative(root, file).startsWith('..')) return route.abort();
                    try { return route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
                    catch { return route.fulfill({ status: 404 }); }
                });
                const frozen = await context.newPage();
                const live = await context.newPage();
                frozen.setDefaultTimeout(7000);
                live.setDefaultTimeout(7000);
                for (const page of [frozen, live]) page.on('pageerror', err => errors.push(err.message));
                await frozen.goto(origin + '/docs/rehab-today-tide/profile.html?section=ai-providers');
                await frozen.locator('#pfAddProviderBtn').waitFor();
                const sample = await frozen.evaluate(() => {
                    const source = window['ProfileApp'].state.ai;
                    return { providers: source.providers, models: source.models };
                });
                await live.bringToFront();
                await live.goto(origin + '/index.html#/profile', { waitUntil: 'domcontentloaded' });
                await live.locator('[data-profile-entry=ai-providers]').tap();
                const room = live.locator('[data-tide-provider-room]');
                await room.locator('#pfAddProviderBtn').waitFor();
                await live.evaluate(({ providers, models }) => {
                    const ai = window['ai'];
                    ai.cfg.profiles = providers.map(p => ({ ...p, provider: p.protocol, baseUrl: 'https://example.invalid/' + p.id }));
                    ai.models = models.map(m => ({ ...m, id: m.modelId, enabled: true }));
                    ai.keyMap = Object.fromEntries(providers.filter(p => p.hasKey).map(p => [p.id, 'synthetic-secret']));
                    window.dispatchEvent(new CustomEvent('ai:catalog-changed'));
                }, sample);
                assert.equal(await room.locator('[data-profile-launcher],.ai-provider-list').count(), 0);
                assert.equal(await live.locator('#aiProviderManager:visible').count(), 0);
                assert.equal(await room.locator('[id^=pfProvRow_]').count(), sample.providers.filter(p => !p.archived).length);
                assert.doesNotMatch(await room.innerText(), /synthetic-secret/);
                const before = await metrics(frozen);
                const after = await metrics(live);
                console.log('Provider details geometry', { viewport, before, after });
                for (const prop of ['top', 'width', 'tab', 'icon', 'radius']) {
                    assert.ok(Math.abs(before[prop] - after[prop]) <= 3, prop + ': ' + JSON.stringify([before, after]));
                }
                await picture(frozen, 'provider-frozen-' + viewport.width);
                await picture(live, 'provider-live-' + viewport.width);
                const editor = live.locator('#aiProviderManager');
                const add = room.locator('#pfAddProviderBtn');
                await add.tap();
                await editor.getByRole('button', { name: '保存并验证' }).waitFor();
                assert.equal(await editor.locator('.ai-provider-list').count(), 0);
                await editor.getByRole('button', { name: '取消', exact: true }).tap();
                await editor.waitFor({ state: 'hidden' });
                await live.waitForFunction(() => document.activeElement?.id === 'pfAddProviderBtn');
                await live.waitForFunction(() => !window['navStack']._suppress);
                const archived = room.locator('#pfToggleArchivedProvidersBtn');
                await archived.tap();
                assert.equal(await room.locator('[id^=pfProvRow_]').count(), sample.providers.length);
                await room.locator('#pfAiTab_models').tap();
                await frozen.locator('#pfAiTab_models').tap();
                await room.locator('#pfModelSearchInp').waitFor();
                await picture(frozen, 'models-frozen-' + viewport.width);
                await picture(live, 'models-live-' + viewport.width);
                await room.locator('#pfModelSearchInp').fill('gpt-4o');
                const modelRows = room.locator('[id^=pfModelRow_]');
                assert.equal(await modelRows.count(), sample.models.filter(m => JSON.stringify(m).includes('gpt-4o')).length);
                await room.locator('#pfModelProviderFilter').selectOption('prof-openai-resp');
                assert.equal(await modelRows.count(), 1);
                const selected = await modelRows.first().getAttribute('id');
                await modelRows.first().tap();
                await editor.getByRole('button', { name: '刷新候选' }).waitFor();
                await live.goBack();
                await editor.waitFor({ state: 'hidden' });
                await live.waitForFunction(id => document.activeElement?.id === id, selected);
                assert.equal(await room.locator('#pfModelProviderFilter').inputValue(), 'prof-openai-resp');
                await live.waitForFunction(() => !window['navStack']._suppress);
                await live.getByRole('button', { name: '返回我的' }).tap();
                await live.locator('[data-profile-entry=ai-search]').tap();
                const search = live.locator('[data-tide-search-room]');
                const addSearch = search.locator('#pfSearchAddBtn');
                await addSearch.waitFor();
                await live.evaluate(async () => {
                    const store = window['searchStore'];
                    for (const [id, type, name] of [['one', 'duckduckgo', '离线实验搜索'], ['two', 'searxng', '合成备用']]) {
                        await store.saveProvider({ id, type, name, enabled: true, options: { baseUrl: 'https://example.invalid' } });
                    }
                    window.dispatchEvent(new CustomEvent('rehab:search-room-updated'));
                });
                await search.locator('#pfSearchProv_one').waitFor();
                assert.equal(await live.locator('#searchProviderManager:visible').count(), 0);
                const enable = search.locator('#pfSearchActive_one');
                assert.equal(await enable.getAttribute('aria-checked'), 'true');
                await enable.tap();
                await live.waitForFunction(() => window['searchStore'].getProviders().find(p => p.id === 'one')?.enabled === false);
                await search.locator('#pfSearchActive_one[aria-checked=false]').waitFor();
                await search.locator('#pfSearchProv_two').tap();
                const searchEditor = live.locator('#searchProviderManager');
                await searchEditor.getByRole('button', { name: '测试连接' }).waitFor();
                assert.equal(await searchEditor.locator('.search-provider-row').count(), 0);
                await searchEditor.getByRole('button', { name: '取消' }).tap();
                await searchEditor.waitFor({ state: 'hidden' });
                await live.waitForFunction(() => document.activeElement?.id === 'pfSearchProv_two');
                await frozen.goto(origin + '/docs/rehab-today-tide/profile.html?section=ai-search');
                await frozen.locator('.pfCard').getByText('联网检索边界说明').waitFor();
                await picture(frozen, 'search-frozen-' + viewport.width);
                await picture(live, 'search-live-' + viewport.width);
                await live.waitForFunction(() => !window['navStack']._suppress);
                await live.getByRole('button', { name: '返回我的' }).tap();
                const beforeHistory = await live.evaluate(() => {
                    const api = window['data'];
                    const date = new Date();
                    for (const [id, model, provider, costUsd] of [['scoped-known', 'gpt-4o', 'openai', 0.01],
                        ['scoped-unknown', 'lab-unknown', 'unknown', 0]]) {
                        api.db.health.aiAdviceChat.push({ id, role: 'assistant', at: date.toISOString(), updatedAt: +date,
                            model, provider, tokenUsage: { in: 12, out: 23 }, costUsd, content: '合成测试，非个人历史' });
                    }
                    return JSON.stringify(api.db.health.aiAdviceChat);
                });
                await live.locator('[data-profile-entry=ai-overview]').tap();
                const overview = live.locator('[data-tide-ai-insights=ai-overview]');
                await overview.locator('.pfKvCell').first().waitFor();
                assert.equal(await overview.locator('.pfKvCell').count(), 6);
                await frozen.goto(origin + '/docs/rehab-today-tide/profile.html?section=ai-overview');
                await frozen.locator('.pfKvCell').first().waitFor();
                await picture(frozen, 'overview-frozen-' + viewport.width);
                await picture(live, 'overview-live-' + viewport.width);
                await overview.getByRole('button', { name: /AI 用量与费用统计/ }).tap();
                const usage = live.locator('[data-tide-ai-insights=ai-usage]');
                await usage.getByText('lab-unknown', { exact: true }).waitFor();
                assert.equal(await usage.getByText('未配置单价', { exact: true }).count(), 1);
                assert.match(await usage.innerText(), /今日 \/ 本周 \/ 本月调用[\s\S]*2 \/ 2 \/ 2 次/);
                assert.match(await usage.innerText(), /24 \/ 46/);
                assert.doesNotMatch(await usage.innerText(), /\$0\.0000|非个人历史/);
                assert.equal(await live.evaluate(() => JSON.stringify(window['data'].db.health.aiAdviceChat)), beforeHistory);
                await frozen.goto(origin + '/docs/rehab-today-tide/profile.html?section=ai-usage');
                await frozen.locator('.pfKvCell').first().waitFor();
                await picture(frozen, 'usage-frozen-' + viewport.width);
                await picture(live, 'usage-live-' + viewport.width);
                await live.getByRole('button', { name: '返回我的' }).tap();
                await live.locator('[data-profile-entry=ai-prompts]').tap();
                const prompts = live.locator('[data-tide-prompt-room]');
                const retryMode = prompts.locator('#aiRetryMode');
                await retryMode.waitFor();
                assert.equal(await prompts.locator('.md-field,.ai-template-actions').count(), 0);
                await retryMode.selectOption('replace');
                await live.waitForFunction(() => {
                    const current = JSON.parse(localStorage.getItem('rehab_advice_settings') || '{}');
                    return window['data'].db.aiRetryMode === 'replace' && current.retryMode === 'replace';
                });
                await frozen.goto(origin + '/docs/rehab-today-tide/profile.html?section=ai-prompts');
                await frozen.locator('#pfImportTemplateBtn').waitFor();
                await picture(frozen, 'prompt-frozen-' + viewport.width);
                await picture(live, 'prompt-live-' + viewport.width);
                const unchanged = await live.evaluate(() => JSON.stringify(window['data'].db.aiTemplates));
                await prompts.locator('#aiTemplateImportInput').setInputFiles({
                    name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"templates":[]}')
                });
                await prompts.getByRole('status').getByText('模板格式无效，当前模板未改动。').waitFor();
                assert.equal(await live.evaluate(() => JSON.stringify(window['data'].db.aiTemplates)), unchanged);
                const firstTemplate = prompts.locator('[id^=pfTplRow_]').first();
                const templateTrigger = await firstTemplate.getAttribute('id');
                await firstTemplate.tap();
                await live.locator('#aiTemplateManagerSheet .template-editor-card').waitFor().catch(async error => {
                    console.log('Prompt editor diagnostic', await live.evaluate(() => {
                        const api = window['data'];
                        const sheet = document.getElementById('aiTemplateManagerSheet');
                        return { open: api._templateManagerOpen, functions: [typeof api.toggleTemplateManager, typeof api.editTemplateById],
                            className: sheet?.className, status: document.querySelector('[data-tide-prompt-room] [role=status]')?.textContent };
                    }));
                    throw error;
                });
                await live.goBack();
                await live.locator('#aiTemplateManagerSheet').waitFor({ state: 'hidden' });
                await live.waitForFunction(id => document.activeElement?.id === id, templateTrigger);
                await live.goto(origin + '/index.html#/profile', { waitUntil: 'domcontentloaded' });
                await live.reload({ waitUntil: 'domcontentloaded' });
                await live.locator('[data-profile-entry=ai-prompts]').tap();
                await retryMode.waitFor();
                assert.equal(await retryMode.inputValue(), 'replace', 'cold Profile reopen reads the actual stored preference');
                assert.deepEqual(outside, []);
                assert.deepEqual(errors, []);
                await context.close();
            }
        } finally { await browser.close(); }
    });
