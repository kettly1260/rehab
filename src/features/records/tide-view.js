import {
    recordViews, recordsDate, shiftRecordsDay, shortRecordsDate, recordsSnapshot, recordsTrend, trendMetrics,
    shiftRecordsMonth
} from './snapshot.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch]);
const icon = name => '<span class="material-symbols-rounded" aria-hidden="true">' + name + '</span>';
const empty = text => '<p class="tide-records-empty">' + escape(text) + '</p>';
const pretty = (number, precision = 0) => Number(number).toFixed(precision);
const meals = Object.freeze({ breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' });
const minutes = seconds => Math.round(seconds / 60);
const weekMonth = [['week', '本周'], ['month', '本月']];
const recentRanges = [['7', '7天'], ['30', '30天']];

function quick(action, label, symbol, primary = false) {
    return '<button type="button" class="tr-quick' + (primary ? ' tr-primary' : '') + '" data-rc-action="' + action + '">' + icon(symbol) + '<span>' + label + '</span></button>';
}

function choices(attribute, options, value, label) {
    return '<div class="tr-choices" role="group" aria-label="' + label + '">' + options.map(([k, title]) =>
        '<button type="button" data-' + attribute + '="' + k + '" aria-pressed="' + (k === String(value)) + '">' + title + '</button>').join('') + '</div>';
}

function card(title, html, qualifier = '') {
    return '<section class="tr-card"><div class="tr-card-head"><h2>' + title + '</h2>' + qualifier + '</div>' + html + '</section>';
}

function shell() {
    return '<div class="tide-records" data-tide-records>' +
        '<div class="tr-intro"><svg class="tr-wake" viewBox="0 0 540 140" preserveAspectRatio="none" aria-hidden="true">' +
        '<path d="M-8 122 C147 35 201 143 327 85 S452 4 546 59 M-10 133 C147 53 218 155 340 97 S458 20 552 74 M-12 142 C145 69 222 167 351 108 S470 37 556 92"/></svg>' +
        '<header class="tr-header"><span class="tr-title" aria-hidden="true">记录</span>' +
        '<div class="tr-header-actions"><button type="button" data-rc-action="goal">' + icon('flag') +
        '<span data-rc-slot="goal">目标设置</span></button><button type="button" data-rc-action="report">' + icon('assignment') + '阶段报告</button></div></header>' +
        '<nav class="tr-tabs" role="tablist" aria-label="记录分类">' + recordViews.map(([key, text]) =>
            '<button id="tr-tab-' + key + '" type="button" role="tab" aria-controls="tr-panel" data-rc-view="' + key + '">' + text + '</button>').join('') +
        '</nav><div class="tr-date" aria-label="记录日期栏">' +
        '<button class="tr-step" type="button" aria-label="前一天" data-rc-shift="-1">' + icon('chevron_left') + '</button>' +
        '<label class="tr-picker">' + icon('calendar_month') + '<b aria-hidden="true" data-rc-slot="date"></b>' +
        '<input type="date" aria-label="选择记录日期" id="tideRecordsDate"></label>' +
        '<button class="tr-step" type="button" aria-label="后一天" data-rc-shift="1">' + icon('chevron_right') + '</button>' +
        '<button class="tr-today" type="button" data-rc-action="today" hidden>回今天</button></div>' +
        '<section class="tr-hero" data-rc-slot="hero" aria-label="当前记录概览"></section></div>' +
        '<div class="tr-content" id="tr-panel" role="tabpanel" tabindex="0">' +
        '<div class="tr-column tr-main"><div data-rc-slot="main"></div><div data-rc-slot="mainExtra"></div></div>' +
        '<aside class="tr-column tr-side" aria-label="相关记录"><div data-rc-slot="side"></div><div data-rc-slot="sideExtra"></div></aside></div></div>';
}

function ledger(rows) {
    return '<dl class="tr-ledger">' + rows.map(([title, value, sub]) => '<div><dt>' + escape(title) + '</dt><dd>' +
        escape(value) + '</dd><small>' + escape(sub) + '</small></div>').join('') + '</dl>';
}

function hero(view, snapshot, state, today) {
    const { current, latestWeight, previousWeight, summary, goal, date, daySessions } = snapshot;
    const { foods, exercises, weights, kcal, pro, carb, fat, trainingSec, exerciseMin, motionCal } = current;
    const day = date === today ? '今日' : shortRecordsDate(date);
    const latest = latestWeight ? pretty(latestWeight.weight, 2) : '';
    const weightDelta = latestWeight && previousWeight ? Number(latestWeight.weight) - Number(previousWeight.weight) : null;
    const food = foods.length ? pretty(kcal) + ' kcal' : '未记录';
    const movement = [day + '运动', exercises.length ? exercises.length + ' 条 · ' + Math.round(exerciseMin) + ' 分' : '未补录', '手动运动记录'];
    const intake = [day + '饮食', food, foods.length ? '蛋白 ' + pretty(pro) + ' g' : '未录入饮食'];
    const weight = ['最近测量', latest ? latest + ' kg' : '未测量', latestWeight ? shortRecordsDate(latestWeight.date) : '暂无记录'];
    const trainingDay = [day + '训练', daySessions + ' 次 · ' + minutes(trainingSec) + ' 分', '实际训练历史'];
    const asToday = date === today ? '' : '今日';
    const addWeight = quick('add-weight', '记录体重', 'monitor_weight');
    const addDiet = quick('add-diet', '记' + asToday + '饮食', 'restaurant', true);
    const addExercise = quick('add-exercise', '记' + asToday + '运动', 'fitness_center');
    const openReview = quick('rehab', '康复档案', 'monitor_heart');
    const review = quick('report', '阶段报告', 'assignment');
    let kicker = (state.period === 'week' ? '本周' : '本月') + '观察 · 截至' + (date === today ? '今天' : day);
    let metric = summary.days ? String(summary.count) : '暂无记录';
    let unit = summary.days ? '次训练' : '';
    let detail = summary.days ? summary.days + ' 个记录日 · 训练累计 ' + minutes(summary.seconds) + ' 分钟' : '用下方入口记下饮食、体重或运动。';
    let facts = [weight, intake, movement];
    let actions = [addDiet, addWeight, addExercise, openReview];
    let period = choices('rc-period', weekMonth, state.period, '汇总周期');
    if (view === 'diet') {
        kicker = day + ' · 饮食摄入';
        metric = foods.length ? pretty(kcal) : '暂无饮食';
        unit = foods.length ? 'kcal' : '';
        detail = foods.length ? foods.length + ' 条饮食记录' : '当天未记录；空白不等于 0 kcal。';
        if (goal.cal) detail += ' · 热量目标 ' + pretty(goal.cal) + ' kcal';
        facts = [['蛋白质', foods.length ? pretty(pro, 1) + ' g' : '—', '当天合计'],
            ['碳水', foods.length ? pretty(carb, 1) + ' g' : '—', '当天合计'], ['脂肪', foods.length ? pretty(fat, 1) + ' g' : '—', '当天合计']];
        actions = [addDiet];
    } else if (view === 'weight') {
        kicker = day + ' · 体重';
        metric = latest || '暂无体重';
        unit = latest ? 'kg' : '';
        detail = latestWeight ? '最近一次测量 · ' + latestWeight.date : '当天及之前没有测量。';
        const deltaText = weightDelta === null ? '—' : (weightDelta > 0 ? '+' : '') + pretty(weightDelta, 2) + ' kg';
        facts = [['当天测量', weights.length + ' 条', '所选记录日'], ['比上次', deltaText, '两次最近测量'], [day + '饮食', food, '记录摄入']];
        actions = [addWeight, review];
    } else if (view === 'training') {
        kicker = day + ' · 训练与运动';
        metric = daySessions || exercises.length ? String(Math.round(trainingSec / 60 + exerciseMin)) : '暂无训练或运动';
        unit = daySessions || exercises.length ? '分钟' : '';
        detail = '区分训练计时和手动补录。';
        facts = [trainingDay, movement, ['记录消耗', pretty(motionCal) + ' kcal', '有氧 + 手动记录']];
        actions = [addExercise, openReview, review];
    } else if (view === 'calendar') {
        kicker = day + ' · 记录日历';
        metric = String(foods.length + weights.length + daySessions + exercises.length);
        unit = '条记录';
        detail = '包含饮食、体重、训练与手动运动。计划详见下面的当日明细。';
        facts = [trainingDay, intake, [day + '体重', weights.length + ' 条', '实际测量']];
        actions = [addDiet, addWeight, addExercise];
    }
    if (view !== 'overview') period = '';
    return '<div class="tr-hero-head"><div><span class="tr-kicker">' + escape(kicker) + '</span>' +
        '<div class="tr-metric"><strong>' + escape(metric) + '</strong><span>' + escape(unit) + '</span></div>' +
        '<p>' + escape(detail) + '</p></div>' + period + '</div>' + ledger(facts) +
        '<div class="tr-quick-row">' + actions.join('') + '</div>';
}

function plot(points, metric, title, unit) {
    const present = points.filter(p => p.value !== null);
    if (!present.length) return empty('所选范围内没有' + title + '记录。');
    const values = present.map(p => p.value);
    const high = Math.max(...values), low = Math.min(...values);
    const pad = Math.max((high - low) * 0.12, metric === 'weight' ? 0.4 : 1);
    const min = (metric === 'weight' ? low : Math.min(low, 0)) - pad;
    const max = high + pad;
    const paths = [];
    let part = [];
    const dots = [];
    const x = i => Number((16 + i * 368 / (points.length - 1)).toFixed(2));
    const y = value => Number((17 + (max - value) * 98 / (max - min)).toFixed(2));
    points.forEach(({ day, value }, index) => {
        if (value === null) {
            if (metric !== 'weight' && part.length) { paths.push(part); part = []; }
            return;
        }
        part.push(x(index) + ',' + y(value));
        dots.push('<circle cx="' + x(index) + '" cy="' + y(value) + '" r="3.5"><title>' + escape(day + ' · ' + value + ' ' + unit) + '</title></circle>');
    });
    if (part.length) paths.push(part);
    return '<figure class="tr-chart"><svg viewBox="0 0 400 132" role="img" aria-label="' +
        escape(title + '，' + present.length + ' 日有记录') + '"><path class="tr-chart-grid" d="M16 22 H384 M16 66 H384 M16 110 H384"/>' +
        paths.filter(line => line.length > 1).map(line => '<polyline points="' + line.join(' ') + '"/>').join('') +
        dots.join('') + '</svg><figcaption><span>' + shortRecordsDate(points[0].day) + '</span><span>' +
        pretty(present.at(-1).value, metric === 'weight' ? 2 : 0) + ' ' + unit + ' · 最近记录</span><span>' +
        shortRecordsDate(points.at(-1).day) + '</span></figcaption></figure>';
}

function reports(list) {
    const rows = list.slice(0, 2).map(report => '<button class="tr-row tr-report-row" type="button" data-rc-report="' + escape(report.id) +
        '" data-rc-report-kind="' + (report.kind === 'monthly' ? 'monthly' : 'weekly') + '">' + icon('assignment') +
        '<span><strong>' + (report.kind === 'monthly' ? '月报' : '周报') + '</strong><small>' +
        escape(report.periodStart) + ' 至 ' + escape(report.periodEnd) + '</small></span>' + icon('chevron_right') + '</button>').join('');
    return card('阶段报告', rows || empty('暂无归档。可从实际记录生成离线周报或月报。'),
        '<button class="tr-text" data-rc-action="report" type="button">打开报告</button>');
}

function rhythm(snapshot) {
    return card('最近记录日', snapshot.recent.length ? snapshot.recent.slice(0, 5).map(([date, day]) => {
        const tags = [];
        if (day.foods.length) tags.push('饮食');
        if (day.weights.length) tags.push('体重');
        if (day.training.length) tags.push('训练');
        if (day.exercises.length) tags.push('运动');
        return '<button class="tr-row" type="button" data-rc-day="' + date + '">' + icon('event_note') + '<span><strong>' +
            shortRecordsDate(date) + '</strong><small>' + tags.join(' · ') + '</small></span>' + icon('chevron_right') + '</button>';
    }).join('') : empty('所选日期及之前的近 30 天暂无记录。'));
}

function overviewDay(snapshot) {
    const { current: day } = snapshot;
    const rows = recordViews.filter(([key]) => ({
        diet: day.foods.length, weight: day.weights.length, training: day.training.length || day.exercises.length
    })[key]).map(([view, label]) => '<button type="button" class="tr-row" data-rc-go="' + view + '">' +
        icon({ diet: 'restaurant', weight: 'monitor_weight', training: 'fitness_center' }[view]) +
        '<span><strong>' + label + '</strong><small>' + ({
            diet: day.foods.length + ' 项 · ' + Math.round(day.kcal) + ' kcal',
            weight: day.weights.length + ' 条测量',
            training: minutes(day.trainingSec) + ' 分钟训练 · ' + day.exercises.length + ' 条手动运动'
        })[view] + '</small></span>' + icon('chevron_right') + '</button>').join('');
    return card('当天记录', rows || empty('当天暂无记录。'));
}

function dietRecords(data, items) {
    if (!items.length) return card('当天饮食明细', empty('当天没有饮食记录。'));
    return card('当天饮食明细', Object.entries(meals).map(([slot, title]) => {
        const rows = items.filter(item => (Object.hasOwn(meals, item.meal) ? item.meal : 'snack') === slot);
        if (!rows.length) return '';
        const collapsed = data.isCollapsed?.('diet_meal_' + slot, rows.length > 3);
        return '<div class="diet-meal-group' + (collapsed ? ' collapsed' : '') + '"><button type="button" class="diet-meal-head" ' +
            'onclick="data.toggleCollapse(\'diet_meal_' + slot + '\')">' + icon('restaurant') + '<strong>' + title +
            '</strong><small>' + rows.length + ' 条 · ' + Math.round(rows.reduce((sum, item) => sum + (Number(item.cal) || 0), 0)) +
            ' kcal</small>' + icon(collapsed ? 'expand_more' : 'expand_less') + '</button><div class="diet-meal-content">' +
            rows.map(item => item.id === data._editingFoodLogId ? data.renderDietLogEditor(item) : data.renderDietLogItem(item)).join('') + '</div></div>';
    }).join(''));
}

const calendarDrillId = 'tide-records-calendar-drill';
function sameWeightInput(data, snapshot) {
    const weightRecords = snapshot.weights.map(row => [row.id, row.date, row.weight, row.note, row.updatedAt, row.source, row.sourceId]);
    const reportRecords = snapshot.reports.slice(0, 12).map(row => [row.id, row.updatedAt, row.periodEnd]);
    return JSON.stringify([weightRecords, data.normalizeWeightTrendRange?.(), data.normalizeWeightRecordRange?.(),
        data.weightTrendGranularity, data.weightRecordGranularity, data.weightTrendAnchorKey, data.weightRecordAnchorKey,
        reportRecords]);
}

export function mountRecordsView({ root, outlet, host, data, scope, cancelRecordsChartRuntime }) {
    outlet.innerHTML = shell();
    const slot = name => outlet.querySelector('[data-rc-slot="' + name + '"]');
    const elements = Object.fromEntries(['goal', 'date', 'hero', 'main', 'mainExtra', 'side', 'sideExtra'].map(name => [name, slot(name)]));
    const tabs = Array.from(outlet.querySelectorAll('[data-rc-view]'));
    const panel = outlet.querySelector('#tr-panel');
    const dateInput = outlet.querySelector('#tideRecordsDate');
    const goToday = outlet.querySelector('[data-rc-action="today"]');
    const htmlCache = new WeakMap();
    const state = {
        date: '', calendarDate: /** @type {string | null} */ (null), month: '', view: '',
        period: 'week', metric: 'weight', chartDays: 7, trainingLens: 'history'
    };
    const frame = host.requestAnimationFrame?.bind(host) || host.setTimeout.bind(host);
    const cancelFrame = host.cancelAnimationFrame?.bind(host) || host.clearTimeout.bind(host);
    let queued = 0;
    let weightKey = '';
    let trendKey = '';
    let trendHtml = '';
    let focusedDate = '';
    let subviews = /** @type {ReturnType<typeof import('./subviews.js').createRecordSubviews>|null} */ (null);
    let subviewsPending = /** @type {Promise<ReturnType<typeof import('./subviews.js').createRecordSubviews>|null>|null} */ (null);
    let subviewsFailed = false;
    let scrollAfterPaint = /** @type {{node: Element, top: number}|null} */ (null);
    const now = () => recordsDate(data.logicalDateKey?.());
    const day = () => state.date || now();

    function assign(name, markup) {
        const node = elements[name];
        if (htmlCache.get(node) === markup) return false;
        const active = outlet.ownerDocument.activeElement;
        const key = node.contains(active) && ['rcPeriod', 'rcRange', 'rcMetric', 'rcMonthShift', 'rcCalendarDay', 'rcTrainingLens', 'rcAction', 'rcReport']
            .find(key => active.dataset?.[key]);
        const value = key && active.dataset[key];
        node.innerHTML = markup;
        htmlCache.set(node, markup);
        if (value) Array.from(node.querySelectorAll('button')).find(button => button.dataset[key] === value)?.focus({ preventScroll: true });
        return true;
    }

    function changeDate(date, renderNext = true) {
        const value = recordsDate(date);
        if (!value) return;
        state.date = value;
        state.month = value.slice(0, 7);
        if (data.healthView === 'calendar') {
            const today = now();
            const monthDiff = (Number(value.slice(0, 4)) - Number(today.slice(0, 4))) * 12 +
                Number(value.slice(5, 7)) - Number(today.slice(5, 7));
            data.historyMonthOffset = monthDiff;
            data.selectedCalendarDate = state.calendarDate = value;
        }
        if (renderNext) schedule();
    }

    function changeMonth(month) {
        const next = subviews?.dateInMonth(month, day());
        if (next) changeDate(next);
    }

    function ensureSubviews() {
        if (subviews) return Promise.resolve(subviews);
        if (!subviewsPending) {
            subviewsPending = import('./subviews.js').then(module => {
                if (scope.disposed) return null;
                subviews = module.createRecordSubviews({ outlet, host, data, scope, icon, empty, escape, meals, minutes, pretty, choices, card });
                schedule();
                return subviews;
            }).catch(error => {
                subviewsPending = null;
                subviewsFailed = true;
                host.errorBus?.report?.('records.tide.subview', error);
                schedule();
                return null;
            });
        }
        return subviewsPending;
    }

    async function openRecord(trigger, id, kind) {
        const route = host.location.hash;
        const features = await ensureSubviews();
        if (scope.disposed || route !== host.location.hash || !trigger.isConnected ||
            ['modal', 'sheet', 'drawer'].includes(host.navStack?.top?.()?.type)) return;
        if (features) features.showRecordDialog(trigger, id, kind);
        else host.toast?.show?.('暂时无法打开记录。请重试。', 'warn');
    }

    function trend(snapshot, metric, picker = false) {
        const [, label, unit] = trendMetrics.find(row => row[0] === metric) || trendMetrics[0];
        const points = recordsTrend(snapshot, metric, state.chartDays);
        const key = metric + '|' + points.map(p => p.day + ':' + p.value).join('|');
        if (key !== trendKey) {
            trendKey = key;
            trendHtml = plot(points, metric, label, unit);
        }
        return card(picker ? '近期趋势观察' : '近期' + label,
            (picker ? choices('rc-metric', trendMetrics, metric, '趋势指标') : '') + trendHtml,
            choices('rc-range', recentRanges, state.chartDays, '趋势范围'));
    }

    function render() {
        if (scope.disposed) return;
        const today = now();
        if (!today) return;
        const view = recordViews.some(([key]) => key === data.healthView) ? data.healthView : 'overview';
        if (view !== state.view) {
            if (state.view === 'weight') cancelRecordsChartRuntime(data, root, host);
            state.view = view;
            weightKey = '';
            if (view === 'calendar') changeDate(state.date || recordsDate(data.selectedCalendarDate) || today, false);
        }
        if (view === 'calendar' && data.selectedCalendarDate !== state.calendarDate) {
            state.calendarDate = recordsDate(data.selectedCalendarDate) || null;
            if (state.calendarDate) changeDate(state.calendarDate, false);
        }
        const snapshot = recordsSnapshot(data, day(), state.period);
        root.dataset.v7RecordsMode = view === 'overview' ? 'overview' : 'subview';
        root.dataset.v7RecordsOverview = String(view === 'overview');
        root.dataset.v7RecordsView = view === 'overview' ? 'diet' : view;
        for (const tab of tabs) {
            const selected = tab.dataset.rcView === view;
            tab.tabIndex = selected ? 0 : -1;
            tab.setAttribute('aria-selected', String(selected));
        }
        panel.setAttribute('aria-labelledby', 'tr-tab-' + view);
        if (dateInput.value !== day()) dateInput.value = day();
        elements.date.textContent = day() === today ? '今天 · ' + shortRecordsDate(day()) : shortRecordsDate(day());
        elements.goal.textContent = snapshot.goal.label;
        goToday.hidden = day() === today;
        assign('hero', hero(view, snapshot, state, today));
        if (view === 'overview') {
            assign('main', trend(snapshot, state.metric, true));
            assign('mainExtra', overviewDay(snapshot));
            assign('side', reports(snapshot.reports));
            assign('sideExtra', rhythm(snapshot));
        } else if (view === 'diet') {
            assign('main', dietRecords(data, snapshot.current.foods));
            assign('mainExtra', data.renderContextAiCard?.('diet') || '');
            assign('side', trend(snapshot, 'diet'));
            assign('sideExtra', reports(snapshot.reports));
        } else if (view === 'weight') {
            const key = sameWeightInput(data, snapshot);
            if (key !== weightKey) {
                // The two real charts keep their independent ranges and pinch bindings.
                const chart = assign('main', data.renderWeightTrendCard?.() || empty('体重趋势暂未加载。'));
                const history = assign('mainExtra', data.renderWeightRecordsCard?.() || empty('体重记录暂未加载。'));
                // The existing record renderer may initialize an unset period anchor.
                weightKey = sameWeightInput(data, snapshot);
                if (chart || history) data.scheduleWeightChartPinchBinding?.();
            }
            assign('side', reports(snapshot.reports));
            assign('sideExtra', data.renderContextAiCard?.('weight') || '');
        } else if (view === 'training' && subviews) {
            const contents = subviews.trainingParts(snapshot, state.trainingLens);
            assign('main', contents.main);
            assign('mainExtra', contents.extra);
            assign('side', trend(snapshot, 'training'));
            assign('sideExtra', data.renderContextAiCard?.('exercise') || '');
        } else if (!subviews) {
            if (!subviewsFailed) void ensureSubviews();
            assign('main', card(view === 'training' ? '训练记录' : '记录日历', subviewsFailed
                ? empty('暂时无法载入，原记录没有改动。') + quick('retry-calendar', '重试', 'refresh')
                : empty('正在加载…')));
            assign('mainExtra', '');
            assign('side', '');
            assign('sideExtra', '');
        } else {
            const month = state.month || snapshot.date.slice(0, 7);
            assign('main', subviews.calendarGrid(month, snapshot.date, today));
            assign('mainExtra', subviews.calendarArchive(data, snapshot));
            assign('side', card('全部训练历史', data.renderHistoryList?.(subviews.recordActions) || empty('暂无历史。')));
            assign('sideExtra', '');
            if (focusedDate) {
                outlet.querySelector('[data-rc-calendar-day="' + focusedDate + '"]')?.focus({ preventScroll: true });
                focusedDate = '';
            }
        }
        if (scrollAfterPaint) {
            scrollAfterPaint.node.scrollTop = scrollAfterPaint.top;
            scrollAfterPaint = null;
        }
        root.dataset.tideRecordsReady = 'true';
        root.dataset.v7RecordsNavReady = 'true';
    }

    function schedule() {
        if (queued || scope.disposed) return;
        queued = frame(() => {
            queued = 0;
            render();
        });
    }

    function setSubview(view) {
        data.healthView = view;
        data.syncRecordsRouteDom?.();
        host.appRoute?.syncFromState?.();
        schedule();
    }

    function go(view) {
        const nav = host.navStack;
        if (nav?.top?.()?.id === calendarDrillId && view !== 'overview') {
            if (view !== 'calendar') setSubview(view);
            else nav.requestClose?.('subtab', calendarDrillId);
            return;
        }
        if (view === 'overview') data.backToRecordsOverview?.();
        else data.scrollToHealthView?.(view);
        schedule();
    }

    function drillFromCalendar(view) {
        const nav = host.navStack;
        const previous = nav?.top?.();
        if (previous?.type !== 'subtab' || previous.id !== 'health') return go(view);
        let node = root;
        while (node && node.scrollHeight <= node.clientHeight + 1) node = node.parentElement;
        const scroller = node || outlet.ownerDocument.scrollingElement;
        const source = { date: day(), month: state.month, top: scroller?.scrollTop || 0 };
        nav.open('subtab', calendarDrillId, () => {
            if (scope.disposed) return true;
            state.date = source.date;
            state.month = source.month;
            state.calendarDate = data.selectedCalendarDate = source.date;
            focusedDate = source.date;
            if (scroller) scrollAfterPaint = { node: scroller, top: source.top };
            setSubview('calendar');
            return true;
        });
        if (nav.top?.()?.id !== calendarDrillId) return go(view);
        if (scroller) scrollAfterPaint = { node: scroller, top: 0 };
        setSubview(view);
    }

    function actionFailure(error) {
        host.errorBus?.report?.('records.tide.action', error);
        host.toast?.show?.('记录入口暂时打不开，稍后可重试。', 'error');
    }

    async function action(code, trigger) {
        if (code === 'retry-calendar') { subviewsFailed = false; return ensureSubviews(); }
        if (code === 'today') return changeDate(now());
        if (code === 'goal') return host.appRoute?.apply?.({ page: 'profile', routineView: 'weightloss' });
        if (code === 'rehab') return host.appRoute?.apply?.({ page: 'profile' });
        if (code === 'report') return data.openWeightReport?.('weekly');
        const options = {
            trigger, originHash: host.location.hash,
            resolveTrigger: () => scope.disposed ? null : elements.hero.querySelector('[data-rc-action="' + code + '"]')
        };
        if (code === 'add-weight') {
            return data.openWeightModal?.({ ...options, date: day() });
        } else if (code === 'add-diet' || code === 'add-exercise') {
            // These two form owners write only to today; a canceled visit must not
            // move the date of the historical record the user is reading.
            if (code === 'add-diet') return data.openDietModal?.(options);
            return data.openExerciseModal?.(options);
        }
    }

    scope.listen(outlet, 'rehab:records-render', schedule);
    scope.listen(outlet, 'change', event => {
        if (event.target === dateInput) changeDate(dateInput.value);
        else if (event.target.matches?.('[data-rc-month-input]')) changeMonth(event.target.value);
    });
    scope.listen(outlet, 'keydown', event => {
        const date = event.target.dataset?.rcCalendarDay;
        if (date && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
            const shift = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
            const next = shiftRecordsDay(date, shift);
            if (next) {
                event.preventDefault();
                focusedDate = next;
                changeDate(next);
            }
            return;
        }
        const tab = event.target.closest?.('[data-rc-view]');
        if (!tab) return;
        const idx = tabs.indexOf(tab);
        const next = ({
            ArrowLeft: (idx + tabs.length - 1) % tabs.length, ArrowRight: (idx + 1) % tabs.length,
            Home: 0, End: tabs.length - 1
        })[event.key];
        if (next === undefined) return;
        event.preventDefault();
        tabs[next].focus();
        go(tabs[next].dataset.rcView);
    });
    scope.listen(outlet, 'click', event => {
        const button = event.target.closest?.('button');
        if (!button || !outlet.contains(button)) return;
        const key = button.dataset;
        if (key.rcView || key.rcGo) go(key.rcView || key.rcGo);
        else if (key.rcDrill) drillFromCalendar(key.rcDrill);
        else if (key.rcAction) action(key.rcAction, button).catch(actionFailure);
        else if (key.rcShift) changeDate(shiftRecordsDay(day(), Number(key.rcShift)));
        else if (key.rcCalendarDay) changeDate(key.rcCalendarDay);
        else if (key.rcMonthShift) changeMonth(shiftRecordsMonth(state.month, Number(key.rcMonthShift)));
        else if (key.rcDay) changeDate(key.rcDay);
        else if (key.rcPeriod) { state.period = key.rcPeriod; schedule(); }
        else if (key.rcMetric) { state.metric = key.rcMetric; schedule(); }
        else if (key.rcRange) { state.chartDays = Number(key.rcRange); schedule(); }
        else if (key.rcTrainingLens) { state.trainingLens = key.rcTrainingLens; schedule(); }
        else if (key.rcEdit) data.startEditManualExercise?.(key.rcEdit);
        else if (key.rcDetail) void openRecord(button, key.rcDetail, 'detail');
        else if (key.rcDelete) void openRecord(button, key.rcDelete, key.rcDeleteKind);
        else if (key.rcReport) data.openWeightReport?.(key.rcReportKind, { reportId: key.rcReport });
    });
    scope.add(() => { if (queued) cancelFrame(queued); });
    schedule();
}
