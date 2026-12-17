import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const referencePath = '/docs/rehab-today-tide/index.html';
const sizes = [[390, 844], [820, 1180], [1180, 820]];
const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
    '.png': 'image/png', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav'
};

function loadPlaywright() {
    for (const dir of [root, path.resolve(root, '../../..'), path.resolve(root, '../../../.claude/tools/playwright')]) {
        const candidate = path.join(dir, 'node_modules/playwright');
        if (existsSync(candidate)) return require(candidate);
    }
    return require('playwright');
}

async function serve() {
    const server = createServer(async (req, res) => {
        try {
            const name = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
            const source = path.resolve(root, '.' + name);
            const type = mime[path.extname(source)];
            if (req.method !== 'GET' || !source.startsWith(root + path.sep) || !type || !(await stat(source)).isFile()) {
                res.writeHead(404).end();
                return;
            }
            res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
            createReadStream(source).pipe(res);
        } catch {
            res.writeHead(404).end();
        }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    return { server, origin: 'http://127.0.0.1:' + address.port };
}

/**
 * @typedef {typeof window & {
 *   rehabV7?: { lifecycle?: { snapshot: () => {
 *     activeId: string, generation: number,
 *     features: Record<string, { mounted: boolean, generation: number }>
 *   } } },
 *   __tideFirstPaint?: { stop: () => { samples: number, maxOverflow: number } },
 *   __tideAdder?: { count: number, sameTrigger: boolean, handled: boolean }
 * }} ShellTestWindow
 */

async function waitForRoute(page, route) {
    await page.waitForFunction((name) => {
        const host = /** @type {ShellTestWindow} */ (window);
        // activeId is assigned before the asynchronous mount; navigation updates on feature:mounted.
        const state = host.rehabV7?.lifecycle?.snapshot();
        const feature = state?.features[name];
        return state && state.activeId === name && feature?.mounted && feature.generation === state.generation &&
            document.getElementById(name)?.classList.contains('active');
    }, route, { timeout: 25000 });
}

async function capture(page, reference) {
    return page.evaluate((isReference) => {
        /** @param {string} sel */
        const read = (sel) => {
            const node = document.querySelector(sel);
            if (!node) return null;
            const r = node.getBoundingClientRect();
            const style = getComputedStyle(node);
            return {
                x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom, right: r.right,
                color: style.color, background: style.backgroundColor, backdrop: style.backdropFilter
            };
        };
        const doc = document.documentElement;
        return {
            nav: read(isReference ? '#bar nav' : '#appShell .md-nav-rail'),
            lens: read(isReference ? '#navLens' : '.v7-bottom-nav__indicator'),
            fab: read(isReference ? '.fab.primary' : '#quickRecordFab'),
            brand: read(isReference ? '#bar .brand' : '.tide-chrome__brand'),
            viewportWidth: innerWidth,
            scrollWidth: doc.scrollWidth
        };
    }, reference);
}

function compareChrome(actual, frozen, label) {
    for (const key of ['nav', 'lens', 'fab', 'brand']) assert.ok(actual[key] && frozen[key], label + ' ' + key);
    for (const key of ['nav', 'lens', 'fab']) {
        for (const axis of ['x', 'y', 'width', 'height']) {
            assert.ok(Math.abs(actual[key][axis] - frozen[key][axis]) < 1.2,
                `${label}: ${key}.${axis} ${actual[key][axis]} vs ${frozen[key][axis]}`);
        }
    }
    assert.ok(Math.abs(actual.brand.x - frozen.brand.x) < 1.2, label + ': brand gutter');
    assert.equal(actual.nav.background, frozen.nav.background, label + ': dock material');
    assert.equal(actual.nav.backdrop, frozen.nav.backdrop, label + ': dock blur');
    assert.equal(actual.lens.background, frozen.lens.background, label + ': single lens material');
    assert.equal(actual.fab.color, frozen.fab.color, label + ': FAB contrast color');
    assert.equal(actual.viewportWidth, actual.scrollWidth, label + ': no horizontal overflow');
}

async function observeFirstPaint(page, width) {
    await page.addInitScript((expectedWidth) => {
        const host = /** @type {ShellTestWindow} */ (window);
        let samples = 0;
        let maxOverflow = 0;
        let frame = 0;
        function measure() {
            const doc = document.documentElement;
            if (document.body && document.querySelector('meta[name="viewport"]')) {
                samples++;
                maxOverflow = Math.max(maxOverflow, doc.scrollWidth - expectedWidth, innerWidth - expectedWidth);
            }
            frame = requestAnimationFrame(measure);
        }
        frame = requestAnimationFrame(measure);
        host.__tideFirstPaint = {
            stop() {
                cancelAnimationFrame(frame);
                return { samples, maxOverflow };
            }
        };
    }, width);
}

async function waitForStableChrome(page, reference = false) {
    await page.waitForFunction((isReference) => {
        const nav = /** @type {HTMLElement|null} */ (document.querySelector(isReference ? '#bar nav' : '#appShell .md-nav-rail'));
        const lens = document.querySelector(isReference ? '#navLens' : '.v7-bottom-nav__indicator');
        const fab = document.querySelector(isReference ? '.fab.primary' : '#quickRecordFab');
        if (!nav || !lens || !fab || nav.dataset.v7NavMoving === 'true') return false;
        lens.getBoundingClientRect();
        return ![nav, lens, fab].flatMap((node) => node.getAnimations()).some((animation) =>
            animation instanceof window.CSSTransition && (animation.pending || animation.playState === 'running')
        );
    }, reference, { timeout: 5000 });
}

async function waitForFabFocus(page, stage) {
    try {
        await page.waitForFunction(() => document.activeElement?.id === 'quickRecordFab', null, { timeout: 750 });
    } catch (error) {
        const actual = await page.evaluate(() => {
            const fab = document.getElementById('quickRecordFab');
            const style = fab && getComputedStyle(fab);
            const focused = document.activeElement;
            return {
                active: focused?.id || focused?.tagName,
                ariaHidden: fab?.getAttribute('aria-hidden'),
                inert: fab?.hasAttribute('inert'),
                display: style?.display,
                visibility: style?.visibility
            };
        });
        throw new Error(`${stage}: FAB focus did not return: ${JSON.stringify(actual)}`, { cause: error });
    }
}

async function verifyShellInteraction(page, width) {
    const nav = page.locator('#appShell .md-nav-rail');
    const fab = page.locator('#quickRecordFab');
    const sheet = page.locator('#quickRecordSheet');
    const tabs = nav.getByRole('button');
    const today = nav.locator('[data-v7-page="today"]');
    const workout = nav.locator('[data-v7-page="workout"]');
    const coach = nav.locator('[data-v7-page="ai-coach"]');

    assert.equal(await page.locator('.md-nav-rail').count(), 1);
    assert.equal(await tabs.count(), 5);
    assert.deepEqual(await nav.locator('small').allTextContents(), ['今日', '训练', '记录', 'AI 教练', '我的']);
    assert.equal(await nav.locator('.nav-content > svg[data-tide-icon]').count(), 5);
    assert.equal(await nav.locator('[aria-current="page"]').count(), 1);
    assert.equal(await nav.locator('.v7-bottom-nav__indicator').count(), 1);
    assert.equal(await nav.locator('.nav-indicator').count(), 0);
    assert.equal(await fab.count(), 1);
    await fab.tap();
    await sheet.waitFor({ state: 'visible' });
    assert.equal(await fab.getAttribute('aria-expanded'), 'true');
    assert.equal(await sheet.evaluate(el => el.matches(':modal')), true);
    assert.equal(await page.locator('#today').evaluate(el => getComputedStyle(el).overflowY), 'hidden');
    assert.equal(await page.evaluate(() => document.activeElement?.closest('#quickRecordSheet')?.id), 'quickRecordSheet');
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'hidden' });
    assert.equal(await fab.getAttribute('aria-expanded'), 'false');
    await waitForFabFocus(page, 'tap–Escape quick record');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'quickRecordFab', 'focus returns to the same FAB');

    const keyboardChrome = await page.evaluate(() => {
        const doc = document.documentElement;
        const previous = doc.dataset.v7Keyboard;
        doc.dataset.v7Keyboard = 'visible';
        try {
            const rail = document.querySelector('#appShell .md-nav-rail');
            const button = document.getElementById('quickRecordFab');
            return [rail && getComputedStyle(rail).visibility, button && getComputedStyle(button).display];
        } finally {
            if (previous === undefined) delete doc.dataset.v7Keyboard;
            else doc.dataset.v7Keyboard = previous;
        }
    });
    assert.deepEqual(keyboardChrome, ['hidden', 'none'], 'keyboard inset removes the dock and FAB');

    await today.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => (/** @type {HTMLElement|null} */ (document.activeElement))?.dataset.v7Page), 'workout');
    assert.equal(await today.getAttribute('aria-current'), 'page', 'arrow focus must not switch routes');
    await page.keyboard.press('Enter');
    await waitForRoute(page, 'workout');
    assert.equal(await workout.getAttribute('aria-current'), 'page');
    assert.equal(await fab.getAttribute('aria-label'), '训练快捷操作');
    assert.equal(await fab.getAttribute('aria-controls'), null);
    await page.evaluate(() => {
        const host = /** @type {ShellTestWindow} */ (window);
        const probe = { count: 0, sameTrigger: true, handled: true };
        host.__tideAdder = probe;
        window.addEventListener('workout:open-adder', (event) => {
            probe.count++;
            probe.sameTrigger = probe.sameTrigger &&
                event instanceof CustomEvent && event.detail?.trigger === document.getElementById('quickRecordFab');
            probe.handled = probe.handled && event.defaultPrevented;
        });
    });
    await fab.tap();
    const picker = page.getByRole('dialog', { name: '训练快捷操作' });
    await picker.waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await picker.count(), 1);
    assert.equal(await sheet.isVisible(), false, 'Workout must not open the generic record sheet');
    assert.deepEqual(await page.evaluate(() => (/** @type {ShellTestWindow} */ (window)).__tideAdder),
        { count: 1, sameTrigger: true, handled: true });
    assert.equal(await picker.locator('.tw-info-option').count(), 5);
    await picker.getByRole('button', { name: '关闭', exact: true }).tap();
    await picker.waitFor({ state: 'detached' });
    await waitForFabFocus(page, 'close training picker');
    await coach.tap();
    await waitForRoute(page, 'ai-coach');
    const coachDock = await nav.boundingBox();
    assert.ok(coachDock);
    if (width <= 860) assert.ok(Math.abs(coachDock.width - Math.min(550, width - 28)) < 1.2, 'Coach uses full width dock without FAB');
    assert.equal(await fab.isVisible(), false);
    await today.tap();
    await waitForRoute(page, 'today');

    if (width === 390) {
        await fab.focus();
        await page.keyboard.press('Enter');
        await sheet.waitFor({ state: 'visible' });
        assert.equal(await sheet.evaluate(el => el.matches(':modal')), true);
        await sheet.locator('[data-quick-close]').tap();
        await sheet.waitFor({ state: 'hidden' });
        await waitForFabFocus(page, 'Enter–tap quick record');

        // Let the normal navigation flow move on, then probe a focus change
        // between dismissal and the controller's deferred restore frame.
        await nav.locator('[data-v7-page="records"]').tap();
        await waitForRoute(page, 'records');
        await today.tap();
        await waitForRoute(page, 'today');
        await fab.tap();
        await sheet.waitFor({ state: 'visible' });
        assert.equal(await sheet.evaluate(el => el.matches(':modal')), true);
        const focus = await page.evaluate(async () => {
            const button = /** @type {HTMLButtonElement|null} */ (document.querySelector('#quickRecordSheet [data-quick-close]'));
            const next = [...document.querySelectorAll('#today button')].find((node) =>
                !node.closest('[hidden], [inert], [aria-hidden="true"]') &&
                node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden'
            );
            if (!button || !(next instanceof HTMLElement)) return [false, false];
            button.click();
            next.focus();
            const moved = document.activeElement === next;
            for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
            return [moved, document.activeElement === next];
        });
        await sheet.waitFor({ state: 'hidden' });
        assert.deepEqual(focus, [true, true], 'deferred FAB restore must not steal newly chosen focus');
    }

    const scroll = await page.evaluate(() => {
        const main = document.getElementById('app');
        const shell = document.getElementById('appShell');
        const fade = main && getComputedStyle(main, '::after');
        const wave = /** @type {HTMLCanvasElement|null} */ (document.querySelector('#todayTideRoot canvas.tide-today-wave'));
        return {
            mainBottom: main?.getBoundingClientRect().bottom,
            shellBottom: shell?.getBoundingClientRect().bottom,
            padding: main ? getComputedStyle(main).paddingBottom : '',
            fade: fade?.content,
            feather: fade?.maskImage,
            passThrough: fade?.pointerEvents,
            waveDrawn: !!wave && wave.width >= 300 && wave.height >= 200 && wave.toDataURL().length > 8000
        };
    });
    assert.equal(scroll.padding, '0px', 'no reserved painted main strip');
    assert.ok(Math.abs(Number(scroll.mainBottom) - Number(scroll.shellBottom)) < 1.2, 'main reaches beneath dock');
    assert.equal(scroll.fade !== 'none', width <= 860, 'only bottom dock gets a feathered backdrop');
    assert.equal(scroll.waveDrawn, true, 'real Today canvas has a full-width drawing surface');
    if (width <= 860) {
        assert.match(scroll.feather || '', /linear-gradient/);
        assert.equal(scroll.passThrough, 'none', 'the fade does not intercept taps');
    }
}

