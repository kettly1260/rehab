// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { collectMaterialSymbolNames, extractFromContent } from '../scripts/collect-icons.mjs';

test('Material Symbols collector captures dynamic status maps and order tuples', () => {
    const icons = extractFromContent(`
        const meta = value => ({
            official: ['account_tree', 'Official'],
            database: ['database', 'Database'],
            vision: ['photo_camera', 'Vision']
        }[value]?.reduce((out, value, index) => ({ ...out, [index ? 'label' : 'icon']: value }), {}));
        const icon = name => '<span class="material-symbols-rounded">' + name + '</span>';
        for (const [symbol, label, delta] of [['arrow_upward', 'Up', -1], ['arrow_downward', 'Down', 1]]) icon(symbol);
        icon('tune');
    `);
    for (const name of ['account_tree', 'database', 'photo_camera', 'arrow_upward', 'arrow_downward', 'tune']) {
        assert.equal(icons.has(name), true, name);
    }
});

test('production icon subset does not include prototype or test ligatures', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'rehab-symbols-'));
    try {
        const icon = name => `<span class="material-symbols-rounded">${name}</span>`;
        writeFileSync(path.join(root, 'index.html'), icon('accessibility_new'));
        for (const dir of ['docs', '.tmp', 'test']) {
            mkdirSync(path.join(root, dir));
            writeFileSync(path.join(root, dir, 'mock.html'), icon('prototype_only'));
        }
        assert.deepEqual(collectMaterialSymbolNames(root, ['check']), ['accessibility_new', 'check']);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('committed Material Symbols lists are sorted, unique, and synchronized', () => {
    const lines = readFileSync(new URL('../build/icons.txt', import.meta.url), 'utf8').trim().split(/\r?\n/);
    const csv = readFileSync(new URL('../build/icons.csv', import.meta.url), 'utf8').trim();
    const bundled = readFileSync(new URL('../assets/material-symbols-icons.txt', import.meta.url), 'utf8').trim();
    const allowlist = readFileSync(new URL('../scripts/icons-allowlist.txt', import.meta.url), 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
    assert.deepEqual(lines, [...new Set(lines)].sort());
    assert.equal(csv, lines.join(','));
    assert.equal(bundled, csv);
    for (const name of ['account_tree', 'database', 'photo_camera', 'arrow_upward', 'arrow_downward']) assert.ok(lines.includes(name), name);
    for (const name of ['arrow_upward', 'arrow_downward']) assert.ok(allowlist.includes(name), `allowlist:${name}`);
});


test('Material Symbols font cache key follows the application release', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const css = readFileSync(new URL('../css-src/02-base.css', import.meta.url), 'utf8');
    const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
    const version = html.match(/const releaseVersion = ['"](\d+)['"]/)?.[1];
    assert.ok(version, 'release version');
    assert.match(html, new RegExp(`assets/material-symbols-rounded\\.woff2\\?v=${version}["']`));
    assert.match(css, new RegExp(`material-symbols-rounded\\.woff2\\?v=${version}["']`));
    assert.match(sw, new RegExp(`['"]assets/material-symbols-rounded\\.woff2\\?v=${version}['"]`));
});

test('Material Symbols collector does not treat conditional category tuples as icon maps', () => {
    const icons = extractFromContent(`
        const icon = name => '<span class="material-symbols-rounded">' + name + '</span>';
        const category = type => type === 'cardio' ? ['cardio', 'Aerobic'] : ['training', 'Training'];
        const badges = { training: ['fitness_center', 'Training'], rehab: ['monitor_heart', 'Rehab'] };
    `);
    assert.ok(icons.has('fitness_center'));
    assert.ok(icons.has('monitor_heart'));
    assert.equal(icons.has('training'), false);
});
