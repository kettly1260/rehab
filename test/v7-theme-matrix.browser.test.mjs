// @ts-nocheck
/* global theme */
import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(root, '../../..');
const evidenceRoot = path.join(root, '.tmp', 'v7-theme-matrix');

const pages = [
    { id: 'today', root: '#today', surface: '.tide-today-content', cta: '.tide-today-primary' },
    { id: 'workout', root: '#workout', surface: '.tw-content', cta: '#playBtn' },
    { id: 'records', root: '#records', surface: '.tr-content.tr-card' },
    { id: 'ai-coach', root: '#ai-coach', surface: '.tc-welcome', cta: '#adviceSendBtn' },
    { id: 'profile', root: '#profile', surface: '.tide-profile-identity' }
];

async function freePort() {
    return await new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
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
            const info = await stat(resolved);
            if (!resolved.startsWith(root) || !info.isFile()) throw new Error('not found');
            res.writeHead(200, { 'content-type': mimeFor(resolved), 'cache-control': 'no-store' });
            createReadStream(resolved).pipe(res);
        } catch {
            res.writeHead(404);
            res.end('Not found');
        }
    });
    const port = await freePort();
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
    return { server, base: `http://127.0.0.1:${port}` };
}

function loadPlaywright() {
    const candidates = [
        path.join(root, 'node_modules', 'playwright', 'package.json'),
        path.join(repoRoot, 'node_modules', 'playwright', 'package.json')
    ];
    for (const pkg of candidates) {
        if (!existsSync(pkg)) continue;
        return createRequire(pkg)('playwright');
    }
    return createRequire(path.join(root, 'package.json'))('playwright');
}

