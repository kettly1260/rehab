import assert from 'node:assert/strict';
import { selectProfileCategory } from './helpers/tide-profile-nav.mjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:38583';
const mime = new Map([
    ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript'], ['.mjs', 'text/javascript'],
    ['.css', 'text/css'], ['.json', 'application/json'], ['.woff2', 'font/woff2'], ['.svg', 'image/svg+xml']
]);

async function isolate(browser, viewport) {
    const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true,
        colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
    const outside = /** @type {string[]} */ ([]);
    const errors = /** @type {string[]} */ ([]);
    await context.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== origin || req.method() !== 'GET') {
            if (req.resourceType() !== 'script' || !/kaspersky/i.test(url.hostname)) outside.push(url.origin);
            return route.abort();
        }
        const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
        if (path.relative(root, file).startsWith('..')) return route.abort();
        try {
            return route.fulfill({ body: await readFile(file), contentType: mime.get(path.extname(file)) || 'application/octet-stream' });
        } catch { return route.fulfill({ status: 404 }); }
    });
    const page = await context.newPage();
    const original = await context.newPage();
    for (const tab of [page, original]) {
        tab.setDefaultTimeout(7500);
        tab.on('pageerror', error => errors.push(error.message));
    }
    await original.goto(origin + '/docs/rehab-today-tide/profile.html?section=ai-tasks');
    await original.locator('#pfChangeGlobalDefaultBtn').waitFor();
    await page.bringToFront();
    await page.goto(origin + '/index.html#/profile', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window['ai']?.getTaskDefinitions && window['data']?._readyState === 'ready');
    return { page, context, outside, errors, original };
}

async function seed(page) {
    await page.evaluate(() => {
        const ai = window['ai'];
        const first = { profileId: 'one', modelId: 'claude-3-7-sonnet' };
        const second = { profileId: 'two', modelId: 'vision' };
        const text = { profileId: 'two', modelId: 'plain' };
        const profile = (id, name, provider, model) => ({ id, name, provider, model,
            enabled: true, baseUrl: 'https://example.invalid/' + id });
        ai.cfg.profiles = [profile('one', 'Anthropic 连接', 'claude', first.modelId),
            profile('two', '合成测试连接', 'openai', second.modelId)];
        ai.cfg.activeProfileId = 'one';
        ai.loadActiveProfileToForm();
        ai.models = [first, second, text].map((ref, i) => ({
            profileId: ref.profileId, id: ref.modelId, enabled: true,
            displayName: ['Claude 3.7 Sonnet', '图文模型', '纯文字模型'][i],
            capabilities: { text: true, streaming: true, vision: i !== 2, json: true, webSearch: true }
        }));
        ai.keyMap = { one: 'synthetic-secret', two: 'synthetic-secret' };
        ai.cfg.taskRoutes = {
            'advice.vision': { primary: { profileId: 'removed', modelId: 'deleted' },
                fallbacks: [second], reasoningDepth: 'none', fallbackMode: 'manual',
                network: { mode: 'off', execution: 'external-first', allowedDomains: ['example.org'] } },
            'food.text': { primary: text, fallbacks: [second], network: { mode: 'auto' } },
            'food.vision': { primary: second },
            'food.verify': { primary: text }, 'plan.week': { primary: second }, 'insight.quick': { primary: first }
        };
    });
}

async function metrics(tab) {
    return tab.locator('#pfChangeGlobalDefaultBtn').evaluate(button => {
        const top = /** @type {HTMLElement} */ (button.closest('.pfCard'));
        const pane = /** @type {HTMLElement} */ (top.parentElement);
        const list = /** @type {HTMLElement} */ (pane.querySelector('.pfList'));
        const row = /** @type {HTMLElement} */ (list.querySelector('.pfListRow'));
        const pos = node => node.getBoundingClientRect();
        return { y: pos(top).top, w: pos(top).width, h: pos(top).height, btnH: pos(button).height,
            inset: pos(button).left - pos(top).left, gap: parseFloat(getComputedStyle(pane).gap),
            listY: pos(list).top - pos(top).top, rowH: pos(row).height,
            icon: pos(row.querySelector('.pfRowIcon')).width,
            radius: parseFloat(getComputedStyle(top).borderRadius), overflow: document.documentElement.scrollWidth - innerWidth };
    });
}
async function settled(page) {
    await page.waitForFunction(() => !window['navStack']._suppress &&
        !document.querySelector('[data-profile-task-routes][aria-busy]'));
}

