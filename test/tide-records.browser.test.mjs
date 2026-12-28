// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, stat, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const evidence = path.join(root, '.tmp', 'tide-records');
const origin = 'http://127.0.0.1:18068';
const require = createRequire(new URL('../package.json', import.meta.url));
const contentTypes = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2', '.png': 'image/png'
};

async function sandbox(browser, width, height) {
    const context = await browser.newContext({
        viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, serviceWorkers: 'block'
    });
    const blocked = [];
    await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin || request.method() !== 'GET') {
            blocked.push(request.method() + ' ' + url.origin);
            return route.abort('blockedbyclient');
        }
        const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
        if (!file.startsWith(root + path.sep)) return route.abort('blockedbyclient');
        try {
            if (!(await stat(file)).isFile()) throw new Error('static file missing');
            return route.fulfill({ path: file, contentType: contentTypes[path.extname(file)] || 'application/octet-stream' });
        } catch {
            return route.fulfill({ status: 404, body: 'Not found' });
        }
    });
    const page = await context.newPage();
    const errors = [];
    const consoleErrors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT/.test(message.text())) consoleErrors.push(message.text());
    });
    return { context, page, errors, consoleErrors, blocked };
}

async function ready(page, route = '/records') {
    const url = origin + '/index.html#' + route;
    if (page.url() === url) await page.reload({ waitUntil: 'domcontentloaded' });
    else await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'records' &&
        document.querySelector('#records')?.dataset.tideRecordsReady === 'true');
}

async function seed(page) {
    return page.evaluate(() => {
        const data = window.data;
        const date = data.logicalDateKey();
        const daysAgo = n => {
            const day = data.dateFromKey(date);
            day.setDate(day.getDate() - n);
            return data.dateKey(day);
        };
        const previous = daysAgo(1);
        const older = daysAgo(2);
        const health = data.db.health;
        health.weights = [
            { id: 'tide-qa-weight1', date: older, weight: 71.8, updatedAt: 1 },
            { id: 'tide-qa-weight2', date: previous, weight: 71.2, updatedAt: 2 },
            { id: 'tide-qa-weight3', date, weight: 70.7, updatedAt: 3 }
        ];
        health.foodLogs = [
            { id: 'tide-qa-food1', date: previous, meal: 'dinner', name: '昨天测试餐', grams: 100, cal: 340, pro: 20, carb: 39, fat: 11, updatedAt: 4 },
            { id: 'tide-qa-food2', date, meal: 'lunch', name: '今日测试餐', grams: 110, cal: 521, pro: 33, carb: 55, fat: 9, updatedAt: 5 }
        ];
        health.exerciseLogs = [
            { id: 'tide-qa-ex', date: previous, type: 'walk', minutes: 27, note: '历史步行', calories: 101, updatedAt: 6 }
        ];
        health.dietGoal = { goalType: 'loss', dailyCal: 1800, targetWeight: 68, proteinGoal:150, carbGoal:120, fatGoal:50 };
        data.db.dailyPlans = [{ id: 'records-qa-plan', date, items: [
            { id: 'records-qa-item', name: '体感记录', feedback: { painScore: 0, rpe: 3, submittedAt: 7 } }
        ] }];
        health.reports = [];
        data.db.history = [{
            id: 'tide-qa-h', dayKey: date, date: date + ' 09:30',
            type: 'strength', duration: 900, sessionId: 'tide-qa-session',
            actions: [{ name: '测试训练', sets: 3, reps: 8 }],
            actualSets: [], updatedAt: 7
        }];
        data.renderRecordsPage();
        return { date, previous };
    });
}

const rootSelector = '#recordsTideRoot';
const tabs = (page, key) => page.locator(rootSelector + ' [data-rc-view="' + key + '"]');
const quick = (page, key) => page.locator(rootSelector + ' .tr-hero [data-rc-action="' + key + '"]');
const hero = page => page.locator(rootSelector + ' .tr-hero');
const dateInput = page => page.locator('#tideRecordsDate');
async function assertOfflineGlyphs(page) {
    const names=new Set((await readFile(path.join(root,'assets','material-symbols-icons.txt'),'utf8')).trim().split(','));
    const visible=await page.locator('#recordsTideRoot .material-symbols-rounded:visible, #dietModal:not(.hidden) .material-symbols-rounded:visible').evaluateAll(nodes=>nodes.map(el=>el.textContent.trim()));
    assert.deepEqual(visible.filter(name=>!names.has(name)),[],'every visible Material ligature must be in offline subset');
}


async function hasText(locator, expected) {
    await locator.filter({ hasText: expected }).first().waitFor({ state: 'visible' });
}

async function touchNav(page, key) {
    await tabs(page, key).tap();
    await page.waitForFunction(view => document.getElementById('tr-tab-' + view)?.getAttribute('aria-selected') === 'true', key);
}

