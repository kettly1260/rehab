const REST_PHASE_PATTERN = /rest|hold|recover|cooldown|pause|休息|恢复|放松/i;
const FINISHED_STATUS_PATTERN = /finish|finished|complete|completed|stop|stopped/i;
const ERROR_STATUS_PATTERN = /error|failed|failure/i;
const RECOVERY_ACTION_PATTERN = /recover|rehab|mobility|康复|活动度|激活/i;
const STRETCH_ACTION_PATTERN = /stretch|cooldown|release|拉伸|放松|伸展/i;

export function actionKind(action = {}) {
    const text = `${action.nature || ''} ${action.category || ''} ${action.type || ''} ${action.phase || ''} ${action.name || ''}`;
    if (STRETCH_ACTION_PATTERN.test(text) || action.phase === 'cooldown') return 'stretch';
    if (RECOVERY_ACTION_PATTERN.test(text)) return 'recovery';
    return 'strength';
}
if (typeof globalThis !== 'undefined') {
    globalThis.actionKind = actionKind;
}

function ensureWorkoutEditorSheet() {
    return null;
}

function restoreWorkoutEditorNodes(root) {
    root?.querySelector?.(':scope > .v7-workout-editor-backdrop')?.remove();
    root?.querySelector?.(':scope > .v7-workout-editor-sheet')?.remove();
}

async function openWorkoutEditor(root, host) {
    if (typeof host?.loadAppScript === 'function' && !host.trainingUi) {
        try { await host.loadAppScript('training-ui'); } catch {}
    }
    if (host?.trainingUi?.openActionPicker) {
        const source = root?.dataset?.v7WorkoutSource === 'plan'
            ? { kind: 'daily-plan', planId: host?.data?.selectedPlanId || '' }
            : { kind: 'free' };
        host.trainingUi.setContext?.(source);
        host.trainingUi.openActionPicker({ context: source });
        return;
    }
    root.dataset.v7WorkoutEditor = 'open';
}

function closeWorkoutEditor(root, host, { direct = false } = {}) {
    if (host?.trainingUi?.closeShell) {
        host.trainingUi.closeShell();
    }
    if (direct) {
        root.dataset.v7WorkoutEditor = 'closed';
        delete root.dataset.v7WorkoutRoutineSave;
        host?.navStack?.popType?.('modal', 'workout-editor');
        return;
    }
    const top = host?.navStack?.top?.();
    if (top?.type === 'modal' && top?.id === 'workout-editor' && typeof host.navStack?.requestClose === 'function') {
        host.navStack.requestClose('modal', 'workout-editor');
    } else {
        root.dataset.v7WorkoutEditor = 'closed';
        delete root.dataset.v7WorkoutRoutineSave;
    }
}

function fallbackIdleView(mode, status) {
    return {
        source: mode === 'cardio' ? 'cardio' : mode === 'strengthLog' ? 'strengthLog' : 'free',
        signature: `${mode}:${status}`,
        html: '',
        subtitleText: '准备好后开始今天的训练',
        primary: { planId: '', taskId: '', drawerPlanId: '', emptyFree: mode === 'strength' && status === 'idle', label: mode === 'cardio' ? '开始训练' : '添加训练动作' }
    };
}

function renderWorkoutIdleShell(root, host, viewState, services) {
    const documentRef = root.ownerDocument;
    let shell = root.querySelector('.v7-workout-idle-shell');
    if (!shell) {
        shell = documentRef.createElement('div');
        shell.className = 'v7-workout-idle-shell';
        root.querySelector('.timer-panel')?.before(shell);
    }

    const workoutApi = services?.workout || host?.workout;
    const plan = host?.cardio?.currentPlan?.() || {};
    const cardioTarget = Number(plan.targetMinutes || plan.minutes || documentRef.getElementById('cardioTarget')?.value || 0);
    const cardioLabel = documentRef.getElementById('cardioType')?.selectedOptions?.[0]?.textContent?.trim() || '有氧训练';
    const view = typeof workoutApi?.buildIdleView === 'function'
        ? workoutApi.buildIdleView(host, {
            mode: viewState.mode,
            status: viewState.status,
            filter: root.dataset.v7WorkoutFilter,
            preferredSource: root.dataset.v7WorkoutSource,
            cardioTarget,
            cardioLabel,
            actionKind
        })
        : fallbackIdleView(viewState.mode, viewState.status);

    root.dataset.v7WorkoutSource = view.source;
    if (view.html && shell.dataset.v7Signature !== view.signature) {
        shell.dataset.v7Signature = view.signature;
        shell.innerHTML = view.html;
    }

    const title = root.querySelector('.workout-only-bar .app-title');
    if (title && title.textContent !== '训练') title.textContent = '训练';
    let subtitle = root.querySelector('.workout-page-subtitle');
    if (!subtitle) {
        subtitle = documentRef.createElement('span');
        subtitle.className = 'workout-page-subtitle';
        title?.after(subtitle);
    }
    if (subtitle.textContent !== view.subtitleText) subtitle.textContent = view.subtitleText;
    return view.primary;
}

