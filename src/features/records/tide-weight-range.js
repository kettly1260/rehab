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
    const dateField = (field, label, value) => '<div class="tr-weight-date-cell"><label for="tr-weight-date-' + field + '">' + label +
        '</label><span class="tr-weight-date-field"><input id="tr-weight-date-' + field + '" data-rc-weight-date="' + field +
        '" type="text" inputmode="text" maxlength="10" placeholder="YYYY-MM-DD" aria-label="' + label + '" value="' + escape(value) +
        '"><button type="button" data-weight-calendar="' + field + '" aria-label="选择' + label +
        '" aria-expanded="false" aria-controls="tr-weight-calendar">' + icon('calendar_month') + '</button></span></div>';
    return '<form class="tide-weight-form tr-weight-interval-form" data-rc-weight-interval novalidate>' +
        '<div class="tide-weight-grid tr-weight-interval-dates">' + dateField('start', '开始日期', start) + dateField('end', '结束日期', end) + '</div>' +
        '<div class="tr-weight-calendar" id="tr-weight-calendar" hidden></div>' +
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

// Keep the inline calendar within the interval form, without invoking the OS date dialog.
const validCalendarDate = (value, today) => recordsDate(value) && value >= '0001-01-01' && value <= today;

export function weightCalendarMonth(year, month, today) {
    if (!recordsDate(today) || !Number.isInteger(year) || year < 1 ||
        year > Number(today.slice(0, 4)) || !Number.isInteger(month) || month < 1 || month > 12) return '';
    return [String(year).padStart(4, '0'), String(year === Number(today.slice(0, 4))
        ? Math.min(month, Number(today.slice(5, 7))) : month).padStart(2, '0')].join('-');
}

export function weightCalendarDays(month, today) {
    const first = recordsDate(month + '-01');
    if (!first || first < '0001-01-01' || first > today) return [];
    const offset = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const result = Array(offset).fill('');
    for (let day = first; day.slice(0, 7) === month; day = shiftRecordsDay(day, 1)) result.push(day);
    return result;
}

