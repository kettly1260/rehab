import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function load(name) {
    const window = /** @type {any} */ ({});
    vm.runInNewContext(readFileSync(new URL('../' + name, import.meta.url), 'utf8'), { window });
    return window;
}

const phases = ['left-1', 'left-2', 'right-1', 'right-2'].map((phaseId) => ({
    phaseId, kind: 'work', itemId: 'item-a', setId: 'a1', roundIndex: 0
})).concat(['b1','b2','b3'].map((setId) => ({ phaseId: setId, kind: 'work', itemId: 'item-b', setId, roundIndex: 0 })));
const evt = (phaseId, reason = 'timer-finished') => ({ type: 'phase-completed', kind: 'work', phaseId, reason });
function runtime(events) {
    const api = load('training-runtime.js').trainingRuntime;
    assert.equal(api.restoreSession({
        runId: 'run', cursor: phases.length, context: { planId: 'plan-a' }, phases, events,
        draftSnapshot: { items: [{ itemId: 'item-a', taskId: 'task-a' }, { itemId: 'item-b', taskId: 'task-b' }] }
    }), true);
    return api;
}

test('compiled settlement needs all work phases of the same set; skips and duplicates are not extra work', () => {
    const proof = runtime([evt('left-1'), evt('left-2'), evt('right-1'), evt('right-2', 'skipped'),
        evt('b1', 'user-confirmed'), evt('b1', 'user-confirmed'), evt('b3', 'zero-duration')]);
    assert.equal(proof.hasCompletedWork(), true);
    assert.equal(proof.readPlanTaskSettlement('wrong'), null);
    assert.deepEqual(JSON.parse(JSON.stringify(proof.readPlanTaskSettlement('run'))).tasks, [
        { taskId: 'task-a', expectedSets: 1, doneSets: 0 }, { taskId: 'task-b', expectedSets: 3, doneSets: 1 }
    ]);
    assert.equal(runtime([evt('left-1', 'skipped')]).hasCompletedWork(), false);
});

function apply(events, manualStop, existingB = 0, useMatchingRun = true) {
    const { dataPlanUi } = load('plan-ui.js');
    const plan = { id: 'plan-a', items: [
        { id: 'task-a', status: 'in-progress', doneSets: 0, spec: { sets: 1 } },
        { id: 'task-b', status: 'in-progress', doneSets: existingB, spec: { sets: 3 } }
    ] };
    const ctx = {
        activeRun: { planId: 'plan-a', taskId: 'task-a', taskIds: ['task-a', 'task-b'], sessionId: 'run' },
        findTask(_plan, id) { return { plan, task: plan.items.find((it) => it.id === id) }; },
        updateItemStatus(_plan, id, status, opts) {
            const item = this.findTask(_plan, id).task;
            assert.ok(item);
            Object.assign(item, { status, ...opts });
        },
        save() {}
    };
    const row = { finalizeId: useMatchingRun ? 'run' : 'other', manualStop, actualSets: [{}] };
    dataPlanUi.handlePlanWorkoutFinished.call(ctx, row, runtime(events).readPlanTaskSettlement('run'));
    assert.equal(Object.hasOwn(row, 'tasks'), false, 'settlement proof stays out of persisted history');
    return plan.items.map(({ status, doneSets }) => [status, doneSets]);
}

test('manual stop credits A only; existing B work is not erased or guessed from total activity', () => {
    const a = phases.slice(0,4).map(({ phaseId }) => evt(phaseId));
    assert.deepEqual(apply(a, true), [['done', 1], ['todo', 0]]);
    assert.deepEqual(apply(a, true, 2), [['done', 1], ['in-progress', 2]]);
    assert.deepEqual(apply(a, true, 0, false), [['todo', 0], ['todo', 0]]);
});

test('natural finish uses individual set counts and does not turn skipped sets into done tasks', () => {
    assert.deepEqual(apply(phases.map(({ phaseId }) => evt(phaseId)), false), [['done', 1], ['done', 3]]);
    assert.deepEqual(apply(phases.map(({ phaseId }) => evt(phaseId, phaseId === 'b2' ? 'skipped' : 'timer-finished')), false),
        [['done', 1], ['in-progress', 2]]);
});
