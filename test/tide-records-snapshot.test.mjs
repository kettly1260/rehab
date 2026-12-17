import assert from 'node:assert/strict';
import test from 'node:test';
import { recordsDate, shiftRecordsDay, recordsSnapshot, recordsTrend } from '../src/features/records/snapshot.js';

function records() {
    const date = '2026-12-16';
    return {
        db: {
            history: [
                { id: 'run-1a', dayKey: date, sessionId: 'one', duration: 90 },
                { id: 'run-1b', dayKey: date, sessionId: 'one', totalSec: 60 },
                { id: 'logical-yesterday', date: '2026-12-16T03:59:00', duration: 120 },
                { id: 'future', dayKey: '2026-12-17', duration: 2000 },
                { id: 'tombstone', dayKey: date, duration: 1000, deleted: true }
            ],
            health: {
                weights: [
                    { id: 'w1', date: '2026-12-15', weight: 71.5, updatedAt: 5 },
                    { id: 'w2', date, weight: 70.2, updatedAt: 7 },
                    { id: 'w3', date, weight: 70.5, updatedAt: 6 },
                    { id: 'invalid', date, weight: 'n/a', updatedAt: 8 },
                    { id: 'future', date: '2026-12-17', weight: 65, updatedAt: 9 }
                ],
                foodLogs: [
                    { id: 'b', date, cal: '517', pro: '23', carb: '42', fat: '15' },
                    { id: 'logged-zero', date: '2026-12-14', cal: 0 },
                    { id: 'a', date: '2026-12-12', cal: 230 },
                    { id: 'removed', date, cal: 2000, deleted: true }
                ],
                exerciseLogs: [{ id: 'ex', date, minutes: '21', calories: '109' }],
                reports: [
                    { id: 'r', kind: 'weekly', periodStart: '2026-12-07', periodEnd: '2026-12-13' },
                    { id: 'deleted', kind: 'monthly', periodEnd: '2026-12-31', deleted: true }
                ],
                dietGoal: { goalType: 'gain', dailyCal: 2100 }
            }
        }
    };
}

test('Tide Records civil dates reject rolled dates and cross DST or leap days by calendar day', () => {
    assert.equal(recordsDate('2026-02-29'), '');
    assert.equal(recordsDate('2024-02-29'), '2024-02-29');
    assert.equal(recordsDate('2026-12-16T00:00:00Z'), '');
    assert.equal(shiftRecordsDay('2026-03-08', 1), '2026-03-09');
    assert.equal(shiftRecordsDay('2026-11-01', -1), '2026-10-31');
    assert.equal(shiftRecordsDay('2024-02-28', 1), '2024-02-29');
    assert.equal(shiftRecordsDay('2026-01-01', Infinity), '');
});

test('Tide Records uses selected day, distinct actual sessions, manual logs and no future or deleted records', () => {
    const source = records();
    const today = recordsSnapshot(source, '2026-12-16');
    assert.deepEqual(today.summary, { count: 2, seconds: 270, days: 3 });
    assert.equal(today.daySessions, 1);
    assert.equal(today.current.trainingSec, 150);
    assert.equal(today.current.exerciseMin, 21);
    assert.equal(today.current.motionCal, 109);
    assert.equal(today.current.kcal, 517);
    assert.equal(today.current.pro, 23);
    assert.equal(today.latestWeight.id, 'w2');
    assert.equal(today.previousWeight.id, 'w3');
    assert.deepEqual(today.goal, { label: '增肌目标', cal: 2100 });
    assert.deepEqual(today.reports.map(item => item.id), ['r']);
    const previous = recordsSnapshot(source, '2026-12-15');
    assert.equal(previous.current.foods.length, 0);
    assert.equal(previous.current.training[0].id, 'logical-yesterday');
    assert.equal(previous.latestWeight.id, 'w1');
    assert.equal(previous.summary.count, 1);
});

test('Tide Records trend has actual date spacing, distinguishes a logged zero from a missing day and never bridges from future data', () => {
    const source = records();
    const snapshot = recordsSnapshot(source, '2026-12-16', 'month');
    const diet = recordsTrend(snapshot, 'diet', 7);
    assert.equal(diet.length, 7);
    assert.deepEqual(diet[4], { day: '2026-12-14', value: 0 });
    assert.deepEqual(diet[5], { day: '2026-12-15', value: null });
    assert.deepEqual(diet[6], { day: '2026-12-16', value: 517 });
    const weight = recordsTrend(snapshot, 'weight', 7);
    assert.deepEqual(weight[6], { day: '2026-12-16', value: 70.2 });
    assert.equal(recordsTrend(snapshot, 'exercise', 7)[6].value, 21);
    assert.equal(recordsTrend(snapshot, 'training', 7)[6].value, 2.5);
    assert.equal(source.db.health.weights.length, 5);
    assert.equal(source.db.history[4].deleted, true);
});

test('Tide Records empty state creates no metrics, reports, history rows or active goal', () => {
    const date = '2026-01-03';
    const snapshot = recordsSnapshot({}, date);
    assert.equal(snapshot.current.training.length, 0);
    assert.equal(snapshot.current.foods.length, 0);
    assert.equal(snapshot.latestWeight, null);
    assert.deepEqual(snapshot.reports, []);
    assert.equal(snapshot.goal.cal, 0);
    assert.ok(recordsTrend(snapshot, 'diet', 30).every(point => point.value === null));
});
