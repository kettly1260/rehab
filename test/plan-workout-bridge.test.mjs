import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { installSettlementFixture } from './workout-settlement-fixture.mjs';
import { countSessions } from '../src/features/records/index.js';
import { makeGoalCompletionReceipt, saveGoalCompletionReceipt, projectLocalGoalCompletions,
  LOCAL_GOAL_COMPLETIONS_KEY } from '../src/features/records/training-goal-completions.js';

function makeElement() {
  return {
    innerText: '',
    textContent: '',
    style: {},
    classList: {
      add() {},
      remove() {},
      toggle() {}
    },
    setAttribute() {},
    appendChild() {},
    querySelector() {
      return makeElement();
    }
  };
}

function loadWorkoutCore() {
  const code = readFileSync(new URL('../workout-core.js', import.meta.url), 'utf8');
  const calls = [];
  const elements = new Map();
  const workoutEngine = { state: { phase: 'completed' } };
  const activeRun = /** @type {any} */ ({ planId: 'plan-1', taskId: 'task-1', previousPlan: [{ id: 'previous' }] });
  const data = /** @type {any} */ ({
    activeRun,
    db: { actualSetsBuffer: [], history: [], dailyPlans: [{ id: 'plan-1', items: [{ id: 'task-1' }, { id: 'task-2' }] }] },
    findTask(planId, taskId) { const plan = this.db.dailyPlans.find(p=>p.id===planId); return { plan, task: plan?.items.find(t=>t.id===taskId) }; },
    generateRecordId(prefix) {
      return `${prefix}-1`;
    },
    logicalDateKey() {
      return '2026-05-25';
    },
    _planActions() {
      return [{ id: 'plan-run-task-1', name: '计划·基础臀桥' }];
    },
    activeRecords(list) {
      return list || [];
    },
    _replacePlanActions(actions) {
      calls.push(['replace-plan-actions', actions.map((item) => item.id).join(',')]);
    },
    updatePlanWorkoutBanner() {
      calls.push(['update-banner']);
    },
    handlePlanWorkoutFinished(record) {
      calls.push(['plan-finished', record.duration, record.manualStop]);
      this.activeRun = null;
    },
    save() {
      calls.push(['save']);
    },
    saveAndBackup() {
      calls.push(['save-and-backup']);
    }
  });
  const sandbox = {
    console,
    window: /** @type {any} */ (null),
    workout: {
      mode: 'strength',
      totalSec: 12,
      isPlaying: true,
      isPaused: false,
      timer: null,
      sessionInt: null,
      _manualStopRequested: false,
      _speechWatchdog: null,
      _audioKeepAliveInt: null,
      _countResolve: null,
      _speakResolve: null,
      _phaseLeft: null,
      _lastActiveAt: null,
      updatePipButton() {},
      renderPip() {},
      closePip() {},
      releaseWakeLock() {},
      speak(message) {
        calls.push(['speak', message]);
      }
    },
    workoutEngine,
    data,
    navigator: {},
    CustomEvent: function CustomEvent(type, init) {
      return { type, detail: init?.detail };
    },
    clearInterval() {},
    alert(message) {
      calls.push(['alert', message]);
    },
    document: {
      body: { classList: { toggle() {} } },
      getElementById(id) {
        if (id === 'globalTrainingBar') return null;
        if (!elements.has(id)) elements.set(id, makeElement());
        return elements.get(id);
      },
      querySelector() {
        return makeElement();
      },
      querySelectorAll(selector) {
        if (selector === '.stat-label') return [makeElement(), makeElement(), makeElement()];
        return [];
      },
      createElement() {
        return makeElement();
      }
    }
  };
  sandbox.window = {
    data,
    workoutEngine,
    dispatchEvent() {},
    errorBus: { event() {} },
    haptics: { success() {} },
    speechSynthesis: { cancel() {} },
    toast: {
      show(message, type) {
        calls.push(['toast', message, type]);
      }
    }
  };
  const localStorage = installSettlementFixture(sandbox, data);
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(new URL('../workout-state.js', import.meta.url), 'utf8'), sandbox);
  vm.runInContext(code, sandbox);
  return { ...sandbox, calls, localStorage };
}

test('natural short plan workout completes plan task without creating history', async () => {
  const ctx = loadWorkoutCore();

  await ctx.workout.finish();

  assert.deepEqual(ctx.calls.filter((call) => call[0] === 'plan-finished'), [['plan-finished', 12, false]]);
  assert.deepEqual(ctx.data.db.history, []);
  assert.equal(ctx.calls.some((call) => call[0] === 'alert'), false);
});

