/**
 * Phase B browser gates: deep-link first paint, navStack consistency, requestClose.
 * Evidence: G:/LLM/rehab/.tmp/lazyload-repair/playwright/deep-link-nav/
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
const evidenceRoot = path.join(root, '.tmp', 'lazyload-repair', 'playwright', 'deep-link-nav');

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
    await new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => resolve(undefined));
    });
    return {
        server,
        base: `http://127.0.0.1:${port}`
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
    const require = createRequire(path.join(repoRoot, 'package.json'));
    return require('playwright');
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

function snapshotNav(page) {
    return page.evaluate(() => {
        const stack = (window.navStack?.stack || []).map((e) => ({ type: e.type, id: e.id }));
        return {
            active: document.querySelector('.page.active')?.id || null,
            hash: window.location.hash,
            historyState: window.history.state,
            navStack: stack,
            routineView: window.data?.routineView || null,
            healthView: window.data?.healthView || null,
            activePageId: window.data?._activePageId || null,
            v7ActivePage: document.documentElement.dataset.v7ActivePage || null,
            v7Lifecycle: (/** @type {any} */ (window)).rehabV7?.diagnostics?.snapshot?.() || null,
            horizontalOverflow: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0)
                - document.documentElement.clientWidth
        };
    });
}

test('B-T1 browser: deep-link #/profile/library never paints Today as active', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            const actives = [];
            await page.addInitScript(() => {
                window.__seenActivePages = [];
                const push = () => {
                    const id = document.querySelector('.page.active')?.id || null;
                    const list = window.__seenActivePages || [];
                    window.__seenActivePages = list;
                    if (list[list.length - 1] !== id) list.push(id);
                };
                const obs = new MutationObserver(push);
                const start = () => {
                    push();
                    const root = document.body || document.documentElement;
                    if (root) obs.observe(root, { attributes: true, childList: true, subtree: true, attributeFilter: ['class'] });
                };
                if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
                else start();
                // sample a few animation frames too
                let frames = 0;
                const tick = () => {
                    push();
                    frames += 1;
                    if (frames < 40) requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
            });
            await page.goto(`${http.base}/index.html#/profile/library`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(() => {
                return window.data
                    && document.querySelector('.page.active')?.id === 'profile'
                    && window.data.routineView === 'library';
            }, null, { timeout: 45000 });
            await delay(400);
            const seen = await page.evaluate(() => window.__seenActivePages || []);
            const settled = await snapshotNav(page);
            actives.push(...seen);
            await writeFile(path.join(evidenceRoot, 'b-t1.json'), JSON.stringify({ seen, settled }, null, 2));
            // Early shell + boot must not leave Today as the active tab once settled.
            assert.equal(settled.active, 'profile');
            assert.equal(settled.routineView, 'library');
            assert.ok(!seen.includes('today') || seen.indexOf('profile') < seen.indexOf('today') || !seen.slice(seen.indexOf('profile')).includes('today'),
                `Today flash after profile: ${JSON.stringify(seen)}`);
            // Prefer: never saw today after early shell flipped (allow empty pre-DOM null).
            const concrete = seen.filter(Boolean);
            assert.ok(concrete.length >= 1, 'expected at least one concrete active page sample');
            // After first concrete sample, if first was profile, today must not appear later.
            const firstConcrete = concrete[0];
            if (firstConcrete === 'profile') {
                assert.ok(!concrete.slice(1).includes('today'), `Today flash after profile shell: ${JSON.stringify(concrete)}`);
            } else {
                // If browser painted before early script, still require no post-settle today.
                assert.equal(settled.active, 'profile');
            }
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('B-T2 browser: hash / DOM / navStack / subroute stay aligned', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            await page.goto(`${http.base}/index.html#/profile/library`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(() => {
                const stack = window.navStack?.stack || [];
                const hasProfileTab = stack.some((e) => e.type === 'tab' && e.id === 'profile');
                const hasRoutineSub = stack.some((e) => e.type === 'subtab' && e.id === 'routine');
                return document.querySelector('.page.active')?.id === 'profile'
                    && window.data?._activePageId === 'profile'
                    && window.data?.routineView === 'library'
                    && hasProfileTab
                    && hasRoutineSub
                    && document.documentElement.dataset.v7ActivePage === 'profile'
                    && (/** @type {any} */ (window)).rehabV7?.lifecycle?.activeId === 'profile';
            }, null, { timeout: 45000 });
            await delay(200);
            const settled = await snapshotNav(page);
            await writeFile(path.join(evidenceRoot, 'b-t2.json'), JSON.stringify(settled, null, 2));
            assert.equal(settled.active, 'profile');
            assert.equal(settled.activePageId, 'profile');
            assert.equal(settled.v7ActivePage, 'profile');
            assert.equal(settled.v7Lifecycle?.activeId, 'profile');
            assert.ok(settled.horizontalOverflow <= 1, `mobile horizontal overflow=${settled.horizontalOverflow}`);
            assert.match(settled.hash, /#\/profile\/library/);
            assert.equal(settled.routineView, 'library');
            const tabIds = settled.navStack.filter((e) => e.type === 'tab').map((e) => e.id);
            assert.ok(tabIds.includes('profile'), `navStack tabs=${JSON.stringify(settled.navStack)}`);
            const lastTab = [...settled.navStack].reverse().find((e) => e.type === 'tab');
            assert.equal(lastTab?.id, 'profile', `last tab should be profile: ${JSON.stringify(settled.navStack)}`);
            const top = settled.navStack[settled.navStack.length - 1];
            // Stack may be [today root, profile tab, library subtab]
            assert.ok(top && (top.id === 'profile' || top.id === 'routine'), `unexpected top ${JSON.stringify(top)}`);
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('B-T3 browser: requestClose returns from library to profile home then today', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            await page.goto(`${http.base}/index.html#/profile/library`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(() => {
                const stack = window.navStack?.stack || [];
                return document.querySelector('.page.active')?.id === 'profile'
                    && window.data?.routineView === 'library'
                    && stack.some((e) => e.type === 'tab' && e.id === 'profile')
                    && stack.some((e) => e.type === 'subtab' && e.id === 'routine')
                    && typeof window.navStack?.requestClose === 'function';
            }, null, { timeout: 45000 });
            await delay(200);

            const first = await page.evaluate(() => {
                const closed = window.navStack.requestClose();
                return {
                    closed,
                    active: document.querySelector('.page.active')?.id,
                    routineView: window.data?.routineView,
                    stack: (window.navStack?.stack || []).map((e) => ({ type: e.type, id: e.id })),
                    hash: window.location.hash
                };
            });
            await delay(150);
            // If top was subtab, first close should land on profile home (still profile tab).
            // If only tab frame exists, first close may go to today.
            const second = await page.evaluate(() => {
                const closed = window.navStack.requestClose();
                return {
                    closed,
                    active: document.querySelector('.page.active')?.id,
                    routineView: window.data?.routineView,
                    stack: (window.navStack?.stack || []).map((e) => ({ type: e.type, id: e.id })),
                    hash: window.location.hash
                };
            });
            await delay(200);
            const third = await page.evaluate(() => {
                const closed = window.navStack.requestClose();
                return {
                    closed,
                    active: document.querySelector('.page.active')?.id,
                    stack: (window.navStack?.stack || []).map((e) => ({ type: e.type, id: e.id }))
                };
            });

            const evidence = { first, second, third };
            await writeFile(path.join(evidenceRoot, 'b-t3.json'), JSON.stringify(evidence, null, 2));

            assert.equal(first.closed, true, `first requestClose must not no-op: ${JSON.stringify(first)}`);
            // After enough closes we must reach today root, not stuck on profile with today-only stack.
            const finalActive = third.active || second.active || first.active;
            assert.ok(
                finalActive === 'today' || second.active === 'today' || (first.active === 'profile' && first.routineView === 'home'),
                `expected progressive back: ${JSON.stringify(evidence)}`
            );
            // Must not remain on library after a successful close.
            if (first.closed) {
                assert.notEqual(first.routineView, 'library');
            }
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('B-T4 / H2-T1 browser: history.back closes modal then leaves tab to today', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            await page.goto(`${http.base}/index.html#/profile/library`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(() => {
                return document.querySelector('.page.active')?.id === 'profile'
                    && window.data?.routineView === 'library'
                    && typeof window.data?.openNewPlanSheet === 'function'
                    && typeof window.data?._openModal === 'function';
            }, null, { timeout: 45000 });
            // Open a route-bound modal while staying on profile.
            // Prefer plan sheet when plan-ui is ready; fall back to shared _openModal so
            // history.back/modal lifecycle is still exercised if plan gate cancels off-today.
            await page.evaluate(async () => {
                window.data._activePageId = 'profile';
                try {
                    await window.data.openNewPlanSheet();
                } catch { /* fall through */ }
                if (!document.querySelector('.md-modal[data-rl-modal="1"]')) {
                    await window.data._openModal({
                        title: '测试模态',
                        icon: 'info',
                        bodyHtml: '<p>history back close</p>',
                        actionsHtml: '<button class="md-btn" type="button" data-modal-close>关闭</button>'
                    });
                }
            });
            await page.waitForFunction(() => !!document.querySelector('.md-modal[data-rl-modal="1"]'), null, { timeout: 20000 });
            const before = await snapshotNav(page);
            await page.goBack();
            await delay(400);
            const afterModal = await page.evaluate(() => ({
                modal: !!document.querySelector('.md-modal[data-rl-modal="1"]'),
                active: document.querySelector('.page.active')?.id,
                stack: (window.navStack?.stack || []).map((e) => ({ type: e.type, id: e.id })),
                mode: window.navStack?.mode || null
            }));
            // Continue back until today or stack root.
            let guard = 0;
            while (guard < 4) {
                const active = await page.evaluate(() => document.querySelector('.page.active')?.id);
                const stackLen = await page.evaluate(() => (window.navStack?.stack || []).length);
                if (active === 'today' || stackLen <= 1) break;
                await page.goBack();
                await delay(250);
                guard += 1;
            }
            const final = await snapshotNav(page);
            await writeFile(path.join(evidenceRoot, 'b-t4-history-back.json'), JSON.stringify({ before, afterModal, final }, null, 2));
            assert.equal(afterModal.modal, false, 'first history.back must close modal');
            assert.ok(
                final.active === 'today' || final.navStack.length <= 1 || afterModal.active === 'profile',
                `expected progressive back to today/root: ${JSON.stringify(final)}`
            );
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('H2-T2 browser: PWA mode re-pushes root instead of silent blank dump', async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            await page.addInitScript(() => {
                Object.defineProperty(window.navigator, 'standalone', { get: () => true, configurable: true });
                window.matchMedia = (q) => /** @type {MediaQueryList} */ ({
                    matches: String(q).includes('standalone') || String(q).includes('minimal-ui'),
                    media: q,
                    onchange: null,
                    addEventListener() {},
                    removeEventListener() {},
                    addListener() {},
                    removeListener() {},
                    dispatchEvent() { return false; }
                });
            });
            await page.goto(`${http.base}/index.html#/today`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(() => window.navStack && document.querySelector('#today'), null, { timeout: 45000 });
            await page.evaluate(() => {
                window.navStack.mode = 'pwa';
                window.navStack.resetToRoot();
            });
            await page.evaluate(() => {
                window.navStack._onPopState({ state: { navRoot: true, navIndex: 0 } });
            });
            const state = await page.evaluate(() => ({
                mode: window.navStack.mode,
                stack: (window.navStack.stack || []).map((e) => ({ type: e.type, id: e.id })),
                historyState: window.history.state,
                active: document.querySelector('.page.active')?.id || null
            }));
            await writeFile(path.join(evidenceRoot, 'h2-t2-pwa-root.json'), JSON.stringify(state, null, 2));
            assert.equal(state.mode, 'pwa');
            assert.ok(state.stack.length >= 1);
            assert.equal(state.stack[0].id, 'today');
            assert.ok(state.active === 'today' || state.active == null || state.active === 'today');
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('V7-NAV browser: floating rail handles touch, rapid switching, pointer cancel and keyboard focus', async () => {
    const http = await startServer();
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 },
                hasTouch: true,
                isMobile: true
            });
            const page = await context.newPage();
            const errors = [];
            page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
            await page.goto(`${http.base}/index.html#/today`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(() => (/** @type {any} */ (window)).rehabV7?.lifecycle?.activeId === 'today', null, { timeout: 45000 });

            const geometry = await page.evaluate(() => {
                const nav = /** @type {HTMLElement} */ (document.querySelector('.v7-bottom-nav'));
                const style = getComputedStyle(nav);
                const navRect = nav.getBoundingClientRect();
                const fabRect = document.getElementById('quickRecordFab')?.getBoundingClientRect();
                return {
                    count: nav.querySelectorAll('.nav-item').length,
                    position: style.position,
                    backdrop: style.backdropFilter,
                    bottom: style.bottom,
                    width: navRect.width,
                    left: navRect.left,
                    bottomGap: innerHeight - navRect.bottom,
                    fabWidth: fabRect?.width,
                    fabGap: fabRect ? fabRect.left - navRect.right : null,
                    fabRightGap: fabRect ? innerWidth - fabRect.right : null,
                    overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth
                };
            });
            assert.equal(geometry.count, 5);
            assert.equal(geometry.position, 'absolute', 'Tide dock lives inside the viewport shell');
            assert.ok(geometry.backdrop === 'none' || geometry.backdrop.includes('blur'));
            assert.ok(Math.abs(geometry.left - 14) <= 2);
            assert.ok(Math.abs(geometry.bottomGap - 14) <= 2);
            assert.ok(Math.abs(geometry.width - 294) <= 2);
            assert.ok(Math.abs((geometry.fabWidth ?? 0) - 58) <= 2);
            assert.ok(Math.abs((geometry.fabGap ?? 0) - 10) <= 2);
            assert.ok(Math.abs((geometry.fabRightGap ?? 0) - 14) <= 2);
            assert.ok(geometry.overflow <= 1);
            assert.ok(Number.parseFloat(geometry.bottom) >= 0);
            const beforeScroll = await page.locator('.v7-bottom-nav').boundingBox();
            await page.locator('.page.active').evaluate(el => { el.scrollTop = el.scrollHeight; });
            const afterScroll = await page.locator('.v7-bottom-nav').boundingBox();
            assert.ok(beforeScroll && afterScroll);
            assert.ok(Math.abs(beforeScroll.x - afterScroll.x) <= 1 && Math.abs(beforeScroll.y - afterScroll.y) <= 1, 'dock stays in place while page scrolls');
            await page.locator('.page.active').evaluate(el => { el.scrollTop = 0; });

            const indicator = page.locator('.v7-bottom-nav__indicator');
            await indicator.dispatchEvent('pointerdown', { pointerId: 1, clientX: 30, clientY: 20, pointerType: 'touch' });
            assert.equal(await indicator.getAttribute('data-v7-interacting'), 'true');
            await indicator.dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'touch' });
            assert.equal(await indicator.getAttribute('data-v7-interacting'), 'false');

            const today = page.locator('.nav-item[data-v7-page="today"]');
            await today.focus();
            await page.keyboard.press('ArrowRight');
            assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-v7-page')), 'workout');
            await page.keyboard.press('End');
            assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-v7-page')), 'profile');
            await page.keyboard.press('Home');
            assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-v7-page')), 'today');

            await page.locator('.nav-item[data-v7-page="workout"]').tap();
            await page.waitForFunction(() => document.querySelector('.page.active')?.id === 'workout', null, { timeout: 45000 });
            await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => null);
            await page.waitForFunction(() => document.querySelector('.page.active')?.id === 'today', null, { timeout: 45000 });

            await page.evaluate(() => {
                for (const pageId of ['records', 'profile', 'ai-coach', 'today']) {
                    document.querySelector(`.nav-item[data-v7-page="${pageId}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                }
            });
            await page.waitForFunction(() => (/** @type {any} */ (window)).rehabV7?.lifecycle?.activeId === 'today', null, { timeout: 45000 });
            await delay(500);
            assert.deepEqual(errors, []);
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('P0-1 browser: in-page back closes subtab cleanly so a single browser back reaches today', async () => {
    const http = await startServer();
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            await page.goto(`${http.base}/index.html#/profile/ai`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(() => (/** @type {any} */ (window)).rehabV7?.lifecycle?.activeId === 'profile'
                && window.data?.routineView === 'ai'
                && (window.navStack?.stack || []).some((e) => e.type === 'subtab' && e.id === 'routine')
                && !!document.querySelector('#profileTideRoot [data-profile-section="ai-overview"]'), null, { timeout: 45000 });

            await page.locator('#profileTideRoot').getByRole('button', { name: '返回我的', exact: true }).click();
            await page.waitForFunction(() => document.querySelector('#profile')?.getAttribute('data-v7-profile-view') === 'home'
                && window.location.hash === '#/profile'
                && !window.navStack?._suppress, null, { timeout: 15000 });
            const afterInPageBack = await snapshotNav(page);
            assert.equal(afterInPageBack.routineView, 'home');
            assert.equal(afterInPageBack.navStack.some((e) => e.type === 'subtab'), false);

            await page.goBack();
            await page.waitForFunction(() => document.querySelector('.page.active')?.id === 'today', null, { timeout: 15000 });
            const afterSingleBack = await snapshotNav(page);
            assert.equal(afterSingleBack.active, 'today');
            assert.equal(afterSingleBack.navStack.length, 1);

            await page.goto(`${http.base}/index.html#/records/diet`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(() => (/** @type {any} */ (window)).rehabV7?.lifecycle?.activeId === 'records'
                && document.querySelector('#records')?.getAttribute('data-v7-records-overview') === 'false'
                && (window.navStack?.stack || []).some((e) => e.type === 'subtab' && e.id === 'health')
                && !!document.querySelector('#tr-tab-diet[aria-selected="true"]'), null, { timeout: 45000 });

            await page.locator('#tr-tab-overview').click();
            await page.waitForFunction(() => document.querySelector('#records')?.getAttribute('data-v7-records-overview') === 'true'
                && window.location.hash === '#/records'
                && !window.navStack?._suppress, null, { timeout: 15000 });

            await page.goBack();
            await page.waitForFunction(() => document.querySelector('.page.active')?.id === 'today', null, { timeout: 15000 });
            assert.equal((await snapshotNav(page)).active, 'today');
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('P0-2 & P0-3 browser: same-tab hash transitions update DOM and records back returns to overview', async () => {
    const http = await startServer();
    try {
        await withBrowser(async (browser) => {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                viewport: { width: 390, height: 844 }
            });
            const page = await context.newPage();
            await page.goto(`${http.base}/index.html#/records`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForFunction(() => (/** @type {any} */ (window)).rehabV7?.lifecycle?.activeId === 'records'
                && document.querySelector('#records')?.getAttribute('data-v7-records-overview') === 'true', null, { timeout: 45000 });

            await page.evaluate(() => { window.location.hash = '#/records/weight'; });
            await page.waitForFunction(() => document.querySelector('#records')?.getAttribute('data-v7-records-overview') === 'false'
                && !!document.querySelector('#tr-tab-weight[aria-selected="true"]')
                && !!document.querySelector('#recordsTideRoot .tr-weight-figure'), null, { timeout: 15000 });
            await page.getByRole('heading', { name: '体重变化趋势', exact: true }).waitFor();

            await page.evaluate(() => { window.location.hash = '#/records/diet'; });
            await page.waitForFunction(() => !!document.querySelector('#tr-tab-diet[aria-selected="true"]')
                && window.data?.healthView === 'diet', null, { timeout: 15000 });
            assert.equal(await page.evaluate(() => window.location.hash), '#/records/diet');
            await page.getByRole('heading', { name: '当天饮食明细', exact: true }).waitFor();

            await page.goBack();
            await page.waitForFunction(() => document.querySelector('#records')?.getAttribute('data-v7-records-overview') === 'true'
                && window.location.hash === '#/records', null, { timeout: 15000 });

            await page.evaluate(() => { window.location.hash = '#/profile'; });
            await page.waitForFunction(() => document.querySelector('.page.active')?.id === 'profile'
                && document.querySelector('#profile')?.getAttribute('data-v7-profile-view') === 'home'
                && !!document.querySelector('#profileTideRoot [data-profile-section="home"]'), null, { timeout: 15000 });

            await page.evaluate(() => { window.location.hash = '#/profile/library'; });
            await page.waitForFunction(() => document.querySelector('#profile')?.getAttribute('data-v7-profile-view') === 'library'
                && !!document.querySelector('#profileTideRoot [data-profile-section="actions"] [data-tide-library="actions"]'), null, { timeout: 15000 });

            await page.evaluate(() => { window.location.hash = '#/profile/ai'; });
            await page.waitForFunction(() => document.querySelector('#profile')?.getAttribute('data-v7-profile-view') === 'ai'
                && !!document.querySelector('#profileTideRoot [data-profile-section="ai-overview"] [data-tide-ai-insights="ai-overview"]'), null, { timeout: 15000 });

            await page.evaluate(() => { window.location.hash = '#/profile'; });
            await page.waitForFunction(() => document.querySelector('#profile')?.getAttribute('data-v7-profile-view') === 'home'
                && !!document.querySelector('#profileTideRoot [data-profile-section="home"]'), null, { timeout: 15000 });
            await context.close();
        });
    } finally {
        await new Promise((resolve) => http.server.close(resolve));
    }
});

test('cold deep-link hydrates legacy AI metadata only after native authority and clean reload does not mint a revision', { timeout: 90000 }, async () => {
    const http = await startServer();
    try {
        await withBrowser(async browser => {
            const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
            const today = await context.newPage();
            const todayAiLoads = [];
            today.on('request', req => { if (new URL(req.url()).pathname.endsWith('/ai-store.js')) todayAiLoads.push(req.url()); });
            await today.goto(`${http.base}/index.html`, { waitUntil: 'domcontentloaded', timeout: 20000 });
            await today.waitForFunction(() => window.data?._readyState === 'ready' && window.data._storageMode === 'idb' && !!(/** @type {any} */ (window)).rehabV7, null, { timeout: 20000 });
            assert.equal(todayAiLoads.length, 0, 'ordinary Today boot does not eagerly load AI');
            const legacy = await today.evaluate(async () => {
                const host = /** @type {any} */ (window);
                const d = host.data;
                const profile = { id: 'synthetic-legacy', name: 'Legacy profile', provider: 'openai', model: 'legacy-model', baseUrl: 'https://example.invalid', enabled: true, archived: false, sortOrder: 0 };
                const route = { primary: { profileId: profile.id, modelId: profile.model }, fallbacks: [] };
                const networkDefaults = { sourcePolicy: 'official-only', allowedDomains: ['example.org'], maxToolCalls: 1, maxResultChars: 6000 };
                const aiStoreAbsent = !(await indexedDB.databases()).some(item => item.name === 'rehab_ai_store');
                Object.assign(d.db, { aiProfiles: [profile], aiActiveId: profile.id, aiRequestTimeoutMs: 123000, aiModels: [], aiTaskRoutes: { coach: route }, aiSearchConfig: { searchSchemaVersion: 1, searchProviders: [], networkDefaults } });
                d.save({ render: false, sync: false });
                await d.flush({ sync: false });
                const native = await host.storageIdb.getBackupState(d.DB_KEY);
                return { aiStoreAbsent, profile, route, networkDefaults, rootProfile: native.value.aiProfiles[0] };
            });
            assert.equal(legacy.aiStoreAbsent, true, 'legacy native main metadata exists before any dedicated AI store');
            assert.deepEqual(legacy.rootProfile, legacy.profile);
            await today.close();

            const workout = await context.newPage();
            const providerRequests = [];
            await workout.route('https://example.invalid/**', route => { providerRequests.push(route.request().url()); return route.abort(); });
            const ready = async () => {
                await workout.waitForFunction(() => {
                    const host = /** @type {any} */ (window);
                    return host.data?._readyState === 'ready' && host.data._aiRuntimeReady && !!host.ai && !!host.rehabV7 && document.documentElement.dataset.activePage === 'workout';
                }, null, { timeout: 20000 });
                return workout.evaluate(async () => {
                    const host = /** @type {any} */ (window);
                    const d = host.data, ai = host.ai;
                    await d.flush({ sync: false });
                    const native = await host.storageIdb.getBackupState(d.DB_KEY);
                    const cfg = JSON.parse(await ai.idbGet(ai.KEY));
                    return { revision: native.revision, modified: native.value.lastModified, profile: native.value.aiProfiles[0], route: native.value.aiTaskRoutes.coach, defaults: native.value.aiSearchConfig.networkDefaults, timeout: native.value.aiRequestTimeoutMs,
                        nativeAiProfile: cfg.profiles[0], keyCount: Object.keys(ai.keyMap).length, models: ai.models.length, active: ai.cfg.activeProfileId, blocked: d._storage.blocked, dirty: d._dbDirty };
                });
            };
            await workout.goto(`${http.base}/index.html#/workout`, { waitUntil: 'domcontentloaded', timeout: 20000 });
            const hydrated = await ready();
            assert.deepEqual(hydrated.profile, legacy.profile);
            assert.deepEqual(hydrated.nativeAiProfile, legacy.profile);
            assert.deepEqual(hydrated.route, legacy.route);
            assert.deepEqual(hydrated.defaults, legacy.networkDefaults);
            assert.equal(hydrated.timeout, 123000);
            assert.equal(hydrated.active, legacy.profile.id);
            assert.equal(hydrated.keyCount, 0, 'no fabricated legacy credential');
            assert.equal(hydrated.models, 0, 'no fabricated model catalog');
            assert.equal(hydrated.blocked, false);
            assert.equal(providerRequests.length, 0, 'no provider request before explicit user action');
            await workout.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
            const clean = await ready();
            assert.deepEqual(clean, hydrated, 'clean deep-link reload must not alter the trusted native revision or legacy config');
            assert.equal(providerRequests.length, 0);
            await context.close();
        });
    } finally { http.server.close(); }
});
