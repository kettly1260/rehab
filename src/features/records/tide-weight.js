import { escape, icon, empty, pretty, choices, section } from './tide-journal.js';
import { recordsDate, recordAmount, shortRecordsDate, shiftRecordsDay, shiftRecordsMonth } from './snapshot.js';

const DAY = 86400000;
const trendRanges = [['week', '7天'], ['month', '30天'], ['quarter', '90天'], ['year', '1年'], ['all', '全部']];
const recordRanges = [['week', '周'], ['month', '月'], ['year', '年'], ['all', '全部']];
const granularities = [['record', '记录'], ['week', '周均'], ['month', '月均']];
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const time = day => Date.parse(day + 'T00:00:00Z');
const dateAt = ts => new Date(ts).toISOString().slice(0, 10);
const signed = (n, digits) => (n > 0 ? '+' : '') + pretty(n, digits);
const control = (key, value, label, glyph, disabled = false) =>
    '<button type="button" class="tr-weight-control" data-rc-weight-' + key + '="' + escape(value) + '" aria-label="' +
    escape(label) + '" title="' + escape(label) + '"' + (disabled ? ' disabled' : '') + '>' + icon(glyph) + '</button>';
const savedWeight = row => row && recordAmount(row.weight) && recordsDate(row.date);

export function createTideWeightState() {
    return { selected: '', low: 0, high: 1, series: '', expanded: Object.create(null), allMonths: false };
}

export function nextWeightRecordAnchor(anchor, range, step) {
    if (!recordsDate(anchor) || !['week', 'month', 'year'].includes(range) || ![-1, 1].includes(step)) return anchor;
    if (range === 'week') return shiftRecordsDay(anchor, step * 7);
    const month = shiftRecordsMonth(anchor.slice(0, 7), step * (range === 'year' ? 12 : 1));
    if (!month) return anchor;
    const nextMonth = shiftRecordsMonth(month, 1);
    const last = nextMonth ? dateAt(time(nextMonth + '-01') - DAY).slice(-2) : '31';
    return month + '-' + String(Math.min(Number(anchor.slice(-2)), Number(last))).padStart(2, '0');
}

const sourceLabel = src => src === 'mi-scale' ? '小米体重秤' : src === 'zepp-life' ? 'Zepp Life' : src === 'heytap-health' ? '欢太健康' : '';