function bindWeightCalendar(scope, outlet, now, isActive) {
    let field = '', month = '', selected = '';
    let calendar = /** @type {HTMLElement|null} */ (null);
    let trigger = /** @type {HTMLButtonElement|null} */ (null);
    const find = selector => calendar?.querySelector(selector);
    function close() {
        if (calendar) calendar.hidden = true;
        trigger?.setAttribute('aria-expanded', 'false');
        trigger?.focus({ preventScroll: true });
        field = ''; calendar = null; trigger = null;
    }
    function paint(focus = '') {
        if (!calendar || !month) return;
        const today = now();
        const year = Number(month.slice(0, 4));
        const currentMonth = Number(month.slice(5, 7));
        const yearInput = find('[data-calendar-year]');
        const monthInput = find('[data-calendar-month]');
        yearInput.value = String(year);
        for (const option of monthInput.options) option.disabled = year === Number(today.slice(0, 4)) && Number(option.value) > Number(today.slice(5, 7));
        monthInput.value = String(currentMonth);
        find('[data-calendar-step="-1"]').disabled = month <= '0001-01';
        find('[data-calendar-step="1"]').disabled = month >= today.slice(0, 7);
        const days = weightCalendarDays(month, today);
        const activeDay = (days.includes(focus) && focus <= today && focus) || (days.includes(selected) && selected <= today && selected) || month + '-01';
        find('[data-calendar-days]').innerHTML = days.map(day => day ?
            '<button type="button" data-calendar-day="' + day + '" aria-label="' + day +
            '" aria-pressed="' + (day === selected) + '" tabindex="' + (day === activeDay ? '0' : '-1') +
            '"' + (day > today ? ' disabled' : '') + '>' + Number(day.slice(-2)) + '</button>' : '<span></span>').join('');
        if (focus) find('[data-calendar-day="' + activeDay + '"]')?.focus({ preventScroll: true });
    }
    function jump() {
        const year = find('[data-calendar-year]');
        const monthInput = find('[data-calendar-month]');
        const next = weightCalendarMonth(Number(year.value), Number(monthInput.value), now());
        if (next && next !== month) { month = next; paint(); }
        else {
            // Native number inputs can emit a delayed change on blur after Enter.
            // Keep the existing day buttons so the newly focused day survives.
            year.value = String(Number(month.slice(0, 4)));
            monthInput.value = String(Number(month.slice(5, 7)));
        }
    }
    scope.listen(outlet, 'click', event => {
        if (!isActive()) return;
        const button = event.target.closest?.('button');
        if (!button) return;
        const target = button.dataset.weightCalendar;
        if (target) {
            if (trigger === button && calendar?.isConnected && !calendar.hidden) { close(); return; }
            if (calendar) calendar.hidden = true;
            trigger?.setAttribute('aria-expanded', 'false');
            trigger = button;
            field = target;
            const form = button.closest('[data-rc-weight-interval]');
            calendar = form?.querySelector('#tr-weight-calendar') || null;
            if (!calendar) return;
            const today = now();
            const current = form.querySelector('[data-rc-weight-date="' + field + '"]').value;
            selected = validCalendarDate(current, today) ? current : today;
            month = selected.slice(0, 7);
            calendar.innerHTML = '<div class="tr-weight-calendar-head"><button type="button" data-calendar-step="-1" aria-label="上个月">' + icon('chevron_left') + '</button>' +
                '<input type="number" data-calendar-year aria-label="年份（直接输入）" inputmode="numeric" min="1" max="' + Number(today.slice(0, 4)) + '" step="1">' +
                '<select data-calendar-month aria-label="月份">' + Array.from({length:12}, (_, i) => '<option value="' + (i + 1) + '">' + (i + 1) + '月</option>').join('') + '</select>' +
                '<button type="button" data-calendar-step="1" aria-label="下个月">' + icon('chevron_right') + '</button></div>' +
                '<div class="tr-weight-calendar-grid" aria-hidden="true">' + ['一','二','三','四','五','六','日'].map(day => '<span>' + day + '</span>').join('') + '</div>' +
                '<div class="tr-weight-calendar-grid" role="group" aria-label="选择日期" data-calendar-days></div>' +
                '<button type="button" class="tr-weight-calendar-cancel" data-calendar-cancel>取消</button>';
            calendar.hidden = false;
            button.setAttribute('aria-expanded', 'true');
            calendar.setAttribute('role', 'group');
            calendar.setAttribute('aria-label', field === 'start' ? '开始日期日历' : '结束日期日历');
            paint(selected);
        } else if (calendar?.isConnected && calendar.contains(button)) {
            if (button.hasAttribute('data-calendar-cancel')) close();
            else if (button.dataset.calendarStep) {
                const next = shiftRecordsMonth(month, Number(button.dataset.calendarStep));
                if (next >= '0001-01' && next <= now().slice(0, 7)) { month = next; paint(); }
            } else if (validCalendarDate(button.dataset.calendarDay, now())) {
                const input = /** @type {HTMLInputElement|null|undefined} */ (calendar.closest('[data-rc-weight-interval]')?.querySelector('[data-rc-weight-date="' + field + '"]'));
                if (!input) return;
                input.value = button.dataset.calendarDay;
                input.dispatchEvent(new Event('input', {bubbles:true}));
                close();
            }
        }
    });
    scope.listen(outlet, 'change', event => {
        if (isActive() && calendar?.isConnected && calendar.contains(event.target) &&
            event.target.matches('[data-calendar-year],[data-calendar-month]')) jump();
    });
    scope.listen(outlet, 'keydown', event => {
        if (!isActive() || !calendar?.isConnected || !calendar.contains(event.target)) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
        else if (event.key === 'Enter' && event.target.matches('[data-calendar-year]')) { event.preventDefault(); jump(); }
        else if (event.target.dataset.calendarDay) {
            const delta = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
            if (delta === undefined) return;
            event.preventDefault();
            const day = shiftRecordsDay(event.target.dataset.calendarDay, delta);
            if (validCalendarDate(day, now())) { month = day.slice(0, 7); paint(day); }
        }
    });
}

export function bindWeightInterval(scope, outlet, weightState, now, isActive, render) {
    bindWeightCalendar(scope, outlet, now, isActive);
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
