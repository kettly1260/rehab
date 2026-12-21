// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadScriptInSandbox(relPath, sandbox) {
    const code = readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');
    vm.runInNewContext(code, sandbox);
}

function makeElement(initial = {}) {
    return {
        innerText: '',
        textContent: '',
        innerHTML: '',
        className: '',
        style: {},
        dataset: { ...(initial.dataset || {}) },
        attributes: {},
        classList: {
            add() {},
            remove() {},
            toggle() {}
        },
        setAttribute(k, v) { this.attributes[k] = String(v); },
        getAttribute(k) { return this.attributes[k] ?? null; },
        appendChild() {},
        remove() {},
        querySelector() { return makeElement(); },
        querySelectorAll() { return []; }
    };
}

function createWorkoutCoreSandbox({ todayPlans = [], actions = [], selectedPlanId = '' } = {}) {
    const calls = [];
    const elements = new Map();
    const workoutEl = makeElement({ dataset: { v7WorkoutSource: '' } });
    const playBtn = makeElement({ dataset: {} });
    elements.set('workout', workoutEl);
    elements.set('playBtn', playBtn);
    elements.set('statusText', makeElement());
    elements.set('mainTime', makeElement());
    elements.set('subText', makeElement());
    elements.set('sessionTime', makeElement());
    elements.set('curSet', makeElement());
    elements.set('totalSet', makeElement());
    elements.set('curRep', makeElement());
    elements.set('totalRep', makeElement());
    elements.set('playIcon', makeElement());
    elements.set('stopBtn', makeElement());

    const data = {
        db: { actions, dailyPlans: todayPlans, actualSetsBuffer: [], history: [] },
        selectedPlanId,
        activeRun: null,
        logicalDateKey() { return '2026-12-05'; },
        activeRecords(list) { return (Array.isArray(list) ? list : []).filter((item) => item && !item.deleted); },
        _planActions() { return this.activeRecords(this.db.actions).filter((a) => !a.libOnly); },
        getTodayDailyPlans() {
            return this.activeRecords(this.db.dailyPlans).filter((p) => p.date === this.logicalDateKey());
        },
        getTodayDailyPlan() {
            const plans = this.getTodayDailyPlans();
            return plans.find((p) => p.id === this.selectedPlanId) || plans[0] || null;
        },
        planTypeMeta(type, title) {
            return { label: title || (type === 'bulk' ? '增肌日程' : '康复计划') };
        },
        completionRate(plan) {
            const items = (plan?.items || []).filter((i) => !i.deleted && i.category !== 'cooldown');
            return {
                done: items.filter((i) => i.status === 'done').length,
                total: items.length,
                rate: items.length ? items.filter((i) => i.status === 'done').length / items.length : 0
            };
        },
        handlePlanTaskTap(planId, taskId) {
            calls.push(['handlePlanTaskTap', planId, taskId]);
        },
        openPlanTaskDrawer(planId) {
            calls.push(['openPlanTaskDrawer', planId]);
        },
        save() { calls.push(['save']); }
    };

    const sandbox = {
        console,
        workout: {
            mode: 'strength',
            isPlaying: false,
            isPaused: false,
            totalSec: 0,
            planContext: null,
            _workoutActionsSnapshot: null,
            speak: async () => {},
            acquireWakeLock: async () => {},
            setupMediaSession() {},
            keepAudioAlive() {},
            initBackGuard() {},
            updatePipButton() {},
            renderPip() {}
        },
        cardio: { toggle() { calls.push(['cardio.toggle']); } },
        workoutEngine: {
            createInitialState() { return { phase: 'intro', actionIndex: 0, setIndex: 0, repIndex: 0 }; },
            start(token) { calls.push(['engine.start', token, sandbox.workout._workoutActionsSnapshot]); }
        },
        workoutReadiness: { notifyBeforeStart() {} },
        workoutVoice: { unlockAudio() {} },
        workoutState: { markActive() {} },
        data,
        document: {
            body: { classList: { toggle() {} } },
            getElementById(id) {
                if (!elements.has(id)) elements.set(id, makeElement());
                return elements.get(id);
            },
            querySelector() { return makeElement(); },
            querySelectorAll(sel) {
                if (sel === '.stat-label') return [makeElement(), makeElement(), makeElement()];
                return [];
            },
            createElement() { return makeElement(); }
        },
        CustomEvent: function CustomEvent(type, init) { return { type, detail: init?.detail }; },
        setInterval: () => 1,
        clearInterval() {},
        setTimeout: (fn) => { fn(); return 1; }
    };
    sandbox.window = {
        data,
        workout: sandbox.workout,
        workoutEngine: sandbox.workoutEngine,
        workoutReadiness: sandbox.workoutReadiness,
        workoutVoice: sandbox.workoutVoice,
        workoutState: sandbox.workoutState,
        dispatchEvent() {},
        errorBus: { event() {} },
        haptics: { light() {} }
    };
    loadScriptInSandbox('workout-core.js', sandbox);
    return { sandbox, data, calls, workoutEl, playBtn };
}

