import { PLAN_PHASES, planToday, plannedDuration, readPlanStudioWeek, shiftPlanDate, validDateKey } from './model.js';
import { focusStudioBatch, readStudioHistory, renderStudioHeader, renderStudioRail, renderStudioRoom } from './rooms.js';
export { createPlanStudioRoomActions } from './rooms.js';

const PREFIX = 'v7-plan-studio';
const BASIC = ['week', 'day'];
const ROOM_ACTIONS = ['generateToday', 'generateWeek', 'editBodyGoal', 'adjustToday', 'undoBatch'];
const LABELS = { week: '周计划', day: '单日', brief: '简报', goals: '目标', review: '审阅' };
let nextId = 0;

/**
 * Existing route owner supplies the host and every mutation/execution callback.
 * @param {HTMLElement} host
 * @param {{data: any, policy?: any, date?: string, view?: string, getAvailability?: (date:string) => ({rest?:boolean, minutes?:number}|undefined),
 * roomActions?: ReturnType<typeof import('./rooms.js').createPlanStudioRoomActions>,
 * briefFacts?: (date:string) => string[],
 * onBack?: (selection:{date:string,view:string}) => any,
 * canAction?: (action:{kind:string,date:string,planId:string,taskId?:string}) => boolean,
 * onAction?: (action:{kind:string,date:string,planId:string,taskId?:string}) => any}} options
 */
