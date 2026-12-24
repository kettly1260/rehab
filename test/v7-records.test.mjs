import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createScope } from '../src/app/lifecycle.js';

const featureSource = readFileSync(new URL('../src/features/records/index.js', import.meta.url), 'utf8');
const cssSource = readFileSync(new URL('../css-src/66-tide-records.css', import.meta.url), 'utf8');
const dataViewsSource = readFileSync(new URL('../data-views.js', import.meta.url), 'utf8');
const weightSource = readFileSync(new URL('../health-weight.js', import.meta.url), 'utf8');
const viewSource = readFileSync(new URL('../src/features/records/tide-view.js', import.meta.url), 'utf8');

test('V7 Records feature owns the route and preserves the legacy data adapter', async () => {
    const module = await import('../src/features/records/index.js');
    assert.equal(module.recordsFeature.id, 'records');
    assert.equal(module.resolveRecordsView({ healthView: 'weight' }), 'weight');
    assert.equal(module.resolveRecordsView({ healthView: 'unknown' }), 'diet');
    assert.doesNotMatch(featureSource, /createLegacyShellFeature/);
    assert.match(featureSource, /renderRecordsPage/);
    assert.match(featureSource, /cancelRecordsChartRuntime/);
});

test('Records renders a single active subview and rebinding only occurs for weight', () => {
    assert.match(dataViewsSource, /getElementById\('recordsTideRoot'\).*?dispatchEvent\(new Event\('rehab:records-render'\)\)/s);
    assert.doesNotMatch(dataViewsSource, /renderHealthSwipeDeck\(/);
    assert.match(featureSource, /await import\('\.\/tide-view\.js'\)/);
    // The active Tide chart owns its gesture rather than reusing the deleted card.
    assert.match(viewSource, /scope\.listen\(outlet, 'touchstart'[\s\S]*?\[data-rc-weight-canvas\][\s\S]*?if \(!weightModel \|\| !canvas \|\| event\.touches\.length !== 2/);
    assert.match(viewSource, /scope\.listen\(outlet, 'touchend'[\s\S]*?weightPinch = null;[\s\S]*?changeTideWeightChart\(weightModel, weightState, 'zoom'/);
    assert.match(viewSource, /scope\.listen\(outlet, 'touchcancel', \(\) => \{ weightPinch = null; \}\)/);
    assert.match(viewSource, /if \(state\.view === 'weight'\) \{[\s\S]*?cancelRecordsChartRuntime\(data, root, host\);[\s\S]*?weightModel = null;[\s\S]*?weightPinch = null;/);
    assert.doesNotMatch(viewSource, /scheduleWeightChartPinchBinding/);
    assert.doesNotMatch(viewSource, /MutationObserver|renderHealthSwipeDeck/);
    assert.match(weightSource, /_p/);
    assert.match(featureSource, /removeEventListener/);
});

test('Records visual owner uses stable surfaces and bounded chart interaction', () => {
    assert.match(cssSource, /\.tr-tabs/);
    assert.match(cssSource, /\.tr-date/);
    assert.match(cssSource, /\.tr-content/);
    assert.match(cssSource, /\.tr-card\b/);
    assert.doesNotMatch(cssSource, /animation\s*:[^;]*\binfinite\b/);
    assert.doesNotMatch(cssSource, /transition\s*:\s*all/);
});

test('Records feature mount releases chart handlers and timers', async () => {
    const { recordsFeature } = await import('../src/features/records/index.js');
    let removed = false;
    const chartWrap = { _b: true, _p: [['pointerdown', () => {}]], removeEventListener() { removed = true; } };
    const root = {
        classList: { add() {}, remove() {} },
        dataset: {},
        querySelectorAll() { return [chartWrap]; }
    };
    const listeners = new Map();
    const outlet = {
        innerHTML: '',
        querySelector() { return null; },
        querySelectorAll() { return []; },
        addEventListener(type, handler) { listeners.set(type, handler); },
        removeEventListener(type) { listeners.delete(type); },
        replaceChildren() { this.innerHTML = ''; }
    };
    const document = { getElementById(id) { return id === 'records' ? root : id === 'recordsTideRoot' ? outlet : null; } };
    const host = {
        document,
        setTimeout,
        clearTimeout,
        requestAnimationFrame(fn) { return setTimeout(fn, 0); },
        cancelAnimationFrame(id) { clearTimeout(id); },
        MutationObserver: class { observe() {} disconnect() {} },
        data: {
            healthView: 'diet',
            renderRecordsPage() {},
            clearWeightChartPinch() {}
        }
    };
    document.defaultView = host;
    const context = { document, legacy: { getData: () => host.data } };
    const scope = createScope('records', /** @type {any} */ (host));
    await recordsFeature.mount({ context, scope });
    assert.equal(root.dataset.v7Mounted, 'true');
    assert.equal(listeners.has('click'), true);
    scope.dispose();
    assert.equal(root.dataset.v7Mounted, 'false');
    assert.equal(listeners.has('click'), false);
    assert.equal(listeners.has('rehab:records-render'), false);
    assert.equal(outlet.innerHTML, '');
    assert.equal(removed, true);
    assert.equal(chartWrap._b, undefined);
    assert.equal(host.data._healthDeckScrollTimer, 0);
});
