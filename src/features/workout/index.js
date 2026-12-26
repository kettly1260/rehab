import { canStartWorkoutSolo, startWorkoutSolo } from './tide-launch.js';

let tide;
let tideImport;
async function loadTide() {
    try {
        return tide || (tide = await (tideImport ||= import('./tide-view.js')));
    } catch (error) {
        tideImport = null;
        throw error;
    }
}

const REST_PHASE_PATTERN = /rest|break|switch|recover|cooldown|pause|休息|恢复|放松/i;
const FINISHED_STATUS_PATTERN = /finish|finished|complete|completed|stop|stopped/i;
const ERROR_STATUS_PATTERN = /error|failed|failure/i;
const RECOVERY_ACTION_PATTERN = /recover|rehab|mobility|康复|活动度|激活/i;
const STRETCH_ACTION_PATTERN = /stretch|cooldown|release|拉伸|放松|伸展/i;

export function actionKind(action = {}) {
    const host = /** @type {{ workoutEngine?: { actionKind?: (action: object) => string } }} */ (globalThis);
    if (typeof host.workoutEngine?.actionKind === 'function') return host.workoutEngine.actionKind(action);
    const text = `${action.nature || ''} ${action.category || ''} ${action.type || ''} ${action.phase || ''} ${action.name || ''}`;
    if (STRETCH_ACTION_PATTERN.test(text) || action.phase === 'cooldown') return 'stretch';
    if (action.prescriptionActionId || RECOVERY_ACTION_PATTERN.test(text)) return 'recovery';
    return 'strength';
}
if (typeof globalThis !== 'undefined') {
    globalThis.actionKind = actionKind;
}

function readJournal(host) {
    try {
        const state = host?.workoutState;
        const pending = state?.readPendingSettlement?.();
        if (pending) return { isPlaying: true, mode: pending.kind, pendingSettlement: true };
        const journal = state?.readJournal?.();
        return state?.isRecoverableJournal?.(journal) ? journal : null;
    } catch {
        return null;
    }
}

/** @param {{ workout?: any, cardio?: any, detail?: any, journal?: any }} [options] */
export function resolveWorkoutViewState({ workout = {}, cardio = {}, detail = {}, journal = null } = {}) {
    const rawStatus = String(detail.status || '');
    const phase = String(detail.phase || workout?._phaseStatus || workout?._phaseSub || '');
    const action = detail.action || null;
    const mode = workout?.mode === 'cardio' || cardio?.isRunning
        ? 'cardio'
        : workout?.mode === 'strengthLog'
            ? 'strengthLog'
            : 'strength';
    const focus = mode === 'strength' && action ? actionKind(action) : mode;

    let status = 'idle';
    if (ERROR_STATUS_PATTERN.test(rawStatus)) status = 'error';
    else if (FINISHED_STATUS_PATTERN.test(rawStatus)) status = 'finished';
    else if (rawStatus === 'starting') status = 'starting';
    else if (workout?.isPlaying || cardio?.isRunning) {
        if (workout?.isPaused || cardio?.isPaused || rawStatus === 'paused') status = 'paused';
        else if (REST_PHASE_PATTERN.test(phase)) status = 'resting';
        else status = 'running';
    } else if (journal?.isPlaying) status = 'resume';
    else if (mode === 'strengthLog') status = 'strength-logging';

    return Object.freeze({ status, mode, focus, phase });
}


const freeContext = { kind: 'free' };
const nav = (host, page) => host.ui?.tab?.(page, host.document.querySelector(`.nav-item[onclick*="'${page}'"]`));

function openPicker(host) {
    host.trainingUi?.setContext?.(freeContext);
    host.trainingUi?.openActionPicker?.({ context: freeContext });
}
function showLiveInfo(view, button, type, content) {
    const { host, root } = view;
    const allowed = () => root.classList.contains('active') &&
        (type === 'options' || type === 'source' || type === 'history' ? !view.active : view.active && !view.minimized);
    Promise.all([host.loadAppCss('65-tide-training-sheet'), import('./tide-live-info.js')])
        .then(([, m]) => m.openWorkoutInfo({ view, button, type, content, allowed }))
        .catch(e => host.errorBus?.report?.('workout.tide.info', e));
}

