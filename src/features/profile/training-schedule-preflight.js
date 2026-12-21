// @ts-expect-error TypeScript does not resolve browser query-pinned ESM; bump-version checks the exact URL.
import * as browserDose from '../../../training-dose-pure.js?v=536';
import { compileWorkout } from '../../../training-compiler-pure.js';
import { LOCAL_SCHEDULE_GOALS, readTrainingScheduleSettings, TRAINING_SCHEDULE_LOCK } from './training-schedule-settings.js';

/** @type {typeof import('../../../training-dose-pure.js')} */
const { createWorkoutItem, grantLocalRiskAcknowledgement } = browserDose;

// See the actual final candidate, not the model's first draft. Only new tasks from
// this preview get preview-only credit; no attribution is written into legacy data.
export function checkTrainingSchedule(change, settings, selected) {
    const selectedIds = new Set(selected);
    if (selected.some((id) => !settings?.goals.some((goal) => goal.id === id && goal.state === 'active'))) {
        return { ok: false, message: '有选中的目标未启用，请重新检查。' };
    }
    const credits = new Map([...selectedIds].map((id) => [id, 0]));
    for (const date of change.dates) {
        const day = settings?.availability.find((entry) => entry.date === date);
        const plans = change.planned.filter((plan) => plan.date === date);
        const active = (plan) => (plan.items || []).filter((item) => !item.deleted);
        const rx = new Set(plans.flatMap(active).map((item) => item.prescriptionActionId).filter(Boolean));
        if (change.before.filter((plan) => plan.date === date).flatMap(active).some((item) =>
            item.prescriptionActionId && !rx.has(item.prescriptionActionId))) {
            return { ok: false, message: `${date} 仍有原处方动作需要保留，本批计划未保存。` };
        }
        const newIds = new Set(change.candidateIds);
        const sessions = plans.map((plan) => active(plan).filter((item) => item.status !== 'done' && item.status !== 'skipped'))
            .filter((items) => items.length > 0);
        if (sessions.length && (day?.rest || day?.minutes === 0)) {
            return { ok: false, message: `${date} 已设为${day.rest ? '休息日' : '可用 0 分钟'}，本批计划未保存，原处方保留。` };
        }
        let seconds = 0;
        let unknown = false;
        for (const items of sessions) {
            if (items.some((item) => newIds.has(item.id))) {
                for (const [id, count] of credits) credits.set(id, count + 1);
            }
            if (day?.minutes === undefined) continue;
            const workoutItems = items.map((item) => {
                const workoutItem = createWorkoutItem({ ...item, itemId: item.id });
                return item.userConfirmed === true && item.requiresUserConfirm
                    ? grantLocalRiskAcknowledgement(workoutItem) : workoutItem;
            });
            const result = compileWorkout({ items: workoutItems, executionMode: 'continuous' }, { runId: 'schedule-preflight' });
            unknown ||= !result.ok || result.estimate.exactSec === null;
            if (result.ok) seconds += result.estimate.lowerBoundSec;
        }
        if (day?.minutes !== undefined && seconds > day.minutes * 60) {
            return { ok: false, message: `${date} 至少超出 ${Math.ceil((seconds - day.minutes * 60) / 60)} 分钟，本批计划未保存，原处方保留。` };
        }
        if (unknown) return { ok: false, message: `${date} 有动作时长无法确认，暂不能核对时间，本批计划未保存。` };
    }
    return { ok: true, credits };
}

export function mountTrainingSchedulePreflight(data, button, panel, host = globalThis) {
    const issue = (message) => data.setPlanAiPreviewIssue?.(message);
    const opening = readTrainingScheduleSettings(host.localStorage);
    const root = host.document.createElement('fieldset');
    root.dataset.solPreviewGoals = '';
    const activeGoals = LOCAL_SCHEDULE_GOALS.filter(({ id }) => opening.settings?.goals.some((goal) =>
        goal.id === id && goal.state === 'active'));
    root.innerHTML = `<legend>本次训练目标（只用于本次审核）</legend>
        <p>按此设备已保存的可用时间审核；还不会建立长期目标统计。</p>
        ${activeGoals.map(({ id, label }) => `<label><input type="checkbox" value="${id}"> ${label}</label>`).join('')}`;
    panel.prepend(root);
    const draftFingerprint = () => JSON.stringify([...panel.querySelectorAll('input,select')].map((control) => [
        control.value, control instanceof HTMLInputElement && control.checked
    ]));
    button.onclick = async () => {
        if (button.disabled) return;
        button.disabled = true;
        const draftAtClick = draftFingerprint();
        try {
            if (typeof host.navigator.locks?.request !== 'function') {
                issue('此浏览器无法安全核对本机设置，本批计划未保存。');
                return;
            }
            await host.navigator.locks.request(TRAINING_SCHEDULE_LOCK, () => {
                if (!button.isConnected) return;
                if (draftAtClick !== draftFingerprint()) {
                    issue('等待期间计划有改动，请核对后重新确认。');
                    return;
                }
                const current = readTrainingScheduleSettings(host.localStorage);
                if (current.state === 'invalid' || current.revision !== opening.revision) {
                    issue('本机设置有变更或无法读取。请重新打开计划预览核对后再保存。');
                    return;
                }
                const selected = [...root.querySelectorAll('input:checked')].map((input) => /** @type {HTMLInputElement} */ (input).value);
                if (current.state === 'unset') {
                    return data.confirmPlanAiPlans(button.dataset.force === 'true');
                }
                return data.confirmPlanAiPlans({
                    forceUserPlanOverwrite: button.dataset.force === 'true',
                    checkLocalSchedule: (change) => checkTrainingSchedule(change, current.settings, selected),
                    localScheduleSummary: (result) => {
                        const labels = activeGoals.flatMap(({ id, label }) => {
                            const count = result?.credits?.get(id) || 0;
                            return count ? [`${label} ${count} 次`] : [];
                        });
                        return labels.length ? `训练计划已保存；本次审核：${labels.join('、')}` : '';
                    }
                });
            });
        } catch {
            issue('无法核对本机设置，本批计划未保存。');
        } finally { button.disabled = false; }
    };
    button.disabled = false;
}
