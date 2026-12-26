// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {installGoalReceiptFixture} from './helpers/goal-receipt-fixture.mjs';

function harness() {
    const fields = {
        CurrentWeight: '69.9', TargetWeight: '69.6', CycleDays: '', CycleWeeks: '', TargetDate: '',
        CycleHint: '', Status: '', Height: '170', Activity: 'sedentary', TrainMin: '30', WeeklyFreq: '3', Intensity: 'moderate', SportType: 'mixed', Experience: 'beginner', Notes: ''
    };
    for (const key in fields) fields[key] = { value: fields[key] };
    const calls = [];
    const alerts = [];
    const ctx = vm.createContext({
        window: {}, ai: {}, document: { getElementById: id => fields[id.slice(4)] },
        alert: msg => alerts.push(msg)
    });
    for (const name of ['health-summary-pure', 'goal-plan', 'ai-api']) {
        vm.runInContext(readFileSync(new URL('../' + name + '.js', import.meta.url), 'utf8'), ctx);
    }
    vm.runInContext(readFileSync(new URL('../src/features/profile/goal-draft-mirror.js', import.meta.url), 'utf8'), ctx);
    vm.runInContext(readFileSync(new URL('../src/features/profile/goal-draft-scope.js', import.meta.url), 'utf8'), ctx);
    vm.runInContext(readFileSync(new URL('../src/features/profile/goal-draft-receipt.js', import.meta.url), 'utf8'), ctx);
    const health = {
        goalType: 'loss', profile: {}, weights: [],
        trainingGoals: [{ id: 'rehab' }], dietGoal: { dailyCal: 1970, proteinGoal: 115, carbGoal: 214, fatGoal: 58 }
    };
    let saved = 0, backups = 0;
    const data = {
        ...ctx.window.dataGoalPlan, db: { health }, logicalDateKey: () => '2026-12-28',
        save() { saved++; }, renderHistory() {}, saveAndBackup() { backups++; }
    };
    installGoalReceiptFixture(data);
    const input = (key, value) => {
        fields[key].value = String(value);
        data.editBodyGoal('plan' + key, String(value));
    };
    ctx.ai.runJson = async request => {
        calls.push(request);
        const days = Number(request.messages[1].content.match(/自定义周期：(\d+) 天/)?.[1]);
        return { value: { custom: { days, feasibility:'feasible', dailyCal: 1900, weeklyLoss: 9, proteinGoal: 110, carbGoal: 230, fatGoal: 60 }, tips: [] } };
    };
    return { data, health, input, calls, fields, alerts, ai: ctx.ai, cycle: ctx.window.healthSummaryPure.bodyCycle,
        saved: () => saved, backups: () => backups };
}

test('custom cycles: local controls stay in sync; one generation uses the exact short period, not three other paces', async () => {
    const { data, input, calls, fields, health, saved, backups } = harness();
    const old = health.dietGoal;
    input('CycleDays', 5);
    assert.equal(fields.TargetDate.value, '2027-01-02');
    assert.match(fields.CycleHint.textContent, /-0\.42 kg/);
    assert.deepEqual({ ...health.dietGoal }, { ...old, source: 'legacy_recommended', needsReeval: true });
    const previous = JSON.stringify(health.dietGoal);
    assert.equal(calls.length, 0);
    assert.equal(saved(), 1);
    await Promise.all([data.requestWeightLossPlan(), data.requestWeightLossPlan()]);
    assert.equal(calls.length, 1);
    assert.deepEqual(Array.from(calls[0].parseOptions.requiredKeys), ['custom', 'tips']);
    const request = calls[0].messages[1].content;
    assert.match(request, /5 天.*2027-01-02.*-0\.42 kg/);
    assert.doesNotMatch(request, /"fast"|"moderate"|"slow"/);
    assert.equal(health.bodyPlan.custom.days, 5);
    assert.equal(health.bodyPlan.custom.weeklyLoss, 0.42);
    assert.equal(health.bodyPlan.meta.desiredDurationDays, 5);
    assert.equal(health.bodyPlan, health.weightPlan);
    assert.match(data.renderWeightLossPanel(), /确认应用到饮食目标/);
    data.closeBodyPreview();
    data.applyWeightLossPlan('custom');
    assert.equal(JSON.stringify(health.dietGoal), previous);
    assert.equal(backups(), 0);
    data.chooseBodyDays(7);
    assert.equal(fields.CycleWeeks.value, 1);
    await data.requestWeightLossPlan();
    assert.equal(health.bodyPlan.custom.days, 7);
    assert.equal(JSON.stringify(health.dietGoal), previous);
    data.applyWeightLossPlan('custom');
    assert.equal(health.dietGoal.dailyCal, 1900);
    assert.equal(health.dietGoal.desiredDurationDays, 7);
    assert.equal(health.dietGoal.targetDate, '2027-01-04');
    assert.equal(health.dietGoal.source, 'user_custom_cycle');
    assert.equal(health.dietGoal.needsReeval, false);
    assert.equal(backups(), 1);
    assert.deepEqual(health.trainingGoals, [{ id: 'rehab' }]);
});