function showManualLog(view, trigger, paint) {
    const { host } = view;
    import('./tide-manual-log.js')
        .then(({ openWorkoutManualLog }) => openWorkoutManualLog(view, trigger, paint))
        .catch(error => {
            host.errorBus?.report?.('workout.tide.log', error);
            host.toast?.show?.('训练补录暂时无法打开，请重试。', 'info');
        });
}

function showRecovery(view, trigger, paint) {
    const { host } = view;
    import('./tide-recovery.js')
        .then(m => m.showWorkoutRecovery(view, trigger, paint))
        .catch(error => {
            host.errorBus?.report?.('workout.tide.recovery', error);
            host.toast?.show?.('未完成训练暂时无法查看，请重试。', 'info');
        });
}

function showQueueManagement(view, trigger) {
    const { root, host } = view;
    const go = key => root.querySelector('[data-tw="' + key + '"]')?.click();
    const storageForm = key => import('./tide-setup-sheet.js')
        .then(m => m.openWorkoutSetup(view, trigger, key))
        .catch(error => host.errorBus?.report?.('workout.tide.setup', error));
    const free = view.model?.source !== 'plan';
    const queue = root.querySelector('.tw-queue');
    const arranging = queue.classList.contains('tw-arranging');
    const editor = host.trainingUi;
    const { canBatch, canUndo } = editor?.freeWorkbenchControls?.() || {};
    const options = [
        ...(free ? [
            { title: '添加动作', glyph: 'add', caption: '添加到当前自由训练清单', run: () => go('add') },
            { title: '手动配置动作', glyph: 'edit', caption: '填写动作、剂量与休息', run: () => storageForm('strength') },
            { title: arranging ? '完成清单整理' : '整理动作顺序与选择', glyph: 'checklist', caption: '排序、替换、移除或勾选动作', run: () => {
                queue.classList.toggle('tw-arranging', !arranging);
                if (!arranging) showWorkoutQueue(root);
            } },
            { title: '批量调整参数', glyph: 'tune', caption: canBatch ? '只更新选中的动作与字段' : '先整理清单并勾选动作', disabled: !canBatch, run: () => editor?.openBatchEditModal?.(freeContext) },
            { title: '撤销上一步修改', glyph: 'restart_alt', caption: canUndo ? '恢复最近一次清单改动' : '暂无可撤销的操作', disabled: !canUndo, run: () => editor?.undoFreeWorkbench?.() },
            { title: '存为个人方案', glyph: 'inventory_2', caption: '保留当前清单和剂量', run: () => storageForm('routine') },
            { title: '从方案库导入', glyph: 'library_books', caption: '可先预览剂量与重复动作', run: () => {
                const library = root.querySelector('[data-tw-library="routine"]');
                library?.click();
                library?.scrollIntoView({ block: 'center' });
            } }
        ] : []),
        { title: '切换训练计划', glyph: 'calendar_month', caption: '切换查看，不会直接开练', run: () => go('plans') },
        { title: '查看处方原文', glyph: 'health_and_safety', caption: '只读查看最新有效处方', run: () => go('rx') }
    ];
    if (!free) options.unshift({ title: '手动配置自由动作', glyph: 'edit', caption: '只添加到自由清单，不改当前计划或处方', run: () => storageForm('strength') });
    showLiveInfo(view, trigger, 'options', { title: '管理本次训练清单', options });
}

function setIntent(view) {
    const { root, host } = view;
    const filter = ['recovery', 'stretch', 'strength'].includes(view.mode) ? view.mode : '';
    root.dataset.v7WorkoutFilter = filter || 'all';
    root.dataset.v7WorkoutIntent = filter;
    if (host.data) host.data._activeWorkoutIntentFilter = filter || null;
}

