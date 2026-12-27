import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

/* global data, theme */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(root, '../../..');
const evidenceRoot = path.join(root, '.tmp', 'v7-records');

async function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = typeof address === 'object' && address ? address.port : 0;
            server.close(() => resolve(port));
        });
    });
}

function mimeFor(file) {
    if (file.endsWith('.html')) return 'text/html; charset=utf-8';
    if (file.endsWith('.js') || file.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
    if (file.endsWith('.css')) return 'text/css; charset=utf-8';
    if (file.endsWith('.json') || file.endsWith('.webmanifest')) return 'application/json; charset=utf-8';
    if (file.endsWith('.svg')) return 'image/svg+xml';
    if (file.endsWith('.png')) return 'image/png';
    if (file.endsWith('.woff2')) return 'font/woff2';
    return 'application/octet-stream';
}

async function startServer() {
    const server = createServer(async (req, res) => {
        try {
            const rawUrl = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(rawUrl.pathname === '/' ? '/index.html' : rawUrl.pathname);
            const resolved = path.resolve(root, `.${pathname}`);
            if (!resolved.startsWith(root)) throw new Error('forbidden');
            const info = await stat(resolved);
            if (!info.isFile()) throw new Error('not found');
            res.writeHead(200, { 'content-type': mimeFor(resolved), 'cache-control': 'no-store' });
            createReadStream(resolved).pipe(res);
        } catch {
            res.writeHead(404);
            res.end('Not found');
        }
    });
    const port = await freePort();
    await new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(undefined)));
    return { server, base: `http://127.0.0.1:${port}` };
}

function loadPlaywright() {
    const candidates = [path.join(root, 'node_modules', 'playwright', 'package.json'), path.join(repoRoot, 'node_modules', 'playwright', 'package.json')];
    for (const pkg of candidates) {
        if (!existsSync(pkg)) continue;
        return createRequire(pkg)('playwright');
    }
    return createRequire(path.join(root, 'package.json'))('playwright');
}

async function openRecords(browser, base, viewport, route = '/records') {
    const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error' && message.location().url.startsWith(base)) errors.push(message.text());
    });
    await page.goto(base + '/index.html#' + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('#records[data-tide-records-ready="true"]').waitFor();
    return { context, page, errors };
}

async function navMetrics(page) {
    return page.evaluate(() => {
        const nav = document.querySelector('#records .tr-tabs');
        const active = nav?.querySelector('button[aria-selected="true"]');
        const style = nav && getComputedStyle(nav);
        return {
            height: nav?.getBoundingClientRect().height || 0,
            button: active?.getBoundingClientRect().height || 0,
            padding: style?.padding || '',
            border: style?.borderBottomWidth || ''
        };
    });
}

