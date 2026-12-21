const modeActions = {
    strength: ['log', 'edit_note', '补录力量'],
    recovery: ['rx', 'health_and_safety', '查看处方']
};

export function paintPreparationSummary(view, model = view.model) {
    const data = view.host.data;
    const day = data?.logicalDateKey?.() || '';
    if (view.preparationDraft?.day !== day) view.preparationDraft = { day };
    const draft = view.preparationDraft;
    let score;
    try { score = data?.recoveryIndex?.(data.db); } catch {}
    const pain = draft.pain ?? model?.pain;
    const parts = [];
    if (Number.isFinite(score)) parts.push('准备 ' + Math.round(score));
    if (Number.isFinite(pain)) parts.push('疼痛 ' + pain + '/10');
    if (draft.feel) parts.push(draft.feel);
    const label = parts.length ? parts.join(' · ') : '训练准备 · 数据不足';
    const button = view.root.querySelector('.tw-top [data-tw="prepare"] span');
    if (button && button.textContent !== label) button.textContent = label;
}

export function renderModeAction(root, mode) {
    const button = root.querySelector('.tw-actions button[data-tw]');
    const [key, glyph, label] = modeActions[mode] || ['prepare', 'checklist', '训练准备'];
    if (button.dataset.tw === key) return;
    button.dataset.tw = key;
    button.firstElementChild.textContent = glyph;
    button.lastElementChild.textContent = label;
}

export function emptyPlanScope(category, hasCompleted) {
    if (!category) return '暂无待完成动作';
    return hasCompleted ? `暂无待完成的${category}动作` : `当前计划没有${category}动作。可切回「全部」。`;
}

// Match the library's real equipment labels. Missing equipment is not proof of “徒手”.
export function syncEquipment(view) {
    const holder = view.root.querySelector('.tw-gear');
    if (view.gearStamp !== view.catalogStamp) {
        view.gearStamp = view.catalogStamp;
        const gears = new Set(view.catalog.choices
            .filter(entry => entry.kind === 'prescription' || entry.kind === 'manual')
            .map(entry => entry.equipment?.trim()).filter(Boolean));
        if (!gears.has(view.gear)) view.gear = '';
        holder.replaceChildren(...['', ...gears].map(gear => {
            const chip = holder.ownerDocument.createElement('button');
            chip.type = 'button';
            chip.dataset.twGear = gear;
            chip.textContent = gear || '全部器械';
            return chip;
        }));
    }
    holder.hidden = holder.childElementCount < 2 || view.library === 'routine';
    for (const chip of holder.children) chip.setAttribute('aria-pressed', String(chip.dataset.twGear === view.gear));
}

export function workoutHistoryRows(data, limit = 20) {
    const rows = [];
    for (const record of data?.db?.history || []) {
        if (!record || record.deleted || record.deletedAt) continue;
        const day = data.historyDayKey?.(record) || record.dayKey;
        const seconds = Math.max(0, Math.round(Number(record.duration) || 0));
        rows.push({
            day: String(day || ''),
            name: record.cardio?.name || record.actions?.[0]?.name || '训练记录',
            duration: seconds < 60 ? seconds + ' 秒' : Math.round(seconds / 60) + ' 分钟'
        });
        if (rows.length >= limit) break;
    }
    return rows;
}

// Without a plan denominator these are recorded sessions, not a completion percentage.
export function renderHistory(view) {
    const d = view.host.data;
    const history = d.db.history || [];
    const today = d.logicalDateKey?.();
    const stamp = [d.db.lastModified, today, history.length].join(':');
    if (view.historyStamp === stamp) return;
    view.historyStamp = stamp;
    const slot = view.slot('history');
    function node(tag, value = '') {
        const child = slot.ownerDocument.createElement(tag);
        child.textContent = value;
        return child;
    }
    const time = Date.parse(today + 'T00:00:00Z');
    const days = Number.isFinite(time) ? Array.from({ length: 7 }, (_, i) => {
        const date = new Date(time - (6 - i) * 86400000);
        return { key: date.toISOString().slice(0, 10), label: i === 6 ? '今' : '日一二三四五六'[date.getUTCDay()] };
    }) : [];
    const counts = new Map(days.map(day => [day.key, 0]));
    for (const record of history) {
        if (!record || record.deleted || record.deletedAt) continue;
        const key = d.historyDayKey?.(record) || record.dayKey;
        if (counts.has(key)) counts.set(key, (counts.get(key) || 0) + 1);
    }
    const recent = workoutHistoryRows(d, 4).map(record => {
        const line = node('button');
        line.type = 'button';
        line.dataset.tw = 'history';
        line.setAttribute('aria-haspopup', 'dialog');
        line.append(node('time', record.day.slice(-5)), node('strong', record.name), node('span', record.duration));
        return line;
    });
    const chart = node('div');
    chart.className = 'tw-days';
    chart.setAttribute('role', 'list');
    chart.setAttribute('aria-label', '近七天训练次数');
    const max = Math.max(1, ...counts.values());
    for (const { key, label } of days) {
        const count = counts.get(key) || 0;
        const span = node('span');
        span.setAttribute('role', 'listitem');
        span.setAttribute('aria-label', key + '：' + count + ' 次');
        const bar = node('i');
        const value = node('b');
        value.style.height = Math.round(count * 100 / max) + '%';
        bar.append(value);
        span.append(node('small', count + '次'), bar, label);
        chart.append(span);
    }
    if (!recent.length) {
        const hint = node('p', '完成训练后，这里会显示最近记录。');
        hint.className = 'tw-empty';
        recent.push(hint);
    }
    slot.replaceChildren(chart, ...recent);
}
