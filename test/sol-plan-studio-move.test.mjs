import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import '../rehab-policy.js';
import { previewPlanTaskMove, stagePlanTaskMove } from '../src/features/plan-studio/move.js';

const policy = Reflect.get(globalThis, 'planPolicy');
const from = '2026-12-17';
const to = '2026-12-19';
const spec = { mode: 'hold', sets: 1, reps: 1, work: 12, repRest: 0, actionRest: 0 };
const task = () => ({ id: 'moving', status: 'todo', name: '移动测试动作', spec: { ...spec }, updatedAt: 100 });
const command = { planId: 'source', taskId: 'moving', targetDate: to };
const plan = (id, date, items) => ({ id, date, type: 'rehab', title: '验收计划', source: 'manual', updatedAt: 100, items });
const schedule = () => ({ state: 'ready', revision: 1, settings: { availability: [{ date: to, minutes: 20 }] } });
const fixture = () => ({ dailyPlans: [plan('source', from, [task(), { ...task(), id: 'stay' }]),
    plan('target', to, [{ ...task(), id: 'other' }])], health: {} });
const rx = (id, date, overrides = {}) => ({
    id, weekStart: date, updatedAt: 100,
    actions: [{ name: task().name, prescriptionActionId: 'move-rx', status: 'continued', spec: { ...spec }, ...overrides }]
});
const { ensureTaskShape } = runInNewContext(`${readFileSync(new URL('../plan-store.js', import.meta.url), 'utf8')}\nwindow.dataPlanStore;`, { window: { planPolicy: policy } });
/** @param {object | null} [feedback] */
const productionTask = (feedback = undefined) => structuredClone(ensureTaskShape.call({ ensureRecordMeta() {} },
    { ...task(), feedback }, { nowTs: 100 }));

test('date move only stages detached rows; existing and new targets preserve task and neighbors', () => {
    for (const newTarget of [false, true]) {
        const db = fixture();
        if (newTarget) db.dailyPlans.pop();
        const before = structuredClone(db);
        const input = { db, policy, schedule: schedule(), command };
        const preview = previewPlanTaskMove(input);
        assert.ok(preview.ok);
        assert.deepEqual(preview.summary, { taskName: task().name, sourceDate: from, targetDate: to });
        const staged = stagePlanTaskMove({ ...input, ...preview.intent });
        assert.ok(staged.ok);
        assert.deepEqual(staged.after.source.items, [before.dailyPlans[0].items[1]]);
        assert.deepEqual(staged.after.target.items.at(-1), task());
        assert.notEqual(staged.after.target.items.at(-1), db.dailyPlans[0].items[0]);
        assert.equal(staged.targetIsNew, newTarget);
        assert.equal(staged.after.target.date, to);
        assert.equal(staged.after.target.id, newTarget ? undefined : 'target');
        if (!newTarget) assert.deepEqual(staged.after.target.items[0], before.dailyPlans[1].items[0]);
        assert.deepEqual(db, before, 'neither read nor staging writes the source, the target, or the archive');
    }
});

test('date move accepts missing or all-default production feedback without clearing the task fields', () => {
    const normalized = productionTask();
    assert.deepEqual(normalized.feedback, {
        rpe: null, painScore: null, painPart: '', wantsContinue: null, noIncrease: false,
        keepNextTime: false, unsuitable: false, note: '', doneAt: 0
    });
    for (const original of [normalized, productionTask(null), task()]) {
        const db = fixture();
        db.dailyPlans[0].items[0] = original;
        const before = structuredClone(db);
        const input = { db, policy, schedule: schedule(), command };
        const preview = previewPlanTaskMove(input);
        assert.ok(preview.ok, JSON.stringify(preview));
        const staged = stagePlanTaskMove({ ...input, ...preview.intent });
        assert.ok(staged.ok, JSON.stringify(staged));
        assert.deepEqual(staged.after.target.items.at(-1), original);
        assert.deepEqual(db, before);
    }
});

test('date move still rejects recorded feedback and unknown shapes, including feedback submitted after preview', () => {
    const cases = [
        ...[{ painScore: 0 }, { wantsContinue: false }, { unsuitable: true }, { noIncrease: true },
            { keepNextTime: true }, { rpe: 1 }, { doneAt: 1 }, { note: '测试反馈' }]
            .map((feedback) => productionTask(feedback).feedback),
        { ...productionTask().feedback, futureField: false },
        { ...productionTask().feedback, doneAt: '0' }, {}, [], false, 0, ''
    ];
    for (const feedback of cases) {
        const input = { db: fixture(), policy, schedule: schedule(), command };
        const preview = previewPlanTaskMove(input);
        assert.ok(preview.ok);
        Object.assign(input.db.dailyPlans[0].items[0], { feedback });
        const current = structuredClone(input.db);
        for (const result of [previewPlanTaskMove(input), stagePlanTaskMove({ ...input, ...preview.intent })]) {
            assert.equal(result.ok, false, JSON.stringify(feedback));
            if (!result.ok) assert.equal(result.code, 'training_facts');
        }
        assert.deepEqual(input.db, current);
    }
});