/** @type {Pick<LockManager, 'request'>} */
const localGoalLock = { request: (_name, callback) => Promise.resolve().then(() => callback(null)) };

async function localGoalFixture(manualStop = false) {
  const ctx = loadWorkoutCore();
  const activeRun = ctx.data.activeRun;
  activeRun.sessionId = 'sol-session';
  activeRun.taskIds = ['task-1', 'task-2'];
  activeRun.executionMode = 'continuous';
  Object.assign(ctx.workout, {
    totalSec: 42,
    _manualStopRequested: manualStop,
    _workoutActionsSnapshot: activeRun.taskIds.map((taskId) => ({ id: `plan-run-${taskId}`, taskId })),
  });
  Object.assign(ctx.window, { trainingRuntime: {
    getSession: () => ({ runId: 'sol-run' }), hasCompletedWork: () => !manualStop,
    markFinalized() {}, clearSession() {}
  } });
  await ctx.workout.finish();
  const history = JSON.parse(JSON.stringify(ctx.data.db.history));
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const proof = {
    runId: 'sol-run', planId: 'plan-1', sessionId: 'sol-session', completedWork: !manualStop,
    taskIds: ['task-1', 'task-2'], goalIdsByTask: { 'task-1': ['strength', 'cardio'], 'task-2': ['strength'] }
  };
  return { history, proof, storage, values };
}

test('Sol real finish record can credit two goals without creating a second physical session or duration', async () => {
  const { history, proof, storage } = await localGoalFixture();
  assert.equal(history.length, 1);
  assert.equal(history[0].finalizeId, 'sol-run');
  assert.equal(history[0].manualStop, false);
  const settled = await Promise.all([
    saveGoalCompletionReceipt(storage, localGoalLock, history[0], proof),
    saveGoalCompletionReceipt(storage, localGoalLock, history[0], proof)
  ]);
  assert.deepEqual(settled, [{ ok: true, duplicate: false }, { ok: true, duplicate: true }]);
  assert.equal(countSessions(history), 1);
  const receipt = makeGoalCompletionReceipt(history[0], proof);
  assert.deepEqual(receipt?.goalIds, ['cardio', 'strength']);
  const reopened = { ...storage };
  assert.deepEqual(projectLocalGoalCompletions(reopened, [...history, ...history]), {
    sessions: 1, seconds: 42, goalSessions: { cardio: 1, strength: 1 }
  });
  assert.equal(history.length, 1);
  assert.ok(!('goalIds' in history[0]));
});

test('Sol stop, absent identity and failed writes cannot become completed goal credit', async () => {
  const stopped = await localGoalFixture(true);
  assert.equal(stopped.history[0].manualStop, true);
  assert.deepEqual(await saveGoalCompletionReceipt(stopped.storage, localGoalLock, stopped.history[0], {
    ...stopped.proof, completedWork: true,
  }), { ok: false, reason: 'no_completion_proof' });
  const { history, proof, storage } = await localGoalFixture();
  assert.equal(makeGoalCompletionReceipt(history[0], { ...proof, runId: 'unrelated' }), null);
  assert.equal(makeGoalCompletionReceipt({ ...history[0], actions: [{ name: 'same name' }] }, proof), null);
  assert.equal(makeGoalCompletionReceipt({ ...history[0], planShortRun: true }, proof), null);
  const full = { ...storage, setItem() { throw new Error('quota'); } };
  assert.deepEqual(await saveGoalCompletionReceipt(full, localGoalLock, history[0], proof), {
    ok: false, reason: 'storage_unavailable'
  });
  assert.deepEqual(projectLocalGoalCompletions(storage, history), { sessions: 0, seconds: 0, goalSessions: {} });
});

test('Sol two finalized segments in the same physical session sum seconds, not session counts', async () => {
  const { history, proof, storage } = await localGoalFixture();
  const later = { ...history[0], id: 'history-next', finalizeId: 'run-next', dayKey: '2026-05-26', duration: 12 };
  const wrote = await saveGoalCompletionReceipt(storage, localGoalLock, history[0], proof);
  const added = await saveGoalCompletionReceipt(storage, localGoalLock, later, { ...proof, runId: 'run-next' });
  assert.equal(wrote.ok && added.ok, true);
  assert.equal(countSessions([...history, later]), 1);
  assert.deepEqual(projectLocalGoalCompletions(storage, [...history, later, later]), {
    sessions: 1, seconds: 54, goalSessions: { cardio: 1, strength: 1 }
  });
});

