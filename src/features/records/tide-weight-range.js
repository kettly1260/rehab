import { escape, icon, choices } from './tide-journal.js';
import { recordsDate, shiftRecordsDay, shiftRecordsMonth } from './snapshot.js';

const DAY = 86400000;
const time = day => Date.parse(day + 'T00:00:00Z');
const dateAt = ts => new Date(ts).toISOString().slice(0, 10);

// Calendar-day intervals are inclusive; UTC arithmetic avoids DST day drift.
export function weightIntervalDays(start, end) {
    if (!recordsDate(start) || !recordsDate(end) || start < '0001-01-01' || start > end) return 0;
    return (time(end) - time(start)) / DAY + 1;
}

export function editWeightIntervalDraft(draft, field, value) {
    draft[field] = value;
    if (field === 'days') {
        const count = Number(value);
        draft.start = Number.isSafeInteger(count) && count >= 1 && value !== '' ?
            shiftRecordsDay(draft.end, 1 - count) : '';
    } else {
        const days = weightIntervalDays(draft.start, draft.end);
        draft.days = days ? String(days) : '';
    }
    return draft;
}

export function resolveWeightInterval(draft, today) {
    const days = weightIntervalDays(draft.start, draft.end);
    if (!days || Number(draft.days) !== days || !recordsDate(today) || draft.end > today) return null;
    return { start: draft.start, end: draft.end, days };
}

export function openWeightInterval(state, model, today) {
    if (state.rangeOpen) { state.rangeOpen = false; return; }
    const end = model.interval?.end || today;
    const days = { week: 7, month: 30, quarter: 90, year: 365 }[model.range] || 30;
    const start = model.interval?.start || (model.range === 'all' && model.raw[0]?.date <= end ?
        model.raw[0].date : shiftRecordsDay(end, 1 - days));
    state.rangeDraft = { start, end, days: String(weightIntervalDays(start, end) || '') };
    state.rangeError = '';
    state.rangeOpen = true;
}

/** @param {any[]} points @param {{low:number,high:number}} state @param {{start:string,end:string}|null} [interval] */
export function tideWeightChartWindow(points, state, interval = null) {
    const first = interval ? time(interval.start) : points[0]?.time || 0;
    const last = interval ? time(interval.end) : points.at(-1)?.time || first;
    const span = last - first || DAY;
    const start = first + span * state.low;
    const end = first + span * state.high;
    const visible = points.filter(p => p.time >= start - 1 && p.time <= end + 1);
    return { first, last, span, start, end, visible };
}

function weightIntervalEditor(model, state) {
    if (!state.rangeOpen) return '';
    const { start, end, days } = state.rangeDraft;
    const dateField = (field, label, value) => '<label>' + label + '<input data-rc-weight-date="' + field +
        '" type="date" min="0001-01-01" max="' + escape(model.today) + '" value="' + escape(value) + '"></label>';
    return '<form class="tide-weight-form tr-weight-interval-form" data-rc-weight-interval novalidate>' +
        '<div class="tide-weight-grid tr-weight-interval-dates">' + dateField('start', '开始日期', start) + dateField('end', '结束日期', end) + '</div>' +
        '<div class="tr-weight-interval-actions"><label>天数（含起止日）<input data-rc-weight-date="days" type="number" inputmode="numeric" min="1" step="1" value="' +
        escape(days) + '"></label><button class="tr-weight-control tr-weight-interval-apply" type="submit">查看趋势</button></div>' +
        '<small>修改天数会以结束日期向前计算。</small><p class="tr-weight-interval-error" role="status" ' +
        (state.rangeError ? '' : 'hidden') + '>' + escape(state.rangeError) + '</p></form>';
}

