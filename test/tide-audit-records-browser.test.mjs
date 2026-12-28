// @ts-nocheck
/* global data */
import assert from 'node:assert/strict';
import { mkdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(new URL('../package.json', import.meta.url));
const origin = 'http://127.0.0.1:18214';
const evidence = path.join(root, '.tmp', 'tide-audit-records');
const contentTypes = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'
};
const boundaryTime = new Date('2026-12-31T16:30:00Z');

async function browser() {
    await mkdir(evidence, { recursive: true });
    return (await launchAuditBrowser(require('playwright').chromium, {
        args: ['--disable-background-networking', '--disable-component-update', '--disable-sync']
    })).browser;
}

async function isolate(browser, viewport) {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
        timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
    const blocked = [];
    const requested = new Set();
    await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin || request.method() !== 'GET') {
            blocked.push(request.method() + ' ' + url.origin);
            return route.abort('blockedbyclient');
        }
        requested.add(url.pathname);
        const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
        if (!file.startsWith(root + path.sep)) return route.abort('blockedbyclient');
        try {
            if (!(await stat(file)).isFile()) throw Error('static file missing');
            return route.fulfill({ path: file, contentType: contentTypes[path.extname(file)] || 'application/octet-stream' });
        } catch { return route.fulfill({ status: 404, body: 'Missing' }); }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    await page.clock.setFixedTime(boundaryTime);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT/.test(message.text())) errors.push(message.text());
    });
    return { context, page, errors, blocked, requested };
}

async function open(page, route) {
    await page.goto(origin + '/index.html#' + route, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.data?._readyState === 'ready');
    if (route.startsWith('/records')) await page.locator('#records[data-tide-records-ready="true"]').waitFor();
}

async function recordsTab(page, key) {
    await page.locator('#tr-tab-' + key).tap();
    await page.locator('#tr-tab-' + key + '[aria-selected="true"]').waitFor();
}

async function seedBoundary(page) {
    await page.evaluate(() => {
        const data = window.data;
        const run = (id, dayKey, date, duration, actualSets = [], ctx = {}) => ({
            id, dayKey, date, duration, sessionId: id, type: 'strength', plan: true, planType: 'rehab',
            actions: [{ name: '合成侧卧动作', sets: 2, reps: 8, side: 'left',
                sourceRef: { kind: 'prescription', sourceRevision: 'R8' } }],
            actualSets, ...ctx, updatedAt: 1
        });
        data.db.history = [
            run('tide-boundary-one', '2026-12-31', '2026-12-31T15:55:00Z', 600),
            run('tide-boundary-two', '2027-01-01', '2026-12-31T16:05:00Z', 1200,
                [{ action: '合成侧卧动作', reps: 8, weightKg: 0, rpe: 7, rir: 0, note: '单组实录' }],
                { __planCtx: { taskIds: ['rehab-one', 'strength-one'] }, manualStop: true, discomfort: { painScore: 0 } })
        ];
        data.db.health.weights = [{ id: 'tide-boundary-weight', date: '2026-12-30', weight: 71.5, updatedAt: 2 },
            { id: 'tide-boundary-weight-2', date: '2026-12-31', weight: 71.5, updatedAt: 3 }];
        data.db.health.foodLogs = [{ id: 'tide-boundary-food', date: '2026-12-29', meal: 'lunch', name: '合成零热量记录',
            grams: 100, cal: 0, pro: 0, carb: 0, fat: 0, updatedAt: 4 }];
        data.db.health.exerciseLogs = [];
        data.db.health.reports = [];
        data.renderRecordsPage();
    });
}

const sheetOf = page => page.getByRole('region', { name: '阶段报告' });
const versionCount = sheet => sheet.locator('.tr-report-versions span').filter({ hasText: /^\d+\/\d+$/ });
const metric = (sheet, name) => sheet.locator('.tr-report-ledger > div').filter({ hasText: name }).locator('dd');
const saveOffline = sheet => sheet.getByRole('button', { name: '生成离线复盘', exact: true }).tap();

