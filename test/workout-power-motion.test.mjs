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
  assert.match(view, /id="twTransport"[^>]*role="group"/);
});

test('Tide play has a static gradient and shadow with opt-in liquid press feedback', () => {
  const play = tide.match(/#workout\.tide-workout #playBtn\s*\{[^}]*\}/)?.[0] || '';
  assert.match(play, /background:\s*linear-gradient/);
  assert.match(play, /box-shadow:/);
  assert.match(route, /button\.setAttribute\('data-v7-liquid', 'primary'\)/);
  assert.doesNotMatch(play, /animation\s*:/);
  assert.doesNotMatch(tide, /animation\s*:[^;]*\binfinite\b/);
});

test('timer orbs stay visible but static while timer panel remains isolated', () => {
  assert.match(css, /\.timer-panel[\s\S]*isolation:\s*isolate/);
  assert.match(css, /\.timer-panel::before[\s\S]*transform:\s*translate\(4px,\s*-6px\)\s*scale\(1\.04\)/);
  assert.match(css, /\.timer-panel::after[\s\S]*transform:\s*translate\(3px,\s*-5px\)\s*scale\(1\.03\)/);
});

test('workout source and generated CSS ship no persistent page animation', () => {
  assert.doesNotMatch(css, /animation\s*:[^;]*\binfinite\b/);
  const start = generated.indexOf('/* --- V6 Workout');
  const end = generated.indexOf('/* --- V6 Records', start);
  assert.ok(start >= 0 && end > start, 'generated CSS must include the workout section');
  assert.doesNotMatch(generated.slice(start, end), /animation\s*:[^;]*\binfinite\b/);
});
