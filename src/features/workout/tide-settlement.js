import { createTrainingSheet, nodes, control } from './tide-training-sheet.js';

const RPE_VALUES = [6, 7, 8, 9, 10];
const PAIN_VALUES = [0, 1, 2, 3, 4, 5];
const NOTE_LIMIT = 4000;
const isReceipt = (record, runId) => record?.id && !record.deleted && !record.deletedAt &&
    record.finalizeId === runId && !record.planId && !record.__planCtx && !record.cardio;

export function findWorkoutReceipt(data, runId) {
    if (typeof runId !== 'string' || !runId.trim()) return null;
    const history = data?.db?.history || [];
    const candidates = history.filter(record => record?.finalizeId === runId && !record.deleted && !record.deletedAt);
    if (candidates.length !== 1 || !isReceipt(candidates[0], runId)) return null;
    return history.filter(record => record?.id === candidates[0].id).length === 1 ? candidates[0] : null;
}

export function feedbackFromWorkoutReceipt(record) {
    const entry = record?.settlementFeedback;
    return {
        rpe: RPE_VALUES.includes(entry?.rpe) ? entry.rpe : null,
        pain: PAIN_VALUES.includes(entry?.pain) ? entry.pain : null,
        note: typeof entry?.note === 'string' ? entry.note : ''
    };
}

const sameFeedback = (a, b) => a.rpe === b.rpe && a.pain === b.pain && a.note === b.note;
const sameReceipt = (record, identity) => isReceipt(record, identity.finalizeId) && record.id === identity.id &&
    record.sessionId === identity.sessionId && record.updatedAt === identity.updatedAt;

export function workoutReceiptWithFeedback(record, identity, feedback, now = Date.now()) {
    if (!sameReceipt(record, identity) ||
        !(feedback.rpe === null || RPE_VALUES.includes(feedback.rpe)) ||
        !(feedback.pain === null || PAIN_VALUES.includes(feedback.pain)) ||
        typeof feedback.note !== 'string' || feedback.note.length > NOTE_LIMIT ||
        sameFeedback(feedback, feedbackFromWorkoutReceipt(record))) return null;
    const updatedAt = Math.max(now, (Number(record.updatedAt) || 0) + 1);
    return {
        ...record, updatedAt,
        settlementFeedback: { ...feedback },
        __fieldUpdatedAt: { ...record.__fieldUpdatedAt, settlementFeedback: new Date(updatedAt).toISOString() }
    };
}

export async function saveWorkoutSettlementFeedback(data, identity, feedback, current) {
    const permitted = () => current() && data?._readyState === 'ready' && sameReceipt(findWorkoutReceipt(data, identity.finalizeId), identity);
    if (!permitted()) return null;
    // Let the just-completed training's existing save finish. Do not start
    // another whole-history snapshot write just to change feedback.
    if (data._pendingPersistPromise) await data._pendingPersistPromise;
    if (!permitted()) return null;
    const store = data.history?.store;
    if (typeof store?.updateExistingHistory !== 'function') throw new Error('当前存储无法安全更新这一条训练记录。');
    const updated = await store.updateExistingHistory(identity.id, stored =>
        permitted() ? workoutReceiptWithFeedback(stored, identity, feedback) : null);
    if (!updated) return null;
    const history = data.db?.history;
    const active = findWorkoutReceipt(data, identity.finalizeId);
    if (sameReceipt(active, identity)) {
        const index = history.indexOf(active);
        if (index >= 0) history[index] = updated;
    }
    return updated;
}

