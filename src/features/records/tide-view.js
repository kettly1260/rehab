import {
    recordViews, recordsDate, shiftRecordsDay, shortRecordsDate, recordsSnapshot, recordsWeightSnapshot, shiftRecordsMonth, activeRecordRows
} from './snapshot.js';
import { escape, icon, empty, pretty, meals, minutes, choices, section, trend, timeline, rhythm, reports } from './tide-journal.js';

import { contextAdvice, dietRecords, dietWeek, secondaryHero } from './tide-ledger.js';
import { changeTideWeightChart, createTideWeightState, tideWeightHero, tideWeightModel,
    tideWeightSections } from './tide-weight.js';
import { handleWeightRangeControl, bindWeightInterval, nextWeightRecordAnchor, weightTrendFocus } from './tide-weight-range.js';

const weekMonth = [['week', '本周'], ['month', '本月']];

// Preserve the approved Tide line art offline; the font subset lacks the heart.
const paths = {
    bluetooth: 'M6 7l12 10-6 5V2l6 5L6 17',
    fitness_center: 'm6 18 12-12M3 14l7 7M14 3l7 7M2 17l5 5M17 2l5 5M5 12l7 7M12 5l7 7',
    flag: 'M16.2 7a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 1 1 8.4 0ZM4 21a8 7 0 0 1 16 0Z',
    monitor_weight: 'M7 3h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4V7q0-4 4-4ZM7 8q5-3 10 0l-2 4q-3-1.5-6 0ZM12 11l1-2',
    assignment: 'M6 3h9l4 4v14H6zM9 12h6M9 16h4',
    photo_camera: 'M4 8.5Q4 7 5.5 7h2.7l1.4-2h4.8l1.4 2h2.7Q20 7 20 8.5v9Q20 19 18.5 19h-13Q4 19 4 17.5Z M12 16a3.2 3.2 0 1 1 0-6.4 3.2 3.2 0 0 1 0 6.4Z',
    favorite: 'M12 20.4 4.7 13.4a4.6 4.6 0 0 1 6.5-6.5L12 7.7l.8-.8a4.6 4.6 0 0 1 6.5 6.5Z'
};
const heroIcon = name => paths[name] ? '<svg viewBox="0 0 24 24" aria-hidden="true" class="tr-glyph"><path d="' +
    paths[name] + '"/></svg>' : icon(name);

function quick(action, label, symbol, primary = false, accessibleLabel = '') {
    return '<button type="button" class="tr-quick' + (primary ? ' tr-primary' : '') + '" data-rc-action="' + action + '"' + (accessibleLabel ? ' aria-label="' + escape(accessibleLabel) + '"' : '') + '>' + heroIcon(symbol) + '<span>' + label + '</span></button>';
}

function shell() {
    return '<div class="tide-records" data-tide-records>' +
        '<div class="tr-intro">' +
        '<header class="tr-header"><span class="tr-title" aria-hidden="true">记录</span>' +
        '<div class="tr-header-actions"><button type="button" data-rc-action="goal">' + heroIcon('flag') +
        '<span data-rc-slot="goal">目标设置</span>' + icon('expand_more') + '</button><button type="button" data-rc-action="report">' + heroIcon('assignment') + '阶段报告' + icon('chevron_right') + '</button></div></header>' +
        '<nav class="tr-tabs" role="tablist" aria-label="记录分类">' + recordViews.map(([key, text]) =>
            '<button id="tr-tab-' + key + '" type="button" role="tab" aria-controls="tr-panel" data-rc-view="' + key + '">' + text + '</button>').join('') +
        '</nav><div class="tr-date" aria-label="记录日期栏">' +
        '<button class="tr-step" type="button" aria-label="前一天" data-rc-shift="-1">' + icon('chevron_left') + '</button>' +
        '<label class="tr-picker">' + icon('calendar_month') + '<b aria-hidden="true" data-rc-slot="date"></b>' +
        '<input type="date" aria-label="选择记录日期" id="tideRecordsDate"></label>' +
        '<button class="tr-step" type="button" aria-label="后一天" data-rc-shift="1">' + icon('chevron_right') + '</button>' +
        '<button class="tr-today" type="button" data-rc-action="today" hidden>回今天</button></div>' +
        '<section class="tr-hero" data-rc-slot="hero" aria-label="当前记录概览"></section></div>' +
        '<div class="tr-content tr-card" id="tr-panel" role="tabpanel" tabindex="0">' +
        '<div class="tr-column tr-main"><div data-rc-slot="main"></div><div data-rc-slot="mainExtra"></div></div>' +
        '<aside class="tr-column tr-side" aria-label="相关记录"><div data-rc-slot="side"></div><div data-rc-slot="sideExtra"></div></aside></div></div>';
}