test('21 vs 42 days changes the request and rate; editing date works across year boundaries', async () => {
    const { data, input, calls, fields, health } = harness();
    for (const w of [3, 6]) {
        input('CycleWeeks', w);
        await data.requestWeightLossPlan();
        assert.equal(health.bodyPlan.custom.days, w * 7);
        assert.equal(health.bodyPlan.custom.weeklyLoss, w === 3 ? 0.1 : 0.05);
        assert.match(calls.at(-1).messages[1].content, new RegExp(w * 7 + ' 天'));
    }
    input('TargetDate', '2027-02-01');
    assert.equal(fields.CycleDays.value, 35);
    assert.equal(fields.CycleWeeks.value, 5);
    assert.equal(calls.length, 2);
    data.chooseBodyDays('');
    assert.equal(fields.CycleDays.value, '');
    assert.equal(fields.TargetDate.value, '');
    assert.equal(fields.CycleWeeks.value, '');
});

test('invalid dates never generate; local rate warning is advisory and exact period budget is explicit reference only', async () => {
    const { data, input, calls, fields, health, cycle, backups } = harness();
    const old = health.dietGoal;
    for (const desiredTargetDate of ['2027-02-29', '2027-01-01', '2026-11-30', 'bad']) {
        assert.equal(cycle({ baseDate: '2027-01-01', desiredTargetDate }), null);
    }
    for (const days of ['0', '0.5', '-1']) {
        input('CycleDays', days);
        await data.requestWeightLossPlan();
    }
    input('TargetWeight', '');
    input('CycleDays', 5);
    assert.doesNotMatch(fields.CycleHint.textContent, /kg|kcal/);
    await data.requestWeightLossPlan();
    health.prescriptionActions = [{ status: 'active' }];
    input('TargetWeight', '66.5');
    data.chooseBodyDays(7);
    assert.match(fields.CycleHint.textContent, /康复约束.*可参考.*期望日期不变/);
    await data.requestWeightLossPlan();
    assert.equal(calls.length, 1);
    assert.equal(health.bodyGoalDrafts[0].intent.desiredDurationDays, 7);
    assert.equal(health.bodyGoalDrafts[0].intent.desiredTargetDate, '2027-01-04');
    assert.equal(health.bodyPlan.advisoryOnly, false);
    assert.equal(health.bodyPlan.requestedOutcome.status,'reference');
    assert.equal(health.bodyPlan.custom.days,7);
    assert.equal(health.bodyPlan.custom.referenceOnly,true);
    assert.equal(health.dietGoal.dailyCal, old.dailyCal);
    data.applyWeightLossPlan('custom');
    assert.equal(backups(),1);
    assert.equal(health.dietGoal.requestedDurationDays,7);
    assert.equal(health.dietGoal.requestedTargetWeight,66.5);
    assert.equal(health.dietGoal.weeklyLoss,null);
    assert.equal(health.dietGoal.deficit,undefined);
});