export function workoutSettlementCoachDraft(record, dayKey, stats, feedback) {
    if (!record || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return '';
    const actionNames = (record.actions || []).map(action => action?.name).filter(Boolean).slice(0, 5).join('、');
    const parts = [stats, feedback.rpe === null ? '' : 'RPE ' + feedback.rpe,
        feedback.pain === null ? '' : '疼痛 ' + feedback.pain + '/10'].filter(Boolean);
    return `请复盘我在 ${dayKey} 完成的这次训练${actionNames ? '（' + actionNames + '）' : ''}${parts.length ? '：' + parts.join('，') : ''}。后续恢复要注意什么？`;
}

export async function showWorkoutSettlement(view, runId, current) {
    const { host, root } = view;
    const doc = root.ownerDocument;
    const nav = host.navStack;
    const id = 'tide-workout-summary';
    const allowed = () => current() && !view.active && root.classList.contains('active') &&
        nav?.top?.()?.type !== 'modal' && !doc.querySelector('dialog[open]') && view.summaryRunId !== runId;
    const receipt = () => findWorkoutReceipt(host.data, runId);
    if (!allowed() || !receipt()) return;
    await host.loadAppCss('65-tide-training-sheet');
    const record = receipt();
    if (!allowed() || !record) return;
    const make = nodes(doc);
    let open = true;
    let saving = false;
    const remove = () => {
        if (!open) return true;
        open = false;
        sheet.destroy();
        view.dismissInfo = view.infoOnHub = undefined;
        if (current() && root.classList.contains('active') && !view.active) view.old.play.focus({ preventScroll: true });
        return true;
    };
    const close = () => !saving && (nav?.requestClose?.('modal', id) || remove());
    const dismiss = () => { nav?.popType?.('modal', id); remove(); };
    const sheet = createTrainingSheet(doc, 'tw-info-sheet tw-stop-sheet tw-settlement-sheet', close, doc.body, true);
    sheet.dialog.id = id;
    sheet.dialog.dataset.testid = id;
    view.summaryRunId = runId;
    const seconds = Math.max(0, Math.floor(Number(record.duration) || 0));
    const elapsed = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
    const note = make('p', 'tw-info-note', record.manualStop ? '本次训练已结束，记录已生成。' : '本次训练已完成，记录已生成。');
    note.id = 'tideTrainingScope';
    const stats = `用时 ${elapsed} · 已记 ${record.actualSets?.length || 0} 组`;
    const metrics = make('p', 'tw-info-excerpt', stats);
    const list = make('ul', 'tw-info-list');
    for (const action of record.actions || []) if (action?.name) list.append(make('li', 'tw-info-row', action.name));
    const savedFeedback = feedbackFromWorkoutReceipt(record);
    const feedback = { ...savedFeedback };
    const identity = { id: record.id, finalizeId: runId, sessionId: record.sessionId, updatedAt: record.updatedAt };
    const canSave = () => open && sheet.dialog.open && current() && !view.active && root.classList.contains('active');
    const form = make('div', 'tw-settlement-form');
    const status = make('p', 'tw-info-note tw-settlement-status');
    status.setAttribute('role', 'status');
    const save = control(make, '保存反馈', 'tw-stop-confirm', async () => {
        if (saving || !canSave() || sameFeedback(feedback, savedFeedback)) return;
        saving = true;
        updateButtons();
        try {
            const updated = await saveWorkoutSettlementFeedback(host.data, identity, { ...feedback }, canSave);
            saving = false;
            if (!open) return;
            if (!updated) {
                status.textContent = '训练记录已变化，当前反馈未保存。请返回训练记录核对。';
                updateButtons();
                return;
            }
            host.toast?.show?.('训练反馈已保存', 'success');
            close();
        } catch (error) {
            saving = false;
            if (!open) return;
            host.errorBus?.report?.('workout.tide.settlement-feedback', error);
            status.textContent = '未能安全保存反馈。原训练记录未被此操作覆盖。';
            updateButtons();
        }
    });
    const coachDay = record.dayKey || host.data?.historyDayKey?.(record);
    const coach = control(make, '围绕本次训练问 AI 教练', '', async () => {
        if (saving || !canSave() || !sameReceipt(receipt(), identity)) return;
        const draft = workoutSettlementCoachDraft(record, coachDay, stats, feedback);
        if (!draft || typeof host.appRoute?.apply !== 'function') return;
        dismiss();
        if (!(await host.appRoute.apply({ page: 'ai-coach' }))) return;
        const input = doc.getElementById('advicePrompt');
        if (input && 'value' in input && typeof input.value === 'string' && !input.value.trim()) {
            input.value = draft;
            host.data?.onAdvicePromptInput?.(input);
            input.focus({ preventScroll: true });
        } else if (input) {
            host.toast?.show?.('已保留教练里的原草稿，未替换。', 'info');
        }
    });
    coach.hidden = !workoutSettlementCoachDraft(record, coachDay, stats, feedback);
    const records = control(make, '查看训练记录', '', () => {
        if (saving) return;
        dismiss();
        host.appRoute?.apply?.({ page: 'records', healthView: 'training' });
    });
    const skip = control(make, '完成', '', close);
    skip.title = '关闭，不保存反馈';
    function updateButtons() {
        save.disabled = saving || sameFeedback(feedback, savedFeedback);
        skip.disabled = records.disabled = coach.disabled = saving;
        form.querySelectorAll('button, textarea').forEach(element => { element.toggleAttribute('disabled', saving); });
    }
    const group = (label, values, key, format) => {
        const box = make('fieldset');
        box.append(make('legend', '', label));
        const choices = make('div', 'tw-settlement-chips');
        for (const score of values) {
            const chip = control(make, format(score), '', () => {
                feedback[key] = feedback[key] === score ? null : score;
                for (const entry of choices.querySelectorAll('button')) {
                    entry.setAttribute('aria-pressed', String(Number(entry.dataset.score) === feedback[key]));
                }
                updateButtons();
            });
            chip.dataset.score = String(score);
            chip.setAttribute('aria-pressed', String(feedback[key] === score));
            choices.append(chip);
        }
        box.append(choices);
        form.append(box);
    };
    group('训练后主观强度', RPE_VALUES, 'rpe', score => 'RPE ' + score);
    group('训练后疼痛反馈', PAIN_VALUES, 'pain', score => score + ' 分');
    const memoLabel = make('label', '', '备注（可选）');
    const memo = make('textarea');
    memo.rows = 2;
    memo.maxLength = NOTE_LIMIT;
    memo.value = savedFeedback.note;
    memo.oninput = () => { feedback.note = memo.value; updateButtons(); };
    memoLabel.append(memo);
    form.append(memoLabel);
    updateButtons();
    sheet.show({
        title: '训练结算',
        render(body, footer) {
            body.append(note, metrics, form, status, list);
            footer.append(save, coach, records, skip);
        }
    });
    nav?.open?.('modal', id, remove);
    view.infoOnHub = true;
    view.dismissInfo = dismiss;
}