test('Records report: ISO week, separate calendar months, exact archive and version controls, missing is not zero', { timeout: 55000 }, async () => {
    const chromium = await browser();
    let isolated;
    try {
        isolated = await isolate(chromium, { width: 390, height: 844 });
        const { page } = isolated;
        await open(page, '/records');
        assert.equal(isolated.requested.has('/src/features/records/subviews.js'), false);
        await seedBoundary(page);
        const trigger = page.locator('#recordsTideRoot .tr-header [data-rc-action=report]');
        await trigger.tap();
        const sheet = sheetOf(page);
        await sheet.waitFor();
        assert.equal(await page.locator('#weightReportSheet:visible').count(), 0, 'Reports use the Records paper, not old overlay');
        await page.evaluate(() => data.closeDietModal());
        assert.equal(await sheet.isVisible(), true);
        assert.equal(await sheet.evaluate(node => node.contains(document.activeElement)), true);
        const anchor = sheet.locator('#tideReportPeriodInput');
        assert.equal(await anchor.inputValue(), '2026-W53');
        await saveOffline(sheet);
        await sheet.locator('.tr-report-current').waitFor();
        assert.equal(await metric(sheet, '训练时长').textContent(), '30 分');
        assert.match(await sheet.locator('.tr-report-block').first().innerText(), /训练 2 次/);
        await sheet.getByRole('button', { name: '月报', exact: true }).tap();
        await anchor.fill('2026-12');
        await sheet.getByRole('button', { name: '查看', exact: true }).tap();
        await saveOffline(sheet);
        await sheet.locator('.tr-report-current').waitFor();
        assert.equal(await metric(sheet, '训练时长').textContent(), '10 分');
        assert.equal(await metric(sheet, '体重变化').textContent(), '0.00 kg');
        assert.equal(await metric(sheet, '日均摄入').textContent(), '0 kcal');
        await saveOffline(sheet);
        await versionCount(sheet).filter({ hasText: '2/2' }).waitFor();
        const snapshot = await page.evaluate(() => data.db.health.reports.find(row => row.kind === 'monthly' && row.periodStart === '2026-12-01').versions[0].metrics);
        await anchor.fill('2027-01');
        await sheet.getByRole('button', { name: '查看', exact: true }).tap();
        await saveOffline(sheet);
        await sheet.locator('.tr-report-current').waitFor();
        assert.equal(await metric(sheet, '训练时长').textContent(), '20 分');
        assert.equal(await metric(sheet, '体重变化').textContent(), '未记录');
        assert.equal(await metric(sheet, '日均摄入').textContent(), '未记录');
        assert.doesNotMatch(await sheet.locator('.tr-report-current').innerText(), /日均摄入 0 kcal/);
        await sheet.locator('.tr-report-archive button').filter({ hasText: '2026-12-01' }).tap();
        assert.equal(await anchor.inputValue(), '2026-12');
        assert.match(await sheet.locator('.tr-report-period-top').innerText(), /2026-12-01 至 2026-12-31/);
        await sheet.getByRole('button', { name: '上一个版本' }).tap();
        assert.equal(await versionCount(sheet).textContent(), '1/2');
        await sheet.getByRole('button', { name: '删除当前版本' }).tap();
        assert.equal(await versionCount(sheet).textContent(), '1/1');
        assert.equal(await anchor.inputValue(), '2026-12');
        // Editing source records does not mutate any stored snapshot.
        await page.evaluate(() => { data.db.health.foodLogs[0].cal = 400; data.save(); });
        assert.equal((await page.evaluate(() => data.db.health.reports.find(row =>
            row.kind === 'monthly' && row.periodStart === '2026-12-01').versions[0].metrics)).diet.avgKcal, snapshot.diet.avgKcal);
        await page.screenshot({ path: path.join(evidence, 'report-archive-390x844.png') });
        await page.keyboard.press('Escape');
        await sheet.waitFor({ state: 'hidden' });
        assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
        assert.deepEqual(isolated.errors, []);
        assert.deepEqual(isolated.blocked, []);
    } finally {
        await isolated?.context.close();
        await chromium.close();
    }
});

