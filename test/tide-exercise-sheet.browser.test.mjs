import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:38861';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const evidence = path.join('.tmp', 'tide-exercise-sheet');
const title = '补录运动 / 力量训练';

async function session(browser, width, height) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true,
        reducedMotion: 'reduce', serviceWorkers: 'block', deviceScaleFactor: 1, timezoneId: 'Asia/Shanghai' });
    const external = [], errors = [], requests = new Set();
    await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        const name = url.pathname.slice(1) || 'index.html';
        if (url.origin !== origin || request.method() !== 'GET' || name.split('/').some(part => part.startsWith('.'))) {
            external.push(request.method() + ' ' + url.origin);
            return route.abort();
        }
        requests.add(url.pathname);
        try {
            return route.fulfill({ body: await readFile(name), contentType: types[path.extname(name)] || 'application/octet-stream' });
        } catch {
            return route.fulfill({ status: 404, body: 'Missing' });
        }
    });
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem('storageVersion', '4'));
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    return { page, context, external, errors, requests };
}

async function roomGeometry(dialog, reference) {
    return dialog.evaluate((node, ref) => {
        const box = node.getBoundingClientRect();
        const form = node.querySelector(ref ? '#sheet .tideForm' : '#exerciseModalContent');
        const first = form?.firstElementChild;
        const pair = Array.from(first?.children || []).filter(el => getComputedStyle(el).display !== 'none')
            .slice(0, 2).map(el => el.querySelector('input,select')?.getBoundingClientRect());
        if (!form || !pair[0] || !pair[1]) throw Error('two-column exercise fields missing');
        const css = getComputedStyle(node);
        return { native: node.matches(':modal'), width: box.width, x: box.x,
            bottom: box.bottom, center: box.y + box.height / 2,
            columns: getComputedStyle(first).gridTemplateColumns,
            gap: getComputedStyle(first).columnGap, radius: css.borderTopLeftRadius,
            pair: pair.map(({ width, height, x, y }) => [width, height, x, y]) };
    }, reference);
}

