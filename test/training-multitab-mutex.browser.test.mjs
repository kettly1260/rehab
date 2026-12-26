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
            res.setHeader('Content-Type', MIME[path.extname(fullPath).toLowerCase()] || 'application/octet-stream');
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
    for (const pkg of [path.join(root, 'node_modules', 'playwright', 'package.json'), path.join(repoRoot, 'node_modules', 'playwright', 'package.json')]) {
        if (existsSync(pkg)) return createRequire(pkg)('playwright');
    }
    return createRequire(path.join(root, 'package.json'))('playwright');
}

async function openWorkoutPage(context, baseUrl, onDialog = null, { direct = false } = {}) {
    const page = await context.newPage();
    const bootErrors = [];
    const captureBootError = error => bootErrors.push(String(error));
    page.on('pageerror', captureBootError);
    if (onDialog) page.on('dialog', onDialog);
    let step = 'navigation';
    try {
        await page.goto(`${baseUrl}/index.html${direct ? '#/workout' : ''}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
        step = 'data readiness';
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab) && Boolean(window.rehabV7), null, { polling: 100, timeout: 20000 });
        if (!direct) {
            step = 'Workout navigation';
            await page.locator('.nav-item[onclick*="\'workout\'"]').click({ timeout: 20000 });
        }
        step = 'Workout readiness';
        await page.waitForFunction(() => (
            document.documentElement.dataset.activePage === 'workout'
            && Boolean(window.rehabV7)
            && Boolean(window.trainingDosePure)
            && Boolean(window.trainingRuntime)
            && Boolean(window.workoutTabLock)
            && Boolean(window.workoutState)
        ), null, { polling: 100, timeout: 20000 });
        return page;
    } catch (error) {
        const diagnostic = await Promise.race([
            page.evaluate(() => ({ ready: window.data?._readyState, storage: window.data?._storageMode,
                blocked: window.data?._storage?.blocked, activePage: document.documentElement.dataset.activePage,
                hidden: document.hidden, nav: !!document.querySelector('.nav-item[onclick*="\'workout\'"]'),
                toast: document.querySelector('#appToast')?.textContent || '' })).catch(() => null),
            new Promise(resolve => setTimeout(() => resolve(null), 1000))
        ]);
        throw new Error(`Workout page ${step} failed: ${JSON.stringify({ diagnostic, bootErrors })}`, { cause: error });
    } finally {
        page.off('pageerror', captureBootError);
    }
}

async function openTakeoverSheet(page) {
    await page.locator('#playBtn[data-tw-resume="true"]').click();
    const sheet = page.getByRole('dialog', { name: '恢复未完成的训练' });
    await sheet.waitFor();
    return sheet;
}
async function confirmTakeoverSheet(sheet) {
    await sheet.getByRole('button', { name: '查看接管选项', exact: true }).click();
    await sheet.waitFor({ state: 'hidden' });
}
async function requestTakeover(page) {
    await confirmTakeoverSheet(await openTakeoverSheet(page));
}

async function seedManualWorkout(page) {
    await page.waitForFunction(() => window.data._storageMode === 'idb' && !!window.storageCollections);
    await page.evaluate(async () => {
        const d = window.trainingDosePure;
        const item = d.createWorkoutItem({
            itemId: 'mt-item-1',
            name: '双标签互斥深蹲',
            category: 'training',
            phase: 'main',
            sourceRef: { kind: 'personal', actionId: 'mt-a1' },
            dose: d.createDoseV2({
                mode: 'manual-reps',
                sets: [d.createSetSpec({ setId: 'mt-s1', common: { reps: 1 }, restAfterSetSec: 0 })],
                restAfterItemSec: 0
            })
        });
        window.data.db.workoutDrafts = [d.createWorkoutDraft({ id: 'draft-free', context: { kind: 'free' }, items: [item] })];
        window.data.db.actions = [d.projectDoseV2ToLegacyFields(item.dose, { id: 'mt-item-1', name: item.name, libOnly: false, doseV2: item.dose, updatedAt: Date.now() })];
        // Canonicalize the first-run search policy mirror before taking a native revision baseline.
        await window.searchStore.init();
        window.ai.syncToDataDb();
        window.data.normalizeDb();
        window.data.save({render:false,sync:false});
        await window.data.flush({sync:false});
        const root = await window.storageIdb.get(window.data.DB_KEY);
        if (!root?.workoutDrafts?.some(row=>row.id==='draft-free')) throw new Error('fixture draft was not durably saved');
        window.data.render('workout');
        window.trainingUi?.renderWorkbench?.();
    });
}

async function currentRunId(page) {
    const id = await page.evaluate(()=>window.trainingRuntime.getSession()?.runId || window.workout._legacyRunId);
    assert.ok(id, 'active run identity must be captured before completion');
    return id;
}

async function waitForDurableReceipt(page, runId) {
    // Playwright waitForFunction treats a returned Promise as truthy before
    // its value resolves. Poll the awaited boolean on the Node side instead.
    const deadline = Date.now() + 12000;
    let state;
    do {
        state = await page.evaluate(async id => {
            const d = window.data, w = window.workoutState;
            const db = await window.storageIdb.open();
            const tx = db.transaction(['kv', 'history'], 'readonly');
            const stamp = tx.objectStore('kv').get(d.DB_KEY + ':working-revision-v1');
            const root = tx.objectStore('kv').get(d.DB_KEY);
            const history = tx.objectStore('history').getAll();
            await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);});
            return {
                runId:id, playing:window.workout.isPlaying || !!window.cardio?.isRunning,
                saving:!!w._settlementSaving || !!window.cardio?._isSavingEdit,
                pending:w.readPendingSettlement()?.runId || null,
                blocked:d._storage.blocked,dirty:d._dbDirty,mode:d._storageMode,
                toast:document.querySelector('#appToast')?.textContent,
                nativeRows:history.result.filter(row=>row?.finalizeId===id).map(row=>({id:row.id,deleted:row.deleted})),
                stamp:stamp.result,modified:root.result?.lastModified,ledger:window.workoutTabLock.isFinalized(id)&&await window.workoutTabLock.isFinalizedAsync(id),
                lock:!!localStorage.getItem('rehab_training_tab_lock'),journal:!!localStorage.getItem('rehab_active_session')
            };
        },runId);
        if (!state.playing && !state.saving && !state.pending && !state.lock && !state.journal && state.ledger &&
                state.nativeRows.length===1 && !state.nativeRows[0].deleted) return state;
        await new Promise(resolve => setTimeout(resolve,100));
    } while (Date.now() < deadline);
    console.log('durable completion diagnostic', JSON.stringify(state));
    throw new Error('durable receipt not confirmed within 12000 ms: '+runId);
}

async function reloadReady(page) {
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(()=>window.data?._readyState==='ready' && window.data._storageMode==='idb' && !!window.storageCollections);
    await page.evaluate(()=>window.data.flush({sync:false}));
}
async function clearDurableHistory(page) {
    // Independent fixture cleanup must use a freshly verified working revision,
    // not overwrite native records from the stale side of a previous race.
    await reloadReady(page);
    await page.evaluate(async()=>{
        if(window.workoutState.readPendingSettlement()||localStorage.getItem('rehab_active_session')||localStorage.getItem('rehab_training_tab_lock'))throw new Error('fixture cleanup attempted before durable completion '+JSON.stringify({pending:window.workoutState.readPendingSettlement(),journal:localStorage.getItem('rehab_active_session'),lock:localStorage.getItem('rehab_training_tab_lock'),playing:window.workout.isPlaying,dirty:window.data._dbDirty,ready:window.data._readyState}));
        window.data.db.history=[];
        window.data.save({render:false,sync:false});
        await window.data.flush({sync:false});
        if((await window.storageCollections.getAll()).length)throw new Error('fixture history clear not durable');
    });
}

test('Dual-tab concurrency E2E: modern strength, cardio and native settlement invariants', { timeout: 180000 }, async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    const consoleErrors = [];
    const pageErrors = [];

    const bindErrors = (p, name) => {
        p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${name}: ${m.text()}`); });
        p.on('pageerror', (e) => pageErrors.push(`${name}: ${String(e)}`));
    };

    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        context.setDefaultTimeout(20000);
        context.setDefaultNavigationTimeout(20000);

        // =========================================================================
        // 1. SIMULTANEOUS START: Two tabs click #playBtn at the same instant
        // =========================================================================
        const pSim1 = await openWorkoutPage(context, http.base);
        bindErrors(pSim1, 'sim1');
        await seedManualWorkout(pSim1);
        const firstStamp=await pSim1.evaluate(async()=>({stamp:(await window.storageIdb.getBackupState(window.data.DB_KEY)).revision,modified:window.data.db.lastModified}));
        const pSim2 = await openWorkoutPage(context, http.base);
        bindErrors(pSim2, 'sim2');
        await pSim2.evaluate(async () => { await window.data.flush({sync:false}); window.data.render('workout'); window.trainingUi?.renderWorkbench?.(); });
        const secondStamp=await pSim2.evaluate(async()=>({stamp:(await window.storageIdb.getBackupState(window.data.DB_KEY)).revision,modified:window.data.db.lastModified}));
        assert.deepEqual(secondStamp,firstStamp,'A clean second boot must not advance the working revision');

        const dismissConflict = async (d) => { await d.dismiss(); };
        pSim1.on('dialog', dismissConflict);
        pSim2.on('dialog', dismissConflict);
        await Promise.all([
            pSim1.locator('#playBtn').click(),
            pSim2.locator('#playBtn').click()
        ]);
        await pSim1.waitForTimeout(200);
        pSim1.off('dialog', dismissConflict);
        pSim2.off('dialog', dismissConflict);

        const simStates = await Promise.all([
            pSim1.evaluate(() => ({ playing: window.workout.isPlaying, owned: window.trainingRuntime.hasOwnership(), hasInt: window.workout.sessionInt !== null })),
            pSim2.evaluate(() => ({ playing: window.workout.isPlaying, owned: window.trainingRuntime.hasOwnership(), hasInt: window.workout.sessionInt !== null }))
        ]);
        const simPlayingCount = simStates.filter((s) => s.playing && s.owned).length;
        const simIdle = simStates.find((s) => !s.owned);
        assert.equal(simPlayingCount, 1, 'Simultaneous #playBtn clicks must yield strictly ONE active owner');
        assert.equal(simIdle.playing, false, 'Loser of simultaneous start must never set isPlaying=true');
        assert.equal(simIdle.hasInt, false, 'Loser of simultaneous start must never start sessionInt');

        const simWinnerPage = simStates[0].owned ? pSim1 : pSim2;
        const simLoserPage = simStates[0].owned ? pSim2 : pSim1;
        const simRun = await currentRunId(simWinnerPage);
        await simWinnerPage.locator('[data-testid="training-runtime-confirm-step"]').click({ noWaitAfter: true });
        await waitForDurableReceipt(simWinnerPage,simRun);
        await clearDurableHistory(simWinnerPage);
        await pSim1.close();
        await pSim2.close();

        // =========================================================================
        // 2. POLITE TAKEOVER + DECLINE SAFETY + IDLE PAGEHIDE JOURNAL PROTECTION
        // =========================================================================
        const pageA = await openWorkoutPage(context, http.base);
        bindErrors(pageA, 'tabA');
        await pageA.locator('#playBtn').click();
        await pageA.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });

        const tabAStart = await pageA.evaluate(() => ({
            tabId: window.trainingRuntime.getTabId(),
            playing: window.workout.isPlaying,
            owned: window.trainingRuntime.hasOwnership(),
            runId: window.trainingRuntime.getSession()?.runId || '',
            lock: JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null'),
            journal: Boolean(localStorage.getItem('rehab_active_session'))
        }));
        assert.equal(tabAStart.playing, true);
        assert.equal(tabAStart.owned, true);
        assert.equal(tabAStart.journal, true);
        const origRunId = tabAStart.runId;

        let declineDialogCount = 0;
        const declineHandler = async (d) => { declineDialogCount += 1; await d.dismiss(); };
        const pageB = await openWorkoutPage(context, http.base, declineHandler);
        assert.equal(declineDialogCount, 0, 'Entering another tab must never request takeover without explicit intent');
        await requestTakeover(pageB);
        pageB.off('dialog', declineHandler);
        bindErrors(pageB, 'tabB');
        assert.equal(declineDialogCount, 1, 'Tab B must prompt takeover confirmation exactly once after explicit recovery selection');

        const afterDecline = await pageB.evaluate(() => ({
            bPlaying: window.workout.isPlaying,
            bOwned: window.trainingRuntime.hasOwnership(),
            lock: JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null'),
            journalStillExists: Boolean(localStorage.getItem('rehab_active_session'))
        }));
        assert.equal(afterDecline.bPlaying, false);
        assert.equal(afterDecline.bOwned, false);
        assert.equal(afterDecline.lock?.tabId, tabAStart.tabId);
        assert.equal(afterDecline.journalStillExists, true);
        assert.equal(await pageA.evaluate(() => window.workout.isPlaying && window.trainingRuntime.hasOwnership()), true);

        const acceptHandler = async (d) => { await d.accept(); };
        await pageB.bringToFront();
        pageB.on('dialog', acceptHandler);
        await pageB.reload({ waitUntil: 'load' });
        await requestTakeover(pageB);
        await pageB.waitForFunction(() => document.documentElement.dataset.activePage === 'workout' && Boolean(window.rehabV7) && Boolean(window.workout?.isPlaying) && Boolean(window.trainingRuntime?.hasOwnership?.()), null, { timeout: 15000, polling: 100 });
        pageB.off('dialog', acceptHandler);

        await pageA.bringToFront();
        await pageA.waitForFunction(() => !window.workout?.isPlaying && !window.trainingRuntime?.hasOwnership?.() && !window.trainingRuntime?.getSession?.(), null, { timeout: 5000, polling: 100 });
        const notice = pageA.locator('[data-testid="training-runtime-yielded"]');
        await notice.waitFor({ state: 'visible' });
        assert.equal(await notice.count(), 1, 'Yielded notice must be unique');
        assert.equal(await notice.getAttribute('role'), 'status');
        assert.match(await notice.textContent(), /接管.*让出控制权/);
        for (const mode of ['light', 'dark']) {
            await pageA.evaluate(value => window.theme.setMode(value), mode);
            await pageA.waitForFunction(() => !document.getAnimations({ subtree: true }).some(a => String(a.effect?.pseudoElement || '').startsWith('::view-transition')));
            assert.equal(await notice.isVisible(), true, mode + ' idle warning must remain visible');
            const contrast = await notice.evaluate(node => {
                const computed = getComputedStyle(node);
                const luminance = value => {
                    const channels = value.match(/[0-9.]+/g).slice(0, 3).map(Number).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
                    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
                };
                const colors = [luminance(computed.color), luminance(computed.backgroundColor)].sort((x, y) => y - x);
                return (colors[0] + .05) / (colors[1] + .05);
            });
            assert.ok(contrast >= 4.5, mode + ' idle warning text contrast: ' + contrast);
        }
        await pageA.evaluate(() => window.theme.setMode('light'));
        // Presentation-only clear and re-render: neither call may alter lock ownership.
        await pageA.evaluate(() => window.workout.syncYieldedBanner(false));
        await notice.waitFor({ state: 'detached' });
        assert.equal(await pageA.evaluate(() => window.trainingRuntime.isYielded() && !window.trainingRuntime.hasOwnership()), true);
        await pageA.evaluate(() => window.trainingRuntime.mountRuntimeControls());
        await notice.waitFor({ state: 'visible' });
        assert.equal(await notice.count(), 1);

        const lockAfterPoliteB = await pageB.evaluate(() => JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null'));
        assert.ok(lockAfterPoliteB.epoch > tabAStart.lock.epoch, 'Takeover must strictly advance epoch');

        // =========================================================================
        // 3. BACKGROUND FREEZE TAKEOVER (steal: true) + FOREGROUND WAKE NO-RECLAIM
        // =========================================================================
        // Load D while B is still heartbeating and open the real recovery
        // sheet first. Slow page startup must not consume the 12s lease
        // before the frozen-owner takeover is requested.
        const pageD = await openWorkoutPage(context, http.base, acceptHandler);
        bindErrors(pageD, 'tabD');
        await pageD.bringToFront();
        const frozenTakeoverSheet = await openTakeoverSheet(pageD);
        assert.equal(await pageD.evaluate(() => window.trainingRuntime.hasOwnership()), false);
        const cdpB = await context.newCDPSession(pageB);
        await cdpB.send('Emulation.setScriptExecutionDisabled', { value: true });
        // B is now frozen and cannot acknowledge; D must actually steal.
        await confirmTakeoverSheet(frozenTakeoverSheet);
        await pageD.waitForFunction(() => Boolean(window.workout?.isPlaying) && Boolean(window.trainingRuntime?.hasOwnership?.()), null, { timeout: 15000, polling: 100 });

        const lockD = await pageD.evaluate(() => JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null'));
        const tabDId = await pageD.evaluate(() => window.trainingRuntime.getTabId());
        assert.equal(lockD.tabId, tabDId);
        assert.ok(lockD.epoch > lockAfterPoliteB.epoch, 'Takeover over frozen tab must advance epoch');

        // Unfreeze Tab B & bring to front -> trigger real foreground wake (visibilitychange) -> Tab B MUST yield and NOT reclaim Tab D's lock
        await cdpB.send('Emulation.setScriptExecutionDisabled', { value: false });
        await pageB.bringToFront();
        await pageB.evaluate(async () => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
            document.dispatchEvent(new Event('visibilitychange'));
            await window.workoutTabLock?.verifyWithBackend?.();
        });
        await pageB.waitForFunction(() => !window.workout?.isPlaying && !window.trainingRuntime?.hasOwnership?.(), null, { timeout: 5000, polling: 100 });
        const wakeCheckB = await pageB.evaluate(() => ({
            playing: window.workout.isPlaying,
            owned: window.trainingRuntime.hasOwnership(),
            yielded: window.trainingRuntime.isYielded(),
            hasInt: window.workout.sessionInt !== null,
            lock: JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null')
        }));
        assert.equal(wakeCheckB.playing, false);
        assert.equal(wakeCheckB.owned, false);
        assert.equal(wakeCheckB.yielded, true);
        assert.equal(wakeCheckB.hasInt, false);
        assert.equal(wakeCheckB.lock?.tabId, tabDId, 'Woken frozen tab must NOT overwrite new owner lock');
        assert.equal(await pageD.evaluate(() => window.workout.isPlaying && window.trainingRuntime.hasOwnership()), true);

        // =========================================================================
        // 4. POST-FINISH OLD TAB REPEATED finish() + FINALIZED LEDGER IDEMPOTENCY
        // =========================================================================
        const preFinishJournal = await pageD.evaluate(() => localStorage.getItem('rehab_active_session'));
        await pageD.locator('[data-testid="training-runtime-confirm-step"]').click({ noWaitAfter: true });
        await waitForDurableReceipt(pageD,origRunId);
        const afterFinish = await pageD.evaluate(async (runId) => {
            await window.workout.finish?.();
            const list = (window.data?.db?.history || []).filter((h) => h && !h.deleted);
            const ledger = JSON.parse(localStorage.getItem('rehab_training_finalized_runs') || '[]');
            return {
                historyCount: list.length,
                finalizeId: list[0]?.finalizeId || '',
                lockExists: Boolean(localStorage.getItem('rehab_training_tab_lock')),
                inLedger: ledger.some((e) => e?.runId === runId),
                persistedEpoch: Number(localStorage.getItem('rehab_training_lock_epoch') || 0)
            };
        }, origRunId);
        assert.equal(afterFinish.historyCount, 1);
        assert.equal(afterFinish.finalizeId, origRunId);
        assert.equal(afterFinish.lockExists, false);
        assert.equal(afterFinish.inLedger, true);
        assert.ok(afterFinish.persistedEpoch >= lockD.epoch);

        // Both old yielded Tab A and old woken Tab B repeatedly calling finish() (even forced) must write 0 duplicate history records
        await Promise.all([pageA, pageB].map((p) => p.evaluate(() => {
            window.workout._manualStopRequested = true;
            window.workout.totalSec = 35;
            window.workout.finish?.();
            window.workout._manualStopRequested = true;
            window.workout.totalSec = 35;
            window.workout.finish?.();
        })));
        await pageD.evaluate(() => window.data.flush?.());
        assert.equal(await pageD.evaluate(() => (window.data?.db?.history || []).filter((h) => h && !h.deleted).length), 1);
        await waitForDurableReceipt(pageD, origRunId);

        // =========================================================================
        // 5. SIMULTANEOUS JOURNAL RESTORE + TTL EXPIRY BOUNDARY RACE
        // =========================================================================
        // Inject stale pre-finish journal -> Tab C auto-discards without restoring
        await pageD.evaluate((raw) => localStorage.setItem('rehab_active_session', raw), preFinishJournal);
        const pageC1 = await openWorkoutPage(context, http.base);
        bindErrors(pageC1, 'tabC1');
        assert.equal(await pageC1.evaluate(() => window.workout.isPlaying), false);
        assert.equal(await pageC1.evaluate(() => localStorage.getItem('rehab_active_session')), null);

        // Open Page C2 first before seeding TTL journal, then seed expired lock + recoverable journal and race BOTH simultaneously
        const pageC2 = await openWorkoutPage(context, http.base);
        bindErrors(pageC2, 'tabC2');
        await pageC1.evaluate((raw) => {
            const j = JSON.parse(raw);
            j.trainingRuntime.runId = 'run-ttl-sim-restore-3';
            localStorage.setItem('rehab_active_session', JSON.stringify(j));
            localStorage.setItem('rehab_training_tab_lock', JSON.stringify({
                tabId: 'tab-expired-owner',
                runId: 'run-ttl-sim-restore-3',
                epoch: 20,
                updatedAt: Date.now() - 30000,
                expiresAt: Date.now() - 1
            }));
            localStorage.setItem('rehab_training_lock_epoch', JSON.stringify(20));
        }, preFinishJournal);

        await Promise.all([
            pageC1.evaluate(async () => {
                window.confirm = () => true;
                await window.workoutState.restoreIfNeeded();
            }),
            pageC2.evaluate(async () => {
                window.confirm = () => true;
                await window.workoutState.restoreIfNeeded();
            })
        ]);
        const restoreStates = await Promise.all([
            pageC1.evaluate(() => ({ playing: window.workout.isPlaying, owned: window.trainingRuntime.hasOwnership(), hasInt: window.workout.sessionInt !== null, lock: JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null') })),
            pageC2.evaluate(() => ({ playing: window.workout.isPlaying, owned: window.trainingRuntime.hasOwnership(), hasInt: window.workout.sessionInt !== null, lock: JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null') }))
        ]);
        assert.equal(restoreStates.filter((s) => s.playing && s.owned).length, 1, 'Simultaneous journal restore at TTL expiry must have strictly ONE winner');
        const restoreWinner = restoreStates[0].owned ? pageC1 : pageC2;
        const restoreLoserState = restoreStates.find((s) => !s.owned);
        assert.equal(restoreLoserState.playing, false, 'Simultaneous restore loser must never set isPlaying=true');
        assert.equal(restoreLoserState.hasInt, false, 'Simultaneous restore loser must never start sessionInt');
        assert.ok(restoreStates[0].lock.epoch > 20, 'Recovered lock epoch must strictly exceed expired epoch 20');

        const restoreRun=await currentRunId(restoreWinner);
        await restoreWinner.locator('[data-testid="training-runtime-confirm-step"]').click({ noWaitAfter: true });
        await waitForDurableReceipt(restoreWinner,restoreRun);
        const epochBeforeClose = await restoreWinner.evaluate(() => Number(localStorage.getItem('rehab_training_lock_epoch') || 0));
        assert.equal(await restoreWinner.evaluate(() => localStorage.getItem('rehab_training_tab_lock')), null, 'Lock must clear after completion');

        // =========================================================================
        // 6. RELEASE -> CLOSE ALL PAGES -> REOPEN NEW PAGE -> MONOTONIC EPOCH
        // =========================================================================
        await Promise.all([pageA, pageB, pageD, pageC1, pageC2].map((p) => p.close()));

        const pageReopened = await openWorkoutPage(context, http.base);
        bindErrors(pageReopened, 'reopened');
        await pageReopened.locator('#playBtn').click();
        await pageReopened.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        const reopenState = await pageReopened.evaluate(() => ({
            lock: JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null'),
            persistedEpoch: Number(localStorage.getItem('rehab_training_lock_epoch') || 0)
        }));
        assert.ok(reopenState.lock.epoch > epochBeforeClose, `Epoch after release->close->reopen (${reopenState.lock.epoch}) MUST strictly exceed prior epoch (${epochBeforeClose})`);
        assert.equal(reopenState.persistedEpoch, reopenState.lock.epoch);

        const reopenRun=await currentRunId(pageReopened);
        await pageReopened.locator('[data-testid="training-runtime-confirm-step"]').click({ noWaitAfter: true });
        await waitForDurableReceipt(pageReopened,reopenRun);
        await clearDurableHistory(pageReopened);
        await pageReopened.close();

        // =========================================================================
        // 7. UNIFIED CARDIO MUTEX: SIMULTANEOUS CARDIO START + CROSS-MODE STRENGTH <-> CARDIO + SIMULTANEOUS CARDIO RESTORE
        // =========================================================================
        const pCard1 = await openWorkoutPage(context, http.base);
        bindErrors(pCard1, 'card1');
        const pCard2 = await openWorkoutPage(context, http.base);
        bindErrors(pCard2, 'card2');

        await pCard1.locator('[data-tw-mode="cardio"]').click();
        await pCard2.locator('[data-tw-mode="cardio"]').click();
        pCard1.on('dialog', dismissConflict);
        pCard2.on('dialog', dismissConflict);
        await Promise.all([
            pCard1.locator('#playBtn').click(),
            pCard2.locator('#playBtn').click()
        ]);
        await pCard1.waitForTimeout(200);
        pCard1.off('dialog', dismissConflict);
        pCard2.off('dialog', dismissConflict);

        const cardioStartStates = await Promise.all([
            pCard1.evaluate(() => ({ running: window.cardio.isRunning, playing: window.workout.isPlaying, owned: window.workoutTabLock.hasOwnership(), hasTimer: window.cardio.timer !== null, lock: JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null') })),
            pCard2.evaluate(() => ({ running: window.cardio.isRunning, playing: window.workout.isPlaying, owned: window.workoutTabLock.hasOwnership(), hasTimer: window.cardio.timer !== null, lock: JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null') }))
        ]);
        assert.equal(cardioStartStates.filter((s) => s.running && s.playing && s.owned).length, 1, 'Simultaneous Cardio #playBtn must yield strictly ONE active owner');
        const cardioLoserState = cardioStartStates.find((s) => !s.owned);
        assert.equal(cardioLoserState.running, false);
        assert.equal(cardioLoserState.playing, false);
        assert.equal(cardioLoserState.hasTimer, false);

        const cardioWinnerPage = cardioStartStates[0].owned ? pCard1 : pCard2;
        const cardioLoserPage = cardioStartStates[0].owned ? pCard2 : pCard1;
        const cardioWinEpoch = cardioStartStates.find((s) => s.owned).lock.epoch;

        // Cross-mode takeover: losing page switches to strength and takes over running Cardio tab
        // A user switches to this tab before starting a different workout. The
        // browser can suspend RAF-based visibility checks in background tabs.
        await cardioLoserPage.bringToFront();
        await cardioLoserPage.evaluate(() => window.workout.setMode('strength'));
        cardioLoserPage.on('dialog', acceptHandler);
        // The hub primary button intentionally resumes a foreign journal when
        // present. Exercise the explicit new-start engine path, not resume,
        // for the cross-mode contention contract; keep native confirmation.
        await cardioLoserPage.evaluate(() => window.workout.toggle());
        await cardioLoserPage.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        cardioLoserPage.off('dialog', acceptHandler);

        await cardioWinnerPage.bringToFront();
        await cardioWinnerPage.waitForFunction(() => !window.cardio?.isRunning && !window.workout?.isPlaying && !window.workoutTabLock?.hasOwnership?.(), null, { timeout: 5000, polling: 100 });
        const strengthTakeoverLock = await cardioLoserPage.evaluate(() => JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null'));
        assert.ok(strengthTakeoverLock.epoch > cardioWinEpoch, 'Cross-mode Strength takeover over Cardio must advance epoch');
        assert.equal(await cardioWinnerPage.evaluate(() => window.cardio.timer === null && window.workoutTabLock.isYielded()), true);

        // Finish Strength session, then race simultaneous Cardio journal restore across both pages
        await cardioLoserPage.bringToFront();
        const crossRun=await currentRunId(cardioLoserPage);
        await cardioLoserPage.locator('[data-testid="training-runtime-confirm-step"]').click({ noWaitAfter: true });
        await waitForDurableReceipt(cardioLoserPage,crossRun);
        assert.equal(await cardioLoserPage.evaluate(() => localStorage.getItem('rehab_training_tab_lock')), null);
        // Accept the completed run's real Tide settlement before reusing this
        // browser page for the next independent cardio scenario.
        const crossModeSummary = cardioLoserPage.locator('#tide-workout-summary');
        await crossModeSummary.waitFor();
        await crossModeSummary.getByRole('button', { name: '完成', exact: true }).click();
        await crossModeSummary.waitFor({ state: 'hidden' });

        await cardioWinnerPage.evaluate(() => {
            localStorage.setItem('rehab_active_session', JSON.stringify({
                schemaVersion: 2,
                journal: 'rehab-session',
                mode: 'cardio',
                isPaused: false,
                isPlaying: true,
                totalSec: 18,
                updatedAt: new Date().toISOString(),
                cardio: { runId: 'cardio-e2e-restore-1', isRunning: true, isPaused: false, seconds: 18, targetAnnounced: false }
            }));
        });
        await Promise.all([
            pCard1.evaluate(async () => { window.confirm = () => true; await window.workoutState.restoreIfNeeded(); }),
            pCard2.evaluate(async () => { window.confirm = () => true; await window.workoutState.restoreIfNeeded(); })
        ]);
        const cardioRestoreStates = await Promise.all([
            pCard1.evaluate(() => ({ running: window.cardio.isRunning, owned: window.workoutTabLock.hasOwnership(), hasTimer: window.cardio.timer !== null })),
            pCard2.evaluate(() => ({ running: window.cardio.isRunning, owned: window.workoutTabLock.hasOwnership(), hasTimer: window.cardio.timer !== null }))
        ]);
        assert.equal(cardioRestoreStates.filter((s) => s.running && s.owned).length, 1, 'Simultaneous Cardio journal restore must yield strictly ONE owner');
        assert.equal(cardioRestoreStates.find((s) => !s.owned).hasTimer, false);

        const restoredCardioPage = cardioRestoreStates[0].owned ? pCard1 : pCard2;
        await restoredCardioPage.evaluate(() => window.cardio.reset());
        assert.equal(await pCard1.evaluate(() => localStorage.getItem('rehab_active_session')), null);
        assert.equal(await pCard1.evaluate(() => localStorage.getItem('rehab_training_tab_lock')), null);
        // The direct fixture reset bypasses the visible Stop handler's paint.
        // Notify only presentation after verifying that the real lock and journal ended.
        const refreshCardioPresentation = async page => {
            await page.evaluate(() => window.dispatchEvent(new CustomEvent('workout:state', { detail: { status: 'idle' } })));
            await page.locator('[data-tw-mode="cardio"]').click();
            await page.locator('#playBtn[aria-label="开始有氧"]:not([data-tw-resume])').waitFor({ state: 'visible' });
        };

        // =========================================================================
        // 8. CARDIO END + DELAYED TAKEOVER NO-RESURRECTION & CONCURRENT CROSS-TAB saveCardioEdit()
        // =========================================================================
        // A starts Cardio, pCard2 captures stale journal WITHOUT taking over
        await refreshCardioPresentation(pCard1);
        await refreshCardioPresentation(pCard2);
        await pCard1.locator('#playBtn[aria-label="开始有氧"]:not([data-tw-resume])').click({ noWaitAfter: true });
        await pCard1.waitForFunction(() => Boolean(window.cardio?.isRunning) && Boolean(window.workoutTabLock?.hasOwnership?.()), null, { timeout: 5000, polling: 100 });
        await pCard1.evaluate(() => window.workoutState.saveJournal());
        const capturedCardioSnap = await pCard2.evaluate(() => JSON.parse(localStorage.getItem('rehab_active_session') || 'null'));
        assert.equal(capturedCardioSnap?.mode, 'cardio');

        // A ends Cardio normally -> clears journal BEFORE releasing lock
        await pCard1.evaluate(() => window.cardio.reset());
        assert.equal(await pCard2.evaluate(() => localStorage.getItem('rehab_active_session')), null);
        assert.equal(await pCard2.evaluate(() => localStorage.getItem('rehab_training_tab_lock')), null);

        // Delayed takeover attempt by pCard2 with captured stale snapshot -> MUST refuse resurrection
        const delayedRestoreOk = await pCard2.evaluate(async (snap) => await window.workoutState.restoreCardio(snap, { forceTakeover: true }), capturedCardioSnap);
        assert.equal(delayedRestoreOk, false, 'Delayed restore after Cardio ended must return false');
        const postDelayedState = await pCard2.evaluate(() => ({
            running: window.cardio.isRunning,
            playing: window.workout.isPlaying,
            hasTimer: window.cardio.timer !== null,
            owned: window.workoutTabLock.hasOwnership(),
            lock: localStorage.getItem('rehab_training_tab_lock'),
            journal: localStorage.getItem('rehab_active_session')
        }));
        assert.equal(postDelayedState.running, false);
        assert.equal(postDelayedState.playing, false);
        assert.equal(postDelayedState.hasTimer, false);
        assert.equal(postDelayedState.owned, false);
        assert.equal(postDelayedState.lock, null);
        assert.equal(postDelayedState.journal, null, 'Ended session must never re-write rehab_active_session');

        // Tight post-lock race in real Chromium: journal removed right after acquire grants lock
        await refreshCardioPresentation(pCard1);
        await pCard1.locator('#playBtn[aria-label="开始有氧"]:not([data-tw-resume])').click({ noWaitAfter: true });
        await pCard1.waitForFunction(() => Boolean(window.cardio?.isRunning) && Boolean(window.workoutTabLock?.hasOwnership?.()), null, { timeout: 5000, polling: 100 });
        await pCard1.evaluate(() => window.workoutState.saveJournal());
        const tightSnap = await pCard2.evaluate(() => JSON.parse(localStorage.getItem('rehab_active_session') || 'null'));
        const tightRaceOk = await pCard2.evaluate(async (snap) => {
            const origAcq = window.workoutTabLock.acquire;
            window.workoutTabLock.acquire = async (...args) => {
                const res = await origAcq(...args);
                localStorage.removeItem('rehab_active_session');
                return res;
            };
            try {
                return await window.workoutState.restoreCardio(snap, { forceTakeover: true });
            } finally {
                window.workoutTabLock.acquire = origAcq;
            }
        }, tightSnap);
        assert.equal(tightRaceOk, false, 'Tight post-lock empty journal race must release lock and abort');
        assert.equal(await pCard2.evaluate(() => !window.cardio.isRunning && window.cardio.timer === null && !window.workoutTabLock.hasOwnership() && !localStorage.getItem('rehab_training_tab_lock')), true);

        // Concurrent cross-tab saveCardioEdit() with same finalizeId must append strictly ONE record via atomic IDB claim
        await clearDurableHistory(pCard1);
        await reloadReady(pCard2);
        await Promise.all([pCard1, pCard2].map((p) => p.evaluate(() => {
            window.cardio._pendingFinalizeRunId = 'cardio-e2e-atomic-fin-1';
            document.getElementById('cardioEditType').value = 'walk';
            document.getElementById('cardioEditMin').value = '0';
            document.getElementById('cardioEditSec').value = '35';
            document.getElementById('cardioEditWeight').value = '70';
            document.getElementById('cardioEditTarget').value = '30';
            document.getElementById('cardioEditCal').value = '10';
        })));
        await Promise.all([
            pCard1.evaluate(() => window.cardio.saveCardioEdit()),
            pCard2.evaluate(() => window.cardio.saveCardioEdit())
        ]);
        const concSaveCounts = await Promise.all([
            pCard1.evaluate(() => (window.data?.db?.history || []).filter((h) => h && !h.deleted && h.finalizeId === 'cardio-e2e-atomic-fin-1').length),
            pCard2.evaluate(() => (window.data?.db?.history || []).filter((h) => h && !h.deleted && h.finalizeId === 'cardio-e2e-atomic-fin-1').length)
        ]);
        assert.equal(concSaveCounts[0] + concSaveCounts[1], 1, 'Concurrent cross-tab saveCardioEdit() must write strictly ONE record across tabs');
        await waitForDurableReceipt(concSaveCounts[0] ? pCard1 : pCard2,'cardio-e2e-atomic-fin-1');
        assert.equal(await pCard1.evaluate(() => window.workoutTabLock.isFinalizedAsync('cardio-e2e-atomic-fin-1')), true);

        await pCard1.close();
        await pCard2.close();

        assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('; ')}`);
        assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('; ')}`);
        await context.close();
    } finally {
        await browser.close();
        http.server.close();
    }
});

test('Dual-tab concurrency E2E: legacy v1 journal, takeover and native settlement invariants', { timeout: 90000 }, async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    const consoleErrors = [];
    const pageErrors = [];

    const bindErrors = (p, name) => {
        p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${name}: ${m.text()}`); });
        p.on('pageerror', (e) => pageErrors.push(`${name}: ${String(e)}`));
    };

    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        context.setDefaultTimeout(20000);
        context.setDefaultNavigationTimeout(20000);

        // Legacy contention is independent of the modern scenario's synthetic history.
        // Use a fresh browser context with the same authoritative canonical seed.
        const seed = await openWorkoutPage(context, http.base);
        bindErrors(seed, 'legacy-seed');
        await seedManualWorkout(seed);
        await seed.close();
        const acceptHandler = async d => { await d.accept(); };

        // =========================================================================
        // 9. LEGACY SCHEMA V1 STRENGTH JOURNAL: CONCURRENT RESTORE, V2-VS-V1 TAKEOVER, DELETED ABORT & YIELD STOP
        // =========================================================================
        const pLeg1 = await openWorkoutPage(context, http.base);
        bindErrors(pLeg1, 'legacy1');
        const pLeg2 = await openWorkoutPage(context, http.base);
        bindErrors(pLeg2, 'legacy2');

        const legacyV1Journal = await pLeg1.evaluate(() => {
            const j = {
                schemaVersion: 1,
                journal: 'rehab-session',
                mode: 'strength',
                isPlaying: true,
                isPaused: false,
                totalSec: 25,
                updatedAt: new Date().toISOString(),
                labels: { statusText: 'HOLD', subText: '旧版直腿抬高' },
                strength: {
                    phase: 'hold',
                    actionIndex: 0,
                    setIndex: 0,
                    repIndex: 0,
                    sideIndex: 0,
                    phaseLeft: 12,
                    activeAction: { id: 'leg-a1', name: '旧版直腿抬高', sets: 1, reps: 1, work: 12, repRest: 0, actionRest: 0, groupRest: 0 }
                }
            };
            localStorage.setItem('rehab_active_session', JSON.stringify(j));
            return j;
        });

        // 9.1 Concurrent restore of identical schema v1 strength journal across 2 real tabs -> strictly 1 winner
        await Promise.all([
            pLeg1.evaluate(async () => { const native = window.confirm; try { window.confirm = () => true; await window.workoutState.restoreIfNeeded(); } finally { window.confirm = native; } }),
            pLeg2.evaluate(async () => { const native = window.confirm; try { window.confirm = () => true; await window.workoutState.restoreIfNeeded(); } finally { window.confirm = native; } })
        ]);
        const legConcurrentStates = await Promise.all([
            pLeg1.evaluate(() => ({ playing: window.workout.isPlaying, hasInt: window.workout.sessionInt !== null, owned: window.workoutTabLock.hasOwnership(), legacyRunId: window.workout._legacyRunId || '', lock: JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null') })),
            pLeg2.evaluate(() => ({ playing: window.workout.isPlaying, hasInt: window.workout.sessionInt !== null, owned: window.workoutTabLock.hasOwnership(), legacyRunId: window.workout._legacyRunId || '', lock: JSON.parse(localStorage.getItem('rehab_training_tab_lock') || 'null') }))
        ]);
        assert.equal(legConcurrentStates.filter((s) => s.playing && s.hasInt && s.owned).length, 1, 'Simultaneous schema v1 strength restore must allow strictly ONE active tab');
        const legWinner = legConcurrentStates[0].owned ? pLeg1 : pLeg2;
        const legLoser = legConcurrentStates[0].owned ? pLeg2 : pLeg1;
        const legLoserState = legConcurrentStates.find((s) => !s.owned);
        const legWinnerState = legConcurrentStates.find((s) => s.owned);
        assert.equal(legLoserState.playing, false, 'Schema v1 concurrent loser must NEVER set isPlaying=true');
        assert.equal(legLoserState.hasInt, false, 'Schema v1 concurrent loser must NEVER start sessionInt');
        assert.ok(legWinnerState.legacyRunId.startsWith('legacy-str-'), 'Legacy strength session must have deterministic runId');
        assert.equal(legWinnerState.lock?.runId, legWinnerState.legacyRunId);

        // 9.2 Another tab starts v2 workout with takeover confirm -> restored schema v1 tab MUST yield and stop ticking
        await seedManualWorkout(legLoser);
        legLoser.on('dialog', acceptHandler);
        // This case requires a different v2 run, not continuation of the
        // existing v1 journal advertised by Tide's primary resume button.
        await legLoser.evaluate(() => window.workout.toggle());
        await legLoser.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        legLoser.off('dialog', acceptHandler);

        await legWinner.bringToFront();
        await legWinner.waitForFunction(() => !window.workout?.isPlaying && window.workout?.sessionInt === null && !window.workoutTabLock?.hasOwnership?.(), null, { timeout: 5000, polling: 100 });
        const legSecBeforeWait = await legWinner.evaluate(() => window.workout.totalSec);
        await legWinner.waitForTimeout(1200);
        assert.equal(await legWinner.evaluate(() => window.workout.totalSec), legSecBeforeWait, 'Yielded schema v1 tab must not advance totalSec');

        // 9.3 While v2 tab holds lock, pLeg3 reloads / enters with legacy schema v1 journal -> MUST prompt takeover confirmation
        await legLoser.evaluate((j) => localStorage.setItem('rehab_active_session', JSON.stringify(j)), legacyV1Journal);
        let legTakeoverPrompts = 0;
        const declineLegacy = async (d) => { legTakeoverPrompts += 1; await d.dismiss(); };
        // Enter the journal's Workout route directly, like a cold reload; no rail tap is involved.
        const pLeg3 = await openWorkoutPage(context, http.base, declineLegacy, { direct: true });
        assert.equal(legTakeoverPrompts, 0, 'Entering with a legacy journal must not prompt without explicit intent');
        await requestTakeover(pLeg3);
        pLeg3.off('dialog', declineLegacy);
        bindErrors(pLeg3, 'legacy3');
        assert.equal(legTakeoverPrompts, 1, 'Explicit recovery with legacy v1 journal while v2 tab runs must ask takeover confirmation once');
        assert.equal(await pLeg3.evaluate(() => !window.workout.isPlaying && window.workout.sessionInt === null && !window.workoutTabLock.hasOwnership()), true);
        assert.equal(await legLoser.evaluate(() => window.workout.isPlaying && window.trainingRuntime.hasOwnership()), true);

        // Finish v2 tab cleanly, delete journal, and verify delayed / tight-race restore on schema v1 fails with zero orphan lock
        const legV2Run=await currentRunId(legLoser);
        await legLoser.locator('[data-testid="training-runtime-confirm-step"]').click({ noWaitAfter: true });
        await waitForDurableReceipt(legLoser,legV2Run);
        assert.equal(await pLeg3.evaluate(() => localStorage.getItem('rehab_training_tab_lock')), null);

        const delayedLegacyOk = await pLeg3.evaluate(async (snap) => await window.workoutState.restoreStrength(snap, { forceTakeover: true }), legacyV1Journal);
        assert.equal(delayedLegacyOk, false, 'Deleted schema v1 journal must fail delayed restore');
        assert.equal(await pLeg3.evaluate(() => !window.workout.isPlaying && window.workout.sessionInt === null && !window.workoutTabLock.hasOwnership() && !localStorage.getItem('rehab_training_tab_lock')), true);

        // 9.4 Legacy normal finish() preserves finalizeId, writes finalized ledger, blocks duplicate finish() & stale re-restore
        await clearDurableHistory(pLeg3);
        const legacyFinishSnap = await pLeg3.evaluate(() => {
            const j = {
                schemaVersion: 1,
                journal: 'rehab-session',
                mode: 'strength',
                isPlaying: true,
                isPaused: false,
                totalSec: 20,
                updatedAt: new Date().toISOString(),
                labels: { statusText: 'HOLD', subText: '旧版完成验收动作' },
                strength: {
                    phase: 'hold',
                    actionIndex: 0,
                    setIndex: 0,
                    repIndex: 0,
                    sideIndex: 0,
                    phaseLeft: 10,
                    activeAction: { id: 'leg-fin-1', name: '旧版完成验收动作', sets: 1, reps: 1, work: 10, repRest: 0, actionRest: 0, groupRest: 0 }
                }
            };
            localStorage.setItem('rehab_active_session', JSON.stringify(j));
            return j;
        });
        assert.equal(await pLeg3.evaluate(async () => {
            window.confirm = () => true;
            return await window.workoutState.restoreIfNeeded();
        }), true);
        const legFinCheck = await pLeg3.evaluate(async () => {
            const legacyId = window.workout._legacyRunId || '';
            window.workout.totalSec = 60;
            await window.workout.finish();
            const listAfter1 = (window.data?.db?.history || []).filter((h) => h && !h.deleted);
            window.workout._manualStopRequested = true;
            window.workout.totalSec = 60;
            await window.workout.finish();
            const listAfter2 = (window.data?.db?.history || []).filter((h) => h && !h.deleted);
            return {
                legacyId,
                histCountAfter1: listAfter1.length,
                histCountAfter2: listAfter2.length,
                finalizeId: listAfter1[0]?.finalizeId || null,
                manualStop: listAfter1[0]?.manualStop,
                isFinSync: window.workoutTabLock.isFinalized(legacyId),
                isFinAsync: await window.workoutTabLock.isFinalizedAsync(legacyId),
                clearedLegacyId: window.workout._legacyRunId,
                lock: localStorage.getItem('rehab_training_tab_lock'),
                journal: localStorage.getItem('rehab_active_session')
            };
        });
        assert.ok(legFinCheck.legacyId.startsWith('legacy-str-'));
        assert.equal(legFinCheck.histCountAfter1, 1);
        assert.equal(legFinCheck.histCountAfter2, 1, 'Duplicate finish() on legacy session must not add history');
        assert.equal(legFinCheck.finalizeId, legFinCheck.legacyId, 'Legacy history must preserve non-null finalizeId');
        assert.equal(legFinCheck.manualStop, false);
        assert.equal(legFinCheck.isFinSync, true);
        assert.equal(legFinCheck.isFinAsync, true);
        assert.equal(legFinCheck.clearedLegacyId, '');
        assert.equal(legFinCheck.lock, null);
        assert.equal(legFinCheck.journal, null);
        await waitForDurableReceipt(pLeg3,legFinCheck.legacyId);

        // Re-injecting finished legacy snapshot must be rejected cleanly
        await pLeg2.evaluate((j) => localStorage.setItem('rehab_active_session', JSON.stringify(j)), legacyFinishSnap);
        const reRestoreFinOk = await pLeg2.evaluate(async () => {
            window.confirm = () => true;
            return await window.workoutState.restoreIfNeeded();
        });
        assert.equal(Boolean(reRestoreFinOk), false, 'Re-restoring finalized legacy snapshot must be rejected');
        assert.equal(await pLeg2.evaluate(() => !window.workout.isPlaying && !localStorage.getItem('rehab_active_session') && !localStorage.getItem('rehab_training_tab_lock')), true);

        // 9.5 Legacy manual stop() preserves finalizeId, registers finalized ledger, blocks duplicate finish() & stale re-restore
        const legacyStopSnap = await pLeg3.evaluate(() => {
            const j = {
                schemaVersion: 1,
                journal: 'rehab-session',
                mode: 'strength',
                isPlaying: true,
                isPaused: false,
                totalSec: 15,
                updatedAt: new Date(Date.now() - 1500).toISOString(),
                labels: { statusText: 'HOLD', subText: '旧版手动停止动作' },
                strength: {
                    phase: 'hold',
                    actionIndex: 0,
                    setIndex: 0,
                    repIndex: 0,
                    sideIndex: 0,
                    phaseLeft: 8,
                    activeAction: { id: 'leg-stop-1', name: '旧版手动停止动作', sets: 1, reps: 1, work: 8, repRest: 0, actionRest: 0, groupRest: 0 }
                }
            };
            localStorage.setItem('rehab_active_session', JSON.stringify(j));
            return j;
        });
        assert.equal(await pLeg3.evaluate(async () => {
            window.confirm = () => true;
            return await window.workoutState.restoreIfNeeded();
        }), true);
        pLeg3.on('dialog', acceptHandler);
        const legStopCheck = await pLeg3.evaluate(async () => {
            const legacyId = window.workout._legacyRunId || '';
            window.workout.totalSec = 45;
            await window.workout.stop('manual-check');
            const listAfter1 = (window.data?.db?.history || []).filter((h) => h && !h.deleted);
            window.workout._manualStopRequested = true;
            window.workout.totalSec = 45;
            await window.workout.finish();
            const listAfter2 = (window.data?.db?.history || []).filter((h) => h && !h.deleted);
            return {
                legacyId,
                histCountAfter1: listAfter1.length,
                histCountAfter2: listAfter2.length,
                latestFinalizeId: listAfter1[0]?.finalizeId || null,
                manualStop: listAfter1[0]?.manualStop,
                isFinSync: window.workoutTabLock.isFinalized(legacyId),
                isFinAsync: await window.workoutTabLock.isFinalizedAsync(legacyId),
                lock: localStorage.getItem('rehab_training_tab_lock'),
                journal: localStorage.getItem('rehab_active_session')
            };
        });
        pLeg3.off('dialog', acceptHandler);
        assert.ok(legStopCheck.legacyId.startsWith('legacy-str-'));
        assert.notEqual(legStopCheck.legacyId, legFinCheck.legacyId);
        assert.equal(legStopCheck.histCountAfter1, 2);
        assert.equal(legStopCheck.histCountAfter2, 2);
        assert.equal(legStopCheck.latestFinalizeId, legStopCheck.legacyId);
        assert.equal(legStopCheck.manualStop, true);
        assert.equal(legStopCheck.isFinSync, true);
        assert.equal(legStopCheck.isFinAsync, true);
        assert.equal(legStopCheck.lock, null);
        assert.equal(legStopCheck.journal, null);
        await waitForDurableReceipt(pLeg3,legStopCheck.legacyId);

        await pLeg2.evaluate((j) => localStorage.setItem('rehab_active_session', JSON.stringify(j)), legacyStopSnap);
        assert.equal(await pLeg2.evaluate(async (snap) => await window.workoutState.restoreStrength(snap, { forceTakeover: true }), legacyStopSnap), false);
        assert.equal(await pLeg2.evaluate(() => !window.workout.isPlaying && !localStorage.getItem('rehab_training_tab_lock')), true);

        await Promise.all([pLeg1, pLeg2, pLeg3].map((p) => p.close()));

        assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('; ')}`);
        assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('; ')}`);
        await context.close();
    } finally {
        await browser.close();
        http.server.close();
    }
});
