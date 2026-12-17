import { plannedDuration } from './model.js';

function isoWeek(start) {
    const thursday = new Date(start + 'T00:00:00Z');
    thursday.setUTCDate(thursday.getUTCDate() + 3);
    const year = thursday.getUTCFullYear();
    const days = (thursday.getTime() - Date.UTC(year, 0, 1)) / 864e5;
    return year + '-W' + String(Math.floor(days / 7) + 1).padStart(2, '0');
}

export function renderStudioWeek(el, button, dateNav, week, day, date) {
    const shell = el('section', 'brief-card');
    shell.id = 'psWeekCalendar';
    const head = el('div', 'week-nav');
    const name = el('div', 'day-summary');
    name.append(el('h2', '', isoWeek(week.start)), el('small', 'hint', week.start + ' 至 ' + week.end));
    head.append(name, dateNav(7, week.today));
    const strip = el('div', 'week-days');
    strip.id = 'psWeekStrip';
    strip.setAttribute('role', 'group');
    strip.setAttribute('aria-label', '按日期查看训练计划');
    for (const entry of week.days) {
        const pick = button('', 'date', { date: entry.key });
        pick.className = 'v7-plan-studio-day';
        const label = plannedDuration(entry) || (entry.pending ? '待核对' : entry.ready ? '待执行'
            : entry.count ? (entry.done ? '已完成' : '无待执行') : entry.availability?.rest ? '休息日' : '—');
        pick.setAttribute('aria-label', [entry.key, entry.weekday, label].join(' '));
        pick.setAttribute('aria-pressed', String(entry.key === date));
        if (entry.key === week.today) pick.setAttribute('aria-current', 'date');
        if (entry.availability?.rest) pick.dataset.rest = 'true';
        pick.append(el('span', '', entry.key === week.today ? '今天' : entry.weekday), el('strong', '', entry.key.slice(5).replace('-', '/')),
            el('small', '', label.replace('约 ', '').replace(' 分钟', '分').replace(' 秒', '秒')));
        strip.append(pick);
    }
    const total = { lower: 0, upper: 0, approximate: false, ready: 0, done: 0, pending: 0, stopped: 0 };
    for (const entry of week.days) {
        for (const key of ['lower', 'upper', 'ready', 'done', 'pending', 'stopped']) total[key] += entry[key];
        total.approximate ||= entry.approximate;
    }
    const grid = el('div', 'week-metrics');
    for (const [label, value] of [
        ['本周可执行估时', plannedDuration(total) || '暂无估时'], ['已完成动作', total.done + ' 项'],
        ['可执行动作', total.ready + ' 项'], ['待核对 / 停做', total.pending + ' / ' + total.stopped + ' 项']
    ]) {
        const cell = el('div', 'inset');
        cell.append(el('small', '', label), el('strong', '', value));
        grid.append(cell);
    }
    shell.append(head, strip, grid);
    const card = el('section', 'brief-card');
    card.id = 'psWeekSelectedDay';
    const summary = el('div', 'week-nav');
    const title = el('div', 'day-summary');
    const facts = day.count ? '待执行 ' + day.ready + ' · 已完成 ' + day.done : '当天还没有训练计划';
    title.append(el('h3', '', date + ' · ' + day.weekday),
        el('small', 'hint', day.availability?.rest ? '本机休息日 · ' + facts : facts));
    summary.append(title, button('查看单日', 'view', { view: 'day' }, 'tonal'));
    card.append(summary);
    if (day.pending || day.stopped) card.append(el('p', 'hint', '待核对或停做的动作不会直接进入训练。'));
    const rows = day.plans.flatMap((plan) => plan.rows.map((row) => ({ ...row, plan: plan.title })));
    for (const [group, caption, states] of /** @type {const} */ ([
        ['ready', '', ['ready']],
        ['pending', '待核对', ['dose', 'review', 'stale']],
        ['history', '已完成与跳过', ['history']],
        ['stopped', '停做保护隔离区', ['stopped']]
    ])) {
        const items = rows.filter((row) => states.some((state) => state === row.state));
        if (!items.length) continue;
        const list = el('ul', 'list');
        for (const row of items) {
            const item = el('li', 'inset');
            item.dataset.planStudioWeekState = group;
            const context = day.plans.length > 1 ? row.plan + ' · ' + row.detail : row.detail;
            item.append(el('strong', '', row.name), el('small', '', context));
            list.append(item);
        }
        if (caption) {
            const fold = el('details', 'history');
            fold.open = group === 'pending';
            fold.append(el('summary', '', caption + '（' + items.length + ' 项）'), list);
            card.append(fold);
        } else card.append(list);
    }
    return [shell, card];
}
