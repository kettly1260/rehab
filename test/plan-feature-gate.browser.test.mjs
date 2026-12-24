/**
 * Formal browser gate: first-click plan openers must not TypeError when plan-ui is delayed.
 * Evidence under G:/LLM/rehab/.tmp/lazyload-repair/playwright/
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
// worktree: G:/LLM/rehab/.claude/worktrees/lazy-integration → repo root is 3 levels up
const repoRoot = path.resolve(root, '../../..');
const evidenceRoot = path.join(root, '.tmp', 'lazyload-repair', 'playwright', 'plan-feature-gate');

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function freePort() {
    return await new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = typeof address === 'object' && address ? address.port : 0;
            server.close(() => resolve(port));
        });
    });
}

function mimeFor(file) {
    if (file.endsWith('.html')) return 'text/html; charset=utf-8';
    if (file.endsWith('.js') || file.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
    if (file.endsWith('.css')) return 'text/css; charset=utf-8';
    if (file.endsWith('.json') || file.endsWith('.webmanifest')) return 'application/json; charset=utf-8';
    if (file.endsWith('.svg')) return 'image/svg+xml';
    if (file.endsWith('.png')) return 'image/png';
    if (file.endsWith('.woff2')) return 'font/woff2';
    return 'application/octet-stream';
}

async function startServer(options = {}) {
    const planUiDelayMs = options.planUiDelayMs || 0;
    const planUiFail = !!options.planUiFail;
    let planUiHits = 0;
    const server = createServer(async (req, res) => {
        try {
            const rawUrl = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(rawUrl.pathname === '/' ? '/index.html' : rawUrl.pathname);
            if (/plan-ui\.js(?:\?|$)/.test(pathname)) {
                planUiHits += 1;
                if (planUiFail) {
                    res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
                    res.end('not found');
                    return;
                }
                if (planUiDelayMs) await delay(planUiDelayMs);
            }
            const resolved = path.resolve(root, `.${pathname}`);
            if (!resolved.startsWith(root)) {
                res.writeHead(403);
                res.end('Forbidden');
                return;
            }
            const info = await stat(resolved);
            if (!info.isFile()) {
                res.writeHead(404);
                res.end('Not found');
                return;
            }
            res.writeHead(200, {
                'content-type': mimeFor(resolved),
                'cache-control': 'no-store'
            });
            createReadStream(resolved).pipe(res);
        } catch {
            res.writeHead(404);
            res.end('Not found');
        }
    });
    const port = await freePort();
    await new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => resolve(undefined));
    });
    return {
        server,
        url: `http://127.0.0.1:${port}/index.html`,
        get planUiHits() { return planUiHits; }
    };
}

function loadPlaywright() {
    const candidates = [
        path.join(repoRoot, 'node_modules', 'playwright', 'package.json'),
        path.join(root, 'node_modules', 'playwright', 'package.json'),
        path.join(repoRoot, '.claude', 'tools', 'playwright', 'node_modules', 'playwright', 'package.json')
    ];
    for (const pkg of candidates) {
        if (!existsSync(pkg)) continue;
        try {
            const require = createRequire(pkg);
            return require('playwright');
        } catch {
            // try next
        }
    }
    // Fallback: resolve from main repo package root
    try {
        const require = createRequire(path.join(repoRoot, 'package.json'));
        return require('playwright');
    } catch {
        throw new Error('playwright module not found under rehab node_modules');
    }
}

async function withBrowser(fn) {
    const pw = loadPlaywright();
    const chromium = pw.chromium || pw.default?.chromium;
    const { browser } = await launchAuditBrowser(chromium);
    try {
        return await fn(browser, pw);
    } finally {
        await browser.close();
    }
}

async function waitBoot(page) {
    await page.waitForFunction(() => {
        return window.data
            && typeof window.data.openNewPlanSheet === 'function'
            && document.querySelector('#today, .page');
    }, null, { timeout: 30000 });
}

test('A-T1 browser: first click with delayed plan-ui opens one modal without TypeError', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer({ planUiDelayMs: 3000 });
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            const pageErrors = [];
            page.on('pageerror', (err) => pageErrors.push(err.message));
            await page.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await waitBoot(page);

            // Click as soon as the plan entry is visible — do not wait for plan-ui.
            const btn = page.locator('#today.active').getByRole('button', { name: '手动创建计划', exact: true });
            await btn.waitFor({ state: 'visible', timeout: 20000 });
            await btn.click({ timeout: 5000 });

            await page.waitForFunction(() => {
                return !!document.querySelector('dialog#tidePlanCreateDialog[open]');
            }, null, { timeout: 15000 });

            const modals = await page.locator('dialog#tidePlanCreateDialog[open]').count();
            const evidence = {
                pageErrors,
                modals,
                planUiHits: http.planUiHits,
                methodType: await page.evaluate(() => typeof window.data?.openNewPlanSheet),
                gateState: await page.evaluate(() => window.data?.planFeatureGate?.getState?.() || null)
            };
            await writeFile(path.join(evidenceRoot, 'a-t1.json'), JSON.stringify(evidence, null, 2));

            assert.equal(pageErrors.filter((m) => /is not a function|TypeError/i.test(m)).length, 0, String(pageErrors));
            assert.equal(modals, 1, 'expected exactly one open Tide plan dialog');
            assert.equal(await page.getByRole('dialog', { name: '新建训练计划' }).isVisible(), true);
            assert.equal(http.planUiHits, 1, 'first open must load plan-ui once');
            assert.equal(await page.evaluate(() => window.navStack.stack.filter(({ id }) => id === 'tidePlanCreateDialog').length), 1);
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('A-T2 browser: five rapid clicks open only one modal and load plan-ui once', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer({ planUiDelayMs: 1800 });
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            const pageErrors = [];
            page.on('pageerror', (err) => pageErrors.push(err.message));
            await page.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await waitBoot(page);
            // Ensure Today ownership is settled and script loader is live before firing intents.
            await page.waitForFunction(() => {
                return typeof window.loadAppScript === 'function'
                    && typeof window.data?.openNewPlanSheet === 'function'
                    && !!document.querySelector('#today');
            }, null, { timeout: 20000 });
            await page.evaluate(() => {
                if (window.data) window.data._activePageId = 'today';
                document.getElementById('today')?.classList.add('active');
            });
            // Short settle so concurrent first-paint work does not starve plan-ui fetch.
            await delay(400);
            const pre = await page.evaluate(() => ({
                hasLoad: typeof window.loadAppScript === 'function',
                hasStub: !!window.data?.openNewPlanSheet?.__isPlanFeatureGateStub,
                gate: window.data?.planFeatureGate?.getState?.() || null,
                openType: typeof window.data?.openNewPlanSheet,
                planUiOwner: typeof window.dataPlanUi?.openNewPlanSheet
            }));
            // Rapid programmatic intents (native disabled buttons drop force-clicks mid-busy).
            await page.evaluate(() => {
                const planOpenErrors = [];
                window.__planOpenErrors = planOpenErrors;
                window.__planOpenResults = Promise.all(
                    [0, 1, 2, 3, 4].map(async () => {
                        try {
                            return await window.data.openNewPlanSheet();
                        } catch (e) {
                            planOpenErrors.push(String(e?.message || e));
                            return null;
                        }
                    })
                );
            });
            await page.waitForFunction(() => {
                return !!document.querySelector('dialog#tidePlanCreateDialog[open]')
                    || window.data?.planFeatureGate?.getState?.() === 'failed'
                    || window.data?.planFeatureGate?.getState?.() === 'ready';
            }, null, { timeout: 30000 });
            const results = await page.evaluate(async () => {
                const settled = await window.__planOpenResults;
                return {
                    pre: null,
                    gate: window.data?.planFeatureGate?.getState?.() || null,
                    activePageId: window.data?._activePageId || null,
                    navToken: window.ui?._navigationToken ?? null,
                    modal: !!document.querySelector('dialog#tidePlanCreateDialog[open]'),
                    settledCount: Array.isArray(settled) ? settled.length : 0,
                    errors: window.__planOpenErrors || [],
                    hasLoad: typeof window.loadAppScript === 'function',
                    hasStub: !!window.data?.openNewPlanSheet?.__isPlanFeatureGateStub,
                    toastText: document.body.innerText.slice(0, 500)
                };
            });
            results.pre = pre;
            await delay(200);
            const modals = await page.locator('dialog#tidePlanCreateDialog[open]').count();
            const evidence = { pageErrors, modals, planUiHits: http.planUiHits, results };
            await writeFile(path.join(evidenceRoot, 'a-t2.json'), JSON.stringify(evidence, null, 2));
            assert.equal(pageErrors.length, 0, String(pageErrors));
            assert.equal(results.gate, 'ready', `gate=${results.gate} diag=${JSON.stringify(evidence)}`);
            assert.equal(modals, 1, `modals=${modals} diag=${JSON.stringify(evidence)}`);
            assert.equal(http.planUiHits, 1, `plan-ui hits=${http.planUiHits}`);
            assert.equal(results.settledCount, 5);
            assert.deepEqual(results.errors, []);
            assert.equal(await page.getByRole('dialog', { name: '新建训练计划' }).isVisible(), true);
            assert.equal(await page.evaluate(() => window.navStack.stack.filter(({ id }) => id === 'tidePlanCreateDialog').length), 1);
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('A-T3 browser: plan-ui 404 surfaces toast, no TypeError, recovers after unfail', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    // First server fails plan-ui
    let failMode = true;
    let planUiHits = 0;
    const server = createServer(async (req, res) => {
        try {
            const rawUrl = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(rawUrl.pathname === '/' ? '/index.html' : rawUrl.pathname);
            if (/plan-ui\.js(?:\?|$)/.test(pathname)) {
                planUiHits += 1;
                if (failMode) {
                    res.writeHead(404, { 'cache-control': 'no-store' });
                    res.end('missing');
                    return;
                }
            }
            const resolved = path.resolve(root, `.${pathname}`);
            if (!resolved.startsWith(root)) {
                res.writeHead(403);
                res.end('Forbidden');
                return;
            }
            const info = await stat(resolved);
            if (!info.isFile()) {
                res.writeHead(404);
                res.end('Not found');
                return;
            }
            res.writeHead(200, {
                'content-type': mimeFor(resolved),
                'cache-control': 'no-store'
            });
            createReadStream(resolved).pipe(res);
        } catch {
            res.writeHead(404);
            res.end('Not found');
        }
    });
    const port = await freePort();
    await new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(undefined)));
    const url = `http://127.0.0.1:${port}/index.html`;
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            const pageErrors = [];
            page.on('pageerror', (err) => pageErrors.push(err.message));
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await waitBoot(page);
            await page.waitForFunction(() => typeof window.loadAppScript === 'function'
                && window.data?._readyState === 'ready'
                && !!document.querySelector('#today.active'), null, { timeout: 20000 });
            // Capture toast API — body.innerText can miss #appToast when it auto-hides.
            const toastCapture = await page.evaluate(async () => {
                const captured = [];
                const prev = window.toast?.show?.bind(window.toast);
                if (window.toast) {
                    window.toast.show = (msg, type, ...rest) => {
                        captured.push({ msg: String(msg || ''), type: type || '' });
                        return prev ? prev(msg, type, ...rest) : undefined;
                    };
                } else {
                    window.toast = {
                        show(msg, type) { captured.push({ msg: String(msg || ''), type: type || '' }); }
                    };
                }
                await window.data.openNewPlanSheet();
                return captured;
            });
            await delay(800);
            const toastDom = await page.evaluate(() => {
                const el = document.getElementById('appToast');
                return {
                    toast: el?.textContent || '',
                    body: document.body.innerText || ''
                };
            });
            const joined = [
                ...toastCapture.map((t) => t.msg),
                toastDom.toast,
                toastDom.body
            ].join('\n');
            assert.ok(
                /计划功能暂时未加载成功|加载失败/.test(joined),
                `expected user-facing plan load failure copy, got ${JSON.stringify({ toastCapture, toastDom: toastDom.toast })}`
            );
            assert.equal(pageErrors.filter((m) => /openNewPlanSheet is not a function/i.test(m)).length, 0);

            assert.equal(await page.locator('dialog#tidePlanCreateDialog[open]').count(), 0, 'failed import must not open a dialog');
            const failedHits = planUiHits;
            assert.ok(failedHits >= 1, 'actual failed request reached server');
            failMode = false;
            await page.evaluate(async () => {
                await window.data.openNewPlanSheet();
            });
            await page.waitForFunction(() => !!document.querySelector('dialog#tidePlanCreateDialog[open]'), null, { timeout: 15000 });
            const modals = await page.locator('dialog#tidePlanCreateDialog[open]').count();
            await writeFile(path.join(evidenceRoot, 'a-t3.json'), JSON.stringify({
                pageErrors,
                modals,
                toastCapture,
                toastSnippet: joined.slice(0, 400)
            }, null, 2));
            assert.equal(modals, 1);
            assert.equal(planUiHits, failedHits + 1, 'retry actually fetched plan-ui once');
            assert.equal(await page.getByRole('dialog', { name: '新建训练计划' }).isVisible(), true);
            assert.equal(await page.evaluate(() => window.navStack.stack.filter(({ id }) => id === 'tidePlanCreateDialog').length), 1);
            await context.close();
        });
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

const studioModuleRequest = /\/src\/features\/plan-studio\/host\.js(?:\?.*)?$/;
const studioDialog = '#tidePlanStudioHost[open]';
const recentPlans = (page) => page.locator('#today.active').getByRole('button', { name: '近期计划', exact: true });

function gate() {
    let release = () => {};
    const reached = new Promise((resolve) => { release = () => resolve(undefined); });
    return { reached, release };
}

async function withStudioPage(viewport, run, serviceWorkers = 'block') {
    const http = await startServer();
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({ isMobile: true, hasTouch: true, serviceWorkers, viewport });
            const origin = new URL(http.url).origin;
            const external = [];
            await context.route('**/*', (route) => {
                const request = route.request();
                if (new URL(request.url()).origin === origin) return route.fallback();
                if (['fetch', 'xhr'].includes(request.resourceType())) external.push(request.url());
                return route.abort();
            });
            const page = await context.newPage();
            page.setDefaultTimeout(10000);
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            const start = async () => {
                await page.goto(http.url, { waitUntil: 'domcontentloaded' });
                await page.waitForFunction(() => window.data?._readyState === 'ready'
                    && (/** @type {any} */ (window)).rehabV7?.lifecycle.activeId === 'today' && !window.navStack?._suppress);
                await recentPlans(page).waitFor();
            };
            try {
                await run({ page, context, start, errors, external });
                assert.deepEqual(errors, [], 'no uncaught page errors');
                assert.deepEqual(external, [], 'no model or other outbound requests');
            } finally { await context.close(); }
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
}

