import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { collectKnipBrowserEntries } from '../scripts/collect-knip-browser-entries.mjs';

test('Knip discovers classic and lazy roots without promoting unreachable prereq keys', () => {
    const html = [
        '<!-- <script src="commented.js"></script> -->',
        '<script data-rehab-entry data-src="classic.js?v=99"></script>',
        '<script src="https://example.org/vendor.js"></script>',
        '<script type="text/plain" id="rehab-app-main">',
        "const PAGE_DEPS = { today: ['screen'] };",
        "const SCRIPT_PREREQUISITES = { screen: ['leaf'], leaf: ['screen'], obsolete: ['ghost'] };",
        "const MJS_SCRIPTS = new Set(['leaf']);",
        "// loadScript('commented');",
        "loadScript('prompt');",
        "const resolvedEntry = window.resolveAssetUrl('src/app/bootstrap.js?v=99');",
        "import('./src/explicit.js');",
        "window.resolveAssetUrl('../outside.js');",
        '</script>'
    ].join('\n');
    const sw = "const ASSETS = ['offline.js?v=99', 'style.css?v=99'];" +
        "const RUNTIME_CACHE_FIRST_ASSETS = new Set(['runtime.cjs', 'https://example.org/outside.js']);" +
        "const CURRENT_SYNC_LAZY_ASSETS = new Set(['compat-on-demand.js']);";
    assert.deepEqual(collectKnipBrowserEntries(html, sw), [
        'classic.js', 'compat-on-demand.js', 'leaf.mjs', 'offline.js', 'prompt.js', 'runtime.cjs', 'screen.js',
        'src/app/bootstrap.js', 'src/explicit.js'
    ]);
    const browserFiles = {
        'screen.js': "import './nested/bridge.js';",
        'nested/bridge.js': "window.loadAppScript?.('more'); loadAppScripts(['array-member']);"
    };
    assert.deepEqual(collectKnipBrowserEntries(html, sw, undefined, {
        includeOffline: false,
        readScript: (path) => browserFiles[path]
    }), [
        'array-member.js', 'classic.js', 'leaf.mjs', 'more.js', 'prompt.js', 'screen.js',
        'src/app/bootstrap.js', 'src/explicit.js'
    ]);
});

test('Knip discovers roots from the actual app and service worker manifests', () => {
    const file = (name) => new URL('../' + name, import.meta.url);
    const exists = (name) => existsSync(file(name));
    const browserSource = (name) => /^(?:lib|assets)\//.test(name) ? undefined : readFileSync(file(name), 'utf8');
    const entries = collectKnipBrowserEntries(
        readFileSync(file('index.html'), 'utf8'),
        readFileSync(file('sw.js'), 'utf8'),
        exists,
        { readScript: browserSource }
    );
    for (const name of [
        'data.js', 'history-view.js', 'health-summary-pure.js', 'ai-reasoning-pure.mjs',
        'src/app/bootstrap.js', 'pwa-support.js', 'assets/heic2any.min.js', 'mi-scale-web-bluetooth.js', 'storage/s3-append-scope-pure.js', 'storage/s3-append-epoch-pure.js'
    ]) {
        assert.ok(entries.includes(name), name + ' must not be reported as an unused file');
    }
});

test('Knip rejects computed manifests rather than reporting unsafe candidates', () => {
    const html = '<script id="rehab-app-main">const PAGE_DEPS = buildDeps();</script>';
    assert.throws(() => collectKnipBrowserEntries(html, ''), /expected literal map for PAGE_DEPS/);
});
