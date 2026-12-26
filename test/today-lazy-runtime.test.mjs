import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { todaySnapshot } from '../src/features/today/snapshot.js';

function loadTodayRuntime() {
    const context = {
        console,
        window: {},
        module: { exports: {} },
        exports: {}
    };
    context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(readFileSync(new URL('../health-summary-pure.js', import.meta.url), 'utf8'), context);
    vm.runInContext(readFileSync(new URL('../history-view.js', import.meta.url), 'utf8'), context);
    vm.runInContext(readFileSync(new URL('../src/features/profile/goal-draft-mirror.js', import.meta.url), 'utf8'), context);
    vm.runInContext(readFileSync(new URL('../src/features/profile/goal-draft-scope.js', import.meta.url), 'utf8'), context);
    vm.runInContext(readFileSync(new URL('../src/features/profile/goal-draft-receipt.js', import.meta.url), 'utf8'), context);
    vm.runInContext(readFileSync(new URL('../goal-plan.js', import.meta.url), 'utf8'), context);
    return context.window;
}

test('goal panel reads the latest weight without loading the weight editor module', () => {
    const runtime = loadTodayRuntime();
    const data = {
        ...runtime.dataGoalPlan,
        db: {
            history: [],
            health: {
                weights: [
                    { id: 'w1', date: '2026-07-09', weight: 80.1 },
                    { id: 'w2', date: '2026-07-11', weight: 78.5 },
                    { id: 'w3', date: '2026-07-12', weight: 77, deleted: true }
                ],
                profile: {},
                goalType: 'loss'
            }
        },
        logicalDateKey: () => '2026-07-11'
    };

    const html = data.renderWeightLossPanel();

    assert.match(html, /id="planCurrentWeight"[^>]*value="78\.5"/);
});

function dateFromKey(value) {
    const [year, month, day] = String(value).split('-').map(Number);
    return new Date(year, month - 1, day);
}

test('today overview renders accurate health totals without loading record feature modules', () => {
    const runtime = loadTodayRuntime();
    const data = {
        ...runtime.dataHistoryView,
        db: {
            history: [
                { id: 'h1', dayKey: '2026-07-11', cardio: { calories: 120 } },
                { id: 'h2', dayKey: '2026-07-11', cardio: { calories: 999 }, deleted: true }
            ],
            health: {
                weights: [
                    { id: 'w1', date: '2026-07-10', weight: 79.2 },
                    { id: 'w2', date: '2026-07-11', weight: 78.5 }
                ],
                foodLogs: [
                    { id: 'f1', date: '2026-07-11', cal: 450, pro: 35, carb: 50, fat: 12 },
                    { id: 'f2', date: '2026-07-11', cal: 200, pro: 10, carb: 25, fat: 6 },
                    { id: 'f3', date: '2026-07-11', cal: 999, deleted: true }
                ],
                exerciseLogs: [
                    { id: 'e1', date: '2026-07-11', calories: 80 },
                    { id: 'e2', date: '2026-07-10', calories: 500 }
                ],
                dietGoal: { dailyCal: 1800, proteinGoal: 100, carbGoal: 190, fatGoal: 60 }
            }
        },
        logicalDateKey: () => '2026-07-11',
        historyDayKey: record => record.dayKey,
        dateFromKey,
        ratio: (value, total) => total ? Math.round((Number(value) / Number(total)) * 100) : 0
    };

    const html = data.renderRecordOverview();

    assert.match(html, /体重 78\.50 kg/);
    assert.match(html, />650\/1800</);
    assert.match(html, />200</);
    assert.match(html, />45\/100</);
});

test('sync status timer stays inert until the lazy sync adapter is available', () => {
    const callbacks = [];
    const context = {
        console,
        data: { cfg: { mode: 'none' }, db: { syncMeta: {} } },
        document: { getElementById: () => null },
        localStorage: { getItem: () => null, setItem() {} },
        clearInterval() {},
        setInterval(callback) { callbacks.push(callback); return 1; },
        window: { addEventListener() {} }
    };
    context.globalThis = context;
    context.window.window = context.window;
    vm.createContext(context);
    vm.runInContext(readFileSync(new URL('../sync-status.js', import.meta.url), 'utf8'), context);

    context.window.syncStatus.init();

    assert.equal(callbacks.length, 1);
    assert.doesNotThrow(() => callbacks[0]());
});

