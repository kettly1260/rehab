// @ts-nocheck
/**
 * Manual visual rejection gate. From the Rehab root:
 *   git worktree add --detach ../rehab-v512 e4b8edb
 *   node test/tide-visual-rejection.manual.mjs
 * Or pass --baseline-dir PATH, or explicitly --baseline-url HTTP_URL for a live v512.
 * To focus: --case appearance,ai-tasks or --width 531.
 * Local comparison origins are Playwright-intercepted: no app server/publish, no sync or AI.
 */
import assert from 'node:assert/strict';
import { tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const knownBadRevision = 'e4b8edb';
const argv = process.argv.slice(2);
const arg = key => argcValue(argv.indexOf(key));
function argcValue(i) { return i < 0 ? null : (assert.ok(argv[i + 1], 'Missing value for ' + argv[i]), argv[i + 1]); }
const explicitUrl = arg('--baseline-url');
const baselineDir = path.resolve(arg('--baseline-dir') || path.join(root, '..', 'rehab-v512'));
const bad = explicitUrl ? new URL(explicitUrl).origin : 'http://127.0.0.1:38652';
const live = 'http://127.0.0.1:38651';
if (explicitUrl) assert.ok(/^https?:\/\//.test(bad), 'baseline URL must use HTTP or HTTPS');
else {
    let commit;
    try { commit = execFileSync('git', ['-C', baselineDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); }
    catch { throw Error('No local v512 worktree. Run git worktree add --detach ../rehab-v512 e4b8edb, or pass --baseline-dir / --baseline-url.'); }
    assert.ok(commit.startsWith(knownBadRevision), 'The baseline must be the known-bad v512 commit');
    assert.equal(execFileSync('git', ['-C', baselineDir, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim(),
        '', 'The baseline worktree must be clean');
}

const out = path.join(root, '.tmp', 'tide-visual-rejection');
await mkdir(out, { recursive: true });
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const cases = {
    appearance: { family: 'profile', frozen: 'profile.html?section=appearance', baseline: '#profileTideRoot .tide-profile-card button',
        candidate: '#profileTideRoot [data-tide-appearance] #pfThemePreset_ocean', original: '#pfThemePreset_ocean' },
    'ai-tasks': { family: 'profile', frozen: 'profile.html?section=ai-tasks', baseline: '#profileTideRoot #aiTaskSettingsMatrix',
        candidate: '#profileTideRoot [data-profile-task-routes] #pfChangeGlobalDefaultBtn', original: '#pfChangeGlobalDefaultBtn' },
    picker: { family: 'workout', frozen: 'workout.html', baseline: '.tu-task-shell[data-testid="training-task-shell"]',
        candidate: 'dialog.tide-action-picker[open]', original: 'dialog#quickSheet[open]' },
    cardio: { family: 'workout', frozen: 'workout.html', baseline: '#workout .cardio-card',
        candidate: '#workout #twCardio', original: '.wkCardioBox' },
    records: { family: 'records', frozen: 'records.html?lens=overview&profile=empty', baseline: '#recordsTideRoot .tr-card',
        candidate: '#recordsTideRoot .tr-card.tr-content', original: '#rcContent' }
};
const specs = arg('--case') ? arg('--case').split(',') : Object.keys(cases);
for (const name of specs) assert.ok(cases[name], 'Unknown scene: ' + name);
const widthArg = arg('--width');
const viewportHeight = new Map([[390, 844], [531, 1213], [820, 1180], [1180, 820]]);
if (widthArg) assert.ok(viewportHeight.has(Number(widthArg)), 'Use viewport width 390, 531, 820 or 1180');
const sizes = widthArg ? [[Number(widthArg), viewportHeight.get(Number(widthArg))]] : [[390, 844], [820, 1180]];

async function enter(page, kind, name, spec, original) {
    if (spec.family === 'profile' && kind !== 'frozen') {
        if (await page.locator('[data-profile-category]').count()) await tapProfileEntry(page, name);
        else await page.locator('#profileTideRoot [data-profile-entry="' + name + '"]').first().tap();
    }
    if (name === 'ai-tasks' && kind === 'frozen') {
        // Only the reference's in-memory demo state: match an unconfigured production browser.
        await page.evaluate(() => {
            const app = window.ProfileApp;
            app.state.ai.globalDefault = null;
            app.state.ai.taskRoutes = {};
            app.render();
        });
    }
    if (name === 'picker') {
        if (kind === 'frozen') await page.getByRole('button', { name: '+ 添加', exact: true }).tap();
        else {
            await page.waitForFunction(() => window.data?._readyState === 'ready' && window.trainingUi?.openActionPicker);
            // Match the reference's populated, scrollable library without persisting test data.
            await page.evaluate(length => {
                const db = window.data.db;
                db.actions = Array.from({ length }, (_, i) => ({
                    id: 'visual-acceptance-' + i, name: '合成验收动作 ' + (i + 1), nature: 'strength',
                    phase: 'main', work: 0, sets: 2, reps: 8, repRest: 0, actionRest: 30, groupRest: 0,
                    libOnly: true, deleted: false, updatedAt: Date.now()
                }));
            }, original.rows);
            await page.locator('#workout .tw-queue [data-tw="add"]').tap();
        }
    } else if (name === 'cardio') {
        await page.locator(kind === 'frozen' ? '#modeSegment [data-mode="cardio"]' : '#workout [data-tw-mode="cardio"]').tap();
        const field = page.locator(kind === 'frozen' ? '.wkCardioBox' : kind === 'v512' ? '#workout .cardio-card' : '#twCardio');
        await field.waitFor();
        await field.getByRole('spinbutton').nth(0).fill('70');
        await field.getByRole('spinbutton').nth(1).fill('30');
    }
}
async function scan(page, kind, name, spec) {
    const selector = kind === 'frozen' ? spec.original : kind === 'v512' ? spec.baseline : spec.candidate;
    await page.locator(selector).first().waitFor({ state: 'visible' });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    return page.evaluate(({ kind, name, spec, selector }) => {
        const count = s => document.querySelectorAll(s).length;
        const visible = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        const node = document.querySelector(selector);
        const rect = el => {
            const b = el.getBoundingClientRect();
            return [b.x, b.y, b.width, b.height].map(x => Math.round(x * 100) / 100);
        };
        const candidate = document.querySelector(spec.candidate);
        const openDialogs = count('dialog[open]');
        const evidence = { node: rect(node), candidate: !!candidate, oldBuild: document.querySelector('#tide-preview-build')?.textContent,
            overflow: document.documentElement.scrollWidth > innerWidth, openDialogs };
        let gate = false, reason = '';
        if (name === 'appearance') {
            evidence.presets = count('[id^="pfThemePreset_"]');
            evidence.legacy = count('#themeSheet, .theme-sheet-card');
            evidence.launcher = [...document.querySelectorAll('#profileTideRoot .tide-profile-card button')].some(x => x.textContent.includes('打开主题设置'));
            gate = evidence.presets === 6 && !evidence.legacy && !openDialogs && (kind === 'frozen' || !!candidate);
            reason = 'requires direct six-preset editor, not a launcher or legacy dialog';
        } else if (name === 'ai-tasks') {
            evidence.rows = count('.pfListRow[id^="pfTaskRow_"]');
            evidence.legacy = count('#aiTaskSettingsMatrix');
            evidence.card = rect(node.closest('.pfCard') || node);
            gate = evidence.rows === 15 && !evidence.legacy && !openDialogs && (kind === 'frozen' || !!candidate);
            reason = 'requires compact 15-row task routing, not legacy settings matrix';
        } else if (name === 'picker') {
            evidence.rows = node.querySelectorAll(kind === 'frozen' ? '#sheet .option' : '[data-choice-id]').length;
            evidence.legacy = count('.tu-task-shell[data-testid="training-task-shell"]');
            evidence.close = [...node.querySelectorAll('[aria-label="关闭"]')].filter(visible).length;
            evidence.back = [...node.querySelectorAll('[aria-label="返回"]')].filter(visible).length;
            evidence.search = !!node.querySelector('input[type="search"]');
            gate = node.tagName === 'DIALOG' && node.open && evidence.close === 1 && evidence.back === 0 && evidence.search && !evidence.legacy;
            reason = 'requires actual native Tide Add dialog with search, one close and no initial back action';
        } else if (name === 'cardio') {
            evidence.legacy = count('#workout .cardio-card');
            evidence.chips = node.querySelectorAll(kind === 'frozen' ? '.tideChip' : '[data-tw-cardio]').length;
            evidence.metrics = [...node.querySelectorAll(kind === 'frozen' ? '#cardioMetricsBox strong' : '.tw-cardio-metrics strong')].map(x => x.textContent);
            gate = evidence.chips === 10 && evidence.metrics.join('/') === '3.5/123 kcal/20 秒' && !evidence.legacy;
            reason = 'requires ten project chips and three inline metrics, not the legacy separate cardio card';
        } else if (name === 'records') {
            evidence.cards = count('#recordsTideRoot .tr-card');
            const quick = [...document.querySelectorAll(kind === 'frozen' ? '.rcQuickRow button' : '#recordsTideRoot .tr-hero .tr-quick')]
                .map(el => el.getBoundingClientRect());
            evidence.days = count(kind === 'frozen' ? '.rcTwoWeekGrid button' : '#recordsTideRoot .tr-rhythm button');
            evidence.alignedQuick = Math.max(...quick.map(box => box.top)) < Math.min(...quick.map(box => box.bottom)) &&
                quick.every((box, i) => i === 0 || box.left > quick[i - 1].left);
            evidence.quick = quick.length;
            evidence.alignment = (kind === 'frozen'
                ? ['#rcLensSeg', '#rcDateStrip', '#rcHero', '.rcHeroHead', '.rcQuickRow']
                : ['.tr-tabs', '.tr-date', '.tr-hero', '.tr-hero-head', '.tr-quick-row'])
                .map(s => document.querySelector(s)).map(el => el ? rect(el) : null);
            gate = (kind === 'frozen' || evidence.cards === 1 && !!candidate) && evidence.quick === 4 && evidence.alignedQuick && evidence.days === 14;
            reason = 'requires a shared paper, four quick actions on one row and 14-day rhythm, not individual white cards';
        }
        return { ...evidence, gate, reason };
    }, { kind, name, spec, selector });
}
async function scene(browser, width, height, kind, name, spec, original) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme: 'light',
        reducedMotion: 'reduce', serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(18000);
    await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const origin = kind === 'v512' ? bad : live;
        if (url.origin !== origin || request.method() !== 'GET') return route.abort();
        if (kind === 'v512' && explicitUrl) return route.continue();
        const dir = kind === 'v512' ? baselineDir : root;
        const rel = decodeURIComponent(url.pathname.slice(1) || 'index.html');
        if (rel.split('/').some(part => part.startsWith('.'))) return route.abort();
        const file = path.resolve(dir, rel);
        if (path.relative(dir, file).startsWith('..')) return route.abort();
        try { return route.fulfill({ body: await readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' }); }
        catch { return route.fulfill({ status: 404 }); }
    });
    await page.addInitScript(() => localStorage.setItem('storageVersion', '4'));
    try {
        const href = kind === 'frozen' ? live + '/docs/rehab-today-tide/' + spec.frozen
            : (kind === 'v512' ? bad : live) + '/#/' + spec.family;
        assert.equal((await page.goto(href, { waitUntil: 'domcontentloaded' })).status(), 200);
        await enter(page, kind, name, spec, original);
        const evidence = await scan(page, kind, name, spec);
        await page.screenshot({ path: path.join(out, name + '-' + width + '-' + kind + '.png') });
        if (kind === 'v512' && explicitUrl) assert.ok(evidence.oldBuild?.includes(knownBadRevision), 'unexpected baseline build');
        assert.equal(evidence.gate, kind !== 'v512', JSON.stringify(evidence));
        assert.equal(evidence.overflow, false);
        assert.deepEqual(errors, []);
        console.log(kind === 'v512' ? 'REJECT' : 'ACCEPT', name, width, kind, JSON.stringify(evidence));
        return evidence;
    } finally { await context.close(); }
}
const { browser } = await launchAuditBrowser(chromium);
const visualDeviations = [];
try {
    for (const [width, height] of sizes) for (const name of specs) {
        const spec = cases[name];
        const original = await scene(browser, width, height, 'frozen', name, spec);
        const result = await scene(browser, width, height, 'candidate', name, spec, original);
        await scene(browser, width, height, 'v512', name, spec, original);
        const oldBounds = original.card || original.node;
        const newBounds = result.card || result.node;
        for (const i of [0, 1, 2]) if (Math.abs(oldBounds[i] - newBounds[i]) > 5)
            visualDeviations.push(name + ' geometry ' + width + '/' + i + ': ' + JSON.stringify({ oldBounds, newBounds }));
    }
    assert.deepEqual(visualDeviations, [], 'Geometry does not match the frozen screen');
} finally { await browser.close(); }
