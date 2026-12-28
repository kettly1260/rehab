import { plannedDuration, validDateKey } from './model.js';
import { renderStudioBrief } from './brief.js';
import { renderStudioReview } from './review.js';

const array = (value) => Array.isArray(value) ? value : [];
const text = (value) => typeof value === 'string' ? value.trim() : '';
const records = (value) => array(value).filter((row) => row && !row.deleted && !row.deletedAt);
const positive = (value) => (typeof value === 'number' || text(value)) && Number.isFinite(+value) && +value > 0 ? +value : null;
const multiple = (value, unit, fallback = '尚未设置') => value === null ? fallback : value + ' ' + unit;
const label = (map, key, fallback = '') => Object.prototype.hasOwnProperty.call(map, key) ? map[key] : fallback;
const applied = new Set(['applied', 'partially-applied']);
const stateLabel = { applied: '已保存', 'partially-applied': '部分已保存', reverted: '已撤销', previewed: '未应用',
    pending: '待确认', accepted: '接受未应用', rejected: '未采用', blocked: '已拦截', expired: '已过期' };
const sources = { manual: '手动', ai: 'AI', 'local-rule': '本机规则', 'local-fallback': '本机规则' };
const directions = { loss: '减重', gain: '增肌', maintain: '维持体重' };
const titles = { week: '周计划工作台', day: '单日训练', brief: '计划简报与周期', goals: '健康目标与体型', review: '计划调整与审阅' };
const subtitles = { brief: '预览确认后保存 · 训练与体型周期独立', goals: '实际保存的目标、训练频次与偏好',
    review: '查看已保存的调整 · 保留训练进度' };

export function focusStudioBatch(surface, batchId, action = '') {
    const card = [...surface.querySelectorAll('[data-plan-studio-batch]')].find((row) => row.dataset.planStudioBatch === batchId);
    const target = action ? card?.querySelector('button[data-plan-studio-action="' + action + '"]') : card;
    target?.focus({ preventScroll: true });
}

export function renderStudioHeader(el, button, tabs, view, full, back) {
    const head = el('header', 'head');
    head.classList.add('v7-soft-glass');
    const line = el('div', 'head-line');
    if (back) line.append(button('返回', 'back'));
    const headline = el('div', 'headline');
    headline.append(el('h1', '', full ? titles[view] : '训练计划工作台'),
        el('p', '', subtitles[view] || '按自然周浏览 · 以当前有效处方为准'));
    line.append(headline);
    if (full && view !== 'brief') {
        const quick = button('简报', 'view', { view: 'brief' });
        quick.setAttribute('aria-label', '打开计划简报');
        line.append(quick);
    }
    head.append(line, tabs);
    return head;
}

export function renderStudioRail(el, button, week, view) {
    const rail = el('aside', 'rail');
    rail.setAttribute('aria-label', '计划摘要与安全保护');
    const total = { lower: 0, upper: 0, approximate: false };
    let pending = 0, stopped = 0;
    for (const day of week.days) {
        total.lower += day.lower;
        total.upper += day.upper;
        total.approximate ||= day.approximate;
        pending += day.pending;
        stopped += day.stopped;
    }
    rail.append(el('h2', '', '计划摘要与保护'),
        el('p', 'inset', '本周可执行部分：' + (plannedDuration(total) || '暂无估时')),
        el('p', 'inset', '待核对 ' + pending + ' 项 · 停做 ' + stopped + ' 项'));
    if (view !== 'review') rail.append(button('查看调整记录', 'view', { view: 'review' }, 'tonal'));
    return rail;
}

export function readStudioGoals(data) {
    const health = data?.db?.health || {};
    const goal = health.dietGoal;
    const intent = (Array.isArray(health.bodyGoalDrafts) ? health.bodyGoalDrafts : [])
        .find(row => row?.id === (health.goalType || 'loss') && !row.deleted)?.intent;
    const display = intent || goal;
    const days = positive(display?.desiredDurationDays) ?? positive(display?.days);
    const perWeek = health.weeklyGoalSessions;
    return {
        confirmed: Boolean(display && (positive(display.targetWeight) || days || positive(goal?.dailyCal))),
        direction: label(directions, display?.goalType),
        targetWeight: positive(display?.targetWeight),
        days: Number.isSafeInteger(days) ? days : null,
        targetDate: validDateKey(intent ? intent.desiredTargetDate : goal?.targetDate),
        custom: intent ? intent.cycleMode === 'custom' : goal?.source === 'user_custom_cycle' || goal?.pace === 'custom',
        ...(intent ? { independentlySaved: true } : {}),
        needsReeval: goal?.needsReeval === true,
        sessions: (typeof perWeek === 'number' || text(perWeek)) && Number.isSafeInteger(+perWeek) && +perWeek >= 0 ? +perWeek : null,
        prefs: records(data?.db?.planAdjustmentPrefs?.longTermPrefs).filter((row) => typeof row !== 'string' || text(row)).length
    };
}

