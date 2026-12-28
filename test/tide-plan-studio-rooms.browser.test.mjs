// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = path.join(root, '.tmp', 'tide-plan-studio');
const origin = 'http://127.0.0.1:39556';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
    '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const studioSelector = '.v7-plan-studio';
const bench = '#testPlanStudioHost';

async function serve(context, external, withoutStyles = false) {
    let stylesheet;
    await context.route('**/*', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const file = path.resolve(root, '.' + url.pathname);
        if (url.origin !== origin || path.relative(root, file).startsWith('..')) {
            if (['xhr', 'fetch'].includes(req.resourceType())) external.push(url.origin);
            return route.abort();
        }
        try {
            let body;
            if (url.pathname === '/build/generated.css') {
                if (!stylesheet) {
                    stylesheet = await readFile(file, 'utf8');
                    if (withoutStyles) stylesheet = stylesheet.replaceAll('--tide-plan-studio-ready', '--removed-studio-test-marker');
                }
                body = stylesheet;
            } else body = await readFile(file);
            return route.fulfill({ body, contentType: mime[path.extname(file)] || 'application/octet-stream' });
        } catch { return route.fulfill({ status: 404 }); }
    });
}

async function boot(page, seed = true) {
    await page.goto(origin + '/index.html#/workout');
    await page.waitForFunction(() => window.data?._storageMode === 'idb' && window.rehabV7?.lifecycle.activeId === 'workout');
    return page.evaluate(async (seed) => {
        const { mountPlanStudio, createPlanStudioRoomActions } = await import('/src/features/plan-studio/index.js');
        const { shiftPlanDate } = await import('/src/features/plan-studio/model.js');
        const data = window.data;
        const today = data.logicalDateKey();
        const later = shiftPlanDate(today, 7);
        const conflictDate = shiftPlanDate(today, 9);
        const days = Array.from({ length: 7 }, (_, idx) => shiftPlanDate(today, idx));
        const spec = { sets: 2, reps: 6, work: 3, repRest: 0, actionRest: 0, isAlt: false, mode: 'reps' };
        const change = (id, date, label) => {
            const after = data.createDailyPlan({ id, date, title: label + '后', type: 'rehab',
                items: [{ id: id + '-item', name: '合成动作 ' + label, category: 'main', status: 'todo', spec }] }, { save: false });
            const before = { ...structuredClone(after), title: label + '前' };
            data.createPlanAdjustmentBatch({
                id: 'adj-' + id, source: 'ai', status: 'applied', appliedAt: Date.now(), targetDates: [date],
                summary: label, beforePlans: [before], afterPlans: [structuredClone(after)], undo: { canUndo: true },
                changes: [{ sourceTask: { name: '原安排动作' }, targetTask: { name: after.items[0].name }, reason: '合成审阅说明' }]
            }, { save: false });
            return after;
        };
        if (seed) {
            data.db.health.weeklyGoalSessions = 3;
            data.db.health.dietGoal = { goalType: 'loss', pace: 'custom', source: 'user_custom_cycle',
                desiredDurationDays: 5, targetDate: shiftPlanDate(today, 5), currentWeight: 66, targetWeight: 65.8,
                dailyCal: 1700, needsReeval: false };
            data._bodyDraft = { currentWeight: 66, targetWeight: 65.8, desiredDurationDays: 5 };
            data.db.health.rehabWeekly = [{ id: 'studio-rx', weekStart: today, actions: [{
                name: '合成停做动作', prescriptionActionId: 'studio-rx-stop', status: 'stopped', spec
            }] }];
            data.createDailyPlan({ id: 'unrelated-plan', date: today, title: '当日原计划',
                items: [{ id: 'unrelated-item', name: '合成独立安排', category: 'main', status: 'todo', spec }] }, { save: false });
            change('safe', later, '正常批次');
            const changed = change('stale', conflictDate, '冲突批次');
            changed.title = '后来编辑的现有计划';
            data.touchRecord(changed, ['title']);
            await data.saveAndBackup();
        }
        const hosts = () => {
            const parent = document.getElementById('workout');
            let element = document.getElementById('testPlanStudioHost');
            if (!element || !element.isConnected) {
                element = document.createElement('div');
                element.id = 'testPlanStudioHost';
                parent.prepend(element);
            }
            for (const child of parent.children) if (child !== element) child.hidden = true;
            return element;
        };
        const probe = window.__studioRooms = { requests: [], rollbacks: [], dayActions: [], blocked: false, selection: null, leaving: null };
        if (seed) {
            window.__installStudioModel = () => {
                window.ai.runStream = async (task, messages) => {
                    probe.requests.push({ task, text: messages[1]?.content || '' });
                    const dates = task === 'plan.week' ? days : [today];
                    return {
                        text: JSON.stringify({ plans: dates.map((date) => ({
                            date, type: 'rehab', title: '合成草稿', items: [{
                                name: probe.blocked ? '合成停做动作' : '合成草稿动作',
                                ...(probe.blocked ? { prescriptionActionId: 'studio-rx-stop' } : {}),
                                category: 'main', spec
                            }]
                        })) }),
                        meta: { provider: 'openai', modelId: 'offline-fixture', finishReason: 'stop' }
                    };
                };
            };
        }
        let handle;
        probe.open = (selection) => {
            handle?.unmount();
            handle = mountPlanStudio(hosts(), {
                data, policy: window.planPolicy, ...selection,
                getAvailability: (date) => date === later ? { minutes: 15 } : undefined,
                canAction: ({ kind, date }) => kind === 'task' && date === today,
                onAction: (action) => probe.dayActions.push(action),
                onBack(next) { probe.leaving = next; handle.unmount(); },
                roomActions: createPlanStudioRoomActions(data, {
                    async openBodyGoal() {
                        probe.selection = handle.selection();
                        handle.unmount();
                        return window.appRoute.apply({ page: 'profile', routineView: 'weightloss' });
                    }
                })
            });
            probe.current = () => handle.selection();
        };
        probe.open();
        return { today, later, days };
    }, seed);
}

