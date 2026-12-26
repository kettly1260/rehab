// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as actionIdentity from '../action-identity.js';
import actionTaxonomy from '../action-taxonomy-pure.js';
import * as planAiPure from './helpers/plan-ai-pure.mjs';

function loadModules(files = [], extra = {}) {
    const sandbox = {
        console,
        Date,
        Math,
        Number,
        String,
        Array,
        Object,
        JSON,
        RegExp,
        workout: {},
        document: extra.document || {
            getElementById() { return null; },
            querySelector() { return null; },
            querySelectorAll() { return []; }
        },
        window: {
            toast: { show(msg, type) { extra.toasts?.push({ msg, type }); } },
            actionIdentity,
            actionTaxonomy,
            planAiPure,
            ...(extra.window || {})
        }
    };
    sandbox.window.window = sandbox.window;
    sandbox.window.document = sandbox.document;
    sandbox.window.workout = sandbox.workout;
    sandbox.toast = sandbox.window.toast;
    files.forEach((file) => {
        const code = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
        vm.runInNewContext(code, sandbox, { filename: file });
    });
    return {
        sandbox,
        data: Object.assign(
            {
                db: { dailyPlans: [], actions: [], routines: [], history: [], health: { rehabWeekly: [], profile: {} }, prefs: {} },
                activeRecords: (list = []) => (list || []).filter((it) => it && !it.deleted),
                escapeHtml: (v) => String(v ?? ''),
                logicalDateKey: () => '2026-06-10',
                dateKey: () => '2026-06-10',
                generateRecordId: (p) => `${p}-1`,
                ensureRecordMeta(rec) { return rec; },
                touchRecord(rec) { if (rec) rec.updatedAt = 1000; },
                save() {},
                saveDailyPlan(p) {
                    const idx = this.db.dailyPlans.findIndex((x) => x.id === p.id);
                    if (idx >= 0) this.db.dailyPlans[idx] = p;
                    else this.db.dailyPlans.push(p);
                },
                getDailyPlans(date) { return this.activeRecords(this.db.dailyPlans).filter((p) => p.date === date); },
                planTypeMeta: (t = 'rehab') => ({ rehab: { label: '康复计划', icon: 'self_improvement' }, cut: { label: '减脂日程', icon: 'local_fire_department' } }[t] || { label: '训练计划', icon: 'event_note' }),
                ensurePlanPrefs: () => ({ equipment: [], customEquipment: [], stage: 'maintenance' }),
                createPlanAdjustmentBatch() {},
                _closeActiveModal() {}
            },
            sandbox.window.dataTodayViewCore || {},
            sandbox.window.dataPlanStore || {},
            sandbox.window.dataPlanUi || {},
            sandbox.window.dataRoutinePlan || {},
            sandbox.window.dataPlanAi || {}
        )
    };
}

