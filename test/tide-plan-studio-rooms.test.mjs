import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlanStudioRoomActions, readStudioGoals, readStudioHistory } from '../src/features/plan-studio/rooms.js';

test('the goals room reads confirmed cycle and frequency, not a preview or inferred time budget', () => {
    const db = { health: { bodyPlan: { meta: { desiredDurationDays: 8, targetWeight: 50 } }, weeklyGoalSessions: 0 },
        planAdjustmentPrefs: { longTermPrefs: ['保持低冲击', { deleted: true }, '', null] } };
    const pre = JSON.stringify(db);
    assert.deepEqual(readStudioGoals({ db }), {
        confirmed: false, direction: '', targetWeight: null, days: null, targetDate: '',
        custom: false, needsReeval: false, sessions: 0, prefs: 1
    });
    assert.equal(JSON.stringify(db), pre);
    db.health.dietGoal = { desiredDurationDays: 5, days: 10, goalType: 'loss', pace: 'custom',
        needsReeval: true, targetWeight: 65.8, targetDate: '2027-02-29' };
    assert.deepEqual(readStudioGoals({ db }), {
        confirmed: true, direction: '减重', targetWeight: 65.8, days: 5, targetDate: '',
        custom: true, needsReeval: true, sessions: 0, prefs: 1
    });
    delete db.health.dietGoal.desiredDurationDays;
    assert.equal(readStudioGoals({ db }).days, 10, 'legacy confirmed cycles keep their own positive day count');
});

test('saved adjustment projection is read-only and does not expose a malformed or ambiguous rollback', () => {
    const row = (id, status, createdAt, extra = {}) => ({
        id, status, createdAt, summary: '合成调整', source: 'ai', beforePlans: [], afterPlans: [{ date: '2028-02-29' }],
        targetDates: ['2028-02-29', '2027-02-29', 'bad'], undo: { canUndo: true }, ...extra
    });
    const db = { planAdjustments: [row('x', 'applied', 10), row('x', 'applied', 20), row('gone', 'applied', 99, { deletedAt: 11 }),
        row('draft', 'previewed', 21), row('real', 'applied', 31), row('old', 'reverted', 30), row('empty', 'applied', 18, { afterPlans: [] })] };
    const pre = JSON.stringify(db);
    const histories = readStudioHistory({ db });
    assert.deepEqual(histories.map(({ id, state, undo }) => [id, state, undo]), [
        ['real', '已保存', true], ['old', '已撤销', false], ['draft', '未应用', false], ['x', '已保存', false], ['empty', '已保存', false]
    ]);
    assert.deepEqual(histories[0].dates, ['2028-02-29']);
    assert.equal(JSON.stringify(db), pre);
});

test('room actions preserve exact host scopes and never fall back to an unscoped undo', async () => {
    const calls = [];
    const data = {
        openNewPlanSheet(mode) { assert.equal(this, data); calls.push(mode); },
        openPlanTodayAiSheet() { calls.push('adjust-today'); },
        undoLastPlanAdjustment(batchId) { calls.push(batchId); return false; },
        undoLastPlanAutoAdjust() { throw new Error('Do not bypass the snapshot-checked owner'); },
        db: { planAdjustments: [{ id: 'only', status: 'applied', undo: { canUndo: true }, beforePlans: [], afterPlans: [{}] }] }
    };
    const actions = createPlanStudioRoomActions(data, { openBodyGoal: () => calls.push('body-goal') });
    assert.ok(actions.generateToday && actions.generateWeek && actions.adjustToday && actions.editBodyGoal && actions.undoBatch);
    await actions.generateToday();
    await actions.generateWeek();
    await actions.adjustToday();
    await actions.editBodyGoal();
    assert.equal(actions.undoBatch('wrong'), false);
    assert.equal(actions.undoBatch('only'), false);
    data.db.planAdjustments[0].status = 'reverted';
    assert.equal(actions.undoBatch('only'), false);
    assert.deepEqual(calls, ['today', 'week', 'adjust-today', 'body-goal', 'only']);
    assert.equal(createPlanStudioRoomActions({}).generateWeek, undefined);
});

test('Plan Studio shows independently saved personal target without changing applied nutrition', () => {
    const health = { goalType: 'loss', dietGoal: { goalType: 'loss', targetWeight: 66, targetDate: '2027-04-01', dailyCal: 1800 },
        bodyGoalDrafts: [{ id: 'loss', targetWeight: 63, intent: { goalType: 'loss', targetWeight: 65, desiredDurationDays: 7,
            desiredTargetDate: '2027-01-07', cycleMode: 'custom' } }] };
    const result = readStudioGoals({ db: { health } });
    assert.equal(result.targetWeight, 65);
    assert.equal(result.targetDate, '2027-01-07');
    assert.equal(result.independentlySaved, true);
    assert.equal(health.dietGoal.dailyCal, 1800);
    assert.equal(health.dietGoal.targetWeight, 66);
});

test('custom scope validates exact civil days, leap and new-year boundaries and excludes past or oversized dates', async () => {
    const { studioGenerationDates } = await import('../src/features/plan-studio/model.js');
    assert.deepEqual(studioGenerationDates('2026-12-30', '2027-01-02', '2026-12-27'),
        ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    assert.deepEqual(studioGenerationDates('2028-02-28', '2028-03-01', '2028-02-27'), ['2028-02-28', '2028-02-29', '2028-03-01']);
    assert.deepEqual(studioGenerationDates('2027-03-10', '2027-03-10', '2027-03-01'), ['2027-03-10']);
    for (const pair of [['2027-02-29','2027-03-01'],['2027-02-28','2027-02-27'],['2027-02-28','2027-03-07'],['2027-02-27','2027-02-28'],['0000-00-01','2027-02-28']])
        assert.deepEqual(studioGenerationDates(...pair, '2027-02-28'), []);
});
