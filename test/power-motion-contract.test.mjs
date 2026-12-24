import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Compare Sol against the accepted production V7 checkpoint, not the
// earlier motion-only phase that had frozen subsequent V7 refactors.
const BASE_COMMIT = '15fb6dc';

const TODAY_CSS = 'css-src/51-v6-today.css';
const WORKOUT_CSS = 'css-src/52-v6-workout.css';
const UI_KEYFRAMES_CSS = 'css-src/50-v6-ui.css';

const IDLE_PAGE_SELECTORS = [
  { file: TODAY_CSS, selector: '.hero-motion-aura' },
  { file: TODAY_CSS, selector: '.ring-motion-aura' },
  { file: 'css-src/64-tide-today.css', selector: '#todayTideRoot .tide-today-row-end' },
  { file: 'css-src/65-tide-workout.css', selector: '.tide-workout .tw-play > .tw-symbol' },
  { file: 'css-src/09-workout-timer.css', selector: '.timer-panel::before' },
  { file: 'css-src/09-workout-timer.css', selector: '.timer-panel::after' }
];

const FORBIDDEN_HOST_ANIMATIONS = [
  { file: TODAY_CSS, selector: '.hero', banned: ['glass-breathe'] },
  { file: TODAY_CSS, selector: '.ring', banned: ['ring-breathe'] },
  { file: 'css-src/64-tide-today.css', selector: '#todayTideRoot .tide-today-next .tide-today-row-end', banned: ['pulse'] },
  { file: 'css-src/65-tide-workout.css', selector: '#workout.tide-workout #playBtn', banned: ['fab-glow'] }
];

const FROZEN_PATHS = [
  // Sol may integrate the checkout of a new session; the timer and visuals
  // below retain dedicated safeguards rather than freezing the whole file.
  // Phase 7 may wrap route-owned hotkey lifecycle in workout-system.js.
  'workout-pip.js',
  'css-src/41-m3e-effects.css',
  'css-src/37-dark-mode.css',
  'css-src/54-v6-ai.css',
  'css-src/55-v6-profile.css',
  'css-src/99-custom-overrides.css'
];

const PAINT_PROPS = ['box-shadow', 'filter', 'backdrop-filter', '-webkit-backdrop-filter', '-webkit-filter'];
const ALLOWED_ANIM_PROPS = new Set([
  'opacity',
  'transform',
  'transform-origin',
  'offset-path',
  'offset-distance',
  'offset-rotate',
  'translate',
  'scale',
  'rotate'
]);

function readRepo(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8');
}

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function normalizeSelector(selector) {
  return selector.replace(/\s+/g, ' ').trim();
}

function extractKeyframes(css, name) {
  const source = stripComments(css);
  const re = new RegExp(`@keyframes\\s+${name.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\s*\\{`, 'g');
  const match = re.exec(source);
  assert.ok(match, `missing @keyframes ${name}`);
  let i = match.index + match[0].length;
  let depth = 1;
  while (i < source.length && depth > 0) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    i += 1;
  }
  assert.equal(depth, 0, `unbalanced @keyframes ${name}`);
  return source.slice(match.index + match[0].length, i - 1);
}

function splitDeclarations(block) {
  return block
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((decl) => {
      const idx = decl.indexOf(':');
      if (idx < 0) return null;
      return {
        prop: decl.slice(0, idx).trim().toLowerCase(),
        value: decl.slice(idx + 1).trim()
      };
    })
    .filter(Boolean);
}

function assertComposableKeyframes(body, name) {
  const frames = body.match(/(?:from|to|\d+(?:\.\d+)?%|[\d\s%,.]+)\{([^{}]*)\}/gi) || [];
  assert.ok(frames.length > 0, `@keyframes ${name} has no frames`);
  for (const frame of frames) {
    const open = frame.indexOf('{');
    const close = frame.lastIndexOf('}');
    const decls = splitDeclarations(frame.slice(open + 1, close));
    for (const { prop } of decls) {
      assert.ok(
        ALLOWED_ANIM_PROPS.has(prop),
        `@keyframes ${name} animates forbidden property: ${prop}`
      );
      assert.ok(
        !PAINT_PROPS.includes(prop),
        `@keyframes ${name} must not animate paint-heavy property: ${prop}`
      );
    }
  }
}

function extractRuleBlocks(css, selector) {
  const source = stripComments(css);
  const target = normalizeSelector(selector);
  const blocks = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(source))) {
    const selectors = match[1]
      .split(',')
      .map((part) => normalizeSelector(part))
      .filter(Boolean);
    if (selectors.includes(target)) {
      blocks.push(match[2]);
    }
  }
  return blocks;
}

function animationNamesFromValue(value) {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const tokens = part.split(/\s+/).filter(Boolean);
      return tokens.find((token) => !/^(infinite|forwards|backwards|both|none|normal|reverse|alternate|alternate-reverse|linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|running|paused|[\d.]+m?s|[\d.]+%|steps?\(.*\))$/i.test(token) && !token.startsWith('var(')) || '';
    })
    .filter(Boolean);
}