test('A2: explicit hold and alt-hold modes on neutral names round-trip as seconds without backfilling legacy tasks', () => {
    const { data, sandbox } = loadModules([
        'plan-ai-pure.js',
        'rehab-policy.js',
        'plan-store.js',
        'today-view-core.js',
        'plan-ui.js',
        'workout-core.js'
    ]);

    // 1. Neutral name with explicit alt-hold must not be overwritten to reps
    const coerced = planAiPure.coerceAiSpec({
        name: '核心稳定练习',
        category: 'main',
        spec: { sets: 3, reps: 0, work: 25, repRest: 0, actionRest: 40, mode: 'alt-hold', weight: 1, weightUnit: 'band', targetRpe: 6 }
    });
    assert.equal(coerced.spec.mode, 'alt-hold');
    assert.equal(coerced.spec.isAlt, true);
    assert.equal(coerced.spec.work, 25);
    assert.equal(coerced.spec.weight, 1);
    assert.equal(coerced.spec.weightUnit, 'band');
    assert.equal(coerced.spec.targetRpe, 6);

    // 2. Store preserves explicit mode/weight/targetRpe without touching feedback or backfilling old tasks
    const shaped = data.ensureTaskShape({
        id: 't-hold-1',
        name: '核心稳定练习',
        category: 'main',
        spec: coerced.spec,
        feedback: { rpe: 4, painScore: 1 }
    });
    assert.equal(shaped.spec.mode, 'alt-hold');
    assert.equal(shaped.spec.work, 25);
    assert.equal(shaped.spec.targetRpe, 6);
    assert.equal(shaped.feedback.rpe, 4);

    const legacy = data.ensureTaskShape({
        id: 't-legacy',
        name: '旧深蹲',
        category: 'main',
        spec: { sets: 3, reps: 10, work: 3, actionRest: 45, isAlt: false }
    });
    assert.equal('mode' in legacy.spec, false);
    assert.equal('targetRpe' in legacy.spec, false);
    assert.equal('weight' in legacy.spec, false);

    // 3. Today row HTML & Workout spec formatter display seconds (not 每组1次) plus target weight and target RPE
    const rowHtml = data.renderPlanTaskRow('p-1', shaped, 1, true);
    assert.match(rowHtml, /每次25秒/);
    assert.match(rowHtml, /负荷1档/);
    assert.match(rowHtml, /目标RPE 6/);
    assert.match(rowHtml, /双侧交替/);
    assert.doesNotMatch(rowHtml, /每组1次/);

    const workoutLabel = sandbox.window.workout.formatPlanTaskSpec(shaped);
    assert.equal(workoutLabel, '主训练 · 3 组 × 25 秒 · 负荷1档 · 目标RPE 6 · 双侧');

    const built = data.buildWorkoutActionFromPlanTask(shaped);
    assert.equal(built.mode, 'alt-hold');
    assert.equal(built.isAlt, true);
    assert.equal(built.work, 25);
    assert.equal(built.targetWeight, 1);
    assert.equal(built.weightUnit, 'band');
    assert.equal(built.targetRpe, 6);
});

test('A2: missing-dose prescription is never filled with 12 in preview and blocks save while optional items can be removed', () => {
    const toasts = [];
    let modalConfig = null;
    const inputs = new Map();
    const doc = {
        getElementById(id) { return inputs.get(id) || null; },
        querySelector(sel) {
            if (sel === '[data-plan-ai-preview-error]') return { hidden: true, textContent: '' };
            if (sel === '[data-plan-ai-confirm-save]') return { dataset: {}, textContent: '确认落库' };
            return null;
        },
        querySelectorAll(sel) {
            if (sel === '.plan-ai-preview-plan') {
                return [{
                    getAttribute: () => '',
                    querySelector(s) {
                        if (s === '[data-preview-date]') return { value: '2026-06-10' };
                        if (s === '[data-preview-notes]') return { value: '' };
                        if (s === '.plan-ai-preview-type') return { textContent: '康复计划' };
                        return null;
                    },
                    querySelectorAll(s) {
                        if (s !== '.plan-ai-preview-item') return [];
                        return [{
                            getAttribute(attr) {
                                const map = {
                                    'data-original-name': '肩外旋',
                                    'data-original-category': 'main',
                                    'data-original-spec': 'missing',
                                    'data-missing-dose': 'true',
                                    'data-must-keep': 'true',
                                    'data-risk-confirm': 'false',
                                    'data-choice-source': 'prescription',
                                    'data-preview-prescription-action-id': 'rx-ext-rot'
                                };
                                return map[attr] || '';
                            },
                            querySelectorAll() { return []; },
                            querySelector(fieldSel) {
                                const fields = {
                                    '[data-preview-name]': { value: '肩外旋' },
                                    '[data-preview-category]': { value: 'main' },
                                    '[data-preview-mode]': { value: 'reps' },
                                    '[data-preview-sets]': { value: '' },
                                    '[data-preview-reps]': { value: '' },
                                    '[data-preview-work]': { value: '' },
                                    '[data-preview-rep-rest]': { value: '0' },
                                    '[data-preview-rest]': { value: '45' },
                                    '[data-preview-weight]': { value: '' },
                                    '[data-preview-weight-unit]': { value: 'kg' },
                                    '[data-preview-target-rpe]': { value: '' },
                                    '[data-preview-reason]': { value: '最新医嘱待补' }
                                };
                                return fields[fieldSel] || null;
                            }
                        }];
                    }
                }];
            }
            return [];
        }
    };
    const { data } = loadModules(['plan-ai-pure.js', 'rehab-policy.js', 'plan-store.js', 'plan-ai.js'], { document: doc, toasts });
    data._openModal = (cfg) => { modalConfig = cfg; };

    const missingHtml = data.renderPlanAiPreviewItem(0, 0, {
        name: '肩外旋',
        category: 'main',
        spec: null,
        invalidSpec: true,
        prescriptionActionId: 'rx-ext-rot',
        policy: { source: 'prescription', missingDose: true, mustKeep: true, riskConfirmRequired: false }
    });
    assert.match(missingHtml, /待补充剂量/);
    assert.doesNotMatch(missingHtml, /data-preview-reps value="12"/);
    assert.doesNotMatch(missingHtml, /data-preview-user-confirm/);

    const collected = data.collectPlanAiPreviewPlans();
    assert.equal(collected[0].items[0].spec, null);
    assert.equal(collected[0].items[0].invalidSpec, true);

    data.confirmPlanAiPlans();
    assert.equal(data.db.dailyPlans.length, 0, 'Must not save daily plan when dose is missing');
    assert.ok(toasts.some((t) => /待补充剂量/.test(t.msg)), 'Should toast missing dose error');
    assert.ok(modalConfig?.bodyHtml);
});