export function tideWeightModel(data, snapshot, state) {
    // Own the sorted projection only for this synchronous model build. A
    // direct row edit, restore, or date change always reads fresh source rows.
    const rows = data.sortedWeights();
    const projection = { rows, ordered: rows.every((row, i) => typeof row.date === 'string' && (!i || rows[i - 1].date <= row.date)) };
    const range = data.normalizeWeightTrendRange();
    const raw = data.weightTrendPointsForRange(range, projection).filter(savedWeight);
    const granularity = data.normalizeWeightGranularity('trend', range);
    const points = data.weightChartPointsForDisplay(raw, granularity)
        .filter(savedWeight).map((row, index) => ({
            key: String(index), date: row.date, time: time(row.date), value: Number(row.weight), note: row.note || '',
            source: granularity === 'record' ? (sourceLabel(row.source) || '原始测量') :
                (granularity === 'week' ? '周均值' : '月均值') + (row.count > 0 ? '（' + row.count + ' 次）' : '')
        })).sort((a, b) => a.time - b.time);
    const series = [range, granularity, raw[0]?.date, raw.at(-1)?.date].join('/');
    if (state.series !== series) {
        state.series = series;
        state.selected = '';
        state.low = 0;
        state.high = 1;
    }
    const recordRange = data.normalizeWeightRecordRange();
    const recordPeriod = data.weightRecordPeriod(recordRange, projection);
    const records = data.weightRecordPointsForRange(recordRange, recordPeriod, projection).filter(savedWeight);
    const canAdvance = recordRange !== 'all' && data.dateKey(recordPeriod.end) < data.logicalDateKey();
    const last = snapshot.latestWeight;
    const previous = snapshot.previousWeight;
    const height = recordAmount(data.db?.health?.height);
    const goal = snapshot.target.weight || null;
    const bmi = height && last ? last.weight / (height / 100) ** 2 : null;
    const bmiLabel = bmi === null ? '' : data.bmiCategory?.(bmi)?.label || '';
    const firstPoint = points[0];
    const lastPoint = points.at(-1);
    const hasTrend = firstPoint && lastPoint && lastPoint.time > firstPoint.time;
    const delta = hasTrend ? lastPoint.value - firstPoint.value : null;
    const rate = delta === null ? null : delta / ((lastPoint.time - firstPoint.time) / DAY);
    let tone = delta === null ? '样本不足（需 ≥2 个测量日期）' : Math.abs(delta) < 0.05 ? '基本持平' :
        delta > 0 ? '较前期上升' : '较前期下降';
    const direction = snapshot.target.type === 'gain' ? 1 : snapshot.target.type === 'loss' ? -1 :
        goal && last && Math.abs(goal - last.weight) > .5 ? Math.sign(goal - last.weight) : 0;
    const aligned = delta !== null && Math.abs(delta) >= .05 && direction === Math.sign(delta);
    if (aligned) tone = direction > 0 ? '符合增重方向' : '符合减重方向';
    const hb = data.db?.prefs?.healthBridge || {};
    const c = hb.inboxCursors || {};
    const ready = data.cfg?.solSyncSpace === 'isolated-v2' && (data.cfg.mode === 's3' || data.cfg.mode === 'webdav');
    const st = k => ({ synced: '已获取', 'up-to-date': '最新', empty: '暂无', error: '失败' })[c[k]?.status] || '未查';
    const bridgeSummary = hb.mode === 'local-only' ? '同步桥：纯本地 PWA 模式'
        : !ready ? '同步桥：未配置云端（支持文件导入 / 本地通知）'
            : '同步桥：Zepp ' + st('zepp-life') + ' · 欢太 ' + st('heytap-health');
    return { raw, points, range, granularity, recordRange, recordPeriod, records, canAdvance, last, previous, height, goal, bmi, bmiLabel, delta, rate, tone, aligned, bridgeSummary };
}

export function tideWeightHero(model, quick, scaleEnabled) {
    const { last, previous, height } = model;
    const lastSrc = sourceLabel(last?.source);
    const detail = !last ? '暂无体重测量记录，点击下方录入' : last.date +
        (previous ? ' · 较上次 ' + signed(last.weight - previous.weight, 2) + ' kg' : ' · 首次记录（仅 1 条样本）') +
        (lastSrc ? ' · ' + lastSrc : '');
    return '<div class="tr-hero-head"><div><span class="tr-kicker">体重与长期趋势 · ' +
        (height ? '身高 ' + pretty(height) + ' cm' : '未设身高') + '</span><div class="tr-metric"><strong>' +
        (last ? pretty(last.weight, 2) : '未记录') + '</strong><span>' + (last ? 'kg' : '') +
        '</span></div><p>' + escape(detail) + '</p></div></div><div class="tr-quick-row tr-weight-actions">' +
        quick('add-weight', '记录体重', 'monitor_weight', true) +
        quick('import-health', '导入 / 同步', 'sync') +
        (scaleEnabled ? quick('scan-weight', '蓝牙秤读取', 'bluetooth') : '') +
        quick('report', '体重周期报告', 'assignment') + quick('weight-ai', '问 AI 体重趋势', 'auto_awesome') + '</div>' +
        (model.bridgeSummary ? '<button type="button" class="tr-text tr-rx-status tr-weight-bridge-status" data-rc-action="import-health">' + escape(model.bridgeSummary) + ' ›</button>' : '');
}

export function tideWeightChartWindow(points, state) {
    const first = points[0]?.time || 0;
    const last = points.at(-1)?.time || first;
    const span = last - first || DAY;
    const start = first + span * state.low;
    const end = first + span * state.high;
    const visible = points.filter(p => p.time >= start - 1 && p.time <= end + 1);
    return { first, last, span, start, end, visible };
}

/** @param {ReturnType<typeof tideWeightModel>} model @param {ReturnType<typeof createTideWeightState>} state
 * @param {string} command @param {number|string|null} [amount] @param {number|null} [center] */
