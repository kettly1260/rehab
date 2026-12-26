// @ts-nocheck
(function () {
    if (window.dataPlanUi?.enhanceTodayPage && window.dataPlanUi?.renderTodayAiReminder) return;

    const MANUAL_PENDING_PREFIX = 'rehab:manual-plan-pending:v1:';
    function manualPlanPending(planId) {
        const entries = [];
        try {
            const storage = window.localStorage;
            for (let i = 0; i < (storage?.length || 0); i++) {
                const key = storage.key(i);
                if (!key?.startsWith(MANUAL_PENDING_PREFIX)) continue;
                let entry;
                try { entry = JSON.parse(storage.getItem(key)); } catch { continue; }
                if (entry?.version === 1 && entry.planId === planId && entry.record?.id
                    && key === MANUAL_PENDING_PREFIX + entry.record.id) entries.push(entry);
            }
        } catch {}
        return entries;
    }

    function navButton(pageId) {
        return Array.from(document.querySelectorAll('.nav-item')).find((btn) => (btn.getAttribute('onclick') || '').includes(`'${pageId}'`));
    }

    function formatTime(ts) {
        if (!ts) return '';
        return new Date(Number(ts)).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    }

    function taskSort(task) {
        const order = { 'in-progress': 0, todo: 1, done: 2, skipped: 3 };
        return order[task?.status] ?? 9;
    }

    function taskStatusMeta(task = {}) {
        if (task.status === 'done') return { label: '已完成', icon: 'check_circle', className: 'is-done' };
        if (task.status === 'skipped') return { label: '已跳过', icon: 'remove_circle', className: 'is-skipped' };
        if (task.status === 'in-progress') return { label: '进行中', icon: 'play_circle', className: 'is-current' };
        return { label: '待执行', icon: 'radio_button_unchecked', className: 'is-todo' };
    }

    function taskCategoryMeta(task = {}) {
        if (task.category === 'warmup') return { label: '热身', icon: 'directions_run' };
        if (task.category === 'cooldown') return { label: '拉伸', icon: 'self_improvement' };
        return { label: '主训练', icon: 'fitness_center' };
    }

    function taskConfirmMeta(task = {}) {
        const source = task.policy?.source;
        const blocked = task.policy?.blocked || source === 'blocked';
        const prescription = source === 'prescription' || task.prescriptionActionId;
        const missingOnly = Boolean((task.invalidSpec || task.policy?.missingDose) && !blocked && !task.policy?.riskConfirmRequired && source === 'prescription');
        if (missingOnly) {
            return {
                badge: '医嘱 · 待补充剂量',
                title: '补充医嘱剂量',
                detail: '来自医嘱，请先补充次数或时长。'
            };
        }
        const base = blocked ? '冲突候选' : prescription ? '医嘱' : '非医嘱';
        return {
            badge: `${base} · ${task.userConfirmed ? '已确认' : '待确认'}`,
            title: blocked ? '确认冲突候选动作' : prescription ? '确认医嘱' : '确认非医嘱动作',
            detail: blocked ? '与最近暂停/避免记录冲突。' : prescription ? '来自医嘱，需确认。' : '不是当前明确医嘱动作。'
        };
    }

    function taskSpecText(task = {}) {
        const spec = task.spec || {};
        const category = taskCategoryMeta(task);
        const sets = Math.max(1, Number(spec.sets || 1));
        const reps = Number(spec.reps || 0);
        const work = Number(spec.work || 0);
        if (task.invalidSpec || !task.spec || (reps <= 0 && work <= 0)) {
            return task.spec ? `${category.label} · ${sets}组 · 待补充剂量` : `${category.label} · 待补充剂量`;
        }
        const mode = String(spec.mode || '');
        const isHold = mode ? (mode === 'hold' || mode === 'alt-hold') : (work > 0 && reps <= 1);
        const main = isHold ? (reps > 1 ? `每组${reps}×${work}秒` : `每次${work}秒`) : `每组${reps}次`;
        const weight = Number(spec.weight || 0);
        const weightUnit = spec.weightUnit === 'lb' ? 'lb' : spec.weightUnit === 'band' ? '档' : 'kg';
        const targetRpe = Number(spec.targetRpe || 0);
        const details = [
            weight > 0 ? `负荷${weight}${weightUnit}` : '',
            targetRpe >= 1 ? `目标RPE ${targetRpe}` : '',
            Number(spec.repRest || 0) > 0 ? `次休${Number(spec.repRest || 0)}秒` : '',
            Number(spec.actionRest || 0) > 0 ? `组休${Number(spec.actionRest || 0)}秒` : '',
            (spec.isAlt || mode === 'alt-reps' || mode === 'alt-hold') ? '双侧交替' : ''
        ].filter(Boolean);
        return `${category.label} · ${sets}组 · ${main}${details.length ? ` · ${details.join(' · ')}` : ''}`;
    }

    function hasTaskValidDose(task = {}) {
        if (!task || task.invalidSpec || !task.spec) return false;
        const spec = task.spec;
        if (!Number.isInteger(Number(spec.sets)) || Number(spec.sets) < 1 || Number(spec.sets) > 10000) return false;
        const mode = String(spec.mode || '');
        if (mode === 'hold' || mode === 'alt-hold') return Number(spec.work || 0) > 0;
        if (mode === 'reps' || mode === 'alt-reps') return Number(spec.reps || 0) > 0;
        return Number(spec.reps || 0) > 0 || Number(spec.work || 0) > 0;
    }

    const RX_CHANGED = '处方已更新，请重新加载并核对计划，原训练进度已保留。';
    const DATE_CHANGED = '计划日期或任务已变化，请回到今天核对。';
    const ACTIVE_TRAINING = '已有训练正在进行，请先回到原训练并结束后再开始。';

    function wrongDate(data, plan, date) {
        return date !== undefined && (!date || date !== plan?.date || date !== data.logicalDateKey?.());
    }

    function rejectLaunch(message) {
        window.toast?.show?.(message, 'warning');
        return false;
    }

    function activeTraining() {
        return window.workout?.isPlaying || window.workout?._isStarting || window.cardio?.isRunning
            || window.cardio?._isStarting || window.trainingRuntime?.hasActiveSession?.();
    }

    let reviewingReplacement = false;
    async function confirmPlanReplacement(data) {
        if (reviewingReplacement || !data._confirmModal) return false;
        reviewingReplacement = true;
        let accepted = false;
        try {
            let onClose;
            const closed = new Promise((resolve) => { onClose = resolve; });
            const dialog = await data._confirmModal({
                title: '已有进行中的训练',
                message: '放弃当前未完成的训练，改为执行所选计划？已保存的训练记录不受影响。',
                okText: '放弃当前并开始新训练', cancelText: '继续原训练',
                onOk: () => { accepted = true; }, onClose
            });
            if (!dialog) return false;
            await closed;
            return accepted;
        } finally {
            reviewingReplacement = false;
        }
    }

    function effectiveRx(db, targetDate) {
        const rehabWeekly = db?.health?.rehabWeekly || db?.rehabWeekly || db?.rehabWeeklies || [];
        const prescriptionActions = db?.health?.prescriptionActions || [];
        if (!rehabWeekly.length && !prescriptionActions.length) return null;
        return window.planPolicy.buildPlanPolicyContext({ db: { health: { rehabWeekly, prescriptionActions } }, targetDate });
    }

    function rxRevision(context) {
        return JSON.stringify((context?.allPrescriptionActions || []).map((rx) => [
            rx.prescriptionActionId, rx.prescriptionStatus, rx.executionPolicy, rx.requiresUserConfirm,
            window.planPolicy.prescriptionDoseSnapshot(rx).revision
        ]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
    }

    // Read Rx without hydrating or writing the DB.
    function planExecutionError(data, tasks, persisted, cache = {}, scope) {
        if (data._dbWriteBlocked) return '其他页面已更新数据，请重新加载后再开始。';
        const policy = window.planPolicy;
        const db = data.db || {};
        try {
            const day = data.logicalDateKey?.() || data.dateKey?.(new Date());
            if (scope && (scope.date !== day || !scope.matches(db))) return DATE_CHANGED;
            const context = effectiveRx(db, day);
            if (data.DB_KEY) {
                const raw = window.localStorage?.getItem?.(data.DB_KEY);
                if (raw && (raw !== cache.raw || day !== cache.day)) {
                    const shared = JSON.parse(raw);
                    cache.raw = raw;
                    cache.day = day;
                    cache.revision = rxRevision(effectiveRx(shared, day));
                    cache.modified = Number(shared.lastModified || 0);
                    if (scope) cache.planMatches = scope.matches(shared);
                }
                if (scope && ((raw && !cache.planMatches) || (persisted !== undefined
                    && (data._storageMode === 'idb' ? !scope.matches(persisted) : !raw)))) return DATE_CHANGED;
                const reference = rxRevision(context);
                if (raw && cache.revision !== reference) return RX_CHANGED;
                if (persisted && (!raw || Number(persisted.lastModified || 0) >= cache.modified)
                    && rxRevision(effectiveRx(persisted, day)) !== reference) return RX_CHANGED;
            }
            for (const task of tasks) {
                if (task?.policy?.blocked || task?.policy?.executionPolicy === 'hard_block' || task?.policy?.source === 'blocked') return '该动作已停做，不能确认或执行。';
                if (task?.policy?.missingDose || !hasTaskValidDose(task)) return '请先补全并确认动作剂量。';
                const rx = context && policy.resolvePrescriptionAction(context, task);
                if (!rx) {
                    if (task.prescriptionActionId || task.prescriptionDose || task.policy?.source === 'prescription') return RX_CHANGED;
                    continue;
                }
                if (rx.executionPolicy === 'hard_block') return '该动作已停做，不能确认或执行。';
                if (task.prescriptionActionId && task.prescriptionActionId !== rx.prescriptionActionId) return RX_CHANGED;
                const snapshot = policy.prescriptionDoseSnapshot(rx);
                if (task.prescriptionDose?.revision && task.prescriptionDose.revision !== snapshot.revision) return RX_CHANGED;
                if (rx.requiresUserConfirm && !task.requiresUserConfirm) return RX_CHANGED;
                const expected = snapshot.spec || policy.annotatePlanItem(task, context)?.spec;
                if (!expected) return '最新处方剂量待确认，请先核对。';
                const actual = task.spec;
                const mode = (spec) => window.trainingDosePure?.inferModeFromLegacy?.(spec) || spec.mode;
                const alt = (spec) => Boolean(spec.isAlt || String(spec.mode || '').startsWith('alt-'));
                if (mode(actual) !== mode(expected) || alt(actual) !== alt(expected)
                    || ['sets', 'work', 'reps', 'actionRest', 'repRest', 'groupRest', 'weight', 'targetRpe']
                        .some((key) => expected[key] != null && Number(actual[key] ?? 0) !== Number(expected[key]))
                    || (expected.weight && (actual.weightUnit || 'kg') !== (expected.weightUnit || 'kg'))) return RX_CHANGED;
            }
            return scope && data.logicalDateKey?.() !== day ? DATE_CHANGED : '';
        } catch {
            return '无法核实最新处方，请重新加载后再试。';
        }
    }

    function planStatusClass(type = 'rehab') {
        return ['rehab', 'cut', 'bulk', 'maintenance', 'custom'].includes(type) ? `is-${type}` : 'is-rehab';
    }

    const PLAN_CREATE_ID = 'tidePlanCreateDialog';
    const PLAN_CREATE_TYPES = Object.freeze(['rehab', 'cut', 'bulk', 'maintenance', 'custom']);
    const PLAN_CREATE_DETAILS = Object.freeze({
        rehab: '康复动作与放松安排',
        cut: '减脂目标下的运动安排',
        bulk: '力量训练与增肌目标',
        maintenance: '体能维持与综合活动',
        custom: '按自己的目标安排'
    });

    function normalizePlanTypes(input) {
        const allowed = PLAN_CREATE_TYPES;
        const list = Array.isArray(input) ? input : [input];
        const normalized = list.map((item) => String(item || '').trim()).filter((item) => allowed.includes(item));
        return normalized.length ? [...new Set(normalized)] : ['rehab'];
    }

    window.dataPlanUi = Object.assign(window.dataPlanUi || {}, {
        planStudioDateGuard: true,
        renderTodayPage() { return window.dataViews.renderTodayPage.call(this); },

        enhanceTodayPage() {
            this.renderTodayPage?.();
        },

        selectTodayPlan(planId) {
            this.selectedPlanId = planId;
            this.renderTodayPage?.();
            if ((this._activePageId || document.querySelector?.('.page.active')?.id) === 'workout') {
                this.render?.('workout');
            }
        },

        todayPlanAiTypes() {
            const plans = this.getTodayDailyPlans?.() || [];
            const selected = plans.find((item) => item.id === this.selectedPlanId);
            const ordered = [
                ...(selected ? [selected.type || 'rehab'] : []),
                ...plans.map((item) => item.type || 'rehab')
            ];
            return normalizePlanTypes(ordered);
        },

        openPlanTodayAiSheet() {
            return this.openPlanAiSheet?.('today', this.todayPlanAiTypes());
        },

        async openNewPlanSheet(options = {}) {
            const config = typeof options === 'string' ? { defaultMode: options } : (options || {});
            const prior = document.getElementById(PLAN_CREATE_ID);
            if (prior?.open) return prior;
            if (this._activeModalEl?.isConnected) return false;

            const nav = window.navStack;
            const source = document.activeElement;
            const dialog = document.createElement('dialog');
            if (typeof dialog.showModal !== 'function') {
                window.toast?.show?.('当前浏览器暂不支持打开计划选择器。', 'warning');
                return false;
            }
            const previousTypes = this._newPlanTypes;
            let mode = config.defaultMode === 'week' ? 'week' : 'today';
            this._newPlanTypes = normalizePlanTypes(config.defaultTypes || previousTypes || ['rehab']);
            dialog.id = PLAN_CREATE_ID;
            dialog.className = 'tide-plan-create';
            dialog.setAttribute('aria-labelledby', 'tidePlanCreateTitle');
            dialog.setAttribute('aria-describedby', 'tidePlanCreateNote');
            dialog.innerHTML = `
                <header class="tide-plan-create-head">
                    <div class="tide-plan-create-heading">
                        <span class="tide-plan-create-kicker">计划工作台</span>
                        <h2 id="tidePlanCreateTitle">新建训练计划</h2>
                    </div>
                    <button class="tide-plan-create-close" type="button" data-plan-create-close aria-label="关闭">
                        <span class="material-symbols-rounded" aria-hidden="true">close</span>
                    </button>
                </header>
                <div id="planCreateSheetBody" class="tide-plan-create-body">
                    <p id="tidePlanCreateNote">选择训练目标，可同时创建多种计划。</p>
                    ${this.renderNewPlanSheetBody(PLAN_CREATE_TYPES)}
                    <div class="tide-plan-create-range" role="group" aria-label="AI 生成范围">
                        <span>AI 生成范围</span>
                        <div>
                            <button type="button" data-plan-create-mode="today">今日</button>
                            <button type="button" data-plan-create-mode="week">未来 7 天</button>
                        </div>
                    </div>
                    <p class="tide-plan-create-note">手动创建始终用于今日；AI 先生成草稿，确认后保存。</p>
                </div>
                <footer class="tide-plan-create-actions">
                    <button type="button" data-plan-create-close>关闭</button>
                    <button type="button" data-plan-create-manual>手动创建</button>
                    <button type="button" data-plan-create-ai><span class="material-symbols-rounded" aria-hidden="true">auto_awesome</span><span></span></button>
                </footer>`;

            const paintRange = () => {
                for (const btn of dialog.querySelectorAll('[data-plan-create-mode]')) {
                    btn.setAttribute('aria-pressed', String(btn.dataset.planCreateMode === mode));
                }
                dialog.querySelector('[data-plan-create-ai] span:last-child').textContent = mode === 'week' ? 'AI 7天' : 'AI 今日';
            };
            const restoreFocus = () => {
                if (source?.isConnected && !source.closest?.('[hidden], [inert], [aria-hidden="true"]') &&
                    source.getClientRects?.().length) source.focus?.({ preventScroll: true });
            };
            dialog._rehabRestorePlanFocus = restoreFocus;
            let disposed = false;
            const remove = () => {
                if (disposed) return true;
                disposed = true;
                if (this._activeModalEl === dialog) this._activeModalEl = null;
                delete dialog._rehabOnClose;
                if (dialog.open) dialog.close();
                dialog.remove();
                restoreFocus();
                return true;
            };
            const requestClose = () => {
                if (nav?.top?.()?.id === PLAN_CREATE_ID) return nav.requestClose('modal', PLAN_CREATE_ID);
                // Never close a newer owner just because the picker is being disposed.
                return remove();
            };
            const outside = event => {
                if (event.target !== dialog) return false;
                const box = dialog.getBoundingClientRect();
                return event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top || event.clientY >= box.bottom;
            };
            let backdropPressed = false;
            dialog._rehabOnClose = remove;
            dialog.addEventListener('cancel', event => { event.preventDefault(); requestClose(); });
            dialog.addEventListener('close', () => { if (!disposed) requestClose(); });
            dialog.addEventListener('pointerdown', event => { backdropPressed = outside(event); });
            dialog.addEventListener('click', event => {
                if (backdropPressed && outside(event)) requestClose();
                backdropPressed = false;
                const button = event.target.closest?.('button');
                if (!button || !dialog.contains(button)) return;
                if (button.hasAttribute('data-plan-create-close')) requestClose();
                else if (button.dataset.planCreateType) this.toggleNewPlanType(button.dataset.planCreateType);
                else if (button.dataset.planCreateMode) {
                    mode = button.dataset.planCreateMode === 'week' ? 'week' : 'today';
                    paintRange();
                } else if (button.hasAttribute('data-plan-create-manual')) void this.createSelectedPlans(false);
                else if (button.hasAttribute('data-plan-create-ai')) void this.createSelectedPlans(mode);
            });
            paintRange();
            try {
                document.body.append(dialog);
                dialog.showModal();
                this._activeModalEl = dialog;
                nav?.open?.('modal', PLAN_CREATE_ID, remove);
                if (nav && (nav.top()?.id !== PLAN_CREATE_ID || window.history?.state?.id !== PLAN_CREATE_ID)) {
                    if (nav.top()?.id === PLAN_CREATE_ID) nav.popType?.('modal', PLAN_CREATE_ID);
                    this._newPlanTypes = previousTypes;
                    remove();
                    return false;
                }
                dialog.querySelector('[data-plan-create-type][aria-pressed="true"]')?.focus();
                return dialog;
            } catch (error) {
                window.errorBus?.report?.('plan-create.open', error);
                if (nav?.top?.()?.id === PLAN_CREATE_ID) nav.popType?.('modal', PLAN_CREATE_ID);
                this._newPlanTypes = previousTypes;
                remove();
                return false;
            }
        },

        renderNewPlanSheetBody(types = PLAN_CREATE_TYPES) {
            const selected = new Set(normalizePlanTypes(this._newPlanTypes || ['rehab']));
            const options = (Array.isArray(types) ? types : PLAN_CREATE_TYPES).filter(type => PLAN_CREATE_TYPES.includes(type));
            return `<div class="tide-plan-create-types" role="group" aria-label="训练目标">
                ${options.map(type => {
                    const meta = this.planTypeMeta?.(type) || { label: type, icon: 'event_note' };
                    return `<button class="tide-plan-create-option" type="button" data-plan-create-type="${type}" aria-pressed="${selected.has(type)}">
                        <span class="tide-plan-create-glyph material-symbols-rounded" aria-hidden="true">${this.escapeHtml(meta.icon)}</span>
                        <span class="tide-plan-create-copy"><strong>${this.escapeHtml(meta.label)}</strong><small>${PLAN_CREATE_DETAILS[type]}</small></span>
                        <span class="tide-plan-create-check material-symbols-rounded" aria-hidden="true">check</span>
                    </button>`;
                }).join('')}
            </div>`;
        },

        toggleNewPlanType(type = 'rehab') {
            if (!PLAN_CREATE_TYPES.includes(type)) return;
            const set = new Set(normalizePlanTypes(this._newPlanTypes || ['rehab']));
            if (set.has(type) && set.size > 1) set.delete(type);
            else set.add(type);
            this._newPlanTypes = [...set];
            // Update the pressed state without replacing the focused button.
            const body = document.getElementById('planCreateSheetBody');
            body?.querySelectorAll('[data-plan-create-type]').forEach(button =>
                button.setAttribute('aria-pressed', String(set.has(button.dataset.planCreateType))));
        },

        async createSelectedPlans(openAi = true) {
            const types = normalizePlanTypes(this._newPlanTypes || ['rehab']);
            if (openAi) {
                const picker = this._activeModalEl;
                if (!picker?.querySelector('#planCreateSheetBody')) return;
                const action = picker.querySelector('[data-plan-create-ai]');
                if (action?.getAttribute('aria-busy') === 'true') return;
                const controls = [...(picker.querySelectorAll?.('[data-plan-create-type], [data-plan-create-mode], [data-plan-create-manual], [data-plan-create-ai]') || [])];
                for (const control of controls) control.disabled = true;
                action?.setAttribute('aria-busy', 'true');
                const from = { picker, entry: window.navStack?.top?.(), restoreFocus: picker._rehabRestorePlanFocus };
                const failed = () => {
                    if (picker.isConnected) window.toast?.show?.('AI 计划暂时无法打开，请重试。', 'error');
                };
                try {
                    if (!this.openPlanAiSheet || await this.openPlanAiSheet(openAi === 'week' ? 'week' : 'today', types, from) === false) failed();
                    else if (!picker.isConnected) document.querySelector?.('#planAiSheet:not(.hidden) .md-modal-head button')?.focus();
                } catch (error) {
                    window.errorBus?.report?.('plan-ai.handoff', error);
                    failed();
                } finally {
                    if (picker.isConnected) {
                        for (const control of controls) control.disabled = false;
                        action?.removeAttribute('aria-busy');
                        if (!picker.contains?.(document.activeElement)) action?.focus();
                    }
                }
                return;
            }
            const today = this.logicalDateKey?.() || this.dateKey(new Date());
            const created = types.map((type) => {
                const meta = this.planTypeMeta?.(type) || { label: '训练计划' };
                const existing = this.getDailyPlans?.(today)?.find((plan) => (plan.type || 'rehab') === type);
                return existing || this.createDailyPlan?.({
                    date: today,
                    type,
                    title: meta.label,
                    source: 'manual',
                    items: type === 'rehab' ? this.seedTasksFromPrefs?.() || [] : []
                }, { render: false });
            }).filter(Boolean);
            this.selectedPlanId = created[0]?.id || '';
            this.save?.({ render: false });
            this._closeActiveModal();
            this.renderTodayPage?.();
        },

        renderTodayAiReminder() {
            const collapsed = this.isCollapsed?.('todayAiReminder', true) ?? true;
            const content = this.renderContextAiCard?.('today') || `<div class="context-ai-card context-ai-placeholder"><div class="context-ai-head"><div><span class="cardio-kicker">AI 建议</span><h3>综合分析</h3><small>配置 AI 后，可结合今日饮食、训练和体重记录生成建议</small></div><span class="context-ai-icon material-symbols-rounded">psychology</span></div><div class="context-ai-actions"><button class="md-btn md-btn-tonal" type="button" onclick="ui.tab('ai-coach', document.querySelectorAll('.nav-item')[3])">打开 AI</button></div></div>`;
            return `<div class="md-card collapsible-card today-ai-reminder ${collapsed ? 'collapsed' : ''}"><button class="panel-head collapsible-head-btn" type="button" aria-expanded="${!collapsed}" aria-controls="todayAiReminderBody" onclick="data.toggleCollapse('todayAiReminder'); this.nextElementSibling.toggleAttribute('inert', this.getAttribute('aria-expanded') === 'false')"><div><span class="cardio-kicker">AI</span><h3>今日 AI 提醒</h3><small>展开查看快速建议</small></div><span class="collapse-btn"><span class="material-symbols-rounded">${collapsed ? 'expand_more' : 'expand_less'}</span></span></button><div id="todayAiReminderBody" class="collapse-content"${collapsed ? ' inert' : ''}>${content}</div></div>`;
        },

        renderPlanTaskDrawerBody(planId) {
            const activePlans = this.activeRecords?.(this.db.dailyPlans || []) || [];
            const plan = planId ? activePlans.find((item) => item.id === planId) : this.getTodayDailyPlan?.();
            if (!plan) return '<div class="plan-empty">暂无训练任务</div>';
            const planMeta = this.planTypeMeta?.(plan.type, plan.title) || { label: '训练计划', icon: 'event_note' };
            const completion = this.completionRate?.(plan) || { done: 0, total: 0, rate: 0 };
            const items = (plan.items || []).filter((item) => !item.deleted).sort((a, b) => taskSort(a) - taskSort(b));
            const pending = new Set(manualPlanPending(plan.id).map(entry => entry.taskId));
            const completed = Math.max(0, completion.done - items.filter(item => item.status === 'done' && pending.has(item.id)).length);
            const sections = [
                ['待运动', 'todo', items.filter(item => pending.has(item.id) || item.status === 'todo' || item.status === 'in-progress')],
                ['已完成', 'done', items.filter(item => !pending.has(item.id) && item.status === 'done')],
                ['已跳过', 'skipped', items.filter(item => !pending.has(item.id) && item.status === 'skipped')]
            ];
            return `<div class="plan-task-drawer"><div class="plan-drawer-summary ${planStatusClass(plan.type)}"><span class="material-symbols-rounded plan-drawer-summary-icon">${planMeta.icon}</span><span class="plan-drawer-summary-copy"><strong>${this.escapeHtml(plan.title || planMeta.label)}</strong><small>${completion.total ? `${completed}/${completion.total} 完成` : '暂无待完成训练'}${plan.notes ? ` · ${this.escapeHtml(plan.notes)}` : ''}</small></span><button class="md-btn md-btn-tonal plan-cancel-day-btn" type="button" data-cancel-plan-id="${this.escapeHtml(plan.id)}" title="取消今日计划" aria-label="取消今日计划"><span class="material-symbols-rounded">event_busy</span><span>取消计划</span></button></div>
                <div class="plan-drawer-toolbar" style="display:flex; justify-content:flex-end; gap:8px; margin:8px 0;">${sections[0][2].length > 1 ? `<button class="md-btn md-btn-filled" type="button" data-plan-start-continuous="${this.escapeHtml(plan.id)}">连续完成 (${sections[0][2].length})</button>` : ''}<button class="md-btn md-btn-tonal plan-add-task-btn" type="button" data-open-add-task-plan-id="${this.escapeHtml(plan.id)}"><span class="material-symbols-rounded">add</span> 添加动作</button></div>
                ${sections.map(([label, key, list]) => `
                    <section class="plan-section plan-section-${key}"><div class="plan-section-head"><strong>${label}</strong><small>${list.length}</small></div>
                        ${list.length ? list.map((task, index) => this.renderPlanTaskRow(plan.id, task, index + 1, false, pending.has(task.id))).join('') : '<div class="plan-empty">暂无</div>'}
                    </section>
                `).join('')}
            </div>`;
        },

        openPlanTaskDrawer(planId) {
            this.closePlanTaskDrawerInternal?.();
            const modal = document.createElement('div');
            modal.id = 'planTaskDrawer';
            modal.className = 'md-modal md-modal-sheet';
            modal.setAttribute('aria-hidden', 'false');
            modal.innerHTML = `
                <div class="md-modal-backdrop" data-modal-close></div><div class="md-modal-card md-modal-sheet-card"><div class="md-modal-head"><strong>今日训练任务</strong><button class="icon-btn" type="button" data-modal-close aria-label="关闭"><span class="material-symbols-rounded">close</span></button></div><div class="md-modal-body" id="planTaskDrawerBody">${this.renderPlanTaskDrawerBody(planId)}</div></div>`;
            modal.querySelectorAll('[data-modal-close]').forEach((btn) => {
                btn.addEventListener('click', () => this.closePlanTaskDrawer?.());
            });
            modal.querySelectorAll('[data-cancel-plan-id]').forEach((btn) => {
                btn.addEventListener('click', (event) => {
                    event.preventDefault();
                    this.cancelDailyPlanConfirm?.(btn.getAttribute('data-cancel-plan-id') || '');
                });
            });
            modal.addEventListener('click', (event) => {
                const contBtn = event.target.closest('[data-plan-start-continuous]');
                if (contBtn) {
                    event.preventDefault();
                    const pId = contBtn.getAttribute('data-plan-start-continuous') || planId;
                    contBtn.disabled = true;
                    Promise.resolve(window.trainingUi ? null : window.loadAppScript?.('training-ui'))
                        .then(() => window.trainingUi?.startTodayPlanContinuous?.(pId))
                        .catch(() => rejectLaunch('训练模块尚未就绪，请重试。'))
                        .finally(() => { contBtn.disabled = false; });
                    return;
                }
                const addBtn = event.target.closest('[data-open-add-task-plan-id]');
                if (addBtn) {
                    event.preventDefault();
                    const pId = addBtn.getAttribute('data-open-add-task-plan-id') || planId;
                    this.openAddPlanTaskModal?.(pId);
                    return;
                }
                const actionBtn = event.target.closest('[data-plan-task-action]');
                if (actionBtn) {
                    event.preventDefault();
                    event.stopPropagation();
                    const action = actionBtn.getAttribute('data-plan-task-action');
                    const pId = actionBtn.getAttribute('data-plan-id') || planId;
                    const tId = actionBtn.getAttribute('data-task-id');
                    if (action === 'edit') this.openPlanTaskEdit?.(pId, tId);
                    else if (action === 'done') this.markPlanTaskDone?.(pId, tId);
                    else if (action === 'menu') this.openPlanTaskMenu?.(pId, tId);
                    return;
                }
                const mainBtn = event.target.closest('[data-plan-task-tap-plan-id]');
                if (mainBtn) {
                    event.preventDefault();
                    const pId = mainBtn.getAttribute('data-plan-task-tap-plan-id') || planId;
                    const tId = mainBtn.getAttribute('data-plan-task-tap-task-id');
                    this.handlePlanTaskTap?.(pId, tId);
                    return;
                }
            });
            document.body.appendChild(modal);
            this._planTaskDrawerEl = modal;
            window.navStack?.open?.('drawer', 'planTaskDrawer', () => this.closePlanTaskDrawerInternal());
        },

        closePlanTaskDrawer() {
            return window.navStack?.requestClose?.('drawer', 'planTaskDrawer') || this.closePlanTaskDrawerInternal();
        },

        closePlanTaskDrawerInternal() {
            const el = this._planTaskDrawerEl || document.getElementById('planTaskDrawer');
            el?.remove?.();
            this._planTaskDrawerEl = null;
            return true;
        },

        cancelDailyPlanConfirm(planId) {
            const plan = this.activeRecords?.(this.db.dailyPlans || []).find((item) => item.id === planId);
            if (!plan) return;
            const title = plan.title || this.planTypeMeta?.(plan.type, plan.title)?.label || '今日计划';
            this._confirmModal({
                title: '取消今日计划',
                icon: 'event_busy',
                message: `确定取消「${title}」？\n计划会软删除，历史记录和已完成训练不会被删除。`,
                okText: '取消计划',
                cancelText: '返回',
                danger: true,
                onOk: () => {
                    const changed = this.cancelDailyPlan?.(planId, { render: false });
                    if (!changed) return;
                    this.closePlanTaskDrawer?.();
                    this.updatePlanWorkoutBanner?.();
                    this.render?.();
                }
            });
        },

        renderPlanTaskRow(planId, task, index, compact = false, pending = false) {
            const feedbackBits = [];
            if (task.feedback?.painScore != null) feedbackBits.push(`疼痛 ${task.feedback.painScore}/10${task.feedback.painPart ? ` ${this.escapeHtml(task.feedback.painPart)}` : ''}`);
            if (task.feedback?.noIncrease) feedbackBits.push('不加量');
            if (task.feedback?.keepNextTime) feedbackBits.push('下次保持');
            if (task.feedback?.wantsContinue === false) feedbackBits.push('不想继续');
            if (task.feedback?.unsuitable) feedbackBits.push('不适合');
            const doneMeta = task.feedback?.doneAt ? `<small>${formatTime(task.feedback.doneAt)}${feedbackBits.length ? ` · ${feedbackBits.join(' · ')}` : ''}${task.feedback?.note ? ` · ${this.escapeHtml(task.feedback.note)}` : ''}</small>` : '';
            const meta = pending ? { label: '待保存', icon: 'pending', className: 'is-todo' } : taskStatusMeta(task);
            const confirmMeta = taskConfirmMeta(task);
            const policyBadge = task.requiresUserConfirm
                ? `<span class="plan-policy-badge ${task.userConfirmed ? 'is-confirmed' : 'is-warning'}">${confirmMeta.badge}</span>`
                : '';
            const safePlanId = this.escapeHtml(planId);
            const safeTaskId = this.escapeHtml(task.id);
            return `<div class="plan-task-row ${meta.className}"><button class="plan-task-main" type="button" data-plan-task-tap-plan-id="${safePlanId}" data-plan-task-tap-task-id="${safeTaskId}"><span class="plan-task-order">${index}</span><span class="plan-task-body"><span class="plan-task-title"><strong>${this.escapeHtml(task.name || '未命名任务')}</strong><em><span class="material-symbols-rounded">${meta.icon}</span>${meta.label}</em></span>
                        ${policyBadge}
                        <small>${taskSpecText(task)}${task.currentLevel ? ` · Lv${task.currentLevel}` : ''}${task.userOverride ? ' · 已锁定' : ''}${task.invalidSpec ? ' · ⚠️ 参数不完整' : ''}</small>
                        ${!compact && doneMeta}
                    </span></button><div class="plan-task-actions"><button class="md-icon-btn" type="button" data-plan-task-action="edit" data-plan-id="${safePlanId}" data-task-id="${safeTaskId}" aria-label="编辑动作"><span class="material-symbols-rounded">edit</span></button><button class="md-icon-btn" type="button" data-plan-task-action="done" data-plan-id="${safePlanId}" data-task-id="${safeTaskId}" aria-label="${pending ? '重试保存' : '手动完成'}"><span class="material-symbols-rounded">${pending ? 'refresh' : 'done'}</span></button><button class="md-icon-btn" type="button" data-plan-task-action="menu" data-plan-id="${safePlanId}" data-task-id="${safeTaskId}" aria-label="更多"><span class="material-symbols-rounded">more_vert</span></button></div></div>`;
        },

        renderPlanManualStrip() {
            return `<div class="plan-manual-strip"><div class="quick-dock"><button class="record-quick-btn" type="button" data-plan-quick="weight" onclick="data.openWeightModal()"><span class="material-symbols-rounded">monitor_weight</span><span>记体重</span></button><button class="record-quick-btn" type="button" data-plan-quick="diet" onclick="data.openDietModal()"><span class="material-symbols-rounded">restaurant</span><span>记饮食</span></button><button class="record-quick-btn" type="button" data-plan-quick="cardio" onclick="data.openExerciseModal()"><span class="material-symbols-rounded">fitness_center</span><span>记运动</span></button><button class="record-quick-btn record-quick-btn-ai context-ai-btn" type="button" data-plan-quick="ai" data-ai-ctx="today" data-ai-idx="0"><span class="material-symbols-rounded">psychology</span><span>问 AI</span></button></div></div>`;
        },

        togglePlanTodayExpanded() {
            this.planTodayExpanded = !this.planTodayExpanded;
            this.renderTodayPage?.();
        },

        async openPlanTaskEdit(planId, taskId) {
            const needsLoad = typeof window.loadAppScript === 'function' && !window.dataPlanAi?.searchPlanActionChoices;
            if (needsLoad) {
                if (this._planTaskEditBusy) return;
                this._planTaskEditBusy = true;
                document.querySelectorAll('[onclick*="openPlanTaskEdit"]').forEach((node) => {
                    if (!(node instanceof HTMLElement)) return;
                    if ('disabled' in node) node.disabled = true;
                    node.setAttribute('aria-busy', 'true');
                    node.classList.add('is-action-busy');
                });
            }
            try {
                if (needsLoad) {
                    await window.loadAppScript('plan-ai');
                    this.refreshModules?.();
                }
            } catch (e) {
                window.errorBus?.report?.('lazy-plan.openPlanTaskEdit', e);
                window.toast?.show?.('编辑计划模块加载失败，请稍后重试。', 'error');
                return;
            } finally {
                if (needsLoad) {
                    this._planTaskEditBusy = false;
                    document.querySelectorAll('[onclick*="openPlanTaskEdit"]').forEach((node) => {
                        if (!(node instanceof HTMLElement)) return;
                        if ('disabled' in node) node.disabled = false;
                        node.removeAttribute('aria-busy');
                        node.classList.remove('is-action-busy');
                    });
                }
            }
            const { task } = this.findTask?.(planId, taskId) || {};
            if (!task) return;
            const current = task.spec || {};
            const category = task.category || 'main';
            const inferredMode = current.mode || (current.isAlt
                ? (Number(current.work || 0) > 0 && Number(current.reps || 0) <= 1 ? 'alt-hold' : 'alt-reps')
                : (Number(current.work || 0) > 0 && Number(current.reps || 0) <= 1 ? 'hold' : 'reps'));
            const weightUnit = /^(?:kg|lb|band)$/.test(current.weightUnit) ? current.weightUnit : 'kg';
            return this._openModal({
                title: '编辑计划动作',
                icon: 'edit',
                bodyHtml: `
                    <div class="md-grid modal-grid" style="gap:10px"><div class="md-field span-full"><input id="planEditName" type="text" placeholder=" " autocomplete="off" value="${this.escapeHtml(task.name || '')}" oninput="data.renderPlanEditActionSuggestions?.(this)" onfocus="data.renderPlanEditActionSuggestions?.(this)"><label>动作名称</label></div><div id="planEditActionSuggestions" class="plan-action-suggestions span-full"></div><div class="md-field"><select id="planEditCategory"><option value="warmup" ${category === 'warmup' ? 'selected' : ''}>热身</option><option value="main" ${category === 'main' ? 'selected' : ''}>主训练</option><option value="cooldown" ${category === 'cooldown' ? 'selected' : ''}>拉伸/放松</option></select><label>阶段</label></div><div class="md-field"><select id="planEditMode"><option value="reps" ${inferredMode === 'reps' ? 'selected' : ''}>计次 (reps)</option><option value="hold" ${inferredMode === 'hold' ? 'selected' : ''}>计时保持 (hold)</option><option value="alt-reps" ${inferredMode === 'alt-reps' ? 'selected' : ''}>双侧计次 (alt-reps)</option><option value="alt-hold" ${inferredMode === 'alt-hold' ? 'selected' : ''}>双侧计时 (alt-hold)</option></select><label>执行模式</label></div><div class="md-field"><input id="planEditSets" type="number" min="1" placeholder=" " value="${current.sets ? Number(current.sets) : ''}"><label>组数</label></div><div class="md-field"><input id="planEditReps" type="number" min="0" placeholder=" " value="${current.reps != null && !task.invalidSpec ? Number(current.reps) : ''}"><label>次数</label></div><div class="md-field"><input id="planEditWork" type="number" min="0" placeholder=" " value="${current.work != null && !task.invalidSpec ? Number(current.work) : ''}"><label>时长（秒）</label></div><div class="md-field"><input id="planEditRest" type="number" min="0" placeholder=" " value="${Number(current.actionRest || 0)}"><label>组间休息</label></div><div class="md-field"><input id="planEditRepRest" type="number" min="0" placeholder=" " value="${Number(current.repRest || 0)}"><label>次/侧间休息（秒）</label></div><div class="md-field"><input id="planEditWeight" type="number" min="0" step="0.5" placeholder=" " value="${Number(current.weight || 0) > 0 ? Number(current.weight) : ''}"><label>目标负荷（可选）</label></div><div class="md-field"><select id="planEditWeightUnit"><option value="kg" ${weightUnit === 'kg' ? 'selected' : ''}>kg</option><option value="lb" ${weightUnit === 'lb' ? 'selected' : ''}>lb</option><option value="band" ${weightUnit === 'band' ? 'selected' : ''}>弹力带档位</option></select><label>负荷单位</label></div><div class="md-field"><input id="planEditTargetRpe" type="number" min="1" max="10" step="0.5" placeholder=" " value="${Number(current.targetRpe || 0) >= 1 ? Number(current.targetRpe) : ''}"><label>目标 RPE 1-10（可选）</label></div><label class="plan-edit-alt"><input id="planEditIsAlt" type="checkbox" ${current.isAlt || inferredMode.startsWith('alt-') ? 'checked' : ''}><span>双侧交替（左右换边）</span></label>${current.groupRest != null && Number(current.groupRest) > 0 ? `<small class="md-muted span-full" data-plan-edit-group-rest-note>原方案动作间休息 ${Number(current.groupRest)} 秒（今日计划每项反馈后手动开始下一项）</small>` : ''}<div class="md-field span-full"><input id="planEditReason" type="text" placeholder=" " value="${this.escapeHtml(task.aiReasoning || '')}"><label>修改理由/备注（可选）</label></div></div>`,
                actionsHtml: `
                    <button class="md-btn" type="button" data-modal-close>取消</button><button class="md-btn md-btn-filled" type="button" data-save-task-edit>保存</button>
                `,
                onMount: (root, close) => {
                    const modeEl = root.querySelector('#planEditMode');
                    const altEl = root.querySelector('#planEditIsAlt');
                    modeEl?.addEventListener('change', () => {
                        if (altEl) altEl.checked = String(modeEl.value || '').startsWith('alt-');
                    });
                    altEl?.addEventListener('change', () => {
                        if (!modeEl) return;
                        const hold = modeEl.value === 'hold' || modeEl.value === 'alt-hold';
                        modeEl.value = altEl.checked ? (hold ? 'alt-hold' : 'alt-reps') : (hold ? 'hold' : 'reps');
                    });
                    root.querySelector('[data-save-task-edit]')?.addEventListener('click', () => {
                        this.savePlanTaskEdit(planId, taskId);
                    });
                }
            });
        },

        savePlanTaskEdit(planId, taskId) {
            const durable = typeof this.flush === 'function';
            const saver = window.planPreparedSave;
            const pending = saver?.current(this);
            if (pending) return saver.retry(this, pending);
            if (durable && !saver?.writable(this)) {
                window.toast?.show?.('本机草稿待核对，请刷新后重试，未修改计划。', 'error');
                return;
            }
            const button = document.querySelector?.('[data-save-task-edit]');
            const modal = this._activeModalEl;
            const { plan, task } = this.findTask?.(planId, taskId) || {};
            if (!plan || !task) return;
            const nameInput = document.getElementById('planEditName');
            const previousName = String(task.name || '').trim();
            const name = String(nameInput?.value || '').trim();
            const nextName = name || task.name || '未命名任务';
            const nameChanged = nextName !== previousName;
            const category = String(document.getElementById('planEditCategory')?.value || task.category || 'main');
            const curSpec = task.spec || {};
            const readVal = (id, fallback) => {
                const raw = document.getElementById(id)?.value;
                return raw == null || String(raw).trim() === '' ? fallback : Number(raw);
            };
            const sets = readVal('planEditSets', Number(curSpec.sets || 1));
            const rawReps = readVal('planEditReps', 0);
            const rawWork = readVal('planEditWork', 0);
            const actionRest = readVal('planEditRest', Number(curSpec.actionRest || 0));
            const repRest = readVal('planEditRepRest', Number(curSpec.repRest || 0));
            const rawMode = String(document.getElementById('planEditMode')?.value || curSpec.mode || 'reps');
            const isAlt = !!document.getElementById('planEditIsAlt')?.checked || rawMode.startsWith('alt-');
            const isHold = rawMode === 'hold' || rawMode === 'alt-hold';
            const mode = isAlt ? (isHold ? 'alt-hold' : 'alt-reps') : (isHold ? 'hold' : 'reps');
            const weightRaw = document.getElementById('planEditWeight')?.value;
            const weight = weightRaw != null && String(weightRaw).trim() !== '' ? Number(weightRaw) : null;
            const weightUnitRaw = String(document.getElementById('planEditWeightUnit')?.value || curSpec.weightUnit || 'kg');
            const weightUnit = /^(?:kg|lb|band)$/.test(weightUnitRaw) ? weightUnitRaw : 'kg';
            const rpeRaw = document.getElementById('planEditTargetRpe')?.value;
            const targetRpe = rpeRaw != null && String(rpeRaw).trim() !== '' ? Number(rpeRaw) : null;

            if (!Number.isFinite(sets) || sets < 1) {
                window.toast?.show?.('组数至少为 1', 'error');
                return;
            }
            if ([rawReps, rawWork, actionRest, repRest].some((n) => !Number.isFinite(n) || n < 0)) {
                window.toast?.show?.('剂量参数不能为负数', 'error');
                return;
            }
            if (weight !== null && (!Number.isFinite(weight) || weight < 0)) {
                window.toast?.show?.('目标负荷不能为负数', 'error');
                return;
            }
            if (targetRpe !== null && (!Number.isFinite(targetRpe) || targetRpe < 1 || targetRpe > 10)) {
                window.toast?.show?.('目标 RPE 需在 1 到 10 之间', 'error');
                return;
            }
            if (isHold && rawWork <= 0) {
                window.toast?.show?.('计时模式请填写每次秒数（大于 0）', 'error');
                return;
            }
            if (!isHold && rawReps <= 0) {
                window.toast?.show?.('计次模式请填写每组次数（大于 0）', 'error');
                return;
            }

            const wasConfirmed = nameChanged ? false : task.userConfirmed === true;
            const prevPolicy = task.policy && typeof task.policy === 'object' ? { ...task.policy } : {};
            const hasIndependentRisk = Boolean(
                prevPolicy.riskConfirmRequired
                || prevPolicy.blocked
                || prevPolicy.cautious
                || (prevPolicy.source === 'non-prescription' && !wasConfirmed)
                || (task.requiresUserConfirm && !task.invalidSpec && !prevPolicy.missingDose && !wasConfirmed)
            );
            task.name = nextName;
            task.category = ['warmup', 'main', 'cooldown'].includes(category) ? category : 'main';
            const choiceId = nameInput?.getAttribute?.('data-plan-edit-choice-id') || '';
            const choice = this.resolvePlanActionChoiceForText?.(task.name, choiceId) || null;
            const keptGroupRest = choice?.spec?.groupRest ?? curSpec.groupRest;
            const nextSpec = {
                sets: Math.max(1, Math.round(sets)),
                reps: isHold ? Math.max(1, Math.round(rawReps || 1)) : Math.max(1, Math.round(rawReps)),
                work: isHold ? Math.max(1, Math.round(rawWork)) : Math.max(0, Math.round(rawWork)),
                actionRest: Math.max(0, Math.round(actionRest)),
                repRest: Math.max(0, Math.round(repRest)),
                ...(keptGroupRest !== undefined && keptGroupRest !== null && keptGroupRest !== '' && Number.isFinite(Number(keptGroupRest)) ? { groupRest: Math.max(0, Math.round(Number(keptGroupRest))) } : {}),
                isAlt,
                mode
            };
            if (weight !== null && weight > 0) {
                nextSpec.weight = Math.round(weight * 100) / 100;
                nextSpec.weightUnit = weightUnit;
            }
            if (targetRpe !== null) {
                nextSpec.targetRpe = Math.round(targetRpe * 10) / 10;
            }
            task.spec = nextSpec;
            task.aiReasoning = String(document.getElementById('planEditReason')?.value || '').trim();
            task.invalidSpec = false;
            if (prevPolicy.missingDose) prevPolicy.missingDose = false;
            if (choice || nameChanged) {
                const meta = choice || window.planPolicy?.actionMetaForName?.([task.name, task.aiReasoning].filter(Boolean).join(' ')) || {};
                task.actionKey = choice?.actionKey || meta.actionKey || '';
                task.canonicalName = choice?.canonicalName || meta.canonicalName || task.name || '';
                task.progressionGroup = choice?.progressionGroup || meta.progressionGroup || '';
                task.progressionLevel = Number(choice?.progressionLevel ?? meta.progressionLevel ?? 0);
                task.chainId = choice?.chainId || meta.chainId || '';
                if (choice?.sourceActionId) task.sourceActionId = choice.sourceActionId;
                else delete task.sourceActionId;
                if (choice?.prescriptionActionId) task.prescriptionActionId = choice.prescriptionActionId;
                else delete task.prescriptionActionId;
                task.policy = {
                    ...prevPolicy,
                    source: choice?.source || 'user-edit',
                    choiceLabel: choice?.sourceLabel || '',
                    prescriptionName: choice?.source === 'prescription' ? choice.name : ''
                };
            } else {
                task.policy = { ...prevPolicy };
            }
            if (!hasIndependentRisk && !task.policy?.riskConfirmRequired && !task.policy?.blocked && !task.policy?.cautious) {
                task.requiresUserConfirm = false;
                task.userConfirmed = true;
            } else {
                task.requiresUserConfirm = true;
                task.userConfirmed = wasConfirmed;
            }
            const prefs = this.ensurePlanPrefs?.() || {};
            if (prefs.askOnEdit !== 'pass_default') task.userOverride = true;
            if (prefs.askOnEdit === 'pass_default') task.userOverride = false;
            this.touchRecord(task, ['name', 'category', 'spec', 'aiReasoning', 'userOverride', 'actionKey', 'canonicalName', 'progressionGroup', 'progressionLevel', 'chainId', 'sourceActionId', 'prescriptionActionId', 'policy']);
            this.touchRecord(plan, ['items']);
            if (!durable) { this.save(); this._closeActiveModal(); return; }
            return saver.submit(this, {
                button,
                controls: 'input, select, textarea',
                owns: () => this._activeModalEl === modal && button === document.querySelector?.('[data-save-task-edit]'),
                finish: owned => {
                    if (owned) this._closeActiveModal();
                    this.render?.();
                    if (!owned) window.toast?.show?.('计划修改已保存', 'success');
                }
            });
        },

        openAddPlanTaskModal(planId) {
            const activePlans = this.activeRecords?.(this.db.dailyPlans || []) || [];
            const plan = planId ? activePlans.find((item) => item.id === planId) : this.getTodayDailyPlan?.();
            if (!plan) return;
            const policyContext = window.rehabPolicy?.buildPlanPolicyContext?.({ db: this.db, types: [plan.type || 'rehab'] });
            const candidatePrescriptions = policyContext?.mustKeepActions?.length
                ? policyContext.mustKeepActions
                : (policyContext?.preferredActions?.length ? policyContext.preferredActions : (policyContext?.prescriptionActions || []));
            const blockedKeys = new Set((policyContext?.hardBlocks || []).map((b) => b.actionKey || b.canonicalName || b.name));
            const validPrescriptions = candidatePrescriptions.filter((act) => {
                const key = act.actionKey || act.canonicalName || act.name;
                return !blockedKeys.has(key) && act.policyType !== 'blocked' && act.status !== 'dropped';
            });

            return this._openModal({
                title: '添加计划动作',
                icon: 'add_circle',
                bodyHtml: `
                    <div class="md-grid modal-grid" style="gap:10px">
                        <div class="md-field span-full">
                            <input id="planAddName" type="text" placeholder=" " autocomplete="off" oninput="data.renderPlanEditActionSuggestions?.(this)" onfocus="data.renderPlanEditActionSuggestions?.(this)">
                            <label>动作名称</label>
                        </div>
                        <div id="planAddActionSuggestions" class="plan-action-suggestions span-full"></div>
                        ${validPrescriptions.length ? `
                            <div class="span-full" style="margin-top:-4px; margin-bottom:4px;">
                                <small style="display:block; margin-bottom:6px; opacity:0.8;">可直接选择处方动作：</small>
                                <div style="display:flex; flex-wrap:wrap; gap:6px;">
                                    ${validPrescriptions.slice(0, 6).map((act) => {
                                        const name = act.displayName || act.canonicalName || act.name;
                                        return `<button type="button" class="md-btn md-btn-tonal plan-fill-prescription-btn" style="padding:4px 8px; font-size:12px; height:auto; min-height:28px;" data-action-name="${this.escapeHtml(name)}" data-prescription-id="${this.escapeHtml(act.prescriptionActionId || act.id || '')}">${this.escapeHtml(name)}</button>`;
                                    }).join('')}
                                </div>
                            </div>
                        ` : ''}
                        <div class="md-field">
                            <select id="planAddCategory">
                                <option value="main" selected>主训练</option>
                                <option value="warmup">热身</option>
                                <option value="cooldown">拉伸/放松</option>
                            </select>
                            <label>阶段</label>
                        </div>
                        <div class="md-field"><input id="planAddSets" type="number" placeholder=" " value="3"><label>组数</label></div>
                        <div class="md-field"><input id="planAddReps" type="number" placeholder=" " value="12"><label>次数</label></div>
                        <div class="md-field"><input id="planAddWork" type="number" placeholder=" " value="0"><label>时长（秒）</label></div>
                        <div class="md-field"><input id="planAddRest" type="number" placeholder=" " value="60"><label>组间休息</label></div>
                        <div class="md-field"><input id="planAddRepRest" type="number" min="0" placeholder=" " value="20"><label>次/侧间休息（秒）</label></div>
                        <label class="plan-edit-alt"><input id="planAddIsAlt" type="checkbox"><span>双侧交替（左右换边）</span></label>
                        <div class="md-field span-full"><input id="planAddReason" type="text" placeholder=" " value=""><label>修改理由/备注（可选）</label></div>
                    </div>`,
                actionsHtml: `
                    <button class="md-btn" type="button" data-modal-close>取消</button>
                    <button class="md-btn md-btn-filled plan-save-task-add-btn" type="button" data-plan-id="${this.escapeHtml(plan.id)}">添加并保存</button>
                `,
                onMount: (root, close) => {
                    root.querySelectorAll('.plan-fill-prescription-btn').forEach((btn) => {
                        btn.addEventListener('click', (e) => {
                            e.preventDefault();
                            const actName = btn.getAttribute('data-action-name') || '';
                            const pActId = btn.getAttribute('data-prescription-id') || '';
                            this.fillPlanAddAction(actName, pActId);
                        });
                    });
                    const saveBtn = root.querySelector('.plan-save-task-add-btn');
                    if (saveBtn) {
                        saveBtn.addEventListener('click', (e) => {
                            e.preventDefault();
                            const pId = saveBtn.getAttribute('data-plan-id') || plan.id;
                            this.savePlanTaskAdd(pId);
                        });
                    }
                }
            });
        },

        fillPlanAddAction(name, prescriptionActionId = '') {
            const input = document.getElementById('planAddName');
            if (input) {
                input.value = name;
                if (prescriptionActionId) input.setAttribute('data-plan-edit-choice-id', prescriptionActionId);
            }
        },

        savePlanTaskAdd(planId) {
            const activePlans = this.activeRecords?.(this.db.dailyPlans || []) || [];
            const plan = planId ? activePlans.find((item) => item.id === planId) : this.getTodayDailyPlan?.();
            if (!plan) return;
            const nameInput = document.getElementById('planAddName');
            const name = String(nameInput?.value || '').trim();
            if (!name) {
                window.toast?.show?.('请输入动作名称', 'warning');
                return;
            }
            const category = String(document.getElementById('planAddCategory')?.value || 'main');
            const sets = Math.max(1, Number(document.getElementById('planAddSets')?.value || 3));
            const reps = Math.max(0, Number(document.getElementById('planAddReps')?.value || 0));
            const work = Math.max(0, Number(document.getElementById('planAddWork')?.value || 0));
            const restRaw = document.getElementById('planAddRest')?.value;
            const actionRest = restRaw != null && String(restRaw).trim() !== '' ? Math.max(0, Number(restRaw)) : 60;
            const repRestRaw = document.getElementById('planAddRepRest')?.value;
            const repRest = repRestRaw != null && String(repRestRaw).trim() !== '' ? Math.max(0, Number(repRestRaw)) : 20;
            const isAlt = !!document.getElementById('planAddIsAlt')?.checked;
            const reason = String(document.getElementById('planAddReason')?.value || '').trim();
            const choiceId = nameInput?.getAttribute?.('data-plan-edit-choice-id') || '';
            const choice = this.resolvePlanActionChoiceForText?.(name, choiceId) || null;
            const meta = choice || window.planPolicy?.actionMetaForName?.([name, reason].filter(Boolean).join(' ')) || {};

            const taskData = {
                name,
                category: ['warmup', 'main', 'cooldown'].includes(category) ? category : 'main',
                spec: {
                    sets,
                    reps,
                    work,
                    actionRest,
                    repRest,
                    isAlt,
                    mode: isAlt ? (work > 0 ? 'alt-hold' : 'alt-reps') : (work > 0 ? 'hold' : 'reps')
                },
                userOverride: true,
                aiReasoning: reason,
                actionKey: choice?.actionKey || meta.actionKey || '',
                canonicalName: choice?.canonicalName || meta.canonicalName || name,
                progressionGroup: choice?.progressionGroup || meta.progressionGroup || '',
                progressionLevel: Number(choice?.progressionLevel ?? meta.progressionLevel ?? 0),
                chainId: choice?.chainId || meta.chainId || '',
                sourceActionId: choice?.sourceActionId || '',
                prescriptionActionId: choice?.prescriptionActionId || '',
                policy: {
                    source: choice?.source || 'user-add',
                    choiceLabel: choice?.sourceLabel || '手动添加',
                    prescriptionName: choice?.source === 'prescription' ? choice.name : ''
                }
            };
            this.addTask?.(plan.id, taskData);
            this._closeActiveModal();
            this.refreshPlanTaskDrawer?.(plan.id);
            this.renderTodayPage?.();
            window.toast?.show?.('已添加动作', 'success');
        },

        refreshPlanTaskDrawer(planId) {
            const b = document.getElementById('planTaskDrawerBody');
            if (b) b.innerHTML = this.renderPlanTaskDrawerBody?.(planId);
        },

        markPlanTaskDone(planId, taskId, options = {}) {
            const { plan, task } = this.findTask?.(planId, taskId) || {};
            if (!plan || !task) return false;
            const pending = manualPlanPending(planId).filter(entry => entry.taskId === taskId);
            if (pending.length > 1) return rejectLaunch('存在多份待保存记录，请先核对。');
            const submit = (entry = null) => Promise.resolve(window.manualPlanCompletion
                ? null : window.loadAppScript('src/features/plan-studio/manual-completion'))
                .then(() => window.manualPlanCompletion.submit(this, planId, taskId, {
                    entry, confirmed: options.confirmed === true,
                    validate: current => planExecutionError(this, [current]),
                    onDurable: options.onDurable
                })).catch(() => rejectLaunch('暂时无法保存，请重试。'));
            if (pending.length) return submit(pending[0]);
            const hasValidDose = hasTaskValidDose(task);
            if (!hasValidDose) {
                window.toast?.show?.('请先补充动作剂量参数后再标记完成', 'warning');
                return this.openPlanTaskEdit?.(planId, taskId);
            }
            const error = planExecutionError(this, [task]);
            if (error) return rejectLaunch(error);
            if (task.status === 'done') {
                this.openPlanFeedback?.(planId, taskId);
                return true;
            }
            if (task.requiresUserConfirm && !task.userConfirmed && !options.confirmed) {
                const confirmMeta = taskConfirmMeta(task);
                return this._openModal({
                    title: confirmMeta.title,
                    icon: 'verified',
                    bodyHtml: `<p class="md-muted">${this.escapeHtml(task.name || '此动作')} ${confirmMeta.detail}确认后标记完成并记录反馈。</p>`,
                    actionsHtml: `
                        <button class="md-btn" type="button" data-modal-close>取消</button><button class="md-btn md-btn-filled" type="button" data-confirm-mark-done>确认并完成</button>
                    `,
                    onMount: (root, close) => {
                        const button = root.querySelector('[data-confirm-mark-done]');
                        button?.addEventListener('click', async () => {
                            button.disabled = true;
                            try { await this.markPlanTaskDone(planId, taskId, { confirmed: true, onDurable: close }); }
                            finally { button.disabled = false; }
                        });
                    }
                });
            }
            return submit();
        },

        openPlanTaskMenu(planId, taskId) {
            const { plan, task } = this.findTask?.(planId, taskId) || {};
            if (!task) return;
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            const tomorrowKey = this.dateKey(tomorrow);
            const confirmMeta = taskConfirmMeta(task);
            const items = (plan?.items || []).filter((i) => !i.deleted && (i.status === task.status || (task.status === 'todo' && i.status === 'in-progress') || (task.status === 'in-progress' && i.status === 'todo')));
            const itemIndex = items.findIndex((i) => i.id === taskId);
            const canMoveUp = itemIndex > 0;
            const canMoveDown = itemIndex >= 0 && itemIndex < items.length - 1;
            return this._openModal({
                title: this.escapeHtml(task.name || '任务'),
                icon: 'more_vert',
                bodyHtml: `<div class="weekly-plan-picker">
                    ${task.requiresUserConfirm && !task.userConfirmed ? `<button class="model-picker-row plan-policy-confirm-row" type="button" data-menu-action="confirm-suggestion"><span class="material-symbols-rounded">verified</span><span class="model-picker-main"><strong>${confirmMeta.title}</strong><small>${confirmMeta.detail}确认后执行</small></span></button>` : ''}
                    ${task.status !== 'done' && task.status !== 'skipped' ? `<button class="model-picker-row" type="button" data-menu-action="skip-task"><span class="material-symbols-rounded">skip_next</span><span class="model-picker-main"><strong>跳过动作</strong><small>标记跳过并继续后续训练</small></span></button>` : ''}
                    <button class="model-picker-row" type="button" data-menu-action="edit-task" data-handler="data.openPlanTaskEdit"><span class="material-symbols-rounded">edit</span><span class="model-picker-main"><strong>编辑动作</strong><small>临时修改名称、阶段和训练参数</small></span></button>
                    ${canMoveUp ? `<button class="model-picker-row" type="button" data-task-order-delta="-1"><span class="material-symbols-rounded">arrow_upward</span><span class="model-picker-main"><strong>上移动作</strong><small>提前一个顺位执行</small></span></button>` : ''}
                    ${canMoveDown ? `<button class="model-picker-row" type="button" data-task-order-delta="1"><span class="material-symbols-rounded">arrow_downward</span><span class="model-picker-main"><strong>下移动作</strong><small>延后一个顺位执行</small></span></button>` : ''}
                    <button class="model-picker-row" type="button" data-menu-action="move-today"><span class="material-symbols-rounded">today</span><span class="model-picker-main"><strong>移到今天</strong><small>回到当前日期执行</small></span></button>
                    <button class="model-picker-row" type="button" data-menu-action="move-tomorrow"><span class="material-symbols-rounded">event</span><span class="model-picker-main"><strong>移到明天</strong><small>延后一天执行</small></span></button>
                    <button class="model-picker-row" type="button" data-menu-action="toggle-lock"><span class="material-symbols-rounded">${task.userOverride ? 'lock_open' : 'lock'}</span><span class="model-picker-main"><strong>${task.userOverride ? '取消锁定' : '锁定任务'}</strong><small>锁定后 AI 不覆盖</small></span></button>
                    <button class="model-picker-row" type="button" data-menu-action="delete-confirm"><span class="material-symbols-rounded">delete</span><span class="model-picker-main"><strong>删除任务</strong><small>软删除，可同步</small></span></button>
                </div>`,
                actionsHtml: `<button class="md-btn" type="button" data-modal-close>关闭</button>`,
                onMount: (root, close) => {
                    root.querySelectorAll('[data-task-order-delta]').forEach((btn) => {
                        btn.addEventListener('click', () => {
                            const delta = Number(btn.getAttribute('data-task-order-delta') || 0);
                            if (delta) {
                                this.movePlanTaskOrder?.(planId, taskId, delta);
                                close();
                                this.refreshPlanTaskDrawer?.(planId);
                                this.render?.();
                            }
                        });
                    });
                    root.querySelectorAll('[data-menu-action]').forEach((btn) => {
                        btn.addEventListener('click', () => {
                            const action = btn.getAttribute('data-menu-action');
                            close();
                            if (action === 'confirm-suggestion') {
                                this.confirmPlanTaskSuggestion?.(planId, taskId);
                            } else if (action === 'skip-task') {
                                this.skipPlanTask?.(planId, taskId);
                            } else if (action === 'edit-task') {
                                this.openPlanTaskEdit?.(planId, taskId);
                            } else if (action === 'move-today') {
                                this.movePlanTaskTo?.(planId, taskId, this.logicalDateKey?.() || this.dateKey(new Date()));
                            } else if (action === 'move-tomorrow') {
                                this.movePlanTaskTo?.(planId, taskId, tomorrowKey);
                            } else if (action === 'toggle-lock') {
                                this.togglePlanTaskLock?.(planId, taskId);
                            } else if (action === 'delete-confirm') {
                                this.deletePlanTaskConfirm?.(planId, taskId);
                            }
                            this.refreshPlanTaskDrawer?.(planId);
                            this.render?.();
                        });
                    });
                }
            });
        },

        movePlanTaskTo(planId, taskId, targetDate) {
            this.moveTask?.(planId, taskId, targetDate);
            this._closeActiveModal();
            this.render?.();
        },

        togglePlanTaskLock(planId, taskId) {
            const { task } = this.findTask?.(planId, taskId) || {};
            if (!task) return;
            this.lockItem?.(planId, taskId, !task.userOverride);
            this._closeActiveModal();
            this.render?.();
        },

        confirmPlanTaskSuggestion(planId, taskId, options = {}) {
            const { plan, task } = this.findTask?.(planId, taskId) || {};
            if (!plan || !task) return false;
            const error = planExecutionError(this, [task]);
            if (error) return rejectLaunch(error);
            task.userConfirmed = true;
            task.policy = { ...(task.policy || {}), userConfirmedAt: Date.now() };
            this.touchRecord?.(task, ['userConfirmed', 'policy']);
            this.touchRecord?.(plan, ['items']);
            if (options.save !== false) this.save?.();
            if (options.close !== false) this._closeActiveModal();
            if (options.render !== false) this.render?.();
            window.toast?.show?.(taskConfirmMeta(task).badge, 'success');
            return true;
        },

        deletePlanTaskConfirm(planId, taskId) {
            this.deleteTask?.(planId, taskId);
            this._closeActiveModal();
            const stillActive = this.activeRecords?.(this.db.dailyPlans || []).some((plan) => plan.id === planId);
            if (!stillActive) this.closePlanTaskDrawer?.();
            this.render?.();
        },

        async handlePlanTaskTap(planId, taskId, { expectedPlanDate } = {}) {
            const { plan, task } = this.findTask?.(planId, taskId) || {};
            if (wrongDate(this, plan, expectedPlanDate)) return rejectLaunch(DATE_CHANGED);
            if (!task) return;
            if (!hasTaskValidDose(task)) {
                window.toast?.show?.('请先补充动作剂量参数', 'info');
                this.openPlanTaskEdit?.(planId, taskId);
                return;
            }
            if (task.requiresUserConfirm && !task.userConfirmed) {
                const confirmMeta = taskConfirmMeta(task);
                this._confirmModal({
                    title: confirmMeta.title,
                    icon: 'verified',
                    message: `${confirmMeta.detail}确认后开始训练。`,
                    okText: '确认并开始',
                    cancelText: '先不做',
                    onOk: async () => {
                        // Close the old dialog before opening another.
                        await Promise.resolve();
                        await this.runPlanTask(planId, taskId, { confirmedSuggestion: true, expectedPlanDate });
                    }
                });
                return;
            }
            if (this.activeRun?.planId === planId && this.activeRun?.taskId === taskId && window.workout?.isPlaying) {
                const navBtn = typeof navButton === 'function' ? navButton('workout') : document.querySelector('[data-tab="workout"]');
                await ui.tab?.('workout', navBtn);
                return;
            }
            return this.runPlanTask(planId, taskId, { expectedPlanDate });
        },

        skipPlanTask(planId, taskId, options = {}) {
            const { plan, task } = this.findTask?.(planId, taskId) || {};
            if (!plan || !task) return;
            this.updateItemStatus?.(planId, taskId, 'skipped', {}, { save: true });
            this.createProgressionAdjustmentSuggestion?.(planId, taskId);
            window.toast?.show?.(`已跳过「${task.name}」`, 'info');
            this.render?.();
            this.refreshPlanTaskDrawer?.(planId);
            const opts = typeof options === 'boolean' ? { silent: !options } : (options || {});
            if (!opts.silent) {
                const fn = this.afterPlanFeedback || window.dataPlanCooldown?.afterPlanFeedback;
                fn?.call(this, planId, taskId, {
                    cooldownCompleted: true,
                    didSaveFeedback: false,
                    sessionId: opts.sessionId || this._currentPlanSessionId || this.activeRun?.sessionId || null
                });
            }
        },

        finishPlanSession(planId) {
            const plan = (this.getTodayDailyPlans?.() || []).find((p) => p.id === planId) || this.getTodayDailyPlan?.();
            const items = (plan?.items || []).filter((i) => !i.deleted);
            const doneCount = items.filter((i) => i.status === 'done').length;
            const totalCount = items.length;
            this.activeRun = null;
            this._currentPlanSessionId = null;
            this._currentPlanSessionPlanId = null;
            this.updatePlanWorkoutBanner?.();
            window.toast?.show?.(`今日训练完成！共完成 ${doneCount}/${totalCount} 项动作`, 'success', { timeout: 5000 });
            this.maybePromptSavePlanRoutine?.();
            this.maybeAutoAdjustNextDayAfterFeedback?.(planId);
            this.render?.();
        },

        buildWorkoutActionFromPlanTask(task, options = {}) {
            const spec = task.spec || {};
            const mode = String(spec.mode || '');
            const isHold = mode ? (mode === 'hold' || mode === 'alt-hold') : (Number(spec.work || 0) > 0 && Number(spec.reps || 0) <= 1);
            const isAlt = !!(spec.isAlt || mode === 'alt-reps' || mode === 'alt-hold');
            const phase = options.asCooldown ? 'cooldown' : (task.category === 'warmup' ? 'warmup' : (task.category === 'cooldown' ? 'cooldown' : 'main'));
            const prefix = phase === 'warmup' ? '计划·热身' : (phase === 'cooldown' ? '计划·拉伸' : '计划');
            return {
                id: `plan-run-${task.id}`,
                sourceActionId: task.id,
                name: `${prefix}·${task.name}`,
                sets: Math.max(1, Number(spec.sets || 1)),
                reps: isHold ? Math.max(1, Number(spec.reps || 1)) : Math.max(1, Number(spec.reps || 1)),
                work: isHold ? Math.max(1, Number(spec.work || 1)) : Math.max(0, Number(spec.work || 0)),
                repRest: Math.max(0, Number(spec.repRest ?? 0)),
                actionRest: Math.max(0, Number(spec.actionRest ?? 0)),
                groupRest: Math.max(0, Number(spec.groupRest ?? spec.actionRest ?? 0)),
                switchRest: 3,
                isAlt,
                ...(mode ? { mode } : {}),
                ...(Number(spec.weight || 0) > 0 ? { targetWeight: Number(spec.weight), weightUnit: spec.weightUnit || 'kg' } : {}),
                ...(Number(spec.targetRpe || 0) >= 1 ? { targetRpe: Number(spec.targetRpe) } : {}),
                phase,
                libOnly: false,
                deleted: false,
                updatedAt: Date.now(),
                plan: true,
                planType: task.planType || 'rehab',
                excludeFromPr: true
            };
        },

        async runPlanTask(planId, taskId, options = {}) {
            const { plan, task } = this.findTask?.(planId, taskId) || {};
            const date = options.expectedPlanDate;
            if (wrongDate(this, plan, date)) return rejectLaunch(DATE_CHANGED);
            if (!plan || !task) return false;
            const continuous = !!options.continuous;
            const startHere = continuous && options.startHere === true;
            const select = (found = this.findTask?.(planId, taskId) || {}) => {
                if (!found.task || !found.plan) return [];
                if (!continuous) return [found.task];
                const pending = found.plan.items.filter((t) => t && !t.deleted && !t.deletedAt && ['todo', 'in-progress'].includes(t.status));
                if (!startHere || options.scopeTaskIds === undefined) return pending;
                if (!Array.isArray(options.scopeTaskIds)) return [];
                const wanted = new Set(options.scopeTaskIds);
                const scope = pending.filter(t => wanted.has(t.id));
                return scope.length === wanted.size && wanted.size === options.scopeTaskIds.length ? scope : [];
            };
            const tasks = select();
            const startIndex = tasks.findIndex(t => t.id === taskId);
            if (startIndex < 0 || (!startHere && startIndex !== 0) || (startHere && options.current && !options.current())) return false;
            if (startHere && activeTraining()) return rejectLaunch(ACTIVE_TRAINING);
            const replacement = activeTraining() ? window.trainingRuntime?.capturePlanReplacement?.() : null;
            if (!replacement && activeTraining()) return rejectLaunch(ACTIVE_TRAINING);
            const missing = tasks.find((t) => !hasTaskValidDose(t) || t.policy?.missingDose);
            if (missing) {
                rejectLaunch('请先补充动作剂量参数');
                this.openPlanTaskEdit?.(planId, missing.id);
                return false;
            }
            const confirmedNow = !continuous && options.confirmedSuggestion === true;
            if (!confirmedNow && tasks.some((t) => t.requiresUserConfirm && !t.userConfirmed)) {
                return rejectLaunch('请先逐项确认风险条件。');
            }
            const fingerprint = (list) => JSON.stringify(list.map((t) => [t.id, t.status, t.name, t.spec, t.category, t.userConfirmed,
                t.requiresUserConfirm, t.prescriptionActionId, t.prescriptionDose?.revision, t.updatedAt, t.doneSets]));
            const baseline = fingerprint(tasks);
            const scope = date === undefined ? null : { date, matches: (db) => {
                const plans = (db?.dailyPlans || []).filter((p) => p?.id === planId && !p.deleted && !p.deletedAt);
                const current = plans[0];
                if (plans.length !== 1 || current.date !== date) return false;
                const matches = current.items.filter((t) => t?.id === taskId && !t.deleted && !t.deletedAt);
                return matches.length === 1 && fingerprint(select({ plan: current, task: matches[0] })) === baseline;
            } };
            const rxCache = {};
            const validate = (persisted) => {
                const latest = select();
                if (fingerprint(latest) !== baseline) return '计划已变更，请重新核对。';
                if (manualPlanPending(planId).some(entry => latest.some(task => task.id === entry.taskId))) {
                    return '请先在任务管理中重试待保存的手动完成记录。';
                }
                return planExecutionError(this, latest, persisted, rxCache, scope);
            };
            const error = validate();
            if (error) return rejectLaunch(error);
            if (replacement && !(await confirmPlanReplacement(this))) return false;
            const actions = tasks.map((t) => {
                const a = this.buildWorkoutActionFromPlanTask(t, continuous ? { asCooldown: t.category === 'cooldown' } : options);
                const dose = window.trainingDosePure?.normalizeDose?.(t.spec, { seed: a.id })?.dose;
                return { ...a, taskId: t.id, ...(dose ? { doseV2: dose } : {}), ...(t.prescriptionActionId ? {
                    prescriptionActionId: t.prescriptionActionId,
                    sourceRef: { kind: 'prescription', prescriptionActionId: t.prescriptionActionId, sourceRevision: t.prescriptionDose?.revision || '' }
                } : {}) };
            });
            const samePlan = this._currentPlanSessionPlanId === planId;
            const sessionId = options.sessionId || (!replacement && !continuous && samePlan && this._currentPlanSessionId)
                || this.generateRecordId?.('session') || ('sess_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
            const context = {
                planId, taskId, sessionId,
                ...(continuous ? { taskIds: tasks.map((t) => t.id), executionMode: 'continuous' } : {}),
                queueFollowup: !continuous && options.queueFollowup !== false,
                asCooldown: !!options.asCooldown,
                mainTaskId: options.mainTaskId || (options.asCooldown ? null : taskId)
            };
            let committed = false;
            const commit = () => {
                const previous = this.activeRun?.previousPlan || (this._planActions?.() || []).filter((a) => !a?.plan && !String(a?.id || '').startsWith('plan-run-'));
                if (replacement && this.activeRun) {
                    const prior = this.activeRun;
                    for (const id of prior.taskIds || [prior.taskId]) {
                        const old = this.findTask(prior.planId, id)?.task;
                        if (old?.status === 'in-progress' && !old.doneSets && !old.feedback?.doneAt) {
                            this.updateItemStatus(prior.planId, id, 'todo', {}, { save: false });
                        }
                    }
                }
                this._currentPlanSessionPlanId = planId;
                this._currentPlanSessionId = sessionId;
                if (plan.date && plan.date === this.logicalDateKey?.()) this.selectedPlanId = planId;
                this.activeRun = { ...context, previousPlan: JSON.parse(JSON.stringify(previous)) };
                if (window.workout) window.workout.planContext = JSON.parse(JSON.stringify(this.activeRun));
                for (const t of startHere ? tasks.slice(startIndex) : tasks) {
                    this.updateItemStatus?.(planId, t.id, 'in-progress', confirmedNow ? { userConfirmed: true, policy: { ...t.policy, userConfirmedAt: Date.now() } } : {}, { save: false });
                }
                this._replacePlanActions?.(actions);
                this.save({ render: !replacement });
                committed = true;
            };
            const staged = Boolean(startHere || scope || window.loadAppScript || window.trainingRuntime || window.workoutTabLock);
            const nav = window.navStack;
            const drawerId = 'planTaskDrawer';
            const fromDrawer = nav?.top?.()?.id === drawerId;
            if (fromDrawer) {
                if (history.state?.id !== drawerId && nav._suppress) {
                    await new Promise((resolve) => {
                        const done = () => resolve(window.removeEventListener('popstate', done));
                        window.addEventListener('popstate', done, { once: true });
                        setTimeout(done, 1000);
                    });
                }
                // Reuse the drawer entry; rewinding races tab activation.
                if (!nav.replaceTopOrPushTab?.('workout', drawerId)) return rejectLaunch('页面还在切换，请重新开始训练。');
            } else {
                this.closePlanTaskDrawer?.();
            }
            const opened = await Promise.resolve().then(() => ui.tab('workout', navButton('workout')))
                .catch((e) => { window.errorBus?.report?.('plan.workout', e); return false; });
            if (opened === false || document.getElementById?.('workout')?.classList?.contains?.('active') === false
                || (staged && (!window.trainingRuntime?.prepareAndAcquireSession || !window.workout?.toggle))) {
                if (fromDrawer && history.state?.id === 'workout') nav.requestClose?.('tab', 'workout');
                return rejectLaunch('训练模块尚未就绪，请重试。');
            }
            if (!replacement && activeTraining()) return rejectLaunch(ACTIVE_TRAINING);
            if (staged) {
                await window.workout.toggle({ planLaunch: { actions, context, validate, commit, replacement,
                    ...(startHere ? { startItemId: actions[startIndex].id, current: options.current } : {}) } });
                if (!committed) return false;
            } else {
                commit();
                window.workout?.setMode?.('strength');
                window.workout?.toggle?.();
            }
            this.renderWorkoutPlanCard?.();
            this.renderActions?.();
            this.updatePlanWorkoutBanner?.();
            return true;
        },

        updatePlanWorkoutBanner() {
            const banner = document.getElementById('planWorkoutBanner');
            if (!banner) return;
            const ctx = this.activeRun;
            if (!ctx) {
                banner.classList.add('hidden');
                banner.innerHTML = '';
                return;
            }
            const { plan, task } = this.findTask?.(ctx.planId, ctx.taskId) || {};
            if (!plan || !task) return;
            const completion = this.completionRate?.(plan) || { done: 0, total: 0 };
            banner.classList.remove('hidden');
            const meta = this.planTypeMeta?.(plan.type, plan.title) || { taskLabel: '计划任务', icon: 'event_note' };
            banner.innerHTML = `<span class="material-symbols-rounded">${meta.icon}</span><strong>${this.escapeHtml(meta.taskLabel)} · ${this.escapeHtml(task.name || '')}</strong><small>${completion.done}/${completion.total || 0} 完成</small>`;
        },

        handlePlanWorkoutFinished(historyRecord, settlement = null, options = {}) {
            const ctx = (options.deferCommit && historyRecord.__planCtx) || this.activeRun || historyRecord.__planCtx || (typeof window !== 'undefined' && window.workout?.planContext) || null;
            if (!ctx) return;
            const { plan, task } = this.findTask?.(ctx.planId, ctx.taskId) || {};
            if (!plan || !task) {
                if (this.activeRun) this.activeRun = null;
                if (typeof window !== 'undefined' && window.workout?.planContext) window.workout.planContext = null;
                this.updatePlanWorkoutBanner?.();
                return;
            }
            historyRecord.plan = true;
            historyRecord.planType = plan.type || task.planType || 'rehab';
            historyRecord.planId = ctx.planId;
            historyRecord.planTaskId = ctx.taskId;
            historyRecord.planCooldown = !!ctx.asCooldown;
            const taskIds = Array.isArray(ctx.taskIds) && ctx.taskIds.length ? ctx.taskIds : [ctx.taskId];
            const compiled = settlement !== null;
            const evidence = settlement && settlement.planId === ctx.planId && settlement.runId === historyRecord.finalizeId
                && Array.isArray(settlement.tasks) ? new Map(settlement.tasks.map((row) => [row.taskId, row])) : new Map();
            for (const id of new Set(taskIds)) {
                const current = (plan.items || []).find((item) => item?.id === id && !item.deleted)
                    || (id === task.id || id === ctx.taskId ? task : null);
                if (!current || current.status === 'done') continue;
                const plannedSets = Math.max(1, Number(current.spec?.sets) || 1);
                const prior = Math.max(0, Number(current.doneSets) || 0);
                const proof = evidence.get(id);
                let status;
                let doneSets;
                if (compiled || taskIds.length > 1) {
                    const proven = Number.isInteger(proof?.doneSets) && proof.doneSets > 0 ? proof.doneSets : 0;
                    doneSets = Math.max(prior, proven);
                    const completed = proven > 0 && proven >= Math.max(plannedSets, Number(proof?.expectedSets) || 0);
                    status = completed ? 'done' : doneSets > 0 ? 'in-progress' : 'todo';
                } else {
                    // The legacy buffer belongs to one task only.
                    const actual = Array.isArray(historyRecord.actualSets) ? historyRecord.actualSets.length : 0;
                    doneSets = historyRecord.manualStop ? Math.max(prior, Math.min(plannedSets, actual)) : Math.max(prior, plannedSets);
                    status = doneSets >= plannedSets ? 'done'
                        : doneSets > 0 || current.status === 'in-progress' ? 'in-progress' : 'todo';
                }
                if (current.status !== status || prior !== doneSets) {
                    this.updateItemStatus?.(ctx.planId, id, status, { doneSets }, { save: false });
                }
            }
            if (ctx.previousPlan && options.restorePlan !== false) this._replacePlanActions?.(ctx.previousPlan);
            const afterCommit = () => {
                this.updatePlanWorkoutBanner?.();
                const queueFollowup = !!ctx.queueFollowup;
                const planId = ctx.planId;
                const isCooldown = !!ctx.asCooldown;
                this._planSaveRoutineManualStop = !!historyRecord.manualStop;
                this._currentPlanSessionId = ctx.sessionId;
                this._currentPlanSessionPlanId = planId;
                this.activeRun = null;
                if (typeof window !== 'undefined' && window.workout?.planContext) window.workout.planContext = null;
                if (!isCooldown) {
                    const prefill = {};
                    if (historyRecord.discomfort) {
                        if (historyRecord.discomfort.painScore != null) prefill.painScore = historyRecord.discomfort.painScore;
                        if (historyRecord.discomfort.painPart) prefill.painPart = historyRecord.discomfort.painPart;
                        if (historyRecord.discomfort.note) prefill.note = historyRecord.discomfort.note;
                    } else if (historyRecord.stopReason) {
                        prefill.note = historyRecord.stopReason;
                    }
                    this.openPlanFeedback?.(planId, ctx.taskId, { prefill, manualStop: !!historyRecord.manualStop, sessionId: ctx.sessionId });
                } else {
                    const currentPlan = (this.getTodayDailyPlans?.() || []).find((item) => item.id === planId);
                    const nextPlan = (queueFollowup && currentPlan?.pendingCooldowns?.length) ? currentPlan : null;
                    const next = nextPlan?.pendingCooldowns?.[0];
                    if (next) {
                        setTimeout(() => this.runQueuedCooldown?.(nextPlan.id, next, { queueFollowup: true, sessionId: ctx.sessionId }), 500);
                    } else {
                        const fn = this.afterPlanFeedback || window.dataPlanCooldown?.afterPlanFeedback;
                        if (fn) {
                            fn.call(this, planId, ctx.mainTaskId || ctx.taskId, { cooldownCompleted: true, sessionId: ctx.sessionId });
                        } else {
                            this.maybePromptSavePlanRoutine?.({ manualStop: !!historyRecord.manualStop });
                            this.maybeAutoAdjustNextDayAfterFeedback?.(planId);
                        }
                    }
                }
            };
            if (options.deferCommit) return afterCommit;
            this.save();
            return afterCommit();
        },

        maybePromptSavePlanRoutine(options = {}) {
            const plan = this.getTodayDailyPlan?.();
            if (!plan) return;
            const completion = this.completionRate?.(plan) || { rate: 0, done: 0, total: 0 };
            if (!completion.total || completion.rate < 0.8) {
                this._planSaveRoutineManualStop = false;
                return;
            }
            const hour = new Date().getHours();
            const manualStop = !!(options === true || options.force || options.manualStop || this._planSaveRoutineManualStop);
            this._planSaveRoutineManualStop = false;
            if (!manualStop && hour < 23) return;
            if (plan.planRoutineSavedAt || plan.planRoutineDismissedAt) return;
            const current = () => this.getTodayDailyPlan?.()?.id === plan.id &&
                !plan.planRoutineSavedAt && !plan.planRoutineDismissedAt;
            const dismiss = () => {
                if (!current()) return;
                plan.planRoutineDismissedAt = Date.now();
                this.touchRecord(plan, ['planRoutineDismissedAt']);
                this.save();
            };
            if (window.tideWorkoutPlanFeedback?.routine?.({
                plan, completion, current, dismiss,
                save: name => { if (current()) this.savePlanPlanAsRoutine(name); }
            })) return;
            return this._openModal({
                title: '保存为方案',
                icon: 'bookmark_add',
                bodyHtml: `<div class="plan-save-routine-sheet"><p>今日计划 ${completion.done}/${completion.total} 完成，存为方案？</p><small>保存后会进入方案库，并带有计划标记。</small></div>`,
                actionsHtml: `
                    <button class="md-btn" type="button" data-plan-save-dismiss>不用</button><button class="md-btn md-btn-tonal" type="button" data-plan-save-rename>改名后存</button><button class="md-btn md-btn-filled" type="button" data-plan-save-default>默认存</button>
                `,
                onMount: (root, close) => {
                    root.querySelector('[data-plan-save-dismiss]')?.addEventListener('click', () => {
                        dismiss();
                        close();
                    });
                    root.querySelector('[data-plan-save-default]')?.addEventListener('click', () => {
                        this.savePlanPlanAsRoutine();
                        close();
                    });
                    root.querySelector('[data-plan-save-rename]')?.addEventListener('click', () => {
                        close();
                        this._textPromptModal?.({
                            title: '方案名称',
                            icon: 'edit',
                            label: '方案名称',
                            initialValue: `${plan.title || '训练计划'} ${plan.date}`,
                            okText: '保存',
                            cancelText: '取消',
                            onOk: (name) => this.savePlanPlanAsRoutine(name)
                        });
                    });
                }
            });
        },

        savePlanPlanAsRoutine(name = '') {
            const plan = this.getTodayDailyPlan?.();
            if (!plan) return;
            const routineName = name || `${plan.title || '训练计划'} ${plan.date}`;
            if (plan.planRoutineSavedAt) {
                window.toast?.show?.('今天的训练计划已保存过', 'info');
                return;
            }
            const actions = (plan.items || []).filter((item) => !item.deleted).map((item) => this.buildWorkoutActionFromPlanTask(item, { asCooldown: item.category === 'cooldown' }));
            const routine = {
                name: routineName,
                plan: true,
                planType: plan.type || 'rehab',
                planId: plan.id,
                actions,
                tags: [plan.title || '训练计划'],
                created: new Date().toLocaleDateString(),
                id: this.generateRecordId('routine'),
                updatedAt: Date.now(),
                deleted: false
            };
            this.db.routines.push(routine);
            plan.planRoutineSavedAt = Date.now();
            plan.planRoutineId = routine.id;
            this.touchRecord(plan, ['planRoutineSavedAt', 'planRoutineId']);
            this.save();
            window.toast?.show?.(`已存入方案库：${routineName}`, 'success');
        }
    });
})();