test('A2: savePlanTaskEdit validates inputs and keeps independent risk confirmation unconfirmed after dose is completed', () => {
    const toasts = [];
    const fields = {
        planEditName: { value: '单腿臀桥', getAttribute: () => '' },
        planEditCategory: { value: 'main' },
        planEditMode: { value: 'alt-reps' },
        planEditSets: { value: '2' },
        planEditReps: { value: '8' },
        planEditWork: { value: '3' },
        planEditRest: { value: '45' },
        planEditRepRest: { value: '5' },
        planEditWeight: { value: '5' },
        planEditWeightUnit: { value: 'kg' },
        planEditTargetRpe: { value: '12' }, // invalid out-of-range
        planEditIsAlt: { checked: true },
        planEditReason: { value: '补齐剂量但仍需确认风险' }
    };
    const doc = {
        getElementById(id) { return fields[id] || null; },
        querySelector() { return null; },
        querySelectorAll() { return []; }
    };
    const { data } = loadModules(['plan-store.js', 'today-view-core.js', 'plan-ui.js'], { document: doc, toasts });
    const plan = {
        id: 'p-1',
        date: '2026-06-10',
        type: 'rehab',
        items: [{
            id: 't-risk-1',
            name: '单腿臀桥',
            category: 'main',
            spec: null,
            invalidSpec: true,
            requiresUserConfirm: true,
            userConfirmed: false,
            policy: { source: 'prescription', missingDose: true, riskConfirmRequired: true, cautious: true }
        }]
    };
    data.db.dailyPlans.push(plan);
    data.findTask = (pId, tId) => ({ plan: data.db.dailyPlans[0], task: data.db.dailyPlans[0].items[0] });

    // Rejects invalid targetRpe > 10 without mutating task
    data.savePlanTaskEdit('p-1', 't-risk-1');
    assert.equal(plan.items[0].invalidSpec, true);
    assert.ok(toasts.some((t) => /1 到 10/.test(t.msg)));

    // Fix targetRpe to valid 6 -> clears invalidSpec, keeps independent risk confirmation unconfirmed!
    fields.planEditTargetRpe.value = '6';
    data.savePlanTaskEdit('p-1', 't-risk-1');
    assert.equal(plan.items[0].invalidSpec, false);
    assert.equal(plan.items[0].spec.reps, 8);
    assert.equal(plan.items[0].spec.weight, 5);
    assert.equal(plan.items[0].spec.targetRpe, 6);
    assert.equal(plan.items[0].policy.missingDose, false);
    assert.equal(plan.items[0].requiresUserConfirm, true, 'Independent risk must still require confirmation');
    assert.equal(plan.items[0].userConfirmed, false, 'Filling dose must never auto-confirm independent risk');
});