export function changeTideWeightChart(model, state, command, amount = null, center = null) {
    const points = model.points;
    if (points.length < 2) return;
    const active = Math.max(0, points.findIndex(p => p.key === state.selected || !state.selected && p === points.at(-1)));
    if (command === 'seek') {
        const point = points.find(p => p.key === amount);
        if (point) state.selected = point.key;
        return;
    }
    if (command === 'select') {
        const point = points[clamp(active + Number(amount), 0, points.length - 1)];
        state.selected = point.key;
        const { first, span } = tideWeightChartWindow(points, state);
        const pos = (point.time - first) / span;
        const size = state.high - state.low;
        if (pos < state.low || pos > state.high) {
            state.low = clamp(pos - size / 2, 0, 1 - size);
            state.high = state.low + size;
        }
        return;
    }
    const { first, last, span } = tideWeightChartWindow(points, state);
    if (last === first) return;
    let size = state.high - state.low;
    if (command === 'reset') { state.low = 0; state.high = 1; return; }
    if (command === 'pan') {
        state.low = clamp(state.low + size * .35 * Number(amount), 0, 1 - size);
    } else if (command === 'zoom') {
        const focus = center ?? clamp((points[active].time - first) / span, 0, 1);
        size = clamp(size * Number(amount), .18, 1);
        state.low = clamp(focus - size / 2, 0, 1 - size);
    } else return;
    state.high = state.low + size;
    const { visible } = tideWeightChartWindow(points, state);
    if (visible.length && !visible.some(p => p.key === state.selected)) state.selected = visible.at(-1).key;
}

