import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as actionIdentity from '../action-identity.js';
import actionTaxonomy from '../action-taxonomy-pure.js';
import * as planAiPure from './helpers/plan-ai-pure.mjs';
import { assessSchedule, readScheduleForm } from './fixtures/sol-local-schedule.mjs';

function loadPlanAi() {
  const policyCode = readFileSync(new URL('../rehab-policy.js', import.meta.url), 'utf8');
  const code = readFileSync(new URL('../plan-ai.js', import.meta.url), 'utf8');
  const sandbox = {
    // searchText/部位归一化依赖 taxonomy；不注入会静默走退化路径。
    window: { toast: { show() {} }, actionIdentity, actionTaxonomy, planAiPure },
    document: {},
    console
  };
  vm.runInNewContext(policyCode, sandbox);
  vm.runInNewContext(code, sandbox);
  sandbox.window.dataPlanAi.__testDocument = sandbox.document;
  sandbox.window.dataPlanAi.__testWindow = sandbox.window;
  return sandbox.window.dataPlanAi;
}

const solDate = '2026-05-25';
const solSpec = { sets: 1, reps: 0, work: 60, repRest: 0, actionRest: 0, mode: 'timed-set' };
const solGoals = [['goal:strength', 'active'], ['goal:cardio', 'active']];

function runLocalSchedule(form, settings = {}) {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.health.weeklyGoalSessions = 5;
  ctx.db.dailyPlans = settings.existing || [];
  const prior = JSON.stringify(ctx.db);
  ctx.collectPlanAiPreviewPlans = () => [{
    date: solDate, type: 'custom', items: [{
      id: 'new', name: '本地验收动作', spec: settings.spec ?? solSpec, category: 'main',
      requiresUserConfirm: true, userConfirmed: true, goalIds: settings.goalIds ?? ['strength', 'cardio']
    }]
  }];
  ctx.ensureTaskShape = (item) => item;
  ctx.ensureDailyPlanShape = (plan) => plan;
  ctx.getDailyPlans = (date) => ctx.db.dailyPlans.filter((plan) => plan.date === date && !plan.deleted);
  ctx.saveDailyPlan = (plan) => ctx.db.dailyPlans.push(plan);
  ctx.closePlanAiSheet = () => {};
  ctx.setPlanAiPreviewIssue = (message) => { ctx.scheduleIssue = message; };
  ctx.previewPlanAiPlans = (_plans, options) => { ctx.scheduleIssue = options.issue?.message; };
  ctx.save = () => { ctx.saveCount = (ctx.saveCount || 0) + 1; };
  /** @type {ReturnType<typeof assessSchedule>[]} */
  const assessments = [];
  const input = readScheduleForm(new URLSearchParams(form));
  api.confirmPlanAiPlans.call(ctx, {
    checkLocalSchedule(schedule) {
      const assessment = assessSchedule(schedule, input);
      assessments.push(assessment);
      return assessment;
    }
  });
  assert.equal(ctx.db.health.weeklyGoalSessions, 5);
  assert.ok(!Object.hasOwn(ctx.db.health, 'availability') && !Object.hasOwn(ctx.db.health, 'trainingGoals'));
  const assessment = assessments[0];
  assert.equal(assessments.length, 1, ctx.scheduleIssue || 'the actual confirmation path reaches preflight once');
  if (!assessment.ok) {
    assert.equal(ctx.saveCount, undefined);
    assert.equal(JSON.stringify(ctx.db), prior, 'no partial application');
  }
  return { assessment, ctx };
}

test('Sol local form: blank or absent capacity is unset; zero and rest day block confirmation', () => {
  for (const capacity of [[], [[`minutes:${solDate}`, '']]]) {
    const { assessment, ctx } = runLocalSchedule([...solGoals, ...capacity]);
    assert.equal(assessment.daily[solDate].minutes, null);
    assert.equal(ctx.saveCount, 1);
  }
  const zero = runLocalSchedule([...solGoals, [`minutes:${solDate}`, '0']]).assessment;
  assert.equal(zero.daily[solDate].minutes, 0);
  assert.deepEqual(zero.issues.map(({ code }) => code), ['zero_budget']);
  const rest = runLocalSchedule([...solGoals, [`minutes:${solDate}`, '20'], [`rest:${solDate}`, 'on']]).assessment;
  assert.deepEqual(rest.issues.map(({ code }) => code), ['rest_day']);
});

test('Sol local confirmation: shared time counts once and paused goal earns no credit', () => {
  const oneMinute = [`minutes:${solDate}`, '1'];
  const { assessment, ctx } = runLocalSchedule([...solGoals, oneMinute]);
  assert.equal(ctx.saveCount, 1);
  assert.equal(assessment.daily[solDate].exactSec, 60);
  assert.equal(assessment.daily[solDate].sessions, 1);
  assert.deepEqual(assessment.goalSessions, { strength: 1, cardio: 1 });
  const pausedGoals = [['goal:strength', 'active'], ['goal:cardio', 'paused'], oneMinute];
  const paused = runLocalSchedule(pausedGoals).assessment;
  assert.deepEqual(paused.issues.map(({ code }) => code), ['paused_goal']);
  assert.deepEqual(paused.goalSessions, { strength: 1, cardio: 0 });
  assert.equal(runLocalSchedule(pausedGoals, { goalIds: ['strength'] }).ctx.saveCount, 1);
});

test('Sol local conflict includes retained prescription and never trims it', () => {
  const existing = [{
    id: 'rx-plan', date: solDate, type: 'rehab', source: 'manual', items: [{
      id: 'rx-item', prescriptionActionId: 'synthetic-rx', status: 'todo', spec: solSpec,
    }]
  }];
  const { assessment } = runLocalSchedule([...solGoals, [`minutes:${solDate}`, '1']], { existing });
  assert.equal(assessment.daily[solDate].sessions, 2);
  assert.equal(assessment.daily[solDate].exactSec, 120);
  assert.deepEqual(assessment.issues, [{ code: 'over_budget', date: solDate, excessSecAtLeast: 60 }]);
  const fit = runLocalSchedule([...solGoals, [`minutes:${solDate}`, '2']], { existing });
  assert.equal(fit.ctx.saveCount, 1);
  assert.equal(fit.ctx.db.dailyPlans[0].items[0].prescriptionActionId, 'synthetic-rx');
  assert.equal(fit.ctx.db.dailyPlans[0].deleted, undefined);
});

test('Sol ordinary AI plan of another type remains in the budget and survives acceptance', () => {
  const existing = [{ id: 'other-type', date: solDate, type: 'bulk', source: 'ai',
    items: [{ id: 'old-task', name: '原有动作', status: 'todo', spec: solSpec }] }];
  const denied = runLocalSchedule([...solGoals, [`minutes:${solDate}`, '1']], { existing });
  assert.deepEqual(denied.assessment.issues, [{ code: 'over_budget', date: solDate, excessSecAtLeast: 60 }]);
  const approved = runLocalSchedule([...solGoals, [`minutes:${solDate}`, '2']], { existing });
  assert.equal(approved.ctx.saveCount, 1);
  assert.equal(approved.ctx.db.dailyPlans[0].deleted, undefined);
  assert.equal(approved.assessment.daily[solDate].exactSec, 120);
});

test('Sol local conflicts stop even otherwise-deletable plans from being changed', () => {
  const existing = [{ id: 'old-ai', date: solDate, type: 'bulk', source: 'ai', items: [] }];
  const denied = runLocalSchedule([...solGoals, [`minutes:${solDate}`, '0']], { existing });
  assert.equal(denied.ctx.db.dailyPlans[0].deleted, undefined);
  const accepted = runLocalSchedule(solGoals, { existing });
  assert.equal(accepted.ctx.saveCount, 1);
  assert.equal(accepted.ctx.db.dailyPlans[0].deleted, true, 'same candidate reaches the actual delete path when approved');
});

test('Sol local physical counts keep repeated actions separate across sessions and dates', () => {
  const nextDay = '2026-05-26';
  const item = { id: 'same-action', name: 'synthetic', spec: solSpec, goalIds: ['strength'] };
  const result = assessSchedule({
    dates: [solDate, nextDay], before: [], planned: [
      { date: solDate, items: [{ ...item, sessionId: 'a' }, { ...item, sessionId: 'b' }] },
      { date: nextDay, items: [{ ...item, sessionId: 'a' }] }
    ]
  }, readScheduleForm(new URLSearchParams(solGoals)));
  assert.equal(result.daily[solDate].exactSec, 120);
  assert.equal(result.daily[nextDay].exactSec, 60);
  assert.deepEqual(result.goalSessions, { strength: 3, cardio: 0 });
});

test('Sol local preflight: unknown duration is not zero and prescriptions cannot disappear', () => {
  const unknown = runLocalSchedule([...solGoals, [`minutes:${solDate}`, '1']], {
    spec: { ...solSpec, mode: 'manual-reps', work: 0, reps: 12 }
  });
  assert.equal(unknown.assessment.daily[solDate].exactSec, null);
  assert.deepEqual(unknown.assessment.issues.map(({ code }) => code), ['duration_unknown']);
  const removed = assessSchedule({
    dates: [solDate], planned: [],
    before: [{ date: solDate, items: [{ prescriptionActionId: 'synthetic-rx' }] }]
  }, readScheduleForm(new URLSearchParams(solGoals)));
  assert.deepEqual(removed.issues.map(({ code }) => code), ['prescription_removed']);
});

function createContext(api) {
  return {
    ...api,
    db: {
      dailyPlans: [],
      history: [],
      health: { exerciseLogs: [], profile: {}, dietGoal: null, rehabWeekly: [], prescriptionActions: [] }
    },
    logicalDateKey() {
      return '2026-05-25';
    },
    dateKey() {
      return '2026-05-25';
    },
    escapeHtml(value) {
      return String(value ?? '');
    },
    ensurePlanPrefs() {
      return { equipment: [], customEquipment: [], stage: 'maintenance', customStageLabel: '' };
    },
    planEquipmentOptions() {
      return [];
    },
    activeRecords(list) {
      return (list || []).filter((item) => item && !item.deleted);
    },
    completionRate() {
      return { done: 0, total: 0, rate: 0 };
    },
    historyDayKey(entry) {
      return entry?.dayKey || '2026-05-25';
    },
    historyNames(entry) {
      return (entry?.actions || []).map((item) => item.name || '未命名');
    },
    exerciseLabel(type = '', entry = {}) {
      if (type === 'strength') return entry?.customName || '力量训练';
      return type || '运动';
    },
    planTypeMeta(type = 'rehab') {
      const map = {
        rehab: { label: '康复计划', icon: 'self_improvement' },
        cut: { label: '减脂日程', icon: 'local_fire_department' },
        bulk: { label: '增肌日程', icon: 'fitness_center' },
        maintenance: { label: '综合训练', icon: 'health_and_safety' },
        custom: { label: '自定义计划', icon: 'event_note' }
      };
      return map[type] || map.rehab;
    },
    touchRecord(record) {
      record.updatedAt = 123;
    }
  };
}

/**
 * @param {string|string[]} [types]
 */
function purePayloadOptions(api, ctx, types = 'rehab') {
  const planPolicy = api.__testWindow?.planPolicy || {};
  return {
    types,
    repairJson: (text) => planPolicy.repairPlanAiJson?.(text),
    today: ctx.logicalDateKey?.() || ctx.dateKey?.(new Date()) || '',
    titleForType: (type) => ctx.planTypeMeta?.(type)?.label || '训练计划',
    actionMetaForText: (text) => planPolicy.actionMetaForName?.(text) || {},
    resolveActionChoice: ({ name, item, preferredChoiceId }) => (
      api.resolvePlanActionChoiceForText.call(ctx, name, preferredChoiceId || item?.choiceId || item?.prescriptionActionId || '')
    )
  };
}

/**
 * @param {string|string[]} [types]
 */
function parsePlanAiPayloadPure(api, ctx, rawText, types = 'rehab') {
  return planAiPure.parsePlanAiPayload(rawText, purePayloadOptions(api, ctx, types));
}

/**
 * @param {string|string[]} [types]
 */
