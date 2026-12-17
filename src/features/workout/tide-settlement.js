import { createTrainingSheet, nodes, control } from './tide-training-sheet.js';

export async function showWorkoutSettlement(view, runId, current) {
    const { host, root } = view;
    const doc = root.ownerDocument;
    const nav = host.navStack;
    const id = 'tide-workout-summary';
    const allowed = () => current() && !view.active && root.classList.contains('active') &&
        nav?.top?.()?.type !== 'modal' && !doc.querySelector('dialog[open]') && view.summaryRunId !== runId;
    const receipt = () => host.data?.db?.history?.find(record =>
        !record?.deleted && record?.finalizeId === runId && !record.planId && !record.__planCtx && !record.cardio);
    if (!allowed() || !receipt()) return;
    await host.loadAppCss('65-tide-training-sheet');
    const record = receipt();
    if (!allowed() || !record) return;
    const make = nodes(doc);
    let open = true;
    const remove = () => {
        if (!open) return true;
        open = false;
        sheet.destroy();
        view.dismissInfo = view.infoOnHub = undefined;
        if (current() && root.classList.contains('active') && !view.active) view.old.play.focus({ preventScroll: true });
        return true;
    };
    const close = () => nav?.requestClose?.('modal', id) || remove();
    const dismiss = () => { nav?.popType?.('modal', id); remove(); };
    const sheet = createTrainingSheet(doc, 'tw-info-sheet tw-stop-sheet', close);
    sheet.dialog.id = id;
    sheet.dialog.dataset.testid = id;
    view.summaryRunId = runId;
    const seconds = Math.max(0, Math.floor(Number(record.duration) || 0));
    const elapsed = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
    const note = make('p', 'tw-info-note', record.manualStop ? '本次训练已结束，记录已生成。' : '本次训练已完成，记录已生成。');
    note.id = 'tideTrainingScope';
    const metrics = make('p', 'tw-info-excerpt', `用时 ${elapsed} · 已记 ${record.actualSets?.length || 0} 组`);
    const list = make('ul', 'tw-info-list');
    for (const action of record.actions || []) if (action?.name) list.append(make('li', 'tw-info-row', action.name));
    sheet.show({
        title: '训练结算',
        render(body, footer) {
            body.append(note, metrics, list);
            footer.append(control(make, '完成', 'tw-stop-confirm', close), control(make, '查看训练记录', '', () => {
                dismiss();
                host.appRoute?.apply?.({ page: 'records', healthView: 'training' });
            }));
        }
    });
    nav?.open?.('modal', id, remove);
    view.infoOnHub = true;
    view.dismissInfo = dismiss;
}
