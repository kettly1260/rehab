import { createPlanStudioRoomActions, mountPlanStudio } from './index.js';
import { readTrainingScheduleSettings } from '../profile/training-schedule-settings.js';
import { planToday, projectPlanStudioTask, validDateKey } from './model.js';

const ID = 'tidePlanStudioHost';
const DRAWER = 'drawer';
const CLOSE_DEADLINE_MS = 1800;
const notActive = new Set(['done', 'skipped']);
const sessions = new WeakMap();
const raising = new WeakMap();

const rows = (value) => Array.isArray(value) ? value : [];
const active = (row) => row && !row.deleted && !row.deletedAt;
const currentPage = (host) => host.document.querySelector('.page.active')?.id || '';
const historyKey = (state) => state && state.rehabNav === true ? state.navIndex : null;
const sameHistory = (a, b) => historyKey(a) === historyKey(b) && a?.type === b?.type
    && a?.id === b?.id && a?.navRoot === b?.navRoot;

function say(host, message) {
    host.toast?.show?.(message, 'info');
    return false;
}

function visible(host, node) {
    return node?.isConnected && !node.closest('[hidden], [inert], [aria-hidden="true"]')
        && node.getClientRects().length > 0 && host.getComputedStyle(node).visibility !== 'hidden';
}

function otherOpen(host) {
    return Array.from(host.document.querySelectorAll(
        'dialog[open], .md-modal:not(.hidden), .md-modal-overlay:not(.hidden), .tu-task-shell, .ai-provider-manager:not(.hidden), .advice-attachment-preview:not(.hidden)'
    )).some((node) => node.id !== ID && visible(host, node));
}

function liveTraining(host) {
    return Boolean(host.workout?.isPlaying || host.workout?._isStarting || host.cardio?.isRunning
        || host.cardio?._isStarting || host.trainingRuntime?.hasActiveSession?.());
}

function capturedRoute(host, data) {
    return { page: currentPage(host), dataPage: data._activePageId || '', generation: host.ui?._navigationToken };
}

function sameRoute(host, data, route) {
    return route.page === currentPage(host) && route.dataPage === (data._activePageId || '')
        && route.generation === host.ui?._navigationToken;
}

function exactPlan(data, planId, date) {
    const matches = rows(data.db?.dailyPlans).filter((plan) => active(plan) && plan.id === planId);
    return matches.length === 1 && matches[0].date === date ? matches[0] : null;
}

function hasPrescriptions(db) {
    return [db.health?.rehabWeekly, db.rehabWeekly, db.rehabWeeklies, db.health?.prescriptionActions]
        .some((list) => rows(list).some(active));
}

function localSchedule(host) {
    try {
        if (host.sessionStorage.getItem('rehab_sol_local_schedule_pilot') !== 'enabled') return null;
        return readTrainingScheduleSettings(host.localStorage);
    } catch { return null; }
}

function briefFacts(db, policy, today, schedule) {
    const facts = [];
    try {
        const health = db.health || {};
        const hasRx = hasPrescriptions(db);
        // The brief needs prescribing facts, not a scan of the archive of old training plans.
        const context = hasRx && policy?.buildPlanPolicyContext?.({
            db: { health: { rehabWeekly: health.rehabWeekly || db.rehabWeekly || db.rehabWeeklies,
                prescriptionActions: health.prescriptionActions } }, targetDate: today
        });
        const date = validDateKey(context?.summary?.latestWeek);
        facts.push('当前处方：' + (date || (context?.allPrescriptionActions?.length ? '按动作目录核对'
            : hasRx && !context ? '暂时无法核对' : '未找到今天生效的处方')));
        for (const [label, entries] of [
            ['停做', context?.hardBlocks],
            ['处方剂量待补', rows(context?.prescriptionActions).filter((rx) => !policy.prescriptionDoseSnapshot(rx).spec)]
        ]) {
            const names = [...new Set(rows(entries).map((rx) => rx.canonicalName || rx.name).filter(Boolean))];
            if (names.length) facts.push(label + ' ' + names.length + ' 项：' + names.slice(0, 3).join('、')
                + (names.length > 3 ? ' 等' : ''));
        }
    } catch { facts.push('当前处方暂时无法核对。'); }
    if (schedule?.state === 'ready') {
        const day = schedule.settings?.availability.find((entry) => entry.date === today);
        if (day) facts.push((day.rest ? '今天本机设为休息日' : '今天本机可用 ' + day.minutes + ' 分钟')
            + '。此处仅供查看，不发送给 AI，也不修改预算。');
    } else if (schedule?.state === 'invalid') facts.push('本机可用时间暂时无法读取。');
    return facts;
}

