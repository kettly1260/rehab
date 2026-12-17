// @ts-nocheck
const workoutEngine = {
    state: null,
    skipOverride: null,
    _runToken: 0,
    get supportsCanonicalIntent() { return window.trainingRuntime?.supportsCanonicalIntent === true; },

    actionKind(action = {}) {
        const text = [action.nature, action.category, action.type, action.phase, action.name].join(' ');
        if (/stretch|cooldown|release|拉伸|放松|伸展/i.test(text)) return 'stretch';
        return action.prescriptionActionId || action.sourceRef?.kind === 'prescription'
            || /recover|rehab|mobility|康复|活动度|激活/i.test(text) ? 'recovery' : 'strength';
    },

    filterFreeDraft(draft, actions, intent) {
        if (draft?.context?.kind !== 'free' || draft.deletedAt || !Array.isArray(draft.items) || !Array.isArray(actions) || !actions.length
            || (draft.blocks != null && !Array.isArray(draft.blocks))
            || actions.some(a => !a || this.actionKind(a) !== intent)) return null;
        const byId = new Map();
        const put = (id, item) => byId.set(id, byId.has(id) ? null : item);
        for (const item of draft.items) {
            if (!item?.itemId || item.deleted || item.deletedAt) continue;
            put(item.itemId, item);
            const { kind, sourceItemId } = item.sourceRef || {};
            // Only the original free-queue migration creates this trusted alias.
            if (sourceItemId && ['manual', 'routine', 'prescription'].includes(kind)
                && item.itemId === window.trainingDosePure.createStableId('item', 'free:' + sourceItemId)) put(sourceItemId, item);
        }
        const items = actions.map(a => {
            const id = a.itemId || a.id;
            const item = byId.get(id);
            if (!item || item.name !== a.name || (a.itemId && a.id && byId.get(a.id) !== item)) return;
            const kind = a.prescriptionActionId ? 'prescription' : a.sourceActionId ? 'routine' : 'manual';
            return item.itemId === id || item.sourceRef?.kind === kind ? item : undefined;
        });
        const ids = new Set(items.map(it => it?.itemId));
        if (ids.has(undefined) || ids.size !== items.length
            || draft.items.filter(it => ids.has(it?.itemId)).some((it, i) => it !== items[i])) return null;
        const blocks = (draft.blocks || []).filter(b => b?.itemIds?.some(id => ids.has(id)));
        // Do not silently cut a circuit or drop its prescribed rest/rounds.
        return blocks.some(b => b.itemIds.some(id => !ids.has(id))) ? null : { ...draft, items, blocks };
    },

    async prepareFreeIntent(select, stillCurrent) {
        const mismatch = { code: 'free_intent_mismatch', error: '当前筛选与训练草稿不一致，请刷新并核对清单后重试。本次未启动训练。' };
        const rxError = '处方已更新，请刷新并核对。本次未启动训练。';
        const draft = select();
        if (!draft) return mismatch;
        const { data } = window;
        try {
            const revision = data.aiPrescriptionRevision();
            const snapshot = JSON.stringify(draft);
            const verify = async () => {
                if (!await this.freeRxCurrent(data, draft, revision)) return rxError;
                return !stillCurrent?.() || JSON.stringify(select()) !== snapshot ? mismatch.error : '';
            };
            const error = await verify();
            return error ? { error } : { draft, verify };
        } catch { return { error: rxError }; }
    },

    async freeRxCurrent(data, draft, revision) {
        if (await data.checkAiPrescriptionRevision(revision)) return false;
        const { planPolicy: policy, trainingDosePure: dose } = window;
        const ctx = policy.buildPlanPolicyContext({ db: { health: data.db.health }, targetDate: data.logicalDateKey?.() });
        return draft.items.every(item => {
            const id = item.prescriptionActionId || item.sourceRef?.prescriptionActionId;
            const rx = policy.resolvePrescriptionAction(ctx, { ...item, prescriptionActionId: id });
            if (!rx) return !id && item.sourceRef?.kind !== 'prescription';
            if (rx.executionPolicy === 'hard_block' || (id && rx.prescriptionActionId !== id)) return false;
            return !rx.requiresUserConfirm || dose.evaluateItemRiskAcknowledgement({
                ...item, policy: { ...item.policy, riskConfirmRequired: true }
            }, data.db.rehabPolicy).acknowledged;
        });
    },

    isRunActive(runToken) {
        return (
            typeof workout !== 'undefined' &&
            !!workout.isPlaying &&
            !!this.state &&
            this._runToken === runToken &&
            this.state._runToken === runToken &&
            !(typeof window !== 'undefined' && window.workoutTabLock && !window.workoutTabLock.hasOwnership?.())
        );
    },

    currentActions() {
        if (typeof workout !== 'undefined' && workout?.isPlaying && Array.isArray(workout._workoutActionsSnapshot) && workout._workoutActionsSnapshot.length > 0) {
            return workout._workoutActionsSnapshot;
        }
        const list = (data._planActions ? data._planActions() : data.activeRecords(data.db.actions || [])).filter(a => !a.libOnly);
        const filter = data._activeWorkoutIntentFilter;
        return !window.workout?.planContext && !data.activeRun && ['strength', 'recovery', 'stretch'].includes(filter)
            ? list.filter(a => !a.deletedAt && this.actionKind(a) === filter) : list;
    },

    createInitialState() {
        return {
            actionIndex: 0,
            setIndex: 0,
            sideIndex: 0,
            repIndex: 0,
            phase: 'intro',
            phaseLeft: null,
            phaseSub: '',
            phaseStatus: '',
            activeAction: null,
            _runToken: this._runToken || 0
        };
    },

    snapshot() {
        return this.state ? JSON.parse(JSON.stringify(this.state)) : null;
    },

    panelLabelFor(phase = this.state?.phase || '') {
        const actions = this.currentActions();
        const action = this.state?.activeAction || actions[this.state?.actionIndex || 0] || null;
        const nextAction = actions[(this.state?.actionIndex || 0) + 1] || null;
        const actionName = action?.name || '当前动作';
        const nextName = nextAction?.name || '下一项';
        const setNo = Number(this.state?.setIndex || 0) + 1;
        const repNo = Number(this.state?.repIndex || 0) + 1;
        const side = action?.isAlt ? (this.state?.sideIndex === 1 ? '右侧' : '左侧') : '';
        const prefix = side ? `${side} · ` : '';
        switch (phase) {
            case 'intro':
                return { statusText: 'NEXT', subText: actionName };
            case 'announceSet':
                return { statusText: 'SET', subText: `${prefix}${actionName} · 第 ${setNo} 组` };
            case 'announceRep':
                return { statusText: 'READY', subText: `${prefix}${actionName} · 第 ${repNo} 次` };
            case 'hold':
                return { statusText: 'HOLD', subText: `${prefix}${actionName}` };
            case 'restAfterRep':
            case 'repRest':
                return { statusText: 'REST', subText: `${actionName} · 次间休息` };
            case 'afterReps':
                return { statusText: 'DONE', subText: `${actionName} · 本组完成` };
            case 'switchRest':
            case 'switchSide':
                return { statusText: 'SWITCH', subText: `${actionName} · 准备换边` };
            case 'setRest':
            case 'nextSet':
                return { statusText: 'SET REST', subText: `${actionName} · 组间休息` };
            case 'actionBreak':
                return { statusText: 'BREAK', subText: nextAction ? `下一项：${nextName}` : `${actionName} · 已完成` };
            case 'completed':
                return { statusText: 'DONE', subText: nextAction ? `下一项：${nextName}` : '本轮训练完成' };
            default:
                return { statusText: this.state?.phaseStatus || 'READY', subText: actionName };
        }
    },

    syncPanelLabels(phase = this.state?.phase || '') {
        const labels = this.panelLabelFor(phase);
        const statusEl = document.getElementById('statusText');
        const subEl = document.getElementById('subText');
        if (statusEl && labels.statusText) statusEl.innerText = labels.statusText;
        if (subEl && labels.subText) subEl.innerText = labels.subText;
    },

    transition(phase, patch = {}, runToken = this._runToken) {
        if (!this.state || (runToken != null && !this.isRunActive(runToken))) return false;
        const previousPhase = this.state.phase || '';
        Object.assign(this.state, patch, { phase });
        this.syncPanelLabels(phase);
        if (window.workoutState) workoutState.markActive();
        if (previousPhase !== phase) {
            window.errorBus?.event?.('workout.engine', 'phase', {
                from: previousPhase,
                to: phase,
                actionIndex: this.state.actionIndex,
                setIndex: this.state.setIndex,
                repIndex: this.state.repIndex,
                sideIndex: this.state.sideIndex,
                hasPhaseLeft: Number.isFinite(this.state.phaseLeft)
            });
        }
        try {
            window.dispatchEvent(new CustomEvent('workout:state', {
                detail: {
                    status: workout.isPlaying ? (workout.isPaused ? 'paused' : 'playing') : 'idle',
                    phase,
                    action: this.state.activeAction,
                    set: this.state.setIndex,
                    rep: this.state.repIndex,
                    statusText: this.state.phaseStatus
                }
            }));
        } catch {}
    },

    applySkipOverride(runToken = this._runToken) {
        if (!this.skipOverride || !this.isRunActive(runToken)) return false;
        const { phase, patch } = this.skipOverride;
        this.skipOverride = null;
        this.transition(phase, patch, runToken);
        return true;
    },

    nextPhaseAfterCount(phase) {
        return {
            hold: 'restAfterRep',
            repRest: 'announceRep',
            switchRest: 'switchSide',
            setRest: 'nextSet',
            actionBreak: 'completed'
        }[phase] || null;
    },

    restSeconds(action, key) {
        const value = Number(action?.[key]);
        return Number.isFinite(value) ? Math.max(0, value) : 0;
    },

    skipTarget() {
        if (!this.state) return null;
        const action = this.state.activeAction || this.currentActions()[this.state.actionIndex];
        const nextSetIndex = this.state.setIndex + 1;
        switch (this.state.phase) {
            case 'intro': return { phase: 'announceSet' };
            case 'announceSet': return { phase: 'announceRep' };
            case 'announceRep': return { phase: 'hold' };
            case 'hold': return { phase: 'restAfterRep' };
            case 'restAfterRep':
                if (this.state.repIndex + 1 < (action?.reps || 0)) return { phase: 'announceRep', patch: { repIndex: this.state.repIndex + 1 } };
                return { phase: 'afterReps', patch: { repIndex: this.state.repIndex + 1 } };
            case 'repRest': return { phase: 'announceRep' };
            case 'afterReps':
                if (action?.isAlt && this.state.sideIndex === 0) return { phase: 'switchSide', patch: { sideIndex: 1, repIndex: 0 } };
                if (nextSetIndex < (action?.sets || 0)) return { phase: 'announceSet', patch: { setIndex: nextSetIndex, sideIndex: 0, repIndex: 0 } };
                return { phase: 'completed', patch: { setIndex: nextSetIndex, sideIndex: 0, repIndex: 0 } };
            case 'switchRest': return { phase: 'switchSide' };
            case 'switchSide': return { phase: 'announceSet' };
            case 'setRest': return { phase: 'nextSet' };
            case 'nextSet': return { phase: 'announceSet' };
            case 'actionBreak': return { phase: 'completed' };
            default: return null;
        }
    },

    skipCurrentPhase() {
        if (window.trainingRuntime?.hasActiveSession?.()) {
            return window.trainingRuntime.skipCurrentPhase();
        }
        const target = this.skipTarget();
        if (!target) return false;
        window.errorBus?.event?.('workout.engine', 'skipTarget', { from: this.state?.phase || '', to: target.phase || '' });
        this.skipOverride = {
            phase: target.phase,
            patch: {
                phaseLeft: null,
                phaseSub: '',
                phaseStatus: '',
                ...(target.patch || {})
            }
        };
        workout.abortCurrentPhaseWait?.();
        return true;
    },

    async start(token, scopedSession) {
        if (scopedSession && window.trainingRuntime?.getSession?.() !== scopedSession) return;
        if (!token || token !== this._runToken || !this.state) {
            this._runToken = (this._runToken || 0) + 1;
            if (typeof workout !== 'undefined') workout._runToken = this._runToken;
            this.state = this.createInitialState();
            this.state._runToken = this._runToken;
        }
        const runToken = this._runToken;
        const firstAction = this.currentActions()[0] || null;
        window.errorBus?.event?.('workout.engine', 'start', { actionCount: this.currentActions().length, hasFirstAction: !!firstAction });
        if (firstAction) {
            this.state.activeAction = JSON.parse(JSON.stringify(firstAction));
            this.syncPanelLabels('intro');
        }
        if (window.trainingRuntime?.hasActiveSession?.()) {
            if (!window.trainingRuntime.hasOwnership?.()) {
                if (typeof workout !== 'undefined') {
                    workout.isPlaying = false;
                    workout.isPaused = false;
                    clearInterval(workout.sessionInt);
                    workout.sessionInt = null;
                    workout.updateStateClasses?.();
                }
                return;
            }
            await window.trainingRuntime.runSessionLoop(runToken);
            return;
        }
        if (window.trainingRuntime?.prepareSession) {
            const prep = await window.trainingRuntime.prepareSession(this.currentActions(), {
                planContext: (typeof workout !== 'undefined' && workout.planContext) || window.data?.activeRun || null
            });
            if (prep?.error) {
                if (typeof workout !== 'undefined') {
                    workout.isPlaying = false;
                    workout.isPaused = false;
                    clearInterval(workout.sessionInt);
                    workout.sessionInt = null;
                    workout.updateStateClasses?.();
                }
                return;
            }
            if (prep?.ok) {
                await window.trainingRuntime.runSessionLoop(runToken);
                return;
            }
        }
        await this.run(runToken);
    },

    async run(runToken = this._runToken) {
        if (window.trainingRuntime?.hasActiveSession?.()) {
            return window.trainingRuntime.runSessionLoop(runToken);
        }
        const actions = this.currentActions();
        while (this.isRunActive(runToken) && this.state.actionIndex < actions.length) {
            const action = actions[this.state.actionIndex];
            this.state.activeAction = JSON.parse(JSON.stringify(action));
            if (window.workoutState) workoutState.markActive();
            await this.stepAction(action, runToken);
            if (!this.isRunActive(runToken)) return;
            if (this.state.phase === 'completed') {
                this.state.actionIndex++;
                this.state.setIndex = 0;
                this.state.sideIndex = 0;
                this.state.repIndex = 0;
                this.state.phase = 'intro';
            }
        }
        if (this.isRunActive(runToken)) workout.finish();
    },

    async stepAction(action, runToken = this._runToken) {
        if (!this.isRunActive(runToken)) return;
        if ((action.sets|0) < 1 || ((action.reps|0) <= 0 && (action.work|0) <= 0)) {
            window.errorBus?.event?.('workout.engine', 'invalidActionSkipped', { actionIndex: this.state?.actionIndex || 0, sets: action?.sets || 0, reps: action?.reps || 0, work: action?.work || 0 });
            window.toast?.show?.(`「${action.name || '未命名'}」参数不完整（组数/次数/时长为0），已跳过`, 'error');
            this.transition('completed', {}, runToken);
            return;
        }
        // 计时/保持类动作可能 reps=0 + work>0，引擎需要至少 1 次循环
        if ((action.reps|0) <= 0 && (action.work|0) > 0) action.reps = 1;
        const actions = this.currentActions();
        const sides = action.isAlt ? ['左侧', '右侧'] : [''];
        let totalSetsAll = 0;
        let doneSetsAll = 0;
        actions.forEach((a, i) => {
            const s = a.sets || 1;
            totalSetsAll += s;
            if (i < this.state.actionIndex) doneSetsAll += s;
        });
        doneSetsAll += this.state.setIndex;
        workout._totalSetsAll = totalSetsAll;
        workout._doneSetsAll = doneSetsAll;
        const bar = document.getElementById('globalTrainingBar');
        if (bar && totalSetsAll > 0) {
            bar.classList.remove('hidden');
            bar.querySelector('span').style.width = `${Math.round((doneSetsAll / totalSetsAll) * 100)}%`;
        }
        const nextAction = actions[this.state.actionIndex + 1];
        workout._nextActionName = nextAction?.name || '';
        while (this.isRunActive(runToken) && this.state.actionIndex < actions.length) {
            if (this.state.phase === 'intro') {
                await workout.speak(`下一项：${action.name}`);
                if (!this.isRunActive(runToken)) return;
                if (this.applySkipOverride(runToken)) continue;
                this.transition('announceSet', {}, runToken);
                continue;
            }
            if (this.state.setIndex >= action.sets) {
                this.transition('actionBreak', {}, runToken);
            }
            if (this.state.phase === 'announceSet') {
                document.getElementById('curSet').innerText = this.state.setIndex + 1;
                document.getElementById('totalSet').innerText = action.sets;
                if (sides[this.state.sideIndex]) await workout.speak(`${sides[this.state.sideIndex]}开始`);
                else if (action.sets > 1) await workout.speak(`第${this.state.setIndex + 1}组`);
                if (!this.isRunActive(runToken)) return;
                if (this.applySkipOverride(runToken)) continue;
                this.transition('announceRep', {}, runToken);
                continue;
            }
            if (this.state.phase === 'announceRep') {
                if (this.state.repIndex >= action.reps) {
                    this.transition('afterReps', {}, runToken);
                    continue;
                }
                document.getElementById('curRep').innerText = this.state.repIndex + 1;
                document.getElementById('totalRep').innerText = action.reps;
                await workout.speak(`第${this.state.repIndex + 1}次`);
                if (!this.isRunActive(runToken)) return;
                if (this.applySkipOverride(runToken)) continue;
                this.transition('hold', {}, runToken);
                continue;
            }
            if (this.state.phase === 'hold') {
                await this.runCount(action.work, action.name, 'HOLD', 'restAfterRep', runToken);
                if (!this.isRunActive(runToken)) return;
                continue;
            }
            if (this.state.phase === 'restAfterRep') {
                this.state.repIndex++;
                if (this.state.repIndex < action.reps) {
                    if (this.restSeconds(action, 'repRest') <= 0) {
                        this.transition('announceRep', {}, runToken);
                        continue;
                    }
                    await workout.speak('放松');
                    if (!this.isRunActive(runToken)) return;
                    if (this.applySkipOverride(runToken)) continue;
                    this.transition('repRest', {}, runToken);
                    continue;
                }
                this.transition('afterReps', {}, runToken);
                continue;
            }
            if (this.state.phase === 'repRest') {
                await this.runCount(action.repRest, '放松休息', 'REST', 'announceRep', runToken);
                if (!this.isRunActive(runToken)) return;
                continue;
            }
            if (this.state.phase === 'afterReps') {
                if (action.isAlt && this.state.sideIndex === 0) {
                    if (this.restSeconds(action, 'switchRest') <= 0) {
                        this.transition('switchSide', { sideIndex: 1, repIndex: 0 }, runToken);
                        continue;
                    }
                    await workout.speak('准备换边');
                    if (!this.isRunActive(runToken)) return;
                    if (this.applySkipOverride(runToken)) continue;
                    this.transition('switchRest', {}, runToken);
                } else {
                    this.state.sideIndex = 0;
                    this.state.repIndex = 0;
                    this.state.setIndex++;
                    window.haptics?.success?.();
                    this.transition(this.state.setIndex < action.sets ? 'setRest' : 'actionBreak', {}, runToken);
                }
                continue;
            }
            if (this.state.phase === 'switchRest') {
                await this.runCount(action.switchRest, '请切换侧向', 'SWITCH', 'switchSide', runToken);
                if (!this.isRunActive(runToken)) return;
                continue;
            }
            if (this.state.phase === 'switchSide') {
                this.state.sideIndex = 1;
                this.state.repIndex = 0;
                this.transition('announceSet', {}, runToken);
                continue;
            }
            if (this.state.phase === 'setRest') {
                if (this.state.setIndex >= action.sets) {
                    this.transition('actionBreak', {}, runToken);
                    continue;
                }
                workout.openSetReview(action.name, this.state.setIndex, action.reps);
                if (this.restSeconds(action, 'actionRest') <= 0) {
                    this.transition('nextSet', {}, runToken);
                    continue;
                }
                await workout.speak('组间休息');
                if (!this.isRunActive(runToken)) return;
                if (this.applySkipOverride(runToken)) continue;
                await this.runCount(action.actionRest, '稍作休息', 'SET REST', 'nextSet', runToken);
                if (!this.isRunActive(runToken)) return;
                continue;
            }
            if (this.state.phase === 'nextSet') {
                this.state.sideIndex = 0;
                this.state.repIndex = 0;
                this.transition('announceSet', {}, runToken);
                continue;
            }
            if (this.state.phase === 'actionBreak') {
                if (this.state.actionIndex < actions.length - 1) {
                    if (this.restSeconds(action, 'groupRest') <= 0) {
                        this.transition('completed', {}, runToken);
                        return;
                    }
                    await workout.speak('更换动作');
                    if (!this.isRunActive(runToken)) return;
                    if (this.applySkipOverride(runToken)) continue;
                    await this.runCount(action.groupRest, '下一项准备', 'BREAK', 'completed', runToken);
                    if (!this.isRunActive(runToken)) return;
                    return;
                }
                this.transition('completed', {}, runToken);
                return;
            }
            return;
        }
    },

    async runCount(sec, sub, status, nextPhase, runToken = this._runToken) {
        if (!this.isRunActive(runToken)) return;
        const fallback = Number(sec);
        const remaining = Number.isFinite(this.state.phaseLeft) ? this.state.phaseLeft : (Number.isFinite(fallback) ? Math.max(0, fallback) : 0);
        if (remaining <= 0) {
            if (this.isRunActive(runToken)) this.transition(nextPhase, { phaseLeft: null, phaseSub: '', phaseStatus: '' }, runToken);
            return;
        }
        this.state.phaseLeft = remaining;
        this.state.phaseSub = sub;
        this.state.phaseStatus = status;
        workout._phaseLeft = remaining;
        workout._phaseSub = sub;
        workout._phaseStatus = status;
        workout._phaseLastTick = Date.now();
        await workout.count(remaining, sub, status, runToken);
        if (!this.isRunActive(runToken)) return;
        if (this.applySkipOverride(runToken)) return;
        if (this.isRunActive(runToken)) this.transition(nextPhase, { phaseLeft: null, phaseSub: '', phaseStatus: '' }, runToken);
    },

    compensateElapsed(delta) {
        if (!this.state || !Number.isFinite(workout._phaseLeft)) return;
        const next = Math.max(0, workout._phaseLeft - delta);
        workout._phaseLeft = next;
        this.state.phaseLeft = next;
        document.getElementById('mainTime').innerText = next;
        workout.renderPip();
        if (next <= 0) {
            clearInterval(workout.timer);
            const resolve = workout._countResolve;
            workout._countResolve = null;
            workout._phaseLeft = null;
            this.state.phaseLeft = null;
            if (resolve) resolve();
            else {
                const nextPhase = this.nextPhaseAfterCount(this.state.phase);
                if (nextPhase) this.transition(nextPhase, { phaseLeft: null, phaseSub: '', phaseStatus: '' });
            }
        }
    },

    restore(snapshot, labels, updatedAt) {
        if (!snapshot) return;
        this._runToken = (this._runToken || 0) + 1;
        if (typeof workout !== 'undefined') workout._runToken = this._runToken;
        this.state = JSON.parse(JSON.stringify(snapshot));
        this.state._runToken = this._runToken;
        if (!this.state.activeAction) {
            this.state.activeAction = JSON.parse(JSON.stringify(this.currentActions()[this.state.actionIndex] || null));
        }
        document.getElementById('statusText').innerText = labels?.statusText || snapshot.phaseStatus || 'READY';
        document.getElementById('mainTime').innerText = labels?.mainTime || snapshot.phaseLeft || '00';
        document.getElementById('subText').innerText = labels?.subText || snapshot.phaseSub || '准备就绪';
        document.getElementById('sessionTime').innerText = labels?.sessionTime || document.getElementById('sessionTime').innerText;
        document.getElementById('curSet').innerText = labels?.curSet || String((snapshot.setIndex || 0) + 1);
        document.getElementById('totalSet').innerText = labels?.totalSet || String(snapshot.activeAction?.sets || 0);
        document.getElementById('curRep').innerText = labels?.curRep || String((snapshot.repIndex || 0) + 1);
        document.getElementById('totalRep').innerText = labels?.totalRep || String(snapshot.activeAction?.reps || 0);
        workout._phaseLeft = Number(snapshot.phaseLeft ?? workout._phaseLeft ?? 0);
        workout._phaseSub = snapshot.phaseSub || workout._phaseSub;
        workout._phaseStatus = snapshot.phaseStatus || workout._phaseStatus;
        workout._lastActiveAt = new Date(updatedAt || Date.now()).getTime();
        this.resume();
    },

    resume() {
        setTimeout(() => this.run(this._runToken), 0);
    }
};

if (typeof window !== 'undefined') window.workoutEngine = workoutEngine;