test('B2: starter templates work on empty account without prescription label, routine clones cleanly, and AI preserves preselected items with conflict notice', () => {
    let previewed = null;
    const { data } = loadModules(['plan-ai-pure.js', 'rehab-policy.js', 'plan-store.js', 'routine-plan.js', 'plan-ai.js']);
    data.previewPlanAiPlans = (plans, opts) => { previewed = { plans, opts }; };

    // 1. Clean empty account gets built-in templates (source: 'template', never 'prescription')
    const templates = data.getPlanStarterTemplates(['rehab']);
    assert.ok(templates.length >= 2);
    assert.ok(templates[0].items.every((it) => it.policy?.source === 'template' && !it.prescriptionActionId));

    data.usePlanAiTemplate(templates[0].id);
    assert.equal(data._planAiDraft.preselectedItems.length, templates[0].items.length);
    data.updatePlanAiDraftItem(1, 'work', '45');
    // Source template remains unmutated
    assert.equal(data.getPlanStarterTemplates(['rehab'])[0].items[1].spec.work, 30);

    // 2. Direct preview works with zero AI calls
    data.openPlanAiDirectPreview();
    assert.equal(previewed.opts.draftOrigin, 'template');
    assert.equal(previewed.plans[0].items[1].spec.work, 45);
    assert.equal(previewed.plans[0].source, 'manual');

    // 3. Routine cloning never mutates db.actions free queue
    data.db.actions = [{ id: 'free-1', name: '旧自由动作', libOnly: false, sets: 3, reps: 10 }];
    data.db.routines = [{
        id: 'rt-1',
        name: '我的膝踝方案',
        actions: [
            { id: 'ra-1', name: '踝泵', phase: 'warmup', sets: 2, reps: 15, work: 2, actionRest: 20 },
            { id: 'ra-2', name: '静蹲控制', phase: 'main', sets: 3, reps: 1, work: 35, actionRest: 45 }
        ]
    }];
    data.usePlanAiRoutine('rt-1');
    assert.equal(data.db.actions.length, 1);
    assert.equal(data.db.actions[0].name, '旧自由动作');
    assert.equal(data._planAiDraft.preselectedItems.length, 2);
    assert.equal(data._planAiDraft.preselectedItems[1].spec.mode, 'hold');

    // 4. Contraindicated preselection produces conflict notice and keeps safe preselection overrides
    data.db.health.rehabWeekly = [{
        weekStart: '2026-06-08',
        actions: [{ name: '单腿深蹲', status: 'dropped', bodyPart: '膝' }]
    }];
    data._planAiDraft.preselectedItems.push({
        name: '单腿深蹲',
        category: 'main',
        spec: { sets: 2, reps: 8, work: 3, repRest: 0, actionRest: 45, isAlt: true, mode: 'alt-reps' },
        policy: { source: 'action-library' }
    });
    const aiPlans = [{
        date: '2026-06-10',
        type: 'rehab',
        items: [{ name: '踝泵', category: 'warmup', spec: { sets: 1, reps: 8, work: 2, repRest: 0, actionRest: 20, isAlt: false, mode: 'reps' } }]
    }];
    data.mergePreselectedIntoAiPlans(aiPlans, data._planAiDraft.preselectedItems, ['rehab']);
    const stopped = aiPlans[0].items.find((i) => i.name === '单腿深蹲');
    assert.equal(stopped.policy.blocked, true);
    assert.equal(stopped.userConfirmed, false);
    const warm = aiPlans[0].items.find((i) => i.name === '踝泵');
    const hold = aiPlans[0].items.find((i) => i.name === '静蹲控制');
    assert.equal(warm.spec.sets, 2);
    assert.equal(warm.spec.reps, 15);
    assert.ok(hold, 'Safe preselected item omitted by AI must be restored');
    assert.equal(hold.spec.work, 35);
});

