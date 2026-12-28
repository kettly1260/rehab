import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:39536';
const chromeSizes = [[390, 844], [820, 1180], [1180, 820]];
const briefArtifacts = path.join(root, '.tmp', 'tide-studio-brief');
const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
    '.png': 'image/png', '.json': 'application/json'
};

function playwright() {
    for (const dir of [root, path.resolve(root, '../../..'), path.resolve(root, '../../../.claude/tools/playwright')]) {
        const candidate = path.join(dir, 'node_modules/playwright');
        if (existsSync(candidate)) return require(candidate);
    }
    return require('playwright');
}

/** @param {{started:()=>void,release:Promise<void>}|null} [gate] */
async function fixture(browser, width, height, seed = false, gate = null) {
    const context = await browser.newContext({
        viewport: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: 'block'
    });
    const outside = /** @type {string[]} */ ([]);
    const studioRequests = /** @type {string[]} */ ([]);
    await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const relative = decodeURIComponent(url.pathname.slice(1) || 'index.html');
        if (url.origin !== origin || request.method() !== 'GET' || relative.split('/').some((part) => part.startsWith('.'))) {
            if (['xhr', 'fetch'].includes(request.resourceType())) outside.push(url.origin);
            return route.abort();
        }
        const file = path.resolve(root, relative);
        if (path.relative(root, file).startsWith('..')) return route.abort();
        try {
            if (relative.startsWith('src/features/plan-studio/')) studioRequests.push(relative);
            if (gate && relative === 'src/features/plan-studio/host.js') {
                gate.started();
                await gate.release;
            }
            await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' });
        } catch {
            await route.fulfill({ status: 404 });
        }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = /** @type {string[]} */ ([]);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin + '/index.html#/today', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
        const host = /** @type {any} */ (window);
        return document.documentElement.dataset.v7ActivePage === 'today' && host.data?._readyState === 'ready';
    });
    if (seed) await seedPlans(page);
    return { context, page, errors, outside, studioRequests };
}