function validatePlanAiPayloadPure(api, ctx, rawText, types = 'rehab') {
  return planAiPure.validatePlanAiPayload(rawText, purePayloadOptions(api, ctx, types));
}

test('plan-ai-pure exposes direct import API for parser and spec logic', () => {
  const parsed = planAiPure.parsePlanAiJson('```json\n{"items":["猫牛式"]}\n```');
  assert.equal(parsed.source, 'fenced');
  assert.deepEqual(parsed.value, { items: ['猫牛式'] });

  const coerced = planAiPure.coerceAiSpec({ name: '侧卧髋外展', reps: '10', isAlt: '左右' }, { planType: 'rehab' });
  assert.deepEqual(JSON.parse(JSON.stringify(coerced.spec)), {
    sets: 1,
    reps: 10,
    work: 3,
    repRest: 0,
    actionRest: 20,
    isAlt: true,
    mode: 'alt-reps'
  });
  assert.match(coerced.warnings.join('\n'), /work/);
});

test('plan-ai-pure remains loadable as a browser global script', () => {
  const code = readFileSync(new URL('../plan-ai-pure.js', import.meta.url), 'utf8');
  const sandbox = { window: {} };

  assert.match(code, /^\s*\/\/ @ts-nocheck\s*\r?\n\(function \(\) \{/);
  assert.doesNotMatch(code, /\nexport\s/);
  vm.runInNewContext(code, sandbox);

  assert.equal(typeof sandbox.window.planAiPure.parsePlanAiJson, 'function');
  assert.equal(typeof sandbox.window.planAiPure.coerceAiSpec, 'function');
});

test('plan AI type chips render all plan types with selected chips active', () => {
  const api = loadPlanAi();
  const html = api.renderPlanAiTypeChips.call(createContext(api), ['bulk', 'cut']);

  assert.match(html, /康复计划/);
  assert.match(html, /减脂日程/);
  assert.match(html, /增肌日程/);
  assert.match(html, /综合训练/);
  assert.match(html, /自定义计划/);
  assert.match(html, /onclick="data\.togglePlanAiType\('bulk'\)"/);
  assert.match(html, /plan-ai-type-chip active[\s\S]*?aria-pressed="true"[\s\S]*?增肌日程/);
  assert.match(html, /plan-ai-type-chip active[\s\S]*?aria-pressed="true"[\s\S]*?减脂日程/);
});

test('plan AI mode chips expose today and seven-day generation', () => {
  const api = loadPlanAi();
  const html = api.renderPlanAiModeChips.call(createContext(api), 'week');

  assert.match(html, /今日/);
  assert.match(html, /7天/);
  assert.match(html, /onclick="data\.togglePlanAiMode\('today'\)"/);
  assert.match(html, /plan-ai-mode-chip active[\s\S]*?aria-pressed="true"[\s\S]*?7天/);
});

test('plan AI mode toggle updates selected mode chip state', () => {
  const api = loadPlanAi();
  const todayChip = {
    mode: 'today',
    classes: new Set(['active']),
    attrs: { 'aria-pressed': 'true' },
    getAttribute(name) { return name === 'data-plan-ai-mode' ? this.mode : this.attrs[name]; },
    setAttribute(name, value) { this.attrs[name] = value; },
    classList: { toggle: (name, active) => active ? todayChip.classes.add(name) : todayChip.classes.delete(name) }
  };
  const weekChip = {
    mode: 'week',
    classes: new Set(),
    attrs: { 'aria-pressed': 'false' },
    getAttribute(name) { return name === 'data-plan-ai-mode' ? this.mode : this.attrs[name]; },
    setAttribute(name, value) { this.attrs[name] = value; },
    classList: { toggle: (name, active) => active ? weekChip.classes.add(name) : weekChip.classes.delete(name) }
  };
  api.__testDocument.querySelectorAll = () => [todayChip, weekChip];
  const ctx = createContext(api);

  api.togglePlanAiMode.call(ctx, 'week');

  assert.equal(ctx._planAiMode, 'week');
  assert.equal(todayChip.classes.has('active'), false);
  assert.equal(todayChip.attrs['aria-pressed'], 'false');
  assert.equal(weekChip.classes.has('active'), true);
  assert.equal(weekChip.attrs['aria-pressed'], 'true');
});

test('plan action search includes rehab prescriptions and action library', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.health.rehabWeekly = [{
    weekStart: '2026-06-23',
    actions: [{ actionId: 'rx-hip-abduction', name: '侧卧髋外展', rawDescription: '臀中肌轻量激活', spec: { sets: 2, reps: 10, work: 3 } }]
  }];
  ctx.db.actions = [{ id: 'lib-bridge', libOnly: true, name: '夹砖臀桥', tags: ['髋'], spec: { sets: 1, reps: 12, work: 5 } }];

  const prescription = api.searchPlanActionChoices.call(ctx, '外展', 4)[0];
  const library = api.searchPlanActionChoices.call(ctx, '夹砖', 4)[0];

  assert.equal(prescription.source, 'prescription');
  assert.ok(prescription.prescriptionActionId);
  assert.equal(prescription.name, '侧卧髋外展');
  assert.equal(prescription.actionKey, 'side-lying-hip-abduction');
  assert.equal(library.source, 'action-library');
  assert.equal(library.sourceActionId, 'lib-bridge');
});

test('plan action search matches enum body part against free-text bodyPart', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  // bodyPart 是自由文本「小腿」，动作名和描述都不含「踝」；只有归一化后的部位键能命中。
  ctx.db.health.prescriptionActions = [{
    id: 'pa-calf-raise',
    displayName: '直腿弹力带下压',
    aliases: ['直腿弹力带下压'],
    bodyPart: '小腿'
  }];

  const hits = api.searchPlanActionChoices.call(ctx, '踝', 4);

  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, '直腿弹力带下压');
  assert.equal(hits[0].source, 'prescription');
});

test('plan action search indexes every body part, not just the primary one', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  // 部位是多值的：这条动作同时属于膝和踝，搜任意一个部位键都该命中。
  ctx.db.health.prescriptionActions = [{
    id: 'pa-multi',
    displayName: '直腿弹力带下压',
    aliases: ['直腿弹力带下压'],
    bodyPart: '髌骨稳定与踝泵'
  }];

  ['膝', '踝'].forEach((part) => {
    const hits = api.searchPlanActionChoices.call(ctx, part, 4);
    assert.equal(hits.length, 1, `搜索「${part}」应命中跨部位动作`);
    assert.equal(hits[0].name, '直腿弹力带下压');
  });
});

test('plan AI parser adapter injects runtime action matching and hides debug meta', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.health.rehabWeekly = [{
    weekStart: '2026-06-27',
    actions: [{ name: '侧卧髋外展', status: 'continued', spec: { sets: 3, reps: 12, work: 3 } }]
  }];

  const parsed = api.parsePlanAiPayload.call(ctx, JSON.stringify({
    date: '2026-06-27',
    type: 'rehab',
    items: [{
      name: '弹力带侧卧髋部外展',
      category: 'main',
      spec: { sets: 4, reps: 12, work: 3, repRest: 0, actionRest: 45, isAlt: true, mode: 'alt-reps' },
      aiReasoning: '处方动作强化臀中肌'
    }]
  }), ['rehab']);

  const item = parsed.plans[0].items[0];
  assert.equal(parsed.ok, true);
  assert.equal(parsed.meta, undefined);
  assert.equal(item.actionKey, 'side-lying-hip-abduction');
  assert.equal(item.policy.source, 'prescription');
});

test('plan preview collection treats edited action name as user override with new identity', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const input = (value, attrs = {}) => ({
    value,
    checked: !!attrs.checked,
    hasAttribute(name) { return Boolean(attrs[name]); },
    querySelector() { return null; }
  });
  const itemAttrs = {
    'data-original-name': '基础臀桥',
    'data-original-category': 'main',
    'data-original-spec': 'sets:2|reps:12|work:3|repRest:0|actionRest:30|isAlt:false|mode:reps',
    'data-original-reason': 'AI 生成',
    'data-original-user-override': 'false',
    'data-preview-action-key': 'bridge-basic',
    'data-preview-canonical-name': '基础臀桥',
    'data-preview-progression-group': 'bridge-adduction',
    'data-preview-progression-level': '1',
    'data-preview-chain-id': 'plan-chain-bridge'
  };
  const itemEl = {
    getAttribute(name) { return itemAttrs[name] || ''; },
    querySelector(selector) {
      const map = {
        '[data-preview-name]': input('侧卧髋外展'),
        '[data-preview-category]': input('main'),
        '[data-preview-work]': input('3'),
        '[data-preview-reps]': input('10'),
        '[data-preview-is-alt]': input('', { checked: false }),
        '[data-preview-mode]': input('reps'),
        '[data-preview-sets]': input('2'),
        '[data-preview-rep-rest]': input('0'),
        '[data-preview-rest]': input('30'),
        '[data-preview-reason]': input('用户改成处方动作'),
        '[data-preview-user-confirm]': null
      };
      return map[selector] || null;
    },
    querySelectorAll(selector) {
      return selector === '[data-auto-filled]' ? [] : [];
    }
  };
  const planEl = {
    querySelector(selector) {
      if (selector === '[data-preview-date]') return input('2026-05-25');
      if (selector === '[data-preview-notes]') return input('');
      if (selector === '.plan-ai-preview-type') return { textContent: '康复计划' };
      return null;
    },
    querySelectorAll(selector) {
      return selector === '.plan-ai-preview-item' ? [itemEl] : [];
    }
  };
  api.__testDocument.querySelectorAll = (selector) => selector === '.plan-ai-preview-plan' ? [planEl] : [];

  const plans = api.collectPlanAiPreviewPlans.call(ctx);
  const item = plans[0].items[0];

  assert.equal(item.name, '侧卧髋外展');
  assert.equal(item.userOverride, true);
  assert.equal(item.actionKey, 'side-lying-hip-abduction');
  assert.equal(item.canonicalName, '侧卧髋外展');
  assert.notEqual(item.actionKey, 'bridge-basic');
});

test('plan AI parser keeps only enum body parts returned by the model', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-05-25',
    type: 'rehab',
    items: [
      { name: '侧卧髋外展', category: 'main', bodyParts: ['髋', '腰背'], spec: { sets: 2, reps: 10, work: 3 } },
      { name: '靠墙静蹲', category: 'main', bodyParts: ['膝', '全身', 'core', 42], spec: { sets: 2, work: 30 } },
      { name: '踝泵', category: 'main', bodyParts: ['编造的部位'], spec: { sets: 2, reps: 15, work: 1 } },
      { name: '猫牛式', category: 'warmup', bodyParts: '腰背', spec: { sets: 1, reps: 8, work: 2 } },
      { name: '呼吸练习', category: 'cooldown', spec: { sets: 1, work: 40 } }
    ]
  }), ['rehab']);

  assert.equal(parsed.ok, true);
  const bodyParts = parsed.plans[0].items.map((item) => [...item.bodyParts]);
  assert.deepEqual(bodyParts[0], ['髋', '腰背'], '合法枚举原样保留');
  assert.deepEqual(bodyParts[1], ['膝'], '非法值被丢弃，合法值留下');
  assert.deepEqual(bodyParts[2], [], '全是非法值时退化为空数组');
  assert.deepEqual(bodyParts[3], [], '非数组不做自由文本推断，直接空数组');
  assert.deepEqual(bodyParts[4], [], '缺失字段为空数组');
});

test('plan AI parser normalizes body part order and duplicates for stable rewrites', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const raw = JSON.stringify({
    date: '2026-05-25',
    type: 'rehab',
    items: [{ name: '侧卧髋外展', category: 'main', bodyParts: ['腰背', '膝', '髋', '膝'], spec: { sets: 2, reps: 10, work: 3 } }]
  });
  const first = parsePlanAiPayloadPure(api, ctx, raw, ['rehab']);
  const second = parsePlanAiPayloadPure(api, ctx, raw, ['rehab']);

  // 枚举顺序固定、重复项折叠：同一份 JSON 反复解析出的部位集合完全一致，回写才幂等。
  assert.deepEqual([...first.plans[0].items[0].bodyParts], ['膝', '髋', '腰背']);
  assert.deepEqual([...second.plans[0].items[0].bodyParts], [...first.plans[0].items[0].bodyParts]);
});