test('Profile: frozen Tide task routes and nested sheets use the production router, not the legacy matrix',
    { timeout: 90000 }, async () => {
        const { browser } = await launchAuditBrowser(chromium);
        try {
            for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
                const { page, original, context, errors, outside } = await isolate(browser, viewport);
                await seed(page);
                await selectProfileCategory(page, 'C');
                const open = page.locator('[data-profile-entry="ai-tasks"]');
                await open.tap();
                const area = page.locator('[data-profile-task-routes]');
                const global = area.locator('#pfChangeGlobalDefaultBtn');
                await global.waitFor();
                await settled(page);
                assert.match(page.url(), /#\/profile\/ai$/);
                assert.equal(await area.locator('#pfTaskList > .pfListRow').count(), 16);
                assert.match(await area.locator('[id="pfTaskRow_advice.title"]').innerText(), /会话自动命名/);
                assert.equal(await area.locator('.ai-task-settings-row, .ai-settings-section, #aiTaskSettingsMatrix, .md-modal').count(), 0);
                assert.match(await area.innerText(), /6 \/ 16/);
                assert.equal(await area.locator('#aiRequestTimeoutSeconds').inputValue(), '300');
                assert.equal(await area.locator('#aiRequestTimeoutSeconds').isVisible(), false);
                const live = await metrics(page);
                const frozen = await metrics(original);
                console.log('Tide task routes', { viewport, live, frozen });
                for (const prop of ['y', 'w', 'btnH', 'inset', 'gap', 'icon', 'radius']) {
                    assert.ok(Math.abs(live[prop] - frozen[prop]) <= 3, prop + ' must match the frozen task view');
                }
                for (const prop of ['h', 'listY', 'rowH']) {
                    assert.ok(Math.abs(live[prop] - frozen[prop]) <= 10, prop + ' must follow the same type rhythm');
                }
                assert.ok(live.overflow <= 1);
                await area.getByRole('button', { name: '饮食', exact: true }).tap();
                assert.equal(await area.locator('#pfTaskList .pfListRow').count(), 3);
                await area.getByRole('button', { name: '全部 16 项' }).tap();
                const vision = area.locator('[id="pfTaskRow_advice.vision"]');
                assert.match(await vision.innerText(), /模型不可用/);
                await vision.tap();
                const detail = area.locator('#pfTaskDetail[open]');
                const picker = area.locator('#pfTaskPicker[open]');
                await detail.locator('#pfTaskPickPrimaryBtn').tap();
                await picker.locator('.pfListRow').filter({ hasText: '纯文字模型' }).tap();
                assert.match(await picker.locator('[role=status]').innerText(), /不能使用/);
                assert.equal(await page.evaluate(() => window['ai'].getTaskRoute('advice.vision').primary.profileId), 'removed');
                await picker.locator('.pfListRow').filter({ hasText: 'Claude 3.7 Sonnet' }).tap();
                await picker.waitFor({ state: 'hidden' });
                await settled(page);
                await detail.getByRole('button', { name: '自动回退' }).tap();
                await settled(page);
                await detail.locator('.tideChip').filter({ hasText: '深入思考' }).tap();
                await settled(page);
                await detail.getByLabel('任务联网开关').selectOption('required');
                await settled(page);
                const saved = await page.evaluate(async () => {
                    const ai = window['ai'];
                    const rec = JSON.parse(await ai.idbGet(ai.KEY));
                    const route = rec.taskRoutes['advice.vision'];
                    return [route.primary.profileId, route.reasoningDepth, route.fallbackMode, route.fallbacks[0].modelId,
                        route.network.mode, route.network.execution, route.network.allowedDomains[0]];
                });
                assert.deepEqual(saved, ['one', 'high', 'automatic', 'vision', 'required', 'external-first', 'example.org']);
                await detail.locator('#pfTaskPickFallbackBtn').tap();
                await picker.waitFor();
                await page.goBack();
                await picker.waitFor({ state: 'hidden' });
                await detail.waitFor();
                await page.goBack();
                await detail.waitFor({ state: 'hidden' });
                assert.ok(await vision.evaluate(el => el === document.activeElement));
                await global.tap();
                await picker.locator('.pfListRow').filter({ hasText: '图文模型' }).tap();
                await picker.waitFor({ state: 'hidden' });
                await settled(page);
                assert.deepEqual(await page.evaluate(() => ['advice.chat', 'advice.vision'].map(id =>
                    window['ai'].getTaskRoute(id).primary.profileId)), ['two', 'one']);
                await vision.tap();
                await detail.locator('#pfTaskResetInheritBtn').tap();
                await settled(page);
                assert.equal(await page.evaluate(() => window['ai'].getTaskRoute('advice.vision').primary.profileId), 'two');
                await page.keyboard.press('Escape');
                await detail.waitFor({ state: 'hidden' });
                assert.doesNotMatch(await area.textContent(), /synthetic-secret|example\.invalid/);
                await settled(page);
                await page.getByRole('button', { name: '返回我的', exact: true }).tap();
                await open.waitFor();
                await area.waitFor({ state: 'detached' });
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
                await context.close();
            }
        } finally { await browser.close(); }
    });

test('Profile configures the Coach session title model independently', { timeout: 45000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    let context;
    try {
        const fixture = await isolate(browser, {width:390,height:844});
        const {page,errors,outside} = fixture;
        context=fixture.context;
        await seed(page);
        await selectProfileCategory(page, 'C');
        await page.locator('[data-profile-entry="ai-tasks"]').tap();
        const area=page.locator('[data-profile-task-routes]');
        const row=area.locator('[id="pfTaskRow_advice.title"]');
        await row.waitFor();await settled(page);
        assert.match(await row.innerText(), /会话自动命名/);
        await row.tap();
        const detail=area.locator('#pfTaskDetail[open]');
        await detail.locator('#pfTaskPickPrimaryBtn').tap();
        const picker=area.locator('#pfTaskPicker[open]');
        await picker.locator('.pfListRow').filter({hasText:'纯文字模型'}).tap();
        await picker.waitFor({state:'hidden'});await settled(page);
        const record=await page.evaluate(async()=>{
            const ai=window['ai'], cfg=JSON.parse(await ai.idbGet(ai.KEY));
            return {title:cfg.taskRoutes['advice.title'].primary, chat:ai.getTaskRoute('advice.chat').primary};
        });
        assert.deepEqual(record.title,{profileId:'two',modelId:'plain'});
        assert.deepEqual(record.chat,{profileId:'one',modelId:'claude-3-7-sonnet'});
        assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
    } finally {await context?.close();await browser.close();}
});
