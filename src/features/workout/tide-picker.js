// Picker-only view. The catalog and dose/import policy remain owned by training-ui.
const paths = {
    dumbbell: 'm6 18 12-12M3 14l7 7M14 3l7 7M2 17l5 5M17 2l5 5M5 12l7 7M12 5l7 7',
    leg: 'M7 15a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 7 15ZM4 19h17M8 17h5l5-12M13 17l7-4',
    run: 'M17 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 17 4ZM5 11l2-3 5-1 4 4h4m-8-4-2 6 5 2 1.5 6M3 18h4l2-3',
    stretch: 'M13 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 13 4ZM11 8l-1 6-5 6m5-6 6 1 2 5M5 12l6-4 4 3 4-4',
    sliders: 'M4 7h7m5 0h4M11 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0ZM4 17h3m5 0h8M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0Z',
    right: 'm9 5 7 7-7 7', left: 'm15 5-7 7 7 7', check: 'm4.5 12 5 5 10-10', close: 'M5 5l14 14M5 19 19 5'
};

/** @template {keyof HTMLElementTagNameMap} K @param {K} tag */
function node(tag, cls = '', value = '') {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (value) el.textContent = value;
    return el;
}

function svgIcon(key) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', paths[key]);
    svg.append(path);
    return svg;
}

function button(label, cls, fn, symbol = '') {
    const el = node('button', cls, symbol ? '' : label);
    el.type = 'button';
    if (symbol) {
        el.setAttribute('aria-label', label);
        el.append(svgIcon(symbol));
    }
    el.onclick = fn;
    return el;
}

function glyph(choice) {
    const kind = choice.sourceSnapshot?.nature || choice.category || '';
    if (/stretch|拉伸/i.test(kind)) return 'stretch';
    if (/cardio|有氧/i.test(kind)) return 'run';
    return choice.kind === 'prescription' || /recovery|rehab|康复/i.test(kind) ? 'leg' : 'dumbbell';
}

function doseText(choice, describe) {
    const parts = [];
    if (choice.policy?.blocked) parts.push('禁止执行');
    else if (choice.policy?.riskConfirmRequired) parts.push('需确认限制');
    if (choice.missingDose) parts.push('待补参数');
    if (choice.archivedSource) parts.push('原定义已归档');
    const summary = describe({ dose: choice.dose });
    if (!choice.missingDose) parts.push(summary.replace(/^[^·]+·\s*/, '').replace('(手动)', ''));
    else if (choice.dosage) parts.push(choice.dosage);
    const first = choice.dose?.sets?.[0];
    if (first?.restAfterSetSec != null && !choice.missingDose && !summary.includes('逐组差异')) {
        parts.push('组间 ' + first.restAfterSetSec + ' 秒');
    }
    if (choice.kind === 'prescription') parts.push('处方 ' + choice.sourceRevision);
    else if (choice.kind !== 'manual') parts.push(choice.routineName || choice.sourceLabel);
    return parts.filter(Boolean).join(' · ');
}

