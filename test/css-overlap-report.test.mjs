import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeCssOverlap, cssOverlapFails, renderCssOverlapReport } from '../scripts/css-overlap-report.mjs';

const sources = (a, b) => analyzeCssOverlap([
    { file: 'a.css', content: a },
    { file: 'b.css', content: b }
]);
const names = groups => groups.map(group => group.selector);

test('cross-file conflict reports matching property and actual values; duplicate and complement remain distinct', () => {
    const result = sources('.real { color: red; } .dupe { margin: 0; } .complement { color: red; }',
        '.real { COLOR: blue !important; } .dupe { margin: 0; } .complement { padding: 1px; }');
    assert.deepEqual(names(result.conflicts), ['.real']);
    assert.deepEqual(names(result.duplicates), ['.dupe']);
    assert.deepEqual(names(result.complements), ['.complement']);
    assert.deepEqual(result.conflicts[0].pairs[0].map(row => [row.prop, row.file, row.value]), [
        ['color', 'a.css', 'red'], ['color', 'b.css', 'blue !important']
    ]);
    const report = renderCssOverlapReport(result);
    assert.match(report, /real-conflict threshold: 220/);
    assert.match(report, /red \(a\.css:1\) \| blue !important \(b\.css:1\)/);
});

test('selector lists do not split :is/:where, quoted attributes or escaped commas', () => {
    const a = ':is(.one,:where(.two,.three)), [data-name="x,y"], .would\\,split { color: red; }';
    const b = ':is(.zero,:where(.two,.three)), [data-name="p,y"], .other\\,split { color: blue; }';
    assert.deepEqual(sources(a, b).conflicts, []);
    const exact = sources(a, '[data-name="x,y"], :is(.one,:where(.two,.three)) { color: blue; }');
    assert.deepEqual(names(exact.conflicts), [':is(.one,:where(.two,.three))', '[data-name="x,y"]']);
});

test('inclusive breakpoints can overlap at one width; adjacent exclusive ones cannot', () => {
    const left = '@media (max-width: 600px) { .boundary { inset: 0; } } ' +
        '@media (width < 600px) { .separate { color: red; } }';
    const right = '@media (min-width: 600px) { .boundary { inset: 1px; } .separate { color: blue; } }';
    const result = sources(left, right);
    assert.deepEqual(names(result.conflicts), ['.boundary']);
    assert.deepEqual(result.conflicts[0].pairs[0].map(row => row.context), [
        ['@media (max-width: 600px)'], ['@media (min-width: 600px)']
    ]);
    assert.equal(sources(left, right.replace('min-width: 600px', 'width > 600px')).conflicts.length, 0);
});

test('nested media conditions and comma alternatives are combined accurately', () => {
    const left = '@media screen and (width >= 500px), print { @media (height > 700px) { .panel { width: 80%; } } }';
    assert.equal(sources(left, '@media screen and (width < 500px), print and (height <= 700px) { .panel { width: 100%; } }').conflicts.length, 0);
    assert.equal(sources(left, '@media screen and (500px <= width < 900px) and (height > 700px) { .panel { width: 60%; } }').conflicts.length, 1);
    assert.equal(sources(left, '@media print and (height > 700px) { .panel { width: 60%; } }').conflicts.length, 1);
});

test('exclusive media features and matching support negations can exclude an overlap; ambiguous queries do not', () => {
    assert.equal(sources('@media (prefers-color-scheme: dark) { .card { color: white; } }',
        '@media (prefers-color-scheme: light) { .card { color: black; } }').conflicts.length, 0);
    assert.equal(sources('@supports (display: grid) { .card { color: white; } }',
        '@supports not (display:grid) { .card { color: black; } }').conflicts.length, 0);
    assert.equal(sources('@media (any-pointer: fine) { .card { color: white; } }',
        '@media (any-pointer: coarse) { .card { color: black; } }').conflicts.length, 1);
    assert.equal(sources('@media (min-width: 40em) { .card { color: white; } }',
        '@media (max-width: 600px) { .card { color: black; } }').conflicts.length, 1);
    assert.equal(sources('@media not screen { .card { color: white; } }',
        '@media (future-unknown-feature: something) { .card { color: black; } }').conflicts.length, 1);
});

