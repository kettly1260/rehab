// @ts-nocheck
const cardio = {
    types: window.cardioPure?.cardioTypes || {},
    isRunning: false,
    isPaused: false,
    seconds: 0,
    timer: null,
    targetAnnounced: false,
    runId: '',
    _lastRunId: '',
    _pendingFinalizeRunId: '',
    _isStarting: false,
    _isSavingEdit: false,

    typeCatalog() {
        return window.cardioPure.normalizeCardioCatalog(data.cardioTypeOptionsFromLibrary?.() || {});
    },

    syncTypeSelect(select, selectedValue = '') {
        if (!select) return;
        const catalog = this.typeCatalog();
        const current = selectedValue || select.value || 'walk';
        select.textContent = '';
        Object.entries(catalog).forEach(([type, info]) => {
            const option = document.createElement('option');
            option.value = type;
            option.textContent = `${info.name} ${info.met} MET`;
            select.appendChild(option);
        });
        select.value = catalog[current] ? current : 'walk';
    },

    refreshTypeSelectors() {
        this.syncTypeSelect(document.getElementById('cardioType'), data.db.cardio?.type || 'walk');
        this.syncTypeSelect(document.getElementById('cardioEditType'), document.getElementById('cardioEditType')?.value || 'walk');
    },

    initUI() {
        const cfg = data.db.cardio || {};
        this.refreshTypeSelectors();
        document.getElementById('cardioType').value = this.typeCatalog()[cfg.type] ? cfg.type : 'walk';
        document.getElementById('cardioWeight').value = cfg.weight || 70;
        document.getElementById('cardioTarget').value = cfg.target || 30;
        this.updatePlan();
    },

    currentPlan() {
        const type = document.getElementById('cardioType').value;
        const weight = parseFloat(document.getElementById('cardioWeight').value) || 70;
        const target = parseInt(document.getElementById('cardioTarget').value) || 30;
        return window.cardioPure.normalizeCardioPlan({ type, weight, target }, this.typeCatalog());
    },

    updatePlan() {
        const plan = this.currentPlan();
        const next = { type: plan.type, weight: plan.weight, target: plan.target };
        const previous = data.db.cardio;
        if (!previous || Object.keys(previous).length !== 3 || Object.keys(next).some(key => previous[key] !== next[key])) {
            data.db.cardio = next;
            data.save({ render: false });
        }
        if (workout.mode === 'cardio') {
            document.getElementById('subText').innerText = `${plan.name} · ${plan.weight}kg · ${plan.met} MET`;
            document.getElementById('curSet').innerText = plan.met;
            document.getElementById('curRep').innerText = plan.target;
            this.updateUI();
        }
    },

    calories(seconds = this.seconds) {
        return window.cardioPure.calcCaloriesForSeconds(this.currentPlan(), seconds);
    },

    async toggle() {
        if (!this.isRunning && window.workoutState?.readPendingSettlement?.()) return window.workoutState.retryPendingSettlement();
        if (!this.isRunning) {
            if (this._isStarting) return;
            window.workoutVoice?.unlockAudio?.();
            const runId = `cardio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
            const lockApi = typeof window !== 'undefined' ? window.workoutTabLock : null;
            if (lockApi?.acquire) {
                this._isStarting = true;
                let lockRes = null;
                try {
                    lockRes = await lockApi.acquire(runId, { force: false });
                    if (!lockRes?.ok) {
                        if (lockRes?.reason === 'atomic-lock-unsupported') {
                            window.toast?.show?.(lockRes.error || '当前浏览器不支持安全的多标签训练互斥控制，已禁止启动训练', 'error');
                            return;
                        }
                        const takeOver = typeof confirm === 'function'
                            ? confirm('检测到另一个标签页正在执行训练，是否接管并在此标签页开始？原标签页将自动暂停并让出控制权。')
                            : false;
                        if (!takeOver) {
                            window.toast?.show?.('已有其他标签页正在执行训练', 'info');
                            return;
                        }
                        lockRes = await lockApi.acquire(runId, { force: true });
                        if (!lockRes?.ok) {
                            window.toast?.show?.(
                                lockRes?.error || '未能获取训练控制权，请重试',
                                lockRes?.reason === 'atomic-lock-unsupported' ? 'error' : 'info'
                            );
                            return;
                        }
                    }
                    if (!lockApi.hasOwnership?.()) return;
                } finally {
                    this._isStarting = false;
                }
            }
            this.runId = runId;
            this._lastRunId = runId;
            this._pendingFinalizeRunId = '';
            this.isRunning = true;
            this.isPaused = false;
            this.seconds = 0;
            this.targetAnnounced = false;
            workout.isPlaying = true;
            workout.isPaused = false;
            workout.totalSec = 0;
            workout._runToken = (workout._runToken || 0) + 1;
            const currentRunToken = workout._runToken;
            this._runToken = currentRunToken;
            this.updatePlan();
            void Promise.resolve(workout.acquireWakeLock()).catch(error => window.errorBus?.report?.('workout.wakelock', error));
            if (!this.isRunning || !workout.isPlaying || workout._runToken !== currentRunToken || (lockApi && !lockApi.hasOwnership?.())) return;
            workout.setupMediaSession();
            workout.keepAudioAlive();
            workout.initBackGuard();
            workout.updateStateClasses();
            document.body.classList.add('is-cardio');
            document.getElementById('statusText').innerText = 'CARDIO';
            document.getElementById('playIcon').innerText = 'pause';
            document.getElementById('stopBtn').classList.remove('hidden');
            this.speak(`${this.currentPlan().name}开始`);
            clearInterval(this.timer);
            this.timer = setInterval(() => this.tick(), 1000);
            if (window.workoutState) workoutState.markActive();
            return;
        }
        workout.setTrainingPaused(!this.isPaused);
    },

    tick() {
        const lockApi = typeof window !== 'undefined' ? window.workoutTabLock : null;
        if (lockApi && !lockApi.hasOwnership?.()) {
            this.haltForYield();
            return;
        }
        if (!this.isRunning || this.isPaused || !workout.isPlaying || workout._runToken !== this._runToken) return;
        this.seconds++;
        workout.totalSec = this.seconds;
        this.updateUI();
        if (window.cardioPure.shouldAnnounceTarget({ seconds: this.seconds, target: this.currentPlan().target, targetAnnounced: this.targetAnnounced })) {
            this.targetAnnounced = true;
            this.speak('有氧目标完成');
        }
    },

    updateUI() {
        document.getElementById('mainTime').innerText = window.cardioPure.formatDurationParts(this.seconds).label;
        document.getElementById('sessionTime').innerText = `${Math.round(this.calories())} kcal`;
        workout.renderPip();
        if (this.isRunning && workout.isPlaying) {
            workout._lastActiveAt = Date.now();
            if (window.workoutState) workoutState.markActive();
        }
    },

    async stop() {
        if (!this.isRunning) return;
        const lockApi = typeof window !== 'undefined' ? window.workoutTabLock : null;
        if (lockApi?.isYielded?.()) {
            this.haltForYield();
            return;
        }
        if (lockApi && lockApi.verify && !lockApi.verify({ allowSelfReclaim: false })) {
            lockApi.triggerYield?.('lost-before-stop');
            return;
        }
        if (!confirm('结束有氧训练？')) return;
        if (!window.cardioPure.shouldSaveCardioSession(this.seconds)) {
            this.reset();
            alert('有氧时间低于20秒，无法保存记录');
            return;
        }
        const plan = this.currentPlan();
        const duration = this.seconds;
        const calories = this.calories(duration);
        this._pendingFinalizeRunId = this.runId || this._lastRunId || data.generateRecordId('cardio-finalize');
        const entry = { version: 1, kind: 'cardio', runId: this._pendingFinalizeRunId,
            generation: window.workoutState.settlementGeneration(), editor: { plan, duration, calories } };
        const journalReady = window.workoutState.writePendingSettlement(entry);
        this.reset();
        this.showEditModal(plan, duration, calories);
        if (!journalReady) window.workoutState.journalFailureNotice();
    },

    showEditModal(plan, duration, calories) {
        const modal = document.getElementById('cardioEditModal');
        const min = Math.floor(duration / 60);
        const sec = duration % 60;
        this.syncTypeSelect(document.getElementById('cardioEditType'), plan.type);
        document.getElementById('cardioEditType').value = plan.type;
        document.getElementById('cardioEditMin').value = min;
        document.getElementById('cardioEditSec').value = sec;
        document.getElementById('cardioEditWeight').value = plan.weight;
        document.getElementById('cardioEditTarget').value = plan.target;
        document.getElementById('cardioEditCal').value = Math.round(calories);
        window.loadAppCss?.('65-tide-cardio').catch(error => window.errorBus?.report?.('workout.cardio.css', error));
        const fields = modal.querySelector?.('details');
        if (fields) fields.open = false;
        modal.setAttribute('aria-hidden', 'false');
        if (!modal.open) modal.showModal?.();
        window.navStack?.open?.('modal', 'cardioEditModal', () => this.closeEditModalInternal());
        this._editOriginalDuration = duration;
        this._editOriginalCalories = calories;
        this.updateEditCalories();
        this.updateDiscardAction();
    },

    updateDiscardAction() {
        const button = document.getElementById('cardioEditModal')?.querySelector?.('.tw-discard');
        if (!button) return;
        const submitted = !!window.workoutState?.readPendingSettlement?.()?.record;
        button.textContent = submitted ? '暂不保存' : '放弃本次有氧';
    },

    discardCardioEdit() {
        return window.workoutState.runSettlement('discardCardioEditImpl');
    },

    closeEditModal() {
        if (!window.navStack?.requestClose?.('modal', 'cardioEditModal')) this.closeEditModalInternal();
    },

    closeEditModalInternal() {
        const modal = document.getElementById('cardioEditModal');
        modal.close?.();
        modal.setAttribute('aria-hidden', 'true');
        if (document.getElementById('workout')?.classList?.contains?.('active')) document.getElementById('playBtn')?.focus?.({ preventScroll: true });
        return true;
    },

    updateEditCalories() {
        const type = document.getElementById('cardioEditType').value;
        const weight = parseFloat(document.getElementById('cardioEditWeight').value) || 70;
        const min = parseInt(document.getElementById('cardioEditMin').value) || 0;
        const sec = parseInt(document.getElementById('cardioEditSec').value) || 0;
        const totalSec = min * 60 + sec;
        const cal = window.cardioPure.calcCaloriesForSeconds({ type, weight, target: 1 }, totalSec, this.typeCatalog());
        document.getElementById('cardioEditCal').value = Math.round(cal);
    },

    async saveCardioEdit() {
        if (this._isSavingEdit) return;
        this._isSavingEdit = true;
        try {
            const type = document.getElementById('cardioEditType').value;
            const min = parseInt(document.getElementById('cardioEditMin').value) || 0;
            const sec = parseInt(document.getElementById('cardioEditSec').value) || 0;
            const weight = parseFloat(document.getElementById('cardioEditWeight').value) || 70;
            const target = parseInt(document.getElementById('cardioEditTarget').value) || 0;
            const calories = parseInt(document.getElementById('cardioEditCal').value) || 0;
            const plan = window.cardioPure.normalizeCardioPlan({ type, weight, target }, this.typeCatalog());
            const duration = min * 60 + sec;
            if (!window.cardioPure.shouldSaveCardioSession(duration)) {
                alert('有氧时间低于20秒，无法保存');
                return;
            }
            const finalizeId = this._pendingFinalizeRunId || this._lastRunId || data.generateRecordId('cardio-finalize');
            const pending = window.workoutState.readPendingSettlement();
            if (pending && pending.runId !== finalizeId) {
                window.workoutState.pendingSettlementNotice('另一项训练结算尚未保存，请先处理。');
                return;
            }
            const lock = window.workoutTabLock;
            if (lock && (!lock.hasOwnership?.() || lock.readTabLock?.()?.runId !== finalizeId)) {
                const claim = await lock.acquire(finalizeId, { force: false });
                if (!claim?.ok || !lock.hasOwnership?.()) {
                    window.toast?.show?.('另一标签页正在训练或结算，请稍后重试。', 'info');
                    return;
                }
            }
            const existing = window.workoutState.readPendingSettlement();
            if (existing && existing.runId !== finalizeId) {
                lock?.release?.({ reason: 'settlement-pending' });
                return;
            }
            const record = window.cardioPure.buildCardioHistoryRecord({
                id: existing?.record?.id || data.generateRecordId('history'),
                now: Date.now(),
                dayKey: data.logicalDateKey(),
                plan,
                duration,
                calories
            });
            record.finalizeId = finalizeId;
            const entry = { version: 1, kind: 'cardio', runId: finalizeId,
                generation: existing?.generation ?? window.workoutState.settlementGeneration(),
                editor: { plan, duration, calories }, record };
            this._pendingFinalizeRunId = finalizeId;
            if (!window.workoutState.writePendingSettlement(entry)) {
                window.workoutState.journalFailureNotice();
                lock?.release?.({ reason: 'settlement-pending' });
                return;
            }
            this.updateDiscardAction();
            await window.workoutState.commitPendingSettlement(entry);
        } finally {
            this._isSavingEdit = false;
        }
    },

    reset() {
        clearInterval(this.timer);
        this.timer = null;
        this.isRunning = false;
        this.isPaused = false;
        this._isStarting = false;
        this.runId = '';
        this.seconds = 0;
        this.targetAnnounced = false;
        workout.isPlaying = false;
        workout.isPaused = false;
        workout.totalSec = 0;
        clearInterval(workout._speechWatchdog); clearInterval(workout._audioKeepAliveInt);
        workout._speechWatchdog = null; workout._audioKeepAliveInt = null;
        workout.closePip();
        workout.cancelTrainingSpeech?.();
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
        workout.releaseWakeLock();
        document.body.classList.remove('is-cardio', 'is-cardio-paused');
        workout.updateStateClasses();
        document.getElementById('playIcon').innerText = 'play_arrow';
        document.getElementById('stopBtn').classList.add('hidden');
        workout.resetMainPanel();
        if (window.workoutState && !window.workoutState.isForeignSessionProtected?.()) workoutState.clear();
        window.workoutTabLock?.release?.({ reason: 'cardio-reset' });
    },

    speak(text) {
        workout.playCue?.('normal');
        try {
            const rate = parseFloat(data.db.rate || 1.1);
            if (typeof window.workoutVoice?.speak === 'function') {
                void Promise.resolve(window.workoutVoice.speak(text, { rate })).catch(() => {});
                return;
            }
            const synth = window.speechSynthesis;
            if (typeof synth?.speak !== 'function' || typeof window.SpeechSynthesisUtterance !== 'function') return;
            synth.cancel?.();
            const u = new window.SpeechSynthesisUtterance(text);
            u.lang = 'zh-CN';
            u.rate = rate;
            u.volume = 1;
            u.pitch = 1.05;
            synth.speak(u);
        } catch {}
    },

    haltForYield() {
        clearInterval(this.timer);
        this.timer = null;
        if (this.runId) this._lastRunId = this.runId;
        this.runId = '';
        this._isStarting = false;
        this.isRunning = false;
        this.isPaused = false;
        if (typeof document !== 'undefined') {
            document.body?.classList?.remove?.('is-cardio', 'is-cardio-paused');
        }
    }
};

if (typeof window !== 'undefined') window.cardio = cardio;
