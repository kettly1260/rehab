import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { auditUnusedCss } from '../scripts/audit-unused-css.mjs';

test('PurgeCSS scans app content and reports candidates without modifying lazy or eager CSS', async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), 'rehab-css-audit-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const put = async (file, text) => {
        const destination = path.join(root, file);
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, text);
    };
    const mainRules = [
        '.literal-kept { color: red }',
        '.support-import-kept { color: red }',
        '[data-resume-mode] { color: red }',
        '.unused-prototype-rule { color: red }',
        '.unused-fixture-rule { color: red }',
        '.unused-generated-rule { color: red }',
        '.status-ready { color: red }',
        '.phase-waiting { color: red }',
        '[aria-selected="special"] .sheet-choice { color: red }',
        '@keyframes dormant-keyframe { from { opacity: 0 } to { opacity: 1 } }'
    ].join('\n');
    const lazyRules = '.lazy-legacy-absent { color: blue }\n.lazy-sheet-live { color: blue }';
    await put('index.html', '<main class="literal-kept"></main>');
    await put('legacy-global.js', "node.className = 'lazy-sheet-live'; node.dataset.resumeMode = mode;");
    await put('src/feature.js', 'node.className = `status-${state}`;');
    await put('src/phase.js', "node.classList.add('phase-' + state);");
    await put('storage/adapter.js', "node.classList.add('support-import-kept');");
    await put('docs/prototype.html', '<span class="unused-prototype-rule"></span>');
    await put('test/widget.js', "node.classList.add('unused-fixture-rule');");
    await put('build/generated.js', "node.classList.add('unused-generated-rule');");
    await put('css-src/main.css', mainRules);
    await put('css-src/lazy.css', lazyRules);
    await put('css-src/unregistered.css', '.unused-not-registered { color: blue }');

    const report = await auditUnusedCss({ root, eager: ['main.css'], lazy: ['lazy.css'] });
    assert.deepEqual(report.summary, {
        sourceFiles: 5,
        registeredCssFiles: 2,
        unregisteredCssFiles: 1,
        staticCandidateCount: 4,
        runtimeReviewCount: 3
    });
    assert.equal(report.reportOnly, true);
    assert.deepEqual(report.unregisteredCssFiles, ['css-src/unregistered.css']);
    assert.deepEqual(report.files, [
        {
            file: 'css-src/main.css', registry: 'eager',
            staticCandidates: ['.unused-fixture-rule', '.unused-generated-rule', '.unused-prototype-rule'],
            runtimeReview: [
                { selector: '.phase-waiting', reason: 'dynamic-class-prefix' },
                { selector: '.status-ready', reason: 'dynamic-class-prefix' },
                { selector: '[aria-selected="special"] .sheet-choice', reason: 'runtime-state' }
            ].sort((a, b) => a.selector.localeCompare(b.selector, 'en'))
        },
        { file: 'css-src/lazy.css', registry: 'lazy', staticCandidates: ['.lazy-legacy-absent'], runtimeReview: [] }
    ]);
    assert.equal(await readFile(path.join(root, 'css-src/main.css'), 'utf8'), mainRules);
    assert.equal(await readFile(path.join(root, 'css-src/lazy.css'), 'utf8'), lazyRules);
    assert.deepEqual((await readdir(path.join(root, 'css-src'))).sort(), ['lazy.css', 'main.css', 'unregistered.css']);
});