function tideWeightPlot(model, state) {
    const { points, granularity, goal } = model;
    const plotTitle = granularity === 'record' ? '原始测量轨迹' : granularity === 'week' ? '周均值趋势' : '月均值趋势';
    const note = granularity === 'record' ? '按真实日期间隔排布，未测量日期不补齐' :
        (granularity === 'week' ? '按周一为始周均值聚合' : '按自然月均值聚合');
    const { first, last, start, end, visible } = tideWeightChartWindow(points, state);
    const active = points.find(p => p.key === state.selected) || visible.at(-1) || points.at(-1);
    const meta = '<div class="tr-weight-plot-meta"><div><h3>体重趋势（' + plotTitle + '）</h3><small>' + note +
        '</small></div><div class="tr-weight-readout" aria-live="polite"><strong>' +
        (active ? pretty(active.value, 2) + ' kg' : '0 条记录') + '</strong>' +
        (active ? '<small>' + escape(active.date + ' · ' + active.source) + '</small>' : '') + '</div></div>';
    if (!points.length) return '<figure class="tr-weight-figure">' + meta + empty('该时间范围暂无测量记录。') + '</figure>';
    const allOnOneDay = first === last;
    const values = visible.map(p => p.value);
    if (goal) values.push(goal);
    if (!values.length && active) values.push(active.value);
    const low = values.reduce((a, b) => Math.min(a, b), Infinity);
    const high = values.reduce((a, b) => Math.max(a, b), -Infinity);
    const margin = Math.max((high - low) * .14, (2 - high + low) / 2);
    const min = low - margin, max = high + margin;
    const y = n => (12 + (max - n) * 112 / (max - min)).toFixed(1);
    const x = ts => (allOnOneDay ? 192 : 38 + (ts - start) * 308 / (end - start)).toFixed(1);
    const grid = [max, (2 * max + min) / 3, (max + 2 * min) / 3, min].map(n => '<line x1="38" x2="346" y1="' + y(n) +
        '" y2="' + y(n) + '"/><text x="32" y="' + (Number(y(n)) + 3.5) + '" text-anchor="end">' + pretty(n, 1) + '</text>').join('');
    const times = allOnOneDay ? [first] : [start, (start + end) / 2, end];
    const ticks = times.map((ts, i) => '<text x="' + x(ts) + '" y="142" text-anchor="' +
        (times.length === 1 || i === 1 ? 'middle' : i === 0 ? 'start' : 'end') + '">' + shortRecordsDate(dateAt(ts)) + '</text>').join('');
    const marker = goal ? '<line class="tr-weight-goal" x1="38" x2="346" y1="' + y(goal) + '" y2="' + y(goal) + '"/>' : '';
    let lines = '', fill = '', chunk = [];
    const finish = () => {
        if (chunk.length < 2) return;
        const path = chunk.map(p => x(p.time) + ' ' + y(p.value)).join(' L');
        lines += '<path class="tr-weight-line" d="M' + path + '"/>';
        fill += '<path fill="url(#tr-weight-area)" d="M' + path + ' V124 H' + x(chunk[0].time) + ' Z"/>';
    };
    if (!allOnOneDay) for (const p of visible) {
        const prev = chunk.at(-1);
        if (prev && granularity === 'record' && (p.time - prev.time) / DAY > 5) {
            finish();
            lines += '<path class="tr-weight-line is-gap" d="M' + x(prev.time) + ' ' + y(prev.value) + ' L' + x(p.time) + ' ' + y(p.value) + '"/>';
            chunk = [];
        }
        chunk.push(p);
    }
    finish();
    const dots = visible.map(p => '<circle class="tr-weight-point' + (p === active ? ' is-active' : '') + '" cx="' + x(p.time) +
        '" cy="' + y(p.value) + '" r="' + (p === active ? '5.2' : '3.8') + '" data-rc-weight-point="' + p.key +
        '" role="button" tabindex="' + (p === active ? '0' : '-1') + '" aria-label="' + escape(p.date + ' ' + pretty(p.value, 2) + ' kg') +
        '" aria-pressed="' + (p === active) + '"><title>' + escape(p.date + ' · ' + pretty(p.value, 2) + ' kg' + (p.note ? ' · ' + p.note : '')) +
        '</title></circle>').join('');
    const svg = '<svg viewBox="0 0 360 148" role="group" aria-label="体重趋势图，' + points.length +
        ' 条记录"><defs><linearGradient id="tr-weight-area" x2="0%" y2="100%"><stop stop-color="var(--tide-accent)" stop-opacity=".24"/>' +
        '<stop offset="1" stop-color="var(--tide-accent)" stop-opacity=".01"/></linearGradient></defs><g class="tr-weight-grid">' +
        grid + ticks + '</g>' + fill + marker + lines + dots + '</svg>';
    const index = active ? points.indexOf(active) : -1;
    const size = state.high - state.low;
    const toolbar = points.length < 2 ? '' : '<div class="tr-weight-toolbar" role="group" aria-label="趋势图控制">' +
        control('chart', 'prev', '查看前一个数据点', 'skip_previous', index <= 0) +
        control('chart', 'next', '查看后一个数据点', 'skip_next', index >= points.length - 1) + (allOnOneDay ? '' :
            control('chart', 'left', '图表向左平移', 'chevron_left', state.low <= .001) +
            control('chart', 'out', '缩小时间范围', 'remove', size >= .999) +
            control('chart', 'in', '放大时间范围', 'add', size <= .181) +
            control('chart', 'right', '图表向右平移', 'chevron_right', state.high >= .999) +
            control('chart', 'reset', '重置图表缩放范围', 'restart_alt', size >= .999)) + '</div>';
    const single = allOnOneDay ? empty('仅有一个测量日期，新增另一天的测量后显示连续趋势。') :
        !visible.length ? empty('当前缩放区间没有测量，平移或重置可返回完整趋势。') : '';
    return '<figure class="tr-weight-figure">' + meta + '<div class="tr-weight-canvas" data-rc-weight-canvas>' +
        svg + single + '</div><div class="tr-weight-legend" aria-label="图例"><span>' + (granularity === 'record' ? '测量体重' : '周期均值') +
        '</span>' + (goal ? '<span class="is-goal">目标 ' + pretty(goal, 1) + ' kg</span>' : '') + '</div>' + toolbar + '</figure>';
}

function recordRow(row) {
    const label = sourceLabel(row.source);
    const source = label ? '<span class="tr-weight-source">' + label + '</span>' : '';
    const fat = recordAmount(row.bodyComposition?.bodyFatPct);
    const impedance = recordAmount(row.bodyComposition?.impedance ?? row.impedance);
    const meta = row.date + (fat ? ' · 体脂 ' + pretty(fat, 1) + '%' : '') + (impedance ? ' · 阻抗 ' + impedance + 'Ω' : '') + (row.note ? ' · ' + row.note : '');
    return '<div class="tr-weight-entry"><i aria-hidden="true"></i><div><strong>' + pretty(row.weight, 2) + ' kg</strong>' + source +
        '<small>' + escape(meta) + '</small></div>' + (row.id ? control('delete', row.id, '删除 ' + row.date + ' 体重', 'delete') : '') + '</div>';
}