test('H1-T1 browser: delayed Studio entry opens once from the first tap and joins rapid intents', { timeout: 45000 }, async () => {
    await mkdir(evidenceRoot, { recursive: true });
    await withStudioPage({ width: 390, height: 844 }, async ({ page, context, start, errors }) => {
        const requested = gate();
        const deliver = gate();
        const moduleUrls = [];
        await context.route(studioModuleRequest, async (route) => {
            moduleUrls.push(route.request().url());
            requested.release();
            await deliver.reached;
            await route.continue();
        });
        try {
            await start();
            assert.deepEqual(moduleUrls, [], 'Studio entry module is not part of initial route loading');
            await page.evaluate(() => {
                const probe = /** @type {any} */ (window);
                probe.__studioMounted = 0;
                new MutationObserver((records) => {
                    for (const record of records) {
                        for (const node of record.addedNodes) {
                            if (node instanceof HTMLElement && node.id === 'tidePlanStudioHost') probe.__studioMounted++;
                        }
                    }
                }).observe(document.body, { childList: true });
            });
            await recentPlans(page).tap();
            await requested.reached;
            assert.equal(await page.locator(studioDialog).count(), 0, 'first click must actually wait for the host module');
            assert.equal(await page.evaluate(() => window.data._actionBusy?.openPlanWeeklySheet), true);
            await recentPlans(page).evaluate((trigger) => {
                const probe = /** @type {any} */ (window);
                probe.__studioConcurrent = Promise.all(Array.from({ length: 4 }, () => window.data.openPlanWeeklySheet({ trigger })));
            });
            deliver.release();
            await page.locator(studioDialog).getByRole('tab', { name: '周计划', exact: true }).waitFor();
            await page.waitForFunction(() => !window.data._actionBusy?.openPlanWeeklySheet);
            const [mounts, otherOpens, frames] = await page.evaluate(async () => {
                const probe = /** @type {any} */ (window);
                return [probe.__studioMounted, (await probe.__studioConcurrent).filter(Boolean).length,
                    window.navStack.stack.filter(({ id }) => id === 'tidePlanStudioHost').length];
            });
            assert.equal(mounts, 1);
            assert.equal(otherOpens, 0);
            assert.equal(frames, 1);
            assert.equal(moduleUrls.length, 1);
            assert.equal(new URL(moduleUrls[0]).search, '', 'first load uses the precached canonical URL');
            await writeFile(path.join(evidenceRoot, 'h1-t1-weekly.json'), JSON.stringify({ errors, moduleUrls, mounts, otherOpens, frames }, null, 2));
        } finally { deliver.release(); }
    });
});

