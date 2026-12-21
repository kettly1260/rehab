import { createTrainingSheet, nodes, control } from './tide-training-sheet.js';

export async function openWorkoutStop(view, trigger, runId, { tray = false, cardio = false } = {}) {
    const { host, root } = view;
    const workout = host.workout;
    const doc = root.ownerDocument;
    const nav = host.navStack;
    const id = 'tide-workout-info';
    const current = () => (tray ? !view.bar.hidden : root.classList.contains('active') && view.active && !view.minimized) &&
        (!host.workoutTabLock || host.workoutTabLock.hasOwnership?.()) &&
        (cardio ? host.cardio?.isRunning && runId === host.cardio.runId
            : workout?.isPlaying && runId === (host.trainingRuntime?.getSession?.()?.runId || workout._legacyRunId));
    const canOpen = () => current() && !doc.querySelector('dialog[open]') && nav?.top?.()?.type !== 'modal';
    if (!canOpen()) return;
    await host.loadAppCss('65-tide-training-sheet');
    if (!canOpen()) return;
    const make = nodes(doc);
    let open = true;
    const remove = () => {
        if (!open) return true;
        open = false;
        sheet.destroy();
        view.closeInfo = view.dismissInfo = view.infoOnHub = undefined;
        if (current()) trigger.focus({ preventScroll: true });
        return true;
    };
    const close = () => nav?.requestClose?.('modal', id) || remove();
    const sheet = createTrainingSheet(doc, 'tw-info-sheet tw-stop-sheet', close);
    sheet.dialog.id = id;
    sheet.dialog.dataset.testid = 'tide-workout-stop';
    sheet.dialog.dataset.workoutRunDetail = 'true';
    const elapsed = Math.max(0, Math.floor(workout.totalSec || 0));
    const elapsedText = String(Math.floor(elapsed / 60)).padStart(2, '0') + ':' + String(elapsed % 60).padStart(2, '0');
    const note = make('p', 'tw-info-note', '已训练 ' + elapsedText +
        '。' + (workout.planContext ? '已完成的组数会计入计划。' : '') + '不足 20 秒的手动结束不写入训练历史。');
    note.id = 'tideTrainingScope';
    const dismiss = () => { nav?.popType?.('modal', id); remove(); };
    const confirm = control(make, '确认结束', 'tw-stop-confirm', () => {
        if (!open || !current()) { close(); return; }
        // Settlement can open plan feedback immediately, so do not race a pending history rewind.
        dismiss();
        if (cardio) host.cardio.stop();
        else workout.stop(null, { confirmedRunId: runId });
    });
    sheet.show({
        title: '结束本次训练？',
        render(body, footer) {
            body.append(note);
            footer.append(confirm, control(make, '继续训练', '', close));
        }
    });
    nav?.open?.('modal', id, remove);
    view.infoOnHub = tray;
    view.closeInfo = close;
    view.dismissInfo = dismiss;
}
