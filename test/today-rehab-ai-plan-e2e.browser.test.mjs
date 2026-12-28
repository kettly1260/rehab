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

const AI_SEED = {
    KEY: 'rehab_pro_ai_cfg',
    MODELS_KEY: 'rehab_pro_ai_models',
    KEYS_KEY: 'rehab_pro_ai_keys',
    IDB_NAME: 'rehab_ai_store',
    IDB_STORE: 'kv',
    cfg: {
        activeProfileId: 'p-main',
        enabled: true,
        provider: 'openai',
        model: 'gpt-plan',
        baseUrl: 'https://example.test/v1',
        profiles: [
            {
                id: 'p-main',
                name: 'Main OpenAI',
                provider: 'openai',
                model: 'gpt-plan',
                baseUrl: 'https://example.test/v1',
                enabled: true,
                archived: false
            }
        ],
        taskRoutes: {
            'plan.today': {
                primary: { profileId: 'p-main', modelId: 'gpt-plan' },
                reasoningDepth: 'medium',
                fallbackMode: 'manual',
                fallbacks: []
            }
        }
    },
    models: [
        { id: 'gpt-plan', profileId: 'p-main', displayName: 'Plan Model', capabilities: { text: true, json: true, streaming: true } },
        { id: 'gpt-text', profileId: 'p-main', displayName: 'Text Model', capabilities: { text: true, json: true, streaming: true } }
    ],
    keys: { 'p-main': 'test-key-not-real' }
};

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