async function formlabel(page, name, control) {
    const form = page.getByRole('dialog', { name });
    await form.waitFor();
    assert.equal(await form.evaluate(node => node.contains(document.activeElement)), true);
    assert.equal(await form.getByLabel(control, { exact: true }).count(), 1, name + ' has a matched field label');
    return form;
}

async function tapFab(page, option) {
    const fab = page.locator('#quickRecordFab');
    await fab.tap();
    await page.locator('#quickRecordSheet:not(.hidden)').waitFor();
    await page.waitForTimeout(180); // Original controller guards entry during its opening transition.
    await page.locator('#quickRecordSheet [data-q="' + option + '"]').tap();
    await page.locator('#quickRecordSheet').waitFor({ state: 'hidden' });
    return fab;
}

async function assertTrigger(locator) {
    // Saving may re-render the hero. Resolve the strict locator for each frame
    // rather than comparing focus to a node detached after the first evaluate.
    for (let i = 0; i < 12; i++) {
        if (await locator.evaluate(node => document.activeElement === node)) return;
        await locator.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    }
    await locator.evaluate(node => {
        if (document.activeElement !== node) {
            const active = document.activeElement;
            throw new Error('Focus return expected ' + (node.id || node.dataset.rcAction || node.dataset.rcDetail) +
                ', found ' + (active?.id || active?.dataset.rcAction || active?.tagName) + ' at ' + location.hash +
                ' top=' + window.navStack?.top?.()?.id + ' targetHost=' + node.closest('[inert],[aria-hidden=true]')?.id);
        }
    });
}

const geometry = page => page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) -
    document.documentElement.clientWidth);
const date = page => page.locator('#tideRecordsDate');
const calendarDay = (page, key) => page.locator('[data-rc-calendar-day="' + key + '"]');

