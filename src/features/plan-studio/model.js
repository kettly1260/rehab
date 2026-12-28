// @ts-expect-error TypeScript does not resolve browser query-pinned ESM; bump-version checks the exact URL.
import * as browserDose from '../../../training-dose-pure.js?v=536';
import { compileWorkout } from '../../../training-compiler-pure.js';

/** @type {typeof import('../../../training-dose-pure.js')} */
const { createWorkoutItem, inferModeFromLegacy, resolveEffectiveDose } = browserDose;

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
export const PLAN_PHASES = /** @type {const} */ ([
    ['warmup', '热身'], ['main', '主训练'], ['cooldown', '放松']
]);

export function validDateKey(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? value : '';
}

export function shiftPlanDate(key, days) {
    const date = new Date(key + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** Civil dates, inclusive: no past dates, at most one seven-day generation batch. */
export function studioGenerationDates(start, end, today) {
    if (!validDateKey(start) || !validDateKey(end) || !validDateKey(today) || start < today || end < start) return [];
    const count = (Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86400000 + 1;
    if (!Number.isInteger(count) || count < 1 || count > 7) return [];
    return Array.from({ length: count }, (_, i) => shiftPlanDate(start, i));
}

export function planToday(data) {
    const now = new Date();
    return validDateKey(data?.logicalDateKey?.()) || validDateKey(data?.dateKey?.(now))
        || [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

function phaseFor(item) {
    return PLAN_PHASES.some(([phase]) => phase === item.category) ? item.category : 'main';
}

const active = (row) => row?.id && !row.deleted && !row.deletedAt;
const hard = (rule) => rule?.blocked || rule?.executionPolicy === 'hard_block' || rule?.source === 'blocked';
const doseKeys = ['sets', 'reps', 'work', 'actionRest', 'repRest', 'groupRest', 'weight', 'targetRpe'];
const alt = (spec) => Boolean(spec.isAlt || String(spec.mode || '').startsWith('alt-'));

function doseDrift(actual, expected) {
    return inferModeFromLegacy(actual) !== inferModeFromLegacy(expected) || alt(actual) !== alt(expected)
        || doseKeys.some((key) => expected[key] != null && Number(actual[key] ?? 0) !== Number(expected[key]))
        || Boolean(expected.weight && (actual.weightUnit || 'kg') !== (expected.weightUnit || 'kg'));
}

export function projectPlanStudioTask(item, policy, context, hasPrescription) {
    const identity = { id: String(item.id), name: String(item.name || '未命名动作'), phase: phaseFor(item) };
    /** @param {ReturnType<typeof createWorkoutItem>|null} [workoutItem] */
    const row = (state, detail, workoutItem = null) => ({ ...identity, state, detail, workoutItem, continuing: item.status === 'in-progress' });
    if (item.status === 'done' || item.status === 'skipped') return row('history', item.status === 'done' ? '已完成' : '已跳过');
    if (hard(item.policy)) return row('stopped', '按当前处方保持停做');
    const linked = item.prescriptionActionId || item.prescriptionDose || item.policy?.source === 'prescription';
    if (hasPrescription && !context) return row('stale', '处方暂未核对');
    const rx = context && policy.resolvePrescriptionAction(context, item);
    if (hard(rx)) return row('stopped', '按当前处方保持停做');
    if (linked && !rx) return row('stale', '当前处方需要重新核对');
    if (item.invalidSpec || item.policy?.missingDose || !item.spec) return row('dose', '剂量待补充');
    if (rx) {
        const snapshot = policy.prescriptionDoseSnapshot(rx);
        if ((item.prescriptionActionId && rx.prescriptionActionId !== item.prescriptionActionId)
            || (item.prescriptionDose?.revision && item.prescriptionDose.revision !== snapshot.revision)) {
            return row('stale', '处方已更新，需重新核对');
        }
        const expected = snapshot.spec || policy.annotatePlanItem(item, context).spec;
        if (!expected) return row('dose', '处方剂量待补充');
        if (doseDrift(item.spec, expected) || (rx.requiresUserConfirm && !item.requiresUserConfirm)) {
            return row('stale', '处方与计划剂量需重新核对');
        }
    }
    if (item.requiresUserConfirm && !item.userConfirmed) return row('review', '训练条件待核对');
    // Only estimate the same spec that the runtime uses. No synthetic risk acknowledgments or writes.
    const { sets } = item.spec;
    if (!Number.isInteger(Number(sets)) || Number(sets) < 1 || Number(sets) > 10000) return row('dose', '组数需核对');
    const workoutItem = createWorkoutItem({ itemId: identity.id, name: identity.name, spec: item.spec });
    const effective = resolveEffectiveDose(workoutItem);
    if (!effective.complete) return row('dose', '剂量待补充');
    const first = effective.dose.sets[0].common;
    const work = effective.dose.mode === 'timed-set' ? `${first.setDurationSec} 秒`
        : effective.dose.mode === 'repeated-hold' ? `${first.reps} 次 × ${first.holdSec} 秒`
            : `${first.reps} 次`;
    return row('ready', `${effective.dose.sets.length} 组 · ${work}${alt(item.spec) ? ' · 双侧' : ''}`, workoutItem);
}

function projectPlan(plan, meta, policy, context, hasPrescription) {
    const rows = (Array.isArray(plan.items) ? plan.items : []).filter(active).map((item) => projectPlanStudioTask(item, policy, context, hasPrescription));
    // Keep order within each phase; use the actual day's original order for runtime estimates.
    const next = rows.filter((row) => row.workoutItem);
    const compiled = next.length ? compileWorkout({ items: next.map((row) => row.workoutItem) }, { runId: 'plan-studio-preview' }) : null;
    if (compiled && !compiled.ok) {
        const invalid = new Set(compiled.errors.map((error) => error.itemId).filter(Boolean));
        for (const row of next) {
            if (!invalid.size || invalid.has(row.id)) {
                row.state = 'dose';
                row.detail = '训练参数需核对';
            }
        }
    }
    const planned = compiled?.ok ? compiled.estimate.lowerBoundSec : 0;
    const manual = compiled?.ok ? compiled.phases.filter((event) => event.kind === 'work' && event.completion === 'user').length : 0;
    return {
        id: String(plan.id), title: String(plan.title || meta?.label || '训练计划'), rows,
        lower: planned + manual * 2.5, upper: planned + manual * 4, approximate: Boolean(manual),
        // Existing continuous execution runs the whole unfinished queue; never skip a protected entry here.
        continuous: next.length > 1 && Boolean(compiled?.ok) && rows.every((r) => r.state === 'ready' || r.state === 'history')
    };
}

/**
 * Read only the seven visible dates. The final Rx check, lease, execution and any edits stay with their production owner.
 * @param {{data: any, policy?: any, date?: string, getAvailability?: (date: string) => ({rest?: boolean, minutes?: number}|undefined)}} input
 */
export function readPlanStudioWeek({ data, policy, date, getAvailability }) {
    const today = planToday(data);
    const selected = validDateKey(date) || today;
    const dayOfWeek = new Date(selected + 'T00:00:00Z').getUTCDay();
    const start = shiftPlanDate(selected, -((dayOfWeek + 6) % 7));
    const dates = WEEKDAYS.map((weekday, idx) => ({ weekday, key: shiftPlanDate(start, idx) }));
    const db = data?.db || {};
    const hasPrescription = Boolean((db.health?.rehabWeekly || db.rehabWeekly || db.rehabWeeklies || []).length || db.health?.prescriptionActions?.length);
    /** @type {Map<string, any[]>} */
    const byDate = new Map(dates.map(({ key }) => [key, []]));
    (Array.isArray(db.dailyPlans) ? db.dailyPlans : []).forEach((plan) => {
        if (active(plan)) byDate.get(plan.date)?.push(plan);
    });
    const days = dates.map(({ key, weekday }) => {
        const source = byDate.get(key) || [];
        const context = source.length && hasPrescription ? policy?.buildPlanPolicyContext?.({ db, targetDate: key }) : null;
        const plans = source.map((plan) => projectPlan(plan, data.planTypeMeta?.(plan.type), policy, context, hasPrescription));
        const rows = plans.flatMap((plan) => plan.rows);
        const pending = rows.filter((row) => ['dose', 'review', 'stale'].includes(row.state)).length;
        const stopped = rows.filter((row) => row.state === 'stopped').length;
        const done = rows.filter((row) => row.state === 'history' && row.detail === '已完成').length;
        const ready = rows.length - pending - stopped - rows.filter((row) => row.state === 'history').length;
        return {
            key, weekday, plans, pending, stopped, done, ready, count: rows.length, availability: getAvailability?.(key),
            lower: plans.reduce((sum, plan) => sum + plan.lower, 0),
            upper: plans.reduce((sum, plan) => sum + plan.upper, 0),
            approximate: plans.some((plan) => plan.approximate)
        };
    });
    return { today, selected, start, end: days[6].key, days };
}

export function plannedDuration({ lower = 0, upper = 0, approximate = false }) {
    if (!upper) return '';
    if (!approximate && upper < 60) return `${upper} 秒`;
    const min = Math.max(1, Math.round(lower / 60));
    const max = Math.max(1, Math.round(upper / 60));
    return `约 ${min === max ? min : `${min}–${max}`} 分钟`;
}
