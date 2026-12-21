// @ts-nocheck
import assert from 'node:assert/strict';
import { selectProfileCategory, tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { createRequire } from 'node:module';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const viewports = [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1180, height: 820 }];
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

async function serve() {
    assert.match(await readFile(path.join(root, 'index.html'), 'utf8'), /id="profileTideRoot"/);
    assert.match(await readFile(path.join(root, 'build/generated.css'), 'utf8'), /\.tide-profile-shell/);
    const server = createServer(async (req, res) => {
        try {
            const url = new URL(req.url || '/', 'http://127.0.0.1');
            const name = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
            const rel = path.relative(root, name);
            if (rel.startsWith('..') || rel.split(path.sep).some(part => part.startsWith('.')) ||
                !/^(?:src[/\\]|build[/\\]|css-src[/\\]|docs[/\\]rehab-today-tide[/\\]|lib[/\\]|assets[/\\]|storage[/\\]|i18n[/\\]|[\w.-]+$)/.test(rel)) {
                res.writeHead(403);
                res.end();
                return;
            }
            const body = await readFile(name);
            res.writeHead(200, { 'content-type': MIME[path.extname(name)] || 'application/octet-stream', 'cache-control': 'no-store' });
            res.end(body);
        } catch {
            res.writeHead(404);
            res.end();
        }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { server, origin: 'http://127.0.0.1:' + server.address().port };
}

const surface = '#profileTideRoot';
const section = (page, id) => page.locator(surface + ' .tide-profile-pane[data-profile-section="' + id + '"]');
const entry = (page, id) => page.locator(surface + ' [data-profile-entry="' + id + '"]');
const back = page => page.locator(surface).getByRole('button', { name: '返回我的' });
const activeNative = (page, pane) => page.locator('[data-tide-library="' + pane + '"]');
const title = page => page.locator(surface + ' .tide-profile-title');
const themeActions = page => page.locator('[data-tide-appearance] [data-v7-effects-mode]');

async function waitSection(page, id) {
    await section(page, id).waitFor({ state: 'visible' });
}

async function seed(page) {
    await page.evaluate(() => {
        const d = window.data;
        const today = d.logicalDateKey();
        d.db.profile = { ...d.db.profile, name: '林夏 <本地>', height: 175 };
        d.db.health.weights = [{ id: 'profile-test-weight', date: today, weight: 69.9, updatedAt: 10 }];
        d.db.history = [0, 1, 2].map(i => ({
            id: 'profile-test-history-' + i, sessionId: 'profile-test-session-' + i, date: today + ' 1' + i + ':00',
            duration: 1800, type: 'strength', actions: [], updatedAt: i + 1
        }));
        d.db.health.profile.conditions = [{ id: 'condition-local', label: '合成状况 <文字>', source: 'self' }];
        d.db.dailyPlans = [{
            id: 'profile-test-plan', date: today, type: 'rehab', title: '康复计划', updatedAt: 100,
            items: [{ id: 'profile-test-item', name: '肩部活动', status: 'done', feedback: { painScore: 2, doneAt: 100 } }]
        }];
        d.db.health.rehabWeekly = [{
            id: 'profile-test-rx', rxVersion: 'R9', weekStart: today, updatedAt: 99, visitDate: today,
            actions: [{ name: '合成康复动作', status: 'dropped', spec: { mode: 'hold', sets: 1, holdSec: 10 } }]
        }];
        d.renderProfilePage();
    });
    await page.locator(surface + ' .tide-profile-identity').filter({ hasText: '69.9' }).waitFor();
}

async function expectNoLegacy(page) {
    assert.equal(await page.locator('#profileOverview, #profileLibraryDeck, #profileSwipeDeck, #profile .v7-profile-home, #profile .profile-v6-back-row, #profile > .md-top-app-bar, #profile [data-library-page]').count(), 0);
}

async function verifyLayout(page, reference, viewport, evidence) {
    await page.setViewportSize(viewport);
    await reference.setViewportSize(viewport);
    const read = (tab, ref) => tab.evaluate(ref => {
        const sel = ref ? ['.pfStickyHeader', '#pfIdentityCard', '.pfList', '.pfLeftRail', '.pfRightRail'] :
            ['.tide-profile-header', '.tide-profile-identity', '.tide-profile-group-list', '.tide-profile-rail', '.tide-profile-context'];
        const [header, identity, group, left, right] = sel.map(s => document.querySelector(s));
        const bounds = el => {
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        return {
            header: bounds(header), identity: bounds(identity), group: bounds(group),
            left: !!left?.getBoundingClientRect().width, right: !!right?.getBoundingClientRect().width,
            blur: getComputedStyle(header).backdropFilter, groupBlur: getComputedStyle(group).backdropFilter,
            overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth,
            groupWidth: group.scrollWidth - group.clientWidth
        };
    }, ref);
    const [live, frozen] = await Promise.all([read(page, false), read(reference, true)]);
    assert.equal(live.left, viewport.width >= 861);
    assert.equal(live.right, viewport.width >= 1121);
    assert.equal(live.left, frozen.left);
    assert.equal(live.right, frozen.right);
    assert.ok(live.overflow <= 1 && live.groupWidth <= 1, 'no horizontal overflow');
    assert.ok(Math.abs(live.header.width - frozen.header.width) <= 3, JSON.stringify({ viewport, live, frozen }));
    assert.ok(Math.abs(live.header.y - frozen.header.y) <= 10, JSON.stringify({ viewport, live, frozen }));
    assert.match(live.blur, /blur\((?:2[0-9]|3[0-9])px\)/);
    assert.equal(live.groupBlur, 'none');
    const size = viewport.width + 'x' + viewport.height;
    await page.bringToFront();
    await page.screenshot({ path: path.join(evidence, 'profile-live-' + size + '.png'), animations: 'disabled' });
    await reference.bringToFront();
    await reference.screenshot({ path: path.join(evidence, 'profile-frozen-' + size + '.png'), animations: 'disabled' });
    await page.bringToFront();
    const clearances = await page.evaluate(() => {
        const profile = document.getElementById('profile');
        const prior = profile.scrollTop;
        profile.scrollTop = profile.scrollHeight;
        const dock = document.querySelector('.md-nav-rail');
        const item = profile.querySelector('.tide-profile-group [data-profile-entry]:last-child');
        const last = item.getBoundingClientRect();
        const nav = dock.getBoundingClientRect();
        profile.scrollTop = prior;
        const head = profile.querySelector('.tide-profile-header').getBoundingClientRect();
        return nav.top > innerHeight / 2 ? [nav.top - last.bottom] : [innerHeight - last.bottom, head.top - nav.bottom];
    });
    assert.ok(clearances.every(gap => gap > 4), 'Navigation must not cover the header or last setting: ' + clearances);
    console.log('profile layout', JSON.stringify({ size, live, frozen }));
}

test('Tide Profile touch flows use one real settings pane, preserve old hashes and match the frozen layout', async () => {
    const evidence = await mkdtemp(path.join(tmpdir(), 'rehab-tide-profile-'));
    console.log('Profile comparison evidence: ' + evidence);
    const http = await serve();
    let browser;
    try {
        const pw = require('playwright');
        ({ browser } = await launchAuditBrowser(pw.chromium));
        const context = await browser.newContext({ viewport: viewports[0], hasTouch: true, isMobile: true,
            colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
        const external = [];
        let blockedHostScripts = 0;
        await context.route('**/*', route => {
            const request = route.request();
            const target = new URL(request.url());
            if (target.origin === http.origin) return route.continue();
            // Windows antivirus may inject its own script even into plain
            // loopback HTML. Block it too, but do not attribute it to Rehab.
            if (target.hostname === 'me.kis.v2.scr.kaspersky-labs.com' && request.resourceType() === 'script') blockedHostScripts++;
            else external.push({ origin: target.origin, type: request.resourceType() });
            return route.abort();
        });
        const page = await context.newPage();
        const reference = await context.newPage();
        page.setDefaultTimeout(6000);
        reference.setDefaultTimeout(6000);
        const errors = [];
        for (const tab of [page, reference]) tab.on('pageerror', error => errors.push(error.message));

        await page.goto(http.origin + '/#/profile', { waitUntil: 'domcontentloaded' });
        await waitSection(page, 'home');
        await page.waitForFunction(() => typeof window.data?.openProfileModal === 'function');
        await seed(page);
        assert.equal(await page.locator(surface + ' .tide-profile-header').evaluate(el => getComputedStyle(el).backdropFilter), 'none');
        await page.evaluate(() => window.rehabV7.effects.setMode('balanced', false));
        await reference.goto(http.origin + '/docs/rehab-today-tide/profile.html', { waitUntil: 'domcontentloaded' });
        await reference.locator('#pfIdentityCard').waitFor();
        await expectNoLegacy(page);
        assert.equal(await page.locator('#profileSettings, #profileContent').count(), 0);
        assert.equal(await page.getByRole('region', { name: '我的设置分类' }).locator('[data-profile-category]').count(), 6);
        assert.equal(await page.locator(surface + ' .tide-profile-group').count(), 1);
        assert.equal(await page.locator(surface + ' .tide-profile-identity h2').textContent(), '林夏 <本地>');
        assert.match(await page.locator(surface + ' .tide-profile-identity').textContent(), /69\.9 kg.*175 cm.*22\.8.*R9/);
        assert.ok(await page.evaluate(() => {
            const entry = document.querySelector('[data-profile-entry="health-profile"]');
            entry.focus();
            window.data.renderProfilePage();
            window.data.renderProfilePage();
            return document.activeElement === entry && entry.isConnected;
        }), 'rerender does not replace focused unchanged entries');
        await page.evaluate(() => document.activeElement?.blur());
        await verifyLayout(page, reference, viewports[0], evidence);

        await tapProfileEntry(page, 'health-profile');
        await waitSection(page, 'health-profile');
        assert.equal(await title(page).textContent(), '健康档案与身体数据');
        await section(page, 'health-profile').getByRole('heading', { name: '训练与恢复概览' }).waitFor();
        assert.match(await section(page, 'health-profile').textContent(), /恢复训练.*本周训练 3 次.*周目标 3\/5 次.*累计训练 3 次.*最近疼痛反馈 2\/10/);
        assert.match(await section(page, 'health-profile').textContent(), /合成状况 <文字>本人自述/);
        await section(page, 'health-profile').locator('[data-tide-health] #profName').waitFor();
        assert.equal(await page.locator('#profileModal').count(), 0);
        await back(page).tap();
        await waitSection(page, 'home');
        await page.waitForFunction(() => document.activeElement?.dataset.profileEntry === 'health-profile', null, { timeout: 3500, polling: 100 });
        await tapProfileEntry(page, 'prescriptions');
        await waitSection(page, 'prescriptions');
        const rxPane = section(page, 'prescriptions').locator('[data-tide-rx]');
        await rxPane.waitFor();
        assert.match(await rxPane.textContent(), /R9.*合成康复动作/);
        await rxPane.locator('#pfRxTab_nl').tap();
        await rxPane.locator('#rehabPrescriptionText').waitFor();
        assert.equal(await page.locator('#rehabWeeklySheet').count(), 0);
        await back(page).tap();
        await waitSection(page, 'home');

        console.log('Profile passed: health edit, focus return and real Rx');
        await tapProfileEntry(page, 'goals');
        await section(page, 'goals').locator('[data-tide-goals]').waitFor();
        assert.match(page.url(), /#\/profile\/weightloss$/);
        await expectNoLegacy(page);
        await back(page).tap();
        await waitSection(page, 'home');
        await tapProfileEntry(page, 'actions');
        await activeNative(page, 'actions').waitFor();
        assert.match(page.url(), /#\/profile\/library$/);
        await page.locator(surface + ' .tide-profile-library-tabs').getByRole('button', { name: '康复处方动作' }).tap();
        await activeNative(page, 'prescription-actions').waitFor();
        assert.equal(await activeNative(page, 'actions').count(), 0);
        await page.locator(surface + ' .tide-profile-library-tabs').getByRole('button', { name: '训练方案' }).tap();
        await activeNative(page, 'routines').waitFor();
        assert.equal(await page.locator('[data-tide-library]').count(), 1);
        assert.equal(await page.locator('#profileContent').count(), 0);
        await expectNoLegacy(page);
        await page.goBack();
        await waitSection(page, 'home');
        assert.match(page.url(), /#\/profile$/);

        console.log('Profile passed: Goals and the three library panes');
        await page.locator(surface).getByRole('button', { name: '搜索设置' }).tap();
        const input = page.locator(surface + ' input[type="search"]');
        assert.equal(await input.count(), 1);
        await input.fill('ＧＮＭＸＬ 推理');
        const results = page.locator(surface + ' .tide-profile-results');
        await results.getByRole('button', { name: /功能模型与任务路由/ }).tap();
        await waitSection(page, 'ai-tasks');
        assert.match(page.url(), /#\/profile\/ai$/);
        assert.equal(await page.locator('#profileSettings [data-settings="ai"]').count(), 0);
        assert.equal(await page.locator('#profileSettings [data-settings="sync"], #profileSettings [data-settings="experiments"], #aiEncryptPass').count(), 0);
        await page.locator('[data-profile-task-routes] #pfTaskList').waitFor();
        assert.equal(await page.locator('#aiRequestTimeoutSeconds').inputValue(), '300');
        await back(page).tap();
        await waitSection(page, 'home');
        assert.equal(await input.inputValue(), 'ＧＮＭＸＬ 推理');
        await results.locator('[data-profile-result="ai-tasks"]').waitFor({ state: 'visible' });
        await page.waitForFunction(() => document.activeElement?.dataset.profileResult === 'ai-tasks',
            null, { timeout: 3500 });
        await page.locator(surface).getByRole('button', { name: '搜索设置' }).tap();
        assert.equal(await input.inputValue(), '');
        await selectProfileCategory(page, 'C');
        await entry(page, 'ai-providers').waitFor({ state: 'visible' });
        await tapProfileEntry(page, 'ai-providers');
        await section(page, 'ai-providers').locator('[data-tide-provider-room] #pfAddProviderBtn').tap();
        await page.locator('#aiProviderManager').waitFor();
        await page.evaluate(() => window.aiProviderManager.close());
        await page.locator('#aiProviderManager').waitFor({ state: 'hidden' });
        await back(page).tap();
        await waitSection(page, 'home');
        await tapProfileEntry(page, 'ai-search');
        await section(page, 'ai-search').locator('[data-tide-search-room] #pfSearchAddBtn').tap();
        await page.locator('#searchProviderManager').waitFor();
        await page.evaluate(() => window.searchSettings.close());
        await page.locator('#searchProviderManager').waitFor({ state: 'hidden' });
        await back(page).tap();
        await waitSection(page, 'home');

        await tapProfileEntry(page, 'ai-prompts');
        const retryMode = page.locator('#aiRetryMode');
        await retryMode.waitFor();
        assert.equal(await retryMode.inputValue(), 'versioned');
        const templateButton = page.locator('[data-tide-prompt-room]').getByRole('button', { name: '编辑模板', exact: true });
        await templateButton.tap();
        await page.locator('#aiTemplateManagerSheet:not(.hidden)').waitFor();
        await page.evaluate(() => window.data.closeTemplateManager());
        await page.locator('#aiTemplateManagerSheet').waitFor({ state: 'hidden' });
        await retryMode.selectOption('replace');
        assert.equal(await page.evaluate(() => window.data.db.aiRetryMode), 'replace');
        await back(page).tap();
        await waitSection(page, 'home');
        await tapProfileEntry(page, 'ai-usage');
        const usage = section(page, 'ai-usage').locator('[data-tide-ai-insights="ai-usage"]');
        await usage.waitFor();
        assert.match(await usage.textContent(), /AI 用量.*今日.*本周.*本月/s);
        await back(page).tap();
        await waitSection(page, 'home');

        console.log('Profile passed: task model, supplier, search, Prompt and usage settings');
        await tapProfileEntry(page, 'sync');
        await waitSection(page, 'sync');
        const syncForm = page.locator('#profileSettings[data-profile-sync]');
        await syncForm.waitFor();
        assert.equal(await syncForm.locator('#syncMode').inputValue(), 'none');
        assert.equal(await page.locator('#aiTaskSettingsMatrix, #backupImportInput, #miScaleExperimentToggle').count(), 0);
        await syncForm.getByRole('button', { name: 'WebDAV', exact: true }).tap();
        await syncForm.locator('#davUrl').fill('https://draft.invalid/private-test/');
        assert.equal(await page.evaluate(() => window.data.cfg.mode), 'none');
        const cancelDiscard = page.waitForEvent('dialog').then(async dialog => {
            assert.match(dialog.message(), /尚未保存/);
            await dialog.dismiss();
        });
        await Promise.all([back(page).tap(), cancelDiscard]);
        await waitSection(page, 'sync');
        assert.equal(await syncForm.locator('#davUrl').inputValue(), 'https://draft.invalid/private-test/');
        const allowDiscard = page.waitForEvent('dialog').then(dialog => dialog.accept());
        await Promise.all([page.goBack(), allowDiscard]);
        await waitSection(page, 'home');
        assert.equal(await page.evaluate(() => window.data.cfg.mode), 'none');
        await tapProfileEntry(page, 'backup');
        await waitSection(page, 'backup');
        await page.locator('[data-profile-backup]').waitFor();
        assert.equal(await page.locator('#backupImportInput, #aiEncryptPass').count(), 2);
        assert.equal(await page.locator('#syncMode, #davPass, #aiTaskSettingsMatrix').count(), 0);
        await back(page).tap();
        await waitSection(page, 'home');
        await tapProfileEntry(page, 'system');
        await waitSection(page, 'system');
        assert.match(page.url(), /#\/profile\/experiments$/);
        await page.locator('#miScaleExperimentToggle').waitFor({ state: 'attached' });
        assert.equal(await page.locator('#acpExperimentToggle').count(), 1);
        assert.equal(await page.locator('#pfCheckUpdateBtn').count(), 1);
        await back(page).tap();
        await waitSection(page, 'home');

        console.log('Profile passed: sync draft guard, backup and system');
        await tapProfileEntry(page, 'voice');
        const voice = section(page, 'voice').locator('[data-tide-voice]');
        await voice.waitFor();
        await voice.locator('#pfVoiceTestBtn').waitFor();
        assert.equal(await page.locator('#voiceSettingsSheet:not(.hidden)').count(), 0);
        await back(page).tap();
        await waitSection(page, 'home');
        await tapProfileEntry(page, 'appearance');
        const appearance = section(page, 'appearance').locator('[data-tide-appearance]');
        await appearance.waitFor();
        assert.equal(await appearance.locator('.ta-swatch').count(), 6);
        assert.equal(await appearance.locator('.ta-well input[type=color]').count(), 6);
        assert.equal(await appearance.locator('[id^=pfThemeMode_]').count(), 3);
        assert.equal(await appearance.locator('#pfThemeMonet').count(), 1);
        assert.deepEqual(await themeActions(page).evaluateAll(buttons => buttons.map(el => el.dataset.v7EffectsMode)), ['full', 'balanced', 'economy']);
        const colorPicker = await page.evaluate(() => {
            const picker = document.getElementById('pfThemeSeedPicker');
            const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
            let writes = 0;
            Object.defineProperty(picker, 'value', {
                configurable: true,
                get() { return descriptor.get.call(this); },
                set(value) { writes++; descriptor.set.call(this, value); }
            });
            try {
                window.theme.syncUI();
                return { writes, matchesSeed: picker.value === window.theme.cfg.seed,
                    wraps: getComputedStyle(document.querySelector('#pfThemeMode_light').parentElement).flexWrap };
            } finally { delete picker.value; }
        });
        assert.deepEqual(colorPicker, { writes: 1, matchesSeed: true, wraps: 'wrap' });
        await appearance.locator('details summary').tap();
        for (const mode of ['full', 'economy', 'balanced']) {
            await appearance.locator('[data-v7-effects-mode="' + mode + '"]').tap();
            assert.equal(await page.evaluate(() => document.documentElement.dataset.v7Effects), mode);
        }
        await back(page).tap();
        await waitSection(page, 'home');

        console.log('Profile passed: Voice and Theme controls');
        for (const viewport of viewports.slice(1)) {
            await page.evaluate(() => { document.getElementById('profile').scrollTop = 0; });
            await verifyLayout(page, reference, viewport, evidence);
            await tapProfileEntry(page, 'sync');
            const mode = page.locator('[data-profile-sync] #pfSyncMode_webdav');
            await mode.waitFor();
            assert.ok((await back(page).boundingBox()).height >= 38);
            assert.equal(await back(page).evaluate(el => {
                const r = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(r.left - 2, r.top + r.height / 2));
            }), true, 'preserve a 44px touch target around the frozen visible control');
            const field = await mode.boundingBox();
            assert.ok(field.x >= 0 && field.x + field.width <= viewport.width + 1);
            await back(page).tap();
            await waitSection(page, 'home');
            assert.equal(await page.locator('.nav-item').count(), 5);
        }

        await page.evaluate(() => {
            window.theme.setPreset('tide');
            window.theme.setMode('dark');
            document.getElementById('profile').scrollTop = 0;
        });
        const header = page.locator(surface + ' .tide-profile-header');
        assert.equal(await header.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(44, 44, 36, 0.973)');
        assert.match(await header.evaluate(el => getComputedStyle(el).backdropFilter), /blur\(27px\)/);
        await selectProfileCategory(page, 'D');
        assert.match(await entry(page, 'appearance').textContent(), /深色/);
        await page.screenshot({ path: path.join(evidence, 'profile-live-sage-dark-1180x820.png'), animations: 'disabled' });
        await page.evaluate(() => { window.theme.setPreset('blue'); window.theme.setMode('light'); });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitSection(page, 'home');
        const blue = await header.evaluate(el => ({
            preset: document.documentElement.dataset.tidePreset,
            mode: window.theme.cfg.mode,
            surface: getComputedStyle(el).backgroundColor,
            filters: getComputedStyle(el).backdropFilter
        }));
        assert.equal(blue.preset, 'legacy');
        assert.equal(blue.mode, 'blue', 'explicitly saved Blue survives a real reload');
        assert.notEqual(blue.surface, 'rgba(251, 246, 233, 0.973)');
        assert.equal(blue.filters, 'none', 'reduced motion chooses economy after reload');
        await page.evaluate(() => window.rehabV7.effects.setMode('balanced', false));
        assert.match(await header.evaluate(el => getComputedStyle(el).backdropFilter), /blur\(27px\)/);
        await page.screenshot({ path: path.join(evidence, 'profile-live-stored-blue-1180x820.png'), animations: 'disabled' });
        await page.evaluate(() => { window.theme.setPreset('tide'); window.theme.setMode('light'); });

        // An outer-tab transition disposes the feature. A dirty Sync draft
        // can return only as the exact same detached node, not a secret copy.
        await tapProfileEntry(page, 'sync');
        await page.locator('[data-profile-sync] #pfSyncMode_s3').tap();
        assert.equal(await page.locator('#syncMode').inputValue(), 's3');
        await page.locator('#s3Bucket').fill('draft-bucket');
        await page.evaluate(() => { window.__profileFormForTest = document.getElementById('profileSettings'); });
        await page.locator('[data-v7-page="today"]').first().tap();
        await page.waitForFunction(() => !document.querySelector('#profileTideRoot [data-profile-section]'));
        await page.locator('[data-v7-page="profile"]').first().tap();
        await page.waitForFunction(() => document.querySelector('#profileTideRoot [data-profile-section]'));
        if (await section(page, 'home').isVisible()) await tapProfileEntry(page, 'sync');
        await waitSection(page, 'sync');
        assert.equal(await page.locator('#s3Bucket').inputValue(), 'draft-bucket');
        assert.equal(await page.evaluate(() => window.__profileFormForTest === document.getElementById('profileSettings')), true);
        assert.deepEqual(errors, []);
        assert.deepEqual(external, [], 'Loading, browsing or discarding settings must never contact a model or remote server');
        console.log('Zero external app requests or page errors; blocked host antivirus script attempts: ' + blockedHostScripts);
        await context.close();
    } finally {
        await browser?.close();
        http.server.closeAllConnections?.();
        await new Promise(resolve => http.server.close(resolve));
    }
});