test('Plan Studio brief follows the frozen two-section layout without writing or exposing unimplemented coverage', { timeout: 65000 }, async () => {
    const { browser } = await launchAuditBrowser(playwright().chromium);
    await mkdir(briefArtifacts, { recursive: true });
    try {
        for (const [w, h] of chromeSizes.slice(0, 2)) {
            const { context, page, errors, outside } = await fixture(browser, w, h);
            try {
                const trigger = page.locator('#todayTideRoot .tide-today-training').getByRole('button', { name: '近期计划' });
                const dialog = page.locator('dialog#tidePlanStudioHost');
                const snapshot = () => page.evaluate(() => {
                    const host = /** @type {any} */ (window);
                    return JSON.stringify([host.data.db.dailyPlans, host.data.db.planAdjustments, host.data.db.health.dietGoal]);
                });
                const before = await snapshot();
                await trigger.tap();
                await dialog.getByRole('tab', { name: '简报', exact: true }).tap();
                const period = dialog.locator('#psPeriodConfigCard');
                const card = dialog.locator('#psPlanBriefCard');
                await card.waitFor();
                assert.match(await period.innerText(), /训练计划覆盖周期.*体型目标周期/);
                assert.match(await card.innerText(), /AI 生成前计划简报.+当前处方/s);
                assert.deepEqual(await card.locator('button').allTextContents(), ['生成今日计划', '从今天起生成 7 天']);
                assert.equal(await dialog.locator('input[type="date"][data-studio-period]').count(), 2);
                assert.equal(await dialog.locator('input:not([data-studio-period]), select, #psContinuePlanBtn, [data-plan-studio-action="undoBatch"]').count(), 0);
                assert.equal(await period.getByRole('button', { name: '按所选日期生成 AI 草稿' }).isEnabled(), true);
                assert.equal(await snapshot(), before);
                const ref = await context.newPage();
                await ref.goto(origin + '/docs/rehab-today-tide/plan-studio.html?view=brief', { waitUntil: 'domcontentloaded' });
                await ref.locator('#psPlanBriefCard').waitFor();
                const layout = (locator, selector) => locator.evaluate((section, row) => {
                    const computed = getComputedStyle(section);
                    const grid = section.querySelector(row);
                    if (!grid) throw new Error('Missing visual grid');
                    return { radius: computed.borderRadius, padding: computed.paddingLeft,
                        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length };
                }, selector);
                assert.deepEqual(await layout(card, '.v7-plan-studio-brief-grid'), await layout(ref.locator('#psPlanBriefCard'), '.psKvGrid'));
                assert.equal(await period.evaluate((node) => node.nextElementSibling?.id), 'psPlanBriefCard');
                await ref.screenshot({ path: path.join(briefArtifacts, `frozen-period-${w}.png`), animations: 'disabled' });
                await page.bringToFront();
                await page.screenshot({ path: path.join(briefArtifacts, `live-period-${w}.png`), animations: 'disabled' });
                await ref.bringToFront();
                await ref.locator('#psPlanBriefCard').scrollIntoViewIfNeeded();
                await ref.screenshot({ path: path.join(briefArtifacts, `frozen-brief-${w}.png`), animations: 'disabled' });
                await page.bringToFront();
                await card.scrollIntoViewIfNeeded();
                await page.screenshot({ path: path.join(briefArtifacts, `live-brief-${w}.png`), animations: 'disabled' });
                await page.keyboard.press('Escape');
                await dialog.waitFor({ state: 'detached' });
                await waitForSource(page);
                assert.equal(await snapshot(), before);
                assert.equal(await trigger.evaluate((node) => node.ownerDocument.activeElement === node), true);
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

async function seedPlans(page) {
    await page.evaluate(async () => {
        const host = /** @type {any} */ (window);
        const data = host.data;
        const today = data.logicalDateKey();
        const spec = { mode: 'hold', sets: 1, reps: 1, work: 15, actionRest: 0, repRest: 0 };
        const next = new Date(today + 'T12:00:00Z');
        next.setUTCDate(next.getUTCDate() + 1);
        const tomorrow = next.toISOString().slice(0, 10);
        await host.loadAppScript('plan-store');
        data.refreshModules();
        data.db.dailyPlans = [
            { id: 'studio-test-today', date: today, type: 'rehab', title: '今日合成安排', items: [
                { id: 'studio-a', name: '独立动作甲', category: 'main', status: 'todo', spec },
                { id: 'studio-b', name: '独立动作乙', category: 'main', status: 'todo', spec }
            ] },
            { id: 'studio-test-missing', date: today, type: 'rehab', title: '剂量待补合成安排', items: [
                { id: 'studio-missing', name: '缺剂量动作', category: 'main', status: 'todo',
                    invalidSpec: true, spec: { ...spec, work: 0 } }
            ] },
            { id: 'studio-test-future', date: tomorrow, type: 'rehab', title: '将来合成安排', items: [
                { id: 'studio-future', name: '将来动作', category: 'main', status: 'todo', spec }
            ] }
        ];
        data.ensurePlanBootstrap();
        host.__studioTestDates = { today, tomorrow };
    });
}

test('Plan Studio week uses the frozen calendar, four facts and read-only selected-day task rows', { timeout: 60000 }, async () => {
    const { browser } = await launchAuditBrowser(playwright().chromium);
    const artifacts = path.join(root, '.tmp', 'tide-studio-week-parity');
    await mkdir(artifacts, { recursive: true });
    try {
        for (const [w, h] of chromeSizes.slice(0, 2)) {
            const { context, page, errors, outside } = await fixture(browser, w, h, true);
            try {
                const source = page.locator('#todayTideRoot .tide-today-training').getByRole('button', { name: '近期计划' });
                const stored = () => page.evaluate(() => JSON.stringify((/** @type {any} */ (window)).data.db.dailyPlans));
                const before = await stored();
                await source.tap();
                const week = page.locator('dialog#tidePlanStudioHost #psWeekCalendar');
                const day = page.locator('dialog#tidePlanStudioHost #psWeekSelectedDay');
                await week.waitFor();
                assert.match(await week.locator('h2').innerText(), /^\d{4}-W\d{2}$/);
                assert.equal(await week.locator('#psWeekStrip button').count(), 7);
                assert.equal(await week.locator('.v7-plan-studio-week-metrics > div').count(), 4);
                await day.locator('[data-plan-studio-week-state="ready"]').getByText('独立动作甲', { exact: true }).waitFor();
                await day.locator('[data-plan-studio-week-state="pending"]').getByText('缺剂量动作', { exact: true }).waitFor();
                assert.deepEqual(await day.locator('button').allTextContents(), ['查看单日']);
                assert.equal(await stored(), before);
                const ref = await context.newPage();
                await ref.goto(origin + '/docs/rehab-today-tide/plan-studio.html?view=week', { waitUntil: 'domcontentloaded' });
                const frozenCalendar = ref.locator('#psWeekStrip');
                await frozenCalendar.waitFor();
                const metrics = (block, selector) => block.evaluate((strip, query) => {
                    const style = getComputedStyle(strip);
                    const card = strip.closest(query);
                    if (!card) throw new Error('No week card');
                    return { columns: style.gridTemplateColumns.split(' ').length,
                        radius: getComputedStyle(card).borderRadius, padding: getComputedStyle(card).paddingLeft };
                }, selector);
                assert.deepEqual(await metrics(week.locator('#psWeekStrip'), 'section'),
                    await metrics(frozenCalendar, 'section.psCard'));
                const columns = (node) => node.evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
                assert.equal(await columns(week.locator('.v7-plan-studio-week-metrics')),
                    await columns(ref.locator('section.psCard:has(#psWeekStrip) .psKvGrid.cols4')));
                await ref.screenshot({ path: path.join(artifacts, `frozen-${w}.png`), animations: 'disabled' });
                await page.bringToFront();
                await page.screenshot({ path: path.join(artifacts, `live-${w}.png`), animations: 'disabled' });
                await day.getByRole('button', { name: '查看单日' }).tap();
                await page.locator('dialog#tidePlanStudioHost').getByRole('tab', { name: '单日训练', selected: true }).waitFor();
                assert.equal(await stored(), before);
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

test('Plan Studio review compares saved differences and refused suggestions without exposing writes', { timeout: 70000 }, async () => {
    const { browser } = await launchAuditBrowser(playwright().chromium);
    const artifacts = path.join(root, '.tmp', 'tide-studio-review-parity');
    await mkdir(artifacts, { recursive: true });
    try {
        for (const [w, h] of chromeSizes.slice(0, 2)) {
            const { context, page, errors, outside } = await fixture(browser, w, h, true);
            try {
                await page.evaluate(() => {
                    const data = (/** @type {any} */ (window)).data;
                    const day = data.logicalDateKey();
                    const task = (name) => ({ name, date: day });
                    data.createPlanAdjustmentBatch({ id: 'review-fixture-preview', source: 'ai', status: 'previewed',
                        summary: '合成待确认批次', targetDates: [day], rejectedChangeIds: ['declined'],
                        changes: [
                            { id: 'pending', status: 'pending', risk: 'medium', sourceTask: task('原有动作甲'),
                                targetTask: task('调整动作甲'), reason: '合成待确认原因', loadDelta: { sets: -1, reps: 2 } },
                            { id: 'declined', status: 'pending', sourceTask: task('原有动作乙'),
                                targetTask: task('未采用动作乙'), reason: '合成保留原因' }
                        ] }, { save: false });
                    data.createPlanAdjustmentBatch({ id: 'review-fixture-history', source: 'manual', status: 'applied',
                        summary: '合成已保存记录', targetDates: [day], beforePlans: [], afterPlans: [{ date: day }],
                        changes: [{ status: 'applied', type: 'remove', sourceTask: task('已经移出的合成动作') }] }, { save: false });
                });
                const stored = () => page.evaluate(() => {
                    const db = (/** @type {any} */ (window)).data.db;
                    return JSON.stringify([db.dailyPlans, db.planAdjustments]);
                });
                const before = await stored();
                const trigger = page.locator('#todayTideRoot .tide-today-training').getByRole('button', { name: '近期计划' });
                await trigger.tap();
                const dialog = page.locator('dialog#tidePlanStudioHost');
                await dialog.getByRole('tab', { name: '审阅', exact: true }).tap();
                const pending = dialog.locator('#psReviewListCard article');
                const saved = dialog.locator('#psAppliedHistoryCard article');
                await pending.locator('summary').tap();
                const diff = pending.locator('[data-plan-studio-change-state="pending"]');
                await diff.getByText('待确认', { exact: true }).waitFor();
                await diff.getByText('原有动作甲', { exact: true }).waitFor();
                await diff.getByText('调整动作甲', { exact: true }).waitFor();
                await diff.getByText('已记录参数变化：组数 -1 · 次数 +2', { exact: true }).waitFor();
                await pending.locator('[data-plan-studio-change-state="rejected"]').getByText('未采用', { exact: true }).waitFor();
                await saved.locator('summary').tap();
                await saved.getByText('移出本次计划', { exact: true }).waitFor();
                assert.equal(await dialog.locator('[data-plan-studio-action$="Undo"], [data-plan-studio-action="undoBatch"], #psApplyAcceptedBtn, #psBatchAcceptLowRiskBtn').count(), 0);
                assert.equal(await dialog.getByRole('button', { name: '打开今日计划 AI 调整' }).count(), 1);
                assert.equal(await stored(), before);

                const ref = await context.newPage();
                await ref.goto(origin + '/docs/rehab-today-tide/plan-studio.html?view=review', { waitUntil: 'domcontentloaded' });
                const compare = ref.locator('#psReviewListCard .psDiffCompare').first();
                await compare.waitFor();
                const layout = (node) => node.evaluate((grid) => {
                    const style = getComputedStyle(grid);
                    const cell = grid.firstElementChild;
                    if (!cell) throw new Error('Missing diff cell');
                    return { columns: style.gridTemplateColumns.split(' ').length, gap: style.gap,
                        radius: getComputedStyle(cell).borderRadius, padding: getComputedStyle(cell).paddingLeft };
                });
                assert.deepEqual(await layout(diff.locator('.v7-plan-studio-review-compare')), await layout(compare));
                await ref.bringToFront();
                await compare.scrollIntoViewIfNeeded();
                await ref.screenshot({ path: path.join(artifacts, `frozen-${w}.png`), animations: 'disabled' });
                await page.bringToFront();
                await diff.scrollIntoViewIfNeeded();
                await page.screenshot({ path: path.join(artifacts, `live-${w}.png`), animations: 'disabled' });
                await page.keyboard.press('Escape');
                await dialog.waitFor({ state: 'detached' });
                await waitForSource(page);
                assert.equal(await stored(), before);
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

const navFrame = (page) => page.evaluate(() => {
    const host = /** @type {any} */ (window);
    return { stack: host.navStack.stack.map(({ type, id }) => [type, id]), state: history.state?.navIndex,
        page: document.documentElement.dataset.v7ActivePage, hash: location.hash };
});

async function waitForSource(page) {
    await page.waitForFunction(() => history.state?.navIndex === 0 &&
        document.documentElement.dataset.v7ActivePage === 'today' &&
        !(/** @type {any} */ (window)).navStack._suppress);
}

test('Plan Studio production host: one scoped native surface, Escape/Back, clean handoff on phone and tablet', { timeout: 110000 }, async () => {
    const { browser } = await launchAuditBrowser(playwright().chromium);
    try {
        for (const [width, height] of chromeSizes) {
            const { context, page, errors, outside, studioRequests } = await fixture(browser, width, height);
            try {
                const trigger = page.locator('#todayTideRoot .tide-today-training').getByRole('button', { name: '近期计划' });
                const dialog = page.locator('dialog#tidePlanStudioHost');
                const before = await navFrame(page);
                assert.deepEqual(studioRequests.slice(), [], 'The cold Today startup must not fetch any Studio module.');
                await trigger.focus();
                await trigger.press('Enter');
                await dialog.waitFor({ state: 'visible' });
                assert.equal(studioRequests.filter((file) => file.endsWith('/host.js')).length, 1);
                assert.equal(await dialog.count(), 1);
                assert.equal(await page.locator('.md-nav-rail .nav-item').count(), 5);
                assert.equal(await dialog.getByRole('tab').count(), 5);
                assert.equal(await dialog.getByRole('tab', { name: '周计划' }).getAttribute('aria-selected'), 'true');
                assert.equal(await dialog.locator('.v7-plan-studio-week-days button').count(), 7);
                assert.equal(await page.locator('#planWeeklySheet').count(), 0);
                assert.equal(await page.locator('#planTaskDrawer').count(), 0);
                const opened = await navFrame(page);
                assert.deepEqual(opened.stack, [...before.stack, ['drawer', 'tidePlanStudioHost']]);
                assert.equal(opened.hash, before.hash);
                assert.ok(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
                assert.ok(await dialog.evaluate((node) => {
                    const rect = node.getBoundingClientRect();
                    const doc = node.ownerDocument;
                    return rect.x === 0 && rect.y === 0 && Math.abs(rect.width - doc.documentElement.clientWidth) <= 1
                        && Math.abs(rect.height - (doc.defaultView?.innerHeight || 0)) <= 1;
                }), 'Frozen fullscreen geometry comes from the generated stylesheet, with no CSS injection.');
                assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.openPlanWeeklySheet()), true);
                assert.equal(await dialog.count(), 1);
                assert.deepEqual(await navFrame(page), opened);

                await page.keyboard.press('Escape');
                await dialog.waitFor({ state: 'detached' });
                await waitForSource(page);
                assert.deepEqual(await navFrame(page), before);
                assert.equal(await trigger.evaluate((node) => node.ownerDocument.activeElement === node), true);

                await trigger.tap();
                await dialog.waitFor({ state: 'visible' });
                assert.equal(studioRequests.filter((file) => file.endsWith('/host.js')).length, 1, 'Warm open reuses the loaded module.');
                await page.goBack();
                await dialog.waitFor({ state: 'detached' });
                await waitForSource(page);
                assert.deepEqual(await navFrame(page), before);

                await trigger.tap();
                await dialog.getByRole('tab', { name: '目标' }).tap();
                await dialog.getByRole('button', { name: '编辑体型目标与周期' }).tap();
                await dialog.waitFor({ state: 'detached' });
                await page.waitForFunction(() => document.documentElement.dataset.v7ActivePage === 'profile' &&
                    (/** @type {any} */ (window)).data.routineView === 'weightloss');
                assert.deepEqual((await navFrame(page)).stack, [['tab', 'today'], ['tab', 'profile'], ['subtab', 'routine']]);
                await page.goBack();
                await page.waitForFunction(() => document.documentElement.dataset.v7ActivePage === 'profile' &&
                    (/** @type {any} */ (window)).data.routineView === 'home');
                assert.deepEqual((await navFrame(page)).stack, [['tab', 'today'], ['tab', 'profile']]);
                await page.goBack();
                await waitForSource(page);
                assert.deepEqual(await navFrame(page), before);
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
    }
});

test('Plan Studio real entry: brief handoff, unrelated ownership, action gates, and warm routing race', { timeout: 50000 }, async () => {
    const { browser } = await launchAuditBrowser(playwright().chromium);
    try {
        const { context, page, errors, outside } = await fixture(browser, 390, 844, true);
        try {
            const trigger = page.locator('#todayTideRoot .tide-today-training').getByRole('button', { name: '近期计划' });
            const dialog = page.locator('dialog#tidePlanStudioHost');
            const before = await page.evaluate(() => JSON.stringify((/** @type {any} */ (window)).data.db.dailyPlans));

            await trigger.tap();
            await dialog.getByRole('tab', { name: '简报' }).tap();
            await dialog.getByRole('button', { name: '从今天起生成 7 天' }).tap();
            await dialog.waitFor({ state: 'detached' });
            const editor = page.getByRole('dialog').filter({ has: page.locator('#planCreateSheetBody') });
            await editor.waitFor({ state: 'visible' });
            assert.match(await editor.innerText(), /AI\s*7天/);
            assert.equal(await page.locator('#planWeeklySheet').count(), 0);
            assert.deepEqual((await navFrame(page)).stack.map(([type]) => type), ['tab', 'modal']);
            assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.openPlanWeeklySheet()), false);
            assert.equal(await dialog.count(), 0);
            assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).closeTidePlanStudioBeforeRouting()), true);
            assert.ok(await editor.isVisible(), 'Studio preflight does not close an independently owned editor.');
            await editor.getByRole('button', { name: '关闭', exact: true }).last().tap();
            await editor.waitFor({ state: 'detached' });
            await waitForSource(page);

            // Reach the same warm host through the real Today plan picker.
            await page.evaluate(() => (/** @type {any} */ (window)).data.render('today'));
            const pickerTrigger = page.locator('#todayTideRoot .tide-today-switch-plan');
            const picker = page.getByRole('dialog', { name: '切换今日计划' });
            await pickerTrigger.tap();
            await picker.waitFor({ state: 'visible' });
            assert.deepEqual((await navFrame(page)).stack, [['tab', 'today'], ['modal', 'tide-today-plans']]);
            await picker.getByRole('button', { name: '近期计划', exact: true }).tap();
            await dialog.waitFor({ state: 'visible' });
            assert.equal(await picker.count(), 0);
            assert.deepEqual((await navFrame(page)).stack, [['tab', 'today'], ['drawer', 'tidePlanStudioHost']]);
            await page.goBack();
            await dialog.waitFor({ state: 'detached' });
            await waitForSource(page);
            assert.equal(await pickerTrigger.evaluate((node) => node.ownerDocument.activeElement === node), true);

            await trigger.tap();
            await dialog.getByRole('tab', { name: '单日训练' }).tap();
            const currentPlan = dialog.locator('[data-plan-studio-plan="studio-test-today"]');
            assert.equal(await currentPlan.getByRole('button', { name: '更多', exact: true }).first().isDisabled(), true);
            assert.equal(await currentPlan.getByRole('button', { name: '添加动作', exact: true }).isDisabled(), true);
            const edit = dialog.getByRole('button', { name: '补剂量', exact: true });
            assert.equal(await edit.isDisabled(), true);
            await edit.evaluate((node) => node.dispatchEvent(new MouseEvent('click', { bubbles: true })));
            assert.equal(await page.locator('#planEditName').count(), 0, 'Disabled edit cannot delegate a synthetic click.');
            assert.equal(await dialog.isVisible(), true);
            const dateGuard = await page.evaluate(() => (/** @type {any} */ (window)).data.planStudioDateGuard === true);
            assert.equal(await currentPlan.getByRole('button', { name: '开始', exact: true }).first().isDisabled(), !dateGuard);
            assert.equal(await currentPlan.getByRole('button', { name: '连续训练', exact: true }).isDisabled(), !dateGuard);
            await dialog.getByRole('button', { name: '后一天' }).tap();
            assert.equal(await dialog.getByRole('button', { name: '开始', exact: true }).count(), 0);
            assert.equal(await dialog.getByRole('button', { name: '连续训练', exact: true }).count(), 0);
            await dialog.getByRole('button', { name: '返回', exact: true }).tap();
            await waitForSource(page);

            await trigger.tap();
            await dialog.getByRole('tab', { name: '简报' }).tap();
            // A real competing route during history traversal takes precedence
            // over the old dialog action, without clearing arbitrary entries.
            assert.equal(await page.evaluate(async () => {
                const host = /** @type {any} */ (window);
                const button = /** @type {HTMLButtonElement|null} */ (document.querySelector('#tidePlanStudioHost [data-plan-studio-action="generateWeek"]'));
                if (!button) return false;
                button.click();
                return host.appRoute.apply({ page: 'records', healthView: 'overview' });
            }), true);
            await page.waitForFunction(() => document.documentElement.dataset.v7ActivePage === 'records');
            assert.deepEqual((await navFrame(page)).stack, [['tab', 'today'], ['tab', 'records']]);
            assert.equal(await editor.count(), 0, 'superseded Studio must not open a leftover plan editor');
            await page.goBack();
            await waitForSource(page);

            await trigger.tap();
            await dialog.waitFor({ state: 'visible' });
            await page.evaluate(() => {
                const host = /** @type {any} */ (window);
                return host.ui.tab('records', document.querySelector('[data-v7-page="records"]'));
            });
            await dialog.waitFor({ state: 'detached' });
            assert.deepEqual((await navFrame(page)).stack, [['tab', 'today'], ['tab', 'records']]);
            await page.goBack();
            await waitForSource(page);
            assert.equal(await page.evaluate(() => JSON.stringify((/** @type {any} */ (window)).data.db.dailyPlans)), before);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally {
            await context.close();
        }
    } finally {
        await browser.close();
    }
});

test('Plan Studio delayed cold import cannot open over a newer real route', { timeout: 30000 }, async () => {
    const { browser } = await launchAuditBrowser(playwright().chromium);
    let started = () => {};
    let release = () => {};
    const inFlight = new Promise((resolve) => { started = () => resolve(undefined); });
    /** @type {Promise<void>} */
    const released = new Promise((resolve) => { release = () => resolve(undefined); });
    try {
        const { context, page, errors, outside, studioRequests } = await fixture(browser, 390, 844, false, { started, release: released });
        try {
            const trigger = page.locator('#todayTideRoot .tide-today-training').getByRole('button', { name: '近期计划' });
            const dialog = page.locator('dialog#tidePlanStudioHost');
            assert.deepEqual(studioRequests.slice(), []);
            await trigger.tap();
            await inFlight;
            assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data._actionBusy?.openPlanWeeklySheet), true);
            await page.locator('.md-nav-rail [data-v7-page="records"]').tap();
            await page.waitForFunction(() => document.documentElement.dataset.v7ActivePage === 'records');
            const imported = page.waitForResponse((response) => new URL(response.url()).pathname === '/src/features/plan-studio/host.js');
            release();
            await imported;
            await page.waitForFunction(() => !(/** @type {any} */ (window)).data._actionBusy?.openPlanWeeklySheet);
            assert.equal(await dialog.count(), 0);
            assert.deepEqual((await navFrame(page)).stack, [['tab', 'today'], ['tab', 'records']]);
            await page.goBack();
            await waitForSource(page);
            await trigger.tap();
            await dialog.waitFor({ state: 'visible' });
            assert.equal(studioRequests.filter((file) => file.endsWith('/host.js')).length, 1);
            assert.equal(await page.locator('#planWeeklySheet').count(), 0);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally {
            release();
            await context.close();
        }
    } finally {
        await browser.close();
    }
});

test('Plan Studio current-day actions reach the real Workout runtime, never a stale date', { timeout: 55000 }, async () => {
    const { browser } = await launchAuditBrowser(playwright().chromium);
    try {
        for (const [width, height, continuous] of /** @type {[number, number, boolean][]} */ ([[390, 844, false], [1180, 820, true]])) {
            const { context, page, errors, outside } = await fixture(browser, width, height, true);
            try {
                const trigger = page.locator('#todayTideRoot .tide-today-training').getByRole('button', { name: '近期计划' });
                const dialog = page.locator('dialog#tidePlanStudioHost');
                const button = continuous ? dialog.getByRole('button', { name: '连续训练', exact: true })
                    : dialog.getByRole('button', { name: '开始', exact: true }).first();
                await page.evaluate(() => (/** @type {any} */ (window)).data.saveAndBackup());
                await trigger.tap();
                await dialog.getByRole('tab', { name: '单日训练' }).tap();
                assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).data.planStudioDateGuard === true), true,
                    'A cold Studio must only enable Workout once the real final date guard has registered.');
                assert.equal(await button.isEnabled(), true);
                const dates = await page.evaluate(() => {
                    const host = /** @type {any} */ (window);
                    const data = host.data;
                    host.__studioLaunchCalls = [];
                    for (const method of ['handlePlanTaskTap', 'runPlanTask']) {
                        const original = data[method];
                        data[method] = (...args) => {
                            host.__studioLaunchCalls.push([method, ...args]);
                            return original.apply(data, args);
                        };
                    }
                    return host.__studioTestDates;
                });

                if (!continuous) {
                    // The visible date changes just as the real drawer frame closes,
                    // not before the button's first read. No runtime delegation is safe.
                    await page.evaluate(() => {
                        const host = /** @type {any} */ (window);
                        const data = host.data;
                        host.__studioDateKey = data.logicalDateKey;
                        host.addEventListener('popstate', () => {
                            data.logicalDateKey = () => host.__studioTestDates.tomorrow;
                        }, { once: true, capture: true });
                    });
                    await button.tap();
                    await dialog.waitFor({ state: 'detached' });
                    await waitForSource(page);
                    assert.deepEqual(await page.evaluate(() => {
                        const host = /** @type {any} */ (window);
                        const plan = host.data.db.dailyPlans.find((row) => row.id === 'studio-test-today');
                        return { writes: host.__studioLaunchCalls, active: Boolean(host.data.activeRun),
                            date: host.data.logicalDateKey(), statuses: plan.items.map((task) => task.status) };
                    }), { writes: [], active: false, date: dates.tomorrow, statuses: ['todo', 'todo'] });
                    await page.evaluate(() => {
                        const host = /** @type {any} */ (window);
                        host.data.logicalDateKey = host.__studioDateKey;
                    });
                    await trigger.tap();
                    await dialog.getByRole('tab', { name: '单日训练' }).tap();
                }

                await button.tap();
                await dialog.waitFor({ state: 'detached' });
                await page.waitForFunction(() => {
                    const host = /** @type {any} */ (window);
                    return host.data.activeRun?.planId === 'studio-test-today' && host.trainingRuntime?.hasActiveSession?.();
                });
                await page.locator('#workout .tw-live:not([hidden])').waitFor({ state: 'visible' });
                await page.waitForFunction(() => [15, 14].includes(Number(document.getElementById('mainTime')?.textContent)));
                const launched = await page.evaluate(() => {
                    const host = /** @type {any} */ (window);
                    const run = host.data.activeRun;
                    const plan = host.data.db.dailyPlans.find((row) => row.id === run.planId);
                    const session = host.trainingRuntime.getSession();
                    return { args: host.__studioLaunchCalls, context: [run.planId, run.taskId, run.taskIds || null],
                        taskIds: host.workout._workoutActionsSnapshot.map((step) => step.taskId),
                        names: session.draftSnapshot.items.map((item) => item.name),
                        seconds: session.phases.filter((phase) => phase.kind === 'work').map((phase) => phase.durationSec),
                        statuses: plan.items.map((task) => task.status),
                        active: host.trainingRuntime.hasActiveSession() };
                });
                const expected = { expectedPlanDate: dates.today };
                assert.deepEqual(launched.args, continuous
                    ? [['runPlanTask', 'studio-test-today', 'studio-a', { continuous: true, ...expected }]]
                    : [['handlePlanTaskTap', 'studio-test-today', 'studio-a', expected],
                        ['runPlanTask', 'studio-test-today', 'studio-a', expected]]);
                assert.deepEqual(launched.context, ['studio-test-today', 'studio-a', continuous ? ['studio-a', 'studio-b'] : null]);
                assert.deepEqual(launched.taskIds, continuous ? ['studio-a', 'studio-b'] : ['studio-a']);
                assert.deepEqual(launched.names, continuous ? ['计划·独立动作甲', '计划·独立动作乙'] : ['计划·独立动作甲']);
                assert.deepEqual(launched.seconds, continuous ? [15, 15] : [15]);
                assert.deepEqual(launched.statuses, continuous ? ['in-progress', 'in-progress'] : ['in-progress', 'todo']);
                assert.equal(launched.active, true);
                assert.deepEqual((await navFrame(page)).stack, [['tab', 'today'], ['tab', 'workout']]);
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
    }
});

test('Studio custom date scope reaches provider and exact review without silent date shifts or incomplete writes', { timeout: 90000 }, async () => {
    const { browser } = await launchAuditBrowser(playwright().chromium);
    const evidence = path.join(root, '.tmp', 'tide-studio-custom-range');
    await mkdir(evidence, { recursive: true });
    try {
        const { context, page, errors, outside } = await fixture(browser, 390, 844);
        try {
            const trigger = page.locator('#todayTideRoot .tide-today-training').getByRole('button', { name: '近期计划' });
            const studio = page.locator('dialog#tidePlanStudioHost');
            const dataState = () => page.evaluate(() => JSON.stringify([window.data.db.dailyPlans, window.data.db.planAdjustments]));
            const dates = await page.evaluate(async () => {
                const shiftPlanDate = (/** @type {string} */ date, /** @type {number} */ offset) => new Date(Date.parse(date + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
                const today = window.data.logicalDateKey();
                return [-1, 3, 4, 5, 10].map(i => shiftPlanDate(today, i));
            });
            const before = await dataState();
            const open = async () => {
                await trigger.click();
                await studio.getByRole('tab', { name: '简报', exact: true }).click();
            };
            await open();
            const start = studio.locator('[data-studio-period=start]');
            const end = studio.locator('[data-studio-period=end]');
            const create = studio.getByRole('button', { name: '按所选日期生成 AI 草稿' });
            await start.fill(dates[0]);
            assert.equal(await create.isDisabled(), true);
            await start.fill(dates[1]);
            await end.fill(dates[4]);
            assert.equal(await create.isDisabled(), true);
            await end.fill(dates[3]);
            assert.equal(await create.isEnabled(), true);
            assert.match(await studio.locator('#psPeriodConfigCard').innerText(), /共 3 天/);
            await page.screenshot({ path: path.join(evidence, 'studio-range-390.png') });
            await create.click();
            const ai = page.locator('#planAiSheet:not(.hidden)');
            await ai.waitFor();
            await page.waitForFunction(() => window.data._aiPickerRuntimeGate?.state === 'ready' && typeof window.ai?.call === 'function');
            assert.match(await ai.locator('#planAiRangeHint').textContent(), new RegExp(dates[1] + ' 至 ' + dates[3]));
            assert.equal(await ai.locator('[data-plan-ai-mode]').count(), 0);
            assert.equal(await ai.getByRole('button', { name: '切换创建方式' }).count(), 0);
            await page.evaluate(() => { window.data.handlePlanAiQuickPrompt('+ 新建训练计划'); window.data.openPlanAiDirectPreview(); });
            assert.equal(await page.locator('[data-plan-create-ai]').count(), 0);
            assert.equal(await page.locator('[data-plan-ai-confirm-save]').count(), 0);
            assert.equal(await ai.locator('#planAiDirectPreviewBtn').isHidden(), true);
            await page.evaluate((keys) => {
                (/** @type {any} */ (window)).__scopeProbe = { sent: [], valid: false };
                window.ai.runStream = async (task, messages) => {
                    const p = (/** @type {any} */ (window)).__scopeProbe;
                    p.sent.push({ task, prompt: messages[1].content });
                    const selected = p.valid ? keys : keys.slice(0, 1);
                    return { text: JSON.stringify({ plans: selected.map(date => ({
                        date, type: 'rehab', title: '合成范围训练', items: [{ name: '合成验证动作', category: 'main',
                            spec: { mode: 'hold', sets: 1, reps: 1, work: 12, repRest: 0, actionRest: 0 } }]
                    })) }), meta: { provider: 'openai', modelId: 'fixture', finishReason: 'stop' } };
                };
            }, dates.slice(1, 4));
            await page.screenshot({ path: path.join(evidence, 'ai-range-390.png') });
            await ai.locator('#planAiSubmitBtn').click();
            await page.waitForFunction(() => (/** @type {any} */ (window)).__scopeProbe.sent.length === 2 && document.querySelector('#planAiStatus')?.getAttribute('data-state') === 'error');
            assert.equal(await page.locator('[data-plan-ai-confirm-save]').count(), 0);
            assert.equal(await dataState(), before);
            assert.match(await ai.locator('#planAiStatusErrors').innerText(), new RegExp(dates[2]));
            const sent = await page.evaluate(() => (/** @type {any} */ (window)).__scopeProbe.sent);
            for (const req of sent) {
                assert.equal(req.task, 'plan.week');
                assert.ok(req.prompt.includes(JSON.stringify(dates.slice(1, 4))), 'exact selected dates included in prompt');
            }
            await page.evaluate(() => { (/** @type {any} */ (window)).__scopeProbe.valid = true; });
            await ai.locator('#planAiSubmitBtn').click();
            const preview = page.locator('.md-modal:has([data-plan-ai-confirm-save])');
            await preview.waitFor();
            assert.deepEqual(await preview.locator('[data-preview-date]').evaluateAll(nodes => nodes.map(n => n.value)), dates.slice(1, 4));
            assert.equal(await preview.locator('[data-preview-date][readonly]').count(), 3);
            assert.equal(await dataState(), before);
            const confirmAll = preview.locator('[data-plan-ai-confirm-all]');
            if (await confirmAll.count()) await confirmAll.check();
            await preview.locator('[data-preview-date]').first().evaluate((n, value) => { n.value = value; }, dates[4]);
            await preview.locator('[data-plan-ai-confirm-save]').click();
            await preview.locator('[data-plan-ai-preview-error]').waitFor({ state: 'visible' });
            assert.equal(await dataState(), before, 'tampered date cannot save outside frozen scope');
            await preview.locator('[data-preview-date]').first().evaluate((n, value) => { n.value = value; }, dates[1]);
            await preview.locator('[data-plan-ai-confirm-save]').click();
            await preview.waitFor({ state: 'hidden' });
            assert.deepEqual(await page.evaluate(keys => window.data.db.dailyPlans.filter(p => !p.deleted && keys.includes(p.date) && p.type === 'rehab').map(p => p.date).sort(), dates.slice(1, 4)), dates.slice(1, 4));
            assert.equal(await page.evaluate(() => window.data.db.planAdjustments.filter(p => p.status === 'applied').length), 1);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally { await context.close(); }
    } finally { await browser.close(); }
});

test('custom single future date can cancel and ordinary today/7-day routes do not inherit its scope', { timeout: 50000 }, async () => {
    const { browser } = await launchAuditBrowser(playwright().chromium);
    try {
        const { context, page, errors, outside } = await fixture(browser, 820, 1180);
        try {
            const trigger = page.locator('#todayTideRoot .tide-today-training').getByRole('button', { name: '近期计划' });
            const studio = page.locator('dialog#tidePlanStudioHost');
            const [today, later] = await page.evaluate(async () => {
                const shiftPlanDate = (/** @type {string} */ date, /** @type {number} */ offset) => new Date(Date.parse(date + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
                const today = window.data.logicalDateKey();
                return [today, shiftPlanDate(today, 9)];
            });
            const before = await page.evaluate(() => JSON.stringify(window.data.db.dailyPlans));
            await trigger.click();
            await studio.getByRole('tab', { name: '简报', exact: true }).click();
            await studio.locator('[data-studio-period=start]').fill(later);
            await studio.locator('[data-studio-period=end]').fill(later);
            await studio.getByRole('button', { name: '按所选日期生成 AI 草稿' }).click();
            const ai = page.locator('#planAiSheet:not(.hidden)');
            await ai.waitFor();
            await page.waitForFunction(() => window.data._aiPickerRuntimeGate?.state === 'ready' && typeof window.ai?.call === 'function');
            assert.match(await ai.locator('#planAiRangeHint').textContent(), new RegExp(later + '.*1 天'));
            await page.evaluate(() => {
                (/** @type {any} */ (window)).__cancelRangeProbe = {};
                window.ai.runStream = (task, messages, max, chunk, { signal }) => new Promise(resolve => {
                    Object.assign((/** @type {any} */ (window)).__cancelRangeProbe, { task, text: messages[1].content, signal, resolve });
                });
            });
            await ai.locator('#planAiSubmitBtn').click();
            await page.waitForFunction(() => !!(/** @type {any} */ (window)).__cancelRangeProbe.resolve);
            assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).__cancelRangeProbe.task), 'plan.today');
            assert.ok((await page.evaluate(() => (/** @type {any} */ (window)).__cancelRangeProbe.text)).includes(JSON.stringify([later])));
            await ai.getByRole('button', { name: '取消', exact: true }).click();
            await ai.waitFor({ state: 'hidden' });
            assert.equal(await page.evaluate(() => window.data._planAiCustomDates), null);
            await page.evaluate(date => {
                const p = (/** @type {any} */ (window)).__cancelRangeProbe;
                if (!p.signal.aborted) throw Error('cancel did not abort generation');
                p.resolve({ text: JSON.stringify({ plans: [{ date, type:'rehab', items:[] }] }), meta: { finishReason: 'stop' } });
            }, later);
            assert.equal(await page.locator('[data-plan-ai-confirm-save]').count(), 0);
            assert.equal(await page.evaluate(() => JSON.stringify(window.data.db.dailyPlans)), before);
            await trigger.click();
            await studio.getByRole('tab', { name: '简报', exact: true }).click();
            await studio.getByRole('button', { name: '生成今日计划', exact: true }).click();
            await page.getByRole('button', { name: 'AI 今日', exact: true }).click();
            await ai.waitFor();
            assert.match(await ai.locator('#planAiRangeHint').textContent(), new RegExp(today + '.*1 天'));
            await ai.locator('[data-plan-ai-mode="week"]').click();
            assert.match(await ai.locator('#planAiRangeHint').textContent(), new RegExp(today + '.*7 天'));
            assert.equal(await page.evaluate(() => window.data._planAiCustomDates), null);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally { await context.close(); }
    } finally { await browser.close(); }
});
