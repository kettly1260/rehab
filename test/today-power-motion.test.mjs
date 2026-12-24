import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadPlanUi() {
  const policyCode = readFileSync(new URL('../rehab-policy.js', import.meta.url), 'utf8');
  const coreCode = readFileSync(new URL('../today-view-core.js', import.meta.url), 'utf8');
  const code = readFileSync(new URL('../plan-ui.js', import.meta.url), 'utf8');
  const sandbox = {
    window: {},
    console,
    document: { querySelectorAll() { return []; } },
    requestAnimationFrame(fn) { fn(); return 1; }
  };
  sandbox.window.workout = { isPlaying: false, setMode() {}, toggle() {} };
  sandbox.ui = { async tab() {} };
  vm.runInNewContext(policyCode, sandbox);
  vm.runInNewContext(coreCode, sandbox);
  vm.runInNewContext(code, sandbox);
  return Object.assign(
    {},
    sandbox.window.dataTodayViewCore || {},
    sandbox.window.dataPlanUi || {}
  );
}

function createContext(api, plans) {
  return {
    ...api,
    db: { dailyPlans: plans, health: { weights: [], dietGoal: { dailyCal: 2000 } } },
    selectedPlanId: plans[0]?.id || '',
    getTodayDailyPlans() { return plans; },
    ensureTodayPlan() { return plans[0] || null; },
    aggregateCompletionRate() { return { done: 1, total: 2, rate: 0.5 }; },
    completionRate() { return { done: 1, total: 2, rate: 0.5 }; },
    planTypeMeta(type = 'rehab') {
      return { label: type, taskLabel: type, icon: 'fitness_center' };
    },
    logicalDateKey() { return '2026-05-25'; },
    dateKey() { return '2026-05-25'; },
    dateFromKey(value) { return new Date(`${value}T00:00:00`); },
    activeRecords(list) { return list || []; },
    sortedWeights() { return []; },
    todayCalories() { return 1500; },
    todayMacros() { return { pro: 80, carb: 180, fat: 50 }; },
    defaultDietGoals() { return { pro: 100, carb: 250, fat: 70 }; },
    todayTrainingCalories() { return 0; },
    computeStreakDays() { return 3; },
    ensurePlanPrefs() { return { showWeeklyDock: true, showCooldownDock: true }; },
    pendingCooldownCount() { return 0; },
    escapeHtml(value) { return String(value ?? ''); },
    ratio(value, total) {
      return total ? Math.max(0, Math.min(100, Math.round((value / total) * 100))) : 0;
    }
  };
}

function readTodayCss() {
  return readFileSync(new URL('../css-src/51-v6-today.css', import.meta.url), 'utf8');
}

function readGeneratedCss() {
  return readFileSync(new URL('../build/generated.css', import.meta.url), 'utf8');
}

function extractKeyframes(css, name) {
  const re = new RegExp(`@keyframes\\s+${name}\\s*\\{([\\s\\S]*?)\\n\\}`);
  const m = css.match(re);
  assert.ok(m, `missing @keyframes ${name}`);
  return m[1];
}

function assertComposable(body, name) {
  assert.doesNotMatch(body, /box-shadow|filter|backdrop-filter/, `${name} must not animate paint-heavy props`);
  assert.match(body, /opacity|transform/, `${name} should animate opacity/transform`);
}

test('Today recovery hero replaces visible ring dashboard while legacy ring helper stays idle-safe', () => {
  const api = loadPlanUi();
  const plans = [{ id: 'p1', type: 'rehab', title: '康复计划', items: [] }];
  const html = api.renderPlanTodaySection.call(createContext(api, plans));
  assert.match(html, /class="hero\b/);
  assert.match(html, /today-readiness-card/);
  assert.doesNotMatch(html, /class="rings"|class="ring ring-train/);
  const diet = api.renderPlanIntakeRing.call(createContext(api, plans));
  assert.match(diet, /class="ring ring-diet"/);
  assert.match(diet, /class="ring-motion-aura"[^>]*aria-hidden="true"/);
  assert.match(diet, /--progress:\d+;/);
  assert.match(diet, /--pro-stop:/);
});

test('Today primary action keeps the real plan task start path without a visible progress ring', () => {
  const api = loadPlanUi();
  const plans = [{ id: 'plan-x', type: 'bulk', title: '增肌', items: [{ id: 'task-x', name: '深蹲', status: 'todo', spec: { sets: 3, reps: 8 } }] }];
  const html = api.renderPlanTodaySection.call(createContext(api, plans));
  assert.doesNotMatch(html, /--plan-progress:|class="rings"/);
  const primary = api.renderTodayPrimaryAction.call(createContext(api, plans));
  assert.match(primary, /handlePlanTaskTap\('plan-x','task-x'\)/);
  assert.match(primary, /开始今日训练/);
  const diet = api.renderPlanIntakeRing.call(createContext(api, plans));
  assert.match(diet, /75%|[\d]+%/);
  assert.match(diet, /1500\/2000/);
});

test('today css has no persistent animation while preserving static aura styling', () => {
  const css = readTodayCss();
  const heroBlock = css.match(/\.hero\s*\{[\s\S]*?\n\}/)?.[0] || '';
  const ringBlock = css.match(/\.ring\s*\{[\s\S]*?\n\}/)?.[0] || '';
  assert.doesNotMatch(heroBlock, /animation:\s*glass-breathe/);
  assert.doesNotMatch(ringBlock, /animation:\s*ring-breathe/);
  assert.doesNotMatch(css, /animation\s*:[^;]*\binfinite\b/);
  assert.match(css, /\.hero-motion-aura[\s\S]*opacity:\s*\.42/);
  assert.match(css, /\.ring-motion-aura[\s\S]*opacity:\s*\.48/);
  assert.doesNotMatch(css, /\.tl-item\.now\s+\.tl-dot/);
  // The current Tide task row replaces the deleted animated timeline marker.
  const tide = readFileSync(new URL('../css-src/64-tide-today.css', import.meta.url), 'utf8');
  assert.match(tide, /\.tide-today-emblem-icon\s*\{[^}]*border-radius:\s*50%/);
  assert.match(tide, /\.tide-today-emblem-icon\s*\{[^}]*background:\s*var\(--td-inlay\)/);
  assert.doesNotMatch(tide, /animation\s*:[^;]*\binfinite\b/);
});

test('generated css ships the same idle-safe today styles', () => {
  const css = readGeneratedCss();
  const todayStart = css.indexOf('/* --- V6 Today');
  const workoutStart = css.indexOf('/* --- V6 Workout', todayStart);
  assert.ok(todayStart >= 0 && workoutStart > todayStart, 'generated css must include the today section');
  const today = css.slice(todayStart, workoutStart);
  assert.doesNotMatch(today, /animation\s*:[^;]*\binfinite\b/);
  assert.match(today, /\.hero-motion-aura[\s\S]*opacity:\s*\.42/);
  assert.match(today, /\.ring-motion-aura[\s\S]*opacity:\s*\.48/);
});