const DAY = '2026-07-11';
const meals = [
    { id: 'f1', date: DAY, meal: 'lunch', cal: 450, pro: 35, carb: 50, fat: 12 },
    { id: 'f2', date: DAY, meal: 'lunch', cal: 200, pro: 10, carb: 25, fat: 6 },
    { id: 'deleted', date: DAY, meal: 'lunch', cal: 999, pro: 99, deleted: true },
    { id: 'previous', date: '2026-07-10', meal: 'lunch', cal: 700, pro: 20 }
];
const weights = [
    { id: 'w1', date: '2026-07-10', weight: 79.2 },
    { id: 'w2', date: DAY, weight: 78.5 }
];

function dataWith(health) {
    return {
        db: { dailyPlans: [], history: [], health },
        logicalDateKey: () => DAY
    };
}

test('Tide projects the real 650 kcal, 45 g and latest weight without loading record feature modules', () => {
    for (const relative of ['../src/features/today/index.js', '../src/features/today/view.js', '../src/features/today/snapshot.js']) {
        const source = readFileSync(new URL(relative, import.meta.url), 'utf8');
        assert.doesNotMatch(source, /(?:from|import|loadAppScript)[^\n]*['"][^'"]*(?:food-log|health-diet)/);
    }
    const data = dataWith({ foodLogs: meals, weights, dietGoal: { goalType: 'loss', dailyCal: 1800 } });
    const snapshot = todaySnapshot(data, {});
    assert.equal(snapshot.defaultOverview, 'status');
    assert.equal(snapshot.intake, 650);
    assert.equal(snapshot.protein, 45);
    assert.equal(snapshot.budget, 1800);
    assert.equal(snapshot.weight, 78.5);
    assert.equal(snapshot.recovery, null);
    assert.deepEqual(snapshot.logs.map(row => [row.title, row.value]), [['午餐', '650 kcal'], ['体重', '78.5 kg']]);
    assert.deepEqual(data.db.dailyPlans, []);
});

test('one Tide snapshot reads the health inputs once and reuses the meal projection', () => {
    let foodReads = 0;
    let weightReads = 0;
    let exerciseReads = 0;
    const data = dataWith({
        get foodLogs() {
            foodReads++;
            // A redundant reader within this render would get a conflicting total.
            return foodReads === 1 ? meals : [];
        },
        get weights() { weightReads++; return weights; },
        get exerciseLogs() { exerciseReads++; return []; },
        dietGoal: { goalType: 'loss', dailyCal: 1800 }
    });
    const first = todaySnapshot(data, {});
    assert.deepEqual([foodReads, weightReads, exerciseReads], [1, 1, 1]);
    assert.equal(first.intake, 650);
    assert.equal(first.logs.find(row => row.route === 'diet')?.value, '650 kcal');

    const next = todaySnapshot(data, {});
    assert.deepEqual([foodReads, weightReads, exerciseReads], [2, 2, 2]);
    assert.equal(next.intake, 0);
    assert.equal(next.logs.some(row => row.route === 'diet'), false);
});

test('Tide fallback reads stored records, not missing summary or diet adapters', () => {
    const data = dataWith({
        foodLogs: [{ date: DAY, cal: 450 }, { date: DAY, cal: 200 }, { date: DAY, cal: 999, deleted: true }]
    });
    assert.equal('todayCalories' in data, false);
    assert.equal('defaultDietGoals' in data, false);
    const snapshot = todaySnapshot(data, {});
    assert.equal(snapshot.defaultOverview, 'recovery');
    assert.equal(snapshot.intake, 650);
    assert.equal(snapshot.protein, 0);
    assert.equal(snapshot.budget, 0, 'no invented nutrition goal when the adapter/data is unavailable');
    assert.equal(snapshot.weight, null);
    assert.equal(snapshot.recovery, null);
    assert.equal(snapshot.logs[0]?.value, '650 kcal');
});
