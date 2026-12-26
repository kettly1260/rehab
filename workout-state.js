// @ts-nocheck
const workoutState = {
    KEY: 'rehab_active_session',
    PENDING_KEY: 'rehab_pending_settlement_v1',
    _pendingSettlement: null,
    _settlementSaving: false,

    settlementGeneration() {
        try { return localStorage.getItem('rehab:local-restore-generation') || ''; } catch { return ''; }
    },

    readPendingSettlement() {
        if (this._pendingSettlement) return this._pendingSettlement;
        try {
            const raw = localStorage.getItem(this.PENDING_KEY);
            const entry = raw ? JSON.parse(raw) : null;
            if (entry?.version === 1 && entry.runId && ['strength', 'cardio'].includes(entry.kind)) return entry;
        } catch {}
        return this._pendingSettlement;
    },

    writePendingSettlement(entry) {
        const existing = this.readPendingSettlement();
        if (existing && existing.runId !== entry.runId) return false;
        this._pendingSettlement = entry;
        try {
            const raw = JSON.stringify(entry);
            localStorage.setItem(this.PENDING_KEY, raw);
            const confirmed = localStorage.getItem(this.PENDING_KEY) === raw;
            if (confirmed) this._pendingSettlement = null;
            return confirmed;
        } catch { return false; }
    },

    pendingSettlementNotice(message = '训练已停止，记录尚未保存。可以重试保存。') {
        window.toast?.show?.(message, 'warn', {
            action: '重试保存', timeout: 8000, onAction: () => void this.retryPendingSettlement()
        });
    },

    journalFailureNotice() {
        this.pendingSettlementNotice('无法保存恢复草稿，请勿刷新，记录仍在当前页面。');
    },

    retryPendingSettlement() {
        return this.runSettlement('retryPendingSettlementImpl');
    },

    commitPendingSettlement(entry) {
        return this.runSettlement('commitPendingSettlementImpl', entry);
    },

    async runSettlement(method, entry) {
        try {
            if (!this[method]) await window.loadAppScript('src/features/workout/settlement-commit');
            return await this[method](entry);
        } catch {
            this.pendingSettlementNotice('结算模块暂时不可用，训练草稿仍保留，请重试保存。');
            return false;
        }
    },

    settlementPlanProof(ctx) {
        if (!ctx) return [];
        const plan = window.data?.findTask?.(ctx.planId, ctx.taskId)?.plan;
        const ids = ctx.taskIds?.length ? ctx.taskIds : [ctx.taskId];
        return [...new Set(ids)].map(id => {
            const task = plan?.items?.find(row => row?.id === id && !row.deleted);
            return task ? [id, task.updatedAt, task.status, task.doneSets, task.spec, task.prescriptionDose] : [id, null];
        });
    },

    /** H5 session journal schema — survives SW upgrade when snapshot is written before apply. */
    SCHEMA_VERSION: 2,
    _restoring: false,

    init({ deferRecovery = false } = {}) {
        this.installVisibilityHandler();
        this.restoreIfNeeded({ prepareOnly: deferRecovery });
    },

    installVisibilityHandler() {
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                if (workout.isPlaying) this.markActive();
                return;
            }
            this.compensateElapsed();
        });
        window.addEventListener('pagehide', () => {
            if (workout.isPlaying) this.markActive();
        });
    },

    isForeignSessionProtected() {
        if (typeof window === 'undefined') return false;
        const lockApi = window.workoutTabLock || null;
        const rt = window.trainingRuntime || null;
        const activeLocal = Boolean(workout?.isPlaying || window.cardio?.isRunning);
        if (lockApi?.isYielded?.() || rt?.isYielded?.()) return true;
        if (activeLocal && lockApi && !lockApi.hasOwnership?.()) return true;
        if (rt?.hasActiveSession?.() && !rt?.hasOwnership?.()) return true;
        if (!activeLocal && (lockApi?.getActiveForeignLock?.() || rt?.getActiveForeignLock?.())) return true;
        return false;
    },

    snapshot() {
        const strengthSnapshot = window.workoutEngine?.snapshot?.()
            || (workout.mode === 'strength' && workout.isPlaying
                ? window.workoutEngine?.createInitialState?.() || null
                : null);
        return {
            schemaVersion: this.SCHEMA_VERSION,
            journal: 'rehab-session',
            ...(typeof workout !== 'undefined' && workout?._legacyRunId ? { runId: workout._legacyRunId } : {}),
            mode: workout.mode,
            isPaused: workout.isPaused,
            isPlaying: workout.isPlaying,
            totalSec: workout.totalSec,
            updatedAt: new Date().toISOString(),
            labels: {
                statusText: document.getElementById('statusText')?.innerText || '',
                mainTime: document.getElementById('mainTime')?.innerText || '',
                subText: document.getElementById('subText')?.innerText || '',
                sessionTime: document.getElementById('sessionTime')?.innerText || '',
                curSet: document.getElementById('curSet')?.innerText || '',
                totalSet: document.getElementById('totalSet')?.innerText || '',
                curRep: document.getElementById('curRep')?.innerText || '',
                totalRep: document.getElementById('totalRep')?.innerText || ''
            },
            cardio: {
                runId: typeof cardio !== 'undefined' ? (cardio.runId || '') : (typeof window !== 'undefined' && window.cardio?.runId || ''),
                isRunning: typeof cardio !== 'undefined' ? cardio.isRunning : (typeof window !== 'undefined' && window.cardio?.isRunning || false),
                isPaused: typeof cardio !== 'undefined' ? cardio.isPaused : (typeof window !== 'undefined' && window.cardio?.isPaused || false),
                seconds: typeof cardio !== 'undefined' ? cardio.seconds : (typeof window !== 'undefined' && window.cardio?.seconds || 0),
                targetAnnounced: typeof cardio !== 'undefined' ? cardio.targetAnnounced : (typeof window !== 'undefined' && window.cardio?.targetAnnounced || false)
            },
            strength: strengthSnapshot,
            planContext: (typeof workout !== 'undefined' && workout?.planContext) || (typeof window !== 'undefined' && window.data?.activeRun ? JSON.parse(JSON.stringify(window.data.activeRun)) : null),
            activeWorkoutIntentFilter: (typeof window !== 'undefined' && window.data?._activeWorkoutIntentFilter) || null,
            currentPlanSessionId: (typeof window !== 'undefined' && window.data?._currentPlanSessionId) || null,
            currentPlanSessionPlanId: (typeof window !== 'undefined' && window.data?._currentPlanSessionPlanId) || null,
            workoutActionsSnapshot: (typeof workout !== 'undefined' && Array.isArray(workout._workoutActionsSnapshot)) ? JSON.parse(JSON.stringify(workout._workoutActionsSnapshot)) : null,
            trainingRuntime: window.trainingRuntime?.serializeSession?.() || null
        };
    },

    /** Persist journal only for a real playing session (prevents idle/false lock-in). */
    saveJournal(extra = {}) {
        try {
            if (this._restoring || this.isForeignSessionProtected()) {
                return null;
            }
            if (!workout?.isPlaying) {
                this.clear();
                return null;
            }
            const base = this.snapshot();
            const payload = {
                ...extra,
                ...base,
                schemaVersion: this.SCHEMA_VERSION,
                journal: 'rehab-session',
                updatedAt: new Date().toISOString()
            };
            if (!this.isRecoverableJournal(payload)) {
                this.clear();
                return null;
            }
            localStorage.setItem(this.KEY, JSON.stringify(payload));
            return payload;
        } catch {
            return null;
        }
    },

    readJournal() {
        try {
            const raw = localStorage.getItem(this.KEY);
            if (!raw) return null;
            const data = JSON.parse(raw);
            if (!data || typeof data !== 'object') return null;
            return data;
        } catch {
            return null;
        }
    },

    /** Shared validity gate for restore + update defer (true mid-session only). */
    isRecoverableJournal(snapshot, now = Date.now()) {
        if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
        if (snapshot.schemaVersion !== 1 && snapshot.schemaVersion !== 2) return false;
        if (snapshot.journal !== 'rehab-session') return false;
        if (snapshot.isPlaying !== true) return false;
        if (snapshot.mode !== 'strength' && snapshot.mode !== 'cardio') return false;
        if (!Number.isFinite(snapshot.totalSec) || snapshot.totalSec < 0) return false;
        const updatedAt = new Date(snapshot.updatedAt).getTime();
        const ageMs = now - updatedAt;
        if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > 1000 * 60 * 60 * 12) return false;
        if (snapshot.mode === 'cardio') {
            return !!snapshot.cardio
                && typeof snapshot.cardio === 'object'
                && !Array.isArray(snapshot.cardio)
                && snapshot.cardio.isRunning === true
                && Number.isFinite(snapshot.cardio.seconds)
                && snapshot.cardio.seconds >= 0;
        }
        return !!snapshot.strength
            && typeof snapshot.strength === 'object'
            && !Array.isArray(snapshot.strength)
            && typeof snapshot.strength.phase === 'string'
            && snapshot.strength.phase.trim().length > 0;
    },

    markActive() {
        if (this._restoring || this.isForeignSessionProtected()) {
            return;
        }
        if (!workout.isPlaying) {
            this.clear();
            return;
        }
        this.saveJournal();
        workout._lastActiveAt = Date.now();
    },

    clear() {
        if (this.readPendingSettlement()) return;
        localStorage.removeItem(this.KEY);
        workout._lastActiveAt = null;
    },

    compensateElapsed() {
        if (typeof window !== 'undefined') {
            if (window.workoutTabLock?.isYielded?.() || window.trainingRuntime?.isYielded?.()) return;
            if ((workout.isPlaying || window.cardio?.isRunning) && window.workoutTabLock && !window.workoutTabLock.verify?.({ allowSelfReclaim: true })) return;
            if (window.trainingRuntime?.hasActiveSession?.() && !window.trainingRuntime.verifyOwnership?.({ allowSelfReclaim: true })) return;
        }
        if (!workout.isPlaying || workout.isPaused || !workout._lastActiveAt) return;
        const delta = Math.floor((Date.now() - workout._lastActiveAt) / 1000);
        if (delta <= 1) return;
        if (workout.mode === 'cardio' && cardio.isRunning && !cardio.isPaused) {
            cardio.seconds += delta;
            workout.totalSec = cardio.seconds;
            cardio.updateUI();
        } else if (window.workoutEngine) {
            workoutEngine.compensateElapsed(delta);
        }
        this.markActive();
    },

    restoreInterruptedPlanQueue(snapshot) {
        const previousPlan = snapshot?.planContext?.previousPlan;
        if (!Array.isArray(previousPlan) || typeof window === 'undefined' || !window.data?._replacePlanActions) return;
        const current = window.data._planActions?.() || [];
        const hasTransientPlanAction = current.some((item) => item?.plan || String(item?.id || '').startsWith('plan-run-'));
        if (!hasTransientPlanAction) return;
        window.data._replacePlanActions(previousPlan);
        window.data.activeRun = null;
        window.data.save?.();
    },

    getStrengthJournalId(snapshot) {
        if (!snapshot || typeof snapshot !== 'object') return '';
        const explicit = snapshot.trainingRuntime?.runId || snapshot.runId || snapshot.strength?.runId || '';
        if (explicit) return String(explicit);
        const seed = JSON.stringify([
            Number(snapshot.schemaVersion || 1),
            String(snapshot.mode || 'strength'),
            String(snapshot.updatedAt || ''),
            Number(snapshot.totalSec || 0),
            String(snapshot.strength?.phase || ''),
            Number(snapshot.strength?.actionIndex || 0),
            Number(snapshot.strength?.setIndex || 0),
            Number(snapshot.strength?.repIndex || 0),
            Number(snapshot.strength?.sideIndex || 0),
            String(snapshot.labels?.subText || ''),
            String(snapshot.currentPlanSessionId || snapshot.planContext?.sessionId || '')
        ]);
        let h = 2166136261;
        for (let i = 0; i < seed.length; i += 1) {
            h ^= seed.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return `legacy-str-${(h >>> 0).toString(36)}`;
    },

    recoveryRunId(snapshot) {
        return snapshot?.mode === 'strength' ? this.getStrengthJournalId(snapshot)
            : (snapshot?.trainingRuntime?.runId || snapshot?.cardio?.runId || snapshot?.runId || '');
    },

    restoreIfNeeded(request = {}) {
        if (this.readPendingSettlement()) return false;
        if (workout.isPlaying || (typeof cardio !== 'undefined' && cardio.isRunning) || this._restoring) return;
        const decisive = request.intent === 'resume' || request.intent === 'discard';
        let snapshot = null;
        try {
            snapshot = JSON.parse(localStorage.getItem(this.KEY) || 'null');
        } catch {
            if (decisive) return false;
            this.clear();
            return;
        }
        if (!this.isRecoverableJournal(snapshot)) {
            if (decisive) return false;
            this.restoreInterruptedPlanQueue(snapshot);
            this.clear();
            return;
        }
        const activeRunId = this.recoveryRunId(snapshot);
        if (decisive && (request.runId !== activeRunId || request.updatedAt !== snapshot.updatedAt)) return false;
        if (activeRunId && typeof window !== 'undefined' && (window.workoutTabLock?.isFinalized?.(activeRunId) || window.trainingRuntime?.isFinalized?.(activeRunId))) {
            this.restoreInterruptedPlanQueue(snapshot);
            this.clear();
            return;
        }
        const foreignLock = typeof window !== 'undefined'
            ? (window.workoutTabLock?.getActiveForeignLock?.() || window.trainingRuntime?.getActiveForeignLock?.() || null)
            : null;
        if (request.prepareOnly) return;
        if (decisive) {
            // The native local sheet cannot silently take over or discard a new foreign session.
            if (foreignLock || this.isForeignSessionProtected()) return false;
            if (request.intent === 'discard') {
                this.restoreInterruptedPlanQueue(snapshot);
                this.clear();
                return true;
            }
            return snapshot.mode === 'cardio' ? this.restoreCardio(snapshot, { forceTakeover: false }) : this.restoreStrength(snapshot);
        }
        if (foreignLock) {
            if (!confirm('检测到另一个标签页正在执行训练，是否接管当前会话？（接管后原标签页将自动暂停并让出控制权）')) {
                window.toast?.show?.('训练仍在原标签页运行，本次未接管', 'info');
                return;
            }
            if (snapshot.mode === 'cardio') {
                return this.restoreCardio(snapshot, { forceTakeover: true });
            }
            if (snapshot.mode === 'strength') {
                return this.restoreStrength(snapshot, { forceTakeover: true });
            }
            return;
        }
        const label = snapshot.mode === 'cardio' ? '有氧训练' : '力量训练';
        if (!confirm(`检测到未完成的${label}，是否恢复？`)) {
            if (this.isForeignSessionProtected() || window.workoutTabLock?.getActiveForeignLock?.() || window.trainingRuntime?.getActiveForeignLock?.()) {
                return;
            }
            this.restoreInterruptedPlanQueue(snapshot);
            this.clear();
            return;
        }
        if (snapshot.mode === 'cardio') {
            return this.restoreCardio(snapshot, { forceTakeover: false });
        }
        if (snapshot.mode === 'strength') {
            return this.restoreStrength(snapshot);
        }
        this.clear();
    },

    _applyRestoredCardio(snapshot, runId = '') {
        workout.setMode('cardio');
        cardio.isRunning = true;
        cardio.isPaused = !!snapshot.cardio?.isPaused;
        cardio.seconds = Number(snapshot.cardio?.seconds || 0);
        cardio.targetAnnounced = !!snapshot.cardio?.targetAnnounced;
        if (runId) {
            cardio.runId = runId;
            cardio._lastRunId = runId;
        }
        workout.isPlaying = true;
        workout.isPaused = !!snapshot.isPaused;
        workout.totalSec = Number(snapshot.totalSec || cardio.seconds || 0);
        workout._runToken = (workout._runToken || 0) + 1;
        cardio._runToken = workout._runToken;
        workout.updateStateClasses();
        document.body.classList.add('is-cardio');
        document.body.classList.toggle('is-cardio-paused', cardio.isPaused);
        document.getElementById('statusText').innerText = snapshot.labels?.statusText || 'CARDIO';
        document.getElementById('subText').innerText = snapshot.labels?.subText || document.getElementById('subText').innerText;
        document.getElementById('playIcon').innerText = cardio.isPaused ? 'play_arrow' : 'pause';
        document.getElementById('stopBtn').classList.remove('hidden');
        cardio.updatePlan();
        workout.keepAudioAlive();
        workout.initBackGuard();
        workout.acquireWakeLock();
        workout.setupMediaSession();
        clearInterval(cardio.timer);
        cardio.timer = setInterval(() => cardio.tick(), 1000);
        workout._lastActiveAt = new Date(snapshot.updatedAt || Date.now()).getTime();
        this.compensateElapsed();
        if (snapshot.planContext) {
            workout.planContext = snapshot.planContext;
            if (typeof window !== 'undefined' && window.data) {
                window.data.activeRun = JSON.parse(JSON.stringify(snapshot.planContext));
            }
        }
        if (snapshot.activeWorkoutIntentFilter && typeof window !== 'undefined' && window.data) {
            window.data._activeWorkoutIntentFilter = snapshot.activeWorkoutIntentFilter;
        }
        if (snapshot.currentPlanSessionId && typeof window !== 'undefined' && window.data) {
            window.data._currentPlanSessionId = snapshot.currentPlanSessionId;
        }
        if (snapshot.currentPlanSessionPlanId && typeof window !== 'undefined' && window.data) {
            window.data._currentPlanSessionPlanId = snapshot.currentPlanSessionPlanId;
        }
        if (typeof window !== 'undefined' && window.data?.updatePlanWorkoutBanner) {
            window.data.updatePlanWorkoutBanner();
        }
        workout.showToast('已恢复未完成的有氧训练');
        return true;
    },

    async restoreCardioAsync(snapshot, options = {}) {
        if (workout.isPlaying || cardio.isRunning || this._restoring) return false;
        this._restoring = true;
        try {
            const expectedRunId = snapshot?.cardio?.runId || '';
            const lockRunId = expectedRunId || `cardio-restored-${Date.now().toString(36)}`;
            if (expectedRunId && (window.workoutTabLock?.isFinalized?.(expectedRunId) || await window.workoutTabLock?.isFinalizedAsync?.(expectedRunId))) {
                if (!this.isForeignSessionProtected()) this.clear();
                window.toast?.show?.('该训练会话已在其他标签页完成', 'info');
                return false;
            }
            const preLatest = this.readJournal();
            if (!preLatest || !this.isRecoverableJournal(preLatest) || preLatest.mode !== 'cardio' || (expectedRunId && preLatest.cardio?.runId !== expectedRunId)) {
                window.toast?.show?.('原训练会话已结束或失效，无需恢复', 'info');
                return false;
            }
            const acq = await window.workoutTabLock.acquire(lockRunId, { force: !!options.forceTakeover });
            if (!acq?.ok) {
                if (acq?.reason === 'already-finalized' && !this.isForeignSessionProtected()) {
                    this.clear();
                }
                const msg = acq?.reason === 'atomic-lock-unsupported'
                    ? (acq.error || '当前浏览器不支持安全的多标签训练互斥控制，无法恢复训练')
                    : (acq?.reason === 'already-finalized' ? '该训练会话已在其他标签页完成' : '未能获取训练控制权，训练仍在原标签页运行');
                window.toast?.show?.(msg, acq?.reason === 'atomic-lock-unsupported' ? 'error' : 'info');
                return false;
            }
            const latest = this.readJournal();
            if (!latest || !this.isRecoverableJournal(latest) || latest.mode !== 'cardio' || (expectedRunId && latest.cardio?.runId !== expectedRunId)) {
                window.workoutTabLock?.release?.({ reason: 'stale-journal-aborted' });
                window.toast?.show?.('原训练会话已结束或失效，无需恢复', 'info');
                return false;
            }
            const activeRunId = latest.cardio?.runId || lockRunId;
            if (window.workoutTabLock?.isFinalized?.(activeRunId) || await window.workoutTabLock?.isFinalizedAsync?.(activeRunId)) {
                window.workoutTabLock?.release?.({ reason: 'already-finalized' });
                if (!this.isForeignSessionProtected()) this.clear();
                window.toast?.show?.('该训练会话已在其他标签页完成', 'info');
                return false;
            }
            if (!window.workoutTabLock?.hasOwnership?.()) {
                return false;
            }
            return this._applyRestoredCardio(latest, activeRunId);
        } finally {
            this._restoring = false;
        }
    },

    restoreCardio(snapshot, options = {}) {
        if (this.readPendingSettlement()) return false;
        if (typeof window !== 'undefined' && window.workoutTabLock?.acquire) {
            return this.restoreCardioAsync(snapshot, options);
        }
        return this._applyRestoredCardio(snapshot, snapshot?.cardio?.runId || '');
    },

    _applyRestoredStrength(snapshot, { lockAcquired = false, runId = '' } = {}) {
        workout.setMode('strength');
        workout._legacyRunId = (!snapshot?.trainingRuntime && runId) ? String(runId) : '';
        workout._lastLegacyRunId = workout._legacyRunId || '';
        workout.isPlaying = true;
        workout.isPaused = !!snapshot.isPaused;
        workout.totalSec = Number(snapshot.totalSec || 0);
        workout.updateStateClasses();
        document.getElementById('playIcon').innerText = workout.isPaused ? 'play_arrow' : 'pause';
        document.getElementById('stopBtn').classList.remove('hidden');
        workout.keepAudioAlive();
        workout.initBackGuard();
        workout.acquireWakeLock();
        workout.setupMediaSession();
        clearInterval(workout.sessionInt);
        workout._sessionLastTick = Date.now();
        workout.sessionInt = setInterval(() => {
            if (!workout.isPlaying || (typeof window !== 'undefined' && ((window.workoutTabLock && !window.workoutTabLock.hasOwnership?.()) || (window.trainingRuntime?.hasActiveSession?.() && !window.trainingRuntime.hasOwnership?.())))) {
                clearInterval(workout.sessionInt);
                workout.sessionInt = null;
                return;
            }
            if (workout.isPaused) {
                workout._sessionLastTick = Date.now();
                return;
            }
            const now = Date.now();
            const delta = Math.max(0, Math.floor((now - Number(workout._sessionLastTick || now)) / 1000));
            if (delta <= 0) return;
            workout._sessionLastTick = Number(workout._sessionLastTick || now) + delta * 1000;
            workout.totalSec += delta;
            workout.updateUI();
        }, 1000);
        workout._lastActiveAt = new Date(snapshot.updatedAt || Date.now()).getTime();
        if (snapshot.planContext) {
            workout.planContext = snapshot.planContext;
            if (typeof window !== 'undefined' && window.data) {
                window.data.activeRun = JSON.parse(JSON.stringify(snapshot.planContext));
            }
        }
        if (snapshot.activeWorkoutIntentFilter && typeof window !== 'undefined' && window.data) {
            window.data._activeWorkoutIntentFilter = snapshot.activeWorkoutIntentFilter;
        }
        if (snapshot.currentPlanSessionId && typeof window !== 'undefined' && window.data) {
            window.data._currentPlanSessionId = snapshot.currentPlanSessionId;
        }
        if (snapshot.currentPlanSessionPlanId && typeof window !== 'undefined' && window.data) {
            window.data._currentPlanSessionPlanId = snapshot.currentPlanSessionPlanId;
        }
        if (snapshot.workoutActionsSnapshot && Array.isArray(snapshot.workoutActionsSnapshot)) {
            workout._workoutActionsSnapshot = snapshot.workoutActionsSnapshot;
        }
        workoutEngine.restore(snapshot.strength, snapshot.labels, snapshot.updatedAt);
        if (snapshot.trainingRuntime) {
            window.trainingRuntime?.restoreSession?.(snapshot.trainingRuntime, { lockAlreadyAcquired: lockAcquired });
        }
        this.compensateElapsed();
        if (typeof window !== 'undefined' && window.data?.updatePlanWorkoutBanner) {
            window.data.updatePlanWorkoutBanner();
        }
        workout.showToast('已恢复未完成的力量训练');
        return true;
    },

    async restoreStrengthAsync(snapshot, options = {}) {
        if (workout.isPlaying || this._restoring) return false;
        this._restoring = true;
        let acquiredLockHere = false;
        let appliedOk = false;
        const rt = snapshot?.trainingRuntime;
        const hasRuntimeSession = Boolean(rt && Array.isArray(rt.phases));
        const expectedRunId = hasRuntimeSession
            ? String(rt.runId || '')
            : this.getStrengthJournalId(snapshot);
        const releaseAcquiredLock = (reason) => {
            if (hasRuntimeSession && window.trainingRuntime?.releaseTabLock) {
                window.trainingRuntime.releaseTabLock({ reason });
            } else {
                window.workoutTabLock?.release?.({ reason });
            }
        };
        const isRunFinalized = async (id) => Boolean(id && (
            window.trainingRuntime?.isFinalized?.(id)
            || window.workoutTabLock?.isFinalized?.(id)
            || await window.workoutTabLock?.isFinalizedAsync?.(id)
        ));
        const matchesSnapshot = (candidate) => {
            if (!candidate || !this.isRecoverableJournal(candidate) || candidate.mode !== 'strength') return false;
            if (hasRuntimeSession) {
                return !expectedRunId || candidate.trainingRuntime?.runId === expectedRunId;
            }
            if (candidate.trainingRuntime && Array.isArray(candidate.trainingRuntime.phases)) return false;
            return !expectedRunId || this.getStrengthJournalId(candidate) === expectedRunId;
        };
        try {
            if (await isRunFinalized(expectedRunId)) {
                if (!this.isForeignSessionProtected()) this.clear();
                window.toast?.show?.('该训练会话已在其他标签页完成', 'info');
                return false;
            }
            const preLatest = this.readJournal();
            if (!matchesSnapshot(preLatest)) {
                window.toast?.show?.('原训练会话已结束或失效，无需恢复', 'info');
                return false;
            }
            const acq = hasRuntimeSession && window.trainingRuntime?.acquireForRestore
                ? await window.trainingRuntime.acquireForRestore(rt, { force: !!options.forceTakeover })
                : await window.workoutTabLock.acquire(expectedRunId, { force: !!options.forceTakeover });
            if (!acq?.ok) {
                if (acq?.reason === 'already-finalized' && !this.isForeignSessionProtected()) {
                    this.clear();
                }
                const msg = acq?.reason === 'atomic-lock-unsupported'
                    ? (acq.error || '当前浏览器不支持安全的多标签训练互斥控制，无法恢复训练')
                    : (acq?.reason === 'already-finalized' ? '该训练会话已在其他标签页完成' : '未能获取训练控制权，训练仍在原标签页运行');
                window.toast?.show?.(msg, acq?.reason === 'atomic-lock-unsupported' ? 'error' : 'info');
                return false;
            }
            acquiredLockHere = true;
            const latest = this.readJournal();
            if (!matchesSnapshot(latest)) {
                releaseAcquiredLock('stale-journal-aborted');
                acquiredLockHere = false;
                window.toast?.show?.('原训练会话已结束或失效，无需恢复', 'info');
                return false;
            }
            const activeRunId = hasRuntimeSession
                ? (latest?.trainingRuntime?.runId || expectedRunId)
                : this.getStrengthJournalId(latest);
            if (await isRunFinalized(activeRunId)) {
                releaseAcquiredLock('already-finalized');
                acquiredLockHere = false;
                if (!this.isForeignSessionProtected()) this.clear();
                window.toast?.show?.('该训练会话已在其他标签页完成', 'info');
                return false;
            }
            const stillOwned = hasRuntimeSession && window.trainingRuntime?.hasOwnership
                ? window.trainingRuntime.hasOwnership()
                : window.workoutTabLock?.hasOwnership?.();
            if (!stillOwned) {
                return false;
            }
            appliedOk = this._applyRestoredStrength(latest, { lockAcquired: true, runId: activeRunId });
            return appliedOk;
        } finally {
            if (!appliedOk && acquiredLockHere && window.workoutTabLock?.hasOwnership?.()) {
                releaseAcquiredLock('restore-aborted');
            }
            this._restoring = false;
            if (appliedOk && workout.isPlaying) {
                this.markActive();
            }
        }
    },

    restoreStrength(snapshot, options = {}) {
        if (this.readPendingSettlement()) return false;
        if (typeof window !== 'undefined' && (window.workoutTabLock?.acquire || (snapshot?.trainingRuntime && window.trainingRuntime?.acquireForRestore))) {
            return this.restoreStrengthAsync(snapshot, options);
        }
        return this._applyRestoredStrength(snapshot, { lockAcquired: false });
    }
};

if (typeof window !== 'undefined') window.workoutState = workoutState;