test('Exercise recording uses the frozen Tide sheet on phone and tablet, with true Today and Records persistence',
    { timeout: 105000 }, async () => {
        const { browser } = await launchAuditBrowser(require('playwright').chromium);
        try {
            await mkdir(evidence, { recursive: true });
            for (const [width, height] of [[390, 844], [820, 1180]]) {
                let reference;
                const frozen = await session(browser, width, height);
                try {
                    const { page } = frozen;
                    await page.goto(origin + '/docs/rehab-today-tide/records.html?lens=training');
                    await page.getByRole('button', { name: '补录运动 / 力量', exact: true }).tap();
                    const dialog = page.getByRole('dialog', { name: title });
                    await dialog.waitFor();
                    await page.evaluate(() => document.fonts.ready);
                    reference = await roomGeometry(dialog, true);
                    await page.screenshot({ path: path.join(evidence, 'frozen-' + width + '.png') });
                    assert.deepEqual(frozen.errors, []);
                } finally { await frozen.context.close(); }
                const production = await session(browser, width, height);
                try {
                    const { page, requests } = production;
                    const today = width === 390;
                    const route = today ? '/#/today' : '/#/records/training';
                    await page.goto(origin + route);
                    await page.waitForFunction(() => window.data?._readyState === 'ready');
                    const trigger = page.locator(today ? '#quickRecordFab' : '#recordsTideRoot [data-rc-action="add-exercise"]').first();
                    const coldAssets = ['/src/features/records/tide-exercise-sheet.js', '/css-src/66-tide-exercise.css'];
                    assert.ok(coldAssets.every(asset => !requests.has(asset)), 'no extra exercise assets on initial route');
                    await page.evaluate(() => {
                        const d = window.data;
                        d.db.actions.push({ id: 'tide-exercise-strength-fixture', category: 'training',
                            name: 'Tide 合成力量 <记录>', libOnly: true, exerciseLogEnabled: true,
                            weightKg: 18, sets: 3, reps: 10, updatedAt: 1 });
                    });
                    const open = async () => {
                        await trigger.tap();
                        if (today) {
                            await page.locator('#quickRecordSheet[open]').waitFor();
                            await page.waitForTimeout(180); // The shared FAB guards activation during its opening transition.
                            await page.locator('#quickRecordSheet [data-q="cardio"]').tap();
                        }
                        const dialog = page.getByRole('dialog', { name: title });
                        await dialog.waitFor();
                        return dialog;
                    };
                    const baseline = await page.evaluate(() => window.data.db.health.exerciseLogs.length);
                    let dialog = await open();
                    assert.ok(coldAssets.every(asset => requests.has(asset)));
                    assert.equal(await dialog.locator('.md-modal, .md-field, .md-grid').count(), 0);
                    await dialog.getByLabel('运动类型', { exact: true }).selectOption('strength');
                    await dialog.getByLabel('关联力量动作库', { exact: true }).selectOption('tide-exercise-strength-fixture');
                    await dialog.getByLabel('实际时长 (分钟)', { exact: true }).fill('18');
                    await dialog.getByLabel('备注', { exact: true }).fill('核对前取消');
                    assert.equal(await dialog.locator('#manualExerciseCustom').inputValue(), 'Tide 合成力量 <记录>');
                    assert.equal(await dialog.getByLabel('实际组数', { exact: true }).inputValue(), '3');
                    assert.equal(await dialog.getByLabel('每组次数', { exact: true }).inputValue(), '10');
                    assert.equal(await dialog.locator('#manualExerciseSaveToLibrary').isChecked(), false, 'do not widen writes to the action library');
                    const real = await roomGeometry(dialog, false);
                    await page.screenshot({ path: path.join(evidence, 'production-' + width + '.png') });
                    assert.equal(real.native, true);
                    assert.equal(reference.native, true);
                    assert.ok(Math.abs(real.width - reference.width) <= 1 && Math.abs(real.x - reference.x) <= 1);
                    assert.ok(Math.abs((today ? real.bottom : real.center) - (today ? reference.bottom : reference.center)) <= 1);
                    assert.equal(real.radius, reference.radius);
                    assert.equal(real.gap, reference.gap);
                    assert.equal(real.columns.trim().split(/ +/).length, reference.columns.trim().split(/ +/).length);
                    assert.ok(Math.abs(real.pair[0][0] - real.pair[1][0]) <= 1);
                    if (today) assert.ok(real.pair[1][3] > real.pair[0][3]);
                    else assert.ok(Math.abs(real.pair[0][3] - real.pair[1][3]) <= 1);
                    assert.ok(Math.abs(real.pair[0][0] - reference.pair[0][0]) <= 2, JSON.stringify({ reference, real }));
                    assert.ok(await dialog.getByLabel('距离 km（选填）', { exact: true }).isHidden());
                    if (today) await page.keyboard.press('Escape');
                    else await page.goBack();
                    await dialog.waitFor({ state: 'hidden' });
                    assert.equal(await page.evaluate(() => window.data.db.health.exerciseLogs.length), baseline);
                    await trigger.evaluate(async node => {
                        for (let n = 0; n < 5 && document.activeElement !== node; n++) await new Promise(requestAnimationFrame);
                        if (document.activeElement !== node) throw Error('exercise dismiss lost trigger focus');
                    });
                    dialog = await open();
                    assert.equal(await dialog.getByLabel('运动类型', { exact: true }).inputValue(), 'walk');
                    assert.equal(await dialog.getByLabel('备注', { exact: true }).inputValue(), '');
                    if (today) {
                        await dialog.getByLabel('实际时长 (分钟)', { exact: true }).fill('25');
                        await dialog.getByLabel('距离 km（选填）', { exact: true }).fill('2.5');
                        await dialog.getByLabel('热量 kcal（选填）', { exact: true }).fill('110');
                    } else {
                        await dialog.getByLabel('关联动作库', { exact: true }).selectOption('tide-exercise-strength-fixture');
                        assert.equal(await dialog.getByLabel('运动类型', { exact: true }).inputValue(), 'strength');
                        await dialog.getByLabel('实际时长 (分钟)', { exact: true }).fill('18');
                    }
                    await dialog.getByLabel('备注', { exact: true }).fill('Tide 合成写入 ' + width);
                    await dialog.getByRole('button', { name: '保存补录记录', exact: true }).tap();
                    await dialog.waitFor({ state: 'hidden' });
                    const raw = await page.evaluate(() => window.data.db.health.exerciseLogs.at(-1));
                    assert.equal(raw.note, 'Tide 合成写入 ' + width);
                    assert.equal(raw.minutes, today ? 25 : 18);
                    assert.equal(raw.type, today ? 'walk' : 'strength');
                    assert.equal(raw.sourceActionId, today ? '' : 'tide-exercise-strength-fixture');
                    if (today) assert.deepEqual([raw.calories, raw.distance], [110, 2.5]);
                    else assert.deepEqual([raw.weightKg, raw.sets, raw.repsPerSet], [18, 3, 10]);
                    await page.reload();
                    await page.waitForFunction(() => window.data?._readyState === 'ready');
                    const reloaded = await page.evaluate(id => window.data.db.health.exerciseLogs.filter(row => row.id === id), raw.id);
                    assert.equal(reloaded.length, 1);
                    assert.equal(reloaded[0].note, raw.note);
                    assert.deepEqual(production.external, []);
                    assert.deepEqual(production.errors, []);
                    console.log('Exercise visual and persistence', width, JSON.stringify({ reference, real }));
                } finally { await production.context.close(); }
            }
        } finally { await browser.close(); }
    });
