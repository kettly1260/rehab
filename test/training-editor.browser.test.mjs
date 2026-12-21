// @ts-nocheck
import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(root, '../../..');

async function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            server.close(() => resolve(typeof addr === 'object' && addr ? addr.port : 0));
        });
    });
}

function mimeFor(file) {
    if (file.endsWith('.html')) return 'text/html; charset=utf-8';
    if (file.endsWith('.js') || file.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
    if (file.endsWith('.css')) return 'text/css; charset=utf-8';
    if (file.endsWith('.json') || file.endsWith('.webmanifest')) return 'application/json; charset=utf-8';
    if (file.endsWith('.svg')) return 'image/svg+xml';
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
    const candidates = [
        path.join(root, 'node_modules', 'playwright', 'package.json'),
        path.join(repoRoot, 'node_modules', 'playwright', 'package.json')
    ];
    for (const pkg of candidates) {
        if (existsSync(pkg)) return createRequire(pkg)('playwright');
    }
    return createRequire(path.join(root, 'package.json'))('playwright');
}

async function verifyFivePointHit(locator, label) {
    await locator.scrollIntoViewIfNeeded();
    await locator.page().waitForFunction(() => !document.getAnimations({ subtree: true }).some((a) => String(a.effect?.pseudoElement || '').startsWith('::view-transition')));
    const hit = await locator.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const samples = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]];
        return {
            width: r.width,
            height: r.height,
            rect: { top: r.top, left: r.left, right: r.right, bottom: r.bottom },
            innerWidth,
            innerHeight,
            inViewport: r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
            samples: samples.map(([fx, fy]) => {
                const target = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
                return { owned: !!target && (target === el || el.contains(target)), tag: target?.tagName || null, cls: target?.className || '' };
            })
        };
    });
    assert.ok(hit.width >= 44 && hit.height >= 44, `${label} touch target too small: ${hit.width}x${hit.height}`);
    assert.equal(hit.inViewport, true, `${label} not in viewport: ${JSON.stringify(hit.rect)}`);
    assert.ok(hit.samples.every((s) => s.owned), `${label} hit obstructed: ${JSON.stringify(hit)}`);
}

