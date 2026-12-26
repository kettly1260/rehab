// Native Profile studio for body goals. Existing plan code is the sole owner
// of cycle validation, AI, preview lifetime and explicit nutrition commits.
export function goalPage(model, props, kit) {
    const { host, data, jump } = props;
    const { el, wrap, btn, badge, note, field, input, select, kv, fold, card } = kit;
    const api = data();
    const state = api.bodyPlanFormState();
    const { isGain, goalType, profile, plan, goal, budget, currentWeight, targetWeight, days, cycle, options, params, targetDate, cycleWeeksInput, intent, draftStatus, intentLabel } = state;
    const health = api.db.health;
    const page = wrap('pfSectionGroup');
    page.dataset.tideGoals = '';

    const training = input('planTrainMin', budget.dailyTrainMin ?? 30, 'number', { min: 0, max: 1440 });
    const weekly = input('planWeeklyFreq', budget.weeklyFreq ?? (isGain ? 4 : 3), 'number', { min: 0, max: 7 });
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
    more.append(moreText, wrap('pfGoalMoreBody', el('small', 'secondary', '输入自动保存；确认应用方案才改变营养预算，不改其他训练目标。')));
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
        goals.length ? '已有独立目标只读；体型训练预算单独设置，不叠加计算实际时长。' : '单次时长、每周频率自动记忆；确认方案后才应用。',
        [wrap('tideForm', ...known, budgetBox)], wrap('tideActions', studio)));

    const direction = wrap('pfSeg');
    for (const [key, label] of [['loss', '减脂 / 减重'], ['gain', '增肌']]) {
        const choice = btn(label, () => api.chooseBodyDirection(key), '', 'pfBodyDir_' + key);
        choice.className = '';
        choice.setAttribute('aria-pressed', String(key === goalType));
        direction.append(choice);
    }
    const power = select('planIntensity', params.intensity, [
        ['light', '低强度'], ['moderate', '中等强度'], ['vigorous', '高强度']
    ]);
    const sport = select('planSportType', params.sportType, [
        ['strength', '力量训练'], ['cardio', '有氧运动'], ['mixed', '力量 + 有氧混合'], ['flexibility', '拉伸 / 瑜伽']
    ]);
    const active = select('planActivity', params.activityLevel, [['sedentary', '久坐少动'], ['light', '轻度活动（日常步行）'],
        ['moderate', '中等活动'], ['active', '高活动量']]);
    const experience = select('planExperience', params.experience, [
        ['beginner', '新手（< 6 个月）'], ['intermediate', '进阶（6 个月–2 年）'], ['advanced', '经验丰富']
    ]);
    const form = wrap('pfGrid2',
        field('当前体重 (kg)', input('planCurrentWeight', currentWeight, 'number', { step: 0.01, placeholder: '未填写' })),
        field('目标体重 (kg)', input('planTargetWeight', targetWeight, 'number', { step: 0.01, placeholder: '未设定' })),
        field('日常活动水平', active), field('身高 (cm)', input('planHeight', params.height || model.height, 'number')),
        field('运动强度', power), field('主要运动项目', sport), isGain && field('运动经验', experience));

    const hint = note(state.hint);
    hint.id = 'planCycleHint';
    hint.setAttribute('aria-live', 'polite');
    const dayInput = input('planCycleDays', days, 'number', { min: 1, step: 1 });
    const weekInput = input('planCycleWeeks', cycleWeeksInput, 'number', { min: 0, step: 'any' });
    const date = input('planTargetDate', targetDate, 'date');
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
    const status = note(draftStatus ?? '');
    status.id = 'planStatus';
    status.setAttribute('role', 'status');
    const noteInput = input('planNotes', params.notes || '', 'textarea', { rows: 3, maxLength: 2000, placeholder: '例如饮食偏好、作息、康复限制或希望注意的事项' });
    const extra = field('补充说明（可选）', noteInput);
    const save = btn('保存期望目标', () => api.saveBodyGoalIntent());
    const request = btn('AI 预览' + title + '方案', submitGoal, 'solid');
    const photoPanel = wrap('pfCard inset');
    const photoDisclosure = el('details', '');
    photoDisclosure.append(el('summary', '', '身材照片（可选 · 仅本次）'));
    const photoHint = note('可拍颈部以下、统一姿势与光线。只在明确提交时发送所选照片给下方模型，不联网搜索、不备份、不保存；不能仅凭照片精确测量体脂或诊断。');
    const photoRouteHint = note('');
    photoRouteHint.id = 'planPhotoRoute';
    photoRouteHint.setAttribute('role', 'status');
    const photoStatus = note('');
    photoStatus.setAttribute('aria-live', 'polite');
    photoStatus.id = 'planPhotoStatus';
    const photoGrid = wrap('pfGrid3');
    const photoSlots = new Map();
    let photoRoute = null, photoAbort = null, photoObserver = null;
    let disposedPhotos = false, photoBusy = false;
    for (const angle of ['正面', '侧面', '背面']) {
        const fileInput = input('goalPhoto' + angle, '', 'file', { accept: 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif' });
        fileInput.setAttribute('aria-label', '上传' + angle + '照片');
        // Button keeps the compact three-slot layout; actual picker reachable
        // through the labelled control and keyboard.
        fileInput.hidden = true;
        const previewImage = el('img', '');
        previewImage.alt = angle + '照片预览';
        previewImage.hidden = true;
        previewImage.style.cssText = 'width:100%;max-height:120px;object-fit:contain;border-radius:8px';
        const choose = btn('上传' + angle, () => fileInput.click());
        const remove = btn('移除' + angle, () => removePhoto(angle));
        remove.hidden = true;
        const slot = { fileInput, previewImage, choose, remove, file: null, url: '', loading: false, serial: 0 };
        photoSlots.set(angle, slot);
        photoGrid.append(wrap('pfCard inset compact', el('strong', '', angle), previewImage, fileInput, choose, remove));
        fileInput.addEventListener('change', async () => {
            const selected = fileInput.files?.[0];
            fileInput.value = '';
            if (!selected || disposedPhotos || photoBusy) return;
            removePhoto(angle);
            const serial = ++slot.serial;
            slot.loading = true;
            photoStatus.textContent = '正在本地准备照片，尚未发送。';
            refreshPhotos();
            try {
                await api.ensureAiRuntime?.();
                const jpeg = await host.ai?.prepareBodyGoalPhoto?.(selected);
                if (!jpeg) throw new Error('not ready');
                if (disposedPhotos || !page.isConnected || serial !== slot.serial) return;
                slot.file = jpeg;
                slot.url = host.URL.createObjectURL(jpeg);
                previewImage.src = slot.url;
                previewImage.hidden = false;
                remove.hidden = false;
                photoStatus.textContent = '照片已在本页准备，尚未发送。';
            } catch {
                if (!disposedPhotos && serial === slot.serial) photoStatus.textContent = '读取失败：请选择 15 MB 以内的 JPG、PNG、WebP、HEIC 或 HEIF；首次 HEIC 本地解码可能需要联网加载组件。';
            } finally {
                if (serial === slot.serial) { slot.loading = false; refreshPhotos(); }
            }
        });
    }
    const cancelPhoto = btn('取消本次照片分析', () => photoAbort?.abort());
    cancelPhoto.hidden = true;
    photoDisclosure.append(photoHint, photoGrid, photoRouteHint, photoStatus, cancelPhoto);
    photoPanel.append(photoDisclosure);
    const syncPhotoRoute = () => { if (!disposedPhotos) refreshPhotos(); };
    host.addEventListener('ai:task-route-changed', syncPhotoRoute);
    host.addEventListener('ai:ready', syncPhotoRoute);
    host.addEventListener('ai:catalog-changed', syncPhotoRoute);
    host.addEventListener('pagehide', disposePhotos, { once: true });
    function removePhoto(angle, update = true) {
        const slot = photoSlots.get(angle);
        if (!slot) return;
        slot.serial++;
        slot.loading = false;
        if (slot.url) host.URL.revokeObjectURL(slot.url);
        slot.url = ''; slot.file = null;
        slot.fileInput.value = '';
        slot.previewImage.removeAttribute('src');
        slot.previewImage.hidden = true;
        slot.remove.hidden = true;
        if (update) refreshPhotos();
    }
    function clearPhotos() {
        for (const angle of photoSlots.keys()) removePhoto(angle, false);
        refreshPhotos();
    }
    function disposePhotos() {
        if (disposedPhotos) return;
        disposedPhotos = true;
        photoAbort?.abort();
        photoAbort = null;
        clearPhotos();
        photoObserver?.disconnect();
        host.removeEventListener('ai:task-route-changed', syncPhotoRoute);
        host.removeEventListener('ai:ready', syncPhotoRoute);
        host.removeEventListener('ai:catalog-changed', syncPhotoRoute);
        host.removeEventListener('pagehide', disposePhotos);
    }
    function refreshPhotos() {
        if (disposedPhotos) return;
        const all = [...photoSlots.values()];
        const count = all.filter(slot => slot.file).length;
        const loading = all.some(slot => slot.loading);
        try { photoRoute = host.ai?.bodyGoalPhotoRoute?.() || null; } catch { photoRoute = null; }
        photoRouteHint.textContent = count
            ? (photoRoute?.eligible
                ? `本次将发送 ${count} 张照片 · ${photoRoute.label}（${photoRoute.provider}）· ${photoRoute.modelId}${photoRoute.visionInputStatus?.label ? ' · ' + photoRoute.visionInputStatus.label : ''}`
                : '当前目标模型未确认支持图片。请在下方模型选择器选择支持图片的模型，或移除照片。')
            : '尚未选择照片，不会发送任何图片。';
        request.textContent = count ? 'AI 分析并发送照片（' + count + '）' : 'AI 预览' + title + '方案';
        request.disabled = photoBusy || loading || (count > 0 && !photoRoute?.eligible);
        cancelPhoto.hidden = !photoBusy;
        for (const slot of all) {
            slot.choose.disabled = photoBusy || loading;
            slot.remove.disabled = photoBusy;
            slot.fileInput.disabled = photoBusy || loading;
        }
    }
    async function submitGoal() {
        if (photoBusy || disposedPhotos || api._bodyPending || [...photoSlots.values()].some(slot => slot.loading)) return;
        const photos = [...photoSlots].filter(([,slot]) => slot.file).map(([angle,slot]) => ({ angle, file: slot.file }));
        if (!photos.length) { await api.requestWeightLossPlan(); return; }
        const declared = photoRoute, current = host.ai?.bodyGoalPhotoRoute?.();
        // A concurrent model change must be reviewed before the image leaves
        // this page, even if the new model is also vision-capable.
        if (!declared?.eligible || !current?.eligible || ['profileId','modelId','provider','baseUrl'].some(k => declared[k] !== current[k])) {
            refreshPhotos();
            photoStatus.textContent = '模型已变化，请确认显示的连接和模型后再次提交。';
            return;
        }
        const abort = new host.AbortController();
        photoAbort = abort; photoBusy = true; refreshPhotos();
        photoStatus.textContent = '正在分析本次照片。';
        try {
            await api.requestWeightLossPlan({ bodyPhotos: photos, photoRoute: declared, signal: abort.signal,
                onPhotoSuccess: () => { clearPhotos(); photoStatus.textContent = '本次分析结束，已清空照片。'; } });
        } finally {
            photoAbort = null; photoBusy = false;
            if (!disposedPhotos && abort.signal.aborted) { clearPhotos(); photoStatus.textContent = '已取消并清空本次照片。'; }
            else if (!disposedPhotos && [...photoSlots.values()].some(slot => slot.file)) photoStatus.textContent = '照片仍只在本页；可移除或自行重试。';
            refreshPhotos();
        }
    }

    const activeGoal = note(goal?.dailyCal ? '当前已应用营养目标：每日 ' + goal.dailyCal + ' kcal' : '尚未应用饮食热量目标');
    const guidance = fold('如何选择活动水平、强度和经验', [
        note('日常活动水平只看工作、通勤和日常走动，不含专门训练。'),
        note('低强度可完整说话；中等强度明显出汗，可短句交流；高强度很喘，难以连续说话。'),
        note('计算会读取健康档案中的年龄与性别。' + (profile.age ? '' : '当前缺少年龄，建议补充后再预览。')),
        isGain && note('新手：系统力量训练不足 6 个月；进阶：6 个月至 2 年；经验丰富：超过 2 年。')
    ]);
    const about = model.weightLabel ? '最近测量：' + model.weightLabel + '（' + model.weightDate + '）' : '当前未记录体重，填写本次计算值不会改写测量历史。';
    const intentSummary = note(intent ? (intentLabel || '期望目标') + '：' + intent.targetWeight + ' kg' +
        (intent.desiredTargetDate ? ' · ' + intent.desiredTargetDate : ' · AI 推荐周期') : '');
    intentSummary.id = 'planIntentSummary';
    intentSummary.hidden = !intent;
    page.append(card('体型目标与营养方案', about, [direction, form, cycleBox, activeGoal, guidance,
        safety(), extra, intentSummary, photoPanel, picker, wrap('tideActions', save, request), status]));
    if (plan) page.append(preview());
    for (const group of [form, cycleBox, budgetBox]) {
        group.addEventListener('input', event => {
            const n = event.target;
            if (!n.id?.startsWith('plan')) return;
            api.editBodyGoal(n.id, n.value);
            refresh();
        });
    }
    for (const type of ['input', 'compositionstart', 'compositionend']) noteInput.addEventListener(type, event => {
        if (api.editBodyGoalNote(event)) refresh();
    });
    refresh();
    refreshPhotos();
    host.queueMicrotask(() => {
        if (!page.isConnected) { disposePhotos(); return; }
        host.aiTaskSettings?.mountInlinePickers?.(page);
        photoObserver = new host.MutationObserver(() => { if (!page.isConnected) disposePhotos(); });
        photoObserver.observe(host.document.body, { childList: true, subtree: true });
    });
    return page;

    function refresh() {
        const daily = Number(training.value), times = Number(weekly.value);
        const contribution = daily > 0 && times > 0 ? ' · 周贡献 ' + daily * times + ' 分钟' : '';
        moreText.replaceChildren(el('span', '', '展开阶段目标与约束' + contribution), el('span', '', '详情'));
        for (const chip of chips.children) chip.setAttribute('aria-pressed', String(Number(dayInput.value) === Number(chip.dataset.days)));
        mode.textContent = dayInput.value || date.value || weekInput.value ? '按我的目标周期' : 'AI 推荐节奏';
        mode.classList.toggle('accent', !!(dayInput.value || date.value || weekInput.value));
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
            const apply = btn(item.referenceOnly ? '确认应用参考营养预算' : '确认应用到饮食目标', () => api.applyWeightLossPlan(pace), 'solid');
            apply.dataset.applyPace = pace;
            return wrap('pfCard inset', wrap('pfRowTitleLine', el('strong', '', name + title), marked && badge('当前方案', 'ok')),
                kv([['执行期参考速度', rate == null ? '不承诺达成速度' : (isGain ? '+' : '−') + rate + ' kg/周'], [pace === 'recommended' ? 'AI 独立建议周期' : '期望执行周期', (item.days || '—') + ' 天' + (item.targetDate ? ' · ' + item.targetDate : '')],
                    ['每日热量', (item.dailyCal || '—') + ' kcal']]), item.desc && note(item.desc), item.referenceOnly && note('期望日期不变；仅应用安全营养参考，不承诺达到最终体重。'), item.stageTargetWeight && note('同期阶段目标：' + item.stageTargetWeight + ' kg；最终目标保持不变。'),
                ['custom','stage','recommended'].includes(pace) && note('蛋白 ' + item.proteinGoal + 'g · 碳水 ' + item.carbGoal + 'g · 脂肪 ' + item.fatGoal + 'g'),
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
            plan.requestedOutcome && wrap('pfCard inset', el('strong', '', '我的期望：' + plan.requestedOutcome.days + ' 天 · ' + plan.requestedOutcome.targetDate + ' · ' + plan.requestedOutcome.targetWeight + ' kg'), note(plan.requestedOutcome.reason || '方案按所选期限评估；实际结果不保证。')),
            plan.advisoryOnly && note('期望日期已保留。当前没有适合直接执行的方案，不改变已应用营养目标。'), ...choices, ...(Array.isArray(plan.tips) ? plan.tips.map(note) : []), links.length && fold('联网来源 · ' + links.length, links)
        ], btn('关闭预览', () => api.closeBodyPreview()));
        result.id = 'planPreview';
        return result;
    }
}