test('V7 Records default route renders Tide date, trend, rhythm and stable real subviews', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    const { browser } = await launchAuditBrowser(loadPlaywright().chromium);
    try {
        const { context, page, errors } = await openRecords(browser, http.base, { width: 390, height: 844 });
        await page.evaluate(() => {
            theme.setPreset('green');
            theme.setMode('light');
            const today = data.logicalDateKey();
            const names = ['肩关节稳定训练', '低强度有氧', '下肢稳定训练', '胸椎活动训练', '全身力量训练'];
            const durations = [1200, 1800, 2100, 1500, 2400];
            (/** @type {any} */ (data.db)).history = names.map((name, index) => {
                const date = data.dateFromKey(today);
                date.setDate(date.getDate() + index - 4);
                return {
                    id: 'v7-record-' + index,
                    date: data.dateKey(date),
                    duration: durations[index],
                    type: index === 1 ? 'cardio' : 'strength',
                    actions: [{ name }],
                    cardio: index === 1 ? { calories: 180 } : undefined,
                    updatedAt: Date.now() + index
                };
            });
            data.renderRecordsPage();
        });
        await page.locator('#records [data-rc-metric="training"]').tap();
        await page.waitForFunction(() => document.querySelectorAll('#records .tr-chart circle').length === 5);
        const green = await page.evaluate(() => {
            const box = selector => document.querySelector(selector)?.getBoundingClientRect();
            return {
                title: document.querySelector('#records .tr-title')?.textContent,
                dateHeight: box('#records .tr-date')?.height || 0,
                dateTouchHeight: box('#records .tr-picker input')?.height || 0,
                dateBottom: box('#records .tr-date')?.bottom || 0,
                heroY: box('#records .tr-hero')?.y || 0,
                heroBottom: box('#records .tr-hero')?.bottom || 0,
                trendY: box('#records .tr-chart svg')?.y || 0,
                trendHeight: box('#records .tr-chart svg')?.height || 0,
                buttonHeight: box('#records [data-rc-shift="-1"]')?.height || 0,
                rowHeight: box('#records .tr-side [data-rc-day]')?.height || 0,
                overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth
            };
        });
        assert.equal(green.title, '记录');
        assert.ok(green.dateHeight >= 38 && green.dateTouchHeight >= 44 && green.buttonHeight >= 44 && green.rowHeight >= 44);
        assert.ok(green.heroY > green.dateBottom && green.heroBottom <= 480);
        assert.ok(green.trendY > green.heroBottom && green.trendHeight >= 72);
        assert.ok(green.overflow <= 1);
        assert.equal(await page.locator('#records .tr-side [data-rc-day]').count(), 5);
        assert.equal(await page.locator('#recordsOverview, #recordsContent, #healthSwipeDeck').count(), 0);
        await page.locator('#records [data-rc-period="month"]').tap();
        await page.locator('#records [data-rc-period="month"][aria-pressed="true"]').waitFor();
        await page.screenshot({ path: path.join(evidenceRoot, 'records-overview-390x844.png') });

        const chart = page.locator('#records .tr-chart polyline');
        const oldLine = await chart.elementHandle();
        const greenStroke = await chart.evaluate(element => getComputedStyle(element).stroke);
        await page.evaluate(() => theme.setPreset('purple'));
        await page.waitForFunction(stroke => {
            const line = document.querySelector('#records .tr-chart polyline');
            return line && getComputedStyle(line).stroke !== stroke;
        }, greenStroke);
        assert.equal(await oldLine?.evaluate(element => element.isConnected), true);
        await oldLine?.dispose();

        const baseline = await navMetrics(page);
        assert.ok(baseline.button >= 44);
        await page.locator('#tr-tab-diet').tap();
        await page.locator('#tr-tab-diet[aria-selected="true"]').waitFor();
        assert.equal(await page.getByRole('heading', { name: '当天饮食明细' }).isVisible(), true);
        assert.equal(await page.getByRole('heading', { name: '近期趋势观察' }).count(), 0);
        assert.deepEqual(await navMetrics(page), baseline);
        await page.getByRole('heading', { name: '当天饮食明细' }).tap();
        assert.equal(await page.locator('#tr-tab-diet').getAttribute('aria-selected'), 'true');
        await page.locator('#tr-tab-weight').tap();
        await page.locator('#tr-tab-weight[aria-selected="true"]').waitFor();
        assert.deepEqual(await navMetrics(page), baseline);
        await page.locator('#tr-tab-overview').tap();
        await page.locator('#tr-tab-overview[aria-selected="true"]').waitFor();
        assert.equal(await page.locator('#records .tr-title').textContent(), '记录');
        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise(resolve => http.server.close(resolve));
    }
});

