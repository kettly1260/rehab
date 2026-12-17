import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDayKey } from '../src/features/records/index.js';
import { shiftRecordsMonth } from '../src/features/records/snapshot.js';
import { recordsCalendarMonth, recordsHistoryDetails } from '../src/features/records/subviews.js';

test('Actual calendar separates domains and respects the legacy 04:00 logical day when dayKey is absent', () => {
    assert.equal(resolveDayKey('2027-01-01T00:05:00'), '2026-12-31');
    assert.equal(resolveDayKey('2027-01-01T03:59:59'), '2026-12-31');
    assert.equal(resolveDayKey('2027-01-01T04:00:00'), '2027-01-01');
    const makeTestData = {
        db: {
            history: [
                { date: '2027-01-01T00:05:00', duration: 600 },
                { dayKey: '2027-01-01', date: '2027-01-01T00:07:00', duration: 1200, discomfort: { painScore: 0 } }
            ],
            health: {
                weights: [{ date: '2026-12-29', weight: 70 }],
                foodLogs: [{ date: '2026-12-30', cal: 0 }],
                exerciseLogs: [{ date: '2027-01-02', minutes: 10, deleted: true }]
            },
            dailyPlans: [{ date: '2026-12-28', items: [{ feedback: { painScore: 0 } }] }]
        }
    };
    const dec = recordsCalendarMonth(makeTestData, '2026-12'), jan = recordsCalendarMonth(makeTestData, '2027-01');
    const marker = (date, name) => [...date.days.find(day => day.key === name).kinds];
    assert.deepEqual(marker(dec, '2026-12-28'), ['rehab']);
    assert.deepEqual(marker(dec, '2026-12-29'), ['weight']);
    assert.deepEqual(marker(dec, '2026-12-30'), ['diet']);
    assert.deepEqual(marker(dec, '2026-12-31'), ['training']);
    assert.deepEqual(marker(jan, '2027-01-01'), ['training', 'rehab']);
    assert.deepEqual(marker(jan, '2027-01-02'), []);
    assert.equal(dec.days.at(-1)?.minutes, 10);
    assert.equal(jan.days[0].minutes, 20);
});

test('Calendar months cross year and leap day, stay civil, and never fabricate entries', () => {
    assert.equal(shiftRecordsMonth('2026-12', 1), '2027-01');
    assert.equal(shiftRecordsMonth('2027-01', -1), '2026-12');
    assert.equal(recordsCalendarMonth({}, '2024-02').days.length, 29);
    assert.equal(recordsCalendarMonth({}, '2026-02').days.length, 28);
    assert.deepEqual(recordsCalendarMonth({}, '2026-13'), { leading: 0, days: [] });
    assert.ok(recordsCalendarMonth({}, '2026-07').days.every(day => day.kinds.size === 0));
});

test('History detail keeps prescribed snapshots read-only and separates actually observed zeros from missing fields', () => {
    const source = {
        dayKey: '2026-12-31', manualStop: true, duration: 600, discomfort: { painScore: 0 },
        actions: [{ name: '练习', sets: 3, holdSec: 10, sourceRef: { kind: 'prescription', sourceRevision: 'R8' } }],
        actualSets: [{ action: '练习', reps: 8, weightKg: 0, extras: { rir: 0 } }]
    };
    const original = JSON.stringify(source);
    const details = recordsHistoryDetails(source);
    assert.equal(details.actions[0].revision, 'R8');
    assert.equal(details.actions[0].seconds, 10);
    assert.equal(details.sets[0].seconds, null);
    assert.equal(details.sets[0].weight, 0);
    assert.equal(details.sets[0].rir, 0);
    assert.equal(details.pain, 0);
    assert.equal(details.state, '提前结束');
    assert.equal(JSON.stringify(source), original);
});
