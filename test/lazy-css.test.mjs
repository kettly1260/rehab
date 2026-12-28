import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

function readRootFile(file) {
    return readFileSync(path.join(process.cwd(), file), 'utf8');
}

function extractBlock(source, start, end) {
    const startIndex = source.indexOf(start);
    assert.notEqual(startIndex, -1, `${start} should exist`);
    const endIndex = source.indexOf(end, startIndex);
    assert.notEqual(endIndex, -1, `${end} should exist after ${start}`);
    return source.slice(startIndex, endIndex);
}

test('42 health profile CSS is lazy for profile and records training only', () => {
    const html = readRootFile('index.html');
    const cssDeps = extractBlock(html, 'const CSS_DEPS = {', 'const _loaded');

    assert.match(cssDeps, /profile:\s*\['42-health-profile', '68-tide-profile-components'\]/);
    assert.doesNotMatch(cssDeps, /records:\s*\['42-health-profile'\]/);
    assert.match(html, /page === 'records' && view === 'training'\) deps\.add\('42-health-profile'\)/);
});

test('records cold overview skips health profile CSS and training renders while it loads', async () => {
    const html = readRootFile('index.html');
    const requests = [];
    const rendered = [];
    const cssGate = { finish: () => undefined };
    const pendingCss = new Promise(resolve => {
        cssGate.finish = () => { resolve(undefined); return undefined; };
    });
    const loadCss = name => {
        requests.push(name);
        return name === '42-health-profile' ? pendingCss : Promise.resolve();
    };
    const window = { loadAppCss: loadCss, __rehabHealthCssIntentBound: true };
    const data = {
        healthView: 'overview',
        renderRecordsPage() { rendered.push(this.healthView); }
    };
    runInNewContext(readRootFile('data-ui-state.js'), { window }, { filename: 'data-ui-state.js' });
    Object.assign(data, window.dataUiState);
    const ensureCss = runInNewContext([
        extractBlock(html, 'const CSS_DEPS = {', 'const _loaded'),
        extractBlock(html, 'function cssDepsForView(', 'function loadScript('),
        'ensureCss'
    ].join('\n'), { data, loadCss }, { filename: 'index.html#ensureCss' });

    try {
        const coldEntry = ensureCss('records');
        assert.deepEqual(requests, ['66-tide-weight-range','66-tide-records-editorial'], 'cold Records loads compact range styles, not health profile CSS');
        await coldEntry;
        data.syncRecordsRouteDom();
        data.scrollToHealthView('diet');
        assert.deepEqual(requests, ['66-tide-weight-range','66-tide-records-editorial'], 'diet navigation does not request health profile CSS');

        data.scrollToHealthView('training');
        assert.deepEqual(requests, ['66-tide-weight-range','66-tide-records-editorial','42-health-profile']);
        assert.deepEqual(rendered, ['overview', 'diet', 'training'], 'training renders before CSS settles');
    } finally {
        cssGate.finish();
    }
});

test('lazy CSS failures are reported without rejecting page dependency loading', () => {
    const html = readRootFile('index.html');

    assert.match(html, /Promise\.allSettled\(deps\.map\(loadCss\)\)/);
    assert.match(html, /errorBus\?\.report\?\.\('ui\.css\.lazy'/);
    assert.doesNotMatch(html, /await Promise\.all\(deps\.map\(loadCss\)\)/);
});

test('lazy CSS retry ignores failed link elements', () => {
    const html = readRootFile('index.html');

    assert.match(html, /link\[data-app-css="\$\{name\}"\]\[data-loaded="true"\]/);
    assert.match(html, /link\.dataset\.loaded = 'true'/);
    assert.match(html, /link\.remove\(\)/);
});

test('health profile lazy CSS is not warmed without a real health intent', () => {
    const html = readRootFile('index.html');
    const idleBlock = html.slice(html.indexOf("bootMark('boot:idle-preload:start')"), html.indexOf('logBootPerfSummary();'));

    assert.match(html, /function canIdlePreloadCss\(\)/);
    assert.match(html, /connection\?\.saveData\) return false/);
    assert.match(html, /function warmLazyCss\(name\)/);
    assert.doesNotMatch(idleBlock, /warmLazyCss\('42-health-profile'\)/);
    assert.match(html, /page === 'records' && view === 'training'\) deps\.add\('42-health-profile'\)/);
});

