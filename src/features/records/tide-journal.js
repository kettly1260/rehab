import { shiftRecordsDay, shortRecordsDate, recordsTrend, trendMetrics } from './snapshot.js';

export const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch]);
export const icon = name => '<span class="material-symbols-rounded" aria-hidden="true">' + name + '</span>';
export const empty = text => '<p class="tide-records-empty">' + escape(text) + '</p>';
export const pretty = (number, precision = 0) => Number(number).toFixed(precision);
export const meals = Object.freeze({ breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' });
export const minutes = seconds => Math.round(seconds / 60);

export function choices(attribute, options, value, label) {
    return '<div class="tr-choices" role="group" aria-label="' + label + '">' + options.map(([k, title]) =>
        '<button type="button" data-' + attribute + '="' + k + '" aria-pressed="' + (k === String(value)) + '">' + title + '</button>').join('') + '</div>';
}

export function section(title, html, qualifier = '') {
    return '<section class="tr-section"><div class="tr-card-head"><h2>' + title + '</h2>' + qualifier + '</div>' + html + '</section>';
}

const headlines = {
    weight: '近阶段体重测量走势', diet: '饮食摄入 · 空白日不按 0 计', training: '实际训练时长',
    pain: '康复疼痛 · 当日最高分', rpe: '体感 RPE · 当日最高分', exercise: '手动补录运动时长'
};

function plot(points, metric, title, unit, picked, target) {
    const present = points.filter(p => p.value !== null);
    const heading = '<h3>' + headlines[metric] + '</h3>';
    if (!present.length) return heading + empty('所选范围内没有' + title + '记录。');
    const chosen = present.find(p => p.day === picked) || present.at(-1);
    const values = present.map(p => p.value);
    if (target) values.push(target);
    const high = Math.max(...values), low = Math.min(...values);
    const pad = Math.max((high - low) * 0.12, metric === 'weight' ? 0.4 : 1);
    const min = metric === 'weight' ? Math.max(0, low - pad) : 0;
    const max = metric === 'pain' ? 10 : metric === 'rpe' ? 5 : high + pad;
    const paths = [];
    let part = [];
    const dots = [];
    const x = i => Number((43 + i * 303 / (points.length - 1)).toFixed(2));
    const y = value => Number((17 + (max - value) * 105 / (max - min)).toFixed(2));
    points.forEach(({ day, value }, index) => {
        if (value === null) {
            if (metric !== 'weight' && part.length) { paths.push(part); part = []; }
            return;
        }
        part.push(x(index) + ',' + y(value));
        dots.push('<circle cx="' + x(index) + '" cy="' + y(value) + '" r="' + (chosen.day === day ? 6 : 3.5) +
            '" data-rc-point="' + day + '"><title>' + escape(day + ' · ' + value + ' ' + unit) + '</title></circle>');
    });
    if (part.length) paths.push(part);
    const axis = [max, (max + min) / 2, min].map(n => '<text x="35" y="' + (y(n) + 4) + '" text-anchor="end">' +
        pretty(n, metric === 'weight' || max < 10 ? 1 : 0) + '</text>').join('');
    const display = n => (metric === 'weight' ? pretty(n, 2) : n) + ' ' + unit;
    const goalLine = target ? '<path class="tr-target" d="M43 ' + y(target) + ' H346"/>' : '';
    const area = metric === 'weight' && present.length > 1 ? '<defs><linearGradient id="tr-fill" x2="0%" y2="100%">' +
        '<stop stop-color="currentColor" stop-opacity=".22"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>' +
        '<path fill="url(#tr-fill)" d="M' + paths[0].join(' ') + ' V122 H' + x(points.indexOf(present[0])) + ' Z"/>' : '';
    return heading + '<div class="tr-readout"><strong>' + display(chosen.value) + '</strong>' +
        '<label>' + chosen.day + icon('expand_more') + '<select aria-label="趋势记录日期" data-rc-pick>' +
        present.map(p => '<option value="' + p.day + '"' + (p === chosen ? ' selected' : '') + '>' +
            shortRecordsDate(p.day) + ' · ' + display(p.value) + '</option>').join('') + '</select></label></div>' +
        '<svg viewBox="0 0 360 138" role="img" aria-label="' + escape(title + '，' + present.length + ' 日有记录') + '">' +
        '<path class="tr-chart-grid" d="M43 17 H346 M43 69.5 H346 M43 122 H346"/>' + axis + area + goalLine +
        paths.filter(line => line.length > 1).map(line => '<polyline points="' + line.join(' ') + '"/>').join('') +
        dots.join('') + '</svg><figcaption><span>' + shortRecordsDate(points[0].day) + '</span><span>' +
        present.length + ' 日有记录</span><span>' + shortRecordsDate(points.at(-1).day) + '</span></figcaption>' +
        (target ? '<small class="tr-key">' + title + '<span>目标 ' + target + ' ' + unit + '</span></small>' : '');
}

export function trend(snapshot, state, metric, picker = false) {
    const [, label, unit] = trendMetrics.find(row => row[0] === metric) || trendMetrics[0];
    const points = recordsTrend(snapshot, metric, state.chartDays);
    return section(picker ? '近期趋势观察' : '近期' + label,
        (picker ? choices('rc-metric', trendMetrics, metric, '趋势指标') : '') +
        '<figure class="tr-chart">' + plot(points, metric, label, unit, state.picked,
            metric === 'weight' ? snapshot.target.weight : metric === 'diet' ? snapshot.goal.cal : 0) + '</figure>' +
        choices('rc-range', [['7', '7天'], ['30', '30天']], state.chartDays, '趋势范围'),
        '<small>按真实日期排布</small>');
}

export function reports(list) {
    const rows = list.slice(0, 2).map(report => '<button class="tr-row tr-report-row" type="button" data-rc-report="' + escape(report.id) +
        '" data-rc-report-kind="' + (report.kind === 'monthly' ? 'monthly' : 'weekly') + '">' + icon('assignment') +
        '<span><strong>' + (report.kind === 'monthly' ? '月报' : '周报') + '</strong><small>' +
        escape(report.periodStart) + ' 至 ' + escape(report.periodEnd) + '</small></span>' + icon('chevron_right') + '</button>').join('');
    return section('阶段复盘与归档', '<div class="tr-review">' + (rows || empty('暂无归档。可从实际记录生成离线周报或月报。')) + '</div>',
        '<button class="tr-text" data-rc-action="report" type="button">打开报告 →</button>');
}

const filters = [['all', '全部'], ['diet', '饮食'], ['weight', '体重'], ['training', '训练'], ['rehab', '康复反馈']];
export function rhythm(snapshot) {
    const days = new Map(snapshot.recent);
    const fortnight = Array.from({ length: 14 }, (_, i) => {
        const date = shiftRecordsDay(snapshot.date, i - 13);
        const day = days.get(date);
        const marks = day ? [day.foods.length, day.weights.length, day.training.length || day.exercises.length, day.feedback?.length] : [];
        const tags = filters.slice(1).filter((_, n) => marks[n]);
        const text = tags.map(([, title]) => title).join(' · ') || '未记录';
        const points = tags.map(([kind]) => '<i data-kind="' + kind + '"></i>').join('');
        return '<button type="button" ' + (tags.length ? 'data-rc-day="' + date + '"' : 'disabled') +
            ' aria-label="' + date + ' ' + text + '">' + Number(date.slice(8)) + '<span class="tr-calendar-marks">' + points + '</span></button>';
    });
    return section('近两周记录节律', '<div class="tr-rhythm">' + fortnight.join('') + '</div>', '<small>点按日期跳日历</small>');
}

function feedbackSummary(f) {
    return [f.pain === null ? '' : '疼痛 ' + f.pain + '/10', f.rpe === null ? '' : 'RPE ' + f.rpe + '/5'].filter(Boolean).join(' · ') || '已提交';
}

export function timeline(data, snapshot, filter) {
    const rows = [];
    for (const [date, day] of snapshot.recent) {
        if (rows.length >= 12) break;
        const add = (key, kind, title, caption) => {
            if (filter !== 'all' && key !== filter || rows.length >= 12) return;
            rows.push('<button class="tr-row tr-event" type="button" data-rc-event="' + key + '" data-day="' + date + '">' +
                '<time datetime="' + date + '">' + shortRecordsDate(date) + '</time>' +
                '<span><small>' + escape(kind) + '</small><strong>' + escape(title) + '</strong><small>' +
                escape(caption) + '</small></span>' + icon('chevron_right') + '</button>');
        };
        for (const row of day.weights) add('weight', '体重', pretty(row.weight, 2) + ' kg', row.note || '体重测量');
        for (const [meal, label] of Object.entries(meals)) {
            const list = day.foods.filter(row => (Object.hasOwn(meals, row.meal) ? row.meal : 'snack') === meal);
            if (list.length) add('diet', label, list.slice(0, 2).map(row => row.name).join('、') || '饮食记录',
                list.length + ' 项 · ' + pretty(list.reduce((n, row) => n + (Number(row.cal) || 0), 0)) + ' kcal');
        }
        if (day.training.length) add('training', '训练', minutes(day.trainingSec) + ' 分钟',
            (data.historyNames?.(day.training[0]) || []).join('、') || '训练记录');
        for (const row of day.exercises) add('training', '补录运动', data.exerciseLabel?.(row.type, row) || '运动记录', pretty(row.minutes || 0) + ' 分钟');
        for (const row of day.feedback || []) add('rehab', '康复反馈', row.name || '体感记录', feedbackSummary(row));
    }
    return section('健康日志时间线', choices('rc-filter', filters, filter, '日志分类') + (rows.join('') || empty('近 30 天暂无对应日志。')),
        '<button type="button" data-rc-go="calendar" class="tr-text">在日历查看 →</button>');
}

export function feedbackLog(snapshot) {
    const rows = (snapshot.current.feedback || []).map(row => '<div class="tr-row">' + icon('monitor_heart') +
        '<span><strong>' + escape(row.name || '体感记录') + '</strong><small>' + escape(feedbackSummary(row)) + '</small></span></div>');
    return section('康复反馈', rows.join('') || empty('当天暂无反馈。请在计划任务结束时填写。'),
        '<small>' + shortRecordsDate(snapshot.date) + '</small>');
}