export function createActionPicker(api) {
    const dialog = node('dialog', 'tide-action-picker');
    dialog.dataset.testid = 'training-task-shell';
    dialog.setAttribute('aria-labelledby', 'tideActionTitle');
    dialog.setAttribute('aria-describedby', 'tuShellScope');
    const grip = node('div', 'tap-grip');
    grip.append(node('span'));
    const head = node('header');
    const back = button('返回', '', () => api.close(false), 'left');
    back.dataset.tuAction = 'back';
    const heading = node('h2');
    heading.id = 'tideActionTitle';
    const close = button('关闭', '', () => api.close(true), 'close');
    close.dataset.tuAction = 'close-all';
    const scope = node('span', 'tap-scope', api.scope);
    scope.id = 'tuShellScope';
    head.append(back, heading, close, scope);
    const home = node('section', 'tap-body');
    home.dataset.testid = 'training-action-picker';
    const footer = node('footer');
    const list = node('div', 'tap-list');
    list.setAttribute('role', 'list');
    const search = node('input');
    search.type = 'search';
    search.placeholder = '搜索动作名称、部位或器械';
    search.setAttribute('aria-label', '搜索动作');
    search.dataset.testid = 'training-picker-search';
    const field = node('div', 'tap-field');
    const notice = node('p', 'tap-note');
    notice.setAttribute('role', 'status');
    const filters = node('div', 'tap-filters');
    filters.hidden = true;
    filters.setAttribute('aria-label', '来源筛选');
    filters.setAttribute('role', 'group');
    const filterButton = button('来源筛选与新建', '', () => {
        filters.hidden = !filters.hidden;
        filterButton.setAttribute('aria-expanded', String(!filters.hidden));
    }, 'sliders');
    filterButton.setAttribute('aria-expanded', 'false');
    field.append(search, filterButton);
    const selected = new Set();
    let sourceFilter = 'all';
    let catalog = api.catalog();
    let submitting = false;
    let savedFocus;
    let scrollTop = 0;

    const submit = button('', 'tap-submit', () => {
        if (submitting || !selected.size || !home.isConnected) return;
        submitting = true;
        submit.disabled = true;
        const current = api.catalog();
        const byId = new Map(current.choices.map(c => [c.choiceId, c]));
        const chosen = Array.from(selected, id => byId.get(id));
        if (!chosen.every(Boolean)) {
            for (const id of selected) if (!byId.has(id)) selected.delete(id);
            catalog = current;
            notice.textContent = '动作来源已变更，请重新核对选择。';
            submitting = false;
            paint();
            return;
        }
        try { api.commit(chosen); }
        finally { submitting = false; updateSubmit(); }
    });
    submit.dataset.testid = 'training-picker-confirm';
    footer.append(submit);
    function updateSubmit() {
        submit.disabled = submitting || selected.size === 0;
        submit.textContent = api.replace ? '确认替换' : '添加 ' + selected.size + ' 项到清单';
    }
    function createButton() {
        const create = button('新建动作', 'tap-create', () => {
            savedFocus = create;
            api.create({ initialName: search.value.trim(), onSaved(record) {
                catalog = api.catalog();
                const added = catalog.choices.find(c => c.sourceKind === 'personal' && c.exerciseId === String(record.id));
                if (!added) return;
                if (api.replace) selected.clear();
                selected.add(added.choiceId);
                notice.textContent = '「' + record.name + '」已保存到动作库并选中，取消选择仍会保留。';
                paint();
            } });
        });
        create.dataset.pickerCreate = '';
        return create;
    }
    for (const [value, label] of api.filters) {
        const item = button(label, '', () => {
            sourceFilter = value;
            for (const btn of filters.querySelectorAll('[data-picker-filter]')) btn.setAttribute('aria-pressed', String(btn === item));
            filterButton.setAttribute('aria-label', '来源筛选与新建，当前：' + label);
            filterButton.classList.toggle('tap-active', value !== 'all');
            paint();
        });
        item.dataset.pickerFilter = value;
        item.setAttribute('aria-pressed', String(value === sourceFilter));
        filters.append(item);
    }
    filters.append(createButton());
    home.append(field, filters, notice, list, footer);
    function showDetails(choice) {
        api.push({
            title: choice.name,
            render(content) {
                const details = node('dl', 'tap-details');
                for (const [name, value] of [
                    ['来源', [choice.sourceLabel, choice.routineName, choice.sourceRevision].filter(Boolean).join(' · ')],
                    ['原文剂量', choice.dosage], ['说明/限制', choice.rawDescription], ['备注', choice.note],
                    ['当前参数', api.describe({ dose: choice.dose })], ['休息设置', api.rest(choice.dose)]
                ]) {
                    if (value) details.append(node('dt', '', name), node('dd', '', value));
                }
                content.append(details);
            }
        });
    }
    function mark(toggle, checked) {
        toggle.setAttribute('aria-pressed', String(checked));
        toggle.lastElementChild.replaceWith(svgIcon(checked ? 'check' : 'right'));
    }
    function option(choice) {
        const row = node('div', 'tap-option');
        row.setAttribute('role', 'listitem');
        row.dataset.choiceId = choice.choiceId;
        const info = button('查看详情 ' + choice.name, 'tap-info', () => {
            savedFocus = info;
            showDetails(choice);
        }, glyph(choice));
        info.dataset.pickerDetail = choice.choiceId;
        const toggle = button('', 'tap-toggle', () => {
            if (api.replace) {
                const previous = list.querySelector('[data-picker-toggle][aria-pressed="true"]');
                if (previous) mark(previous, false);
                selected.clear();
            }
            if (selected.has(choice.choiceId)) selected.delete(choice.choiceId);
            else selected.add(choice.choiceId);
            mark(toggle, selected.has(choice.choiceId));
            updateSubmit();
        });
        toggle.dataset.pickerToggle = choice.choiceId;
        const copy = node('span');
        copy.append(node('strong', '', choice.name), node('small', '', doseText(choice, api.describe)));
        toggle.append(copy, svgIcon('right'));
        mark(toggle, selected.has(choice.choiceId));
        row.append(info, toggle);
        return row;
    }
    function paint() {
        const choices = api.search(catalog, { sourceFilter, query: search.value });
        if (choices.length) list.replaceChildren(...choices.map(option));
        else list.replaceChildren(node('p', 'tap-note', '没有更多可添加的动作。'), createButton());
        updateSubmit();
    }
    search.oninput = paint;
    paint();
    const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animate = (el, from, ms) => motion
        ? el.animate?.([{ transform: from, opacity: 0.3 }, { transform: 'none', opacity: 1 }], {
            duration: ms, easing: 'cubic-bezier(.22,.78,.23,1)'
        }) : undefined;
    let entrance;
    search.onfocus = () => {
        // An immediate mobile keyboard can resize the viewport before the sheet finishes rising.
        entrance?.cancel();
        entrance = undefined;
    };
    dialog.oncancel = e => { e.preventDefault(); api.close(false); };
    dialog.onclick = e => {
        if (e.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) api.close(true);
    };
    grip.onpointerdown = e => {
        grip.setPointerCapture(e.pointerId);
        grip.onpointermove = move => { dialog.style.transform = 'translateY(' + Math.max(0, move.clientY - e.clientY) + 'px)'; };
        grip.onlostpointercapture = end => {
            grip.onpointermove = null;
            const from = dialog.style.transform;
            dialog.style.transform = '';
            if (end.clientY - e.clientY > 72) api.close(true);
            else if (from) animate(dialog, from, 220);
        };
    };
    return {
        dialog,
        show(view) {
            const first = !dialog.open;
            back.hidden = !view;
            heading.textContent = view ? view.title : api.replace ? '替换动作' : '添加动作';
            scope.textContent = view ? view.scopeLabel || '动作详情' : api.scope;
            if (view) {
                scrollTop = home.scrollTop;
                const body = node('section', 'tap-body');
                const actions = node('footer');
                view.render(body, actions);
                if (view.scopeLabel) body.prepend(node('p', 'tap-note', view.scopeLabel));
                dialog.replaceChildren(grip, head, body, actions);
                back.focus({ preventScroll: true });
                animate(body, 'translateX(16px)', 240);
                return;
            }
            dialog.replaceChildren(grip, head, home);
            if (first) {
                document.body.append(dialog);
                dialog.showModal();
                close.focus({ preventScroll: true });
                entrance = animate(dialog, 'translateY(42%)', 390);
            } else {
                home.scrollTop = scrollTop;
                (savedFocus?.isConnected ? savedFocus : search).focus({ preventScroll: true });
                animate(home, 'translateX(-15px)', 240);
            }
        },
        destroy() { dialog.close(); dialog.remove(); }
    };
}
