// @ts-nocheck
(function () {

    const STATUS_MAP = {
        work: 'HOLD',
        'rep-rest': 'REST',
        'interval-rest': 'REST',
        'switch-rest': 'SWITCH',
        'set-rest': 'SET REST',
        'item-rest': 'BREAK',
        'round-rest': 'BREAK',
        'cooldown-rest': 'BREAK',
        'stepwise-wait': 'STEPWISE'
    };

    const ENGINE_PHASE_MAP = {
        work: 'hold',
        'rep-rest': 'repRest',
        'interval-rest': 'repRest',
        'switch-rest': 'switchRest',
        'set-rest': 'setRest',
        'item-rest': 'actionBreak',
        'round-rest': 'actionBreak',
        'cooldown-rest': 'actionBreak',
        'stepwise-wait': 'actionBreak'
    };

    const runtimeState = {
        session: null,
        ownershipState: 'idle',
        yieldedTo: null,
        lastRunId: ''
    };

    const lockApi = () => window.workoutTabLock;
    const getTabId = () => lockApi()?.getTabId?.() || 'tab-local';
    const getCompiler = () => window.trainingCompilerPure;
    const getDoseApi = () => window.trainingDosePure;
    const isRestKind = (kind) => !!kind && kind !== 'work' && kind !== 'stepwise-wait';
    const hasOwnership = () => (lockApi() ? lockApi().hasOwnership() : true);
    const getActiveForeignLock = (now) => lockApi()?.getActiveForeignLock?.(now) || null;
    const markFinalized = (runId) => lockApi()?.markFinalized?.(runId);
    const probeForeignLockAlive = () => (lockApi()?.probeForeignLockAlive ? lockApi().probeForeignLockAlive() : Promise.resolve({ alive: false }));
    const verifyOwnership = (opts) => (lockApi() ? lockApi().verify(opts) : true);
    const releaseTabLock = (opts) => lockApi()?.release?.(opts);
    const acquireTabLock = (runId, opts) => (lockApi() ? lockApi().acquire(runId, opts) : Promise.resolve({ ok: true }));

    function renderYieldedNotice() {
        const st = lockApi()?.getState?.();
        const yielded = st ? st.ownershipState === 'yielded' : runtimeState.ownershipState === 'yielded';
        const id = st?.yieldedTo?.tabId || runtimeState.yieldedTo?.tabId || '';
        if (window.workout?.syncYieldedBanner) {
            window.workout.syncYieldedBanner(yielded, id);
            return;
        }
        const panel = document.getElementById('twTimerSurface');
        if (panel && !yielded) panel.querySelector('[data-testid="training-runtime-yielded"]')?.remove();
    }

    function yieldOwnership(reason = 'takeover', incoming = null) {
        const prevSess = runtimeState.session;
        if (prevSess?.runId) runtimeState.lastRunId = prevSess.runId;
        if (lockApi() && reason !== 'from-lock') {
            if (!lockApi().isYielded() || runtimeState.session) {
                lockApi().triggerYield(reason, incoming);
                return true;
            }
        }
        runtimeState.session = null;
        runtimeState.ownershipState = 'yielded';
        runtimeState.yieldedTo = { tabId: incoming?.tabId || '', epoch: Number(incoming?.epoch || 0), reason };
        if (prevSess?._userConfirmResolve) {
            const r = prevSess._userConfirmResolve;
            prevSess._userConfirmResolve = null;
            try { r(); } catch {}
        }
        const w = typeof window !== 'undefined' ? window.workout : null;
        if (w?.haltPlaybackForYield) {
            w.haltPlaybackForYield('已在其他标签页接管，本页已暂停并让出控制权');
        } else if (w) {
            w._runToken = (w._runToken || 0) + 1;
            if (window.workoutEngine) { window.workoutEngine._runToken = w._runToken; window.workoutEngine.state = null; }
            w.isPlaying = false; w.isPaused = false;
            ['timer', 'sessionInt', '_speechWatchdog', '_audioKeepAliveInt'].forEach((k) => { clearInterval(w[k]); w[k] = null; });
            ['_countResolve', '_speakResolve'].forEach((k) => { const r = w[k]; w[k] = null; if (r) try { r(); } catch {} });
            w.updateStateClasses?.();
        }
        mountRuntimeControls();
        renderYieldedNotice();
        try {
            window.dispatchEvent(new CustomEvent('workout:state', { detail: { status: 'idle', phase: 'yielded', yieldedTo: incoming?.tabId || '' } }));
            window.toast?.show?.('另一标签页已接管本次训练，当前页已暂停', 'warning');
        } catch {}
        return true;
    }

    lockApi()?.configure?.({
        isActive: () => Boolean(window.workout?.isPlaying || window.cardio?.isRunning || runtimeState.session),
        getRunId: () => runtimeState.session?.runId || window.workout?._legacyRunId || window.cardio?.runId || '',
        isPaused: () => Boolean(window.workout?.isPaused || window.cardio?.isPaused),
        onFlushJournal: () => window.workoutState?.markActive?.(),
        onYield: (reason, incoming) => yieldOwnership('from-lock', { ...(incoming || {}), reason })
    });

    function draftFromLegacyActions(actions = [], context = { kind: 'free' }) {
        const doseApi = getDoseApi();
        const migApi = window.trainingMigrationPure;
        const items = (actions || []).filter(Boolean).map((a, idx) => {
            if (a.doseV2) {
                return doseApi.createWorkoutItem({
                    itemId: a.itemId || a.id || `act-${idx}`,
                    exerciseId: a.exerciseId || a.sourceActionId || a.id || '',
                    name: a.name || '未命名动作',
                    category: a.category || '',
                    phase: a.phase || 'main',
                    note: a.note || '',
                    sourceRef: a.sourceRef || (a.prescriptionActionId ? { kind: 'prescription', prescriptionId: a.prescriptionActionId } : { kind: 'personal', actionId: a.sourceActionId || a.id }),
                    taskId: a.taskId,
                    prescriptionActionId: a.prescriptionActionId,
                    sourceActionId: a.sourceActionId,
                    dose: a.doseV2,
                    riskAcknowledged: !!a.riskAcknowledged
                });
            }
            return migApi?.migrateLegacyActionToDoseV2
                ? migApi.migrateLegacyActionToDoseV2(a)
                : doseApi.createWorkoutItem({ itemId: a.id || `act-${idx}`, name: a.name || '未命名动作', dose: a });
        });
        return doseApi.createWorkoutDraft({
            id: context.kind === 'daily-plan' && context.planId ? `draft-plan-${context.planId}` : 'draft-free',
            context,
            executionMode: context.executionMode === 'stepwise' ? 'stepwise' : 'continuous',
            items
        });
    }

    function resolveActiveDraft(plannedActions = null, options = {}) {
        const ctx = options.planContext || workout?.planContext || window.data?.activeRun || null;
        const db = window.data?.db || {};
        const freeDraft = (db.workoutDrafts || []).find((d) => d && !d.deleted && d.id === 'draft-free');
        if (options.freeIntent) return ctx ? null : window.workoutEngine?.filterFreeDraft?.(freeDraft, plannedActions, options.freeIntent);
        if (ctx && ctx.planId && !Array.isArray(plannedActions)) {
            const existing = (db.workoutDrafts || []).find((d) => d && !d.deleted && (d.id === `draft-plan-${ctx.planId}` || d.draftId === `draft-plan-${ctx.planId}`));
            if (existing && Array.isArray(existing.items) && existing.items.length) return existing;
        }
        if (Array.isArray(plannedActions) && plannedActions.length > 0 && ctx) {
            return draftFromLegacyActions(plannedActions, {
                kind: 'daily-plan',
                planId: ctx.planId || '',
                taskId: ctx.taskId || '',
                executionMode: ctx.executionMode || (ctx.taskId ? 'stepwise' : 'continuous')
            });
        }
        if (freeDraft && Array.isArray(freeDraft.items) && freeDraft.items.length > 0) {
            if (Array.isArray(plannedActions) && plannedActions.length > 0 && plannedActions.length < freeDraft.items.length) {
                const allowedIds = new Set(plannedActions.map((a) => a.itemId || a.id));
                const items = freeDraft.items.filter((it) => allowedIds.has(it.itemId));
                if (items.length) return { ...freeDraft, items };
            }
            return freeDraft;
        }
        if (Array.isArray(plannedActions) && plannedActions.length > 0) {
            return draftFromLegacyActions(plannedActions, { kind: 'free' });
        }
        return null;
    }

    function makeControlsButton(testId, text, onClick, cls = 'md-chip tu-touch-btn', opts = {}) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = cls;
        if (testId) btn.setAttribute('data-testid', testId);
        const label = opts.ariaLabel || text;
        if (label) {
            btn.setAttribute('aria-label', label);
            btn.setAttribute('title', label);
        }
        if (opts.icon) {
            const ic = document.createElement('span');
            ic.className = 'material-symbols-rounded';
            ic.setAttribute('aria-hidden', 'true');
            ic.textContent = opts.icon;
            btn.appendChild(ic);
        }
        if (text) {
            const span = document.createElement('span');
            span.className = 'tu-btn-label';
            span.textContent = text;
            btn.appendChild(span);
        }
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            onClick();
        });
        return btn;
    }

    function mountRuntimeControls() {
        const panel = document.getElementById('twTimerSurface');
        if (!panel) return;
        let box = panel.querySelector('[data-testid="training-runtime-controls"]');
        const session = runtimeState.session;
        if (!window.workout?.isPlaying || !session) {
            if (box) box.remove();
            renderYieldedNotice();
            return;
        }
        renderYieldedNotice();
        if (!box) {
            box = document.createElement('div');
            box.className = 'tu-runtime-controls';
            box.setAttribute('data-testid', 'training-runtime-controls');
            const readiness = panel.querySelector('#workoutReadiness');
            if (readiness) panel.insertBefore(box, readiness);
            else panel.appendChild(box);
        }
        const cur = session.phases[session.cursor] || null;
        const paused = !!window.workout?.isPaused;
        const phaseKind = cur ? cur.kind : 'completed';
        const stateSig = `${session.runId}|${session.planRevision}|${session.cursor}|${phaseKind}|${cur?.completion || ''}|${paused ? 1 : 0}`;
        if (box.dataset.sig === stateSig) {
            const badge = box.querySelector('[data-testid="training-runtime-phase"]');
            if (badge) {
                const txt = formatPhaseBadge(cur, session, paused);
                badge.textContent = txt;
                badge.title = txt;
            }
            return;
        }
        box.dataset.sig = stateSig;
        box.replaceChildren();

        const statusRow = document.createElement('div');
        statusRow.className = 'tu-runtime-status-row';
        const badge = document.createElement('div');
        badge.className = 'tu-banner-info tu-runtime-phase';
        badge.setAttribute('data-testid', 'training-runtime-phase');
        badge.textContent = formatPhaseBadge(cur, session, paused);
        badge.title = badge.textContent;
        statusRow.appendChild(badge);
        if (cur) {
            statusRow.appendChild(makeControlsButton(
                'training-runtime-edit-remaining',
                '',
                () => openEditRemaining(),
                'tu-icon-btn tu-runtime-edit-btn',
                { icon: 'tune', ariaLabel: '暂停并调整剩余动作' }
            ));
        }
        box.appendChild(statusRow);

        const isRestTimer = Boolean(cur && isRestKind(cur.kind) && cur.completion === 'timer');
        const isUserStep = Boolean(cur && cur.completion === 'user');
        if (isRestTimer || isUserStep) {
            const actionRow = document.createElement('div');
            actionRow.className = 'tu-runtime-action-row';
            if (isRestTimer) {
                actionRow.appendChild(makeControlsButton('training-runtime-rest-minus', '-15s', () => adjustRest(-15), 'md-chip tu-touch-btn', { ariaLabel: '减少 15 秒休息' }));
                actionRow.appendChild(makeControlsButton('training-runtime-rest-plus', '+15s', () => adjustRest(15), 'md-chip tu-touch-btn', { ariaLabel: '增加 15 秒休息' }));
                actionRow.appendChild(makeControlsButton('training-runtime-rest-end', '', () => endRest(), 'tu-icon-btn tu-runtime-rest-icon', { icon: 'skip_next', ariaLabel: '结束休息' }));
                if (cur.kind === 'set-rest') {
                    actionRow.appendChild(makeControlsButton(null, '', () => {
                        window.workout?.openSetReview?.(cur.itemName || '动作', Number(cur.setIndex || 0) + 1, cur.totalReps || 10);
                    }, 'tu-icon-btn tu-runtime-rest-icon', { icon: 'edit_note', ariaLabel: '记录本组' }));
                }
            }
            if (isUserStep) {
                if (cur.kind === 'stepwise-wait') {
                    actionRow.appendChild(makeControlsButton('training-runtime-confirm-step', '下一项', () => confirmUserPhase(), 'md-btn md-btn-filled tu-touch-btn', { icon: 'skip_next', ariaLabel: '开始下一项' }));
                } else {
                    actionRow.appendChild(makeControlsButton('training-runtime-confirm-step', `完成 ${(cur.repIndex || 0) + 1}/${cur.totalReps || 1}`, () => confirmUserPhase(), 'md-btn md-btn-filled tu-touch-btn', { icon: 'check', ariaLabel: `完成本次 (${(cur.repIndex || 0) + 1}/${cur.totalReps || 1})` }));
                }
            }
            box.appendChild(actionRow);
        }
    }

    function formatPhaseBadge(cur, session, paused) {
        if (!cur) return `rev.${session.planRevision} · 已完成`;
        const item = (session.draftSnapshot?.items || []).find((i) => i.itemId === cur.itemId);
        const name = cur.itemName || item?.name || '训练动作';
        const setTxt = cur.setIndex != null && cur.totalSets ? `第 ${cur.setIndex + 1}/${cur.totalSets} 组` : '';
        const repTxt = cur.repIndex != null && cur.totalReps ? `第 ${cur.repIndex + 1}/${cur.totalReps} 次` : '';
        const kindLabel = isRestKind(cur.kind)
            ? (cur.kind === 'set-rest' ? '组间休息' : cur.kind === 'switch-rest' ? '换边休息' : cur.kind === 'interval-rest' ? '分次休息' : cur.kind === 'item-rest' ? '动作间休息' : '次间休息')
            : (cur.completion === 'user' ? (cur.kind === 'stepwise-wait' ? '待确认下一项' : '手动计次') : '进行中');
        const pPrefix = paused ? '已暂停 · ' : '';
        return [`${pPrefix}${name}`, kindLabel, setTxt, repTxt, `rev.${session.planRevision}`].filter(Boolean).join(' · ');
    }

    function syncDomFromPhase(cur, session) {
        if (!cur) return;
        const items = session.draftSnapshot?.items || [];
        const itemIdx = Math.max(0, items.findIndex((i) => i.itemId === cur.itemId));
        const item = items[itemIdx] || null;
        const enginePhase = ENGINE_PHASE_MAP[cur.kind] || 'hold';
        const statusLabel = STATUS_MAP[cur.kind] || 'HOLD';
        const sidePrefix = cur.side === 'left' ? '左侧 · ' : cur.side === 'right' ? '右侧 · ' : '';
        const subText = isRestKind(cur.kind)
            ? `${cur.itemName || '休息'} · ${cur.kind === 'set-rest' ? '组间休息' : cur.kind === 'item-rest' ? '换动作' : cur.kind === 'switch-rest' ? '准备换边' : '放松'}`
            : `${sidePrefix}${cur.itemName || '动作'}`;

        if (window.workoutEngine?.state) {
            Object.assign(window.workoutEngine.state, {
                phase: enginePhase,
                actionIndex: itemIdx,
                setIndex: Number(cur.setIndex || 0),
                repIndex: Number(cur.repIndex || 0),
                sideIndex: cur.side === 'right' ? 1 : 0,
                phaseLeft: session.phaseLeftSec ?? cur.durationSec ?? null,
                phaseSub: subText,
                phaseStatus: statusLabel,
                activeAction: item ? getDoseApi().projectDoseV2ToLegacyFields(item.dose, { id: item.itemId, name: item.name }) : window.workoutEngine.state.activeAction
            });
        }
        const statusEl = document.getElementById('statusText');
        const subEl = document.getElementById('subText');
        const mainEl = document.getElementById('mainTime');
        const curSetEl = document.getElementById('curSet');
        const totalSetEl = document.getElementById('totalSet');
        const curRepEl = document.getElementById('curRep');
        const totalRepEl = document.getElementById('totalRep');
        if (statusEl) statusEl.innerText = cur.completion === 'user' ? 'MANUAL' : statusLabel;
        if (subEl) subEl.innerText = subText;
        if (mainEl) mainEl.innerText = cur.completion === 'user' ? `${(cur.repIndex || 0) + 1}/${cur.totalReps || 1}` : String(session.phaseLeftSec ?? cur.durationSec ?? 0);
        if (curSetEl && cur.setIndex != null) curSetEl.innerText = String(cur.setIndex + 1);
        if (totalSetEl && cur.totalSets) totalSetEl.innerText = String(cur.totalSets);
        if (curRepEl && cur.repIndex != null) curRepEl.innerText = String(cur.repIndex + 1);
        if (totalRepEl && cur.totalReps) totalRepEl.innerText = String(cur.totalReps);

        const bar = document.getElementById('globalTrainingBar');
        if (bar && session.phases.length > 0) {
            bar.classList.remove('hidden');
            const pct = Math.min(100, Math.round((session.cursor / session.phases.length) * 100));
            const span = bar.querySelector('span');
            if (span) span.style.width = `${pct}%`;
        }
        mountRuntimeControls();
        try {
            window.dispatchEvent(new CustomEvent('workout:state', {
                detail: {
                    status: window.workout?.isPlaying ? (window.workout?.isPaused ? 'paused' : 'playing') : 'idle',
                    phase: enginePhase,
                    action: window.workoutEngine?.state?.activeAction || null,
                    set: Number(cur.setIndex || 0),
                    rep: Number(cur.repIndex || 0),
                    statusText: statusLabel
                }
            }));
        } catch {}
    }

    function recordPhaseDone(session, cur, reason = 'completed') {
        if (!session || !cur) return;
        session.completedPhaseIds = session.completedPhaseIds || new Set();
        if (session.completedPhaseIds.has(cur.phaseId)) return false;
        session.completedPhaseIds.add(cur.phaseId);
        session.events.push({
            eventId: `done-${cur.phaseId}`,
            type: 'phase-completed',
            phaseId: cur.phaseId,
            kind: cur.kind,
            itemId: cur.itemId,
            setId: cur.setId,
            setIndex: cur.setIndex,
            repIndex: cur.repIndex,
            reason,
            at: Date.now()
        });
        return true;
    }

    function validateDraftForStart(plannedActions = [], options = {}) {
        const compiler = getCompiler();
        if (!compiler) return { ok: true };
        const draft = options.draft || resolveActiveDraft(plannedActions, options);
        if (!draft || !Array.isArray(draft.items) || !draft.items.length) return { ok: true };
        const compiled = compiler.compileWorkout(draft, {
            planRevision: draft.revision || 1,
            localPolicy: window.data?.db?.rehabPolicy || {}
        });
        if (!compiled.ok) {
            return {
                ok: false,
                error: compiled.errors?.[0]?.message || '存在尚未补全的剂量或未确认风险，无法启动训练'
            };
        }
        return { ok: true };
    }

    async function acquireForRestore(saved, options = {}) {
        if (!saved || !Array.isArray(saved.phases)) return { ok: false, reason: 'invalid-session' };
        if (saved.runId && isFinalized(saved.runId)) return { ok: false, reason: 'already-finalized' };
        return await acquireTabLock(saved.runId, { force: !!options.force });
    }

    function capturePlanReplacement() {
        const ticket = lockApi()?.captureOwnedRun?.();
        const w = window.workout;
        if (!ticket || !w?.isPlaying || w._isStarting || w._isFinishing || window.cardio?._isStarting
            || window.cardio?._pendingFinalizeRunId || window.data?.db?.actualSetsBuffer?.length || w._discomfort || hasHandledWork()) return null;
        return { ticket, session: runtimeState.session, token: w._runToken, mode: w.mode };
    }

    function replacementStillCurrent(replacement) {
        const w = window.workout;
        return w?.isPlaying && !w._isFinishing && w._runToken === replacement.token && w.mode === replacement.mode
            && runtimeState.session === replacement.session && !window.cardio?._isStarting && !window.cardio?._pendingFinalizeRunId
            && !window.data?.db?.actualSetsBuffer?.length && !w._discomfort && !hasHandledWork();
    }

    async function prepareSession(plannedActions = [], options = {}) {
        const compiler = getCompiler();
        const launch = options.planLaunch;
        const direct = !launch && options.workoutLaunch;
        const intent = !launch && (options.freeIntent || direct);
        const strict = launch || intent;
        const replacement = launch?.replacement;
        if (replacement && !replacementStillCurrent(replacement)) return { error: '原训练已变化，请先返回核对。' };
        if (strict && !replacement) {
            if (runtimeState.session || lockApi()?.hasOwnership?.() || window.workout?.isPlaying || window.cardio?.isRunning || window.cardio?._isStarting) {
                return { error: '已有训练正在进行，请先返回原训练。' };
            }
        }
        if (!compiler) return null;
        const scoped = intent && await window.workoutEngine?.prepareFreeIntent?.(
            direct ? direct.select : () => resolveActiveDraft(plannedActions, options), options.stillCurrent);
        if (intent && !scoped?.draft) return scoped;
        const draft = scoped?.draft || options.draft || resolveActiveDraft(plannedActions, options);
        if (!draft?.items?.length) return null;

        const policy = window.data?.db?.rehabPolicy || {};
        const compiled = compiler.compileWorkout(draft, {
            runId: options.runId,
            planRevision: draft.revision || 1,
            localPolicy: policy
        });
        if (!compiled.ok) {
            const firstErr = compiled.errors?.[0]?.message || '存在尚未补全的剂量或未确认风险，无法启动训练';
            window.toast?.show?.(firstErr, 'error');
            return { error: firstErr, compiled };
        }
        const firstId = launch?.startItemId || direct?.startItemId;
        const firstIndex = firstId ? compiled.phases.findIndex(p => p.itemId === firstId && p.kind === 'work') : 0;
        if (firstIndex < 0 || firstId && draft.blocks?.length) return { error: '该动作不能作为当前训练的起点。' };
        let lock = replacement ? { ok: true, lock: replacement.ticket } : await acquireTabLock(compiled.runId, { force: !intent && !!options.forceLock });
        if (!lock?.ok) {
            if (lock?.reason === 'atomic-lock-unsupported') {
                return { error: lock.error || '当前浏览器不支持安全的多标签训练互斥控制，已禁止启动训练', blockedByUnsupported: true, reason: lock.reason };
            }
            const takeOver = !intent && options.promptTakeover !== false && typeof window.confirm === 'function'
                ? window.confirm('检测到另一个标签页正在执行训练，是否接管当前会话？原标签页将自动暂停并让出控制权。')
                : false;
            if (!takeOver) return { error: '已有其他标签页正在执行训练', blockedByLock: true, holder: lock?.holder };
            lock = await acquireTabLock(compiled.runId, { force: true });
            if (!lock?.ok) {
                return {
                    error: lock?.reason === 'atomic-lock-unsupported' ? (lock.error || '当前浏览器不支持安全的多标签训练互斥控制，已禁止启动训练') : '未能获取训练控制权，请重试',
                    blockedByUnsupported: lock?.reason === 'atomic-lock-unsupported',
                    blockedByLock: lock?.reason !== 'atomic-lock-unsupported'
                };
            }
        }

        const session = {
            tabId: getTabId(),
            runId: compiled.runId,
            planRevision: compiled.planRevision,
            executionMode: compiled.executionMode,
            context: JSON.parse(JSON.stringify(draft.context || { kind: 'free' })),
            draftSnapshot: JSON.parse(JSON.stringify(draft)),
            compiledPlan: compiled,
            phases: compiled.phases,
            cursor: firstIndex,
            phaseLeftSec: compiled.phases[firstIndex]?.durationSec ?? null,
            paused: false,
            events: [],
            completedPhaseIds: new Set(),
            finalized: false,
            cursorAdvancedByController: false,
            _userConfirmResolve: null
        };
        if (strict) {
            // Release an exact candidate, never a different run.
            const ownsCandidate = () => {
                const held = lockApi()?.getState?.()?.lock;
                return hasOwnership() && held?.runId === compiled.runId && held.epoch === lock.lock?.epoch;
            };
            let error;
            try {
                const data = window.data;
                const persisted = launch && data?._storageMode === 'idb' ? await window.storageIdb.get(data.DB_KEY) : null;
                const [scopedError, directError] = await Promise.all([
                    scoped?.verify?.(), direct?.verify?.()
                ]);
                const ready = replacement ? replacementStillCurrent(replacement)
                    : ownsCandidate() && verifyOwnership({ allowSelfReclaim: false }) && !runtimeState.session
                        && !window.workout?.isPlaying && !window.cardio?.isRunning && !window.cardio?._isStarting;
                if (!ready || !options.stillCurrent?.()) {
                    error = '训练状态已改变，请重新确认。';
                } else {
                    error = scoped ? scopedError || directError : launch.validate(persisted);
                    if (!error && replacement && !lockApi()?.transferOwnedRun?.(replacement.ticket, compiled.runId)) {
                        error = '原训练控制权已变化，请先返回核对。';
                    }
                }
            } catch {
                error = '无法核实最新处方，请重新加载后再开始。';
            }
            if (error) {
                if (!replacement && ownsCandidate()) releaseTabLock({ reason: 'plan-launch-rejected' });
                return { error };
            }
            // Publish together.
            if (replacement) {
                const endWait = runtimeState.session?._userConfirmResolve;
                if (endWait) endWait();
                window.workout.detachPlaybackForTransition();
                lock = { ok: true, lock: lockApi().getState().lock };
            }
            launch?.commit();
        }
        runtimeState.session = session;
        runtimeState.lastRunId = session.runId;
        runtimeState.ownershipState = 'owner';
        runtimeState.yieldedTo = null;
        return { ok: true, session, lock };
    }

    async function runSessionLoop(runToken) {
        const session = runtimeState.session;
        if (!session) return;
        while (window.workoutEngine?.isRunActive?.(runToken) && runtimeState.session === session && hasOwnership() && session.cursor < session.phases.length) {
            const cur = session.phases[session.cursor];
            // Returning to an earlier action must not replay or credit an already resolved phase.
            if (session.completedPhaseIds?.has(cur.phaseId)) {
                session.cursor += 1;
                session.phaseLeftSec = session.phases[session.cursor]?.durationSec ?? null;
                continue;
            }
            session.cursorAdvancedByController = false;
            syncDomFromPhase(cur, session);
            if (!verifyOwnership({ allowSelfReclaim: true }) || runtimeState.session !== session) return;
            window.workoutState?.markActive?.();

            if (cur.completion === 'user') {
                await new Promise((resolve) => {
                    session._userConfirmResolve = resolve;
                });
                session._userConfirmResolve = null;
                if (!window.workoutEngine?.isRunActive?.(runToken) || runtimeState.session !== session || !hasOwnership()) return;
                if (!session.cursorAdvancedByController) {
                    recordPhaseDone(session, cur, 'user-confirmed');
                    session.cursor += 1;
                    const next = session.phases[session.cursor] || null;
                    session.phaseLeftSec = next ? next.durationSec : null;
                }
                window.workoutState?.markActive?.();
                continue;
            }

            const left = session.phaseLeftSec != null ? Number(session.phaseLeftSec) : Number(cur.durationSec || 0);
            if (left <= 0) {
                recordPhaseDone(session, cur, 'zero-duration');
                session.cursor += 1;
                const next = session.phases[session.cursor] || null;
                session.phaseLeftSec = next ? next.durationSec : null;
                continue;
            }
            const statusLabel = STATUS_MAP[cur.kind] || 'HOLD';
            const subLabel = cur.itemName || '训练动作';
            session.phaseLeftSec = left;
            await window.workout.count(left, subLabel, statusLabel, runToken);
            if (!window.workoutEngine?.isRunActive?.(runToken) || runtimeState.session !== session || !hasOwnership()) return;
            if (!session.cursorAdvancedByController) {
                recordPhaseDone(session, cur, 'timer-finished');
                session.cursor += 1;
                const next = session.phases[session.cursor] || null;
                session.phaseLeftSec = next ? next.durationSec : null;
            }
            window.workoutState?.markActive?.();
        }
        if (window.workoutEngine?.isRunActive?.(runToken) && runtimeState.session === session && hasOwnership() && session.cursor >= session.phases.length) {
            window.workout?.finish?.();
        }
    }

    function adjustRest(deltaSec) {
        const session = runtimeState.session;
        const compiler = getCompiler();
        if (!session || !compiler || !window.workout?.isPlaying || !hasOwnership()) return { adjusted: false };
        const cur = session.phases[session.cursor];
        if (!cur || !isRestKind(cur.kind) || cur.completion === 'user') return { adjusted: false };
        if (Number.isFinite(window.workout._phaseLeft)) {
            session.phaseLeftSec = Number(window.workout._phaseLeft);
        }
        const res = compiler.adjustActiveRest(session, Number(deltaSec || 0), Date.now());
        if (!res.adjusted) return res;
        if (res.advanced) {
            session.cursorAdvancedByController = true;
            clearInterval(window.workout.timer);
            window.workout.timer = null;
            window.workout._phaseLeft = null;
            if (window.workout._countResolve) {
                const resolve = window.workout._countResolve;
                window.workout._countResolve = null;
                resolve();
            }
        } else {
            window.workout._phaseLeft = res.phaseLeftSec;
            if (window.workoutEngine?.state) window.workoutEngine.state.phaseLeft = res.phaseLeftSec;
            const mainEl = document.getElementById('mainTime');
            if (mainEl) mainEl.innerText = String(res.phaseLeftSec);
            window.workout.renderPip?.();
        }
        mountRuntimeControls();
        window.workoutState?.markActive?.();
        return res;
    }

    function endRest() {
        const session = runtimeState.session;
        const compiler = getCompiler();
        if (!session || !compiler || !window.workout?.isPlaying || !hasOwnership()) return { adjusted: false };
        const cur = session.phases[session.cursor];
        if (!cur || !isRestKind(cur.kind)) return { adjusted: false };
        const res = compiler.finishActiveRest(session, Date.now(), 'ended-early');
        if (res.advanced) {
            session.cursorAdvancedByController = true;
            clearInterval(window.workout.timer);
            window.workout.timer = null;
            window.workout._phaseLeft = null;
            if (window.workout._countResolve) {
                const resolve = window.workout._countResolve;
                window.workout._countResolve = null;
                resolve();
            }
        }
        mountRuntimeControls();
        window.workoutState?.markActive?.();
        return res;
    }

    function confirmUserPhase() {
        const session = runtimeState.session;
        if (!session || !window.workout?.isPlaying || !hasOwnership()) return false;
        const cur = session.phases[session.cursor];
        if (!cur || cur.completion !== 'user') return false;
        recordPhaseDone(session, cur, 'user-confirmed');
        session.cursorAdvancedByController = true;
        session.cursor += 1;
        const next = session.phases[session.cursor] || null;
        session.phaseLeftSec = next ? next.durationSec : null;
        if (session._userConfirmResolve) {
            const res = session._userConfirmResolve;
            session._userConfirmResolve = null;
            res();
        }
        mountRuntimeControls();
        window.workoutState?.markActive?.();
        return true;
    }

    function skipCurrentPhase() {
        const session = runtimeState.session;
        if (!session || !window.workout?.isPlaying || !hasOwnership()) return false;
        const cur = session.phases[session.cursor];
        if (!cur) return false;
        recordPhaseDone(session, cur, 'skipped');
        session.cursorAdvancedByController = true;
        session.cursor += 1;
        const next = session.phases[session.cursor] || null;
        session.phaseLeftSec = next ? next.durationSec : null;
        if (session._userConfirmResolve) {
            const res = session._userConfirmResolve;
            session._userConfirmResolve = null;
            res();
        } else {
            window.workout?.abortCurrentPhaseWait?.();
        }
        mountRuntimeControls();
        window.workoutState?.markActive?.();
        return true;
    }

    function queueJumpTarget(session, itemId) {
        if (!session || !itemId) return -1;
        if (session.draftSnapshot?.blocks?.some(b => b?.kind === 'circuit')) return -1;
        if (session.phases[session.cursor]?.itemId === itemId) return -1;
        return session.phases.findIndex(p => p.itemId === itemId && p.kind === 'work' && !session.completedPhaseIds?.has(p.phaseId));
    }

    async function jumpToQueueItem({ runId, itemId, stillCurrent } = {}) {
        const session = runtimeState.session;
        const workout = window.workout;
        const engine = window.workoutEngine;
        const draft = session?.draftSnapshot;
        const cursor = session?.cursor;
        const phase = session?.phases[cursor];
        const nextIndex = queueJumpTarget(session, itemId);
        const current = () => Boolean(session && session.runId === runId && runtimeState.session === session &&
            session.draftSnapshot === draft && session.cursor === cursor && session.phases[cursor] === phase &&
            queueJumpTarget(session, itemId) === nextIndex && workout?.isPlaying &&
            lockApi()?.getState?.()?.lock?.runId === runId &&
            hasOwnership() && verifyOwnership({ allowSelfReclaim: false }) && stillCurrent?.());
        if (!current() || nextIndex < 0) return { ok: false, message: '当前动作不可跳转，或训练状态已变化。' };
        try {
            const data = window.data;
            const revision = data.aiPrescriptionRevision();
            if (!await engine.freeRxCurrent(data, draft, revision) || data.aiPrescriptionRevision() !== revision ||
                !validateDraftForStart([], { draft }).ok) {
                return { ok: false, message: '处方或剂量已变化，未跳转。' };
            }
        } catch {
            return { ok: false, message: '无法核对当前处方，未跳转。' };
        }
        if (!current()) return { ok: false, message: '训练状态已变化，请重新打开队列。' };
        const next = session.phases[nextIndex];
        session.cursorAdvancedByController = true;
        session.cursor = nextIndex;
        session.phaseLeftSec = next.durationSec ?? null;
        if (session._userConfirmResolve) {
            const resume = session._userConfirmResolve;
            session._userConfirmResolve = null;
            resume();
        } else {
            workout.abortCurrentPhaseWait?.();
        }
        return { ok: true };
    }

    function findSafeBoundary(session, cur) {
        if (!cur) return session.cursor;
        if (cur.kind !== 'work') return session.cursor;
        const after = session.phases.findIndex((p, idx) => idx > session.cursor && (p.itemId !== cur.itemId || p.setId !== cur.setId));
        return after >= 0 ? after : session.phases.length;
    }

    function openEditRemaining() {
        const session = runtimeState.session;
        if (!session || !window.trainingUi?.openDoseEditor || !hasOwnership()) return false;
        window.workout?.setTrainingPaused?.(true);
        session.paused = true;

        const cur = session.phases[session.cursor];
        const items = session.draftSnapshot?.items || [];
        let targetItem = items.find((it) => it.itemId === cur?.itemId) || items[0];
        if (cur?.kind === 'item-rest') {
            const idx = items.findIndex((it) => it.itemId === cur.itemId);
            if (idx >= 0 && items[idx + 1]) targetItem = items[idx + 1];
        }
        if (!targetItem) return false;

        const lockedBeforeSetIndex = cur && targetItem.itemId === cur.itemId
            ? Math.min(targetItem.dose.sets.length, Number(cur.setIndex || 0) + 1)
            : 0;

        window.trainingUi.openDoseEditor({
            item: targetItem,
            context: session.context,
            scopeMode: 'remaining',
            lockedBeforeSetIndex,
            onSave: (updatedItem) => {
                if (runtimeState.session !== session || !hasOwnership()) return;
                const nextDraft = JSON.parse(JSON.stringify(session.draftSnapshot));
                const replaceIdx = nextDraft.items.findIndex((it) => it.itemId === updatedItem.itemId);
                if (replaceIdx < 0) return;
                const original = nextDraft.items[replaceIdx];
                nextDraft.items[replaceIdx] = {
                    ...updatedItem,
                    taskId: original.taskId,
                    prescriptionActionId: original.prescriptionActionId,
                    sourceActionId: original.sourceActionId,
                    sourceRef: original.sourceRef
                };
                const compiler = getCompiler();
                const afterCursor = findSafeBoundary(session, cur);
                const rec = compiler.recompileRemainingSuffix(session, nextDraft, {
                    afterCursor,
                    localPolicy: window.data?.db?.rehabPolicy || {}
                });
                if (!rec.ok) {
                    window.toast?.show?.(rec.errors?.[0]?.message || '重编剩余训练失败', 'error');
                    return;
                }
                session.draftSnapshot = nextDraft;
                session.phases = rec.phases;
                session.planRevision = rec.planRevision;
                session.compiledPlan.estimate = rec.estimate;
                session.events.push({
                    eventId: `recomp-${session.planRevision}-${Date.now()}`,
                    type: 'plan-recompiled',
                    planRevision: session.planRevision,
                    itemId: updatedItem.itemId,
                    at: Date.now()
                });
                const doseApi = getDoseApi();
                window.workout._workoutActionsSnapshot = nextDraft.items.map((it) => doseApi.projectDoseV2ToLegacyFields(it.dose, {
                    id: it.itemId,
                    name: it.name,
                    ...(it.taskId ? { taskId: it.taskId } : {}),
                    ...(it.prescriptionActionId ? { prescriptionActionId: it.prescriptionActionId } : {}),
                    ...(it.sourceActionId ? { sourceActionId: it.sourceActionId } : {}),
                    ...(it.sourceRef ? { sourceRef: it.sourceRef } : {}),
                    doseV2: it.dose
                }));
                window.workoutState?.saveJournal?.();
                mountRuntimeControls();
                window.toast?.show?.(`已更新剩余参数（rev.${session.planRevision}），请点击继续执行`, 'success');
            }
        });
        return true;
    }

    function serializeSession() {
        const s = runtimeState.session;
        if (!s) return null;
        return {
            tabId: s.tabId,
            runId: s.runId,
            planRevision: s.planRevision,
            executionMode: s.executionMode,
            context: s.context,
            draftSnapshot: s.draftSnapshot,
            compiledPlan: s.compiledPlan,
            phases: s.phases,
            cursor: s.cursor,
            phaseLeftSec: Number.isFinite(window.workout?._phaseLeft) ? Number(window.workout._phaseLeft) : s.phaseLeftSec,
            paused: !!window.workout?.isPaused,
            events: s.events,
            completedPhaseIds: Array.from(s.completedPhaseIds || [])
        };
    }

    function restoreSession(saved) {
        if (!saved || !Array.isArray(saved.phases)) return false;
        if (saved.runId && isFinalized(saved.runId)) return false;
        if (lockApi() && !hasOwnership()) return false;
        const session = {
            tabId: getTabId(),
            runId: saved.runId,
            planRevision: Number(saved.planRevision || 1),
            executionMode: saved.executionMode || 'continuous',
            context: saved.context || { kind: 'free' },
            draftSnapshot: saved.draftSnapshot,
            compiledPlan: saved.compiledPlan,
            phases: saved.phases,
            cursor: Number(saved.cursor || 0),
            phaseLeftSec: saved.phaseLeftSec ?? null,
            paused: !!saved.paused,
            events: Array.isArray(saved.events) ? saved.events : [],
            completedPhaseIds: new Set(Array.isArray(saved.completedPhaseIds) ? saved.completedPhaseIds : []),
            finalized: false,
            cursorAdvancedByController: false,
            _userConfirmResolve: null
        };
        runtimeState.session = session;
        runtimeState.lastRunId = saved.runId || '';
        runtimeState.ownershipState = 'owner';
        runtimeState.yieldedTo = null;
        const cur = session.phases[session.cursor] || null;
        if (cur) syncDomFromPhase(cur, session);
        return true;
    }

    function hasActiveSession() {
        return !!runtimeState.session;
    }

    function clearSession({ finalized = false } = {}) {
        const s = runtimeState.session;
        if (finalized && s?.runId) markFinalized(s.runId);
        if (s?._userConfirmResolve) {
            const res = s._userConfirmResolve;
            s._userConfirmResolve = null;
            res();
        }
        runtimeState.session = null;
        releaseTabLock({ reason: finalized ? 'finalized' : 'clear' });
        mountRuntimeControls();
    }

    function isFinalized(runId) {
        if (!runId) return false;
        if (lockApi()?.isFinalized?.(runId)) return true;
        if (window.workoutState?.readPendingSettlement?.()?.runId === runId) return false;
        return (window.data?.db?.history || []).some((h) => h && !h.deleted && h.finalizeId === runId);
    }

    function workEvents(session, actualOnly) {
        const ids = new Set((session.phases || []).filter((phase) => phase.kind === 'work').map((phase) => phase.phaseId));
        return (session.events || []).filter((event) => event.type === 'phase-completed'
            && (event.kind === 'work' || ids.has(event.phaseId))
            && (!actualOnly || ['timer-finished', 'user-confirmed'].includes(event.reason)));
    }

    function hasHandledWork() {
        const s = runtimeState.session;
        return !!s && workEvents(s, false).length > 0;
    }

    function hasCompletedWork() {
        const s = runtimeState.session;
        return !!s && workEvents(s, true).length > 0;
    }

    // Transient settlement evidence.
    function readPlanTaskSettlement(runId) {
        const s = runtimeState.session;
        if (!s || s.runId !== runId || !s.context?.planId) return null;
        const completed = new Set(workEvents(s, true).map((event) => event.phaseId));
        const taskByItem = new Map((s.draftSnapshot?.items || []).map((item) => [item.itemId, item.taskId]));
        const byTask = new Map();
        for (const phase of s.phases || []) {
            if (phase.kind !== 'work' || !phase.setId) continue;
            const taskId = taskByItem.get(phase.itemId);
            if (!taskId) continue;
            if (!byTask.has(taskId)) byTask.set(taskId, new Map());
            const sets = byTask.get(taskId);
            const setKey = JSON.stringify([phase.itemId, phase.blockId, phase.roundIndex, phase.setId]);
            sets.set(setKey, (sets.get(setKey) ?? true) && completed.has(phase.phaseId));
        }
        return { planId: s.context.planId, runId,
            tasks: [...byTask].map(([taskId, sets]) => ({
                taskId, expectedSets: sets.size, doneSets: [...sets.values()].filter(Boolean).length
            })) };
    }

    window.trainingRuntime = {
        supportsCanonicalIntent: true,
        capturePlanReplacement,
        validateDraftForStart,
        acquireForRestore,
        prepareSession,
        prepareAndAcquireSession: prepareSession,
        runSessionLoop,
        adjustRest,
        endRest,
        confirmUserPhase,
        skipCurrentPhase,
        jumpToQueueItem,
        canJumpToQueueItem: itemId => queueJumpTarget(runtimeState.session, itemId) >= 0,
        openEditRemaining,
        mountRuntimeControls,
        serializeSession,
        restoreSession,
        hasActiveSession,
        clearSession,
        isFinalized,
        markFinalized,
        hasCompletedWork,
        readPlanTaskSettlement,
        acquireTabLock,
        releaseTabLock,
        verifyOwnership,
        hasOwnership,
        isYielded: () => Boolean(lockApi() ? lockApi().isYielded() : runtimeState.ownershipState === 'yielded'),
        yieldOwnership,
        getTabId,
        getLastRunId: () => runtimeState.lastRunId,
        getLockState: () => lockApi()?.readTabLock?.() || null,
        getActiveForeignLock,
        probeForeignLockAlive,
        getOwnershipState: () => (lockApi()?.getState?.() || {
            tabId: getTabId(),
            ownershipState: runtimeState.ownershipState,
            lock: null,
            yieldedTo: runtimeState.yieldedTo
        }),
        getSession: () => runtimeState.session
    };
})();