export function renderWeightIntervalControls(model, state, trendRanges, granularities) {
    const customButton = '<button type="button" class="tr-weight-control tr-weight-custom" data-rc-weight-custom="1" aria-expanded="' +
        state.rangeOpen + '" aria-pressed="' + Boolean(model.interval) + '">' + icon('calendar_month') + '自定义</button>';
    const intervalSummary = model.interval ? '<small class="tr-weight-interval-summary">' +
        escape(model.interval.start + ' 至 ' + model.interval.end + ' · ' + model.interval.days + ' 天') + '</small>' : '';
    return '<div class="tr-weight-range-row">' + choices('rc-weight-range', trendRanges, model.range, '趋势范围') +
        customButton + '</div>' + intervalSummary + weightIntervalEditor(model, state) +
        (['year', 'all', 'custom'].includes(model.range) ? choices('rc-weight-granularity', granularities, model.granularity, '体重数据粒度') : '');
}

export function bindWeightInterval(scope, outlet, weightState, now, isActive, render) {
    scope.listen(outlet, 'input', event => {
        const field = event.target.dataset?.rcWeightDate;
        if (!weightState.rangeOpen || !['start', 'end', 'days'].includes(field)) return;
        const form = event.target.closest('[data-rc-weight-interval]');
        if (!form) return;
        editWeightIntervalDraft(weightState.rangeDraft, field, event.target.value);
        // Keep the untouched field's date picker/keyboard focus; only update its sibling value.
        for (const key of ['start', 'end', 'days']) if (key !== field) {
            const sibling = form.querySelector('[data-rc-weight-date="' + key + '"]');
            if (sibling) sibling.value = weightState.rangeDraft[key];
        }
        weightState.rangeError = '';
        const error = form.querySelector('.tr-weight-interval-error');
        error.hidden = true;
        error.textContent = '';
    });
    scope.listen(outlet, 'submit', event => {
        const form = event.target.closest?.('[data-rc-weight-interval]');
        if (!form || !weightState.rangeOpen || !isActive()) return;
        event.preventDefault();
        const interval = resolveWeightInterval(weightState.rangeDraft, now());
        if (!interval) {
            weightState.rangeError = '请选择有效起止日期（结束不能晚于今天），天数须为正整数。';
            const error = form.querySelector('.tr-weight-interval-error');
            error.hidden = false;
            error.textContent = weightState.rangeError;
            return;
        }
        if (!weightState.customRange) weightState.customGranularity = interval.days > 365 ? 'month' : interval.days > 90 ? 'week' : 'record';
        weightState.customRange = interval;
        weightState.rangeOpen = false;
        weightState.rangeError = '';
        render();
        outlet.querySelector('[data-rc-weight-custom]')?.focus({ preventScroll: true });
    });
}

export function weightTrendSelection(data, state, projection, savedWeight) {
    const interval = state.customRange;
    const range = interval ? 'custom' : data.normalizeWeightTrendRange();
    const raw = (interval ? projection.rows.filter(row => row.date >= interval.start && row.date <= interval.end) :
        data.weightTrendPointsForRange(range, projection)).filter(savedWeight);
    const granularity = interval ? state.customGranularity : data.normalizeWeightGranularity('trend', range);
    return { interval, range, raw, granularity };
}

export function handleWeightRangeControl(key, data, weightState, weightModel, today) {
    if (key.rcWeightCustom) {
        openWeightInterval(weightState, weightModel, today);
    } else if (key.rcWeightRange) {
        weightState.customRange = null;
        weightState.rangeOpen = false;
        weightState.rangeError = '';
        data.setWeightTrendRange?.(key.rcWeightRange);
    } else if (key.rcWeightGranularity) {
        if (weightState.customRange) weightState.customGranularity = key.rcWeightGranularity;
        else data.setWeightTrendGranularity?.(key.rcWeightGranularity);
    } else return false;
    return true;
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

export function weightTrendFocus(weightModel) {
    const first = weightModel?.interval?.start || weightModel?.raw[0]?.date;
    const last = weightModel?.interval?.end || weightModel?.raw.at(-1)?.date;
    const focus = first && last ? first + ' 至 ' + last + '（' + weightModel.raw.length + ' 条测量）' : '我已记录的体重';
    return focus;
}