test('Records touch audit: live forms, calendar drill-back, read-only history and safe delete on phones and tablets', { timeout: 125000 }, async () => {
    const chromium = await browser();
    const sizes = [[390, 844], [531, 945], [820, 1180], [1180, 820]];
    try {
        for (const [width, height] of sizes) {
            const iso = await isolate(chromium, { width, height });
            const { page } = iso;
            try {
                await open(page, width === 390 ? '/today' : '/records/calendar');
                if (width === 390) {
                    const fab = await tapFab(page, 'cardio');
                    const exercise = await formlabel(page, '补录运动 / 力量训练', '实际时长 (分钟)');
                    await exercise.getByLabel('实际时长 (分钟)', { exact: true }).fill('12');
                    await exercise.getByLabel('备注', { exact: true }).fill('合成运动');
                    await exercise.getByRole('button', { name: '保存补录记录' }).tap();
                    await page.waitForFunction(() => data.db.health.exerciseLogs.some(row => row.note === '合成运动' && row.minutes === 12));
                    await exercise.waitFor({ state: 'hidden' });
                    await assertTrigger(fab);
                    await page.locator('.nav-item[data-v7-page="records"]').tap();
                    await page.locator('#tr-tab-overview[aria-selected="true"]').waitFor();
                }
                await seedBoundary(page);
                await recordsTab(page, 'calendar');
                await date(page).fill('2026-12-29');
                await page.locator('[data-rc-calendar-day="2026-12-29"][aria-pressed="true"]').waitFor();
                assert.equal(await page.locator('.tr-calendar-days').evaluate(node => getComputedStyle(node).display), 'grid');
                assert.equal(iso.requested.has('/src/features/records/subviews.js'), true);
                assert.match(await calendarDay(page, '2026-12-29').getAttribute('aria-label'), /饮食/);
                assert.match(await calendarDay(page, '2026-12-30').getAttribute('aria-label'), /体重/);
                assert.equal(await calendarDay(page, '2026-12-29').getAttribute('tabindex'), '0');
                assert.equal(await page.locator('#records .tr-day-archive').getByText('合成零热量记录', { exact: true }).count(), 1);
                assert.equal(await page.locator('#records #healthSwipeDeck, #records .calendar-day[onclick]').count(), 0);
                const month = page.getByRole('textbox', { name: '选择记录月份' }).or(page.locator('[data-rc-month-input]')).first();
                if (width === 390) {
                    await calendarDay(page, '2026-12-29').focus();
                    await page.keyboard.press('ArrowRight');
                    await calendarDay(page, '2026-12-30').filter({ visible: true }).waitFor();
                    await page.waitForFunction(() => document.activeElement?.dataset.rcCalendarDay === '2026-12-30');
                    await calendarDay(page, '2026-12-29').tap();
                }
                await page.getByRole('button', { name: '查看饮食', exact: true }).tap();
                await page.locator('#tr-tab-diet[aria-selected="true"]').waitFor();
                assert.match(new URL(page.url()).hash, /^#\/records\/diet$/);
                assert.equal(await date(page).inputValue(), '2026-12-29');
                await page.evaluate(() => history.back());
                await page.locator('#tr-tab-calendar[aria-selected="true"]').waitFor();
                assert.equal(await month.inputValue(), '2026-12');
                assert.equal(await date(page).inputValue(), '2026-12-29');
                assert.equal(await calendarDay(page, '2026-12-29').getAttribute('aria-pressed'), 'true');

                await month.fill('2027-01');
                await calendarDay(page, '2027-01-01').tap();
                assert.match(await calendarDay(page, '2027-01-01').getAttribute('aria-label'), /训练与运动.*康复反馈/);
                await page.getByRole('button', { name: '查看训练与运动', exact: true }).tap();
                await page.locator('#tr-tab-training[aria-selected="true"]').waitFor();
                const details = page.getByRole('button', { name: '查看训练详情' }).first();
                await details.tap();
                const dialog = page.getByRole('dialog', { name: '训练详情' });
                await dialog.waitFor();
                const info = await dialog.innerText();
                assert.match(info, /历史处方 R8/);
                assert.match(info, /0 kg.*8 次.*RPE 7.*RIR 0/);
                assert.match(info, /提前结束/);
                assert.equal(await dialog.locator('input').count(), 0);
                assert.ok(await geometry(page) <= 1);
                if (width === 390 || width === 531) await page.screenshot({ path: path.join(evidence, 'history-detail-' + width + 'x' + height + '.png') });
                await page.evaluate(() => history.back());
                await dialog.waitFor({ state: 'hidden' });
                await assertTrigger(details);
                await page.evaluate(() => history.back());
                await page.locator('#tr-tab-calendar[aria-selected="true"]').waitFor();
                assert.equal(await date(page).inputValue(), '2027-01-01');
                assert.equal(await month.inputValue(), '2027-01');

                if (width === 390) {
                    await page.getByRole('button', { name: '查看训练与运动', exact: true }).tap();
                    await page.locator('#tr-tab-training[aria-selected="true"]').waitFor();
                    const del = page.getByRole('button', { name: '删除训练记录' }).first();
                    await del.tap();
                    let confirm = page.getByRole('dialog', { name: '删除这条记录？' });
                    await confirm.getByRole('button', { name: '取消' }).tap();
                    await confirm.waitFor({ state: 'hidden' });
                    assert.equal(await page.evaluate(() => data.db.history.some(row => row.id === 'tide-boundary-two' && !row.deleted)), true);
                    await del.tap();
                    await confirm.getByRole('button', { name: '确认删除' }).tap();
                    await page.waitForFunction(() => data.db.history.some(row => row.id === 'tide-boundary-two' && row.deleted));
                    await page.getByRole('button', { name: '撤销', exact: true }).tap();
                    await page.waitForFunction(() => data.db.history.some(row => row.id === 'tide-boundary-two' && !row.deleted));
                    await page.locator('[data-rc-training-lens="insights"]').tap();
                    await page.getByRole('heading', { name: /训练量热力图/ }).waitFor();
                    assert.equal(await page.locator('.tr-volume-map button').count(), 26 * 7);
                    await page.locator('[data-rc-training-lens="history"]').tap();
                    await page.locator('[data-rc-detail="tide-boundary-two"]').waitFor();
                }

                await recordsTab(page, 'weight');
                const weight = page.locator('#recordsTideRoot .tr-hero [data-rc-action="add-weight"]');
                await weight.tap();
                const form = await formlabel(page, '记录体重', '体重 kg');
                // Weight is independent of the previously selected calendar day.
                // 00:30 CST is still the preceding logical day (04:00 cutoff).
                assert.equal(await form.getByLabel('日期', { exact: true }).inputValue(), '2026-12-31');
                assert.equal(await form.getByLabel('体重 kg', { exact: true }).getAttribute('inputmode'), 'decimal');
                if (width === 390) {
                    const alerts = [];
                    page.once('dialog', popup => { alerts.push(popup.message()); void popup.accept(); });
                    await form.getByRole('button', { name: '保存记录' }).tap();
                    assert.match(alerts.join(' '), /请输入有效体重/);
                    assert.equal(await form.isVisible(), true);
                }
                await form.getByLabel('日期', { exact: true }).fill('2027-01-01');
                assert.equal(await form.getByLabel('日期', { exact: true }).inputValue(), '2027-01-01');
                await form.getByLabel('体重 kg', { exact: true }).fill('70.9');
                await form.getByLabel('备注', { exact: true }).fill('触屏补录历史日');
                await form.getByRole('button', { name: '保存记录' }).tap();
                await form.waitFor({ state: 'hidden' });
                await page.waitForFunction(() => data.db.health.weights.some(row => row.date === '2027-01-01' && row.weight === 70.9));
                await page.evaluate(() => data._pendingPersistPromise);

                if (width < 600) {
                    await recordsTab(page, 'diet');
                    await date(page).fill('2026-12-31');
                    const quick = page.locator('#recordsTideRoot .tr-hero [data-rc-action="add-diet"]');
                    await quick.tap();
                    const diet = await formlabel(page, '记录饮食', '描述饮食（可选）');
                    const text = diet.getByLabel('描述饮食（可选）', { exact: true });
                    if (await text.isVisible()) {
                        await text.fill('合成饮食未配置AI');
                        await diet.getByRole('button', { name: '识别', exact: true }).tap();
                        assert.equal(await text.inputValue(), '合成饮食未配置AI');
                        assert.equal(await page.evaluate(() => data.db.health.foodLogs.length), 1);
                    }
                    await diet.locator('[data-mode="manual"]').tap();
                    await diet.getByLabel('食物', { exact: true }).fill('合成正餐');
                    await diet.getByLabel('克数', { exact: true }).fill('100');
                    await diet.getByLabel('热量单位', { exact: true }).selectOption('kcal');
                    await diet.locator('#foodCal').fill('180');
                    await diet.getByRole('button', { name: '保存记录' }).tap();
                    await page.waitForFunction(() => data.db.health.foodLogs.some(row => row.name === '合成正餐' && row.cal === 180 && row.date === '2026-12-31'));
                    await page.keyboard.press('Escape');
                    await diet.waitFor({ state: 'hidden' });
                    await assertTrigger(quick);
                    await quick.tap();
                    await diet.waitFor();
                    await page.evaluate(() => history.back());
                    await diet.waitFor({ state: 'hidden' });
                    await assertTrigger(quick);
                    const entry = page.locator('.tr-main .tr-portion').filter({ hasText: '合成正餐' });
                    await entry.getByRole('button', { name: '编辑' }).tap();
                    await page.locator('.diet-log-editor input[oninput*="grams"]').fill('120');
                    await page.locator('.diet-log-editor button[onclick^="data.saveEditFoodLog"]').tap();
                    await page.waitForFunction(() => data.db.health.foodLogs.some(row => row.name === '合成正餐' && row.cal === 216));
                    await entry.getByRole('button', { name: '删除' }).tap();
                    await page.waitForFunction(() => data.db.health.foodLogs.some(row => row.name === '合成正餐' && row.deleted));
                    await page.getByRole('button', { name: '撤销', exact: true }).tap();
                    await page.waitForFunction(() => data.db.health.foodLogs.some(row => row.name === '合成正餐' && !row.deleted));
                }
                assert.equal(await page.locator('#quickRecordFab').count(), 1);
                if (new URL(page.url()).hash !== '#/records/weight') await recordsTab(page, 'weight');
                await page.evaluate(() => data._pendingPersistPromise);
                await page.reload({ waitUntil: 'domcontentloaded' });
                await page.locator('#tr-tab-weight[aria-selected="true"]').waitFor();
                assert.equal(await date(page).isVisible(), false, 'weight has an independent ledger period');
                const allWeightRecords = page.locator('[data-rc-weight-record-range="all"]');
                await allWeightRecords.tap();
                await page.locator('[data-rc-weight-record-range="all"][aria-pressed="true"]').waitFor();
                const savedWeight = page.locator('.tr-weight-entry').filter({ hasText: '2027-01-01 · 触屏补录历史日' });
                await savedWeight.getByText('70.90 kg', { exact: true }).waitFor();
                assert.equal(await savedWeight.count(), 1);
                await recordsTab(page, 'calendar');
                await date(page).fill('2027-01-01');
                await calendarDay(page, '2027-01-01').waitFor();
                assert.ok(await geometry(page) <= 1, 'no overflow on ' + width);
                await page.screenshot({ path: path.join(evidence, 'calendar-' + width + 'x' + height + '.png') });
                assert.deepEqual(iso.errors, []);
                assert.deepEqual(iso.blocked, []);
            } finally { await iso.context.close(); }
        }
    } finally { await chromium.close(); }
});

test('Records calendar historical month uses the same read-only details and confirmation as the main training view', { timeout: 40000 }, async () => {
    const chromium = await browser();
    let isolated;
    try {
        isolated = await isolate(chromium, { width: 390, height: 844 });
        const { page } = isolated;
        await open(page, '/records/calendar');
        await seedBoundary(page);
        const january = page.locator('.tr-side .tr-day-archive');
        await page.locator('[data-rc-month-input]').fill('2027-01');
        await page.locator('[data-rc-calendar-day="2027-01-01"]').tap();
        await january.getByText('2027-01-01', { exact: true }).waitFor();
        const details = january.getByRole('button', { name: '查看训练详情' });
        await details.tap();
        const info = page.getByRole('dialog', { name: '训练详情' });
        await info.getByText(/历史处方 R8/).waitFor();
        await page.evaluate(() => history.back());
        await info.waitFor({ state: 'hidden' });
        await assertTrigger(details);
        assert.equal(new URL(page.url()).hash, '#/records/calendar');
        const before = await page.evaluate(() => JSON.stringify(data.db.history));
        const remove = january.getByRole('button', { name: '删除训练记录' });
        await remove.tap();
        const confirm = page.getByRole('dialog', { name: '删除这条记录？' });
        await confirm.getByRole('button', { name: '取消', exact: true }).tap();
        await confirm.waitFor({ state: 'hidden' });
        await assertTrigger(remove);
        assert.equal(await page.evaluate(() => JSON.stringify(data.db.history)), before);
        assert.equal(await january.locator('[onclick^="data.deleteHistory"]').count(), 0);
        assert.deepEqual(isolated.errors, []);
        assert.deepEqual(isolated.blocked, []);
    } finally {
        await isolated?.context.close();
        await chromium.close();
    }
});
