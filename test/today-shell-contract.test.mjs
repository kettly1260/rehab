import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('Today boot markup has one static accessible Tide mount, without old slots or an animated skeleton', () => {
    const html = read('index.html');
    const today = html.match(/<section id="today"[\s\S]*?<\/section>/)?.[0] || '';
    assert.equal(today.match(/id="todayTideRoot"/g)?.length, 1);
    assert.match(today, /class="tide-today-loading" role="status">正在加载今日概览/);
    assert.doesNotMatch(today, /todayOverview|todayQuickActions|todayPlanStatus|todayDietStatus|todayTimeline|todayAiCard|skeleton|hero-card/);
    const bridge = read('data-views.js');
    assert.doesNotMatch(bridge, /ensureTodayShellSkeleton|enableTodayLegacyFallback|renderTodayLegacyPanels/);
    assert.doesNotMatch(bridge.slice(bridge.indexOf('renderTodayPage()'), bridge.indexOf('renderDietPage()')),
        /shimmer|setInterval\(|insertAdjacentHTML|innerHTML|renderRecordOverview/);
});

test('retained compatibility helpers keep their ordering, but production Today uses only the shared quick record sheet', () => {
    const history = read('history-view.js');
    const core = read('today-view-core.js');
    const historyDock = history.slice(history.indexOf('renderRecordQuickActions'), history.indexOf('renderTodayTimeline'));
    const coreDock = core.slice(core.indexOf('renderTodayActionDock'), core.indexOf('updateTodayV6Greet'));
    assert.doesNotMatch(read('plan-ui.js'), /^\s*renderTodayActionDock\s*\(/m);
    for (const chunk of [historyDock, coreDock]) {
        const weight = chunk.indexOf('记体重');
        const diet = chunk.indexOf('记饮食');
        const cardio = chunk.indexOf('记运动');
        const ai = chunk.indexOf('问 AI');
        assert.ok(weight >= 0 && diet > weight && cardio > diet && ai > cardio);
    }
    const html = read('index.html');
    const sheetStart = html.indexOf('id="quickRecordSheet"');
    const shellSheet = html.slice(sheetStart, html.indexOf('<nav class="md-nav-rail"', sheetStart));
    assert.equal(html.match(/id="quickRecordFab"/g)?.length, 1);
    assert.equal(html.match(/id="quickRecordSheet"/g)?.length, 1);
    assert.match(html, /<dialog id="quickRecordSheet"/);
    assert.match(shellSheet, /data-q="diet"[\s\S]*data-q="weight"[\s\S]*data-q="cardio"[\s\S]*data-q="ask"/);
    assert.doesNotMatch(shellSheet, /md-modal|quick-record-panel/);
});

function loadBridge(surface) {
    let reloads = 0;
    const lookedUp = /** @type {string[]} */ ([]);
    const context = {
        Event,
        console,
        window: {},
        location: { reload() { reloads++; } },
        document: {
            getElementById(id) {
                lookedUp.push(id);
                return id === 'todayTideRoot' ? surface : null;
            },
            createElement(tag) {
                return Object.assign(new EventTarget(), {
                    tag, textContent: '',
                    attrs: /** @type {Record<string, string>} */ ({}),
                    setAttribute(key, value) { this.attrs[key] = value; }
                });
            },
            addEventListener() {}
        }
    };
    vm.createContext(context);
    vm.runInContext(read('data-views.js'), context);
    return {
        views: (/** @type {any} */ (context.window)).dataViews,
        lookedUp,
        reloads: () => reloads
    };
}

test('Today render dispatches once per call to the single mounted Tide tree, not a legacy fallback', () => {
    const surface = new EventTarget();
    const { views, lookedUp } = loadBridge(surface);
    let renders = 0;
    surface.addEventListener('rehab:today-render', (event) => {
        assert.equal(event.target, surface);
        renders++;
    });
    const legacy = () => assert.fail('legacy Today renderer must not be reached');
    const host = { renderRecordOverview: legacy, renderPlanTodaySection: legacy, renderTodayV6DietCard: legacy };
    views.renderTodayPage.call(host);
    assert.equal(renders, 1);
    views.renderTodayPage.call(host);
    assert.equal(renders, 2);
    assert.deepEqual(lookedUp, ['todayTideRoot', 'todayTideRoot']);
    assert.doesNotThrow(() => loadBridge(null).views.renderTodayPage.call(host));
});

test('Today CSS or module failure shows safe retry in the same root and never overwrites the mounted view', () => {
    let replacements = 0;
    /** @type {any[]} */
    let nodes = [];
    const surface = {
        dataset: /** @type {Record<string, string>} */ ({}),
        replaceChildren(...children) {
            replacements++;
            nodes = children;
        }
    };
    const { views, lookedUp, reloads } = loadBridge(surface);
    views.showTodayLoadFailure();
    assert.equal(replacements, 1);
    assert.equal(nodes.length, 2);
    assert.equal(nodes[0].tag, 'p');
    assert.equal(nodes[0].attrs.role, 'status');
    assert.match(nodes[0].textContent, /记录未改动/);
    assert.equal(nodes[1].tag, 'button');
    assert.equal(nodes[1].type, 'button');
    assert.match(nodes[1].textContent, /重新加载/);
    nodes[1].dispatchEvent(new Event('click'));
    nodes[1].dispatchEvent(new Event('click'));
    assert.equal(reloads(), 1, 'retry is wired to one real reload');
    surface.dataset.tideTodayReady = 'true';
    views.showTodayLoadFailure();
    assert.equal(replacements, 1);
    assert.deepEqual(lookedUp, ['todayTideRoot', 'todayTideRoot']);
});