test('Regression 4 bugs: blocked template confirm unchecked, empty/partial prescription never filled with 12, 7+ routine items preserved, and 0s actionRest kept over 90s groupRest', () => {
    const { data, sandbox } = loadModules(['plan-ai-pure.js', 'rehab-policy.js', 'plan-store.js', 'routine-plan.js', 'plan-ai.js', 'plan-ui.js']);
    const policy = sandbox.window.planPolicy;

    // Bug 1: Dropped '靠墙静蹲保持' in built-in template must NOT default userConfirmed to true
    data.db.health.rehabWeekly = [
        {
            weekStart: '2026-06-09',
            actions: [
                { id: 'rx-wall-drop', name: '靠墙静蹲保持', status: 'dropped', spec: { sets: 2, reps: 1, work: 30, mode: 'hold' } },
                { id: 'rx-empty', prescriptionActionId: 'rx-empty', name: '完全无剂量医嘱', status: 'continued', spec: null },
                { id: 'rx-two-sets-str', prescriptionActionId: 'rx-two-sets-str', name: '只写两组字符串医嘱', status: 'continued', spec: '2组', rawDescription: '2组' },
                { id: 'rx-two-sets-obj', prescriptionActionId: 'rx-two-sets-obj', name: '只写两组对象医嘱', status: 'continued', spec: { sets: 2, reps: 0, work: 0, mode: 'reps' } }
            ]
        }
    ];
    const tplItems = data.clonePlanTemplateItems('rehab-lower-gentle');
    assert.equal(tplItems.some((it) => 'userConfirmed' in it && it.userConfirmed === true), false);
    const sanitizedTpl = policy.sanitizeGeneratedPlans([{
        date: '2026-06-10',
        type: 'rehab',
        source: 'manual',
        items: tplItems
    }], {
        db: data.db,
        targetDate: '2026-06-10',
        types: ['rehab'],
        ensureTaskShape: (item) => item,
        keepBlockedAsConfirm: true,
        respectUserOverride: true
    });
    const blockedWall = sanitizedTpl[0].items.find((it) => it.name === '靠墙静蹲保持');
    assert.equal(blockedWall.policy.blocked, true);
    assert.equal(blockedWall.requiresUserConfirm, false, 'Hard stops are review-only, never confirmable');
    assert.equal(blockedWall.userConfirmed, false, 'Blocked template item must start unchecked');

    // Bug 2: Prescription empty & partial ('2组' string or {sets:2,reps:0,work:0} object) never fills 12
    const rxEmptyTask = policy.prescriptionTask({ name: '完全无剂量医嘱', status: 'continued', spec: null });
    assert.equal(rxEmptyTask.spec, null);
    assert.equal(rxEmptyTask.invalidSpec, true);
    assert.equal(rxEmptyTask.policy.missingDose, true);

    const rxTwoStrTask = policy.prescriptionTask({ name: '只写两组字符串医嘱', status: 'continued', spec: '2组', rawDescription: '2组' });
    assert.equal(rxTwoStrTask.spec, null);
    assert.equal(rxTwoStrTask.invalidSpec, true);
    assert.equal(rxTwoStrTask.partialSpec?.sets, 2);

    const choices = data.searchPlanActionChoices('医嘱', 10);
    const emptyChoice = choices.find((c) => c.name === '完全无剂量医嘱');
    const twoStrChoice = choices.find((c) => c.name === '只写两组字符串医嘱');
    const twoObjChoice = choices.find((c) => c.name === '只写两组对象医嘱');
    assert.equal(emptyChoice.missingDose, true);
    assert.equal(emptyChoice.spec, null);
    assert.equal(twoStrChoice.missingDose, true);
    assert.equal(twoStrChoice.partialSpec?.sets, 2);
    assert.equal(twoObjChoice.missingDose, true);
    assert.equal(twoObjChoice.partialSpec?.sets, 2);

    const twoStrPreviewHtml = data.renderPlanAiPreviewItem(0, 0, rxTwoStrTask);
    assert.match(twoStrPreviewHtml, /待补充剂量/);
    assert.match(twoStrPreviewHtml, /data-preview-sets value="2"/);
    assert.match(twoStrPreviewHtml, /data-preview-reps value=""/);
    assert.doesNotMatch(twoStrPreviewHtml, /value="12"/);

    // Bug 3 & Bug 4: 7 main actions in personal routine + 0s actionRest vs 90s groupRest
    data.db.health.rehabWeekly = [];
    data.db.health.prescriptionActions = []; // Independent fixture: no carried prescription catalog.
    const sevenActions = Array.from({ length: 7 }, (_, i) => ({
        id: `rt-a-${i + 1}`,
        name: `方案主训_${i + 1}`,
        phase: 'main',
        sets: 3,
        reps: 10,
        work: 3,
        repRest: 0,
        actionRest: i === 0 ? 0 : 45,
        groupRest: i === 0 ? 90 : 60
    }));
    data.db.routines = [{ id: 'rt-7', name: '七动作方案', actions: sevenActions }];
    const clonedRoutine = data.cloneRoutineForPlanDraft('rt-7');
    assert.equal(clonedRoutine.items.length, 7);
    assert.equal(clonedRoutine.items[0].spec.actionRest, 0, '0s set rest must survive routine clone');
    assert.equal(clonedRoutine.items[0].spec.groupRest, 90, '90s item rest must survive routine clone');

    const sanitizedSeven = policy.sanitizeGeneratedPlans([{
        date: '2026-06-10',
        type: 'rehab',
        source: 'manual',
        items: clonedRoutine.items
    }], {
        db: data.db,
        targetDate: '2026-06-10',
        types: ['rehab'],
        ensureTaskShape: (it) => data.ensureTaskShape(it),
        keepBlockedAsConfirm: true,
        respectUserOverride: true
    });
    assert.equal(sanitizedSeven[0].items.length, 7, 'All 7 routine main actions must survive sanitize/capItems');
    assert.equal(sanitizedSeven[0].items[0].spec.actionRest, 0);
    assert.equal(sanitizedSeven[0].items[0].spec.groupRest, 90);

    const builtWorkout = data.buildWorkoutActionFromPlanTask(sanitizedSeven[0].items[0]);
    assert.equal(builtWorkout.actionRest, 0, 'Workout action must keep 0s set rest');
    assert.equal(builtWorkout.groupRest, 90, 'Workout action must keep 90s item rest');
});

