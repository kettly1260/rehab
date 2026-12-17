import { ORDERS, dayKey, live, summarizeTask, taskDuration } from './snapshot.js';

/** Resolve the original Today plan again on entry and before starting a task. */
export function todayTaskRoomState(data, services, planId, expectedDate, now = new Date()) {
    const key = data.logicalDateKey?.() || data.dateKey?.(now) || dayKey(now);
    if (planId == null || (expectedDate && key !== expectedDate)) return null;
    const plan = live(data, data.db?.dailyPlans).find(row => row.id === planId && row.date === key);
    if (!plan) return null;
    const items = live(data, plan.items).slice().sort((a, b) => (ORDERS[a.status] ?? 4) - (ORDERS[b.status] ?? 4));
    const remaining = items.filter(task => task.status === 'todo' || task.status === 'in-progress');
    const durations = remaining.map(taskDuration);
    const active = Boolean(services.workout?.isPlaying || services.cardio?.isRunning || services.trainingRuntime?.hasActiveSession?.());
    return {
        key, title: plan.title || data.planTypeMeta?.(plan.type)?.label || '今日训练',
        rows: items.map(task => summarizeTask(task, remaining[0])),
        done: items.filter(task => task.status === 'done').length, remaining: remaining.length,
        minutes: durations.every(Boolean) ? Math.ceil(durations.reduce((a, b) => a + b, 0) / 60) : 0,
        active, activeTask: active && data.activeRun?.planId === planId ? data.activeRun?.taskId : null
    };
}

