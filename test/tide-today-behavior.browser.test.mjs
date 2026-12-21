import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const cases = [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1180, height: 820 }];
const referencePath = '/docs/rehab-today-tide/index.html';

const MIME = {
    '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png'
};

async function serve() {
    const index = await readFile(path.join(root, 'index.html'), 'utf8');
    assert.ok(index.includes('id="todayTideRoot"'), 'The production Today mount is required');
    assert.match(await readFile(path.join(root, 'build/generated.css'), 'utf8'), /#todayTideRoot\s+\.tide-today-field/);
    const server = createServer(async (req, res) => {
        try {
            const url = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
            const filename = path.resolve(root, '.' + pathname);
            const rel = path.relative(root, filename);
            if (rel.startsWith('..') || rel.split(path.sep).some(part => part.startsWith('.')) ||
                !/^(?:src[/\\]|build[/\\]|css-src[/\\]|docs[/\\]rehab-today-tide[/\\]|lib[/\\]|assets[/\\]|storage[/\\]|i18n[/\\]|[\w.-]+$)/.test(rel)) {
                res.writeHead(403);
                res.end();
                return;
            }
            const body = await readFile(filename);
            res.writeHead(200, { 'content-type': MIME[path.extname(filename)] || 'application/octet-stream', 'cache-control': 'no-store' });
            res.end(body);
        } catch {
            res.writeHead(404);
            res.end();
        }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    return { server, base: 'http://127.0.0.1:' + address.port };
}

async function seed(page) {
    await page.evaluate(() => {
        const d = /** @type {any} */ (window).data;
        const day = d.logicalDateKey();
        const time = new Date(day + 'T12:30:00').getTime();
        const moves = [
            ['仰卧直腿抬高', 3, 12, 6, 'todo'],
            ['臀桥', 3, 10, 5, 'todo'],
            ['靠墙静蹲', 3, 40, 4, 'todo'],
            ['站姿提踵', 2, 12, 3, 'todo'],
            ['关节热身', 2, 60, 3, 'done'],
            ['股四头肌等长收缩', 2, 10, 4, 'done']
        ];
        d.db.profile = { ...d.db.profile, name: '林夏' };
        d.db.dailyPlans = [
            { id: 'ui-knee', date: day, title: '膝关节稳定训练', type: 'rehab', items: moves.map(([name, sets, dose, minutes, status], i) => ({
                id: 'ui-task-' + i, name, status, category: i === 4 ? 'warmup' : 'main',
                durationSec: Number(minutes) * 60,
                spec: i === 2 || i === 4 ? { sets, work: dose, mode: 'timed-set' } : { sets, reps: dose, mode: 'reps' },
                feedback: status === 'done' ? { painScore: 1, doneAt: time - (i === 4 ? 11700000 : 11400000) } : null
            })) },
            { id: 'ui-cardio', date: day, title: '低冲击有氧', type: 'custom', items: [
                { id: 'ui-walk', name: '户外步行', status: 'todo', category: 'main',
                    durationSec: 1200, spec: { sets: 1, work: 1200, mode: 'timed-set' } }
            ] }
        ];
        d.selectedPlanId = 'ui-knee';
        d._todayOverviewTab = '';
        d.db.health.dietGoal = { goalType: 'loss', dailyCal: 2000 };
        d.db.health.weights = [{ id: 'ui-weight', date: day, weight: 69.9, createdAt: time - 18000000 }];
        d.db.health.foodLogs = [
            { id: 'ui-breakfast', date: day, meal: 'breakfast', name: '早餐', cal: 620, pro: 40, createdAt: time - 14400000 },
            { id: 'ui-lunch', date: day, meal: 'lunch', name: '午餐', cal: 820, pro: 68, createdAt: time }
        ];
        d.db.health.exerciseLogs = [];
        d.db.history = [];
        d.renderTodayPage();
    });
}

async function geometry(page, selectors) {
    return page.evaluate((sel) => {
        const rect = (id) => {
            const found = document.querySelector(id);
            const box = found?.getBoundingClientRect();
            if (!box) return null;
            return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height), bottom: Math.round(box.bottom) };
        };
        const layout = document.querySelector(sel.content);
        const wave = /** @type {HTMLCanvasElement|null} */ (document.querySelector(sel.wave));
        return {
            summary: rect(sel.summary), primary: rect(sel.primary), rows: rect(sel.rows), content: rect(sel.content),
            columns: layout ? getComputedStyle(layout).gridTemplateColumns.split(' ').length : 0,
            waveDrawn: Boolean(wave && wave.width >= Math.round(wave.clientWidth) && wave.toDataURL().length > 8000),
            overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth
        };
    }, selectors);
}

test('Tide Today production mount compares to the frozen prototype and uses real touch entry points', { timeout: 120000 }, async () => {
    const app = await serve();
    const evidence = await mkdtemp(path.join(tmpdir(), 'rehab-tide-today-proof-'));
    const { browser } = await launchAuditBrowser(require('playwright').chromium);
    try {
        const context = await browser.newContext({ viewport: cases[0], hasTouch: true, isMobile: true, serviceWorkers: 'block', colorScheme: 'light' });
        const page = await context.newPage();
        const prototype = await context.newPage();
        const errors = [];
        const outside = [];
        await context.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin === app.base) return route.continue();
            if (route.request().resourceType() === 'fetch' || route.request().resourceType() === 'xhr') outside.push(url.origin);
            return route.abort();
        });
        for (const tab of [page, prototype]) tab.on('pageerror', error => errors.push(error.message));
        await page.goto(app.base + '/index.html#/today', { waitUntil: 'domcontentloaded' });
        await page.locator('#todayTideRoot[data-tide-today-ready="true"]').waitFor();
        assert.match(await page.title(), /Rehab|训练助手/i);
        assert.match(page.url(), /#\/today/);
        assert.equal(await page.locator('#todayTideRoot .tide-today-primary').innerText(), '手动创建计划');
        assert.equal(await page.locator('#todayTideRoot [data-overview="recovery"]').getAttribute('aria-pressed'), 'true');
        await seed(page);
        await prototype.goto(app.base + referencePath, { waitUntil: 'domcontentloaded' });
        await prototype.locator('#headline').waitFor({ state: 'visible' });

        for (const viewport of cases) {
            await page.bringToFront();
            await page.setViewportSize(viewport);
            const tag = viewport.width + 'x' + viewport.height;
            const scrollProof = await page.locator('#today').evaluate(el => {
                const header = el.querySelector(':scope > .tide-chrome');
                const dock = document.querySelector('.md-nav-rail');
                const y = element => element?.getBoundingClientRect().top;
                const start = el.scrollTop;
                const headerTop = y(header);
                const dockTop = y(dock);
                el.scrollTop = start + 130;
                const result = {
                    travel: el.scrollTop - start, headerTravel: headerTop - y(header), dockTravel: dockTop - y(dock)
                };
                el.scrollTop = start;
                return result;
            });
            assert.ok(scrollProof.travel > 20, 'Today has real scrollable content at ' + tag);
            assert.ok(Math.abs(scrollProof.headerTravel - scrollProof.travel) <= 1, 'Brand and theme controls scroll with Today at ' + tag);
            assert.equal(scrollProof.dockTravel, 0, 'Today navigation stays docked at ' + tag);
            await page.waitForFunction(() => {
                const wave = /** @type {HTMLCanvasElement} */ (document.querySelector('.tide-today-wave'));
                return wave && wave.clientWidth && wave.width === Math.round(wave.clientWidth * devicePixelRatio) && wave.toDataURL().length > 8000;
            }, null, { timeout: 6000 });
            const live = await geometry(page, {
                summary: '.tide-today-summary', primary: '.tide-today-primary',
                rows: '.tide-today-task-list', content: '.tide-today-content', wave: '.tide-today-wave'
            });
            await page.screenshot({ path: path.join(evidence, 'production-' + tag + '.png'), animations: 'disabled' });
            await prototype.bringToFront();
            await prototype.setViewportSize(viewport);
            await prototype.waitForFunction(() => {
                const wave = /** @type {HTMLCanvasElement} */ (document.querySelector('#wave'));
                return wave && wave.clientWidth && wave.width === Math.round(wave.clientWidth * devicePixelRatio) && wave.toDataURL().length > 8000;
            }, null, { timeout: 6000 });
            const reference = await geometry(prototype, {
                summary: '.summary', primary: '#start', rows: '#tasks', content: '.content', wave: '#wave'
            });
            assert.equal(live.columns, reference.columns, 'Production must preserve frozen adaptive columns at ' + tag);
            assert.ok(live.summary?.y > 0 && live.primary?.bottom < live.content?.y && live.rows?.y >= live.content?.y, tag);
            assert.ok(Math.abs(live.content.width - reference.content.width) <= 8,
                'Production content uses the frozen width, not the historic phone frame, at ' + tag);
            assert.ok(Math.abs(live.content.x - reference.content.x) <= 8, 'Production gutters match at ' + tag);
            assert.ok(live.primary?.bottom < viewport.height - 88, 'Primary CTA must be comfortably above the fold at ' + tag);
            assert.ok(live.waveDrawn && reference.waveDrawn, 'Wave art must be rendered, not just positioned');
            assert.ok(live.overflow <= 1, 'Production overflow at ' + tag);
            assert.equal(await page.locator('#today .hero, #today .plan-card, #todayOverview, #todayPlanStatus, #todayAiCard, #todayQuickActions, #todayDietStatus').count(), 0);
            assert.equal(await page.locator('.tide-today-task-row').count(), 3);
            await prototype.screenshot({ path: path.join(evidence, 'frozen-' + tag + '.png'), animations: 'disabled' });
            console.log(tag, JSON.stringify({ live, reference }));
        }
        console.log('Today paired screenshots:', evidence, 'unmodified production entry and generated CSS');
        await page.bringToFront();
        await page.setViewportSize(cases[0]);
        const lightColor = await page.locator('.tide-today-content').evaluate(el => getComputedStyle(el).backgroundColor);
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.locator('#today[data-tide-today-tone="dark"]').waitFor();
        assert.notEqual(await page.locator('.tide-today-content').evaluate(el => getComputedStyle(el).backgroundColor), lightColor);
        await page.screenshot({ path: path.join(evidence, 'production-night-390x844.png'), animations: 'disabled' });
        await page.emulateMedia({ colorScheme: 'light' });
        await page.locator('#today[data-tide-today-tone="light"]').waitFor();
        await page.locator('#todayTideRoot [data-overview="recovery"]').tap();
        assert.equal(await page.locator('#todayTideRoot [data-overview="recovery"]').getAttribute('aria-pressed'), 'true');
        assert.match(await page.locator('#tideTodayOverview').innerText(), /疼痛反馈[\s\S]*1 \/ 10/);

        const switcher = page.locator('.tide-today-switch-plan');
        await switcher.tap();
        const picker = page.getByRole('dialog', { name: '切换今日计划' });
        assert.equal(await picker.count(), 1);
        await picker.getByRole('button', { name: '低冲击有氧' }).tap();
        assert.match(await switcher.innerText(), /低冲击有氧/);
        assert.equal(await switcher.evaluate(el => el === document.activeElement), true, 'Plan selector restores focus');
        await page.locator('.tide-today-progress').tap();
        const room = page.locator('#tideTodayTaskRoom');
        await room.waitFor({ state: 'visible' });
        assert.match(await room.innerText(), /户外步行/);
        assert.equal(await room.evaluate(node => node.matches(':modal')), true);
        assert.equal(await page.locator('#planTaskDrawer').count(), 0);
        await room.getByRole('button', { name: '关闭', exact: true }).tap();
        await room.waitFor({ state: 'hidden' });

        const fab = page.locator('#quickRecordFab');
        await fab.tap();
        const quick = page.locator('#quickRecordSheet');
        await quick.waitFor({ state: 'visible' });
        assert.equal(await quick.evaluate(node => node.matches(':modal')), true);
        assert.deepEqual(await quick.locator('[data-q]:visible strong').allTextContents(), ['记饮食', '记体重', '记运动', '问 AI']);
        assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-q')), 'diet');
        await quick.getByRole('button', { name: '关闭' }).tap();
        await page.waitForFunction(() => document.activeElement?.id === 'quickRecordFab', null, { timeout: 4000 });
        await page.waitForTimeout(180); // Let the sheet's existing touch debounce expire.
        await fab.tap();
        await quick.waitFor({ state: 'visible' });
        await page.evaluate(() => history.back());
        await quick.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement?.id === 'quickRecordFab', null, { timeout: 4000 });

        await page.waitForTimeout(180);
        await fab.tap();
        await quick.getByRole('button', { name: '问 AI', exact: true }).tap();
        await quick.waitFor({ state: 'hidden' });
        await page.waitForURL(/#\/ai\/advice/);
        await page.locator('#advicePrompt').waitFor({ state: 'visible' });
        assert.equal(await page.locator('#advicePrompt').inputValue(), '', 'Ask opens an empty composer; it never creates or sends a prompt');
        await page.locator('#ai-coach.page.active').waitFor({ state: 'visible' });
        await page.locator('nav [data-v7-page="today"]').tap();
        await page.waitForURL(/#\/today$/);
        assert.equal(await page.locator('#todayTideRoot .tide-today-intro').count(), 1);
        assert.equal(await page.locator('#todayTideRoot [data-overview="recovery"]').getAttribute('aria-pressed'), 'true');
        assert.match(await page.locator('.tide-today-switch-plan').innerText(), /低冲击有氧/);
        assert.equal(await fab.isVisible(), true);
        assert.deepEqual(outside, [], 'Neither rendering nor entering Coach calls an external endpoint');
        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise(resolve => app.server.close(() => resolve(undefined)));
    }
});