test('Section 5 counter-examples: forged AI userConfirmed, AI/text/conditional dose, 6+1/8 mustKeep, partial strength fields, and note-only groupRest edit', () => {
    const fields = {
        planEditName: { value: '零休测试', getAttribute: () => '' },
        planEditCategory: { value: 'main' },
        planEditMode: { value: 'reps' },
        planEditSets: { value: '2' },
        planEditReps: { value: '8' },
        planEditWork: { value: '3' },
        planEditRest: { value: '0' },
        planEditRepRest: { value: '0' },
        planEditWeight: { value: '' },
        planEditWeightUnit: { value: 'kg' },
        planEditTargetRpe: { value: '' },
        planEditIsAlt: { checked: false },
        planEditReason: { value: '仅修改备注' }
    };
    const doc = {
        getElementById(id) { return fields[id] || null; },
        querySelector() { return null; },
        querySelectorAll() { return []; }
    };
    const { data, sandbox } = loadModules(['plan-ai-pure.js', 'rehab-policy.js', 'plan-store.js', 'routine-plan.js', 'plan-ai.js', 'plan-ui.js'], { document: doc });
    const policy = sandbox.window.planPolicy;

    // 1. Sol ①: AI forged userConfirmed:true on dropped item must become false
    data.db.health.rehabWeekly = [{
        weekStart: '2026-06-10',
        actions: [
            { id: 'rx-drop', prescriptionActionId: 'rx-drop', name: '靠墙静蹲保持', status: 'dropped', spec: { sets: 2, reps: 1, work: 30, mode: 'hold' } },
            { id: 'rx-two', prescriptionActionId: 'rx-two', name: '只写两组医嘱', status: 'continued', spec: '2组', rawDescription: '2组' }
        ]
    }];
    const parsedBlockedAi = data.parsePlanAiPayload(JSON.stringify({
        date: '2026-06-10',
        type: 'rehab',
        items: [
            { name: '靠墙静蹲保持', category: 'main', userConfirmed: true, requiresUserConfirm: true, spec: { sets: 2, reps: 0, work: 30, mode: 'hold' } },
            { name: '只写两组医嘱', category: 'main' }
        ]
    }), ['rehab']);
    const sanitizedAi = policy.sanitizeGeneratedPlans(parsedBlockedAi.plans, {
        db: data.db,
        targetDate: '2026-06-10',
        types: ['rehab'],
        ensureTaskShape: (it) => it,
        keepBlockedAsConfirm: true,
        respectUserOverride: true
    });
    const dropWall = sanitizedAi[0].items.find((i) => i.name === '靠墙静蹲保持');
    const twoSetsAi = sanitizedAi[0].items.find((i) => i.name === '只写两组医嘱');
    assert.equal(dropWall.policy.blocked, true);
    assert.equal(dropWall.requiresUserConfirm, false);
    assert.equal(dropWall.userConfirmed, false, 'AI cannot pre-confirm dropped/risk action');
    assert.equal(twoSetsAi.invalidSpec, true, 'AI omitting dose must not fabricate 1x12 for 2-set prescription');
    assert.equal(twoSetsAi.partialSpec?.sets, 2);
    assert.equal(twoSetsAi.spec, null);

    // 2. Sol ②b/c & Gemini ①: rest-clause strings & conditional dose & partial timed fields
    const restPartial = policy.parsePrescriptionDose({ name: '休息干扰1', spec: '3组，组间休息60秒' });
    assert.equal(restPartial.complete, false);
    assert.equal(restPartial.spec, null);
    assert.deepEqual(JSON.parse(JSON.stringify(restPartial.partialSpec)), { sets: 3, actionRest: 60 });

    const noSetsRest = policy.parsePrescriptionDose({ name: '休息干扰2', spec: '每组 10 次，组间休息 60 秒' });
    assert.equal(noSetsRest.complete, false);
    assert.equal(noSetsRest.partialSpec.reps, 10);
    assert.equal(noSetsRest.partialSpec.actionRest, 60);
    assert.equal(noSetsRest.partialSpec.work, undefined);

    const condDose = policy.prescriptionTask({
        id: 'rx-cond',
        name: '资料测试甲',
        status: 'continued',
        confidence: 96,
        dosage: '如果出现疼痛则暂停；3组，每组8次'
    });
    assert.equal(condDose.name, '资料测试甲');
    assert.equal(condDose.canonicalName, '资料测试甲');
    assert.deepEqual(JSON.parse(JSON.stringify(condDose.spec)), { sets: 3, reps: 8, work: 0, repRest: 20, actionRest: 60, isAlt: false, mode: 'reps' });
    assert.equal(condDose.requiresUserConfirm, true);
    assert.equal(condDose.policy.blocked, undefined);
    assert.equal(condDose.policy.riskConfirmRequired, true);
    assert.equal(condDose.userConfirmed, false);

    data.db.health.rehabWeekly = [{
        weekStart: '2026-06-10',
        actions: [{
            id: 'rx-partial-hold',
            prescriptionActionId: 'rx-partial-hold',
            name: '部分计时强度动作',
            status: 'continued',
            spec: { sets: 2, mode: 'alt-hold', weight: 4, weightUnit: 'kg', targetRpe: 6 }
        }]
    }];
    const partialChoice = data.searchPlanActionChoices('部分计时强度动作', 4)[0];
    assert.equal(partialChoice.missingDose, true);
    assert.equal(partialChoice.partialSpec.sets, 2);
    assert.equal(partialChoice.partialSpec.weight, 4);
    assert.equal(partialChoice.partialSpec.weightUnit, 'kg');
    assert.equal(partialChoice.partialSpec.targetRpe, 6);
    const partialHtml = data.renderPlanAiPreviewItem(0, 0, {
        name: partialChoice.name,
        category: 'main',
        spec: null,
        partialSpec: partialChoice.partialSpec,
        invalidSpec: true,
        policy: { source: 'prescription', missingDose: true }
    });
    assert.match(partialHtml, /data-preview-weight value="4"/);
    assert.match(partialHtml, /data-preview-target-rpe value="6"/);

    // 3. Sol ③: 6+1 user-selected main items + 1 mustKeep, and 8 distinct mustKeep prescriptions
    data.db.health.prescriptionActions = [];
    data.db.health.rehabWeekly = [{
        weekStart: '2026-06-10',
        actions: [{ id: 'rx-must-1', prescriptionActionId: 'rx-must-1', name: '资料测试甲', status: 'continued', confidence: 96, spec: { sets: 2, reps: 7, mode: 'reps' } }]
    }];
    const sixUserItems = Array.from({ length: 6 }, (_, i) => ({
        name: `自选主项_${i + 1}`,
        category: 'main',
        userOverride: true,
        policy: { source: 'routine-library' },
        spec: { sets: 2, reps: 7, work: 3, repRest: 0, actionRest: 45, isAlt: false, mode: 'reps' }
    }));
    const resSixPlusOne = policy.sanitizeGeneratedPlans([{ date: '2026-06-10', type: 'rehab', items: sixUserItems }], {
        db: data.db,
        targetDate: '2026-06-10',
        types: ['rehab'],
        ensureTaskShape: (it) => data.ensureTaskShape(it),
        keepBlockedAsConfirm: true,
        respectUserOverride: true
    });
    assert.equal(resSixPlusOne[0].items.length, 7, 'All 6 user-selected items + 1 mustKeep must survive');
    assert.ok(resSixPlusOne[0].items.some((i) => i.name === '资料测试甲' && i.canonicalName === '资料测试甲'));

    data.db.health.prescriptionActions = [];
    data.db.health.rehabWeekly = [{
        weekStart: '2026-06-10',
        actions: Array.from({ length: 8 }, (_, i) => ({
            id: `rx-mk-${i + 1}`,
            prescriptionActionId: `rx-mk-${i + 1}`,
            name: `必留处方_${i + 1}`,
            status: 'continued',
            confidence: 95,
            spec: { sets: 2, reps: 8, mode: 'reps' }
        }))
    }];
    const resEight = policy.sanitizeGeneratedPlans([{ date: '2026-06-10', type: 'rehab', items: [] }], {
        db: data.db,
        targetDate: '2026-06-10',
        types: ['rehab'],
        ensureTaskShape: (it) => data.ensureTaskShape(it),
        keepBlockedAsConfirm: true,
        respectUserOverride: true
    });
    assert.equal(resEight[0].items.length, 8, 'All 8 mustKeep prescriptions must survive');

    // 4. Gemini ②: note-only edit keeps groupRest: 90 & actionRest: 0
    data.db.dailyPlans = [{
        id: 'p-edit',
        date: '2026-06-10',
        type: 'rehab',
        items: [{
            id: 't-edit',
            name: '零休测试',
            category: 'main',
            spec: { sets: 2, reps: 8, work: 3, repRest: 0, actionRest: 0, groupRest: 90, isAlt: false, mode: 'reps' }
        }]
    }];
    data.findTask = () => ({ plan: data.db.dailyPlans[0], task: data.db.dailyPlans[0].items[0] });
    data.savePlanTaskEdit('p-edit', 't-edit');
    assert.equal(data.db.dailyPlans[0].items[0].aiReasoning, '仅修改备注');
    assert.equal(data.db.dailyPlans[0].items[0].spec.actionRest, 0);
    assert.equal(data.db.dailyPlans[0].items[0].spec.groupRest, 90);
});