test('H1-T2 browser: AI opener first click with delayed plan-ui opens plan modal', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer({ planUiDelayMs: 2800 });
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            const pageErrors = [];
            page.on('pageerror', (err) => pageErrors.push(err.message));
            await page.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await waitBoot(page);
            await page.evaluate(() => {
                if (window.data) window.data._activePageId = 'today';
            });
            const aiBtn = page.locator('button:has-text("AI 生成"), button:has-text("AI 安排"), button:has-text("AI 调整今日计划"), [aria-label="AI"]').first();
            await aiBtn.waitFor({ state: 'visible', timeout: 20000 });
            await aiBtn.click({ timeout: 5000 });
            await page.waitForFunction(() => {
                const sheet = document.getElementById('planAiSheet');
                return (sheet && !sheet.classList.contains('hidden')) || !!document.querySelector('.md-modal[data-rl-modal="1"]');
            }, null, { timeout: 20000 });
            const modals = await page.locator('#planAiSheet:not(.hidden), .md-modal[data-rl-modal="1"]').count();
            const evidence = { pageErrors, modals, planUiHits: http.planUiHits };
            await writeFile(path.join(evidenceRoot, 'h1-t2-ai.json'), JSON.stringify(evidence, null, 2));
            assert.equal(pageErrors.filter((m) => /TypeError|is not a function/i.test(m)).length, 0, String(pageErrors));
            assert.ok(modals >= 1);
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('H1-T3 browser: Studio module 404 shows Chinese toast and a retry opens it in the same document', { timeout: 45000 }, async () => {
    await mkdir(evidenceRoot, { recursive: true });
    await withStudioPage({ width: 820, height: 1180 }, async ({ page, context, start, errors }) => {
        const moduleUrls = [];
        let fail = true;
        await context.route(studioModuleRequest, (route) => {
            moduleUrls.push(route.request().url());
            return fail ? route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }) : route.continue();
        });
        await start();
        await page.evaluate(() => {
            const probe = /** @type {any} */ (window);
            probe.__studioNotices = [];
            probe.__studioBootMarker = true;
            const original = window.toast.show.bind(window.toast);
            window.toast.show = (message, ...rest) => {
                probe.__studioNotices.push(String(message));
                return original(message, ...rest);
            };
        });
        await recentPlans(page).tap();
        await page.waitForFunction(() => (/** @type {any} */ (window)).__studioNotices
            .includes('训练计划工作台暂时无法加载，请稍后重试。') && !window.data._actionBusy?.openPlanWeeklySheet);
        assert.equal(await page.locator(studioDialog).count(), 0);
        assert.equal(moduleUrls.length, 1);
        fail = false;
        await recentPlans(page).tap();
        await page.locator(studioDialog).getByRole('tab', { name: '周计划', exact: true }).waitFor().catch(async (cause) => {
            const notices = await page.evaluate(() => (/** @type {any} */ (window)).__studioNotices);
            throw new Error('same-document Studio retry did not open: ' + JSON.stringify({ moduleUrls, notices }), { cause });
        });
        assert.equal(moduleUrls.length, 2, 'the retry must fetch a real module');
        assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).__studioBootMarker), true);
        assert.equal(await page.locator(studioDialog).count(), 1);
        await writeFile(path.join(evidenceRoot, 'h1-t3-weekly-retry.json'), JSON.stringify({ errors, moduleUrls, recovered: true }, null, 2));
    });
});

