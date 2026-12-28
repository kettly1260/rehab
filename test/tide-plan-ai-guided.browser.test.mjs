// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:39565';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const evidence = process.env.PLAN_AI_UI_EVIDENCE || '';

async function fixture(browser, width, height, theme) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600,
        hasTouch: width < 600, colorScheme: theme, serviceWorkers: 'block' });
    const errors = [], offOrigin = [];
    await context.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        const file = path.resolve(root, '.' + url.pathname);
        if (url.origin !== origin || path.relative(root, file).startsWith('..') || req.method() !== 'GET') {
            if (['xhr', 'fetch'].includes(req.resourceType())) offOrigin.push(url.origin);
            return route.abort();
        }
        try { await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
        catch { await route.fulfill({ status: 404 }); }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/index.html#/today');
    await page.waitForFunction(() => window.data?._storageMode === 'idb' && window.rehabV7?.lifecycle.activeId === 'today');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme-mode', 'light'));
    await page.evaluate(theme => document.documentElement.setAttribute('data-theme-mode', theme), theme);
    await page.getByRole('button', { name: '手动创建计划', exact: true }).click();
    await page.getByRole('button', { name: 'AI 今日', exact: true }).click();
    const sheet = page.locator('#planAiSheet:not(.hidden)');
    await sheet.waitFor();
    await page.waitForFunction(() => window.data._aiPickerRuntimeGate?.state === 'ready' && typeof window.ai?.call === 'function');
    // The sheet's finite entrance animation can still be translating it when runtime is ready.
    await sheet.evaluate(async el => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await Promise.allSettled(el.getAnimations({ subtree: true }).filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished));
    });
    await page.evaluate(() => {
        const data = window.data;
        const probe = window.__guidedProbe = { jobs: [], attempts: [] };
        const submit = data.submitPlanAi;
        data.submitPlanAi = function (...args) {
            const attempt = submit.apply(this, args);
            probe.attempts.push(attempt);
            return attempt;
        };
        window.ai.runStream = (_task, _messages, _max, chunk, { signal }) => new Promise((resolve, reject) =>
            probe.jobs.push({ resolve, reject, chunk, signal, attemptIndex: probe.attempts.length - 1 }));
        probe.result = () => ({ text: JSON.stringify({ plans: [{
            date: data.logicalDateKey(), type: 'rehab', title: '合成验证计划',
            items: [{ name: '合成训练动作', category: 'main',
                spec: { mode: 'hold', sets: 1, reps: 1, work: 12, repRest: 0, actionRest: 0 } }]
        }] }), meta: { provider: 'openai', modelId: 'fixture', finishReason: 'stop' } });
    });
    return { context, page, sheet, errors, offOrigin };
}

const plans = page => page.evaluate(() => JSON.stringify([window.data.db.dailyPlans, window.data.db.planAdjustments]));
const run = async (page, sheet, index) => {
    await sheet.locator('#planAiSubmitBtn').click();
    await page.waitForFunction(i => window.__guidedProbe.jobs.length > i, index);
};
const release = (page, index, result, wait = true) => page.evaluate(async ({ index, result, wait }) => {
    const probe = window.__guidedProbe, job = probe.jobs[index];
    if (result === 'valid') job.resolve(probe.result());
    else if (result === 'empty') job.resolve({ text: '', meta: { finishReason: 'stop' } });
    else job.reject(new Error('合成连接失败'));
    if (wait) await probe.attempts[job.attemptIndex];
}, { index, result, wait });

async function visibility(sheet) {
    return sheet.evaluate(el => {
        const card = el.querySelector('.md-modal-card'), footer = el.querySelector('.modal-actions');
        const box = footer.getBoundingClientRect(), panel = card.getBoundingClientRect();
        const submit = el.querySelector('#planAiSubmitBtn').getBoundingClientRect();
        const viewport = visualViewport?.height || innerHeight;
        return { visible: box.top >= panel.top - 1 && box.bottom <= Math.min(viewport, panel.bottom) + 1,
            submitVisible: submit.top >= 0 && submit.bottom <= viewport + 1,
            fits: footer.scrollWidth <= footer.clientWidth + 1, scrollable: card.scrollHeight > card.clientHeight };
    });
}