/** @typedef {{kind:string,date:string,planId:string,taskId?:string}} PlanStudioRequest */

/** @param {PlanStudioRequest} request */
function available(host, data, request) {
    if (data._dbWriteBlocked || liveTraining(host) || request.date !== planToday(data)) return false;
    if (request.kind === 'task') return data.planStudioDateGuard === true && typeof data.handlePlanTaskTap === 'function'
        && !data.handlePlanTaskTap.__isPlanFeatureGateStub;
    if (request.kind === 'continuous') return data.planStudioDateGuard === true && typeof data.runPlanTask === 'function';
    // Legacy edits cannot recheck the original date at save; the old menu can move dates directly.
    return false;
}

/** @param {PlanStudioRequest} request */
function realSelection(host, data, request) {
    if (!available(host, data, request)) return null;
    const plan = exactPlan(data, request.planId, request.date);
    if (!plan || typeof data.findTask !== 'function') return null;
    const source = rows(plan.items).filter(active);
    const counts = new Map();
    for (const task of source) counts.set(task.id, (counts.get(task.id) || 0) + 1);
    const continuous = request.kind === 'continuous';
    const tasks = continuous ? source.filter((task) => ['todo', 'in-progress'].includes(task.status))
        : source.filter((task) => task.id === request.taskId);
    if (continuous ? tasks.length < 2 : tasks.length !== 1) return null;
    for (const task of tasks) {
        if (typeof task.id !== 'string' || !task.id || counts.get(task.id) !== 1 || notActive.has(task.status)) return null;
        const canonical = data.findTask(plan.id, task.id);
        if (canonical?.plan !== plan || canonical?.task !== task) return null;
    }
    try {
        const policy = host.planPolicy;
        const db = data.db || {};
        const hasRx = hasPrescriptions(db);
        const context = hasRx ? policy?.buildPlanPolicyContext?.({ db, targetDate: request.date }) : null;
        if (tasks.some((task) => projectPlanStudioTask(task, policy, context, hasRx).state !== 'ready')) return null;
    } catch {
        return null;
    }
    return { planId: plan.id, taskId: tasks[0].id };
}

function dispose(record, restore) {
    const { host, data, dialog, trigger, route } = record;
    if (sessions.get(host) !== record) return;
    const doc = host.document;
    const focusWasOwned = dialog.contains(doc.activeElement) || doc.activeElement === doc.body
        || doc.activeElement === record.beforeFocus;
    sessions.delete(host);
    record.offRoute?.();
    dialog.removeEventListener('cancel', record.cancel);
    dialog.removeEventListener('close', record.nativeClose);
    record.mount?.unmount();
    if (dialog.open) dialog.close();
    dialog.remove();
    if (restore && focusWasOwned && sameRoute(host, data, route) && !otherOpen(host)) {
        const target = visible(host, trigger) ? trigger : doc.querySelector('.nav-item[aria-current="page"]');
        if (visible(host, target)) target.focus({ preventScroll: true });
    }
}

function ownedFrame(record) {
    const { host, nav, closeFrame } = record;
    const top = nav.top();
    const frame = host.history.state;
    return top?.type === DRAWER && top.id === ID && top.close === closeFrame
        && frame?.type === DRAWER && frame.id === ID
        && historyKey(frame) === record.previousIndex + 1;
}

function closeOwned(record, reason = 'return') {
    if (reason === 'route') record.routeSuperseded = true;
    if (record.closing) return record.closing.promise;
    if (sessions.get(record.host) !== record || !ownedFrame(record)) return Promise.resolve(false);
    const { host, nav, data, route } = record;
    let finish = (_ok) => {};
    const promise = new Promise((resolve) => { finish = resolve; });
    record.closing = { promise };
    let deadline = 0;

    // Success is tied to the observed prior browser + nav frame, never a delay.
    function settle(ok) {
        host.removeEventListener('popstate', arrived);
        host.clearTimeout(deadline);
        record.closing = null;
        if (ok || nav.top()?.close !== record.closeFrame) dispose(record, reason === 'return' && !record.routeSuperseded);
        finish(ok);
    }
    function arrived(event) {
        const ok = nav.top() === record.predecessor && sameHistory(event.state, record.previousHistory)
            && sameHistory(host.history.state, record.previousHistory)
            && sameRoute(host, data, route);
        settle(ok);
    }
    host.addEventListener('popstate', arrived, { once: true });
    deadline = host.setTimeout(() => settle(false), CLOSE_DEADLINE_MS);
    try {
        if (!nav.requestClose(DRAWER, ID)) settle(false);
    } catch {
        settle(false);
    }
    return promise;
}

