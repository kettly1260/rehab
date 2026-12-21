import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../css-src/64-tide-today.css', import.meta.url), 'utf8');
const feature = await readFile(new URL('../src/features/today/index.js', import.meta.url), 'utf8');
const view = await readFile(new URL('../src/features/today/view.js', import.meta.url), 'utf8');

test('Tide Today keeps ordinary cards on stable surfaces', () => {
    for (const [name, token] of [['content', 'surface'], ['insight', 'inlay']]) {
        const blocks = [...css.matchAll(new RegExp('#todayTideRoot \\.tide-today-' + name + '\\s*\\{([^{}]*)\\}', 'g'))];
        assert.ok(blocks.some(([, body]) => body.includes('background: var(--td-' + token + ')')));
        for (const [, body] of blocks) assert.doesNotMatch(body, /backdrop-filter|animation\s*:/i);
    }
    assert.doesNotMatch(css, /\.hero-motion-aura|\.glass-card/i);
    assert.doesNotMatch(css, /animation\s*:/i);
    assert.doesNotMatch(css, /transition\s*:\s*all\b/i);
});

test('Tide Today reserves Liquid for its sole mounted primary CTA', () => {
    assert.match(feature, /import\('\.\/view\.js'\)/);
    assert.equal(view.match(/data-v7-liquid/g)?.length, 1);
    assert.match(view, /start\.setAttribute\('data-v7-liquid', 'primary'\)/);
    assert.equal(view.match(/dataset\.todayPrimary/g)?.length, 1);
    assert.doesNotMatch(view, /today-primary-launch|requestAnimationFrame|setInterval/);
    assert.doesNotMatch(feature, /requestAnimationFrame|setInterval/);
});
