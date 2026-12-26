import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { recordsSnapshot, recordsWeightSnapshot } from '../src/features/records/snapshot.js';
import { tideWeightModel, createTideWeightState, changeTideWeightChart, tideWeightSections, tideWeightHero } from '../src/features/records/tide-weight.js';
import { editWeightIntervalDraft, resolveWeightInterval, weightIntervalDays, tideWeightChartWindow } from '../src/features/records/tide-weight-range.js';

const context = { window: {} };
for (const name of ['data-utils.js', 'health-weight.js']) runInNewContext(readFileSync(new URL('../' + name, import.meta.url), 'utf8'), context);
const clone = value => JSON.parse(JSON.stringify(value));
const db = weights => ({ lastModified: 7, history: [{ id: 'h', dayKey: '2026-12-26', duration: 80 }], dailyPlans: [], health: {
    weights, foodLogs: [{ date: '2026-12-26', cal: 123 }], exerciseLogs: [{ date: '2026-12-26', minutes: 42 }], reports: [],
    dietGoal: { goalType: 'loss', targetWeight: 70, dailyCal: 2100 }, goalType: 'loss', bodyGoalDrafts: [{ id: 'loss', intent: { targetWeight: 68 } }], height: 175
} });
function owner(weights, prefs = {}, legacy = false) {
    const data = { ...context.window.dataUtils, ...context.window.dataHealthWeight, db: db(clone(weights)), ...prefs,
        activeRecords: list => (list || []).filter(row => row && !row.deleted),
        logicalDateKey(value) { return value === undefined ? '2026-12-26' : context.window.dataUtils.logicalDateKey.call(this, value); } };
    let sorts = 0;
    const original = data.sortedWeights;
    data.sortedWeights = function () { sorts++; return original.call(this); };
    if (legacy) {
        // Explicitly use old entry paths without an optional projection. Their
        // legacy sort/filter sequence is still the comparison oracle.
        for (const [method, arity] of /** @type {[string, number][]} */ ([['weightTrendPointsForRange',1], ['weightRecordPeriod',1], ['weightRecordPointsForRange',2], ['weightTrendPointsForAnchor',2],
            ['resolveWeightTrendAnchor',2], ['latestWeightDateKey',0], ['ensureWeightTrendAnchor',0], ['ensureWeightRecordAnchor',0]])) {
            const old = data[method]; data[method] = function (...args) { return old.apply(this, args.slice(0,arity)); };
        }
    }
    return { data, sorts: () => sorts };
}
const weights = [
    { id: 'a', date: '2024-02-29', weight: 80, updatedAt: 7 },
    { id: 'b', date: '2026-12-20', weight: 78, createdAt: 20, updatedAt: 10 },
    { id: 'c', date: '2026-12-26', weight: 76, createdAt: 21, updatedAt: 25 },
    { id: 'd', date: '2026-12-26', weight: 75, createdAt: 29, updatedAt: 12 },
    { id: 'e', date: '2026-12-26', weight: 74, createdAt: 1, updatedAt: 25 },
    { id: 'deleted', date: '2026-12-26', weight: 99, deleted: true },
    { id: 'future', date: '2027-01-01', weight: 65 },
    { id: 'bad-weight', date: '2026-12-25', weight: 'invalid' }
];
const q = (d, day = '2026-12-26') => recordsWeightSnapshot(d, day);
const quick = () => '';
function compare(weights, prefs = {}) {
    const { data, sorts } = owner(weights, prefs), { data: old } = owner(weights, prefs, true);
    const initial = clone(data.db), a = createTideWeightState(), b = createTideWeightState();
    const next = tideWeightModel(data, q(data), a), prior = tideWeightModel(old, recordsSnapshot(old,'2026-12-26'), b);
    assert.deepEqual(clone(next), clone(prior));
    assert.deepEqual(clone(data.db), initial);
    assert.equal(sorts(),1,'one sort for synchronous weight model');
    assert.equal(data.weightTrendAnchorKey, old.weightTrendAnchorKey);
    assert.equal(data.weightRecordAnchorKey, old.weightRecordAnchorKey);
    for (const [command,amount] of /** @type {[string, number|null][]} */ ([['zoom',.68],['select',-1],['pan',1],['reset',null]])) {
        changeTideWeightChart(next,a,command,amount); changeTideWeightChart(prior,b,command,amount);
        assert.deepEqual(clone(a),clone(b));
        assert.deepEqual(tideWeightSections(next,a),tideWeightSections(prior,b));
    }
    assert.equal(tideWeightHero(next,quick,false),tideWeightHero(prior,quick,false));
    return next;
}
test('weight snapshot alone skips unrelated domains, retains exact latest/previous ties and applied/draft goal', () => {
    const {data}=owner(weights);
    const all = recordsSnapshot(data,'2026-12-26');
    const scanned = [];
    const active = data.activeRecords;
    data.activeRecords = list => { scanned.push(list); return active(list); };
    const only = q(data);
    assert.deepEqual(scanned,[data.db.health.weights]);
    for (const key of ['date','weights','latestWeight','previousWeight','target','goal']) assert.deepEqual(only[key],all[key]);
    assert.equal(only.latestWeight.id,'e');
    assert.equal(only.previousWeight.id,'c');
    assert.equal(only.target.weight,68);
    assert.equal(all.current.kcal,123);
    assert.equal(all.current.exerciseMin,42);
});
test('render-local projection produces original chart/ledger/selection for every range and same-day duplicates', () => {
    for(const range of ['week','month','quarter','year','all']) for(const recordRange of ['week','month','year','all']) {
        compare(weights,{weightTrendRange:range,weightRecordRange:recordRange,weightTrendGranularity:'record'});
        compare(weights,{weightTrendRange:range,weightRecordRange:recordRange,weightTrendGranularity:'month'});
    }
});
test('sparse anchor, empty/deleted, rolled and legacy noncanonical date keys use exact original behavior', () => {
    const odd = [{id:'legacy',date:'2026/2/01',weight:81},{id:'rolled',date:'2026-02-30',weight:82},{id:'actual',date:'2026-03-01',weight:84},
        {id:'canonical',date:'2026-02-01',weight:80}, {id:'number',date:20261001,weight:86}];
    for(const rows of [[],[weights[0]],[weights[0],weights[1]],weights.filter(x=>x.deleted),odd]) {
        for(const range of ['week','year','all']) compare(rows,{weightTrendRange:range,weightRecordRange:'year',weightTrendAnchorKey:'2026-12-26',weightRecordAnchorKey:'2026-02-03'});
    }
});
test('same-length direct edits, replacement restore, logical-day change and goal edits re-read immediately', () => {
    const {data,sorts} = owner(weights);
    data.weightTrendRange='all';data.weightRecordRange='all';data.weightTrendGranularity='record';
    const state=createTideWeightState();
    const before=tideWeightModel(data,q(data),state);
    assert.equal(before.last.id,'e');
    const row=data.db.health.weights.find(w=>w.id==='e');
    row.weight=72;row.updatedAt=30; // no length or lastModified change
    const after=tideWeightModel(data,q(data),state);
    assert.equal(after.last.weight,72);
    assert.ok(after.points.some(p=>p.value===72));
    assert.equal(data.db.lastModified,7);
    data.db=db([{id:'restore',date:'2026-12-24',weight:60},{id:'next',date:'2026-12-25',weight:61}]);
    data.db.health.bodyGoalDrafts[0].intent.targetWeight=64;
    const restored=tideWeightModel(data,q(data,'2026-12-24'),state);
    assert.equal(restored.last.id,'restore');assert.equal(restored.goal,64);
    const rollover=tideWeightModel(data,q(data,'2026-12-25'),state);
    assert.equal(rollover.last.id,'next');assert.equal(rollover.previous.id,'restore');
    assert.equal(sorts(),4);
    assert.equal(Object.hasOwn(data,'weightProjection'),false);
});