test('H1-T4 browser: returning to Today does not revive the pending intent from its previous visit', { timeout: 45000 }, async () => {
    await withStudioPage({ width: 390, height: 844 }, async ({ page, context, start }) => {
        const requested = gate();
        const deliver = gate();
        let moduleHits = 0;
        await context.route(studioModuleRequest, async (route) => {
            moduleHits++;
            requested.release();
            await deliver.reached;
            await route.continue();
        });
        try {
            await start();
            const firstToken = await page.evaluate(() => window.ui._navigationToken);
            await recentPlans(page).tap();
            await requested.reached;
            await page.locator('.nav-item[data-v7-page="records"]').tap();
            await page.waitForFunction(() => (/** @type {any} */ (window)).rehabV7?.lifecycle.activeId === 'records');
            assert.equal(await page.locator(studioDialog).count(), 0);
            await page.locator('.nav-item[data-v7-page="today"]').tap();
            await page.waitForFunction(() => (/** @type {any} */ (window)).rehabV7?.lifecycle.activeId === 'today');
            assert.ok(await page.evaluate((old) => window.ui._navigationToken > old, firstToken));
            deliver.release();
            await page.waitForFunction(() => !window.data._actionBusy?.openPlanWeeklySheet);
            assert.equal(await page.locator(studioDialog).count(), 0);
            assert.equal(await page.evaluate(() => window.navStack.stack.some(({ id }) => id === 'tidePlanStudioHost')), false);
            await recentPlans(page).tap();
            await page.locator(studioDialog).getByRole('tab', { name: '周计划', exact: true }).waitFor();
            assert.equal(moduleHits, 1, 'a fresh intent can use the loaded module');
        } finally { deliver.release(); }
    });
});

