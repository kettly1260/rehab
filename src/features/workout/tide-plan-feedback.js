import { createTrainingSheet, nodes, control } from './tide-training-sheet.js';

export function mountWorkoutPlanFeedback(view) {
    const { host, root } = view;
    const doc = root.ownerDocument;
    const make = nodes(doc);
    const id = 'tide-workout-plan-feedback';
    const nav = host.navStack;
    let current, panel;
    const remove = () => {
        if (!panel) return;
        panel.destroy();
        panel = current = null;
        if (root.classList.contains('active') && !host.workout?.isPlaying) view.old.play.focus({ preventScroll: true });
    };
    const bridge = {
        opened: () => Boolean(panel?.dialog.open),
        remove,
        routine(offer) {
            if (!root.classList.contains('active') || host.workout?.isPlaying || doc.querySelector('dialog[open]')) return false;
            import('./tide-plan-routine.js').then(m => m.showWorkoutRoutineOffer(view, offer))
                .catch(error => host.errorBus?.report?.('workout.tide.routine', error));
            return true;
        },
        present({ owner, task, feedback, choices }) {
            if (!root.classList.contains('active') || host.workout?.isPlaying || doc.querySelector('dialog[open]')) return false;
            current = owner;
            const close = () => owner.closePlanFeedback();
            const sheet = createTrainingSheet(doc, 'tw-info-sheet tw-stop-sheet', close, root, true);
            panel = sheet;
            sheet.dialog.id = id;
            sheet.dialog.dataset.testid = id;
            const note = make('p', 'tw-info-note', '先选本次体感再保存，也可以直接跳过。');
            note.id = 'tideTrainingScope';
            const form = make('div', 'tw-form');
            form.append(make('strong', '', '训练后体感'));
            const choicesRow = make('div', 'tw-form-pills');
            choicesRow.setAttribute('role', 'group');
            choicesRow.setAttribute('aria-label', '训练后体感');
            const save = control(make, '保存反馈', 'tw-stop-confirm', () => owner.savePlanFeedback());
            save.disabled = !choices.some(({ rpe }) => rpe === Number(feedback.rpe));
            for (const { rpe, label } of choices) {
                const chip = control(make, label, '', () => {
                    owner.selectPlanFeedback(rpe);
                    save.disabled = false;
                });
                chip.dataset.planRpe = String(rpe);
                chip.setAttribute('aria-pressed', String(Number(feedback.rpe) === rpe));
                choicesRow.append(chip);
            }
            form.append(choicesRow);
            const grid = make('div', 'tw-form-grid');
            const field = (label, element, key) => {
                const wrapper = make('label', '', label);
                element.id = 'planFeedback' + key;
                wrapper.append(element);
                grid.append(wrapper);
                return wrapper;
            };
            const pain = make('select');
            const score = feedback.painScore ?? feedback.painLevel ?? '';
            for (const value of ['', ...Array.from({ length: 11 }, (_, n) => String(n))]) {
                const option = make('option', '', value === '' ? '未记录' : value + '/10');
                option.value = value;
                pain.append(option);
            }
            pain.value = String(score);
            field('疼痛分数', pain, 'PainScore');
            const part = make('input');
            part.value = feedback.painPart || '';
            field('疼痛部位', part, 'PainPart');
            const memo = make('textarea');
            memo.rows = 2;
            memo.value = feedback.note || '';
            field('备注（可选）', memo, 'Note').className = 'tw-form-span';
            form.append(grid);
            const flags = [
                ['WantsContinue', '这个动作还想继续', feedback.wantsContinue !== false],
                ['NoIncrease', '不要再加量', feedback.noIncrease || feedback.dontIncrease],
                ['KeepNextTime', '下次保持这样', feedback.keepNextTime],
                ['Unsuitable', '这个动作不适合我', feedback.unsuitable]
            ];
            for (const [key, label, checked] of flags) {
                const row = make('label', 'tw-form-toggle');
                const check = make('input');
                check.type = 'checkbox';
                check.id = 'planFeedback' + key;
                check.checked = Boolean(checked);
                row.append(check, doc.createTextNode(label));
                form.append(row);
            }
            host.loadAppCss('65-tide-training-sheet').catch(error => host.errorBus?.report?.('workout.tide.feedback', error));
            sheet.show({
                title: '计划反馈 · ' + (task.name || '当前任务'),
                render(body, footer) {
                    body.append(note, form);
                    footer.append(save, control(make, '跳过', '', () => owner.skipPlanFeedback()));
                }
            });
            nav?.open?.('modal', id, () => owner.closePlanFeedbackInternal());
            return true;
        }
    };
    host.tideWorkoutPlanFeedback = bridge;
    return () => {
        if (current) {
            nav?.popType?.('modal', id);
            current.closePlanFeedbackInternal({ silent: true });
        }
        if (host.tideWorkoutPlanFeedback === bridge) delete host.tideWorkoutPlanFeedback;
    };
}