test('plan AI prompt contract asks for multi-select body parts from the taxonomy enum', () => {
  const api = loadPlanAi();
  const prompt = api.buildPlanAiContext.call(createContext(api), 'today', '安排康复训练', ['rehab']);

  assert.match(prompt, /"bodyParts":\[\]/);
  assert.match(prompt, /bodyParts 是该动作主要涉及的身体部位，多选数组/);
  assert.match(prompt, new RegExp(`只能从这 ${actionTaxonomy.BODY_PARTS.length} 个固定值里取：${actionTaxonomy.BODY_PARTS.join('/')}`));
  assert.match(prompt, /认不准就给空数组/);
});

test('plan AI writes classified body parts back to the catalog right after parsing', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  let saves = 0;
  ctx.save = () => { saves += 1; };
  ctx.db.health.prescriptionActions = [
    { id: 'pa-abduction', displayName: '侧卧髋外展', aliases: ['侧卧髋外展'], bodyParts: [], bodyPartsSource: '' },
    { id: 'pa-user', displayName: '靠墙静蹲', aliases: ['靠墙静蹲'], bodyParts: ['膝'], bodyPartsSource: 'user' }
  ];

  const plans = [{
    date: '2026-05-25',
    type: 'rehab',
    items: [
      { name: '侧卧髋外展', prescriptionActionId: 'pa-abduction', bodyParts: ['髋'] },
      { name: '靠墙静蹲', prescriptionActionId: 'pa-user', bodyParts: ['踝'] },
      { name: '呼吸练习', bodyParts: [] }
    ]
  }];

  // action-identity 是宿主 realm 的 ESM，它读的是宿主 window；不注入就静默走 taxonomy 缺失的退化路径。
  const host = /** @type {any} */ (globalThis);
  host.window = { actionTaxonomy };
  try {
    assert.equal(api.applyPlanAiBodyParts.call(ctx, plans), 1);
    assert.deepEqual([...ctx.db.health.prescriptionActions[0].bodyParts], ['髋']);
    assert.equal(ctx.db.health.prescriptionActions[0].bodyPartsSource, 'ai');
    assert.deepEqual([...ctx.db.health.prescriptionActions[1].bodyParts], ['膝'], 'user 来源不被 AI 覆盖');
    assert.equal(saves, 1, '写入即落库，不等 confirmPlanAiPlans');

    // 幂等：同一份计划再走一遍不写不存。
    assert.equal(api.applyPlanAiBodyParts.call(ctx, plans), 0);
    assert.equal(saves, 1);
  } finally {
    delete host.window;
  }
});

function catalogPayload(extra = {}) {
  return {
    date: '2026-05-25',
    type: 'rehab',
    items: [{ name: '侧卧髋外展', category: 'main', bodyParts: ['髋'], spec: { sets: 2, reps: 10, work: 3 } }],
    ...extra
  };
}

test('plan AI parser reads the top-level bodyPartCatalog and filters it by the enum', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify(catalogPayload({
    bodyPartCatalog: [
      { name: '髋外展抗阻', bodyParts: ['髋', '腰背'] },
      { name: '提踵', bodyParts: ['踝', '编造的部位', 42] },
      { name: '深呼吸', bodyParts: ['全身'] },
      { name: '', bodyParts: ['膝'] },
      { name: '字符串部位', bodyParts: '膝' },
      '裸字符串'
    ]
  })), ['rehab']);

  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.bodyPartCatalog.map((entry) => [entry.name, [...entry.bodyParts]]), [
    ['髋外展抗阻', ['髋', '腰背']],
    ['提踵', ['踝']]
  ], '非法部位丢弃；过滤后为空、无名字、非数组的条目整条丢弃');

  // week 模式（bodyPartCatalog 与 plans 平级）同样能取到。
  const weekly = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    plans: [catalogPayload()],
    bodyPartCatalog: [{ name: '髋外展抗阻', bodyParts: ['髋'] }]
  }), ['rehab']);
  assert.deepEqual(weekly.bodyPartCatalog.map((entry) => entry.name), ['髋外展抗阻']);

  // 缺失或非数组时是空数组，不是 undefined。
  assert.deepEqual([...parsePlanAiPayloadPure(api, ctx, JSON.stringify(catalogPayload()), ['rehab']).bodyPartCatalog], []);
  assert.deepEqual([...parsePlanAiPayloadPure(api, ctx, JSON.stringify(catalogPayload({ bodyPartCatalog: '髋' })), ['rehab']).bodyPartCatalog], []);
});

test('plan AI parser treats bodyPartCatalog as data, never as a plan or an item container', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  // 回归：顶层字段名必须同时避开 …items$ 与 …parts$ 两条容器启发式。踩中的话
  // 目录里的动作/部位会被当成计划或动作收进来，动作名被顶替（上一轮的原始 bug）。
  const catalog = [
    { name: '髋外展抗阻', bodyParts: ['髋'] },
    { name: '提踵', bodyParts: ['踝'] }
  ];
  const shapes = [
    [catalogPayload(), catalogPayload({ bodyPartCatalog: catalog })],
    [{ plans: [catalogPayload()] }, { plans: [catalogPayload()], bodyPartCatalog: catalog }]
  ];

  shapes.forEach(([withoutCatalog, withCatalog]) => {
    const bare = parsePlanAiPayloadPure(api, ctx, JSON.stringify(withoutCatalog), ['rehab']);
    const withIt = parsePlanAiPayloadPure(api, ctx, JSON.stringify(withCatalog), ['rehab']);
    assert.deepEqual(
      JSON.parse(JSON.stringify(withIt.plans)),
      JSON.parse(JSON.stringify(bare.plans)),
      'plans/items 解析结果必须与不带 bodyPartCatalog 时完全一致'
    );
    assert.equal(withIt.plans.length, 1);
    assert.deepEqual(withIt.plans[0].items.map((item) => item.name), ['侧卧髋外展']);
  });

  assert.equal(validatePlanAiPayloadPure(api, ctx, JSON.stringify(catalogPayload({ bodyPartCatalog: catalog })), ['rehab']).ok, true);
});

test('plan AI prompt asks the model to classify catalog actions that still lack body parts', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.health.prescriptionActions = [
    { id: 'pa-blocked', displayName: '深蹲跳', aliases: ['深蹲跳'], bodyParts: [], updatedAt: 10 },
    { id: 'pa-known', displayName: '靠墙静蹲', aliases: ['靠墙静蹲'], bodyParts: ['膝'], bodyPartsSource: 'user', updatedAt: 20 }
  ];
  const prompt = api.buildPlanAiContext.call(ctx, 'today', '安排康复训练', ['rehab']);

  const pendingLine = prompt.split('\n').find((line) => line.startsWith('待分类部位的处方动作:')) || '';
  assert.equal(pendingLine, '待分类部位的处方动作: [{"id":"pa-blocked","displayName":"深蹲跳"}]');
  assert.equal(pendingLine.includes('靠墙静蹲'), false, '已分类动作不进这批');
  assert.match(prompt, /也要在 JSON 顶层 bodyPartCatalog 里各给一条/);
  assert.match(prompt, /顶层再加一个与 items 平级的字段 "bodyPartCatalog":\[\{"name":"\.\.\.","bodyParts":\[\]\}\]/);
  // 部位枚举仍然只有一份动态拼接的定义，目录条目沿用同一条规则。
  assert.match(prompt, new RegExp(`只能从这 ${actionTaxonomy.BODY_PARTS.length} 个固定值里取：${actionTaxonomy.BODY_PARTS.join('/')}`));

  const weekPrompt = api.buildPlanAiContext.call(ctx, 'week', '安排一周', ['rehab']);
  assert.match(weekPrompt, /\{"plans":\[.+\],"bodyPartCatalog":\[\{"name":"\.\.\.","bodyParts":\[\]\}\]\}/);

  // 目录里没有待分类动作时，这一行和这条规则都不该出现，别白花提示词。
  ctx.db.health.prescriptionActions = [];
  const lean = api.buildPlanAiContext.call(ctx, 'today', '安排康复训练', ['rehab']);
  assert.equal(lean.includes('待分类部位的处方动作'), false);
  assert.equal(lean.includes('bodyPartCatalog'), false);
});

test('plan AI writes catalog-only classifications back by name without double writing', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  let saves = 0;
  ctx.save = () => { saves += 1; };
  ctx.db.health.prescriptionActions = [
    { id: 'pa-abduction', displayName: '侧卧髋外展', aliases: ['侧卧髋外展'], bodyParts: [], bodyPartsSource: '' },
    { id: 'pa-blocked', displayName: '深蹲跳', aliases: ['深蹲跳', '负重深蹲跳'], bodyParts: [], bodyPartsSource: '' },
    { id: 'pa-user', displayName: '靠墙静蹲', aliases: ['靠墙静蹲'], bodyParts: ['膝'], bodyPartsSource: 'user' }
  ];
  const plans = [{
    date: '2026-05-25',
    type: 'rehab',
    items: [{ name: '侧卧髋外展', prescriptionActionId: 'pa-abduction', bodyParts: ['髋'] }]
  }];
  const catalogEntries = [
    { name: '负重深蹲跳', bodyParts: ['膝', '髋'] },
    { name: '靠墙静蹲', bodyParts: ['踝'] },
    { name: '侧卧-髋外展', bodyParts: ['腰背'] },
    { name: '完全不存在的动作', bodyParts: ['髋'] }
  ];

  // action-identity 是宿主 realm 的 ESM，它读的是宿主 window；不注入就静默走 taxonomy 缺失的退化路径。
  const host = /** @type {any} */ (globalThis);
  host.window = { actionTaxonomy };
  try {
    assert.equal(api.applyPlanAiBodyParts.call(ctx, plans, catalogEntries), 2, 'items 1 条 + 目录条目 1 条');
    const [abduction, blocked, user] = ctx.db.health.prescriptionActions;
    assert.deepEqual([...abduction.bodyParts], ['髋'], 'items 优先：同名目录条目不覆盖它');
    assert.equal(abduction.bodyPartsSource, 'ai');
    assert.deepEqual([...blocked.bodyParts], ['膝', '髋'], '进不了计划的动作靠别名命中回写');
    assert.equal(blocked.bodyPartsSource, 'ai');
    assert.deepEqual([...user.bodyParts], ['膝'], 'user 来源不被目录条目覆盖');
    assert.equal(saves, 1);

    assert.equal(api.applyPlanAiBodyParts.call(ctx, plans, catalogEntries), 0, '幂等');
    assert.equal(saves, 1);

    // 只有目录条目、没有计划内动作时照样写。
    const catalogOnly = createContext(api);
    catalogOnly.save = () => {};
    catalogOnly.db.health.prescriptionActions = [{ id: 'pa-blocked', displayName: '深蹲跳', aliases: ['深蹲跳'], bodyParts: [] }];
    assert.equal(api.applyPlanAiBodyParts.call(catalogOnly, [], [{ name: '深蹲跳', bodyParts: ['膝'] }]), 1);
    // 老调用方式（不传第二个参数）不受影响。
    assert.equal(api.applyPlanAiBodyParts.call(catalogOnly, []), 0);
  } finally {
    delete host.window;
  }
});

test('plan AI body part writeback never breaks the preview when the catalog throws', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const reports = [];
  api.__testWindow.errorBus = { report: (scope, error) => reports.push([scope, String(error?.message || error)]) };
  api.__testWindow.actionIdentity = {
    applyAiBodyParts() { throw new Error('catalog exploded'); }
  };
  try {
    assert.equal(api.applyPlanAiBodyParts.call(ctx, [{ items: [{ name: '侧卧髋外展', bodyParts: ['髋'] }] }]), 0);
    assert.deepEqual(reports, [['plan.aiBodyParts', 'catalog exploded']]);
  } finally {
    api.__testWindow.actionIdentity = actionIdentity;
    delete api.__testWindow.errorBus;
  }
});

