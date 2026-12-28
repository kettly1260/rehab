// @ts-nocheck
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:39562';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const picker = '#todayTideRoot .tide-today-training';
const studio = '#tidePlanStudioHost[open]';
const sheet = '#planAiSheet:not(.hidden)';
const saveButton = '[data-plan-ai-confirm-save]';
const preview = (page) => page.locator('.md-modal').filter({ has: page.locator(saveButton) });
const idleHistory = (page) => page.waitForFunction(() => !window.navStack._suppress);
const historySnapshot = (page) => page.evaluate(() => ({
    url: location.hash, index: history.state?.navIndex, length: history.length,
    stack: window.navStack.stack.map(({ type, id }) => [type, id])
}));
const snapshot = (page) => page.evaluate(() => JSON.stringify({
    plans: window.data.db.dailyPlans, batches: window.data.db.planAdjustments,
    catalog: window.data.db.health.prescriptionActions, time: window.data.db.lastModified
}));

async function fixture(browser, viewport, withCatalog = false) {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const errors = [], outside = [];
    await context.route('**/*', async (route) => {
        const req = route.request(), url = new URL(req.url());
        const file = path.resolve(root, '.' + url.pathname);
        if (url.origin !== origin || path.relative(root, file).startsWith('..') || req.method() !== 'GET') {
            if (['xhr', 'fetch'].includes(req.resourceType())) outside.push(url.origin);
            return route.abort();
        }
        try { await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
        catch { await route.fulfill({ status: 404 }); }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8500);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/index.html#/today');
    await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'today' && window.data?._storageMode === 'idb');
    await page.evaluate(async (withCatalog) => {
        await window.data.planFeatureGate.ensureReady();
        const d = window.data, date = d.logicalDateKey();
        d.createDailyPlan({ id: 'audit-manual', date, title: '合成保留计划', type: 'custom', items: [
            { id: 'audit-origin', name: '合成原动作', spec: { mode: 'hold', sets: 1, reps: 1, work: 15 } }
        ] }, { save: false });
        if (withCatalog) d.db.health.prescriptionActions.push({ id: 'audit-unclassified', displayName: '合成未分类动作',
            aliases: ['合成未分类动作'], bodyParts: [], bodyPartsSource: '', updatedAt: 1, deleted: false });
        await d.saveAndBackup();
        d.render('today');
        const probe = window.__auditAi = { jobs: [], attempts: [], toasts: [] };
        const show = window.toast.show;
        window.toast.show = function (title, ...args) {
            probe.toasts.push(title);
            return show.call(this, title, ...args);
        };
        probe.install = () => {
            const submit = window.dataPlanAi.submitPlanAi;
            d.submitPlanAi = function (...args) {
                const attempt = submit.apply(this, args);
                probe.attempts.push(attempt);
                return attempt;
            };
            window.ai.runStream = (_taskId, _messages, _max, _chunk, { signal }) => new Promise((resolve, reject) => {
                probe.jobs.push({ resolve, reject, signal }); // Deliberately ignore abort so the ownership guard is exercised too.
            });
        };
        probe.result = (name, catalog = false) => ({
            text: JSON.stringify({ plans: [{ date, type: 'rehab', title: '合成生效计划',
                items: [{ name, category: 'main', spec: { mode: 'hold', sets: 1, reps: 1, work: 12, repRest: 0, actionRest: 0 } }]
            }], ...(catalog ? { bodyPartCatalog: [{ name: '合成未分类动作', bodyParts: ['膝'] }] } : {}) }),
            meta: { provider: 'openai', modelId: 'local-fixture', finishReason: 'stop' }
        });
    }, withCatalog);
    return { context, page, errors, outside };
}

async function openAi(page) {
    await idleHistory(page);
    await page.locator(picker).getByRole('button', { name: '近期计划', exact: true }).tap();
    await page.locator(studio).getByRole('tab', { name: '简报', exact: true }).tap();
    await page.locator(studio).getByRole('button', { name: '生成今日计划', exact: true }).tap();
    await page.getByRole('button', { name: 'AI 今日', exact: true }).tap();
    await page.locator(sheet).waitFor();
    await page.waitForFunction(() => window.data._aiPickerRuntimeGate?.state === 'ready' && typeof window.ai?.call === 'function');
    await page.evaluate(() => window.__auditAi.install());
}

const run = async (page, index) => {
    await page.locator(sheet).locator('#planAiSubmitBtn').tap();
    await page.waitForFunction(i => Boolean(window.__auditAi.jobs[i]), index);
};

const release = (page, index, name, catalog = false) => page.evaluate(async ({ index, name, catalog }) => {
    const p = window.__auditAi, job = p.jobs[index];
    if (name) job.resolve(p.result(name, catalog));
    else job.reject(new Error('不应冒出的旧请求失败'));
    await p.attempts[index];
}, { index, name, catalog });

const closeAi = async (page) => {
    await page.locator(sheet).getByRole('button', { name: '取消', exact: true }).tap();
    await page.locator(sheet).waitFor({ state: 'hidden' });
    await idleHistory(page);
};

test('Studio selects, reviews, corrects and saves a true AI preview without leaving a hidden history layer', { timeout: 45000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const { context, page, errors, outside } = await fixture(browser, { width: 531, height: 900 });
        try {
            await openAi(page);
            await run(page, 0);
            await release(page, 0, '合成新动作');
            const popup = preview(page);
            await popup.waitFor();
            const before = await snapshot(page);
            const navBefore = await historySnapshot(page);
            const checks = popup.locator('[data-preview-user-confirm]');
            assert.ok(await checks.count(), 'fixture exercises the genuine missing risk confirmation');
            await popup.locator(saveButton).tap();
            await popup.getByText(/风险确认未勾选/).first().waitFor();
            assert.deepEqual(await historySnapshot(page), navBefore, 'validation repaints the current preview, not a new history entry');
            assert.equal(await snapshot(page), before);
            await popup.locator('[data-preview-work]').fill('18');
            for (const check of await checks.all()) await check.check();
            await popup.locator(saveButton).tap();
            await popup.waitFor({ state: 'detached' });
            await page.locator(sheet).waitFor({ state: 'hidden' });
            await idleHistory(page);
            const saved = await page.evaluate(() => {
                const d = window.data;
                return { spec: d.db.dailyPlans.find(x => x.type === 'rehab')?.items[0]?.spec.work,
                    manual: d.db.dailyPlans.some(x => x.id === 'audit-manual' && !x.deleted), batches: d.db.planAdjustments.length };
            });
            assert.deepEqual(saved, { spec: 18, manual: true, batches: 1 });
            assert.deepEqual((await historySnapshot(page)).stack, [['tab', 'today']]);
            assert.equal((await historySnapshot(page)).index, 0);
            await page.locator(picker).getByRole('button', { name: '近期计划', exact: true }).tap();
            await page.locator(studio).waitFor();
            await page.goBack();
            await page.locator(studio).waitFor({ state: 'detached' });
            assert.equal((await historySnapshot(page)).url, '#/today');
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally { await context.close(); }
    } finally { await browser.close(); }
});

test('incomplete plan from model retries once, preserves existing plans, then opens only a complete preview', { timeout: 45000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const { context, page, errors, outside } = await fixture(browser, { width: 390, height: 844 });
        try {
            await openAi(page);
            await page.locator(sheet).locator('#planAiPrompt').fill('合成补充要求，保留已有训练计划');
            const before = await snapshot(page);
            await run(page, 0);
            await page.evaluate(() => {
                const probe = window.__auditAi;
                const result = probe.result('合成动作');
                const plans = JSON.parse(result.text).plans;
                plans[0].date = '2000-01-01';
                result.text = JSON.stringify({ plans });
                probe.jobs[0].resolve(result);
            });
            await page.waitForFunction(() => Boolean(window.__auditAi.jobs[1]));
            assert.equal(await snapshot(page), before);
            assert.equal(await preview(page).count(), 0);
            await page.evaluate(async () => {
                const probe = window.__auditAi;
                probe.jobs[1].resolve(probe.result('合成修复动作'));
                await probe.attempts[0];
            });
            await preview(page).waitFor();
            assert.equal(await snapshot(page), before);
            assert.equal(await page.locator(sheet).locator('#planAiPrompt').inputValue(), '合成补充要求，保留已有训练计划');
            assert.equal(await page.evaluate(() => window.__auditAi.jobs.length), 2);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally { await context.close(); }
    } finally { await browser.close(); }
});

test('known truncation and blocked model output never apply partial plans or catalog data, manual retry confirms only complete output', { timeout: 45000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const { context, page, errors, outside } = await fixture(browser, { width: 390, height: 844 }, true);
        try {
            await openAi(page);
            await page.locator(sheet).locator('#planAiPrompt').fill('保留合成计划');
            await run(page, 0);
            // As in the existing cancellation audit, capture after deterministic local catalog normalization,
            // before any model reply can affect plans or classification data.
            const before = await snapshot(page);
            await page.evaluate(() => {
                const probe = window.__auditAi;
                const result = probe.result('不应进入预览的截断动作', true);
                result.meta.finishReason = 'length';
                probe.jobs[0].resolve(result);
            });
            await page.waitForFunction(() => Boolean(window.__auditAi.jobs[1]));
            assert.equal(await snapshot(page), before);
            await page.evaluate(async () => {
                const probe = window.__auditAi;
                const result = probe.result('第二次截断动作', true);
                result.meta.finishReason = 'max_output_tokens';
                probe.jobs[1].resolve(result);
                await probe.attempts[0];
            });
            assert.equal(await preview(page).count(), 0);
            assert.equal(await snapshot(page), before);
            assert.equal(await page.locator(sheet).locator('#planAiSubmitBtn').isEnabled(), true);
            assert.equal(await page.locator(sheet).locator('#planAiPrompt').inputValue(), '保留合成计划');
            await run(page, 2);
            await page.evaluate(async () => {
                const probe = window.__auditAi;
                const result = probe.result('被拦截动作', true);
                result.meta.finishReason = 'content_filter';
                probe.jobs[2].resolve(result);
                await probe.attempts[1];
            });
            assert.equal(await preview(page).count(), 0);
            assert.equal(await snapshot(page), before);
            assert.equal(await page.evaluate(() => window.__auditAi.jobs.length), 3, 'blocked response cannot trigger repair');
            await run(page, 3);
            await page.evaluate(async () => {
                const probe = window.__auditAi;
                probe.jobs[3].resolve(probe.result('最终完整动作', false));
                await probe.attempts[2];
            });
            const popup = preview(page);
            await popup.waitFor();
            assert.equal(await snapshot(page), before);
            // Missing medical dosage remains explicitly blocked; the test emulates user completion.
            const missing = popup.locator('[data-missing-dose="true"]');
            assert.equal(await missing.count(), 1);
            await missing.locator('[data-preview-sets]').fill('1');
            await missing.locator('[data-preview-reps]').fill('3');
            await missing.locator('[data-preview-work]').fill('2');
            for (const check of await popup.locator('[data-preview-user-confirm]').all()) await check.check();
            await popup.locator(saveButton).tap();
            await popup.waitFor({ state: 'detached' });
            await page.locator(sheet).waitFor({ state: 'hidden' });
            const saved = await page.evaluate(() => ({ plans: window.data.db.dailyPlans, batchCount: window.data.db.planAdjustments.length }));
            assert.equal(saved.batchCount, 1);
            assert.ok(saved.plans.some(plan => plan.items?.some(item => item.name === '最终完整动作')));
            assert.doesNotMatch(JSON.stringify(saved.plans), /截断动作|被拦截动作/);
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally { await context.close(); }
    } finally { await browser.close(); }
});

test('cancelling a model request discards late UI, errors and catalog writes and cannot clear the next request', { timeout: 52000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const { context, page, errors, outside } = await fixture(browser, { width: 390, height: 844 }, true);
        try {
            await openAi(page);
            await run(page, 0);
            const original = await snapshot(page);
            await closeAi(page);
            assert.equal(await page.evaluate(() => window.__auditAi.jobs[0].signal.aborted), true);
            await page.locator('.nav-item[data-v7-page="records"]').tap();
            await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'records');
            const notices = () => page.evaluate(() => [...window.__auditAi.toasts]);
            const beforeLate = await notices();
            await release(page, 0, '不应冒出的旧计划', true);
            assert.equal(await preview(page).count(), 0);
            assert.deepEqual(await notices(), beforeLate);
            assert.equal(await snapshot(page), original, 'late success must not write catalog classifications or plans');
            await page.locator('.nav-item[data-v7-page="today"]').tap();
            await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'today');

            await openAi(page);
            await run(page, 1);
            await closeAi(page);
            await openAi(page);
            await run(page, 2);
            const currentNotices = await notices();
            await release(page, 1, '');
            assert.equal(await page.locator(sheet).locator('#planAiSubmitBtn').isDisabled(), true);
            assert.equal(await page.evaluate(() => window.data._planAiRequestActive), true);
            assert.deepEqual(await notices(), currentNotices);
            assert.equal(await preview(page).count(), 0);
            await release(page, 2, '当前请求的合成动作');
            await preview(page).waitFor();
            const names = await preview(page).locator('[data-preview-name]').evaluateAll(nodes => nodes.map(node => node.value));
            assert.ok(names.includes('当前请求的合成动作') && !names.includes('不应冒出的旧计划'));
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally { await context.close(); }
    } finally { await browser.close(); }
});

