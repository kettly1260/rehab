// @ts-nocheck
import assert from 'node:assert/strict';
import { selectProfileCategory, tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:38552';
const out = path.join(root, '.tmp', 'tide-shared-settings', 'after');
const key = 'rehab_pro_theme_cfg';
const cssKinds = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const pane = id => '#profileTideRoot [data-profile-section="' + id + '"]';
const back = async (page, dialog) => {
    await page.evaluate(() => history.back());
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !window.navStack?._suppress);
};
const home = async page => {
    await page.locator('#profileTideRoot').getByRole('button', { name: '返回我的' }).tap();
    await page.locator(pane('home')).waitFor();
    await page.waitForFunction(() => !window.navStack?._suppress);
};
const palette = page => page.evaluate(() => {
    const styles = getComputedStyle(document.documentElement);
    return [...['base', 'surface', 'inlay', 'ink', 'accent', 'nav-active'].map(key => styles.getPropertyValue('--tide-' + key).trim()),
        document.documentElement.dataset.themeMode];
});
const localState = page => page.evaluate(key => ({ cfg: JSON.parse(localStorage.getItem(key)), writes: window.__themeWrites }), key);

const viewports = [
    [390, 844, 'tide', '#43674d', 'light'],
    [531, 1213, 'tide', '#43674d', 'light'],
    [820, 1180, 'blue', '#0061a4', 'dark'],
    [1180, 820, 'custom', '#a74871', 'light']
];