test('custom calendar intervals remain exact across leap days, invalid dates and sparse history', () => {
    const draft = { start: '', end: '2024-03-02', days: '' };
    editWeightIntervalDraft(draft, 'days', '7');
    assert.deepEqual(draft, { start:'2024-02-25', end:'2024-03-02', days:'7' });
    assert.equal(weightIntervalDays('2024-02-29','2024-03-01'),2);
    assert.equal(weightIntervalDays('2025-02-29','2025-03-01'),0);
    assert.equal(resolveWeightInterval(draft,'2024-03-01'),null);
    for (const bad of ['0','-1','1.5','Infinity','']) {
        editWeightIntervalDraft(draft,'days',bad);
        assert.equal(resolveWeightInterval(draft,'2026-12-26'),null);
    }
    editWeightIntervalDraft(draft,'days','7');
    const {data,sorts}=owner([
        {id:'before',date:'2024-02-24',weight:99},
        {id:'start',date:'2024-02-25',weight:81},
        {id:'middle',date:'2024-02-29',weight:80},
        {id:'end',date:'2024-03-02',weight:78},
        {id:'after',date:'2024-03-03',weight:60},
        {id:'deleted',date:'2024-03-01',weight:120,deleted:true},
        {id:'latest',date:'2026-12-26',weight:70}
    ]);
    const state=createTideWeightState();
    state.customRange=resolveWeightInterval(draft,'2026-12-26');
    const model=tideWeightModel(data,q(data),state);
    assert.deepEqual(Array.from(model.raw,r=>r.id),['start','middle','end']);
    assert.equal(model.delta,-3);
    assert.equal(model.rate,-.5);
    assert.equal(model.last.weight,70,'latest metric remains global');
    assert.equal(sorts(),1);
    assert.equal(tideWeightChartWindow(model.points,state,model.interval).first,Date.parse('2024-02-25T00:00:00Z'));
    assert.equal(tideWeightChartWindow(model.points,state,model.interval).last,Date.parse('2024-03-02T00:00:00Z'));
    for (const granularity of ['week','month']) {
        state.customGranularity=granularity;
        const aggregate=tideWeightModel(data,q(data),state);
        assert.equal(aggregate.delta,-3,'aggregation never changes measured interval delta');
        assert.equal(aggregate.raw.length,3);
    }
    state.customRange={start:'2025-01-01',end:'2025-01-07',days:7};
    const empty=tideWeightModel(data,q(data),state);
    assert.equal(empty.raw.length,0);
    assert.equal(empty.delta,null);
    assert.match(tideWeightSections(empty,state).trend,/该时间范围暂无测量记录/);
    state.customRange={start:'2024-02-29',end:'2024-02-29',days:1};
    const one=tideWeightModel(data,q(data),state);
    assert.equal(one.raw.length,1);
    assert.equal(one.delta,null);
});