test('records training links to lazy Profile instead of duplicating the health profile layout', () => {
    const css = readRootFile('css-src/66-tide-records.css');
    const lenses = readRootFile('src/features/records/tide-training-lenses.js');
    const view = readRootFile('src/features/records/tide-view.js');
    assert.doesNotMatch(css, /\.health-profile-card|\.profile-head/);
    assert.match(lenses, /follow\('health-profile', '健康档案'\)/);
    assert.match(view, /code === 'rx-profile' \|\| code === 'health-profile'[\s\S]*?page: 'profile'[\s\S]*?profileTideRoot[\s\S]*?rehab:profile-open-detail/);
    assert.match(readRootFile('css-src/42-health-profile.css'), /\.health-profile-card[\s\S]*?\.profile-head/);
});

test('lazy health profile CSS uses the same versioned path as service worker precache', () => {
    const html = readRootFile('index.html');
    const sw = readRootFile('sw.js');
    const indexVersion = html.match(/css-src\/\$\{name\}\.css\?v=(\d+)/)?.[1];
    const swVersion = sw.match(/css-src\/42-health-profile\.css\?v=(\d+)/)?.[1];

    assert.equal(indexVersion, swVersion);
    assert.ok(swVersion);
    assert.match(swVersion, /^\d+$/);
});

test('custom weight range CSS stays on the Records route and is versioned for offline use', () => {
    const html = readRootFile('index.html');
    const cssDeps=extractBlock(html, 'const CSS_DEPS = {', 'const _loaded');
    assert.match(cssDeps, /records:\s*\['66-tide-weight-range','66-tide-records-editorial'\]/);
    assert.doesNotMatch(cssDeps, /profile:[^\n]*66-tide-weight-range/);
    assert.equal(html.match(/css-src\/\$\{name\}\.css\?v=(\d+)/)?.[1],readRootFile('sw.js').match(/css-src\/66-tide-weight-range\.css\?v=(\d+)/)?.[1]);
    assert.doesNotMatch(readRootFile('build/generated.css'), /\.tr-weight-interval-form /);
});


test('AI plan interaction CSS is loaded only on opening its sheet and available offline', () => {
    const html = readRootFile('index.html');
    const sw = readRootFile('sw.js');
    const source = readRootFile('plan-ai.js');
    const eager = readRootFile('build/generated.css');
    const lazy = readRootFile('css-src/69-tide-plan-ai.css');
    assert.match(source, /async openPlanAiSheet[\s\S]*?await window\.loadAppCss\?\.\('69-tide-plan-ai'\)[\s\S]*?if \(!valid\(\)\) return false/);
    assert.doesNotMatch(eager, /\.plan-ai-status\s*\{/);
    assert.match(lazy, /\.plan-ai-status\s*\{/);
    assert.equal(html.match(/css-src\/\$\{name\}\.css\?v=(\d+)/)?.[1], sw.match(/css-src\/69-tide-plan-ai\.css\?v=(\d+)/)?.[1]);
    assert.doesNotMatch(html, /warmLazyCss\('69-tide-plan-ai'\)/);
});

test('Tide Coach message paper is route-only and available at the versioned offline URL', () => {
    const html = readRootFile('index.html');
    const sw = readRootFile('sw.js');
    const source = readRootFile('src/features/coach/index.js');
    const eager = readRootFile('build/generated.css');
    const lazy = readRootFile('css-src/67-tide-coach-messages.css');
    assert.match(source, /await host\.loadAppCss\?\.\('67-tide-coach-messages'\)/);
    assert.doesNotMatch(eager, /\.coUserFoot\s*\{/);
    assert.match(lazy, /@layer v7[\s\S]*?\.coUserFoot\s*\{/);
    assert.equal(html.match(/css-src\/\$\{name\}\.css\?v=(\d+)/)?.[1], sw.match(/css-src\/67-tide-coach-messages\.css\?v=(\d+)/)?.[1]);
    assert.doesNotMatch(html, /warmLazyCss\('67-tide-coach-messages'\)/);
});
