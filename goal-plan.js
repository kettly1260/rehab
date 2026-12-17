// @ts-nocheck
(function () {
    const field = key => document.getElementById('plan' + key);
    const paces = gain => gain ? ['conservative', 'moderate', 'aggressive'] : ['fast', 'moderate', 'slow'];
    const label = (pace, gain) => ({ custom: '自定义', conservative: '精益', moderate: gain ? '稳定' : '中等', aggressive: '进取', fast: '快速', slow: '慢速' })[pace] || '原方案';
    const numeric = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : '';
    const bodyPane = () => field('Status')?.closest?.('[data-tide-goals], .weightloss-card');
    function refreshBodyPlan(data) {
        const pane = bodyPane();
        if (pane?.hasAttribute?.('data-tide-goals')) pane.dataset.tideRefresh = 'true';
        (data.renderProfilePage || data.renderHistory).call(data);
    }
    function trainingBudget(source) {
        const min = Number(source?.dailyTrainMin), times = Number(source?.weeklyFreq);
        return {
            ...(Number.isInteger(min) && min > 0 && min <= 1440 ? { dailyTrainMin: min } : {}),
            ...(Number.isInteger(times) && times >= 1 && times <= 7 ? { weeklyFreq: times } : {})
        };
    }
    // Same protective floor as Tide. Reject incomplete AI output instead of inventing a diet.
    const usableCustom = p => numeric(p?.dailyCal) >= 1450 && ['proteinGoal', 'carbGoal', 'fatGoal'].every(k => numeric(p[k]));
    const cycleFor = (data, days, date, currentWeight, targetWeight) => window.healthSummaryPure.bodyCycle({
        baseDate: data.logicalDateKey?.() || new Date().toLocaleDateString('sv-SE'),
        desiredDurationDays: days, desiredTargetDate: date, currentWeight, targetWeight,
        goalType: data.db.health.goalType || 'loss',
        rehab: data.db.health.prescriptionActions?.some?.(a => a && !a.deleted && a.status !== 'stopped')
    });
    function cycleHint(c) {
        if (!c) return '按 AI 推荐节奏，或指定天数、周数或目标日期。';
        if (c.requiredWeeklyChangeKg == null) return '请填写与目标方向一致的当前和目标体重。';
        return `期望 ${c.desiredDurationDays} 天 · ${c.desiredTargetDate} · ${c.requiredWeeklyChangeKg} kg/周。` +
            (c.alternativeDays ? `周期过快${c.feasibility === 'conflict_rehab' ? '，与康复约束冲突' : ''}，建议改为 ${c.alternativeDays} 天。` : '仅为目标速度，不保证达成。');
    }

    window.dataGoalPlan = {
        chooseBodyDays(days) {
            field('CycleDays').value = days;
            this.editBodyGoal('planCycleDays', days);
        },

        chooseBodyDirection(type) {
            if (type === this.db.health.goalType) return;
            this.closeBodyPreview();
            this._bodyDraft = null;
            const goal = this.db.health.dietGoal;
            if (goal) this.db.health.dietGoal = { source: 'legacy_recommended', ...goal, needsReeval: true };
            // Profile is lazy-loaded independently of the Records/Diet editors.
            this.db.health.goalType = type;
            this.saveAndBackup();
            refreshBodyPlan(this);
        },

        editBodyGoal(id, value) {
            this.closeBodyPreview();
            const currentWeight = field('CurrentWeight').value;
            const targetWeight = field('TargetWeight').value;
            const days = id === 'planCycleWeeks' ? Number(value) * 7 : id === 'planTargetDate' ? '' :
                id === 'planCycleDays' ? value : field('CycleDays').value;
            const date = id === 'planTargetDate' ? value : '';
            const custom = id.startsWith('planCycle') || id === 'planTargetDate' ? value !== '' : Boolean(days || field('TargetDate').value || field('CycleWeeks').value);
            const cycle = custom && cycleFor(this, days, date, currentWeight, targetWeight);
            if (id !== 'planCycleDays') field('CycleDays').value = cycle?.desiredDurationDays ?? '';
            if (id !== 'planCycleWeeks') field('CycleWeeks').value = cycle ? +(cycle.desiredDurationDays / 7).toFixed(3) : '';
            if (id !== 'planTargetDate') field('TargetDate').value = cycle?.desiredTargetDate || '';
            this._bodyDraft = { currentWeight, targetWeight, ...cycle };
            const goal = this.db.health.dietGoal;
            if (goal && !goal.needsReeval && ['planTargetWeight', 'planCycleDays', 'planCycleWeeks', 'planTargetDate'].includes(id)) {
                this.db.health.dietGoal = { source: 'legacy_recommended', ...goal, needsReeval: true };
                this.save();
            }
            field('CycleHint').textContent = custom && !cycle ? '请输入正整数天数或未来日期。' : cycleHint(cycle);
            field('Status').textContent = this.db.health.dietGoal?.needsReeval ? '原饮食目标待重估，确认前仍有效。' : '';
        },

        closeBodyPreview() {
            this._bodyEdit = (this._bodyEdit || 0) + 1;
            this._bodyPreviewClosed = true;
            this._bodyBudgetPreview = null;
            field('Preview')?.remove();
        },

        async requestWeightLossPlan(options = {}) {
            if (this._bodyPending) return;
            const goalType = this.db.health.goalType || 'loss';
            const isGain = goalType === 'gain';
            const profile = this.db.health?.profile || {};
            const routeOverride = window.aiRoutingPure?.manualFallbackTarget?.(options?.routeOverride) || null;
            const latest = window.healthSummaryPure?.latestWeight?.(this.db.health?.weights) || this.sortedWeights?.().slice(-1)[0];
            const currentWeight = numeric(field('CurrentWeight')?.value ?? latest?.weight);
            const targetWeight = numeric(field('TargetWeight')?.value);
            const height = parseFloat(document.getElementById('planHeight')?.value);
            const activityLevel = document.getElementById('planActivity')?.value || 'sedentary';
            const rawBudget = { dailyTrainMin: field('TrainMin')?.value, weeklyFreq: field('WeeklyFreq')?.value };
            const dailyTrainMin = parseInt(rawBudget.dailyTrainMin) || 30;
            const weeklyFreq = parseInt(rawBudget.weeklyFreq) || 3;
            const intensity = document.getElementById('planIntensity')?.value || 'moderate';
            const sportType = document.getElementById('planSportType')?.value || (isGain ? 'strength' : 'mixed');
            const experience = document.getElementById('planExperience')?.value || 'beginner';
            if (!currentWeight || currentWeight <= 0) return alert('请先填写当前体重');
            if (!targetWeight || targetWeight <= 0) return alert('请输入目标体重');
            if (!isGain && targetWeight >= currentWeight) return alert('减重目标体重需低于当前体重');
            if (isGain && targetWeight <= currentWeight) return alert('增肌目标体重需高于当前体重');
            const days = field('CycleDays')?.value;
            const custom = Boolean(days || field('CycleWeeks')?.value || field('TargetDate')?.value);
            const cycle = custom ? cycleFor(this, days, '', currentWeight, targetWeight) : { cycleMode: 'recommended' };
            if (!cycle || (custom && cycle.feasibility !== 'feasible')) return alert(cycle ? cycleHint(cycle) : '请输入有效目标周期');
            const revision = this._bodyEdit;
            const origin = bodyPane();
            this._bodyBudgetPreview = null;
            const statusEl = field('Status');
            if (statusEl) statusEl.textContent = 'AI 分析中...';
            this._bodyPending = true;
            try {
                const result = await ai.bodyGoalPlan({
                    goalType, currentWeight, targetWeight, activityLevel, dailyTrainMin, height, weeklyFreq, intensity, sportType, experience,
                    gender: profile.gender, age: profile.age, conditions: profile.conditions, examResults: profile.examResults, allergies: profile.allergies,
                    ...cycle
                }, { routeOverride, returnMeta: true });
                if (revision !== this._bodyEdit || goalType !== (this.db.health.goalType || 'loss')) return;
                const plan = result?.value || result;
                const normalized = this.normalizeBodyPlan(plan, { currentWeight, targetWeight, ...cycle }, goalType);
                this._bodyDraft = normalized.meta;
                this._bodyPreviewClosed = false;
                normalized.searchEvidence = window.searchEvidenceUi?.summary?.(result?.meta?.searchEvidence || plan?.searchEvidence, 'goal.body') || [];
                // Keep time/frequency private to this visible preview until applied.
                // bodyPlan/weightPlan retain their existing persisted preview contract.
                const budget = origin?.isConnected && bodyPane() === origin
                    ? { plan: normalized, values: trainingBudget(rawBudget) } : null;
                this._bodyBudgetPreview = budget;
                this.db.health.bodyPlan = normalized;
                this.db.health.weightPlan = normalized;
                this.save();
                if (statusEl) statusEl.textContent = 'AI 方案已生成，请选择';
                refreshBodyPlan(this);
                if (budget) budget.owner = bodyPane();
            } catch (e) {
                const message = window.toast ? toast.sanitize(e) : e.message;
                if (statusEl) statusEl.textContent = '生成失败: ' + message;
                const target = e?.aiFallback?.taskId === 'goal.body'
                    ? window.aiRoutingPure?.manualFallbackTarget?.(e.aiFallback.target)
                    : null;
                if (target && window.toast?.show) {
                    let retryPromise = null;
                    toast.show('主模型不可用，可使用备用模型重试', 'error', 8000, {
                        label: '使用备用模型重试',
                        onClick: () => retryPromise ||= this.requestWeightLossPlan({ routeOverride: target })
                    });
                } else {
                    alert('AI 方案生成失败: ' + message);
                }
            } finally {
                this._bodyPending = false;
            }
        },

        normalizeBodyPlan(plan, meta, goalType) {
            const gain = goalType === 'gain';
            const custom = meta.cycleMode === 'custom';
            const rateKey = gain ? 'weeklyChange' : 'weeklyLoss';
            const defaults = gain ? [0.15, 0.3, 0.5] : [0.8, 0.5, 0.25];
            const fixed = { goalType, meta, cycleMode: meta.cycleMode || 'recommended', tips: Array.isArray(plan.tips) ? plan.tips : [] };
            const keys = custom ? ['custom'] : paces(gain);
            keys.forEach((pace, i) => {
                const p = plan[pace];
                if (custom && (!usableCustom(p) || (p.days != null && Number(p.days) !== meta.desiredDurationDays)
                    || (p.feasibility && p.feasibility !== 'feasible'))) throw new Error('未获得符合指定周期的可行方案，请调整周期后再试。');
                if (!p) return;
                const rate = custom ? Math.abs(meta.requiredWeeklyChangeKg) : numeric(p[rateKey]) || defaults[i];
                const days = custom ? meta.desiredDurationDays : Math.max(1, Math.round(Math.abs(meta.targetWeight - meta.currentWeight) * 7 / rate));
                const item = { pace, days, [rateKey]: rate, desc: String(p.desc || '') };
                for (const k of ['dailyCal', 'proteinGoal', 'carbGoal', 'fatGoal', gain ? 'calorieDelta' : 'deficit']) {
                    item[k] = Math.round(numeric(p[k]) || 0);
                }
                fixed[pace] = item;
            });
            return fixed;
        },

        applyWeightLossPlan(pace) {
            if (this._bodyPending) return;
            const goalType = this.db.health.goalType || 'loss';
            const plan = this.db.health.bodyPlan || this.db.health.weightPlan;
            if (!plan || this._bodyPreviewClosed || (plan.goalType && plan.goalType !== goalType)
                || !(plan.cycleMode === 'custom' ? ['custom'] : paces(goalType === 'gain')).includes(pace)) return alert('请重新生成方案');
            const p = plan[pace];
            if (!numeric(p?.dailyCal)) return alert('方案数据不完整，请重新生成');
            const meta = plan.meta || {};
            if (pace === 'custom') {
                const check = cycleFor(this, field('CycleDays')?.value, '', field('CurrentWeight')?.value, field('TargetWeight')?.value);
                if (!usableCustom(p) || check?.feasibility !== 'feasible' || check.desiredDurationDays !== p.days || check.desiredTargetDate !== meta.desiredTargetDate
                    || Number(field('CurrentWeight').value) !== meta.currentWeight || Number(field('TargetWeight').value) !== meta.targetWeight)
                    return alert('目标或约束已变化，请重新生成方案');
            }
            const isGain = goalType === 'gain';
            const previous = this.db.health.dietGoal;
            const review = this._bodyBudgetPreview;
            const reviewed = review?.plan === plan && review.owner?.isConnected && review.owner === bodyPane();
            this.db.health.dietGoal = {
                ...(previous?.goalType === goalType ? trainingBudget(previous) : {}),
                ...(reviewed ? review.values : {}),
                goalType, pace, source: pace === 'custom' ? 'user_custom_cycle' : 'ai_recommended',
                desiredDurationDays: p.days, targetDate: meta.desiredTargetDate, needsReeval: false,
                dailyCal: p.dailyCal,
                currentWeight: plan?.meta?.currentWeight,
                targetWeight: plan?.meta?.targetWeight,
                calorieDelta: isGain ? p.calorieDelta : undefined,
                deficit: isGain ? undefined : p.deficit,
                weeklyChange: isGain ? p.weeklyChange : undefined,
                weeklyLoss: isGain ? undefined : p.weeklyLoss,
                days: p.days,
                proteinGoal: p.proteinGoal || Math.round(p.dailyCal * 0.3 / 4),
                carbGoal: p.carbGoal || (isGain ? Math.round(p.dailyCal * 0.45 / 4) : Math.round(p.dailyCal * 0.4 / 4)),
                fatGoal: p.fatGoal || (isGain ? Math.round(p.dailyCal * 0.25 / 9) : Math.round(p.dailyCal * 0.3 / 9)),
                appliedAt: new Date().toISOString()
            };
            this._bodyBudgetPreview = null;
            this.saveAndBackup();
            const paceLabel = label(pace, isGain);
            alert(`已应用${paceLabel}${isGain ? '增肌' : '减重'}方案：每日 ${p.dailyCal} kcal`);
            refreshBodyPlan(this);
        },

        renderWeightLossPlanCard() {
            return this.renderWeightLossPanel();
        },

        renderGoalSafetyPanel() {
            if (!window.cutRehabDashboardPure?.buildCutRehabDashboardState) return '';
            const state = window.cutRehabDashboardPure.buildCutRehabDashboardState(this.db, {
                date: this.logicalDateKey?.() || new Date().toISOString().slice(0, 10)
            });
            const goal = this.db.health?.dietGoal || null;
            const goalType = goal?.goalType || this.db.health?.goalType || 'loss';
            const isGain = goalType === 'gain';
            const esc = this.escapeHtml?.bind(this) || (value => String(value ?? ''));
            const risk = state.rehab.level;
            const riskLabel = state.rehab.levelMeta?.label || '未评估';
            const paceLabel = goal ? label(goal.pace, isGain) : '未选择';
            const summary = risk === 'red'
                ? `${isGain ? '增肌训练' : '减重训练'}先降为康复维护和低冲击，营养目标保留但不要靠加量硬推。`
                : risk === 'yellow'
                    ? `${isGain ? '力量训练' : '有氧与力量'}不加量，避开高冲击，把疼痛反馈作为是否推进的开关。`
                    : `${isGain ? '增肌' : '减重'}方案可执行，但仍按疼痛和疲劳反馈校准训练量。`;
            const proteinText = state.goal.targetProtein
                ? `${state.diet.protein}/${state.goal.targetProtein}g`
                : `${state.diet.protein}/--g`;
            const planText = state.today.tasksTotal
                ? `${state.today.tasksDone}/${state.today.tasksTotal}`
                : '--';
            const actionChips = state.actions.map(text => `<span>${esc(text)}</span>`).join('');
            return `<section class="goal-safety-panel">
                <div class="weightloss-section-head">
                    <span class="cardio-kicker">目标执行安全线</span>
                    <h3>康复约束</h3>
                    <small>${esc(paceLabel)}${goal ? (isGain ? '增肌' : '减重') : '目标'} · 安全档 ${esc(state.paceMeta?.label || '--')} · ${esc(state.decision.headline || '')}</small>
                </div>
                <div class="goal-safety-card" data-goal-safety-level="${esc(risk)}">
                    <div class="goal-safety-status">
                        <span class="material-symbols-rounded">health_and_safety</span>
                        <div><b>${esc(riskLabel)}约束</b><small>${esc(summary)}</small></div>
                    </div>
                    <div class="goal-safety-metrics">
                        <span><b>${esc(String(state.rehab.maxPain))}/10</b><small>疼痛</small></span>
                        <span><b>${esc(planText)}</b><small>今日任务</small></span>
                        <span><b>${esc(proteinText)}</b><small>蛋白</small></span>
                    </div>
                    <div class="goal-safety-actions">${actionChips}</div>
                    <div class="goal-safety-buttons">
                        <button class="md-btn md-btn-tonal" type="button" data-goal-safety-action="plan">按约束生成计划</button>
                        <button class="md-btn" type="button" data-goal-safety-action="rehab">复诊问题</button>
                    </div>
                </div>
            </section>`;
        },

        bindGoalSafetyPanel(root) {
            root?.querySelector('[data-goal-safety-action="plan"]')?.addEventListener('click', () => {
                this.openPlanAiSheet?.('today', ['rehab', 'cut']);
            });
            root?.querySelector('[data-goal-safety-action="rehab"]')?.addEventListener('click', () => {
                this.openRehabWeeklySheet?.();
            });
        },

        bodyPlanFormState() {
            const goalType = this.db.health.goalType || 'loss';
            const isGain = goalType === 'gain';
            const profile = this.db.health?.profile || {};
            const candidate = this.db.health.bodyPlan || this.db.health.weightPlan;
            const plan = !this._bodyPreviewClosed && (!candidate?.goalType || candidate.goalType === goalType) ? candidate : null;
            const goal = this.db.health.dietGoal;
            const review = this._bodyBudgetPreview;
            const budget = {
                ...(goal?.goalType === goalType ? trainingBudget(goal) : {}),
                ...(review && review.plan === plan && (!review.owner || review.owner.isConnected) ? review.values : {})
            };
            const latest = window.healthSummaryPure?.latestWeight?.(this.db.health?.weights) || this.sortedWeights?.().slice(-1)[0];
            const draft = this._bodyDraft || plan?.meta || {};
            const currentWeight = numeric(this._bodyDraft?.currentWeight ?? latest?.weight ?? draft.currentWeight);
            const targetWeight = numeric(draft.targetWeight);
            const days = numeric(draft.desiredDurationDays);
            const cycle = days && cycleFor(this, days, '', currentWeight, targetWeight);
            return { goalType, isGain, profile, plan, goal, budget, currentWeight, targetWeight, days, cycle,
                hint: cycleHint(cycle), options: (plan?.cycleMode === 'custom' ? ['custom'] : paces(isGain))
                    .filter(pace => plan?.[pace]).map(pace => ({ pace, title: label(pace, isGain), item: plan[pace] })) };
        },

        renderWeightLossPanel() {
            const { isGain, profile, plan, goal, budget, currentWeight, targetWeight, days, cycle } = this.bodyPlanFormState();
            const esc = this.escapeHtml?.bind(this) || window.renderSafe?.escapeHtml || (() => '');
            const paceLabel = goal ? label(goal.pace, goal.goalType === 'gain') : '';
            return `<div class="md-card weightloss-card ${isGain ? 'goal-gain' : 'goal-loss'}">
            <div class="weightloss-head">
                <div>
                    <span class="cardio-kicker">${isGain ? 'AI 增肌指导' : 'AI 减重指导'}</span>
                    <h3>${isGain ? '制定增肌计划' : '制定减重计划'}</h3>
                    <small>${goal ? `当前方案：${esc(paceLabel)} · 每日 ${numeric(goal.dailyCal) || '—'} kcal` : '填写信息后 AI 帮你生成方案'}</small>
                </div>
                <span class="material-symbols-rounded weightloss-icon">${isGain ? 'fitness_center' : 'trending_down'}</span>
            </div>
            <div class="goal-mode-tabs">
                <button class="goal-mode-tab ${!isGain ? 'active' : ''}" onclick="data.chooseBodyDirection('loss')" type="button"><span class="material-symbols-rounded">trending_down</span>减重</button>
                <button class="goal-mode-tab ${isGain ? 'active' : ''}" onclick="data.chooseBodyDirection('gain')" type="button"><span class="material-symbols-rounded">fitness_center</span>增肌</button>
            </div>
            <div class="weightloss-form">
                <div class="md-grid weightloss-grid" oninput="data.editBodyGoal(event.target.id,event.target.value)">
                    <div class="md-field"><input type="number" id="planCurrentWeight" step="0.01" value="${currentWeight || ''}" placeholder=" "><label>当前体重 kg</label></div>
                    <div class="md-field"><input type="number" id="planTargetWeight" step="0.01" value="${targetWeight}" placeholder=" "><label>目标体重 kg</label></div>
                    <div class="md-field"><input type="number" id="planHeight" step="1" value="${numeric(this.db.health?.height)}" placeholder=" "><label>身高 cm</label></div>
                    <div class="md-field"><select id="planActivity"><option value="sedentary">久坐</option><option value="light">轻度活动</option><option value="moderate">中等活动</option><option value="active">高强度活动</option></select><label>日常活动水平</label></div>
                    <div class="md-field"><input type="number" id="planTrainMin" value="${budget.dailyTrainMin ?? 30}" step="5" placeholder=" "><label>每次运动分钟</label></div>
                    <div class="md-field"><input type="number" id="planWeeklyFreq" value="${budget.weeklyFreq ?? (isGain ? 4 : 3)}" step="1" min="0" max="7" placeholder=" "><label>每周运动次数</label></div>
                    <div class="md-field"><select id="planIntensity"><option value="light">低强度</option><option value="moderate" ${!isGain ? 'selected' : ''}>中等强度</option><option value="vigorous" ${isGain ? 'selected' : ''}>高强度</option></select><label>运动强度</label></div>
                    <div class="md-field"><select id="planSportType"><option value="strength" ${isGain ? 'selected' : ''}>力量训练</option><option value="cardio">有氧运动</option><option value="mixed" ${!isGain ? 'selected' : ''}>力量+有氧混合</option><option value="flexibility">拉伸/瑜伽</option></select><label>主要运动项目</label></div>
                    ${isGain ? `<div class="md-field span-full"><select id="planExperience"><option value="beginner">新手</option><option value="intermediate">中级</option><option value="advanced">高级</option></select><label>训练经验</label></div>` : ''}
                </div>
                <div class="goal-mode-tabs" aria-label="周期快捷选择">
                    ${[1, 2, 4, 8, 12].map(w => `<button type="button" class="goal-mode-tab" aria-label="${w}周" onclick="data.chooseBodyDays(${w * 7})"><span>${w}</span>周</button>`).join('')}
                    <button type="button" class="goal-mode-tab" aria-label="改用 AI 推荐周期" title="改用 AI 推荐周期" onclick="data.chooseBodyDays('')">AI</button>
                </div>
                <div class="md-grid weightloss-grid" oninput="data.editBodyGoal(event.target.id,event.target.value)">
                    <div class="md-field"><input id="planCycleDays" type="number" min="1" step="1" value="${days}" placeholder=" "><label for="planCycleDays">目标天数</label></div>
                    <div class="md-field"><input id="planCycleWeeks" type="number" min="0" step="any" value="${days ? +(days / 7).toFixed(3) : ''}" placeholder=" "><label for="planCycleWeeks">周数（约）</label></div>
                    <div class="md-field span-full"><input id="planTargetDate" type="date" value="${cycle?.desiredTargetDate || ''}"><label for="planTargetDate">目标日期</label></div>
                </div>
                <small id="planCycleHint" aria-live="polite">${cycleHint(cycle)}</small>
                <div id="planProfileHint" class="food-ai-status">档案：${profile.gender === 'female' ? '女' : '男'} · ${numeric(profile.age) || '未填写'} 岁${profile.age ? '' : '，建议补充年龄'}</div>
                <div data-ai-task-picker="goal.body"></div>
                <button class="md-btn md-btn-filled" onclick="data.requestWeightLossPlan()"><span class="material-symbols-rounded">psychology</span> AI 预览${isGain ? '增肌' : '减重'}方案</button>
                <div id="planStatus" class="food-ai-status" role="status">${goal?.needsReeval ? '原饮食目标待重估，确认前仍有效。' : ''}</div>
                ${window.searchEvidenceUi?.trail(plan?.searchEvidence, esc) || ''}
            </div>
            <details class="goal-guide">
                <summary><span class="material-symbols-rounded">help</span> 如何选择活动水平、强度和经验</summary>
                <div class="goal-guide-content">
                    <div>
                        <b>日常活动水平</b>
                        <p>不包含专门训练，只看工作、通勤和日常走动。</p>
                        <ul>
                            <li><b>久坐</b> - 办公/学习为主，&lt;5000步/日</li>
                            <li><b>轻度</b> - 少量走动，5000-8000步/日</li>
                            <li><b>中等</b> - 经常走动或站立，8000-12000步/日</li>
                            <li><b>高强度</b> - 体力劳动或&gt;12000步/日</li>
                        </ul>
                    </div>
                    <div>
                        <b>训练强度</b>
                        <ul>
                            <li><b>低强度</b> - 轻松，可完整说话</li>
                            <li><b>中等强度</b> - 明显出汗，可短句交流</li>
                            <li><b>高强度</b> - 很喘，难以连续说话</li>
                        </ul>
                    </div>
                    <div>
                        <b>健康档案中的性别与年龄</b>
                        <p>目标指导会自动读取健康档案中的性别和年龄，用于估算基础代谢（BMR）和蛋白质需求；如果年龄缺失，每日热量可能偏差 100–200 kcal。</p>
                        <ul>
                            <li>同身高体重下，男性 BMR 通常比女性高 5–10%</li>
                            <li>每增长 10 岁 BMR 约下降 2–3%，建议在健康档案中如实填写</li>
                            <li>40 岁以上减重期建议提高蛋白质比例以保留肌肉</li>
                        </ul>
                    </div>
                    ${isGain ? `<div>
                        <b>训练经验</b>
                        <ul>
                            <li><b>新手</b> - 系统力量训练少于6个月</li>
                            <li><b>中级</b> - 规律训练6个月-2年</li>
                            <li><b>高级</b> - 规律训练超过2年，有周期化经验</li>
                        </ul>
                    </div>` : ''}
                </div>
            </details>
            ${this.renderGoalSafetyPanel()}
            ${plan ? `<div id="planPreview" class="weightloss-options">
                <div class="weightloss-option-head"><b>方案预览 · 确认后生效</b><button class="md-btn" type="button" onclick="data.closeBodyPreview()">关闭预览</button></div>
                ${(plan.cycleMode === 'custom' ? ['custom'] : paces(isGain)).map(pace => {
                    const p = plan[pace];
                    if (!p) return '';
                    const isActive = goal?.pace === pace && goal.days === p.days && goal.dailyCal === p.dailyCal && !goal.needsReeval;
                    return `<div class="weightloss-option ${isActive ? 'active' : ''}">
                        <div class="weightloss-option-head">
                            <b>${label(pace, isGain)}${isGain ? '增肌' : '减重'}</b>
                            ${isActive ? '<span class="item-chip">当前方案</span>' : ''}
                        </div>
                        <div class="weightloss-option-stats">
                            <span>${isGain ? '+' : '-'}${numeric(isGain ? p.weeklyChange : p.weeklyLoss) || '—'} kg/周</span>
                            <span>${numeric(p.days)} 天</span>
                            <b>${numeric(p.dailyCal) || '—'} kcal/日</b>
                        </div>
                        <small>${esc(p.desc || '')}</small>
                        ${pace === 'custom' ? `<div>蛋白 ${numeric(p.proteinGoal)}g · 碳水 ${numeric(p.carbGoal)}g · 脂肪 ${numeric(p.fatGoal)}g</div>` : ''}
                        <button type="button" class="md-btn md-btn-tonal" onclick="data.applyWeightLossPlan('${pace}')">确认应用到饮食目标</button>
                    </div>`;
                }).join('')}
                ${Array.isArray(plan.tips) ? `<div class="weightloss-tips">${plan.tips.map(t => `<span><span class="material-symbols-rounded">check_circle</span>${esc(t)}</span>`).join('')}</div>` : ''}
            </div>` : ''}
        </div>`;
        }
    };
})();
