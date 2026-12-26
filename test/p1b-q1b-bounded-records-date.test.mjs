import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { recordsDate, recordsSnapshot, recordsTrend } from '../src/features/records/snapshot.js';

const ids = rows => rows.map(row => row.id);
const days = snapshot => new Map(snapshot.recent);

test('bounded Records date query keeps exact civil date validation, raw rows, zero values and leap/month boundaries', () => {
    const date = '2024-03-01';
    const conversions = [];
    const boxedDate = id => ({toString(){conversions.push(id);return id==='outside-object'?'2024-01-31':'2024-02-29';}});
    const values = [
        ['too-old','2024-01-31'], ['first','2024-02-01'], ['leap','2024-02-29'],
        ['rolled','2024-02-30'], ['timestamp','2024-02-29T01:00:00Z'],
        ['date-slash','2024/02/29'], ['date-short','2024-2-29'], ['space',' 2024-02-29'],
        ['outside-object',boxedDate('outside-object')], ['valid-object',boxedDate('valid-object')],
        ['wrapped',new String('2024-02-29')], ['number',20240229], ['nil',null], ['empty',''],
        ['first-last',date], ['future','2024-03-02'], ['deleted',date]
    ];
    const foodLogs = values.map(([id,date],i)=>({id,date,cal:i===14?0:10,pro:2,carb:3,fat:1,deleted:id==='deleted'}));
    const exercises=values.map(([id,date])=>({id,date,minutes:5,calories:2,deleted:id==='deleted'}));
    const db={health:{foodLogs,exerciseLogs:exercises,weights:[
        {id:'old-weight',date:'2023-12-01',weight:88,updatedAt:1},
        {id:'latest',date:'2024-03-01',weight:70,updatedAt:8},
        {id:'second',date:'2024-03-01',weight:71,updatedAt:7},
        {id:'future-weight',date:'2024-03-02',weight:60,updatedAt:10}
    ],reports:[{id:'archive',kind:'weekly',periodEnd:'2023-12-01'}],dietGoal:{goalType:'loss',targetWeight:69}},dailyPlans:[],history:[]};
    const snapshot=recordsSnapshot({db},date,'month'),byDay=days(snapshot);
    assert.deepEqual([...byDay.keys()],['2024-03-01','2024-02-29','2024-02-01']);
    assert.deepEqual(ids(byDay.get('2024-02-01').foods),['first']);
    assert.deepEqual(ids(byDay.get('2024-02-29').foods),['leap','valid-object','wrapped']);
    assert.deepEqual(ids(byDay.get('2024-02-29').exercises),['leap','valid-object','wrapped']);
    assert.deepEqual(ids(snapshot.current.foods),['first-last']);
    assert.equal(snapshot.current.kcal,0);
    assert.equal(snapshot.current.pro,2);
    assert.equal(snapshot.current.exerciseMin,5);
    assert.equal(byDay.get('2024-02-29').kcal,30);
    assert.equal(byDay.get('2024-02-29').motionCal,6);
    // Both in/out-of-window non-string values retain the original conversion.
    assert.deepEqual(conversions,['outside-object','valid-object','outside-object','valid-object']);
    assert.strictEqual(byDay.get('2024-02-29').foods[1],foodLogs[9]);
    assert.deepEqual(ids(snapshot.weights),['old-weight','latest','second','future-weight']);
    assert.equal(snapshot.latestWeight.id,'latest');assert.equal(snapshot.previousWeight.id,'second');
    assert.deepEqual(ids(snapshot.reports),['archive']);
    assert.deepEqual(recordsTrend(snapshot,'diet',3),[{day:'2024-02-28',value:null},{day:'2024-02-29',value:30},{day:'2024-03-01',value:0}]);
    assert.deepEqual(snapshot.summary,{count:0,seconds:0,days:1});
});

test('history cutoff always resolves from the real history day key before bounds; retain pain/RPE and session counting', () => {
    const resolved=[];
    const rawHistory=[
        {id:'resolved-inside',date:'2024-01-01T23:59:00',dayKey:'2024-01-01',duration:75,sessionId:'shared',discomfort:{painScore:0,rpe:4,submittedAt:2}},
        {id:'resolved-outside',date:'2024-03-01',dayKey:'2024-03-01',duration:900},
        {id:'default-daykey',date:'2024-01-01',dayKey:'2024-03-01',totalSec:30,sessionId:'shared'},
        {id:'fallback-date',date:'2024-03-01',minutes:1,sessionId:'fallback'},
        {id:'resolved-rolled',date:'2024-03-01',duration:40},
        {id:'resolved-object',date:'2024-01-01',duration:12,sessionId:'object'},
        {id:'deleted',date:'2024-03-01',deleted:true,duration:600}
    ];
    const d={db:{history:rawHistory,health:{},dailyPlans:[
        {id:'plan',date:'2024-03-01',items:[{id:'task',name:'康复反馈',feedback:{painScore:2,rpe:3,submittedAt:2}},{id:'removed',deleted:true,feedback:{painScore:10}}]},
        {id:'old-plan',date:'2024-01-01',items:[{feedback:{painScore:9}}]}
    ]},historyDayKey(row){
        resolved.push(row.id);
        return {'resolved-inside':'2024-03-01','resolved-outside':'2024-01-01','resolved-rolled':'2024-02-30','resolved-object':{toString:()=> '2024-03-01'}}[row.id];
    }};
    const snapshot=recordsSnapshot(d,'2024-03-01','week');
    assert.deepEqual(resolved,rawHistory.filter(r=>!r.deleted).map(r=>r.id));
    assert.deepEqual(ids(snapshot.current.training),['resolved-inside','default-daykey','fallback-date','resolved-object']);
    assert.equal(snapshot.current.trainingSec,177);
    assert.equal(snapshot.daySessions,3);
    assert.deepEqual(snapshot.current.feedback,[{pain:2,rpe:3,name:'康复反馈'},{pain:0,rpe:4,name:'训练反馈'}]);
    assert.deepEqual(recordsTrend(snapshot,'pain',1),[{day:'2024-03-01',value:2}]);
    assert.deepEqual(snapshot.summary,{count:3,seconds:177,days:1});
});

