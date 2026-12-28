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
    // The reference is an editorial snapshot, not an index of report rows.
    const report = list.find(item => item.kind === 'weekly') || list[0];
    let card = empty('暂无阶段复盘，可从实际记录生成离线周报/月报。');
    if (report) {
        const versions = Array.isArray(report.versions) ? report.versions.filter(Boolean) : [];
        const version = versions.find(v => v.id === report.activeVersionId) || versions.at(-1);
        const ai = version?.ai || report.ai || {};
        const model = ai.model === 'offline' ? '离线规则' : ai.model || '';
        const kind = report.kind === 'monthly' ? 'monthly' : 'weekly';
        card = '<div class="tr-report-snapshot"><div class="tr-card-head"><h3>' +
            (kind === 'monthly' ? '月报' : '周报') + ' · ' + escape(report.periodStart) + ' 至 ' +
            escape(report.periodEnd) + '</h3>' + (model ? '<span class="tr-log-badge" data-tone="' +
                (ai.model === 'offline' ? 'success' : 'weight') + '">' + escape(model) + '</span>' : '') +
            '</div><p>' + escape(ai.summary || version?.content || report.content || '暂无总结') + '</p><button type="button" class="tr-text tr-report-row" data-rc-report="' +
            escape(report.id) + '" data-rc-report-kind="' + kind + '">阅读复盘与历史版本 →</button></div>';
    }
    return section('阶段复盘与归档', card,
        '<button class="tr-text" data-rc-action="report" type="button">见全部报告 →</button>');
}

const filters = [['all', '全部'], ['diet', '饮食'], ['weight', '体重'], ['training', '训练'], ['rehab', '康复反馈']];
export function rhythm(snapshot) {
    const days = new Map(snapshot.recent);
    const offset = (new Date(snapshot.date + 'T12:00:00Z').getUTCDay() + 6) % 7;
    const start = shiftRecordsDay(snapshot.date, -(offset + 7));
    const fortnight = Array.from({ length: 14 }, (_, i) => {
        const date = shiftRecordsDay(start, i);
        const day = days.get(date);
        const marks = day ? [day.foods.length, day.weights.length, day.training.length || day.exercises.length, day.feedback?.length] : [];
        const tags = filters.slice(1).filter((_, n) => marks[n]);
        const text = tags.map(([, title]) => title).join(' · ') || '未记录';
        const points = tags.map(([kind]) => '<i data-kind="' + kind + '"></i>').join('');
        return '<button type="button" data-rc-day="' + date + '"' +
            (tags.length ? ' class="has-rec"' : '') + (date === snapshot.date ? ' aria-current="date"' : '') +
            ' aria-label="' + date + ' ' + text + '">' + Number(date.slice(8)) + '<span class="tr-calendar-marks">' + points + '</span></button>';
    });
    const head = '<div class="tr-rhythm-head" aria-hidden="true">' +
        ['一','二','三','四','五','六','日'].map(d => '<span>' + d + '</span>').join('') + '</div>';
    return section('近两周记录节律', head + '<div class="tr-rhythm">' + fortnight.join('') + '</div>', '<small>点按日期跳日历</small>');
}

function feedbackSummary(f) {
    return [f.pain === null ? '' : '疼痛 ' + f.pain + '/10', f.rpe === null ? '' : 'RPE ' + f.rpe + '/5'].filter(Boolean).join(' · ') || '已提交';
}

