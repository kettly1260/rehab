// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import actionTaxonomy from '../action-taxonomy-pure.js';

const today = '2026-06-23';
const tomorrow = '2026-06-24';
const dose = { sets: 2, reps: 8, work: 3, mode: 'reps', repRest: 0, actionRest: 0 };
const rx = (id, name, status, spec = dose) => ({ prescriptionActionId: id, name, status, spec });
const task = (name, extra = {}) => ({ name, category: 'main', spec: dose, ...extra });
const plan = (items, { date = today, type = 'rehab', ...extra } = {}) => ({ date, type, source: 'ai', items, ...extra });
const json = (value) => JSON.parse(JSON.stringify(value));

function setup(actions = [], dailyPlans = [], olderWeeks = []) {
    const win = { actionTaxonomy, toast: { show() {} } };
    const sandbox = { window: win, console, document: { getElementById: () => null } };
    for (const file of ['rehab-policy.js', 'plan-ai-pure.js', 'plan-store.js', 'plan-ai.js', 'plan-auto-adjust.js']) {
        vm.runInNewContext(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), sandbox, { filename: file });
    }
    let id = 0;
    const ctx = Object.assign({}, win.dataPlanStore, win.dataPlanAi, win.dataPlanAutoAdjust, {
        db: { dailyPlans, health: { rehabWeekly: [{ weekStart: '2026-06-22', actions }, ...olderWeeks] }, prefs: {} },
        _planAiTypes: ['rehab', 'cut'],
        logicalDateKey: () => today,
        activeRecords: (rows = []) => rows.filter((row) => row && !row.deleted && !row.deletedAt),
        generateRecordId: (prefix) => `${prefix}-${++id}`,
        ensureRecordMeta: (record) => record,
        escapeHtml: (value) => String(value ?? ''),
        closePlanAiSheet() {},
        touchRecord(record) { record.updatedAt = 123; },
        save() { this.saves = (this.saves || 0) + 1; }
    });
    return { ctx, win };
}

function confirm(ctx, plans) {
    ctx.collectPlanAiPreviewPlans = () => plans;
    ctx.confirmPlanAiPlans();
}

test('PS00: new, watch, paused, stopped and dropped have separate prescription semantics', () => {
    const { ctx, win } = setup([
        rx('new', '处方新动作', 'new'), rx('watch', '处方观察动作', 'watch'),
        rx('paused', '处方暂停动作', 'paused'), rx('stopped', '处方停止动作', 'stopped'), rx('dropped', '处方移除动作', 'dropped'),
        { ...rx('pain', '待复核疼痛动作', 'continued'), painLevel: 5 }
    ]);
    const policy = win.planPolicy.buildPlanPolicyContext({ db: ctx.db, targetDate: today });
    assert.deepEqual(Array.from(policy.hardBlocks, (action) => action.prescriptionStatus), ['paused', 'stopped', 'dropped']);
    assert.deepEqual(Array.from(policy.mustKeepActions, (action) => [action.prescriptionActionId, action.prescriptionStatus]), [['new', 'active'], ['watch', 'watch'], ['pain', 'active']]);
    assert.equal(policy.mustKeepActions[1].canAutoProgress, false);
    assert.equal(policy.mustKeepActions[2].requiresUserConfirm, true);
});

test('PS00: saved and previewed plans retain watch once per date, including weekly replan', () => {
    const { ctx } = setup([rx('rx-watch', '髋部观察训练', 'watch'), rx('rx-new', '新处方训练', 'new')]);
    const plans = [plan([task('训练伴随动作', { category: 'warmup' })]), plan([task('减脂热身动作', { category: 'warmup' })], { type: 'cut' })];
    ctx.previewPlanAiPlans(plans);
    for (const id of ['rx-watch', 'rx-new']) {
        assert.equal(ctx._pendingPlanAiPlans.flatMap((p) => p.items).filter((i) => i.prescriptionActionId === id).length, 1);
    }
    const date2 = '2026-06-25';
    const week = [...plans, ...plans.map((p) => ({ ...p, date: date2 }))];
    ctx._planAiMode = 'week';
    ctx.previewPlanAiPlans(week);
    for (const date of [today, date2]) {
        const items = ctx._pendingPlanAiPlans.filter((p) => p.date === date).flatMap((p) => p.items);
        const watch = items.filter((i) => i.prescriptionActionId === 'rx-watch');
        assert.equal(watch.length, 1);
        assert.equal(watch[0].spec.sets, 2);
        assert.equal(items.find((i) => i.prescriptionActionId === 'rx-new').policy.source, 'prescription');
    }
    confirm(ctx, ctx._pendingPlanAiPlans.map((p) => ({ ...p, items: p.items.map((i) => ({ ...i, userConfirmed: true })) })));
    assert.equal(ctx.db.dailyPlans.filter((p) => !p.deleted).length, 4);
});

