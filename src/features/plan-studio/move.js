import { projectPlanStudioTask, validDateKey } from './model.js';

const active = (entry) => Boolean(entry?.id && !entry.deleted && !entry.deletedAt);
const fail = (code, message) => ({ ok: /** @type {const} */ (false), code, message });
const list = (value) => Array.isArray(value) ? value : [];
const slots = (plans, date, type) => plans.filter((plan) => plan.date === date && (plan.type || 'rehab') === type);
const signature = (value) => JSON.stringify(value);
const copy = (value) => structuredClone(value);
// plan-store normalizes missing feedback to this exact shape. New/unknown fields are not empty.
const emptyFeedback = Object.entries({
    rpe: null, painScore: null, painPart: '', wantsContinue: null, noIncrease: false,
    keepNextTime: false, unsuitable: false, note: '', doneAt: 0
});

function hasTrainingFeedback(feedback) {
    if (feedback == null) return false;
    return typeof feedback !== 'object' || Array.isArray(feedback)
        || Reflect.ownKeys(feedback).length !== emptyFeedback.length
        || emptyFeedback.some(([key, value]) => !Object.is(Object.getOwnPropertyDescriptor(feedback, key)?.value, value));
}

/**
 * Inspect only a supplied snapshot. The caller must supply the current authoritative
 * plan/Rx snapshot and the device schedule read through its existing validated adapter.
 * @param {{db: any, policy?: any, schedule?: any, activeRun?: any, command: {planId: string, taskId: string, targetDate: string}}} input
 */
function inspectMove({ db, policy, schedule, activeRun, command }) {
    const { planId, taskId, targetDate } = command || {};
    if (!planId || !taskId || !validDateKey(targetDate)) return fail('invalid_target', '请选择有效的目标日期。');
    const plans = list(db?.dailyPlans).filter(active);
    const sources = plans.filter(({ id }) => id === planId);
    if (sources.length !== 1) return fail('source_changed', '这份计划已变更，请重新打开。');
    const source = sources[0];
    const sourceType = source.type || 'rehab';
    if (!validDateKey(source.date) || slots(plans, source.date, sourceType).length !== 1) {
        return fail('source_changed', '无法确认原计划，请重新核对。');
    }
    if (targetDate === source.date) return fail('same_day', '请选择与原计划不同的日期。');
    const found = list(source.items).filter((item) => active(item) && item.id === taskId);
    if (found.length !== 1) return fail('task_changed', '该动作已变更，请重新打开。');
    const task = found[0];
    const running = activeRun?.planId === planId && (activeRun.taskId === taskId || list(activeRun.taskIds).includes(taskId));
    if (running || task.status !== 'todo' || Number(task.doneSets || 0) !== 0 || hasTrainingFeedback(task.feedback)) {
        return fail('training_facts', '已开始、已完成或已有训练记录的动作不能跨日移动。');
    }
    if (task.locked || task.userOverride) return fail('locked', '请先解锁动作，再更改日期。');
    if (list(source.pendingCooldowns).includes(taskId) || list(task.cooldownRefs).length
        || list(source.items).some((item) => active(item) && list(item.cooldownRefs).includes(taskId))) {
        return fail('linked_tasks', '这个动作与同日的放松或其他任务关联，请在原计划内核对。');
    }
    if (!schedule || !['ready', 'unset'].includes(schedule.state)
        || (schedule.state === 'ready' && (!Number.isSafeInteger(schedule.revision) || schedule.revision < 1 || !Array.isArray(schedule.settings?.availability)))) {
        return fail('schedule_unavailable', '无法核对本机可用时间，原计划未更改。');
    }
    const availability = schedule.state === 'ready' ? schedule.settings.availability.find((day) => day.date === targetDate) : null;
    if (availability?.rest || availability?.minutes === 0) {
        return fail('rest_day', '目标日期是休息日或没有可用时间，请选择其他日期。');
    }
    if (!policy?.buildPlanPolicyContext || !policy?.resolvePrescriptionAction || !policy?.prescriptionDoseSnapshot || !policy?.annotatePlanItem) {
        return fail('rx_unavailable', '无法核对处方，原计划未更改。');
    }
    const contexts = [source.date, targetDate].map((targetDate) => policy.buildPlanPolicyContext({ db, targetDate }));
    if (contexts.some((context) => !context)) return fail('rx_unavailable', '无法核对处方，原计划未更改。');
    const states = contexts.map((context) => projectPlanStudioTask(task, policy, context, true));
    if (states.some(({ state }) => state === 'stopped')) return fail('rx_stopped', '原日期或目标日期已有停做要求，不能移动。');
    if (states.some(({ state }) => state !== 'ready')) return fail('rx_review', '移动前请核对两天的处方、训练条件及剂量。');
    const prescriptions = contexts.map((context) => policy.resolvePrescriptionAction(context, task));
    const signatures = prescriptions.map((rx) => rx && [
        rx.prescriptionActionId, rx.prescriptionStatus, rx.executionPolicy, rx.requiresUserConfirm, policy.prescriptionDoseSnapshot(rx).revision
    ]);
    if (signature(signatures[0] || null) !== signature(signatures[1] || null)) {
        return fail('rx_revision', '目标日期适用不同的处方，请重新核对后安排。');
    }
    const targetSlots = slots(plans, targetDate, sourceType);
    if (targetSlots.length > 1) return fail('target_conflict', '目标日期有重复计划，请先核对。');
    const target = targetSlots[0] || null;
    const rxId = prescriptions[1]?.prescriptionActionId;
    if (plans.filter((plan) => plan.date === targetDate).some((plan) => list(plan.items).filter(active).some((item) =>
        item.id === taskId || (rxId && policy.resolvePrescriptionAction(contexts[1], item)?.prescriptionActionId === rxId)))) {
        return fail('duplicate_task', '目标日期已经安排这项动作，不会重复添加。');
    }
    return {
        ok: /** @type {const} */ (true), source, target, task, sourceType,
        expected: {
            intent: signature([planId, taskId, targetDate]),
            source: signature(source), target: signature(target), rx: signature(signatures),
            availability: signature([schedule.state, schedule.revision ?? null, availability])
        }
    };
}