// Today task list and detail. This is a read-only projection until an explicit
// start goes back to the existing date/plan/lock/prescription execution owner.
export function openTaskRoom({ doc, host, trigger, initial, taskId, read, start, resume, manage, svg }) {
    const id = 'tideTodayTaskRoom';
    const detailId = id + 'Detail';
    const nav = host.navStack;
    const button = (label, className, click, glyph = '') => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = className;
        if (label) b.append(label);
        if (glyph) b.append(svg(glyph));
        b.onclick = click;
        return b;
    };
    const create = (tag, className = '', label = '') => {
        const el = doc.createElement(tag);
        if (className) el.className = className;
        if (label) el.textContent = label;
        return el;
    };
    const dialog = create('dialog');
    dialog.id = id;
    dialog.setAttribute('aria-labelledby', id + 'Title');
    const grip = create('div', 'ttr-grip');
    grip.setAttribute('aria-hidden', 'true');
    grip.append(create('span'));
    const head = create('header', 'ttr-head');
    const title = create('h2');
    title.id = id + 'Title';
    const back = button('', 'ttr-icon', () => backStep(), 'left');
    back.setAttribute('aria-label', '返回');
    const close = button('', 'ttr-icon ttr-close', () => closeUser(), 'close');
    close.setAttribute('aria-label', '关闭');
    head.append(back, title, close);
    const body = create('div', 'ttr-body');
    dialog.append(grip, head, body);
    let fromList = false;
    let listScroll = 0;
    let focusId;
    let closed = false;

    function finish(restore = true) {
        if (closed) return true;
        closed = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        if (restore && trigger?.isConnected) trigger.focus({ preventScroll: true });
        return true;
    }

    function clearStack(restore = true) {
        nav?.popType?.('modal', detailId);
        nav?.popType?.('drawer', id);
        return finish(restore);
    }

    function closeUser() {
        if (!nav?.close?.('drawer', id, () => finish())) clearStack();
    }

    function backStep() {
        if (!fromList) { closeUser(); return; }
        if (!nav?.requestClose?.('modal', detailId)) listBack();
    }

    function listBack() {
        const latest = read();
        fromList = false;
        if (!latest) {
            title.textContent = '今日训练';
            body.replaceChildren(create('p', 'ttr-note', '此计划已变更。请关闭后重新打开。'));
            back.hidden = true;
            return true;
        }
        showList(latest);
        body.scrollTop = listScroll;
        const row = [...body.querySelectorAll('[data-ttr-task]')].find(item => item.dataset.ttrTask === String(focusId));
        (row || close).focus({ preventScroll: true });
        return true;
    }

    function taskIcon(task) {
        const stamp = create('span', 'ttr-emblem');
        stamp.dataset.shade = task.shade;
        stamp.append(svg(task.symbol));
        return stamp;
    }

    function taskRow(task) {
        const row = button('', 'ttr-row', () => {
            const current = read();
            const latest = current?.rows.find(item => item.id === task.id);
            if (!latest) { listBack(); return; }
            listScroll = body.scrollTop;
            focusId = task.id;
            showDetail(current, latest, true);
            nav?.open?.('modal', detailId, listBack);
        });
        row.dataset.ttrTask = String(task.id);
        row.dataset.status = task.current ? 'next' : task.status;
        const copy = create('span', 'ttr-copy');
        copy.append(create('strong', '', task.name), create('small', '', task.dose));
        const status = task.status === 'done' ? '已完成' : task.status === 'skipped' ? '已跳过' :
            task.status === 'in-progress' ? '进行中' : task.minutes ? task.minutes + ' 分钟' : '待完成';
        const end = create('span', 'ttr-end');
        end.append(svg(task.status === 'done' ? 'check' : 'play'));
        row.append(taskIcon(task), copy, create('span', 'ttr-trail', status), end);
        return row;
    }

    function showList(data) {
        dialog.dataset.view = 'list';
        title.textContent = data.title;
        back.hidden = true;
        const progress = '已完成 ' + data.done + ' / ' + data.rows.length + ' 项';
        const status = data.minutes ? ' · 剩余 ' + data.minutes + ' 分钟' :
            data.remaining ? ' · ' + data.remaining + ' 项待完成' : '';
        const buttonManage = button('', 'ttr-option', () => { clearStack(); manage(); });
        const optionCopy = create('span', 'ttr-copy');
        optionCopy.append(create('strong', '', '管理计划'), create('small', '', '切换计划、手动创建或 AI 安排'));
        buttonManage.append(svg('calendar'), optionCopy, svg('right'));
        body.replaceChildren(create('p', 'ttr-note', progress + status), ...data.rows.map(taskRow), buttonManage);
    }

    function showDetail(data, task, nested = false) {
        fromList = nested;
        dialog.dataset.view = 'detail';
        back.hidden = !nested;
        const isRunning = data.activeTask === task.id;
        const finished = task.status === 'done' || task.status === 'skipped';
        const otherRunning = data.active && !isRunning && !finished;
        title.textContent = isRunning ? '训练中 · ' + task.name : otherRunning ? '训练进行中' : task.name;
        if (otherRunning) {
            body.replaceChildren(create('p', 'ttr-note', '已有一项训练正在进行，请先结束当前动作。'),
                button('继续训练', 'ttr-submit', () => { clearStack(false); resume(); }));
        } else {
            const feature = create('div', 'ttr-feature');
            feature.append(taskIcon(task), create('strong', '', task.dose + (task.minutes ? ' · ' + task.minutes + ' 分钟' : '')));
            const note = task.status === 'done' ? '此动作已完成，已计入今日计划。' :
                task.status === 'skipped' ? '此动作已跳过。' : '开始前会核对最新处方及训练状态。';
            const action = button(finished ? '完成' : isRunning ? '继续训练' : '开始此项', 'ttr-submit', () => {
                if (finished) { backStep(); return; }
                const latest = read();
                const item = latest?.rows.find(row => row.id === task.id);
                if (!item) {
                    body.replaceChildren(create('p', 'ttr-note', '此任务已变更。请关闭后重新打开。'));
                    close.focus({ preventScroll: true });
                    return;
                }
                if (item.status === 'done' || item.status === 'skipped' || data.active !== latest.active ||
                    data.activeTask !== latest.activeTask) {
                    showDetail(latest, item, nested);
                    return;
                }
                clearStack(false);
                if (isRunning) resume();
                else start(item.id, latest.key);
            });
            body.replaceChildren(feature, create('p', 'ttr-note', note), action);
        }
        body.scrollTop = 0;
        if (dialog.open) close.focus({ preventScroll: true });
    }

    dialog.addEventListener('cancel', event => { event.preventDefault(); backStep(); });
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const bounds = dialog.getBoundingClientRect();
        if (event.clientY < bounds.top || event.clientY > bounds.bottom ||
            event.clientX < bounds.left || event.clientX > bounds.right) closeUser();
    });
    grip.addEventListener('pointerdown', event => {
        const y = event.clientY;
        grip.setPointerCapture(event.pointerId);
        const move = current => { if (dialog.open) dialog.style.translate = '0 ' + Math.max(0, current.clientY - y) + 'px'; };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('lostpointercapture', end => {
            grip.removeEventListener('pointermove', move);
            dialog.style.removeProperty('translate');
            if (dialog.open && end.clientY - y > 72) closeUser();
        }, { once: true });
    });
    const initialTask = initial.rows.find(task => task.id === taskId);
    if (initialTask) showDetail(initial, initialTask);
    else showList(initial);
    doc.body.append(dialog);
    dialog.showModal();
    nav?.open?.('drawer', id, () => finish());
    close.focus({ preventScroll: true });
    return () => { if (!closed) clearStack(false); };
}