function configureStart(view, state, info) {
    const { old } = view;
    const button = old.play;
    button.classList.add('v7-liquid-control');
    button.setAttribute('data-v7-liquid', 'primary');
    delete button.dataset.v7PlanId;
    delete button.dataset.v7PlanTaskId;
    delete button.dataset.twPlanReview;
    delete button.dataset.v7EmptyPlan;
    delete button.dataset.twResume;
    button.disabled = false;
    let title = state.status === 'paused' ? '继续训练' : '暂停训练';
    if (!view.active) {
        title = info?.cardio ? '开始有氧' : info?.category ? `开始${info.category}训练` : '开始训练';
        if (state.status === 'resume') {
            title = view.pendingSettlement ? '待保存训练结算' : '继续上次训练';
            button.dataset.twResume = 'true';
        } else if (info?.plan) {
            if (info.next) {
                if (info.category) title = `开始${info.category}动作`;
                button.dataset.v7PlanId = info.plan.id;
                button.dataset.v7PlanTaskId = info.next.id;
            } else {
                title = '查看计划';
                button.dataset.twPlanReview = 'true';
            }
        } else if (!info?.cardio) {
            if (!info?.count) {
                title = '添加训练动作';
                button.dataset.v7EmptyPlan = 'true';
            } else if (!info.scopeReady) {
                button.disabled = true;
                title = '分类核对后可开始';
            }
        }
    }
    const label = button.querySelector('.fab-label');
    if (label && label.textContent !== title) label.textContent = title;
    if (button.getAttribute('aria-label') !== title) button.setAttribute('aria-label', title);
}

function showEmptyCategory(view, info) {
    const empty = view.root.querySelector('[data-tw-text="freeEmpty"]');
    empty.hidden = !info.category || Boolean(info.plan) || info.count > 0;
    if (empty.hidden) return;
    view.text('freeEmpty', `还没有${info.category}动作。可添加或切回「全部」。`);
    view.old.list.hidden = true;
}

function refresh(root, services, host, detail = {}) {
    const view = tide?.tideView(root);
    if (!view) return;
    const workout = services?.workout || host.workout || {};
    const cardio = services?.cardio || host.cardio || {};
    const journal = workout.isPlaying || cardio.isRunning ? null : readJournal(host);
    view.pendingSettlement = !!journal?.pendingSettlement;
    const runtime = host.trainingRuntime?.getSession?.();
    const phase = runtime?.phases?.[runtime.cursor];
    const engine = host.workoutEngine?.state;
    const item = runtime?.draftSnapshot?.items?.[engine?.actionIndex];
    const action = (item?.itemId === phase?.itemId && item) || detail.action || (workout.isPlaying && engine?.activeAction);
    const state = resolveWorkoutViewState({
        workout, cardio, detail: { ...detail, action, phase: phase?.kind || detail.phase }, journal
    });
    if (state.mode !== 'cardio' && view.mode === 'cardio') {
        view.mode = 'all';
        setIntent(view);
    }
    root.dataset.v7WorkoutState = state.status;
    root.dataset.v7WorkoutMode = state.mode;
    root.dataset.v7WorkoutFocus = state.focus;
    root.dataset.v7WorkoutPhase = state.phase;
    view.state = state;
    const stepLabel = phase?.kind === 'stepwise-wait' ? '开始下一项'
        : phase?.totalReps > 1 ? `完成本次 · ${(phase.repIndex || 0) + 1}/${phase.totalReps}` : '完成本次';
    const visible = tide.renderLive(view, state, stepLabel);
    if (visible || view.active) {
        // Minimizing a run is not an idle transition. Keep the already rendered hub
        // and don't re-project editable drafts, catalog, and history on timer events.
        if (!visible) root.querySelector('.tw-queue > [data-tw="resume"]').hidden = false;
        configureStart(view, state, null);
        return;
    }
    const model = workout.resolveIdleModel?.(host, {
        mode: state.mode, preferredSource: root.dataset.v7WorkoutSource, filter: view.mode, actionKind
    }) || { source: 'free' };
    root.dataset.v7WorkoutSource = model.source;
    view.model = model;
    const info = tide.renderHub(view, state, model, actionKind);
    showEmptyCategory(view, info);
    configureStart(view, state, info);
}

