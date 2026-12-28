// @ts-nocheck
import assert from 'node:assert/strict';
import { selectProfileCategory, tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { createRequire } from 'node:module';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const sizes = [{ width: 390, height: 844 }, { width: 531, height: 1213 },
    { width: 820, height: 1180 }, { width: 1180, height: 820 }];
const surface = '#profileTideRoot';
const pane = (page, section) => page.locator(surface + ' [data-profile-section="' + section + '"]');
const entry = (page, section) => page.locator(surface + ' [data-profile-entry="' + section + '"]');
const back = page => page.locator(surface).getByRole('button', { name: '返回我的' });

async function serve() {
    const css = await readFile(path.join(root, 'build/generated.css'), 'utf8');
    assert.match(css, /\.tide-profile-context-fact/, 'Use the real generated Tide Profile styles');
    const server = createServer(async (req, res) => {
        try {
            const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
            const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).slice(1);
            if (rel.split(/[\\/]/).some(part => part.startsWith('.')) ||
                !/^(?:(?:src|build|css-src|docs\/rehab-today-tide|lib|assets|storage|i18n)\/|[\w.-]+$)/.test(rel)) {
                res.writeHead(403);
                res.end();
                return;
            }
            const body = await readFile(path.join(root, rel));
            res.writeHead(200, { 'content-type': MIME[path.extname(rel)] || 'application/octet-stream', 'cache-control': 'no-store' });
            res.end(body);
        } catch {
            if (!res.headersSent) res.writeHead(404);
            res.end();
        }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { server, origin: 'http://127.0.0.1:' + server.address().port };
}

async function useProfile(action, desktop = false) {
    const { server, origin } = await serve();
    let browser;
    try {
        ({ browser } = await launchAuditBrowser(require('playwright').chromium));
        const context = await browser.newContext({ viewport: desktop ? sizes[3] : sizes[0], hasTouch: !desktop, isMobile: !desktop,
            colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
        const outside = [];
        await context.route('**/*', route => {
            const request = route.request();
            const target = new URL(request.url());
            if (target.origin === origin) return route.continue();
            if (target.hostname !== 'me.kis.v2.scr.kaspersky-labs.com' || request.resourceType() !== 'script') {
                outside.push(target.origin + ' (' + request.resourceType() + ')');
            }
            return route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(6000);
        const errors = [];
        const editors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('request', request => {
            if (new URL(request.url()).pathname.endsWith('/tide-pane-editors.js')) editors.push(request.url());
        });
        await page.goto(origin + '/#/profile', { waitUntil: 'domcontentloaded' });
        await pane(page, 'home').waitFor();
        assert.match(await page.title(), /Rehab|训练助手/i);
        assert.equal(editors.length, 0, 'Cold Profile does not request the editor module');
        await action(page, editors);
        assert.deepEqual(errors, []);
        assert.deepEqual(outside, [], 'Settings structure and local flows must never contact external services');
    } finally {
        await browser?.close();
        server.closeAllConnections?.();
        await new Promise(resolve => server.close(resolve));
    }
}

async function seed(page) {
    await page.evaluate(() => {
        const d = window.data;
        const day = d.logicalDateKey();
        d.db.profile = { ...d.db.profile, name: '界面验证档案', height: 175 };
        d.db.health.weights = [{ id: 'view-weight', date: day, weight: 69.9, updatedAt: 10 }];
        d.db.health.profile.conditions = Array.from({ length: 15 }, (_, i) => ({
            id: 'view-condition-' + i, source: 'self', label: '测试自述 ' + (i + 1)
        }));
        d.db.health.profile.examResults = [{ id: 'view-exam', date: day, item: '测试检查', result: '仅用于界面验收' }];
        d.db.health.rehabWeekly = [{ id: 'view-rx', weekStart: day, rxVersion: 'R9',
            actions: [{ name: '界面验收动作', status: 'dropped', spec: { mode: 'hold', holdSec: 10 } }] }];
        d.renderProfilePage();
        window.rehabV7.effects.setMode('balanced', false);
    });
}

test('Tide Profile accordion keeps six named groups, the real health destination and latched touch navigation', async () => {
    await useProfile(async (page, editors) => {
        const proof = await mkdtemp(path.join(tmpdir(), 'rehab-profile-structure-'));
        await seed(page);
        const heading = page.locator(surface + ' .tide-profile-header');
        for (const viewport of [...sizes, { width: 320, height: 740 }]) {
            await page.setViewportSize(viewport);
            await page.evaluate(() => { document.getElementById('profile').scrollTop = 0; });
            const start = await selectProfileCategory(page, 'A');
            const homeUrl = page.url();
            const metrics = await page.evaluate(() => {
                const panel = document.getElementById('profileTideRoot');
                const groups = [...panel.querySelectorAll('.tide-profile-group')];
                const style = el => getComputedStyle(el);
                const head = panel.querySelector('.tide-profile-header');
                return {
                    groups: groups.map(group => [group.dataset.group, group.querySelectorAll('[data-profile-entry]').length]),
                    triggers: [...panel.querySelectorAll('[data-profile-category]')].map(trigger => {
                        const rect = trigger.getBoundingClientRect();
                        return { label: trigger.firstChild.textContent, top: rect.top, height: rect.height, x: rect.x,
                            expanded: trigger.getAttribute('aria-expanded'), panelId: trigger.parentElement.nextElementSibling?.id,
                            controls: trigger.getAttribute('aria-controls') };
                    }),
                    heroTone: style(panel.querySelector('.tide-profile-identity')).backgroundImage,
                    clinicalBorder: style(groups[0].querySelector('.tide-profile-group-list')).borderColor,
                    rails: [...panel.querySelectorAll('.tide-profile-rail, .tide-profile-context')].map(el => el.getBoundingClientRect().width),
                    contextButtons: panel.querySelectorAll('.tide-profile-context button').length,
                    backdrop: style(head).backdropFilter,
                    tapSizes: [...panel.querySelectorAll('[data-profile-entry]')].map(el => el.getBoundingClientRect().height),
                    overflow: Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - innerWidth
                };
            });
            assert.deepEqual(metrics.groups, [['A', 3]]);
            const visible = () => page.locator('.tide-profile-category-content:visible');
            assert.equal(await visible().count(), 1);
            assert.deepEqual(metrics.triggers.map(row => row.label), ['我的健康', '训练资源', 'AI 与智能服务', '外观与体验', '数据与同步', '系统']);
            assert.ok(metrics.triggers.every((row, i, all) => row.height >= 44 && row.x === all[0].x && row.controls === row.panelId && (!i || row.top > all[i - 1].top)));
            assert.deepEqual(metrics.triggers.map(row => row.expanded), ['true', ...Array(5).fill('false')]);
            assert.match(metrics.heroTone, /linear-gradient/);
            await start.press('End');
            assert.equal(await page.locator('#profileCategoryF').evaluate(tab => document.activeElement === tab), true);
            assert.equal(await visible().locator('[data-profile-entry]').count(), 3, 'Moving focus does not change expansion');
            await page.locator('#profileCategoryF').press('Space');
            assert.equal(await visible().locator('[data-profile-entry]').count(), 1);
            await page.locator('#profileCategoryF').press('ArrowDown');
            assert.equal(await start.evaluate(trigger => document.activeElement === trigger), true);
            await start.press('Enter');
            assert.equal(await start.getAttribute('aria-expanded'), 'true');
            for (const [group, count] of [['B', 3], ['C', 6], ['D', 2], ['E', 2], ['F', 1]]) {
                const tab = await selectProfileCategory(page, group);
                assert.equal(await visible().getAttribute('id'), await tab.getAttribute('aria-controls'));
                assert.equal(await visible().locator('[data-profile-entry]').count(), count);
                assert.equal(await page.locator('[data-profile-entry]').count(), count, 'Inactive menus are not mounted');
                assert.equal(page.url(), homeUrl, 'Expanding a category does not write a detail URL');
            }
            await selectProfileCategory(page, 'B');
            const color = await page.locator('.tide-profile-group-list').evaluate(el => getComputedStyle(el).borderColor);
            assert.notEqual(metrics.clinicalBorder, color, 'Clinical group has its own visual weight');
            await selectProfileCategory(page, 'A');
            assert.equal(metrics.contextButtons, 0, 'Context rail is not a duplicate menu');
            assert.deepEqual(metrics.rails, viewport.width >= 1121 ? [272, 292] : [0, 0]);
            assert.match(metrics.backdrop, /blur\(27px\) saturate\(1\.45\)/);
            assert.ok(metrics.tapSizes.every(height => height >= 44), 'All 17 entries keep touch targets');
            assert.ok(metrics.overflow <= 1, JSON.stringify({ viewport, metrics }));
            await page.evaluate(() => { document.getElementById('profile').scrollTop = 0; });
            await page.screenshot({ path: path.join(proof, 'home-' + viewport.width + '.png'), animations: 'disabled' });
            if ([390, 820].includes(viewport.width)) {
                await selectProfileCategory(page, 'E');
                await page.evaluate(() => { document.getElementById('profile').scrollTop = 0; });
                await page.screenshot({ path: path.join(proof, 'data-' + viewport.width + '.png'), animations: 'disabled' });
                await selectProfileCategory(page, 'A');
            }
        }

        await page.setViewportSize(sizes[1]);
        const edit = page.locator(surface).getByRole('button', { name: '编辑健康档案' });
        assert.equal(editors.length, 0, 'Resizing and browsing the overview must not preload the editor module');
        await edit.tap();
        const health = pane(page, 'health-profile');
        await health.locator('[data-tide-health] #profName').waitFor();
        assert.equal(await health.locator('#profName').inputValue(), '界面验证档案');
        assert.equal(editors.length, 1, 'The first editor path requests the editor module exactly once');
        assert.equal(await page.locator('#profileModal').count(), 0, 'The summary CTA enters Profile detail, not the old modal');
        assert.match(await heading.locator('[aria-description]').getAttribute('aria-description'), /^我的健康$/);
        const scroll = await page.evaluate(() => {
            const page = document.getElementById('profile');
            page.scrollTop = Math.min(520, page.scrollHeight);
            return page.scrollTop;
        });
        assert.ok(scroll > 100, 'Focus and sticky bounds were measured while the page was scrolling');
        const rect = await back(page).boundingBox();
        assert.ok(rect && rect.y >= 0 && rect.y < 110 && rect.width >= 38 && rect.height >= 38);
        assert.equal(await back(page).evaluate(el => {
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.left - 2, r.top + r.height / 2));
        }), true, '44px touch target without visually enlarging the frozen circular button');
        assert.equal(await heading.evaluate(el => getComputedStyle(el).position), 'sticky');
        await page.screenshot({ path: path.join(proof, 'health-sticky-531.png'), animations: 'disabled' });
        await back(page).tap();
        await pane(page, 'home').waitFor();
        assert.equal(await edit.evaluate(el => document.activeElement === el), true);

        await selectProfileCategory(page, 'F');
        await entry(page, 'system').scrollIntoViewIfNeeded();
        const homeScroll = await page.locator('#profile').evaluate(el => el.scrollTop);
        assert.equal(await page.locator('.tide-profile-category-content:visible [data-profile-entry]').count(), 1);
        await entry(page, 'system').tap();
        await pane(page, 'system').waitFor();
        await back(page).tap();
        await pane(page, 'home').waitFor();
        assert.ok(Math.abs(await page.locator('#profile').evaluate(el => el.scrollTop) - homeScroll) <= 2);
        assert.equal(await entry(page, 'system').evaluate(el => document.activeElement === el), true);

        const search = page.locator(surface).getByRole('button', { name: '搜索设置' });
        await search.tap();
        const input = page.locator(surface + ' input[type="search"]');
        await input.fill('WebDAV');
        const result = page.locator(surface + ' [data-profile-result="sync"]');
        assert.match(await result.textContent(), /数据与同步 · /);
        assert.doesNotMatch(await result.textContent(), /E\.\s*数据与同步/);
        assert.equal(await page.locator('.tide-profile-categories').isVisible(), false);
        await result.tap();
        await pane(page, 'sync').waitFor();
        await back(page).tap();
        await pane(page, 'home').waitFor();
        assert.equal(await input.inputValue(), 'WebDAV');
        assert.equal(await result.evaluate(el => document.activeElement === el), true);
        await search.tap();

        await tapProfileEntry(page, 'actions');
        await pane(page, 'actions').waitFor();
        const tabs = pane(page, 'actions').locator('.tide-profile-library-tab');
        assert.equal(await tabs.count(), 4);
        assert.equal(await tabs.evaluateAll(items => items.every(el => el.getBoundingClientRect().height >= 44)), true);
        await tabs.filter({ hasText: '训练方案' }).tap();
        await pane(page, 'routines').waitFor();
        assert.match(page.url(), /#\/profile\/library$/);
        assert.equal(await page.locator('#profileLibraryDeck, #profileOverview, #profile .v7-profile-home').count(), 0);
        await back(page).tap();
        await pane(page, 'home').waitFor();
        assert.equal(await page.locator('#profileCategoryB').getAttribute('aria-expanded'), 'true');
        await page.reload();
        await pane(page, 'home').waitFor();
        assert.equal(await page.locator('#profileCategoryB').getAttribute('aria-expanded'), 'true');
        console.log('Tide Profile structure screenshots: ' + proof);
    });
});

test('Tide Profile can close every category by touch or keyboard, including across reload', async () => {
    await useProfile(async page => {
        const active = () => page.locator('.tide-profile-category-content:visible');
        const category = key => page.locator('#profileCategory' + key);
        const noOpenCategory = async () => {
            assert.equal(await active().count(), 0);
            assert.equal(await page.locator('[data-profile-entry]').count(), 0);
            assert.equal(await page.locator('[data-profile-category][aria-expanded="true"]').count(), 0);
        };
        assert.equal(await category('A').getAttribute('aria-expanded'), 'true', 'A fresh session still opens health');
        assert.equal(await category('A').getAttribute('aria-disabled'), null);
        await category('A').tap();
        await noOpenCategory();
        await page.reload();
        await pane(page, 'home').waitFor();
        await noOpenCategory();

        await category('C').tap();
        assert.equal(await active().locator('[data-profile-entry]').count(), 6);
        await category('C').press('Space');
        await noOpenCategory();
        assert.equal(await category('C').evaluate(el => document.activeElement === el), true);
        await category('C').press('Enter');
        assert.equal(await active().locator('[data-profile-entry]').count(), 6);
        await category('B').tap();
        assert.equal(await active().count(), 1);
        assert.equal(await category('C').getAttribute('aria-expanded'), 'false');
        assert.equal(await active().locator('[data-profile-entry]').count(), 3);
        await category('B').tap();
        await noOpenCategory();

        await page.getByRole('button', { name: '搜索设置', exact: true }).tap();
        await page.locator(surface + ' input[type="search"]').fill('WebDAV');
        const result = page.locator(surface + ' [data-profile-result="sync"]');
        await result.tap();
        await pane(page, 'sync').waitFor();
        await back(page).tap();
        await pane(page, 'home').waitFor();
        assert.equal(await result.evaluate(el => document.activeElement === el), true);
        await page.getByRole('button', { name: '搜索设置', exact: true }).tap();
        assert.equal(await category('E').getAttribute('aria-expanded'), 'true', 'Returning from search retains the result’s category');
    });
});

test('Each of the 17 frozen Profile entries reaches its real inner destination', async () => {
    await useProfile(async page => {
        await page.setViewportSize(sizes[1]);
        await seed(page);
        // Match FUNCTION_MAPPING.md: name the real inner renderer rather
        // than equating the new header with a migrated downstream editor.
        const destinations = [
            ['health-profile', '原稿行内档案编辑', '[data-tide-health] #profName'],
            ['goals', '原稿体型与目标，沿用实际设置', '[data-tide-goals]'],
            ['prescriptions', '原稿处方三段与审阅', '[data-tide-rx] #pfRxTab_nl'],
            ['actions', '原稿动作库；单一活动面', '[data-tide-library="actions"]'],
            ['routines', '原稿方案库；单一活动面', '[data-tide-library="routines"]'],
            ['equipment', '原稿器材与实际偏好', '[data-tide-library="equipment"]'],
            ['ai-overview', '原稿智能配置总览', '[data-tide-ai-insights="ai-overview"]'],
            ['ai-providers', '原稿内嵌供应商与模型；编辑沿用真实 owner', '[data-tide-provider-room] #pfAddProviderBtn'],
            ['ai-tasks', '原稿分组任务路由', '[data-profile-task-routes] #pfTaskList'],
            ['ai-search', '原稿直接联网检索设置', '[data-tide-search-room] #pfSearchAddBtn'],
            ['ai-prompts', '原稿 Prompt 偏好与模板页', '[data-tide-prompt-room] #aiRetryMode'],
            ['ai-usage', '原稿只读用量页', '[data-tide-ai-insights="ai-usage"]'],
            ['appearance', '原稿内嵌主题编辑', '[data-tide-appearance] #pfThemePreset_ocean'],
            ['voice', '原稿直接语音设置与 Legado 音源', '[data-tide-voice] #pfVoiceTestBtn'],
            ['sync', '原稿同步分段；打开不联网', '[data-profile-sync] #pfSyncMode_webdav'],
            ['backup', '真实检查与导出；恢复按生产门禁', '#backupImportInput'],
            ['system', '真实系统和实验选项', '#miScaleExperimentToggle']
        ];
        for (const [id, coverage, selector, action, modal] of destinations) {
            await tapProfileEntry(page, id);
            const area = pane(page, id).locator('.tide-profile-content');
            const target = area.locator(selector).first();
            await target.waitFor({ state: ['backup', 'system'].includes(id) ? 'attached' : 'visible' });
            if (['health-profile', 'goals', 'prescriptions', 'ai-providers', 'ai-search', 'ai-tasks', 'appearance', 'actions', 'routines', 'equipment'].includes(id)) {
                assert.equal(await area.locator('#profileSettings,#profileContent,[data-profile-launcher],.md-modal,.theme-sheet-card').count(), 0,
                    id + ' must render its own room without the old form, a legacy modal, or a launcher');
            }
            if (selector.startsWith('[data-tide-library')) {
                assert.ok((await target.innerText()).trim().length > 8, id + ' may not be blank');
                assert.equal(await area.locator('[data-tide-library]').count(), 1);
            }
            if (id === 'ai-tasks') {
                assert.doesNotMatch(await target.innerText(), /\b(?:advice|plan|coach)\.[a-z_]+\b/i,
                    'Expose readable task labels; raw IDs belong in details');
            }
            if (action) {
                await area.getByRole('button', { name: action, exact: true }).tap();
                const editor = page.locator(modal);
                await editor.waitFor({ state: 'visible' });
                await page.evaluate(() => history.back());
                await editor.waitFor({ state: 'hidden' });
                await pane(page, id).waitFor();
            }
            await back(page).tap();
            await pane(page, 'home').waitFor();
            await page.waitForFunction(() => !window.navStack?._suppress, null, { timeout: 3000 });
            console.log('Profile route verified:', id, coverage, modal || selector);
        }
        assert.equal(await page.locator('#profileLibraryDeck, #profileOverview, #profile .v7-profile-home').count(), 0);
    });
});


test('Tide Profile desktop restores the one grouped directory in the rail and reuses it across details and phone resize', async () => {
    await useProfile(async page => {
        await seed(page);
        const proof = await mkdtemp(path.join(tmpdir(), 'rehab-profile-rail-'));
        const directory = page.locator('.tide-profile-categories');
        const rail = page.locator('.tide-profile-rail');
        const body = page.locator('.tide-profile-content');
        const active = page.locator('.tide-profile-category-content:visible');
        assert.equal(await directory.count(), 1);
        assert.equal(await rail.locator('.tide-profile-categories').count(), 1);
        assert.equal(await body.locator('.tide-profile-categories').count(), 0);
        assert.equal(await rail.locator('[data-profile-category]').count(), 6);
        assert.equal(await active.count(), 1);
        assert.equal(await rail.locator('.material-symbols-rounded').evaluateAll(items => items.every(el => el.getBoundingClientRect().width <= 32)), true);
        await directory.evaluate(el => el.dataset.testOwner = 'same-directory');
        for (const color of ['light', 'dark']) {
            await page.evaluate(mode => window.theme.setMode(mode), color);
            assert.equal(await page.locator('html').getAttribute('data-theme-mode'), color);
            await page.screenshot({ path: path.join(proof, 'desktop-home-' + color + '.png'), animations: 'disabled' });
        }
        await tapProfileEntry(page, 'appearance', 'click');
        await pane(page, 'appearance').waitFor();
        assert.equal(await rail.locator('[data-profile-entry="appearance"][aria-current="location"]').count(), 1);
        assert.equal(await rail.locator('.tide-profile-categories').count(), 1);
        await selectProfileCategory(page, 'C', 'click');
        assert.equal(await active.locator('[data-profile-entry]').count(), 6);
        await tapProfileEntry(page, 'ai-overview', 'click');
        await pane(page, 'ai-overview').waitFor();
        await tapProfileEntry(page, 'ai-providers', 'click');
        await pane(page, 'ai-providers').waitFor();
        assert.equal(await rail.locator('[data-profile-entry][aria-current="location"]').count(), 1);
        assert.equal(await rail.locator('[data-profile-entry="ai-providers"][aria-current="location"]').count(), 1);
        await page.screenshot({ path: path.join(proof, 'desktop-detail-dark.png'), animations: 'disabled' });
        await page.setViewportSize(sizes[0]);
        await rail.waitFor({ state: 'hidden' });
        assert.equal(await directory.count(), 0, 'Phone detail shows only its own panel');
        assert.equal(await pane(page, 'ai-providers').count(), 1);
        await back(page).click();
        await pane(page, 'home').waitFor();
        assert.equal(await body.locator('[data-test-owner="same-directory"]').count(), 1);
        assert.equal(await active.locator('[data-profile-entry]').count(), 6);
        await page.screenshot({ path: path.join(proof, 'phone-home-dark.png'), animations: 'disabled' });
        await page.setViewportSize(sizes[3]);
        await rail.locator('[data-test-owner="same-directory"]').waitFor();
        assert.equal(await directory.count(), 1);
        const query = rail.locator('input[type=search]');
        await query.fill('WebDAV');
        await page.locator('[data-profile-result="sync"]').click();
        await pane(page, 'sync').waitFor();
        assert.equal(await rail.locator('[data-profile-entry="sync"][aria-current="location"]').count(), 1);
        await rail.getByRole('button', { name: '我的总览' }).click();
        await pane(page, 'home').waitFor();
        assert.equal(await directory.count(), 1);
        assert.equal(await rail.locator('[data-profile-category][aria-expanded="true"]').count(), 1);
        console.log('Tide Profile rail screenshots: ' + proof);
    }, true);
});
