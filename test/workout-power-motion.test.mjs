import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../css-src/52-v6-workout.css', import.meta.url), 'utf8');
const generated = readFileSync(new URL('../build/generated.css', import.meta.url), 'utf8');
const tide = readFileSync(new URL('../css-src/65-tide-workout.css', import.meta.url), 'utf8');
const view = readFileSync(new URL('../src/features/workout/tide-view.js', import.meta.url), 'utf8');
const route = readFileSync(new URL('../src/features/workout/index.js', import.meta.url), 'utf8');

function extractKeyframes(src, name) {
  const m = src.match(new RegExp(`@keyframes\\s+${name}\\s*\\{([\\s\\S]*?)\\}`));
  assert.ok(m, `missing keyframes ${name}`);
  return m[1];
}

test('Tide play keeps the single runtime button and keyboard contract without a Material wrapper', () => {
  assert.equal((html.match(/id="playBtn"/g) || []).length, 1);
  assert.doesNotMatch(html, /class="fab-play-(?:shell|aura)"/);
  assert.match(html, /class="tw-play" id="playBtn"/);
  assert.match(html, /id="playBtn"[^>]*onclick="workout\.toggle\(\)"/);
  assert.match(html, /id="playBtn"[^>]*aria-label="/);
  assert.match(html, /id="playBtn"[^>]*aria-keyshortcuts="Space"/);
  assert.match(html, /id="playIcon"/);
  assert.match(html, /class="fab-label"/);
  assert.equal((html.match(/id="twTransport"/g) || []).length, 1);
  assert.match(html, /data-tw-owner="tide-live"[\s\S]*id="twTransport"[^>]*role="group"/);
  assert.equal((html.match(/data-tw-owner="tide-live"/g) || []).length, 1);
  assert.doesNotMatch(view, /move\([^;\n]*old\.(?:timer|stop|prev|skip|pip|voice|wake)/);
  assert.doesNotMatch(view, /insertBefore\(old\.timer|append\(old\.timer/);
  assert.doesNotMatch(view, /root\.replaceChildren\([^)]*live/);
});

test('Tide play has a static gradient and shadow with opt-in liquid press feedback', () => {
  const play = tide.match(/#workout\.tide-workout #playBtn\s*\{[^}]*\}/)?.[0] || '';
  assert.match(play, /background:\s*linear-gradient/);
  assert.match(play, /box-shadow:/);
  assert.match(route, /button\.setAttribute\('data-v7-liquid', 'primary'\)/);
  assert.doesNotMatch(play, /animation\s*:/);
  assert.doesNotMatch(tide, /animation\s*:[^;]*\binfinite\b/);
});

test('Tide workout keeps its isolated page, static ring and non-interactive ambient decoration', () => {
  assert.match(tide, /#workout\.page\.tide-workout\s*\{[^}]*isolation:\s*isolate/);
  assert.match(tide, /\.tide-workout \.tw-ambient\s*\{[^}]*pointer-events:\s*none/);
  assert.match(tide, /\.tide-workout \.tw-ambient\s*\{[^}]*background:\s*radial-gradient/);
  assert.match(tide, /\.tide-workout \.tw-ring::before\s*\{[^}]*border:\s*2px solid/);
  assert.doesNotMatch(tide, /animation\s*:[^;]*\binfinite\b/);
});

test('workout source and generated CSS ship no persistent page animation', () => {
  assert.doesNotMatch(css, /animation\s*:[^;]*\binfinite\b/);
  const start = generated.indexOf('/* --- V6 Workout');
  const end = generated.indexOf('/* --- V6 AI Coach', start);
  assert.ok(start >= 0 && end > start, 'generated CSS must include the workout section');
  assert.doesNotMatch(generated.slice(start, end), /animation\s*:[^;]*\binfinite\b/);
  const tideStart = generated.indexOf('/* --- Tide Workout --- */');
  const tideEnd = generated.indexOf('/* --- V7 Records --- */', tideStart);
  assert.ok(tideStart >= 0 && tideEnd > tideStart, 'generated CSS must include the active Tide workout section');
  assert.doesNotMatch(generated.slice(tideStart, tideEnd), /animation\s*:[^;]*\binfinite\b/);
});
