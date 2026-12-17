// Native Profile studio for body goals. Existing plan code is the sole owner
// of cycle validation, AI, preview lifetime and explicit nutrition commits.
export function goalPage(model, props, kit) {
    const { host, data, jump } = props;
    const { el, wrap, btn, badge, note, field, input, select, kv, fold, card } = kit;
    const api = data();
    const state = api.bodyPlanFormState();
    const { isGain, goalType, profile, plan, goal, budget, currentWeight, targetWeight, days, cycle, options } = state;
    const health = api.db.health;
    const page = wrap('pfSectionGroup');
    page.dataset.tideGoals = '';

    const training = input('planTrainMin', budget.dailyTrainMin ?? 30, 'number', { min: 1, max: 1440 });
    const weekly = input('planWeeklyFreq', budget.weeklyFreq ?? (isGain ? 4 : 3), 'number', { min: 1, max: 7 });
    const budgetFields = (minutes, times) => {
        const controls = wrap('pfGoalInlineInputs');
        for (const [title, control] of [['单次(分)', minutes], ['每周(次)', times]]) {
            const f = field(title, control);
            f.className = 'pfGoalMiniField';
            controls.append(f);
        }
        return controls;
    };
    const title = isGain ? '增肌' : '减重';
    const budgetBox = wrap('pfCard inset pfGoalCard compact',
        wrap('pfCardHead', wrap('pfCardTitle', wrap('pfRowTitleLine', el('strong', '', title + '训练预算'),
            badge('体型方案', 'accent')))), budgetFields(training, weekly));
    const more = el('details', 'pfGoalMore');
    const moreText = el('summary');
    more.append(moreText, wrap('pfGoalMoreBody', el('small', 'secondary', '仅在确认应用当前方案时保存，不改其他训练目标。')));
    budgetBox.append(more);
    // The production schedule pilot does not authorize writes to independent
    // goal budgets. Show only real records and keep these separate from the AI budget.
    const goals = Array.isArray(health.trainingGoals) ? health.trainingGoals.filter(g => g && !g.deleted) : [];
    const known = goals.map(g => {
        const label = g.paused ? '已暂停（保留配置）' : g.enabled ? '已启用' : '已停用';
        const minutes = input('', g.sessionMinutes, 'number', { readOnly: true });
        const times = input('', g.weeklyFreq, 'number', { readOnly: true });
        const summary = el('details', 'pfGoalMore');
        summary.append(el('summary', '', '展开阶段目标与约束'), wrap('pfGoalMoreBody',
            note(g.stageTarget || '阶段目标未填写'), note(g.constraints || '暂无额外限制')));
        return wrap('pfCard inset pfGoalCard compact',
            wrap('pfCardHead', wrap('pfCardTitle', wrap('pfRowTitleLine', el('strong', '', g.label || g.title || '训练目标'),
                badge(label, g.paused ? 'warn' : g.enabled ? 'ok' : ''), g.priority && badge('优先级 ' + g.priority, 'accent')))),
            budgetFields(minutes, times), summary);
    });
    const studio = btn('前往 Plan Studio 安排周期与日程 →', e =>
        api.openPlanWeeklySheet({ trigger: e.currentTarget, view: 'goals' }), '', 'pfGoalsToStudioBtn');
    page.append(card(goals.length ? '多目标独立预算（非互斥多选）' : '每周训练预算',
        goals.length ? '已有独立目标只读；体型训练预算单独设置，不叠加计算实际时长。' : '单次时长、每周频率仅用于本次预览；确认后才应用。',
        [wrap('tideForm', ...known, budgetBox)], wrap('tideActions', studio)));

    const direction = wrap('pfSeg');
    for (const [key, label] of [['loss', '减脂 / 减重'], ['gain', '增肌']]) {
        const choice = btn(label, () => api.chooseBodyDirection(key), '', 'pfBodyDir_' + key);
        choice.className = '';
        choice.setAttribute('aria-pressed', String(key === goalType));
        direction.append(choice);
    }
    const power = select('planIntensity', isGain ? 'vigorous' : 'moderate', [
        ['light', '低强度'], ['moderate', '中等强度'], ['vigorous', '高强度']
    ]);
    const sport = select('planSportType', isGain ? 'strength' : 'mixed', [
        ['strength', '力量训练'], ['cardio', '有氧运动'], ['mixed', '力量 + 有氧混合'], ['flexibility', '拉伸 / 瑜伽']
    ]);
    const active = select('planActivity', 'sedentary', [['sedentary', '久坐少动'], ['light', '轻度活动（日常步行）'],
        ['moderate', '中等活动'], ['active', '高活动量']]);
    const experience = select('planExperience', 'beginner', [
        ['beginner', '新手（< 6 个月）'], ['intermediate', '进阶（6 个月–2 年）'], ['advanced', '经验丰富']
    ]);
    const form = wrap('pfGrid2',
        field('当前体重 (kg)', input('planCurrentWeight', currentWeight, 'number', { step: 0.01, placeholder: '未填写' })),
        field('目标体重 (kg)', input('planTargetWeight', targetWeight, 'number', { step: 0.01, placeholder: '未设定' })),
        field('日常活动水平', active), field('身高 (cm)', input('planHeight', health.height || model.height, 'number')),
        field('运动强度', power), field('主要运动项目', sport), isGain && field('运动经验', experience));

    const hint = note(state.hint);
    hint.id = 'planCycleHint';
    hint.setAttribute('aria-live', 'polite');
    const dayInput = input('planCycleDays', days, 'number', { min: 1, step: 1 });
    const weekInput = input('planCycleWeeks', days ? +(days / 7).toFixed(3) : '', 'number', { min: 0, step: 'any' });
    const date = input('planTargetDate', cycle?.desiredTargetDate, 'date');
    const mode = badge('');
    const chips = wrap('tideChips');
    for (const weeks of [1, 2, 4, 8, 12, 0]) {
        const chip = btn(weeks ? weeks + ' 周' : 'AI 推荐', () => {
            api.chooseBodyDays(weeks ? weeks * 7 : '');
            refresh();
        });
        chip.className = 'tideChip';
        chip.dataset.days = String(weeks * 7);
        chip.setAttribute('aria-label', weeks ? weeks + '周' : '改用 AI 推荐周期');
        chips.append(chip);
    }
    const cycleBox = wrap('pfCard inset pfBodyCycleBox', wrap('pfDiffHead',
        el('strong', '', '期望达成周期与目标日期（自由设定）'), mode), chips,
    wrap('pfGrid3', field('期望周数（可任意有效数）', weekInput), field('期望天数（支持如 3天 / 5天）', dayInput),
        field('期望达成日期', date)), hint);
    const picker = wrap('');
    picker.dataset.aiTaskPicker = 'goal.body';
    const status = note(goal?.needsReeval ? '原饮食目标待重估，确认前仍有效。' : '');
    status.id = 'planStatus';
    status.setAttribute('role', 'status');
    const request = btn('AI 预览' + title + '方案', () => api.requestWeightLossPlan(), 'solid');
    const activeGoal = note(goal?.dailyCal ? '当前已应用营养目标：每日 ' + goal.dailyCal + ' kcal' : '尚未应用饮食热量目标');
    const guidance = fold('如何选择活动水平、强度和经验', [
        note('日常活动水平只看工作、通勤和日常走动，不含专门训练。'),
        note('低强度可完整说话；中等强度明显出汗，可短句交流；高强度很喘，难以连续说话。'),
        note('计算会读取健康档案中的年龄与性别。' + (profile.age ? '' : '当前缺少年龄，建议补充后再预览。')),
        isGain && note('新手：系统力量训练不足 6 个月；进阶：6 个月至 2 年；经验丰富：超过 2 年。')
    ]);
    const about = model.weightLabel ? '最近测量：' + model.weightLabel + '（' + model.weightDate + '）' : '当前未记录体重，填写本次计算值不会改写测量历史。';
    page.append(card('体型目标与营养方案', about, [direction, form, cycleBox, activeGoal, guidance,
        safety(), picker, wrap('tideActions', request), status]));
    if (plan) page.append(preview());
    for (const group of [form, cycleBox, budgetBox]) {
        group.addEventListener('input', event => {
            const n = event.target;
            if (!n.id?.startsWith('plan')) return;
            api.editBodyGoal(n.id, n.value);
            refresh();
        });
    }
    refresh();
    host.queueMicrotask(() => { if (page.isConnected) host.aiTaskSettings?.mountInlinePickers?.(page); });
    return page;

    function refresh() {
        const daily = Number(training.value), times = Number(weekly.value);
        const contribution = daily > 0 && times > 0 ? ' · 周贡献 ' + daily * times + ' 分钟' : '';
        moreText.replaceChildren(el('span', '', '展开阶段目标与约束' + contribution), el('span', '', '详情'));
        for (const chip of chips.children) chip.setAttribute('aria-pressed', String(Number(dayInput.value) === Number(chip.dataset.days)));
        mode.textContent = dayInput.value ? '按我的目标周期' : 'AI 推荐节奏';
        mode.classList.toggle('accent', !!dayInput.value);
    }

    function safety() {
        const snapshot = host.cutRehabDashboardPure?.buildCutRehabDashboardState?.(api.db, { date: api.logicalDateKey?.() });
        if (!snapshot) return null;
        const { rehab, today, diet } = snapshot;
        const risk = rehab.level;
        const line = risk === 'red' ? '先降为康复维护和低冲击，营养目标保留，不靠加量推进。' :
            risk === 'yellow' ? '不加量，避开高冲击，根据疼痛反馈核对。' : '按疼痛和疲劳反馈校准训练量。';
        const detail = fold('康复约束 · 按需查看', [
            el('strong', '', [rehab.levelMeta?.label || '未评估', snapshot.paceMeta?.label, snapshot.decision?.headline].filter(Boolean).join(' · ')),
            note(line), kv([['疼痛', rehab.maxPain + '/10'], ['今日任务', today.tasksTotal ? today.tasksDone + '/' + today.tasksTotal : '—'],
                ['蛋白', diet.protein + '/' + (snapshot.goal.targetProtein || '—') + 'g']]), ...(snapshot.actions || []).map(note),
            wrap('tideActions', btn('按约束生成计划', () => api.openPlanAiSheet?.('today', ['rehab', 'cut'])),
                btn('复诊问题', () => jump('prescriptions')))
        ]);
        detail.dataset.goalSafetyLevel = risk;
        detail.open = risk === 'red';
        return detail;
    }

    function preview() {
        const choices = options.map(({ pace, title: name, item }) => {
            const marked = goal?.pace === pace && goal.days === item.days && goal.dailyCal === item.dailyCal && !goal.needsReeval;
            const rate = isGain ? item.weeklyChange : item.weeklyLoss;
            const apply = btn('确认应用到饮食目标', () => api.applyWeightLossPlan(pace), 'solid');
            apply.dataset.applyPace = pace;
            return wrap('pfCard inset', wrap('pfRowTitleLine', el('strong', '', name + title), marked && badge('当前方案', 'ok')),
                kv([['目标速度', (isGain ? '+' : '−') + (rate || '—') + ' kg/周'], ['达成周期', (item.days || '—') + ' 天'],
                    ['每日热量', (item.dailyCal || '—') + ' kcal']]), item.desc && note(item.desc),
                pace === 'custom' && note('蛋白 ' + item.proteinGoal + 'g · 碳水 ' + item.carbGoal + 'g · 脂肪 ' + item.fatGoal + 'g'),
                wrap('tideActions', apply));
        });
        const links = (host.searchEvidenceUi?.normalizeSources?.(plan.searchEvidence) || []).map(source => {
            const a = el('a', '', (source.title || source.domain || '来源') + (source.readStatus === 'deep-read' ? ' · 已深读' : ' · 仅摘要'));
            a.href = source.url;
            a.rel = 'noopener noreferrer';
            a.target = '_blank';
            return a;
        });
        const result = card('方案预览 · 确认后生效', '', [
            ...choices, ...(Array.isArray(plan.tips) ? plan.tips.map(note) : []), links.length && fold('联网来源 · ' + links.length, links)
        ], btn('关闭预览', () => api.closeBodyPreview()));
        result.id = 'planPreview';
        return result;
    }
}