test('plan AI parser fills usable spec defaults and preserves alternation', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-05-25',
    type: 'bulk',
    items: [
      { name: '保加利亚分腿蹲', category: 'main', spec: { sets: 4, reps: 12, work: 3, isAlt: '双侧交替' } },
      { name: '平板支撑', category: 'cooldown', spec: { sets: 3, work: 40, actionRest: 75 } }
    ]
  }), ['bulk']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items[0].category, 'main');
  assert.equal(parsed.plans[0].items[1].category, 'cooldown');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items[0].spec)), {
    sets: 4,
    reps: 12,
    work: 3,
    repRest: 15,
    actionRest: 45,
    isAlt: true,
    mode: 'alt-reps'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items[1].spec)), {
    sets: 2,
    reps: 1,
    work: 40,
    repRest: 0,
    actionRest: 30,
    isAlt: false,
    mode: 'hold'
  });
});

test('plan AI parser accepts grouped warmup main and stretching structures', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-05-25',
    type: 'rehab',
    title: '左髋康复',
    overview: '根据您的要求，若任何动作导致疼痛达到4/10，请立即降级或停止。',
    warmup: [
      { name: '踝泵', sets: 1, reps: 15, work: 1 }
    ],
    mainExercises: [
      { exercise: '侧卧髋外展', sets: 2, reps: 10, work: 3, reason: '臀中肌轻量激活' },
      { action: { name: '基础臀桥' }, prescription: { sets: 2, reps: 12, work: 3, actionRest: 20 } }
    ],
    stretching: [
      { title: '臀中肌拉伸', duration: 45 }
    ]
  }), ['rehab']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items.length, 4);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.category))), ['warmup', 'main', 'main', 'cooldown']);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.name))), ['踝泵', '侧卧髋外展', '基础臀桥', '臀中肌拉伸']);
  assert.match(parsed.plans[0].notes, /疼痛达到4\/10/);
  assert.equal(validatePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-05-25',
    type: 'rehab',
    warmup: [{ name: '踝泵', sets: 1, reps: 15, work: 1 }],
    mainExercises: [{ exercise: '侧卧髋外展', sets: 2, reps: 10, work: 3 }],
    stretching: [{ title: '臀中肌拉伸', duration: 45 }]
  }), ['rehab']).ok, true);
});

test('plan AI parser descends into object phase containers', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    plan: {
      date: '2026-05-25',
      type: 'rehab',
      warmup: {
        items: [{ name: '站姿髋环绕', sets: 1, reps: 10, work: 2 }]
      },
      main: {
        exercises: [
          { name: '侧卧髋外展', sets: 2, reps: 10, work: 3 },
          { name: '基础臀桥', prescription: { sets: 2, reps: 12, work: 3 } }
        ]
      },
      cooldown: {
        stretches: [{ name: '臀中肌拉伸', duration: 40 }]
      }
    }
  }), ['rehab']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items.length, 4);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.category))), ['warmup', 'main', 'main', 'cooldown']);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.name))), ['站姿髋环绕', '侧卧髋外展', '基础臀桥', '臀中肌拉伸']);
});

test('plan AI parser accepts suffixed plan and action container names', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    dayPlan: {
      date: '2026-05-25',
      type: 'rehab',
      exercisePlan: {
        warmupExercises: [{ name: '猫牛式', sets: 1, reps: 8, work: 2 }],
        trainingActions: [
          { name: '弹力带侧向行走', prescription: { sets: 2, reps: 10, work: 3 } }
        ],
        stretchList: [{ name: '髋屈肌拉伸', duration: 40 }]
      }
    }
  }), ['rehab']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.category))), ['warmup', 'main', 'cooldown']);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.name))), ['猫牛式', '弹力带侧向行走', '髋屈肌拉伸']);
});

test('plan AI parser keeps exercise items that include instruction steps', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const raw = JSON.stringify({
    date: '2026-06-23',
    type: 'rehab',
    title: '康复计划',
    items: [
      {
        name: '站姿髋环绕',
        category: 'warmup',
        sets: 1,
        reps: 8,
        work: 2,
        steps: ['扶墙站稳', '小幅度画圈']
      },
      {
        name: '侧卧髋外展',
        category: 'main',
        prescription: { sets: 2, reps: 10, work: 3 },
        steps: ['侧卧垫软垫', '脚尖微向前']
      },
      {
        name: '臀中肌拉伸',
        category: 'cooldown',
        duration: 40,
        steps: ['仰卧抱膝', '疼痛超过阈值停止']
      }
    ]
  });
  const parsed = parsePlanAiPayloadPure(api, ctx, raw, ['rehab']);
  const validated = validatePlanAiPayloadPure(api, ctx, raw, ['rehab']);

  assert.equal(validated.ok, true);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items.length, 3);
  assert.equal(parsed.plans[0].title, '康复计划');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.name))), ['站姿髋环绕', '侧卧髋外展', '臀中肌拉伸']);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.category))), ['warmup', 'main', 'cooldown']);
});

test('plan AI parser prefers direct action arrays over whole-plan fallback item', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-06-23',
    type: 'rehab',
    name: '康复计划',
    items: [
      { name: '刷子轻抚阔筋膜张肌感觉激活', category: 'warmup', sets: 1, reps: 10, work: 2 },
      { name: '泡沫轴放松臀中肌与大腿前外侧', category: 'warmup', duration: 40 },
      { name: '弹力带侧卧髋部外展', category: 'main', prescription: { sets: 2, reps: 10, work: 3 } },
      { name: '靠墙夹砖闭眼平衡', category: 'main', duration: 30 },
      { name: '夹砖臀桥', category: 'main', sets: 2, reps: 12, work: 3 },
      { name: '动态哥本哈根侧桥', category: 'main', duration: 20 },
      { name: '泡沫轴放松大腿内侧', category: 'cooldown', duration: 40 },
      { name: '髂胫束/阔筋膜张肌拉伸', category: 'cooldown', duration: 40 }
    ]
  }), ['rehab']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items.length, 8);
  assert.notEqual(parsed.plans[0].items[0].name, '康复计划');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.category))), ['warmup', 'warmup', 'main', 'main', 'main', 'main', 'cooldown', 'cooldown']);
});

test('plan AI parser keeps explicit item categories when direct items array is chosen', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-06-24',
    type: 'rehab',
    name: '康复计划',
    items: [
      { name: '刷子轻抚阔筋膜张肌感觉激活', category: 'warmup', sets: 1, reps: 10, work: 2 },
      { name: '泡沫轴放松臀中肌与大腿前外侧', category: 'warmup', duration: 40 },
      { name: '侧卧夹毛巾抬腿', category: 'main', sets: 2, reps: 10, work: 3 },
      { name: '靠墙深蹲', category: 'main', duration: 30 },
      { name: '靠墙夹砖闭眼平衡', category: 'main', duration: 30 },
      { name: '单腿站立外展', category: 'main', sets: 2, reps: 10, work: 3 },
      { name: '夹砖内收骨盆臀桥', category: 'main', sets: 2, reps: 12, work: 3 },
      { name: '四肢抬起压毛巾', category: 'main', sets: 2, reps: 10, work: 3 },
      { name: '髂胫束/阔筋膜张肌拉伸', category: 'cooldown', duration: 40 },
      { name: '臀肌拉伸', category: 'cooldown', duration: 40 }
    ]
  }), ['rehab']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items.length, 10);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.category))), ['warmup', 'warmup', 'main', 'main', 'main', 'main', 'main', 'main', 'cooldown', 'cooldown']);
});

test('plan AI parser extracts fenced JSON with phase sections', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const raw = `好的，以下是计划：
\`\`\`json
{
  "plan": {
    "date": "2026-05-25",
    "type": "rehab",
    "sections": [
      { "phase": "热身", "items": [{ "name": "站姿髋屈伸", "spec": { "sets": 1, "reps": 12, "work": 2 } }] },
      { "phase": "主训练", "exercises": [{ "name": "弹力带侧步", "sets": 2, "reps": 10, "work": 3 }] },
      { "phase": "拉伸", "actions": [{ "name": "髂胫束放松", "duration": 40 }] }
    ]
  }
}
\`\`\`
请按疼痛阈值执行。`;
  const parsed = parsePlanAiPayloadPure(api, ctx, raw, ['rehab']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.category))), ['warmup', 'main', 'cooldown']);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.name))), ['站姿髋屈伸', '弹力带侧步', '髂胫束放松']);
});

test('plan AI parser recovers complete items from truncated JSON', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const raw = '{"date":"2026-06-27","type":"rehab","title":"康复计划","notes":"根据用户要求增加髋部锻炼。","items":[{"name":"轻柔髋关节活动","category":"warmup","spec":{"sets":2,"reps":0,"work":30,"repRest":0,"actionRest":20,"isAlt":false,"mode":"hold"},"aiReasoning":"热身活动","requiresUserConfirm":false},{"name":"弹力带侧卧髋部外展","category":"main","spec":{"sets":4,"reps":12,"work":3,"repRest":0,"actionRest":45,"isAlt":true,"mode":"alt-reps"},"aiReasoning":"处方动作强化臀中肌","requiresUserConfirm":false},{"name":"新增内收肌训练","cate';

  const parsed = parsePlanAiPayloadPure(api, ctx, raw, ['rehab']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].date, '2026-06-27');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items.map((item) => item.name))), ['轻柔髋关节活动', '弹力带侧卧髋部外展']);
});

test('plan AI parser links AI prescription wording to existing prescription action', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.health.rehabWeekly = [{
    weekStart: '2026-06-27',
    actions: [{ name: '侧卧髋外展', status: 'continued', spec: { sets: 3, reps: 12, work: 3 } }]
  }];

  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-06-27',
    type: 'rehab',
    items: [{
      name: '弹力带侧卧髋部外展',
      category: 'main',
      spec: { sets: 4, reps: 12, work: 3, repRest: 0, actionRest: 45, isAlt: true, mode: 'alt-reps' },
      aiReasoning: '处方动作强化臀中肌'
    }]
  }), ['rehab']);

  const item = parsed.plans[0].items[0];
  assert.equal(parsed.ok, true);
  assert.equal(item.actionKey, 'side-lying-hip-abduction');
  assert.equal(item.canonicalName, '侧卧髋外展');
  assert.ok(item.prescriptionActionId);
  assert.equal(item.policy.source, 'prescription');
});

test('plan AI parser trusts returned prescription action ids', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.health.prescriptionActions = [{
    id: 'pa-hip-abduction',
    displayName: '侧卧髋外展',
    aliases: ['侧卧髋外展'],
    defaultSpec: { sets: 3, reps: 12, work: 3 }
  }];

  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-06-27',
    type: 'rehab',
    items: [{
      name: '髋部外展训练',
      prescriptionActionId: 'pa-hip-abduction',
      category: 'main',
      spec: { sets: 3, reps: 12, work: 3, repRest: 0, actionRest: 45, isAlt: true, mode: 'alt-reps' }
    }]
  }), ['rehab']);

  const item = parsed.plans[0].items[0];
  assert.equal(parsed.ok, true);
  assert.equal(item.prescriptionActionId, 'pa-hip-abduction');
  assert.equal(item.canonicalName, '侧卧髋外展');
  assert.equal(item.policy.source, 'prescription');
});

test('plan AI parser supplies hold duration and caps very long rests', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-05-25',
    type: 'rehab',
    items: [
      { name: '平板支撑', category: 'main', spec: { sets: 3, actionRest: 999 } }
    ]
  }), ['rehab']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items[0].spec.reps, 1);
  assert.equal(parsed.plans[0].items[0].spec.work, 30);
  assert.equal(parsed.plans[0].items[0].spec.actionRest, 45);
});

test('plan AI parser supplies fallback work seconds for rep actions missing work', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-05-25',
    type: 'bulk',
    items: [{ name: '俯卧撑', category: 'main', spec: { sets: 3, reps: 10, repRest: 0, actionRest: 60 } }]
  }), ['bulk']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items[0].spec.reps, 10);
  assert.equal(parsed.plans[0].items[0].spec.work, 3);
  assert.ok(Array.isArray(parsed.warnings));
  assert.match(parsed.warnings.join('\n'), /work/);
});