function storedAdjustments(data) {
    return records(data?.db?.planAdjustments).filter((row) => text(row.id));
}

function undoable(row) {
    return applied.has(row?.status) && row.undo?.canUndo === true
        && Array.isArray(row.beforePlans) && array(row.afterPlans).length > 0;
}

export function readStudioHistory(data) {
    const rows = storedAdjustments(data);
    const seen = new Set();
    const counts = new Map();
    for (const { id } of rows) counts.set(id, (counts.get(id) || 0) + 1);
    return rows.sort((a, b) => (Number(b.appliedAt || b.createdAt) || 0) - (Number(a.appliedAt || a.createdAt) || 0))
        .filter(({ id }) => !seen.has(id) && seen.add(id))
        .map((row) => {
            const dates = [...new Set([...array(row.targetDates), ...array(row.afterPlans).map((plan) => plan?.date)]
                .map(validDateKey).filter(Boolean))].sort();
            return {
                id: row.id, title: text(row.summary) || '训练计划调整', state: label(stateLabel, row.status, '已保存记录'),
                source: label(sources, row.source), dates, undo: counts.get(row.id) === 1 && undoable(row),
                status: text(row.status), accepted: array(row.acceptedChangeIds), rejected: array(row.rejectedChangeIds),
                changes: array(row.changes).filter((change) => text(change?.sourceTask?.name) || text(change?.targetTask?.name))
            };
        });
}

/**
 * The existing production owners remain the only callers that may generate or write a plan.
 * @param {any} data
 * @param {{openBodyGoal?: () => any}} [navigation]
 */
export function createPlanStudioRoomActions(data, { openBodyGoal } = {}) {
    return {
        generateToday: typeof data?.openNewPlanSheet === 'function' ? () => data.openNewPlanSheet('today') : undefined,
        generateWeek: typeof data?.openNewPlanSheet === 'function' ? () => data.openNewPlanSheet('week') : undefined,
        generateCustom: typeof data?.openPlanAiSheet === 'function' ? (dates) => data.openPlanAiSheet(dates.length === 1 ? 'today' : 'week', '', null, { targetDates: dates }) : undefined,
        editBodyGoal: typeof openBodyGoal === 'function' ? openBodyGoal : undefined,
        adjustToday: typeof data?.openPlanTodayAiSheet === 'function' ? () => data.openPlanTodayAiSheet() : undefined,
        undoBatch: typeof data?.undoLastPlanAdjustment === 'function' ? (id) => {
            const candidates = storedAdjustments(data).filter((row) => row.id === id);
            return candidates.length === 1 && undoable(candidates[0]) && data.undoLastPlanAdjustment(id);
        } : undefined
    };
}

/**
 * Only reflects saved values. A separate editor/preview is opened through a host capability.
 * @param {{el:Function, button:Function, view:string, today:string, data:any, actions:any, pendingUndo:string, history:any[], facts?: (date:string) => string[]}} ctx
 */
export function renderStudioRoom({ el, button, view, today, data, actions, pendingUndo, history, facts }) {
    function card(title, note = '') {
        const node = el('section', 'card');
        node.append(el('h2', '', title));
        if (note) node.append(el('p', '', note));
        return node;
    }
    function strip(label, value, summary = '') {
        const node = el('div', 'inset');
        node.append(el('small', '', label), el('strong', '', value));
        if (summary) node.append(el('p', '', summary));
        return node;
    }
    if (view === 'brief') return renderStudioBrief(el, button, today, readStudioGoals(data), actions, facts?.(today) || []);
    if (view === 'goals') {
        const goals = readStudioGoals(data);
        const node = card('体型目标与周期', '这里只显示已保存的目标，不用计划草稿覆盖现行目标。');
        if (goals.confirmed) {
            const pair = el('div', 'insets');
            pair.append(strip(goals.direction || '体型目标', multiple(goals.targetWeight, 'kg')),
                strip(goals.custom ? '自定义体型周期' : '已保存体型周期', multiple(goals.days, '天'),
                    goals.targetDate ? '目标日期 ' + goals.targetDate : ''));
            node.append(pair);
            if (goals.independentlySaved) node.append(el('p', 'hint', '个人期望目标与实际营养方案分别保存；不据此自动加量。'));
            if (goals.needsReeval) node.append(el('p', 'guard', '原饮食目标待重估，确认新方案前仍有效。'));
        } else node.append(el('p', 'hint', '还没有确认保存的体型目标。'));
        if (actions.editBodyGoal) node.append(button('编辑体型目标与周期', 'editBodyGoal', {}, 'tonal'));
        const schedule = card('训练频次、时间与偏好', '训练频次不等于每天可用时间。');
        const facts = el('div', 'insets');
        facts.append(strip('每周训练目标', multiple(goals.sessions, '次')), strip('已保存的长期偏好', goals.prefs + ' 条'));
        schedule.append(facts, el('p', 'hint', '此处暂不编辑多目标预算、可用时段或长期规则。'));
        return [node, schedule];
    }
    return renderStudioReview(el, button, history, actions, pendingUndo);
}