/** Optional central routing preflight. Does not load or close other surfaces. */
export function closePlanStudioBeforeRouting(host) {
    const record = sessions.get(host);
    if (!record || !record.dialog.isConnected || (!record.dialog.open && !record.closing)) return Promise.resolve(true);
    return closeOwned(record, 'route');
}

function leaveMessage(record, reason) {
    return say(record.host, reason || '工作台还在切换，请稍后重试。');
}

async function safeHandoff(record, read, launch) {
    const { host, data, route } = record;
    if (sessions.get(host) !== record || !record.dialog.open || record.closing || !read()) {
        return leaveMessage(record, '项目或当前状态已变化，请重新核对。');
    }
    if (!(await closeOwned(record, 'handoff'))) return leaveMessage(record);
    if (record.routeSuperseded || !sameRoute(host, data, route) || otherOpen(host)) {
        return leaveMessage(record, '来源页面或计划已变化，未打开该操作。');
    }
    const selection = read();
    if (!selection) return leaveMessage(record, '项目或当前状态已变化，请重新核对。');
    try {
        return await launch(selection);
    } catch (error) {
        host.errorBus?.report?.('plan-studio.handoff', error);
        return leaveMessage(record, '暂时无法打开此操作，请重试。');
    }
}

/**
 * Host needs only the current authorized production data, an optional source
 * button and the existing body-goal editor opener. No data is written here.
 * @param {any} host
 * @param {any} data
 * @param {{trigger?:HTMLElement|null,date?:string,view?:string,openBodyGoal?:()=>any,getAvailability?:(date:string)=>({rest?:boolean,minutes?:number}|undefined)}} [options]
 */
export function openPlanStudio(host, data, options = {}) {
    if (!host?.document || !data?.db) return Promise.resolve(false);
    const prior = sessions.get(host);
    if (prior) {
        if (prior.dialog.open && !prior.closing && sameRoute(host, data, prior.route) && ownedFrame(prior)) {
            if (options.date || options.view) prior.mount?.open({ date: options.date, view: options.view });
            return Promise.resolve(true);
        }
        return Promise.resolve(false);
    }
    const pending = raising.get(host);
    if (pending) return pending;
    const route = capturedRoute(host, data);
    const trigger = options.trigger || host.document.activeElement;
    const job = raise(host, data, options, route, trigger).finally(() => { raising.delete(host); });
    raising.set(host, job);
    return job;
}