for (const [width, height, mode, seed, colorMode] of viewports) {
    test('Tide shared settings ' + width + 'px ' + mode + ' ' + colorMode, { timeout: 55000 }, async () => {
        const { browser } = await launchAuditBrowser(chromium);
        try {
            await mkdir(out, { recursive: true });
            const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true,
                colorScheme: colorMode, serviceWorkers: 'block' });
            const files = new Map(), external = [], errors = [], themeRequests = [];
            let fault = width === 531 ? 'reject' : '';
            let reached, release;
            const retryStarted = new Promise(resolve => { reached = resolve; });
            const retryHeld = new Promise(resolve => { release = resolve; });
            await context.route('**/*', async route => {
                const url = new URL(route.request().url());
                const name = url.pathname.slice(1) || 'index.html';
                if (url.origin !== origin || name.split('/').some(part => part.startsWith('.'))) {
                    if (url.hostname !== 'me.kis.v2.scr.kaspersky-labs.com') external.push(url.origin);
                    return route.abort();
                }
                if (name === 'src/features/profile/theme-sheet.js') {
                    if (fault === 'reject') { fault = 'hold'; return route.fulfill({ status: 503 }); }
                    if (fault === 'hold') { fault = ''; reached(); await retryHeld; }
                }
                try {
                    if (!files.has(name)) files.set(name, await readFile(path.join(root, name)));
                    return route.fulfill({ body: files.get(name), contentType: cssKinds[path.extname(name)] || 'application/octet-stream' });
                } catch { return route.fulfill({ status: 404 }); }
            });
            await context.addInitScript(({ key, cfg }) => {
                localStorage.setItem('storageVersion', '4');
                if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(cfg));
                window.__themeWrites = 0;
                const set = Storage.prototype.setItem;
                Storage.prototype.setItem = function (name, value) {
                    if (this === localStorage && name === key) window.__themeWrites++;
                    return set.call(this, name, value);
                };
            }, { key, cfg: { mode, seed, colorMode } });
            const page = await context.newPage();
            page.setDefaultTimeout(8500);
            page.on('pageerror', error => errors.push(error.message));
            page.on('request', req => {
                if (new URL(req.url()).pathname === '/src/features/profile/theme-sheet.js') themeRequests.push(req.url());
            });
            await page.goto(origin + '/#/profile');
            await page.locator(pane('home')).waitFor();
            assert.equal(themeRequests.length, 0);

            await selectProfileCategory(page, 'C');
            const usageTrigger = page.locator('[data-profile-entry="ai-usage"]');
            await usageTrigger.tap();
            const usage = page.locator('[data-tide-ai-insights="ai-usage"]');
            await usage.waitFor();
            assert.match(await usage.textContent(), /今日.*本周.*本月/s);
            assert.equal(await page.locator('.md-modal:not(.hidden):has(.ai-usage-grid)').count(), 0);
            await page.screenshot({ path: path.join(out, 'usage-' + width + 'x' + height + '.png') });
            await home(page);
            assert.equal(await usageTrigger.evaluate(node => node === document.activeElement), true);

            await page.evaluate(() => {
                window.__voiceSpoken = 0;
                window.workoutVoice.speak = async () => { window.__voiceSpoken++; return { engineId: 'offline-test', elapsedMs: 8, status: 'ok' }; };
            });
            await selectProfileCategory(page, 'D');
            const voiceTrigger = page.locator('[data-profile-entry="voice"]');
            await voiceTrigger.tap();
            const voice = page.locator('[data-tide-voice]');
            await voice.waitFor();
            assert.equal(await voice.locator('.pfSeg button').count(), 4);
            assert.equal(await page.locator('#voiceSettingsSheet:not(.hidden)').count(), 0);
            const preference = voice.locator('#pfVoicePrio_local-only');
            assert.ok((await preference.boundingBox()).height >= 36);
            await preference.tap();
            assert.equal(await preference.getAttribute('aria-pressed'), 'true');
            assert.equal(await page.evaluate(() => window.data.db.voice.priority), 'local-only');
            assert.equal(await voice.getByLabel('测试播报文本', { exact: true }).count(), 1);
            if (width === 390 || width === 820) {
                const ref = await context.newPage();
                await ref.goto(origin + '/docs/rehab-today-tide/profile.html?section=voice');
                const stock = ref.locator('#pfContent .pfCard').first();
                await stock.waitFor();
                const [live, frozen] = await Promise.all([voice.locator('.pfCard').first().boundingBox(), stock.boundingBox()]);
                assert.ok(Math.abs(live.x - frozen.x) <= 2 && Math.abs(live.width - frozen.width) <= 2
                    && Math.abs(live.y - frozen.y) <= 6, JSON.stringify({ live, frozen }));
                await ref.screenshot({ path: path.join(out, 'voice-frozen-' + width + 'x' + height + '.png') });
                await ref.close();
                await page.bringToFront();
            }
            await page.screenshot({ path: path.join(out, 'voice-' + width + 'x' + height + '.png') });
            const importTrigger = voice.getByRole('button', { name: /导入 Legado/ });
            await importTrigger.tap();
            const importDialog = page.locator('#pfServiceSheet:modal');
            await importDialog.waitFor();
            await importDialog.getByLabel('Legado JSON', { exact: true }).fill('{"name":"离线校验","url":"https://voice-fixture.invalid/read"}');
            await importDialog.getByRole('button', { name: '预览解析结果' }).tap();
            assert.match(await importDialog.getByRole('status').innerText(), /校验通过/);
            assert.equal(await page.evaluate(() => window.data.db.voice.engines.length), 0);
            await page.screenshot({ path: path.join(out, 'legado-' + width + 'x' + height + '.png') });
            await back(page, importDialog);
            assert.equal(await importTrigger.evaluate(node => node === document.activeElement), true);
            assert.equal(await page.evaluate(() => window.__voiceSpoken), 0);
            await voice.locator('#pfVoiceTestBtn').tap();
            await voice.getByText(/offline-test/).waitFor();
            assert.equal(await page.evaluate(() => window.__voiceSpoken), 1);
            await home(page);
            assert.equal(await voiceTrigger.evaluate(node => node === document.activeElement), true);

            const baseline = await palette(page);
            const original = await localState(page);
            const openAppearance = () => tapProfileEntry(page, 'appearance');
            const editor = page.locator(pane('appearance') + ' [data-tide-appearance]');
            const quick = page.locator('#tideAppearanceDialog[open]');
            if (width === 531) {
                await openAppearance();
                const retry = page.locator(pane('appearance')).getByRole('button', { name: '重试', exact: true });
                await retry.waitFor();
                assert.equal(await editor.count(), 0);
                await retry.tap();
                await retryStarted;
                await page.evaluate(() => window.ui.tab('today', document.querySelector('[data-v7-page="today"]')));
                await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'today');
                const settled = page.waitForEvent('requestfinished', { predicate: request => request.url().includes('theme-sheet.js?retry=1') });
                release();
                await settled;
                await page.evaluate(() => new Promise(requestAnimationFrame));
                assert.equal(await quick.count(), 0);
                assert.equal(await editor.count(), 0);
                assert.deepEqual(await localState(page), original);
                await page.locator('[data-v7-page="profile"]').tap();
                await page.locator(pane('home')).waitFor();
            }
            await openAppearance();
            await editor.waitFor();
            const picker = page.locator('#pfThemeSeedPicker');
            const save = editor.locator('#pfThemeSaveBtn');
            const active = () => page.evaluate(() => document.documentElement.dataset.themeMode);
            assert.deepEqual(themeRequests.map(url => new URL(url).search), width === 531 ? ['', '?retry=1'] : ['']);
            assert.equal(await picker.inputValue(), mode === 'blue' ? '#155d87' : seed);
            assert.equal(await save.isHidden(), true);
            assert.equal(await page.locator('#themeSheet').count(), 0);
            await page.screenshot({ path: path.join(out, 'theme-' + width + 'x' + height + '.png') });
            await page.locator('#pfThemeMode_' + (colorMode === 'dark' ? 'light' : 'dark')).tap();
            assert.notEqual(await active(), colorMode);
            await picker.fill('#70479d');
            await editor.getByText(/正在预览/).waitFor();
            assert.deepEqual(await localState(page), original);
            assert.notDeepEqual(await palette(page), baseline);
            assert.equal(await page.evaluate(() => window.theme.cfg.seed), seed, 'a preview does not mutate the committed theme');
            await page.screenshot({ path: path.join(out, 'preview-' + width + 'x' + height + '.png') });
            await page.locator('#pfThemeCancelBtn').tap();
            assert.deepEqual(await palette(page), baseline);
            assert.deepEqual(await localState(page), original);
            const trigger = editor.locator('#pfThemeOpenDialogBtn');
            const originalTrigger = await trigger.elementHandle();
            const openQuick = async () => { await trigger.tap(); await quick.waitFor(); };
            for (const close of [
                () => quick.locator('[data-modal-close]').tap(),
                () => quick.locator('[data-modal-close]').press('Escape'),
                () => page.evaluate(() => history.back())
            ]) {
                await openQuick();
                await quick.locator('#pfThemePreset_forest').tap();
                await close();
                await quick.waitFor({ state: 'detached' });
                await page.waitForFunction(() => !window.navStack?._suppress);
                assert.deepEqual(await localState(page), original);
                assert.deepEqual(await palette(page), baseline);
                assert.equal(await page.evaluate(el => el.isConnected && document.activeElement === el, originalTrigger), true);
            }
            if (width === 531) {
                await openQuick();
                await quick.locator('#pfThemePreset_ocean').tap();
                await page.evaluate(() => window.ui.tab('today', document.querySelector('[data-v7-page="today"]')));
                await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'today');
                await quick.waitFor({ state: 'detached' });
                assert.deepEqual(await palette(page), baseline);
                assert.deepEqual(await localState(page), original);
                await page.locator('[data-v7-page="profile"]').tap();
                await openAppearance();
            }
            await editor.locator('#pfThemeMode_dark').tap();
            await picker.fill('#6252a3');
            await save.tap();
            await save.waitFor({ state: 'hidden' });
            const stored = await localState(page);
            assert.equal(stored.writes, original.writes + 1);
            assert.equal(stored.cfg.mode, 'tide');
            assert.equal(stored.cfg.seed, '#6252a3');
            assert.equal(stored.cfg.colorMode, 'dark');
            assert.equal(stored.cfg.tide.seed, stored.cfg.seed);
            await page.reload();
            await page.waitForFunction(() => window.rehabV7 && document.documentElement.dataset.tidePreset);
            assert.deepEqual(await localState(page), { cfg: stored.cfg, writes: 0 });
            assert.equal(await active(), 'dark');
            assert.equal(await page.evaluate(() => window.theme.cfg.seed), stored.cfg.seed);
            assert.deepEqual(errors, []);
            assert.deepEqual(external, []);
            await context.close();
        } finally { await browser.close(); }
    });
}