test('P04 E01-E26: library standalone CRUD, unified picker, per-set & zero-rest editor, batch edit, and 390x844 hit-testing', async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    const consoleErrors = [];
    const pageErrors = [];

    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
        page.on('pageerror', (e) => pageErrors.push(String(e)));

        await page.goto(`${http.base}/index.html#/profile/library`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab));
        const manageChoice = async name => {
            await page.locator('#workout [data-tw="manage"]').click();
            await page.getByRole('dialog', { name: '管理本次训练清单' }).getByRole('button', { name }).click();
        };
        const openAdvanced = async () => {
            const advanced = page.locator('[data-testid="training-dose-editor"] [data-dose-fold="advanced"]');
            if (!(await advanced.evaluate(el => el.open))) await advanced.locator(':scope > summary').click();
        };
        const chooseMode = async mode => {
            await openAdvanced();
            await page.locator('[data-dose-choice="mode"][value="' + mode + '"]').click();
        };

        // E01/E02/E03/E20: Open the real Library deep link, then create and persist an action.
        const library = page.locator('#profile.active #profileTideRoot [data-profile-section="actions"]');
        await library.getByRole('button', { name: '新增动作', exact: true }).click();

        await page.waitForSelector('[data-testid="training-dose-editor"]');
        await page.locator('[data-item-field="name"]').fill('靠墙静蹲库动作');
        await chooseMode('timed-set');
        await page.locator('[data-dose-field="setCount"]').fill('2');
        await page.locator('[data-dose-field="setDurationSec"]').fill('35');
        await verifyFivePointHit(page.locator('[data-testid="training-editor-save"]'), 'editor save button');
        await page.locator('[data-testid="training-editor-save"]').click();

        const libraryItem = library.locator('.pfLibraryActionItem', { hasText: '靠墙静蹲库动作' });
        await libraryItem.waitFor();
        await page.evaluate(() => window.data.flush?.());
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab));
        const persistedLib = await page.evaluate(() => (window.data.db.actions || []).filter((a) => a.libOnly && !a.deleted));
        assert.equal(persistedLib.length, 1);
        assert.equal(persistedLib[0].name, '靠墙静蹲库动作');
        assert.equal(persistedLib[0].doseV2.mode, 'timed-set');
        assert.equal(persistedLib[0].doseV2.sets[0].common.setDurationSec, 35);

        // E20: Archive & Undo in Library
        await libraryItem.locator('.pfListRow').click();
        await libraryItem.getByRole('button', { name: '归档动作', exact: true }).click();
        await page.locator('.md-modal [data-rl-ok]').click();
        await library.getByRole('button', { name: '已归档', exact: true }).click();
        await libraryItem.waitFor();
        const archived = libraryItem.locator('.pfListRow');
        if ((await archived.getAttribute('aria-expanded')) !== 'true') await archived.click();
        await libraryItem.getByRole('button', { name: '撤销归档', exact: true }).click();
        await library.getByRole('button', { name: '全部', exact: true }).click();
        await libraryItem.waitFor();

        // Seed 1 prescription item (missing dose '2组') + 1 recovery personal item for E04-E19
        await page.evaluate(() => {
            const now = Date.now();
            window.data.db.actions.push({
                id: 'lib-ankle', name: '踝泵活动', category: 'recovery', phase: 'warmup',
                sets: 2, reps: 12, work: 3, repRest: 0, actionRest: 20, groupRest: 30,
                libOnly: true, deleted: false, updatedAt: now
            });
            window.data.db.health.rehabWeekly = [{
                id: 'wk-e', weekStart: '2026-12-01', deleted: false, updatedAt: now,
                actions: [{ actionId: 'rx-1', name: '处方缺量抬腿', dosage: '2组', category: '康复', updatedAt: now }]
            }];
            window.data.save();
        });

        // E04-E09: From Workout tab -> Open unified picker (must NOT leave workout tab!)
        await page.locator('.nav-item[onclick*="\'workout\'"]').click();
        await page.waitForSelector('#workout.active');
        await page.locator('[data-v7-workout-editor-toggle]').click();
        await page.waitForSelector('[data-testid="training-action-picker"]');

        const stayedOnWorkout = await page.evaluate(() => document.querySelector('.page.active')?.id === 'workout');
        assert.equal(stayedOnWorkout, true, 'E04: opening picker from workout must keep workout active');
        const navInert = await page.evaluate(() => {
            document.querySelector('nav.md-nav-rail button')?.focus();
            return !!document.querySelector('dialog.tide-action-picker:modal')?.contains(document.activeElement);
        });
        assert.equal(navInert, true, 'background nav must be inert while task shell is open');

        // E05/E06: Search A, select A, switch filter, select B, clear search, open detail & return -> both preserved
        await page.locator('[data-testid="training-picker-search"]').fill('踝泵');
        await page.locator('[data-choice-id]:has-text("踝泵活动") [data-picker-toggle]').first().click();
        await page.getByRole('button', { name: /来源筛选与新建/ }).click();
        await page.locator('[data-picker-filter="prescription"]').click();
        await page.locator('[data-testid="training-picker-search"]').fill('');
        await page.locator('[data-choice-id]:has-text("处方缺量抬腿") [data-picker-toggle]').first().click();
        assert.equal(await page.locator('[data-testid="training-picker-confirm"]').textContent(), '添加 2 项到清单');

        await page.locator('[data-picker-filter="all"]').click();
        await page.locator('[data-choice-id]:has-text("踝泵活动") [data-picker-detail]').first().click();
        await page.waitForSelector('.tap-details');
        await page.locator('dialog.tide-action-picker [data-tu-action="back"]').first().click();
        await page.waitForSelector('[data-testid="training-action-picker"]');
        assert.equal(await page.locator('[data-testid="training-picker-confirm"]').textContent(), '添加 2 项到清单');

        // E07: Click confirm (double-tap protection adds exactly 2)
        await page.locator('[data-testid="training-picker-confirm"]').click();
        await page.waitForSelector('[data-testid="training-workbench"]');
        const itemCountAfterAdd = await page.locator('[data-testid^="training-item-"]').filter({ hasNot: page.locator('[data-testid^="training-item-remove-"]') }).count();
        assert.equal(itemCountAfterAdd, 2);

        // E11/E12/E13: Edit first item -> trigger validation error -> preserve inputs -> per-set edit -> 0 rest & note-only edit
        const firstCard = page.locator('.tw-draft-entry').first();
        await firstCard.locator('[data-wb-edit]').last().click();
        await page.waitForSelector('[data-testid="training-dose-editor"]');

        // Switch to per-set, set set 1 & set 2 differently, set 0 repRest, 0 setRest, 90 itemRest, and note
        await openAdvanced();
        await page.locator('[data-toggle-perset="perset"]').click();
        const setCards = page.locator('.tu-set-card');
        assert.equal(await setCards.count(), 2);
        await setCards.nth(0).locator('[data-dose-field="reps"]').fill('8');
        await setCards.nth(0).locator('[data-dose-field="restAfterSetSec"]').fill('0');
        await setCards.nth(0).locator('[data-dose-field="restBetweenRepsSec"]').fill('0');
        await setCards.nth(1).locator('[data-dose-field="reps"]').fill('12');
        await setCards.nth(1).locator('[data-dose-field="restAfterSetSec"]').fill('0');
        await page.locator('.tu-collapse-summary').click();
        await page.locator('[data-dose-field="restAfterItemSec"]').fill('90');
        await openAdvanced();
        await page.locator('[data-item-field="note"]').fill('初始备注');
        await page.locator('[data-testid="training-editor-save"]').click();

        await page.waitForSelector('.tw-draft-entry');
        // Note-only edit preserves 0/0/90 and per-set values after reload
        await page.locator('.tw-draft-entry').first().locator('[data-wb-edit]').last().click();
        await page.waitForSelector('[data-testid="training-dose-editor"]');
        await openAdvanced();
        await page.locator('[data-item-field="note"]').fill('仅改备注测试');
        await page.locator('[data-testid="training-editor-save"]').click();
        await page.evaluate(() => window.data.flush?.());
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab));
        await page.locator('.nav-item[onclick*="\'workout\'"]').click();
        await page.waitForSelector('.tw-draft-entry');

        const savedItem = await page.evaluate(() => {
            const draft = (window.data.db.workoutDrafts || []).find((d) => d.id === 'draft-free');
            return draft?.items?.[0] || null;
        });
        assert.equal(savedItem.note, '仅改备注测试');
        assert.equal(savedItem.dose.sets[0].common.reps, 8);
        assert.equal(savedItem.dose.sets[1].common.reps, 12);
        assert.equal(savedItem.dose.sets[0].restAfterSetSec, 0);
        assert.equal(savedItem.dose.sets[0].common.restBetweenRepsSec, 0);
        assert.equal(savedItem.dose.restAfterItemSec, 90);

        // E17 / V04: Scroll to last item remove button at 390x844 and check 5-point elementFromPoint + remove + undo
        await manageChoice(/整理动作顺序与选择/);
        const lastRemoveBtn = page.locator('[data-testid^="training-item-remove-"]').last();
        await verifyFivePointHit(lastRemoveBtn, 'last item remove button');
        await lastRemoveBtn.click();
        assert.equal(await page.locator('.tw-draft-entry').count(), 1);
        await manageChoice(/撤销上一步修改/);
        await page.waitForFunction(() => document.querySelectorAll('#workout .tw-draft-entry').length === 2);
        assert.equal(await page.locator('.tw-draft-entry').count(), 2);

        // E15: Batch select & batch set rest = 0
        await page.locator('.tw-draft-select').nth(0).check();
        await page.locator('.tw-draft-select').nth(1).check();
        await manageChoice(/批量调整参数/);
        const batch = page.getByRole('dialog', { name: /批量调整参数/ });
        await batch.waitFor();
        assert.equal(await batch.evaluate(node => node.tagName), 'DIALOG');
        assert.equal(await batch.locator('.tu-task-shell, .tu-batch-editor, .md-modal-card').count(), 0);
        assert.equal(await batch.locator('[data-b-val="restAfterSetSec"]').isVisible(), false);
        assert.equal(await batch.locator('[data-b-apply]').isDisabled(), true);
        await page.waitForSelector('[data-b-mask="restAfterSetSec"]');
        await page.locator('[data-b-mask="restAfterSetSec"]').check();
        await page.locator('[data-b-val="restAfterSetSec"]').fill('0');
        await page.locator('[data-b-apply]').click();
        await batch.waitFor({ state: 'detached' });
        assert.deepEqual(await page.evaluate(() => window.data.db.workoutDrafts.find(draft => draft.id === 'draft-free')
            .items.map(item => item.dose.sets.length > 0 && item.dose.sets.every(set => set.restAfterSetSec === 0))), [true, true]);

        // E13/E14: Validation failure preserves inputs & mode toggle preserves per-mode buffer
        await page.locator('.tw-draft-entry').first().locator('[data-wb-edit]').last().click();
        await page.waitForSelector('[data-testid="training-dose-editor"]');
        await chooseMode('timed-set');
        await page.locator('[data-dose-field="setDurationSec"]').first().fill('42');
        await chooseMode('paced-reps');
        await page.locator('[data-dose-field="reps"]').first().fill('9');
        await chooseMode('timed-set');
        assert.equal(await page.locator('[data-dose-field="setDurationSec"]').first().inputValue(), '42', 'E14: mode switch back restores buffered value');
        await page.locator('[data-dose-field="setDurationSec"]').first().fill('');
        await page.locator('[data-testid="training-editor-save"]').click();
        await page.waitForSelector('.tu-error-banner');
        await chooseMode('paced-reps');
        assert.equal(await page.locator('[data-dose-field="reps"]').first().inputValue(), '9', 'E13: failed validation preserves user edits');
        page.once('dialog', (d) => d.accept());
        await page.locator('[data-tu-action="close-all"]').click();
        await page.waitForFunction(() => !document.querySelector('[data-testid="training-task-shell"]'));

        // K01: XSS / quote / HTML tag injection in action name & note executes zero scripts
        await page.evaluate(() => { window.__xssFired = false; });
        await page.locator('.tw-draft-entry').first().locator('[data-wb-edit]').last().click();
        await openAdvanced();
        await page.locator('[data-item-field="name"]').fill('"><img src=x onerror="window.__xssFired=true">安全测试');
        await page.locator('[data-item-field="note"]').fill('<script>window.__xssFired=true</script>');
        await page.locator('[data-testid="training-editor-save"]').click();
        await page.waitForSelector('.tw-draft-entry');
        assert.equal(await page.evaluate(() => window.__xssFired), false, 'K01: untrusted name/note must render as text only');

        // E18/E19: Soft keyboard / visualViewport resize keeps save button visible & Escape/Back closes one layer without losing draft
        await page.locator('#workout [data-tw="add"]').click();
        await page.waitForSelector('[data-testid="training-action-picker"]');
        await page.setViewportSize({ width: 390, height: 500 });
        await verifyFivePointHit(page.locator('[data-testid="training-picker-confirm"]'), 'picker confirm under reduced keyboard viewport');
        await page.setViewportSize({ width: 390, height: 844 });
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-testid="training-task-shell"]'));
        assert.equal(await page.evaluate(() => !document.querySelector('nav.md-nav-rail')?.hasAttribute('inert')), true, 'inert cleared after Escape');
        assert.equal(await page.locator('.tw-draft-entry').count(), 2, 'E19: Escape closes shell without losing draft');

        // E25: F15 500-action catalog search must keep input focus without drops
        await page.evaluate(() => {
            const now = Date.now();
            for (let i = 0; i < 500; i += 1) {
                window.data.db.actions.push({
                    id: `f15-${i}`, name: `大目录测试动作-${i}`, category: 'training',
                    sets: 2, reps: 10, work: 3, libOnly: true, deleted: false, updatedAt: now
                });
            }
        });
        await page.locator('#workout [data-tw="add"]').click();
        await page.waitForSelector('[data-testid="training-picker-search"]');
        const searchBox = page.locator('[data-testid="training-picker-search"]');
        await searchBox.click();
        await searchBox.type('大目录测试动作-499', { delay: 5 });
        const hasFocus = await searchBox.evaluate((el) => document.activeElement === el);
        assert.equal(hasFocus, true, 'E25: search input must stay focused across typing in 500-item catalog');
        await page.waitForSelector('[data-choice-id]:has-text("大目录测试动作-499")');
        await page.locator('dialog.tide-action-picker [data-tu-action="close-all"]').click();

        assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('; ')}`);
        assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('; ')}`);
        await context.close();
    } finally {
        await browser.close();
        http.server.close();
    }
});
