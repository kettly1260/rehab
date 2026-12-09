// @ts-nocheck
(function () {
    window.dataRoutinePlan = {
        _planActions() {
            return this.activeRecords(this.db.actions).filter(a => !a.libOnly);
        },

        _cloneRoutineActionsForPlan(actions = []) {
            return JSON.parse(JSON.stringify(actions || [])).map(a => ({
                ...a,
                libOnly: false,
                deleted: false,
                updatedAt: Date.now()
            }));
        },

        _replacePlanActions(actions = []) {
            const libraryActions = this.activeRecords(this.db.actions || []).filter(a => a.libOnly === true);
            this.db.actions = libraryActions.concat(this._cloneRoutineActionsForPlan(actions));
        },

        planMatchesRoutine(routine) {
            const planActions = this._planActions();
            const routineActions = Array.isArray(routine?.actions) ? routine.actions : [];
            if (!planActions.length || planActions.length !== routineActions.length) return false;
            return routineActions.every((routineAction, index) => {
                const planAction = planActions[index];
                if (!planAction) return false;
                const routineId = routineAction.id || routineAction.sourceActionId || '';
                const planSourceId = planAction.sourceActionId || planAction.id || '';
                const idMatches = routineId && planSourceId && routineId === planSourceId;
                const nameMatches = String(planAction.name || '').trim() === String(routineAction.name || '').trim();
                return idMatches || nameMatches;
            });
        },

        _readActionForm() {
            const readInt = (id, fallback) => {
                const raw = document.getElementById(id)?.value;
                if (raw === '' || raw == null) return fallback;
                const parsed = parseInt(raw, 10);
                return Number.isFinite(parsed) ? Math.max(0, parsed) : fallback;
            };
            return {
                name: document.getElementById('name').value || '未命名',
                sets: Math.max(1, readInt('sets', 3)),
                reps: Math.max(0, readInt('reps', 12)),
                work: Math.max(0, readInt('work', 0)),
                repRest: readInt('repRest', 30),
                actionRest: readInt('actionRest', 90),
                groupRest: readInt('groupRest', 120),
                switchRest: 3,
                isAlt: document.getElementById('isAlt').checked,
                phase: document.getElementById('actionPhase')?.value || 'main',
                tags: []
            };
        },

        addAction() {
            const a = {
                ...this._readActionForm(),
                id: this.generateRecordId('action'),
                libOnly: false,
                updatedAt: Date.now(),
                deleted: false
            };
            this.db.actions.push(a);
            this.db.lastActionDraft = {
                sets: a.sets,
                reps: a.reps,
                work: a.work,
                repRest: a.repRest,
                actionRest: a.actionRest,
                groupRest: a.groupRest
            };
            this.save();
            document.getElementById('name').value = '';
            window.haptics?.light?.();
        },

        saveCurrentActionToLibrary() {
            const name = document.getElementById('name').value.trim();
            if (!name) {
                this._confirmModal({
                    title: '缺少名称',
                    icon: 'info',
                    message: '请先输入动作名称。',
                    okText: '知道了',
                    cancelText: '',
                    onOk: () => { try { document.getElementById('name')?.focus?.(); } catch {} }
                });
                return;
            }
            const a = {
                ...this._readActionForm(),
                name,
                libOnly: true,
                id: this.generateRecordId('action'),
                updatedAt: Date.now(),
                deleted: false
            };
            this.db.actions.push(a);
            this.db.libraryView = 'actions';
            this.saveAndBackup?.() || this.save();
            window.haptics?.light?.();
            if (window.toast?.show) toast.show(`"${name}" 已存入动作库`, 'success');
        },

        async openRoutineLibraryFromWorkout() {
            if (!this.db) this.db = {};
            if (typeof window.loadAppScript === 'function' && !window.trainingUi) {
                await window.loadAppScript('training-ui');
            }
            if (window.trainingUi?.openActionPicker) {
                window.trainingUi.openActionPicker({ context: { kind: 'free' } });
                return;
            }
            this.db.libraryView = 'routines';
            this.showWorkoutLibrary?.();
        },

        async openActionLibraryFromWorkout() {
            if (!this.db) this.db = {};
            if (typeof window.loadAppScript === 'function' && !window.trainingUi) {
                await window.loadAppScript('training-ui');
            }
            if (window.trainingUi?.openActionPicker) {
                window.trainingUi.openActionPicker({ context: { kind: 'free' } });
                return;
            }
        },

        focusManualActionInput() {
            const input = document.getElementById('name');
            input?.focus?.();
            input?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        },

        renderWorkoutPlanToolbar() {
            return `<div class="workout-plan-toolbar">
                <button class="md-btn md-btn-tonal" onclick="data.openRoutineLibraryFromWorkout()" type="button">
                    <span class="material-symbols-rounded">library_books</span> 方案库
                </button>
                <button class="md-btn md-btn-tonal" onclick="data.openActionLibraryFromWorkout()" type="button">
                    <span class="material-symbols-rounded">inventory_2</span> 动作库
                </button>
                <button class="md-btn md-btn-tonal" onclick="data.focusManualActionInput()" type="button">
                    <span class="material-symbols-rounded">add</span> 手动添加
                </button>
                <button class="icon-btn" onclick="weeklyPlan.pickDay(weeklyPlan.todayKey())" type="button" aria-label="绑定今天周计划" title="绑定今天周计划">
                    <span class="material-symbols-rounded">calendar_month</span>
                </button>
            </div>`;
        },

        deleteAction(id) {
            if (!id) return;
            this.deleteWithUndo(this.db.actions, id, {
                save: () => this.save(),
                render: () => this.renderWorkoutPlanCard?.()
            });
        },

        renderActions() {
            if (window.trainingUi?.renderWorkbench) {
                window.trainingUi.renderWorkbench();
                return;
            }
            const list = document.getElementById('currentActionList');
            if (!list) return;
            const planActions = this._planActions();
            if (!planActions.length) {
                list.innerHTML = `
                <div class="empty-state">
                    <span class="material-symbols-rounded">playlist_add</span>
                    <p>还没有动作，添加一个开始吧</p>
                </div>`;
                return;
            }
            const phases = [['warmup','暖身'],['main','正式'],['cooldown','放松']];
            list.innerHTML = phases.map(([key, label]) => {
                const items = this.db.actions.map((a, i) => ({ a, i })).filter(x => !x.a.deleted && !x.a.libOnly && (x.a.phase || 'main') === key);
                if (!items.length) return '';
                return `<div class="action-phase-group"><div class="action-phase-head">${label} · ${items.length}个</div>${items.map(({a, i}) => `
                <div class="list-item">
                    <div class="sort-btns">
                        <button class="sort-btn" onclick="data.move(${i},-1)"><span class="material-symbols-rounded">expand_less</span></button>
                        <button class="sort-btn" onclick="data.move(${i},1)"><span class="material-symbols-rounded">expand_more</span></button>
                    </div>
                    <div style="flex:1;min-width:0">
                        <strong>${this.escapeHtml(a.name || '未命名动作')}</strong>
                        <small>${a.sets}组 &middot; ${a.reps}次 &middot; ${a.work}s</small>
                        <div class="item-chip">组休${a.actionRest}s &middot; 项休${a.groupRest}s${a.isAlt ? ' &middot; 双侧' : ''}</div>
                    </div>
                    <button class="save-lib-btn" onclick="data.savePlanActionToLibrary('${a.id}')" title="存入动作库" aria-label="存入动作库"><span class="material-symbols-rounded">bookmark_add</span></button>
                    <button class="save-lib-btn" onclick="actionHistory.openFor(decodeURIComponent('${encodeURIComponent(a.name || '')}'))" title="查看历史曲线" aria-label="查看历史曲线"><span class="material-symbols-rounded">monitoring</span></button>
                    <button class="delete-btn" onclick="data.deleteAction('${a.id}')"><span class="material-symbols-rounded">delete</span></button>
                </div>`).join('')}</div>`;
            }).join('');
        },

        renderWorkoutPlanCard() {
            const el = document.getElementById('workoutPlanCard');
            if (!el) return;
            const emitSync = () => {
                try { if (typeof window !== 'undefined' && typeof CustomEvent === 'function') window.dispatchEvent(new CustomEvent('training:draft-changed')); } catch {}
            };
            const actions = this._planActions();
            const routines = this.activeRecords(this.db.routines);
            const recentRoutines = routines.slice(-3).reverse();
            const actionCount = actions.length;

            const todayBanner = window.weeklyPlan?.renderTodayBanner?.() || '';
            const toolbar = this.renderWorkoutPlanToolbar();

            if (actionCount === 0 && routines.length === 0) {
                el.innerHTML = `
                ${todayBanner}
                <div class="md-card workout-plan-card workout-plan-empty">
                    ${toolbar}
                    <div class="workout-plan-empty-icon">
                        <span class="material-symbols-rounded">fitness_center</span>
                    </div>
                    <div class="workout-plan-empty-text">
                        <strong>还没有动作</strong>
                        <p>使用上方工具条导入方案、打开动作库或手动添加。</p>
                    </div>
                </div>`;
                return emitSync();
            }

            if (actionCount === 0 && routines.length > 0) {
                el.innerHTML = `
                ${todayBanner}
                <div class="md-card workout-plan-card workout-plan-import">
                    ${toolbar}
                    <div class="workout-plan-import-head">
                        <div>
                            <span class="cardio-kicker">训练计划</span>
                            <h3>选择方案开始训练</h3>
                            <small>${routines.length} 个方案可用</small>
                        </div>
                        <span class="material-symbols-rounded workout-plan-icon">library_books</span>
                    </div>
                    <div class="workout-plan-recent">
                        ${recentRoutines.map((r, i) => {
                            const realIdx = routines.length - 1 - i;
                            const totalSets = r.actions.reduce((s, a) => s + (a.sets || 1), 0);
                            return `<div class="workout-plan-recent-item" onclick="data.loadRoutine(${realIdx})">
                                <div class="workout-plan-recent-info">
                                    <strong>${this.escapeHtml(r.name)}</strong>
                                    <small>${r.actions.length} 个动作 · ${totalSets} 组 · ${this.escapeHtml(r.created || '')}</small>
                                </div>
                                <span class="material-symbols-rounded">upload</span>
                            </div>`;
                        }).join('')}
                    </div>
                </div>`;
                return emitSync();
            }

            const totalSets = actions.reduce((s, a) => s + (a.sets || 1), 0);
            const totalReps = actions.reduce((s, a) => s + (a.sets || 1) * (a.reps || 1), 0);
            const estMinutes = Math.round(actions.reduce((s, a) => {
                const workTime = (a.sets || 1) * (a.reps || 1) * (a.work || 5);
                const restTime = ((a.sets || 1) - 1) * (a.repRest || 2) + (a.actionRest || 10);
                return s + workTime + restTime;
            }, 0) / 60);

            el.innerHTML = `
            ${todayBanner}
            <div class="md-card workout-plan-card">
                ${toolbar}
                <div class="workout-plan-head">
                    <div class="workout-plan-info">
                        <span class="cardio-kicker">当前计划</span>
                        <h3>${actionCount} 个动作 · ${totalSets} 组</h3>
                        <small>预计 ${estMinutes} 分钟 · 约 ${totalReps} 次</small>
                    </div>
                </div>
                ${recentRoutines.length > 0 ? `
                <div class="workout-plan-switch">
                    <small>快速切换：</small>
                    <div class="workout-plan-chips">
                        ${recentRoutines.map((r, i) => {
                            const realIdx = routines.length - 1 - i;
                            return `<button class="workout-plan-chip" onclick="data.loadRoutine(${realIdx})" title="${this.escapeHtml(r.name)}">
                                <span class="material-symbols-rounded">swap_horiz</span> ${this.escapeHtml(r.name)}
                            </button>`;
                        }).join('')}
                    </div>
                </div>` : ''}
            </div>`;
            emitSync();
        },

        move(i, d) {
            if (i + d >= 0 && i + d < this.db.actions.length) {
                [this.db.actions[i], this.db.actions[i + d]] = [this.db.actions[i + d], this.db.actions[i]];
                this.touchRecord(this.db.actions[i]);
                this.touchRecord(this.db.actions[i + d]);
                this.save();
            }
        },

        getPlanStarterTemplates(typesInput = ['rehab']) {
            const types = new Set((Array.isArray(typesInput) ? typesInput : [typesInput]).filter(Boolean));
            const makeItem = (name, category, spec, reason = '') => ({
                name,
                category,
                spec: { repRest: 0, actionRest: 45, isAlt: false, mode: 'reps', ...spec },
                aiReasoning: reason,
                policy: { source: 'template' },
                requiresUserConfirm: false,
                userOverride: true
            });
            const all = [
                {
                    id: 'rehab-lower-gentle',
                    type: 'rehab',
                    title: '下肢温和激活与控制',
                    subtitle: '温和唤醒 · 静蹲保持 · 温和放松',
                    items: [
                        makeItem('踝泵活动', 'warmup', { sets: 2, reps: 15, work: 2, actionRest: 20, mode: 'reps' }, '内置模板热身'),
                        makeItem('靠墙静蹲保持', 'main', { sets: 3, reps: 1, work: 30, actionRest: 45, mode: 'hold', targetRpe: 5 }, '内置模板等长控制'),
                        makeItem('坐姿腿屈伸控制', 'main', { sets: 3, reps: 10, work: 3, repRest: 5, actionRest: 45, isAlt: true, mode: 'alt-reps' }, '内置模板双侧激活'),
                        makeItem('腘绳肌温和拉伸', 'cooldown', { sets: 2, reps: 1, work: 30, actionRest: 20, isAlt: true, mode: 'alt-hold' }, '内置模板收操')
                    ]
                },
                {
                    id: 'rehab-neck-shoulder',
                    type: 'rehab',
                    title: '肩颈胸椎舒展与稳定',
                    subtitle: '活动度打开 · 深层稳定 · 弹力带外旋',
                    items: [
                        makeItem('猫牛式胸椎活动', 'warmup', { sets: 2, reps: 10, work: 3, actionRest: 20, mode: 'reps' }, '内置模板热身'),
                        makeItem('颈深屈肌静态保持', 'main', { sets: 3, reps: 1, work: 20, actionRest: 40, mode: 'hold', targetRpe: 4 }, '内置模板等长稳定'),
                        makeItem('弹力带肩外旋', 'main', { sets: 3, reps: 12, work: 3, repRest: 5, actionRest: 45, isAlt: true, mode: 'alt-reps', weight: 1, weightUnit: 'band', targetRpe: 5 }, '内置模板强化'),
                        makeItem('胸小肌拉伸', 'cooldown', { sets: 2, reps: 1, work: 30, actionRest: 20, mode: 'hold' }, '内置模板放松')
                    ]
                },
                {
                    id: 'cut-low-impact',
                    type: 'cut',
                    title: '低冲击燃脂循环',
                    subtitle: '关节友好 · 全身联动 · 控息保持',
                    items: [
                        makeItem('低冲击开合跳', 'warmup', { sets: 2, reps: 15, work: 2, actionRest: 20, mode: 'reps' }, '内置模板热身'),
                        makeItem('高脚杯深蹲', 'main', { sets: 3, reps: 12, work: 3, actionRest: 45, mode: 'reps', weight: 8, weightUnit: 'kg', targetRpe: 6 }, '内置模板复合力量'),
                        makeItem('俯卧登山交替', 'main', { sets: 3, reps: 16, work: 2, actionRest: 45, isAlt: true, mode: 'alt-reps', targetRpe: 7 }, '内置模板心肺主训'),
                        makeItem('平板支撑', 'cooldown', { sets: 2, reps: 1, work: 30, actionRest: 20, mode: 'hold' }, '内置模板收操保持')
                    ]
                },
                {
                    id: 'bulk-foundation',
                    type: 'bulk',
                    title: '全身基础力量模板',
                    subtitle: '复合主训 · 负荷控制 · 胸椎放松',
                    items: [
                        makeItem('肩胛控制激活', 'warmup', { sets: 2, reps: 12, work: 3, actionRest: 20, mode: 'reps' }, '内置模板热身'),
                        makeItem('哑铃卧推', 'main', { sets: 4, reps: 10, work: 3, actionRest: 60, mode: 'reps', weight: 12, weightUnit: 'kg', targetRpe: 7 }, '内置模板推力主训'),
                        makeItem('单臂哑铃划船', 'main', { sets: 3, reps: 10, work: 3, repRest: 5, actionRest: 60, isAlt: true, mode: 'alt-reps', weight: 10, weightUnit: 'kg', targetRpe: 7 }, '内置模板拉力主训'),
                        makeItem('胸椎旋转拉伸', 'cooldown', { sets: 2, reps: 1, work: 30, actionRest: 20, isAlt: true, mode: 'alt-hold' }, '内置模板放松')
                    ]
                },
                {
                    id: 'maintenance-core',
                    type: 'maintenance',
                    title: '日常核心与活动度',
                    subtitle: '办公久坐放松 · 核心稳定性',
                    items: [
                        makeItem('臀桥激活', 'warmup', { sets: 2, reps: 12, work: 3, actionRest: 20, mode: 'reps' }, '内置模板热身'),
                        makeItem('死虫式交替控制', 'main', { sets: 3, reps: 10, work: 3, repRest: 5, actionRest: 40, isAlt: true, mode: 'alt-reps', targetRpe: 5 }, '内置模板核心稳定'),
                        makeItem('鸟狗式双侧保持', 'main', { sets: 3, reps: 1, work: 20, repRest: 5, actionRest: 40, isAlt: true, mode: 'alt-hold', targetRpe: 5 }, '内置模板等长稳定'),
                        makeItem('婴儿式放松', 'cooldown', { sets: 2, reps: 1, work: 30, actionRest: 20, mode: 'hold' }, '内置模板放松')
                    ]
                },
                {
                    id: 'custom-balanced',
                    type: 'custom',
                    title: '标准三段式训练模板',
                    subtitle: '热身 + 主训 + 拉伸自由调整',
                    items: [
                        makeItem('关节动态活动', 'warmup', { sets: 2, reps: 10, work: 3, actionRest: 20, mode: 'reps' }, '内置模板热身'),
                        makeItem('徒手深蹲', 'main', { sets: 3, reps: 12, work: 3, actionRest: 45, mode: 'reps', targetRpe: 6 }, '内置模板主训'),
                        makeItem('大腿前侧拉伸', 'cooldown', { sets: 2, reps: 1, work: 30, actionRest: 20, isAlt: true, mode: 'alt-hold' }, '内置模板拉伸')
                    ]
                }
            ];
            return all.slice().sort((a, b) => Number(types.has(b.type)) - Number(types.has(a.type)));
        },

        clonePlanTemplateItems(templateId = '') {
            const tpl = this.getPlanStarterTemplates(['rehab', 'cut', 'bulk', 'maintenance', 'custom']).find((t) => t.id === templateId);
            if (!tpl) return [];
            return tpl.items.map((item, idx) => ({
                ...JSON.parse(JSON.stringify(item)),
                draftId: `tpl-${tpl.id}-${idx}-${Date.now().toString(36)}`,
                policy: { source: 'template', templateId: tpl.id }
            }));
        },

        _routineActionToDraftItem(action = {}, routine = {}, index = 0) {
            const rawWork = Math.max(0, Number(action.work || 0));
            const rawReps = Math.max(0, Number(action.reps || 0));
            const isAlt = !!action.isAlt;
            const inferredHold = action.mode ? (action.mode === 'hold' || action.mode === 'alt-hold') : (rawWork > 0 && rawReps <= 1);
            const mode = action.mode || (isAlt ? (inferredHold ? 'alt-hold' : 'alt-reps') : (inferredHold ? 'hold' : 'reps'));
            const category = /^(?:warmup|main|cooldown)$/.test(action.phase || action.category || '') ? (action.phase || action.category) : 'main';
            const hasNum = (v) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v));
            const spec = {
                sets: Math.max(1, Number(action.sets || 3)),
                reps: inferredHold ? Math.max(1, rawReps || 1) : Math.max(1, rawReps || 12),
                work: inferredHold ? Math.max(1, rawWork || 30) : Math.max(0, rawWork),
                repRest: hasNum(action.repRest) ? Math.max(0, Math.round(Number(action.repRest))) : 0,
                actionRest: hasNum(action.actionRest) ? Math.max(0, Math.round(Number(action.actionRest))) : 45,
                ...(hasNum(action.groupRest) ? { groupRest: Math.max(0, Math.round(Number(action.groupRest))) } : {}),
                isAlt: isAlt || mode.startsWith('alt-'),
                mode
            };
            if (Number(action.weight || 0) > 0) {
                spec.weight = Number(action.weight);
                spec.weightUnit = /^(?:kg|lb|band)$/.test(action.weightUnit) ? action.weightUnit : 'kg';
            }
            if (Number(action.targetRpe || 0) >= 1) spec.targetRpe = Number(action.targetRpe);
            return {
                draftId: `rt-${routine.id || index}-${Date.now().toString(36)}-${index}`,
                name: String(action.name || '未命名动作'),
                category,
                spec,
                sourceActionId: action.sourceActionId || action.id || '',
                aiReasoning: `来自个人方案「${routine.name || '未命名方案'}」`,
                policy: { source: 'routine-library', routineId: routine.id || '' },
                requiresUserConfirm: false,
                userOverride: true
            };
        },

        listUserRoutinesForPlanDraft() {
            const routines = this.activeRecords?.(this.db?.routines || []) || [];
            return routines.map((routine, index) => ({
                id: routine.id || `idx:${index}`,
                index,
                name: String(routine.name || routine.title || `方案 ${index + 1}`),
                actionCount: Array.isArray(routine.actions) ? routine.actions.length : 0,
                items: (routine.actions || []).map((a, idx) => this._routineActionToDraftItem(a, routine, idx))
            }));
        },

        cloneRoutineForPlanDraft(routineRef = '') {
            const routines = this.activeRecords?.(this.db?.routines || []) || [];
            const ref = String(routineRef || '');
            let found = routines.find((r) => String(r.id || '') === ref);
            if (!found && ref.startsWith('idx:')) {
                found = routines[Number(ref.slice(4))];
            }
            if (!found || !Array.isArray(found.actions)) return null;
            return {
                routineName: String(found.name || found.title || '个人方案'),
                items: found.actions.map((a, idx) => this._routineActionToDraftItem(a, found, idx))
            };
        },

        _syncPlanAiDraftFromDom() {
            const draft = this._planAiDraft || (this._planAiDraft = {});
            draft.mode = this._planAiMode || draft.mode || 'today';
            const types = window.planAiPure?.normalizePlanTypes?.(this._planAiTypes || draft.types || 'rehab') || ['rehab'];
            draft.types = types;
            draft.conditionIds = Array.isArray(this._planAiConditionIds) ? [...this._planAiConditionIds] : (draft.conditionIds || []);
            const tempEl = typeof document !== 'undefined' ? document.getElementById?.('planAiTempConditions') : null;
            if (tempEl) draft.tempConditions = tempEl.value || '';
            const promptEl = typeof document !== 'undefined' ? document.getElementById?.('planAiPrompt') : null;
            if (promptEl) draft.prompt = promptEl.value || '';
            draft.startTab = draft.startTab || 'blank';
            draft.preselectedItems = Array.isArray(draft.preselectedItems) ? draft.preselectedItems : [];
            return draft;
        },

        setPlanAiStartTab(tab = 'blank') {
            this._syncPlanAiDraftFromDom();
            this._planAiDraft.startTab = ['blank', 'builtin', 'routine'].includes(tab) ? tab : 'blank';
            this._planAiReplaceIndex = -1;
            this.refreshPlanAiDraftUi();
        },

        resetPlanAiDraft() {
            this._planAiDraft = {
                mode: this._planAiMode || 'today',
                types: window.planAiPure?.normalizePlanTypes?.(this._planAiTypes || 'rehab') || ['rehab'],
                conditionIds: Array.isArray(this._planAiConditionIds) ? [...this._planAiConditionIds] : [],
                tempConditions: '',
                prompt: '',
                startTab: 'blank',
                preselectedItems: []
            };
            this._planAiReplaceIndex = -1;
            const promptEl = document.getElementById?.('planAiPrompt');
            if (promptEl) promptEl.value = '';
            const tempEl = document.getElementById?.('planAiTempConditions');
            if (tempEl) tempEl.value = '';
            this.refreshPlanAiDraftUi();
        },

        usePlanAiTemplate(templateId = '') {
            const items = this.clonePlanTemplateItems?.(templateId) || [];
            if (!items.length) return;
            this._syncPlanAiDraftFromDom();
            this._planAiDraft.preselectedItems = items;
            this._planAiDraft.selectedTemplateId = templateId;
            this._planAiReplaceIndex = -1;
            this.refreshPlanAiDraftUi();
        },

        usePlanAiRoutine(routineRef = '') {
            const result = this.cloneRoutineForPlanDraft?.(routineRef);
            if (!result?.items?.length) return;
            this._syncPlanAiDraftFromDom();
            this._planAiDraft.preselectedItems = result.items;
            this._planAiDraft.selectedRoutineId = routineRef;
            this._planAiReplaceIndex = -1;
            this.refreshPlanAiDraftUi();
        },

        renderPlanAiDraftActionSearch(input) {
            const box = document.getElementById?.('planAiDraftActionSuggest');
            if (!box) return;
            const q = input?.value || '';
            box.innerHTML = this.renderPlanActionChoiceHtmlFor?.(this.searchPlanActionChoices?.(q, 6) || [], 'addPlanActionChoiceToDraft') || '';
        },

        addPlanActionChoiceToDraft(button) {
            const choice = this.findPlanActionChoiceById?.(button?.getAttribute?.('data-plan-action-choice-id') || '');
            if (!choice) return;
            const draft = this._syncPlanAiDraftFromDom();
            const missingDose = Boolean(choice.missingDose || !choice.spec);
            const p = missingDose ? (choice.partialSpec || {}) : null;
            const spec = missingDose
                ? {
                    sets: Number(p.sets || 0) >= 1 ? Math.round(Number(p.sets)) : null,
                    reps: Number(p.reps || 0) > 0 ? Math.round(Number(p.reps)) : null,
                    work: Number(p.work || 0) > 0 ? Math.round(Number(p.work)) : null,
                    repRest: p.repRest != null && Number.isFinite(Number(p.repRest)) ? Math.max(0, Math.round(Number(p.repRest))) : 0,
                    actionRest: p.actionRest != null && Number.isFinite(Number(p.actionRest)) ? Math.max(0, Math.round(Number(p.actionRest))) : 45,
                    ...(p.groupRest != null && Number.isFinite(Number(p.groupRest)) ? { groupRest: Math.max(0, Math.round(Number(p.groupRest))) } : {}),
                    ...(Number(p.weight || 0) > 0 ? { weight: Number(p.weight), weightUnit: /^(?:kg|lb|band)$/.test(p.weightUnit) ? p.weightUnit : 'kg' } : {}),
                    ...(Number(p.targetRpe || 0) >= 1 ? { targetRpe: Number(p.targetRpe) } : {}),
                    isAlt: Boolean(p.isAlt),
                    mode: p.mode || 'reps'
                }
                : JSON.parse(JSON.stringify(choice.spec));
            const entry = {
                draftId: `sel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
                name: choice.name || '未命名动作',
                category: choice.category || 'main',
                spec,
                ...(choice.dosage ? { dosage: choice.dosage } : {}),
                ...(choice.rawDescription ? { rawDescription: choice.rawDescription } : {}),
                ...(missingDose ? { invalidSpec: true, ...(p ? { partialSpec: JSON.parse(JSON.stringify(p)) } : {}) } : {}),
                actionKey: choice.actionKey || '',
                canonicalName: choice.canonicalName || choice.name || '',
                progressionGroup: choice.progressionGroup || '',
                progressionLevel: Number(choice.progressionLevel || 0),
                chainId: choice.chainId || '',
                sourceActionId: choice.sourceActionId || '',
                prescriptionActionId: choice.prescriptionActionId || '',
                aiReasoning: `${choice.sourceLabel || '预选'}：${choice.name || ''}${missingDose ? '（待补充剂量）' : ''}`,
                policy: {
                    source: choice.source || 'action-library',
                    choiceLabel: choice.sourceLabel || '',
                    prescriptionName: choice.source === 'prescription' ? choice.name : '',
                    ...(missingDose ? { missingDose: true } : {})
                },
                requiresUserConfirm: missingDose,
                userOverride: true
            };
            const replaceIdx = Number(this._planAiReplaceIndex ?? -1);
            if (replaceIdx >= 0 && replaceIdx < draft.preselectedItems.length) {
                draft.preselectedItems[replaceIdx] = entry;
            } else {
                draft.preselectedItems.push(entry);
            }
            this._planAiReplaceIndex = -1;
            const search = document.getElementById?.('planAiDraftActionInput');
            if (search) search.value = '';
            document.getElementById?.('planAiDraftActionSuggest')?.replaceChildren();
            this.refreshPlanAiDraftUi();
        },

        updatePlanAiDraftItem(index, field, value) {
            const items = this._planAiDraft?.preselectedItems;
            const item = items?.[index];
            if (!item) return;
            item.spec = item.spec || { sets: null, reps: null, work: null, repRest: 0, actionRest: 45, isAlt: false, mode: 'reps' };
            if (field === 'name') item.name = String(value || '').trim() || item.name;
            else if (field === 'category') item.category = /^(?:warmup|main|cooldown)$/.test(value) ? value : 'main';
            else if (field === 'mode') {
                const m = /^(?:reps|hold|alt-reps|alt-hold)$/.test(value) ? value : 'reps';
                item.spec.mode = m;
                item.spec.isAlt = m.startsWith('alt-');
                const stillMissing = Boolean(item.invalidSpec || item.policy?.missingDose);
                if (!stillMissing) {
                    if ((m === 'hold' || m === 'alt-hold') && Number(item.spec.work || 0) <= 0) item.spec.work = 30;
                    if ((m === 'reps' || m === 'alt-reps') && Number(item.spec.reps || 0) <= 0) item.spec.reps = 10;
                }
            } else if (field === 'sets') {
                const s = Number(value);
                item.spec.sets = String(value ?? '').trim() !== '' && Number.isFinite(s) && s >= 1 ? Math.round(s) : null;
            } else if (field === 'reps') {
                const r = Number(value);
                item.spec.reps = String(value ?? '').trim() !== '' && Number.isFinite(r) && r > 0 ? Math.round(r) : null;
            } else if (field === 'work') {
                const w = Number(value);
                item.spec.work = String(value ?? '').trim() !== '' && Number.isFinite(w) && w > 0 ? Math.round(w) : null;
            } else if (field === 'actionRest') {
                const ar = Number(value);
                item.spec.actionRest = String(value ?? '').trim() !== '' && Number.isFinite(ar) && ar >= 0 ? Math.round(ar) : 0;
            } else if (field === 'weight') {
                const w = Number(value);
                if (value === '' || !Number.isFinite(w) || w <= 0) {
                    delete item.spec.weight;
                    delete item.spec.weightUnit;
                } else {
                    item.spec.weight = Math.round(w * 100) / 100;
                    item.spec.weightUnit = item.spec.weightUnit || 'kg';
                }
            } else if (field === 'weightUnit') {
                item.spec.weightUnit = /^(?:kg|lb|band)$/.test(value) ? value : 'kg';
            } else if (field === 'targetRpe') {
                const r = Number(value);
                if (value === '' || !Number.isFinite(r) || r < 1 || r > 10) delete item.spec.targetRpe;
                else item.spec.targetRpe = Math.round(r * 10) / 10;
            }
            const hold = item.spec.mode === 'hold' || item.spec.mode === 'alt-hold';
            const complete = Number(item.spec.sets || 0) >= 1 && (hold ? Number(item.spec.work || 0) > 0 : Number(item.spec.reps || 0) > 0);
            item.invalidSpec = !complete;
            item.policy = { ...(item.policy || {}), missingDose: !complete };
            if (!complete) item.partialSpec = { ...item.spec };
            else delete item.partialSpec;
            if (field === 'mode') {
                this.refreshPlanAiDraftUi();
            } else {
                const row = document.querySelector?.(`.plan-ai-draft-row[data-preselect-index="${index}"]`);
                if (row) {
                    row.classList?.toggle('is-missing-dose', !complete);
                    const badge = row.querySelector?.('.plan-ai-dose-badge');
                    if (badge) badge.hidden = complete;
                }
            }
        },

        removePlanAiDraftItem(index) {
            const items = this._planAiDraft?.preselectedItems;
            if (!items?.[index]) return;
            items.splice(index, 1);
            if (this._planAiReplaceIndex === index) this._planAiReplaceIndex = -1;
            this.refreshPlanAiDraftUi();
        },

        startReplacePlanAiDraftItem(index) {
            this._planAiReplaceIndex = this._planAiReplaceIndex === index ? -1 : index;
            this.refreshPlanAiDraftUi();
            if (this._planAiReplaceIndex >= 0) {
                const search = document.getElementById?.('planAiDraftActionInput');
                search?.focus?.();
                if (search) this.renderPlanAiDraftActionSearch(search);
            }
        },

        renderPlanAiDraftSection() {
            const draft = this._planAiDraft || { startTab: 'blank', preselectedItems: [] };
            const tab = draft.startTab || 'blank';
            const types = window.planAiPure?.normalizePlanTypes?.(this._planAiTypes || draft.types || 'rehab') || ['rehab'];
            const items = Array.isArray(draft.preselectedItems) ? draft.preselectedItems : [];
            const esc = this.escapeHtml ? this.escapeHtml.bind(this) : (v) => String(v ?? '');
            const templates = this.getPlanStarterTemplates?.(types) || [];
            const routines = this.listUserRoutinesForPlanDraft?.() || [];
            const fmtSpec = (it) => {
                const sp = it.spec || {};
                const hold = sp.mode === 'hold' || sp.mode === 'alt-hold';
                const missing = Boolean(it.invalidSpec || it.policy?.missingDose || Number(sp.sets || 0) < 1 || (hold ? Number(sp.work || 0) <= 0 : Number(sp.reps || 0) <= 0));
                if (missing) return `${esc(it.name)} (${Number(sp.sets || 0) >= 1 ? `${Number(sp.sets)}组 · 待补剂量` : '待补充剂量'})`;
                const dose = hold ? `${Number(sp.work)}秒` : `${Number(sp.reps)}次`;
                const load = Number(sp.weight || 0) > 0 ? ` · ${sp.weight}${sp.weightUnit === 'lb' ? 'lb' : sp.weightUnit === 'band' ? '档' : 'kg'}` : '';
                const rpe = Number(sp.targetRpe || 0) >= 1 ? ` · RPE ${sp.targetRpe}` : '';
                const grp = Number(sp.groupRest || 0) > 0 ? ` · 项休${Number(sp.groupRest)}秒(反馈后手动接续)` : '';
                return `${esc(it.name)} (${Number(sp.sets)}组×${dose}${load}${rpe}${grp})`;
            };
            let sourceHtml = '';
            if (tab === 'builtin') {
                sourceHtml = `<div class="plan-ai-tpl-list">${templates.map((tpl) => `
                    <div class="plan-ai-tpl-card">
                        <div class="plan-ai-tpl-head">
                            <strong>${esc(tpl.title)}</strong>
                            <button class="md-btn md-btn-tonal" type="button" onclick="data.usePlanAiTemplate('${esc(tpl.id)}')">选用此模板</button>
                        </div>
                        <small>${esc(tpl.subtitle)}</small>
                        <div class="plan-ai-tpl-items">${tpl.items.map(fmtSpec).join(' / ')}</div>
                    </div>`).join('')}</div>`;
            } else if (tab === 'routine') {
                sourceHtml = routines.length
                    ? `<div class="plan-ai-tpl-list">${routines.map((rt) => `
                        <div class="plan-ai-tpl-card">
                            <div class="plan-ai-tpl-head">
                                <strong>${esc(rt.name)} (${rt.actionCount}个动作)</strong>
                                <button class="md-btn md-btn-tonal" type="button" onclick="data.usePlanAiRoutine('${esc(rt.id)}')">复制为本次草稿</button>
                            </div>
                            <div class="plan-ai-tpl-items">${rt.items.slice(0, 4).map(fmtSpec).join(' / ')}${rt.items.length > 4 ? ` 等共 ${rt.items.length} 个动作` : ''}</div>
                        </div>`).join('')}</div>`
                    : '<div class="plan-ai-condition-empty">暂无个人方案，可切换内置模板或下方搜索添加动作。</div>';
            }
            const rowsHtml = items.length ? `<div class="plan-ai-draft-list">${items.map((it, idx) => {
                const sp = it.spec || {};
                const hold = sp.mode === 'hold' || sp.mode === 'alt-hold';
                const missing = Boolean(it.invalidSpec || it.policy?.missingDose || !it.spec || Number(sp.sets || 0) < 1 || (hold ? Number(sp.work || 0) <= 0 : Number(sp.reps || 0) <= 0));
                const replacing = this._planAiReplaceIndex === idx;
                const setsVal = Number(sp.sets || 0) >= 1 ? Number(sp.sets) : '';
                const workVal = Number(sp.work || 0) > 0 ? Number(sp.work) : '';
                const repsVal = Number(sp.reps || 0) > 0 ? Number(sp.reps) : '';
                const restVal = sp.actionRest != null && sp.actionRest !== '' && Number.isFinite(Number(sp.actionRest)) ? Number(sp.actionRest) : 45;
                return `<div class="plan-ai-draft-row ${replacing ? 'is-replacing' : ''} ${missing ? 'is-missing-dose' : ''}" data-preselect-index="${idx}">
                    <div class="plan-ai-dose-badge"${missing ? '' : ' hidden'}>待补充剂量 · 请补齐组数与${hold ? '秒数' : '次数'}</div>
                    <div class="plan-ai-draft-row-head">
                        <input type="text" value="${esc(it.name)}" aria-label="动作名称" oninput="data.updatePlanAiDraftItem(${idx},'name',this.value)">
                        <button class="md-btn" type="button" onclick="data.startReplacePlanAiDraftItem(${idx})">${replacing ? '取消替换' : '替换'}</button>
                        <button class="md-icon-btn" type="button" onclick="data.removePlanAiDraftItem(${idx})" aria-label="移除动作"><span class="material-symbols-rounded">delete</span></button>
                    </div>
                    <div class="plan-ai-draft-row-grid">
                        <select aria-label="阶段" onchange="data.updatePlanAiDraftItem(${idx},'category',this.value)">
                            <option value="warmup" ${it.category === 'warmup' ? 'selected' : ''}>热身</option>
                            <option value="main" ${it.category === 'main' ? 'selected' : ''}>主训练</option>
                            <option value="cooldown" ${it.category === 'cooldown' ? 'selected' : ''}>拉伸</option>
                        </select>
                        <select aria-label="模式" onchange="data.updatePlanAiDraftItem(${idx},'mode',this.value)">
                            <option value="reps" ${sp.mode === 'reps' ? 'selected' : ''}>计次</option>
                            <option value="hold" ${sp.mode === 'hold' ? 'selected' : ''}>计时</option>
                            <option value="alt-reps" ${sp.mode === 'alt-reps' ? 'selected' : ''}>双侧计次</option>
                            <option value="alt-hold" ${sp.mode === 'alt-hold' ? 'selected' : ''}>双侧计时</option>
                        </select>
                        <label class="plan-ai-draft-num"><input type="number" min="1" placeholder="待填" value="${setsVal}" oninput="data.updatePlanAiDraftItem(${idx},'sets',this.value)"><span>组</span></label>
                        ${hold
                            ? `<label class="plan-ai-draft-num"><input type="number" min="1" placeholder="待填" value="${workVal}" oninput="data.updatePlanAiDraftItem(${idx},'work',this.value)"><span>秒</span></label>`
                            : `<label class="plan-ai-draft-num"><input type="number" min="1" placeholder="待填" value="${repsVal}" oninput="data.updatePlanAiDraftItem(${idx},'reps',this.value)"><span>次</span></label>`}
                        <label class="plan-ai-draft-num"><input type="number" min="0" value="${restVal}" oninput="data.updatePlanAiDraftItem(${idx},'actionRest',this.value)"><span>休秒</span></label>
                        <label class="plan-ai-draft-num"><input type="number" min="0" step="0.5" placeholder="负荷" value="${Number(sp.weight || 0) > 0 ? Number(sp.weight) : ''}" oninput="data.updatePlanAiDraftItem(${idx},'weight',this.value)"><select onchange="data.updatePlanAiDraftItem(${idx},'weightUnit',this.value)"><option value="kg" ${(sp.weightUnit || 'kg') === 'kg' ? 'selected' : ''}>kg</option><option value="lb" ${sp.weightUnit === 'lb' ? 'selected' : ''}>lb</option><option value="band" ${sp.weightUnit === 'band' ? 'selected' : ''}>档</option></select></label>
                        <label class="plan-ai-draft-num"><input type="number" min="1" max="10" step="0.5" placeholder="RPE" value="${Number(sp.targetRpe || 0) >= 1 ? Number(sp.targetRpe) : ''}" oninput="data.updatePlanAiDraftItem(${idx},'targetRpe',this.value)"><span>RPE</span></label>
                    </div>
                </div>`;
            }).join('')}</div>` : '';
            return `
                <div class="plan-ai-condition-head">
                    <span>起点与预选动作</span>
                    ${items.length ? `<button class="plan-ai-draft-clear" type="button" onclick="data.resetPlanAiDraft()">清空草稿 (${items.length})</button>` : '<small>可直接选模板落库，或纳入动作给 AI 编排</small>'}
                </div>
                <div class="plan-ai-chip-row">
                    ${[['blank', '从空白开始'], ['builtin', '内置模板'], ['routine', '我的方案']].map(([k, lbl]) => `<button class="md-chip plan-ai-mode-chip ${tab === k ? 'active' : ''}" type="button" data-plan-ai-start="${k}" aria-pressed="${tab === k}" onclick="data.setPlanAiStartTab('${k}')">${lbl}</button>`).join('')}
                </div>
                ${sourceHtml}
                <div class="md-field">
                    <input id="planAiDraftActionInput" type="text" placeholder=" " autocomplete="off" oninput="data.renderPlanAiDraftActionSearch(this)" onfocus="data.renderPlanAiDraftActionSearch(this)">
                    <label>${this._planAiReplaceIndex >= 0 ? `搜索替换第 ${this._planAiReplaceIndex + 1} 个动作` : '搜索处方/动作库纳入本次草稿（可选）'}</label>
                </div>
                <div id="planAiDraftActionSuggest" class="plan-action-suggestions"></div>
                ${rowsHtml}
            `;
        },

        refreshPlanAiDraftUi() {
            const box = document.getElementById?.('planAiDraftBox');
            if (box) box.innerHTML = this.renderPlanAiDraftSection();
            const directBtn = document.getElementById?.('planAiDirectPreviewBtn');
            const hasItems = (this._planAiDraft?.preselectedItems || []).length > 0;
            if (directBtn) directBtn.hidden = !hasItems;
        },

        openPlanAiDirectPreview() {
            const draft = this._syncPlanAiDraftFromDom();
            const items = JSON.parse(JSON.stringify(draft.preselectedItems || [])).map((it) => {
                const sp = it.spec || {};
                const hold = sp.mode === 'hold' || sp.mode === 'alt-hold';
                const missing = Boolean(it.invalidSpec || it.policy?.missingDose || !it.spec || Number(sp.sets || 0) < 1 || (hold ? Number(sp.work || 0) <= 0 : (Number(sp.reps || 0) <= 0 && Number(sp.work || 0) <= 0)));
                if (!missing) return it;
                const partial = it.partialSpec || (it.spec ? { ...it.spec } : null);
                const next = { ...it, spec: null, ...(partial ? { partialSpec: partial } : {}), invalidSpec: true, requiresUserConfirm: true, policy: { ...(it.policy || {}), missingDose: true } };
                delete next.userConfirmed;
                return next;
            });
            if (!items.length) {
                this.setPlanAiStatus?.('请先选择内置模板、个人方案或纳入至少一个动作。', 'error');
                return;
            }
            const types = window.planAiPure?.normalizePlanTypes?.(this._planAiTypes || draft.types || 'rehab') || ['rehab'];
            const today = this.logicalDateKey?.() || this.dateKey?.(new Date()) || '';
            const primaryType = types[0] || 'rehab';
            this.previewPlanAiPlans?.([{
                date: today,
                type: primaryType,
                title: this.planTypeMeta?.(primaryType)?.label || '训练计划',
                notes: String(draft.prompt || '').trim() || '基于模板/预选动作生成',
                source: 'manual',
                draftOrigin: 'template',
                items
            }], { draftOrigin: 'template' });
        }
    };
})();