export function mountPlanStudio(host, options) {
    const doc = host.ownerDocument;
    const actions = options.roomActions || {};
    const full = options.roomActions != null;
    const views = full ? [...BASIC, 'brief', 'goals', 'review'] : BASIC;
    /** @template {keyof HTMLElementTagNameMap} T @param {T} name */
    function el(name, suffix = '', copy = '') {
        const node = doc.createElement(name);
        if (suffix) node.className = PREFIX + '-' + suffix;
        if (copy) node.textContent = copy;
        return node;
    }

    const surface = el('section');
    surface.className = PREFIX;
    surface.setAttribute('aria-label', '训练计划工作台');
    const panelId = 'v7-plan-studio-panel-' + ++nextId;
    /** @type {WeakMap<HTMLButtonElement, {kind: string, date?: string, view?: string, planId?: string, taskId?: string, batchId?: string}>} */
    const commands = new WeakMap();
    let date = validDateKey(options.date) || planToday(options.data);
    let view = views.includes(options.view || '') ? options.view || 'week' : 'week';
    /** @type {ReturnType<typeof readPlanStudioWeek> | undefined} */
    let model;
    let busy = false;
    let failure = '';
    let disposed = false;
    let styleReady = !full;
    let pendingUndo = '';

    /** @param {{date?:string,view?:string,planId?:string,taskId?:string,batchId?:string}} detail */
    function button(copy, kind, detail = {}, tone = '') {
        const node = el('button', '', copy);
        node.type = 'button';
        node.className = 'md-btn' + (tone ? ' md-btn-' + tone : '');
        node.dataset.planStudioAction = kind;
        node.dataset.planStudioFocus = JSON.stringify([kind, detail.date, detail.view, detail.planId, detail.taskId, detail.batchId]);
        commands.set(node, { kind, ...detail });
        return node;
    }

    /** @param {{id:string}} plan @param {{id:string}|null} [item] */
    function action(copy, kind, plan, item = null, tone = '') {
        const detail = { date, planId: plan.id, ...(item ? { taskId: item.id } : {}) };
        const node = button(copy, kind, detail, tone);
        node.disabled = options.canAction?.({ kind, ...detail }) === false;
        return node;
    }

    function tabs() {
        const node = el('nav', 'tabs');
        node.setAttribute('role', 'tablist');
        node.setAttribute('aria-label', '工作台视图');
        for (const value of views) {
            const tab = button(LABELS[value], 'view', { view: value });
            tab.id = panelId + '-' + value;
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-controls', panelId);
            tab.setAttribute('aria-selected', String(value === view));
            if (value === 'day') tab.setAttribute('aria-label', '单日训练');
            tab.tabIndex = value === view ? 0 : -1;
            node.append(tab);
        }
        return node;
    }

    function dateNav(step, today) {
        const node = el('div', 'actions');
        node.append(button(step === 7 ? '上一周' : '前一天', 'date', { date: shiftPlanDate(date, -step) }),
            button(step === 7 ? '本周' : '今天', 'date', { date: today }),
            button(step === 7 ? '下一周' : '后一天', 'date', { date: shiftPlanDate(date, step) }));
        return node;
    }

    /** @param {NonNullable<typeof model>} week */
    function weekView(week, selectedDay) {
        const shell = el('section', 'card');
        const head = el('div', 'week-nav');
        head.append(el('h2', '', week.start + ' 至 ' + week.end), dateNav(7, week.today));
        const days = el('div', 'week-days');
        days.setAttribute('role', 'group');
        days.setAttribute('aria-label', '按日期查看训练计划');
        for (const day of week.days) {
            const dayButton = button('', 'date', { date: day.key });
            dayButton.className = PREFIX + '-day';
            const label = plannedDuration(day) || (day.pending ? '待核对' : day.ready ? '待执行'
                : day.count ? (day.done ? '已完成' : '无待执行') : day.availability?.rest ? '休息日' : '—');
            dayButton.setAttribute('aria-label', [day.key, day.weekday, label].join(' '));
            dayButton.setAttribute('aria-pressed', String(day.key === date));
            if (day.key === week.today) dayButton.setAttribute('aria-current', 'date');
            if (day.availability?.rest) dayButton.dataset.rest = 'true';
            dayButton.append(el('span', '', day.key === week.today ? '今天' : day.weekday),
                el('strong', '', day.key.slice(5).replace('-', '/')),
                el('small', '', label.replace('约 ', '').replace(' 分钟', '分').replace(' 秒', '秒')));
            days.append(dayButton);
        }
        const summary = el('section', 'day-summary');
        const facts = selectedDay.count
            ? ['待执行 ' + selectedDay.ready + ' 项', '已完成 ' + selectedDay.done + ' 项',
                ...(selectedDay.pending ? [selectedDay.pending + ' 项待核对'] : []),
                ...(selectedDay.stopped ? [selectedDay.stopped + ' 项停做'] : [])].join(' · ')
            : selectedDay.availability?.rest ? '已设为休息日' : '当天还没有训练计划';
        summary.append(el('h3', '', date + ' · ' + selectedDay.weekday), el('p', '', facts),
            button('查看单日', 'view', { view: 'day' }, 'tonal'));
        shell.append(head, days, summary);
        return [shell];
    }

    function planSection(plan, label, rows, today, group) {
        const section = el('section', 'section');
        section.dataset.planStudioGroup = group;
        section.append(el('h4', '', label));
        const list = el('ul', 'list');
        for (const row of rows) {
            const item = el('li', 'task');
            item.dataset.planStudioState = row.state;
            item.dataset.planStudioTask = row.id;
            const text = el('div', 'task-copy');
            text.append(el('strong', '', row.name), el('small', '', row.detail));
            item.append(text);
            const toolbar = el('div', 'actions');
            if (options.onAction && date >= today) {
                if (row.state === 'ready') {
                    if (date === today) toolbar.append(action(row.continuing ? '继续' : '开始', 'task', plan, row, 'tonal'));
                    toolbar.append(action('更多', 'menu', plan, row));
                } else if (row.state === 'dose') toolbar.append(action('补剂量', 'edit', plan, row, 'tonal'));
                else if (row.state === 'review') toolbar.append(action('核对', 'menu', plan, row, 'tonal'));
            }
            if (toolbar.childElementCount) item.append(toolbar);
            list.append(item);
        }
        section.append(list);
        return section;
    }

    function dayView(day, today) {
        const head = el('div', 'day-summary');
        head.append(el('h2', '', day.key + ' · ' + day.weekday), dateNav(1, today));
        if (day.availability?.rest || day.availability?.minutes != null) head.append(el('p', 'hint', day.availability.rest ? '本机休息日，现有安排仍保留。'
            : '本机可用 ' + day.availability.minutes + ' 分钟'));
        const duration = plannedDuration(day);
        if (day.count) head.append(el('p', '', '待执行 ' + day.ready + ' 项' + (duration ? ' · ' + duration : '')));
        if (day.pending || day.stopped) head.append(el('p', 'guard', '待核对或停做的动作不会直接进入训练。'));
        /** @type {HTMLElement[]} */
        const nodes = [head];
        if (!day.plans.length) nodes.push(el('p', 'empty', day.availability?.rest ? '已设为休息日' : '当天还没有训练计划'));
        for (const plan of day.plans) {
            const card = el('section', 'plan');
            card.dataset.planStudioPlan = plan.id;
            const header = el('div', 'plan-head');
            header.append(el('h3', '', plan.title));
            if (options.onAction && date >= today) {
                const toolbar = el('div', 'actions');
                if (plan.continuous && date === today) toolbar.append(action('连续训练', 'continuous', plan, null, 'filled'));
                toolbar.append(action('添加动作', 'add', plan));
                header.append(toolbar);
            }
            card.append(header);
            for (const [phase, title] of PLAN_PHASES) {
                const rows = plan.rows.filter((row) => row.state === 'ready' && row.phase === phase);
                if (rows.length) card.append(planSection(plan, title, rows, today, phase));
            }
            const pending = plan.rows.filter((row) => ['dose', 'review', 'stale'].includes(row.state));
            if (pending.length) card.append(planSection(plan, '待核对', pending, today, 'pending'));
            const stopped = plan.rows.filter((row) => row.state === 'stopped');
            if (stopped.length) card.append(planSection(plan, '停做', stopped, today, 'stopped'));
            const history = plan.rows.filter((row) => row.state === 'history');
            if (history.length) {
                const details = el('details', 'history');
                details.append(el('summary', '', '已完成与跳过（' + history.length + '）'), planSection(plan, '训练结果', history, today, 'history'));
                card.append(details);
            }
            if (!plan.rows.length) card.append(el('p', 'empty', '这份计划还没有动作'));
            nodes.push(card);
        }
        return nodes;
    }

    function render(refresh = false) {
        if (disposed) return;
        if (!styleReady) {
            styleReady = doc.defaultView?.getComputedStyle(surface).getPropertyValue('--tide-plan-studio-ready').trim() === '1';
            if (!styleReady) {
                const note = el('p', 'guard', '训练计划工作台暂未加载，请返回后重试。');
                note.setAttribute('role', 'status');
                surface.replaceChildren(note, ...(options.onBack ? [button('返回', 'back')] : []));
                return;
            }
        }
        const focus = /** @type {HTMLElement|null} */ (doc.activeElement);
        const key = surface.contains(focus) ? focus?.dataset.planStudioFocus : null;
        if (refresh || !model?.days.some((day) => day.key === date)) {
            try { model = readPlanStudioWeek({ ...options, date }); }
            catch { model = undefined; }
        }
        const panel = el('div', 'panel');
        panel.id = panelId;
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', panelId + '-' + view);
        const day = model?.days.find((entry) => entry.key === date);
        if (view === 'brief' || view === 'goals' || view === 'review') {
            const node = renderStudioRoom({ el, button, view, today: model?.today || planToday(options.data),
                data: options.data, actions, pendingUndo,
                facts: options.briefFacts,
                history: view === 'review' ? readStudioHistory(options.data) : [] });
            panel.append(...(Array.isArray(node) ? node : [node]));
        } else if (day && model) panel.append(...(view === 'week' ? weekView(model, day) : dayView(day, model.today)));
        else panel.append(el('p', 'guard', '暂时无法读取训练计划。'), button('重试', 'retry', {}, 'tonal'));
        if (failure) {
            const status = el('p', 'guard', failure);
            status.setAttribute('role', 'status');
            panel.prepend(status);
        }
        const workbench = el('div', 'workbench');
        const main = el('div', 'main');
        main.append(renderStudioHeader(el, button, tabs(), view, full, Boolean(options.onBack)), panel);
        workbench.append(main);
        if (full && model) workbench.append(renderStudioRail(el, button, model, view));
        surface.replaceChildren(workbench);
        if (key) Array.from(surface.querySelectorAll('button')).find((node) => node.dataset.planStudioFocus === key)?.focus({ preventScroll: true });
    }

    /** @param {{date?:string,view?:string}} selection */
    function open(selection = {}) {
        date = validDateKey(selection.date) || date;
        if (selection.view && views.includes(selection.view)) view = selection.view;
        pendingUndo = '';
        failure = '';
        render();
    }

    /** @param {MouseEvent} event */
    async function activate(event) {
        const closest = /** @type {Element|null} */ (event.target)?.closest?.('button[data-plan-studio-action]');
        const node = /** @type {HTMLButtonElement|null|undefined} */ (closest);
        if (!node || !surface.contains(node)) return;
        const request = commands.get(node);
        if (!request) return;
        const { kind } = request;
        if (kind === 'back') {
            try { await options.onBack?.({ date, view }); }
            catch { failure = '暂时无法返回，请重试。'; render(); }
            return;
        }
        if (busy) return;
        if (kind === 'date' || kind === 'view') {
            open(request);
            if (kind === 'view') activeTab()?.focus({ preventScroll: true });
            return;
        }
        if (kind === 'retry') return render(true);
        if (kind === 'promptUndo' || kind === 'cancelUndo') {
            pendingUndo = kind === 'promptUndo' ? request.batchId || '' : '';
            render();
            focusStudioBatch(surface, request.batchId, pendingUndo ? 'undoBatch' : 'promptUndo');
            return;
        }
        if (full && ROOM_ACTIONS.includes(kind)) {
            const handle = actions[kind];
            if (typeof handle !== 'function' || (kind === 'undoBatch' && (!pendingUndo || request.batchId !== pendingUndo))) return;
            busy = true;
            failure = '';
            node.setAttribute('aria-busy', 'true');
            try {
                const result = await handle(request.batchId);
                if (result === false) failure = kind === 'undoBatch' ? '无法撤销这批调整，现有计划和训练进度已保留。' : '暂时无法打开此操作，请重试。';
            } catch { failure = '暂时无法完成此操作，请重试。'; }
            finally {
                busy = false;
                node.removeAttribute('aria-busy');
                if (kind === 'undoBatch') pendingUndo = '';
                if (kind === 'undoBatch' || failure) {
                    render(kind === 'undoBatch');
                    if (kind === 'undoBatch' && !disposed) focusStudioBatch(surface, request.batchId);
                }
            }
            return;
        }
        if (!options.onAction || !request.planId || !request.date) return;
        const detail = { kind, planId: request.planId, date: request.date, ...(request.taskId ? { taskId: request.taskId } : {}) };
        if (node.disabled || options.canAction?.(detail) === false) return;
        if (['task', 'continuous'].includes(kind) && request.date !== planToday(options.data)) {
            failure = '日期已变化，请先回到今天核对训练。';
            return render(true);
        }
        busy = true;
        failure = '';
        node.setAttribute('aria-busy', 'true');
        try { await options.onAction(detail); }
        catch { failure = '暂时无法打开此操作，请重试。'; }
        finally {
            busy = false;
            render(true);
        }
    }

    const activeTab = () => /** @type {HTMLButtonElement|null} */ (surface.querySelector('[role="tab"][aria-selected="true"]'));
    /** @param {KeyboardEvent} event */
    function tabKeys(event) {
        if (busy || !/** @type {Element|null} */ (event.target)?.matches?.('[role="tab"]')
            || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const step = event.key === 'ArrowRight' ? 1 : -1;
        const idx = event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1
            : (views.indexOf(view) + step + views.length) % views.length;
        open({ view: views[idx] });
        activeTab()?.focus({ preventScroll: true });
    }
    surface.addEventListener('click', activate);
    surface.addEventListener('keydown', tabKeys);
    host.replaceChildren(surface);
    render(true);
    return {
        open, update: () => render(true), selection: () => ({ date, view }),
        unmount() {
            disposed = true;
            surface.removeEventListener('click', activate);
            surface.removeEventListener('keydown', tabKeys);
            surface.remove();
        }
    };
}