test('plan AI parser warns when AI omits rest fields entirely', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-05-25',
    type: 'bulk',
    items: [{ name: '哑铃肩推', category: 'main', spec: { sets: 3, reps: 10, work: 3 } }]
  }), ['bulk']);

  assert.equal(parsed.ok, true);
  assert.match(parsed.warnings.join('\n'), /repRest/);
  assert.match(parsed.warnings.join('\n'), /actionRest/);
});

test('plan AI parser allows short rests for low-level rehab actions', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-05-25',
    type: 'rehab',
    items: [
      { name: '踝泵', category: 'main', currentLevel: 1, spec: { sets: 2, reps: 15, work: 1, actionRest: 10 } },
      { name: '股四头肌等长收缩', category: 'main', currentLevel: 1, spec: { sets: 2, reps: 10, work: 5 } }
    ]
  }), ['rehab']);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.plans[0].items[0].spec.actionRest, 10);
  assert.equal(parsed.plans[0].items[1].spec.actionRest, 20);
});

test('plan AI context includes today completed workouts and manual exercises', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.history = [{
    id: 'h1',
    dayKey: '2026-05-25',
    duration: 1800,
    actions: [
      { name: '深蹲', sets: 4, reps: 8, work: 0 },
      { name: '卧推', sets: 3, reps: 10, work: 0 }
    ],
    actualSets: [
      { action: '深蹲', weightKg: 60, reps: 8 },
      { action: '深蹲', weightKg: 60, reps: 7 }
    ],
    cardio: { calories: 120 }
  }];
  ctx.db.health.exerciseLogs = [{
    id: 'e1',
    date: '2026-05-25',
    type: 'strength',
    customName: '哑铃划船',
    weightKg: 20,
    sets: 3,
    repsPerSet: 12,
    minutes: 15,
    calories: 80,
    note: '背部已疲劳'
  }];

  const prompt = api.buildPlanAiContext.call(ctx, 'today', '安排后续训练', ['bulk']);

  assert.match(prompt, /今日已完成运动摘要/);
  assert.match(prompt, /深蹲/);
  assert.match(prompt, /60kg×8/);
  assert.match(prompt, /卧推/);
  assert.match(prompt, /哑铃划船/);
  assert.match(prompt, /背部已疲劳/);
});

test('plan AI context tells the model to keep warmup and cooldown below main training load', () => {
  const api = loadPlanAi();
  const prompt = api.buildPlanAiContext.call(createContext(api), 'today', '安排高强度主训练', ['bulk']);

  assert.match(prompt, /阶段难度必须分层/);
  assert.match(prompt, /warmup 只用于准备身体/);
  assert.match(prompt, /cooldown 只用于拉伸\/呼吸\/恢复/);
  assert.match(prompt, /main 才承载主要训练负荷/);
  assert.match(prompt, /不得作为进阶加量对象/);
});

test('plan AI context treats user note reps and duration as spec instructions', () => {
  const api = loadPlanAi();
  const prompt = api.buildPlanAiContext.call(createContext(api), 'today', '侧卧髋外展改成每组15次，靠墙静蹲保持30秒', ['rehab']);

  assert.match(prompt, /用户补充中的次数\/组数\/时长\/休息=硬约束/);
  assert.match(prompt, /写入 spec\.sets\/reps\/work\/repRest\/actionRest/);
  assert.match(prompt, /侧卧髋外展改成每组15次/);
});

test('plan AI parser caps warmup and cooldown intensity even when model copies main training load', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const parsed = parsePlanAiPayloadPure(api, ctx, JSON.stringify({
    date: '2026-05-25',
    type: 'bulk',
    items: [
      { name: '动态热身深蹲', category: 'warmup', chainId: 'squat-chain', currentLevel: 4, spec: { sets: 5, reps: 20, work: 5, repRest: 15, actionRest: 75, isAlt: false, mode: 'reps' } },
      { name: '腿后侧拉伸', category: 'cooldown', chainId: 'stretch-chain', currentLevel: 3, spec: { sets: 4, reps: 12, work: 60, repRest: 10, actionRest: 90, isAlt: false, mode: 'hold' } },
      { name: '杠铃深蹲', category: 'main', chainId: 'squat-chain', currentLevel: 4, spec: { sets: 5, reps: 5, work: 4, repRest: 15, actionRest: 75, isAlt: false, mode: 'reps' } }
    ]
  }), ['bulk']);

  assert.equal(parsed.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items[0].spec)), {
    sets: 2,
    reps: 12,
    work: 5,
    repRest: 5,
    actionRest: 30,
    isAlt: false,
    mode: 'reps'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.plans[0].items[1].spec)), {
    sets: 2,
    reps: 8,
    work: 45,
    repRest: 0,
    actionRest: 30,
    isAlt: false,
    mode: 'hold'
  });
  assert.equal(parsed.plans[0].items[0].chainId, '');
  assert.equal(parsed.plans[0].items[0].currentLevel, null);
  assert.equal(parsed.plans[0].items[1].chainId, '');
  assert.equal(parsed.plans[0].items[1].currentLevel, null);
  assert.equal(parsed.plans[0].items[2].chainId, 'squat-chain');
  assert.equal(parsed.plans[0].items[2].currentLevel, 4);
  assert.match(parsed.warnings.join('\n'), /phaseCap\.sets/);
  assert.match(parsed.warnings.join('\n'), /phaseCap\.actionRest/);
});

test('plan AI context includes six recent rehab prescriptions', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const weekStarts = ['2026-05-25', '2026-05-18', '2026-05-11', '2026-05-04', '2026-04-27', '2026-04-20', '2026-04-13'];
  ctx.db.health.rehabWeekly = weekStarts.map((weekStart, index) => ({
    id: `rw-${index}`,
    weekStart,
    actions: [{ name: `康复动作${index + 1}`, status: 'continued' }]
  }));

  const prompt = api.buildPlanAiContext.call(ctx, 'today', '安排康复训练', ['rehab']);

  assert.match(prompt, /近6个版本康复中心处方/);
  assert.match(prompt, /prescriptionActionId/);
  assert.match(prompt, /必须原样回填 prescriptionActionId/);
  // 6 个版本窗口只约束这一行；处方目录的“待分类部位”一行是刻意的全量覆盖，不受窗口限制。
  const weeklyLine = prompt.split('\n').find((line) => line.startsWith('近6个版本康复中心处方:')) || '';
  assert.match(weeklyLine, /康复动作1/);
  assert.match(weeklyLine, /康复动作6/);
  assert.doesNotMatch(weeklyLine, /康复动作7/);
  assert.match(prompt, /历史处方仅作背景，不覆盖当前状态/);
});

test('plan AI week context names every target date for the next seven days', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.logicalDateKey = () => '2026-07-05';
  ctx.dateFromKey = (value) => new Date(`${value}T00:00:00`);
  ctx.dateKey = (date) => [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');

  const prompt = api.buildPlanAiContext.call(ctx, 'week', '安排未来一周', ['rehab']);

  assert.match(prompt, /目标日期列表/);
  assert.match(prompt, /\["2026-07-05","2026-07-06","2026-07-07","2026-07-08","2026-07-09","2026-07-10","2026-07-11"\]/);
  assert.match(prompt, /共 7 个 plan/);
});