test('same keyframe name and timestep overlap; different names or disjoint media do not', () => {
    const left = '@media (width < 900px) { @keyframes fade { from, to { opacity: .5; } } }';
    assert.equal(sources(left, '@keyframes slide { from { opacity: 0; } to { opacity: 1; } }').conflicts.length, 0);
    assert.equal(sources(left, '@media (min-width: 900px) { @keyframes fade { from { opacity: 0; } } }').conflicts.length, 0);
    assert.equal(sources(left, '@-webkit-keyframes fade { from { opacity: 0; } }').conflicts.length, 0);
    assert.deepEqual(names(sources(left, '@media (width > 300px) { @keyframes fade { 0% { opacity: 0; } 100% { opacity: 1; } } }').conflicts),
        ['@keyframes fade → 0%', '@keyframes fade → 100%']);
});

test('named layers can be reopened across files; separate or anonymous layers do not merge', () => {
    const left = '@layer app { @layer records { .card { padding: 1rem; } } }';
    assert.deepEqual(names(sources(left, '@layer app.records { .card { padding: 0; } }').conflicts),
        ['@layer app.records → .card']);
    assert.equal(sources(left, '@layer utilities { .card { padding: 0; } }').conflicts.length, 0);
    assert.equal(sources('@layer { .card { padding: 1rem; } }', '@layer { .card { padding: 0; } }').conflicts.length, 0);
});

test('same-file nested media changing the applicability is a visible diagnostic only', () => {
    const result = sources('.card { padding: 4px; } @media (max-width: 700px) { .card { padding: 2px; } }',
        '@media (min-width: 900px) { .other { padding: 8px; } }');
    assert.deepEqual(names(result.conflicts), []);
    assert.deepEqual(names(result.internalConflicts), []);
    assert.deepEqual(names(result.internalOverrides), ['.card']);
    assert.match(renderCssOverlapReport(result), /INTERNAL OVERRIDES \(same file; different applicability may overlap\): 1/);
    assert.equal(cssOverlapFails(result, 0), false);
    const nested = sources('@media (min-width: 500px) { .a { color: red; } @media (max-width: 800px) { .a { color: blue; } } }', '');
    assert.deepEqual(names(nested.internalOverrides), ['.a']);
    assert.equal(cssOverlapFails(nested, 0), false);
    assert.equal(sources('@media (width < 700px) { .card { padding: 4px; } } @media (width >= 700px) { .card { padding: 2px; } }',
        '').internalOverrides.length, 0);
});

test('same-file same-scope incompatible declarations contribute to the unchanged 220 gate by selector union', () => {
    const cases = Array.from({ length: 221 }, (_, i) => '.case-' + i).join(', ');
    const result = sources(cases + ' { color: red; } ' + cases + ' { color: blue; }', '.case-0 { color: yellow; }');
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.internalConflicts.length, 221);
    assert.equal(result.gateConflictCount, 221);
    assert.equal(cssOverlapFails(result), true);
    assert.equal(cssOverlapFails(result, 221), false);
    assert.match(renderCssOverlapReport(result), /gate conflict selectors \(union\): 221/);
});

test('equivalent media ranges are same-scope; unproven media and container ranges stay separate', () => {
    const css = '@media (min-width: 500px) { @media (width <= 800px) { .a { color: red; } } } ' +
        '@media (500px <= width <= 800px) { .a { color: blue; } } ' +
        '@media not screen { .b { color: red; } } @media not print { .b { color: blue; } } ' +
        '@container records (min-width: 500px) { .c { color: red; } } @container sidebar (min-width: 500px) { .c { color: blue; } }';
    const result = sources(css, '');
    assert.deepEqual(names(result.internalConflicts), ['.a']);
    assert.deepEqual(names(result.internalOverrides), ['.b', '.c']);
    assert.equal(cssOverlapFails(result, 0), true);
});

test('declarations preserve semicolons inside values, custom property case and importance', () => {
    const a = '.card { --Media: red; background: url("data:image/svg+xml;size=1,width=2"); color: red !important; color: cyan; }';
    const b = '.card { --media: blue; background: url("data:image/svg+xml;size=3,width=4"); color: red !important; }';
    const result = sources(a, b);
    assert.deepEqual(result.conflicts[0].pairs.map(([row]) => row.prop), ['background']);
    assert.equal(result.conflicts[0].pairs[0][0].value, 'url("data:image/svg+xml;size=1,width=2")');
});
