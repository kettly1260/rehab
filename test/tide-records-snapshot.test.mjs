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

test('Tide Records renders restored structured rehab doses with the same units as Profile, never mutates records', async () => {
    const { readFile } = await import('node:fs/promises');
    const { runInNewContext } = await import('node:vm');
    const { rehabSection } = await import('../src/features/records/tide-training-lenses.js');
    const window = {};
    runInNewContext(await readFile(new URL('../health-profile.js', import.meta.url), 'utf8'), { window });
    const source = {
        db: { health: { rehabWeekly: [{ id: 'rx', weekStart: '2026-12-16', actions: [
            { id: 'hold', name: '定时训练', status: 'continued', spec: { sets: 1, work: 10, reps: 0, mode: 'hold' } },
            { id: 'reps', name: '计次训练', status: 'progressed', spec: { sets: 3, reps: 12, mode: 'alt-reps' } },
            { id: 'stopped', name: '已停训练', status: 'dropped', spec: { sets: 9, reps: 99, mode: 'reps' } },
            { id: 'contra', name: '禁忌训练', contraindicated: true, spec: { sets: 9, reps: 99, mode: 'reps' } },
            { id: 'legacy', name: '旧版文本', spec: '2组 × 6次' },
            { id: 'fallback', name: '旧版剂量', doseText: '4组 × 8次' },
            { id: 'missing', name: '未录剂量' }
        ] }] } },
        rehabSpecLabel: window.dataHealthProfile.rehabSpecLabel,
        logicalDateKey: () => '2026-12-16'
    };
    const before = JSON.stringify(source.db);
    const html = rehabSection(source, { date: '2026-12-16' }, 'rx');
    assert.match(html, /定时训练<\/strong><small>1组 × 10秒/);
    assert.match(html, /计次训练<\/strong><small>3组 × 12次\/侧/);
    assert.match(html, /已停训练<\/strong><small>停做\/不进入本周/);
    assert.match(html, /禁忌训练<\/strong><small>停做\/不进入本周/);
    assert.match(html, /旧版文本<\/strong><small>2组 × 6次/);
    assert.match(html, /旧版剂量<\/strong><small>4组 × 8次/);
    assert.match(html, /未录剂量<\/strong><small>剂量待补充/);
    assert.doesNotMatch(html, /\[object Object\]|99次/);
    assert.equal(JSON.stringify(source.db), before);
    const noFormatter = rehabSection({ ...source, rehabSpecLabel: undefined }, { date: '2026-12-16' }, 'rx');
    assert.match(noFormatter, /定时训练<\/strong><small>剂量待补充/);
    assert.doesNotMatch(noFormatter, /\[object Object\]/);
});


import { trainingTone, timeline } from '../src/features/records/tide-journal.js';
import { dietRecords, dietWeek } from '../src/features/records/tide-ledger.js';

test('Evergreen Tide presentation classifies actual source, does not invent provenance, and retains distinct session IDs', () => {
    assert.deepEqual(trainingTone({type:'strength',planType:'rehab'}), ['rehab','康复']);
    assert.deepEqual(trainingTone({type:'strength',actions:[{sourceRef:{kind:'prescription'}}]}), ['rehab','康复']);
    assert.deepEqual(trainingTone({type:'strength'}), ['training','力量']);
    const rows = [
        {id:'u',meal:'lunch',name:'unknown'},
        {id:'manual',meal:'lunch',name:'manual',source:'manual'},
        {id:'ai',meal:'lunch',name:'ai',source:'other',sourceLabel:'AI 识别结果'},
        {id:'verified',meal:'lunch',name:'verified',foodEvidence:{status:'verified'}},
        {id:'invalidated',meal:'lunch',name:'invalidated',foodEvidence:{status:'invalidated'}}
    ];
    const markup = dietRecords({}, {}, rows, false);
    assert.match(markup,/来源未注明/); assert.match(markup,/手动录入/);
    assert.match(markup,/AI 估算/); assert.match(markup,/已核实/); assert.match(markup,/核实已失效/);
    assert.doesNotMatch(markup,/data-rc-slot/);
    assert.equal((markup.match(/data-rc-meal=/g)||[]).length,4);
    const training = [
        {id:'first',sessionId:'s',type:'strength',name:'first',duration:60,isSharedGoalSlice:true},
        {id:'main',sessionId:'s',type:'strength',name:'main',duration:60},
        {id:'independent',sessionId:'unique',type:'strength',planType:'rehab',name:'independent',duration:60}
    ];
    const day = {weights:[],foods:[],training,exercises:[],feedback:[]};
    const rendered = timeline({}, {date:'2026-12-27',recent:[['2026-12-27',day]]},'all');
    assert.doesNotMatch(rendered,/data-rc-detail="first"/);
    assert.match(rendered,/data-rc-detail="main"/);
    assert.doesNotMatch(rendered,/data-rc-delete="main"/);
    assert.match(rendered,/data-rc-delete="independent"/);
    assert.match(rendered,/data-tone="rehab"/);
    const week = dietWeek({date:'2026-12-27',goal:{cal:1800},recent:[['2026-12-27',{foods:[{}],kcal:0,pro:0}]]});
    assert.equal((week.match(/tr-diet-bar-missing/g)||[]).length,6);
    assert.match(week,/0 kcal/);
});
