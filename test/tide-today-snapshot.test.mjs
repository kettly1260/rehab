import assert from 'node:assert/strict';
import test from 'node:test';
import { todaySnapshot } from '../src/features/today/snapshot.js';

const date = '2026-12-17';
const now = new Date(2026, 11, 17, 12);
/** @returns {any} A synthetic mutable production-data fixture. */
const base = () => ({
    logicalDateKey: () => date,
    db: { health: { weights: [], foodLogs: [], exerciseLogs: [] }, dailyPlans: [], history: [] },
});

test('Tide Today empty state does not invent intake, recovery or a fat-loss goal', () => {
    const data = base();
    data.db.health.dietGoal = { dailyCal: 2000 };
    const empty = todaySnapshot(data, {}, now);
    assert.equal(empty.defaultOverview, 'recovery');
    assert.equal(empty.recovery, null);
    assert.equal(empty.pain, null);
    assert.equal(empty.hasFood, false);
    assert.equal(empty.budget, 2000);
    assert.equal(empty.selectedId, null);
    assert.equal(empty.days.length, 7);
    assert.ok(empty.days.every(day => day.rate == null));
    assert.equal(empty.logs.length, 0);
    data.db.health.dietGoal.goalType = 'loss';
    assert.equal(todaySnapshot(data, {}, now).defaultOverview, 'status');
    data.db.health.dietGoal.paused = true;
    assert.equal(todaySnapshot(data, {}, now).defaultOverview, 'recovery');
});

test('Tide projection preserves genuine task, dose and selected-plan identity', () => {
    const data = base();
    Object.assign(data.db, {
        profile: { name: '林夏' },
        dailyPlans: [
            { id: 'a', date, title: '不可选中的首计划', items: [{ id: 'a1', status: 'todo' }] },
            { id: 'b', date, title: '膝关节稳定训练', items: [
                { id: 'done', status: 'done', feedback: { painScore: 0, doneAt: now.getTime() } },
                { id: 'next', name: '靠墙静蹲', status: 'todo', durationSec: 45, spec: { mode: 'timed-set', sets: 1, work: 40 } },
                { id: 'gone', status: 'todo', deleted: true },
                { id: 'rest', status: 'done', category: 'cooldown' },
            ] },
            { id: 'old', date: '2026-12-16', items: [{ status: 'done' }] }
        ]
    });
    data.recoveryIndex = () => 83;
    data.selectedPlanId = 'b';
    const before = JSON.stringify(data.db);
    const view = todaySnapshot(data, { cardio: { isRunning: true } }, now);
    assert.equal(view.active, true);
    assert.equal(view.selectedId, 'b');
    assert.equal(view.title, '膝关节稳定训练');
    assert.equal(view.nextId, 'next');
    assert.equal(view.rows[0].dose, '1 组 × 40 秒');
    assert.equal(view.minutes, 1);
    assert.equal(view.allProgress.done, 1);
    assert.equal(view.selectedProgress.total, 2);
    assert.equal(view.days[5].rate, 100);
    assert.equal(view.days[6].rate, 33);
    assert.equal(view.pain, 0);
    assert.equal(view.recovery, 83);
    assert.equal(view.logs.length, 1);
    assert.equal(JSON.stringify(data.db), before, 'A visual snapshot must not write production state');
});

test('Tide summary uses real, non-deleted intake, weight, and the latest pain only', () => {
    const data = base();
    Object.assign(data.db.health, {
        weights: [{ id: 'weight', date, weight: 69.9, createdAt: now.getTime() - 3600000 }],
        foodLogs: [
            { id: 'food', date, meal: 'lunch', cal: 820, pro: 48, createdAt: now.getTime() },
            { id: 'deleted', date, meal: 'lunch', cal: 100, deleted: true }
        ],
        exerciseLogs: [{ id: 'bike', date, minutes: 20, customName: '室内单车', createdAt: now.getTime() - 1800000 }]
    });
    data.db.history = [{ id: 'h', dayKey: date, duration: 180, discomfort: { painScore: 2 }, ts: now.getTime() - 1000 }];
    const view = todaySnapshot(data, {}, now);
    assert.equal(view.intake, 820);
    assert.equal(view.protein, 48);
    assert.equal(view.weight, 69.9);
    assert.equal(view.pain, 2);
    assert.deepEqual(view.logs.map(item => item.title), ['午餐', '训练记录', '室内单车', '体重']);
});
