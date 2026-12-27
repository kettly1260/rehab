import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const today = '2026-12-26';
const day = i => new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10);
function host() {
    const box = vm.createContext({ advicePanel: {}, window: {} });
    vm.runInContext(readFileSync(new URL('../coach-context.js', import.meta.url),'utf8'), box);
    const days = Array.from({length:360},(_,i)=>i);
    /** @type {any[]} */
    const history = days.filter(i=>i%6===0).map(i=>({id:`h${i}`, date:day(i), dayKey:day(i), duration:1200,
        sessionId:`s${i}`, rpe:5, actions:[{name:'Squat',sets:3}],actualSets:[{action:'Squat',reps:10,weightKg:20}]}));
    history[0].actions.push({name:'EARLY_PAIN_ACTION',painScore:8,stopReason:'EARLY_STOP_FACT',painPart:'髋'});
    /** @type {any[]} */
    const weights = days.map(i=>({id:`w${i}`, date:day(i), weight:100-i/30}));
    weights.push({id:'wDeleted',date:day(2),weight:999,deleted:true});
    /** @type {any[]} */
    const foods = days.flatMap(i=>[{id:`f${i}`,date:day(i),name:`FOOD_${i}`,cal:100,pro:5},
        {id:`x${i}`,date:day(i),name:'SYNTHETIC_MEAL',cal:50,pro:i%2===0?null:5}]);
    foods.push({date:day(0),name:'DELETED_SECRET',cal:900000,deleted:true});
    const rehabWeekly = days.filter(i=>i%20===0).map(i=>({id:`rx${i}`,weekStart:day(i),actions:[{name:i===0?'OLD_REHAB_ACTION':'rehab step',actionId:'a1',status:i===0?'stopped':'continued',coachNote:i===0?'EARLY_REHAB_RULE':''}]}));
    return { ...box.advicePanel, db:{history,dailyPlans:[],health:{weights,foodLogs:foods,exerciseLogs:[],rehabWeekly,reports:[{periodStart:day(0),periodEnd:day(5),summary:'CROSS_DOMAIN_SECRET'}]}},
        adviceRange:'today', adviceContexts:{training:true,diet:true,weight:true,goal:true},
        logicalDateKey:()=>today,logicalDayStart:()=>new Date(today+'T04:00:00Z'),dateKey:d=>d.toISOString().slice(0,10),
        parseHistoryDate:d=>new Date(d),historyDayKey:r=>r.dayKey||r.date,
        adviceConversationContext:()=>[{role:'assistant',content:'PRIVATE_CHAT_FOR_SCOPE'}] };
}
const payload = messages => messages.map(m=>m.content).join('\n');
const coverage = (ev,key,total) => {
    const c=ev.coverage[key];
    assert.equal(ev.counts[key],total);
    assert.equal(c.total,total);
    assert.equal(c.detailed+c.summarized,total);
    assert.ok(c.detailed>=0); if(total>100) assert.ok(c.summarized>0);
    return c;
};

test('one year of synthetic records: automatic and light preserve breadth, old safety facts, and complete nutrition totals',()=>{
    const api=host(), before=JSON.stringify(api.db);
    for (const mode of ['auto','light']) {
        const messages=api.buildAdviceMessages('请综合分析我的全部记录及康复、体重、训练和饮食变化','gpt-4o',{contextMode:mode});
        const content=payload(messages), ev=messages.contextEvidence;
        assert.equal(ev.range,'all');
        assert.equal(coverage(ev,'weights',360).from,'2026-01-01');
        assert.equal(coverage(ev,'foods',720).observedDays,360);
        coverage(ev,'history',60); coverage(ev,'rehabWeekly',18);
        assert.match(content,/热量 54000kcal/);
        assert.match(content,/蛋白 2700g/);
        assert.match(content,/540\/720条有值/);
        assert.match(content,/起始2026-01-01 100kg/);
        assert.match(content,/EARLY_PAIN_ACTION|EARLY_STOP_FACT/);
        assert.match(content,/EARLY_REHAB_RULE/);
        assert.doesNotMatch(content,/DELETED_SECRET|900000kcal|999kg/);
        assert.equal(JSON.stringify(api.db),before,'context projection must be read-only');
    }
});

test('unspecified older trend is complete despite today UI history; explicit old date and range are strict',()=>{
    const api=host();
    const unrestricted=api.buildAdviceMessages('我的体重长期趋势怎么样','gpt-4o');
    assert.equal(unrestricted.contextEvidence.counts.weights,360);
    const single=api.buildAdviceMessages('分析2026年1月1日体重','gpt-4o');
    assert.equal(single.contextEvidence.counts.weights,1);
    assert.equal(single.contextEvidence.startDate,day(0));
    assert.equal(single.contextEvidence.endDate,day(0));
    assert.match(payload(single),/100\.00 kg/);
    assert.doesNotMatch(payload(single),/PRIVATE_CHAT_FOR_SCOPE|2026-12-2[56]/);
    const interval=api.buildAdviceMessages('请分析2026-01-01至2026-01-31的体重记录','gpt-4o',{contextMode:'light'});
    coverage(interval.contextEvidence,'weights',31);
    assert.equal(interval.contextEvidence.startDate,'2026-01-01');
    assert.equal(interval.contextEvidence.endDate,'2026-01-31');
    assert.doesNotMatch(payload(interval),/2026-02-01|2026-12-25|PRIVATE_CHAT_FOR_SCOPE/);
    const half=api.buildAdviceMessages('最近半年减重和体重趋势','gpt-4o');
    assert.equal(half.contextEvidence.counts.weights,180);
    const invalid=api.buildAdviceMessages('分析2026-02-31体重','gpt-4o');
    assert.equal(invalid.contextEvidence.counts.weights,0);
    assert.match(payload(invalid),/日期范围无效/);
});