async function verifyOldBlue(browser, origin) {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block', colorScheme: 'light'
    });
    try {
        await context.route('**/*', (route) => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
        const page = await context.newPage();
        const errors = /** @type {string[]} */ ([]);
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addInitScript(() => {
            const key = 'rehab_pro_theme_cfg';
            if (localStorage.getItem(key) === null) {
                localStorage.setItem(key, JSON.stringify({ mode: 'blue', seed: '#0061a4', colorMode: 'light' }));
            }
        });
        await page.goto(origin + '/index.html', { waitUntil: 'domcontentloaded' });
        await waitForRoute(page, 'today');
        await page.waitForFunction(() => document.documentElement.dataset.tidePreset === 'legacy');
        await page.locator('.tide-chrome__mode').tap();
        await page.waitForFunction(() => document.documentElement.dataset.themeMode === 'dark');
        assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('rehab_pro_theme_cfg') || '{}')),
            { mode: 'blue', seed: '#0061a4', colorMode: 'dark' });
        assert.equal(await page.evaluate(() => document.documentElement.dataset.tidePreset), 'legacy');
        await page.locator('.tide-chrome__appearance').tap();
        const theme = page.locator('#tideAppearanceDialog[open]');
        await theme.waitFor({ state: 'visible' });
        assert.equal(await theme.locator('#pfThemePreset_ocean').getAttribute('aria-pressed'), 'true');
        await theme.locator('#pfThemePreset_sage').tap();
        await page.waitForFunction(() => document.documentElement.dataset.tidePreset === 'sage' &&
            getComputedStyle(document.documentElement).getPropertyValue('--tide-nav-bg').trim() === '#2c2c24ed');
        assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('rehab_pro_theme_cfg') || '{}')),
            { mode: 'blue', seed: '#0061a4', colorMode: 'dark' });
        await theme.locator('#pfThemeSaveBtn').tap();
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('rehab_pro_theme_cfg') || '{}'));
        assert.deepEqual([saved.mode, saved.seed, saved.colorMode, saved.tide.id], ['tide', '#43674d', 'dark', 'sage']);
        assert.deepEqual(errors, []);
    } finally {
        await context.close();
    }
}