export function tideWeightSections(model, state) {
    const trendControls = choices('rc-weight-range', trendRanges, model.range, '趋势范围') +
        (['year', 'all'].includes(model.range) ? choices('rc-weight-granularity', granularities, model.granularity, '体重数据粒度') : '');
    const stageRows = [
        ['BMI 指数', model.bmi === null ? '—' : pretty(model.bmi, 1), model.bmi === null ? (model.height ? '待记录体重' : '未设身高') : model.bmiLabel || '身高 ' + pretty(model.height) + ' cm'],
        ['区间变化', model.delta === null ? '—' : signed(model.delta, 2) + ' kg', model.tone],
        model.goal ? ['目标体重', pretty(model.goal, 1) + ' kg', model.last ? '当前较目标 ' + signed(model.last.weight - model.goal, 1) + ' kg' : '已设置目标']
            : ['日均速率', model.rate === null ? '—' : signed(model.rate, 3) + ' kg/天', '未设目标体重']
    ];
    const stage = '<dl class="tr-ledger tr-weight-stage">' + stageRows.map(([label,value,sub],i) =>
        '<div' + (i === 1 && model.aligned ? ' class="is-aligned"' : '') + '><dt>' + escape(label) +
        '</dt><dd>' + escape(value) + '</dd><small>' + escape(sub) + '</small></div>').join('') + '</dl>';
    const window = model.recordPeriod;
    const rows = model.records.slice().reverse();
    const grouped = ['year', 'all'].includes(model.recordRange);
    const groups = new Map();
    for (const row of grouped ? rows : rows.slice(3)) {
        const key = row.date.slice(0, 7);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    const presented = [...groups.entries()].slice(0, state.allMonths ? undefined : 4);
    const groupMarkup = presented.map(([key, items], index) => {
        const open = state.expanded[key] ?? (grouped && index === 0);
        return '<div class="tr-weight-month"><button type="button" data-rc-weight-fold="' + key + '" aria-expanded="' + open + '">' +
            key.slice(0,4) + '年' + Number(key.slice(5)) + '月<small>' + items.length + ' 条记录</small>' +
            icon(open ? 'expand_less' : 'expand_more') + '</button>' + (open ? '<div>' + items.map(recordRow).join('') + '</div>' : '') + '</div>';
    }).join('');
    const recordContent = choices('rc-weight-record-range', recordRanges, model.recordRange, '账本周期') +
        '<div class="tr-weight-ledger-nav">' + control('shift', '-1', '上一周期', 'chevron_left', model.recordRange === 'all') +
        '<div><strong>' + escape(window.title) + '（' + rows.length + ' 条）</strong><small>' + escape(window.sub) + '</small></div>' +
        control('shift', '1', '下一周期', 'chevron_right', !model.canAdvance) + '</div>' +
        (!rows.length ? empty('该周期暂无体重测量记录。') : '<div class="tr-weight-entries">' +
            (grouped ? '' : rows.slice(0,3).map(recordRow).join('')) + groupMarkup + '</div>') +
        (!state.allMonths && groups.size > 4 ? '<button class="tr-text" type="button" data-rc-weight-more="1">展开全部 ' + groups.size + ' 个月份历史</button>' : '') +
        '<small class="tr-weight-ledger-note">可新增、删除与撤销；单条记录暂不支持行内修改。</small>';
    return {
        trend: section('体重变化趋势', trendControls + tideWeightPlot(model, state), '<small>当前范围 ' + model.raw.length + ' 条测量</small>'),
        stage: section('阶段指标与参考', stage, !model.height || !model.goal ?
            '<button class="tr-text" data-rc-action="' + (!model.height ? 'health-profile' : 'goal') + '" type="button">在档案补充身高/目标 →</button>' : ''),
        records: section('体重记录账本', recordContent, '<button class="tr-text" data-rc-action="add-weight" type="button">＋记录</button>')
    };
}