async function snapshot(page, config) {
    return await page.evaluate(({ rootSelector, surfaceSelector, ctaSelector }) => {
        // Measure computed CSS colors as painted, including transparent material and
        // gradient stops, rather than treating transparent black as an opaque background.
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('color sampling canvas unavailable');
        const parseColor = value => {
            if (!CSS.supports('color', value)) throw new Error('unparseable computed color: ' + value);
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = value;
            ctx.fillRect(0, 0, 1, 1);
            return Array.from(ctx.getImageData(0, 0, 1, 1).data);
        };
        const over = (fg, bg) => {
            const alpha = fg[3] / 255;
            return [0, 1, 2].map(i => fg[i] * alpha + bg[i] * (1 - alpha)).concat(255);
        };
        const luminance = rgb => {
            const channel = rgb.slice(0, 3).map(item => {
                const n = item / 255;
                return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * channel[0] + 0.7152 * channel[1] + 0.0722 * channel[2];
        };
        const contrast = (fg, bg) => {
            const la = luminance(over(fg, bg));
            const lb = luminance(bg);
            return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
        };
        const layers = value => {
            let depth = 0, offset = 0;
            const result = [];
            for (let i = 0; i < value.length; i++) {
                if (value[i] === '(') depth++;
                if (value[i] === ')') depth--;
                if (value[i] === ',' && depth === 0) {
                    result.push(value.slice(offset, i).trim()); offset = i + 1;
                }
            }
            result.push(value.slice(offset).trim());
            return result;
        };
        const painted = node => {
            const ancestors = [];
            for (let current = node; current; current = current.parentElement) ancestors.unshift(current);
            let colors = [[255, 255, 255, 255]];
            const unique = values => [...new Map(values.map(v => [v.map(n => n.toFixed(4)).join(','), v])).values()];
            for (const ancestor of ancestors) {
                const style = getComputedStyle(ancestor);
                const base = parseColor(style.backgroundColor);
                colors = base[3] === 255 ? [base] : unique(colors.map(bg => over(base, bg)));
                for (const layer of layers(style.backgroundImage).reverse()) {
                    if (layer === 'none') continue;
                    if (!/^(?:repeating-)?(?:linear|radial|conic)-gradient\(/.test(layer)) {
                        throw new Error('unsupported painted surface image: ' + layer.slice(0, 100));
                    }
                    // Computed gradient stops are emitted as rgb/rgba/color() values.
                    const stops = [...layer.matchAll(/(?:rgba?|color)\([^()]+\)/g)].map(m => parseColor(m[0]));
                    if (!stops.length) throw new Error('gradient has no computed stops');
                    const points = [...stops];
                    for (let i = 1; i < stops.length; i++) {
                        for (const t of [0.25, 0.5, 0.75]) points.push(stops[i - 1].map((v, j) => v + (stops[i][j] - v) * t));
                    }
                    colors = unique(points.flatMap(fg => fg[3] === 255 ? [fg] : colors.map(bg => over(fg, bg))));
                }
            }
            return colors;
        };
        const rootNode = document.querySelector(rootSelector);
        const surface = rootNode?.querySelector(surfaceSelector);
        const cta = ctaSelector ? rootNode?.querySelector(ctaSelector) : null;
        const indicator = document.querySelector('.v7-bottom-nav__indicator');
        const rootStyle = getComputedStyle(document.documentElement);
        const surfaceStyle = surface ? getComputedStyle(surface) : null;
        const material = (node) => {
            if (!node) return '';
            const style = getComputedStyle(node);
            return style.backgroundColor + ' | ' + style.backgroundImage;
        };
        const dangerProbe = document.createElement('span');
        dangerProbe.style.color = 'var(--v7-danger)';
        dangerProbe.style.position = 'fixed';
        dangerProbe.style.visibility = 'hidden';
        document.body.appendChild(dangerProbe);
        const dangerColor = getComputedStyle(dangerProbe).color;
        dangerProbe.remove();
        const backgrounds = surface ? painted(surface) : [];
        const foreground = surfaceStyle ? parseColor(surfaceStyle.color) : null;
        return {
            primary: rootStyle.getPropertyValue('--md-sys-primary').trim(),
            mode: document.documentElement.dataset.themeMode || document.documentElement.getAttribute('data-theme-mode'),
            surfaceBg: backgrounds.map(rgb => 'rgb(' + rgb.slice(0, 3).map(Math.round).join(', ') + ')').join(' | '),
            surfaceColor: surfaceStyle?.color || '',
            surfaceContrast: foreground && backgrounds.length ? Math.min(...backgrounds.map(bg => contrast(foreground, bg))) : null,
            dangerColor,
            indicatorBg: material(indicator),
            ctaBg: material(cta),
            navCurrent: document.querySelector('.nav-item[aria-current="page"]')?.dataset.v7Page || '',
            overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth,
            surfaceVisible: !!surface?.getClientRects().length,
            effectAudit: window.rehabV7.effects.audit()
        };
    }, { rootSelector: config.root, surfaceSelector: config.surface, ctaSelector: config.cta || '' });
}

test('all five Tide pages keep neutral surfaces and responsive accents in light and dark themes', { timeout: 45000 }, async () => {
    await mkdir(evidenceRoot, { recursive: true });
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    try {
        await Promise.all(pages.map(async (config) => {
            const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
            const page = await context.newPage();
            const errors = [];
            page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
            try {
                await page.goto(`${http.base}/index.html#/${config.id}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await page.waitForFunction((target) => window.rehabV7?.lifecycle?.activeId === target, config.id, { timeout: 45000 });
                await page.waitForSelector(`${config.root} ${config.surface}`, { timeout: 30000 });
                await page.evaluate((selector) => {
                    const rootNode = document.querySelector(selector);
                    if (rootNode) rootNode.scrollTop = 0;
                    theme.setPreset('green');
                    theme.setMode('light');
                }, config.root);
                await page.waitForTimeout(650);
                const light = await snapshot(page, config);

                await page.evaluate(() => { theme.setCustom('#b63868'); theme.setMode('dark'); });
                await page.waitForTimeout(650);
                const dark = await snapshot(page, config);
                await page.screenshot({ path: path.join(evidenceRoot, `${config.id}-rose-dark-390x844.png`), fullPage: false });

                assert.equal(light.mode, 'light');
                assert.equal(dark.mode, 'dark');
                assert.equal(light.navCurrent, config.id);
                assert.equal(dark.navCurrent, config.id);
                assert.equal(light.surfaceVisible, true);
                assert.equal(dark.surfaceVisible, true);
                assert.ok(light.overflow <= 1, `${config.id} light overflow=${light.overflow}`);
                assert.ok(dark.overflow <= 1, `${config.id} dark overflow=${dark.overflow}`);
                assert.notEqual(light.primary, dark.primary, `${config.id} accent did not change`);
                assert.notEqual(light.indicatorBg, dark.indicatorBg, `${config.id} nav indicator did not follow accent`);
                assert.notEqual(light.surfaceBg, light.primary, `${config.id} light surface collapsed into accent`);
                assert.notEqual(dark.surfaceBg, dark.primary, `${config.id} dark surface collapsed into accent`);
                assert.notEqual(light.surfaceColor, light.surfaceBg, `${config.id} light text/surface collapsed`);
                assert.notEqual(dark.surfaceColor, dark.surfaceBg, `${config.id} dark text/surface collapsed`);
                assert.ok(light.surfaceContrast >= 4.5, `${config.id} light contrast=${light.surfaceContrast}`);
                assert.ok(dark.surfaceContrast >= 4.5, `${config.id} dark contrast=${dark.surfaceContrast}`);
                assert.notEqual(light.dangerColor, light.primary, `${config.id} light semantic danger collapsed into accent`);
                assert.notEqual(dark.dangerColor, dark.primary, `${config.id} dark semantic danger collapsed into accent`);
                if (config.cta) assert.notEqual(light.ctaBg, dark.ctaBg, `${config.id} primary action did not follow accent`);
                assert.equal(light.effectAudit?.nestedBackdropCandidates, 0);
                assert.equal(dark.effectAudit?.nestedBackdropCandidates, 0);
                assert.ok(light.effectAudit?.visibleBackdropCandidates <= 2);
                assert.ok(dark.effectAudit?.visibleBackdropCandidates <= 2);
                assert.deepEqual(errors, []);
            } finally {
                await context.close();
            }
        }));
    } finally {
        await browser.close();
        await new Promise((resolve) => http.server.close(resolve));
    }
});