test('stale, mismatched, malformed and failed responses cannot replace previous plans or active targets', async () => {
    const { data, input, health, ai, backups } = harness();
    const original = health.weightPlan = { moderate: { pace: 'moderate', days: 14, dailyCal: 1960 } };
    assert.match(data.renderWeightLossPanel(), /14 天/);
    input('CycleDays', 5);
    const prior = JSON.stringify(health.dietGoal);
    const task = data.requestWeightLossPlan();
    input('CycleDays', 7);
    await task;
    const good = { days:7, feasibility:'feasible', dailyCal: 1900, proteinGoal: 110, carbGoal: 230, fatGoal: 60 };
    for (const p of [{ ...good, days: 8 }, { ...good, dailyCal: 10 }, { dailyCal: 1900 }, null]) {
        ai.runJson = async () => {
            if (p === null) throw new Error('mock failure');
            return { custom: p };
        };
        await data.requestWeightLossPlan();
    }
    assert.equal(health.weightPlan, original);
    assert.equal(health.bodyPlan, undefined);
    assert.equal(JSON.stringify(health.dietGoal), prior);
    assert.equal(backups(), 0);
});

test('Profile can switch direction and apply without loading Records or Diet', async () => {
    const { data, input, health } = harness();
    delete data.renderHistory;
    let refreshed = 0;
    data.renderProfilePage = () => refreshed++;
    data.chooseBodyDirection('gain');
    input('TargetWeight', '70.1');
    data.chooseBodyDays(7);
    await data.requestWeightLossPlan();
    data.applyWeightLossPlan('custom');
    assert.equal(health.dietGoal.goalType, 'gain');
    assert.equal(health.dietGoal.weeklyChange, 0.2);
    assert.equal(refreshed, 3);
});

test('legacy recommended plans retain their pace and may be shorter than a week for small goals', () => {
    const { data } = harness();
    const plan = data.normalizeBodyPlan({ moderate: { weeklyLoss: 0.5, dailyCal: 2000 } },
        { currentWeight: 70, targetWeight: 69.7 }, 'loss');
    assert.equal(plan.moderate.days, 4);
    assert.equal(plan.moderate.pace, 'moderate');
    assert.equal(plan.moderate.dailyCal, 2000);
    assert.equal(plan.cycleMode, 'recommended');
});

test('goal draft autosaves per direction, reopens from DB, preserves exact date and notes, latest weight default', async () => {
    const { data, fields, input, health, ai, calls } = harness();
    health.weights = [{ id: 'weight', date: '2026-12-27', weight: 69.9 }];
    input('Activity', 'active');
    input('TrainMin', '0');
    input('WeeklyFreq', '0');
    input('Height', '174');
    input('Intensity', 'light');
    input('SportType', 'flexibility');
    input('Notes', '首行\n第二行：保护髋部');
    input('TargetDate', '2027-01-04');
    const original = JSON.stringify(health.dietGoal);
    assert.equal((await data.saveBodyGoalIntent()).intent.desiredTargetDate, '2027-01-04');
    assert.equal(calls.length, 0);
    assert.equal(JSON.stringify(health.dietGoal), original);
    const cold = { ...data, db: JSON.parse(JSON.stringify(data.db)), _bodyDraft: null, _bodyPreviewClosed: false,
        logicalDateKey: () => '2026-12-30' };
    cold.db.health.weights.push({ id: 'new-weight', date: '2026-12-29', weight: 69.8 });
    let state = cold.bodyPlanFormState();
    assert.equal(state.currentWeight, 69.8);
    assert.equal(state.targetDate, '2027-01-04');
    assert.equal(state.days, 5);
    assert.equal(state.budget.dailyTrainMin, 0);
    assert.equal(state.budget.weeklyFreq, 0);
    assert.equal(state.params.notes, fields.Notes.value);
    assert.deepEqual([state.params.activityLevel, state.params.height, state.params.intensity, state.params.sportType], ['active', '174', 'light', 'flexibility']);
    data.chooseBodyDirection('gain');
    fields.CurrentWeight.value = '69.9';
    input('TargetWeight', '71');
    input('Notes', '另一个目标');
    data.chooseBodyDirection('loss');
    state = data.bodyPlanFormState();
    assert.equal(state.params.notes, '首行\n第二行：保护髋部');
    assert.equal(state.targetDate, '2027-01-04');
    assert.equal(health.bodyGoalDrafts.find(r => r.id === 'gain').notes, '另一个目标');
    assert.equal(health.weights.length, 1);
    // Explicit override survives refresh without modifying measurements.
    input('CurrentWeight', '68');
    assert.equal(data.bodyPlanFormState().currentWeight, 68);
    input('CurrentWeight', '');
    assert.equal(data.bodyPlanFormState().currentWeight, 69.9);
});