test('Records touch: single Tide subnav, no stashed legacy content, full history and cold deep link', async () => {
    const http = await startServer();
    const { browser } = await launchAuditBrowser(loadPlaywright().chromium);
    try {
        for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1180, height: 820 }]) {
            const { context, page, errors } = await openRecords(browser, http.base, viewport);
            try {
                await page.evaluate(() => {
                    (/** @type {any} */ (data.db)).history = Array.from({ length: 6 }, (_, index) => ({
                        id: 'records-touch-' + index,
                        date: data.logicalDateKey() + ' 08:00',
                        duration: 600,
                        type: 'strength',
                        actions: [{ name: '合成训练' }],
                        updatedAt: Date.now() + index
                    }));
                    data.renderRecordsPage();
                });
                const tab = view => page.locator('#tr-tab-' + view);
                await page.locator('#records .tr-ledger small').first().tap();
                assert.equal(await page.evaluate(() => location.hash), '#/records');
                assert.equal(await page.locator('#records [role="tablist"]').count(), 1);
                assert.equal(await page.locator('#records [role="tab"]').count(), 5);
                assert.equal(await page.locator('#records .tr-ledger dd').count(), 3);

                await tab('weight').tap();
                await page.waitForURL(/#\/records\/weight$/);
                const trendCard = page.locator('#records .tr-section').filter({ has: page.getByRole('heading', { name: '体重变化趋势', exact: true }) });
                await trendCard.waitFor();
                const weightCard = await trendCard.elementHandle();
                assert.ok(weightCard);
                await trendCard.getByRole('heading', { name: '体重变化趋势' }).tap();
                assert.equal(await weightCard.evaluate(element => element.isConnected), true);
                await weightCard.dispose();
                assert.equal(await trendCard.locator('.tr-weight-figure').count(), 1);
                assert.equal(await page.getByRole('heading', { name: '体重记录账本', exact: true }).count(), 1);
                assert.equal(await page.getByRole('heading', { name: '阶段指标与参考', exact: true }).count(), 1);
                assert.equal(await page.locator('#records .weight-trend-card, #records .weight-record-card').count(), 0);

                await tab('training').tap();
                await page.waitForURL(/#\/records\/training$/);
                await page.locator('#tr-tab-training[aria-selected="true"]').waitFor();
                await page.locator('#tr-panel[aria-busy="false"] [data-rc-delete-kind="history"]').first().waitFor();
                assert.equal(await page.locator('#records .tr-main [data-rc-delete-kind="history"]').count(), 6);
                await page.getByRole('button', { name: /查看全部记录/ }).tap();
                await page.waitForURL(/#\/records\/calendar$/);
                await page.locator('#tr-tab-calendar[aria-selected="true"]').waitFor();
                await page.locator('#records .tr-day-archive [data-rc-detail]').first().waitFor();
                assert.equal(await page.locator('#records .tr-day-archive [data-rc-detail]').count(), 6);

                await tab('overview').tap();
                await page.waitForURL(/#\/records$/);
                await page.locator('#tr-tab-overview[aria-selected="true"]').waitFor();
                assert.equal(await page.locator('#records .record-tabs, #recordsOverview, #recordsContent, #healthSwipeDeck').count(), 0);

                if (viewport.width === 390) {
                    await page.evaluate(() => (/** @type {any} */ (window)).rehabV7.dispose());
                    await page.evaluate(() => data.renderRecordsPage());
                    assert.equal(await page.locator('#recordsTideRoot > *').count(), 0);
                    assert.equal(await page.locator('#records .record-tab').count(), 0);
                    await page.goto(http.base + '/index.html#/records/diet');
                    await page.reload();
                    await page.locator('#tr-tab-diet[aria-selected="true"]').waitFor();
                    assert.equal(await page.getByRole('heading', { name: '当天饮食明细' }).isVisible(), true);
                }
                assert.deepEqual(errors, []);
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
        await new Promise(resolve => http.server.close(resolve));
    }
});

test('Device inbox refresh preserves an edited exercise note while displaying structured heart rate', async () => {
    const http = await startServer();
    const { browser } = await launchAuditBrowser(loadPlaywright().chromium);
    try {
        const { context, page, errors } = await openRecords(browser, http.base, { width: 390, height: 844 }, '/records/training');
        try {
            await page.evaluate(() => {
                const today = data.logicalDateKey();
                (/** @type {any} */ (data.db.health)).exerciseLogs = [{
                    id: 'synthetic-device-walk', date: today, type: 'walk', customName: '步行', name: '步行',
                    source: 'heytap-health', sourceId: 'heytap:e:synthetic', minutes: 15, duration: 15,
                    distance: 2, calories: 100, note: '初始备注', updatedAt: 1
                }];
                data.renderRecordsPage();
            });
            await page.getByRole('button', { name: '编辑运动记录' }).click();
            const editor = page.locator('input[oninput="data._editingExerciseDraft.note=this.value"]');
            await editor.fill('自定义测试备注');
            await page.evaluate(() => data.saveEditManualExercise('synthetic-device-walk'));
            await page.getByText(/自定义测试备注/).first().waitFor();
            const result = await page.evaluate(async () => {
                const { checkHealthBridgeInbox } = await import(location.origin + '/src/features/records/tide-health-import.js');
                const row = data.db.health.exerciseLogs[0];
                const payload = JSON.stringify({
                    schema: 'rehab-health-bridge-v1', sourceApp: 'heytap-health',
                    exportedAt: new Date().toISOString(), users: [], weights: [],
                    workouts: [{ sourceId: row.sourceId, date: row.date, sportType: 'walk', sportName: '步行',
                        durationMin: 30, distanceMeters: 5000, caloriesKcal: 250, avgHeartRate: 103 }]
                });
                const facade = {
                    db: data.db, cfg: { mode: 'webdav', solSyncSpace: 'isolated-v2' },
                    save: () => {}, saveAndBackup: () => {}, renderHistory: () => {}
                };
                const host = {
                    data: facade, navigator: { onLine: true },
                    sync: { syncReq: async (_method, file) => file.includes('heytap')
                        ? new Response(payload, { status: 200 }) : new Response(null, { status: 404 }) },
                    dispatchEvent: event => window.dispatchEvent(event), CustomEvent
                };
                facade.db.prefs.healthBridge = { mode: 'auto', autoPullInbox: true };
                const first = await checkHealthBridgeInbox({ host, data: facade, force: true });
                const second = await checkHealthBridgeInbox({ host, data: facade, force: true });
                data.renderRecordsPage();
                return { first, second, row, count: data.db.health.exerciseLogs.length };
            });
            assert.equal(result.first.totalAdded, 1);
            assert.equal(result.second.totalAdded, 0);
            assert.equal(result.row.note, '自定义测试备注');
            assert.equal(result.row.minutes, 15);
            assert.equal(result.row.importedMetrics.avgHeartRate, 103);
            assert.equal(result.count, 1);
            const display = page.locator('.tr-row').filter({ hasText: '自定义测试备注' });
            await display.first().waitFor();
            assert.match(await display.first().textContent(), /均心率 103/);
            await page.getByRole('button', { name: '编辑运动记录' }).click();
            assert.equal(await editor.inputValue(), '自定义测试备注');
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    } finally {
        await browser.close();
        await new Promise(resolve => http.server.close(resolve));
    }
});

test('Daily activity card separates source and missing values, retains detail after refresh', async () => {
    const http = await startServer();
    const { browser } = await launchAuditBrowser(loadPlaywright().chromium);
    try {
        for (const viewport of [{width: 390, height: 844}, {width: 820, height: 1180}]) {
            const { context, page, errors } = await openRecords(browser, http.base, viewport, '/records/training');
            try {
                const card = page.locator('.tr-section').filter({has: page.getByRole('heading', {name:'每日活动', exact:true})});
                await page.getByRole('heading', {name:'当天训练记录', exact:true}).waitFor();
                assert.equal(await card.count(), 0, 'no wearable history: no empty card');
                await page.evaluate(() => {
                    const health = /** @type {any} */ (data.db.health);
                    health.exerciseLogs = [{id:'watch-history',date:'2020-01-01',source:'zepp-life',type:'walk',minutes:15,deleted:true}];
                    data.renderRecordsPage();
                });
                await page.waitForTimeout(100);
                assert.equal(await card.count(), 0, 'deleted wearable record is not wearable history');
                await page.evaluate(() => {
                    (/** @type {any} */ (data.db.health)).exerciseLogs[0].deleted = false;
                    data.renderRecordsPage();
                });
                await card.getByText('当天暂无同步数据，不代表活动量为零。').waitFor();
                assert.deepEqual(await card.locator('dd').allTextContents(), ['—','—','—']);
                await page.evaluate(() => {
                    theme.setMode('light');
                    const day = data.logicalDateKey();
                    (/** @type {any} */ (data.db.health)).dailyActivity = [
                        {id:'a', sourceId:'a', source:'zepp-life', date:day, steps:0, distanceMeters:1500, updatedAt:2},
                        {id:'b', sourceId:'b', source:'heytap-health', date:day, steps:800, walkingAvgHeartRate:104, floors:2, activeCaloriesKcal:200, updatedAt:1}
                    ];
                    data.renderRecordsPage();
                });
                await card.getByRole('button',{name:'Zepp Life'}).waitFor();
                assert.deepEqual(await card.locator('[data-rc-activity-source]').allTextContents(), ['欢太健康','Zepp Life']);
                await card.getByRole('button',{name:'Zepp Life'}).click();
                await card.getByText('0',{exact:true}).waitFor();
                assert.deepEqual(await card.locator('dd').allTextContents(), ['0','—','—']);
                await card.getByRole('button',{name:'更多数据'}).click();
                await card.getByText('1.50',{exact:true}).waitFor();
                assert.deepEqual(await card.locator('dd').allTextContents(), ['0','—','—','1.50']);
                await card.getByRole('button',{name:'欢太健康'}).click();
                await card.getByText('800',{exact:true}).waitFor();
                assert.deepEqual(await card.locator('dd').allTextContents(), ['800','104','2','200']);
                assert.match(await card.textContent(), /设备估算不叠加/);
                await page.evaluate(() => {
                    (/** @type {any} */ (data.db.health)).dailyActivity[1].steps = 900;
                    (/** @type {any} */ (data.db.health)).dailyActivity[0].updatedAt = Date.now();
                    window.dispatchEvent(new CustomEvent('rehab:health-imported'));
                    theme.setMode('dark');
                });
                await card.getByText('900',{exact:true}).waitFor();
                assert.equal(await card.getByRole('button',{name:'收起'}).getAttribute('aria-expanded'),'true');
                assert.equal(await card.getByRole('button',{name:'欢太健康'}).getAttribute('aria-pressed'),'true');
                assert.deepEqual(await card.locator('[data-rc-activity-source]').allTextContents(), ['欢太健康','Zepp Life']);
                assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
                await card.screenshot({path: '/tmp/rehab-daily-activity-' + viewport.width + '.png'});
                await page.locator('[data-rc-shift="-1"]').click();
                await card.getByText('当天暂无同步数据，不代表活动量为零。').waitFor();
                assert.deepEqual(await card.locator('dd').allTextContents(), ['—','—','—']);
                assert.deepEqual(errors, []);
            } finally { await context.close(); }
        }
    } finally {
        await browser.close();
        await new Promise(resolve => http.server.close(resolve));
    }
});

test('Imported daily-only bridge snapshot persists across native reload without duplicating workouts or calories', async () => {
    const http = await startServer();
    const { browser } = await launchAuditBrowser(loadPlaywright().chromium);
    try {
        const { context, page, errors } = await openRecords(browser, http.base, { width: 390, height: 844 }, '/records/weight');
        try {
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb' && !window.data._storageMigrationPromise, null, { timeout: 20000 });
            const day = await page.evaluate(() => data.logicalDateKey());
            const upload = async (steps, exportedAt, distanceMeters) => {
                await page.locator('#records [data-rc-action="import-health"]').first().click();
                const file = page.locator('#thHealthFileInput');
                await file.waitFor({state: 'attached'});
                const row = { date: day, sourceId: 'zepp:d:' + day, steps, ...(distanceMeters === undefined ? {} : { distanceMeters }) };
                await file.setInputFiles({name: 'zepp-device-fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
                    schema: 'rehab-health-bridge-v1', sourceApp: 'zepp-life', exportedAt, users: [], weights: [], workouts: [], dailyActivity: [row]
                }))});
                const confirm = page.getByRole('button', {name:'确认合并入库', exact:true});
                await confirm.waitFor();
                await confirm.click();
                await page.locator('#tideHealthImportDialog').waitFor({state:'hidden'});
                await page.evaluate(async () => { await data.flush({sync:false}); });
            };
            const before = await page.evaluate(() => ({ exercises: data.db.health.exerciseLogs.length, weights: data.db.health.weights.length }));
            await upload(1234, day + 'T08:00:00Z', 876);
            await upload(2345, day + 'T09:00:00Z', undefined);
            await page.reload({ waitUntil:'domcontentloaded' });
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb' && !window.data._storageMigrationPromise);
            await page.locator('#tr-tab-training').click();
            const card = page.locator('.tr-section').filter({has: page.getByRole('heading', {name:'每日活动', exact:true})});
            await card.getByText('2345',{exact:true}).waitFor();
            await card.getByRole('button',{name:'更多数据'}).click();
            await card.getByText('0.88',{exact:true}).waitFor();
            assert.deepEqual(await card.locator('dd').allTextContents(), ['2345','—','—','0.88']);
            const after = await page.evaluate(() => {
                const health = /** @type {any} */ (data.db.health);
                return { exercises: health.exerciseLogs.length, weights: health.weights.length, rows: health.dailyActivity };
            });
            assert.equal(after.exercises, before.exercises);
            assert.equal(after.weights, before.weights);
            assert.equal(after.rows.length, 1);
            assert.equal(after.rows[0].steps, 2345);
            assert.equal(after.rows[0].distanceMeters, 876);
            assert.equal(after.rows[0].walkingAvgHeartRate, undefined);
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    } finally {
        await browser.close();
        await new Promise(resolve => http.server.close(resolve));
    }
});