test('PS00: the effective revision wins over history by prescription ID and target date', () => {
    const { ctx, win } = setup([rx('rx-same', '新版名称', 'stopped')], [ ], [
        { weekStart: '2026-06-15', actions: [rx('rx-same', '旧版名称', 'continued')] }
    ]);
    ctx.db.health.rehabWeekly.unshift({ weekStart: '2026-06-29', actions: [rx('rx-same', '之后恢复动作', 'new')] });
    const current = win.planPolicy.buildPlanPolicyContext({ db: ctx.db, targetDate: today });
    assert.equal(current.hardBlocks.length, 1);
    assert.equal(current.hardBlocks[0].name, '新版名称');
    assert.equal(current.mustKeepActions.length, 0);
    const later = win.planPolicy.buildPlanPolicyContext({ db: ctx.db, targetDate: '2026-06-29' });
    assert.equal(later.hardBlocks.length, 0);
    assert.equal(later.mustKeepActions[0].prescriptionActionId, 'rx-same');
});

test('PS00: AI dosage is kept separate from complete or missing prescription dose', () => {
    const { ctx } = setup([rx('rx-full', '原处方剂量', 'new'), rx('rx-partial', '处方待补量', 'active', '2组')]);
    const proposed = { sets: 4, reps: 12, work: 4 };
    const result = ctx.parsePlanAiPayload(JSON.stringify(plan([
        task('原处方剂量', { prescriptionActionId: 'rx-full', spec: proposed }),
        task('处方待补量', { prescriptionActionId: 'rx-partial', spec: proposed, userConfirmed: true })
    ])));
    assert.equal(result.ok, true);
    const [full, partial] = result.plans[0].items;
    assert.equal(full.prescriptionActionId, 'rx-full');
    assert.equal(full.spec.sets, 2);
    assert.equal(full.aiProposedSpec.sets, 4);
    assert.equal(partial.spec, null);
    assert.equal(partial.partialSpec.sets, 2);
    assert.ok(!partial.partialSpec.reps);
    assert.equal(partial.aiProposedSpec.reps, 12);
    assert.equal(partial.userConfirmed, false);
});

test('PS00: save rejects hard blocks even if checked and leaves the entire batch untouched', () => {
    for (const status of ['paused', 'stopped', 'dropped', 'avoid']) {
        const existing = plan([task('原有热身', { category: 'warmup' })], { date: tomorrow, type: 'bulk', id: 'untouched' });
        const { ctx } = setup([rx('rx-no', '不可安排动作', status)], [existing]);
        const before = json(ctx.db.dailyPlans);
        confirm(ctx, [plan([task('安全热身', { category: 'warmup' })], { date: tomorrow }), plan([task('不可安排动作', {
            prescriptionActionId: 'rx-no', requiresUserConfirm: true, userConfirmed: true
        })])]);
        assert.deepEqual(json(ctx.db.dailyPlans), before, status);
        assert.equal(ctx.saves || 0, 0, status);
    }
});

test('PS00: day adjustment keeps all eight prescriptions without recovering a stopped cooldown', () => {
    const actions = Array.from({ length: 8 }, (_, index) => rx(`rx-${index}`, `独立动作${index}`, index === 0 ? 'watch' : 'new'));
    actions.push(rx('rx-cool', '停止冷却拉伸', 'stopped'));
    const { ctx } = setup(actions);
    const source = plan([task('停止冷却拉伸', { category: 'cooldown', prescriptionActionId: 'rx-cool' })]);
    const sanitized = ctx.sanitizeAutoAdjustedPlans([plan([task('独立动作0', { spec: { ...dose, sets: 5 }, prescriptionActionId: 'rx-0' })])], {
        sourceDate: today, targetDate: tomorrow, sourcePlans: [source], types: ['rehab']
    });
    assert.equal(sanitized.flatMap((p) => p.items).filter((i) => i.policy?.mustKeep).length, 8);
    assert.equal(sanitized[0].items.some((i) => i.prescriptionActionId === 'rx-cool'), false);
    assert.equal(sanitized[0].items.find((i) => i.prescriptionActionId === 'rx-0').spec.sets, 2);
});

test('PS00: local fallback retains a missing watch action on the prescription dose', async () => {
    const completed = plan([task('已完成动作', { id: 'source-task', status: 'done', doneSets: 2, feedback: { rpe: 1 } })], { id: 'source' });
    const { ctx } = setup([rx('rx-watch', '观察动作', 'watch')], [completed]);
    ctx.ensureAutoPlanAiReady = async () => { throw new Error('test provider unavailable'); };
    assert.equal(await ctx.autoAdjustNextDayPlans({ sourceDate: today, targetDate: tomorrow }), true);
    const watch = ctx.db.dailyPlans.find((p) => p.date === tomorrow).items.find((i) => i.prescriptionActionId === 'rx-watch');
    assert.ok(watch);
    assert.equal(watch.spec.sets, 2);
});

