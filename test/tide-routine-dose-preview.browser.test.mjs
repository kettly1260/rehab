import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:39555';
const mime = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'
};

async function localProfile(browser, width, height) {
    const context = await browser.newContext({
        viewport: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: 'block'
    });
    const outside = /** @type {string[]} */ ([]);
    await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const relative = decodeURIComponent(url.pathname.slice(1) || 'index.html');
        if (url.origin !== origin || request.method() !== 'GET' || relative.split('/').some((part) => part.startsWith('.'))) {
            if (['fetch', 'xhr'].includes(request.resourceType())) outside.push(url.origin);
            return route.abort();
        }
        const file = path.resolve(root, relative);
        if (path.relative(root, file).startsWith('..')) return route.abort();
        try {
            await route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' });
        } catch { await route.fulfill({ status: 404 }); }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(11000);
    const errors = /** @type {string[]} */ ([]);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin + '/index.html#/profile/library', { waitUntil: 'domcontentloaded' });
    await page.locator('#profileContent[data-native-panel="actions"]').waitFor({ state: 'visible' });
    await page.evaluate(() => {
        const host = /** @type {any} */ (window);
        const data = host.data;
        const dose = (mode, common, setId) => host.trainingDosePure.createDoseV2({
            mode, sets: [host.trainingDosePure.createSetSpec({ setId, common })]
        });
        const routineAction = (id, name, doseV2) => ({
            id, name, doseV2, phase: 'main', category: 'training', sets: 1, reps: 1, work: 5
        });
        data.db.routines = [{ id: 'dose-audit-routine', name: '合成剂量方案', updatedAt: 1, actions: [
            routineAction('source-A', '计时动作 A', dose('timed-set', { setDurationSec: 7 }, 'A1')),
            routineAction('source-B', '手动动作 B', dose('manual-reps', { reps: 8 }, 'B1')),
            routineAction('source-C', '缺参动作 C', dose('timed-set', { setDurationSec: null }, 'C1'))
        ] }];
        data.db.actions = [];
        data.db.workoutDrafts = [];
        data.db.dailyPlans = [];
        data.db.libraryFilterTag = '';
        data.renderProfilePage();
    });
    return { context, page, outside, errors };
}