test('H1-T5 browser: Studio event delegation accepts only owned buttons and their original plan/task ids', { timeout: 45000 }, async () => {
    await withStudioPage({ width: 820, height: 1180 }, async ({ page, start }) => {
        await start();
        const identity = await page.evaluate(() => {
            const data = window.data;
            const date = data.logicalDateKey();
            const planId = 'plan "甲" & 乙';
            const taskId = "task '丙' < 丁";
            data.db.dailyPlans = [{ id: planId, date, title: '标记 <甲> 的合成计划', items: [{
                id: taskId, name: '侧步 <测试>', category: 'main', status: 'todo',
                spec: { mode: 'hold', sets: 1, reps: 1, work: 12 }
            }] }];
            return { date, planId, taskId };
        });
        await recentPlans(page).tap();
        const dialog = page.locator(studioDialog);
        await dialog.getByRole('tab', { name: '单日训练', exact: true }).tap();
        const productionStart = dialog.getByRole('button', { name: '开始', exact: true });
        await productionStart.waitFor();
        const dateGuardReady = await page.evaluate(() => window.data.planStudioDateGuard === true
            && !window.data.handlePlanTaskTap?.__isPlanFeatureGateStub);
        if (!dateGuardReady) assert.equal(await productionStart.isDisabled(), true, 'production authority must remain fail-closed');
        await dialog.getByRole('button', { name: '返回', exact: true }).tap();
        await dialog.waitFor({ state: 'detached' });

        // Exercise the real component's DOM delegation without unlocking training in the production host.
        await page.evaluate(async () => {
            const entry = new URL('src/features/plan-studio/index.js', document.baseURI).href;
            const { mountPlanStudio } = await import(entry);
            const host = document.createElement('div');
            host.id = 'studio-delegation-fixture';
            Object.assign(host.style, { position: 'fixed', inset: '0', overflowY: 'auto', zIndex: '300' });
            document.body.append(host);
            const probe = /** @type {any} */ (window);
            probe.__studioTaskCalls = [];
            mountPlanStudio(host, {
                data: window.data, policy: probe.planPolicy, view: 'day',
                onAction: (action) => probe.__studioTaskCalls.push(action)
            });
        });
        const fixture = page.locator('#studio-delegation-fixture');
        const launch = fixture.getByRole('button', { name: '开始', exact: true });
        await launch.waitFor();
        assert.equal(await launch.isEnabled(), true);
        assert.equal(await launch.getAttribute('onclick'), null);
        assert.equal(await fixture.getByText('侧步 <测试>', { exact: true }).count(), 1);
        const ids = await launch.evaluate((button) => {
            const task = /** @type {HTMLElement} */ (button.closest('[data-plan-studio-task]'));
            const plan = /** @type {HTMLElement} */ (button.closest('[data-plan-studio-plan]'));
            const ids = { planId: plan.dataset.planStudioPlan, taskId: task.dataset.planStudioTask };
            // Cloning copies DOM metadata, not the component's owned command.
            const copy = /** @type {HTMLButtonElement} */ (button.cloneNode(true));
            copy.textContent = '无归属验证按钮';
            button.after(copy);
            copy.click();
            copy.remove();
            plan.dataset.planStudioPlan = 'different-plan';
            task.dataset.planStudioTask = 'different-task';
            /** @type {HTMLElement} */ (button).dataset.planStudioAction = 'menu';
            return ids;
        });
        assert.deepEqual(ids, { planId: identity.planId, taskId: identity.taskId });
        assert.deepEqual(await page.evaluate(() => (/** @type {any} */ (window)).__studioTaskCalls), []);
        await launch.tap();
        await page.waitForFunction(() => (/** @type {any} */ (window)).__studioTaskCalls.length > 0);
        assert.deepEqual(await page.evaluate(() => (/** @type {any} */ (window)).__studioTaskCalls), [{ kind: 'task', ...identity }]);
    });
});

