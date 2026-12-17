import { nodes, control } from './tide-training-sheet.js';

export { createTrainingSheet } from './tide-training-sheet.js';

export function drawImportPreview(content, footer, { state, preview, draft, describe }) {
    const make = nodes(content.ownerDocument);
    const panel = make('section', 'ti-preview');
    panel.dataset.testid = 'training-import-preview';
    const hint = state.confirmReplace ? '请核对替换范围。' : state.mode === 'replace'
        ? '替换现有清单前会再确认。' : '待加入的剂量和执行限制列在下方。';
    const result = make('p', 'ti-note', '原处方与方案保持不变。' + hint);
    result.id = 'tideTrainingScope';
    panel.append(result);
    if (state.confirmReplace) {
        const warning = make('p', 'ti-warning', `将替换当前 ${draft.items.length} 个动作。原清单可以撤销恢复。`);
        warning.setAttribute('role', 'alert');
        panel.append(warning);
    }
    const choice = (caption, key, entries, current) => {
        const group = make('div', 'ti-choices');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', caption);
        for (const [value, copy] of entries) {
            const button = control(make, copy);
            button.setAttribute(key, value);
            button.setAttribute('aria-pressed', String(current === value));
            group.append(button);
        }
        return group;
    };
    panel.append(choice('导入方式', 'data-imp-mode', [
        ['append', '追加到本次清单'], ['replace', '设为当前清单' + (draft.items.length ? '（替换 ' + draft.items.length + ' 项）' : '')]
    ], state.mode));
    if (state.mode === 'append' && preview.duplicates.length) {
        const duplicates = make('section', 'ti-duplicates');
        duplicates.append(make('strong', '', preview.duplicates.length + ' 项已在本次清单'),
            choice('重复动作', 'data-imp-dup', [['skip', '跳过重复项'], ['add-duplicate', '仍然添加']],
                state.duplicatePolicy === 'add-duplicate' ? 'add-duplicate' : 'skip'));
        panel.append(duplicates);
    }

    const rows = make('ol', 'ti-rows');
    rows.setAttribute('aria-label', '动作与剂量');
    const push = (item, skipped = false) => {
        const row = make('li', 'ti-row');
        row.append(make('strong', '', item.name), make('span', 'ti-dose', describe(item)));
        const warnings = [];
        if (skipped) warnings.push('本次已有，跳过重复项');
        if (item.validation?.missingPaths?.length || item.validation?.issues?.length) warnings.push('待补充剂量（不自动填默认值）');
        if (item.policy?.blocked) warnings.push('当前禁止执行，导入不解除拦截');
        else if (item.policy?.riskConfirmRequired) warnings.push('含风险限制，导入后仍需独立确认');
        if (warnings.length) row.append(make('small', 'ti-warning', warnings.join(' · ')));
        rows.append(row);
    };
    for (const item of preview.pendingItems) push(item);
    if (state.mode === 'append' && state.duplicatePolicy !== 'add-duplicate') {
        for (const { item } of preview.duplicates) push(item, true);
    }
    if (!rows.childElementCount) panel.append(make('p', 'ti-note', '没有待加入的动作。'));
    else panel.append(rows);
    const action = make('div', 'ti-actions');
    const tally = preview.pendingItems.length;
    const commit = control(make, (state.confirmReplace ? '确认替换' : state.mode === 'replace' ? '设为当前清单' :
        state.duplicatePolicy === 'add-duplicate' ? '追加到本次清单' : '去重追加到本次清单') + ' · ' + tally + ' 项', 'ti-commit');
    commit.dataset.impCommit = '';
    commit.disabled = !tally;
    action.append(commit);
    if (state.confirmReplace) {
        const review = control(make, '返回核对', 'ti-review');
        review.dataset.impReview = '';
        action.append(review);
    }
    const oldTop = content.scrollTop;
    const active = content.ownerDocument.activeElement;
    const focusKey = active?.matches?.('[data-imp-mode], [data-imp-dup]') &&
        (active.hasAttribute('data-imp-mode') ? 'data-imp-mode' : 'data-imp-dup');
    const selected = focusKey && active.getAttribute(focusKey);
    content.replaceChildren(panel);
    footer.replaceChildren(action);
    content.scrollTop = oldTop;
    if (focusKey) [...panel.querySelectorAll('[' + focusKey + ']')]
        .find(button => button.getAttribute(focusKey) === selected)?.focus({ preventScroll: true });
}
