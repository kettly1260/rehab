import { todaySnapshot } from './snapshot.js';
import { mountTideWave } from '../../ui/effects/tide-wave.js';

const ICONS = {
    spark: 'M10 3c.9 6.2 2.3 7.6 8 9-5.7 1.4-7.1 2.8-8 9-1-6.2-2.4-7.6-8-9 5.6-1.4 7-2.8 8-9ZM19 2v5m-2.5-2.5h5M19 17v4m-2-2h4',
    clock: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM12 6.5V12l3.7 2.4',
    smile: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM9 9.6v.5m6-.5v.5m-6.5 4a4 4 0 0 0 7 0',
    calendar: 'M7 2v4m10-4v4M3 10h18M6 4h12q3 0 3 3v11q0 3-3 3H6q-3 0-3-3V7q0-3 3-3Zm1 11h3',
    down: 'M5 9l7 7 7-7', right: 'm9 5 7 7-7 7', left: 'm15 5-7 7 7 7', arrow: 'M5 19 19 5M6 5h13v13',
    play: 'M6 5q0-3 2.6-1.6l11 7q2.4 1.6 0 3.2l-11 7Q6 22 6 19Z',
    check: 'm4.5 12 5 5 10-10', plus: 'M12 3v18M3 12h18', close: 'M5 5l14 14M5 19 19 5',
    bridge: 'M7 14a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 0 1 7 14ZM4 18h16M6 17h3l6-9 4 9M9 17h4',
    leg: 'M7 15a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 0 1 7 15ZM4 19h17M8 17h5l5-12M13 17l7-4',
    squat: 'M13 5a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 0 1 13 5ZM11 9l-3 5 7 1-1 6m-3-12h8M4 5v14',
    stretch: 'M13 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 0 1 13 4ZM11 8l-1 6-5 6m5-6 6 1 2 5M5 12l6-4 4 3 4-4',
    run: 'M17 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 0 1 17 4ZM5 11l2-3 5-1 4 4h4m-8-4-2 6 5 2 1.5 6M3 18h4l2-3'
};
const NS = 'http://www.w3.org/2000/svg';
const PICKER = 'tide-today-plans';

