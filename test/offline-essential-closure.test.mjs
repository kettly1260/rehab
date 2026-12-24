/**
 * Phase D: essential offline Today closure must be ⊆ SW ASSETS (FIND-05).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(rel) {
    return readFileSync(path.join(root, rel), 'utf8');
}

function extractPageDepsToday(html) {
    const m = html.match(/today:\s*\[([^\]]+)\]/);
    assert.ok(m, 'PAGE_DEPS.today missing');
    return m[1]
        .split(',')
        .map((s) => s.replace(/['"\s]/g, ''))
        .filter(Boolean);
}

function extractScriptPrerequisites(html) {
    const start = html.indexOf('const SCRIPT_PREREQUISITES');
    assert.ok(start > 0, 'SCRIPT_PREREQUISITES missing');
    const brace = html.indexOf('{', start);
    let depth = 0;
    let end = brace;
    for (; end < html.length; end += 1) {
        const ch = html[end];
        if (ch === '{') depth += 1;
        else if (ch === '}') {
            depth -= 1;
            if (depth === 0) {
                end += 1;
                break;
            }
        }
    }
    const body = html.slice(brace, end);
    /** @type {Record<string, string[]>} */
    const map = {};
    const re = /['"]([^'"]+)['"]\s*:\s*\[([^\]]*)\]/g;
    let match;
    while ((match = re.exec(body))) {
        map[match[1]] = match[2]
            .split(',')
            .map((s) => s.replace(/['"\s]/g, ''))
            .filter(Boolean);
    }
    return map;
}

function extractAssets(swSource) {
    const start = swSource.indexOf('const ASSETS');
    assert.ok(start >= 0, 'ASSETS missing');
    const open = swSource.indexOf('[', start);
    const close = swSource.indexOf('];', open);
    const body = swSource.slice(open, close + 1);
    const assets = [];
    const re = /['"]([^'"]+)['"]/g;
    let match;
    while ((match = re.exec(body))) assets.push(match[1]);
    return assets;
}

function baseName(asset) {
    // 'history-view.js?v=342' -> 'history-view'
    // 'ai-model-catalog-pure.mjs?v=342' -> 'ai-model-catalog-pure'
    // 'storage/idb.js?v=342' -> 'storage/idb'
    const noQuery = asset.split('?')[0];
    return noQuery.replace(/\.(js|mjs|css|json|html|ico|svg|woff2)$/i, '');
}

function expandClosure(roots, prereqs) {
    const seen = new Set();
    const queue = [...roots];
    while (queue.length) {
        const name = queue.shift();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        for (const dep of prereqs[name] || []) {
            if (!seen.has(dep)) queue.push(dep);
        }
    }
    return [...seen];
}

test('D-T1: PAGE_DEPS.today closure is precached in SW ASSETS', () => {
    const html = read('index.html');
    const sw = read('sw.js');
    const today = extractPageDepsToday(html);
    const prereqs = extractScriptPrerequisites(html);
    const closure = expandClosure(today, prereqs);
    const assets = extractAssets(sw);
    const assetBases = new Set(assets.map(baseName));

    assert.ok(today.includes('history-view'), 'today must depend on history-view');
    assert.ok(today.includes('today-view-core'), 'today must depend on today-view-core');
    assert.ok(closure.includes('health-summary-pure'), 'history-view/today-view-core prereq health-summary-pure');

    const missing = closure.filter((name) => !assetBases.has(name));
    assert.deepEqual(
        missing,
        [],
        `Today essential modules missing from ASSETS: ${missing.join(', ')}`
    );
    assert.ok(
        assets.some((a) => a.startsWith('history-view.js')),
        'history-view.js must appear explicitly in ASSETS (FIND-05)'
    );
});

test('D-T2: core boot shell assets remain precached', () => {
    const sw = read('sw.js');
    const assets = extractAssets(sw);
    const required = [
        'index.html',
        'data.js',
        'today-view-core.js',
        'health-summary-pure.js',
        'history-view.js',
        'workout-system.js',
        'workout-engine.js',
        'app-update.js',
        'a11y-focus-trap.js',
        'nav-stack.js',
        'app-route.js'
    ];
    for (const name of required) {
        assert.ok(
            assets.some((a) => a === name || a.startsWith(`${name}?`) || a.startsWith(name)),
            `missing essential asset: ${name}`
        );
    }
});

test('D-T3: the local Coach loader closure is precached without unrelated tools or virtual-core', () => {
    const html = read('index.html');
    const sw = read('sw.js');
    const version = sw.match(/const CACHE = ['"]training-assistant-v(\d+)['"]/)?.[1];
    assert.ok(version, 'worker version');
    const roots = html.match(/'ai-coach':\s*\[([^\]]+)\]/)?.[1];
    assert.ok(roots, 'PAGE_DEPS.ai-coach');
    const mjs = html.match(/const MJS_SCRIPTS = new Set\(\[([^\]]+)\]/)?.[1];
    assert.ok(mjs, 'MJS_SCRIPTS');
    const names = list => list.split(',').map(item => item.replace(/['"\s]/g, '')).filter(Boolean);
    const moduleScripts = new Set(names(mjs));
    const assets = new Set(extractAssets(sw));
    const closure = expandClosure(names(roots), extractScriptPrerequisites(html));
    assert.ok(closure.includes('advice-panel'));
    assert.ok(closure.includes('training-dose-pure'));
    for (const name of closure) {
        const ext = moduleScripts.has(name) ? 'mjs' : 'js';
        const exact = name + '.' + ext + '?v=' + version;
        assert.ok(assets.has(exact), 'missing exact Coach loader URL: ' + exact);
    }
    for (const name of ['tide-conversations','coach-paged-list','session-data']) {
        assert.ok(assets.has('src/features/coach/' + name + '.js'), 'missing Coach ESM: ' + name);
    }
    assert.ok(assets.has('ai-model-catalog-pure.mjs'), 'bare ESM import is a separate cache key');
    assert.ok(assets.has('storage/local-ai-config-restore.js'), 'bare storage import is a separate key');
    assert.ok(![...assets].some(asset => /(?:virtual-core|acp-client|debug-ai)/.test(asset)));
});

test('D-T4: first-offline Workout loader closure is precached at the actual versioned URLs', () => {
    const html = read('index.html');
    const sw = read('sw.js');
    const version = sw.match(/const CACHE = ['"]training-assistant-v(\d+)['"]/)?.[1];
    assert.ok(version, 'worker version');
    const roots = html.match(/workout:\s*\[([^\]]+)\]/)?.[1];
    assert.ok(roots, 'PAGE_DEPS.workout');
    const mjs = html.match(/const MJS_SCRIPTS = new Set\(\[([^\]]+)\]\)/)?.[1];
    assert.ok(mjs, 'MJS_SCRIPTS');
    const names = list => list.split(',').map(item => item.replace(/['"\s]/g, '')).filter(Boolean);
    const moduleScripts = new Set(names(mjs));
    const assets = new Set(extractAssets(sw));
    const closure = expandClosure(names(roots), extractScriptPrerequisites(html));
    assert.ok(closure.includes('workout-engine'));
    assert.ok(closure.includes('workout-voice'));
    for (const name of closure) {
        const exact = name + (moduleScripts.has(name) ? '.mjs' : '.js') + '?v=' + version;
        assert.ok(assets.has(exact), 'missing exact Workout loader URL: ' + exact);
    }
});