function renderWorkoutRunningContext(root, host, viewState, detail = {}, services) {
    const documentRef = root.ownerDocument;
    let panel = root.querySelector('.v7-workout-running-context');
    if (!panel) {
        panel = documentRef.createElement('section');
        panel.className = 'v7-workout-running-context';
        root.querySelector('.timer-panel')?.after(panel);
    }
    const workoutApi = services?.workout || host?.workout;
    if (typeof workoutApi?.buildRunningContextView !== 'function') return;
    const view = workoutApi.buildRunningContextView(host, {
        status: viewState.status,
        phase: viewState.phase || host?.workoutEngine?.state?.phase || '',
        action: detail.action || host?.workoutEngine?.state?.activeAction || null,
        fallbackName: root.querySelector('#subText')?.textContent?.trim() || '当前训练'
    });
    if (panel.dataset.v7Signature === view.signature) return;
    panel.dataset.v7Signature = view.signature;
    panel.innerHTML = view.html;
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
    const nature = String(action?.nature || action?.category || action?.type || '').toLowerCase();
    const mode = workout?.mode === 'cardio' || cardio?.isRunning
        ? 'cardio'
        : workout?.mode === 'strengthLog'
            ? 'strengthLog'
            : 'strength';
    let focus = mode;
    if (/recover|rehab|mobility|康复|活动度/.test(nature)) focus = 'recovery';
    if (/stretch|cooldown|拉伸|放松/.test(nature)) focus = 'stretch';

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

function syncPrimaryControl(root, primaryState) {
    const primary = root.querySelector('#playBtn');
    root.querySelectorAll('.v7-workout-primary-cta').forEach((element) => {
        if (element === primary) return;
        element.classList.remove('v7-workout-primary-cta', 'v7-liquid-control');
        element.removeAttribute('data-v7-liquid');
    });
    if (!primary) return;
    primary.classList.add('v7-workout-primary-cta', 'v7-liquid-control');
    primary.setAttribute('data-v7-liquid', 'primary');
    delete primary.dataset.v7EmptyPlan;
    delete primary.dataset.v7PlanId;
    delete primary.dataset.v7PlanTaskId;
    delete primary.dataset.v7PlanDrawer;

    if (primaryState.planId && primaryState.taskId) {
        primary.dataset.v7PlanId = primaryState.planId;
        primary.dataset.v7PlanTaskId = primaryState.taskId;
    } else if (primaryState.drawerPlanId) {
        primary.dataset.v7PlanDrawer = primaryState.drawerPlanId;
    } else if (primaryState.emptyFree) {
        primary.dataset.v7EmptyPlan = 'true';
    }

    const label = primary.querySelector('.fab-label');
    const text = primaryState.label;
    if (label && label.textContent !== text) label.textContent = text;
    if (primary.getAttribute('aria-label') !== text) primary.setAttribute('aria-label', text);
}

function enhanceWorkout(root, services, host, detail = {}) {
    const workout = services?.workout || host?.workout || {};
    const cardio = services?.cardio || host?.cardio || {};
    const viewState = resolveWorkoutViewState({ workout, cardio, detail, journal: readJournal(host) });
    root.classList.add('v7-feature-workout');
    root.dataset.v7WorkoutState = viewState.status;
    root.dataset.v7WorkoutMode = viewState.mode;
    root.dataset.v7WorkoutFocus = viewState.focus;
    if (viewState.phase) root.dataset.v7WorkoutPhase = viewState.phase;
    else delete root.dataset.v7WorkoutPhase;
    ensureWorkoutEditorSheet();
    const primaryState = renderWorkoutIdleShell(root, host, viewState, services);
    renderWorkoutRunningContext(root, host, viewState, detail, services);
    if (viewState.status === 'idle' && viewState.mode === 'strength') {
        host?.trainingUi?.renderWorkbench?.();
    }

    root.querySelectorAll([
        '.timer-panel',
        '.input-card',
        '.cardio-card',
        '.strength-log-card',
        '.routine-tool',
        '.workout-plan-card',
        '.list-item',
        '.empty-state'
    ].join(',')).forEach((element) => element.classList.add('v7-workout-surface'));
    root.querySelectorAll('.mode-tabs').forEach((element) => element.classList.add('v7-workout-segmented'));
    root.querySelectorAll('.mode-tab').forEach((element) => element.classList.add('v7-workout-segment'));
    root.querySelectorAll('.fab-play-aura').forEach((element) => element.setAttribute('aria-hidden', 'true'));
    syncPrimaryControl(root, primaryState);
    return viewState;
}

function clearEnhancements(root) {
    root.classList.remove('v7-page-mounted', 'v7-feature-workout');
    delete root.dataset.v7WorkoutState;
    delete root.dataset.v7WorkoutMode;
    delete root.dataset.v7WorkoutFocus;
    delete root.dataset.v7WorkoutPhase;
    delete root.dataset.v7WorkoutFilter;
    delete root.dataset.v7WorkoutSource;
    delete root.dataset.v7WorkoutEditor;
    delete root.dataset.v7WorkoutRoutineSave;
    restoreWorkoutEditorNodes(root);
    root.querySelector('.v7-workout-idle-shell')?.remove();
    root.querySelector('.v7-workout-running-context')?.remove();
    root.querySelector('.workout-page-subtitle')?.remove();
    root.querySelectorAll('.v7-workout-surface').forEach((element) => element.classList.remove('v7-workout-surface'));
    root.querySelectorAll('.v7-workout-segmented').forEach((element) => element.classList.remove('v7-workout-segmented'));
    root.querySelectorAll('.v7-workout-segment').forEach((element) => element.classList.remove('v7-workout-segment'));
    root.querySelectorAll('.v7-workout-primary-cta').forEach((element) => {
        element.classList.remove('v7-workout-primary-cta', 'v7-liquid-control');
        element.removeAttribute('data-v7-liquid');
        element.removeAttribute('data-v7-empty-plan');
        element.removeAttribute('data-v7-plan-id');
        element.removeAttribute('data-v7-plan-task-id');
        element.removeAttribute('data-v7-plan-drawer');
    });
}

export const workoutFeature = Object.freeze({
    id: 'workout',
    mount({ context, scope }) {
        const root = context.document?.getElementById?.('workout');
        if (!root) throw new Error('V7 Workout root missing');
        const host = context.document?.defaultView || globalThis;
        const services = context.legacy?.services;
        root.classList.add('v7-page-shell', 'v7-page-mounted');
        root.dataset.v7Feature = 'workout';
        root.dataset.v7Mounted = 'true';

        services?.workout?.bindHotkeys?.();
        host.workoutReadiness?.mount?.();
        enhanceWorkout(root, services, host);

        scope.listen(root, 'click', (event) => {
            const playBtn = event.target?.closest?.('#playBtn');
            if (!playBtn) return;
            const { v7PlanId, v7PlanTaskId, v7PlanDrawer, v7EmptyPlan } = playBtn.dataset || {};
            if (v7PlanId && v7PlanTaskId) {
                event.preventDefault();
                event.stopImmediatePropagation();
                host?.data?.handlePlanTaskTap?.(v7PlanId, v7PlanTaskId);
                return;
            }
            if (v7PlanDrawer) {
                event.preventDefault();
                event.stopImmediatePropagation();
                host?.data?.openPlanTaskDrawer?.(v7PlanDrawer);
                return;
            }
            if (v7EmptyPlan === 'true') {
                event.preventDefault();
                event.stopImmediatePropagation();
                openWorkoutEditor(root, host);
                root.querySelector('#name')?.focus?.();
            }
        }, true);

        scope.listen(root, 'click', (event) => {
            const drawerTrigger = event.target?.closest?.('[data-v7-workout-plan-drawer]');
            if (drawerTrigger && root.contains(drawerTrigger)) {
                host?.data?.openPlanTaskDrawer?.(drawerTrigger.dataset.v7WorkoutPlanDrawer);
                return;
            }
            const selectPlanBtn = event.target?.closest?.('[data-v7-workout-select-plan]');
            if (selectPlanBtn && root.contains(selectPlanBtn)) {
                root.dataset.v7WorkoutSource = 'plan';
                if (host?.data) host.data._activeWorkoutIntentFilter = null;
                host?.data?.selectTodayPlan?.(selectPlanBtn.dataset.v7WorkoutSelectPlan);
                enhanceWorkout(root, services, host);
                return;
            }
            const sourceBtn = event.target?.closest?.('button[data-v7-workout-source]');
            if (sourceBtn && root.contains(sourceBtn)) {
                const nextSource = sourceBtn.dataset.v7WorkoutSource;
                if (nextSource === 'free' || nextSource === 'plan') {
                    root.dataset.v7WorkoutSource = nextSource;
                    if (nextSource === 'plan' && host?.data) host.data._activeWorkoutIntentFilter = null;
                    enhanceWorkout(root, services, host);
                }
                return;
            }
            const closeTrigger = event.target?.closest?.('[data-v7-workout-editor-close]');
            if (closeTrigger && root.contains(closeTrigger)) {
                closeWorkoutEditor(root, host);
                return;
            }
            const saveToggle = event.target?.closest?.('[data-v7-workout-save-routine-toggle]');
            if (saveToggle && root.contains(saveToggle)) {
                root.dataset.v7WorkoutRoutineSave = root.dataset.v7WorkoutRoutineSave === 'open' ? 'closed' : 'open';
                return;
            }
            const importBtn = event.target?.closest?.('[data-v7-workout-import]');
            if (importBtn && root.contains(importBtn)) {
                const target = importBtn.dataset.v7WorkoutImport;
                closeWorkoutEditor(root, host, { direct: true });
                if (target === 'routines') host?.data?.openRoutineLibraryFromWorkout?.();
                else if (target === 'actions') host?.data?.openActionLibraryFromWorkout?.();
                return;
            }
            const editorToggle = event.target?.closest?.('[data-v7-workout-editor-toggle]');
            if (editorToggle && root.contains(editorToggle)) {
                if (root.dataset.v7WorkoutEditor === 'open') closeWorkoutEditor(root, host);
                else openWorkoutEditor(root, host);
                return;
            }
            const filterButton = event.target?.closest?.('[data-v7-workout-filter]');
            if (filterButton && root.contains(filterButton)) {
                const nextFilter = filterButton.dataset.v7WorkoutFilter;
                if (['all', 'recovery', 'stretch'].includes(nextFilter)) {
                    root.dataset.v7WorkoutFilter = nextFilter;
                    if (host?.data) {
                        host.data._activeWorkoutIntentFilter = (nextFilter === 'recovery' || nextFilter === 'stretch') ? nextFilter : null;
                    }
                    enhanceWorkout(root, services, host);
                }
                return;
            }
            const button = event.target?.closest?.('button[data-v7-workout-mode]');
            if (!button || button === root || !root.contains(button)) return;
            const mode = button.dataset.v7WorkoutMode;
            if (!['strength', 'cardio', 'strengthLog'].includes(mode)) return;
            (services?.workout || host?.workout)?.setMode?.(mode);
            enhanceWorkout(root, services, host);
        });

        scope.listen(host, 'workout:state', (event) => {
            const detail = event?.detail || {};
            if (!FINISHED_STATUS_PATTERN.test(detail.status || '')) return enhanceWorkout(root, services, host, detail);
            // The stop signal precedes settlement and journal cleanup in the same turn.
            queueMicrotask(() => {
                if (!scope.disposed && root.classList.contains('active') && !host.workout?.isPlaying && !host.workout?._isStarting
                    && !host.cardio?.isRunning && !host.cardio?._isStarting) enhanceWorkout(root, services, host);
            });
        });
        scope.add(context.events?.on?.('workout:cardio-started', () => {
            if (root.classList.contains('active')) enhanceWorkout(root, services, host);
        }));
        scope.listen(host, 'training:draft-changed', () => {
            if (host?.workout?._isFinishing) return;
            enhanceWorkout(root, services, host);
        });
        scope.listen(root, 'click', () => host.queueMicrotask?.(() => {
            if (!scope.disposed) enhanceWorkout(root, services, host);
        }));

        return () => {
            host.workoutReadiness?.unmount?.();
            services?.workout?.unbindHotkeys?.();
            clearEnhancements(root);
            root.dataset.v7Mounted = 'false';
        };
    },
    update({ context }) {
        const root = context.document?.getElementById?.('workout');
        if (!root) return;
        const host = context.document?.defaultView || globalThis;
        enhanceWorkout(root, context.legacy?.services, host);
    }
});
