// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function harness() {
    const fields = {
        CurrentWeight: '69.9', TargetWeight: '69.6', CycleDays: '', CycleWeeks: '', TargetDate: '',
        CycleHint: '', Status: ''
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
    const health = {
        goalType: 'loss', profile: {}, weights: [],
        trainingGoals: [{ id: 'rehab' }], dietGoal: { dailyCal: 1970, proteinGoal: 115, carbGoal: 214, fatGoal: 58 }
    };
    let saved = 0, backups = 0;
    const data = {
        ...ctx.window.dataGoalPlan, db: { health }, logicalDateKey: () => '2026-12-28',
        save() { saved++; }, renderHistory() {}, saveAndBackup() { backups++; }
    };
    const input = (key, value) => {
        fields[key].value = String(value);
        data.editBodyGoal('plan' + key, String(value));
    };
    ctx.ai.runJson = async request => {
        calls.push(request);
        return { value: { custom: { dailyCal: 1900, weeklyLoss: 9, proteinGoal: 110, carbGoal: 230, fatGoal: 60 }, tips: [] } };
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

test('invalid or conflicting goals never generate or apply a plan; invalid calendar dates are not normalized', async () => {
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
    assert.match(fields.CycleHint.textContent, /康复约束.*建议改为/);
    await data.requestWeightLossPlan();
    assert.equal(calls.length, 0);
    assert.equal(backups(), 0);
    assert.equal(health.dietGoal.dailyCal, old.dailyCal);
    assert.equal(health.bodyPlan, undefined);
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
    const good = { dailyCal: 1900, proteinGoal: 110, carbGoal: 230, fatGoal: 60 };
    for (const p of [{ ...good, days: 8 }, { ...good, dailyCal: 10 }, { dailyCal: 1900 }, { ...good, feasibility: 'conflict' }, null]) {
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