test('Sol removed or replaced history cannot be resurrected by an old receipt or conflicting duplicate', async () => {
  const { history, proof, storage, values } = await localGoalFixture();
  const original = history[0];
  assert.equal((await saveGoalCompletionReceipt(storage, localGoalLock, original, proof)).ok, true);
  const conflict = await saveGoalCompletionReceipt(storage, localGoalLock, original, {
    ...proof, goalIdsByTask: { 'task-1': ['cardio'] },
  });
  assert.deepEqual(conflict, { ok: false, reason: 'conflicting_receipt' });
  const empty = { sessions: 0, seconds: 0, goalSessions: {} };
  for (const replaced of [[], [{ ...original, id: 'remote-copy' }],
    [original, { ...original, id: 'remote-copy' }], [original, { ...original, deleted: true }],
    [{ ...original, duration: 50 }], [{ ...original, actions: [] }]
  ]) assert.deepEqual(projectLocalGoalCompletions(storage, replaced), empty);
  assert.equal(projectLocalGoalCompletions(storage, history).sessions, 1);
  values.set(LOCAL_GOAL_COMPLETIONS_KEY, '{}');
  assert.deepEqual(projectLocalGoalCompletions(storage, history), empty);
});

test('Settlement rejection leaves pending intent, no completion, then retries exact receipt once', async () => {
  const ctx = loadWorkoutCore();
  ctx.data.activeRun = null;
  ctx.workout.totalSec = 42;
  ctx.data.failSettlementFlush = true;
  let final = 0;
  ctx.window.trainingRuntime = {
    getSession: () => ({ runId: 'ack-run' }), hasCompletedWork: () => true,
    markFinalized() { final++; }, clearSession() {}
  };
  ctx.localStorage.setItem('rehab_active_session', '{"runId":"ack-run","isPlaying":true}');
  assert.equal(await ctx.workout.finish(), false);
  assert.equal(ctx.workout.isPlaying, false);
  assert.equal(ctx.localStorage.getItem(ctx.data.DB_KEY), null);
  assert.ok(ctx.localStorage.getItem('rehab_active_session'));
  const pending = ctx.window.workoutState.readPendingSettlement();
  assert.equal(pending.runId, 'ack-run');
  assert.equal(final, 0);
  assert.ok(!ctx.calls.some(c => c[0] === 'speak' && c[1] === '训练完成'));
  assert.equal(await ctx.window.workoutState.restoreIfNeeded(), false);
  ctx.data.failSettlementFlush = false;
  assert.equal(await ctx.window.workoutState.retryPendingSettlement(), true);
  const history = JSON.parse(ctx.localStorage.getItem(ctx.data.DB_KEY)).history;
  assert.equal(history.length, 1);
  assert.equal(history[0].id, pending.record.id);
  assert.equal(history[0].finalizeId, 'ack-run');
  assert.equal(ctx.localStorage.getItem('rehab_active_session'), null);
  assert.equal(ctx.window.workoutState.readPendingSettlement(), null);
  assert.equal(final, 1);
  assert.equal(await ctx.window.workoutState.retryPendingSettlement(), false);
  // Crash after the commit but before journal cleanup: exact receipt is
  // discovered durably without another snapshot write.
  ctx.window.workoutState.writePendingSettlement(pending);
  ctx.data.failSettlementFlush = true;
  assert.equal(await ctx.window.workoutState.retryPendingSettlement(), true);
  assert.equal(JSON.parse(ctx.localStorage.getItem(ctx.data.DB_KEY)).history.length, 1);
});

test('Settlement journal write denial retains in-memory intent and prior recovery', async () => {
  const ctx = loadWorkoutCore();
  ctx.data.activeRun = null;
  ctx.workout.totalSec = 45;
  ctx.localStorage.setItem('rehab_active_session', '{"isPlaying":true}');
  const originalWrite = ctx.localStorage.setItem;
  ctx.localStorage.setItem = (key, value) => {
    if (key === 'rehab_pending_settlement_v1') throw new Error('quota');
    originalWrite(key, value);
  };
  assert.equal(await ctx.workout.finish(), false);
  assert.equal(ctx.localStorage.getItem(ctx.data.DB_KEY), null);
  assert.ok(ctx.localStorage.getItem('rehab_active_session'));
  assert.equal(ctx.window.workoutState.readPendingSettlement().record.duration, 45);
  ctx.localStorage.setItem = originalWrite;
  assert.equal(await ctx.window.workoutState.retryPendingSettlement(), true);
  assert.equal(JSON.parse(ctx.localStorage.getItem(ctx.data.DB_KEY)).history.length, 1);
});