test('invalid selected day, unusual dates and no records do not fabricate day buckets',()=>{
    assert.equal(recordsDate('2023-02-29'),'');
    assert.equal(recordsDate(new String('2024-02-29')),'2024-02-29');
    const d={db:{health:{foodLogs:[{date:'2024-02-29',cal:2},{date:'2024-02-30',cal:1000}],exerciseLogs:[{date:'2024-02-29',minutes:2}],weights:[]},history:[{dayKey:'2024-02-29',duration:100}]}};
    for(const day of ['2024-02-30','',null,'2023-02-29']){
        const s=recordsSnapshot(d,day);
        assert.equal(s.date,'');assert.equal(s.recent.length,0);assert.equal(s.current.kcal,0);assert.equal(s.daySessions,0);
    }
});

export function logicalBoundaryFixture(){
    const context=/** @type {any} */ ({window:{}});
    runInNewContext(readFileSync(new URL('../data-utils.js',import.meta.url),'utf8'),context);
    return {...context.window.dataUtils,activeRecords: rows => (rows||[]).filter(r=>r&&!r.deleted),db:{lastModified:7,dailyPlans:[],health:{
        foodLogs:[{id:'food-prev',date:'2026-03-01',cal:100},{id:'food-now',date:'2026-03-02',cal:200},{id:'food-old',date:'2026-02-28',cal:50}],
        exerciseLogs:[],weights:[{id:'wp',date:'2026-03-01',weight:70,updatedAt:1},{id:'wn',date:'2026-03-02',weight:69,updatedAt:2}]},
        history:[
            {id:'explicit',dayKey:'2026-03-01',date:'2026-03-02T04:00:01+08:00',duration:10},
            {id:'legacy',date:'2026/3/2',duration:20},
            {id:'monday-before',date:'2026-03-02T03:59:59+08:00',duration:30},
            {id:'monday-after',date:'2026-03-02T04:00:01+08:00',duration:40},
            {id:'month-before',date:'2026-03-01T03:59:59+08:00',duration:50},
            {id:'month-after',date:'2026-03-01T04:00:01+08:00',duration:60},
            {id:'deleted',date:'2026-03-02',duration:700,deleted:true}
        ]}};
}
test('logical Monday/month boundary uses explicit day key, legacy date and actual 04:00 local timestamp; moving/tombstone same length is fresh',()=>{
    const previousTZ=process.env.TZ;
    process.env.TZ='Asia/Shanghai';
    try{
        const d=logicalBoundaryFixture(),beforeClock=new Date('2026-03-02T03:59:59+08:00'),afterClock=new Date('2026-03-02T04:00:01+08:00');
        const before=d.logicalDateKey(beforeClock),after=d.logicalDateKey(afterClock);
        assert.equal(before,'2026-03-01');assert.equal(after,'2026-03-02');
        const a=recordsSnapshot(d,before,'month'),b=recordsSnapshot(d,after,'week');
        assert.deepEqual(ids(a.current.training),['explicit','monday-before','month-after']);
        assert.equal(a.current.trainingSec,100);assert.equal(a.daySessions,3);assert.equal(a.current.kcal,100);
        assert.deepEqual(ids(days(a).get('2026-02-28').training),['month-before']);
        assert.equal(a.summary.seconds,100);assert.equal(a.summary.count,3);
        assert.equal(a.latestWeight.id,'wp');
        assert.deepEqual(ids(b.current.training),['legacy','monday-after']);
        assert.equal(b.current.trainingSec,60);assert.equal(b.daySessions,2);assert.equal(b.current.kcal,200);
        assert.deepEqual(b.summary,{count:2,seconds:60,days:1});assert.equal(b.latestWeight.id,'wn');
        d.db.history[0].dayKey='2026-03-02';d.db.history[3].deleted=true;
        d.db.health.foodLogs[0].date='2026-03-02';d.db.health.foodLogs[1].deleted=true;
        const moved=recordsSnapshot(d,after,'week');
        assert.equal(d.db.history.length,7);assert.equal(d.db.lastModified,7);
        assert.deepEqual(ids(moved.current.training),['explicit','legacy']);
        assert.equal(moved.current.trainingSec,30);assert.equal(moved.daySessions,2);
        assert.deepEqual(ids(moved.current.foods),['food-prev']);assert.equal(moved.current.kcal,100);
        assert.deepEqual(moved.summary,{count:2,seconds:30,days:1});
        assert.deepEqual(ids(days(moved).get('2026-03-01').training),['monday-before','month-after']);
    }finally{if(previousTZ===undefined)delete process.env.TZ;else process.env.TZ=previousTZ;}
});
