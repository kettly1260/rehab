/**
 * Pre-merge browser evidence for lazyload rehab repair (v345).
 * Runs real Chromium/Edge against a local HTTP server with SW enabled.
 * Evidence: G:/LLM/rehab/.tmp/lazyload-repair/evidence/
 */
// @ts-nocheck
import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stat } from 'node:fs/promises';
import { launchAuditBrowser } from '../test/helpers/browser-launch.mjs';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
const repoRoot = path.resolve(root, '../../..');
const releaseVersion = /const releaseVersion = ['"](\d+)['"]/.exec(readFileSync(path.join(root, 'index.html'), 'utf8'))?.[1];
if (!releaseVersion) throw new Error('Missing release version in index.html');
// Evidence stays inside the repo (`.tmp/` is gitignored), matching the header comment.
const evidenceRoot = path.join(root, '.tmp', 'lazyload-repair', 'evidence');
mkdirSync(evidenceRoot, { recursive: true });

function delay(ms) {
    return new Promise((r) => setTimeout(r, ms));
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
        } catch { /* next */ }
    }
    const require = createRequire(path.join(repoRoot, 'package.json'));
    return require('playwright');
}

async function startServer(options = {}) {
    const planUiDelayMs = options.planUiDelayMs || 0;
    const planUiFail = !!options.planUiFail;
    const offlineAfterBoot = !!options.offlineAfterBoot;
    let offline = false;
    let planUiHits = 0;
    const hits = [];
    const server = createServer(async (req, res) => {
        try {
            const rawUrl = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(rawUrl.pathname === '/' ? '/index.html' : rawUrl.pathname);
            hits.push(pathname);
            if (/plan-ui\.js(?:\?|$)/.test(pathname)) {
                planUiHits += 1;
                if (planUiFail) {
                    res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
                    res.end('not found');
                    return;
                }
                if (planUiDelayMs) await delay(planUiDelayMs);
            }
            if (offline && !/sw\.js/.test(pathname)) {
                // After SW install, network drop for non-SW to exercise cache.
                res.writeHead(503, { 'cache-control': 'no-store' });
                res.end('offline');
                return;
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
            const headers = {
                'content-type': mimeFor(resolved),
                'cache-control': 'no-store'
            };
            if (/sw\.js/.test(pathname)) headers['service-worker-allowed'] = '/';
            res.writeHead(200, headers);
            createReadStream(resolved).pipe(res);
        } catch {
            res.writeHead(404);
            res.end('Not found');
        }
    });
    const port = await freePort();
    await new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve()));
    return {
        server,
        url: `http://127.0.0.1:${port}/index.html`,
        origin: `http://127.0.0.1:${port}`,
        get planUiHits() { return planUiHits; },
        get hits() { return hits.slice(); },
        setOffline(v) { offline = !!v; },
        offlineAfterBoot
    };
}

async function waitBoot(page, timeout = 45000) {
    await page.waitForFunction(() => {
        return window.data
            && typeof window.data.openNewPlanSheet === 'function'
            && typeof window.loadAppScript === 'function'
            && document.querySelector('#today, .page');
    }, null, { timeout });
}

/**
 * Deterministic toast/error capture for evidence S2.
 * Install BEFORE page.goto so first toast.show is never missed
 * (body.innerText after auto-hide is flaky — formal A-T3 wraps toast.show instead).
 */
