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
            server.close(() => resolve(addr.port));
        });
    });
}

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2'
};

async function startServer() {
    const port = await freePort();
    const server = createServer(async (req, res) => {
        try {
            const cleanUrl = (req.url || '/').split('?')[0];
            const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
            const fullPath = path.resolve(root, rel);
            if (!fullPath.startsWith(root) || !existsSync(fullPath)) {
                res.statusCode = 404;
                res.end('Not Found');
                return;
            }
            const info = await stat(fullPath);
            if (info.isDirectory()) {
                res.statusCode = 404;
                res.end('Not Found');
                return;
            }
            const ext = path.extname(fullPath).toLowerCase();
            res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
            createReadStream(fullPath).pipe(res);
        } catch {
            res.statusCode = 500;
            res.end('Error');
        }
    });
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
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

test('P05 runtime: rest +/-/0 single-advance, pause & edit remaining suffix, journal v2 reload, manual-reps wait, and idempotent finalize', async () => {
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

        await page.goto(`${http.base}/index.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab) && Boolean(window.rehabV7));
        await page.locator('.nav-item[onclick*="\'workout\'"]').click();
        await page.waitForFunction(() => Boolean(window.trainingDosePure) && Boolean(window.trainingRuntime));

        // Seed library actions: 1 timed-set (2s work, 15s set rest, Set2 8s work) + 1 manual-reps (1 rep)
        await page.evaluate(() => {
            const now = Date.now();
            const d = window.trainingDosePure;
            window.data.db.actions = [
                {
                    id: 'lib-timed',
                    name: '计时深蹲',
                    category: 'training',
                    phase: 'main',
                    libOnly: true,
                    deleted: false,
                    updatedAt: now,
                    doseV2: d.createDoseV2({
                        mode: 'timed-set',
                        sets: [
                            d.createSetSpec({ setId: 'ts1', common: { setDurationSec: 2 }, restAfterSetSec: 15 }),
                            d.createSetSpec({ setId: 'ts2', common: { setDurationSec: 4 }, restAfterSetSec: 0 })
                        ],
                        restAfterItemSec: 0
                    })
                },
                {
                    id: 'lib-manual',
                    name: '手动仰卧起坐',
                    category: 'training',
                    phase: 'main',
                    libOnly: true,
                    deleted: false,
                    updatedAt: now,
                    doseV2: d.createDoseV2({
                        mode: 'manual-reps',
                        sets: [d.createSetSpec({ setId: 'mr1', common: { reps: 1 }, restAfterSetSec: 0 })],
                        restAfterItemSec: 0
                    })
                }
            ];
            window.data.save();
        });

        // Pick both from unified picker into workbench
        await page.waitForSelector('#workout.active');
        await page.locator('[data-v7-workout-editor-toggle]').click();
        await page.waitForSelector('[data-testid="training-action-picker"]');
        await page.locator('[data-choice-id]:has-text("计时深蹲") [data-picker-toggle]').first().click();
        await page.locator('[data-choice-id]:has-text("手动仰卧起坐") [data-picker-toggle]').first().click();
        await page.locator('[data-testid="training-picker-confirm"]').click();
        await page.waitForSelector('.tw-draft-entry');

        // Start workout with real click on playBtn
        await page.locator('#playBtn').click();
        await page.waitForSelector('[data-testid="training-runtime-phase"]');

        // Wait for set-rest phase (after 2s work)
        await page.waitForSelector('[data-testid="training-runtime-rest-plus"]', { timeout: 10000 });
        const initialRestVal = Number(await page.locator('#mainTime').textContent());
        assert.ok(initialRestVal >= 10 && initialRestVal <= 15, `expected set-rest around 15s, got ${initialRestVal}`);

        // +15s rest adjustment
        await page.locator('[data-testid="training-runtime-rest-plus"]').click();
        const afterPlus = Number(await page.locator('#mainTime').textContent());
        assert.ok(afterPlus >= initialRestVal + 13, `expected +15s jump (${initialRestVal} -> ${afterPlus})`);

        // -15s twice -> drops to floor 0 -> single advance into Set 2 (NOT skipping Set 2!)
        await page.locator('[data-testid="training-runtime-rest-minus"]').click();
        await page.locator('[data-testid="training-runtime-rest-minus"]').click();
        await page.waitForFunction(() => {
            const text = document.querySelector('[data-testid="training-runtime-phase"]')?.textContent || '';
            return text.includes('第 2/2 组') && text.includes('进行中');
        }, { timeout: 5000 });

        // Capture current planRevision before pause/edit, then click edit-remaining while on Set 2 -> pauses immediately
        const revBeforeMatch = (await page.locator('[data-testid="training-runtime-phase"]').textContent()).match(/rev\.(\d+)/);
        const revBefore = Number(revBeforeMatch?.[1] || 1);
        await page.locator('[data-testid="training-runtime-edit-remaining"]').click();
        await page.waitForSelector('[data-testid="training-dose-editor"]');
        assert.equal(await page.evaluate(() => window.workout?.isPaused), true, 'edit-remaining must immediately pause workout');

        // Cancel preserves paused state (T15)
        await page.locator('dialog.tide-dose-sheet').getByRole('button', { name: '关闭', exact: true }).click();
        await page.waitForFunction(() => !document.querySelector('[data-testid="training-task-shell"]'));
        assert.equal(await page.evaluate(() => window.workout?.isPaused), true, 'cancelling edit-remaining must keep workout paused');

        // Reopen edit-remaining, change rest/note or add 3rd set? Edit Action 2 / Set 2 note, wait: Set 1 is locked disabled!
        await page.locator('[data-testid="training-runtime-edit-remaining"]').click();
        await page.waitForSelector('[data-testid="training-dose-editor"]');
        const firstSetDisabled = await page.locator('.tu-set-card').nth(0).locator('[data-dose-field="setDurationSec"]').isDisabled();
        const secondSetDisabled = await page.locator('.tu-set-card').nth(1).locator('[data-dose-field="setDurationSec"]').isDisabled();
        assert.equal(firstSetDisabled, true, 'completed Set 1 must be read-only in remaining editor');
        assert.equal(secondSetDisabled, true, 'in-progress Set 2 must be read-only in remaining editor');
        // Add a new Set 3 of 1s while keeping remaining scope
        await page.locator('[data-set-add]').click();
        const set3Card = page.locator('.tu-set-card').nth(2);
        await set3Card.locator('[data-dose-field="setDurationSec"]').fill('1');
        await set3Card.locator('[data-dose-field="restAfterSetSec"]').fill('0');
        await page.locator('[data-testid="training-editor-save"]').click();
        await page.waitForFunction(() => !document.querySelector('[data-testid="training-task-shell"]'));
        assert.equal(await page.evaluate(() => window.workout?.isPaused), true, 'saving edit-remaining keeps workout paused');
        const revText = await page.locator('[data-testid="training-runtime-phase"]').textContent();
        assert.ok(revText.includes(`rev.${revBefore + 1}`), `planRevision must increment to rev.${revBefore + 1}, got ${revText}`);

        // Reload page -> accept beforeunload, explicitly resume the saved session -> verify Journal v2 restores paused rev
        await page.evaluate(() => window.data.flush?.());
        const acceptReload = (d) => d.accept();
        page.on('dialog', acceptReload);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab));
        assert.equal(await page.evaluate(() => Boolean(window.workout?.isPlaying)), false, 'reload alone must not start a session');
        await page.locator('#playBtn[data-tw-resume="true"]').click();
        const recovery = page.getByRole('dialog', { name: '恢复未完成的训练' });
        await recovery.waitFor();
        await recovery.getByRole('button', { name: '继续这次训练', exact: true }).click();
        await recovery.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => Boolean(window.workout?.isPlaying) && window.trainingRuntime?.hasOwnership?.());
        page.off('dialog', acceptReload);
        await page.waitForSelector('#workout.active .tw-live:not([hidden])');
        await page.waitForSelector('[data-testid="training-runtime-phase"]');
        assert.equal(await page.evaluate(() => window.workout?.isPaused), true, 'reloaded paused session must stay paused');
        assert.ok((await page.locator('[data-testid="training-runtime-phase"]').textContent()).includes(`rev.${revBefore + 1}`), `journal v2 must preserve planRevision rev.${revBefore + 1}`);

        // Resume via playBtn -> finishes timed Set 2 & Set 3 -> arrives at manual-reps ("手动仰卧起坐")
        await page.locator('#playBtn').click();
        await page.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        const manualBadge = await page.locator('[data-testid="training-runtime-phase"]').textContent();
        assert.ok(manualBadge.includes('手动仰卧起坐') && manualBadge.includes('手动计次'), `expected manual-reps phase, got ${manualBadge}`);

        // Verify manual-reps does NOT auto-skip after 1.5s wait (T18)
        await page.waitForTimeout(1500);
        assert.equal(await page.locator('[data-testid="training-runtime-confirm-step"]').isVisible(), true, 'T18: manual-reps must not auto-advance without user click');

        // Confirm manual step -> completes workout cleanly (short compiled run writes exactly 1 history entry!)
        await page.locator('[data-testid="training-runtime-confirm-step"]').click();
        await page.waitForFunction(() => !window.workout?.isPlaying, { timeout: 5000 });

        // Calling finish() twice must not duplicate history entry (T20 finalizeId idempotency)
        const historyCheck = await page.evaluate(() => {
            window.workout?.finish?.();
            const list = (window.data?.db?.history || []).filter((h) => h && !h.deleted);
            return {
                count: list.length,
                hasFinalizeId: Boolean(list[0]?.finalizeId),
                tabLockCleared: !localStorage.getItem('rehab_training_tab_lock')
            };
        });
        assert.equal(historyCheck.count, 1, 'exactly 1 history entry should be saved');
        assert.equal(historyCheck.hasFinalizeId, true, 'history entry must contain finalizeId');
        assert.equal(historyCheck.tabLockCleared, true, 'tab lock must be released after finish');

        // Tab switch + reload persistence check
        await page.evaluate(async () => {
            await window.data.saveAndBackup?.();
            await window.data.flush?.();
        });
        // The Tide completion sheet owns navigation until dismissed.
        const summary = page.locator('#tide-workout-summary');
        await summary.waitFor();
        await summary.getByRole('button', { name: '查看训练记录', exact: true }).click();
        await summary.waitFor({ state: 'hidden' });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready');
        const reloadedHistoryCount = await page.evaluate(() => (window.data.db.history || []).filter((h) => !h.deleted).length);
        assert.equal(reloadedHistoryCount, 1);

        assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('; ')}`);
        assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('; ')}`);
        await context.close();
    } finally {
        await browser.close();
        http.server.close();
    }
});