test('today plan prompt gives the same exact target date and output wrapper as its slot coverage contract', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.logicalDateKey = () => '2026-07-05';
  const multi = api.buildPlanAiContext.call(ctx, 'today', '合成补充', ['rehab', 'custom'], { targetDates: ['2026-07-06'] });
  assert.match(multi, /输出严格 JSON：\{"plans":\[/);
  assert.match(multi, /目标日期列表:\["2026-07-06"\];每日期每类型1 plan，共 2 个 plan/);
  assert.doesNotMatch(multi, /请输出严格 JSON，结构为：\{"date"/);
  const single = api.buildPlanAiContext.call(ctx, 'today', '', ['rehab']);
  assert.match(single, /目标日期列表:\["2026-07-05"\];共 1 个 plan/);
});

test('plan AI weekly validation rejects JSON missing target dates', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const raw = JSON.stringify({
    plans: [{
      date: '2026-07-05',
      type: 'rehab',
      title: '康复计划',
      items: [{ name: '桥式', category: 'main', spec: { sets: 2, reps: 10, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
    }]
  });

  const validation = api.validatePlanAiPayload.call(ctx, raw, ['rehab'], ['2026-07-05', '2026-07-06', '2026-07-07', '2026-07-08', '2026-07-09', '2026-07-10', '2026-07-11']);

  assert.equal(validation.ok, false);
  assert.match(validation.errors.join('\n'), /缺:/);
  assert.match(validation.errors.join('\n'), /2026-07-06/);
});

test('plan AI weekly validation requires parsed plans for target dates', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const raw = JSON.stringify({
    plans: [{
      date: '2026-07-05',
      type: 'rehab',
      title: '康复计划',
      notes: '明天 2026-07-06 休息观察',
      items: [{ name: '桥式', category: 'main', spec: { sets: 2, reps: 10, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
    }]
  });

  const validation = api.validatePlanAiPayload.call(ctx, raw, ['rehab'], ['2026-07-05', '2026-07-06']);

  assert.equal(validation.ok, false);
  assert.match(validation.errors.join('\n'), /缺:2026-07-06/);
});

test('plan AI generation rejects a wrong day, duplicate slot or missing selected type', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const make = (date, type) => ({ date, type, items: [{
    name: '合成训练动作', category: 'main', spec: { sets: 1, reps: 3, work: 2, repRest: 0, actionRest: 0, mode: 'reps' }
  }] });
  const day = '2026-05-25';
  const validate = (plans) => api.validatePlanAiPayload.call(ctx, JSON.stringify({ plans }), ['rehab', 'custom'], [day]);
  const invalid = validate([make(day, 'rehab'), make(day, 'rehab'), make('2026-05-24', 'custom')]);
  assert.equal(invalid.ok, false);
  assert.match(invalid.errors.join('\n'), /重复计划/);
  assert.match(invalid.errors.join('\n'), /超出要求的日期或类型/);
  assert.match(invalid.errors.join('\n'), /缺:2026-05-25\/custom/);
  assert.equal(validate([make(day, 'rehab'), make(day, 'custom')]).ok, true);
  const missingType = make(day, 'custom');
  delete missingType.type;
  assert.match(validate([make(day, 'rehab'), missingType]).errors.join('\n'), /缺少明确类型/);
  assert.match(validate([make(day, 'rehab'), make(day, 'unknown')]).errors.join('\n'), /未知类型/);
  const malformed = JSON.stringify(make(day, 'rehab')).slice(0, -2);
  const incomplete = api.validatePlanAiPayload.call(ctx, malformed, ['rehab'], [day]);
  assert.equal(incomplete.ok, false);
  assert.match(incomplete.errors.join('\n'), /不是有效 JSON/);
});

test('plan AI context binds unlinked weekly prescriptions into the prescription library', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.save = () => { ctx.saved = true; };
  ctx.db.health.rehabWeekly = [{
    weekStart: '2026-06-27',
    actions: [{ actionId: 'rx-hip-abduction', name: '侧卧髋外展', status: 'continued' }]
  }];

  const prompt = api.buildPlanAiContext.call(ctx, 'today', '安排康复训练', ['rehab']);
  const action = ctx.db.health.rehabWeekly[0].actions[0];

  assert.ok(action.prescriptionActionId);
  assert.ok(ctx.db.health.prescriptionActions.find((item) => item.id === action.prescriptionActionId));
  assert.equal(ctx.saved, true);
  assert.match(prompt, new RegExp(action.prescriptionActionId));
});

test('plan AI context includes current target plan and body part constraints', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.dailyPlans = [{
    id: 'today-rehab',
    date: '2026-05-25',
    type: 'rehab',
    title: '今日康复',
    notes: '原计划备注',
    items: [
      { id: 'done-knee', name: '靠墙蹲', category: 'main', status: 'done', spec: { sets: 2, reps: 0, work: 30 }, feedback: { rpe: 3 }, userOverride: false },
      { id: 'todo-ankle', name: '踝泵', category: 'main', status: 'todo', spec: { sets: 2, reps: 15, work: 1 }, userOverride: true }
    ]
  }];
  ctx.db.health.profile = {
    conditions: [{ type: 'injury', label: '左膝半月板损伤', severity: 'moderate', avoid: ['深蹲大重量'] }]
  };
  ctx.db.health.rehabWeekly = [{
    weekStart: '2026-05-25',
    actions: [
      { name: '台阶下放', bodyPart: '膝', status: 'watch', painLevel: 4, needsReview: true },
      { name: '跪姿后踢腿', bodyPart: '髋', status: 'dropped' }
    ]
  }];

  const prompt = api.buildPlanAiContext.call(ctx, 'today', '优化现有计划', ['rehab']);

  assert.match(prompt, /目标当前计划完整摘要/);
  assert.match(prompt, /今日康复/);
  assert.match(prompt, /靠墙蹲/);
  assert.match(prompt, /userOverride":true/);
  assert.match(prompt, /诊断\/处方部位约束/);
  assert.match(prompt, /"bodyPart":"膝"/);
  assert.match(prompt, /台阶下放\(疼痛4\/10\)/);
  assert.match(prompt, /跪姿后踢腿/);
  assert.match(prompt, /安全\/健康禁忌\/疼痛阈值 > 当日有效处方 > 当前计划与实际训练记录/);
});

test('plan AI context can target an overridden date for auto adjustment', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.dailyPlans = [{
    id: 'today-rehab',
    date: '2026-05-25',
    type: 'rehab',
    title: '今日康复',
    items: [{ id: 'today-task', name: '今日靠墙蹲', category: 'main', status: 'done', spec: { sets: 2, reps: 10, work: 3 } }]
  }, {
    id: 'tomorrow-rehab',
    date: '2026-05-26',
    type: 'rehab',
    source: 'ai',
    title: '明日 AI 康复',
    items: [{ id: 'tomorrow-task', name: '明日侧卧髋外展', category: 'main', status: 'todo', spec: { sets: 2, reps: 12, work: 3 } }]
  }];

  const prompt = api.buildPlanAiContext.call(ctx, 'today', '根据反馈调整明天', ['rehab'], { targetDate: '2026-05-26' });

  assert.match(prompt, /目标当前计划完整摘要/);
  assert.match(prompt, /明日 AI 康复/);
  assert.match(prompt, /明日侧卧髋外展/);
});

test('plan AI context scopes rehab prescriptions to selected conditions', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.health.profile = {
    conditions: [
      { id: 'cond-knee', type: 'injury', label: '左膝半月板损伤', bodyPart: '膝', severity: 'moderate', avoid: ['深蹲大重量'] },
      { id: 'cond-shoulder', type: 'injury', label: '右肩撞击综合征', bodyPart: '肩', severity: 'mild', avoid: ['过顶推举'] }
    ]
  };
  ctx._planAiConditionIds = ['cond-knee'];
  ctx.db.health.rehabWeekly = [{
    weekStart: '2026-05-25',
    actions: [
      { name: '台阶下放', bodyPart: '膝', conditionId: 'cond-knee', conditionLabel: '左膝半月板损伤', status: 'continued' },
      { name: '肩外旋', bodyPart: '肩', conditionId: 'cond-shoulder', conditionLabel: '右肩撞击综合征', status: 'continued' }
    ]
  }];

  const prompt = api.buildPlanAiContext.call(ctx, 'today', '只练膝盖康复', ['rehab']);

  assert.match(prompt, /本次选中训练病症/);
  assert.match(prompt, /左膝半月板损伤/);
  assert.match(prompt, /未选中病症安全限制/);
  assert.match(prompt, /右肩撞击综合征/);
  assert.match(prompt, /选中病症相关处方强规则:[\s\S]*台阶下放/);
  assert.doesNotMatch(prompt, /选中病症相关处方强规则:[\s\S]*肩外旋[\s\S]*其他病症处方安全限制/);
  assert.match(prompt, /其他病症处方安全限制:[\s\S]*肩外旋/);
  assert.match(prompt, /即使某个目标没有对应康复中心处方，也要根据诊断、检查结果/);
});

test('plan AI condition chips default to injury and surgery conditions', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.health.profile = {
    conditions: [
      { id: 'cond-knee', type: 'injury', label: '左膝损伤', bodyPart: '膝' },
      { id: 'cond-bp', type: 'chronic', label: '高血压', bodyPart: '全身' },
      { id: 'cond-acl', type: 'surgery', label: '前交叉韧带术后', bodyPart: '膝' }
    ]
  };

  const html = api.renderPlanAiConditionChips.call(ctx);

  assert.match(html, /左膝损伤/);
  assert.match(html, /高血压/);
  assert.match(html, /前交叉韧带术后/);
  assert.match(html, /cond-knee[\s\S]*aria-pressed="true"/);
  assert.match(html, /cond-bp[\s\S]*aria-pressed="false"/);
  assert.match(html, /cond-acl[\s\S]*aria-pressed="true"/);
});

test('plan AI can target exam results when diagnoses are missing', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.health.profile = {
    conditions: [],
    examResults: [{ id: 'exam-mri', item: '膝关节 MRI', result: '左膝半月板后角损伤，少量积液', bodyPart: '膝', date: '2026-05-20' }]
  };

  const html = api.renderPlanAiConditionChips.call(ctx);
  const prompt = api.buildPlanAiContext.call(ctx, 'today', '根据检查结果安排康复', ['rehab']);

  assert.match(html, /膝关节 MRI/);
  assert.match(html, /exam:exam-mri[\s\S]*aria-pressed="true"/);
  assert.match(prompt, /本次选中训练病症/);
  assert.match(prompt, /膝关节 MRI/);
  assert.match(prompt, /半月板后角损伤/);
  assert.match(prompt, /诊断潦草或没有诊断时，可依赖检查结果作为目标来源/);
  assert.match(prompt, /requiresUserConfirm 必须为 true/);
});

test('plan AI preview exposes rest and alternation controls', () => {
  const api = loadPlanAi();
  const html = api.renderPlanAiPreviewItem.call(createContext(api), 0, 0, {
    name: '弓步蹲',
    category: 'warmup',
    spec: { sets: 3, reps: 10, work: 3, repRest: 15, actionRest: 60, isAlt: true }
  });

  assert.match(html, /data-preview-category/);
  assert.match(html, /value="warmup" selected/);
  assert.match(html, /data-preview-sets value="2"/);
  assert.match(html, /data-preview-rep-rest/);
  assert.match(html, /data-preview-rep-rest value="5"/);
  assert.match(html, /data-preview-rest/);
  assert.match(html, /data-preview-rest value="30"/);
  assert.match(html, /data-preview-is-alt checked/);
  assert.match(html, /每组次数/);
  assert.match(html, /组间休息/);
  assert.match(html, /双侧交替/);
});

test('plan AI preview labels prescription confirmations as prescription', () => {
  const api = loadPlanAi();
  const html = api.renderPlanAiPreviewItem.call(createContext(api), 0, 0, {
    name: '侧卧髋外展',
    category: 'main',
    requiresUserConfirm: true,
    userConfirmed: false,
    prescriptionActionId: 'pa-hip-abduction',
    policy: { source: 'prescription' },
    spec: { sets: 2, reps: 10, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' }
  });

  assert.match(html, /确认医嘱/);
  assert.doesNotMatch(html, /非处方|非医嘱/);
});

test('plan AI preview exposes one-click confirmation for all risk items', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx._openModal = (config) => { ctx.modal = config; };

  api.previewPlanAiPlans.call(ctx, [{
    date: '2026-05-25',
    type: 'rehab',
    title: 'AI 康复计划',
    items: [
      { name: '低风险膝关节控制练习', category: 'main', requiresUserConfirm: true, userConfirmed: false, spec: { sets: 2, reps: 8, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } },
      { name: '侧卧髋外展', category: 'main', requiresUserConfirm: true, userConfirmed: false, prescriptionActionId: 'rx-hip', policy: { source: 'prescription' }, spec: { sets: 2, reps: 10, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }
    ]
  }], { skipSanitize: true });

  assert.match(ctx.modal.bodyHtml, /data-plan-ai-confirm-all/);
  assert.match(ctx.modal.bodyHtml, /我已核对所有待确认动作/);
  assert.match(ctx.modal.bodyHtml, /共 2 个动作需要确认/);
  assert.match(ctx.modal.actionsHtml, /data-plan-ai-confirm-save/);
  assert.match(ctx.modal.actionsHtml, /dataset\.force/);
});

test('plan AI preview collection does not auto-confirm items without a visible confirmation checkbox', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  const itemEl = {
    querySelector(selector) {
      const fields = {
        '[data-preview-name]': { value: '用户改成的新动作' },
        '[data-preview-category]': { value: 'main' },
        '[data-preview-mode]': { value: 'reps' },
        '[data-preview-sets]': { value: '2' },
        '[data-preview-reps]': { value: '10' },
        '[data-preview-work]': { value: '3' },
        '[data-preview-rep-rest]': { value: '0' },
        '[data-preview-rest]': { value: '30' },
        '[data-preview-reason]': { value: '用户编辑后的非医嘱动作' },
        '[data-preview-is-alt]': { checked: false }
      };
      return fields[selector] || null;
    },
    querySelectorAll() { return []; },
    getAttribute(attr) {
      const attrs = {
        'data-original-name': '原医嘱动作',
        'data-original-category': 'main',
        'data-original-spec': 'sets:2|reps:10|work:3|repRest:0|actionRest:30|isAlt:false|mode:reps',
        'data-original-reason': '原理由',
        'data-original-user-override': 'false'
      };
      return attrs[attr] || '';
    }
  };
  const planEl = {
    querySelector(selector) {
      const fields = {
        '[data-preview-date]': { value: '2026-05-25' },
        '[data-preview-notes]': { value: '' },
        '.plan-ai-preview-type': { textContent: '康复计划' }
      };
      return fields[selector] || null;
    },
    querySelectorAll(selector) {
      return selector === '.plan-ai-preview-item' ? [itemEl] : [];
    }
  };
  api.__testDocument.querySelectorAll = (selector) => selector === '.plan-ai-preview-plan' ? [planEl] : [];

  const plans = api.collectPlanAiPreviewPlans.call(ctx);

  assert.equal(plans[0].items[0].requiresUserConfirm, false);
  assert.equal(plans[0].items[0].userConfirmed, false);
});

test('plan AI commit records deletion of stale empty unselected plans, preserving other active or user-owned plans', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.selectedPlanId = 'bulk-empty';
  ctx.db = {
    dailyPlans: [
      { id: 'rehab', date: solDate, type: 'rehab', source: 'ai', items: [] },
      { id: 'bulk-empty', date: solDate, type: 'bulk', source: 'ai', items: [{ id: 'b', deleted: true }] },
      { id: 'cut-active', date: solDate, type: 'cut', source: 'ai', items: [{ id: 'c', deleted: false }] },
      { id: 'manual-empty', date: solDate, type: 'custom', source: 'manual', items: [] }
    ]
  };

  ctx.collectPlanAiPreviewPlans = () => [{
    date: solDate, type: 'rehab', items: [{ id: 'a', name: '温和热身', category: 'warmup', spec: solSpec, userOverride: true }]
  }];
  ctx.ensureTaskShape = (item) => item;
  ctx.ensureDailyPlanShape = (plan) => plan;
  ctx.saveDailyPlan = (plan) => (ctx.db.dailyPlans[0] = plan);
  ctx.createPlanAdjustmentBatch = (batch) => { ctx.batch = batch; };
  ctx.save = () => { ctx.writes = (ctx.writes || 0) + 1; };
  ctx.closePlanAiSheet = () => {};
  api.confirmPlanAiPlans.call(ctx);

  assert.equal(ctx.db.dailyPlans[1].deleted, true);
  assert.equal(ctx.batch.beforePlans.find((plan) => plan.id === 'bulk-empty').deleted, undefined);
  assert.equal(ctx.batch.afterPlans.find((plan) => plan.id === 'bulk-empty').deleted, true);
  assert.equal(ctx.db.dailyPlans[2].deleted, undefined);
  assert.equal(ctx.db.dailyPlans[3].deleted, undefined);
  assert.equal(ctx.selectedPlanId, 'rehab');
  assert.equal(ctx.writes, 1);
});