function ledger(rows) {
    return '<dl class="tr-ledger">' + rows.map(([title, value, sub]) => '<div><dt>' + escape(title) + '</dt><dd>' +
        escape(value) + '</dd><small>' + escape(sub) + '</small></div>').join('') + '</dl>';
}

function overviewHero(snapshot, state, today) {
    const { current, latestWeight, summary, goal, date } = snapshot;
    const { foods, kcal, pro } = current;
    const day = date === today ? '今日' : shortRecordsDate(date);
    const latest = latestWeight ? pretty(latestWeight.weight, 2) : '';
    const food = foods.length ? pretty(kcal) + ' kcal' : '未记录';
    const intake = [day + '饮食', food, foods.length ? '蛋白 ' + pretty(pro) + ' g' : '未录入饮食'];
    const weight = ['最新体重', latest ? latest + ' kg' : '未测量', latestWeight ? shortRecordsDate(latestWeight.date) : '暂无记录'];
    const asToday = date === today ? '' : '今日';
    const addWeight = quick('add-weight', '记录体重', 'monitor_weight');
    const addDiet = quick('add-diet', '记录' + asToday + '饮食', 'photo_camera', true);
    const addExercise = quick('add-exercise', asToday ? '补录今日运动' : '补录运动/力量', 'fitness_center');
    const openReview = quick('rehab', '康复反馈', 'favorite');
    const { target } = snapshot;
    const periodTraining = ['阶段训练', summary.count + ' 次', '累计 ' + minutes(summary.seconds) + ' 分钟'];
    const recentPain = snapshot.recent.find(([, row]) => row.feedback?.some(item => item.pain !== null));
    const pain = recentPain ? Math.max(...recentPain[1].feedback.map(f => f.pain ?? -1)) : null;
    const painText = pain === null ? '未填写' : pain + '/10';
    let kicker = (state.period === 'week' ? '本周观察' : '本月观察') + ' · 截至' + (date === today ? '今天' : day);
    let metric = String(summary.count);
    let unit = '次训练';
    let detail = summary.days + ' 个记录日 · 疼痛反馈 ' + painText + ' · 训练 ' + minutes(summary.seconds) + ' 分钟';
    let facts = [weight, intake, ['康复反馈', painText, recentPain ? shortRecordsDate(recentPain[0]) + ' 最高分' : '近 30 天暂无评分']];
    const actions = [addDiet, addWeight, addExercise, openReview];
    const period = choices('rc-period', weekMonth, state.period, '汇总周期');
    if (!summary.days && !latestWeight) {
        metric = '暂无记录';
        unit = '';
        detail = '当前档案没有任何体重、饮食或训练记录，可使用下方快捷入口开始记录。';
    } else if (target.type === 'loss') {
        kicker += ' · 减脂优先';
        metric = latest || '未测体重';
        unit = latest ? 'kg 最新体重' : '';
        detail = day + '摄入 ' + food + (goal.cal ? '（预算 ' + pretty(goal.cal) + ' kcal）' : '') + ' · ' + summary.days + ' 个记录日';
        facts = [intake, periodTraining, ['目标体重', target.weight ? target.weight + ' kg' : '未设目标',
            target.weight && latestWeight ? '差 ' + pretty(latestWeight.weight - target.weight, 1) + ' kg' : '']];
    } else if (target.type === 'gain') {
        kicker += ' · 增肌优先';
        metric = foods.length ? pretty(pro) + 'g' : '未记饮食';
        unit = foods.length ? '当日蛋白摄入' : '';
        detail = (target.protein ? '蛋白目标 ' + target.protein + ' g · ' : '') + '阶段训练 ' + summary.count + ' 次（' + minutes(summary.seconds) + ' 分钟）';
        facts = [[day + '热量', food, goal.cal ? '目标 ' + pretty(goal.cal) + ' kcal' : '未设目标'], weight, periodTraining];
    } else kicker += ' · 康复观察';
    return '<div class="tr-hero-head"><div><span class="tr-kicker">' + escape(kicker) + '</span>' +
        '<div class="tr-metric"><strong>' + escape(metric) + '</strong><span>' + escape(unit) + '</span></div>' +
        '<p>' + escape(detail) + '</p></div>' + period + '</div>' + ledger(facts) +
        '<div class="tr-quick-row">' + actions.join('') + '</div>';
}