test('Tide routine dose: source preview and import agree, missing canonical dose still blocks launch', { timeout: 70000 }, async (t) => {
    const locations = [root, path.resolve(root, '../../..'), path.resolve(root, '../../../.claude/tools/playwright')];
    const candidate = locations.map((directory) => path.join(directory, 'node_modules/playwright')).find(existsSync);
    const { browser } = await launchAuditBrowser(require(candidate || 'playwright').chromium);
    try {
        for (const [width, height] of [[390, 844], [820, 1180]]) {
            const { context, page, errors, outside } = await localProfile(browser, width, height);
            try {
                await page.locator('#profileTideRoot .tide-profile-library-tabs')
                    .getByRole('button', { name: '训练方案', exact: true }).tap();
                const routine = page.locator('#profileContent[data-native-panel="routines"] .routine-card')
                    .filter({ hasText: '合成剂量方案' });
                const expand = routine.locator('[data-rl-action="toggle-routine-collapse"]');
                const rows = routine.locator('.routine-action-item');
                if (width === 390) {
                    // Simulate a formatter not yet available without bypassing real dose validation.
                    await page.evaluate(() => {
                        const host = /** @type {any} */ (window);
                        host.__doseAuditFormatter = host.trainingUi.formatDoseSummary;
                        delete host.trainingUi.formatDoseSummary;
                    });
                    await expand.tap();
                    assert.deepEqual(await rows.locator('small').allTextContents(),
                        ['剂量暂未加载', '剂量暂未加载', '剂量暂未加载']);
                    await expand.tap();
                    await page.evaluate(() => {
                        const host = /** @type {any} */ (window);
                        host.trainingUi.formatDoseSummary = host.__doseAuditFormatter;
                        delete host.__doseAuditFormatter;
                    });
                }
                await expand.tap();
                assert.equal(await rows.count(), 3);
                const source = await rows.evaluateAll((items) => items.map((row) => [
                    row.querySelector('.routine-action-name')?.textContent?.trim() || '',
                    row.querySelector('small')?.textContent?.trim() || ''
                ]));
                const snapshot = () => page.evaluate(() => JSON.stringify((/** @type {any} */ (window)).data.db.routines[0]));
                const before = await snapshot();
                assert.deepEqual(JSON.parse(before).actions.map((row) => row.work), [5, 5, 5]);
                assert.ok(await routine.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
                await routine.locator('[data-rl-action="load-routine"]').tap();
                const preview = page.getByTestId('training-import-preview');
                await preview.waitFor({ state: 'visible' });
                const imported = await preview.locator('.tu-import-list .tu-item-card').evaluateAll((items) => items.map((row, i) => [
                    row.querySelector('strong')?.textContent?.trim().slice(String(i + 1).length + 2) || '',
                    row.querySelector('small')?.textContent?.trim() || ''
                ]));
                t.diagnostic(width + ': ' + JSON.stringify({ source, imported }));
                assert.deepEqual(source, imported);
                assert.deepEqual(source.map(([name]) => name), ['计时动作 A', '手动动作 B', '缺参动作 C']);
                assert.match(source[0][1], /7 秒/);
                assert.match(source[1][1], /8 次\(手动\)/);
                assert.match(source[2][1], /待补参数/);
                assert.doesNotMatch(source[1][1] + source[2][1], /\d+\s*[秒s]/);
                assert.equal(await preview.locator('.tu-item-card').filter({ hasText: '缺参动作 C' })
                    .getByText(/待补充剂量/).count(), 1);
                assert.equal(await snapshot(), before, 'previews must not overwrite legacy work values');

                await page.locator('[data-imp-commit]').tap();
                await preview.waitFor({ state: 'detached' });
                const workout = page.locator('#workout.active.tide-workout');
                await workout.locator('#currentActionList .tu-item-card:visible').filter({ hasText: '缺参动作 C' }).waitFor();
                const draft = await page.evaluate(() => {
                    const host = /** @type {any} */ (window);
                    const data = host.data;
                    return data.db.workoutDrafts.find((row) => row.id === 'draft-free').items.map((item) => ({
                        name: item.name, mode: item.dose.mode, seconds: item.dose.sets[0].common.setDurationSec ?? null,
                        reps: item.dose.sets[0].common.reps ?? null,
                        incomplete: !host.trainingDosePure.resolveEffectiveDose(item).complete
                    }));
                });
                assert.deepEqual(draft.map(({ mode, seconds, incomplete }) => [mode, seconds, incomplete]),
                    [['timed-set', 7, false], ['manual-reps', null, false], ['timed-set', null, true]]);
                assert.equal(draft[1].reps, 8);
                assert.equal(await snapshot(), before);
                await page.evaluate(() => {
                    const host = /** @type {any} */ (window);
                    const runtime = host.trainingRuntime;
                    const prepare = runtime.prepareAndAcquireSession;
                    runtime.prepareAndAcquireSession = async (...args) => {
                        const result = await prepare.apply(runtime, args);
                        host.__doseAuditGate = { ok: result?.ok === true, error: result?.error || '' };
                        return result;
                    };
                });
                await workout.getByRole('button', { name: '开始训练', exact: true }).tap();
                await page.waitForFunction(() => Boolean((/** @type {any} */ (window)).__doseAuditGate));
                const gate = await page.evaluate(() => {
                    const host = /** @type {any} */ (window);
                    return { ...host.__doseAuditGate, playing: host.workout.isPlaying, active: host.trainingRuntime.hasActiveSession(),
                        owned: host.workoutTabLock.hasOwnership(), records: host.data.db.history.length };
                });
                assert.match(gate.error, /缺参动作 C.*(?:缺少|待补|不完整)/);
                assert.deepEqual({ ...gate, error: '' }, { ok: false, error: '', playing: false, active: false, owned: false, records: 0 });
                assert.deepEqual(errors, []);
                assert.deepEqual(outside, []);
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
    }
});