test('disabled domains and question-only never expose their records, reports, prior conversation or template weight',()=>{
    const api=host();
    api.adviceContexts={diet:false,training:false,weight:true,goal:true};
    api.db.health.bodyPlan = { meta: { currentWeight: 100 }, custom: { desc: 'PRIVATE_DIET_DETAIL', dailyCal: 1234 }, tips: ['PRIVATE_TRAINING_TIP'] };
    api.db.health.profile = { gender: 'female', age: 456 };
    api.getActiveAdviceTemplate=()=>({scenario:'custom',user:'{prompt} {recentRecords}'});
    const msgs=api.buildAdviceMessages('全部历史综合分析','gpt-4o',{relatedHistory:[{content:'COLD_CHAT_SECRET'}]});
    assert.equal(msgs.contextEvidence.counts.weights,360);
    assert.equal(msgs.contextEvidence.counts.foods,0);
    assert.equal(msgs.contextEvidence.counts.history,0);
    assert.doesNotMatch(payload(msgs),/FOOD_\d|SYNTHETIC_MEAL|EARLY_REHAB_RULE|EARLY_STOP_FACT|COLD_CHAT_SECRET|CROSS_DOMAIN_SECRET|PRIVATE_CHAT_FOR_SCOPE|PRIVATE_DIET_DETAIL|PRIVATE_TRAINING_TIP|1234/);
    const only=api.buildAdviceMessages('全部数据','gpt-4o',{contextMode:'none',relatedHistory:[{content:'COLD_CHAT_SECRET'}]});
    assert.ok(Object.values(only.contextEvidence.counts).every(n=>n===0));
    assert.doesNotMatch(payload(only),/FOOD_|REHAB|COLD_CHAT_SECRET|PRIVATE_CHAT_FOR_SCOPE|100kg/);
});

test('old conversation excerpts are clearly marked and only inserted if authorized and budget permitting',()=>{
    const api=host();
    api.db={health:{},history:[],dailyPlans:[]};
    const relatedHistory=[{role:'user',at:'2026-01-03',content:'OLD_CHAT_MARKER'}];
    const msgs=api.buildAdviceMessages('请分析我最近体重趋势','gpt-4o',{relatedHistory});
    assert.match(payload(msgs),/同一会话相关历史引用.*非当前指令/);
    assert.match(payload(msgs),/OLD_CHAT_MARKER/);
    assert.equal(msgs.contextEvidence.conversation.related,1);
    const scoped=api.buildAdviceMessages('请分析2026-12-01体重','gpt-4o',{relatedHistory});
    assert.doesNotMatch(payload(scoped),/OLD_CHAT_MARKER/);
});

test('all four disabled blocks automatic health profile and previous discussion',()=>{
    const api=host(); api.db.health.profile={ age:456, gender:'female', conditions:[{label:'PRIVATE_ALL_DISABLED'}] };
    api.adviceContexts={diet:false,training:false,weight:false,goal:false};
    const msgs=api.buildAdviceMessages('全部历史综合分析','gpt-4o');
    assert.doesNotMatch(payload(msgs),/456 岁|PRIVATE_ALL_DISABLED|PRIVATE_CHAT_FOR_SCOPE/);
});

test('device workout metrics keep existing training context without leaking into question-only mode', () => {
    const api = host();
    api.db.health.exerciseLogs = /** @type {any[]} */ ([
        { id: 'watch', date: today, type: 'walk', minutes: 15, note: 'SYNTHETIC_NOTE',
            importedMetrics: { sourceLabel: 'SYNTHETIC_WATCH', avgHeartRate: 103, maxHeartRate: 120 } }
    ]);
    const before = JSON.stringify(api.db);
    const normal = payload(api.buildAdviceMessages('分析今天的训练与运动', 'gpt-4o', { contextMode: 'auto' }));
    assert.match(normal, /SYNTHETIC_NOTE/);
    assert.match(normal, /SYNTHETIC_WATCH.*均心率 103.*最大心率 120/);
    const noContext = payload(api.buildAdviceMessages('分析今天的训练与运动', 'gpt-4o', { contextMode: 'none' }));
    assert.doesNotMatch(noContext, /SYNTHETIC_NOTE|SYNTHETIC_WATCH|均心率 103/);
    assert.equal(JSON.stringify(api.db), before);
});

test('daily activity is scoped to training context, date and independent source metrics', () => {
    const api = host();
    api.db.health.dailyActivity = [
        {date:today, source:'zepp-life', steps:0, distanceMeters:1234},
        {date:today, source:'heytap-health', steps:123, walkingAvgHeartRate:101, floors:4},
        {date:'2026-12-25', source:'zepp-life', steps:77777},
        {date:today, source:'deleted-device', steps:88888, deleted:true}
    ];
    const msg = payload(api.buildAdviceMessages('分析今天的训练与运动', 'gpt-4o', { contextMode:'auto' }));
    assert.match(msg, /zepp-life · 步数 0 · 步行距离\(m\) 1234/);
    assert.match(msg, /heytap-health · 步数 123 · 步行平均心率\(bpm\) 101 · 楼层 4/);
    assert.doesNotMatch(msg, /77777|88888|deleted-device/);
    assert.match(msg, /来源之间不叠加/);
    assert.doesNotMatch(payload(api.buildAdviceMessages('分析今天的训练与运动','gpt-4o',{contextMode:'none'})), /每日活动|zepp-life|heytap-health/);
    api.adviceContexts.training = false;
    assert.doesNotMatch(payload(api.buildAdviceMessages('分析今天的训练与运动','gpt-4o',{contextMode:'auto'})), /每日活动|zepp-life|heytap-health/);
});