function handleInput(event, view) {
    if (event.target?.matches?.('.tw-search input')) {
        tide.renderLibrary(view, actionKind);
    }
}

function importWorkoutChoice(view, choice, paint) {
    const { host, root } = view;
    if (!choice || choice.policy?.blocked || view.active) return;
    host.trainingUi?.openImportPreview?.({
        title: '导入至自由训练', choices: [choice], context: freeContext, onCommitted: () => {
            root.dataset.v7WorkoutSource = 'free';
            paint();
        }
    });
}

function showLibraryChoice(view, trigger, choice, paint) {
    if (!choice || choice.policy?.blocked || view.active) return;
    showLiveInfo(view, trigger, 'options', {
        title: choice.name || '动作详情',
        note: [choice.region || choice.area, choice.equipment, choice.dosage, choice.sourceLabel].filter(Boolean).join(' · '),
        options: [
            { title: '导入至自由训练', glyph: 'add', run: () => importWorkoutChoice(view, choice, paint) },
            { title: '单独开练此项', glyph: 'play_arrow', disabled: !canStartWorkoutSolo(choice), run: () => {
                startWorkoutSolo(view, choice)
                    .catch(error => view.host.errorBus?.report?.('workout.tide.solo', error));
            } }
        ]
    });
}

function showLibrary(view, trigger, paint, library = view.library) {
    const { host, root } = view;
    const token = host.ui?._navigationToken;
    const allowed = () => root.classList.contains('active') && !view.active && token === host.ui?._navigationToken;
    import('./tide-library-sheet.js').then(({ openWorkoutLibrarySheet }) => openWorkoutLibrarySheet({
        view, button: trigger, allowed, library,
        onChoice: choice => showLibraryChoice(view, trigger, choice, paint),
        onRoutine: routine => host.trainingUi?.importRoutineById?.(routine.id)
    })).catch(error => host.errorBus?.report?.('workout.tide.library', error));
}

function showWorkoutQueue(root, revealCompleted = false) {
    const queue = root.querySelector('.tw-queue');
    const completed = queue?.querySelector('.tw-done');
    if (revealCompleted && completed) completed.open = true;
    queue?.scrollIntoView({ block: 'start' });
}

