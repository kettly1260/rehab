import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadUiState() {
  const code = readFileSync(new URL('../data-ui-state.js', import.meta.url), 'utf8');
  const sandbox = { window: {}, console, document: {
    getElementById() { return null; },
    querySelectorAll() { return []; }
  }, clearTimeout, setTimeout };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.dataUiState;
}

const css38 = readFileSync(new URL('../css-src/38-record-page.css', import.meta.url), 'utf8');
const css53 = readFileSync(new URL('../css-src/53-v6-records.css', import.meta.url), 'utf8');
const src = readFileSync(new URL('../data-ui-state.js', import.meta.url), 'utf8');

test('Records route owns one visible pane without requesting or animating a legacy deck', () => {
  const api = loadUiState();
  const observed = [];
  const ctx = {
    ...api, healthView: 'overview',
    syncHealthSubtabNav(view) { observed.push(['nav', view]); },
    renderRecordsPage() { observed.push(['render', this.healthView]); }
  };
  api.scrollToHealthView.call(ctx, 'weight');
  assert.equal(ctx.healthView, 'weight');
  assert.deepEqual(observed, [['nav', 'weight'], ['render', 'weight']]);
  assert.equal(api.renderHealthSwipeDeck, undefined);
  assert.doesNotMatch(src, /healthSwipeDeck|updateHealthSwipeEffects/);
  const views = readFileSync(new URL('../data-views.js', import.meta.url), 'utf8');
  assert.match(views, /recordsTideRoot.*rehab:records-render/);
});

test('V7 records surfaces avoid idle paint cost', () => {
  const css66 = readFileSync(new URL('../css-src/66-v7-records.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css66, /backdrop-filter:\s*blur/);
  assert.doesNotMatch(css66, /animation\s*:[^;]*\binfinite\b/);
  assert.doesNotMatch(css66, /transition\s*:\s*all/);
  const tide = readFileSync(new URL('../css-src/66-tide-records.css', import.meta.url), 'utf8');
  assert.doesNotMatch(tide, /animation\s*:[^;]*\binfinite\b/);
  assert.match(css66, /\.weight-chart-wrap[\s\S]*touch-action:\s*pan-y/);
  assert.doesNotMatch(css66, /will-change:\s*transform/);
  assert.doesNotMatch(css38, /\.health-swipe-deck\s*\{[^}]*will-change/);
  assert.doesNotMatch(css53, /\.health-swipe-deck\s*\{[^}]*will-change/);
});
