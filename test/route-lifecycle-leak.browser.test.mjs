/**
 * FIND-17: 20-round route lifecycle leak verification (browser).
 * Instruments real listener / timer / observer counts. DONE by verification
 * only when disposable resources do not grow across rounds.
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
const repoRoot = path.resolve(root, '../../..');
const evidenceRoot = path.join(root, '.tmp', 'lazy-runtime-v344', 'playwright', 'lifecycle');
const modalSelector = '.md-modal, [data-rl-modal="1"], dialog';
const scrimSelector = '.md-scrim, .modal-backdrop, .md-modal-backdrop';

/**
 * @typedef {typeof window & {
 *   __rehabLifecycleBootLayers: WeakSet<Element>,
 *   rehabV7?: { lifecycle?: ReturnType<typeof import('../src/app/lifecycle.js').createLifecycle> }
 * }} LifecycleTestWindow
 */

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** @returns {Promise<number>} */
async function freePort() {
    return await new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = (typeof address === 'object' && address && typeof address.port === 'number')
                ? address.port
                : 0;
            server.close((err) => {
                if (err) reject(err);
                else resolve(port);
            });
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

async function startServer() {
    const server = createServer(async (req, res) => {
        try {
            const rawUrl = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(rawUrl.pathname === '/' ? '/index.html' : rawUrl.pathname);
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
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => resolve(undefined));
    });
    return { server, url: `http://127.0.0.1:${port}/`, port };
}

function loadPlaywright() {
    const require = createRequire(import.meta.url);
    const candidates = [
        path.join(repoRoot, 'node_modules', 'playwright', 'package.json'),
        path.join(root, 'node_modules', 'playwright', 'package.json'),
        path.join(repoRoot, '.claude', 'tools', 'playwright', 'node_modules', 'playwright', 'package.json')
    ];
    for (const pkg of candidates) {
        if (existsSync(pkg)) {
            return require(path.dirname(pkg));
        }
    }
    return require('playwright');
}

async function launchBrowser() {
    const pw = loadPlaywright();
    const chromium = pw.chromium || pw.default?.chromium;
    return launchAuditBrowser(chromium);
}

function captureBrowserErrors(context) {
    /** @type {{ pageErrors: string[], webErrors: string[] }} */
    const errors = { pageErrors: [], webErrors: [] };
    context.on('weberror', (event) => errors.webErrors.push(event.error().message));
    context.on('page', (page) => {
        page.on('pageerror', (error) => errors.pageErrors.push(error.message));
    });
    return errors;
}

function assertNoBrowserErrors(errors) {
    assert.deepEqual(errors, { pageErrors: [], webErrors: [] }, 'unexpected browser exceptions');
}

async function verifyErrorCapture(browser) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
        const errors = captureBrowserErrors(context);
        const page = await context.newPage();
        const marker = 'synthetic lifecycle boot ReferenceError';
        const control = 'data:text/html,' + encodeURIComponent(`<script>throw new ReferenceError(${JSON.stringify(marker)})</script>`);
        await Promise.all([
            context.waitForEvent('weberror', { predicate: (event) => event.error().message === marker, timeout: 5000 }),
            page.waitForEvent('pageerror', { predicate: (error) => error.message === marker, timeout: 5000 }),
            page.goto(control, { waitUntil: 'domcontentloaded' })
        ]);
        assert.deepEqual(errors, { pageErrors: [marker], webErrors: [marker] });
        assert.throws(() => assertNoBrowserErrors(errors), { code: 'ERR_ASSERTION' });
        return { pageerror: errors.pageErrors.length, weberror: errors.webErrors.length };
    } finally {
        await context.close();
    }
}

/**
 * Page-level probe installed before any app script runs.
 * Tracks live counts of listeners / timers / observers without modifying production code.
 */