function handleClick(event, view, workout, paint) {
    const { host, root } = view;
    const button = event.target?.closest?.('button');
    if (!button || !root.contains(button)) return;
    const d = host.data;
    const rt = host.trainingRuntime;
    const { tw, twMode, twTask, twChoice, twRoutine, twLibrary, twResume, v7PlanId, v7PlanTaskId, twPlanReview, v7EmptyPlan } = button.dataset;
    if (button === root.querySelector('#playBtn')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (twResume) showRecovery(view, button, paint);
        else if (v7PlanId && v7PlanTaskId) d?.handlePlanTaskTap?.(v7PlanId, v7PlanTaskId);
        else if (twPlanReview) showWorkoutQueue(root, true);
        else if (v7EmptyPlan) openPicker(host);
        else if (!button.disabled) {
            const invalid = !view.active && view.state.mode === 'cardio' && root.querySelector('#twCardio input:invalid');
            if (invalid) return invalid.reportValidity();
            Promise.resolve(workout?.toggle?.()).then(() => paint()).catch((error) => host.errorBus?.report?.('workout.tide.play', error));
        }
        return;
    }
    if (button === view.old.stop && typeof workout?.stop === 'function') {
        const cardio = view.state?.mode === 'cardio';
        const runId = cardio ? '' : rt?.getSession?.()?.runId || host.workout?._legacyRunId;
        if (cardio || runId && view.active) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (cardio) Promise.resolve(workout.stop()).then(() => paint()).catch((error) => host.errorBus?.report?.('workout.tide.stop', error));
            else import('./tide-stop-sheet.js').then(m => m.openWorkoutStop(view, button, runId))
                .catch(error => {
                    host.errorBus?.report?.('workout.tide.stop', error);
                    host.toast?.show?.('结束确认暂时无法打开，请重试。', 'info');
                });
            return;
        }
    }

    if (twMode) {
        if (view.active) {
            if (twMode !== view.mode) host.toast?.show?.('当前训练仍在进行，结束后可切换训练类型。', 'info');
            return;
        }
        view.mode = twMode;
        setIntent(view);
        workout?.setMode?.(twMode === 'cardio' ? 'cardio' : 'strength');
        return paint();
    }
    if (twTask) {
        const plan = view.model?.selectedPlan;
        const rows = tide.activeRows(view.model || {}, view.mode, actionKind).filter(item => !['done', 'skipped'].includes(item.status));
        const row = rows.find(item => String(item.id) === twTask);
        if (!view.active && plan && row) {
            const mode = view.mode;
            const current = () => root.classList.contains('active') && !view.active && view.model?.selectedPlan?.id === plan.id && view.mode === mode;
            showLiveInfo(view, button, 'options', {
                title: row.name || '计划动作',
                options: [
                    { title: '开始此项', glyph: 'play_arrow', run: () => d?.handlePlanTaskTap?.(plan.id, twTask) },
                    { title: '从这项开练', glyph: 'play_arrow', run: () => {
                        if (current()) d?.runPlanTask?.(plan.id, twTask, {
                            continuous: true, startHere: true, expectedPlanDate: plan.date, current,
                            ...(mode !== 'all' ? { scopeTaskIds: rows.map(item => item.id) } : {})
                        });
                    } }
                ]
            });
        }
        return;
    }
    if (tw === 'more') {
        showLibrary(view, button, paint);
        return;
    }
    if (button.dataset.twGear != null) {
        view.gear = button.dataset.twGear;
        return tide.renderLibrary(view, actionKind);
    }
    if (twLibrary) {
        view.library = twLibrary;
        view.gear = '';
        tide.setWorkoutTabs(root, '[data-tw-library]', 'twLibrary', twLibrary);
        return tide.renderLibrary(view, actionKind);
    }
    if (twRoutine != null) {
        const routine = view.routines?.[Number(twRoutine)];
        if (!view.active && routine) host.trainingUi?.importRoutineById?.(routine.id);
        return;
    }
    if (twChoice != null) {
        showLibraryChoice(view, button, view.choices[Number(twChoice)], paint);
        return;
    }
    const session = rt?.getSession?.();
    const phase = session?.phases?.[session.cursor];
    const engine = host.workoutEngine?.state;
    const timerAction = engine?.activeAction;
    switch (tw) {
    case 'plans': {
        const selectPlan = plan => {
            workout?.setMode?.('strength');
            root.dataset.v7WorkoutSource = plan ? 'plan' : 'free';
            if (plan) d?.selectTodayPlan?.(plan.id);
            paint();
        };
        showLiveInfo(view, button, 'options', {
            title: '切换训练计划',
            note: '切换只改变当前查看的清单，不会开始训练。',
            options: [...view.plans.map(plan => ({
                title: plan.title || '今日计划', current: view.model?.selectedPlan?.id === plan.id && view.model?.source === 'plan',
                run: () => selectPlan(plan)
            })), { title: '自由训练', current: view.model?.source !== 'plan', run: () => selectPlan(null) }]
        });
        break;
    }
    case 'add':
        if (!view.active) openPicker(host);
        break;
    case 'manage':
        if (!view.active) showQueueManagement(view, button);
        break;
    case 'new':
        if (!view.active) host.trainingUi?.openLibraryExerciseEditor?.({
            onSaved: () => { view.catalogStamp = null; tide.renderLibrary(view, actionKind); }
        });
        break;
    case 'log':
        if (!view.active) showManualLog(view, button, paint);
        break;
    case 'prepare': {
        if (view.active) break;
        const generation = host.ui?._navigationToken;
        const current = () => root.classList.contains('active') && !view.active && generation === host.ui?._navigationToken;
        import('./tide-preparation.js').then(({ openWorkoutPreparation }) => openWorkoutPreparation({
            view, trigger: button, current, getRows: () => tide.activeRows(view.model || {}, view.mode, actionKind)
        })).catch((error) => {
            host.errorBus?.report?.('workout.tide.preparation', error);
            if (current()) host.toast?.show?.('训练准备暂时无法打开，请重试。', 'info');
        });
        break;
    }
    case 'progress':
        showWorkoutQueue(root);
        break;
    case 'rx': {
        const week = host.rehabPolicy?.buildPlanPolicyContext?.({
            db: d?.db, targetDate: d?.logicalDateKey?.()
        })?.latestWeek;
        const version = week?.rxVersion || week?.version || week?.prescriptionVersion;
        showLiveInfo(view, button, 'source', {
            title: version ? '最新有效处方 · ' + version : '已保存的康复处方',
            date: week?.weekStart || week?.date,
            note: week?.rawText
        });
        break;
    }
    case 'history':
        import('./tide-context.js').then(({ workoutHistoryRows }) => {
            const records = workoutHistoryRows(d);
            showLiveInfo(view, button, 'history', {
                title: '训练历史', records,
                note: records.length ? '最近的训练记录' : '暂无训练记录。完成一次训练后会显示在这里。',
                options: [{ title: '查看全部记录与趋势', glyph: 'bar_chart', run: () => nav(host, 'records') }]
            });
        }).catch(error => host.errorBus?.report?.('workout.tide.history', error));
        break;
    case 'resume':
        if (view.active) view.onReturn();
        else showRecovery(view, button, paint);
        break;
    case 'min':
        view.minimized = true;
        paint();
        view.bar.querySelector('[data-tray="return"]')?.focus({ preventScroll: true });
        break;
    case 'queue':
        showLiveInfo(view, button, 'queue', {
            items: session?.draftSnapshot?.items?.map(item => ({ ...item, canJump: rt.canJumpToQueueItem?.(item.itemId) })) || (timerAction ? [timerAction] : []),
            current: session ? (session.draftSnapshot?.items || []).findIndex(item => item.itemId === phase?.itemId) : 0,
            note: session?.draftSnapshot?.blocks?.some(block => block?.kind === 'circuit')
                ? '循环训练按规定顺序执行，队列仅供查看。'
                : session ? '可跳到未完成的动作，不会重置训练用时或已完成组。' : '',
            onJump: (itemId, stillCurrent) => rt?.jumpToQueueItem?.({ runId: session?.runId, itemId, stillCurrent })
        });
        break;
    case 'skip':
        workout?.skip?.();
        break;
    case 'complete':
        if (view.state?.status === 'resting') {
            if (session) rt.endRest?.();
            else workout?.skip?.();
        } else if (phase?.completion === 'user') rt.confirmUserPhase?.();
        break;
    case 'feedback': {
        const name = phase?.itemName || timerAction?.name;
        if (!name) break;
        // The review owner expects a human, one-based group. In the legacy
        // rest state the engine has already advanced past the completed group.
        const index = Number(phase?.setIndex ?? engine?.setIndex ?? 0);
        const advancedLegacy = !phase && (engine?.phase === 'setRest' || engine?.phase === 'actionBreak');
        workout?.openSetReview?.(name, Math.max(1, index + (advancedLegacy ? 0 : 1)),
            phase?.totalReps || timerAction?.reps || 1);
        host.document.querySelector('#setReviewModal[aria-hidden="false"] .md-modal-head button')?.focus({ preventScroll: true });
        break;
    }
    case 'detail':
        showLiveInfo(view, button, 'detail', {
            name: phase?.itemName || timerAction?.name,
            note: session?.draftSnapshot?.items?.find(item => item.itemId === phase?.itemId)?.note || timerAction?.note
        });
        break;
    }
}