test('resolveIdleModel selects Today Plan over stale free queue and ignores transient plan-run items', () => {
    const plan = {
        id: 'plan-today-1',
        date: '2026-12-05',
        type: 'rehab',
        title: '康复计划',
        items: [
            { id: 'task-1', name: '臀桥练习', category: 'main', status: 'todo', spec: { sets: 2, reps: 7, work: 0, repRest: 0, actionRest: 45, isAlt: false, mode: 'reps' } }
        ]
    };
    const actions = [
        { id: 'free-1', name: '杠铃深蹲', sets: 4, reps: 12, work: 5, libOnly: false, deleted: false },
        { id: 'plan-run-stale', name: '计划·残留动作', plan: true, sets: 1, reps: 1, libOnly: false, deleted: false }
    ];
    const { sandbox } = createWorkoutCoreSandbox({ todayPlans: [plan], actions });

    const model = sandbox.workout.resolveIdleModel(sandbox.window, { mode: 'strength' });
    assert.equal(model.source, 'plan');
    assert.equal(model.selectedPlan.id, 'plan-today-1');
    assert.equal(model.nextTask.id, 'task-1');
    assert.equal(sandbox.workout.formatPlanTaskSpec(model.nextTask), '主训练 · 2 组 × 7 次');
    assert.equal(model.freeActions.length, 1);
    assert.equal(model.freeActions[0].id, 'free-1');
    assert.equal(sandbox.workout.nextStrengthActionLabel(), '臀桥练习');

    const freeModel = sandbox.workout.resolveIdleModel(sandbox.window, { mode: 'strength', preferredSource: 'free' });
    assert.equal(freeModel.source, 'free');
    assert.equal(freeModel.freeActions[0].name, '杠铃深蹲');
});

test('Workout category estimate uses only matching plan actions without removing other tasks', () => {
    const plan = {
        id: 'mixed-plan', date: '2026-12-05',
        items: [
            { id: 'strength-task', nature: 'strength', spec: { sets: 2, reps: 1, work: 30 } },
            { id: 'recovery-task', nature: 'recovery', spec: { sets: 2, reps: 1, work: 60 } }
        ]
    };
    const { sandbox } = createWorkoutCoreSandbox({ todayPlans: [plan] });
    for (const [filter, minutes] of [['all', 3], ['strength', 1], ['recovery', 2], ['stretch', 0]]) {
        const model = sandbox.workout.resolveIdleModel(sandbox.window, {
            mode: 'strength', filter, actionKind: item => item.nature
        });
        assert.equal(model.planItems.length, 2);
        assert.equal(model.planMetrics.minutes, minutes);
    }
});

test('formatPlanTaskSpec renders seconds for timed hold tasks instead of 1 rep', () => {
    const { sandbox } = createWorkoutCoreSandbox();
    const holdText = sandbox.workout.formatPlanTaskSpec({
        name: '平板支撑',
        category: 'main',
        spec: { sets: 3, reps: 1, work: 30, mode: 'hold', isAlt: false }
    });
    const altHoldText = sandbox.workout.formatPlanTaskSpec({
        name: '单腿站立',
        category: 'cooldown',
        spec: { sets: 2, reps: 1, work: 25, mode: 'alt-hold', isAlt: true }
    });
    const missingText = sandbox.workout.formatPlanTaskSpec({
        name: '直腿抬高',
        category: 'main',
        invalidSpec: true,
        spec: null
    });
    assert.equal(holdText, '主训练 · 3 组 × 30 秒');
    assert.equal(altHoldText, '拉伸 · 2 组 × 25 秒 · 双侧');
    assert.equal(missingText, '主训练 · 1 组 · 待补充剂量');
});

test('workout.toggle routes Today Plan CTA to handlePlanTaskTap or openPlanTaskDrawer without running free queue', async () => {
    const plan = {
        id: 'plan-1',
        date: '2026-12-05',
        type: 'rehab',
        title: '康复计划',
        items: [{ id: 'task-7', name: '靠墙静蹲', category: 'main', status: 'todo', spec: { sets: 2, reps: 7, work: 0 } }]
    };
    const freeActions = [
        { id: 'free-old', name: '旧自由动作', sets: 3, reps: 10, work: 5, libOnly: false, deleted: false },
        { id: 'plan-run-old', name: '计划·旧残留', plan: true, sets: 1, reps: 5, libOnly: false, deleted: false }
    ];
    const { sandbox, calls, workoutEl, playBtn } = createWorkoutCoreSandbox({ todayPlans: [plan], actions: freeActions });

    workoutEl.dataset.v7WorkoutSource = 'plan';
    playBtn.dataset.v7PlanId = 'plan-1';
    playBtn.dataset.v7PlanTaskId = 'task-7';
    await sandbox.workout.toggle();
    assert.deepEqual(calls, [['handlePlanTaskTap', 'plan-1', 'task-7']]);
    assert.equal(sandbox.workout.isPlaying, false);

    calls.length = 0;
    delete playBtn.dataset.v7PlanId;
    delete playBtn.dataset.v7PlanTaskId;
    playBtn.dataset.v7PlanDrawer = 'plan-1';
    await sandbox.workout.toggle();
    assert.deepEqual(calls, [['openPlanTaskDrawer', 'plan-1']]);

    calls.length = 0;
    delete playBtn.dataset.v7PlanDrawer;
    workoutEl.dataset.v7WorkoutSource = 'free';
    await sandbox.workout.toggle();
    assert.equal(sandbox.workout.isPlaying, true);
    const engineStart = calls.find((c) => c[0] === 'engine.start');
    assert.ok(engineStart);
    assert.deepEqual(engineStart[2].map((a) => a.id), ['free-old']);
});

