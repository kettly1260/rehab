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
function showInfo(host, title, text) {
    host.data?._openModal?.({
        title,
        bodyHtml: `<p>${(host.renderSafe?.escapeHtml || ((value) => String(value).replace(/</g, '&lt;')))(text)}</p>`,
        actionsHtml: '<button type="button" class="md-btn md-btn-tonal" data-modal-close>关闭</button>'
    });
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
    delete button.dataset.v7PlanDrawer;
    delete button.dataset.v7EmptyPlan;
    delete button.dataset.twResume;
    button.disabled = false;
    let title = state.status === 'paused' ? '继续训练' : '暂停训练';
    if (!view.active) {
        title = info?.cardio ? '开始有氧' : '开始训练';
        if (state.status === 'resume') {
            title = '继续上次训练';
            button.dataset.twResume = 'true';
        } else if (info?.plan) {
            if (info.next) {
                if (view.mode !== 'all') title = '开始当前项';
                button.dataset.v7PlanId = info.plan.id;
                button.dataset.v7PlanTaskId = info.next.id;
            } else {
                title = '查看计划';
                button.dataset.v7PlanDrawer = info.plan.id;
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

function refresh(root, services, host, detail = {}) {
    const view = tide?.tideView(root);
    if (!view) return;
    const workout = services?.workout || host.workout || {};
    const cardio = services?.cardio || host.cardio || {};
    const journal = workout.isPlaying || cardio.isRunning ? null : readJournal(host);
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
    if (visible) {
        configureStart(view, state, null);
        return;
    }
    const model = workout.resolveIdleModel?.(host, {
        mode: state.mode, preferredSource: root.dataset.v7WorkoutSource, filter: view.mode, actionKind
    }) || { source: 'free' };
    root.dataset.v7WorkoutSource = model.source;
    view.model = model;
    configureStart(view, state, tide.renderHub(view, state, model, actionKind));
}

function handleInput(event, view) {
    if (event.target?.matches?.('.tw-search input')) {
        view.libraryLimit = 4;
        tide.renderLibrary(view, actionKind);
    }
}

function handleClick(event, view, workout, paint) {
    const { host, root } = view;
    const button = event.target?.closest?.('button');
    if (!button || !root.contains(button)) return;
    const d = host.data;
    const rt = host.trainingRuntime;
    const { tw, twMode, twPlan, twTask, twChoice, twRoutine, twLibrary, twResume, v7PlanId, v7PlanTaskId, v7PlanDrawer, v7EmptyPlan } = button.dataset;
    if (button === root.querySelector('#playBtn')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (twResume) host.workoutState?.restoreIfNeeded?.();
        else if (v7PlanId && v7PlanTaskId) d?.handlePlanTaskTap?.(v7PlanId, v7PlanTaskId);
        else if (v7PlanDrawer) d?.openPlanTaskDrawer?.(v7PlanDrawer);
        else if (v7EmptyPlan) openPicker(host);
        else if (!button.disabled) {
            const invalid = !view.active && view.state.mode === 'cardio' && root.querySelector('#twCardio input:invalid');
            if (invalid) return invalid.reportValidity();
            Promise.resolve(workout?.toggle?.()).then(() => paint()).catch((error) => host.errorBus?.report?.('workout.tide.play', error));
        }
        return;
    }
    if (button === view.old.stop && view.state?.mode === 'cardio' && typeof workout?.stop === 'function') {
        event.preventDefault();
        event.stopImmediatePropagation();
        Promise.resolve(workout.stop()).then(() => paint()).catch((error) => host.errorBus?.report?.('workout.tide.stop', error));
        return;
    }

    if (twMode) {
        if (view.active) return;
        view.mode = twMode;
        setIntent(view);
        workout?.setMode?.(twMode === 'cardio' ? 'cardio' : 'strength');
        return paint();
    }
    if (twPlan != null || tw === 'free') {
        if (view.active) return;
        root.querySelector('.tw-planpick').open = false;
        workout?.setMode?.('strength');
        root.dataset.v7WorkoutSource = tw === 'free' ? 'free' : 'plan';
        const plan = view.plans[Number(twPlan)];
        if (plan) d?.selectTodayPlan?.(plan.id);
        return paint();
    }
    if (twTask) {
        if (!view.active && view.model?.selectedPlan) d?.handlePlanTaskTap?.(view.model.selectedPlan.id, twTask);
        return;
    }
    if (tw === 'more') {
        view.libraryLimit = view.hasMore ? (view.libraryLimit || 4) + 24 : 4;
        tide.renderLibrary(view, actionKind);
        if (view.libraryLimit === 4) root.querySelector('.tw-library').scrollIntoView({ block: 'start' });
        return;
    }
    if (twLibrary || button.dataset.twGear != null) view.libraryLimit = 4;
    if (button.dataset.twGear != null) {
        view.gear = button.dataset.twGear;
        return tide.renderLibrary(view, actionKind);
    }
    if (twLibrary) {
        view.library = twLibrary;
        root.querySelectorAll('[data-tw-library]').forEach((node) =>
            node.setAttribute('aria-pressed', String(node === button)));
        return tide.renderLibrary(view, actionKind);
    }
    if (twRoutine != null) {
        const routine = view.routines?.[Number(twRoutine)];
        if (!view.active && routine) host.trainingUi?.importRoutineById?.(routine.id);
        return;
    }
    if (twChoice != null) {
        const choice = view.choices[Number(twChoice)];
        if (!view.active && choice) host.trainingUi?.openImportPreview?.({
            title: '导入至自由训练', choices: [choice], context: freeContext, onCommitted: () => {
                root.dataset.v7WorkoutSource = 'free';
                paint();
            }
        });
        return;
    }
    const session = rt?.getSession?.();
    const phase = session?.phases?.[session.cursor];
    const engine = host.workoutEngine?.state;
    const timerAction = engine?.activeAction;
    switch (tw) {
    case 'add':
        if (!view.active) openPicker(host);
        break;
    case 'new':
        if (!view.active) host.trainingUi?.openLibraryExerciseEditor?.({
            onSaved: () => { view.catalogStamp = null; tide.renderLibrary(view, actionKind); }
        });
        break;
    case 'log':
        if (!view.active) {
            workout?.setMode?.('strengthLog');
            paint();
            root.querySelector('#strengthLogCard')?.scrollIntoView({ block: 'nearest' });
        }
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
        if (view.model?.source === 'plan' && view.model.selectedPlan) d?.openPlanTaskDrawer?.(view.model.selectedPlan.id);
        else root.querySelector('.tw-queue')?.scrollIntoView({ block: 'start' });
        break;
    case 'rx':
        nav(host, 'profile');
        break;
    case 'history':
        nav(host, 'records');
        break;
    case 'resume':
        if (view.active) view.onReturn();
        else host.workoutState?.restoreIfNeeded?.();
        break;
    case 'min':
        view.minimized = true;
        paint();
        view.bar.focus({ preventScroll: true });
        break;
    case 'queue':
        showInfo(host, '训练队列', session?.draftSnapshot?.items?.map((item) => item.name).join('、') || timerAction?.name || '当前训练');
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
        showInfo(host, '动作要点', session?.draftSnapshot?.items?.find((item) => item.itemId === phase?.itemId)?.note
            || timerAction?.note || '暂无动作备注。仍以最新有效处方为准。');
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
        module.mountWorkoutWave(view.ambient.querySelector('canvas'), root, scope);
        view.onReturn = () => {
            view.minimized = false;
            if (root.classList.contains('active')) {
                paint();
                root.querySelector('#playBtn')?.focus?.({ preventScroll: true });
            } else nav(host, 'workout');
        };
        root.classList.add('v7-page-shell', 'v7-page-mounted');
        root.dataset.v7Feature = 'workout';
        root.dataset.v7Mounted = 'true';
        services?.workout?.bindHotkeys?.();
        host.workoutReadiness?.mount?.();
        paint();

        scope.listen(root, 'input', (event) => handleInput(event, view));
        scope.listen(root, 'click', (event) => handleClick(event, view, services?.workout || host.workout, paint), true);
        scope.listen(host.document, 'keydown', (event) => {
            if (!view.active || !root.classList.contains('active')) return;
            const top = host.navStack?.top?.();
            if (top?.type !== 'modal' || top.id !== 'setReviewModal' ||
                !host.document.querySelector('#setReviewModal[aria-hidden="false"]:not(.hidden)')) return;
            // Let form controls receive their keys, but never let an active
            // review bubble Escape/Space/arrows into the Workout stop hotkeys.
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                host.workout?.closeSetReview?.();
                root.querySelector('.tw-live [data-tw="feedback"]')?.focus({ preventScroll: true });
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
            openPicker(host);
            event.preventDefault();
        });
        scope.listen(host, 'workout:state', (event) => {
            const detail = event?.detail || {};
            if (!FINISHED_STATUS_PATTERN.test(detail.status || '')) return paint(detail);
            root.dataset.v7WorkoutState = 'finished';
            host.queueMicrotask?.(() => {
                if (!scope.disposed && !host.workout?.isPlaying && !host.cardio?.isRunning) paint(detail);
            });
        });
        scope.listen(host, 'training:draft-changed', () => {
            if (!host.workout?._isFinishing) paint();
        });
        return () => {
            view.dialWanted = false;
            view.dialStop?.();
            view.bar.hidden = !view.active;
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