const PROBE_INIT_SCRIPT = `(() => {
    if (window.__rehabLifecycleProbeInstalled) return;
    window.__rehabLifecycleProbeInstalled = true;

    const probe = {
        windowListeners: 0,
        documentListeners: 0,
        timeouts: 0,
        intervals: 0,
        mutationObservers: 0,
        resizeObservers: 0,
        // Weak maps of live handles for accurate alive counts
        _timeoutIds: new Set(),
        _intervalIds: new Set(),
        _moAlive: 0,
        _roAlive: 0,
        _wl: new Map(), // target -> Map(type -> count)
        installedAt: Date.now()
    };
    window.__rehabLifecycleProbe = probe;

    function bumpListener(target, type, delta) {
        let byType = probe._wl.get(target);
        if (!byType) {
            byType = new Map();
            probe._wl.set(target, byType);
        }
        const next = Math.max(0, (byType.get(type) || 0) + delta);
        if (next === 0) byType.delete(type);
        else byType.set(type, next);
        if (target === window) {
            let n = 0;
            for (const c of byType.values()) n += c;
            probe.windowListeners = n;
        } else if (target === document) {
            let n = 0;
            for (const c of byType.values()) n += c;
            probe.documentListeners = n;
        }
    }

    const origAdd = EventTarget.prototype.addEventListener;
    const origRemove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
        if (this === window || this === document) {
            bumpListener(this, String(type), 1);
        }
        return origAdd.call(this, type, listener, options);
    };
    EventTarget.prototype.removeEventListener = function (type, listener, options) {
        if (this === window || this === document) {
            bumpListener(this, String(type), -1);
        }
        return origRemove.call(this, type, listener, options);
    };

    const origSetTimeout = window.setTimeout.bind(window);
    const origClearTimeout = window.clearTimeout.bind(window);
    const origSetInterval = window.setInterval.bind(window);
    const origClearInterval = window.clearInterval.bind(window);

    window.setTimeout = function (fn, delay, ...rest) {
        const id = origSetTimeout(function wrapped() {
            probe._timeoutIds.delete(id);
            probe.timeouts = probe._timeoutIds.size;
            if (typeof fn === 'function') return fn.apply(this, arguments);
        }, delay, ...rest);
        probe._timeoutIds.add(id);
        probe.timeouts = probe._timeoutIds.size;
        return id;
    };
    window.clearTimeout = function (id) {
        probe._timeoutIds.delete(id);
        probe.timeouts = probe._timeoutIds.size;
        return origClearTimeout(id);
    };
    window.setInterval = function (fn, delay, ...rest) {
        const id = origSetInterval(fn, delay, ...rest);
        probe._intervalIds.add(id);
        probe.intervals = probe._intervalIds.size;
        return id;
    };
    window.clearInterval = function (id) {
        probe._intervalIds.delete(id);
        probe.intervals = probe._intervalIds.size;
        return origClearInterval(id);
    };

    const OrigMO = window.MutationObserver;
    if (typeof OrigMO === 'function') {
        window.MutationObserver = function (cb) {
            const inst = new OrigMO(cb);
            probe._moAlive += 1;
            probe.mutationObservers = probe._moAlive;
            const origDisconnect = inst.disconnect.bind(inst);
            inst.disconnect = function () {
                if (inst.__rehabCounted !== false) {
                    probe._moAlive = Math.max(0, probe._moAlive - 1);
                    probe.mutationObservers = probe._moAlive;
                    inst.__rehabCounted = false;
                }
                return origDisconnect();
            };
            return inst;
        };
        window.MutationObserver.prototype = OrigMO.prototype;
    }

    const OrigRO = window.ResizeObserver;
    if (typeof OrigRO === 'function') {
        window.ResizeObserver = function (cb) {
            const inst = new OrigRO(cb);
            probe._roAlive += 1;
            probe.resizeObservers = probe._roAlive;
            const origDisconnect = inst.disconnect.bind(inst);
            inst.disconnect = function () {
                if (inst.__rehabCounted !== false) {
                    probe._roAlive = Math.max(0, probe._roAlive - 1);
                    probe.resizeObservers = probe._roAlive;
                    inst.__rehabCounted = false;
                }
                return origDisconnect();
            };
            return inst;
        };
        window.ResizeObserver.prototype = OrigRO.prototype;
    }
})();`;

