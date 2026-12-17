import { createTrainingSheet, nodes, control } from './tide-training-sheet.js';

export async function showWorkoutRecovery(view, trigger, paint) {
    const { host, root } = view;
    const doc = root.ownerDocument;
    const nav = host.navStack;
    const state = host.workoutState;
    const current = () => root.classList.contains('active') && !view.active;
    const allowed = () => current() && !doc.querySelector('dialog[open]') && nav?.top?.()?.type !== 'modal';
    if (!allowed()) return;
    await host.loadAppCss('65-tide-training-sheet');
    if (!allowed()) return;
    const snapshot = state?.readJournal?.();
    if (!state?.isRecoverableJournal?.(snapshot)) return paint();
    const active = () => host.workoutTabLock?.getActiveForeignLock?.() || host.trainingRuntime?.getActiveForeignLock?.();
    const foreign = active();
    const runId = state.recoveryRunId(snapshot);
    const id = 'tide-workout-recovery';
    const make = nodes(doc);
    let open = true;
    const remove = () => {
        if (!open) return true;
        open = false;
        sheet.destroy();
        view.dismissInfo = view.infoOnHub = undefined;
        if (current()) trigger.focus({ preventScroll: true });
        return true;
    };
    const close = () => nav?.requestClose?.('modal', id) || remove();
    const dismiss = () => { nav?.popType?.('modal', id); remove(); };
    const execute = async intent => {
        if (!open || !current()) return;
        dismiss();
        try {
            const result = await state.restoreIfNeeded({ intent, runId, updatedAt: snapshot.updatedAt });
            if (result === false && current()) host.toast?.show?.('会话已变化，请重新打开恢复详情。', 'info');
        } catch (error) {
            host.errorBus?.report?.('workout.tide.recovery', error);
            if (current()) host.toast?.show?.('未能处理未完成会话，请重试。', 'info');
        }
        paint();
    };
    const sheet = createTrainingSheet(doc, 'tw-info-sheet tw-stop-sheet', close);
    sheet.dialog.id = id;
    sheet.dialog.dataset.testid = id;
    const seconds = Number(snapshot.totalSec) || 0;
    const elapsed = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
    const label = snapshot.mode === 'cardio' ? '有氧训练' : '力量训练';
    const note = make('p', 'tw-info-excerpt', label + ' · 已进行 ' + elapsed +
        (foreign ? '。另一个标签页正在运行，不能在这里丢弃。' : '。丢弃只清除本次未完成会话。'));
    note.id = 'tideTrainingScope';
    sheet.show({
        title: '恢复未完成的训练',
        render(body, footer) {
            body.append(note);
            if (foreign) {
                footer.append(control(make, '查看接管选项', 'tw-stop-confirm', () => {
                    dismiss();
                    const owner = active();
                    if (owner && owner.tabId === foreign.tabId && owner.epoch === foreign.epoch &&
                        state.recoveryRunId(state.readJournal()) === runId) state.restoreIfNeeded();
                    else paint();
                }), control(make, '返回', '', close));
            } else footer.append(control(make, '继续这次训练', 'tw-stop-confirm', () => execute('resume')),
                control(make, '丢弃未完成会话', '', () => execute('discard')));
        }
    });
    nav?.open?.('modal', id, remove);
    view.infoOnHub = true;
    view.dismissInfo = dismiss;
}