test('Tide Plan Studio five rooms use real dates, genuine editors, reviewed snapshots and single safe rollback', { timeout: 105000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    await mkdir(artifacts, { recursive: true });
    try {
        for (const [width, height] of [[390, 844], [820, 1180], [1180, 820]]) {
            const context = await browser.newContext({
                viewport: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: 'block', reducedMotion: 'no-preference'
            });
            const label = `${width}x${height}`, external = [], errors = [];
            try {
                await serve(context, external);
                const page = await context.newPage();
                page.setDefaultTimeout(8000);
                page.on('pageerror', (error) => errors.push(error.message));
                const fixture = await boot(page);
                const studio = page.locator(studioSelector);
                const tab = name => studio.getByRole('tab', { name, exact: true });
                await tab('周计划').waitFor();
                const layout = await studio.evaluate(node => {
                    const tabs = Array.from(node.querySelectorAll('[role=tab]'), item => item.getBoundingClientRect().toJSON());
                    return { tabs, app: node.getBoundingClientRect().toJSON(), backdrop: getComputedStyle(node.querySelector('header')).backdropFilter,
                        side: getComputedStyle(node.querySelector('aside')).display, days: node.querySelectorAll('.v7-plan-studio-week-days button').length };
                });
                assert.equal(layout.days, 7, label);
                assert.equal(layout.tabs.length, 5, label);
                assert.ok(layout.tabs.every(box => box.width >= 42 && box.height >= 44 && box.x >= 0 && box.right <= width && box.y < 180),
                    label + ': ' + JSON.stringify(layout));
                assert.match(layout.backdrop, /blur\(8px\)/, label);
                assert.equal(layout.side !== 'none', width >= 1024, label);
                await page.screenshot({ path: path.join(artifacts, `week-${label}.png`) });

                const snapshot = () => page.evaluate(() => JSON.stringify(window.data.db.dailyPlans));
                const before = await snapshot();
                await tab('周计划').press('End');
                assert.equal(await tab('审阅').getAttribute('aria-selected'), 'true', label);
                await tab('审阅').press('ArrowRight');
                assert.equal(await tab('周计划').getAttribute('aria-selected'), 'true', label);
                await studio.getByRole('button', { name: '下一周' }).tap();
                await studio.getByRole('button', { name: new RegExp('^' + fixture.later + ' ') }).tap();
                await studio.getByRole('button', { name: '查看单日' }).tap();
                await studio.getByRole('heading', { name: '正常批次后' }).waitFor();
                assert.equal(await studio.getByRole('button', { name: '开始', exact: true }).count(), 0, label);
                const restrictedAdd = studio.getByRole('button', { name: '添加动作', exact: true });
                assert.equal(await restrictedAdd.isDisabled(), true, label);
                await restrictedAdd.evaluate(button => { button.disabled = false; button.click(); });
                assert.deepEqual(await page.evaluate(() => window.__studioRooms.dayActions), [], label);
                await tab('简报').tap();
                assert.match(await studio.innerText(), /已保存的体型周期：5 天/);
                assert.match(await studio.innerText(), /暂不支持跨 7 天批量生成或延续下一阶段/);
                await page.screenshot({ path: path.join(artifacts, `brief-${label}.png`) });
                assert.deepEqual(await page.evaluate(() => window.__studioRooms.requests), [], label);

                assert.equal(await studio.getByRole('button', { name: '生成今日计划', exact: true }).count(), 1);
                assert.equal(await studio.getByRole('button', { name: '从今天起生成 7 天', exact: true }).count(), 1);
                assert.equal(await snapshot(), before, label + ' no write by opening the brief');
                await tab('目标').tap();
                await studio.getByText('自定义体型周期', { exact: true }).waitFor();
                await page.screenshot({ path: path.join(artifacts, `goals-${label}.png`) });
                await studio.getByRole('button', { name: '编辑体型目标与周期' }).tap();
                const days = page.locator('#planCycleDays');
                await days.waitFor();
                assert.match(new URL(page.url()).hash, /profile\/weightloss/);
                await days.fill('3');
                await page.waitForFunction(() => { const status = document.getElementById('planStatus')?.textContent || ''; return status.includes('输入已保存。') && status.includes('原饮食目标待重估，确认前仍有效。'); });
                assert.deepEqual(await page.evaluate(() => [window.data._bodyDraft.desiredDurationDays,
                    window.data.db.health.dietGoal.desiredDurationDays, window.data.db.health.dietGoal.dailyCal]), [3, 5, 1700], label);
                await page.evaluate(async () => {
                    await window.appRoute.apply({ page: 'workout' });
                    window.__studioRooms.open(window.__studioRooms.selection);
                });
                assert.deepEqual(await page.evaluate(() => window.__studioRooms.current()), { date: fixture.later, view: 'goals' }, label);
                await page.evaluate(() => {
                    const undo = window.data.undoLastPlanAdjustment;
                    window.data.undoLastPlanAdjustment = function (id) {
                        window.__studioRooms.rollbacks.push(id);
                        return undo.call(this, id);
                    };
                });
                await tab('审阅').tap();
                const stale = studio.getByRole('article').filter({ hasText: '冲突批次' });
                const safe = studio.getByRole('article').filter({ hasText: '正常批次' });
                await safe.locator('summary').tap();
                await safe.getByText('原安排动作', { exact: true }).waitFor();
                await page.screenshot({ path: path.join(artifacts, `review-${label}.png`) });
                await stale.getByRole('button', { name: '撤销这批调整' }).tap();
                await stale.getByRole('button', { name: '确认撤销整批' }).tap();
                await studio.getByText('无法撤销这批调整，现有计划和训练进度已保留。', { exact: true }).waitFor();
                assert.equal(await snapshot(), before, label + ' snapshot conflict is read-only');
                await safe.getByRole('button', { name: '撤销这批调整' }).tap();
                await safe.getByRole('button', { name: '取消', exact: true }).tap();
                assert.equal(await snapshot(), before, label + ' cancel is read-only');
                await safe.getByRole('button', { name: '撤销这批调整' }).tap();
                await safe.getByRole('button', { name: '确认撤销整批' }).tap();
                await safe.getByText('已撤销', { exact: true }).waitFor();
                await page.waitForFunction(async () => (await window.storageIdb.get(window.data.DB_KEY))?.dailyPlans
                    .find((plan) => plan.id === 'safe')?.title === '正常批次前');
                assert.equal(await safe.getByRole('button', { name: '撤销这批调整' }).count(), 0);
                assert.deepEqual(await page.evaluate(() => window.__studioRooms.rollbacks), ['adj-stale', 'adj-safe'], label);
                assert.match(await snapshot(), /后来编辑的现有计划/);
                await studio.getByRole('button', { name: '返回', exact: true }).tap();
                await studio.waitFor({ state: 'detached' });
                assert.deepEqual(await page.evaluate(() => window.__studioRooms.leaving), { date: fixture.later, view: 'review' }, label);
                assert.deepEqual(external, [], label);
                assert.deepEqual(errors, [], label);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

test('an ordinary Today AI flow stays warm when the real Plan Studio 7-day handoff opens', { timeout: 65000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const [width, height] of [[390, 844], [820, 1180]]) {
            const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
            const external = [], errors = [], label = `${width}x${height}`;
            try {
                await serve(context, external);
                const page = await context.newPage();
                page.setDefaultTimeout(8000);
                page.on('pageerror', (error) => errors.push(error.message));
                const fixture = await boot(page);
                const studio = page.locator(studioSelector);
                const snapshot = () => page.evaluate(() => JSON.stringify(window.data.db.dailyPlans));
                const before = await snapshot();
                const sheet = page.locator('#planAiSheet:not(.hidden)');
                const save = page.locator('[data-plan-ai-confirm-save]');
                const popup = page.locator('.md-modal').filter({ has: save });
                const preview = async (mode, dates, stopped = false) => {
                    await sheet.waitFor().catch(async (error) => {
                        const info = await page.evaluate(() => {
                            const node = document.getElementById('planAiSheet');
                            return { hash: location.hash, current: history.state, mode: window.data._planAiMode,
                                cls: node?.className, hasBody: Boolean(node?.querySelector('#planAiSubmitBtn')),
                                top: window.navStack?.stack?.map(({ type, id }) => [type, id]) };
                        });
                        throw new Error(label + ' ' + mode + ': ' + JSON.stringify({ ...info, errors }), { cause: error });
                    });
                    await page.waitForFunction(() => typeof window.ai?.call === 'function');
                    await page.evaluate((blocked) => {
                        window.__studioRooms.blocked = blocked;
                        window.__installStudioModel();
                    }, stopped);
                    assert.equal(await sheet.locator('[data-plan-ai-mode][aria-pressed="true"]').textContent(), mode, label);
                    await sheet.locator('#planAiSubmitBtn').tap();
                    await save.waitFor();
                    assert.deepEqual(await popup.locator('[data-preview-date]').evaluateAll(nodes => nodes.map(node => node.value)), dates, label);
                    if (stopped) {
                        await popup.getByRole('alert').filter({ hasText: '当前处方禁止执行：合成停做动作。' }).waitFor(); await popup.getByText('当前处方禁止执行 · 请删除', { exact: true }).waitFor();
                        await save.tap();
                        await popup.getByRole('alert').filter({ hasText: '本批计划未保存' }).waitFor();
                        assert.equal(await snapshot(), before, 'production Rx gate rejects a prohibited generated task');
                    }
                    await popup.getByRole('button', { name: '取消', exact: true }).tap();
                    await save.waitFor({ state: 'detached' });
                    await sheet.getByRole('button', { name: '取消', exact: true }).tap();
                    await sheet.waitFor({ state: 'hidden' });
                };
                await page.locator('.nav-item[data-v7-page="today"]').tap();
                await page.locator('#today.active').getByRole('button', { name: /^AI (调整|安排)$/ }).tap();
                await preview('今日', [fixture.today]);
                await page.locator('.nav-item[data-v7-page="workout"]').tap();
                await page.waitForFunction(() => window.rehabV7?.lifecycle.activeId === 'workout');
                await page.evaluate((date) => window.__studioRooms.open({ date, view: 'brief' }), fixture.later);

                await studio.getByRole('button', { name: '从今天起生成 7 天', exact: true }).tap();
                await page.getByRole('button', { name: 'AI 7天', exact: true }).tap();
                await preview('7天', fixture.days);
                assert.deepEqual(await page.evaluate(() => window.__studioRooms.current()), { date: fixture.later, view: 'brief' }, label);
                await studio.getByRole('button', { name: '生成今日计划', exact: true }).tap();
                await page.getByRole('button', { name: 'AI 今日', exact: true }).tap();
                await preview('今日', [fixture.today], true);
                assert.equal(await snapshot(), before, label + ' no writes on cancellation or blocked preview');
                assert.deepEqual(await page.evaluate(() => window.__studioRooms.requests.map(item => item.task)), ['plan.today', 'plan.week', 'plan.today'], label);
                assert.deepEqual(external, [], label);
                assert.deepEqual(errors, [], label);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

test('Plan Studio does not offer fake controls when its style asset is missing', { timeout: 15000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block' });
        await serve(context, [], true);
        const page = await context.newPage();
        await boot(page, false);
        const studio = page.locator(bench).locator(studioSelector);
        await studio.getByRole('status').getByText('训练计划工作台暂未加载，请返回后重试。').waitFor();
        assert.equal(await studio.getByRole('tab').count(), 0);
        await studio.getByRole('button', { name: '返回' }).tap();
        await studio.waitFor({ state: 'detached' });
        await context.close();
    } finally { await browser.close(); }
});