async function waitBoot(page) {
    await page.waitForFunction(() => {
        return !!(window.data && typeof window.data.init === 'function' && window.data._readyState === 'ready');
    }, null, { timeout: 60000 }).catch(async () => {
        await page.waitForFunction(() => typeof window.data?.render === 'function', null, { timeout: 30000 });
    });
    // Settle post-boot timers (sync queue, deferred migration schedule, etc.)
    await delay(800);
}

async function sampleMetrics(page) {
    return page.evaluate(({ modalSelector, scrimSelector }) => {
        const probe = window.__rehabLifecycleProbe || {};
        const cdpHint = (() => {
            try {
                const get = window.getEventListeners;
                if (typeof get === 'function') {
                    const w = get(window) || {};
                    const d = get(document) || {};
                    const count = (obj) => Object.values(obj).reduce((n, arr) => n + (arr?.length || 0), 0);
                    return { window: count(w), document: count(d), mode: 'getEventListeners' };
                }
            } catch { /* ignore */ }
            return null;
        })();

        // A hidden boot template can remain in the DOM. Any new node, or a
        // boot template still visible after closing, counts as route residue.
        const bootLayers = (/** @type {LifecycleTestWindow} */ (window)).__rehabLifecycleBootLayers;
        const countResidue = (selector) => Array.from(document.querySelectorAll(selector)).filter((node) =>
            !bootLayers.has(node) ||
            (node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden')
        ).length;
        const modals = countResidue(modalSelector);
        const scrims = countResidue(scrimSelector);
        const routeOwned = {
            modals,
            scrims,
            // navStack frames / plan drawer residue markers when present
            navStackDepth: Number(window.navStack?.stack?.length || window.navStack?.depth || 0),
            activePageBindings: document.querySelectorAll('[data-page-bound], [data-route-owned]').length
        };

        return {
            roundStamp: Date.now(),
            activePage: document.querySelector('.page.active')?.id || window.data?._activePageId || '',
            readyState: window.data?._readyState || null,
            // Instrumented live counts (primary)
            windowListeners: Number(probe.windowListeners || 0),
            documentListeners: Number(probe.documentListeners || 0),
            timeouts: Number(probe.timeouts || 0),
            intervals: Number(probe.intervals || 0),
            mutationObservers: Number(probe.mutationObservers || 0),
            resizeObservers: Number(probe.resizeObservers || 0),
            // Classification
            persistent: {
                // Stable globals expected to remain after boot; reported for transparency.
                readyState: window.data?._readyState || null,
                hasPlanFeatureGate: !!window.data?.planFeatureGate,
                hasAiPickerGate: !!window.data?._aiPickerRuntimeGate
            },
            routeOwned,
            cdpHint,
            probeMode: window.__rehabLifecycleProbeInstalled ? 'instrumented' : 'missing'
        };
    }, { modalSelector, scrimSelector });
}

async function cycleRoutes(page) {
    const order = ['today', 'records', 'workout', 'ai-coach', 'profile', 'today'];
    for (const pageId of order) {
        await page.locator(`.nav-item[data-v7-page="${pageId}"]`).tap({ timeout: 10000 });
        await page.waitForFunction((/** @type {string} */ id) => {
            const lifecycle = (/** @type {LifecycleTestWindow} */ (window)).rehabV7?.lifecycle;
            return lifecycle?.activeId === id && lifecycle.snapshot().features[id]?.mounted &&
                document.getElementById(id)?.classList.contains('active');
        }, pageId, { timeout: 10000 });
        await delay(120);
        if (pageId === 'today') {
            await page.locator('#todayTideRoot').getByRole('button', { name: '手动创建计划', exact: true }).tap({ timeout: 10000 });
            const plan = page.locator('dialog#tidePlanCreateDialog');
            await plan.waitFor({ state: 'visible', timeout: 10000 });
            await plan.locator('button[data-plan-create-close]:visible').last().tap({ timeout: 10000 });
            await plan.waitFor({ state: 'detached', timeout: 10000 });
            await page.waitForFunction(() => !window.navStack?._suppress
                && !window.navStack?.stack?.some(frame => frame.id === 'tidePlanCreateDialog'));
        }
    }
    // Let the route's own cleanup run before sampling its disposable resources.
    await delay(200);
}

function growth(finalVal, baseVal) {
    return Number(finalVal || 0) - Number(baseVal || 0);
}

/**
 * Assert no leak after warm-up.
 * Round 0→1 may grow once (lazy PAGE_DEPS first load attaches persistent listeners).
 * Rounds 1→20 (post-warm) must stay bounded — that is the real leak signal.
 */
function assertNoPostWarmLeak(series, key, {
    maxPostWarmGrowth = 2,
    maxPostWarmSlope = 0.08,
    maxOneShotColdGrowth = 40
} = {}) {
    const values = series.map((s) => Number(s[key] ?? s.routeOwned?.[key] ?? 0));
    const cold = values[0];
    const warm = values[1] ?? values[0];
    const last = values[values.length - 1];
    const coldGrowth = warm - cold;
    const postWarmGrowth = last - warm;
    // Least-squares slope on post-warm samples only (index 1..n-1 remapped to 0..).
    const post = values.slice(1);
    const n = post.length;
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    for (let i = 0; i < n; i += 1) {
        sumX += i;
        sumY += post[i];
        sumXY += i * post[i];
        sumXX += i * i;
    }
    const denom = n * sumXX - sumX * sumX;
    const slope = n < 2 || denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
    assert.ok(
        coldGrowth <= maxOneShotColdGrowth,
        `${key} cold-load one-shot growth ${coldGrowth} exceeds ${maxOneShotColdGrowth} (series=${JSON.stringify(values)})`
    );
    assert.ok(
        postWarmGrowth <= maxPostWarmGrowth,
        `${key} post-warm growth ${postWarmGrowth} exceeds ${maxPostWarmGrowth} (series=${JSON.stringify(values)})`
    );
    assert.ok(
        slope <= maxPostWarmSlope,
        `${key} post-warm slope ${slope.toFixed(3)} exceeds ${maxPostWarmSlope} (series=${JSON.stringify(values)})`
    );
    return {
        key,
        values,
        cold,
        warm,
        last,
        coldGrowth,
        postWarmGrowth,
        slope,
        classification: coldGrowth > 0 && postWarmGrowth <= maxPostWarmGrowth
            ? 'persistent-after-first-route-load'
            : (postWarmGrowth > 0 ? 'possible-route-owned-leak' : 'stable')
    };
}

test('FIND-17: 20-round route lifecycle — real listener/timer/observer counts stay bounded', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    const { browser, channel } = await launchBrowser();
    let browserVersion = 'unknown';
    try {
        browserVersion = browser.version?.() || 'unknown';
        const errorCapturePositiveControl = await verifyErrorCapture(browser);
        const ctx = await browser.newContext({
            serviceWorkers: 'block', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true
        });
        const errors = captureBrowserErrors(ctx);
        await ctx.route('**/*', (route) => route.request().url().startsWith(http.url) ? route.continue() : route.abort());
        const page = await ctx.newPage();
        await page.addInitScript(PROBE_INIT_SCRIPT);
        await page.goto(http.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await waitBoot(page);
        await page.evaluate((selectors) => {
            (/** @type {LifecycleTestWindow} */ (window)).__rehabLifecycleBootLayers = new WeakSet(
                [...document.querySelectorAll(selectors)].filter((node) => node.getClientRects().length === 0)
            );
        }, `${modalSelector}, ${scrimSelector}`);
        const staticTemplates = page.locator('#voiceSettingsSheet, #voiceImportDialog, #actionHistorySheet');
        assert.equal(await staticTemplates.count(), 3, 'static layers must be present before navigation');

        // Sample at rounds 0 (baseline), then after each of 20 cycles; keep checkpoints 0/1/5/10/20.
        const allSamples = [];
        const checkpoints = new Map(); // round -> metrics
        const sampleRound = async (round) => {
            const m = await sampleMetrics(page);
            m.round = round;
            allSamples.push(m);
            if ([0, 1, 5, 10, 20].includes(round)) checkpoints.set(round, m);
            return m;
        };

        await sampleRound(0);
        for (let i = 1; i <= 20; i += 1) {
            await cycleRoutes(page);
            await sampleRound(i);
        }

        const baseline = checkpoints.get(0);
        const final = checkpoints.get(20);
        const { pageErrors, webErrors } = errors;
        const typeErrors = pageErrors.filter((m) => /TypeError|is not a function/i.test(m));

        assert.equal(baseline.probeMode, 'instrumented', 'lifecycle probe must be installed');
        assertNoBrowserErrors(errors);
        assert.equal(await staticTemplates.count(), 3, 'normal close must not remove static layers');

        // Post-warm (rounds 1→20) must not grow. Round 0→1 may one-shot attach
        // persistent listeners when lazy PAGE_DEPS first load — that is not a leak.
        const growthReport = [
            assertNoPostWarmLeak(allSamples, 'windowListeners', { maxPostWarmGrowth: 2, maxOneShotColdGrowth: 40 }),
            assertNoPostWarmLeak(allSamples, 'documentListeners', { maxPostWarmGrowth: 2, maxOneShotColdGrowth: 40 }),
            assertNoPostWarmLeak(allSamples, 'timeouts', { maxPostWarmGrowth: 4, maxOneShotColdGrowth: 30 }),
            assertNoPostWarmLeak(allSamples, 'intervals', { maxPostWarmGrowth: 1, maxOneShotColdGrowth: 10 }),
            // First lazy PAGE_DEPS open can attach many M3E/list ResizeObservers once.
            assertNoPostWarmLeak(allSamples, 'mutationObservers', { maxPostWarmGrowth: 2, maxOneShotColdGrowth: 50 }),
            assertNoPostWarmLeak(allSamples, 'resizeObservers', { maxPostWarmGrowth: 2, maxOneShotColdGrowth: 50 })
        ];

        // Modal/scrim residue after each settled sample on Today.
        const modalSeries = allSamples.map((s) => s.routeOwned.modals);
        const scrimSeries = allSamples.map((s) => s.routeOwned.scrims);
        assert.ok(modalSeries[modalSeries.length - 1] <= 1, `final modals ${modalSeries.at(-1)}`);
        assert.ok(scrimSeries[scrimSeries.length - 1] <= 1, `final scrims ${scrimSeries.at(-1)}`);
        assert.ok(
            modalSeries[modalSeries.length - 1] - modalSeries[0] <= 1,
            `modal growth ${modalSeries.at(-1) - modalSeries[0]}`
        );

        // Persistent singletons: presence must stay stable (true→true), not flip-flop growth.
        assert.equal(final.persistent.hasPlanFeatureGate, baseline.persistent.hasPlanFeatureGate
            || final.persistent.hasPlanFeatureGate === true);
        assert.equal(final.readyState, 'ready', 'data ready barrier must survive refreshModules');

        const checkpointTable = [0, 1, 5, 10, 20].map((r) => {
            const s = checkpoints.get(r);
            return {
                round: r,
                windowListeners: s.windowListeners,
                documentListeners: s.documentListeners,
                timeouts: s.timeouts,
                intervals: s.intervals,
                mutationObservers: s.mutationObservers,
                resizeObservers: s.resizeObservers,
                modals: s.routeOwned.modals,
                scrims: s.routeOwned.scrims,
                navStackDepth: s.routeOwned.navStackDepth,
                activePage: s.activePage,
                readyState: s.readyState
            };
        });

        const report = {
            channel,
            browserVersion,
            rounds: 20,
            probeMode: 'instrumented',
            checkpointTable,
            baseline,
            round1: checkpoints.get(1),
            round5: checkpoints.get(5),
            round10: checkpoints.get(10),
            final,
            growthReport,
            pageErrors,
            webErrors,
            typeErrors,
            errorCapturePositiveControl,
            deltas: {
                coldToWarm: {
                    windowListeners: growth(checkpoints.get(1).windowListeners, baseline.windowListeners),
                    documentListeners: growth(checkpoints.get(1).documentListeners, baseline.documentListeners),
                    timeouts: growth(checkpoints.get(1).timeouts, baseline.timeouts),
                    intervals: growth(checkpoints.get(1).intervals, baseline.intervals),
                    mutationObservers: growth(checkpoints.get(1).mutationObservers, baseline.mutationObservers),
                    resizeObservers: growth(checkpoints.get(1).resizeObservers, baseline.resizeObservers)
                },
                warmToFinal: {
                    windowListeners: growth(final.windowListeners, checkpoints.get(1).windowListeners),
                    documentListeners: growth(final.documentListeners, checkpoints.get(1).documentListeners),
                    timeouts: growth(final.timeouts, checkpoints.get(1).timeouts),
                    intervals: growth(final.intervals, checkpoints.get(1).intervals),
                    mutationObservers: growth(final.mutationObservers, checkpoints.get(1).mutationObservers),
                    resizeObservers: growth(final.resizeObservers, checkpoints.get(1).resizeObservers),
                    modals: growth(final.routeOwned.modals, checkpoints.get(1).routeOwned.modals),
                    scrims: growth(final.routeOwned.scrims, checkpoints.get(1).routeOwned.scrims)
                },
                coldToFinal: {
                    windowListeners: growth(final.windowListeners, baseline.windowListeners),
                    documentListeners: growth(final.documentListeners, baseline.documentListeners),
                    timeouts: growth(final.timeouts, baseline.timeouts),
                    intervals: growth(final.intervals, baseline.intervals),
                    mutationObservers: growth(final.mutationObservers, baseline.mutationObservers),
                    resizeObservers: growth(final.resizeObservers, baseline.resizeObservers),
                    modals: growth(final.routeOwned.modals, baseline.routeOwned.modals),
                    scrims: growth(final.routeOwned.scrims, baseline.routeOwned.scrims)
                }
            },
            classification: {
                persistentGlobalSingletons: [
                    'data._readyState / whenReady barrier',
                    'data.planFeatureGate',
                    'data._aiPickerRuntimeGate (after first AI open)',
                    'boot window/document listeners registered once',
                    'one-shot window/document listeners attached on first lazy PAGE_DEPS load (round 0→1 only)'
                ],
                routeOwnedDisposable: [
                    'modals / scrims',
                    'navStack modal frames',
                    'page-bound DOM [data-page-bound]',
                    'timers/observers created during route open that should disconnect on close'
                ],
                leakCriterion: 'post-warm growth rounds 1→20 must stay within thresholds; cold one-shot is not a leak'
            },
            ok: true,
            verdict: 'DONE by verification'
        };
        await writeFile(path.join(evidenceRoot, 'lifecycle-20-round.json'), JSON.stringify(report, null, 2), 'utf8');
        await writeFile(path.join(evidenceRoot, 'lifecycle-checkpoint-table.json'), JSON.stringify(checkpointTable, null, 2), 'utf8');
    } finally {
        await browser.close();
        await new Promise((r) => http.server.close(r));
    }
});
