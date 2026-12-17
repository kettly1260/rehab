// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:39531';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

test('production Plan Studio week/day mount uses real plans and launches the existing runtime on phone and tablet', { timeout: 65000 }, async () => {
    const { browser } = await launchAuditBrowser(chromium);
    try {
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
            const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
            const external = [];
            await context.route('**/*', async (route) => {
                const request = route.request();
                const url = new URL(request.url());
                const file = path.resolve(root, '.' + url.pathname);
                if (url.origin !== origin || path.relative(root, file).startsWith('..')) {
                    if (['xhr', 'fetch'].includes(request.resourceType())) external.push(url.origin);
                    return route.abort();
                }
                try { await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
                catch { await route.fulfill({ status: 404 }); }
            });
            const page = await context.newPage();
            page.setDefaultTimeout(8000);
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await page.goto(origin + '/index.html');
            await page.waitForFunction(() => window.data?._storageMode === 'idb' && window.data._readyState === 'ready');
            await page.locator('.nav-item[data-v7-page="workout"]').tap();
            await page.waitForFunction(() => document.documentElement.dataset.activePage === 'workout' && window.trainingRuntime && window.data?.runPlanTask);
            const fixture = await page.evaluate(async () => {
                const { mountPlanStudio } = await import('/src/features/plan-studio/index.js');
                const { shiftPlanDate } = await import('/src/features/plan-studio/model.js');
                const data = window.data;
                window.__studioNotices = [];
                const toast = window.toast.show.bind(window.toast);
                window.toast.show = (message, ...args) => { window.__studioNotices.push(String(message)); return toast(message, ...args); };
                Object.assign(window.workout, { speak: async () => {}, playCue() {}, acquireWakeLock: async () => {}, releaseWakeLock: async () => {},
                    setupMediaSession() {}, keepAudioAlive() {}, initBackGuard() {}, closePip() {} });
                const today = data.logicalDateKey();
                const tomorrow = shiftPlanDate(today, 1);
                const spec = { mode: 'hold', sets: 1, reps: 1, work: 12, actionRest: 0, repRest: 0 };
                data.db.health.rehabWeekly = [{
                    id: 'rx-week-studio', weekStart: today, actions: [
                        { name: '计时测试甲', prescriptionActionId: 'rx-studio-safe', status: 'continued', spec },
                        { name: '停做测试乙', prescriptionActionId: 'rx-studio-stop', status: 'stopped', spec }
                    ]
                }];
                const rx = window.planPolicy.buildPlanPolicyContext({ db: data.db, targetDate: today }).allPrescriptionActions.find((row) => row.prescriptionActionId === 'rx-studio-safe');
                data.db.dailyPlans = [
                    { id: 'today-plan-studio', date: today, type: 'rehab', title: '单日真实计划', items: [
                        { id: 'warmup', name: '热身验收动作', category: 'warmup', status: 'todo', spec },
                        { id: 'safe', name: '计时测试甲', category: 'main', status: 'todo', spec, prescriptionActionId: 'rx-studio-safe',
                            prescriptionDose: window.planPolicy.prescriptionDoseSnapshot(rx) },
                        { id: 'blocked', name: '停做测试乙', category: 'main', status: 'todo', spec, prescriptionActionId: 'rx-studio-stop' },
                        { id: 'pending', name: '需要补时长', category: 'main', status: 'todo', spec: { ...spec, work: 0 }, invalidSpec: true },
                        { id: 'done', name: '已完成任务甲', category: 'cooldown', status: 'done', spec }
                    ] },
                    { id: 'tomorrow-plan-studio', date: tomorrow, type: 'rehab', title: '下一天真实计划',
                        items: [{ id: 'future', name: '将来训练任务', category: 'main', status: 'todo', spec }] }
                ];
                data.ensurePlanBootstrap();
                await data.saveAndBackup();
                const host = document.createElement('div');
                host.id = 'fixture-plan-studio-host';
                document.body.prepend(host);
                window.__planStudioRequests = [];
                window.__mountStudio = (selection = {}) => {
                    window.__planStudio = mountPlanStudio(host, {
                        data, policy: window.planPolicy, ...selection,
                        onBack(current) { window.__lastPlanStudio = current; window.__planStudio.unmount(); },
                        async onAction(action) {
                            window.__planStudioRequests.push(action);
                            if (action.kind === 'task') {
                                window.__studioStarted = await data.runPlanTask(action.planId, action.taskId, { queueFollowup: false });
                                if (window.__studioStarted) window.__planStudio.unmount();
                            } else if (action.kind === 'edit') await data.openPlanTaskEdit(action.planId, action.taskId);
                            else if (action.kind === 'add') await data.openAddPlanTaskModal(action.planId);
                            else if (action.kind === 'menu') await data.openPlanTaskMenu(action.planId, action.taskId);
                        }
                    });
                };
                window.__mountStudio();
                return { today, tomorrow };
            });
            const studio = page.locator('.v7-plan-studio');
            const snapshot = () => page.evaluate(async () => JSON.stringify((await window.storageIdb.get(window.data.DB_KEY)).dailyPlans));
            const before = await snapshot();
            assert.equal(await studio.locator('.v7-plan-studio-week-days button').count(), 7);
            await studio.getByRole('tab', { name: '周计划' }).press('End');
            assert.equal(await studio.getByRole('tab', { name: '单日训练' }).getAttribute('aria-selected'), 'true');
            await studio.getByRole('tab', { name: '周计划' }).tap();
            const tomorrow = studio.getByRole('button', { name: new RegExp('^' + fixture.tomorrow + ' ') });
            if (!(await tomorrow.count())) await studio.getByRole('button', { name: '下一周' }).tap();
            await tomorrow.tap();
            await studio.getByRole('button', { name: '查看单日' }).tap();
            await studio.getByRole('heading', { name: '下一天真实计划' }).waitFor();
            assert.equal(await studio.getByRole('button', { name: '开始', exact: true }).count(), 0);
            if (viewport.width > 800) await page.setViewportSize({ width: 1180, height: 820 });
            await studio.getByRole('button', { name: '今天', exact: true }).tap();
            const row = (id) => studio.locator('[data-plan-studio-task="' + id + '"]');
            assert.equal(await row('safe').getAttribute('data-plan-studio-state'), 'ready');
            assert.match(await row('safe').innerText(), /12 秒/);
            assert.equal(await row('blocked').getAttribute('data-plan-studio-state'), 'stopped');
            assert.equal(await row('blocked').locator('button').count(), 0);
            assert.equal(await row('pending').getByRole('button', { name: '开始' }).count(), 0);
            assert.equal(await studio.getByRole('button', { name: '连续训练' }).count(), 0);
            assert.equal(await row('done').isVisible(), false);
            await studio.locator('details summary').tap();
            assert.equal(await row('done').isVisible(), true);
            await studio.getByRole('button', { name: '返回', exact: true }).tap();
            await studio.waitFor({ state: 'detached' });
            const selection = await page.evaluate(() => window.__lastPlanStudio);
            assert.deepEqual(selection, { date: fixture.today, view: 'day' });
            assert.equal(await snapshot(), before, 'navigation and folding were read-only');
            assert.equal(await page.locator('#planWeeklySheet').isVisible(), false);
            await page.evaluate(() => window.__mountStudio(window.__lastPlanStudio));
            await row('safe').getByRole('button', { name: '开始', exact: true }).tap();
            await page.waitForFunction(() => typeof window.__studioStarted === 'boolean');
            const result = await page.evaluate(() => ({
                started: window.__studioStarted, notices: window.__studioNotices, request: window.__planStudioRequests
            }));
            assert.equal(result.started, true, JSON.stringify(result));
            await page.waitForFunction(() => window.data.activeRun?.taskId === 'safe' && window.trainingRuntime.getSession());
            const launch = await page.evaluate(() => {
                const session = window.trainingRuntime.getSession();
                const phase = session.phases.find((event) => event.kind === 'work');
                return { plan: window.data.activeRun.planId, task: window.data.activeRun.taskId, actualSec: phase.durationSec, requests: window.__planStudioRequests };
            });
            assert.equal(launch.plan, 'today-plan-studio');
            assert.equal(launch.task, 'safe');
            assert.equal(launch.actualSec, 12);
            assert.deepEqual(launch.requests, [{ kind: 'task', planId: 'today-plan-studio', date: fixture.today, taskId: 'safe' }]);
            assert.deepEqual(errors, []);
            assert.deepEqual(external, []);
            await context.close();
        }
    } finally { await browser.close(); }
});