test('Plan Studio reads saved pilot dates and current prescription facts without opening any editor or writing a plan', { timeout: 44000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const { context, page, errors, outside } = await fixture(browser, { width: 820, height: 1180 });
        try {
            const dates = await page.evaluate(async () => {
                const { shiftPlanDate } = await import('/src/features/plan-studio/model.js');
                const d = window.data, today = d.logicalDateKey();
                const future = shiftPlanDate(today, 1);
                sessionStorage.setItem('rehab_sol_local_schedule_pilot', 'enabled');
                d.db.health.rehabWeekly = [{ id: 'audit-active-rx', weekStart: today, actions: [
                    { name: '合成明确停做', prescriptionActionId: 'audit-stop', status: 'stopped' },
                    { name: '合成处方缺参', prescriptionActionId: 'audit-incomplete', status: 'continued', spec: null }
                ] }];
                d.createDailyPlan({ id: 'audit-future-rest', date: future, type: 'custom', title: '应保留的次日安排',
                    items: [{ id: 'audit-keep', name: '合成保留动作', spec: { mode: 'hold', sets: 1, reps: 1, work: 15 } }]
                }, { save: false });
                await d.saveAndBackup();
                return { today, future };
            });
            await page.locator('.nav-item[data-v7-page="profile"]').tap();
            const settings = page.getByRole('button', { name: /训练目标与可用时间/ });
            for (const [date, minutes, rest] of [[dates.today, '7', false], [dates.future, '', true]]) {
                await settings.tap();
                const form = page.locator('#solLocalScheduleForm');
                await form.locator('[name="date"]').fill(date);
                await form.locator('[name="minutes"]').fill(minutes);
                await form.locator('[name="rest"]').setChecked(rest);
                await page.getByRole('button', { name: '保存此设备设置', exact: true }).tap();
                await form.waitFor({ state: 'detached' });
                await idleHistory(page);
            }
            const prior = await snapshot(page);
            const settingsSnapshot = () => page.evaluate(() => localStorage.getItem('rehab_sol_local_schedule_v1'));
            const beforeSettings = await settingsSnapshot();
            await page.locator('.nav-item[data-v7-page="today"]').tap();
            await page.locator(picker).getByRole('button', { name: '近期计划', exact: true }).tap();
            const workbench = page.locator(studio), panel = workbench.locator('[role="tabpanel"]');
            await workbench.getByRole('tab', { name: '简报', exact: true }).tap();
            assert.match(await panel.innerText(), /当前处方：.+停做 1 项：\s*合成明确停做.+处方剂量待补 1 项：\s*合成处方缺参.+本机可用 7 分钟/s);
            await workbench.getByRole('tab', { name: '单日训练', exact: true }).tap();
            assert.match(await panel.innerText(), /本机可用 7 分钟/);
            await workbench.getByRole('button', { name: '后一天', exact: true }).tap();
            assert.match(await panel.innerText(), /本机休息日，现有安排仍保留。.+应保留的次日安排/s);
            assert.equal(await panel.getByRole('button', { name: '开始', exact: true }).count(), 0);
            assert.equal(await panel.getByRole('button', { name: '更多', exact: true }).isDisabled(), true);
            assert.equal(await snapshot(page), prior);
            assert.equal(await settingsSnapshot(), beforeSettings);

            await workbench.getByRole('button', { name: '返回', exact: true }).tap();
            await workbench.waitFor({ state: 'detached' });
            await idleHistory(page);
            await page.reload();
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.rehabV7?.lifecycle.activeId === 'today');
            const recent = page.locator(picker).getByRole('button', { name: '近期计划', exact: true });
            await recent.tap();
            await workbench.getByRole('tab', { name: '简报', exact: true }).tap();
            assert.match(await panel.innerText(), /本机可用 7 分钟.*此处仅供查看，不发送给 AI，也不修改预算/);
            assert.equal(await settingsSnapshot(), beforeSettings);

            await workbench.getByRole('button', { name: '返回', exact: true }).tap();
            await workbench.waitFor({ state: 'detached' });
            await idleHistory(page);
            await page.evaluate(() => sessionStorage.removeItem('rehab_sol_local_schedule_pilot'));
            await recent.tap();
            await workbench.getByRole('tab', { name: '简报', exact: true }).tap();
            assert.doesNotMatch(await panel.innerText(), /本机可用.+分钟/);
            assert.equal(await settingsSnapshot(), beforeSettings, 'disabling the pilot does not erase saved local preferences');
            assert.deepEqual(errors, []);
            assert.deepEqual(outside, []);
        } finally { await context.close(); }
    } finally { await browser.close(); }
});