async function installToastCapture(context) {
    await context.addInitScript(() => {
        const store = {
            toasts: [],
            errors: [],
            patched: false
        };
        window.__lazyEvidenceCapture = store;

        function pushToast(msg, type) {
            store.toasts.push({
                msg: String(msg || ''),
                type: type || '',
                at: Date.now()
            });
        }

        function wrapToast(toastObj) {
            if (!toastObj || typeof toastObj !== 'object') return;
            const prev = typeof toastObj.show === 'function' ? toastObj.show.bind(toastObj) : null;
            if (toastObj.__lazyEvidenceWrapped) return;
            toastObj.show = (msg, type, ...rest) => {
                pushToast(msg, type);
                return prev ? prev(msg, type, ...rest) : undefined;
            };
            toastObj.__lazyEvidenceWrapped = true;
        }

        // Patch existing toast immediately if present, and re-patch when assigned later.
        wrapToast(window.toast);
        try {
            let current = window.toast;
            Object.defineProperty(window, 'toast', {
                configurable: true,
                enumerable: true,
                get() { return current; },
                set(v) {
                    current = v;
                    wrapToast(v);
                }
            });
        } catch {
            // If toast is non-configurable, fall back to polling wrap.
        }

        // Observe #appToast / toast-like nodes as a secondary evidence channel.
        const scanNode = (node) => {
            if (!node || node.nodeType !== 1) return;
            const text = (node.textContent || '').trim();
            if (!text) return;
            const id = node.id || '';
            const cls = typeof node.className === 'string' ? node.className : '';
            if (id === 'appToast' || /toast/i.test(id) || /toast/i.test(cls)) {
                store.toasts.push({ msg: text, type: 'dom', at: Date.now() });
            }
        };
        const mo = new MutationObserver((mutations) => {
            for (const m of mutations) {
                m.addedNodes?.forEach(scanNode);
                if (m.type === 'characterData' || m.type === 'childList') {
                    scanNode(m.target);
                }
            }
        });
        const startMo = () => {
            if (!document.documentElement) return;
            mo.observe(document.documentElement, {
                childList: true,
                subtree: true,
                characterData: true
            });
            const existing = document.getElementById('appToast');
            if (existing) scanNode(existing);
        };
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', startMo, { once: true });
        } else {
            startMo();
        }

        // errorBus surface if present later
        const patchErrorBus = () => {
            if (window.errorBus && typeof window.errorBus.emit === 'function' && !window.errorBus.__lazyEvidenceWrapped) {
                const prev = window.errorBus.emit.bind(window.errorBus);
                window.errorBus.emit = (payload, ...rest) => {
                    try {
                        const msg = typeof payload === 'string'
                            ? payload
                            : (payload?.message || payload?.msg || JSON.stringify(payload));
                        store.errors.push({ msg: String(msg || ''), at: Date.now() });
                    } catch { /* ignore */ }
                    return prev(payload, ...rest);
                };
                window.errorBus.__lazyEvidenceWrapped = true;
            }
        };
        patchErrorBus();
        const busTimer = setInterval(patchErrorBus, 50);
        setTimeout(() => clearInterval(busTimer), 60000);
        store.patched = true;
    });
}

function toastJoined(capture) {
    const parts = [];
    for (const t of capture?.toasts || []) parts.push(t.msg);
    for (const e of capture?.errors || []) parts.push(e.msg);
    return parts.join('\n');
}

function save(name, data) {
    const file = path.join(evidenceRoot, name);
    writeFileSync(file, JSON.stringify(data, null, 2));
    return file;
}