async function assertSeparateActions(group, count) {
    const actionRects = await group.locator('button').evaluateAll(buttons => buttons.map(button => {
        const { left, right, top, bottom, width, height } = button.getBoundingClientRect();
        return { left, right, top, bottom, width, height };
    }));
    assert.equal(actionRects.length, count);
    assert.ok(actionRects.every(rect => rect.height >= 44 && rect.width >= 44));
    for (let i = 1; i < actionRects.length; i++) {
        const a = actionRects[i - 1], b = actionRects[i];
        assert.ok(b.left - a.right >= 6 && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) ||
            b.top - a.bottom >= 6, 'independent actions must not touch: ' + JSON.stringify(actionRects));
    }
}

const dietActions = page => page.locator('.tr-actions').filter({ has: page.locator('[data-rc-action="manual-diet"]') });

test('Tide diet actions wrap with a visible gap on a 320px phone', { timeout: 30000 }, async () => {
    await mkdir(evidence, { recursive: true });
    const { browser } = await launchAuditBrowser(require('playwright').chromium);
    try {
        const { page, errors } = await sandbox(browser, 320, 760);
        await ready(page, '/records/diet');
        await quick(page, 'manual-diet').waitFor();
        const actions = dietActions(page);
        await assertSeparateActions(actions, 2);
        assert.ok(await actions.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        assert.deepEqual(errors, []);
        await actions.screenshot({ path: path.join(evidence, 'diet-actions-320x760.png') });
    } finally {
        await browser.close();
    }
});

test('Tide nutrition ledger stays styled and usable at 280px and in dark mode', { timeout: 45000 }, async () => {
    const { browser } = await launchAuditBrowser(require('playwright').chromium);
    try {
        for (const [width,mode] of [[280,'light'],[390,'dark']]) {
            const { context,page,errors } = await sandbox(browser,width,844);
            await page.emulateMedia({colorScheme:mode});
            await ready(page,'/records/diet');
            const {date} = await seed(page);
            await page.evaluate(day => {
                document.documentElement.dataset.themeMode = day.mode;
                const d=window.data;
                d.db.health.foodLogs.push({id:'qa-long',date:day.date,meal:'lunch',name:'合成测试：超长名称蔬菜鸡肉杂粮套餐',grams:320,cal:550,pro:31,carb:53,fat:17});
                d.renderRecordsPage();
            },{date,mode});
            await page.locator('.tr-portion').filter({hasText:'合成测试'}).waitFor();
            const proof=await page.evaluate(()=>({
                overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
                mealOverflow:[...document.querySelectorAll('.tr-meal,.tr-portion')].map(el=>el.scrollWidth-el.clientWidth),
                tracks:[...document.querySelectorAll('.tr-macros progress')].map(el=>({height:el.offsetHeight, width:el.offsetWidth})),
                scheme:getComputedStyle(document.documentElement).colorScheme
            }));
            assert.ok(proof.overflow<=1 && proof.mealOverflow.every(x=>x<=1),JSON.stringify(proof));
            assert.ok(proof.tracks.length===3&&proof.tracks.every(t=>t.height===5&&t.width>40));
            assert.match(proof.scheme,new RegExp(mode));
            await assertSeparateActions(page.locator('.tr-portion-actions').first(),2);
            await page.screenshot({path:path.join(evidence,'diet-nutrition-'+width+'-'+mode+'.png')});
            assert.deepEqual(errors,[]);
            await context.close();
        }
    } finally { await browser.close(); }
});

test('Tide weight actions stay in one usable row and trend ranges remain reachable', { timeout: 180000 }, async () => {
    await mkdir(evidence, { recursive: true });
    const { browser } = await launchAuditBrowser(require('playwright').chromium);
    try {
        for (const width of [280, 320, 360, 390, 412, 820, 1180]) {
            for (const mode of ['light', 'dark']) {
                const { context, page, errors } = await sandbox(browser, width, 844);
                try {
                    await ready(page, '/records/weight');
                    await seed(page);
                    await page.evaluate(mode => {
                        document.documentElement.dataset.themeMode = mode;
                        const data = window.data;
                        data.db.prefs.experiments = { ...data.db.prefs.experiments, miScaleBle: true };
                        data.renderRecordsPage();
                    }, mode);
                    const actions = page.locator('.tr-weight-actions');
                    const buttons = actions.locator('button');
                    await buttons.nth(4).waitFor();
                    assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(x => x.getAttribute('aria-label'))),
                        ['记录体重', '导入 / 同步', '蓝牙秤读取', '体重周期报告', '问 AI 体重趋势']);
                    const metrics = await actions.evaluate(el => ({
                        overflow: el.scrollWidth - el.clientWidth,
                        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                        bounds: [...el.querySelectorAll('button')].map(b => ({
                            top: b.offsetTop, width: b.offsetWidth, height: b.offsetHeight,
                            labelOverflow: b.lastElementChild.scrollWidth - b.lastElementChild.clientWidth,
                            labelFits: b.lastElementChild.getBoundingClientRect().width <= b.clientWidth
                        }))
                    }));
                    assert.equal(new Set(metrics.bounds.map(x => x.top)).size, 1, JSON.stringify(metrics));
                    assert.ok(metrics.bounds.every(x => x.width >= 44 && x.height >= 44 && x.labelFits && x.labelOverflow <= 1), JSON.stringify(metrics));
                    assert.ok(metrics.pageOverflow <= 1, JSON.stringify(metrics));
                    if (width >= 320) assert.ok(metrics.overflow <= 1, JSON.stringify(metrics));
                    if (width >= 320) await assertSeparateActions(actions, 5);
                    const range = page.locator('.tr-weight-range-row');
                    await range.waitFor();
                    assert.deepEqual(await range.locator('button').evaluateAll(nodes => nodes.map(x => x.textContent.trim()).slice(0,5)),
                        ['7天','30天','90天','1年','全部']);
                    const rangeMetrics = await range.evaluate(el => ({
                        overflow: el.scrollWidth - el.clientWidth,
                        nestedOverflow: el.querySelector('.tr-choices').scrollWidth - el.querySelector('.tr-choices').clientWidth,
                        targets: [...el.querySelectorAll('button')].map(x => [x.offsetWidth, x.offsetHeight])
                    }));
                    assert.ok(rangeMetrics.nestedOverflow <= 1 && rangeMetrics.targets.every(([w,h]) => w >= 44 && h >= 44), JSON.stringify(rangeMetrics));
                    if (width >= 360) assert.ok(rangeMetrics.overflow <= 1, JSON.stringify(rangeMetrics));
                    await page.screenshot({path:path.join(evidence,'weight-row-'+width+'-'+mode+'.png')});
                    for (const value of ['week','month','quarter','year','all']) {
                        const choice = range.locator('[data-rc-weight-range="'+value+'"]');
                        await choice.tap();
                        await page.waitForFunction(value => document.querySelector('[data-rc-weight-range="'+value+'"]')?.getAttribute('aria-pressed') === 'true', value);
                        assert.equal(await choice.getAttribute('aria-pressed'), 'true');
                        const pressedStyle = await choice.evaluate(node => {
                            const css = getComputedStyle(node);
                            return { clip: css.backgroundClip, shadow: css.boxShadow, outline: css.outlineStyle, focus: node.matches(':focus-visible'), outlineWidth: css.outlineWidth };
                        });
                        assert.equal(pressedStyle.clip, 'padding-box');
                        assert.match(pressedStyle.shadow, /0px 0px 0px 1px.*inset|inset.*0px 0px 0px 1px/);
                        assert.equal(pressedStyle.outline, pressedStyle.focus ? 'solid' : 'none', 'only keyboard focus may draw an outline');
                        if (pressedStyle.focus) assert.equal(pressedStyle.outlineWidth, '2px');
                        if (value === 'week' && width === 390) {
                            await page.screenshot({path:path.join(evidence,'weight-pill-'+width+'-'+mode+'.png')});
                            const ledger = page.locator('[data-rc-weight-record-range][aria-pressed="true"]');
                            assert.match(await ledger.evaluate(node => getComputedStyle(node).boxShadow), /inset/);
                            assert.equal(await ledger.evaluate(node => getComputedStyle(node).outlineStyle), 'none');
                            await choice.focus();
                            await page.keyboard.press('Tab');
                            const next = range.locator('[data-rc-weight-range="month"]');
                            assert.deepEqual(await next.evaluate(node => {
                                const css = getComputedStyle(node);
                                return [document.activeElement === node, node.matches(':focus-visible'), css.outlineStyle, css.outlineWidth];
                            }), [true,true,'solid','2px']);
                            await page.emulateMedia({ forcedColors: 'active' });
                            const highContrast = await range.locator('[data-rc-weight-range="week"], [data-rc-weight-range="month"]').evaluateAll(nodes => nodes.map(node => {
                                const css = getComputedStyle(node);
                                return [css.backgroundColor, css.color];
                            }));
                            assert.notEqual(highContrast[0][0],highContrast[1][0]);
                            assert.notEqual(highContrast[0][0],highContrast[0][1]);
                            await page.emulateMedia({ forcedColors: 'none' });
                        }
                    }
                    const custom = range.locator('[data-rc-weight-custom]');
                    await custom.tap();
                    await page.locator('[data-rc-weight-interval]').waitFor({state:'visible'});
                    assert.equal(await custom.getAttribute('aria-expanded'), 'true');
                    await custom.tap();
                    await page.locator('[data-rc-weight-interval]').waitFor({state:'hidden'});
                    if (width === 390) {
                        await actions.getByRole('button', {name:'记录体重',exact:true}).tap();
                        const entry = page.locator('#weightModal');
                        await entry.waitFor({state:'visible'});
                        await page.goBack();
                        await entry.waitFor({state:'hidden'});
                        await actions.getByRole('button', {name:'导入 / 同步',exact:true}).tap();
                        const sheet = page.getByRole('dialog',{name:'健康数据导入与同步',exact:true});
                        await sheet.waitFor({state:'visible'});
                        await sheet.getByRole('button',{name:'关闭',exact:true}).tap();
                        await sheet.waitFor({state:'hidden'});
                        // Exercise the real routing without requesting physical Bluetooth hardware.
                        await page.evaluate(() => { window.data.scanMiScale = async () => { window.__qaScans = (window.__qaScans || 0) + 1; }; });
                        await actions.getByRole('button',{name:'蓝牙秤读取',exact:true}).tap();
                        await entry.waitFor({state:'visible'});
                        await page.waitForFunction(() => window.__qaScans === 1);
                        await page.goBack(); await entry.waitFor({state:'hidden'});
                        await actions.getByRole('button',{name:'体重周期报告',exact:true}).tap();
                        const report = page.getByRole('region',{name:'阶段报告'});
                        await report.waitFor({state:'visible'});
                        await report.getByRole('button',{name:'返回记录'}).tap();
                        await report.waitFor({state:'hidden'});
                        await actions.getByRole('button',{name:'问 AI 体重趋势',exact:true}).tap();
                        await page.waitForFunction(() => document.getElementById('advicePrompt')?.value.includes('体重变化趋势'));
                    }
                    assert.deepEqual(errors, []);
                    console.log('weight-layout', width, mode, JSON.stringify({metrics,rangeMetrics}));
                } finally { await context.close(); }
            }
        }
    } finally { await browser.close(); }
});