test('plan-store getTodayDailyPlan respects selectedPlanId and plan-ui protects previousPlan snapshot', async () => {
    const sandbox = {
        console,
        window: {
            location: { href: 'http://localhost/' },
            workout: { isPlaying: false, setMode() {}, toggle() {} },
            toast: { show() {} }
        },
        document: {
            querySelector() { return null; },
            querySelectorAll() { return []; },
            getElementById() { return null; }
        },
        ui: { tab: async () => {} },
        requestAnimationFrame: (fn) => fn()
    };
    loadScriptInSandbox('plan-store.js', sandbox);
    loadScriptInSandbox('plan-ui.js', sandbox);

    const ctx = {
        ...sandbox.window.dataPlanStore,
        ...sandbox.window.dataPlanUi,
        db: {
            dailyPlans: [
                { id: 'plan-a', date: '2026-12-05', type: 'rehab', title: '康复计划', items: [{ id: 't-a', name: 'A动作', status: 'todo', spec: { sets: 2, reps: 7, work: 0 } }] },
                { id: 'plan-b', date: '2026-12-05', type: 'bulk', title: '增肌日程', items: [{ id: 't-b', name: 'B动作', status: 'todo', spec: { sets: 3, reps: 8, work: 0 } }] }
            ],
            actions: [
                { id: 'free-1', name: '自由深蹲', sets: 3, reps: 10, libOnly: false, deleted: false },
                { id: 'plan-run-stale', name: '计划·残留', plan: true, sets: 1, reps: 1, libOnly: false, deleted: false }
            ],
            prefs: {}
        },
        logicalDateKey() { return '2026-12-05'; },
        activeRecords(list) { return (Array.isArray(list) ? list : []).filter((i) => i && !i.deleted); },
        generateRecordId(p) { return `${p}-1`; },
        ensureRecordMeta() {},
        touchRecord() {},
        save() {},
        _planActions() { return this.activeRecords(this.db.actions).filter((a) => !a.libOnly); },
        _replacePlanActions(next) { this.db.actions = next; },
        closePlanTaskDrawer() {},
        renderWorkoutPlanCard() {},
        renderActions() {},
        updatePlanWorkoutBanner() {}
    };
    ctx.selectedPlanId = 'plan-b';
    assert.equal(ctx.getTodayDailyPlan().id, 'plan-b');

    await ctx.runPlanTask('plan-a', 't-a');
    assert.equal(ctx.selectedPlanId, 'plan-a');
    assert.deepEqual([...ctx.activeRun.previousPlan.map((a) => a.id)], ['free-1']);
});

test('workoutState.restoreIfNeeded restores previousPlan when user declines interrupted plan session recovery', () => {
    const replaced = [];
    let saved = 0;
    const store = new Map();
    const snapshot = {
        schemaVersion: 1,
        journal: 'rehab-session',
        mode: 'strength',
        isPlaying: true,
        totalSec: 15,
        updatedAt: new Date().toISOString(),
        strength: { phase: 'hold' },
        planContext: {
            planId: 'plan-1',
            taskId: 'task-1',
            previousPlan: [{ id: 'free-kept', name: '保留自由动作', sets: 3, reps: 10 }]
        }
    };
    store.set('rehab_active_session', JSON.stringify(snapshot));

    const sandbox = {
        console,
        workout: { isPlaying: false, _lastActiveAt: null },
        localStorage: {
            getItem(k) { return store.get(k) ?? null; },
            setItem(k, v) { store.set(k, v); },
            removeItem(k) { store.delete(k); }
        },
        document: { addEventListener() {} },
        confirm() { return false; },
        window: {
            data: {
                activeRun: { planId: 'plan-1', taskId: 'task-1' },
                _planActions() { return [{ id: 'plan-run-task-1', plan: true }]; },
                _replacePlanActions(next) { replaced.push(...next); },
                save() { saved += 1; }
            }
        }
    };
    loadScriptInSandbox('workout-state.js', sandbox);
    sandbox.window.workoutState.restoreIfNeeded();

    assert.deepEqual(replaced.map((a) => a.id), ['free-kept']);
    assert.equal(sandbox.window.data.activeRun, null);
    assert.equal(saved, 1);
    assert.equal(store.get('rehab_active_session'), undefined);
});