function continuousAnimationNames(css, selector) {
  const blocks = extractRuleBlocks(css, selector);
  assert.ok(blocks.length > 0, `missing rule for selector ${selector}`);
  const names = [];
  for (const block of blocks) {
    for (const { prop, value } of splitDeclarations(block)) {
      if (prop === 'animation' || prop === 'animation-name') {
        if (/\binfinite\b/i.test(value) || prop === 'animation-name') {
          names.push(...animationNamesFromValue(value));
        } else if (/\banimation\b/i.test(prop) && /\binfinite\b/i.test(block)) {
          names.push(...animationNamesFromValue(value));
        }
      }
    }
    // animation-name + animation-duration split form
    const decls = splitDeclarations(block);
    const hasInfinite = decls.some(({ prop, value }) =>
      (prop === 'animation' || prop === 'animation-iteration-count') && /\binfinite\b/i.test(value)
    );
    if (hasInfinite) {
      for (const { prop, value } of decls) {
        if (prop === 'animation' || prop === 'animation-name') {
          names.push(...animationNamesFromValue(value));
        }
      }
    }
  }
  return [...new Set(names)];
}

function assertSelectorNotBoundToBanned(css, selector, bannedNames) {
  const names = continuousAnimationNames(css, selector);
  for (const banned of bannedNames) {
    assert.ok(!names.includes(banned), `${selector} still binds continuous animation ${banned}`);
  }
  for (const name of names) {
    // Resolve keyframes from the same file first, then shared UI keyframes.
    let body = null;
    try {
      body = extractKeyframes(css, name);
    } catch {
      body = extractKeyframes(readRepo(UI_KEYFRAMES_CSS), name);
    }
    assertComposableKeyframes(body, `${selector} -> ${name}`);
  }
}