test('task note edit uses the same native ACK and save-only retry as plan confirmation', async()=>{
    const fields={planEditName:{value:'桥式',getAttribute:()=>''},planEditCategory:{value:'main'},
        planEditMode:{value:'reps'},planEditSets:{value:'1'},planEditReps:{value:'8'},planEditWork:{value:'2'},
        planEditRest:{value:'0'},planEditRepRest:{value:'0'},planEditIsAlt:{checked:false},planEditReason:{value:'仅修改备注'}};
    const doc={getElementById:id=>fields[id]||null,querySelector:()=>null,querySelectorAll:()=>[]};
    const {data}=loadModules(['plan-ai-pure.js','rehab-policy.js','plan-store.js','plan-ai.js','plan-ui.js'],{document:doc});
    const task={id:'task',name:'桥式',category:'main',spec:{sets:1,reps:8,work:2,actionRest:0,groupRest:90,mode:'reps'}};
    const plan={id:'plan',items:[task],date:'2026-06-10',type:'rehab'};data.db.dailyPlans=[plan];
    data.findTask=()=>({plan,task});data._readyState='ready';data._dbDirty=false;
    const pending=[];let closes=0,saves=0,touches=0;
    data.touchRecord=()=>{touches++;};
    data._closeActiveModal=()=>{closes++;};data.save=()=>{saves++;data._dbDirty=true;};
    data.flush=()=>new Promise((resolve,reject)=>pending.push({accept(){data._dbDirty=false;resolve(undefined);},reject}));
    const first=data.savePlanTaskEdit('plan','task');
    assert.equal(task.aiReasoning,'仅修改备注');assert.equal(task.spec.actionRest,0);assert.equal(task.spec.groupRest,90);assert.equal(closes,0);
    pending[0].reject(new Error('native abort'));await first;assert.equal(closes,0);const touchCount=touches;
    const retry=data.savePlanTaskEdit('plan','task');assert.equal(touches,touchCount,'retry never applies the edit again');assert.equal(saves,2);
    pending[1].accept();await retry;assert.equal(closes,1);
});
