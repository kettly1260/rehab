// @ts-nocheck
import assert from 'node:assert/strict';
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
const modalEntry = async (page, section, label, selector) => {
    await page.locator('#profileTideRoot [data-profile-entry="' + section + '"]').tap();
    const trigger = page.locator(pane(section)).getByRole('button', { name: label, exact: true });
    await trigger.tap();
    const dialog = page.locator(selector);
    await dialog.waitFor();
    return { trigger, dialog };
};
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
const slotStyles = page => page.evaluate(() => {
    const modal = [...document.querySelectorAll('.md-modal:not(.hidden)')].at(-1);
    const card = modal.querySelector('.md-modal-card');
    const cs = getComputedStyle(card);
    const rect = card.getBoundingClientRect();
    const sample = document.createElement('i');
    sample.style.backgroundColor = 'var(--tide-surface)';
    modal.append(sample);
    const paper = getComputedStyle(sample).backgroundColor;
    sample.remove();
    return { x: rect.left, right: rect.right, bottom: rect.bottom, top: rect.top,
        paper, color: cs.backgroundColor, overflow: card.scrollWidth - card.clientWidth };
});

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
            const checkCard = async label => {
                await page.waitForFunction(() => {
                    const modal = [...document.querySelectorAll('.md-modal:not(.hidden)')].at(-1);
                    const box = modal?.querySelector('.md-modal-card')?.getBoundingClientRect();
                    return box && box.bottom <= innerHeight + 1 && box.top >= -1;
                });
                const measured = await slotStyles(page);
                assert.ok(measured.x >= 0 && measured.right <= width + 1 && measured.top >= 0 && measured.bottom <= height + 1
                    && measured.overflow <= 1, JSON.stringify(measured));
                assert.equal(measured.color, measured.paper);
                await page.screenshot({ path: path.join(out, label + '-' + width + 'x' + height + '.png') });
            };

            const usage = await modalEntry(page, 'ai-usage', '查看用量统计', '.md-modal:has(.ai-usage-grid)');
            assert.equal(await usage.dialog.locator('.ai-usage-grid').count(), 1);
            assert.deepEqual(await usage.dialog.locator('.ai-usage-period-label').allTextContents(), ['今日', '本周', '本月']);
            await checkCard('usage');
            await back(page, usage.dialog);
            assert.equal(await usage.trigger.evaluate(node => node === document.activeElement), true);
            await home(page);

            await page.evaluate(() => {
                window.__voiceSpoken = 0;
                window.workoutVoice.speak = async () => { window.__voiceSpoken++; throw new Error('Unexpected automatic TTS'); };
            });
            const voice = await modalEntry(page, 'voice', '打开语音设置', '#voiceSettingsSheet');
            assert.equal(await voice.dialog.getByRole('radio').count(), 4);
            const preference = voice.dialog.locator('.voice-priority-option').filter({ has: page.locator('input[value="local-only"]') });
            assert.ok((await preference.boundingBox()).height >= 44);
            await preference.tap();
            assert.equal(await preference.getByRole('radio').isChecked(), true);
            assert.equal(await voice.dialog.getByLabel('测试文本', { exact: true }).count(), 1);
            await checkCard('voice');
            const importTrigger = voice.dialog.getByRole('button', { name: /导入 Legado/ });
            await importTrigger.tap();
            const importDialog = page.locator('#voiceImportDialog');
            await importDialog.waitFor();
            assert.equal(await voice.dialog.evaluate(node => node.inert), true);
            await importDialog.getByLabel('Legado JSON', { exact: true }).fill('{"name":"离线校验","url":"https://voice-fixture.invalid/read"}');
            await importDialog.getByRole('button', { name: /校验/ }).tap();
            assert.notEqual(await importDialog.locator('#voiceImportStatus').innerText(), '');
            await checkCard('legado');
            await back(page, importDialog);
            assert.equal(await voice.dialog.evaluate(node => node.inert), false);
            assert.equal(await importTrigger.evaluate(node => node === document.activeElement), true);
            await back(page, voice.dialog);
            assert.equal(await voice.trigger.evaluate(node => node === document.activeElement), true);
            assert.equal(await page.evaluate(() => window.__voiceSpoken), 0);
            await home(page);

            const baseline = await palette(page);
            const original = await localState(page);
            if (width === 531) {
                await page.locator('#profileTideRoot [data-profile-entry="appearance"]').tap();
                const open = page.locator(pane('appearance')).getByRole('button', { name: '打开主题设置', exact: true });
                await open.tap();
                await page.getByText('主题设置未能打开，请重试。', { exact: true }).waitFor();
                assert.equal(await page.locator('#themeSheet').isHidden(), true);
                await open.tap();
                await retryStarted;
                await page.evaluate(() => window.ui.tab('today', document.querySelector('[data-v7-page="today"]')));
                await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'today');
                const settled = page.waitForEvent('requestfinished', { predicate: request => request.url().includes('theme-sheet.js?retry=1') });
                release();
                await settled;
                await page.evaluate(() => new Promise(requestAnimationFrame));
                assert.equal(await page.locator('#themeSheet').isHidden(), true);
                assert.deepEqual(await localState(page), original);
                await page.locator('[data-v7-page="profile"]').tap();
                await page.locator(pane('home')).waitFor();
            }
            const ap = await modalEntry(page, 'appearance', '打开主题设置', '#themeSheet');
            const originalTrigger = await ap.trigger.elementHandle();
            const picker = ap.dialog.getByLabel('自定义主题颜色', { exact: true });
            const save = ap.dialog.getByRole('button', { name: '保存主题', exact: true });
            const openAgain = async () => { await ap.trigger.tap(); await ap.dialog.waitFor(); };
            const active = () => page.evaluate(() => document.documentElement.dataset.themeMode);
            assert.deepEqual(themeRequests.map(url => new URL(url).search), width === 531 ? ['', '?retry=1'] : ['']);
            assert.equal(await picker.inputValue(), seed);
            assert.equal(await save.isDisabled(), true);
            await checkCard('theme');
            await ap.dialog.locator('[data-color-mode="' + (colorMode === 'dark' ? 'light' : 'dark') + '"]').tap();
            assert.notEqual(await active(), colorMode);
            await picker.fill('#70479d');
            await ap.dialog.getByText(/正在预览/).waitFor();
            assert.deepEqual(await localState(page), original);
            assert.notDeepEqual(await palette(page), baseline);
            assert.equal(await page.evaluate(() => window.theme.cfg.seed), seed, 'a preview does not mutate the committed theme');
            await checkCard('preview');
            await ap.dialog.getByRole('button', { name: '取消预览', exact: true }).tap();
            await ap.dialog.waitFor({ state: 'hidden' });
            await page.waitForFunction(() => !window.navStack?._suppress);
            assert.deepEqual(await palette(page), baseline);
            assert.deepEqual(await localState(page), original);
            const focus = await page.evaluate(old => ({
                active: document.activeElement?.outerHTML?.slice(0, 240), originalStillMounted: old.isConnected,
                focusMovedToVisibleTrigger: document.activeElement?.closest('[data-profile-section]')?.dataset.profileSection === 'appearance'
            }), originalTrigger);
            assert.equal(await ap.trigger.evaluate(node => node === document.activeElement), true, JSON.stringify(focus));

            for (const close of [
                () => ap.dialog.locator('[data-modal-close]').tap(),
                () => ap.dialog.locator('[data-modal-close]').press('Escape'),
                () => page.evaluate(() => history.back())
            ]) {
                await openAgain();
                await ap.dialog.locator('[data-theme="green"]').tap();
                await close();
                await ap.dialog.waitFor({ state: 'hidden' });
                await page.waitForFunction(() => !window.navStack?._suppress);
                assert.deepEqual(await localState(page), original);
                assert.deepEqual(await palette(page), baseline);
            }
            if (width === 531) {
                await openAgain();
                await ap.dialog.locator('[data-theme="blue"]').tap();
                await page.evaluate(() => window.ui.tab('today', document.querySelector('[data-v7-page="today"]')));
                await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'today');
                await ap.dialog.waitFor({ state: 'hidden' });
                assert.deepEqual(await palette(page), baseline);
                assert.deepEqual(await localState(page), original);
                await page.locator('[data-v7-page="profile"]').tap();
                await page.locator('#profileTideRoot [data-profile-entry="appearance"]').tap();
            }
            await openAgain();
            await ap.dialog.locator('[data-color-mode="dark"]').tap();
            await picker.fill('#6252a3');
            await save.tap();
            await ap.dialog.waitFor({ state: 'hidden' });
            await page.waitForFunction(() => !window.navStack?._suppress);
            const committed = { mode: 'custom', seed: '#6252a3', colorMode: 'dark' };
            assert.deepEqual(await localState(page), { cfg: committed, writes: original.writes + 1 });
            await page.reload();
            await page.waitForFunction(() => window.rehabV7);
            assert.deepEqual(await localState(page), { cfg: committed, writes: 0 });
            assert.equal(await active(), 'dark');
            assert.equal(await page.evaluate(() => window.theme.cfg.seed), committed.seed);
            assert.deepEqual(errors, []);
            assert.deepEqual(external, []);
            await context.close();
        } finally { await browser.close(); }
    });
}