async function seedAiStorage(page) {
    await page.addInitScript((seed) => {
        const openDb = () => new Promise((resolve, reject) => {
            const req = indexedDB.open(seed.IDB_NAME, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(seed.IDB_STORE)) db.createObjectStore(seed.IDB_STORE);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        const put = (db, k, v) => new Promise((resolve, reject) => {
            const tx = db.transaction(seed.IDB_STORE, 'readwrite');
            tx.objectStore(seed.IDB_STORE).put(v, k);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        window.__rehabSeedAi = async () => {
            localStorage.setItem(seed.KEY, JSON.stringify(seed.cfg));
            localStorage.setItem(seed.MODELS_KEY, JSON.stringify(seed.models));
            localStorage.setItem(seed.KEYS_KEY, JSON.stringify(seed.keys));
            const db = await openDb();
            await put(db, seed.KEY, JSON.stringify(seed.cfg));
            await put(db, seed.MODELS_KEY, JSON.stringify(seed.models));
            await put(db, seed.KEYS_KEY, JSON.stringify(seed.keys));
            db.close();
        };
    }, AI_SEED);
}

async function stubWorkoutHardware(page) {
    await page.evaluate(() => {
        window.alert = () => {};
        window.confirm = () => true;
        if (window.workout) {
            Object.assign(window.workout, {
                speak: async () => {},
                playCue: () => {},
                acquireWakeLock: async () => {},
                releaseWakeLock: async () => {},
                setupMediaSession: () => {},
                keepAudioAlive: () => {},
                initBackGuard: () => {},
                closePip: () => {}
            });
        }
    });
}

async function openPlanStarter(page) {
    const room = page.locator('#planAiSheet:not(.hidden) .plan-ai-option-room:has(#planAiDraftBox)');
    await room.waitFor();
    if (!(await room.evaluate(el => el.open))) await room.locator('summary').click();
}

async function openFirstPlanEditor(page) {
    const room = page.locator('.plan-ai-preview-item .plan-ai-item-editor').first();
    await room.waitFor();
    if (!(await room.evaluate(el => el.open))) await room.locator('summary').click();
}

test('Section 4.1-4.3 E2E: direct AI Today flow, top model switch, preview cancel/edit/reload, protected plan & multi-type workout parity', async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        const errors = [];
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

        await seedAiStorage(page);
        await page.goto(`${http.base}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && typeof window.data?.openPlanTodayAiSheet === 'function', null, { timeout: 45000 });
        await page.evaluate(() => window.__rehabSeedAi());
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && typeof window.data?.openPlanTodayAiSheet === 'function', null, { timeout: 45000 });

        // 1. Cold empty Today -> click AI 安排 -> opens #planAiSheet directly (no plan created, no AI call yet)
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await page.waitForSelector('#planAiSheet:not(.hidden) #planAiTaskPicker button.ai-compact-model', { timeout: 20000 });
        const sheetCheck = await page.evaluate(() => {
            const sheet = document.querySelector('#planAiSheet .plan-ai-sheet');
            const children = Array.from(sheet?.children || []).map((el) => el.id || el.className);
            const pickerIdx = children.indexOf('planAiTaskPicker');
            const submitIdx = children.indexOf('md-row modal-actions');
            return {
                pickerAtTop: pickerIdx > 0 && pickerIdx < submitIdx,
                todayPlansCount: (window.data?.getTodayDailyPlans?.() || []).length
            };
        });
        assert.equal(sheetCheck.pickerAtTop, true, 'Model picker must sit above form controls');
        assert.equal(sheetCheck.todayPlansCount, 0, 'Opening AI entry must not create a plan');

        // Install mock AI stream capturing model ID and call count
        await page.evaluate(() => {
            window.__capturedCalls = [];
            const origStream = window.ai.runStream.bind(window.ai);
            window.__origRunStream = origStream;
            window.ai.runStream = async (taskId, ...rest) => {
                const resolved = window.ai.resolveTaskConfig?.(taskId) || {};
                window.__capturedCalls.push({ taskId, modelId: resolved.modelId || resolved.model || '' });
                const today = window.data.logicalDateKey();
                return {
                    text: JSON.stringify({
                        plans: [{
                            date: today,
                            type: 'rehab',
                            title: '康复计划',
                            notes: 'E2E 首份',
                            items: [{
                                name: '单腿臀桥',
                                category: 'main',
                                spec: { sets: 2, reps: 6, work: 3, repRest: 0, actionRest: 45, isAlt: false, mode: 'reps' },
                                aiReasoning: '初始生成'
                            }]
                        }]
                    }),
                    meta: { provider: 'openai', modelId: resolved.modelId || 'gpt-text' }
                };
            };
        });

        // Switch model from Plan Model -> Text Model via top picker UI
        await page.locator('#planAiTaskPicker button.ai-compact-model').click();
        await page.waitForSelector('#aiModelPickerSheet:not(.hidden)', { timeout: 10000 });
        await page.locator('#aiModelPickerContent .ai-task-model-row:has-text("Text Model")').first().click();
        await page.waitForFunction(() => document.querySelector('#planAiTaskPicker button.ai-compact-model')?.textContent?.includes('Text Model'), null, { timeout: 10000 });
        assert.equal(await page.evaluate(() => window.__capturedCalls.length), 0, 'Model selection must not trigger generation');

        // Click 生成 -> 1 AI call using Text Model; while preview is open dailyPlans === 0
        await page.locator('#planAiSubmitBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });
        const duringPreview = await page.evaluate(() => ({
            calls: window.__capturedCalls,
            todayPlansCount: (window.data?.getTodayDailyPlans?.() || []).length
        }));
        assert.equal(duringPreview.calls.length, 1);
        assert.equal(duringPreview.calls[0].modelId, 'gpt-text');
        assert.equal(duringPreview.todayPlansCount, 0, 'Preview must not save before confirmation');

        // Edit action name, reps=7, rest=60, load=5kg, targetRpe=6 then Cancel -> still 0 plans!
        await openFirstPlanEditor(page);
        await page.locator('[data-preview-name]').first().fill('核心稳定练习');
        await openFirstPlanEditor(page);
        await page.locator('[data-preview-reps]').first().fill('7');
        await page.locator('[data-preview-rest]').first().fill('60');
        await page.locator('[data-preview-weight]').first().fill('5');
        await page.locator('[data-preview-target-rpe]').first().fill('6');
        await page.locator('.md-modal[data-rl-modal="1"] button:has-text("取消")').first().click();
        assert.equal(await page.evaluate(() => (window.data?.getTodayDailyPlans?.() || []).length), 0, 'Cancel must leave 0 saved plans');

        // Re-generate, edit to 2 sets x 7 reps + 60s rest + 5kg + RPE 6, confirm risk if shown, and Confirm Save -> persists across reload
        await page.locator('#planAiSubmitBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });
        await openFirstPlanEditor(page);
        await page.locator('[data-preview-reps]').first().fill('7');
        await page.locator('[data-preview-rest]').first().fill('60');
        await page.locator('[data-preview-weight]').first().fill('5');
        await page.locator('[data-preview-target-rpe]').first().fill('6');
        const confirmAll = page.locator('[data-plan-ai-confirm-all]');
        if (await confirmAll.count()) await confirmAll.check();
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });
        await page.locator('[data-plan-ai-confirm-save]').waitFor({ state: 'hidden', timeout: 15000 });

        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 45000 });
        const afterReload = await page.evaluate(() => {
            const plans = window.data.getTodayDailyPlans();
            return {
                count: plans.length,
                source: plans[0].source,
                reps: plans[0].items[0].spec.reps,
                rest: plans[0].items[0].spec.actionRest,
                weight: plans[0].items[0].spec.weight,
                targetRpe: plans[0].items[0].spec.targetRpe,
                hasAdjustBtn: Array.from(document.querySelectorAll('#today .tide-today-project button')).some(b => b.textContent?.trim() === 'AI 调整')
            };
        });
        assert.equal(afterReload.count, 1);
        assert.equal(afterReload.source, 'ai');
        assert.equal(afterReload.reps, 7);
        assert.equal(afterReload.rest, 60);
        assert.equal(afterReload.weight, 5);
        assert.equal(afterReload.targetRpe, 6);
        assert.equal(afterReload.hasAdjustBtn, true, 'Existing Today plan card must expose AI 调整今日计划');

        // 2. Populated Today plan -> click AI 调整今日计划 -> preserves locked & completed tasks!
        await page.evaluate(() => {
            const plan = window.data.getTodayDailyPlans()[0];
            plan.items[0].status = 'done';
            plan.items[0].doneSets = 2;
            plan.items.push({
                id: 'locked-task-1',
                name: '锁定的基础臀桥',
                category: 'main',
                status: 'todo',
                userOverride: true,
                requiresUserConfirm: false,
                userConfirmed: true,
                spec: { sets: 3, reps: 10, work: 3, repRest: 0, actionRest: 45, isAlt: false, mode: 'reps' }
            });
            window.data.save();
            window.data.renderTodayPage();
        });
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 调整', exact: true }).click();
        await page.waitForSelector('#planAiSheet:not(.hidden) #planAiSubmitBtn', { timeout: 20000 });
        const modeState = await page.evaluate(() => ({ mode: window.data._planAiMode, types: window.data._planAiTypes }));
        assert.equal(modeState.mode, 'today');
        assert.ok(modeState.types.includes('rehab'));

        await page.evaluate(() => {
            window.ai.runStream = async () => {
                const today = window.data.logicalDateKey();
                return {
                    text: JSON.stringify({
                        plans: [{
                            date: today,
                            type: 'rehab',
                            title: '康复计划',
                            items: [{ name: '调整后新增平衡', category: 'main', spec: { sets: 2, reps: 7, work: 3, repRest: 0, actionRest: 45, isAlt: false, mode: 'reps' } }]
                        }]
                    }),
                    meta: { provider: 'openai', modelId: 'gpt-plan' }
                };
            };
        });
        await page.locator('#planAiSubmitBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });
        const ca = page.locator('[data-plan-ai-confirm-all]');
        if (await ca.count()) await ca.check();
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => document.getElementById('planAiSheet')?.classList.contains('hidden'), null, { timeout: 10000 });

        const preservedNames = await page.evaluate(() => window.data.getTodayDailyPlans()[0].items.filter((i) => !i.deleted).map((i) => ({ name: i.name, status: i.status, reps: i.spec.reps })));
        assert.ok(preservedNames.some((i) => i.name === '单腿臀桥' && i.status === 'done'), 'Completed item must be preserved');
        assert.ok(preservedNames.some((i) => i.name === '锁定的基础臀桥' && i.status === 'todo'), 'Locked userOverride item must be preserved');
        assert.ok(preservedNames.some((i) => i.name === '调整后新增平衡' && i.reps === 7));

        // Dual-entry launch parity with non-empty stale free queue ('杠铃深蹲') + multi-plan switching
        await page.evaluate(() => {
            const today = window.data.logicalDateKey();
            window.data.db.actions = [{ id: 'stale-1', name: '杠铃深蹲', sets: 4, reps: 15, work: 3, repRest: 10, actionRest: 60, phase: 'main', libOnly: false, deleted: false }];
            window.data.db.dailyPlans.push({
                id: 'bulk-today-e2e',
                date: today,
                type: 'bulk',
                title: '增肌日程',
                source: 'manual',
                items: [{
                    id: 'bulk-t1',
                    name: '中性计时控制',
                    category: 'main',
                    status: 'todo',
                    requiresUserConfirm: false,
                    userConfirmed: true,
                    spec: { sets: 2, reps: 1, work: 35, repRest: 0, actionRest: 45, isAlt: true, mode: 'alt-hold', weight: 10, weightUnit: 'kg', targetRpe: 7 }
                }]
            });
            window.data.save();
            window.data.renderTodayPage();
        });
        // Select 2nd plan tab on Today card -> both Today & Workout display neutral timed hold in seconds
        await page.locator('#today .tide-today-switch-plan').click();
        await page.getByRole('dialog', { name: '切换今日计划' }).getByRole('button', { name: '增肌日程', exact: true }).click();
        await page.waitForFunction(() => window.data.selectedPlanId === 'bulk-today-e2e');
        const timedTask = page.locator('#today .tide-today-task-row').filter({ hasText: '中性计时控制' });
        assert.match(await timedTask.innerText(), /2 组 × 35 秒.*双侧/);
        await page.locator('.nav-item[data-v7-page="workout"]').click();
        await page.waitForFunction(() => window.rehabV7?.diagnostics?.snapshot?.().features?.workout?.mounted === true
            && document.documentElement.dataset.v7ActivePage === 'workout'
            && document.querySelector('#workout.active .tw-queue .tw-row b')?.textContent?.trim() === '中性计时控制'
            && document.getElementById('workout')?.dataset.v7WorkoutSource === 'plan', null, { timeout: 20000 });
        const workoutSecondPlan = await page.evaluate(() => document.getElementById('workout')?.innerText || '');
        assert.match(workoutSecondPlan, /增肌日程/);
        assert.match(workoutSecondPlan, /中性计时控制/);
        assert.match(workoutSecondPlan, /2 组 × 35 秒/);
        assert.match(workoutSecondPlan, /负荷10kg/);
        assert.match(workoutSecondPlan, /目标RPE 7/);

        await stubWorkoutHardware(page);
        await page.locator('#playBtn').click();
        await page.waitForFunction(() => Boolean(window.workout?.isPlaying && window.data?.activeRun), null, { timeout: 15000 });
        const launchedSecond = await page.evaluate(() => ({
            taskId: window.data.activeRun?.taskId,
            actionName: window.workoutEngine?.currentActions?.()?.[0]?.name,
            work: window.workoutEngine?.currentActions?.()?.[0]?.work
        }));
        assert.equal(launchedSecond.taskId, 'bulk-t1');
        assert.equal(launchedSecond.work, 35);
        await page.evaluate(() => { window.workout.stop(); window.workoutState?.restoreIfNeeded?.({ resume: false }); });

        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('Section 4.4-4.5 E2E: missing prescription dose, independent risk, templates, personal routines, and failure paths', async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        const errors = [];
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

        await seedAiStorage(page);
        await page.goto(`${http.base}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && typeof window.data?.openPlanTodayAiSheet === 'function', null, { timeout: 45000 });

        // 1. No-model flow: open AI 安排 with zero providers -> 管理供应商 exists & prompt draft is preserved across reopen
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await page.waitForSelector('#planAiSheet:not(.hidden) #planAiTaskPicker button.ai-compact-model', { timeout: 20000 });
        await page.locator('#planAiPrompt').fill('保底草稿内容测试');
        await page.locator('#planAiTaskPicker button.ai-compact-model').click();
        await page.waitForSelector('#aiModelPickerSheet:not(.hidden)', { timeout: 10000 });
        assert.match(await page.locator('#aiModelPickerContent').innerText(), /暂无可用模型/);
        assert.equal(await page.locator('#aiModelPickerContent button:has-text("管理供应商")').count(), 1);
        await page.locator('#aiModelPickerSheet button[data-modal-close]').click();
        await page.locator('#planAiSheet button:has-text("取消")').click();
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await page.waitForSelector('#planAiSheet:not(.hidden)', { timeout: 10000 });
        assert.equal(await page.locator('#planAiPrompt').inputValue(), '保底草稿内容测试', 'Draft prompt must survive closing and reopening sheet');

        // 2. Built-in templates on clean empty account -> edit dose -> Direct Preview Save (0 AI calls, source !== prescription)
        await page.evaluate(() => { window.__aiCalls = 0; if (window.ai) window.ai.runStream = async () => { window.__aiCalls += 1; return { text: '{}' }; }; });
        await openPlanStarter(page);
        await page.locator('[data-plan-ai-start="builtin"]').click();
        await page.locator('.plan-ai-tpl-card button:has-text("选用此模板")').first().click();
        await page.locator('.plan-ai-draft-row').nth(1).locator('input[type="number"]').nth(1).fill('40');
        await page.locator('#planAiDirectPreviewBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });
        await page.locator('[data-plan-ai-confirm-save]').waitFor({ state: 'hidden', timeout: 15000 });
        const tplSaved = await page.evaluate(() => {
            const p = window.data.getTodayDailyPlans()[0];
            return {
                aiCalls: window.__aiCalls,
                secondWork: p.items[1].spec.work,
                hasPrescriptionSource: p.items.some((i) => i.policy?.source === 'prescription' || i.prescriptionActionId),
                templateOriginalWork: window.data.getPlanStarterTemplates(['rehab'])[0].items[1].spec.work
            };
        });
        assert.equal(tplSaved.aiCalls, 0, 'Direct template save must not call AI');
        assert.equal(tplSaved.secondWork, 40);
        assert.equal(tplSaved.hasPrescriptionSource, false, 'Built-in template must never be marked as prescription');
        assert.equal(tplSaved.templateOriginalWork, 30, 'Editing draft must not mutate built-in template');

        // 3. Seed AI models + personal routine + unknown-dose mustKeep prescription -> test personal routine isolation & missing-dose blocking
        // First boot may still be in its supported localStorage-to-IDB migration.
        // Wait for the authoritative native adapter before direct synthetic writes.
        await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb' && !window.data._storageMigrationPromise, null, { timeout: 20000 });
        await page.evaluate(() => {
            window.data.db.dailyPlans = [];
            window.data.db.actions = [{ id: 'free-kept', name: '保留自由队列动作', sets: 3, reps: 10, work: 3, phase: 'main', libOnly: false, deleted: false }];
            window.data.db.routines = [{
                id: 'rt-user-1',
                name: '个人肩颈日常',
                actions: [{ id: 'ra-1', name: '猫牛式活动', phase: 'warmup', sets: 2, reps: 8, work: 3, actionRest: 20 }]
            }];
            window.data.db.health.rehabWeekly = [{
                id: 'rw-1',
                weekStart: '2026-06-08',
                actions: [{ id: 'rx-unknown', prescriptionActionId: 'rx-unknown', name: '未知剂量医嘱动作', status: 'continued' }]
            }];
            window.data.save();
            window.data.renderTodayPage();
        });
        // The fixture writes the root DB directly. Commit that synthetic setup
        // before reload instead of depending on the old shared mirror recovery.
        const fixture = await page.evaluate(async () => {
            const d = window.data;
            await d.flush({sync:false});
            const native = await window.storageIdb.get(d.DB_KEY);
            const root = typeof native === 'string' ? JSON.parse(native) : native;
            return {dirty:d._dbDirty, plans:root?.dailyPlans?.length, routine:root?.routines?.some(r=>r.id==='rt-user-1'), action:root?.actions?.[0]?.id};
        });
        assert.deepEqual(fixture, {dirty:false, plans:0, routine:true, action:'free-kept'});
        await page.evaluate(() => window.__rehabSeedAi());
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && typeof window.data?.openPlanTodayAiSheet === 'function', null, { timeout: 45000 });
        await page.evaluate(() => window.__rehabSeedAi());

        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await openPlanStarter(page);
        await page.waitForSelector('#planAiSheet:not(.hidden) [data-plan-ai-start="routine"]', { timeout: 20000 });
        await openPlanStarter(page);
        await page.locator('[data-plan-ai-start="routine"]').click();
        await page.locator('.plan-ai-tpl-card button:has-text("复制为本次草稿")').first().click();
        assert.equal(await page.evaluate(() => window.data.db.actions[0].name), '保留自由队列动作', 'Copying routine as draft must never touch db.actions');

        // Preview directly -> missingDose mustKeep prescription appears without '12', blocks save until dose filled!
        await page.locator('#planAiDirectPreviewBtn').click();
        await page.waitForSelector('.plan-ai-preview-item[data-missing-dose="true"]', { timeout: 15000 });
        const missingRow = page.locator('.plan-ai-preview-item[data-missing-dose="true"]').first();
        assert.equal(await missingRow.locator('[data-preview-reps]').inputValue(), '', 'Unknown prescription dose must not be defaulted to 12');
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForSelector('[data-plan-ai-preview-error]:not([hidden])', { timeout: 5000 });
        assert.equal(await page.evaluate(() => (window.data?.getTodayDailyPlans?.() || []).length), 0, 'Missing-dose mustKeep prescription must block save');

        // Fill dose -> save succeeds
        await page.locator('.plan-ai-preview-item[data-missing-dose="true"] [data-preview-sets]').first().fill('2');
        await page.locator('.plan-ai-preview-item[data-missing-dose="true"] [data-preview-reps]').first().fill('9');
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });
        await page.locator('[data-plan-ai-confirm-save]').waitFor({ state: 'hidden', timeout: 15000 });
        assert.equal(await page.evaluate(() => window.data.db.actions[0].name), '保留自由队列动作', 'Confirming plan must still preserve db.actions');

        // 4. Independent manual creation button works cleanly when Today is empty
        await page.evaluate(() => {
            window.data.db.dailyPlans = [];
            window.data.save();
            window.data.renderTodayPage();
        });
        await page.locator('#today .tide-today-project').getByRole('button', { name: '手动创建计划', exact: true }).click();
        await page.locator('#tidePlanCreateDialog[open] [data-plan-create-manual]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });
        assert.equal(await page.evaluate(() => window.data.getTodayDailyPlans()[0].source), 'manual');

        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('Regression E2E: stopped template is blocked until removed, missing/2-set prescription search, 7-action routine & 0s actionRest/90s groupRest', async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        const errors = [];
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

        await seedAiStorage(page);
        await page.goto(`${http.base}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && typeof window.data?.openPlanTodayAiSheet === 'function', null, { timeout: 45000 });
        await page.evaluate(() => window.__rehabSeedAi());
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && typeof window.data?.openPlanTodayAiSheet === 'function', null, { timeout: 45000 });

        // This regression deliberately aborts a native save transaction. The
        // normal deferred localStorage-to-IDB migration may still be pending
        // after the Today route is ready; never inject a fault into migration.
        await page.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb' && !window.data._storageMigrationPromise, null, { timeout: 20000 });
        await page.evaluate(() => {
            window.data.db.dailyPlans = [];
            window.data.db.health.rehabWeekly = [{
                id: 'rw-reg',
                weekStart: '2026-06-09',
                actions: [
                    { id: 'rx-drop-wall', prescriptionActionId: 'rx-drop-wall', name: '靠墙静蹲保持', status: 'dropped', spec: { sets: 2, reps: 1, work: 30, mode: 'hold' } }
                ]
            }];
            window.data.db.routines = [{
                id: 'rt-seven-zero',
                name: '七动作零组休方案',
                actions: Array.from({ length: 7 }, (_, i) => ({
                    id: `rz-${i + 1}`,
                    name: `方案动作_${i + 1}`,
                    phase: 'main',
                    sets: 3,
                    reps: 10,
                    work: 3,
                    repRest: 0,
                    actionRest: i === 0 ? 0 : 45,
                    groupRest: i === 0 ? 90 : 60
                }))
            }];
            window.data.save();
            window.data.renderTodayPage();
        });

        // 1. A stopped template action can never be confirmed. Remove it to save the remaining actions.
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await openPlanStarter(page);
        await page.waitForSelector('#planAiSheet:not(.hidden) [data-plan-ai-start="builtin"]', { timeout: 20000 });
        await openPlanStarter(page);
        await page.locator('[data-plan-ai-start="builtin"]').click();
        await page.locator('.plan-ai-tpl-card:has-text("下肢温和激活与控制") button:has-text("选用此模板")').click();
        await page.locator('#planAiDirectPreviewBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });

        const wallRow = page.locator('.plan-ai-preview-item[data-original-name="靠墙静蹲保持"]');
        const conflict = page.locator('[data-plan-ai-preview-error]:not([hidden])');
        await conflict.filter({ hasText: '不能通过勾选恢复' }).waitFor();
        assert.equal(await wallRow.locator('[data-preview-user-confirm]').count(), 0, 'Stopped actions must not offer risk confirmation');

        await page.locator('[data-plan-ai-confirm-save]').click();
        await conflict.filter({ hasText: '本批计划未保存' }).waitFor({ timeout: 5000 });
        assert.equal(await page.evaluate(() => (window.data?.getTodayDailyPlans?.() || []).length), 0);

        await wallRow.getByRole('button', { name: '删除动作' }).click();
        await wallRow.waitFor({ state: 'detached' });
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });
        await page.locator('[data-plan-ai-confirm-save]').waitFor({ state: 'hidden', timeout: 15000 });
        assert.equal(await page.evaluate(() => window.data.getTodayDailyPlans()[0].items.some((i) => i.name === '靠墙静蹲保持')), false);

        // 2. Action search adds empty prescription & "2组" prescription -> never 12, preserves 2 sets, blocks until completed
        await page.evaluate(() => {
            window.data.db.dailyPlans = [];
            window.data.db.health.prescriptionActions = [];
            window.data.db.health.rehabWeekly = [{
                id: 'rw-reg-2',
                weekStart: '2026-06-09',
                actions: [
                    { id: 'rx-no-dose', prescriptionActionId: 'rx-no-dose', name: '完全无剂量医嘱', status: 'continued', spec: null },
                    { id: 'rx-two-sets', prescriptionActionId: 'rx-two-sets', name: '只写两组医嘱', status: 'continued', spec: '2组', rawDescription: '2组' }
                ]
            }];
            window.data.save();
            window.data.renderTodayPage();
        });
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await openPlanStarter(page);
        await page.waitForSelector('#planAiSheet:not(.hidden) #planAiDraftActionInput', { timeout: 15000 });
        const clearBtn = page.locator('#planAiDraftBox .plan-ai-draft-clear');
        if (await clearBtn.count()) await clearBtn.click();

        await page.locator('#planAiDraftActionInput').fill('完全无剂量医嘱');
        await page.locator('#planAiDraftActionSuggest button.plan-action-choice:has-text("完全无剂量医嘱")').first().click();
        await page.locator('#planAiDraftActionInput').fill('只写两组医嘱');
        await page.locator('#planAiDraftActionSuggest button.plan-action-choice:has-text("只写两组医嘱")').first().click();

        const draftState = await page.evaluate(() => Array.from(document.querySelectorAll('.plan-ai-draft-row')).map((row) => ({
            name: row.querySelector('input[aria-label="动作名称"]')?.value,
            sets: row.querySelector('.plan-ai-draft-row-grid label:first-of-type input')?.value,
            reps: row.querySelector('.plan-ai-draft-row-grid label:nth-of-type(2) input')?.value
        })));
        assert.equal(draftState[0].name, '完全无剂量医嘱');
        assert.equal(draftState[0].sets, '');
        assert.equal(draftState[0].reps, '');
        assert.equal(draftState[1].name, '只写两组医嘱');
        assert.equal(draftState[1].sets, '2');
        assert.equal(draftState[1].reps, '');

        await page.locator('#planAiDirectPreviewBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });

        const noDosePreview = page.locator('.plan-ai-preview-item[data-original-name="完全无剂量医嘱"]');
        const twoSetsPreview = page.locator('.plan-ai-preview-item[data-original-name="只写两组医嘱"]');
        assert.equal(await noDosePreview.getAttribute('data-missing-dose'), 'true');
        assert.equal(await noDosePreview.locator('[data-preview-sets]').inputValue(), '');
        assert.equal(await noDosePreview.locator('[data-preview-reps]').inputValue(), '');
        assert.equal(await twoSetsPreview.getAttribute('data-missing-dose'), 'true');
        assert.equal(await twoSetsPreview.locator('[data-preview-sets]').inputValue(), '2');
        assert.equal(await twoSetsPreview.locator('[data-preview-reps]').inputValue(), '');

        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForSelector('[data-plan-ai-preview-error]:not([hidden])', { timeout: 5000 });
        assert.equal(await page.evaluate(() => (window.data?.getTodayDailyPlans?.() || []).length), 0, 'Partial/empty prescriptions must block save');
        assert.equal(await page.locator('.plan-ai-preview-item[data-original-name="只写两组医嘱"] [data-preview-sets]').inputValue(), '2', 'Partial 2 sets must stay populated after block');

        await page.locator('.plan-ai-preview-item[data-original-name="完全无剂量医嘱"] [data-preview-sets]').fill('3');
        await page.locator('.plan-ai-preview-item[data-original-name="完全无剂量医嘱"] [data-preview-reps]').fill('8');
        await page.locator('.plan-ai-preview-item[data-original-name="只写两组医嘱"] [data-preview-reps]').fill('10');
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });
        await page.locator('[data-plan-ai-confirm-save]').waitFor({ state: 'hidden', timeout: 15000 });

        // 3 & 4. Copy 7-main-action personal routine with 0s actionRest / 90s groupRest -> all 7 saved and 0s preserved across reload
        await page.evaluate(() => {
            window.data.db.dailyPlans = [];
            window.data.db.health.rehabWeekly = [];
            window.data.db.health.prescriptionActions = [];
            window.data.save();
            window.data.renderTodayPage();
        });
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await openPlanStarter(page);
        await page.waitForSelector('#planAiSheet:not(.hidden) [data-plan-ai-start="routine"]', { timeout: 15000 });
        await openPlanStarter(page);
        await page.locator('[data-plan-ai-start="routine"]').click();
        await page.locator('.plan-ai-tpl-card:has-text("七动作零组休方案") button:has-text("复制为本次草稿")').click();
        await page.locator('#planAiDirectPreviewBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });

        assert.equal(await page.locator('.plan-ai-preview-item').count(), 7, 'Preview must keep all 7 routine main actions');
        assert.equal(await page.locator('.plan-ai-preview-item').first().locator('[data-preview-rest]').inputValue(), '0', 'Preview must keep explicit 0s set rest instead of 90s item rest');

        // Actual native first-write failure: keep the prepared plan in the
        // preview, show a save-only retry, and do not duplicate its adjustment batch.
        const prior = await page.evaluate(async () => {
            const d = window.data;
            await d.flush({sync:false});
            const root = await window.storageIdb.get(d.DB_KEY);
            const baseline = {
                adapter: d._storageMode, migrating: !!d._storageMigrationPromise,
                dirty: d._dbDirty, hasNativeRoot: !!root,
                activePlans: root?.dailyPlans?.filter(p => !p.deleted).length,
                durableAdjustments: (root?.planAdjustments || []).map(x => x.id),
                adjustments: (d.db.planAdjustments || []).map(x => x.id)
            };
            const original = IDBObjectStore.prototype.put;
            window.__planSaveFault = null;
            IDBObjectStore.prototype.put = function(value, ...args) {
                const request = original.call(this, value, ...args);
                // Correlate the failed transaction with this prepared plan,
                // not a background database write (or the migration itself).
                const prepared = this.name === 'kv' && args[0] === d.DB_KEY
                    && value?.dailyPlans?.find(p => !p.deleted && p.items?.length === 7 && p.items[0]?.name === '方案动作_1');
                if (prepared && !window.__planSaveFault) {
                    window.__planSaveFault = { id: prepared.id, batches: (value.planAdjustments || []).map(x => x.id) };
                    IDBObjectStore.prototype.put = original;
                    this.transaction.abort();
                }
                return request;
            };
            return baseline;
        });
        assert.deepEqual({adapter:prior.adapter,migrating:prior.migrating,dirty:prior.dirty,hasNativeRoot:prior.hasNativeRoot,activePlans:prior.activePlans},
            {adapter:'idb',migrating:false,dirty:false,hasNativeRoot:true,activePlans:0});
        assert.deepEqual(prior.durableAdjustments,prior.adjustments);
        const priorAdjustments = prior.adjustments;
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.getByRole('button',{name:'重试保存',exact:true}).waitFor({timeout:15000});
        const preparedProof = await page.evaluate(async()=>{
            const d=window.data,plan=d.getTodayDailyPlans()[0],db=await window.storageIdb.open(),tx=db.transaction('kv','readonly'),req=tx.objectStore('kv').get(d.DB_KEY);
            await new Promise((r,j)=>{tx.oncomplete=r;tx.onabort=()=>j(tx.error);});
            return {fault:window.__planSaveFault,id:plan.id,durable:req.result?.dailyPlans?.some(p=>p.id===plan.id&&!p.deleted)||false,durableBatches:(req.result?.planAdjustments||[]).map(x=>x.id),batches:d.db.planAdjustments.map(x=>x.id)};
        });
        assert.deepEqual(preparedProof.fault,{id:preparedProof.id,batches:preparedProof.batches});
        assert.equal(preparedProof.durable,false);
        assert.deepEqual(preparedProof.durableBatches,priorAdjustments);
        assert.equal(preparedProof.batches.filter(id=>!priorAdjustments.includes(id)).length,1);
        await page.getByRole('button',{name:'重试保存',exact:true}).click();
        await page.locator('[data-plan-ai-confirm-save]').waitFor({ state: 'hidden', timeout: 15000 });
        const replayProof=await page.evaluate(()=>({id:window.data.getTodayDailyPlans()[0].id,batches:window.data.db.planAdjustments.map(x=>x.id)}));
        assert.deepEqual(replayProof,{id:preparedProof.id,batches:preparedProof.batches});
        // The UI closes the actual confirmation only after durable ACK.
        const savedProof = await page.evaluate(async () => {
            const d = window.data, plan = d.getTodayDailyPlans()[0], db = await window.storageIdb.open();
            const tx = db.transaction('kv', 'readonly'), req = tx.objectStore('kv').get(d.DB_KEY);
            await new Promise((resolve,reject) => { tx.oncomplete=resolve; tx.onabort=()=>reject(tx.error); });
            const saved = req.result?.dailyPlans?.find(p=>p.id===plan.id&&!p.deleted);
            return {dirty:d._dbDirty, persisting:d._persisting, batches:(req.result?.planAdjustments||[]).map(x=>x.id),count:saved?.items?.filter(i=>!i.deleted).length,
                rest:saved?.items?.[0]?.spec?.actionRest, groupRest:saved?.items?.[0]?.spec?.groupRest};
        });
        assert.deepEqual(savedProof,{dirty:false,persisting:false,batches:preparedProof.batches,count:7,rest:0,groupRest:90});

        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 45000 });

        const persistedRoutine = await page.evaluate(() => {
            const p = window.data.getTodayDailyPlans()[0];
            return {
                count: p.items.filter((i) => !i.deleted).length,
                firstName: p.items[0].name,
                actionRest: p.items[0].spec?.actionRest,
                groupRest: p.items[0].spec?.groupRest
            };
        });
        assert.equal(persistedRoutine.count, 7);
        assert.equal(persistedRoutine.firstName, '方案动作_1');
        assert.equal(persistedRoutine.actionRest, 0);
        assert.equal(persistedRoutine.groupRest, 90);

        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('Section 5 E2E: AI risk/dose/limit counter-examples, 6+1/8 mustKeep, partial weight/RPE, note-only edit & manual cooldown hint', async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        const errors = [];
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

        await seedAiStorage(page);
        await page.goto(`${http.base}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && typeof window.data?.openPlanTodayAiSheet === 'function', null, { timeout: 45000 });
        await page.evaluate(() => window.__rehabSeedAi());
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && typeof window.data?.openPlanTodayAiSheet === 'function', null, { timeout: 45000 });

        // 1. Sol ① + ②a: AI forged userConfirmed:true on dropped item + AI same-name omitting dose on 2-set rx
        await page.evaluate(() => {
            window.data.db.dailyPlans = [];
            window.data.db.health.rehabWeekly = [{
                id: 'rw-s1',
                weekStart: '2026-06-10',
                actions: [
                    { id: 'rx-drop', prescriptionActionId: 'rx-drop', name: '靠墙静蹲保持', status: 'dropped', spec: { sets: 2, reps: 1, work: 30, mode: 'hold' } },
                    { id: 'rx-2sets', prescriptionActionId: 'rx-2sets', name: '只写两组医嘱', status: 'continued', spec: '2组', rawDescription: '2组' }
                ]
            }];
            window.data.save();
            window.data.renderTodayPage();
        });
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await page.waitForSelector('#planAiSheet:not(.hidden) #planAiSubmitBtn', { timeout: 15000 });
        await page.evaluate(() => {
            window.ai.runStream = async () => ({
                text: JSON.stringify({
                    plans: [{
                        date: window.data.logicalDateKey(),
                        type: 'rehab',
                        title: '康复计划',
                        items: [
                            { name: '靠墙静蹲保持', category: 'main', requiresUserConfirm: true, userConfirmed: true, spec: { sets: 2, reps: 0, work: 30, mode: 'hold' } },
                            { name: '只写两组医嘱', category: 'main' }
                        ]
                    }]
                }),
                meta: { provider: 'openai', modelId: 'gpt-plan' }
            });
        });
        await page.locator('#planAiSubmitBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });

        const wallRow = page.locator('.plan-ai-preview-item[data-original-name="靠墙静蹲保持"]');
        const twoRow = page.locator('.plan-ai-preview-item[data-original-name="只写两组医嘱"]');
        assert.equal(await wallRow.locator('[data-preview-user-confirm]').count(), 0, 'Forged AI confirmation must not make a stopped action confirmable');
        assert.equal(await twoRow.getAttribute('data-missing-dose'), 'true');
        assert.equal(await twoRow.locator('[data-preview-sets]').inputValue(), '2');
        assert.equal(await twoRow.locator('[data-preview-reps]').inputValue(), '');

        // Stop gate has priority even if the other action is incomplete.
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.locator('[data-plan-ai-preview-error]:not([hidden])').filter({ hasText: '本批计划未保存' }).waitFor({ timeout: 5000 });
        assert.equal(await page.evaluate(() => (window.data?.getTodayDailyPlans?.() || []).length), 0);
        await wallRow.getByRole('button', { name: '删除动作' }).click();
        await wallRow.waitFor({ state: 'detached' });
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.locator('[data-plan-ai-preview-error]:not([hidden])').filter({ hasText: '待补充剂量' }).waitFor({ timeout: 5000 });
        assert.equal(await twoRow.locator('[data-preview-sets]').inputValue(), '2');

        await page.locator('.plan-ai-preview-item[data-original-name="只写两组医嘱"] [data-preview-reps]').fill('9');
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });
        await page.locator('[data-plan-ai-confirm-save]').waitFor({ state: 'hidden', timeout: 15000 });

        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 45000 });
        const savedAfterS1 = await page.evaluate(() => {
            const items = window.data.getTodayDailyPlans()[0].items;
            return {
                hasStopped: items.some((i) => i.name === '靠墙静蹲保持'),
                twoReps: items.find((i) => i.name === '只写两组医嘱')?.spec?.reps
            };
        });
        assert.equal(savedAfterS1.hasStopped, false);
        assert.equal(savedAfterS1.twoReps, 9);

        // 2. Sol ②b/c + Gemini ①: rest string + conditional dose + partial alt-hold with 4kg RPE 6
        await page.evaluate(() => {
            window.data.db.dailyPlans = [];
            window.data.db.health.prescriptionActions = [];
            window.data.db.health.rehabWeekly = [{
                id: 'rw-s2',
                weekStart: '2026-06-10',
                actions: [
                    { id: 'rx-rest60', prescriptionActionId: 'rx-rest60', name: '组休文字医嘱', status: 'watch', spec: '3组，组间休息60秒' },
                    { id: 'rx-nosets-rest', prescriptionActionId: 'rx-nosets-rest', name: '无组数休息医嘱', status: 'watch', spec: '每组 10 次，组间休息 60 秒' },
                    { id: 'rx-cond-pain', prescriptionActionId: 'rx-cond-pain', name: '疼痛限制医嘱', status: 'continued', confidence: 96, dosage: '如果出现疼痛则暂停；3组，每组8次' },
                    { id: 'rx-partial-rpe', prescriptionActionId: 'rx-partial-rpe', name: '部分计时强度动作', status: 'watch', spec: { sets: 2, mode: 'alt-hold', weight: 4, weightUnit: 'kg', targetRpe: 6 } }
                ]
            }];
            window.data.save();
            window.data.renderTodayPage();
        });
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await openPlanStarter(page);
        await page.waitForSelector('#planAiSheet:not(.hidden) #planAiDraftActionInput', { timeout: 15000 });
        for (const nm of ['组休文字医嘱', '无组数休息医嘱', '疼痛限制医嘱', '部分计时强度动作']) {
            await page.locator('#planAiDraftActionInput').fill(nm);
            await page.locator(`#planAiDraftActionSuggest button.plan-action-choice:has-text("${nm}")`).first().click();
        }
        await page.locator('#planAiDirectPreviewBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });

        const restRow = page.locator('.plan-ai-preview-item[data-original-name="组休文字医嘱"]');
        assert.equal(await restRow.getAttribute('data-missing-dose'), 'true');
        assert.equal(await restRow.locator('[data-preview-sets]').inputValue(), '3');
        assert.equal(await restRow.locator('[data-preview-work]').inputValue(), '');
        assert.equal(await restRow.locator('[data-preview-rest]').inputValue(), '60');

        const noSetsRow = page.locator('.plan-ai-preview-item[data-original-name="无组数休息医嘱"]');
        assert.equal(await noSetsRow.getAttribute('data-missing-dose'), 'true');
        assert.equal(await noSetsRow.locator('[data-preview-sets]').inputValue(), '');
        assert.equal(await noSetsRow.locator('[data-preview-reps]').inputValue(), '10');
        assert.equal(await noSetsRow.locator('[data-preview-work]').inputValue(), '');
        assert.equal(await noSetsRow.locator('[data-preview-rest]').inputValue(), '60');

        const condRow = page.locator('.plan-ai-preview-item[data-original-name="疼痛限制医嘱"]');
        assert.equal(await condRow.getAttribute('data-missing-dose'), 'false');
        assert.equal(await condRow.locator('[data-preview-sets]').inputValue(), '3');
        assert.equal(await condRow.locator('[data-preview-reps]').inputValue(), '8');
        assert.equal(await condRow.locator('[data-preview-user-confirm]').count(), 1);
        assert.equal(await condRow.locator('[data-preview-user-confirm]').isChecked(), false);

        const partRow = page.locator('.plan-ai-preview-item[data-original-name="部分计时强度动作"]');
        assert.equal(await partRow.getAttribute('data-missing-dose'), 'true');
        assert.equal(await partRow.locator('[data-preview-sets]').inputValue(), '2');
        assert.equal(await partRow.locator('[data-preview-weight]').inputValue(), '4');
        assert.equal(await partRow.locator('[data-preview-weight-unit]').inputValue(), 'kg');
        assert.equal(await partRow.locator('[data-preview-target-rpe]').inputValue(), '6');

        // Rx fixes these values. Only the missing duration is editable before and after a rejected save.
        assert.equal(await partRow.locator('[data-preview-weight]').isEditable(), false);
        assert.equal(await partRow.locator('[data-preview-weight-unit]').isDisabled(), true);
        assert.equal(await partRow.locator('[data-preview-target-rpe]').isEditable(), false);
        assert.equal(await partRow.locator('[data-preview-work]').isEditable(), true);
        await partRow.locator('[data-preview-rx-dose-note]').filter({ hasText: '只能补填' }).waitFor();
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForSelector('[data-plan-ai-preview-error]:not([hidden])', { timeout: 5000 });
        assert.equal(await page.evaluate(() => (window.data?.getTodayDailyPlans?.() || []).length), 0);
        assert.equal(await partRow.locator('[data-preview-weight]').inputValue(), '4');
        assert.equal(await partRow.locator('[data-preview-weight-unit]').inputValue(), 'kg');
        assert.equal(await partRow.locator('[data-preview-target-rpe]').inputValue(), '6');

        // Fill missing doses & check risk confirmations -> saves and persists
        await page.locator('.plan-ai-preview-item[data-original-name="组休文字医嘱"] [data-preview-reps]').fill('12');
        await page.locator('.plan-ai-preview-item[data-original-name="无组数休息医嘱"] [data-preview-sets]').fill('3');
        await page.locator('.plan-ai-preview-item[data-original-name="部分计时强度动作"] [data-preview-work]').fill('25');
        await page.locator('[data-plan-ai-confirm-all]').check();
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });
        await page.locator('[data-plan-ai-confirm-save]').waitFor({ state: 'hidden', timeout: 15000 });

        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 45000 });
        const savedPart = await page.evaluate(() => window.data.getTodayDailyPlans()[0].items.find((i) => i.name === '部分计时强度动作')?.spec);
        assert.equal(savedPart.mode, 'alt-hold');
        assert.equal(savedPart.work, 25);
        assert.equal(savedPart.weight, 4);
        assert.equal(savedPart.weightUnit, 'kg');
        assert.equal(savedPart.targetRpe, 6);

        // 3. Sol ③: 6+1 user-selected + mustKeep, and 8 mustKeep items
        await page.evaluate(() => {
            window.data.db.dailyPlans = [];
            window.data.db.health.prescriptionActions = [];
            window.data.db.health.rehabWeekly = [{
                id: 'rw-s3',
                weekStart: '2026-06-10',
                actions: [{ id: 'rx-mk-1', prescriptionActionId: 'rx-mk-1', name: '资料测试甲', status: 'continued', confidence: 96, spec: { sets: 2, reps: 7, mode: 'reps' } }]
            }];
            window.data.db.routines = [{
                id: 'rt-six',
                name: '六主项方案',
                actions: Array.from({ length: 6 }, (_, i) => ({
                    id: `rs-${i + 1}`,
                    name: `审查自选_${i + 1}`,
                    phase: 'main',
                    sets: 2,
                    reps: 7,
                    work: 3,
                    repRest: 0,
                    actionRest: 45
                }))
            }];
            window.data.save();
            window.data.renderTodayPage();
        });
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await openPlanStarter(page);
        await page.waitForSelector('#planAiSheet:not(.hidden) [data-plan-ai-start="routine"]', { timeout: 15000 });
        await openPlanStarter(page);
        await page.locator('[data-plan-ai-start="routine"]').click();
        await page.locator('.plan-ai-tpl-card:has-text("六主项方案") button:has-text("复制为本次草稿")').click();
        await page.locator('#planAiDirectPreviewBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });
        assert.equal(await page.locator('.plan-ai-preview-item').count(), 7, '6+1 must all appear in preview');
        assert.equal(await page.locator('.plan-ai-preview-item[data-original-name="资料测试甲"]').count(), 1);
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });
        await page.locator('[data-plan-ai-confirm-save]').waitFor({ state: 'hidden', timeout: 15000 });
        assert.equal(await page.evaluate(() => window.data.getTodayDailyPlans()[0].items.filter((i) => !i.deleted).length), 7);

        // 8 distinct mustKeep via an AI plan containing only one of them
        await page.evaluate(() => {
            window.data.db.dailyPlans = [];
            window.data.db.health.prescriptionActions = [];
            window.data.db.health.rehabWeekly = [{
                id: 'rw-8mk',
                weekStart: '2026-06-10',
                actions: Array.from({ length: 8 }, (_, i) => ({
                    id: `mk8-${i + 1}`,
                    prescriptionActionId: `mk8-${i + 1}`,
                    name: `必留动作_${i + 1}`,
                    status: 'continued',
                    confidence: 95,
                    spec: { sets: 2, reps: 8, mode: 'reps' }
                }))
            }];
            window.data.save();
            window.data.renderTodayPage();
        });
        await page.locator('#today .tide-today-project').getByRole('button', { name: 'AI 安排', exact: true }).click();
        await page.waitForSelector('#planAiSheet:not(.hidden) #planAiSubmitBtn', { timeout: 15000 });
        const clr = page.locator('#planAiDraftBox .plan-ai-draft-clear');
        if (await clr.count()) await clr.click();
        await page.evaluate(() => {
            window.ai.runStream = async () => ({
                text: JSON.stringify({
                    plans: [{
                        date: window.data.logicalDateKey(),
                        type: 'rehab',
                        title: '康复计划',
                        items: [{ name: '必留动作_1', category: 'main', spec: { sets: 2, reps: 8, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
                    }]
                }),
                meta: { provider: 'openai', modelId: 'gpt-plan' }
            });
        });
        await page.locator('#planAiSubmitBtn').click();
        await page.waitForSelector('[data-plan-ai-confirm-save]', { timeout: 15000 });
        assert.equal(await page.locator('.plan-ai-preview-item').count(), 8, 'All 8 mustKeep prescriptions must survive capItems');
        await page.locator('[data-plan-ai-confirm-save]').click();
        await page.waitForFunction(() => (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 10000 });
        await page.locator('[data-plan-ai-confirm-save]').waitFor({ state: 'hidden', timeout: 15000 });
        assert.equal(await page.evaluate(() => window.data.getTodayDailyPlans()[0].items.filter((i) => !i.deleted).length), 8);

        // 4. Gemini ②: note-only edit keeps actionRest: 0 & groupRest: 90, plus workout manual transition hint
        await page.evaluate(() => {
            window.data.db.health.rehabWeekly = [];
            window.data.db.health.prescriptionActions = [];
            window.data.db.dailyPlans = [{
                id: 'plan-g2',
                date: window.data.logicalDateKey(),
                type: 'rehab',
                title: '康复计划',
                source: 'manual',
                items: [
                    { id: 'g2-t1', name: '首项一秒任务', category: 'main', status: 'todo', userConfirmed: true, spec: { sets: 1, reps: 1, work: 1, repRest: 0, actionRest: 0, groupRest: 90, isAlt: false, mode: 'reps' } },
                    { id: 'g2-t2', name: '次项动作', category: 'main', status: 'todo', userConfirmed: true, spec: { sets: 2, reps: 8, work: 2, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }
                ]
            }];
            window.data.save();
            window.data.renderTodayPage();
        });
        await page.locator('#today .tide-today-more').filter({ hasText: /查看全部.*项/ }).click();
        await page.locator('#tideTodayTaskRoom .ttr-option').filter({ hasText: '管理计划' }).click();
        await page.getByRole('dialog', { name: '切换今日计划' }).getByRole('button', { name: '任务管理：编辑与批量', exact: true }).click();
        await page.waitForSelector('#planTaskDrawer [data-plan-task-action="edit"]', { timeout: 10000 });
        await page.locator('#planTaskDrawer [data-plan-task-action="edit"]').first().click();
        await page.waitForSelector('#planEditReason', { timeout: 10000 });
        assert.match(await page.locator('[data-plan-edit-group-rest-note]').innerText(), /90 秒/);
        await page.locator('#planEditReason').fill('仅修改备注');
        await page.locator('[data-save-task-edit]').click();
        await page.waitForFunction(() => !document.getElementById('planEditReason'), null, { timeout: 10000 });

        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'today' && (window.data?.getTodayDailyPlans?.() || []).length === 1, null, { timeout: 45000 });
        const afterNoteEdit = await page.evaluate(() => window.data.getTodayDailyPlans()[0].items[0]);
        assert.equal(afterNoteEdit.aiReasoning, '仅修改备注');
        assert.equal(afterNoteEdit.spec.actionRest, 0);
        assert.equal(afterNoteEdit.spec.groupRest, 90);

        // Execute Task 1 via Workout play -> feedback opens immediately (no 90s auto-countdown), skip shows explicit 90s rest + manual next prompt
        await page.locator('.nav-item[data-v7-page="workout"]').click();
        await page.waitForFunction(() => window.rehabV7?.lifecycle?.activeId === 'workout', null, { timeout: 20000 });
        await stubWorkoutHardware(page);
        await page.locator('#playBtn').click();
        await page.getByTestId('tide-workout-plan-feedback').getByRole('button', { name: '跳过', exact: true }).click({ timeout: 20000 });
        await page.waitForSelector('.plan-cooldown-toast', { timeout: 10000 });
        assert.match(await page.locator('.plan-cooldown-toast-head small').innerText(), /建议项间休息 90 秒 · 反馈后手动开始下一项/);

        assert.deepEqual(errors, []);
        await context.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(resolve));
    }
});
