// @ts-nocheck
import assert from 'node:assert/strict';
import { tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const origin = 'http://127.0.0.1:38642';
const key = 'rehab_pro_theme_cfg', namedKey = 'rehab.tide.v3x.customThemes';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.mjs': 'text/javascript',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const inline = '#profileTideRoot [data-tide-appearance]';
const open = p => tapProfileEntry(p, 'appearance');
const press = (p, id) => p.locator('#' + id).tap();
const settle = async p => {
    await p.waitForFunction(() => !window.navStack?._suppress);
    await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
};
const setValue = async (p, id, value) => {
    const node = p.locator('#' + id);
    await node.evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, value);
};
const saved = p => p.evaluate(({ key, namedKey }) => ({
    current: JSON.parse(localStorage.getItem(key)), writes: window.__paletteWrites,
    named: JSON.parse(localStorage.getItem(namedKey) || '[]')
}), { key, namedKey });

async function geometry(page) {
    return page.evaluate(() => {
        const q = id => document.getElementById(id);
        const tile = q('pfThemePreset_ocean');
        const preview = q('pfThemeCancelBtn').closest('.ta-card,.pfCard');
        const bounds = node => {
            const rect = node.getBoundingClientRect();
            const css = getComputedStyle(node);
            return { x: rect.left, y: rect.top, w: rect.width, h: rect.height,
                ink: css.color, bg: css.backgroundColor, font: css.fontSize, radius: css.borderRadius };
        };
        return [preview, q('pfThemeCancelBtn'), q('pfThemeSaveBtn'), q('pfThemeMode_dark'), tile, tile.querySelector('i'),
            ...tile.querySelectorAll('i b'), q('pfThemeWell_inlay'), q('pfThemeSeedHex'), q('pfThemeRange_blur')].map(bounds);
    });
}

async function scene(browser, width, height, reference) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true,
        colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
    const p = await context.newPage();
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error' && !m.text().includes('kaspersky')) errors.push(m.text()); });
    p.setDefaultTimeout(9500);
    await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        const name = url.pathname.slice(1) || 'index.html';
        if (url.origin !== origin || name.split('/').some(part => part.startsWith('.'))) {
            if (!url.hostname.includes('kaspersky')) errors.push('outbound ' + url.origin);
            return route.abort();
        }
        try {
            return route.fulfill({ body: await readFile(name), contentType: mime[path.extname(name)] || 'application/octet-stream' });
        } catch { return route.fulfill({ status: 404 }); }
    });
    await p.addInitScript(key => {
        localStorage.setItem('storageVersion', '4');
        window.__paletteWrites = 0;
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (name, value) {
            if (this === localStorage && name === key) window.__paletteWrites++;
            return set.call(this, name, value);
        };
    }, key);
    try {
        await p.goto(origin + (reference ? '/docs/rehab-today-tide/profile.html?section=appearance' : '/#/profile'));
        assert.ok(await p.title());
        if (!reference) await open(p);
        await press(p, 'pfThemePreset_ocean');
        await press(p, 'pfThemeMode_dark');
        await settle(p);
        await p.screenshot({ path: '.tmp/tide-appearance/' + (reference ? 'ref' : 'prod') + width + '.png' });
        const measurements = await geometry(p);
        if (!reference) {
            assert.equal(await p.locator('#themeSheet, .theme-swatch, .ta-studio .md-btn, .ta-studio .md-field').count(), 0);
            assert.equal(await p.locator(inline + ' .ta-swatch').count(), 6);
            assert.equal(await p.locator(inline + ' .ta-sample').count(), 6);
            assert.equal(await p.locator(inline + ' .ta-well').count(), 6);
            assert.equal(await p.locator(inline + ' input[type=range]').count(), 3);
            assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
            assert.deepEqual(await saved(p), { current: null, named: [], writes: 0 });
            await press(p, 'pfThemeCancelBtn');
            assert.deepEqual(await saved(p), { current: null, named: [], writes: 0 });
            assert.equal(await p.evaluate(() => document.documentElement.style.getPropertyValue('--tide-mist')), '');
            await press(p, 'pfThemeOpenDialogBtn');
            await p.locator('#tideAppearanceDialog[open]').waitFor();
            await press(p, 'pfThemePreset_amber');
            assert.equal(await p.locator('[data-tide-appearance]').count(), 1);
            await p.keyboard.press('Escape');
            await p.locator('#tideAppearanceDialog').waitFor({ state: 'detached' });
            await settle(p);
            assert.equal(await p.locator(inline).count(), 1);
            assert.deepEqual(await saved(p), { current: null, named: [], writes: 0 });
            if (width === 390) await transactions(p);
            if (width === 820) await exits(p);
        }
        assert.deepEqual(errors, []);
        return measurements;
    } finally { await context.close(); }
}

