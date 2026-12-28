import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
  // v560: allow only the reviewed table overflow and comparison layout fix.
  // Preserve the exact reviewed stylesheet across platforms; future edits require review.
  assert.equal(
    createHash('sha256').update(readRepo('css-src/54-v6-ai.css').replace(/\r\n/g, '\n')).digest('hex'),
    '7c28d024cf5ba6e8c409e992080733356c3dabb832e2f04260ac488cd81bb9fa',
    'reviewed AI page CSS changed'
  );
  assert.ok(!changed.has('css-src/55-v6-profile.css'), 'profile page CSS must not change');
});

// P1a.2b exception: reviewed native-transaction ACK replaces the old
// success-before-save implementation. Pin exact approved changed methods,
// not the surrounding file or the motion baseline. Any future edit to these
// methods still requires a new explicit review and the semantic/native gates.
function method(source, name) {
  return source.replace(/\r\n/g, '\n').match(new RegExp(
    `^    (?:async )?${name}\\([^\\n]*\\{[\\s\\S]*?^    \\},?`, 'm'
  ))?.[0];
}
const ACK_REVIEWED_METHODS = Object.freeze({
  saveCardioEdit: '90c83eafbf51ab2674e9460b1f15ae6b3610bf01023e843886947ae57e35aff8',
  updateDiscardAction: 'bff3b5af15325babe45be6c6bb6c699f1607aa1492b70bc51a8d23b05f1c8549',
  discardCardioEdit: '50d467c7fc1867aa979e1c112765ad1e7bc86399daaa8999a272dc2ca0203096',
  finish: '968132e299745c77ff2c42262ce3addfae624fe7c1eda2c8bf19c7d7a5629308',
  stopSettlementPlayback: 'e98cb59ab0eeff8bbb4fdc0e6f152dee91f6881c8e3693828647614da1a1bba0',
  cleanupSettlement: '6c96f2d1e3d8e3c0868e559aafe7bea0e09fcc0f317960db4e823fc79be4302c',
  durableSettlement: '39d72340902ff3e45832dfae6e7aa740a2f493538eb43b0e83bc8dd14741ad60',
  commitPendingSettlementImpl: '16235fbac993cfa2ece7cf8fc69c92ca9165f6c5ea55912d7903ea45bf128148',
  discardCardioEditImpl: '78d511f19cd296607882b91f4acb2d587ef9b7db01633072853a1ab1a6cb89be',
  writePendingSettlement: '4aa3b2d6dd9691cf178fb199ed0377c41a6d18dec7eefa1d2ef3573d2371afd0'
});
function reviewedAckMethod(source, name) {
  const body = method(source, name);
  assert.ok(body, name);
  assert.equal(createHash('sha256').update(body).digest('hex'), ACK_REVIEWED_METHODS[name], `reviewed ACK method changed: ${name}`);
  return body;
}
function ordered(source, ...needles) {
  let last = -1;
  for (const needle of needles) {
    const at = source.indexOf(needle, last + 1);
    assert.ok(at > last, `missing or out-of-order ACK step: ${needle}`);
    last = at;
  }
}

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
  // Explicitly reviewed persistence-only no-op guard. The cardio update still
  // paints exactly as before; dedicated tests assert changed values save.
  const cardioNoop = [
    '        const next = { type: plan.type, weight: plan.weight, target: plan.target };',
    '        const previous = data.db.cardio;',
    '        if (!previous || Object.keys(previous).length !== 3 || Object.keys(next).some(key => previous[key] !== next[key])) {',
    '            data.db.cardio = next;',
    '            data.save({ render: false });',
    '        }'
  ].join('\n');
  assert.equal(current.split(cardioNoop).length - 1, 1, 'only the reviewed cardio no-op persistence guard may change');
  current = current.replace(cardioNoop, '        data.db.cardio = { type: plan.type, weight: plan.weight, target: plan.target };\n        data.save({ render: false });');
  const ackEdges = [
    ["        if (!this.isRunning && window.workoutState?.readPendingSettlement?.()) return window.workoutState.retryPendingSettlement();\n", ''],
    [
      [
        "        this._pendingFinalizeRunId = this.runId || this._lastRunId || data.generateRecordId('cardio-finalize');",
        "        const entry = { version: 1, kind: 'cardio', runId: this._pendingFinalizeRunId,",
        '            generation: window.workoutState.settlementGeneration(), editor: { plan, duration, calories } };',
        '        const journalReady = window.workoutState.writePendingSettlement(entry);',
        '        this.reset();',
        '        this.showEditModal(plan, duration, calories);',
        '        if (!journalReady) window.workoutState.journalFailureNotice();'
      ].join('\n'),
      "        this._pendingFinalizeRunId = this.runId || this._lastRunId || '';\n        this.reset();\n        this.showEditModal(plan, duration, calories);"
    ],
    ['        this._editOriginalCalories = calories;\n        this.updateEditCalories();\n        this.updateDiscardAction();', '        this._editOriginalCalories = calories;\n        this.updateEditCalories();']
  ];
  for (const [reviewed, old] of ackEdges) {
    assert.equal(current.split(reviewed).length - 1, 1, 'only reviewed cardio ACK edge may change');
    current = current.replace(reviewed, old);
  }
  for (const name of ['updateDiscardAction', 'discardCardioEdit']) {
    const reviewed = reviewedAckMethod(current, name);
    assert.equal(current.split(reviewed + '\n\n').length - 1, 1);
    current = current.replace(reviewed + '\n\n', '');
  }
  const saveAck = reviewedAckMethod(current, 'saveCardioEdit');
  assert.ok(method(baseline, 'saveCardioEdit'));
  current = current.replace(saveAck, method(baseline, 'saveCardioEdit'));
  assert.equal(current, baseline, 'cardio timing, validation, storage and execution remain frozen outside the reviewed ACK exception');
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
      // Explicitly return the ACK promise so callers can await completion.
      assert.equal(body.split('return this.finish();').length - 1, 1);
      body = body.replace('return this.finish();', 'this.finish();');
    }
    if (name === 'finish') {
      reviewedAckMethod(current, 'finish');
      reviewedAckMethod(current, 'stopSettlementPlayback');
      reviewedAckMethod(current, 'cleanupSettlement');
      // Old finish announced before save; that ordering is explicitly rejected.
      // The separately pinned ACK contract below verifies replacement ordering.
      continue;
    }

    const permittedAudio = name === 'setTrainingPaused' ? [
        ['if (!nextPaused) this.resumeTrainingSpeech?.();', 'if (!nextPaused) window.speechSynthesis.resume();'],
        ['if (nextPaused) this.cancelTrainingSpeech?.();','if (nextPaused) (window.workoutVoice?.cancel?.() ?? window.speechSynthesis.cancel());']
    ] : [];
    for (const [currentAudio, oldAudio] of permittedAudio) {
        assert.equal(body.split(currentAudio).length - 1, 1, 'only reviewed non-blocking speech changes are allowed');
        body = body.replace(currentAudio, oldAudio);
    }
    assert.equal(body, extract(baseline), name);
  }
});


