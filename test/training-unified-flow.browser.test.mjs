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

test('P06 multi-source convergence: Weekly Prescription V04, Routine V04, Today continuous + note rest preservation, and AI safety gate', async () => {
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
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab));

        // Seed weekly rehab prescription (1 complete, 1 partial dose, 1 cautious/watch), 1 routine, and 1 Today plan
        const todayKey = await page.evaluate(() => {
            const now = Date.now();
            const tk = window.data.logicalDateKey();
            window.data.db.health.rehabWeekly = [{
                id: 'wk-p06',
                weekStart: '2026-12-07',
                deleted: false,
                updatedAt: now,
                actions: [
                    { actionId: 'rx-comp', prescriptionActionId: 'rx-comp', name: '处方完整手动', dosage: '1组x1次', status: 'continued', spec: { sets: 1, reps: 1, actionRest: 0, repRest: 0 }, updatedAt: now },
                    { actionId: 'rx-part', prescriptionActionId: 'rx-part', name: '处方缺量动作', dosage: '1组', status: 'new', updatedAt: now },
                    { actionId: 'rx-risk', prescriptionActionId: 'rx-risk', name: '慎用风险动作', dosage: '1组x1次', status: 'watch', painLevel: 5, coachNote: '仅无痛时执行', spec: { sets: 1, reps: 1 }, updatedAt: now }
                ]
            }];
            window.data.db.routines = [{
                id: 'rt-p06',
                name: '个人拉伸方案',
                actions: [{ id: 'rta-1', name: '晚间拉伸A', category: 'stretch', sets: 1, reps: 1, work: 1, repRest: 0, actionRest: 0, groupRest: 0 }],
                deleted: false,
                updatedAt: now
            }];
            window.data.db.dailyPlans = [{
                id: 'plan-p06',
                date: tk,
                type: 'rehab',
                title: '今日康复',
                deleted: false,
                updatedAt: now,
                items: [
                    {
                        id: 't-a',
                        name: '计划手动动作',
                        category: 'main',
                        status: 'todo',
                        spec: { sets: 1, reps: 1, work: 0, repRest: 0, actionRest: 0, groupRest: 90, mode: 'reps' }
                    },
                    {
                        id: 't-b',
                        name: '计划计时动作',
                        category: 'main',
                        status: 'todo',
                        spec: { sets: 1, reps: 1, work: 1, repRest: 0, actionRest: 0, groupRest: 0, mode: 'hold' }
                    }
                ]
            }];
            window.data.save();
            return tk;
        });

        // B1: Records -> Training subview -> Rehab weekly card -> click "导入" -> V04 Import Preview -> verify missing & risk flags -> commit
        await page.locator('.nav-item[onclick*="\'records\'"]').click();
        await page.waitForSelector('[data-health-view="training"]');
        await page.locator('[data-health-view="training"]').first().click();
        await page.waitForSelector('.rehab-week-card button:has-text("导入")');
        await page.locator('.rehab-week-card button:has-text("导入")').click();
        await page.waitForSelector('[data-testid="training-import-preview"]');

        const previewHtml = await page.locator('[data-testid="training-import-preview"]').textContent();
        assert.ok(previewHtml.includes('待补充剂量'), 'partial-dose prescription must be flagged without auto-fill');
        assert.ok(previewHtml.includes('含风险限制'), 'watch/cautious prescription must be flagged');
        await page.locator('[data-imp-commit]').click();
        await page.waitForSelector('#workout.active[data-v7-workout-source="free"]');
        await page.waitForSelector('.tu-item-card');

        // Verify original weekly prescription was NOT mutated/auto-filled and partial item cannot start workout
        await page.locator('#playBtn').click();
        await page.waitForTimeout(300);
        assert.equal(await page.evaluate(() => window.workout?.isPlaying), false, 'incomplete/unacknowledged imported items must block workout start');

        const rxPartUntouched = await page.evaluate(() => {
            const w = window.data.db.health.rehabWeekly[0];
            return { partSpec: w.actions[1].spec || null, count: w.actions.length };
        });
        assert.equal(rxPartUntouched.partSpec, null, 'B: weekly prescription original spec must remain null');

        // Fill partial-dose item via V03 & remove cautious item, then run and verify Journey B finishes
        const partCard = page.locator('.tu-item-card:has-text("处方缺量动作")');
        await partCard.locator('[data-wb-edit]').last().click();
        await page.waitForSelector('[data-testid="training-dose-editor"]');
        assert.equal(await page.locator('[data-dose-field="reps"]').first().inputValue(), '', 'partial missing reps must not be auto-filled');
        await page.locator('[data-dose-field="reps"]').first().fill('1');
        await page.locator('[data-testid="training-editor-save"]').click();
        await page.waitForFunction(() => !document.querySelector('[data-testid="training-task-shell"]'));
        await page.waitForSelector('.tu-item-card');

        await page.locator('.tu-item-card:has-text("慎用风险动作") [data-testid^="training-item-remove-"]').click();
        await page.locator('#playBtn').click();
        await page.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        await page.locator('[data-testid="training-runtime-confirm-step"]').click();
        await page.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        await page.locator('[data-testid="training-runtime-confirm-step"]').click();
        await page.waitForFunction(() => !window.workout?.isPlaying, { timeout: 5000 });

        // Routine import via V04 preview (replace existing draft after accepting confirm)
        await page.evaluate(() => window.data.loadRoutine(0));
        await page.waitForSelector('[data-testid="training-import-preview"]');
        await page.locator('[data-imp-mode="replace"]').click();
        page.once('dialog', (d) => d.accept());
        await page.locator('[data-imp-commit]').click();
        await page.waitForSelector('.tu-item-card:has-text("晚间拉伸A")');

        // Today Plan: Note-only edit preserves 0/90 rest, and Continuous execution marks both tasks done without touching draft-free
        const freeBefore = await page.evaluate(() => JSON.stringify(window.data.db.workoutDrafts.find((d) => d.id === 'draft-free')?.items?.map((i) => i.name)));
        await page.locator('.nav-item[onclick*="\'today\'"]').click();
        await page.waitForSelector('#today.active');
        await page.locator('button:has-text("查看全部")').first().click();
        await page.waitForSelector('#planTaskDrawer');
        await page.locator('[data-menu-action="edit-task"], .plan-task-row button:has-text("编辑"), [data-plan-task-action="edit"]').first().click();
        await page.waitForSelector('#planEditReason');
        await page.locator('#planEditReason').fill('仅修改备注保留休息');
        await page.locator('[data-save-task-edit]').click();
        await page.waitForFunction(() => !document.getElementById('planEditReason'));

        const taskRestCheck = await page.evaluate(() => {
            const p = window.data.db.dailyPlans.find((d) => d.id === 'plan-p06');
            return { repRest: p.items[0].spec.repRest, groupRest: p.items[0].spec.groupRest, reason: p.items[0].aiReasoning };
        });
        assert.equal(taskRestCheck.repRest, 0);
        assert.equal(taskRestCheck.groupRest, 90);
        assert.equal(taskRestCheck.reason, '仅修改备注保留休息');

        // Start continuous execution of Today plan -> complete task A (manual) + task B (1s timer) -> verify writeback & draft-free intact
        await page.locator('[data-plan-start-continuous="plan-p06"]').click();
        await page.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        await page.locator('[data-testid="training-runtime-confirm-step"]').click();
        await page.waitForSelector('[data-testid="training-runtime-rest-end"]', { timeout: 5000 });
        await page.locator('[data-testid="training-runtime-rest-end"]').click();
        await page.waitForFunction(() => !window.workout?.isPlaying, { timeout: 10000 });
        const fbSkip = page.locator('#planFeedbackSheet:not(.hidden) button:has-text("跳过")');
        if (await fbSkip.count()) await fbSkip.first().click();

        const todayAfter = await page.evaluate(() => {
            const p = window.data.db.dailyPlans.find((d) => d.id === 'plan-p06');
            const freeNames = window.data.db.workoutDrafts.find((d) => d.id === 'draft-free')?.items?.map((i) => i.name);
            return {
                statuses: p.items.map((i) => i.status),
                freeNames: JSON.stringify(freeNames),
                dayKeyCheck: p.date
            };
        });
        assert.equal(todayAfter.dayKeyCheck, todayKey);
        assert.deepEqual(todayAfter.statuses, ['done', 'done'], 'Journey C continuous plan run must mark both tasks done');
        assert.equal(todayAfter.freeNames, freeBefore, 'Journey C daily plan must leave draft-free completely untouched');

        // S01-S14 AI Preview safety check: partial dose + userConfirmed:true from AI is never auto-confirmed or auto-filled
        await page.evaluate(async () => {
            if (window.loadAppScript) await window.loadAppScript('plan-ai');
            window.data.previewPlanAiPlans([{
                date: window.data.logicalDateKey(),
                type: 'rehab',
                items: [{
                    name: 'AI缺量动作',
                    dosage: '3组',
                    requiresUserConfirm: true,
                    userConfirmed: true,
                    partialSpec: { sets: 3 },
                    policy: { missingDose: true, riskConfirmRequired: true }
                }]
            }]);
        });
        await page.waitForSelector('[data-plan-ai-confirm-save]');
        await page.locator('[data-plan-ai-confirm-save]').click();
        const aiBlockedStillOpen = await page.locator('[data-plan-ai-confirm-save]').isVisible();
        assert.equal(aiBlockedStillOpen, true, 'AI preview with missingDose / unconfirmed risk must stay blocked from committing');
        await page.locator('.md-modal:not(.hidden) [data-modal-close], .md-modal-overlay:not(.hidden) [data-modal-close]').last().click();

        assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('; ')}`);
        assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('; ')}`);
        await context.close();
    } finally {
        await browser.close();
        http.server.close();
    }
});