function inspect(input) {
    try { return inspectMove(input); }
    catch { return fail('read_failed', '无法核对当前计划，原计划未更改。'); }
}

/** Reads and creates an in-memory intent. It does not create/modify a plan or a batch. */
export function previewPlanTaskMove(input) {
    const result = inspect(input);
    if (!result.ok) return result;
    const { planId, taskId, targetDate } = input.command;
    return {
        ok: /** @type {const} */ (true),
        intent: { command: { planId, taskId, targetDate }, expected: result.expected },
        summary: { taskName: String(result.task.name || '未命名动作'), sourceDate: result.source.date, targetDate }
    };
}

/**
 * Revalidate from the current authoritative read before staging detached plan rows.
 * Success is NOT a commit: the storage owner must still compare+write both slots
 * and any batch in the same authority transaction, then update mirrors/UI.
 */
export function stagePlanTaskMove(input) {
    const result = inspect(input);
    if (!result.ok) return result;
    const expected = input.expected;
    if (!expected || Object.keys(result.expected).some((key) => result.expected[key] !== expected[key])) {
        return fail('changed_since_preview', '计划、处方或可用时间已更新，请重新核对。');
    }
    const { source, target, task, sourceType } = result;
    const { targetDate } = input.command;
    // A new target has no id until the authority owner allocates it inside commit.
    const targetDraft = target ? copy(target) : {
        date: targetDate, type: sourceType, title: source.title || '训练计划', source: 'manual', notes: '', items: [], pendingCooldowns: []
    };
    targetDraft.items = [...list(targetDraft.items), copy(task)];
    const sourceDraft = copy(source);
    sourceDraft.items = list(sourceDraft.items).filter((entry) => !active(entry) || entry.id !== task.id);
    return {
        ok: /** @type {const} */ (true),
        before: { source: copy(source), target: target ? copy(target) : null },
        after: { source: sourceDraft, target: targetDraft }, targetIsNew: !target,
        slot: { date: targetDate, type: sourceType }, taskId: task.id
    };
}