test('Tide shell matches the frozen Sage chrome and preserves production navigation', { timeout: 160000 }, async () => {
    const http = await serve();
    const { browser } = await launchAuditBrowser(loadPlaywright().chromium);
    try {
        for (const [width, height] of sizes) {
            const context = await browser.newContext({
                viewport: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: 'block', colorScheme: 'light'
            });
            try {
                await context.route('**/*', (route) => route.request().url().startsWith(http.origin + '/') ? route.continue() : route.abort());
                const reference = await context.newPage();
                await reference.goto(http.origin + referencePath, { waitUntil: 'load' });
                await reference.locator('#bar .brand').waitFor();
                await reference.waitForFunction(() => !!getComputedStyle(document.documentElement).getPropertyValue('--nav-bg').trim());
                await waitForStableChrome(reference, true);
                const frozenLight = await capture(reference, true);
                await reference.locator('#theme').tap();
                await reference.waitForFunction(() => document.documentElement.dataset.theme === 'dark' &&
                    getComputedStyle(document.documentElement).getPropertyValue('--nav-bg').trim() === '#2c2c24ed');
                await waitForStableChrome(reference, true);
                const frozenDark = await capture(reference, true);
                await reference.close();

                const errors = /** @type {string[]} */ ([]);
                const page = await context.newPage();
                page.on('pageerror', (error) => errors.push(error.message));
                await observeFirstPaint(page, width);
                await page.goto(http.origin + '/index.html', { waitUntil: 'domcontentloaded' });
                await waitForRoute(page, 'today');
                await waitForStableChrome(page);
                const firstPaint = await page.evaluate(() => (/** @type {ShellTestWindow} */ (window)).__tideFirstPaint?.stop());
                assert.ok(firstPaint?.samples > 0, 'first-frame viewport probe ran');
                assert.equal(firstPaint.maxOverflow, 0, `${width}x${height}: no horizontal overflow before mount`);
                assert.match(await page.title(), /训练|Rehab/);
                assert.ok(await page.locator('#today.page.active').isVisible());
                compareChrome(await capture(page, false), frozenLight, `${width}x${height} light`);

                const mode = page.locator('.tide-chrome__mode');
                await mode.tap();
                await page.waitForFunction(() => document.documentElement.dataset.themeMode === 'dark');
                await waitForStableChrome(page);
                compareChrome(await capture(page, false), frozenDark, `${width}x${height} dark`);

                await verifyShellInteraction(page, width);
                assert.deepEqual(errors, [], `${width}x${height} page errors`);
            } finally {
                await context.close();
            }
        }
        await verifyOldBlue(browser, http.origin);
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(() => resolve(undefined)));
    }
});

