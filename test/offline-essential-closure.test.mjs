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
    assert.ok(assets.has('storage/coach-index-read.js'), 'Coach read fence is a bare ESM import');
    assert.ok(assets.has('ai-model-catalog-pure.mjs'), 'bare ESM import is a separate cache key');
    assert.ok(assets.has('storage/local-ai-config-restore.js'), 'bare storage import is a separate key');
    assert.ok(assets.has('storage/local-ai-config-export.js'), 'bare encrypted export import is precached');
    assert.ok(assets.has('storage/local-ai-config-export.js?v=' + version), 'versioned encrypted export is precached');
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

test('first-offline Profile loader closure and lazy model management are precached exactly', () => {
    const html = read('index.html'), sw = read('sw.js');
    const version = sw.match(/const CACHE = ['"]training-assistant-v(\d+)['"]/)?.[1];
    const roots = html.match(/profile:\s*\[([^\]]+)\]/)?.[1];
    const mjs = html.match(/const MJS_SCRIPTS = new Set\(\[([^\]]+)\]\)/)?.[1];
    assert.ok(version && roots && mjs);
    const names = list => list.split(',').map(item => item.replace(/['"\s]/g, '')).filter(Boolean);
    const moduleScripts = new Set(names(mjs)), assets = new Set(extractAssets(sw));
    for (const name of expandClosure(names(roots), extractScriptPrerequisites(html))) {
        const exact = name + (moduleScripts.has(name) ? '.mjs' : '.js') + '?v=' + version;
        assert.ok(assets.has(exact), 'missing exact Profile loader URL: ' + exact);
    }
    for (const name of ['provider-model-section','model-batch','catalog-mutation','provider-catalog-ops']) {
        assert.ok(assets.has('src/features/profile/' + name + '.js'));
    }
});

test('Goal runtime is lazy on both general pages but remains in the exact offline closure', () => {
    const html = read('index.html'), sw = read('sw.js');
    for (const page of ['profile', 'records']) {
        const roots = html.match(new RegExp('\\b' + page + ':\\s*\\[([^\\]]+)\\]'))?.[1];
        assert.ok(roots);
        const closure = expandClosure(roots.split(',').map(x => x.replace(/['"\s]/g, '')), extractScriptPrerequisites(html));
        assert.ok(!closure.includes('goal-plan'));
        assert.ok(!closure.includes('src/features/profile/goal-draft-receipt'));
    }
    const v = sw.match(/const CACHE = ['"]training-assistant-v(\d+)['"]/)?.[1];
    const assets = extractAssets(sw);
    for (const name of ['goal-plan', 'src/features/profile/goal-draft-receipt']) assert.ok(assets.includes(name + '.js?v=' + v));
});

test('Food form and explicit verification module closures are cached but verification stays off generic routes', () => {
    const html=read('index.html'),sw=read('sw.js'),prereqs=extractScriptPrerequisites(html);
    const assets=new Set(extractAssets(sw));
    const v=sw.match(/const CACHE = ['"]training-assistant-v(\d+)['"]/)?.[1];
    const mjsNames=html.match(/const MJS_SCRIPTS = new Set\(\[([^\]]+)\]/)?.[1]?.match(/'[^']+'/g);
    assert.ok(mjsNames);
    const mjs=new Set(mjsNames.map(x=>x.slice(1,-1)));
    for(const name of expandClosure(['fooddb','health-diet','food-log','food-evidence'],prereqs))
        assert(assets.has(name+(mjs.has(name)?'.mjs':'.js')+'?v='+v),name);
    for(const name of ['food-evidence.js','food-evidence-pure.mjs','search-policy-pure.mjs','src/features/records/tide-diet-form.js'])
        assert(assets.has(name),name);
    for (const view of ['today','records','profile']) {
        const names=html.match(new RegExp('\\b'+view+':\\s*\\[([^\\]]+)\\]'))?.[1]?.match(/'[^']+'/g);
        assert.ok(names);
        const roots=names.map(x=>x.slice(1,-1));
        const closure=expandClosure(roots,prereqs);
        assert(!closure.includes('food-evidence'));assert(!closure.includes('food-evidence-pure'));
    }
});

test('Cold Records overview and explicitly opened local insights/report closures are precached', () => {
    const html=read('index.html'),sw=read('sw.js'),assets=new Set(extractAssets(sw));
    const v=sw.match(/const CACHE = ['"]training-assistant-v(\d+)['"]/)?.[1];
    const roots=html.match(/records:\s*\[([^\]]+)\]/)?.[1]?.match(/'[^']+'/g);
    assert.ok(roots);
    const mjs=html.match(/const MJS_SCRIPTS = new Set\(\[([^\]]+)\]/)?.[1]?.match(/'[^']+'/g);
    assert.ok(mjs);
    const modules=new Set(mjs.map(name=>name.slice(1,-1))),prereqs=extractScriptPrerequisites(html);
    const closure=expandClosure(roots.map(name=>name.slice(1,-1)),prereqs);
    assert(closure.includes('health-weight'));assert(closure.includes('pr-tracker'));
    for(const name of ['volume-heatmap','report-metrics-pure','report-panel','weekly-summary'])assert(!closure.includes(name),name);
    for(const name of expandClosure([...closure,'volume-heatmap','report-panel'],prereqs))
        assert(assets.has(name+(modules.has(name)?'.mjs':'.js')+'?v='+v),name);
    assert(!assets.has('weekly-summary.js?v='+v));
    assert(assets.has('src/features/records/tide-report.js'));
    assert(assets.has('src/features/records/subviews.js'));
});