test('plan AI confirmation preserves completed and locked tasks while replacing unfinished unlocked tasks', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.selectedPlanId = '';
  ctx.db.dailyPlans = [{
    id: 'existing-rehab',
    date: '2026-05-25',
    type: 'rehab',
    title: '旧康复计划',
    items: [
      { id: 'done-task', name: '已完成动作', status: 'done', category: 'main', spec: { sets: 1, reps: 10, work: 2 }, userOverride: false },
      { id: 'locked-task', name: '锁定动作', status: 'todo', category: 'main', spec: { sets: 1, reps: 10, work: 2 }, userOverride: true },
      { id: 'todo-task', name: '应被替换动作', status: 'todo', category: 'main', spec: { sets: 1, reps: 10, work: 2 }, userOverride: false }
    ]
  }];
  ctx._pendingPlanAiPlans = [{
    date: '2026-05-25',
    type: 'rehab',
    title: 'AI 康复计划',
    notes: 'AI notes',
    items: [{ name: 'AI 新动作', category: 'main', requiresUserConfirm: true, userConfirmed: true, spec: { sets: 2, reps: 12, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
  }];
  ctx.collectPlanAiPreviewPlans = () => ctx._pendingPlanAiPlans;
  ctx.ensureTaskShape = (item) => ({ id: item.id || `task-${item.name}`, status: item.status || 'todo', deleted: false, ...item });
  ctx.ensureDailyPlanShape = (plan) => ({ id: plan.id || 'existing-rehab', deleted: false, ...plan });
  ctx.getDailyPlans = (date) => ctx.db.dailyPlans.filter((plan) => plan.date === date && !plan.deleted);
  ctx.saveDailyPlan = (plan) => {
    const index = ctx.db.dailyPlans.findIndex((item) => item.id === plan.id || (!item.deleted && item.date === plan.date && item.type === plan.type));
    if (index >= 0) ctx.db.dailyPlans[index] = plan;
    else ctx.db.dailyPlans.unshift(plan);
  };
  ctx.save = () => { ctx.saved = true; };
  ctx.closePlanAiSheet = () => { ctx.closedSheet = true; };
  ctx._closeActiveModal = () => { ctx.closedModal = true; };
  ctx.render = () => { ctx.rendered = true; };
  api.confirmPlanAiPlans.call(ctx);

  const names = JSON.parse(JSON.stringify(ctx.db.dailyPlans[0].items.map((item) => item.name)));
  assert.deepEqual(names, ['已完成动作', '锁定动作', 'AI 新动作']);
  assert.equal(ctx.db.dailyPlans[0].source, 'ai');
  assert.equal(ctx.saved, true);
  assert.equal(ctx.closedSheet, true);
  assert.equal(ctx.closedModal, true);
  assert.equal(ctx.rendered, true);
});

test('plan AI confirmation can replace an empty manual placeholder plan', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.dailyPlans = [{
    id: 'manual-empty',
    date: '2026-05-25',
    type: 'rehab',
    source: 'manual',
    title: '康复计划',
    items: []
  }];
  ctx._pendingPlanAiPlans = [{
    date: '2026-05-25',
    type: 'rehab',
    title: 'AI 康复计划',
    notes: 'AI notes',
    items: [{ name: 'AI 新动作', category: 'main', requiresUserConfirm: true, userConfirmed: true, spec: { sets: 2, reps: 12, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
  }];
  ctx.collectPlanAiPreviewPlans = () => ctx._pendingPlanAiPlans;
  ctx.ensureTaskShape = (item) => ({ id: item.id || `task-${item.name}`, status: item.status || 'todo', deleted: false, ...item });
  ctx.ensureDailyPlanShape = (plan) => ({ id: plan.id || 'manual-empty', deleted: false, ...plan });
  ctx.getDailyPlans = (date) => ctx.db.dailyPlans.filter((plan) => plan.date === date && !plan.deleted);
  ctx.saveDailyPlan = (plan) => {
    const index = ctx.db.dailyPlans.findIndex((item) => item.id === plan.id || (!item.deleted && item.date === plan.date && item.type === plan.type));
    if (index >= 0) ctx.db.dailyPlans[index] = plan;
    else ctx.db.dailyPlans.unshift(plan);
  };
  ctx.save = () => { ctx.saved = true; };
  ctx.closePlanAiSheet = () => {};
  ctx._closeActiveModal = () => {};
  ctx.render = () => {};

  api.confirmPlanAiPlans.call(ctx);

  assert.equal(ctx.saved, true);
  assert.equal(ctx.db.dailyPlans[0].id, 'manual-empty');
  assert.equal(ctx.db.dailyPlans[0].source, 'ai');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.db.dailyPlans[0].items.map((item) => item.name))), ['AI 新动作']);
});

test('plan AI confirmation does not soft delete protected plans from other types', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.selectedPlanId = 'bulk-done';
  ctx.db.dailyPlans = [
    {
      id: 'bulk-done',
      date: '2026-05-25',
      type: 'bulk',
      source: 'ai',
      title: '增肌计划',
      items: [{ id: 'b1', name: '已完成深蹲', status: 'done', category: 'main', spec: { sets: 3, reps: 8, work: 4 }, userOverride: false }]
    },
    {
      id: 'custom-manual',
      date: '2026-05-25',
      type: 'custom',
      source: 'manual',
      title: '手工计划',
      items: [{ id: 'c1', name: '手工安排', status: 'todo', category: 'main', spec: { sets: 2, reps: 10, work: 3 }, userOverride: false }]
    }
  ];
  ctx._pendingPlanAiPlans = [{
    date: '2026-05-25',
    type: 'rehab',
    title: 'AI 康复计划',
    notes: 'AI notes',
    items: [{ name: 'AI 康复动作', category: 'main', requiresUserConfirm: true, userConfirmed: true, spec: { sets: 2, reps: 12, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
  }];
  ctx.collectPlanAiPreviewPlans = () => ctx._pendingPlanAiPlans;
  ctx.ensureTaskShape = (item) => ({ id: item.id || `task-${item.name}`, status: item.status || 'todo', deleted: false, ...item });
  ctx.ensureDailyPlanShape = (plan) => ({ id: plan.id || `plan-${plan.type}`, deleted: false, ...plan });
  ctx.getDailyPlans = (date) => ctx.db.dailyPlans.filter((plan) => plan.date === date && !plan.deleted);
  ctx.saveDailyPlan = (plan) => {
    const index = ctx.db.dailyPlans.findIndex((item) => item.id === plan.id || (!item.deleted && item.date === plan.date && item.type === plan.type));
    if (index >= 0) ctx.db.dailyPlans[index] = plan;
    else ctx.db.dailyPlans.unshift(plan);
  };
  ctx.createPlanAdjustmentBatch = (input) => {
    ctx.adjustmentBatch = input;
    return input;
  };
  ctx.save = () => { ctx.saved = true; };
  ctx.closePlanAiSheet = () => {};
  ctx._closeActiveModal = () => {};
  ctx.render = () => {};

  api.confirmPlanAiPlans.call(ctx);

  assert.equal(ctx.db.dailyPlans.find((plan) => plan.id === 'bulk-done').deleted, undefined);
  assert.equal(ctx.db.dailyPlans.find((plan) => plan.id === 'custom-manual').deleted, undefined);
  assert.equal(ctx.selectedPlanId, 'bulk-done');
  assert.ok(ctx.db.dailyPlans.find((plan) => plan.type === 'rehab' && !plan.deleted));
});

test('plan AI confirmation blocks replacing same-type manual plans', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.dailyPlans = [{
    id: 'manual-rehab',
    date: '2026-05-25',
    type: 'rehab',
    source: 'manual',
    title: '手工康复计划',
    items: [{ id: 'manual-task', name: '手工动作', status: 'todo', category: 'main', spec: { sets: 2, reps: 10, work: 3 }, userOverride: false }]
  }];
  ctx._pendingPlanAiPlans = [{
    date: '2026-05-25',
    type: 'rehab',
    title: 'AI 康复计划',
    notes: 'AI notes',
    items: [{ name: 'AI 替换动作', category: 'main', requiresUserConfirm: true, userConfirmed: true, spec: { sets: 3, reps: 12, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
  }];
  ctx.collectPlanAiPreviewPlans = () => ctx._pendingPlanAiPlans;
  ctx.ensureTaskShape = (item) => ({ id: item.id || `task-${item.name}`, status: item.status || 'todo', deleted: false, ...item });
  ctx.ensureDailyPlanShape = (plan) => ({ id: plan.id || 'manual-rehab', deleted: false, ...plan });
  ctx.getDailyPlans = (date) => ctx.db.dailyPlans.filter((plan) => plan.date === date && !plan.deleted);
  ctx.saveDailyPlan = () => { ctx.savedPlan = true; };
  ctx.save = () => { ctx.saved = true; };
  ctx.setPlanAiPreviewIssue = (message) => { ctx.previewIssue = message; };
  const confirmBtn = { dataset: {}, textContent: '确认落库' };
  api.__testDocument.querySelector = (selector) => selector === '[data-plan-ai-confirm-save]' ? confirmBtn : null;

  api.confirmPlanAiPlans.call(ctx);

  assert.equal(ctx.savedPlan, undefined);
  assert.equal(ctx.saved, undefined);
  assert.match(ctx.previewIssue, /训练计划未保存：手工\/导入计划不能被自动改写/);
  assert.match(ctx.previewIssue, /确认替换请点强制入库/);
  assert.equal(confirmBtn.dataset.force, 'true');
  assert.equal(confirmBtn.textContent, '强制入库');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.db.dailyPlans[0].items.map((item) => item.name))), ['手工动作']);
});

test('plan AI confirmation merges manual plan when user asks to retain or postpone items', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx._lastPlanAiPrompt = '今天夹砖臀桥保留，其他项目可以顺延到下次';
  ctx.db.dailyPlans = [{
    id: 'manual-rehab',
    date: '2026-05-25',
    type: 'rehab',
    source: 'manual',
    title: '手工康复计划',
    items: [{ id: 'manual-task', name: '手工动作', status: 'todo', category: 'main', spec: { sets: 2, reps: 10, work: 3 }, userOverride: false }]
  }];
  ctx._pendingPlanAiPlans = [{
    date: '2026-05-25',
    type: 'rehab',
    title: 'AI 康复计划',
    notes: 'AI notes',
    items: [{ name: 'AI 新动作', category: 'main', requiresUserConfirm: true, userConfirmed: true, spec: { sets: 3, reps: 12, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
  }];
  ctx.collectPlanAiPreviewPlans = () => ctx._pendingPlanAiPlans;
  ctx.ensureTaskShape = (item) => ({ id: item.id || `task-${item.name}`, status: item.status || 'todo', deleted: false, ...item });
  ctx.ensureDailyPlanShape = (plan) => ({ id: plan.id || 'manual-rehab', deleted: false, ...plan });
  ctx.getDailyPlans = (date) => ctx.db.dailyPlans.filter((plan) => plan.date === date && !plan.deleted);
  ctx.saveDailyPlan = (plan) => {
    const index = ctx.db.dailyPlans.findIndex((item) => item.id === plan.id || (!item.deleted && item.date === plan.date && item.type === plan.type));
    if (index >= 0) ctx.db.dailyPlans[index] = plan;
    else ctx.db.dailyPlans.unshift(plan);
  };
  ctx.save = () => { ctx.saved = true; };
  ctx.closePlanAiSheet = () => {};
  ctx._closeActiveModal = () => {};
  ctx.render = () => {};

  api.confirmPlanAiPlans.call(ctx);

  assert.equal(ctx.saved, true);
  assert.equal(ctx.db.dailyPlans[0].source, 'manual');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.db.dailyPlans[0].items.map((item) => item.name))), ['手工动作', 'AI 新动作']);
});

test('plan AI confirmation force overwrites unfinished manual plan tasks', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.dailyPlans = [{
    id: 'manual-rehab',
    date: '2026-05-25',
    type: 'rehab',
    source: 'manual',
    title: '手工康复计划',
    items: [
      { id: 'done-task', name: '已完成动作', status: 'done', doneSets: 2, category: 'main', spec: { sets: 2, reps: 10, work: 3 }, userOverride: false },
      { id: 'manual-task', name: '手工动作', status: 'todo', category: 'main', spec: { sets: 2, reps: 10, work: 3 }, userOverride: false }
    ]
  }];
  ctx._pendingPlanAiPlans = [{
    date: '2026-05-25',
    type: 'rehab',
    title: 'AI 康复计划',
    notes: 'AI notes',
    items: [{ name: 'AI 替换动作', category: 'main', requiresUserConfirm: true, userConfirmed: true, spec: { sets: 3, reps: 12, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
  }];
  ctx.collectPlanAiPreviewPlans = () => ctx._pendingPlanAiPlans;
  ctx.ensureTaskShape = (item) => ({ id: item.id || `task-${item.name}`, status: item.status || 'todo', deleted: false, ...item });
  ctx.ensureDailyPlanShape = (plan) => ({ id: plan.id || 'manual-rehab', deleted: false, ...plan });
  ctx.getDailyPlans = (date) => ctx.db.dailyPlans.filter((plan) => plan.date === date && !plan.deleted);
  ctx.saveDailyPlan = (plan) => {
    const index = ctx.db.dailyPlans.findIndex((item) => item.id === plan.id || (!item.deleted && item.date === plan.date && item.type === plan.type));
    if (index >= 0) ctx.db.dailyPlans[index] = plan;
    else ctx.db.dailyPlans.unshift(plan);
  };
  ctx.save = () => { ctx.saved = true; };
  ctx.closePlanAiSheet = () => {};
  ctx._closeActiveModal = () => {};
  ctx.render = () => {};

  api.confirmPlanAiPlans.call(ctx, true);

  assert.equal(ctx.saved, true);
  assert.equal(ctx.db.dailyPlans[0].source, 'ai');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.db.dailyPlans[0].items.map((item) => item.name))), ['已完成动作', 'AI 替换动作']);
});