const viewports = [[390, 844], [531, 1213], [820, 1180], [1180, 820]];
for (const [width, height] of viewports) {
    test('Tide Records touch ' + width + '×' + height + ', one current view and real data', { timeout: 60000 }, async () => {
        await mkdir(evidence, { recursive: true });
        const { browser } = await launchAuditBrowser(require('playwright').chromium, {
            args: ['--disable-background-networking', '--disable-component-update', '--disable-sync']
        });
        let ctx;
        try {
            ctx = await sandbox(browser, width, height);
            const { page } = ctx;
            await ready(page, width === 820 ? '/records/weight' : '/records');
            const { date, previous } = await seed(page);
            if (width === 820) {
                assert.equal(await tabs(page, 'weight').getAttribute('aria-selected'), 'true');
                await touchNav(page, 'overview');
            }
            await hasText(hero(page), '521 kcal');
            await assertOfflineGlyphs(page);
            assert.equal(await page.locator('#recordsTideRoot [role="tab"]').count(), 5);
            assert.equal(await page.locator('#records #healthSwipeDeck, #records #recordsOverview, #records .record-tabs').count(), 0);
            assert.equal(await page.locator('#quickRecordFab').count(), 1);
            const geometry = await page.evaluate(() => {
                const read = selector => document.querySelector(selector).getBoundingClientRect();
                return {
                    main: read('.tr-main').top, side: read('.tr-side').top, sideX: read('.tr-side').left,
                    mainX: read('.tr-main').left, heroY: read('.tr-hero').bottom,
                    overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth
                };
            });
            assert.ok(geometry.overflow <= 1, 'document should not overflow horizontally');
            assert.ok(geometry.heroY < 480, 'compact first screen, actual: ' + geometry.heroY);
            const rows = await page.locator('.tr-hero .tr-quick').evaluateAll(nodes => nodes.map(node => ({
                top: node.getBoundingClientRect().top, flow: getComputedStyle(node).flexDirection,
                height: node.getBoundingClientRect().height, overflow: node.scrollWidth - node.clientWidth
            })));
            assert.equal(rows.length, 4);
            assert.ok(rows.every(row => row.top === rows[0].top && row.height >= 44 && row.overflow <= 1));
            if (width <= 640) assert.ok(rows.every(row => row.flow === 'column'));
            assert.equal(await page.locator('#records .tr-card').count(), 1);
            assert.equal(await page.locator('.tr-rhythm button').count(), 14);
            assert.equal(await page.locator('.tr-rhythm-head span').count(), 7);
            assert.equal(await page.locator('.tr-log-day').count(), 3);
            const tones = await page.locator('.tr-log-entry').evaluateAll(rows => rows.map(row => ({
                tone: row.dataset.tone,
                dot: getComputedStyle(row.querySelector('.tr-log-dot')).backgroundColor,
                label: row.querySelector('.tr-log-badge').textContent,
                value: row.querySelector('.tr-log-right b').textContent
            })));
            assert.ok(tones.some(row=>row.tone==='weight') && tones.some(row=>row.tone==='diet') &&
                tones.some(row=>row.tone==='training') && tones.some(row=>row.tone==='pain'));
            assert.ok(new Set(tones.map(row=>row.dot)).size>=4 && tones.every(row=>row.label && row.value));
            assert.equal(await page.locator('.tr-metric strong').innerText(), '70.70');
            if (width >= 861) {
                assert.ok(Math.abs(geometry.main - geometry.side) <= 2);
                assert.ok(geometry.sideX > geometry.mainX + 100);
            } else {
                assert.ok(geometry.side > geometry.main);
            }
            const filename = width + 'x' + height;
            await page.screenshot({ path: path.join(evidence, 'overview-' + filename + '.png') });

            const metrics = page.locator('[data-rc-metric]');
            const readMetricPills = () => metrics.evaluateAll(nodes => nodes.map(node => {
                const css = getComputedStyle(node);
                const rect = node.getBoundingClientRect();
                return { key: node.dataset.rcMetric, selected: node.getAttribute('aria-pressed') === 'true',
                    width: rect.width, height: rect.height, top: rect.top, clip: css.backgroundClip,
                    shadow: css.boxShadow, outline: css.outlineStyle };
            }));
            const beforeMetric = await readMetricPills();
            const assertSelectedPill = (pills, key) => {
                assert.equal(pills.length, 6);
                assert.deepEqual(pills.filter(p => p.selected).map(p => p.key), [key]);
                const selected = pills.find(p => p.selected);
                assert.equal(selected.clip, 'padding-box');
                assert.match(selected.shadow, /0px 0px 0px 1px.*inset|inset.*0px 0px 0px 1px/);
                assert.equal(selected.outline, 'none', 'touch selection should not draw an inset native outline');
                assert.ok(pills.every(p => p.height >= 44 && p.width >= 44 && p.top === pills[0].top));
            };
            assertSelectedPill(beforeMetric, 'weight');
            await page.locator('[data-rc-metric="pain"]').tap();
            await hasText(page.locator('.tr-readout strong'), '0 /10');
            const afterMetric = await readMetricPills();
            assertSelectedPill(afterMetric, 'pain');
            assert.deepEqual(afterMetric.map(p => [p.width, p.height]), beforeMetric.map(p => [p.width, p.height]));
            const metricGroup = page.locator('.tr-choices').filter({ has: metrics.first() });
            await metricGroup.screenshot({ path: path.join(evidence, 'trend-metrics-' + filename + '.png') });
            await metrics.nth(2).focus();
            await page.keyboard.press('Tab');
            assert.deepEqual(await metrics.nth(3).evaluate(node => {
                const css = getComputedStyle(node);
                return [document.activeElement === node, node.matches(':focus-visible'), css.outlineStyle, css.outlineWidth];
            }), [true, true, 'solid', '2px']);
            if (width === 390) {
                await page.emulateMedia({ forcedColors: 'active' });
                const highContrast = await metrics.evaluateAll(nodes => [nodes[0], nodes[3]].map(node => {
                    const css = getComputedStyle(node);
                    return [css.backgroundColor, css.color];
                }));
                assert.notEqual(highContrast[0][0], highContrast[1][0]);
                assert.notEqual(highContrast[1][0], highContrast[1][1]);
                await page.emulateMedia({ forcedColors: 'none' });
            }
            await page.locator('[data-rc-metric="rpe"]').tap();
            await hasText(page.locator('.tr-readout strong'), '3 /5');
            await page.locator('[data-rc-metric="weight"]').tap();
            await page.locator('[data-rc-pick]').selectOption(previous);
            await hasText(page.locator('.tr-readout strong'), '71.20 kg');
            await page.getByRole('button', { name: '前一天' }).tap();
            await hasText(hero(page), '340 kcal');
            assert.equal(await dateInput(page).inputValue(), previous);
            await touchNav(page, 'diet');
            await hasText(page.locator('.tr-main'), '昨天测试餐');
            assert.equal(await page.getByText('今日测试餐', { exact: true }).count(), 0);
            assert.match(page.url(), /#\/records\/diet$/);
            await assertSeparateActions(dietActions(page), 2);
            await assertSeparateActions(page.locator('.tr-portion-actions').first(), 2);
            const mealStyle = await page.locator('.tr-meal-head').first().evaluate(el => {
                const s = getComputedStyle(el), r=el.getBoundingClientRect();
                return {display:s.display,border:s.borderTopWidth,height:r.height, width:r.width, parent:el.parentElement.clientWidth};
            });
            assert.equal(mealStyle.display,'flex'); assert.equal(mealStyle.border,'0px');
            assert.ok(mealStyle.height>=44 && mealStyle.parent-mealStyle.width<=25);
            const tracks = await page.locator('.tr-macros progress').evaluateAll(els=>els.map(el=>({
                height:el.getBoundingClientRect().height,width:el.getBoundingClientRect().width,
                appearance:getComputedStyle(el).appearance,color:getComputedStyle(el).color,
                value:el.value,max:el.max,top:el.getBoundingClientRect().top
            })));
            assert.equal(tracks.length,3);
            assert.ok(tracks.every(t=>t.height===5 && t.width>40 && t.appearance==='none'));
            assert.equal(new Set(tracks.map(t=>t.color)).size,3);
            assert.deepEqual(tracks.map(t=>[t.value,t.max]),[[20,150],[39,120],[11,50]]);
            assert.ok(Math.max(...tracks.map(t=>t.top))-Math.min(...tracks.map(t=>t.top))<=1);
            const portionStyle = await page.locator('.tr-portion').first().evaluate(el=>({
                layout:getComputedStyle(el).display,
                nutrients:getComputedStyle(el.querySelector('small')).display,
                overflow:el.scrollWidth-el.clientWidth
            }));
            assert.deepEqual(portionStyle,{layout:'grid',nutrients:'block',overflow:0});
            assert.equal(await page.locator('.tr-manage').evaluate(el=>getComputedStyle(el).appearance),'none');
            assert.equal(await page.locator('.tr-meal-head').count(), 4);
            const meal = page.locator('[data-rc-meal="dinner"]');
            await meal.tap(); await page.locator('[data-rc-meal="dinner"][aria-expanded=false]').waitFor();
            assert.equal(await page.locator('.tr-portion').count(),0);
            await meal.tap(); await page.locator('.tr-portion').first().waitFor();
            assert.equal(await page.locator('[data-rc-diet-day]').count(),7);
            assert.equal(await page.locator('.tr-diet-bar-missing').count(),6);
            await assertOfflineGlyphs(page);
            await page.screenshot({ path: path.join(evidence, 'diet-' + filename + '.png') });
            if (width === 390) {
                await page.evaluate(() => history.back());
                await page.locator('#tr-tab-overview[aria-selected="true"]').waitFor();
                await page.waitForURL(/#\/records$/);
                assert.equal(await dateInput(page).inputValue(), previous);
            }
            await touchNav(page, 'training');
            await hasText(page.locator('.tr-main'), '历史步行');
            await assertSeparateActions(hero(page).locator('.tr-actions'), 2);
            await assertOfflineGlyphs(page);
            await page.screenshot({ path: path.join(evidence, 'training-' + filename + '.png') });
            await touchNav(page, 'calendar');
            await page.locator('#recordsTideRoot .tr-calendar').waitFor();
            await assertSeparateActions(hero(page).locator('.tr-month-controls'), 3);
            assert.equal(await page.locator('#recordsTideRoot .tr-calendar').count(), 1);
            await hasText(page.locator('#recordsTideRoot .tr-day-archive'), previous);
            await assertOfflineGlyphs(page);
            await page.screenshot({ path: path.join(evidence, 'calendar-' + filename + '.png') });
            await dateInput(page).fill(date);
            await hasText(page.locator('#recordsTideRoot .tr-day-archive'), date);

            await touchNav(page, 'weight');
            await hasText(hero(page), '70.70');
            const weightActions = hero(page).locator('.tr-weight-actions');
            const hasScale = await page.evaluate(() => !!window.data.isMiScaleExperimentEnabled?.());
            const expectedActions = ['add-weight', 'import-health', ...(hasScale ? ['scan-weight'] : []), 'report', 'weight-ai'];
            assert.deepEqual(await weightActions.locator('button').evaluateAll(nodes => nodes.map(node => node.dataset.rcAction)), expectedActions);
            await assertSeparateActions(weightActions, expectedActions.length);
            // The bridge is a real weight-page action in v555, not a competing
            // Records subview. Opening and dismissing it must preserve selection.
            const importButton = weightActions.locator('[data-rc-action="import-health"]');
            const selectedBeforeImport = await dateInput(page).inputValue();
            assert.equal(selectedBeforeImport, date);
            await importButton.tap();
            const importSheet = page.getByRole('dialog', { name: '健康数据导入与同步', exact: true });
            await importSheet.waitFor({ state: 'visible' });
            assert.equal(await importSheet.evaluate(node => node instanceof HTMLDialogElement && node.open), true);
            assert.match(await importSheet.locator('input[type="file"]').getAttribute('accept'), /\.json,\.csv/);
            const syncModes = importSheet.getByRole('group', { name: '自动同步模式' });
            for (const mode of ['纯本地 PWA', '自动', '云端收件箱']) {
                await syncModes.getByRole('button', { name: mode, exact: true }).waitFor({ state: 'visible' });
            }
            await importSheet.getByRole('button', { name: '关闭', exact: true }).tap();
            await importSheet.waitFor({ state: 'hidden' });
            await page.waitForURL(/#\/records\/weight$/);
            assert.equal(await tabs(page, 'weight').getAttribute('aria-selected'), 'true');
            assert.equal(await dateInput(page).inputValue(), selectedBeforeImport);
            assert.equal(await importButton.evaluate(node => node === document.activeElement), true);
            await hasText(hero(page), '70.70');
            const trendWrap = page.locator('.tr-weight-figure .tr-weight-canvas');
            await trendWrap.locator('svg').waitFor({state:'visible'});
            assert.ok(await trendWrap.locator('svg path').count() > 0);
            assert.equal(await trendWrap.evaluate(el => getComputedStyle(el).backdropFilter), 'none');
            await assertOfflineGlyphs(page);
            await page.screenshot({ path: path.join(evidence, 'weight-' + filename + '.png') });
            const still = await page.evaluate(async () => {
                const selector='.tr-weight-figure .tr-weight-canvas svg', before=document.querySelector(selector);
                const markup=before.outerHTML;
                let changes=0;
                const observer=new MutationObserver(records=>{changes+=records.length;});
                observer.observe(before,{childList:true,subtree:true,attributes:true});
                try {
                    for (let i = 0; i < 6; i++) window.data.renderRecordsPage();
                    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    return { same: before === document.querySelector(selector), unchanged: markup === before.outerHTML, changes };
                } finally { observer.disconnect(); }
            });
            assert.deepEqual(still, { same: true, unchanged: true, changes: 0 });

            const reportBtn = quick(page, 'report');
            await reportBtn.tap();
            const sheet = page.getByRole('region', { name: '阶段报告' });
            await sheet.waitFor({ state: 'visible' });
            await page.screenshot({ path: path.join(evidence, 'report-' + filename + '.png') });
            await page.getByRole('button', { name: '月报', exact: true }).tap();
            assert.equal(await page.locator('#tideReportPeriodInput').getAttribute('type'), 'month');
            if (width === 390) {
                await sheet.getByRole('button', { name: '生成离线复盘' }).tap();
                await sheet.locator('.tr-report-current').waitFor({ state: 'visible' });
                assert.match(await sheet.locator('.tr-report-current').innerText(), /离线规则/);
            }
            if (width === 820) await page.goBack();
            else await sheet.getByRole('button', { name: '返回记录' }).tap();
            await sheet.waitFor({ state: 'hidden' });
            if (width === 390) {
                await reportBtn.tap();
                await sheet.waitFor({state:'visible'});
                const archive = sheet.locator('.tr-report-archive-row').filter({hasText:'月报'}).first();
                await archive.tap();
                await sheet.locator('.tr-report-current').waitFor({ state: 'visible' });
                assert.match(await sheet.locator('.tr-report-period-top').innerText(), /月报/);
                await sheet.getByRole('button', { name: '返回记录' }).tap();
            }

            if (width === 390) {
                assert.equal(await page.locator('#recordsTideRoot .tr-date').evaluate(el=>el.hidden),true);
                await hasText(page.locator('.tr-weight-entry').filter({hasText:previous}), '71.20');
                await quick(page, 'add-weight').tap();
                const form = page.locator('#weightModal');
                await form.waitFor({ state: 'visible' });
                assert.equal(await form.evaluate(node => node instanceof HTMLDialogElement && node.open), true);
                assert.equal(await form.locator('.md-modal-card, .md-field').count(), 0);
                assert.equal(await page.locator('#modalWeightDate').inputValue(), date);
                assert.equal(await page.locator('#modalWeightDate').getAttribute('type'), 'date');
                await page.locator('#modalWeightDate').fill(previous);
                await page.locator('#modalWeightValue').fill('72');
                await form.locator('summary').tap();
                await form.getByLabel('身高 cm', { exact: true }).fill('180');
                await hasText(form.getByRole('status'), '22.2');
                await page.goBack();
                await form.waitFor({ state: 'hidden' });
                assert.equal(await quick(page, 'add-weight').evaluate(node => node === document.activeElement), true);
                await quick(page, 'add-weight').tap();
                await form.waitFor({ state: 'visible' });
                assert.equal(await page.locator('#modalWeightValue').inputValue(), '', 'Cancel even via Back does not leave a partial value');
                assert.equal(await page.locator('#modalWeightDate').inputValue(), date);
                await page.locator('#modalWeightDate').fill(previous);
                await page.locator('#modalWeightValue').fill('69.8');
                await page.locator('#modalWeightNote').fill('Tide 触屏记录闭环');
                await form.getByRole('button', { name: '保存记录', exact: true }).tap();
                await form.waitFor({ state: 'hidden' });
                await hasText(hero(page), '70.70');
                await hasText(page.locator('.tr-weight-entry').filter({hasText:'Tide 触屏记录闭环'}), '69.80');
                await page.evaluate(() => window.data._pendingPersistPromise);
                await ready(page, '/records/weight');
                assert.equal(await page.locator('#recordsTideRoot .tr-date').evaluate(el=>el.hidden),true);
                await hasText(hero(page), '70.70');
                await hasText(page.locator('.tr-weight-entry').filter({hasText:'Tide 触屏记录闭环'}), '69.80');
                assert.equal(await page.evaluate(expected => window.data.db.health.weights.some(row =>
                    row.date === expected && row.weight === 69.8 && row.note === 'Tide 触屏记录闭环' && !row.deleted), previous), true);
            }
            await page.evaluate(() => { window.__tideRecordsChart = document.querySelector('.tr-weight-figure .tr-weight-canvas svg'); });
            await page.locator('.nav-item[data-v7-page="today"]').tap();
            await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today');
            assert.equal(await page.evaluate(() => !!window.__tideRecordsChart&&!window.__tideRecordsChart.isConnected), true);
            assert.equal(await page.locator('#recordsTideRoot > *').count(), 0);
            assert.deepEqual(ctx.errors, []);
            assert.deepEqual(ctx.consoleErrors, []);
            assert.deepEqual(ctx.blocked.filter(request => !request.startsWith('GET ')), []);
        } finally {
            await ctx?.context.close();
            await browser.close();
        }
    });
}

test('Records month history preserves selected day, progressive scope and true calendar task states', {timeout:60000}, async()=>{
    const {browser}=await launchAuditBrowser(require('playwright').chromium);
    try {
        const {context,page,errors}=await sandbox(browser,390,844);
        await ready(page,'/records/training');
        const {date,previous}=await seed(page);
        await page.evaluate(({date})=>{
            const d=window.data;
            const anchor=d.dateFromKey(date);
            for(let i=1;i<=46;i++){
                const day=new Date(anchor);
                day.setDate(day.getDate()-i*3);
                const key=d.dateKey(day);
                d.db.history.push({id:'month-fixture-'+i,sessionId:'month-fixture-'+i,dayKey:key,date:key+' 09:00',
                    type:i%2?'strength':'rehab',actions:[{name:'历史月记录 '+i}],...(i===1?{}:i===2?{duration:0}:{duration:600}),updatedAt:i+10});
            }
            d.db.dailyPlans=[{id:'calendar-fixture-plan',date,items:[
                {id:'calendar-done',name:'动作完成',status:'done',spec:{sets:2},doneSets:2},
                {id:'calendar-pending',name:'动作进行中',status:'in-progress',spec:{sets:3},doneSets:1},
                {id:'calendar-skip',name:'动作跳过',status:'skipped',doneSets:0}
            ]}];
            d.renderRecordsPage();
        },{date});
        await page.locator('[data-rc-history-scope="day"][aria-pressed="true"]').waitFor();
        assert.equal(await page.locator('.tr-history-entry').count(),1);
        const detail=page.locator('.tr-history-entry [data-rc-detail] .material-symbols-rounded');
        assert.equal(await detail.innerText(),'assignment');
        const iconSize=await detail.evaluate(el=>el.getBoundingClientRect().width);
        assert.ok(iconSize <= 32, 'offline font must display detail glyph rather than raw ligature');
        await page.locator('[data-rc-history-scope="all"]').tap();
        await page.locator('[data-rc-history-more]').waitFor();
        assert.match(await page.locator('[data-rc-history-more]').innerText(),/18 \/ 48/);
        assert.ok(await page.locator('.tr-history-month').count()>=2);
        await hasText(page.locator('.tr-history-entry').filter({hasText:'历史月记录 1'}),'未记时长');
        await hasText(page.locator('.tr-history-entry').filter({hasText:'历史月记录 2'}),'0 分');
        await hasText(page.locator('.tr-history-month-head').first(),'其余未记');
        await page.locator('[data-rc-history-more]').tap();
        await hasText(page.locator('[data-rc-history-more]'),'42 / 48');
        await page.locator('[data-rc-history-filter="rehab"]').tap();
        await page.locator('[data-rc-history-more]').waitFor();
        await hasText(page.locator('[data-rc-history-more]'),'18 / 23');
        await page.locator('[data-rc-history-filter="all"]').tap();
        await page.locator('[data-rc-history-filter="all"][aria-pressed="true"]').waitFor();
        const closed = page.locator('[data-rc-history-month][aria-expanded="false"]').first();
        await closed.tap();
        await page.waitForFunction(()=>document.querySelectorAll('[data-rc-history-month][aria-expanded="true"]').length>=2);
        await dateInput(page).fill(previous);
        await page.locator('[data-rc-history-scope="day"][aria-pressed="true"]').waitFor();
        await hasText(page.locator('.tr-history-entry'),'历史步行');
        await touchNav(page,'diet');
        await page.locator('[data-rc-action="diet-dedupe"]').tap();
        await page.locator('details[open]:has(#foodDedupeStatus) summary').waitFor({state:'visible'});
        assert.equal(await page.locator('#foodDedupeStatus').innerText(),'');
        assert.equal(await page.locator('#foodDedupeStatus').evaluate(el=>el.closest('details').open),true);
        await page.evaluate(()=>history.back());
        await page.locator('#dietModal').waitFor({state:'hidden'});
        await touchNav(page,'calendar');
        await dateInput(page).fill(date);
        await hasText(page.locator('.tr-calendar-plan'),'动作进行中');
        await hasText(page.locator('.tr-calendar-plan'),'进行中 · 1/3 组');
        await hasText(page.locator('.tr-calendar-plan'),'已跳过');
        await hasText(page.locator('.tr-day-archive > .tr-card-head'),'计划部分完成');
        assert.deepEqual(errors,[]);
        await context.close();
    } finally {await browser.close();}
});