test('Profile deep links fill the Tide dock with the same five navigation buttons', { timeout: 90000 }, async () => {
    const http = await serve();
    const { browser } = await launchAuditBrowser(loadPlaywright().chromium);
    const pages = ['today', 'workout', 'records', 'ai-coach', 'profile'];
    const near = (observed, expected, detail) => assert.ok(Math.abs(observed - expected) < 1.2,
        detail + ': ' + observed + ' vs ' + expected);
    try {
        for (const [width, height] of sizes) {
            const context = await browser.newContext({
                viewport: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: 'block', colorScheme: 'light'
            });
            try {
                await context.route('**/*', (route) => route.request().url().startsWith(http.origin + '/') ? route.continue() : route.abort());
                const page = await context.newPage();
                const errors = /** @type {string[]} */ ([]);
                page.on('pageerror', (error) => errors.push(error.message));
                await observeFirstPaint(page, width);
                await page.goto(http.origin + '/index.html#/profile', { waitUntil: 'domcontentloaded' });
                await waitForRoute(page, 'profile');
                await waitForStableChrome(page);
                assert.equal(new URL(page.url()).hash, '#/profile');
                const paint = await page.evaluate(() => (/** @type {ShellTestWindow} */ (window)).__tideFirstPaint?.stop());
                assert.ok(paint?.samples > 0);
                assert.equal(paint.maxOverflow, 0);

                const nav = page.locator('#appShell .md-nav-rail');
                const fab = page.locator('#quickRecordFab');
                const tab = (route) => nav.locator('[data-v7-page="' + route + '"]');
                assert.equal(await page.locator('.md-nav-rail').count(), 1);
                assert.deepEqual(await nav.getByRole('button').evaluateAll((nodes) =>
                    nodes.map((node) => node.getAttribute('data-v7-page'))), pages);
                assert.deepEqual(await nav.locator('small').allTextContents(), ['今日', '训练', '记录', 'AI 教练', '我的']);
                assert.equal(await fab.count(), 1);
                assert.equal(await nav.locator('.v7-bottom-nav__indicator').count(), 1);

                const geometry = async (route, { safe = 0, bottom = 14 } = {}) => {
                    await waitForRoute(page, route);
                    await page.waitForFunction((name) => document.documentElement.dataset.activePage === name, route);
                    const noFab = route === 'profile' || route === 'ai-coach';
                    await fab.waitFor({ state: noFab ? 'hidden' : 'visible', timeout: 5000 });
                    await waitForStableChrome(page);
                    const { nav: dock, fab: button, lens, scrollWidth, viewportWidth } = await capture(page, false);
                    assert.ok(dock && button && lens);
                    assert.equal(scrollWidth, viewportWidth);
                    assert.equal(await fab.isVisible(), !noFab, route + ' FAB visibility');
                    assert.equal(await nav.locator('[aria-current="page"]').count(), 1);
                    assert.equal(await tab(route).getAttribute('aria-current'), 'page');
                    const selected = await tab(route).boundingBox();
                    assert.ok(selected);
                    near(lens.x + lens.width / 2, selected.x + selected.width / 2, route + ' active lens');
                    const hitTargets = await nav.getByRole('button').evaluateAll((nodes, minHeight) => nodes.map((node) => {
                        const r = node.getBoundingClientRect();
                        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                        return r.width >= 44 && r.height >= minHeight && hit?.closest('.nav-item') === node;
                    }), width <= 860 ? 44 : 39);
                    assert.deepEqual(hitTargets, [true, true, true, true, true]);

                    if (width <= 860) {
                        const slot = Math.min(550, width - 28 - 2 * safe);
                        near(dock.x, (width - slot) / 2, route + ' left safe margin');
                        near(height - dock.bottom, bottom, route + ' bottom safe clearance');
                        if (noFab) {
                            near(dock.width, slot, route + ' continuous width');
                            near(width - dock.right, dock.x, route + ' balanced margins');
                        } else {
                            near(dock.width, slot - 68, route + ' reserved FAB width');
                            near(button.width, 58, route + ' FAB size');
                            near(button.x - dock.right, 10, route + ' FAB gap');
                            near(width - button.right, dock.x, route + ' balanced split margins');
                        }
                    } else {
                        near(dock.width, 474, route + ' desktop dock width');
                        near(width - dock.right, dock.x, route + ' centered desktop dock');
                        assert.ok(dock.y >= 0 && dock.bottom < 80, 'desktop chrome must stay in the header');
                    }
                };

                await geometry('profile');
                if (width === 390) {
                    // Stress the production safe-area variables without claiming a simulated device notch.
                    await page.evaluate(() => {
                        document.documentElement.style.setProperty('--tide-inline-safe', '19px');
                        document.documentElement.style.setProperty('--tide-dock-offset', '37px');
                    });
                    await geometry('profile', { safe: 19, bottom: 37 });
                    await page.evaluate(() => {
                        document.documentElement.style.removeProperty('--tide-inline-safe');
                        document.documentElement.style.removeProperty('--tide-dock-offset');
                    });
                }

                await tab('profile').focus();
                await page.keyboard.press('ArrowRight');
                assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-v7-page')), 'today');
                assert.equal(await tab('profile').getAttribute('aria-current'), 'page', 'roving focus does not switch routes');
                await page.keyboard.press('Enter');
                await geometry('today');
                for (const route of ['workout', 'ai-coach', 'profile']) {
                    await tab(route).tap();
                    await geometry(route);
                }
                assert.deepEqual(errors, []);
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(() => resolve(undefined)));
    }
});
