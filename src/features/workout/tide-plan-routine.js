import { createTrainingSheet, nodes, control } from './tide-training-sheet.js';

export async function showWorkoutRoutineOffer(view, offer) {
    const { host, root } = view;
    const { plan, completion, current } = offer;
    const doc = root.ownerDocument;
    const make = nodes(doc);
    const nav = host.navStack;
    const id = 'tide-workout-plan-routine';
    const allowed = () => root.classList.contains('active') && !view.active && current() &&
        nav?.top?.()?.type !== 'modal' && !doc.querySelector('dialog[open]');
    if (!allowed()) return;
    await host.loadAppCss('65-tide-training-sheet');
    if (!allowed()) return;
    let open = true;
    const remove = () => {
        if (!open) return true;
        open = false;
        sheet.destroy();
        view.infoOnHub = view.dismissInfo = undefined;
        if (root.classList.contains('active') && !view.active) view.old.play.focus({ preventScroll: true });
        return true;
    };
    const close = () => nav?.requestClose?.('modal', id) || remove();
    const dismiss = () => { nav?.popType?.('modal', id); remove(); };
    const sheet = createTrainingSheet(doc, 'tw-info-sheet tw-stop-sheet', close, root, true);
    sheet.dialog.id = id;
    const note = make('p', 'tw-info-note', `今日计划已完成 ${completion.done} / ${completion.total} 项。保存后可从方案库复用。`);
    note.id = 'tideTrainingScope';
    const save = control(make, '默认存', 'tw-stop-confirm', () => {
        const value = name.value.trim();
        if (!fields.hidden && !value) {
            name.setCustomValidity('请输入方案名称');
            return name.reportValidity();
        }
        dismiss();
        offer.save(fields.hidden ? '' : value);
    });
    const fields = make('div', 'tw-form-grid');
    fields.hidden = true;
    const label = make('label', 'tw-form-span', '方案名称');
    const name = make('input');
    name.required = true;
    name.oninput = () => name.setCustomValidity('');
    name.value = `${plan.title || '训练计划'} ${plan.date}`;
    label.append(name);
    fields.append(label);
    const rename = control(make, '改名后存', '', () => {
        fields.hidden = false;
        save.textContent = '保存方案';
        name.focus();
        name.select();
    });
    const no = control(make, '不用', '', () => { dismiss(); offer.dismiss(); });
    no.dataset.planSaveDismiss = '';
    sheet.show({
        title: '保存为方案',
        render(body, footer) { body.append(note, fields); footer.append(save, rename, no); }
    });
    nav?.open?.('modal', id, remove);
    view.infoOnHub = true;
    view.dismissInfo = dismiss;
}
