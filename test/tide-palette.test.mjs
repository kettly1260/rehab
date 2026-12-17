import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { presets, groups, tokens } from '../src/features/profile/tide-palette.js';

test('Tide authored light/dark colours match the frozen palette, including manual extremes', () => {
    const context = /** @type {any} */ ({});
    runInNewContext(readFileSync(new URL('../docs/rehab-today-tide/palette.js', import.meta.url), 'utf8'), context);
    const reference = context.RehabPalette;
    assert.deepEqual(Object.keys(presets), ['forest', 'ocean', 'sage', 'graphite', 'amber', 'lavender']);
    assert.equal(JSON.stringify(presets), JSON.stringify(reference.presets));
    for (const preset of Object.values(presets)) for (const dark of [true, false]) {
        for (const patch of [{}, { seed: '#102b63', chroma: 80, opacity: 55, blur: 13 },
            { dark: { paper: '#ffffff', ink: '#000000' }, light: { paper: '#000000', ink: '#ffffff' },
                seed: '#846fc7', chroma: 0, opacity: 48, blur: 40 }]) {
            const cfg = { ...preset, ...patch };
            assert.equal(JSON.stringify(groups(cfg, dark)), JSON.stringify(reference.groups(cfg, dark)));
            assert.equal(JSON.stringify(tokens(cfg, dark)), JSON.stringify(reference.tokens(cfg, dark)));
        }
    }
});