test('explicit generation includes multiline notes, failure preserves draft, safe recommendation is separate from intent', async () => {
    const { data, input, health, ai, fields, calls } = harness();
    input('TargetWeight', '66.5');
    input('CycleDays', 3);
    input('Notes', '忌口\n不做高冲击');
    await data.requestWeightLossPlan();
    assert.match(calls[0].messages[1].content, /补充说明.*忌口/);
    assert.ok(calls[0].messages[1].content.includes(JSON.stringify(fields.Notes.value)));
    const before = JSON.stringify(health.dietGoal);
    ai.runJson = async () => { throw new Error('provider down'); };
    await data.requestWeightLossPlan();
    assert.equal(health.bodyGoalDrafts[0].intent.desiredDurationDays, 3);
    assert.equal(JSON.stringify(health.dietGoal), before);
    ai.runJson = async () => ({ custom: { days:3, feasibility: 'conflict', desc: '周期过短' },
        recommended: { days: 60, feasibility: 'feasible', dailyCal: 1900, proteinGoal: 110, carbGoal: 230, fatGoal: 60, deficit: 450 }, tips: [] });
    await data.requestWeightLossPlan();
    assert.equal(health.bodyPlan.custom, undefined);
    assert.equal(health.bodyPlan.recommended.days, 60);
    assert.equal(health.bodyPlan.meta.desiredDurationDays, 3);
    assert.equal(health.bodyPlan.requestedOutcome.status,'not_met');
    data.applyWeightLossPlan('recommended');
    assert.equal(health.dietGoal.desiredDurationDays, 60);
    assert.equal(health.bodyGoalDrafts[0].intent.desiredDurationDays, 3);
    assert.equal(health.bodyGoalDrafts[0].intent.desiredTargetDate, '2026-12-31');
});

test('a conflicting final goal can offer a safe same-date stage and separate recommendation without changing the final intent',async()=>{
    const {data,input,health,ai}=harness();
    input('TargetWeight','66.5');input('CycleDays',3);
    const budget={feasibility:'feasible',dailyCal:1900,proteinGoal:110,carbGoal:230,fatGoal:60,deficit:450};
    ai.runJson=async()=>({custom:{days:3,feasibility:'conflict',desc:'最终目标不保证'},stage:{...budget,days:3,targetWeight:69.7},recommended:{...budget,days:60},tips:[]});
    await data.requestWeightLossPlan();
    assert.equal(health.bodyPlan.requestedOutcome.targetWeight,66.5);
    assert.equal(health.bodyPlan.stage.days,3);assert.equal(health.bodyPlan.stage.stageTargetWeight,69.7);
    assert.equal(health.bodyPlan.recommended.days,60);
    assert.equal(health.bodyPlan.custom,undefined);
    data.applyWeightLossPlan('stage');
    assert.equal(health.dietGoal.days,3);assert.equal(health.dietGoal.targetWeight,69.7);
    assert.equal(health.dietGoal.requestedTargetWeight,66.5);
    assert.equal(health.bodyGoalDrafts[0].intent.targetWeight,66.5);
    assert.equal(health.bodyGoalDrafts[0].intent.desiredDurationDays,3);
});