async function raise(host, data, options, route, trigger) {
    const doc = host.document;
    const nav = host.navStack;
    if (!nav?.top || !nav.open || !nav.requestClose || !host.history || !route.page || !doc.body) {
        return say(host, '工作台尚未就绪，请稍后重试。');
    }
    if (otherOpen(host) || nav._suppress || !['tab', 'subtab'].includes(nav.top()?.type)) {
        return say(host, '请先返回现有面板，再打开训练计划工作台。');
    }
    if (liveTraining(host)) return say(host, '请先结束或返回进行中的训练，再打开工作台。');

    // Cold Today can open the read-only viewer even if optional editors fail to load.
    if (!data.handlePlanTaskTap || data.handlePlanTaskTap.__isPlanFeatureGateStub) {
        try {
            if (typeof data.planFeatureGate?.ensureReady === 'function') await data.planFeatureGate.ensureReady();
            else if (typeof host.loadAppScript === 'function') {
                await host.loadAppScript('plan-ui');
                data.refreshModules?.();
            }
        } catch { /* Optional editors remain unavailable. */ }
    }
    if (!sameRoute(host, data, route) || otherOpen(host) || liveTraining(host) || nav._suppress
        || !['tab', 'subtab'].includes(nav.top()?.type) || doc.getElementById(ID)) return false;
    const predecessor = nav.top();
    const previousHistory = host.history.state;
    const previousIndex = historyKey(previousHistory);
    if (!Number.isSafeInteger(previousIndex) || previousIndex !== nav.stack?.length - 1) {
        return say(host, '来源页面尚未稳定，请重试。');
    }

    const dialog = doc.createElement('dialog');
    if (typeof dialog.showModal !== 'function') return say(host, '当前浏览器无法安全打开工作台。');
    dialog.id = ID;
    dialog.className = 'tide-plan-studio-host';
    dialog.setAttribute('aria-label', '训练计划工作台');
    const holder = doc.createElement('div');
    holder.className = 'tide-plan-studio-host-content';
    const note = doc.createElement('p');
    note.className = 'tide-plan-studio-host-note';
    note.id = ID + '-notice';
    note.textContent = '仅可从当天计划开始训练。补剂量、添加动作、更多操作、跨日移动与工作台撤销暂未开放。';
    dialog.setAttribute('aria-describedby', note.id);
    dialog.append(holder, note);

    const record = {
        host, data, nav, dialog, trigger, route, predecessor, previousHistory, previousIndex,
        beforeFocus: doc.activeElement,
        mount: /** @type {ReturnType<typeof mountPlanStudio>|null} */ (null),
        closing: /** @type {{promise:Promise<boolean>}|null} */ (null),
        routeSuperseded: false,
        offRoute: /** @type {(()=>void)|undefined} */ (undefined),
        closeFrame,
        cancel,
        nativeClose
    };
    function closeFrame() {
        if (record.closing) {
            if (dialog.open) dialog.close();
        } else {
            dispose(record, true);
        }
        return true;
    }
    function cancel(event) {
        event.preventDefault();
        void closeOwned(record).then((ok) => { if (!ok) leaveMessage(record); });
    }
    function nativeClose() {
        if (!dialog.open && !record.closing && sessions.get(host) === record && ownedFrame(record)) {
            void closeOwned(record);
        }
    }

    try {
        doc.body.append(dialog);
        dialog.showModal();
        sessions.set(host, record);
        dialog.addEventListener('cancel', cancel);
        dialog.addEventListener('close', nativeClose);
        nav.open(DRAWER, ID, closeFrame);
        if (!ownedFrame(record)) {
            // Only roll back a push that did not produce a verifiable browser entry.
            if (nav.top()?.close === closeFrame) nav.popType?.(DRAWER, ID);
            dispose(record, true);
            return leaveMessage(record);
        }
        const delegates = createPlanStudioRoomActions(data, { openBodyGoal: options.openBodyGoal });
        const forward = (handler) => typeof handler === 'function' && !data._dbWriteBlocked
            ? () => safeHandoff(record, () => !data._dbWriteBlocked && !liveTraining(host), handler)
            : undefined;
        const schedule = localSchedule(host);
        const availability = new Map(schedule?.settings?.availability.map((day) => [day.date, day]));
        record.mount = mountPlanStudio(holder, {
            data, policy: host.planPolicy, date: validDateKey(options.date) || planToday(data),
            view: options.view, getAvailability: options.getAvailability || ((date) => availability.get(date)),
            briefFacts: (today) => briefFacts(data.db || {}, host.planPolicy, today, schedule),
            roomActions: {
                generateToday: forward(delegates.generateToday),
                generateWeek: forward(delegates.generateWeek),
                generateCustom: typeof delegates.generateCustom === 'function' && !data._dbWriteBlocked
                    ? (dates) => safeHandoff(record,
                        () => !data._dbWriteBlocked && !liveTraining(host) && dates[0] >= planToday(data),
                        () => delegates.generateCustom?.(dates)) : undefined,
                editBodyGoal: forward(delegates.editBodyGoal),
                adjustToday: forward(delegates.adjustToday),
                // Review is read-only here; the existing undo can restore other dates.
                undoBatch: undefined
            },
            onBack: async () => {
                if (!(await closeOwned(record))) leaveMessage(record);
            },
            canAction: (request) => available(host, data, request),
            onAction: (request) => safeHandoff(record,
                () => realSelection(host, data, request), ({ planId, taskId }) => {
                    const expectedPlanDate = request.date;
                    if (request.kind === 'continuous') return data.runPlanTask(planId, taskId, { continuous: true, expectedPlanDate });
                    return data.handlePlanTaskTap(planId, taskId, { expectedPlanDate });
                })
        });
        // Normal routing awaits the preflight. A bypassing route can still
        // dispose this owner without touching global history or another surface.
        record.offRoute = host.rehabV7?.events?.on?.('feature:unmounted', ({ id }) => {
            if (id === route.page && !record.closing) dispose(record, false);
        });
        holder.querySelector('[role="tab"][aria-selected="true"], [data-plan-studio-action="back"]')?.focus({ preventScroll: true });
        return true;
    } catch (error) {
        host.errorBus?.report?.('plan-studio.host', error);
        if (ownedFrame(record)) await closeOwned(record);
        else if (sessions.get(host) === record) dispose(record, true);
        else dialog.remove();
        return say(host, '训练计划工作台暂时无法打开，请重试。');
    }
}