function changedFilesSinceBase() {
  const out = execFileSync(
    'git',
    ['diff', '--name-only', `${BASE_COMMIT}..HEAD`],
    { cwd: ROOT, encoding: 'utf8' }
  );
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

test('Today and Workout page CSS contain no persistent animations', () => {
  const today = readRepo(TODAY_CSS);
  const workout = readRepo(WORKOUT_CSS);
  assert.doesNotMatch(today, /animation\s*:[^;]*\binfinite\b/);
  assert.doesNotMatch(workout, /animation\s*:[^;]*\binfinite\b/);
  assert.doesNotMatch(readRepo('css-src/64-tide-today.css'), /animation\s*:[^;]*\binfinite\b/);
  assert.doesNotMatch(readRepo('css-src/65-tide-workout.css'), /animation\s*:[^;]*\binfinite\b/);
  assert.doesNotMatch(readRepo('css-src/64-tide-today.css'), /\.tl-item\b|\.tl-dot\b/);
});

test('idle visual selectors are detached from continuous motion', () => {
  for (const item of IDLE_PAGE_SELECTORS) {
    const css = readRepo(item.file);
    const names = continuousAnimationNames(css, item.selector);
    assert.deepEqual(names, [], `${item.selector} must not bind continuous motion`);
  }
});

test('legacy paint-heavy continuous animations are detached from hosts', () => {
  for (const item of FORBIDDEN_HOST_ANIMATIONS) {
    const css = readRepo(item.file);
    assertSelectorNotBoundToBanned(css, item.selector, item.banned);
  }
});

test('frozen product files stay untouched since BASE_COMMIT', () => {
  const changed = new Set(changedFilesSinceBase());
  for (const rel of FROZEN_PATHS) {
    assert.ok(!changed.has(rel), `frozen file changed: ${rel}`);
  }
  assert.ok(!changed.has('css-src/54-v6-ai.css'), 'AI page CSS must not change');
  assert.ok(!changed.has('css-src/55-v6-profile.css'), 'profile page CSS must not change');
});

test('cardio preserves frozen timing and settlement apart from reviewed calibration and optional platform safeguards', () => {
  const baseline = execFileSync('git', ['show', `${BASE_COMMIT}:workout-cardio.js`], { cwd: ROOT, encoding: 'utf8' }).replace(/\r\n/g, '\n');
  let current = readRepo('workout-cardio.js').replace(/\r\n/g, '\n');
  const permitted = [
    [
      [
        "        window.loadAppCss?.('65-tide-cardio').catch(error => window.errorBus?.report?.('workout.cardio.css', error));",
        "        const fields = modal.querySelector?.('details');",
        '        if (fields) fields.open = false;',
        "        modal.setAttribute('aria-hidden', 'false');",
        '        if (!modal.open) modal.showModal?.();'
      ].join('\n'),
      "        modal.classList.remove('hidden');\n        modal.setAttribute('aria-hidden', 'false');"
    ],
    [
      [
        '        modal.close?.();',
        "        modal.setAttribute('aria-hidden', 'true');",
        "        if (document.getElementById('workout')?.classList?.contains?.('active')) document.getElementById('playBtn')?.focus?.({ preventScroll: true });"
      ].join('\n'),
      "        modal.classList.add('hidden');\n        modal.setAttribute('aria-hidden', 'true');"
    ]
  ];
  // Only the reviewed optional audio and non-blocking Wake Lock compatibility changes.
  permitted.push(...[
  [
    "void Promise.resolve(workout.acquireWakeLock()).catch(error => window.errorBus?.report?.('workout.wakelock', error));",
    "await workout.acquireWakeLock();"
  ],
  [
    "workout.cancelTrainingSpeech?.();",
    "(window.workoutVoice?.cancel?.() ?? window.speechSynthesis.cancel());"
  ],
  [
    "    speak(text) {\n        workout.playCue?.('normal');\n        try {\n            const rate = parseFloat(data.db.rate || 1.1);\n            if (typeof window.workoutVoice?.speak === 'function') {\n                void Promise.resolve(window.workoutVoice.speak(text, { rate })).catch(() => {});\n                return;\n            }\n            const synth = window.speechSynthesis;\n            if (typeof synth?.speak !== 'function' || typeof window.SpeechSynthesisUtterance !== 'function') return;\n            synth.cancel?.();\n            const u = new window.SpeechSynthesisUtterance(text);\n            u.lang = 'zh-CN';\n            u.rate = rate;\n            u.volume = 1;\n            u.pitch = 1.05;\n            synth.speak(u);\n        } catch {}\n    },",
    "    speak(text) {\n        workout.playCue?.('normal');\n        if (window.workoutVoice?.speak) {\n            window.workoutVoice.speak(text, { rate: parseFloat(data.db.rate || 1.1) });\n            return;\n        }\n        window.speechSynthesis.cancel();\n        const u = new SpeechSynthesisUtterance(text);\n        u.lang = 'zh-CN';\n        u.rate = parseFloat(data.db.rate || 1.1);\n        u.volume = 1;\n        u.pitch = 1.05;\n        window.speechSynthesis.speak(u);\n    },"
  ]
]);
  for (const [ui, oldUi] of permitted) {
    assert.equal(current.split(ui).length - 1, 1, 'only the reviewed calibration UI replacement is allowed');
    current = current.replace(ui, oldUi);
  }
  assert.equal(current, baseline, 'cardio timing, validation, storage and execution remain frozen');
});

test('Sol preserves timing and settlement apart from reviewed UI confirmation, task handoff and optional speech safeguards', () => {
  const baseline = execFileSync('git', ['show', `${BASE_COMMIT}:workout-core.js`], { cwd: ROOT, encoding: 'utf8' });
  const current = readRepo('workout-core.js');
  for (const name of ['setTrainingPaused', 'updateUI', 'stop', 'finish']) {
    const re = new RegExp(`^    (?:async )?${name}\\([^\\n]*\\{[\\s\\S]*?^    \\},?`, 'm');
    const extract = (source) => source.replace(/\r\n/g, '\n').match(re)?.[0];
    assert.ok(extract(baseline), name);
    let body = extract(current);
    assert.ok(body, name);
    if (name === 'stop') {
      const nativeGuard = [
        '    stop(reason, options) {',
        '        const confirmedRunId = options?.confirmedRunId;',
        "        if (confirmedRunId && (this.mode === 'cardio' || !this.isPlaying ||",
        '            confirmedRunId !== (window.trainingRuntime?.getSession?.()?.runId || this._legacyRunId))) return false;'
      ].join('\n');
      const nativeConfirm = 'if(confirmedRunId || confirm("停止并保存记录？"))';
      assert.equal(body.split(nativeGuard).length - 1, 1);
      assert.equal(body.split(nativeConfirm).length - 1, 1);
      body = body.replace(nativeGuard, '    stop(reason) {').replace(nativeConfirm, 'if(confirm("停止并保存记录？"))');
    }
    if (name === 'finish') {
      const readSettlement = "        const taskSettlement = rtSession ? (window.trainingRuntime.readPlanTaskSettlement?.(rtSession.runId) || {}) : null;\n";
      const handoff = 'window.data?.handlePlanWorkoutFinished?.(historyRecord, taskSettlement);';
      assert.equal(body.split(readSettlement).length - 1, 1, 'capture the task result once before clearing the session');
      assert.equal(body.split(handoff).length - 1, 2, 'pass the captured result on both short and ordinary finish paths');
      body = body.replace(readSettlement, '').replaceAll(handoff, 'window.data?.handlePlanWorkoutFinished?.(historyRecord);');
    }

    const permittedAudio = name === 'setTrainingPaused' ? [
        ['if (!nextPaused) this.resumeTrainingSpeech?.();', 'if (!nextPaused) window.speechSynthesis.resume();'],
        ['if (nextPaused) this.cancelTrainingSpeech?.();','if (nextPaused) (window.workoutVoice?.cancel?.() ?? window.speechSynthesis.cancel());']
    ] : name === 'finish' ? [
        ['this.cancelTrainingSpeech?.();','(window.workoutVoice?.cancel?.() ?? window.speechSynthesis.cancel());']
    ] : [];
    for (const [currentAudio, oldAudio] of permittedAudio) {
        assert.equal(body.split(currentAudio).length - 1, 1, 'only reviewed non-blocking speech changes are allowed');
        body = body.replace(currentAudio, oldAudio);
    }
    assert.equal(body, extract(baseline), name);
  }
});