// A category retains its name and glyph as well as color; no color-only encoding.
export function logBadge(tone, label) {
    const glyphs = { weight: 'monitor_weight', diet: 'restaurant', training: 'fitness_center',
        rehab: 'monitor_heart', pain: 'monitor_heart', cardio: 'directions_run', stretch: 'accessibility_new', success: 'check' };
    return '<span class="tr-log-badge" data-tone="' + tone + '">' + icon(glyphs[tone] || 'assignment') +
        escape(label) + '</span>';
}
export function trainingTone(row) {
    const type = String(row.type || '').toLowerCase();
    return type === 'rehab' || row.planType === 'rehab' || (row.actions || []).some?.(a => a?.sourceRef?.kind === 'prescription' || a?.prescriptionActionId) ? ['rehab', '康复'] : type === 'stretch' ? ['stretch', '拉伸'] :
        type === 'strength' ? ['training', '力量'] : row.cardio || ['cardio','walk','run','cycling','bike','swim'].includes(type) ?
            ['cardio', '有氧'] : ['training', '训练'];
}
function clockLabel(row) {
    const value = String(row.time || '');
    return /^\d{1,2}:\d{2}$/.test(value) ? value : String(row.date || '').match(/^\d{4}-\d{2}-\d{2} (\d{2}:\d{2})(?::\d{2})?$/)?.[1] || '';
}
export function timeline(data, snapshot, filter) {
    const groups = [];
    let count = 0;
    const sessions = new Set();
    const sessionCounts = new Map();
    for (const [,day] of snapshot.recent) for (const row of day.training) if (row.sessionId)
        sessionCounts.set(row.sessionId, (sessionCounts.get(row.sessionId) || 0) + 1);
    for (const [date, day] of snapshot.recent) {
        if (count >= 14) break;
        const group = [];
        const add = (key, tone, kind, title, caption, value, opts = {}) => {
            if ((filter !== 'all' && key !== filter) || count >= 14) return;
            count++;
            const route = opts.detail ? 'data-rc-detail="' + escape(opts.detail) + '"' :
                'data-rc-event="' + key + '" data-day="' + date + '"';
            const remove = opts.remove ? '<button type="button" class="tr-item-btn tr-log-delete" ' +
                opts.remove + ' aria-label="删除' + escape(title) + '">' + icon('delete') + '</button>' : '';
            group.push({ time: opts.time || '', html: '<div class="tr-log-entry" data-tone="' + tone + '"><i class="tr-log-dot" aria-hidden="true"></i>' +
                '<button class="tr-event" type="button" ' + route + '><span class="tr-log-title">' +
                logBadge(opts.badgeTone || tone, kind) + '<strong>' + escape(title) + '</strong></span><small>' +
                escape(caption) + '</small></button><span class="tr-log-right"><b>' +
                escape(value) + '</b>' + remove + '</span></div>' });
        };
        for (const row of day.weights) add('weight', 'weight', row.source === 'mi-scale' ? '秤测量' : '体重',
            pretty(row.weight, 2) + ' kg', [clockLabel(row), row.note || '体重测量'].filter(Boolean).join(' · '),
            pretty(row.weight, 1) + ' kg', { time: clockLabel(row), remove: row.id ? 'data-rc-weight-delete="' + escape(row.id) + '"' : '' });
        for (const [meal, label] of Object.entries(meals)) {
            const list = day.foods.filter(row => (Object.hasOwn(meals, row.meal) ? row.meal : 'snack') === meal);
            if (list.length) add('diet', 'diet', label,
                (list.slice(0, 2).map(row => row.name).join('、') || '饮食记录') + (list.length > 2 ? ' 等' + list.length + '项' : ''),
                [clockLabel(list[0]), '蛋白 ' + pretty(list.reduce((n, row) => n + (Number(row.pro) || 0), 0)) + 'g'].filter(Boolean).join(' · '),
                pretty(list.reduce((n, row) => n + (Number(row.cal) || 0), 0)) + ' kcal', {
                    time: clockLabel(list[0]), remove: list.length === 1 && list[0].id ? 'data-rc-food-delete="' + escape(list[0].id) + '"' : ''
                });
        }
        for (const row of day.training) {
            if (row.isSharedGoalSlice && day.training.some(other => other.sessionId && other.sessionId === row.sessionId && !other.isSharedGoalSlice)) continue;
            if (row.sessionId && sessions.has(row.sessionId)) continue;
            if (row.sessionId) sessions.add(row.sessionId);
            const [tone, kind] = trainingTone(row);
            const names = data.historyNames?.(row) || [];
            const duration = Number(row.duration ?? row.totalSec) || (Number(row.minutes ?? row.durationMin) || 0) * 60;
            add('training', tone === 'cardio' || tone === 'stretch' ? 'training' : tone, kind, row.name || names[0] || '训练记录',
                [clockLabel(row), names.slice(0,3).join(' · ')].filter(Boolean).join(' · '),
                minutes(duration) + ' 分', row.id ? { badgeTone: tone, detail: row.id, time: clockLabel(row),
                    remove: !row.sessionId || sessionCounts.get(row.sessionId) === 1 ? 'data-rc-delete="' + escape(row.id) + '" data-rc-delete-kind="history"' : '' } : {});
        }
        for (const row of day.exercises) {
            const [tone] = trainingTone(row);
            add('training', tone === 'cardio' || tone === 'stretch' ? 'training' : tone, '补录运动', data.exerciseLabel?.(row.type, row) || '运动记录',
                [clockLabel(row), row.note].filter(Boolean).join(' · '), pretty(row.minutes || 0) + ' 分',
                { badgeTone: tone, time: clockLabel(row), remove: row.id ? 'data-rc-delete="' + escape(row.id) + '" data-rc-delete-kind="exercise"' : '' });
        }
        for (const row of day.feedback || []) add('rehab', 'pain', '康复反馈', row.name || '体感记录',
            feedbackSummary(row), row.pain === null ? '未填' : row.pain + '/10', {badgeTone: row.pain === null ? 'weight' : row.pain >= 4 ? 'pain' : 'success'});
        if (group.length) groups.push('<div class="tr-log-day"><div class="tr-log-day-head"><time datetime="' + date +
            '">' + (date === snapshot.date ? '所选日期 · ' + shortRecordsDate(date) : date) + '</time><span>' +
            group.length + ' 项</span></div>' + group.sort((a,b) => b.time.localeCompare(a.time)).map(row => row.html).join('') + '</div>');
    }
    return section('健康日志时间线', choices('rc-filter', filters, filter, '日志分类') +
        (groups.join('') || empty('近 30 天暂无对应日志。')),
        '<button type="button" data-rc-go="calendar" class="tr-text">在日历查看 →</button>');
}

export function feedbackLog(snapshot) {
    const rows = (snapshot.current.feedback || []).map(row => '<div class="tr-row">' + icon('monitor_heart') +
        '<span><strong>' + escape(row.name || '体感记录') + '</strong><small>' + escape(feedbackSummary(row)) + '</small></span></div>');
    return section('康复反馈', rows.join('') || empty('当天暂无反馈。请在计划任务结束时填写。'),
        '<small>' + shortRecordsDate(snapshot.date) + '</small>');
}