const calendarDrillId = 'tide-records-calendar-drill';
const reportRoomId = 'tide-records-stage-report';

export function mountRecordsView({ root, outlet, host, data, scope, cancelRecordsChartRuntime }) {
    outlet.innerHTML = shell();
    const slot = name => outlet.querySelector('[data-rc-slot="' + name + '"]');
    const elements = Object.fromEntries(['goal', 'date', 'hero', 'main', 'mainExtra', 'side', 'sideExtra'].map(name => [name, slot(name)]));
    const tabs = Array.from(outlet.querySelectorAll('[data-rc-view]'));
    const panel = outlet.querySelector('#tr-panel');
    const dateInput = outlet.querySelector('#tideRecordsDate');
    const dateStrip = outlet.querySelector('.tr-date');
    const goToday = outlet.querySelector('[data-rc-action="today"]');
    const htmlCache = new WeakMap();
    const state = {
        date: '', calendarDate: /** @type {string | null} */ (null), month: '', view: '',
        period: 'week', metric: 'weight', chartDays: 7, trainingLens: 'history', rehabWeek: '', filter: 'all', picked: '', kind: 'all'
    };
    const frame = host.requestAnimationFrame?.bind(host) || host.setTimeout.bind(host);
    const cancelFrame = host.cancelAnimationFrame?.bind(host) || host.clearTimeout.bind(host);
    let queued = 0;
    const weightState = createTideWeightState();
    let weightModel = null;
    let weightPinch = null;
    let focusedDate = '';
    let subviews = /** @type {ReturnType<typeof import('./subviews.js').createRecordSubviews>|null} */ (null);
    let subviewsPending = /** @type {Promise<ReturnType<typeof import('./subviews.js').createRecordSubviews>|null>|null} */ (null);
    let subviewsFailed = false;
    let reportRoom = /** @type {ReturnType<typeof import('./tide-report.js').mountReportRoom>} */ (null);
    let reportIntent = 0;
    let scrollAfterPaint = /** @type {{node: Element, top: number}|null} */ (null);
    const now = () => recordsDate(data.logicalDateKey?.());
    const day = () => state.date || now();

    function assign(name, markup) {
        const node = elements[name];
        if (htmlCache.get(node) === markup) return false;
        const active = outlet.ownerDocument.activeElement;
        const key = node.contains(active) && ['rcPeriod', 'rcKind', 'rcFilter', 'rcRange', 'rcMetric', 'rcMonthShift', 'rcCalendarDay', 'rcTrainingLens', 'rcRehabWeek', 'rcAction', 'rcReport', 'rcWeightRange', 'rcWeightGranularity',
            'rcWeightRecordRange', 'rcWeightShift', 'rcWeightFold', 'rcWeightChart', 'rcWeightPoint', 'rcWeightCustom', 'rcWeightDate', 'rcActivitySource', 'rcActivityFold', 'rcHistoryScope', 'rcHistoryFilter', 'rcHistoryMore', 'rcHistoryMonth']
            .find(key => active.dataset?.[key]);
        const value = key && active.dataset[key];
        // A week selection replaces the section. Preserve the horizontal
        // position only for the same rehab list, not when changing the date.
        const isRehab = name === 'main' && state.view === 'training' && state.trainingLens === 'rehab';
        const previousWeeks = isRehab ? node.querySelector('.tr-rx-weeks') : null;
        const rehabScroll = previousWeeks?.scrollLeft || 0;
        const firstWeek = previousWeeks?.querySelector('button')?.dataset.rcRehabWeek;
        node.innerHTML = markup;
        const nextWeeks = isRehab ? node.querySelector('.tr-rx-weeks') : null;
        if (nextWeeks) {
            if (firstWeek && nextWeeks.querySelector('button')?.dataset.rcRehabWeek === firstWeek)
                nextWeeks.scrollLeft = rehabScroll;
            // Returning to the rehab lens may restore a far-off historical
            // selection with no prior scroll container. Reveal it inline
            // without moving the Records page's vertical scroll position.
            const selected = nextWeeks.querySelector('[aria-pressed="true"]');
            if (selected && nextWeeks.clientWidth) {
                const group = nextWeeks.getBoundingClientRect(), item = selected.getBoundingClientRect();
                if (item.left < group.left + 3) nextWeeks.scrollLeft += item.left - group.left - 3;
                else if (item.right > group.right - 3) nextWeeks.scrollLeft += item.right - group.right + 3;
            }
        }
        htmlCache.set(node, markup);
        if (value) Array.from(node.querySelectorAll('button,[data-rc-weight-point],[data-rc-weight-date]')).find(button => button.dataset[key] === value)?.focus({ preventScroll: true });
        return true;
    }

    function changeDate(date, renderNext = true) {
        const value = recordsDate(date);
        if (!value) return;
        state.picked = '';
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
                subviews = module.createRecordSubviews({ outlet, host, data, scope, icon, empty, escape, meals, minutes, pretty, section,
                    onInsightsChange: () => { if (data.healthView === 'training' && state.trainingLens === 'insights') schedule(); } });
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

    function render() {
        if (scope.disposed) return;
        const today = now();
        if (!today) return;
        const view = recordViews.some(([key]) => key === data.healthView) ? data.healthView : 'overview';
        if (view !== state.view) {
            if (state.view === 'weight') {
                cancelRecordsChartRuntime(data, root, host);
                weightModel = null;
                weightPinch = null;
            }
            state.view = view;
            if (view === 'calendar') changeDate(state.date || recordsDate(data.selectedCalendarDate) || today, false);
        }
        if (view === 'calendar' && data.selectedCalendarDate !== state.calendarDate) {
            state.calendarDate = recordsDate(data.selectedCalendarDate) || null;
            if (state.calendarDate) changeDate(state.calendarDate, false);
        }
        const snapshot = view === 'weight' ? null : recordsSnapshot(data, day(), view === 'training' ? 'week' : state.period);
        root.dataset.v7RecordsMode = view === 'overview' ? 'overview' : 'subview';
        root.dataset.v7RecordsOverview = String(view === 'overview');
        root.dataset.v7RecordsView = view === 'overview' ? 'diet' : view;
        for (const tab of tabs) {
            const selected = tab.dataset.rcView === view;
            tab.tabIndex = selected ? 0 : -1;
            tab.setAttribute('aria-selected', String(selected));
        }
        const loading = (view === 'training' || view === 'calendar') && !subviews && !subviewsFailed;
        panel.setAttribute('aria-busy', String(loading));
        panel.setAttribute('aria-labelledby', 'tr-tab-' + view);
        dateStrip.hidden = view === 'weight';
        if (dateInput.value !== day()) dateInput.value = day();
        elements.date.textContent = day() === today ? '今天 · ' + shortRecordsDate(day()) : shortRecordsDate(day());
        goToday.hidden = day() === today;
        if (!snapshot) {
            const weightSnapshot = recordsWeightSnapshot(data, today);
            elements.goal.textContent = weightSnapshot.goal.label;
            weightModel = tideWeightModel(data, weightSnapshot, weightState);
            assign('hero', tideWeightHero(weightModel, quick, data.isMiScaleExperimentEnabled?.()));
            const weight = tideWeightSections(weightModel, weightState);
            assign('main', weight.trend);
            assign('mainExtra', weight.stage);
            assign('side', weight.records);
            assign('sideExtra', '');
        } else {
            elements.goal.textContent = snapshot.goal.label;
            assign('hero', view === 'overview' ? overviewHero(snapshot, state, today) : secondaryHero(view, snapshot, today, quick, state, subviews));
            if (view === 'overview') {
                assign('main', trend(snapshot, state, state.metric, true));
                assign('mainExtra', timeline(data, snapshot, state.filter));
                assign('side', reports(snapshot.reports));
                assign('sideExtra', rhythm(snapshot) + '<div class="tr-coach-strip">' + icon('auto_awesome') + '<span><strong>AI 教练 · 阶段分析</strong><small>按所选日期和记录范围准备分析问题</small></span><button class="tr-text" type="button" data-rc-action="overview-ai">分析记录</button></div>');
            } else if (view === 'diet') {
                assign('main', dietRecords(data, host, snapshot.current.foods, snapshot.date === today));
                assign('mainExtra', contextAdvice(data, host, 'diet'));
                assign('side', dietWeek(snapshot));
                assign('sideExtra', reports(snapshot.reports));
            } else if (view === 'training' && subviews) {
                const contents = subviews.trainingParts(snapshot, state.trainingLens, state.rehabWeek);
                panel.setAttribute('aria-busy', String(contents.loading));
                assign('main', contents.main);
                assign('mainExtra', contents.extra);
                assign('side', trend(snapshot, state, state.trainingLens === 'rehab' ? 'pain' : 'training'));
                assign('sideExtra', contextAdvice(data, host, 'exercise'));
            } else if (!subviews) {
                if (!subviewsFailed) void ensureSubviews();
                assign('main', section(view === 'training' ? '训练记录' : '记录日历', subviewsFailed
                    ? empty('暂时无法载入，原记录没有改动。') + quick('retry-calendar', '重试', 'refresh')
                    : empty('正在加载…')));
                assign('mainExtra', '');
                assign('side', '');
                assign('sideExtra', '');
            } else {
                const month = state.month || snapshot.date.slice(0, 7);
                assign('main', subviews.calendarGrid(month, snapshot.date, today, state.kind));
                assign('mainExtra', '');
                assign('side', subviews.calendarArchive(data, snapshot));
                assign('sideExtra', '');
                if (focusedDate) {
                    outlet.querySelector('[data-rc-calendar-day="' + focusedDate + '"]')?.focus({ preventScroll: true });
                    focusedDate = '';
                }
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
        reportIntent++;
        if (reportRoom) closeReport();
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
        if (view === 'training') subviews?.historyControl({rcHistoryScope:'day'});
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

    function closeReport() {
        return host.navStack?.requestClose?.('subtab', reportRoomId);
    }

    async function openReport(trigger, kind = 'weekly', id = '') {
        const epoch = ++reportIntent;
        const route = host.location.hash;
        const current = () => !scope.disposed && route === host.location.hash && epoch === reportIntent && trigger.isConnected && !reportRoom;
        const module = await import('./tide-report.js').catch(error => { if (current()) throw error; });
        if (!module || !await module.prepareReportRoom(host, data, current) || !current()) return;
        const surface = outlet.querySelector('[data-tide-records]');
        if (!surface) return;
        let scroller = root;
        while (scroller && scroller.scrollHeight <= scroller.clientHeight + 1) scroller = scroller.parentElement;
        scroller ||= outlet.ownerDocument.scrollingElement;
        const top = scroller?.scrollTop || 0;
        const finish = () => {
            reportRoom?.close();
            reportRoom = null;
            surface.removeAttribute('data-tr-report-active');
            surface.querySelector('.tr-header [data-rc-action="report"]')?.removeAttribute('aria-current');
            if (scroller?.isConnected) scroller.scrollTop = top;
            (trigger.isConnected ? trigger : surface.querySelector('[data-rc-action="report"]'))?.focus({ preventScroll: true });
            return true;
        };
        reportRoom = module.mountReportRoom({ outlet: surface, host, data, kind, reportId: id, onClose: () => {
            if (!closeReport()) finish();
        } });
        if (!reportRoom) return;
        host.navStack?.open?.('subtab', reportRoomId, finish);
        surface.setAttribute('data-tr-report-active', 'true');
        surface.querySelector('.tr-header [data-rc-action="report"]')?.setAttribute('aria-current', 'page');
        if (scroller?.isConnected) scroller.scrollTop = 0;
        reportRoom.focus();
    }

    async function action(code, trigger) {
        if (code === 'retry-calendar') { subviewsFailed = false; return ensureSubviews(); }
        if (code === 'retry-insights') return subviews?.retryInsights();
        if (code === 'today') return changeDate(now());
        if (code === 'goal') return host.appRoute?.apply?.({ page: 'profile', routineView: 'weightloss' });
        if (code === 'rx-import-week') {
            const week = trigger.dataset.rcWeek;
            const id = trigger.dataset.rcWeekId;
            const origin = host.location.hash;
            const current = () => {
                if (scope.disposed || !trigger.isConnected || origin !== host.location.hash ||
                    state.view !== 'training' || state.trainingLens !== 'rehab' || day() !== now()) return false;
                const latest = activeRecordRows(data, data.db?.health?.rehabWeekly)
                    .filter(w => recordsDate(w.weekStart || w.date) && (w.weekStart || w.date) <= now())
                    .sort((a, b) => String(b.weekStart || b.date).localeCompare(String(a.weekStart || a.date)))[0];
                return Boolean(latest && String(latest.weekStart || latest.date) === week &&
                    String(latest.id || latest.weekStart || latest.date) === id &&
                    (!state.rehabWeek || state.rehabWeek === id));
            };
            if (!week || !id || !current()) return;
            if (!host.trainingUi?.importRehabWeek) await host.loadAppScript?.('training-ui');
            if (!current()) return;
            return host.trainingUi?.importRehabWeek?.(week, id);
        }
        if (code === 'rx-profile' || code === 'health-profile') {
            if (!(await host.appRoute?.apply?.({ page: 'profile', routineView: 'home' }))) return;
            const profile = outlet.ownerDocument.getElementById('profileTideRoot');
            profile?.dispatchEvent(new host.CustomEvent('rehab:profile-open-detail', {
                cancelable: true, detail: { id: code === 'rx-profile' ? 'prescriptions' : 'health-profile' }
            }));
            return;
        }
        if (code === 'rehab') {
            state.trainingLens = 'rehab';
            return go('training');
        }
        if (code === 'report') return openReport(trigger);
        if (code === 'weight-ai' || code === 'overview-ai') {
            const focus = code === 'weight-ai' ? weightTrendFocus(weightModel) : day();
            const prompt = code === 'weight-ai' ? '请分析' + focus + '的体重变化趋势与可能的波动原因。' : '请分析截至' + focus + (state.period === 'month' ? '的本月' : '的本周') + '饮食、训练、体重和康复记录，并给出调整建议。';
            if (!(await host.appRoute?.apply?.({ page: 'ai-coach' }))) return;
            const input = outlet.ownerDocument.getElementById('advicePrompt');
            if (input && !input.value.trim()) {
                input.value = prompt;
                data.onAdvicePromptInput?.(input);
                input.focus({ preventScroll: true });
            }
            return;
        }
        const options = {
            trigger, originHash: host.location.hash,
            resolveTrigger: () => scope.disposed ? null : trigger.isConnected ? trigger :
                outlet.querySelector('[data-rc-action="' + code + '"]' +
                    (['breakfast','lunch','dinner','snack'].includes(trigger.dataset.rcSlot) ? '[data-rc-slot="' + trigger.dataset.rcSlot + '"]' : ''))
        };
        if (code === 'import-health') {
            const mod = await import('./tide-health-import.js');
            return mod.openHealthImportSheet?.({ host, data, trigger });
        }
        if (code === 'add-weight' || code === 'scan-weight') {
            const opened = await data.openWeightModal?.({ ...options, date: state.view === 'weight' ? now() : day() });
            if (code === 'scan-weight' && opened && data.isMiScaleExperimentEnabled?.()) await data.scanMiScale?.();
            return opened;
        } else if (code === 'add-diet' || code === 'manual-diet' || code === 'diet-dedupe' || code === 'add-exercise') {
            // These two form owners write only to today; a canceled visit must not
            // move the date of the historical record the user is reading.
            if (code !== 'add-exercise') {
                const opened = await data.openDietModal?.(options);
                if (opened && state.view === 'diet' && !scope.disposed) {
                    data.setDietInputMode?.(code === 'add-diet' ? 'ai' : 'manual');
                    if (code === 'diet-dedupe') {
                        // Show the existing explicit AI action; never launch it on navigation.
                        const feedback = outlet.ownerDocument.getElementById('foodDedupeStatus');
                        const details = feedback?.closest('details');
                        if (details) { details.open = true; details.querySelector('summary')?.focus(); }
                    }
                    if (['breakfast','lunch','dinner','snack'].includes(trigger.dataset.rcSlot)) data.setDietMeal?.(trigger.dataset.rcSlot);
                }
                return opened;
            }
            return data.openExerciseModal?.(options);
        }
    }

    function pickPoint(date) {
        state.picked = recordsDate(date);
        render();
        outlet.querySelector('[data-rc-pick]')?.focus({ preventScroll: true });
    }

    function weightControl(key) {
        if (!weightModel) return;
        if (handleWeightRangeControl(key, data, weightState, weightModel, now())) { schedule(); return; }
        if (key.rcWeightRecordRange) {
            weightState.expanded = Object.create(null);
            weightState.allMonths = false;
            data.weightRecordAnchorKey = data.latestWeightDateKey?.() || now();
            data.setWeightRecordRange?.(key.rcWeightRecordRange);
        } else if (key.rcWeightShift) {
            weightState.expanded = Object.create(null);
            weightState.allMonths = false;
            data.weightRecordAnchorKey = nextWeightRecordAnchor(data.weightRecordAnchorKey || now(), weightModel.recordRange, Number(key.rcWeightShift));
        } else if (key.rcWeightFold) {
            const expanded = outlet.querySelector('[data-rc-weight-fold="' + key.rcWeightFold + '"]')?.getAttribute('aria-expanded');
            weightState.expanded[key.rcWeightFold] = expanded !== 'true';
        } else if (key.rcWeightMore) weightState.allMonths = true;
        else if (key.rcWeightDelete) data.deleteWeight?.(key.rcWeightDelete);
        else if (key.rcWeightChart) {
            const [command, amount] = ({
                prev: ['select', -1], next: ['select', 1], left: ['pan', -1], right: ['pan', 1],
                out: ['zoom', 1.45], in: ['zoom', .68], reset: ['reset', null]
            })[key.rcWeightChart] || [];
            if (command) changeTideWeightChart(weightModel, weightState, command, amount);
        }
        schedule();
    }

    // Own the gesture on the Tide chart, not the removed M3 card. A single touch
    // still scrolls the document; two touch contacts zoom only inside this chart.
    const distance = touches => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    scope.listen(outlet, 'touchstart', event => {
        const canvas = event.target.closest?.('[data-rc-weight-canvas]');
        if (!weightModel || !canvas || event.touches.length !== 2 || weightModel.points.length < 2) return;
        const b = canvas.getBoundingClientRect();
        if (!b.width) return;
        const mid = (event.touches[0].clientX + event.touches[1].clientX) / 2;
        weightPinch = { distance: Math.max(1, distance(event.touches)), last: distance(event.touches),
            focus: weightState.low + Math.max(0, Math.min(1, (mid - b.left) / b.width)) * (weightState.high - weightState.low) };
    }, { passive: true });
    scope.listen(outlet, 'touchmove', event => {
        if (!weightPinch || event.touches.length !== 2) return;
        if (event.cancelable) event.preventDefault();
        weightPinch.last = distance(event.touches);
    }, { passive: false });
    scope.listen(outlet, 'touchend', event => {
        if (!weightPinch || event.touches.length >= 2) return;
        const pinch = weightPinch;
        weightPinch = null;
        const factor = pinch.distance / Math.max(1, pinch.last);
        if (!weightModel || Math.abs(factor - 1) < .09) return;
        changeTideWeightChart(weightModel, weightState, 'zoom', factor, pinch.focus);
        schedule();
    }, { passive: true });
    scope.listen(outlet, 'touchcancel', () => { weightPinch = null; });
    scope.listen(outlet, 'wheel', event => {
        const canvas = event.target.closest?.('[data-rc-weight-canvas]');
        if (!weightModel || !canvas || !event.ctrlKey || weightModel.points.length < 2) return;
        if (event.cancelable) event.preventDefault();
        changeTideWeightChart(weightModel, weightState, 'zoom', event.deltaY > 0 ? 1.45 : .68);
        schedule();
    }, { passive: false });

    function chooseWeightPoint(target, command, amount) {
        if (!weightModel) return;
        changeTideWeightChart(weightModel, weightState, 'seek', target.dataset.rcWeightPoint);
        if (command) changeTideWeightChart(weightModel, weightState, command, amount);
        render();
        outlet.querySelector('[data-rc-weight-point][aria-pressed="true"]')?.focus({ preventScroll: true });
    }

    scope.listen(outlet, 'rehab:records-render', schedule);
    bindWeightInterval(scope, outlet, weightState, now, () => state.view === 'weight', render);
    scope.listen(outlet, 'change', event => {
        if (event.target === dateInput) changeDate(dateInput.value);
        else if (event.target.matches?.('[data-rc-pick]')) pickPoint(event.target.value);
        else if (event.target.matches?.('[data-rc-month-input]')) changeMonth(event.target.value);
    });
    scope.listen(outlet.ownerDocument, 'keydown', event => {
        if (event.key === 'Escape' && reportRoom && closeReport()) {
            event.preventDefault();
            event.stopPropagation();
        }
    });
    for (const ev of ['rehab:health-bridge-updated', 'rehab:health-imported']) {
        scope.listen(host, ev, () => schedule());
    }
    scope.listen(outlet, 'keydown', event => {
        const point = event.target.closest?.('[data-rc-weight-point]');
        if (point && ['Enter', ' ', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
            event.preventDefault();
            chooseWeightPoint(point, event.key.startsWith('Arrow') ? 'select' : null, event.key === 'ArrowLeft' ? -1 : 1);
            return;
        }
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
        if (event.target.dataset?.rcWeightPoint) return chooseWeightPoint(event.target);
        if (event.target.dataset?.rcPoint) return pickPoint(event.target.dataset.rcPoint);
        const button = event.target.closest?.('button');
        if (!button || !outlet.contains(button)) return;
        const key = button.dataset;
        if (key.rcView || key.rcGo) go(key.rcView || key.rcGo);
        else if (key.rcDrill) drillFromCalendar(key.rcDrill);
        else if (key.rcAction) action(key.rcAction, button).catch(actionFailure);
        else if (key.rcShift) changeDate(shiftRecordsDay(day(), Number(key.rcShift)));
        else if (key.rcDietDay) changeDate(key.rcDietDay);
        else if (key.rcCalendarDay) changeDate(key.rcCalendarDay);
        else if (key.rcMonthShift) changeMonth(shiftRecordsMonth(state.month, Number(key.rcMonthShift)));
        else if (key.rcDay || key.rcEvent) {
            changeDate(key.rcDay || key.day, false);
            state.trainingLens = key.rcEvent === 'rehab' ? 'rehab' : 'history';
            go(key.rcDay ? 'calendar' : key.rcEvent === 'rehab' ? 'training' : key.rcEvent);
        } else if (key.rcFilter) { state.filter = key.rcFilter; schedule(); }
        else if (key.rcPeriod) { state.period = key.rcPeriod; schedule(); }
        else if (key.rcMetric) { state.picked = ''; state.metric = key.rcMetric; schedule(); }
        else if (key.rcRange) { state.chartDays = Number(key.rcRange); schedule(); }
        else if (key.rcActivitySource || key.rcActivityFold) { subviews?.activityControl(key); schedule(); }
        else if (key.rcHistoryScope || key.rcHistoryFilter || key.rcHistoryMore || key.rcHistoryMonth) { subviews?.historyControl(key); schedule(); }
        else if (key.rcTrainingLens) { state.trainingLens = key.rcTrainingLens; schedule(); }
        else if (key.rcRehabWeek) { state.rehabWeek = key.rcRehabWeek; schedule(); }
        else if (key.rcKind) { state.kind = key.rcKind; schedule(); }
        else if (key.rcMeal) {
            // Tide's button is delegated, not the legacy inline collapse control.
            // Seed the actual displayed state before the generic toggle.
            const id = 'diet_meal_' + key.rcMeal;
            data._collapse = data._collapse || {};
            data._collapse[id] = button.getAttribute('aria-expanded') !== 'true';
            data.toggleCollapse?.(id);
            schedule();
        }
        else if (key.rcWeightDelete && state.view === 'overview') { data.deleteWeight?.(key.rcWeightDelete); schedule(); }
        else if (key.rcFoodEdit) data.startEditFoodLog?.(key.rcFoodEdit);
        else if (key.rcFoodDelete) data.deleteFoodLog?.(key.rcFoodDelete);
        else if (key.rcEdit) data.startEditManualExercise?.(key.rcEdit);
        else if (key.rcDetail) void openRecord(button, key.rcDetail, 'detail');
        else if (key.rcDelete) void openRecord(button, key.rcDelete, key.rcDeleteKind);
        else if (key.rcReport) openReport(button, key.rcReportKind, key.rcReport).catch(actionFailure);
        else if (Object.keys(key).some(name => name.startsWith('rcWeight'))) weightControl(key);
    });
    scope.add(() => {
        reportRoom?.close();
        if (reportRoom) host.navStack?.popType?.('subtab', reportRoomId);
        if (queued) cancelFrame(queued);
    });
    schedule();
}
