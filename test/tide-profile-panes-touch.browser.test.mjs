// @ts-nocheck
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const f = path.resolve(root, pathname.slice(1) || 'index.html');
    const rel = path.relative(root, f);
    if (rel.startsWith('..') || path.isAbsolute(rel) || !existsSync(f) || !statSync(f).isFile()) return res.writeHead(404).end();
    res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream');
    createReadStream(f).pipe(res);
});
let browser, origin;
before(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
    ({ browser } = await launchAuditBrowser(chromium));
});
after(async () => {
    try { await browser?.close(); } finally {
        server.closeAllConnections();
        if (server.listening) await new Promise(resolve => server.close(resolve));
    }
});

const pane = (page, id) => page.locator('#profileTideRoot [data-profile-section="' + id + '"]');
async function go(page, id) {
    await page.locator('#profileTideRoot [data-profile-entry="' + id + '"]:visible').first().tap();
    await pane(page, id).waitFor();
    return pane(page, id);
}
async function home(page) {
    await page.getByRole('button', { name: '返回我的', exact: true }).tap();
    await pane(page, 'home').waitFor();
}
async function boot(width, height) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const outside = [];
    await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        if (['fetch', 'xhr'].includes(route.request().resourceType())) outside.push(route.request().method());
        return route.fulfill({ status: 204 });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(12000);
    await page.goto(origin + '/index.html#/profile');
    await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb');
    await pane(page, 'home').waitFor();
    if (process.env.TIDE_PROFILE_PANE_CAPTURE === '1') {
        await page.evaluate(() => { window.theme.setPreset('tide'); window.theme.setMode('light'); });
    }
    return { page, context, errors, outside };
}
async function alertAction(page, trigger, pattern) {
    const dialog = page.waitForEvent('dialog').then(async d => {
        assert.match(d.message(), pattern);
        await d.accept();
    });
    await Promise.all([trigger.tap(), dialog]);
}
async function shot(page, name) {
    if (process.env.TIDE_PROFILE_PANE_CAPTURE !== '1') return;
    const dir = path.join(root, '.tmp', 'tide-profile-panes');
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, name + '.png') });
}
async function sheetGeometry(modal) {
    return modal.evaluate(root => {
        const body = root.querySelector('.md-modal-body');
        const foot = root.querySelector('.tide-pane-savebar');
        const a = body.getBoundingClientRect();
        const b = foot.getBoundingClientRect();
        return b.bottom <= innerHeight + 1 && a.bottom <= b.top + 1 &&
            body.scrollWidth <= body.clientWidth + 1 && b.width <= innerWidth;
    });
}