test('Today selected-plan sheet and task detail use the frozen depth and do not edit plan data', { timeout: 90000 }, async () => {
    const { chromium } = require('playwright');
    const { browser } = await launchAuditBrowser(chromium);
    const app = await serve();
    const evidence = path.join(root, '.tmp', 'tide-today-task-room');
    await mkdir(evidence, { recursive: true });
    console.log('Today paired task-room screenshots:', evidence);
    try {
        for (const [width, height] of [[390, 844], [531, 1213], [820, 1180]]) {
            const context = await browser.newContext({
                viewport: { width, height }, isMobile: true, hasTouch: true, colorScheme: 'light',
                reducedMotion: 'reduce', serviceWorkers: 'block'
            });
            try {
                await context.route('**/*', route => route.request().url().startsWith(app.base) ? route.continue() : route.abort());
                const live = await context.newPage(), frozen = await context.newPage();
                await live.goto(app.base + '/#/today');
                await live.locator('#todayTideRoot[data-tide-today-ready="true"]').waitFor();
                await seed(live);
                await frozen.goto(app.base + referencePath);
                const fingerprint = () => live.evaluate(() => {
                    const data = /** @type {any} */ (window).data;
                    return JSON.stringify({ plans: data.db.dailyPlans, active: data.activeRun ?? null,
                        history: data.db.history, selected: data.selectedPlanId });
                });
                const before = await fingerprint();
                await live.locator('.tide-today-more').tap();
                await frozen.locator('#all').tap();
                const appRoom = live.locator('#tideTodayTaskRoom[open]');
                const refRoom = frozen.locator('#quickSheet[open]');
                await appRoom.waitFor();
                await refRoom.waitFor();
                const appRows = appRoom.locator('.ttr-row strong');
                const refRows = refRoom.locator('#sheet .row strong');
                assert.deepEqual(await appRows.allTextContents(), await refRows.allTextContents());
                assert.equal(await appRoom.evaluate(el => el.matches(':modal')), true);
                assert.equal(await live.locator('#planTaskDrawer').count(), 0);
                assert.match(await appRoom.locator('.ttr-note').innerText(), /已完成 2 \/ 6 项 · 剩余 18 分钟/);
                const shape = async (room, source, detail) => {
                    const sels = detail
                        ? (source ? ['.sheetHead', '.feature', '.submit'] : ['.ttr-head', '.ttr-feature', '.ttr-submit'])
                        : (source ? ['.sheetHead', '#sheet .row', '#sheet .option'] : ['.ttr-head', '.ttr-row', '.ttr-option']);
                    return room.evaluate((el, parts) => [el, ...parts.map(s => el.querySelector(s)).filter(Boolean)].map(node => {
                        const r = node.getBoundingClientRect();
                        return [r.x, r.y, r.width, r.height];
                    }), sels);
                };
                const compare = (expected, actual, stage) => {
                    assert.equal(expected.length, actual.length);
                    expected.forEach((rect, index) => rect.forEach((dimension, axis) =>
                        assert.ok(Math.abs(dimension - actual[index][axis]) <= (stage === 'detail' ? 4 : 3),
                            width + ' ' + stage + ' [' + index + ',' + axis + '] ' + dimension + ' vs ' + actual[index][axis]
                            + '\nexpected ' + JSON.stringify(expected) + '\nactual ' + JSON.stringify(actual))));
                };
                compare(await shape(refRoom, true, false), await shape(appRoom, false, false), 'list');
                await live.bringToFront();
                await live.screenshot({ path: path.join(evidence, 'app-list-' + width + '.png') });
                await frozen.bringToFront();
                await frozen.screenshot({ path: path.join(evidence, 'frozen-list-' + width + '.png') });
                const first = appRoom.locator('.ttr-row').first();
                await first.tap();
                await refRoom.locator('#sheet .row').first().tap();
                assert.equal(await appRoom.locator('h2').innerText(), await refRoom.locator('h2').innerText());
                assert.equal(await appRoom.locator('.ttr-feature strong').innerText(), await refRoom.locator('.feature strong').innerText());
                compare(await shape(refRoom, true, true), await shape(appRoom, false, true), 'detail');
                await live.bringToFront();
                await live.screenshot({ path: path.join(evidence, 'app-detail-' + width + '.png') });
                await frozen.bringToFront();
                await frozen.screenshot({ path: path.join(evidence, 'frozen-detail-' + width + '.png') });
                await live.bringToFront();
                await live.goBack();
                await appRoom.locator('.ttr-row').first().waitFor();
                assert.equal(await first.evaluate(el => el === document.activeElement), true);
                await appRoom.locator('.ttr-row').filter({ hasText: '关节热身' }).tap();
                assert.match(await appRoom.innerText(), /此动作已完成/);
                assert.equal(await appRoom.getByRole('button', { name: '开始此项' }).count(), 0);
                await appRoom.getByRole('button', { name: '完成', exact: true }).tap();
                await appRoom.locator('.ttr-row').first().waitFor();
                await live.keyboard.press('Escape');
                await appRoom.waitFor({ state: 'hidden' });
                assert.equal(await live.locator('.tide-today-more').evaluate(el => el === document.activeElement), true);
                assert.equal(await fingerprint(), before, 'viewing, closing and back do not change records or sessions');
                await live.locator('.tide-today-task-row').first().tap();
                await appRoom.getByRole('button', { name: '开始此项', exact: true }).waitFor();
                assert.equal(await appRoom.locator('h2').innerText(), '仰卧直腿抬高');
                // Midnight rollover: the read-only room must reject a formerly valid plan/day.
                if (width === 390) {
                    await live.evaluate(() => {
                        const data = /** @type {any} */ (window).data;
                        data.logicalDateKey = () => '2099-12-31';
                    });
                    await appRoom.getByRole('button', { name: '开始此项', exact: true }).tap();
                    assert.match(await appRoom.innerText(), /此任务已变更/);
                    assert.equal(await fingerprint(), before);
                }
            } finally { await context.close(); }
        }
    } finally {
        await browser.close();
        await new Promise(resolve => app.server.close(() => resolve(undefined)));
    }
});