test('reviewed settlement ACK preserves captured run, pending journal, native proof and completion ordering', () => {
  const cardio = readRepo('workout-cardio.js');
  const core = readRepo('workout-core.js');
  const state = readRepo('workout-state.js');
  const lazy = readRepo('src/features/workout/settlement-commit.js');
  const saveCardio = reviewedAckMethod(cardio, 'saveCardioEdit');
  ordered(method(cardio, 'stop'), 'shouldSaveCardioSession(this.seconds)', 'writePendingSettlement(entry)', 'this.reset()', 'this.showEditModal');
  ordered(saveCardio, 'shouldSaveCardioSession(duration)', 'await lock.acquire(finalizeId, { force: false })',
    "id: existing?.record?.id || data.generateRecordId('history')", 'record.finalizeId = finalizeId',
    'writePendingSettlement(entry)', 'await window.workoutState.commitPendingSettlement(entry)');
  assert.doesNotMatch(saveCardio, /markFinalized|history\.append|saveAndBackup/);
  const finish = reviewedAckMethod(core, 'finish');
  ordered(finish, 'readPlanTaskSettlement?.(rtSession.runId)', 'const record = structuredClone', 'const tooShort = duration < 20 && !compiledNormalFinish',
    'writePendingSettlement(entry)', 'this.stopSettlementPlayback()', 'if (!journalReady)', 'await window.workoutState.commitPendingSettlement(entry)');
  assert.equal(finish.split('readPlanTaskSettlement?.(rtSession.runId)').length - 1, 1);
  assert.doesNotMatch(finish, /markFinalized|history\.append|训练完成['"]/);
  const stop = reviewedAckMethod(core, 'stopSettlementPlayback');
  ordered(stop, 'this.isPlaying = false', 'clearInterval(this.timer)', 'this.cancelTrainingSpeech?.()', "phase: 'settlement-pending'");
  assert.doesNotMatch(stop, /phase: 'completed'/);
  const journal = reviewedAckMethod(state, 'writePendingSettlement');
  ordered(journal, 'localStorage.setItem(this.PENDING_KEY, raw)', 'localStorage.getItem(this.PENDING_KEY) === raw', 'if (confirmed)');
  const proof = reviewedAckMethod(lazy, 'durableSettlement');
  ordered(proof, "db.transaction(['kv', 'history'], 'readonly')", 'tx.oncomplete = resolve', 'matches.length > 1', 'matches[0]?.deleted');
  const ack = reviewedAckMethod(lazy, 'commitPendingSettlementImpl');
  ordered(ack, 'await this.durableSettlement(entry)', 'await lock.acquire(entry.runId, { force: false })',
    'await this.durableSettlement(entry)', 'writePendingSettlement(entry)', 'deferCommit: true',
    'data.db.history.unshift(record)', 'data.save({ render: false, sync: false })',
    'await data.flush({ sync: false })', 'durable = await this.durableSettlement(entry)', 'if (!durable.complete)', 'saved = true;',
    'markFinalized', 'clearPendingSettlement(entry.runId)', "phase: 'completed'");
  assert.doesNotMatch(ack.slice(0, ack.indexOf('saved = true;')), /markFinalized|clearPendingSettlement|history\.append|phase: 'completed'/);
  // Reviewed stale-local receipt handling: durable receipt evidence remains authoritative,
  // but never silently adopts a foreign working revision or runs an old completion callback.
  assert.match(proof, /if \(matches\[0\]\?\.deleted\) return \{ receipt: matches\[0\], discarded: true, planSaved \}/);
  ordered(ack, 'saved = true;', 'const live = data.db.history', 'const stale = JSON.stringify(live || null) !== JSON.stringify(durable.receipt || null)', 'const completed = !durable.discarded && !stale;', 'if (completed) data.acknowledgeSyncIntent?.(intent)', 'finalizer?.markFinalized?.(entry.runId)', 'clearPendingSettlement(entry.runId)', 'if (completed)', "phase: 'completed'", "if (completed && typeof callback === 'function') callback()", 'if (stale) window.toast?.show?.');
  assert.doesNotMatch(ack.slice(ack.indexOf('saved = true;')), /data\.save\(|data\.flush\(|setTrusted|\.history\.(?:unshift|push|splice)/);

  const discard = reviewedAckMethod(lazy, 'discardCardioEditImpl');
  ordered(discard, 'pending.runId === cardio._pendingFinalizeRunId && !pending.record', 'clearPendingSettlement(pending.runId)');
});