test('guided plan creation keeps real actions visible; stop, late result, failed retry and explicit preview retain the draft', { timeout: 95000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium, { args: ['--no-sandbox'] });
    if (evidence) await mkdir(evidence, { recursive: true });
    try {
        for (const [width, height, theme] of [[320, 704, 'light'], [390, 844, 'dark'], [820, 900, 'light']]) {
            const { context, page, sheet, errors, offOrigin } = await fixture(browser, width, height, theme);
            try {
                const before = await plans(page);
                if (evidence && width === 390) await page.screenshot({ path: path.join(evidence, 'opening-390-dark.png') });
                const pickerBox = await sheet.locator('#planAiTaskPicker').boundingBox();
                assert.ok(pickerBox && pickerBox.y >= 0 && pickerBox.y + pickerBox.height < height, 'top model picker visible without scrolling');
                assert.equal(await sheet.locator('.plan-ai-option-room:has(#planAiDraftBox)').evaluate(el => el.open), false);
                await sheet.locator('#planAiModeChipRow [data-plan-ai-mode="week"]').click();
                assert.match(await sheet.locator('#planAiRangeHint').textContent(), /7 天/);
                await sheet.locator('#planAiModeChipRow [data-plan-ai-mode="today"]').click();
                assert.match(await sheet.locator('#planAiRangeHint').textContent(), /1 天/);
                await sheet.locator('#planAiPrompt').fill('合成计划需求');
                await sheet.getByRole('button', { name: '优化我现有的计划', exact: true }).click();
                const request = '合成计划需求\n优化我现有的计划';
                assert.equal(await sheet.locator('#planAiPrompt').inputValue(), request);
                assert.ok((await visibility(sheet)).submitVisible);
                assert.ok((await visibility(sheet)).fits);
                if (evidence && width === 320) await page.screenshot({ path: path.join(evidence, 'guided-320-light.png') });

                await run(page, sheet, 0);
                assert.equal(await sheet.locator('#planAiSubmitBtn').isDisabled(), true);
                await page.evaluate(() => {
                    const job = window.__guidedProbe.jobs[0];
                    job.chunk('片段', '收到一段合成文本');
                    job.chunk('片段', '收到更长一段合成文本');
                });
                assert.doesNotMatch(await sheet.locator('#planAiStatus').textContent(), /已接收|JSON|\d+ 字/);
                assert.match(await sheet.locator('#planAiStatus').textContent(), /安排训练|接收计划|准备训练/);
                assert.ok((await visibility(sheet)).visible);
                assert.equal(await sheet.locator('#planAiStopBtn').isVisible(), true);
                assert.equal(await sheet.locator('#planAiModeChipRow').evaluate(el => !!el.closest('[inert]')), true);
                assert.equal(await sheet.locator('#planAiPendingPanel').isVisible(), true);
                assert.equal(await sheet.locator('#planAiPrompt').isVisible(), false);
                if (evidence && width === 390) await page.screenshot({ path: path.join(evidence, 'busy-390-dark.png') });
                await sheet.getByRole('button', { name: '停止生成', exact: true }).click();
                assert.match(await sheet.locator('#planAiStatus').textContent(), /已停止/);
                assert.equal(await page.evaluate(() => window.__guidedProbe.jobs[0].signal.aborted), true);
                assert.equal(await sheet.locator('#planAiModeChipRow').evaluate(el => !!el.closest('[inert]')), false);
                assert.equal(await sheet.locator('#planAiPrompt').inputValue(), request);
                await run(page, sheet, 1);
                await release(page, 0, 'valid');
                assert.equal(await sheet.locator('#planAiSubmitBtn').isDisabled(), true);
                assert.equal(await page.locator('[data-plan-ai-confirm-save]').count(), 0);
                await release(page, 1, 'empty', false);
                await page.waitForFunction(() => window.__guidedProbe.jobs.length === 3);
                assert.match(await sheet.locator('#planAiStatus').textContent(), /补齐|重试|核对/);
                await release(page, 2, 'empty');
                assert.match(await sheet.locator('#planAiStatus').textContent(), /模型两次都未返回内容/);
                assert.equal(await sheet.locator('#planAiSubmitBtn').textContent(), '重新生成');
                assert.equal(await sheet.locator('#planAiPrompt').inputValue(), request);
                assert.equal(await plans(page), before);

                // The structured error interface receives domain validation reasons
                // from submitPlanAi; verify text-only rendering and accessible disclosure.
                await page.evaluate(() => window.data.setPlanAiStatus('未生成完整计划', 'error', {
                    title: '计划尚未完整', description: '有日期缺少安排。可以调整范围或切换模型后重试。',
                    errors: ['缺少第二天的训练安排', '<img src=x onerror=alert(1)>'],
                    actionLabel: '使用备用模型重试', onAction: () => { window.__guidedAction = true; }
                }));
                if (!(await sheet.locator('#planAiStatusDetails').evaluate(el => el.open))) await sheet.locator('#planAiStatusDetails summary').click();
                assert.match(await sheet.locator('#planAiStatusErrors').textContent(), /缺少第二天/);
                assert.equal(await sheet.locator('#planAiStatusErrors img').count(), 0);
                await sheet.getByRole('button', { name: '使用备用模型重试', exact: true }).click();
                assert.equal(await page.evaluate(() => window.__guidedAction), true);
                assert.ok((await visibility(sheet)).submitVisible);
                if (evidence && width === 390) await page.screenshot({ path: path.join(evidence, 'failure-390-dark.png') });

                await run(page, sheet, 3);
                await release(page, 3, 'valid');
                await page.locator('[data-plan-ai-confirm-save]').waitFor();
                assert.equal(await plans(page), before, 'AI result remains a draft prior to confirmation');
                assert.deepEqual(errors, []);
                assert.deepEqual(offOrigin, []);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

test('weekly review opens only necessary sections, preserves edited values across day toggles and requires explicit save', { timeout: 50000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium, { args: ['--no-sandbox'] });
    try {
        const { context, page, sheet, errors, offOrigin } = await fixture(browser, 390, 844, 'light');
        try {
            const before = await plans(page);
            await sheet.locator('#planAiModeChipRow [data-plan-ai-mode="week"]').click();
            const dates = await page.evaluate(() => {
                const data = window.data, today = data.logicalDateKey(), first = data.dateFromKey(today);
                const dates = Array.from({ length: 7 }, (_, i) => {
                    const day = new Date(first);
                    day.setDate(day.getDate() + i);
                    return data.dateKey(day);
                });
                const action = (name, work) => ({ name, category: 'main',
                    spec: { mode: 'hold', sets: 1, reps: 1, work, repRest: 0, actionRest: 10 },
                    requiresUserConfirm: true, userConfirmed: false });
                data.previewPlanAiPlans(dates.map((date, i) => ({ date, type: 'rehab', title: '合成训练草稿',
                    notes: '', items: [action('测试动作 A ' + i, 15), action('测试动作 B ' + i, 20)] })));
                return dates;
            });
            const preview = page.locator('.md-modal:has([data-plan-ai-confirm-save])');
            await preview.waitFor();
            const sections = preview.locator('.plan-ai-preview-day');
            assert.equal(await sections.count(), 7);
            assert.equal(await sections.filter({ has: page.locator('summary') }).count(), 7);
            assert.equal(await preview.locator('.plan-ai-preview-day[open]').count(), 1);
            const geometry = await sections.first().locator('.plan-ai-preview-plan-head').evaluate(el => {
                const [date, add] = el.children;
                const a = date.getBoundingClientRect(), b = add.getBoundingClientRect();
                return { sameRow: Math.min(a.bottom,b.bottom) - Math.max(a.top,b.top) > Math.min(a.height,b.height) / 2, right: b.left >= a.right, a: [a.top,a.bottom,a.left,a.right], b: [b.top,b.bottom,b.left,b.right] };
            });
            assert.ok(geometry.sameRow && geometry.right, JSON.stringify(geometry));
            assert.match(await preview.locator('.plan-ai-review-overview').textContent(), /7 天.*1 类目标.*14 个动作/);
            assert.match(await preview.locator('[data-plan-ai-review-notice]').textContent(), /风险项/);
            if (evidence) await page.screenshot({ path: path.join(evidence, 'week-review-390-light.png') });
            const planTwo = sections.nth(1);
            await planTwo.locator(':scope > summary').click();
            const edit = planTwo.locator('.plan-ai-item-editor').first();
            assert.equal(await edit.evaluate(el => el.open), false);
            await edit.locator(':scope > summary').click();
            await edit.locator('[data-preview-work]').fill('27');
            assert.match(await edit.locator('[data-plan-ai-item-dose]').textContent(), /27 秒/);
            await edit.locator(':scope > summary').click();
            await planTwo.locator(':scope > summary').click();
            assert.equal(await planTwo.evaluate(el => el.open), false);
            const all = await page.evaluate(() => window.data.collectPlanAiPreviewPlans().map(p => [p.date, p.items.map(it => it.spec?.work)]));
            assert.equal(all.length, 7);
            assert.deepEqual(all[1], [dates[1], [27, 20]]);
            assert.deepEqual(all[6], [dates[6], [15, 20]]);
            assert.equal(await plans(page), before);
            await preview.locator('[data-plan-ai-confirm-save]').click();
            await preview.locator('[data-plan-ai-preview-error]').filter({hasText: '风险确认未勾选'}).waitFor();
            assert.equal(await plans(page), before);
            // Failed confirmation stays in the same preview, opens its first unresolved
            // day/item and retains edits even in still-collapsed sections.
            assert.equal(await preview.locator('.plan-ai-preview-day[open]').count() >= 1, true);
            const afterIssue = await page.evaluate(() => window.data.collectPlanAiPreviewPlans().map(p => [p.date, p.items.map(it => it.spec?.work)]));
            assert.deepEqual(afterIssue[1], all[1]);
            await preview.locator('[data-plan-ai-confirm-all]').check();
            await preview.locator('[data-plan-ai-confirm-save]').click();
            await preview.waitFor({ state: 'detached' });
            const saved = await page.evaluate(() => window.data.db.dailyPlans.filter(plan => !plan.deleted).map(p => [p.date, p.items.map(it => it.spec?.work)]));
            assert.equal(saved.length, 7);
            assert.deepEqual(saved.find(([date]) => date === dates[1]), [dates[1], [27, 20]]);
            assert.deepEqual(errors, []);
            assert.deepEqual(offOrigin, []);
        } finally { await context.close(); }
    } finally { await browser.close(); }
});