async function transactions(p) {
    await press(p, 'pfThemePreset_forest');
    await press(p, 'pfThemeMode_light');
    await setValue(p, 'pfThemeWell_inlay', '#d8ebd0');
    await press(p, 'pfThemeMode_dark');
    assert.notEqual(await p.locator('#pfThemeWell_inlay').inputValue(), '#d8ebd0');
    await setValue(p, 'pfThemeSeedHex', '#2b58a8');
    await p.getByRole('button', { name: '仅改主色并保留手工 6 色' }).tap();
    await settle(p);
    await setValue(p, 'pfThemeRange_chroma', '80');
    await setValue(p, 'pfThemeRange_opacity', '24');
    await setValue(p, 'pfThemeRange_blur', '20');
    await p.locator('#pfCustomThemeNameInp').fill('我的森林');
    await press(p, 'pfSaveCustomThemeBtn');
    let result = await saved(p);
    assert.equal(result.current, null);
    assert.equal(result.named[0].cfg.light.inlay, '#d8ebd0');
    assert.equal(result.named[0].cfg.dark.seed, '#2b58a8');
    assert.equal(result.named[0].cfg.opacity, 76);
    assert.equal(result.named[0].cfg.chroma, 80);
    assert.equal(result.named[0].cfg.blur, 20);
    await press(p, 'pfThemeSaveBtn');
    result = await saved(p);
    assert.equal(result.writes, 1);
    const original = result.current.tideLibrary.forest;
    const id = result.named[0].id;
    await press(p, 'pfCustomThemeApply_' + id);
    await setValue(p, 'pfThemeWell_ink', '#f1dfc0');
    await press(p, 'pfThemeSaveBtn');
    await press(p, 'pfCustomThemeRename_' + id);
    await p.locator('#pfRenameThemeInp').fill('另存森林');
    await press(p, 'pfRenameThemeSaveBtn');
    await settle(p);
    await press(p, 'pfCustomThemeDup_' + id);
    result = await saved(p);
    assert.equal(result.named.length, 2);
    assert.equal(result.named[0].name, '另存森林 副本');
    assert.equal(result.named[1].cfg.dark.ink, '#f1dfc0');
    assert.deepEqual(result.current.tideLibrary.forest, original);
    await press(p, 'pfCustomThemeDel_' + id);
    result = await saved(p);
    assert.deepEqual(result.current.tide, original);
    assert.equal(result.current.activeCustomId, null);
    await p.reload();
    await p.waitForFunction(() => document.documentElement.dataset.tidePreset === 'forest');
    assert.equal(await p.evaluate(() => document.documentElement.style.getPropertyValue('--tide-blur')), '20px');
    assert.equal((await saved(p)).writes, 0);
}

async function exits(p) {
    await press(p, 'pfThemePreset_amber');
    await p.evaluate(() => history.back());
    await p.locator(inline).waitFor({ state: 'detached' });
    await settle(p);
    assert.equal((await saved(p)).writes, 0);
    await p.locator('[data-v7-page="today"]').tap();
    await p.locator('.tide-chrome__appearance').tap();
    await p.locator('#tideAppearanceDialog[open]').waitFor();
    await press(p, 'pfThemePreset_graphite');
    await p.evaluate(() => history.back());
    await p.locator('#tideAppearanceDialog').waitFor({ state: 'detached' });
    await settle(p);
    assert.equal((await saved(p)).writes, 0);
    assert.equal(await p.evaluate(() => document.activeElement?.classList.contains('tide-chrome__appearance')), true);
}

for (const [width, height] of [[390,844],[531,1213],[820,1180],[1180,820]]) {
    test('Tide appearance matches frozen theme editor and real controls at ' + width, { timeout: 65000 }, async () => {
        const { browser } = await launchAuditBrowser(chromium);
        try {
            const expected = await scene(browser, width, height, true);
            const actual = await scene(browser, width, height, false);
            for (const [i, box] of expected.entries()) {
                for (const [key, value] of Object.entries(box)) {
                    const got = actual[i][key];
                    if (typeof value === 'string') assert.equal(got, value, 'item ' + i + ' ' + key);
                    else assert.ok(Math.abs(got - value) <= 1, 'item ' + i + ' ' + key + ' ' + got + ' vs ' + value);
                }
            }
        } finally { await browser.close(); }
    });
}