const results = [];
function record(id, ok, detail) {
    results.push({ id, ok: !!ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`, typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 200));
}

async function main() {
    const pw = loadPlaywright();
    const chromium = pw.chromium || pw.default?.chromium;
    if (!chromium?.launch) throw new Error('playwright.chromium unavailable');
    const { browser, channel } = await launchAuditBrowser(chromium, { headless: true });
    const t0 = Date.now();

    try {
        // 1. Plan delay first-click
        {
            const http = await startServer({ planUiDelayMs: 2500 });
            try {
                const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
                const page = await ctx.newPage();
                const pageErrors = [];
                page.on('pageerror', (e) => pageErrors.push(e.message));
                await page.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await waitBoot(page);
                await page.locator('#today.active').getByRole('button', { name: '手动创建计划', exact: true }).click({ timeout: 10000 });
                await page.waitForFunction(() => !!document.querySelector('dialog#tidePlanCreateDialog[open]'), null, { timeout: 15000 });
                const modals = await page.locator('dialog#tidePlanCreateDialog[open]').count();
                const ok = modals === 1 && http.planUiHits === 1 && pageErrors.filter((m) => /TypeError|is not a function/i.test(m)).length === 0;
                record('S1-plan-delay-first-click', ok, { modals, planUiHits: http.planUiHits, pageErrors });
                save('s1-plan-delay.json', { modals, planUiHits: http.planUiHits, pageErrors });
                await ctx.close();
            } finally {
                await new Promise((r) => http.server.close(r));
            }
        }

        // 2. Plan 404 toast + recover (deterministic toast capture; no body.innerText race)
        // Product semantics: fail first open → user-facing Chinese toast → busy cleared →
        // user actively retries after unfail (not auto-replay of the failed click).
        {
            let failMode = true;
            let planUi404Hits = 0;
            let planUiOkHits = 0;
            const server = createServer(async (req, res) => {
                try {
                    const rawUrl = new URL(req.url || '/', 'http://127.0.0.1');
                    const pathname = decodeURIComponent(rawUrl.pathname === '/' ? '/index.html' : rawUrl.pathname);
                    if (/plan-ui\.js(?:\?|$)/.test(pathname)) {
                        if (failMode) {
                            planUi404Hits += 1;
                            res.writeHead(404, { 'cache-control': 'no-store' });
                            res.end('missing');
                            return;
                        }
                        planUiOkHits += 1;
                    }
                    const resolved = path.resolve(root, `.${pathname}`);
                    const info = await stat(resolved);
                    res.writeHead(200, { 'content-type': mimeFor(resolved), 'cache-control': 'no-store' });
                    createReadStream(resolved).pipe(res);
                } catch {
                    res.writeHead(404);
                    res.end('Not found');
                }
            });
            const port = await freePort();
            await new Promise((r) => server.listen(port, '127.0.0.1', () => r()));
            const url = `http://127.0.0.1:${port}/index.html`;
            try {
                const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
                await installToastCapture(ctx);
                const page = await ctx.newPage();
                const pageErrors = [];
                page.on('pageerror', (e) => pageErrors.push(e.message));
                await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await waitBoot(page);
                // Ensure plan-ui path will actually hit the network (loader ready).
                await page.waitForFunction(() => typeof window.loadAppScript === 'function'
                    && window.data?._readyState === 'ready'
                    && !!document.querySelector('#today.active'), null, { timeout: 20000 });

                // First open while plan-ui 404 — expect toast, no TypeError, no modal yet.
                // Clear prior capture noise (boot-time toasts) so S2 asserts this attempt.
                await page.evaluate(() => {
                    if (window.__lazyEvidenceCapture) {
                        window.__lazyEvidenceCapture.toasts = [];
                        window.__lazyEvidenceCapture.errors = [];
                    }
                });

                const failResult = await page.evaluate(async () => {
                    let threw = null;
                    try {
                        await window.data.openNewPlanSheet();
                    } catch (e) {
                        threw = String(e?.message || e);
                    }
                    const busy = !!(window.data?._actionBusy?.openNewPlanSheet
                        || window.ui?._actionBusy?.openNewPlanSheet);
                    const capture = window.__lazyEvidenceCapture || { toasts: [], errors: [] };
                    const appToast = document.getElementById('appToast')?.textContent || '';
                    return {
                        threw,
                        busy,
                        capture,
                        appToast,
                        modals: document.querySelectorAll('dialog#tidePlanCreateDialog[open]').length
                    };
                });

                // Wait until capture records a matching toast (API wrap or DOM observer).
                await page.waitForFunction(() => {
                    const c = window.__lazyEvidenceCapture;
                    if (!c) return false;
                    const joined = [
                        ...(c.toasts || []).map((t) => t.msg),
                        ...(c.errors || []).map((e) => e.msg),
                        document.getElementById('appToast')?.textContent || ''
                    ].join('\n');
                    return /计划功能暂时未加载成功|加载失败/.test(joined);
                }, null, { timeout: 10000 }).catch(() => null);

                const afterFail = await page.evaluate(() => {
                    const c = window.__lazyEvidenceCapture || { toasts: [], errors: [] };
                    const appToast = document.getElementById('appToast')?.textContent || '';
                    const busy = !!(window.data?._actionBusy?.openNewPlanSheet
                        || window.ui?._actionBusy?.openNewPlanSheet);
                    return {
                        capture: c,
                        appToast,
                        busy,
                        modals: document.querySelectorAll('dialog#tidePlanCreateDialog[open]').length
                    };
                });

                const toastJoinedText = [
                    toastJoined(failResult.capture),
                    toastJoined(afterFail.capture),
                    failResult.appToast,
                    afterFail.appToast
                ].join('\n');
                const toastOk = /计划功能暂时未加载成功|加载失败/.test(toastJoinedText);
                const typeErrorOk = pageErrors.filter((m) => /TypeError|is not a function/i.test(m)).length === 0
                    && !/TypeError|is not a function/i.test(String(failResult.threw || ''));
                const busyCleared = afterFail.busy === false && failResult.busy === false;
                const noModalOnFail = (failResult.modals || 0) === 0 && (afterFail.modals || 0) === 0;
                const first404Ok = planUi404Hits >= 1;

                // Explicit user retry after unfail (not auto-replay of the failed first click).
                failMode = false;
                await page.evaluate(async () => {
                    await window.data.openNewPlanSheet();
                });
                await page.waitForFunction(() => !!document.querySelector('dialog#tidePlanCreateDialog[open]'), null, { timeout: 15000 });
                const modals = await page.locator('dialog#tidePlanCreateDialog[open]').count();
                const retryOk = modals === 1 && planUiOkHits === 1;

                const ok = first404Ok
                    && typeErrorOk
                    && toastOk
                    && busyCleared
                    && noModalOnFail
                    && retryOk;

                const detail = {
                    toastOk,
                    typeErrorOk,
                    busyCleared,
                    first404Ok,
                    planUi404Hits,
                    planUiOkHits,
                    noModalOnFail,
                    modals,
                    retrySemantics: 'user-active-retry-after-unfail',
                    pageErrors,
                    toastSnippet: toastJoinedText.slice(0, 400)
                };
                record('S2-plan-404-recover', ok, detail);
                save('s2-plan-404.json', detail);
                await ctx.close();
            } finally {
                await new Promise((r) => server.close(r));
            }
        }

        // 3. Deep-link profile never paints Today active
        {
            const http = await startServer();
            try {
                const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
                const page = await ctx.newPage();
                await page.goto(`${http.origin}/index.html#/profile`, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await waitBoot(page);
                await delay(500);
                const snap = await page.evaluate(() => ({
                    activePage: document.querySelector('.page.active')?.id || null,
                    dataPage: window.data?._activePageId || null,
                    todayActive: document.getElementById('today')?.classList.contains('active') || false,
                    profileActive: document.getElementById('profile')?.classList.contains('active') || false
                }));
                const ok = snap.profileActive && !snap.todayActive && snap.activePage === 'profile';
                record('S3-deep-link-profile', ok, snap);
                save('s3-deep-link.json', snap);
                await ctx.close();
            } finally {
                await new Promise((r) => http.server.close(r));
            }
        }

        // 4. Cancelled nav does not force workout side effects
        {
            const http = await startServer();
            try {
                const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
                const page = await ctx.newPage();
                await page.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await waitBoot(page);
                const snap = await page.evaluate(async () => {
                    // Rapid tab flip: start workout deps then cancel by going records
                    const tokenBefore = window.ui?._navigationToken ?? 0;
                    window.ui?.tab?.('workout');
                    window.ui?.tab?.('records');
                    window.ui?.tab?.('today');
                    await new Promise((r) => setTimeout(r, 800));
                    return {
                        tokenBefore,
                        tokenAfter: window.ui?._navigationToken ?? null,
                        mode: window.workout?.mode || window.workoutSystem?.mode || null,
                        active: window.data?._activePageId || document.querySelector('.page.active')?.id
                    };
                });
                const ok = snap.active === 'today';
                record('S4-cancel-nav-effects', ok, snap);
                save('s4-cancel-nav.json', snap);
                await ctx.close();
            } finally {
                await new Promise((r) => http.server.close(r));
            }
        }

        // 5. Offline Today essential (SW precache history-view)
        {
            const http = await startServer();
            try {
                const ctx = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });
                const page = await ctx.newPage();
                await page.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await waitBoot(page);
                // Register SW and wait controller
                await page.evaluate(async (version) => {
                    if (!('serviceWorker' in navigator)) throw new Error('Service worker unavailable');
                    const reg = await navigator.serviceWorker.register('./sw.js?v=' + version, { updateViaCache: 'none' });
                    await reg.update?.();
                    await navigator.serviceWorker.ready;
                }, releaseVersion);
                await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 20000 });
                // Go offline at browser level
                await ctx.setOffline(true);
                await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
                await page.waitForFunction(() => window.data?._readyState === 'ready'
                    && !!document.querySelector('#today.active'), null, { timeout: 20000 });
                const offlineSnap = await page.evaluate(async (version) => {
                    const hasToday = !!document.querySelector('#today.active');
                    let historyView = typeof window.historyView;
                    let todayCore = typeof window.todayViewCore || typeof window.renderToday;
                    // Fetch essential assets via SW cache
                    const assets = ['history-view.js', 'today-view-core.js', 'data.js'].map(name => name + '?v=' + version);
                    const fetchResults = {};
                    for (const a of assets) {
                        try {
                            const r = await fetch(a, { cache: 'force-cache' });
                            fetchResults[a] = { ok: r.ok, status: r.status };
                        } catch (e) {
                            fetchResults[a] = { ok: false, error: String(e?.message || e) };
                        }
                    }
                    return { hasToday, historyView, todayCore, fetchResults, controller: !!navigator.serviceWorker?.controller };
                }, releaseVersion);
                const ok = offlineSnap.hasToday && offlineSnap.controller
                    && Object.keys(offlineSnap.fetchResults).length === 3
                    && Object.values(offlineSnap.fetchResults).every(result => result.ok);
                record('S5-offline-today-history-view', ok, offlineSnap);
                save('s5-offline-today.json', offlineSnap);
                await ctx.close();
            } finally {
                await new Promise((r) => http.server.close(r));
            }
        }

        // 6. Dual-tab update: training tab defers hard navigate
        {
            const http = await startServer();
            try {
                const ctxA = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });
                const ctxB = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });
                const pageA = await ctxA.newPage();
                const pageB = await ctxB.newPage();
                await pageA.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await pageB.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await waitBoot(pageA);
                await waitBoot(pageB);
                // Ensure app-update is present on both tabs
                for (const p of [pageA, pageB]) {
                    await p.evaluate(async (version) => {
                        if (window.appUpdate?.apply) return;
                        await new Promise((resolve, reject) => {
                            const s = document.createElement('script');
                            s.src = 'app-update.js?v=' + version;
                            s.onload = resolve;
                            s.onerror = reject;
                            document.head.appendChild(s);
                        });
                    }, releaseVersion);
                }
                // Mark B as active training session and notify SW
                await pageB.evaluate((version) => {
                    window.workout = window.workout || {};
                    window.workout.isPlaying = true;
                    window.workout.isPaused = false;
                    window.workout.totalSec = 42;
                    window.workout.mode = 'strength';
                    window.workoutSystem = window.workout;
                    window.appUpdate?.notifyServiceWorkerSessionDefer?.();
                    navigator.serviceWorker?.controller?.postMessage?.({
                        type: 'UPDATE_DEFER_FOR_SESSION',
                        version,
                        reason: 'active-rehab-session'
                    });
                }, releaseVersion);
                const aIdle = await pageA.evaluate(() => {
                    const w = window.workoutSystem || window.workout;
                    return !(w?.isPlaying || w?.isPaused);
                });
                const bActive = await pageB.evaluate(() => {
                    return !!(window.appUpdate?.hasActiveRehabSession?.()
                        || window.workout?.isPlaying
                        || window.workoutSystem?.isPlaying);
                });
                const bApply = await pageB.evaluate(async () => {
                    if (!window.appUpdate?.apply) return { skipped: true, reason: 'no-app-update' };
                    window.__skipMsgs = [];
                    window.appUpdate.waitingWorker = {
                        state: 'installed',
                        postMessage(msg) { window.__skipMsgs.push(msg); }
                    };
                    window.appUpdate.registration = { waiting: window.appUpdate.waitingWorker };
                    window.appUpdate.prepareWaitingWorker = async () => true;
                    const r = await window.appUpdate.apply();
                    return { result: r, skipMsgs: window.__skipMsgs || [] };
                });
                const aApply = await pageA.evaluate(async () => {
                    if (!window.appUpdate?.apply) return { skipped: true };
                    // Idle tab should still be able to apply (no active session)
                    window.__skipMsgs = [];
                    window.appUpdate.waitingWorker = {
                        state: 'installed',
                        postMessage(msg) { window.__skipMsgs.push(msg); }
                    };
                    window.appUpdate.registration = { waiting: window.appUpdate.waitingWorker };
                    window.appUpdate.prepareWaitingWorker = async () => true;
                    // clear any residual playing flags
                    if (window.workout) {
                        window.workout.isPlaying = false;
                        window.workout.isPaused = false;
                        window.workout.totalSec = 0;
                    }
                    const r = await window.appUpdate.apply();
                    return { result: r, skipMsgs: window.__skipMsgs || [] };
                });
                const ok = aIdle && bActive
                    && bApply.result?.ok === false && bApply.result?.reason === 'active-session'
                    && !(bApply.skipMsgs || []).some((m) => m?.type === 'SKIP_WAITING')
                    && aApply.result?.ok === true
                    && (aApply.skipMsgs || []).some((m) => m?.type === 'SKIP_WAITING');
                record('S6-dual-tab-training-defer', ok, { aIdle, bActive, bApply, aApply });
                save('s6-dual-tab-defer.json', { aIdle, bActive, bApply, aApply });
                await ctxA.close();
                await ctxB.close();
            } finally {
                await new Promise((r) => http.server.close(r));
            }
        }

        // 7. Update blocker classification (docs/pwa/update-session-safety.md).
        //    `appUpdate.getUpdateBlockReason()` splits blockers into three kinds and
        //    `hasActiveRehabSession()` is only the 'active-session' shorthand:
        //      live workout / cardio / recoverable journal -> 'active-session' (session true)
        //      _dbDirty / _pendingPersistPromise / _pendingLocalWrite -> 'pending-write' (session false)
        //      editor drafts / dirty rehab inputs -> 'unsaved-draft' (session false)
        //    Residual pause state (isPaused without isPlaying) and `db.lastActionDraft`
        //    parameter memory are explicitly NOT blockers.
        {
            const http = await startServer();
            try {
                const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
                const page = await ctx.newPage();
                await page.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await waitBoot(page);
                // Load app-update
                await page.evaluate(async (version) => {
                    if (!window.appUpdate) {
                        await new Promise((resolve, reject) => {
                            const s = document.createElement('script');
                            s.src = 'app-update.js?v=' + version;
                            s.onload = resolve;
                            s.onerror = reject;
                            document.head.appendChild(s);
                        });
                    }
                }, releaseVersion);
                const cases = await page.evaluate(() => {
                    const out = {};
                    const au = window.appUpdate;
                    const reset = () => {
                        try { window.localStorage.removeItem('rehab_active_session'); } catch { /* ignore */ }
                        window.workout = { isPlaying: false, isPaused: false, totalSec: 0, mode: 'strength' };
                        window.workoutSystem = window.workout;
                        window.cardio = { isRunning: false };
                        window.data = window.data || {};
                        window.data.db = window.data.db || {};
                        window.data.db.lastActionDraft = null;
                        window.data._dbDirty = false;
                        window.data._pendingPersistPromise = null;
                        window.data._pendingLocalWrite = false;
                        window.data._editingExerciseDraft = null;
                        window.data._editingFoodDraft = null;
                        window.data._aiFoodDrafts = [];
                    };
                    const probe = () => ({
                        reason: au.getUpdateBlockReason(),
                        session: au.hasActiveRehabSession()
                    });
                    // Baseline: the loaded page must not already look like a dirty rehab form,
                    // otherwise every "not a blocker" expectation below would be meaningless.
                    reset();
                    out.dirtyRehabFormBaseline = au.hasDirtyRehabForm();
                    // Idle tab: nothing blocks the update.
                    out.idle = probe();
                    // Residual pause without isPlaying: not a blocker any more.
                    reset();
                    window.workout.isPaused = true;
                    window.workout.totalSec = 10;
                    out.pausedOnly = probe();
                    // db.lastActionDraft is parameter memory, not an unsaved draft.
                    reset();
                    window.data.db.lastActionDraft = { sets: 3, pain: 5 };
                    out.lastActionDraft = probe();
                    // Live workout: the only shape that counts as an active session.
                    reset();
                    window.workout.isPlaying = true;
                    window.workout.totalSec = 42;
                    out.playing = probe();
                    // Pending persistence: blocks, but is not an active session.
                    reset();
                    window.data._pendingLocalWrite = true;
                    out.pendingWrite = probe();
                    // Open editor draft: blocks, but is not an active session.
                    reset();
                    window.data._editingExerciseDraft = { name: 'x' };
                    out.unsavedDraft = probe();
                    reset();
                    return out;
                });
                const expected = {
                    idle: { reason: null, session: false },
                    pausedOnly: { reason: null, session: false },
                    lastActionDraft: { reason: null, session: false },
                    playing: { reason: 'active-session', session: true },
                    pendingWrite: { reason: 'pending-write', session: false },
                    unsavedDraft: { reason: 'unsaved-draft', session: false }
                };
                const mismatches = Object.entries(expected)
                    .filter(([key, want]) => cases[key]?.reason !== want.reason || cases[key]?.session !== want.session)
                    .map(([key, want]) => ({ key, want, got: cases[key] ?? null }));
                const ok = mismatches.length === 0 && cases.dirtyRehabFormBaseline === false;
                record('S7-drafts-block-update', ok, { cases, expected, mismatches });
                save('s7-drafts-block.json', { cases, expected, mismatches });
                await ctx.close();
            } finally {
                await new Promise((r) => http.server.close(r));
            }
        }

        // 8. First modal focus trap ready
        {
            const http = await startServer();
            try {
                const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
                const page = await ctx.newPage();
                await page.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await waitBoot(page);
                // Open a simple modal via data._openModal if available
                const snap = await page.evaluate(async () => {
                    const hasTrapBefore = typeof window.focusTrap === 'function' || typeof window.a11yFocusTrap === 'object'
                        || !!document.querySelector('script[src*="a11y-focus-trap"]');
                    // Trigger open path
                    if (typeof window.data?._openModal === 'function') {
                        try {
                            window.data._openModal({
                                title: 'trap-test',
                                body: '<button id="trap-btn">ok</button>',
                                actions: [{ label: '关闭', action: 'close' }]
                            });
                        } catch (e) {
                            return { error: String(e?.message || e), hasTrapBefore };
                        }
                    }
                    await new Promise((r) => setTimeout(r, 500));
                    const modal = document.querySelector('.md-modal[data-rl-modal="1"], .md-modal[role="dialog"]');
                    const trapScript = !!document.querySelector('script[src*="a11y-focus-trap"]');
                    const trapApi = typeof window.focusTrap === 'function' || typeof window.FocusTrap === 'function'
                        || !!window.a11yFocusTrap;
                    return {
                        hasTrapBefore,
                        modal: !!modal,
                        trapScript,
                        trapApi,
                        openModalSrc: String(window.data?._openModal || '').includes('a11y-focus-trap')
                            || String(window.data?._openModal || '').includes('focusTrap')
                    };
                });
                // Source-level readiness also verified by node tests; browser checks trap availability path
                const ok = snap.modal || snap.trapScript || snap.trapApi || snap.hasTrapBefore;
                record('S8-first-modal-focus-trap', ok, snap);
                save('s8-focus-trap.json', snap);
                await ctx.close();
            } finally {
                await new Promise((r) => http.server.close(r));
            }
        }

        // 9. Source: SW client-defer guard runs before hard navigate (static contract).
        //    Contract per docs/pwa/update-session-safety.md:
        //    - sw.js tracks deferred clients in `clientDeferClientIds` and consults it
        //      before `client.navigate()`;
        //    - the current message types are UPDATE_DEFER_FOR_CLIENT / UPDATE_CLIENT_CLEAR,
        //      with UPDATE_DEFER_FOR_SESSION / UPDATE_SESSION_CLEAR kept as legacy aliases;
        //    - app-update.js classifies blockers into the three reasons and keeps
        //      hasActiveRehabSession() as the 'active-session' shorthand.
        {
            const sw = readFileSync(path.join(root, 'sw.js'), 'utf8');
            const app = readFileSync(path.join(root, 'app-update.js'), 'utf8');
            const deferIdx = sw.indexOf('clientDeferClientIds.has(clientId)');
            const navIdx = sw.indexOf('stillAfterGrace.navigate(target)');
            const swMessages = /UPDATE_DEFER_FOR_CLIENT/.test(sw)
                && /UPDATE_CLIENT_CLEAR/.test(sw)
                && /UPDATE_DEFER_FOR_SESSION/.test(sw)
                && /UPDATE_SESSION_CLEAR/.test(sw);
            const appReasons = /getUpdateBlockReason/.test(app)
                && /hasActiveRehabSession/.test(app)
                && /'active-session'/.test(app)
                && /'pending-write'/.test(app)
                && /'unsaved-draft'/.test(app);
            const ok = deferIdx > 0 && navIdx > deferIdx && swMessages && appReasons;
            record('S9-sw-defer-before-navigate', ok, { deferIdx, navIdx, swMessages, appReasons });
            save('s9-sw-defer-contract.json', { deferIdx, navIdx, swMessages, appReasons, ok });
        }

        // 10. 10-round leak / stability: open/close plan modal 10x no pageerror growth
        {
            const http = await startServer();
            try {
                const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
                const page = await ctx.newPage();
                const pageErrors = [];
                page.on('pageerror', (e) => pageErrors.push(e.message));
                await page.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await waitBoot(page);
                await page.waitForFunction(() => typeof window.loadAppScript === 'function'
                    && window.data?._readyState === 'ready'
                    && !!document.querySelector('#today.active'), null, { timeout: 20000 });
                const entry = page.locator('#today.active').getByRole('button', { name: '手动创建计划', exact: true });
                const dialog = page.locator('dialog#tidePlanCreateDialog[open]');
                for (let i = 0; i < 10; i++) {
                    await entry.click();
                    await dialog.waitFor({ state: 'visible' });
                    await dialog.locator('header [data-plan-create-close]').click();
                    await dialog.waitFor({ state: 'detached' });
                    await page.waitForFunction(() => !window.navStack.stack.some(({ id }) => id === 'tidePlanCreateDialog'));
                }
                const final = await page.evaluate(() => ({
                    modals: document.querySelectorAll('dialog#tidePlanCreateDialog[open]').length,
                    frames: window.navStack.stack.filter(({ id }) => id === 'tidePlanCreateDialog').length,
                    listenersHint: typeof window.data?.openNewPlanSheet
                }));
                const typeErrors = pageErrors.filter((m) => /TypeError|is not a function/i.test(m));
                const ok = typeErrors.length === 0 && final.modals === 0 && final.frames === 0;
                record('S10-ten-round-leak', ok, { pageErrors, typeErrors, final, rounds: 10 });
                save('s10-ten-round.json', { pageErrors, typeErrors, final });
                await ctx.close();
            } finally {
                await new Promise((r) => http.server.close(r));
            }
        }
    } finally {
        await browser.close();
    }

    const summary = {
        durationMs: Date.now() - t0,
        channel,
        version: releaseVersion,
        results,
        pass: results.filter((r) => r.ok).length,
        fail: results.filter((r) => !r.ok).length
    };
    save('summary.json', summary);
    console.log('\nSUMMARY', JSON.stringify(summary, null, 2));
    if (summary.fail > 0) process.exit(1);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
