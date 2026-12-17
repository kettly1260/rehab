import test from 'node:test';
import assert from 'node:assert/strict';
import '../rehab-policy.js';
import { plannedDuration, readPlanStudioWeek, shiftPlanDate, validDateKey } from '../src/features/plan-studio/model.js';

const today = '2025-01-02';
const timed = { mode: 'hold', sets: 1, reps: 1, work: 12, actionRest: 0, repRest: 0 };
const task = (id, spec, input = {}) => ({ id, name: id, status: 'todo', category: 'main', spec, ...input });
const plan = (id, date, items) => ({ id, date, title: id, type: 'rehab', items });
const policy = Reflect.get(globalThis, 'planPolicy');

test('Plan Studio groups a seven-day natural week across New Year without changing the supplied DB', () => {
    const active = plan('today', today, [
        task('ready-timer', timed, { goalIds: ['rehab', 'strength'] }),
        task('missing-seconds', { mode: 'hold', sets: 1, work: 0 }),
        task('marked-done', timed, { status: 'done' }),
        task('removed', timed, { deleted: true })
    ]);
    const db = { dailyPlans: [active, plan('future', '2025-01-04', [task('manual', { mode: 'reps', sets: 1, reps: 30, work: 0 })])], health: {} };
    const data = { db, logicalDateKey: () => today };
    const initial = structuredClone(db);
    const result = readPlanStudioWeek({ data, policy, getAvailability: (date) => date === '2025-01-05' ? { rest: true } : undefined });
    assert.equal(result.start, '2024-12-30');
    assert.equal(result.end, '2025-01-05');
    assert.equal(result.selected, today);
    assert.equal(result.days.length, 7);
    const day = result.days.find((row) => row.key === today);
    assert.ok(day);
    assert.deepEqual([day.ready, day.pending, day.done, day.stopped], [1, 1, 1, 0]);
    assert.equal(day.lower, 12, 'one action counts once even when it has multiple goals');
    assert.equal(plannedDuration(day), '12 秒');
    const future = result.days.find((row) => row.key === '2025-01-04');
    assert.ok(future);
    assert.deepEqual([future.lower, future.upper, future.approximate], [75, 120, true]);
    assert.equal(plannedDuration(future), '约 1–2 分钟');
    assert.deepEqual(result.days.at(-1)?.availability, { rest: true });
    assert.equal(result.days[0].availability, undefined, 'no fabricated rest days');
    assert.deepEqual(db, initial);
    assert.equal(shiftPlanDate('2024-12-31', 1), '2025-01-01');
    assert.equal(validDateKey('2025-02-31'), '');
});

test('Plan Studio separates current stop, same-revision dose drift and independent risk, keeping history view-only', () => {
    const rx = [
        { name: '正式动作', prescriptionActionId: 'rx-on', status: 'continued', spec: timed },
        { name: '停止动作', prescriptionActionId: 'rx-stop', status: 'stopped', spec: timed },
        { name: '观察动作', prescriptionActionId: 'rx-watch', status: 'watch', spec: timed }
    ];
    /** @type {{health:{rehabWeekly:any[]}, dailyPlans:ReturnType<typeof plan>[]}} */
    const db = {
        health: { rehabWeekly: [{ id: 'rx-fixture', weekStart: today, actions: rx }] },
        dailyPlans: []
    };
    const context = policy.buildPlanPolicyContext({ db, targetDate: today });
    const prescriptionDose = policy.prescriptionDoseSnapshot(context.allPrescriptionActions.find((entry) => entry.prescriptionActionId === 'rx-on'));
    db.dailyPlans = [plan('mixed-rx', today, [
        task('same-revision-drift', { ...timed, work: 30 }, { name: '正式动作', prescriptionActionId: 'rx-on', prescriptionDose }),
        task('stop', timed, { name: '停止动作', prescriptionActionId: 'rx-stop', userConfirmed: true }),
        task('watch', timed, { name: '观察动作', prescriptionActionId: 'rx-watch', requiresUserConfirm: true }),
        task('historical', timed, { name: '停止动作', prescriptionActionId: 'rx-stop', status: 'done' })
    ])];
    const data = { db, logicalDateKey: () => today };
    const initial = structuredClone(db);
    const day = readPlanStudioWeek({ data, policy }).days.find((entry) => entry.key === today);
    assert.ok(day);
    assert.deepEqual(day.plans[0].rows.map(({ state }) => state), ['stale', 'stopped', 'review', 'history']);
    assert.equal(day.plans[0].continuous, false);
    assert.equal(plannedDuration(day), '');
    const noAuthority = readPlanStudioWeek({ data }).days.find((entry) => entry.key === today);
    assert.deepEqual(noAuthority?.plans[0].rows.map(({ state }) => state), ['stale', 'stale', 'stale', 'history']);
    assert.deepEqual(db, initial);
});