test('plan AI confirmation restores selected plan id after blocked save rollback', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.selectedPlanId = 'bulk-ai';
  ctx.db.dailyPlans = [
    {
      id: 'bulk-ai',
      date: '2026-05-25',
      type: 'bulk',
      source: 'ai',
      title: 'AI 增肌计划',
      items: [{ id: 'bulk-task', name: '未完成深蹲', status: 'todo', category: 'main', spec: { sets: 3, reps: 8, work: 4 }, userOverride: false }]
    },
    {
      id: 'manual-rehab',
      date: '2026-05-25',
      type: 'rehab',
      source: 'manual',
      title: '手工康复计划',
      items: [{ id: 'manual-task', name: '手工动作', status: 'todo', category: 'main', spec: { sets: 2, reps: 10, work: 3 }, userOverride: false }]
    }
  ];
  ctx._pendingPlanAiPlans = [{
    date: '2026-05-25',
    type: 'rehab',
    title: 'AI 康复计划',
    notes: 'AI notes',
    items: [{ name: 'AI 替换动作', category: 'main', requiresUserConfirm: true, userConfirmed: true, spec: { sets: 3, reps: 12, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
  }];
  ctx.collectPlanAiPreviewPlans = () => ctx._pendingPlanAiPlans;
  ctx.ensureTaskShape = (item) => ({ id: item.id || `task-${item.name}`, status: item.status || 'todo', deleted: false, ...item });
  ctx.ensureDailyPlanShape = (plan) => ({ id: plan.id || `plan-${plan.type}`, deleted: false, ...plan });
  ctx.getDailyPlans = (date) => ctx.db.dailyPlans.filter((plan) => plan.date === date && !plan.deleted);
  ctx.saveDailyPlan = () => { ctx.savedPlan = true; };
  ctx.save = () => { ctx.saved = true; };

  api.confirmPlanAiPlans.call(ctx);

  assert.equal(ctx.savedPlan, undefined);
  assert.equal(ctx.saved, undefined);
  assert.equal(ctx.selectedPlanId, 'bulk-ai');
  assert.equal(ctx.db.dailyPlans.find((plan) => plan.id === 'bulk-ai').deleted, undefined);
});

test('plan AI confirmation drops generated duplicates for protected completed tasks', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.dailyPlans = [{
    id: 'existing-rehab',
    date: '2026-05-25',
    type: 'rehab',
    source: 'ai',
    title: '旧康复计划',
    items: [
      { id: 'done-task', name: '基础臀桥', status: 'done', category: 'main', actionKey: 'bridge-basic', progressionGroup: 'bridge-adduction', spec: { sets: 3, reps: 12, work: 3 }, userOverride: false }
    ]
  }];
  ctx._pendingPlanAiPlans = [{
    date: '2026-05-25',
    type: 'rehab',
    title: 'AI 康复计划',
    notes: 'AI notes',
    items: [{ name: '夹砖臀桥', category: 'main', actionKey: 'bridge-brick', progressionGroup: 'bridge-adduction', requiresUserConfirm: true, userConfirmed: true, spec: { sets: 3, reps: 12, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
  }];
  ctx.collectPlanAiPreviewPlans = () => ctx._pendingPlanAiPlans;
  ctx.ensureTaskShape = (item) => ({ id: item.id || `task-${item.name}`, status: item.status || 'todo', deleted: false, ...item });
  ctx.ensureDailyPlanShape = (plan) => ({ id: plan.id || 'existing-rehab', deleted: false, ...plan });
  ctx.getDailyPlans = (date) => ctx.db.dailyPlans.filter((plan) => plan.date === date && !plan.deleted);
  ctx.saveDailyPlan = (plan) => {
    const index = ctx.db.dailyPlans.findIndex((item) => item.id === plan.id || (!item.deleted && item.date === plan.date && item.type === plan.type));
    if (index >= 0) ctx.db.dailyPlans[index] = plan;
    else ctx.db.dailyPlans.unshift(plan);
  };
  ctx.save = () => { ctx.saved = true; };
  ctx.closePlanAiSheet = () => {};
  ctx._closeActiveModal = () => {};
  ctx.render = () => {};

  api.confirmPlanAiPlans.call(ctx);

  assert.deepEqual(JSON.parse(JSON.stringify(ctx.db.dailyPlans[0].items.map((item) => item.name))), ['基础臀桥']);
  assert.equal(ctx.saved, true);
});

test('plan AI confirmation blocks unconfirmed non-prescription suggestions', () => {
  const api = loadPlanAi();
  const ctx = createContext(api);
  ctx.db.dailyPlans = [];
  ctx._pendingPlanAiPlans = [{
    date: '2026-05-25',
    type: 'rehab',
    title: 'AI 康复计划',
    notes: '',
    items: [{ name: '低风险膝关节控制练习', category: 'main', requiresUserConfirm: true, userConfirmed: false, spec: { sets: 2, reps: 8, work: 3, repRest: 0, actionRest: 30, isAlt: false, mode: 'reps' } }]
  }];
  ctx.collectPlanAiPreviewPlans = () => ctx._pendingPlanAiPlans;
  ctx.save = () => { ctx.saved = true; };
  ctx.ensureTaskShape = (item) => item;
  ctx.ensureDailyPlanShape = (plan) => plan;
  ctx.getDailyPlans = () => [];
  ctx.previewPlanAiPlans = (plans, options) => { ctx.reopenedPreview = { plans, options }; };
  api.confirmPlanAiPlans.call({
    ...ctx,
    activeRecords: ctx.activeRecords,
    saveDailyPlan: () => { ctx.savedPlan = true; },
    previewPlanAiPlans: ctx.previewPlanAiPlans
  });

  assert.equal(ctx.saved, undefined);
  assert.equal(ctx.savedPlan, undefined);
  assert.equal(ctx.reopenedPreview.options.skipSanitize, true);
  assert.match(ctx.reopenedPreview.options.issue.message, /还有 1 个风险确认未勾选/);
  assert.equal(ctx.reopenedPreview.options.issue.item.name, '低风险膝关节控制练习');
});

function deferredPlanAckFixture() {
  const api=loadPlanAi(), ctx=createContext(api);
  const messages=[], holds=[];
  api.__testWindow.toast.show=(message,kind)=>messages.push({message,kind});
  ctx._readyState='ready';ctx._dbDirty=false;ctx.db.planAdjustments=[];
  ctx._pendingPlanAiPlans=[{id:'draft'}];ctx._planAiDraft={prompt:'keep while pending'};
  ctx.collectPlanAiPreviewPlans=()=>[{date:solDate,type:'custom',items:[{id:'new',name:'本地验收动作',category:'main',spec:solSpec,userOverride:true,requiresUserConfirm:true,userConfirmed:true}]}];
  ctx.ensureTaskShape=x=>x;ctx.ensureDailyPlanShape=x=>x;
  ctx.getDailyPlans=date=>ctx.db.dailyPlans.filter(p=>p.date===date&&!p.deleted);
  ctx.saveDailyPlan=plan=>{const saved={...plan,id:'new-plan'};ctx.db.dailyPlans.push(saved);return saved;};
  ctx.createPlanAdjustmentBatch=batch=>{ctx.db.planAdjustments.push({...batch,id:'new-batch'});};
  ctx.save=()=>{ctx._dbDirty=true;ctx.saveCount=(ctx.saveCount||0)+1;};
  ctx.flush=()=>new Promise((resolve,reject)=>{holds.push({accept(){ctx._dbDirty=false;resolve(undefined);},reject});});
  ctx.closePlanAiSheet=()=>{ctx.closed=(ctx.closed||0)+1;};
  ctx.setPlanAiPreviewIssue=message=>{ctx.issue=message;};
  return {ctx,messages,holds};
}

test('explicit plan confirmation closes and reports success only after durable ACK',async()=>{
  const {ctx,messages,holds}=deferredPlanAckFixture();
  const first=ctx.confirmPlanAiPlans();
  assert.equal(ctx.db.dailyPlans.length,1);assert.equal(ctx.db.planAdjustments.length,1);
  assert.equal(ctx.closed,undefined);assert.equal(messages.some(x=>x.kind==='success'),false);assert.ok(ctx._planAiDraft);
  await ctx.confirmPlanAiPlans();
  assert.equal(holds.length,1);assert.equal(ctx.db.planAdjustments.length,1);
  holds[0].accept();await first;
  assert.equal(ctx.closed,1);assert.equal(ctx._planAiDraft,null);assert.ok(messages.some(x=>x.kind==='success'));
});

test('plan save failure preserves pending receipt; retry only persists existing plan and batch',async()=>{
  const {ctx,messages,holds}=deferredPlanAckFixture();
  const p=ctx.confirmPlanAiPlans();holds[0].reject(new Error('synthetic IDB failure'));await p;
  assert.equal(ctx.closed,undefined);assert.ok(ctx._planAiDraft);assert.equal(messages.some(x=>x.kind==='success'),false);
  const retry=ctx.confirmPlanAiPlans();assert.equal(holds.length,2);assert.equal(ctx.saveCount,2);
  assert.equal(ctx.db.dailyPlans.length,1);assert.equal(ctx.db.planAdjustments.length,1);
  holds[1].accept();await retry;
  assert.equal(ctx.closed,1);assert.ok(messages.some(x=>x.kind==='success'));
});

test('blocked storage or changed prepared receipt never creates or retries another plan',async()=>{
  const blocked=deferredPlanAckFixture();blocked.ctx._dbWriteBlocked=true;
  await blocked.ctx.confirmPlanAiPlans();
  assert.equal(blocked.ctx.db.dailyPlans.length,0);assert.equal(blocked.holds.length,0);
  const {ctx,holds}=deferredPlanAckFixture();const p=ctx.confirmPlanAiPlans();holds[0].reject(new Error('write rejected'));await p;
  ctx.db.dailyPlans[0].notes='changed elsewhere';
  await ctx.confirmPlanAiPlans();assert.equal(holds.length,1);assert.equal(ctx.db.planAdjustments.length,1);
});
