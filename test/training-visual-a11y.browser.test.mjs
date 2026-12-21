// @ts-nocheck
import assert from 'node:assert/strict';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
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
const EVIDENCE_DIR = path.join(root, '.tmp', 'training-refactor', '20261207-221918', 'screenshots');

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

async function checkNoHorizontalOverflow(page, label) {
    const ov = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth);
    assert.ok(ov <= 1, `${label}: horizontal overflow ${ov}px`);
}

test('V01-V13 / K01-K08: multi-viewport layout, Light/Dark themes, reduced-motion, keyboard focus trap & screenshot capture', async () => {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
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

        await page.goto(`${http.base}/index.html#/workout`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab));
        await page.waitForSelector('#workout.active .tw-hub');
        await page.waitForFunction(() => Boolean(window.trainingDosePure) && Boolean(window.trainingRuntime));

        await page.evaluate(() => {
            const now = Date.now();
            const d = window.trainingDosePure;
            window.data.db.actions = [{
                id: 'vis-1',
                name: '视觉检查深蹲',
                category: 'training',
                phase: 'main',
                libOnly: true,
                deleted: false,
                updatedAt: now,
                doseV2: d.createDoseV2({
                    mode: 'manual-reps',
                    sets: [d.createSetSpec({ setId: 'vs1', common: { reps: 1 }, restAfterSetSec: 0 })],
                    restAfterItemSec: 0
                })
            }];
            window.data.save();
        });

        await page.locator('[data-v7-workout-editor-toggle]').click();
        await page.waitForSelector('[data-testid="training-action-picker"]');
        await page.screenshot({ path: path.join(EVIDENCE_DIR, 'picker-390-light.png') });

        // Focus trap Tab / Shift+Tab check inside Task Shell
        const trappedOk = await page.evaluate(() => Boolean(document.querySelector('dialog.tide-action-picker[open]')?.contains(document.activeElement)));
        assert.equal(trappedOk, true, 'focus must start inside Task Shell');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        const stillInside = await page.evaluate(() => Boolean(document.querySelector('dialog.tide-action-picker[open]')?.contains(document.activeElement)));
        assert.equal(stillInside, true, 'Tab/Shift+Tab must keep focus inside Task Shell');

        await page.locator('[data-choice-id] [data-picker-toggle]').first().click();
        await page.locator('[data-testid="training-picker-confirm"]').click();
        await page.waitForSelector('.tw-draft-entry');

        // Multi-viewport zero horizontal overflow check on Workbench + capture light screenshots
        for (const [w, h, tag] of [[390, 844, '390'], [360, 800, '360'], [430, 932, '430'], [768, 1024, '768'], [1280, 800, '1280'], [320, 568, '320']]) {
            await page.setViewportSize({ width: w, height: h });
            await checkNoHorizontalOverflow(page, `workbench-${tag}`);
            if (tag === '390' || tag === '360' || tag === '1280') {
                await page.screenshot({ path: path.join(EVIDENCE_DIR, `workbench-${tag}-light.png`) });
            }
        }
        await page.setViewportSize({ width: 390, height: 844 });

        // Open Dose Editor (Light + Dark)
        await page.locator('.tw-draft-entry').first().locator('[data-wb-edit]').last().click();
        await page.waitForSelector('[data-testid="training-dose-editor"]');
        await checkNoHorizontalOverflow(page, 'editor-390-light');
        await page.screenshot({ path: path.join(EVIDENCE_DIR, 'editor-390-light.png') });

        await page.evaluate(() => window.theme?.setMode?.('dark'));
        await page.waitForTimeout(450);
        await page.waitForFunction(() => !document.getAnimations({ subtree: true }).some((a) => String(a.effect?.pseudoElement || '').startsWith('::view-transition')));
        await page.screenshot({ path: path.join(EVIDENCE_DIR, 'editor-390-dark.png') });

        // Close Editor -> Dark Workbench screenshot -> Switch back to Light -> Reduced Motion -> Start Runtime screenshot
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('[data-testid="training-task-shell"]'));
        await page.screenshot({ path: path.join(EVIDENCE_DIR, 'workbench-390-dark.png') });

        await page.evaluate(() => window.theme?.setMode?.('light'));
        await page.waitForTimeout(450);
        await page.waitForFunction(() => !document.getAnimations({ subtree: true }).some((a) => String(a.effect?.pseudoElement || '').startsWith('::view-transition')));
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.locator('#playBtn').click();
        await page.waitForSelector('[data-testid="training-runtime-confirm-step"]', { timeout: 10000 });
        await checkNoHorizontalOverflow(page, 'runtime-390-light');
        await page.screenshot({ path: path.join(EVIDENCE_DIR, 'runtime-390-light.png') });
        await page.locator('[data-testid="training-runtime-confirm-step"]').click();
        await page.waitForFunction(() => !window.workout?.isPlaying, { timeout: 5000 });

        assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('; ')}`);
        assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('; ')}`);
        await context.close();
    } finally {
        await browser.close();
        http.server.close();
    }
});
