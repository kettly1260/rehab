import { createTrainingSheet, nodes } from './tide-training-sheet.js';

export async function openWorkoutManualLog(view, trigger, paint) {
    const { host, root } = view;
    const doc = root.ownerDocument;
    const nav = host.navStack;
    const current = () => root.classList.contains('active') && !view.active &&
        !doc.querySelector('dialog[open]') && nav?.top?.()?.type !== 'modal';
    if (!current()) return;
    await Promise.all([host.loadAppCss('65-tide-training-sheet'), host.loadAppScript('health-exercise')]);
    if (!current()) return;
    host.data?.refreshModules?.();
    if (!host.data?.addStrengthLog) throw new Error('补录不可用');

    const id = 'tide-workout-manual-log';
    const make = nodes(doc);
    const fields = view.old.log;
    const home = fields.parentElement;
    const form = make('form');
    form.id = id + '-form';
    const save = fields.querySelector('[data-tw-form-primary]');
    const actions = save.parentElement;
    const history = save.nextElementSibling;
    const saveBefore = save.onclick;
    const historyBefore = history.onclick;
    const name = fields.querySelector('#slName');
    const grid = name.closest('.tw-form-grid');
    const labelFor = key => grid.querySelector('label[for="' + key + '"]');
    const type = make('span', 'tw-form-span tw-info-note', '类型 · 力量');
    grid.prepend(labelFor('slName'), type);
    labelFor('slName').classList.add('tw-form-span');
    grid.append(...['slSets', 'slReps', 'slWeight', 'slMinutes', 'slNote', 'slLibraryAction'].map(labelFor));
    labelFor('slNote').classList.add('tw-form-span');
    host.data.fillExerciseLibrarySelect?.(fields.querySelector('#slLibraryAction'), 'strength');
    name.required = true;
    for (const key of ['slSets', 'slReps', 'slMinutes', 'slWeight']) {
        const input = fields.querySelector('#' + key);
        input.min = key === 'slWeight' ? '0' : '1';
        input.required = key === 'slSets' || key === 'slReps';
    }
    let open = true, reviewing = false;
    const remove = () => {
        if (!open) return true;
        open = false;
        if (!reviewing) form.reset();
        name.setCustomValidity('');
        save.onclick = saveBefore;
        save.type = 'button';
        save.removeAttribute('form');
        history.onclick = historyBefore;
        fields.append(actions);
        type.remove();
        fields.classList.add('hidden');
        home.append(fields);
        sheet.destroy();
        view.dismissInfo = undefined;
        view.infoOnHub = undefined;
        if (root.classList.contains('active') && !view.active) trigger?.focus({ preventScroll: true });
        return true;
    };
    const close = () => nav?.requestClose?.('modal', id) || remove();
    const sheet = createTrainingSheet(doc, 'tw-info-sheet', close, root, true);
    sheet.dialog.id = id;
    sheet.dialog.dataset.testid = id;
    const note = make('p', 'tw-info-note', '补录已完成的力量训练，不会开启计时。');
    note.id = 'tideTrainingScope';
    save.type = 'submit';
    save.setAttribute('form', form.id);
    save.onclick = null;
    history.onclick = () => {
        const value = name.value.trim();
        if (!value) return name.reportValidity();
        reviewing = true;
        close();
        const reopen = () => openWorkoutManualLog(view, trigger, paint);
        const go = () => {
            if (current()) import('./tide-action-history.js')
                .then(module => module.showWorkoutActionHistory(view, value, reopen))
                .catch(error => host.errorBus?.report?.('workout.tide.action-history', error));
        };
        if (nav?._suppress) host.setTimeout(go, 140);
        else go();
    };
    form.oninput = () => name.setCustomValidity('');
    form.onsubmit = event => {
        event.preventDefault();
        if (!open) return;
        if (!name.value.trim()) {
            name.setCustomValidity('请输入动作名称');
            return name.reportValidity();
        }
        if (host.data?.addStrengthLog?.() === true) {
            close();
            paint();
        }
    };
    sheet.show({ title: '补录一次训练', render(body, footer) {
        fields.classList.remove('hidden');
        form.append(fields);
        body.append(note, form);
        footer.append(actions);
    } });
    nav?.open?.('modal', id, remove);
    view.infoOnHub = true;
    view.dismissInfo = () => { nav?.popType?.('modal', id); remove(); };
}