export function createTodayView(page, surface, context, scope) {
    const doc = surface.ownerDocument;
    const host = doc.defaultView;
    let state;
    let pickedOverview = context.data?._todayOverviewTab;
    let closePicker;
    let closeTaskRoom;
    let closeFeedback;
    let openingTasks = false;
    const signatures = new WeakMap();

    function node(tag, css = '', text = '') {
        const el = doc.createElement(tag);
        if (css) el.className = 'tide-today-' + css;
        if (text) el.textContent = text;
        return el;
    }

    function svg(tag, attrs) {
        const el = doc.createElementNS(NS, tag);
        for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
        return el;
    }

    function svgIcon(kind, className = 'icon') {
        const el = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'tide-today-' + className });
        el.append(svg('path', {
            d: ICONS[kind] || ICONS.right, fill: kind === 'play' ? 'currentColor' : 'none',
            stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
        }));
        return el;
    }

    function button(css, click, ...children) {
        const el = node('button', css);
        el.type = 'button';
        el.append(...children);
        el.addEventListener('click', click);
        return el;
    }

    function set(el, value) {
        if (el.textContent !== value) el.textContent = value;
    }

    function call(name, ...args) {
        return context.data?.[name]?.(...args);
    }

    function route(pageId, view) {
        if (host.appRoute?.apply) {
            return host.appRoute.apply(pageId === 'records'
                ? { page: pageId, healthView: view }
                : { page: pageId, adviceRange: pageId === 'ai-coach' ? 'today' : undefined });
        }
        return context.legacy.getUi?.()?.tab?.(pageId, doc.querySelector('[data-v7-page="' + pageId + '"]'));
    }

    /** @param {Event|null} [event] @param {string|number|null} [taskId] */
    async function drawer(event = null, taskId = null) {
        if (openingTasks || doc.getElementById('tideTodayTaskRoom')) return;
        const planId = state?.selectedId;
        if (planId == null) return call('openNewPlanSheet');
        const expectedDate = context.data.logicalDateKey?.();
        openingTasks = true;
        const trigger = event?.currentTarget || doc.activeElement;
        try {
            const [module] = await Promise.all([import('./task-room.js'), host.loadAppCss?.('64-tide-today-tasks')]);
            if (scope.disposed || !page.classList.contains('active') || state?.selectedId !== planId) return;
            const current = module.todayTaskRoomState(context.data, host, planId, expectedDate);
            if (!current) return;
            const read = () => module.todayTaskRoomState(context.data, host, planId, current.key);
            closeTaskRoom = module.openTaskRoom({
                doc, host, trigger, initial: current, taskId, read, svg: svgIcon,
                start: (id, day) => call('handlePlanTaskTap', planId, id, { expectedPlanDate: day }),
                resume: () => route('workout'),
                manage: () => picker(true)
            });
        } catch {
            if (!scope.disposed) host.ui?.showToast?.('今日训练任务未能加载，请重试');
        } finally { openingTasks = false; }
    }

    function primary(event) {
        const current = todaySnapshot(context.data, host);
        if (current.active) return route('workout');
        if (current.selectedId == null) return call('openNewPlanSheet');
        if (current.nextId != null) return call('handlePlanTaskTap', current.selectedId, current.nextId);
        return drawer(event);
    }

    function picker(advanced = false) {
        if (!state || closePicker) return;
        if (!state.plans.length) return call('openNewPlanSheet');
        const dialog = /** @type {HTMLDialogElement} */ (node('dialog', 'picker'));
        const title = node('h2', '', '切换今日计划');
        title.id = 'tideTodayPickerTitle';
        dialog.setAttribute('aria-labelledby', title.id);
        const head = node('div', 'picker-header');
        const close = button('picker-close', () => dismiss(), svgIcon('close'));
        close.setAttribute('aria-label', '关闭');
        head.append(title, close);
        const list = node('div', 'picker-options');
        dialog.append(head, list);
        const from = doc.activeElement;
        let done = false;
        function dismiss(pop = true) {
            if (done) return true;
            done = true;
            closePicker = null;
            if (pop) host.navStack?.popType?.('modal', PICKER);
            if (dialog.open) dialog.close();
            dialog.remove();
            if (from?.isConnected && from instanceof host.HTMLElement) from.focus({ preventScroll: true });
            return true;
        }
        for (const plan of state.plans) {
            const selected = plan.id === state.selectedId;
            const choice = button('picker-option', () => {
                dismiss();
                // This is a Today-only view selection, not a change to a saved plan.
                // Keep the agenda responsive without invoking the legacy Plan UI gate.
                if (context.data) context.data.selectedPlanId = plan.id;
                render();
            }, node('span', '', plan.title), svgIcon(selected ? 'check' : 'right'));
            choice.setAttribute('aria-pressed', String(selected));
            list.append(choice);
        }
        const operations = [
            ['近期计划', 'calendar', 'openPlanWeeklySheet'],
            ['手动创建计划', 'plus', 'openNewPlanSheet'],
            ['AI 安排今日计划', 'spark', 'openPlanTodayAiSheet']
        ];
        if (advanced === true) operations.push(['任务管理：编辑与批量', 'calendar', 'openPlanTaskDrawer']);
        for (const [label, glyph, action] of operations) {
            list.append(button('picker-option', () => {
                dismiss();
                if (action === 'openPlanWeeklySheet') call(action, { trigger: from });
                else if (action === 'openPlanTaskDrawer') call(action, state.selectedId);
                else call(action);
            }, svgIcon(glyph), node('span', '', label)));
        }
        dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
        dialog.addEventListener('click', event => { if (event.target === dialog) dismiss(); });
        if (typeof dialog.showModal !== 'function') return drawer();
        surface.append(dialog);
        dialog.showModal();
        closePicker = dismiss;
        host.navStack?.open?.('modal', PICKER, () => dismiss(false));
        close.focus();
    }

    async function feedback(event) {
        if (closeFeedback) return;
        const trigger = event.currentTarget;
        const [room] = await Promise.all([import('./feedback-room.js'), host.loadAppCss?.('64-tide-today-tasks')]).catch(() => []);
        if (scope.disposed || closeFeedback) return;
        if (!room) return host.toast?.show?.('未能打开反馈', 'error');
        closeFeedback = room.openFeedback(doc, host, trigger, state, svgIcon,
            () => { closeFeedback = null; }, () => route('records', 'training'));
    }

    function selectOverview(name) {
        pickedOverview = name;
        if (context.data) context.data._todayOverviewTab = name;
        paintOverview();
    }

    const intro = node('div', 'intro');
    const field = node('div', 'field');
    field.setAttribute('aria-hidden', 'true');
    const canvas = /** @type {HTMLCanvasElement} */ (node('canvas', 'wave'));
    field.append(canvas);
    const hero = node('div', 'wrap');
    intro.append(field, hero);
    const salute = node('div', 'salute');
    const greeting = node('span', 'greeting');
    const openStudio = (event) => call('openPlanWeeklySheet', { trigger: event.currentTarget });
    const date = button('date', openStudio);
    const moodLabel = node('span');
    const mood = button('mood', () => selectOverview('recovery'), svgIcon('smile'), moodLabel, svgIcon('down'));
    mood.setAttribute('aria-controls', 'tideTodayOverview');
    salute.append(greeting, node('b', 'divider'), date, mood);
    const summary = node('section', 'summary');
    summary.setAttribute('aria-label', '今日概览');
    const segment = node('div', 'segment');
    segment.setAttribute('role', 'group');
    segment.setAttribute('aria-label', '切换概览');
    const tabs = {
        status: button('tab', () => selectOverview('status'), '今日状态'),
        recovery: button('tab', () => selectOverview('recovery'), '今日恢复')
    };
    const overview = node('div', 'overview');
    overview.id = 'tideTodayOverview';
    for (const [name, tab] of Object.entries(tabs)) {
        tab.dataset.overview = name;
        tab.setAttribute('aria-controls', overview.id);
    }
    summary.append(segment, overview);
    const project = node('section', 'project');
    const title = node('h2', 'headline');
    title.id = 'tideTodayHeadline';
    project.setAttribute('aria-labelledby', title.id);
    const planTitle = node('span');
    const switchPlan = button('switch-plan', picker, planTitle, svgIcon('down'));
    switchPlan.setAttribute('aria-haspopup', 'dialog');
    title.append(switchPlan);
    const meta = node('div', 'meta');
    const duration = node('span', 'duration');
    const durationLabel = node('span');
    duration.append(svgIcon('clock'), durationLabel);
    const progress = button('progress', drawer);
    const metaDivider = node('b', 'divider');
    meta.append(duration, metaDivider, progress);
    const actions = node('div', 'actions');
    const startLabel = node('span');
    const start = button('primary', primary, svgIcon('play'), startLabel);
    start.classList.add('v7-liquid-control');
    start.setAttribute('data-v7-liquid', 'primary');
    start.dataset.todayPrimary = 'true';
    const adjustLabel = node('span');
    const adjust = button('frost', () => call('openPlanTodayAiSheet'), svgIcon('spark'), adjustLabel);
    actions.append(start, adjust);
    project.append(title, meta, actions);
    hero.append(salute, summary, project);

    const content = node('div', 'content');
    content.classList.add('tide-today-wrap');
    function section(css, heading, actionLabel, action, glyph) {
        const el = node('section', css);
        const header = node('div', 'section-head');
        const text = node('h2', '', heading);
        const link = button('link', action, glyph === 'calendar' ? svgIcon(glyph) : actionLabel, glyph === 'calendar' ? actionLabel : svgIcon(glyph));
        header.append(text, link);
        el.append(header);
        return el;
    }
    const training = section('training', '今日计划', '近期计划', openStudio, 'calendar');
    const taskList = node('div', 'task-list');
    const allLabel = node('span');
    const all = button('more', drawer, allLabel, svgIcon('right'));
    training.append(taskList, all);
    const trend = section('trend', '训练完成趋势', '近 7 天', () => route('records', 'calendar'), 'right');
    const chart = button('chart', () => route('records', 'calendar'));
    trend.append(chart);
    const log = section('log', '今日时间线', '全部记录', () => route('records', 'overview'), 'right');
    const logList = node('div', 'log-list');
    log.append(logList);
    const insightText = node('span');
    const insightHeading = node('span', 'insight-head');
    insightHeading.append(svgIcon('spark'), 'AI 今日洞察', svgIcon('arrow'));
    const insight = button('insight', () => route('ai-coach'), insightHeading, insightText);
    content.append(training, trend, log, insight);
    surface.replaceChildren(intro, content);
    surface.removeAttribute('aria-busy');
    mountTideWave(canvas, page, scope);

    function commit(el, data, make) {
        const signature = JSON.stringify(data);
        if (signatures.get(el) === signature) return;
        const key = /** @type {HTMLElement|null} */ (doc.activeElement)?.dataset?.todayFocus;
        el.replaceChildren(...make());
        signatures.set(el, signature);
        if (key) Array.from(el.querySelectorAll('button')).find(button => button.dataset.todayFocus === key)?.focus({ preventScroll: true });
    }

    function ring(label, percent) {
        const ring = node('span', 'ring', label);
        if (label.length > 3) ring.classList.add('tide-today-ring-long');
        const shape = svg('svg', { viewBox: '0 0 80 80', 'aria-hidden': 'true' });
        const track = { cx: '40', cy: '40', r: '36', fill: 'none', 'stroke-width': '6', pathLength: '100' };
        shape.append(svg('circle', { ...track, stroke: 'var(--td-line)' }));
        if (percent > 0) shape.append(svg('circle', {
            ...track, stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-dasharray': Math.min(100, percent) + ' 100'
        }));
        ring.append(shape);
        return ring;
    }

    function paintOverview() {
        if (!state) return;
        const mode = pickedOverview || state.defaultOverview;
        const recovered = mode === 'recovery';
        const first = tabs[state.defaultOverview];
        if (segment.firstChild !== first) segment.replaceChildren(first, first === tabs.status ? tabs.recovery : tabs.status);
        for (const [name, tab] of Object.entries(tabs)) tab.setAttribute('aria-pressed', String(name === mode));
        const status = state.recovery == null ? '恢复数据不足' :
            state.recovery >= 80 ? '恢复状态良好' : state.recovery >= 60 ? '恢复状态一般' : '恢复状态待关注';
        const percent = state.budget ? Math.round(100 * state.intake / state.budget) : null;
        const label = recovered ? status : state.hasFood ? state.intake + ' kcal' : '暂无饮食记录';
        const detail = recovered ? '恢复指数 · 满分 100' :
            state.budget ? '目标 ' + state.budget.toLocaleString('zh-CN') + ' kcal' : '查看今日饮食记录';
        const progress = state.allProgress.total ? state.allProgress.done + ' / ' + state.allProgress.total : '暂无';
        const stats = recovered
            ? [['连续训练', state.streak + ' 天', 'calendar'], ['疼痛反馈', state.pain == null ? '未记录' : state.pain + ' / 10', 'feedback']]
            : [['体重', state.weight == null ? '未记录' : Number(state.weight).toFixed(1) + ' kg', 'weight'],
                ['蛋白质', state.hasFood ? state.protein + ' g' : '未记录', 'diet']];
        stats.push(['全部计划', progress, 'plans']);
        const ringLabel = String(recovered ? state.recovery ?? '—' : percent == null ? '—' : percent + '%');
        commit(overview, [mode, label, detail, ringLabel, stats], () => {
            const copy = node('span');
            copy.append(node('strong', '', label), node('small', 'secondary', detail));
            const top = button('metric', event => recovered ? feedback(event) : route('records', 'diet'),
                ring(ringLabel, recovered ? state.recovery : percent), copy, svgIcon('right', 'trail-icon'));
            top.dataset.todayFocus = 'summary';
            const strips = node('div', 'stats');
            for (const [name, value, destination] of stats) {
                const metric = button('stat', event => {
                    if (destination === 'feedback') return feedback(event);
                    if (destination === 'plans') return picker();
                    return route('records', destination);
                }, name, node('strong', '', value));
                metric.dataset.todayFocus = 'stat-' + destination;
                strips.append(metric);
            }
            return [top, strips];
        });
    }

    function render() {
        const data = context.data;
        if (!data?.db) return;
        state = todaySnapshot(data, host);
        set(greeting, state.greeting);
        set(date, state.date);
        const reported = state.pain != null && state.pain > 0;
        mood.classList.toggle('tide-today-caution', reported);
        set(moodLabel, reported ? '疼痛 ' + state.pain + '/10' : state.recovery == null ? '恢复概览' :
            state.recovery >= 80 ? '恢复良好' : '恢复概览');
        paintOverview();
        set(planTitle, state.title);
        set(durationLabel, state.remaining
            ? state.minutes ? '剩余约 ' + state.minutes + ' 分钟' : '待完成 ' + state.remaining + ' 项'
            : state.taskCount ? '暂无待做动作' : '手动创建或由 AI 安排');
        set(progress, state.selectedProgress.total
            ? '已完成 ' + state.selectedProgress.done + ' / ' + state.selectedProgress.total + ' 项' : '查看计划');
        progress.hidden = state.selectedId == null;
        metaDivider.hidden = state.selectedId == null;
        progress.style.setProperty('--td-progress', Math.round(state.selectedProgress.rate * 100) + '%');
        const glyph = state.active || state.nextId != null ? 'play' : state.selectedId != null ? 'check' : 'plus';
        if (start.dataset.glyph !== glyph) {
            start.firstChild?.replaceWith(svgIcon(glyph));
            start.dataset.glyph = glyph;
        }
        set(startLabel, state.active ? '继续训练' : state.selectedId == null ? '手动创建计划' :
            state.nextId == null ? '查看训练' : '开始训练');
        set(adjustLabel, state.selectedId == null ? 'AI 安排' : 'AI 调整');
        set(allLabel, state.taskCount ? '查看全部 ' + state.taskCount + ' 项' : '管理计划');
        all.hidden = state.selectedId == null;
        commit(taskList, state.rows, () => state.rows.length ? state.rows.map(task => {
            const copy = node('span', 'task-copy');
            copy.append(node('strong', '', task.name), node('small', 'secondary', task.dose));
            const done = task.status === 'done';
            const label = done ? '已完成' : task.status === 'skipped' ? '已跳过' :
                task.status === 'in-progress' ? '进行中' : task.minutes ? task.minutes + ' 分钟' : '待完成';
            const row = button('task-row', event => drawer(event, task.id), svgIcon(task.symbol, 'emblem-icon'), copy,
                node('span', 'trail', label), svgIcon(done ? 'check' : 'play', 'row-end'));
            row.dataset.todayFocus = 'task-' + task.id;
            row.dataset.shade = task.shade;
            if (done) row.classList.add('tide-today-done');
            if (task.current) row.classList.add('tide-today-next');
            return row;
        }) : [node('p', 'empty', state.selectedId == null ? '今天暂无待办动作。' : '计划暂无可执行动作。')]);
        commit(chart, state.days, () => {
            chart.setAttribute('aria-label', '近七天计划完成率：' + state.days
                .map(day => day.label + (day.rate == null ? '无计划' : ' ' + day.rate + '%')).join('、') + '。查看训练日历');
            return state.days.map(day => {
                const column = node('span');
                const bar = node('i', 'chart-track');
                if (day.rate != null) {
                    const fill = node('b');
                    fill.style.height = day.rate + '%';
                    bar.append(fill);
                }
                column.append(node('small', '', day.rate == null ? '—' : day.rate + '%'), bar, day.label);
                return column;
            });
        });
        commit(logList, state.logs, () => state.logs.length ? state.logs.map(row => {
            const light = button('log-row', () => route('records', row.route), node('time', '', row.clock),
                node('strong', '', row.title), node('span', 'trail', row.value));
            light.dataset.todayFocus = row.id;
            return light;
        }) : [node('p', 'empty', '今天还没有记录。可用右下角＋号快速记录。')]);
        const summaryText = state.hasFood ? '今天已摄入 ' + state.intake + ' kcal、蛋白质 ' + state.protein + ' g。' : '今天暂无饮食记录。';
        set(insightText, summaryText + (state.selectedId == null ? '可进入教练查看今日情况。' :
            state.remaining ? '还有 ' + state.remaining + ' 项计划任务待完成。' : '可在教练中回顾今日训练。'));
    }

    scope.add(() => { closePicker?.(); closeTaskRoom?.(); closeFeedback?.(); });
    scope.listen(host, 'workout:state', () => {
        const active = Boolean(host.workout?.isPlaying || host.cardio?.isRunning || host.trainingRuntime?.hasActiveSession?.());
        if (state?.active !== active) render();
    });
    render();
    return render;
}