export const workoutFeature = Object.freeze({
    id: 'workout',
    async mount({ context, scope }) {
        const root = context.document?.getElementById?.('workout');
        if (!root) throw new Error('Workout root missing');
        const host = context.document?.defaultView || globalThis;
        const services = context.legacy?.services;
        const module = await loadTide();
        if (scope.disposed) return;
        const paint = (detail = {}) => { if (!scope.disposed) refresh(root, services, host, detail); };
        const view = module.mountTideWorkout(root, host);
        const disposePlanFeedback = module.mountWorkoutPlanFeedback(view);
        module.mountWorkoutWave(view.ambient.querySelector('canvas'), root, scope);
        view.onReturn = () => {
            view.minimized = false;
            if (root.classList.contains('active')) {
                paint();
                root.querySelector('#playBtn')?.focus?.({ preventScroll: true });
            } else nav(host, 'workout');
        };
        view.onBarStop = trigger => {
            const w = host.workout;
            const cardio = Boolean(host.cardio?.isRunning);
            const runId = cardio ? host.cardio?.runId : host.trainingRuntime?.getSession?.()?.runId || w?._legacyRunId;
            if (!runId) return;
            import('./tide-stop-sheet.js').then(m => m.openWorkoutStop(view, trigger, runId, { tray: true, cardio }))
                .catch(error => host.errorBus?.report?.('workout.tide.tray-stop', error));
        };
        root.classList.add('v7-page-shell', 'v7-page-mounted');
        root.dataset.v7Feature = 'workout';
        root.dataset.v7Mounted = 'true';
        services?.workout?.bindHotkeys?.();
        host.workoutReadiness?.mount?.();
        paint();
        // Keep the original controls in the Workout scroll container, not above it.
        const chrome = root.closest('#appShell')?.querySelector(':scope > .tide-chrome');
        const chromeNext = chrome?.nextSibling;
        const chromeParent = chrome?.parentNode;
        if (chrome) root.prepend(chrome);

        scope.listen(root, 'input', (event) => handleInput(event, view));
        scope.listen(root, 'click', (event) => handleClick(event, view, services?.workout || host.workout, paint), true);
        scope.listen(root, 'keydown', (event) => {
            const tab = event.target?.closest?.('.tw-modes [role="tab"], .tw-lib-tabs [role="tab"]');
            if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || view.active) return;
            const siblings = Array.from(tab.parentElement.querySelectorAll('[role="tab"]:not(:disabled)'));
            const i = siblings.indexOf(tab);
            const next = event.key === 'Home' ? siblings[0] : event.key === 'End' ? siblings.at(-1)
                : siblings[(i + siblings.length + (event.key === 'ArrowRight' ? 1 : -1)) % siblings.length];
            if (!next) return;
            event.preventDefault();
            event.stopPropagation();
            next.focus();
            next.click();
        });
        scope.listen(host.document, 'keydown', (event) => {
            if (!view.active || !root.classList.contains('active')) return;
            const top = host.navStack?.top?.();
            if (top?.type !== 'modal') return;
            const feedback = top.id === 'setReviewModal' &&
                host.document.querySelector('#setReviewModal[aria-hidden="false"]:not(.hidden)');
            const info = top.id === 'tide-workout-info' && host.document.getElementById('tide-workout-info')?.open;
            if (!feedback && !info) return;
            // Let form controls receive their keys, but never let an active
            // review bubble Escape/Space/arrows into the Workout stop hotkeys.
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                if (info) view.closeInfo?.();
                else {
                    host.workout?.closeSetReview?.();
                    root.querySelector('.tw-live [data-tw="feedback"]')?.focus({ preventScroll: true });
                }
            } else if (['Space', 'ArrowRight', 'ArrowLeft'].includes(event.code)) {
                event.stopPropagation();
            }
        });
        scope.listen(host, 'workout:open-adder', (event) => {
            if (!root.classList.contains('active') || view.active || !view.live.hidden ||
                !host.trainingUi?.openActionPicker || host.navStack?.top?.()?.type === 'modal') return;
            const modal = [...root.ownerDocument.querySelectorAll('dialog[open], [aria-modal="true"]')]
                .some((node) => node.getClientRects().length && host.getComputedStyle(node).visibility !== 'hidden');
            if (modal) return;
            const trigger = event.detail?.trigger;
            if (trigger?.id === 'quickRecordFab') trigger.focus({ preventScroll: true });
            const go = type => root.querySelector(`[data-tw="${type}"]`)?.click();
            showLiveInfo(view, trigger, 'options', {
                title: '训练快捷操作',
                note: '这些操作不会自动开始训练。',
                options: [
                    { title: '补录一次训练', caption: '记录已完成的力量训练', run: () => showManualLog(view, trigger, paint) },
                    { title: '新建个人动作', caption: '添加到动作库', run: () => go('new') },
                    { title: '从方案库导入', caption: '检查剂量和重复动作后确认', run: () => {
                        showLibrary(view, trigger, paint, 'routine');
                    } },
                    { title: '训练准备与体感', caption: '查看已记录的准备信息', run: () => go('prepare') },
                    { title: '语音与播报设置', caption: '管理当前设备上的语音', run: () => host.workoutVoice?.openSettings?.() }
                ]
            });
            event.preventDefault();
        });
        scope.listen(host, 'workout:state', (event) => {
            const detail = event?.detail || {};
            if (!FINISHED_STATUS_PATTERN.test(detail.status || '')) return paint(detail);
            const w = host.workout;
            const localFreeFinish = detail.phase === 'completed' && !detail.planSettlement && !view.minimized &&
                (view.active || detail.runId) && view.state?.mode === 'strength' && !w?.planContext && !host.data?.activeRun;
            const runId = localFreeFinish && (detail.runId || host.trainingRuntime?.getSession?.()?.runId || w?._legacyRunId);
            root.dataset.v7WorkoutState = 'finished';
            host.queueMicrotask?.(() => {
                if (scope.disposed || w?.isPlaying || host.cardio?.isRunning) return;
                paint(detail);
                if (runId && root.classList.contains('active')) import('./tide-settlement.js')
                    .then(m => m.showWorkoutSettlement(view, runId, () => !scope.disposed))
                    .catch(error => host.errorBus?.report?.('workout.tide.settlement', error));
            });
        });
        scope.listen(host, 'training:draft-changed', () => {
            if (!host.workout?._isFinishing) paint();
        });
        return () => {
            if (chrome && chromeParent && chrome.parentNode === root) {
                chromeParent.insertBefore(chrome, chromeNext?.parentNode === chromeParent ? chromeNext : null);
            }
            disposePlanFeedback();
            view.dismissInfo?.();
            view.dialWanted = false;
            view.dialStop?.();
            view.syncBar(true);
            host.workoutReadiness?.unmount?.();
            services?.workout?.unbindHotkeys?.();
            root.classList.remove('v7-page-mounted');
            root.dataset.v7Mounted = 'false';
            delete root.dataset.v7WorkoutSource;
        };
    },
    update({ context }) {
        const root = context.document?.getElementById?.('workout');
        if (!root) return;
        refresh(root, context.legacy?.services, context.document?.defaultView || globalThis);
    }
});
