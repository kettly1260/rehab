import { createTrainingSheet, nodes } from './tide-training-sheet.js';

export async function openWorkoutSetup(view, trigger, key) {
    const { host, root, old } = view;
    const doc = root.ownerDocument;
    const nav = host.navStack;
    const id = 'tide-workout-setup';
    const current = () => root.classList.contains('active') && !view.active &&
        !doc.querySelector('dialog[open]') && nav?.top?.()?.type !== 'modal';
    if (!current()) return;
    await host.loadAppCss('65-tide-training-sheet');
    if (!current()) return;
    const fields = old[key];
    const home = fields.parentElement;
    const make = nodes(doc);
    const note = make('p', 'tw-info-note', '只编辑自由训练，不会修改当前处方。');
    note.id = 'tideTrainingScope';
    let open = true;
    const remove = () => {
        if (!open) return true;
        open = false;
        home.append(fields);
        sheet.destroy();
        view.infoOnHub = undefined;
        view.dismissInfo = undefined;
        if (root.classList.contains('active') && !view.active) trigger.focus({ preventScroll: true });
        return true;
    };
    const close = () => nav?.requestClose?.('modal', id) || remove();
    const sheet = createTrainingSheet(doc, 'tw-info-sheet', close, root, true);
    sheet.dialog.id = id;
    sheet.dialog.dataset.testid = id;
    sheet.show({
        title: key === 'routine' ? '存为个人方案' : '手动配置动作',
        render(body) { body.append(note, fields); }
    });
    nav?.open?.('modal', id, remove);
    view.infoOnHub = true;
    view.dismissInfo = () => { nav?.popType?.('modal', id); remove(); };
}