test('PS00: automatic adjustment refuses a stale two-type proposal after a target task completes', async () => {
    const done = task('今日完成训练', { id: 'done', status: 'done', doneSets: 2, feedback: { rpe: 2 } });
    const target = plan([task('明日训练', { id: 'changing', status: 'todo' })], { date: tomorrow, type: 'cut', id: 'target' });
    const { ctx } = setup([], [plan([done], { id: 'source-r' }), plan([done], { type: 'cut', id: 'source-c' }), target]);
    ctx.ensureAutoPlanAiReady = async () => {};
    ctx.generateAutoAdjustedPlans = async () => {
        ctx.updateItemStatus('target', 'changing', 'done', { doneSets: 2 }, { save: false });
        return [plan([task('另一热身', { category: 'warmup' })]), plan([task('拟插入热身', { category: 'warmup' })], { type: 'cut' })];
    };
    assert.equal(await ctx.autoAdjustNextDayPlans({ sourceDate: today, targetDate: tomorrow }), false);
    assert.equal(ctx.db.dailyPlans.filter((p) => p.date === tomorrow).length, 1);
    assert.equal(ctx.db.dailyPlans.find((p) => p.id === 'target').items[0].status, 'done');
    assert.equal(ctx.db.planAdjustments?.length || 0, 0);
});

test('PS00: one invalid auto-adjustment plan means no plan write, even in memory', () => {
    const { ctx, win } = setup();
    let writes = 0;
    const savePlan = ctx.saveDailyPlan;
    ctx.saveDailyPlan = function (...args) { writes++; return savePlan.apply(this, args); };
    const validate = win.planPolicy.validatePlanChanges;
    win.planPolicy.validatePlanChanges = (args) => args.afterPlans.some((p) => p.type === 'cut')
        ? { ok: false, violations: [{ reason: 'test invalid second plan' }] }
        : validate(args);
    assert.equal(ctx.applyAutoAdjustedPlans([plan([task('康复热身', { category: 'warmup' })]), plan([task('减脂热身', { category: 'warmup' })], { type: 'cut' })]), false);
    assert.equal(writes, 0);
    assert.equal(ctx.db.dailyPlans.length, 0);
});

test('PS00: conflicting undo neither rewrites completed facts nor reverts another plan', () => {
    const { ctx } = setup();
    assert.equal(ctx.applyAutoAdjustedPlans([
        plan([task('康复热身', { category: 'warmup' })], { date: tomorrow }),
        plan([task('减脂热身', { category: 'warmup' })], { date: tomorrow, type: 'cut' })
    ], { sourceDate: today, targetDate: tomorrow }), true);
    const protectedPlan = ctx.db.dailyPlans.find((p) => p.type === 'cut');
    ctx.updateItemStatus(protectedPlan.id, protectedPlan.items[0].id, 'done', { doneSets: 2 }, { save: false });
    const snapshot = json(ctx.db.dailyPlans);
    const saves = ctx.saves;
    assert.equal(ctx.undoLastPlanAutoAdjust(), false);
    assert.deepEqual(json(ctx.db.dailyPlans), snapshot);
    assert.equal(ctx.saves, saves);
    assert.equal(ctx.db.planAdjustments[0].status, 'applied');
});

test('PS00: an unchanged batch can be undone without touching unrelated plans', () => {
    const { ctx } = setup();
    assert.equal(ctx.applyAutoAdjustedPlans([plan([task('康复热身', { category: 'warmup' })], { date: tomorrow })]), true);
    const distinct = ctx.saveDailyPlan(plan([task('保留热身', { category: 'warmup' })], { date: '2026-06-26' }), { save: false });
    assert.equal(ctx.undoLastPlanAutoAdjust(), true);
    assert.deepEqual(ctx.db.dailyPlans.map((p) => p.id), [distinct.id]);
    assert.equal(ctx.db.dailyPlans[0], distinct, 'Unrelated plans must not be re-normalized or rewritten');
});

test('PS00: a user-confirmed missing dose cannot overwrite a known field or survive a changed prescription', () => {
    const { ctx, win } = setup([rx('rx-partial', '处方待补量', 'active', '2组')]);
    const context = () => win.planPolicy.buildPlanPolicyContext({ db: ctx.db, targetDate: today });
    const first = win.planPolicy.annotatePlanItem(task('处方待补量', { prescriptionActionId: 'rx-partial' }), context());
    assert.equal(first.spec, null);
    const filled = win.planPolicy.annotatePlanItem({
        ...first, confirmedPrescriptionDose: { revision: first.prescriptionDose.revision, spec: { ...dose, sets: 7 } }
    }, context());
    assert.equal(filled.spec.sets, 2);
    assert.equal(filled.spec.reps, 8);
    assert.equal(ctx.ensureTaskShape(filled).confirmedPrescriptionDose.revision, first.prescriptionDose.revision);
    ctx.db.health.rehabWeekly[0].actions[0].spec = '3组';
    assert.equal(win.planPolicy.annotatePlanItem(filled, context()).spec, null);
});