test('date move rejects feedback, active or completed work, locks, rest days, missing settings, and target duplicates', () => {
    const cases = /** @type {const} */ ([
        ['training_facts', (input) => { input.db.dailyPlans[0].items[0].status = 'done'; }],
        ['training_facts', (input) => { input.db.dailyPlans[0].items[0].status = 'in-progress'; }],
        ['training_facts', (input) => { input.db.dailyPlans[0].items[0].doneSets = 1; }],
        ['training_facts', (input) => { input.db.dailyPlans[0].items[0].feedback = { doneAt: 1 }; }],
        ['training_facts', (input) => { input.activeRun = { planId: 'source', taskIds: ['moving'] }; }],
        ['locked', (input) => { input.db.dailyPlans[0].items[0].userOverride = true; }],
        ['linked_tasks', (input) => { input.db.dailyPlans[0].items[1].cooldownRefs = ['moving']; }],
        ['rest_day', (input) => { input.schedule.settings.availability = [{ date: to, rest: true }]; }],
        ['rest_day', (input) => { input.schedule.settings.availability = [{ date: to, minutes: 0 }]; }],
        ['schedule_unavailable', (input) => { input.schedule = { state: 'invalid' }; }],
        ['same_day', (input) => { input.command.targetDate = from; }],
        ['invalid_target', (input) => { input.command.targetDate = '2026-02-31'; }],
        ['target_conflict', (input) => { input.db.dailyPlans.push(plan('extra', to, [])); }],
        ['duplicate_task', (input) => { input.db.dailyPlans[1].items.push(task()); }]
    ]);
    for (const [reason, change] of cases) {
        const input = { db: fixture(), policy, schedule: schedule(), command: { ...command } };
        change(input);
        const before = structuredClone(input.db);
        const result = previewPlanTaskMove(input);
        assert.equal(result.ok, false, reason);
        if (!result.ok) assert.equal(result.code, reason);
        assert.deepEqual(input.db, before);
    }
});

test('date move reads effective prescriptions on both days; a later stop, new dosage, or pending Rx cannot be moved through', () => {
    const cases = /** @type {const} */ ([
        [{ status: 'stopped' }, 'rx_stopped'],
        [{ status: 'watch' }, 'rx_review'],
        [{ spec: { ...spec, work: 0 } }, 'rx_review'],
        [{ spec: { ...spec, work: 6 } }, 'rx_review'],
        [{}, 'rx_revision']
    ]);
    for (const [overrides, reason] of cases) {
        const db = fixture();
        db.health = { rehabWeekly: [rx('before', from), rx('after', to, overrides)] };
        db.dailyPlans[0].items[0].prescriptionActionId = 'move-rx';
        const input = { db, policy, schedule: schedule(), command };
        const before = structuredClone(db);
        const result = previewPlanTaskMove(input);
        assert.equal(result.ok, false, reason);
        if (!result.ok) assert.equal(result.code, reason);
        assert.deepEqual(db, before);
    }
});

test('date move revalidates a pending intent against same-timestamp plan edits and newly changed settings', () => {
    for (const change of [
        (input) => { input.db.dailyPlans[0].items[0].spec.work = 7; },
        (input) => { input.db.dailyPlans[1].items.push({ ...task(), id: 'concurrent-task' }); },
        (input) => { input.schedule.revision++; }
    ]) {
        const input = { db: fixture(), policy, schedule: schedule(), command };
        const preview = previewPlanTaskMove(input);
        assert.ok(preview.ok);
        change(input);
        const newest = structuredClone(input.db);
        const staged = stagePlanTaskMove({ ...input, ...preview.intent });
        assert.equal(staged.ok, false);
        if (!staged.ok) assert.equal(staged.code, 'changed_since_preview');
        assert.deepEqual(input.db, newest, 'the racing update survives untouched');
    }
    const input = { db: fixture(), policy, schedule: schedule(), command };
    input.db.dailyPlans.pop();
    const preview = previewPlanTaskMove(input);
    assert.ok(preview.ok);
    input.db.dailyPlans.push(plan('other-tab-created', to, []));
    const staged = stagePlanTaskMove({ ...input, ...preview.intent });
    assert.equal(staged.ok, false);
    if (!staged.ok) assert.equal(staged.code, 'changed_since_preview');
});

test('a date move confirmation cannot be reused for a different task or another empty date', () => {
    const db = fixture();
    db.dailyPlans.pop();
    const input = { db, policy, schedule: { state: 'unset', revision: 0 }, command };
    const preview = previewPlanTaskMove(input);
    assert.ok(preview.ok);
    for (const changed of [{ ...command, taskId: 'stay' }, { ...command, targetDate: '2026-12-20' }]) {
        const staged = stagePlanTaskMove({ ...input, expected: preview.intent.expected, command: changed });
        assert.equal(staged.ok, false);
        if (!staged.ok) assert.equal(staged.code, 'changed_since_preview');
    }
});
