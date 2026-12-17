// @ts-nocheck
Object.assign(workout, {
    prevAction() {
        // Minimal, safe fallback: restart current phase/set.
        if (!this.isPlaying) return;
        if (window.workoutEngine?.state) {
            workoutEngine.state.phase = 'announceSet';
            workoutEngine.state.phaseLeft = null;
            workoutEngine.state.phaseSub = '';
            workoutEngine.state.phaseStatus = '';
            workout.abortCurrentPhaseWait?.();
            try { window.dispatchEvent(new CustomEvent('workout:state', { detail: { status: this.isPaused ? 'paused' : 'playing', phase: workoutEngine.state.phase, action: workoutEngine.state.activeAction, set: workoutEngine.state.setIndex, rep: workoutEngine.state.repIndex } })); } catch {}
        }
    },
    updateRate(val) {
        data.db.rate = parseFloat(val);
        document.getElementById('rateLabel').innerText = val;
        data.save({ render: false });
    },

    updateStateClasses() {
        document.body.classList.toggle('is-training', this.isPlaying);
        document.body.classList.toggle('is-paused', this.isPlaying && this.isPaused);
        document.body.classList.toggle('is-cardio-mode', this.mode === 'cardio');
        document.body.classList.toggle('is-strength-log-mode', this.mode === 'strengthLog');
        const controls = document.querySelector('.workout-controls');
        if (controls) {
            const hideControls = this.mode === 'strengthLog';
            controls.classList.toggle('hidden', hideControls);
            controls.setAttribute('aria-hidden', String(hideControls));
        }
        const tweak = document.getElementById('timerTweak');
        if (tweak) tweak.classList.toggle('hidden', !this.isPlaying);
        this.updatePipButton();
        this.renderPip();
        const prev = document.getElementById('prevBtn');
        if (prev) prev.classList.toggle('hidden', !this.isPlaying);
        window.data?.updatePlanWorkoutBanner?.();
        window.rehabDock?.render?.(document.querySelector('.page.active')?.id || 'workout');
    },

    tweakPhase(delta) {
        if (!this.isPlaying) return;
        if (window.trainingRuntime?.hasActiveSession?.()) {
            window.trainingRuntime.adjustRest(delta);
            return;
        }
        if (this._phaseLeft == null) return;
        const next = Math.max(0, this._phaseLeft + delta);
        this._phaseLeft = next;
        if (window.workoutEngine?.state) workoutEngine.state.phaseLeft = next;
        const el = document.getElementById('mainTime');
        if (el) el.innerText = next;
        this.renderPip();
        if (window.workoutState) workoutState.markActive();
        if (next === 0 && this._countResolve) {
            this._countResolve();
            this._countResolve = null;
            clearInterval(this.timer);
            this.timer = null;
        }
    },

    setTrainingPaused(paused) {
        if (!this.isPlaying) return;
        if (typeof window !== 'undefined' && window.workoutTabLock && !window.workoutTabLock.hasOwnership?.()) {
            if (window.workoutTabLock.isYielded?.()) this.haltPlaybackForYield();
            return;
        }
        window.haptics?.light?.();
        const nextPaused = !!paused;
        if (this.mode === 'cardio') {
            cardio.isPaused = nextPaused;
            this.isPaused = nextPaused;
            document.body.classList.toggle('is-cardio-paused', nextPaused);
        } else {
            this.isPaused = nextPaused;
            if (!nextPaused) window.speechSynthesis.resume();
        }
        if (nextPaused) (window.workoutVoice?.cancel?.() ?? window.speechSynthesis.cancel());
        window.errorBus?.event?.('workout', nextPaused ? 'pause' : 'resume', { mode: this.mode, phase: window.workoutEngine?.state?.phase || '', phaseLeft: this._phaseLeft });
        document.getElementById('playIcon').innerText = nextPaused ? 'play_arrow' : 'pause';
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = nextPaused ? 'paused' : 'playing';
        this.syncPipVideoElement(!nextPaused);
        if (!nextPaused) {
            this.reinforceKeepAlive();
        }
        this.updateStateClasses();
        const rtSess = window.trainingRuntime?.getSession?.();
        if (rtSess) {
            rtSess.paused = nextPaused;
            window.trainingRuntime.mountRuntimeControls?.();
        }
        if (window.workoutState) window.workoutState.markActive();
        try {
            window.dispatchEvent(new CustomEvent('workout:state', {
                detail: { status: this.isPlaying ? (this.isPaused ? 'paused' : 'playing') : 'idle', phase: window.workoutEngine?.state?.phase || '', action: window.workoutEngine?.state?.activeAction || null, set: window.workoutEngine?.state?.setIndex || 0, rep: window.workoutEngine?.state?.repIndex || 0 }
            }));
        } catch {}
    },

    setMode(mode) {
        if (this.mode === mode) return;
        if (this.isPlaying || this._isStarting || (typeof window !== 'undefined' && window.cardio?._isStarting)) return alert('训练中不能切换模式');
        this.mode = mode;
        document.getElementById('modeStrengthBtn').classList.toggle('active', mode === 'strength');
        document.getElementById('modeCardioBtn').classList.toggle('active', mode === 'cardio');
        document.getElementById('modeStrengthLogBtn').classList.toggle('active', mode === 'strengthLog');
        document.getElementById('modeStrengthBtn').setAttribute('aria-selected', String(mode === 'strength'));
        document.getElementById('modeCardioBtn').setAttribute('aria-selected', String(mode === 'cardio'));
        document.getElementById('modeStrengthLogBtn').setAttribute('aria-selected', String(mode === 'strengthLog'));
        document.getElementById('modeStrengthBtn').setAttribute('aria-pressed', String(mode === 'strength'));
        document.getElementById('modeCardioBtn').setAttribute('aria-pressed', String(mode === 'cardio'));
        document.getElementById('modeStrengthLogBtn').setAttribute('aria-pressed', String(mode === 'strengthLog'));
        document.getElementById('strengthCard').classList.toggle('hidden', mode !== 'strength');
        document.querySelector('.cardio-card').classList.toggle('hidden', mode !== 'cardio');
        document.getElementById('strengthLogCard').classList.toggle('hidden', mode !== 'strengthLog');
        document.getElementById('currentActionList').classList.toggle('hidden', mode !== 'strength');
        document.querySelector('.routine-tool').classList.toggle('hidden', mode !== 'strength');
        data.refreshExerciseLibrarySelects?.();
        window.cardio?.refreshTypeSelectors?.();
        this.resetMainPanel();
        this.updateStateClasses();
        if (mode === 'cardio') cardio.updatePlan();
    },

    resetMainPanel() {
        this.closeSetReview?.();
        document.getElementById('statusText').innerText = this.mode === 'cardio' ? 'CARDIO' : 'READY';
        document.getElementById('mainTime').innerText = this.mode === 'cardio' ? '00:00' : '00';
        document.getElementById('subText').innerText = this.mode === 'cardio' ? '准备有氧训练' : this.nextStrengthActionLabel?.() || '准备就绪';
        if (this.mode === 'cardio') {
            const plan = cardio.currentPlan();
            document.querySelectorAll('.stat-label')[0].innerText = '热量';
            document.getElementById('sessionTime').innerText = '0 kcal';
            document.querySelectorAll('.stat-label')[1].innerText = '强度';
            document.getElementById('curSet').innerText = plan.met;
            document.getElementById('totalSet').innerText = 'MET';
            document.querySelectorAll('.stat-label')[2].innerText = '目标';
            document.getElementById('curRep').innerText = plan.target;
            document.getElementById('totalRep').innerText = '分';
            return;
        }
        document.querySelectorAll('.stat-label')[0].innerText = '总用时';
        document.getElementById('sessionTime').innerText = '00:00';
        document.querySelectorAll('.stat-label')[1].innerText = '组数';
        document.getElementById('curSet').innerText = '0';
        document.getElementById('totalSet').innerText = '0';
        document.querySelectorAll('.stat-label')[2].innerText = '次数';
        document.getElementById('curRep').innerText = '0';
        document.getElementById('totalRep').innerText = '0';
    },

    formatPlanTaskSpec(task = {}) {
        const spec = task?.spec || {};
        const sets = Math.max(1, Number(spec.sets || 1));
        const cat = task?.category === 'warmup' ? '热身' : task?.category === 'cooldown' ? '拉伸' : '主训练';
        const reps = Number(spec.reps || 0);
        const work = Number(spec.work || 0);
        if (task?.invalidSpec || !task?.spec || (reps <= 0 && work <= 0)) {
            return `${cat} · ${sets} 组 · 待补充剂量`;
        }
        const mode = String(spec.mode || '');
        const isHold = mode ? (mode === 'hold' || mode === 'alt-hold') : (work > 0 && reps <= 1);
        const isAlt = !!(spec.isAlt || mode === 'alt-reps' || mode === 'alt-hold');
        const weight = Number(spec.weight || 0);
        const weightUnit = spec.weightUnit === 'lb' ? 'lb' : spec.weightUnit === 'band' ? '档' : 'kg';
        const targetRpe = Number(spec.targetRpe || 0);
        const tail = [
            weight > 0 ? `负荷${weight}${weightUnit}` : '',
            targetRpe >= 1 ? `目标RPE ${targetRpe}` : '',
            isAlt ? '双侧' : ''
        ].filter(Boolean);
        const dose = isHold
            ? (reps > 1 ? `${sets} 组 × ${reps} × ${work} 秒` : `${sets} 组 × ${work} 秒`)
            : `${sets} 组 × ${reps} 次`;
        return `${cat} · ${dose}${tail.length ? ` · ${tail.join(' · ')}` : ''}`;
    },

    resolveIdleModel(host = typeof window !== 'undefined' ? window : null, options = {}) {
        const d = host?.data || (typeof data !== 'undefined' ? data : null);
        const mode = options.mode || this.mode || 'strength';
        const isPlanRunActive = Boolean(d?.activeRun || this.planContext || this.isPlaying);
        const rawActions = Array.isArray(d?.db?.actions) ? d.db.actions : [];
        const freeActions = rawActions.filter((a) => a && !a.deleted && !a.libOnly && (isPlanRunActive || (!a.plan && !String(a.id || '').startsWith('plan-run-'))));
        const dayKey = d?.logicalDateKey?.() || '';
        const todayPlans = typeof d?.getTodayDailyPlans === 'function'
            ? (d.getTodayDailyPlans() || [])
            : (Array.isArray(d?.db?.dailyPlans) ? d.db.dailyPlans : []).filter((p) => p && !p.deleted && (!dayKey || String(p.date || '') === String(dayKey)));
        const selectedPlan = todayPlans.find((p) => p && p.id === d?.selectedPlanId) || todayPlans[0] || null;
        const hasTodayPlan = Boolean(selectedPlan);
        const source = mode === 'cardio'
            ? 'cardio'
            : mode === 'strengthLog'
                ? 'strengthLog'
                : (hasTodayPlan && options.preferredSource !== 'free' ? 'plan' : 'free');
        const statusOrder = { 'in-progress': 0, todo: 1, done: 2, skipped: 3 };
        const planItems = selectedPlan
            ? (Array.isArray(selectedPlan.items) ? selectedPlan.items : [])
                .filter((item) => item && !item.deleted)
                .sort((a, b) => (statusOrder[a?.status] ?? 9) - (statusOrder[b?.status] ?? 9))
            : [];
        const nextTask = planItems.find((i) => i.status === 'in-progress') || planItems.find((i) => i.status === 'todo') || null;
        const planMeta = (typeof d?.planTypeMeta === 'function'
            ? d.planTypeMeta(selectedPlan?.type || 'rehab', selectedPlan?.title)
            : null) || { label: selectedPlan?.title || '康复计划' };
        const selectedPlanTitle = selectedPlan?.title || planMeta.label || '康复计划';
        let doneCount = 0;
        let totalCount = 0;
        if (selectedPlan) {
            const comp = typeof d?.completionRate === 'function' ? d.completionRate(selectedPlan) : null;
            if (comp && Number(comp.total) > 0) {
                doneCount = Number(comp.done || 0);
                totalCount = Number(comp.total || 0);
            } else if (planItems.length > 0) {
                doneCount = planItems.filter((i) => i.status === 'done').length;
                totalCount = planItems.length;
            }
        }
        const progressPct = totalCount > 0 ? Math.max(0, Math.min(100, Math.round((doneCount / totalCount) * 100))) : 0;
        const filter = ['all', 'recovery', 'stretch'].includes(options.filter) ? options.filter : 'all';
        const kindFn = typeof options.actionKind === 'function' ? options.actionKind : (host?.actionKind || (() => 'strength'));
        const shownFreeActions = mode === 'strength' && (filter === 'recovery' || filter === 'stretch')
            ? freeActions.filter((a) => kindFn(a) === filter)
            : freeActions;
        const estimateMetrics = (list = [], isPlanTask = false) => {
            let totalSets = 0;
            let seconds = 0;
            for (const entry of list) {
                const spec = isPlanTask ? (entry?.spec || {}) : (entry || {});
                const sets = Math.max(1, Number(spec.sets || 1));
                totalSets += sets;
                const rawReps = Number(spec.reps || 0);
                const rawWork = Number(spec.work || 0);
                const isHold = isPlanTask && rawWork > 0 && (spec.mode ? (spec.mode === 'hold' || spec.mode === 'alt-hold') : rawReps <= 1);
                const reps = isHold ? 1 : Math.max(1, rawReps || 1);
                const work = Math.max(1, rawWork || 5);
                const repRest = Math.max(0, Number(spec.repRest || 0));
                const actionRest = Math.max(0, Number(spec.actionRest || 0));
                seconds += sets * reps * work + Math.max(0, sets - 1) * repRest + actionRest;
            }
            return { totalSets, minutes: Math.max(0, Math.round(seconds / 60)) };
        };
        let pain;
        let latestAt = -Infinity;
        for (const plan of todayPlans) {
            for (const item of plan?.items || []) {
                const score = Number(item?.feedback?.painScore);
                if (!Number.isFinite(score)) continue;
                const at = Number(item?.feedback?.doneAt || item?.updatedAt || plan?.updatedAt || 0);
                if (at >= latestAt) {
                    pain = score;
                    latestAt = at;
                }
            }
        }
        return {
            source,
            hasTodayPlan,
            todayPlans,
            selectedPlan,
            selectedPlanTitle,
            planItems,
            nextTask,
            doneCount,
            totalCount,
            progressPct,
            planMetrics: estimateMetrics(planItems, true),
            freeActions,
            shownFreeActions,
            freeMetrics: estimateMetrics(shownFreeActions, false),
            pain
        };
    },

    _escHtml(value) {
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#39;');
    },

    buildIdleView(host = typeof window !== 'undefined' ? window : null, opts = {}) {
        const activeMode = opts.mode || this.mode || 'strength';
        const filter = ['all', 'recovery', 'stretch'].includes(opts.filter) ? opts.filter : 'all';
        const model = this.resolveIdleModel(host, {
            mode: activeMode,
            preferredSource: opts.preferredSource,
            filter,
            actionKind: opts.actionKind
        });
        const isPlanSource = model.source === 'plan';
        const d = host?.data || (typeof data !== 'undefined' ? data : null);
        let score = null;
        try {
            const rawScore = typeof d?.recoveryIndex === 'function'
                ? Number(d.recoveryIndex(d.db))
                : typeof host?.planAnalytics?.recoveryIndex === 'function'
                    ? Number(host.planAnalytics.recoveryIndex(d?.db))
                    : NaN;
            if (Number.isFinite(rawScore)) score = Math.max(0, Math.min(100, Math.round(rawScore)));
        } catch {}
        const scoreLabel = score == null ? '—' : String(score);
        const scoreStatus = score == null ? '数据不足' : score >= 80 ? '可以开始训练' : score >= 60 ? '建议保持中等强度' : '建议优先恢复';
        const scoreHint = score == null
            ? '完成首次训练或记录后生成恢复评估'
            : score >= 80 ? '优先完成计划内容，不建议额外加量' : '根据今天的反馈及时降低训练量';
        const esc = (v) => this._escHtml(v);
        const modeTabs = [['strength', '计时训练'], ['cardio', '有氧'], ['strengthLog', '补录']];
        const filterTabs = [['all', '全部'], ['recovery', '康复'], ['stretch', '拉伸']];
        const preview = activeMode === 'cardio'
            ? `<div class="v7-workout-plan-row"><span class="v7-workout-plan-index">1</span><span><b>${esc(opts.cardioLabel || '有氧训练')}</b><small>${opts.cardioTarget ? `目标 ${opts.cardioTarget} 分钟` : '设置目标后开始'}</small></span><em>待开始</em></div>`
            : isPlanSource
                ? model.planItems.slice(0, 3).map((item, index) => {
                    const done = item.status === 'done';
                    const current = model.nextTask && item.id === model.nextTask.id;
                    const st = done ? '已完成' : item.status === 'in-progress' ? '进行中' : current ? '待完成' : item.status === 'skipped' ? '已跳过' : '待开始';
                    return `<div class="v7-workout-plan-row"><span class="v7-workout-plan-index">${done ? '✓' : index + 1}</span><span><b>${esc(item.name || `训练动作 ${index + 1}`)}</b><small>${esc(this.formatPlanTaskSpec(item))}</small></span><em>${st}</em></div>`;
                }).join('')
                : model.shownFreeActions.slice(0, 3).map((action, index) => {
                    const sets = Math.max(1, Number(action.sets || 1));
                    const reps = Number(action.reps || 0);
                    const work = Number(action.work || 0);
                    const spec = reps > 0 && !(work > 0 && reps <= 1) ? `${sets} 组 × ${reps} 次` : work > 0 ? `${sets} 组 × ${work} 秒` : `${sets} 组`;
                    return `<div class="v7-workout-plan-row"><span class="v7-workout-plan-index">${index + 1}</span><span><b>${esc(action.name || `训练动作 ${index + 1}`)}</b><small>${esc(spec)}</small></span><em>${index === 0 ? '待完成' : '待开始'}</em></div>`;
                }).join('');
        const plan = model.selectedPlan;
        const listCount = activeMode === 'cardio' ? 1 : (isPlanSource ? model.planItems.length : model.shownFreeActions.length);
        const metaCount = isPlanSource ? model.planItems.length : model.freeActions.length;
        const metaMetrics = isPlanSource ? model.planMetrics : model.freeMetrics;
        const emptyMsg = isPlanSource
            ? '当前今日计划还没有动作'
            : filter === 'recovery' ? '当前队列没有康复动作' : filter === 'stretch' ? '当前队列没有拉伸动作' : '自由队列还没有动作';
        const planBody = preview || `<div class="v7-workout-plan-empty">${emptyMsg}</div>`;
        const signature = JSON.stringify([
            activeMode, model.source, filter, score, model.pain, listCount, model.doneCount, model.totalCount,
            metaMetrics.minutes, metaMetrics.totalSets, plan?.id, plan?.date, model.selectedPlanTitle,
            opts.cardioTarget || 0, opts.cardioLabel || '',
            model.todayPlans.map((p) => [p.id, p.title]),
            model.planItems.map((i) => [i.id, i.name, i.status, i.invalidSpec, i.spec?.sets, i.spec?.reps, i.spec?.work, i.spec?.mode, i.spec?.isAlt, i.updatedAt]),
            model.freeActions.map((a) => [a.id, a.name, a.phase, a.nature, a.sets, a.reps, a.work, a.updatedAt])
        ]);
        const planHeadTitle = activeMode === 'cardio'
            ? '有氧训练'
            : isPlanSource ? `今日计划${plan?.date ? ` · ${esc(plan.date)}` : ''}` : '自由训练队列';
        const planHeadMeta = activeMode === 'cardio'
            ? ''
            : isPlanSource
                ? `${esc(model.selectedPlanTitle)} · ${model.planItems.length ? `${model.planItems.length} 个动作` : '未安排'}`
                : (model.shownFreeActions.length ? `${model.shownFreeActions.length} 个动作` : '未添加');
        const headActionBtn = activeMode !== 'strength'
            ? ''
            : isPlanSource
                ? `<button type="button" class="v7-workout-edit-btn" data-v7-workout-plan-drawer="${esc(plan.id)}">查看全部</button>`
                : `${model.hasTodayPlan ? '<button type="button" class="v7-workout-source-link" data-v7-workout-source="plan">返回今日计划</button>' : ''}<button type="button" class="v7-workout-edit-btn" data-v7-workout-editor-toggle>${model.hasTodayPlan ? '编辑队列' : '编辑计划'}</button>`;
        const filterHtml = activeMode !== 'strength'
            ? ''
            : isPlanSource
                ? `<div class="v7-workout-filter-chips v7-workout-source-chips" role="tablist" aria-label="训练来源切换">${model.todayPlans.map((p) => {
                    const label = esc(p.title || d?.planTypeMeta?.(p.type || 'rehab', p.title)?.label || '训练计划');
                    const active = p.id === plan.id;
                    return `<button type="button" role="tab" class="${active ? 'is-active' : ''}" data-v7-workout-select-plan="${esc(p.id)}" aria-selected="${active}">${label}</button>`;
                }).join('')}<button type="button" role="tab" data-v7-workout-source="free" aria-selected="false">自由训练${model.freeActions.length ? ` · ${model.freeActions.length}` : ''}</button></div>`
                : `<div class="v7-workout-filter-chips" role="group" aria-label="动作筛选">${filterTabs.map(([key, label]) => `<button type="button" class="${filter === key ? 'is-active' : ''}" data-v7-workout-filter="${key}" aria-pressed="${filter === key}">${label}</button>`).join('')}</div>`;
        const progressHtml = activeMode === 'cardio'
            ? '<div class="v7-workout-plan-progress"><i style="--v7-workout-progress:0%"></i><span>计划进度 0 / 1</span></div>'
            : isPlanSource
                ? (model.totalCount ? `<div class="v7-workout-plan-progress"><i style="--v7-workout-progress:${model.progressPct}%"></i><span>计划进度 ${model.doneCount} / ${model.totalCount}</span></div>` : '')
                : (model.shownFreeActions.length ? `<div class="v7-workout-plan-progress"><i style="--v7-workout-progress:0%"></i><span>自由队列 · 共 ${model.shownFreeActions.length} 项</span></div>` : '');
        const metaLabel = isPlanSource ? '计划动作' : (model.hasTodayPlan ? '自由队列' : '计划动作');
        const metaValue = metaCount ? `${metaCount} 个 · ${metaMetrics.totalSets} 组` : (isPlanSource ? '未安排' : '未添加');
        const html = `<section class="v7-workout-readiness-card"><span class="v7-workout-kicker">准备度</span><div class="v7-workout-readiness-main"><strong>${scoreLabel}</strong><div><b>${scoreStatus}</b><small>${scoreHint}</small></div></div><div class="v7-workout-readiness-meta"><span><small>${metaLabel}</small><b>${metaValue}</b></span><span><small>疼痛反馈</small><b>${model.pain == null ? '未记录' : `${model.pain}/10`}</b></span><span><small>预计时长</small><b>${metaMetrics.minutes ? `${metaMetrics.minutes} 分钟` : '—'}</b></span></div></section><div class="v7-workout-mode-tabs" role="tablist" aria-label="训练模式">${modeTabs.map(([mode, label]) => `<button type="button" role="tab" data-v7-workout-mode="${mode}" aria-selected="${activeMode === mode}">${label}</button>`).join('')}</div><section class="v7-workout-plan-preview"><div class="v7-workout-plan-head"><b>${planHeadTitle}</b><div class="v7-workout-plan-head-actions"><span>${planHeadMeta}</span>${headActionBtn}</div></div>${filterHtml}<div class="v7-workout-plan-card"><div class="v7-workout-plan-list">${planBody}</div>${progressHtml}</div></section>`;
        const status = opts.status || 'idle';
        const isResume = status === 'resume' || (d?.activeRun && status !== 'idle');
        const subtitleText = isResume
            ? `继续上次会话${plan?.date ? ` · ${plan.date}` : ''}`
            : status === 'running' || status === 'resting'
                ? '训练进行中 · 保持稳定节奏'
                : status === 'paused'
                    ? '训练已暂停 · 准备好后继续'
                    : isPlanSource
                        ? (model.nextTask ? `今日计划 · 下一项：${model.nextTask.name || ''}` : '今日计划已完成 · 可查看详情或切换自由训练')
                        : model.hasTodayPlan
                            ? '自由训练队列（未改变今日计划）'
                            : score == null ? '准备好后开始今天的训练' : score >= 80 ? '恢复状态良好 · 按计划训练' : '根据恢复状态调整今天的强度';
        const isIdlePlan = (status === 'idle' || status === 'finished') && isPlanSource;
        const isEmptyFree = status === 'idle' && model.source === 'free' && model.shownFreeActions.length === 0;
        const primary = {
            planId: isIdlePlan && model.nextTask && plan ? plan.id : '',
            taskId: isIdlePlan && model.nextTask && plan ? model.nextTask.id : '',
            drawerPlanId: isIdlePlan && !model.nextTask && plan ? plan.id : '',
            emptyFree: isEmptyFree,
            label: status === 'paused' || status === 'resume'
                ? '继续训练'
                : status === 'running' || status === 'resting'
                    ? '暂停训练'
                    : isIdlePlan
                        ? (model.nextTask ? '开始今日训练' : '查看今日训练')
                        : activeMode === 'cardio' ? '开始训练' : isEmptyFree ? '添加训练动作' : '开始自由训练'
        };
        return { source: model.source, signature, html, subtitleText, primary };
    },

    buildRunningContextView(host = typeof window !== 'undefined' ? window : null, opts = {}) {
        const d = host?.data || (typeof data !== 'undefined' ? data : null);
        const raw = Array.isArray(d?.db?.actions) ? d.db.actions : [];
        const active = Boolean(d?.activeRun || this.planContext || this.isPlaying);
        const actions = raw.filter((a) => a && !a.deleted && !a.libOnly && (active || (!a.plan && !String(a.id || '').startsWith('plan-run-'))));
        const action = opts.action || null;
        const idx = action ? actions.findIndex((i) => i.id === action.id || i.name === action.name) : -1;
        let next = idx >= 0 ? actions[idx + 1] : null;
        let nextSub = next ? `${Math.max(1, Number(next.sets || 1))} 组` : '完成后可保存记录';
        const runCtx = d?.activeRun || this.planContext;
        if (!next && runCtx?.planId) {
            const plan = (d?.getTodayDailyPlans?.() || []).find((p) => p.id === runCtx.planId) || d?.getTodayDailyPlan?.();
            const pending = (plan?.items || []).filter((i) => i && !i.deleted && i.id !== runCtx.taskId && (i.status === 'in-progress' || i.status === 'todo'));
            if (pending[0]) {
                next = pending[0];
                nextSub = `今日计划 · ${Math.max(1, Number(next.spec?.sets || 1))} 组`;
            } else {
                nextSub = '完成后提交今日计划反馈';
            }
        }
        const currentName = action?.name || opts.fallbackName || '当前训练';
        const phase = opts.phase || '';
        const esc = (v) => this._escHtml(v);
        return {
            signature: JSON.stringify([opts.status, currentName, next?.id, next?.name, nextSub, phase]),
            html: `<div><small>当前动作</small><b>${esc(currentName)}</b><span>${phase ? esc(String(phase)) : '按计时器节奏完成当前阶段'}</span></div><div><small>下一阶段</small><b>${next ? esc(next.name || '下一动作') : '完成本次训练'}</b><span>${esc(nextSub)}</span></div>`
        };
    },

    nextStrengthActionLabel() {
        if (this.isPlaying || data?.activeRun) {
            const runningActions = Array.isArray(this._workoutActionsSnapshot) && this._workoutActionsSnapshot.length > 0
                ? this._workoutActionsSnapshot
                : (data._planActions ? data._planActions() : data.activeRecords(data.db.actions || []).filter(a => !a.libOnly));
            const active = runningActions.find(a => a && !a.deleted && !a.libOnly);
            if (active?.name) return active.name;
        }
        const preferredSource = typeof document !== 'undefined' ? (document.getElementById('workout')?.dataset?.v7WorkoutSource || '') : '';
        const model = this.resolveIdleModel(typeof window !== 'undefined' ? window : { data }, { mode: this.mode, preferredSource });
        if (model.source === 'plan') return model.nextTask?.name || '';
        return model.freeActions[0]?.name || '';
    },

    async toggle({ planLaunch } = {}) {
        const replacing = Boolean(planLaunch?.replacement);
        if (planLaunch && !replacing && (this.isPlaying || this._isStarting || window.cardio?.isRunning || window.cardio?._isStarting || window.trainingRuntime?.hasActiveSession?.())) return false;
        window.haptics?.light?.();
        const fab = document.getElementById('playBtn');
        if (fab) {
            const r = document.createElement('span');
            r.className = 'ripple';
            fab.appendChild(r);
            setTimeout(() => r.remove(), 600);
        }
        if (!planLaunch && this.mode === 'cardio') {
            const starting = !cardio.isRunning && !cardio._isStarting;
            const result = await cardio.toggle();
            if (starting && cardio.isRunning) window.rehabV7?.events?.emit?.('workout:cardio-started');
            return result;
        }
        if (!this.isPlaying || replacing) {
            if (this._isStarting) return;
            const root = document.getElementById('workout');
            if (!planLaunch && !window.data?.activeRun && !this.planContext && root?.dataset?.v7WorkoutSource === 'plan') {
                const planId = fab?.dataset?.v7PlanId || '';
                const taskId = fab?.dataset?.v7PlanTaskId || '';
                const drawerPlanId = fab?.dataset?.v7PlanDrawer || '';
                if (planId && taskId && typeof window.data?.handlePlanTaskTap === 'function') {
                    return window.data.handlePlanTaskTap(planId, taskId);
                }
                if (drawerPlanId && typeof window.data?.openPlanTaskDrawer === 'function') {
                    return window.data.openPlanTaskDrawer(drawerPlanId);
                }
                return;
            }
            const intent = root?.dataset?.v7WorkoutIntent;
            if (!planLaunch && window.data) window.data._activeWorkoutIntentFilter = intent === 'recovery' || intent === 'stretch' ? intent : null;
            const rawPlanned = planLaunch?.actions || window.workoutEngine?.currentActions?.() || (data._planActions ? data._planActions() : data.activeRecords(data.db.actions || []).filter(a => !a.libOnly));
            const plannedActions = (!planLaunch && !window.data?.activeRun && !this.planContext)
                ? rawPlanned.filter(a => !a?.plan && !String(a?.id || '').startsWith('plan-run-'))
                : rawPlanned;
            if (plannedActions.length === 0) return;
            window.workoutVoice?.unlockAudio?.();
            if (window.trainingRuntime?.prepareAndAcquireSession) {
                this._isStarting = true;
                const startGen = (this._startGen = (this._startGen || 0) + 1);
                let prep = null;
                try {
                    prep = await window.trainingRuntime.prepareAndAcquireSession(plannedActions, {
                        planContext: planLaunch?.context || this.planContext || window.data?.activeRun || null,
                        ...(planLaunch ? { planLaunch, promptTakeover: false, stillCurrent: () => this._startGen === startGen } : {})
                    });
                } finally {
                    this._isStarting = false;
                }
                if (startGen !== this._startGen) {
                    if (prep?.ok && window.trainingRuntime.getSession?.() === prep.session) window.trainingRuntime.clearSession?.({ finalized: false });
                    return;
                }
                if (prep?.error) {
                    window.toast?.show?.(prep.error, prep.blockedByLock ? 'info' : 'error');
                    return;
                }
                if (prep?.ok && !window.trainingRuntime.hasOwnership?.()) {
                    return;
                }
                if (planLaunch && !prep?.ok) return false;
                if (planLaunch) {
                    window.data._activeWorkoutIntentFilter = null;
                    this.setMode('strength');
                }
            } else if (planLaunch) {
                return false;
            } else if (window.trainingRuntime?.validateDraftForStart) {
                const preCheck = window.trainingRuntime.validateDraftForStart(plannedActions, {
                    planContext: this.planContext || window.data?.activeRun || null
                });
                if (!preCheck.ok) {
                    window.toast?.show?.(preCheck.error || '存在未补全的参数或未确认风险，无法启动', 'error');
                    return;
                }
            }
            if (window.trainingRuntime?.hasActiveSession?.() && !window.trainingRuntime.hasOwnership?.()) {
                return;
            }
            this._workoutActionsSnapshot = plannedActions.map(a => ({ ...a }));
            window.errorBus?.event?.('workout', 'start', { mode: this.mode, actionCount: plannedActions.length });
            window.workoutReadiness?.notifyBeforeStart?.();
            this.isPlaying = true; this.isPaused = false; this.totalSec = 0;
            this._legacyRunId = ''; this._lastLegacyRunId = '';
            this._runToken = (this._runToken || 0) + 1;
            const currentRunToken = this._runToken;
            if (window.workoutEngine) {
                workoutEngine._runToken = currentRunToken;
                workoutEngine.state = workoutEngine.createInitialState();
                workoutEngine.state._runToken = currentRunToken;
            }
            this.updateStateClasses();
            const firstAction = this.nextStrengthActionLabel?.();
            if (firstAction) {
                document.getElementById('statusText').innerText = 'NEXT';
                document.getElementById('subText').innerText = firstAction;
            }
            document.getElementById('playIcon').innerText = 'pause';
            document.getElementById('stopBtn').classList.remove('hidden');
            await this.acquireWakeLock();
            if (!this.isPlaying || this._runToken !== currentRunToken || (window.trainingRuntime?.hasActiveSession?.() && !window.trainingRuntime.hasOwnership?.())) return;
            this.setupMediaSession();
            try { window.dispatchEvent(new CustomEvent('workout:state', { detail: { status: 'playing', phase: 'intro', action: null, set: 0, rep: 0 } })); } catch {}
            this.keepAudioAlive();
            this.initBackGuard();
            
            this._sessionLastTick = Date.now();
            this.sessionInt = setInterval(() => {
                if (!this.isPlaying || this._runToken !== currentRunToken || (typeof window !== 'undefined' && ((window.workoutTabLock && !window.workoutTabLock.hasOwnership?.()) || (window.trainingRuntime?.hasActiveSession?.() && !window.trainingRuntime.hasOwnership?.())))) {
                    clearInterval(this.sessionInt);
                    this.sessionInt = null;
                    return;
                }
                if (this.isPaused) {
                    this._sessionLastTick = Date.now();
                    return;
                }
                const now = Date.now();
                const delta = Math.max(0, Math.floor((now - Number(this._sessionLastTick || now)) / 1000));
                if (delta <= 0) return;
                this._sessionLastTick = Number(this._sessionLastTick || now) + delta * 1000;
                this.totalSec += delta;
                this.updateUI();
            }, 1000);
            if (window.workoutState) workoutState.markActive();
            
            await this.speak("训练开始");
            if (!this.isPlaying || this._runToken !== currentRunToken || (window.trainingRuntime?.hasActiveSession?.() && !window.trainingRuntime.hasOwnership?.())) return;
            if (window.workoutEngine) workoutEngine.start(currentRunToken);
        } else {
            this.setTrainingPaused(!this.isPaused);
        }
    },

    async run() {
        if (window.workoutEngine) return workoutEngine.run();
    },

    count(sec, sub, status, runToken) {
        return new Promise(resolve => {
            const token = runToken != null ? runToken : this._runToken;
            if (token !== this._runToken || !this.isPlaying) {
                resolve();
                return;
            }
            this._phaseLeft = sec;
            this._phaseSub = sub;
            this._phaseStatus = status;
            this._phaseLastTick = Date.now();
            this._countResolve = resolve;
            document.getElementById('subText').innerText = sub;
            document.getElementById('statusText').innerText = status;
            document.getElementById('mainTime').innerText = this._phaseLeft;
            if (window.workoutState) workoutState.markActive();
            if (sec > 12 && status !== 'HOLD') this.speak(`${sub}，${sec}秒`);
            this.timer = setInterval(() => {
                if (token !== this._runToken || !this.isPlaying || this.skipFlag || (typeof window !== 'undefined' && window.workoutTabLock && !window.workoutTabLock.hasOwnership?.())) {
                    clearInterval(this.timer); this.timer = null; this.skipFlag = false;
                    this._phaseLeft = null;
                    this._countResolve = null; resolve(); return;
                }
                if (this.isPaused) {
                    this._phaseLastTick = Date.now();
                    return;
                }
                const now = Date.now();
                const delta = Math.max(0, Math.floor((now - Number(this._phaseLastTick || now)) / 1000));
                if (delta <= 0) return;
                this._phaseLastTick = Number(this._phaseLastTick || now) + delta * 1000;
                this._phaseLeft = Math.max(0, Number(this._phaseLeft || 0) - delta);
                if (window.workoutEngine?.state) workoutEngine.state.phaseLeft = this._phaseLeft;
                document.getElementById('mainTime').innerText = this._phaseLeft;
                this.renderPip();
                if (window.workoutState) workoutState.markActive();
                if (this._phaseLeft <= 3 && this._phaseLeft > 0) this.speak(this._phaseLeft.toString());
                if (this._phaseLeft <= 0) { clearInterval(this.timer); this.timer = null; this._phaseLeft = null; this._countResolve = null; resolve(); }
            }, 1000);
        });
    },

    skip() {
        if (!this.isPlaying) return;
        window.haptics?.medium?.();
        window.errorBus?.event?.('workout', 'skip', { mode: this.mode, phase: window.workoutEngine?.state?.phase || '', phaseLeft: this._phaseLeft });
        if (this.mode === 'strength' && window.workoutEngine?.skipCurrentPhase()) {
            document.getElementById('statusText').innerText = 'SKIP';
            document.getElementById('subText').innerText = '已跳过当前阶段';
            if (window.workoutState) workoutState.markActive();
            return;
        }
        this.abortCurrentPhaseWait();
        document.getElementById('statusText').innerText = 'SKIP';
        document.getElementById('subText').innerText = '已跳过当前阶段';
    },
    abortCurrentPhaseWait() {
        this.skipFlag = true;
        (window.workoutVoice?.cancel?.() ?? window.speechSynthesis.cancel());
        if (this._speakResolve) { this._speakResolve(); this._speakResolve = null; }
        if (this._countResolve) { this._countResolve(); this._countResolve = null; }
        clearInterval(this.timer);
        this.timer = null;
        this._phaseLeft = null;
        this.skipFlag = false;
    },
    syncYieldedBanner(yielded, yieldedTabId = '') {
        const panel = document.querySelector('#workout .timer-panel');
        if (!panel) return;
        let notice = panel.querySelector('[data-testid="training-runtime-yielded"]');
        if (!yielded) { notice?.remove(); return; }
        if (!notice) {
            notice = document.createElement('div');
            notice.className = 'tu-banner-warn tu-field-full';
            notice.setAttribute('data-testid', 'training-runtime-yielded');
            const readiness = panel.querySelector('#workoutReadiness');
            if (readiness) panel.insertBefore(notice, readiness);
            else panel.appendChild(notice);
        }
        notice.textContent = yieldedTabId
            ? `训练已在另一标签页（${yieldedTabId}）接管，本页已暂停并让出控制权`
            : '训练已在另一标签页接管或结束，本页已暂停并让出控制权';
    },
    detachPlaybackForTransition() {
        this._legacyRunId = '';
        this._runToken = (this._runToken || 0) + 1;
        try { window.cardio?.haltForYield?.(); } catch {}
        if (window.workoutEngine) {
            workoutEngine._runToken = this._runToken;
            workoutEngine.state = null;
        }
        this.isPlaying = false;
        this.isPaused = false;
        this._phaseLeft = null;
        this._lastActiveAt = null;
        clearInterval(this.timer); this.timer = null;
        clearInterval(this.sessionInt); this.sessionInt = null;
        clearInterval(this._speechWatchdog); this._speechWatchdog = null;
        clearInterval(this._audioKeepAliveInt); this._audioKeepAliveInt = null;
        if (this._countResolve) { const r = this._countResolve; this._countResolve = null; try { r(); } catch {} }
        if (this._speakResolve) { const r = this._speakResolve; this._speakResolve = null; try { r(); } catch {} }
        try { window.workoutVoice?.cancel?.() ?? window.speechSynthesis?.cancel?.(); } catch {}
        try { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none'; } catch {}
        try { this.closePip?.(); } catch {}
    },
    haltPlaybackForYield(subText = '已在其他标签页接管，本页已暂停并让出控制权') {
        this._startGen = (this._startGen || 0) + 1;
        this._isStarting = false;
        this.detachPlaybackForTransition();
        try { this.releaseWakeLock?.(); this.updateStateClasses?.(); } catch {}
        const playIcon = document.getElementById('playIcon');
        if (playIcon) playIcon.innerText = 'play_arrow';
        document.getElementById('stopBtn')?.classList.add('hidden');
        const bar = document.getElementById('globalTrainingBar');
        if (bar) {
            bar.classList.add('hidden');
            const span = bar.querySelector('span');
            if (span) span.style.width = '0%';
        }
        const st = document.getElementById('statusText');
        if (st) st.innerText = 'PAUSED';
        const sub = document.getElementById('subText');
        if (sub) sub.innerText = subText;
    },
    updateUI() {
        const m = Math.floor(this.totalSec/60).toString().padStart(2,'0');
        const s = (this.totalSec%60).toString().padStart(2,'0');
        document.getElementById('sessionTime').innerText = `${m}:${s}`;
        this._lastActiveAt = Date.now();
        this.renderPip();
        if (window.workoutState) workoutState.markActive();
    },
    stop(reason) {
        if (this.mode === 'cardio') return cardio.stop();
        if (typeof window !== 'undefined' && window.workoutTabLock) {
            if (window.workoutTabLock.isYielded?.()) {
                this.haltPlaybackForYield();
                return;
            }
            if (this.isPlaying && !window.workoutTabLock.verify?.({ allowSelfReclaim: false })) {
                window.workoutTabLock.triggerYield?.('lost-before-stop');
                return;
            }
        }
        window.haptics?.medium?.();
        if (typeof reason === 'string' && reason) {
            this._stopReason = reason;
        } else if (reason && typeof reason === 'object') {
            this._stopReason = reason.reason || reason.note || null;
            if (reason.painScore != null || reason.painPart || reason.note) {
                this._discomfort = {
                    painScore: reason.painScore,
                    painPart: reason.painPart,
                    note: reason.note || reason.reason || ''
                };
            }
        }
        if(confirm("停止并保存记录？")) {
            this._runToken = (this._runToken || 0) + 1;
            if (window.workoutEngine) {
                workoutEngine._runToken = (workoutEngine._runToken || 0) + 1;
                if (workoutEngine.state) workoutEngine.state._runToken = workoutEngine._runToken;
            }
            window.errorBus?.event?.('workout', 'stop:confirmed', { mode: this.mode, duration: this.totalSec, phase: window.workoutEngine?.state?.phase || '' });
            this.isPlaying = false;
            if (this._countResolve) { this._countResolve(); this._countResolve = null; }
            this._manualStopRequested = true;
            this.finish();
        }
    },
    recordDiscomfort(discomfort) {
        this._discomfort = discomfort ? { ...discomfort } : null;
        if (window.data?.activeRun && discomfort) {
            window.data.activeRun.discomfort = { ...discomfort };
        }
    },
    finish() {
        const legacyRunId = this._legacyRunId || '';
        this._startGen = (this._startGen || 0) + 1;
        this._isStarting = false;
        this._runToken = (this._runToken || 0) + 1;
        if (window.workoutEngine) {
            workoutEngine._runToken = (workoutEngine._runToken || 0) + 1;
            if (workoutEngine.state) workoutEngine.state._runToken = workoutEngine._runToken;
        }
        if (window.trainingRuntime?.isYielded?.() || (typeof window !== 'undefined' && window.workoutTabLock?.isYielded?.())) {
            this._manualStopRequested = false;
            this._legacyRunId = '';
            this.isPlaying = false;
            this.isPaused = false;
            return;
        }
        if (this._isFinishing || (!this.isPlaying && !this.isPaused && !this.timer && !this._manualStopRequested)) {
            return;
        }
        const rtSession = window.trainingRuntime?.getSession?.() || null;
        const finalizeId = rtSession?.runId
            || legacyRunId
            || (!rtSession ? (this._lastLegacyRunId || '') : '')
            || window.trainingRuntime?.getLastRunId?.()
            || '';
        if (typeof window !== 'undefined' && window.workoutTabLock && !window.workoutTabLock.verify?.({ allowSelfReclaim: false })) {
            if (rtSession && window.trainingRuntime?.yieldOwnership) {
                window.trainingRuntime.yieldOwnership('lost-before-finish');
            } else {
                window.workoutTabLock.triggerYield?.('lost-before-finish');
                this.haltPlaybackForYield();
            }
            return;
        }
        if (finalizeId && (window.trainingRuntime?.isFinalized?.(finalizeId) || (typeof window !== 'undefined' && window.workoutTabLock?.isFinalized?.(finalizeId)))) {
            this._manualStopRequested = false;
            this._legacyRunId = '';
            if (window.trainingRuntime?.clearSession) window.trainingRuntime.clearSession({ finalized: true });
            else window.workoutTabLock?.release?.({ reason: 'finalized' });
            return;
        }
        const compiledNormalFinish = !!rtSession && !this._manualStopRequested && window.trainingRuntime.hasCompletedWork?.();
        const taskSettlement = rtSession ? (window.trainingRuntime.readPlanTaskSettlement?.(rtSession.runId) || {}) : null;
        let shouldMarkFinalized = false;
        this._isFinishing = true;
        try {
            const duration = this.totalSec;
            const manualStop = !!this._manualStopRequested;
            window.errorBus?.event?.('workout', 'finish:start', { mode: this.mode, duration, manualStop });
            this._manualStopRequested = false;
            this.totalSec = 0;
            this.isPlaying = false;
            this.isPaused = false;
            this.updateStateClasses();
        clearInterval(this.timer); clearInterval(this.sessionInt);
        this.timer = null; this.sessionInt = null;
        clearInterval(this._speechWatchdog); clearInterval(this._audioKeepAliveInt);
        this._speechWatchdog = null; this._audioKeepAliveInt = null;
        this.closePip();
        (window.workoutVoice?.cancel?.() ?? window.speechSynthesis.cancel());
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
        this.releaseWakeLock();
        try { window.dispatchEvent(new CustomEvent('workout:state', { detail: { status: 'stopped', phase: 'completed', action: null, set: 0, rep: 0 } })); } catch {}
        this._phaseLeft = null;
        this._lastActiveAt = null;
        if (window.workoutEngine) workoutEngine.state = null;
        this._countResolve = null;
        this._speakResolve = null;
        document.getElementById('playIcon').innerText = 'play_arrow';
        document.getElementById('stopBtn').classList.add('hidden');
        if (window.workoutState) workoutState.clear();
        workout._nextActionName = ''; workout._totalSetsAll = 0; workout._doneSetsAll = 0;
        const bar = document.getElementById('globalTrainingBar');
        if (bar) { bar.classList.add('hidden'); bar.querySelector('span').style.width = '0%'; }
        const getWorkoutActions = () => {
            if (Array.isArray(this._workoutActionsSnapshot) && this._workoutActionsSnapshot.length > 0) {
                return this._workoutActionsSnapshot.map(a => ({ ...a }));
            }
            if (window.workoutEngine?.currentActions) {
                const acts = window.workoutEngine.currentActions();
                if (Array.isArray(acts) && acts.length > 0) return [...acts];
            }
            if (typeof data?._planActions === 'function') {
                const acts = data._planActions();
                if (Array.isArray(acts) && acts.length > 0) return [...acts];
            }
            return data?.activeRecords ? data.activeRecords(data.db.actions || []).filter(a => !a.libOnly) : [];
        };
        const buildHistoryRecord = () => {
            const sid = window.data?.activeRun?.sessionId || this.planContext?.sessionId || window.data?._workoutSessionId || (window.data?.generateRecordId ? window.data.generateRecordId('session') : ('sess_' + Date.now()));
            return {
                id: data.generateRecordId ? data.generateRecordId('history') : ('hist_' + Date.now()),
                finalizeId: finalizeId || undefined,
                sessionId: sid,
                date: new Date().toLocaleString(),
                dayKey: data.logicalDateKey ? data.logicalDateKey() : new Date().toISOString().slice(0, 10),
                duration,
                actions: getWorkoutActions(),
                actualSets: data.db.actualSetsBuffer ? [...data.db.actualSetsBuffer] : [],
                manualStop,
                stopReason: this._stopReason || this._discomfort?.note || null,
                discomfort: this._discomfort ? { ...this._discomfort } : null,
                updatedAt: Date.now(),
                deleted: false
            };
        };
        const attachPlanContext = (historyRecord) => {
            const ctx = window.data?.activeRun || this.planContext || null;
            if (ctx) {
                historyRecord.__planCtx = JSON.parse(JSON.stringify(ctx));
            }
            return historyRecord;
        };
        const hasPlan = !!(window.data?.activeRun || this.planContext);
        if (duration < 20 && !compiledNormalFinish) {
            if (hasPlan) {
                const historyRecord = attachPlanContext(buildHistoryRecord());
                historyRecord.planShortRun = true;
                if (!historyRecord._planHandled) {
                    window.data?.handlePlanWorkoutFinished?.(historyRecord, taskSettlement);
                    historyRecord._planHandled = true;
                }
                data.db.actualSetsBuffer = [];
                data.saveAndBackup();
                this.resetMainPanel();
                this._stopReason = null;
                this._discomfort = null;
                this.planContext = null;
                this._workoutActionsSnapshot = null;
                if (window.data) window.data._activeWorkoutIntentFilter = null;
                if (!manualStop) {
                    window.toast?.show?.('计划动作已完成，未保存过短训练记录', 'success');
                } else {
                    window.toast?.show?.('训练已停止并更新计划状态', 'info');
                }
                return;
            }
            window.errorBus?.event?.('workout', 'finish:tooShort', { duration, manualStop });
            this._stopReason = null;
            this._discomfort = null;
            this._workoutActionsSnapshot = null;
            this.speak("训练时间过短，无法记录");
            alert("训练时间低于20秒，无法保存记录");
            data.save();
            return;
        }
        this.speak("训练完成");
        window.haptics?.success?.();
        const historyRecord = attachPlanContext(buildHistoryRecord());
        if (data.history) {
            data.history.append(historyRecord);
        } else {
            data.db.history.unshift(historyRecord);
        }
        shouldMarkFinalized = !manualStop;
        if (finalizeId) {
            shouldMarkFinalized = true;
            if (legacyRunId) this._lastLegacyRunId = legacyRunId;
            if (window.trainingRuntime?.markFinalized) window.trainingRuntime.markFinalized(finalizeId);
            else window.workoutTabLock?.markFinalized?.(finalizeId);
        }
        window.errorBus?.event?.('workout', 'finish:recorded', { duration, manualStop, actionCount: historyRecord.actions.length, actualSetCount: historyRecord.actualSets.length });
        if (!historyRecord._planHandled) {
            window.data?.handlePlanWorkoutFinished?.(historyRecord, taskSettlement);
            historyRecord._planHandled = true;
        }
        data.db.actualSetsBuffer = [];
        data.saveAndBackup();
        this.resetMainPanel();
        this._stopReason = null;
        this._discomfort = null;
        this.planContext = null;
        this._workoutActionsSnapshot = null;
        if (window.data) window.data._activeWorkoutIntentFilter = null;
        } finally {
            if (window.trainingRuntime?.clearSession) {
                window.trainingRuntime.clearSession({ finalized: shouldMarkFinalized });
            } else {
                window.workoutTabLock?.release?.({ reason: shouldMarkFinalized ? 'finalized' : 'finish' });
            }
            this._legacyRunId = '';
            this._isFinishing = false;
        }
    },

    openSetReview(actionName, setIdx, plannedReps) {
        this._reviewCtx = { actionName, setIdx, plannedReps };
        document.getElementById('setReviewTitle').textContent = `${actionName} 第${setIdx}组`;
        document.getElementById('setReviewReps').value = plannedReps;
        document.getElementById('setReviewWeight').value = '';
        document.getElementById('setReviewRpe').value = '';
        document.getElementById('setReviewRir').value = '';
        document.getElementById('setReviewNote').value = '';
        this.setReviewRpe('');
        this.setReviewRir('');
        const modal = document.getElementById('setReviewModal');
        window.navStack?.open?.('modal', 'setReviewModal', () => this.closeSetReviewInternal());
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    },
    closeSetReview() {
        if (!window.navStack?.requestClose?.('modal', 'setReviewModal')) this.closeSetReviewInternal();
    },
    closeSetReviewInternal() {
        const modal = document.getElementById('setReviewModal');
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
        this._reviewCtx = null;
        return true;
    },
    saveSetReview() {
        if (!this._reviewCtx) return;
        const w = parseFloat(document.getElementById('setReviewWeight').value) || 0;
        const reps = parseInt(document.getElementById('setReviewReps').value) || this._reviewCtx.plannedReps;
        const rpe = parseInt(document.getElementById('setReviewRpe')?.value || '', 10) || null;
        const rirValue = document.getElementById('setReviewRir')?.value ?? '';
        const rir = rirValue === '' ? null : Math.max(0, parseInt(rirValue, 10) || 0);
        const note = document.getElementById('setReviewNote').value || '';
        const extras = {};
        if (rpe) extras.rpe = rpe;
        if (rir !== null) extras.rir = rir;
        data.db.actualSetsBuffer = data.db.actualSetsBuffer || [];
        data.db.actualSetsBuffer.push({
            action: this._reviewCtx.actionName, setIdx: this._reviewCtx.setIdx,
            weightKg: w, reps, note, extras, rpe, rir, at: new Date().toISOString()
        });
        window.haptics?.success?.();
        data.save();
        this.closeSetReview();
    },
    setReviewRpe(value) {
        const input = document.getElementById('setReviewRpe');
        if (input) input.value = value ? String(value) : '';
        document.querySelectorAll('[data-rpe]').forEach(btn => {
            btn.classList.toggle('active', String(btn.getAttribute('data-rpe')) === String(value));
            btn.setAttribute('aria-selected', String(btn.classList.contains('active')));
        });
        if (value) window.haptics?.light?.();
    },
    setReviewRir(value) {
        const input = document.getElementById('setReviewRir');
        if (input) input.value = value === '' || value == null ? '' : String(value);
        document.querySelectorAll('[data-rir]').forEach(btn => {
            btn.classList.toggle('active', String(btn.getAttribute('data-rir')) === String(value));
            btn.setAttribute('aria-selected', String(btn.classList.contains('active')));
        });
        if (value !== '' && value != null) window.haptics?.light?.();
    }
});