for (const [width, height] of [[390, 844], [820, 1180], [1180, 820]]) {
    test('Profile inner editors ' + width + '×' + height + ': real Rx discard and local-only sync', { timeout: 46_000 }, async () => {
        const { page, context, errors, outside } = await boot(width, height);
        try {
            const savedRx = await page.evaluate(() => {
                const d = window.data, week = d.logicalDateKey();
                d.db.health.rehabWeekly = [{
                    id: 'pane-test-rx', rxVersion: 'R8', weekStart: week, visitDate: week,
                    rawText: '隔离验收处方', updatedAt: 102,
                    actions: [{ actionId: 'pane-test-rx-keep', name: '原动作', status: 'dropped', spec: { sets: 1, reps: 1, work: 10, mode: 'hold' } }]
                }];
                d.renderProfilePage();
                return JSON.stringify(d.db.health.rehabWeekly);
            });
            const rxPane = await go(page, 'prescriptions');
            await rxPane.getByRole('button', { name: '录入周处方' }).tap();
            const rx = page.locator('#rehabWeeklySheet[data-tide-pane="rx-editor"]');
            await rx.waitFor();
            assert.equal(await rx.locator('#rehabSaveBtn').count(), 1);
            assert.equal(await rx.locator('#rehabSaveBtn').isVisible(), false);
            assert.equal(await sheetGeometry(rx), true);
            await shot(page, 'rx-' + width + 'x' + height);
            await rx.locator('#rehabPrescriptionText').fill('这是尚未确认的测试草稿，不应写入原处方。');
            await rx.getByRole('button', { name: '关闭', exact: true }).tap();
            await rx.getByRole('region', { name: '未保存的更改' }).waitFor();
            await rx.getByRole('button', { name: '继续编辑' }).tap();
            assert.match(await rx.locator('#rehabPrescriptionText').inputValue(), /尚未确认/);
            await rx.getByRole('button', { name: '取消', exact: true }).tap();
            await rx.getByRole('button', { name: '放弃更改' }).tap();
            await rx.waitFor({ state: 'hidden' });
            assert.equal(await page.evaluate(() => JSON.stringify(window.data.db.health.rehabWeekly)), savedRx);
            await home(page);

            const externalBefore = outside.length;
            const syncPane = await go(page, 'sync');
            const form = syncPane.locator('#profileSettings [data-tide-pane="sync"]');
            await form.getByLabel('同步方式').selectOption('webdav');
            await form.locator('#davUrl').fill('https://never-send.invalid/dav');
            assert.equal(await page.evaluate(() => window.data.cfg.mode), 'none');
            await form.getByLabel('同步方式').selectOption('none');
            const save = form.getByRole('button', { name: /保存同步配置/ });
            assert.equal(await form.locator('.tide-pane-savebar button[onclick="sync.saveConfig()"]').count(), 1);
            await alertAction(page, save, /本地保存/);
            assert.equal(await page.evaluate(() => window.data.cfg.mode), 'none');
            assert.equal(await form.locator('#webdavFields').isVisible(), false);
            assert.equal(await form.locator('#syncLegacyActions').isVisible(), false);
            assert.equal(await form.locator('#syncIsolatedActions').isVisible(), false);
            await shot(page, 'sync-' + width + 'x' + height);
            assert.equal(outside.length, externalBefore);
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    });
}

test('Profile Rx sheet ignores a closed request resolving or rejecting during a new entry', { timeout: 48_000 }, async () => {
    const { page, context, errors, outside } = await boot(390, 844);
    try {
        const rxPane = await go(page, 'prescriptions');
        const open = () => rxPane.getByRole('button', { name: '录入周处方' }).tap();
        const modal = page.locator('#rehabWeeklySheet[data-tide-pane="rx-editor"]');
        const raw = modal.locator('#rehabPrescriptionText');
        const parse = modal.locator('#rehabParseBtn');
        const outsideAtStart = outside.length;
        const before = await page.evaluate(() => JSON.stringify(window.data.db.health.rehabWeekly));
        await page.waitForFunction(() => typeof window.ai?.runJson === 'function');
        await page.evaluate(() => {
            window.__rxHeld = [];
            window.ai.runJson = request => new Promise((resolve, reject) => {
                window.__rxHeld.push({ resolve, reject, retry: request.onRetry });
            });
        });
        const drop = async () => {
            await modal.getByRole('button', { name: '取消', exact: true }).tap();
            await modal.getByRole('button', { name: '放弃更改' }).tap();
            await modal.waitFor({ state: 'hidden' });
        };
        for (const rejected of [false, true]) {
            const base = rejected ? 2 : 0;
            await open();
            await raw.fill('旧编辑器，尚未确认。');
            await parse.tap();
            await page.waitForFunction(count => window.__rxHeld.length === count, base + 1);
            await drop();
            await open();
            await raw.fill('新编辑器独立内容。');
            await parse.tap();
            await page.waitForFunction(count => window.__rxHeld.length === count, base + 2);

            await page.evaluate(({ index, rejected }) => {
                const held = window.__rxHeld[index];
                held.retry?.();
                if (rejected) held.reject(new Error('旧请求失败，不应在新表单显示'));
                else held.resolve({ value: { actions: [{ name: '旧动作', status: 'new', confidence: 99 }] } });
            }, { index: base, rejected });
            assert.equal(await parse.isDisabled(), true, 'Old finally must not re-enable the new in-flight parse');
            assert.equal(await page.evaluate(() => window.data._rehabWeeklyDraft), null);
            assert.equal(await modal.locator('#rehabParseStatus').getAttribute('data-state'), 'busy');
            assert.match(await modal.locator('#rehabParseStatus').textContent(), /正在让 AI 解析/);
            await page.evaluate(index => window.__rxHeld[index].resolve({ value: {
                actions: [{ name: '新动作', status: 'new', confidence: 99, spec: { sets: 1, reps: 6, work: 0, mode: 'reps' } }]
            } }), base + 1);
            await modal.locator('#rehabStepDiff[open]').getByText('新动作', { exact: true }).waitFor();
            assert.equal(await parse.isDisabled(), false);
            assert.equal(await modal.locator('#rehabSaveBtn').isVisible(), false);
            assert.match(await raw.inputValue(), /新编辑器/);
            assert.deepEqual(await page.evaluate(() => window.data._rehabWeeklyDraft.actions.map(a => a.name)), ['新动作']);
            if (!rejected) {
                await modal.locator('#rehabStepCommit > summary').tap();
                assert.equal(await modal.locator('.tide-pane-savebar #rehabSaveBtn:visible').count(), 1);
                await shot(page, 'rx-review-390x844');
            }
            await drop();
            assert.equal(await page.evaluate(() => JSON.stringify(window.data.db.health.rehabWeekly)), before);
        }
        assert.equal(outside.length, outsideAtStart);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Profile health save preserves exact-ID provenance on reload, never copies a deleted namesake', { timeout: 40_000 }, async () => {
    const { page, context, errors } = await boot(390, 844);
    try {
        await page.evaluate(() => {
            const d = window.data;
            d.db.health.profile = {
                ...(d.db.health.profile || {}), age: 31,
                conditions: [
                    { id: 'test-keep', label: '隔离医生来源', source: 'doctor', addedAt: '2020-01-02', sourceRecordId: 'fixture-only' },
                    { id: 'test-delete', label: '同名合成记录', source: 'rehab', addedAt: '2019-03-04' }
                ]
            };
            d.renderProfilePage();
        });
        const health = await go(page, 'health-profile');
        await health.getByRole('button', { name: '编辑档案' }).tap();
        const sheet = page.locator('#profileModal[data-tide-pane="health-editor"]');
        assert.equal(await sheetGeometry(sheet), true);
        await shot(page, 'health-390x844');
        await sheet.getByLabel('年龄', { exact: true }).fill('42');
        await sheet.locator('details > summary').filter({ hasText: '诊断结果' }).tap();
        await sheet.locator('[data-condition-id="test-delete"]').getByRole('button', { name: /删除此条/ }).tap();
        await sheet.getByRole('button', { name: /添加诊断/ }).tap();
        await sheet.locator('.profile-cond-row[data-condition-id=""] .prof-cond-label').fill('同名合成记录');
        await sheet.getByRole('button', { name: '保存', exact: true }).tap();
        await sheet.waitFor({ state: 'hidden' });
        await page.reload();
        await page.waitForFunction(() => window.data?.db?.health?.profile?.age === 42);
        const list = await page.evaluate(() => window.data.db.health.profile.conditions);
        assert.equal(list.length, 2);
        assert.ok(!list.some(item => item.id === 'test-delete'));
        const exact = list.find(item => item.id === 'test-keep');
        assert.deepEqual([exact.source, exact.addedAt, exact.sourceRecordId], ['doctor', '2020-01-02', 'fixture-only']);
        const namesake = list.find(item => item.label === '同名合成记录');
        assert.ok(namesake.id && namesake.id !== 'test-delete');
        assert.equal(namesake.source, undefined);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Profile body goal uses compact real time and frequency fields and saves a five-day choice', { timeout: 40_000 }, async () => {
    const { page, context, errors, outside } = await boot(390, 844);
    try {
        await page.evaluate(() => {
            window.data.db.health.height = 175;
            window.ai.bodyGoalPlan = async input => {
                window.__tideBodyInput = input;
                return { value: { custom: { days: 5, feasibility: 'feasible', dailyCal: 1840,
                    proteinGoal: 108, carbGoal: 180, fatGoal: 65, deficit: 180 } } };
            };
        });
        const goal = await go(page, 'goals');
        const form = goal.locator('#profileContent[data-tide-pane="goals"]');
        const time = form.locator('.tide-pane-budget-grid #planTrainMin');
        const frequency = form.locator('.tide-pane-budget-grid #planWeeklyFreq');
        await time.waitFor();
        const [a,b] = await Promise.all([time.boundingBox(), frequency.boundingBox()]);
        assert.ok(Math.abs(a.y - b.y) <= 1 && a.x + a.width <= b.x);
        await time.scrollIntoViewIfNeeded();
        await shot(page, 'goal-budget-390x844');
        await time.fill('20');
        await frequency.fill('2');
        await form.locator('#planCurrentWeight').fill('70');
        await form.locator('#planTargetWeight').fill('69.8');
        await form.locator('#planCycleDays').fill('5');
        const requests = outside.length;
        await form.getByRole('button', { name: /AI 预览减重方案/ }).tap();
        await form.locator('#planPreview').waitFor();
        const input = await page.evaluate(() => window.__tideBodyInput);
        assert.deepEqual([input.desiredDurationDays, input.dailyTrainMin, input.weeklyFreq], [5, 20, 2]);
        assert.equal(await page.evaluate(() => !!window.data.db.health.dietGoal), false);
        assert.deepEqual(await page.evaluate(() => {
            const draft = window.data.db.health.bodyPlan.meta;
            return [draft.dailyTrainMin, draft.weeklyFreq];
        }), [undefined, undefined], 'Successful preview preserves its old DB shape, without unconfirmed time/frequency');
        // Returning to the legacy recipe preview must not restore an abandoned input transaction.
        await home(page);
        await go(page, 'goals');
        assert.equal(await time.inputValue(), '30');
        assert.equal(await frequency.inputValue(), '3');
        await form.getByRole('button', { name: '关闭预览' }).tap();
        assert.equal(await page.evaluate(() => window.data._bodyBudgetPreview), null);
        await time.fill('25');
        await frequency.fill('4');
        await form.getByRole('button', { name: /AI 预览减重方案/ }).tap();
        const apply = form.locator('#planPreview [onclick*="applyWeightLossPlan"]');
        await apply.waitFor();
        await alertAction(page, apply, /已应用/);
        await page.evaluate(() => window.data.flush?.());
        await page.reload();
        await page.waitForFunction(() => window.data?.db?.health?.dietGoal?.source === 'user_custom_cycle');
        assert.deepEqual(await page.evaluate(() => {
            const g = window.data.db.health.dietGoal;
            return [g.source, g.desiredDurationDays, g.dailyCal, g.dailyTrainMin, g.weeklyFreq];
        }), ['user_custom_cycle', 5, 1840, 25, 4]);
        assert.equal(await page.locator('#planTrainMin').inputValue(), '25');
        assert.equal(await page.locator('#planWeeklyFreq').inputValue(), '4');
        assert.equal(outside.length, requests);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});