test('H1-T6 browser: a first Studio open works offline through the real service worker', { timeout: 45000 }, async () => {
    await withStudioPage({ width: 390, height: 844 }, async ({ page, context, start }) => {
        await start();
        await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20000 });
        assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
            .some((entry) => entry.name.includes('/plan-studio/host.js'))), false, 'no module opened before going offline');
        const exact = await page.evaluate(async () => {
            const controller = navigator.serviceWorker.controller;
            if (!controller) throw new Error('service worker controller missing');
            const version = new URL(controller.scriptURL).searchParams.get('v');
            const cache = await caches.open('training-assistant-v' + version);
            return Promise.all([
                'src/features/plan-studio/host.js', 'training-dose-pure.js?v=' + version, 'training-compiler-pure.js'
            ].map(async (asset) => Boolean(await cache.match(new URL(asset, document.baseURI).href))));
        });
        assert.deepEqual(exact, [true, true, true], 'real precache has the current canonical import keys');
        await context.setOffline(true);
        try {
            const pinned = await page.evaluate(async () => {
                const controller = navigator.serviceWorker.controller;
            if (!controller) throw new Error('service worker controller missing');
            const version = new URL(controller.scriptURL).searchParams.get('v');
                const cache = await caches.open('training-assistant-v' + version);
                const canonical = await cache.match(new URL('training-dose-pure.js?v=' + version, document.baseURI).href);
                const response = await fetch(new URL('training-dose-pure.js?v=536', document.baseURI).href);
                return response.ok && canonical != null && await response.text() === await canonical.text();
            });
            assert.equal(pinned, true, 'pinned model import resolves to the current release offline');
            await recentPlans(page).tap();
            const dialog = page.locator(studioDialog);
            await dialog.getByRole('tab', { name: '周计划', exact: true }).waitFor();
            assert.equal(await dialog.getByRole('tab').count(), 5);
        } finally { await context.setOffline(false); }
    }, 'allow');
});
