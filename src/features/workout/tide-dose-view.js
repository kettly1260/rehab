// DoseV2 view only. The caller still parses, validates and commits every edit.
import { nodes, control } from './tide-training-sheet.js';

export { createTrainingSheet } from './tide-training-sheet.js';

export function drawDoseForm(container, config) {
    const { state, scopeMode, lock, labels, formatRest, risk, scopeLabel } = config;
    const make = nodes(container.ownerDocument);
    const win = container.ownerDocument.defaultView;
    const data = state.working.dose;
    const mode = data.mode || 'manual-reps';
    const sets = data.sets;
    const s0 = sets[0];
    const c0 = s0.common || {};
    const root = make('section', 'td-form');
    root.dataset.testid = 'training-dose-editor';
    const scope = make('p', 'td-scope', scopeLabel);
    scope.id = 'tideTrainingScope';
    const scroll = container.scrollTop;
    const active = container.ownerDocument.activeElement;
    const choice = active?.dataset?.doseChoice;
    const selectedChoice = active?.value;
    root.append(scope);
    if (state.errorMsg) {
        const error = make('p', 'td-error tu-error-banner', state.errorMsg);
        error.setAttribute('role', 'alert');
        root.append(error);
    }

    const grid = (...children) => {
        const group = make('div', 'td-grid');
        group.append(...children);
        return group;
    };
    let controlId = 0;
    const named = (label, inner) => {
        const field = make('div', 'td-field');
        const caption = make('label', '', label);
        const input = inner.matches('input,textarea') ? inner : inner.querySelector('input');
        input.id = 'tideDoseInput' + ++controlId;
        caption.htmlFor = input.id;
        field.append(caption, inner);
        return field;
    };
    const item = (label, key, value, multiline = false) => {
        const input = make(multiline ? 'textarea' : 'input');
        if (multiline) input.rows = 2;
        else input.type = 'text';
        input.dataset.itemField = key;
        input.value = value ?? '';
        return named(label, input);
    };
    const number = (label, key, value, opts = {}) => {
        const { min = 0, step = 1, max, at, disabled = false, stepper, override, hint = '' } = opts;
        const input = make('input');
        input.type = 'number'; input.inputMode = step === 1 ? 'numeric' : 'decimal';
        input.min = String(min); input.step = String(step);
        if (max != null) input.max = String(max);
        input.value = value ?? ''; input.disabled = disabled;
        input.placeholder = hint || '待填写';
        if (override) input.dataset.sideOverride = override;
        else input.dataset.doseField = key;
        if (at != null) input.dataset.setIdx = String(at);
        let inner = input;
        if (stepper) {
            inner = make('span', 'td-stepper');
            const move = (delta) => control(make, delta < 0 ? '−' : '+', '', () => {
                if (input.value === '' || input.disabled) return;
                if (delta < 0) input.stepDown();
                else input.stepUp();
                input.dispatchEvent(new win.Event('input', { bubbles: true }));
            });
            const minus = move(-1);
            const plus = move(1);
            minus.setAttribute('aria-label', '减少' + label);
            plus.setAttribute('aria-label', '增加' + label);
            const sync = () => {
                minus.disabled = disabled || input.value === '' || Number(input.value) <= min;
                plus.disabled = disabled || input.value === '' || (max != null && Number(input.value) >= max);
            };
            input.addEventListener('input', sync);
            sync();
            inner.append(minus, input, plus);
        }
        const field = named(label, inner);
        const issue = state.fieldErrors[(at == null ? '' : 'sets.' + at + '.') + key]
            || state.fieldErrors[key === 'setCount' ? 'sets' : key];
        if (issue) { input.setAttribute('aria-invalid', 'true'); field.append(make('small', 'td-error', issue)); }
        return field;
    };
    const checkbox = (label, prop, checked, disabled = false) => {
        const row = make('label', 'td-check');
        const input = make('input');
        input.type = 'checkbox';
        input.setAttribute(prop, '');
        input.disabled = disabled;
        input.checked = checked;
        row.append(input, make('span', '', label));
        return row;
    };
    const options = (label, key, values, initial, type = 'dose', at = null, disabled = false) => {
        const group = make('div', 'td-field');
        group.append(make('span', '', label));
        const source = make('select');
        source.hidden = true;
        if (type === 'item') source.dataset.itemField = key;
        else source.dataset.doseField = key;
        if (at != null) source.dataset.setIdx = String(at);
        const chips = make('div', 'td-chips');
        chips.setAttribute('role', 'group');
        chips.setAttribute('aria-label', label);
        for (const [id, label] of Object.entries(values)) {
            const option = make('option', '', label);
            option.value = id; source.append(option);
            const chip = control(make, label, '', () => {
                source.value = id;
                for (const sibling of chips.children) sibling.setAttribute('aria-pressed', String(sibling === chip));
                source.dispatchEvent(new win.Event('input', { bubbles: true }));
                source.dispatchEvent(new win.Event('change', { bubbles: true }));
            });
            chip.value = id;
            chip.dataset.doseChoice = key;
            chip.disabled = disabled;
            chip.setAttribute('aria-pressed', String(id === initial));
            chips.append(chip);
        }
        source.value = initial;
        group.append(source, chips);
        return group;
    };

    const snapshot = state.working.sourceSnapshot;
    const rxText = snapshot?.dosage || snapshot?.rawDescription || '';
    if (rxText) {
        const origin = make('section', 'td-origin');
        origin.append(make('span', '', '康复师原始剂量（只读）'), make('strong', '', rxText));
        root.append(origin);
    }
    if (risk.requiresRiskConfirm) {
        const warning = make('section', 'td-risk');
        warning.append(make('strong', '', '风险与条件限制确认（独立于剂量）'),
            make('p', '', snapshot?.coachNote || snapshot?.rawDescription || '此动作包含康复条件限制或谨慎提示'),
            checkbox(risk.blockedByHardRule ? '已命中硬禁止规则，不可确认执行' : '我已阅读并确认当前身体状况符合执行条件',
                'data-risk-confirm', risk.acknowledged, risk.blockedByHardRule));
        root.append(warning);
    }
    if (scopeMode === 'library') root.append(item('动作名称', 'name', state.working.name));
    const coreOptions = (s, at = null, disabled = false) => {
        const c = s.common || {};
        const n = (label, key, value, min = 1) => number(label, key, value, { min, at, disabled, stepper: true });
        const fields = [];
        if (mode === 'timed-set') fields.push(n('每组时长（秒）', 'setDurationSec', c.setDurationSec));
        else {
            const reps = data.sideMode === 'both-sequential' ? '每侧次数（次）' : '每组次数（次）';
            fields.push(n(mode === 'repeated-hold' ? '每组保持次数（次）' : reps, 'reps', c.reps));
            if (mode === 'repeated-hold') fields.push(n('保持秒数（秒）', 'holdSec', c.holdSec));
            if (mode === 'paced-reps') fields.push(n('单次节奏时长（秒）', 'repDurationSec', c.repDurationSec));
        }
        fields.push(n('组间休息（秒）', 'restAfterSetSec', s.restAfterSetSec, 0));
        return fields;
    };
    const heldPace = (c, at = null, disabled = false) => mode === 'paced-reps' && Number(c?.holdSec || 0) > 0
        ? [options('单次节奏时长是否包含保持时间', 'repDurationIncludesHold',
            { yes: '包含保持时间', no: '不包含保持时间' },
            c.repDurationIncludesHold == null ? '' : c.repDurationIncludesHold ? 'yes' : 'no', 'dose', at, disabled)] : [];
    if (!state.perSetExpanded) root.append(grid(number('组数（组）', 'setCount', sets.length, { min: 1, max: 50, stepper: true }), ...coreOptions(s0)));
    else {
        const perSet = make('div', 'td-per-set');
        sets.forEach((set, at) => {
            const locked = scopeMode === 'remaining' && at < lock;
            const card = make('section', 'td-set-card tu-set-card' + (locked ? ' is-locked' : ''));
            card.dataset.testid = 'training-set-' + set.setId;
            const top = make('header');
            top.append(make('strong', '', '第 ' + (at + 1) + ' 组' + (locked ? '（已完成 · 只读）' : '')));
            const shift = make('div', 'td-chips');
            for (const [text, key, delta, unavailable] of [
                ['上移', 'data-set-move', -1, at === 0 || at - 1 < lock], ['下移', 'data-set-move', 1, at === sets.length - 1],
                ['删除', 'data-set-remove', 0, sets.length <= 1]
            ]) {
                const button = control(make, text);
                button.setAttribute(key, key === 'data-set-move' ? at + ':' + delta : String(at));
                button.setAttribute('aria-label', text + '第' + (at + 1) + '组');
                button.disabled = locked || unavailable;
                shift.append(button);
            }
            top.append(shift);
            const extras = [];
            if (mode !== 'timed-set') extras.push(number('次间休息（秒）', 'restBetweenRepsSec', set.common.restBetweenRepsSec, { at, disabled: locked }));
            if (data.sideMode === 'both-sequential') extras.push(
                number('换边休息（秒）', 'restBetweenSidesSec', set.restBetweenSidesSec, { at, disabled: locked }),
                number('左侧覆盖次数（可选）', '', set.leftOverride?.reps, { min: 1, disabled: locked, override: at + ':left:reps' }),
                number('右侧覆盖次数（可选）', '', set.rightOverride?.reps, { min: 1, disabled: locked, override: at + ':right:reps' }));
            card.append(top, grid(...coreOptions(set, at, locked), ...extras), ...heldPace(set.common, at, locked));
            perSet.append(card);
        });
        const add = control(make, '＋ 新增一组', 'td-pill');
        add.dataset.setAdd = '';
        perSet.append(add);
        root.append(perSet);
    }

    const variant = make('div', 'td-chips');
    for (const [id, text] of [['uniform', '各组相同'], ['perset', '逐组设置（' + sets.length + '组）']]) {
        const button = control(make, text);
        button.dataset.togglePerset = id;
        button.setAttribute('aria-pressed', String((id === 'perset') === state.perSetExpanded));
        button.disabled = id === 'uniform' && scopeMode === 'remaining' && lock > 0;
        variant.append(button);
    }
    const advanced = make('details', 'td-fold');
    advanced.open = state.advanced === true || (!state.perSetExpanded && mode === 'paced-reps'
        && Number(c0.holdSec || 0) > 0 && typeof c0.repDurationIncludesHold !== 'boolean');
    advanced.dataset.doseFold = 'advanced';
    const advBody = make('div', 'td-fold-body');
    advBody.append(options('执行模式', 'mode', labels.mode, mode),
        options('侧别模式', 'sideMode', labels.side, data.sideMode || 'none'));
    if (data.sideMode === 'both-sequential') advBody.append(options('先执行侧别', 'firstSide', { left: '先左后右', right: '先右后左' }, data.firstSide || 'left'));
    advBody.append(options('负重单位', 'loadUnit', { kg: 'kg', lb: 'lb', band: '弹力带档位', bodyweight: '自重' }, c0.load?.unit || 'kg'),
        grid(number('负重数值', 'loadValue', c0.load?.value, { step: 0.5, hint: '可选' }),
            number('目标 RPE（1–10）', 'targetRpe', c0.targetEffort?.value, { min: 1, max: 10, step: 0.5, hint: '可选' })),
        options('阶段/分类', 'phase', { warmup: '暖身', main: '正式', cooldown: '放松' }, state.working.phase || 'main', 'item'));
    if (scopeMode !== 'library') advBody.append(item('动作名称', 'name', state.working.name));
    advBody.append(item('备注（不影响剂量参数）', 'note', state.working.note, true));
    if (!state.perSetExpanded) advBody.append(...heldPace(c0));
    const fold = make('details', 'td-fold tu-collapse-section');
    fold.open = state.restExpanded;
    const ir = c0.intervalRest;
    const rest = [];
    if (mode !== 'timed-set') rest.push(number('次间休息（秒）', 'restBetweenRepsSec', c0.restBetweenRepsSec),
        number('每 N 次间隔（N）', 'intervalEvery', ir?.everyReps, { min: 1, hint: '留空表示不启用' }),
        number('第 N 次休息（秒）', 'intervalSeconds', ir?.seconds, { hint: '替代普通次休' }));
    if (data.sideMode === 'both-sequential') rest.push(number('换边休息（秒）', 'restBetweenSidesSec', s0.restBetweenSidesSec));
    rest.push(number('动作间休息（秒）', 'restAfterItemSec', data.restAfterItemSec, { hint: '0 表示不休息' }));
    fold.append(make('summary', 'tu-collapse-summary', '间隔与换边'), make('small', '', formatRest(data)), grid(...rest));
    advBody.append(variant, fold);
    if (scopeMode === 'session' && state.working.sourceRef?.kind !== 'prescription' && state.working.exerciseId) {
        advBody.append(checkbox('同时更新个人动作库默认参数（不勾则仅本次生效）', 'data-scope-default', state.updatePersonalDefaults));
    }
    advanced.append(make('summary', '', '高级参数（执行模式 / 侧别 / 负重 / RPE）'), advBody);
    root.append(advanced);
    container.replaceChildren(root);
    container.scrollTop = scroll;
    if (choice) [...root.querySelectorAll('[data-dose-choice]')]
        .find(el => el.dataset.doseChoice === choice && el.value === selectedChoice)?.focus({ preventScroll: true });
}

export function drawDoseActions(footer, saveText) {
    const make = nodes(footer.ownerDocument);
    const section = make('div', 'td-actions');
    const save = control(make, saveText, 'td-save');
    save.dataset.testid = 'training-editor-save';
    section.append(save, make('small', '', '填 0 为明确不休息；留空保留缺失。'));
    footer.replaceChildren(section);
    return save;
}
