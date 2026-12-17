import { createTrainingSheet, nodes, control } from './tide-training-sheet.js';
export { createTrainingSheet };

export function drawWorkoutBatch(content, footer, { preview, cancel, apply }) {
    const make = nodes(content.ownerDocument);
    const note = make('p', 'tw-info-note', '只改勾选的字段。不兼容的动作保持原样，休息 0 秒是有效值。');
    note.id = 'tideTrainingScope';
    const fields = make('div', 'tb-fields');
    const rows = [];
    for (const [key, label, min, value] of [
        ['restAfterSetSec', '修改组间休息（秒）', 0, 45],
        ['restAfterItemSec', '修改动作间休息（秒）', 0, 60],
        ['reps', '修改每组次数（仅计次模式）', 1, 10]
    ]) {
        const line = make('label');
        const check = make('input');
        check.type = 'checkbox';
        check.dataset.bMask = key;
        line.append(check, make('span', '', String(label)));
        const input = make('input');
        input.type = 'number';
        input.min = String(min);
        input.step = key === 'reps' ? '1' : 'any';
        input.value = String(value);
        input.dataset.bVal = key;
        input.setAttribute('aria-label', String(label));
        input.required = true;
        input.hidden = true;
        check.onchange = () => { input.hidden = !check.checked; draw(); };
        input.oninput = () => draw();
        fields.append(line, input);
        rows.push({ key, check, input });
    }
    const result = make('div', 'tw-info-excerpt');
    result.setAttribute('aria-live', 'polite');
    const submit = control(make, '应用批量修改', 'tw-stop-confirm', () => {
        const outcome = draw();
        if (outcome && !apply(outcome)) {
            result.textContent = '清单已变更，关闭后重新打开批量编辑。';
            submit.disabled = true;
        }
    });
    submit.dataset.bApply = '';
    function draw() {
        const mask = Object.fromEntries(rows.map(row => [row.key, row.check.checked]));
        const selected = rows.filter(row => row.check.checked);
        const ready = selected.length > 0 && selected.every(row => row.input.validity.valid);
        const resultPreview = ready ? preview(mask, Object.fromEntries(rows.map(row => [row.key, row.input.valueAsNumber]))) : null;
        const count = resultPreview?.compatible.length || 0;
        submit.disabled = !count;
        result.textContent = ready ? `将更新 ${count} 项` : selected.length ? '请填写有效的组次或休息秒数。' : '请先勾选需要修改的字段。';
        for (const item of resultPreview?.incompatible || []) result.append(make('p', 'tb-skip', `保留 ${item.name}：${item.reasons.join('；')}`));
        return count ? resultPreview : null;
    }
    content.append(note, fields, result);
    footer.append(submit, control(make, '取消', '', cancel));
    draw();
}
