// @ts-nocheck
(function () {
    const ROOT_ID = 'trainingTaskShellRoot';
    const BACKGROUND = '#today, #workout, #records, #ai-coach, #profile, nav.md-nav-rail, .v7-bottom-nav, .v7-fab-quick-record, .quick-record-fab';
    const backgroundAttrs = new Map();

    const esc = (value) => {
        if (window.renderSafe?.escapeHtml) return window.renderSafe.escapeHtml(value ?? '');
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#39;');
    };

    const MODE_LABELS = {
        'manual-reps': '手动计次',
        'paced-reps': '节奏计次',
        'timed-set': '整组计时',
        'repeated-hold': '重复保持'
    };

    const SIDE_LABELS = {
        none: '无侧别',
        'left-only': '仅左侧',
        'right-only': '仅右侧',
        'both-sequential': '双侧顺序'
    };

    const SOURCE_FILTERS = [
        ['all', '全部'],
        ['prescription', '康复处方'],
        ['personal', '个人动作'],
        ['routine', '个人方案'],
        ['confirmed-plan', '已确认计划'],
        ['recent', '最近使用']
    ];

    function getDoseApi() { return window.trainingDosePure; }
    function getCatalogApi() { return window.trainingCatalogPure; }
    function getMigrationApi() { return window.trainingMigrationPure; }
    function clone(v) { return JSON.parse(JSON.stringify(v)); }
    function touchDraft(draft) {
        draft.revision = Number(draft.revision || 1) + 1;
        draft.updatedAt = Date.now();
    }
    function commitDraft(db, draft) {
        syncFreeDraftProjection(db, draft);
        persistDataNow();
    }
    function persistDataNow() {
        window.data?.save?.();
        return window.data?.flush?.()?.catch?.(() => {});
    }

    function ensureDrafts(db) {
        if (!db || typeof db !== 'object') return [];
        if (!Array.isArray(db.workoutDrafts)) db.workoutDrafts = [];
        return db.workoutDrafts;
    }

    function activeDraftForContext(db, context = { kind: 'free' }) {
        const doseApi = getDoseApi();
        const migApi = getMigrationApi();
        const drafts = ensureDrafts(db);
        const draftId = context.kind === 'daily-plan' && context.planId
            ? `draft-plan-${context.planId}`
            : 'draft-free';
        let found = drafts.find((d) => d && !d.deleted && (d.id === draftId || d.draftId === draftId));
        if (!found && context.kind === 'free' && migApi?.migrateDbToTrainingV2) {
            const legacyFree = (db.actions || []).filter((a) => a && !a.deleted && !a.libOnly && !a.plan && !String(a.id || '').startsWith('plan-run-'));
            if (legacyFree.length) {
                const mig = migApi.migrateDbToTrainingV2(db);
                db.workoutDrafts = mig.db.workoutDrafts;
                found = db.workoutDrafts.find((d) => d && !d.deleted && d.id === 'draft-free');
            }
        }
        if (!found && doseApi?.createWorkoutDraft) {
            found = doseApi.createWorkoutDraft({ id: draftId, draftId, context });
            drafts.push(found);
        }
        return found;
    }

    function appendFreeItem(item, lastActionDraft) {
        const db = window.data?.db;
        if (!db) return false;
        const context = { kind: 'free' };
        const draft = activeDraftForContext(db, context);
        if (!Array.isArray(draft?.items)) return false;
        draft.items.push(item);
        touchDraft(draft);
        db.lastActionDraft = lastActionDraft;
        document.getElementById('workout')?.setAttribute('data-v7-workout-source', 'free');
        shellState.activeContext = context;
        commitDraft(db, draft);
        return true;
    }

    function syncFreeDraftProjection(db, draft) {
        if (!db || !draft || draft.context?.kind !== 'free') return;
        const doseApi = getDoseApi();
        const unrelated = (db.actions || []).filter((a) => a && (a.libOnly || a.deleted || a.deletedAt || a.plan));
        const now = Date.now();
        const projected = (draft.items || []).map((item) => {
            const { dose } = doseApi.resolveEffectiveDose(item);
            return doseApi.projectDoseV2ToLegacyFields(dose, {
                id: item.itemId,
                name: item.name,
                category: item.category || '',
                phase: item.phase || 'main',
                bodyPart: item.bodyPart || '',
                bodyParts: item.bodyParts || [],
                note: item.note || '',
                sourceActionId: item.sourceActionId || '',
                prescriptionActionId: item.prescriptionActionId || '',
                actionKey: item.actionKey || '',
                canonicalName: item.canonicalName || '',
                progressionGroup: item.progressionGroup || '',
                progressionLevel: item.progressionLevel || 0,
                chainId: item.chainId || '',
                ...(item.taskId ? { taskId: item.taskId } : {}),
                doseV2: dose,
                libOnly: false,
                deleted: false,
                updatedAt: now
            });
        });
        const projectedIds = new Set(projected.map((entry) => entry.id));
        db.actions = unrelated.filter((entry) => !projectedIds.has(entry.id)).concat(projected);
        try {
            window.dispatchEvent(new CustomEvent('training:draft-changed', { detail: { count: projected.length } }));
        } catch {}
    }

    function formatDoseSummary(item) {
        const doseApi = getDoseApi();
        const eff = doseApi?.resolveEffectiveDose?.(item) || { dose: item?.dose, complete: false, missingPaths: [] };
        const dose = eff.dose || {};
        const sets = Array.isArray(dose.sets) ? dose.sets : [];
        const s0 = sets[0]?.common || {};
        const setCount = sets.length;
        const perSetDiff = doseApi?.hasPerSetDifferences?.(dose);
        let core = '';
        if (!eff.complete) {
            core = `${setCount || '?'} 组 · 待补参数`;
        } else if (dose.mode === 'timed-set') {
            core = perSetDiff ? `${setCount} 组(逐组差异)` : `${setCount} 组 × ${s0.setDurationSec} 秒`;
        } else if (dose.mode === 'repeated-hold') {
            core = perSetDiff ? `${setCount} 组(逐组差异)` : `${setCount} 组 × ${s0.reps} 次 × 保持 ${s0.holdSec} 秒`;
        } else if (dose.mode === 'paced-reps') {
            core = perSetDiff ? `${setCount} 组(逐组差异)` : `${setCount} 组 × ${s0.reps} 次 × ${s0.repDurationSec} 秒`;
        } else {
            core = perSetDiff ? `${setCount} 组(逐组差异)` : `${setCount} 组 × ${s0.reps} 次(手动)`;
        }
        const parts = [MODE_LABELS[dose.mode] || dose.mode, core];
        if (dose.sideMode && dose.sideMode !== 'none') parts.push(SIDE_LABELS[dose.sideMode] || dose.sideMode);
        if (s0.load && Number(s0.load.value) >= 0) parts.push(`${s0.load.value}${s0.load.unit === 'band' ? '档' : s0.load.unit}`);
        if (s0.targetEffort?.value) parts.push(`RPE ${s0.targetEffort.value}`);
        return parts.join(' · ');
    }

    function formatRestSummary(dose) {
        const s0 = dose?.sets?.[0] || {};
        const c = s0.common || {};
        const bits = [];
        if (c.restBetweenRepsSec != null) bits.push(`次间 ${c.restBetweenRepsSec}s`);
        if (c.intervalRest) bits.push(`每 ${c.intervalRest.everyReps} 次休 ${c.intervalRest.seconds}s`);
        if (dose?.sideMode === 'both-sequential' && s0.restBetweenSidesSec != null) bits.push(`换边 ${s0.restBetweenSidesSec}s`);
        if (s0.restAfterSetSec != null) bits.push(`组间 ${s0.restAfterSetSec}s`);
        if (dose?.restAfterItemSec != null) bits.push(`动作间 ${dose.restAfterItemSec}s`);
        return bits.length ? bits.join(' · ') : '未设置额外休息';
    }

    const shellState = {
        open: false,
        stack: [],
        openerEl: null,
        scrollY: 0,
        vvCleanup: null,
        dirty: false,
        lastUndo: null,
        batchSelectedIds: new Set(),
        activeContext: { kind: 'free' }
    };

    function setBackgroundInert(inert) {
        document.body?.classList.toggle('tu-shell-open', inert);
        if (inert) {
            for (const el of document.querySelectorAll(BACKGROUND)) {
                if (!backgroundAttrs.has(el)) backgroundAttrs.set(el, [el.getAttribute('inert'), el.getAttribute('aria-hidden')]);
                el.setAttribute('inert', '');
                el.setAttribute('aria-hidden', 'true');
            }
            return;
        }
        for (const [el, [priorInert, priorHidden]] of backgroundAttrs) {
            for (const [attr, value] of [['inert', priorInert], ['aria-hidden', priorHidden]]) {
                if (value === null) el.removeAttribute(attr);
                else el.setAttribute(attr, value);
            }
        }
        backgroundAttrs.clear();
    }

    function ensureRoot() {
        let root = document.getElementById(ROOT_ID);
        if (!root) {
            root = document.createElement('div');
            root.id = ROOT_ID;
            root.className = 'tu-shell-root hidden';
            document.body.appendChild(root);
        }
        return root;
    }

    function attachVisualViewport(shellEl) {
        if (shellState.vvCleanup) shellState.vvCleanup();
        const update = () => {
            const vv = window.visualViewport;
            const height = vv ? Math.round(vv.height) : window.innerHeight;
            const offsetTop = vv ? Math.round(vv.offsetTop) : 0;
            shellEl.style.setProperty('--training-vvh', `${height}px`);
            shellEl.style.setProperty('--training-vv-top', `${offsetTop}px`);
        };
        update();
        const vv = window.visualViewport;
        if (vv) {
            vv.addEventListener('resize', update);
            vv.addEventListener('scroll', update);
        }
        window.addEventListener('resize', update);
        shellState.vvCleanup = () => {
            if (vv) {
                vv.removeEventListener('resize', update);
                vv.removeEventListener('scroll', update);
            }
            window.removeEventListener('resize', update);
        };
    }

    function closeShellInternal(force = false) {
        const root = document.getElementById(ROOT_ID);
        if (!force && shellState.dirty) {
            const ok = typeof window.confirm === 'function' ? window.confirm('有尚未保存的修改，确定放弃并返回？') : true;
            if (!ok) return false;
        }
        const surface = shellState.stack[0]?.picker || shellState.stack[0]?.surface;
        surface?.destroy();
        shellState.open = false;
        shellState.stack = [];
        shellState.dirty = false;
        if (shellState.vvCleanup) {
            shellState.vvCleanup();
            shellState.vvCleanup = null;
        }
        if (root) {
            root.classList.add('hidden');
            root.innerHTML = '';
        }
        setBackgroundInert(false);
        if (!surface) window.focusTrap?.release?.({ restore: false });
        try {
            if (typeof window.scrollTo === 'function') window.scrollTo(0, shellState.scrollY || 0);
            shellState.openerEl?.focus?.({ preventScroll: true });
        } catch {}
        shellState.openerEl = null;
        return true;
    }

    function requestShellClose(force = false) {
        pickerEpoch++;
        if (!shellState.open) return true;
        if (shellState.stack.length > 1 && !force) {
            if (shellState.dirty) {
                const ok = typeof window.confirm === 'function' ? window.confirm('当前步骤有未保存修改，确定返回上一级？') : true;
                if (!ok) return false;
            }
            shellState.dirty = false;
            shellState.stack.pop();
            renderTopView();
            return false;
        }
        if (window.navStack?.top?.()?.id === 'training-task-shell') {
            if (force && shellState.stack[0]?.picker && shellState.stack.length > 1) {
                return window.navStack.close('modal', 'training-task-shell', () => closeShellInternal(false));
            }
            return window.navStack.requestClose('modal', 'training-task-shell');
        }
        return closeShellInternal(force);
    }

    function openShellWithView(viewObj) {
        if (!shellState.open) {
            pickerEpoch++;
            shellState.openerEl = viewObj.trigger || document.activeElement;
            shellState.scrollY = window.scrollY || 0;
            shellState.open = true;
            shellState.stack = [viewObj];
            setBackgroundInert(true);
            window.navStack?.open?.('modal', 'training-task-shell', () =>
                viewObj.picker && shellState.stack.length > 1 ? requestShellClose(false) : closeShellInternal(false));
        } else {
            shellState.stack.push(viewObj);
        }
        shellState.dirty = false;
        renderTopView();
    }

    function renderTopView() {
        const view = shellState.stack[shellState.stack.length - 1];
        if (!view) return;
        const picker = shellState.stack[0]?.picker;
        if (picker) {
            if (!shellState.vvCleanup) attachVisualViewport(picker.dialog);
            picker.show(view.picker ? null : view);
            return;
        }
        if (view.surface) {
            if (!shellState.vvCleanup) attachVisualViewport(view.surface.dialog);
            view.surface.show(view);
            return;
        }
        const root = ensureRoot();
        root.classList.remove('hidden');

        if (!root.querySelector('.tu-task-shell')) {
            root.innerHTML = `
                <div class="tu-task-shell" data-testid="training-task-shell" role="dialog" aria-modal="true" aria-labelledby="tuShellTitle" tabindex="-1">
                    <header class="tu-shell-header">
                        <button type="button" class="tu-icon-btn" data-tu-action="back" data-modal-close aria-label="返回">
                            <span class="material-symbols-rounded">arrow_back</span>
                        </button>
                        <div class="tu-shell-title-wrap">
                            <h2 id="tuShellTitle" class="tu-shell-title"></h2>
                            <span id="tuShellScope" class="tu-shell-scope"></span>
                        </div>
                        <button type="button" class="tu-icon-btn" data-tu-action="close-all" aria-label="关闭">
                            <span class="material-symbols-rounded">close</span>
                        </button>
                    </header>
                    <main id="tuShellContent" class="tu-shell-content"></main>
                    <footer id="tuShellFooter" class="tu-shell-footer"></footer>
                </div>`;
            bindShellEvents(root);
        }

        const shellEl = root.querySelector('.tu-task-shell');
        attachVisualViewport(shellEl);
        root.querySelector('#tuShellTitle').textContent = view.title || '训练编辑';
        const scopeEl = root.querySelector('#tuShellScope');
        scopeEl.textContent = view.scopeLabel || '';
        scopeEl.hidden = !view.scopeLabel;

        const content = root.querySelector('#tuShellContent');
        const footer = root.querySelector('#tuShellFooter');
        content.innerHTML = '';
        footer.innerHTML = '';
        view.render(content, footer);
        window.focusTrap?.trap?.(shellEl);
    }

    function bindShellEvents(root) {
        if (root.dataset.tuBound === '1') return;
        root.dataset.tuBound = '1';
        root.addEventListener('click', (e) => {
            const btn = e.target?.closest?.('[data-tu-action]');
            if (!btn) return;
            const action = btn.getAttribute('data-tu-action');
            if (action === 'back') requestShellClose(false);
            else if (action === 'close-all') requestShellClose(true);
        });
    }

    let pickerEpoch = 0;
    async function openActionPicker({
        context = shellState.activeContext,
        onConfirmItems = null,
        replaceItemId = ''
    } = {}) {
        if (shellState.open) return;
        const ticket = ++pickerEpoch;
        const previous = window.navStack?.top?.();
        const trigger = document.activeElement;
        const current = () => ticket === pickerEpoch && !shellState.open && previous === window.navStack?.top?.();
        let module;
        try {
            [module] = await Promise.all([
                import('./src/features/workout/tide-picker.js'),
                window.loadAppCss('65-tide-picker')
            ]);
        } catch {
            if (current()) window.toast?.show?.('动作选择未能加载，请重试', 'error');
            return;
        }
        if (!current() || window.workout?.isPlaying || window.cardio?.isRunning) return;
        const catApi = getCatalogApi();
        const operationId = getDoseApi().createStableId('op');
        const picker = module.createActionPicker({
            filters: SOURCE_FILTERS,
            scope: context.kind === 'daily-plan' ? '加入当前今日计划' : '加入本次训练（不改变原处方或动作库）',
            replace: Boolean(replaceItemId),
            catalog: () => catApi.buildExerciseCatalog(window.data?.db || {}),
            search: catApi.searchExerciseCatalog,
            describe: formatDoseSummary,
            rest: formatRestSummary,
            create: openLibraryExerciseEditor,
            push: openShellWithView,
            close: requestShellClose,
            commit(chosen) {
                if (typeof onConfirmItems === 'function') {
                    onConfirmItems(chosen, operationId);
                } else {
                    const draft = activeDraftForContext(window.data.db, context);
                    const preview = catApi.previewImport(draft, chosen, { operationId, mode: 'append', duplicatePolicy: 'add-duplicate' });
                    const res = catApi.commitImport(draft, preview);
                    const idx = window.data.db.workoutDrafts.findIndex((d) => d && d.id === draft.id);
                    if (idx >= 0) window.data.db.workoutDrafts[idx] = res.draft;
                    commitDraft(window.data.db, res.draft);
                    window.toast?.show?.(`已加入 ${res.appliedCount} 个动作`, 'success');
                }
                requestShellClose(false);
                renderWorkbench();
            }
        });
        openShellWithView({ picker, trigger });
    }

    let doseEpoch = 0;
    async function openDoseEditor({
        item,
        context = shellState.activeContext,
        scopeMode = 'session', // 'session' | 'library' | 'remaining'
        lockedBeforeSetIndex = 0,
        onSave = null,
        isNewLibrary = false
    }) {
        const ticket = ++doseEpoch;
        const top = window.navStack?.top?.();
        const prev = shellState.stack.at(-1);
        const valid = () => ticket === doseEpoch && top === window.navStack?.top?.() && prev === shellState.stack.at(-1);
        let module;
        try {
            [module] = await Promise.all([import('./src/features/workout/tide-dose-view.js'),
                window.loadAppCss('65-tide-training-sheet'), window.loadAppCss('65-tide-dose')]);
        } catch {
            if (valid()) window.toast?.show?.('剂量编辑未能加载，请重试', 'error');
            return;
        }
        if (!valid()) return;
        const doseApi = getDoseApi();
        const eff = doseApi.resolveEffectiveDose(item);
        const working = clone(item);
        working.dose = clone(eff.dose);
        if (!working.dose.sets.length) working.dose.sets.push(doseApi.createSetSpec());

        const state = {
            working,
            perSetExpanded: scopeMode === 'remaining' || doseApi.hasPerSetDifferences(working.dose) || doseApi.hasSideOverrides(working.dose),
            restExpanded: false,
            // Preserve per-mode input buffers when toggling modes
            modeBuffer: {},
            fieldErrors: {},
            errorMsg: '',
            updatePersonalDefaults: false,
            updateRoutineSnapshot: false,
            lastScrollTop: 0
        };

        const scopeLabel = scopeMode === 'library'
            ? (isNewLibrary ? '新建动作库默认定义' : '编辑个人动作库默认定义')
            : scopeMode === 'remaining'
                ? '仅修改本次剩余未开始部分（已完成组只读）'
                : '仅本次训练，不改变原处方或默认值';

        const renderEditorBody = (content) => {
            const details = content.querySelector('[data-dose-fold="advanced"]');
            if (details) state.advanced = details.open;
            module.drawDoseForm(content, {
                state, scopeMode, lock: lockedBeforeSetIndex, labels: { mode: MODE_LABELS, side: SIDE_LABELS },
                formatRest: formatRestSummary, risk: doseApi.evaluateItemRiskAcknowledgement(state.working, {}), scopeLabel
            });
        };

        const view = {
            title: isNewLibrary ? '新建动作' : '编辑剂量 · ' + (state.working.name || '动作参数'),
            scopeLabel,
            surface: !shellState.open ? module.createTrainingSheet(document, 'tide-dose-sheet', requestShellClose) : null,
            render(content, footer) {
                renderEditorBody(content);

                const save = module.drawDoseActions(footer, scopeMode === 'library' ? '保存动作' : '保存剂量');

                const parseNumOrNull = (val) => {
                    const t = String(val ?? '').trim();
                    if (t === '') return null;
                    const n = Number(t);
                    return Number.isFinite(n) ? n : NaN;
                };

                content.addEventListener('toggle', (e) => {
                    if (e.target?.classList?.contains('tu-collapse-section')) {
                        state.restExpanded = e.target.open;
                    }
                }, true);

                content.addEventListener('change', (e) => {
                    const target = e.target;
                    shellState.dirty = true;
                    if (target.matches('[data-risk-confirm]')) {
                        if (target.checked) state.working = doseApi.grantLocalRiskAcknowledgement(state.working);
                        else delete state.working.localRiskAcknowledgement;
                        return;
                    }
                    if (target.matches('[data-scope-default]')) {
                        state.updatePersonalDefaults = target.checked;
                        return;
                    }
                    if (target.matches('[data-dose-field="mode"]')) {
                        const prevMode = state.working.dose.mode;
                        state.modeBuffer[prevMode] = clone(state.working.dose.sets);
                        const nextMode = target.value;
                        state.working.dose.mode = nextMode;
                        state.working.dose.modeExplicit = true;
                        if (state.modeBuffer[nextMode]) {
                            state.working.dose.sets = clone(state.modeBuffer[nextMode]);
                        }
                        renderEditorBody(content);
                        return;
                    }
                    if (target.matches('[data-dose-field="sideMode"]')) {
                        state.working.dose.sideMode = target.value;
                        if (target.value === 'both-sequential' && !state.working.dose.firstSide) state.working.dose.firstSide = 'left';
                        renderEditorBody(content);
                        return;
                    }
                    if (target.matches('[data-dose-field="firstSide"]')) {
                        state.working.dose.firstSide = target.value === 'right' ? 'right' : 'left';
                        return;
                    }
                });

                content.addEventListener('input', (e) => {
                    const target = e.target;
                    shellState.dirty = true;
                    if (target.matches('[data-item-field]')) {
                        const f = target.getAttribute('data-item-field');
                        state.working[f] = target.value;
                        return;
                    }
                    if (target.matches('[data-side-override]')) {
                        const [idxStr, side, field] = target.getAttribute('data-side-override').split(':');
                        const setObj = state.working.dose.sets[Number(idxStr)];
                        if (!setObj) return;
                        const key = side === 'left' ? 'leftOverride' : 'rightOverride';
                        const v = parseNumOrNull(target.value);
                        if (v === null) {
                            if (setObj[key]) delete setObj[key][field];
                        } else {
                            setObj[key] = setObj[key] || {};
                            setObj[key][field] = v;
                        }
                        return;
                    }
                    if (target.matches('[data-dose-field]')) {
                        const field = target.getAttribute('data-dose-field');
                        const idxAttr = target.getAttribute('data-set-idx');
                        if (['mode', 'sideMode', 'firstSide'].includes(field)) return;
                        const applyToSets = idxAttr != null ? [state.working.dose.sets[Number(idxAttr)]] : state.working.dose.sets;
                        if (field === 'setCount') {
                            const count = Math.round(Number(target.value));
                            if (Number.isInteger(count) && count >= 1 && count <= 50) {
                                while (state.working.dose.sets.length < count) {
                                    const tpl = JSON.parse(JSON.stringify(state.working.dose.sets[state.working.dose.sets.length - 1] || doseApi.createSetSpec()));
                                    tpl.setId = doseApi.createStableId('set');
                                    state.working.dose.sets.push(tpl);
                                }
                                if (state.working.dose.sets.length > count) state.working.dose.sets.length = count;
                            }
                            return;
                        }
                        if (field === 'restAfterItemSec') {
                            state.working.dose.restAfterItemSec = parseNumOrNull(target.value);
                            return;
                        }
                        for (const s of applyToSets) {
                            if (!s) continue;
                            if (field === 'restAfterSetSec' || field === 'restBetweenSidesSec') {
                                s[field] = parseNumOrNull(target.value);
                            } else if (field === 'repDurationIncludesHold') {
                                s.common.repDurationIncludesHold = target.value === 'yes';
                            } else if (field === 'intervalEvery' || field === 'intervalSeconds') {
                                const ev = content.querySelector('[data-dose-field="intervalEvery"]')?.value;
                                const sc = content.querySelector('[data-dose-field="intervalSeconds"]')?.value;
                                const evNum = parseNumOrNull(ev);
                                const scNum = parseNumOrNull(sc);
                                s.common.intervalRest = (evNum !== null && scNum !== null) ? { everyReps: evNum, seconds: scNum } : null;
                            } else if (field === 'loadValue' || field === 'loadUnit') {
                                const lv = parseNumOrNull(content.querySelector('[data-dose-field="loadValue"]')?.value);
                                const lu = content.querySelector('[data-dose-field="loadUnit"]')?.value || 'kg';
                                s.common.load = lv !== null ? { value: lv, unit: lu } : null;
                            } else if (field === 'targetRpe') {
                                const rv = parseNumOrNull(target.value);
                                s.common.targetEffort = rv !== null ? { scale: 'RPE', value: rv } : null;
                            } else {
                                s.common[field] = parseNumOrNull(target.value);
                            }
                        }
                    }
                });

                content.addEventListener('click', (e) => {
                    const modeBtn = e.target?.closest?.('[data-toggle-perset]');
                    if (modeBtn) {
                        state.perSetExpanded = modeBtn.getAttribute('data-toggle-perset') === 'perset';
                        renderEditorBody(content);
                        return;
                    }
                    if (e.target?.closest?.('[data-set-add]')) {
                        const tpl = clone(state.working.dose.sets[state.working.dose.sets.length - 1] || doseApi.createSetSpec());
                        tpl.setId = doseApi.createStableId('set');
                        state.working.dose.sets.push(tpl);
                        shellState.dirty = true;
                        renderEditorBody(content);
                        return;
                    }
                    const rmBtn = e.target?.closest?.('[data-set-remove]');
                    if (rmBtn) {
                        const idx = Number(rmBtn.getAttribute('data-set-remove'));
                        if (state.working.dose.sets.length > 1) {
                            state.working.dose.sets.splice(idx, 1);
                            shellState.dirty = true;
                            renderEditorBody(content);
                        }
                        return;
                    }
                    const mvBtn = e.target?.closest?.('[data-set-move]');
                    if (mvBtn) {
                        const [idxStr, deltaStr] = mvBtn.getAttribute('data-set-move').split(':');
                        const i = Number(idxStr);
                        const d = Number(deltaStr);
                        if (i + d >= 0 && i + d < state.working.dose.sets.length) {
                            const arr = state.working.dose.sets;
                            [arr[i], arr[i + d]] = [arr[i + d], arr[i]];
                            shellState.dirty = true;
                            renderEditorBody(content);
                        }
                    }
                });

                save.addEventListener('click', () => {
                    state.fieldErrors = {};
                    state.errorMsg = '';
                    if (!String(state.working.name || '').trim()) {
                        state.errorMsg = '请填写动作名称';
                        renderEditorBody(content);
                        return;
                    }
                    const norm = doseApi.normalizeDose({ ...state.working.dose, modeExplicit: true }, { seed: state.working.itemId });
                    if (norm.issues.length || norm.missingPaths.length) {
                        for (const iss of norm.issues) state.fieldErrors[iss.path.split('.').pop()] = iss.message;
                        for (const mp of norm.missingPaths) state.fieldErrors[mp.split('.').pop()] = '必填';
                        state.errorMsg = norm.issues[0]?.message || '请补齐当前模式所需的组数与剂量参数（保留您已输入的内容）';
                        renderEditorBody(content);
                        return;
                    }
                    state.working.dose = norm.dose;
                    state.working.validation = { missingPaths: [], issues: [] };
                    if (state.updatePersonalDefaults && state.working.exerciseId) {
                        const def = (window.data?.db?.actions || []).find((a) => a && a.libOnly === true && a.id === state.working.exerciseId);
                        if (def) {
                            Object.assign(def, doseApi.projectDoseV2ToLegacyFields(norm.dose, { doseV2: clone(norm.dose), updatedAt: Date.now() }));
                        }
                    }
                    if (typeof onSave === 'function') {
                        onSave(state.working);
                    }
                    shellState.dirty = false;
                    if (isNewLibrary && shellState.stack[0]?.picker) {
                        requestShellClose(false);
                        return;
                    }
                    requestShellClose(true);
                    if (scopeMode !== 'remaining') renderWorkbench();
                });
            }
        };

        openShellWithView(view);
    }

    function openLibraryExerciseEditor({ action = null, initialName = '', onSaved = null } = {}) {
        const doseApi = getDoseApi();
        const isNew = !action;
        const baseItem = action
            ? doseApi.createWorkoutItem({
                itemId: action.id,
                exerciseId: action.id,
                name: action.name,
                category: action.category || '',
                phase: action.phase || 'main',
                bodyPart: action.bodyPart || '',
                note: action.note || '',
                dose: action.doseV2 || action
            })
            : doseApi.createWorkoutItem({
                itemId: doseApi.createStableId('action'),
                name: initialName || '',
                dose: doseApi.createDoseV2({ mode: 'manual-reps', sets: [doseApi.createSetSpec({ common: { reps: 10 } })] })
            });

        openDoseEditor({
            item: baseItem,
            scopeMode: 'library',
            isNewLibrary: isNew,
            onSave: (saved) => {
                const db = window.data?.db;
                if (!db) return;
                const now = Date.now();
                let record = action;
                if (!record) {
                    record = {
                        id: window.data.generateRecordId?.('action') || doseApi.createStableId('action'),
                        libOnly: true,
                        deleted: false,
                        tags: [],
                        createdAt: now
                    };
                    db.actions = db.actions || [];
                    db.actions.push(record);
                }
                const projected = doseApi.projectDoseV2ToLegacyFields(saved.dose, {
                    name: saved.name.trim(),
                    phase: saved.phase || 'main',
                    category: saved.category || record.category || '',
                    note: saved.note || '',
                    doseV2: clone(saved.dose),
                    updatedAt: now
                });
                Object.assign(record, projected);
                persistDataNow();
                window.data.renderRoutines?.();
                if (typeof onSaved === 'function') onSaved(record);
                window.toast?.show?.(`「${record.name}」已保存到动作库`, 'success');
            }
        });
    }

    let importEpoch = 0;
    async function openImportPreview({ title = '导入预览', choices = [], context = shellState.activeContext, onCommitted = null } = {}) {
        const ticket = ++importEpoch;
        const top = window.navStack?.top?.();
        const previous = shellState.stack.at(-1);
        const valid = () => ticket === importEpoch && top === window.navStack?.top?.() && previous === shellState.stack.at(-1);
        let module;
        try {
            [module] = await Promise.all([import('./src/features/workout/tide-import-preview.js'),
                window.loadAppCss('65-tide-training-sheet'), window.loadAppCss('65-tide-import')]);
        } catch {
            if (valid()) window.toast?.show?.('导入预览未能加载，请重试', 'error');
            return;
        }
        if (!valid()) return;
        const catApi = getCatalogApi();
        let draft = activeDraftForContext(window.data?.db, context);
        const state = { mode: 'append', duplicatePolicy: 'prompt', confirmReplace: false, opId: getDoseApi().createStableId('op') };
        const takePreview = () => catApi.previewImport(draft, choices, {
            mode: state.mode, duplicatePolicy: state.duplicatePolicy, operationId: state.opId
        });
        openShellWithView({
            title,
            scopeLabel: '不会更改原处方或原方案，可随时取消',
            surface: !shellState.open ? module.createTrainingSheet(document, 'tide-import-sheet', requestShellClose) : null,
            render(content, footer) {
                let drawnId, drawnRevision;
                const draw = () => {
                    drawnId = draft.id;
                    drawnRevision = draft.revision;
                    module.drawImportPreview(content, footer, { state, draft, preview: takePreview(), describe: formatDoseSummary });
                };
                draw();
                content.addEventListener('click', (e) => {
                    const mode = e.target?.closest?.('[data-imp-mode]')?.getAttribute('data-imp-mode');
                    if (mode) { state.mode = mode; state.confirmReplace = false; draw(); return; }
                    const duplicates = e.target?.closest?.('[data-imp-dup]')?.getAttribute('data-imp-dup');
                    if (duplicates) { state.duplicatePolicy = duplicates; draw(); }
                });
                footer.addEventListener('click', (e) => {
                    if (e.target?.closest?.('[data-imp-review]')) {
                        state.confirmReplace = false;
                        draw();
                        return;
                    }
                    const button = e.target?.closest?.('[data-imp-commit]');
                    if (!button || button.disabled) return;
                    const latest = activeDraftForContext(window.data?.db, context);
                    if (latest !== draft || latest.id !== drawnId || latest.revision !== drawnRevision) {
                        draft = latest;
                        state.confirmReplace = false;
                        draw();
                        window.toast?.show?.('本次清单已变更，请重新核对导入预览', 'info');
                        return;
                    }
                    const preview = takePreview();
                    if (!preview.pendingItems.length) return;
                    if (state.mode === 'replace' && draft.items.length > 0 && !state.confirmReplace) {
                        state.confirmReplace = true;
                        draw();
                        footer.querySelector('[data-imp-commit]')?.focus();
                        return;
                    }
                    button.disabled = true;
                    const res = catApi.commitImport(draft, preview, { confirmReplace: true });
                    shellState.lastUndo = { draftId: draft.id, items: res.previousItemsBackup };
                    const idx = window.data.db.workoutDrafts.findIndex((x) => x && x.id === draft.id);
                    if (idx >= 0) window.data.db.workoutDrafts[idx] = res.draft;
                    commitDraft(window.data.db, res.draft);
                    const openedFrom = location.hash;
                    requestShellClose(true);
                    renderWorkbench();
                    if (typeof onCommitted === 'function') {
                        if (window.navStack?._suppress) setTimeout(() => {
                            if (location.hash === openedFrom) onCommitted(res);
                        }, 135);
                        else onCommitted(res);
                    }
                });
            }
        });
    }

    const readFreeWorkbench = () => window.data?.db?.workoutDrafts?.find(draft => draft?.id === 'draft-free' && !draft.deleted);
    function freeWorkbenchControls() {
        const draft = readFreeWorkbench();
        return {
            canBatch: Boolean(draft?.items?.some(item => shellState.batchSelectedIds.has(item.itemId))),
            canUndo: Boolean(draft && shellState.lastUndo?.draftId === draft.id)
        };
    }
    function undoFreeWorkbench() {
        const draft = readFreeWorkbench();
        if (!draft || shellState.lastUndo?.draftId !== draft.id) return false;
        draft.items = shellState.lastUndo.items;
        shellState.lastUndo = null;
        commitDraft(window.data.db, draft);
        renderWorkbench();
        return true;
    }

    async function openBatchEditModal(context = shellState.activeContext) {
        const available = () => !shellState.open && context.kind === 'free' &&
            document.querySelector('#workout.active[data-v7-workout-source="free"] .tw-live[hidden]') &&
            window.navStack?.top?.()?.type !== 'modal';
        if (!available()) return;
        const [module] = await Promise.all([
            import('./src/features/workout/tide-batch.js'), window.loadAppCss('65-tide-training-sheet')
        ]).catch(error => {
            if (available()) window.toast?.show?.('批量编辑暂时无法打开，请重试。', 'info');
            window.errorBus?.report?.('workout.batch', error);
            return [];
        });
        if (!module || !available()) return;
        const doseApi = getDoseApi();
        const draft = readFreeWorkbench();
        const ids = draft?.items?.filter(item => shellState.batchSelectedIds.has(item.itemId)).map(item => item.itemId) || [];
        if (!ids.length) return;
        const revision = draft.revision;
        openShellWithView({
            title: `批量调整参数（已选 ${ids.length} 项）`,
            surface: module.createTrainingSheet(document, 'tw-info-sheet tw-stop-sheet tw-batch-sheet', requestShellClose),
            render(content, footer) {
                module.drawWorkoutBatch(content, footer, {
                    preview: (mask, values) => doseApi.previewBatchDosePatch(draft.items, ids, mask, values),
                    cancel: () => requestShellClose(true),
                    apply(preview) {
                        if (readFreeWorkbench() !== draft || draft.revision !== revision) return false;
                        const applied = doseApi.applyBatchDosePatch(draft.items, preview);
                        shellState.lastUndo = { draftId: draft.id, items: clone(draft.items) };
                        draft.items = applied.items;
                        touchDraft(draft);
                        shellState.batchSelectedIds.clear();
                        commitDraft(window.data.db, draft);
                        requestShellClose(true);
                        renderWorkbench();
                        return true;
                    }
                });
            }
        });
    }

    // Present the same kind as the Workout mode filter, not the dose snapshot
    // (which intentionally stores only legacy dosage fields).
    function workbenchKind(item, db) {
        const ref = item.sourceRef || {};
        const ids = [item.itemId, ref.sourceItemId].filter(Boolean);
        const matches = (db.actions || []).filter(action => action && !action.deleted && !action.deletedAt &&
            !action.libOnly && !action.plan && ids.includes(action.id) && action.name === item.name);
        const source = matches.length === 1 ? matches[0] : item;
        const kind = window.workoutEngine?.actionKind?.(source) || window.actionKind?.(source);
        return ['strength', 'recovery', 'stretch', 'cardio'].includes(kind) ? kind : 'strength';
    }

    const workbenchKinds = {
        strength: ['力量', 'm6 18 12-12M3 14l7 7M14 3l7 7M2 17l5 5M17 2l5 5M5 12l7 7M12 5l7 7'],
        recovery: ['康复', 'M7 15a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 7 15ZM4 19h17M8 17h5l5-12M13 17l7-4'],
        stretch: ['拉伸', 'M13 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 13 4ZM11 8l-1 6-5 6m5-6 6 1 2 5M5 12l6-4 4 3 4-4'],
        cardio: ['有氧', 'M17 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 17 4ZM5 11l2-3 5-1 4 4h4m-8-4-2 6 5 2 1.5 6M3 18h4l2-3']
    };
    function renderWorkbench() {
        const listEl = document.getElementById('currentActionList');
        if (!listEl || !window.data?.db) return;
        const draft = activeDraftForContext(window.data.db, shellState.activeContext);
        const items = Array.isArray(draft?.items) ? draft.items : [];
        const doseApi = getDoseApi();
        const validation = doseApi?.validateDraft ? doseApi.validateDraft(draft, {}) : { pendingCount: 0 };
        const signature = JSON.stringify({
            ctx: shellState.activeContext,
            rev: draft?.revision || 0,
            undo: shellState.lastUndo?.draftId === draft?.id ? shellState.lastUndo.items.length : -1,
            sel: Array.from(shellState.batchSelectedIds),
            pending: validation.pendingCount,
            items: items.map((it) => [it.itemId, it.name, it.note, it.dose, Boolean(it.localRiskAcknowledgement), workbenchKind(it, window.data.db)])
        });
        if (listEl.dataset.tuSignature === signature && listEl.querySelector('[data-testid="training-workbench"]')) {
            return;
        }
        listEl.dataset.tuSignature = signature;

        const doc = listEl.ownerDocument;
        const make = (tag, cls, text = '') => {
            const node = doc.createElement(tag);
            if (cls) node.className = cls;
            if (text) node.textContent = text;
            return node;
        };
        const glyph = (name, cls = '') => {
            const node = make('span', 'material-symbols-rounded ' + cls, name);
            node.setAttribute('aria-hidden', 'true');
            return node;
        };
        const control = (label, symbol, attr, value = '', disabled = false, cls = '') => {
            const btn = make('button', 'tw-draft-control ' + cls);
            btn.type = 'button';
            btn.setAttribute('aria-label', label);
            btn.setAttribute(attr, value);
            btn.disabled = disabled;
            btn.append(glyph(symbol));
            return btn;
        };
        const active = doc.activeElement;
        const focusAttr = listEl.contains(active)
            ? ['data-wb-select', 'data-wb-move', 'data-wb-edit', 'data-wb-replace', 'data-wb-remove']
                .find(attr => active.hasAttribute(attr)) : null;

        const workbench = make('div', 'tw-draft-list');
        workbench.dataset.testid = 'training-workbench';
        if (validation.pendingCount > 0) {
            const guard = make('p', 'tw-draft-guard', '有 ' + validation.pendingCount + ' 项待补参数或确认限制');
            guard.prepend(glyph('warning'));
            workbench.append(guard);
        }
        if (!items.length) workbench.append(make('p', 'tw-draft-empty', '当前范围没有动作。点击「添加」或切换训练模式。'));
        const set = make('div', 'tw-draft-rows');
        for (const [idx, item] of items.entries()) {
            const eff = doseApi?.resolveEffectiveDose?.(item) || { complete: true };
            const risk = doseApi?.evaluateItemRiskAcknowledgement?.(item) || { acknowledged: true };
            const warning = !eff.complete ? '待补参数' : risk.blockedByHardRule ? '受处方限制' : !risk.acknowledged ? '需核对风险' : '';
            const row = make('article', 'tw-draft-entry');
            row.dataset.testid = 'training-item-' + item.itemId;
            row.dataset.itemId = item.itemId;
            const edit = make('button', 'tw-draft-row');
            edit.type = 'button';
            edit.dataset.wbEdit = item.itemId;
            edit.setAttribute('aria-label', '编辑 ' + item.name);
            const detail = make('span', 'tw-draft-detail');
            const heading = make('span', 'tw-draft-label');
            heading.append(make('strong', '', item.name));
            const kind = workbenchKind(item, window.data.db);
            const identity = workbenchKinds[kind];
            row.dataset.twKind = kind;
            heading.append(make('span', 'tw-draft-kind', identity[0]));
            if (warning) heading.append(make('span', 'tw-draft-badge', warning));
            detail.append(heading, make('small', '', formatDoseSummary(item)));
            const rest = formatRestSummary(item.dose).split(' · ').filter(s => !/(?:^|\s)0s$/.test(s) && s !== '未设置额外休息');
            if (rest.length) detail.append(make('small', '', rest.join(' · ')));
            if (item.note) detail.append(make('small', '', item.note));
            const tail = make('span', 'tw-draft-trailing');
            tail.append(glyph(warning ? 'warning' : 'chevron_right'));
            const emblem = make('span', 'tw-draft-emblem');
            emblem.setAttribute('aria-hidden', 'true');
            const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('focusable', 'false');
            const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', identity[1]);
            path.setAttribute('fill', 'none');
            path.setAttribute('stroke', 'currentColor');
            path.setAttribute('stroke-width', '1.75');
            path.setAttribute('stroke-linecap', 'round');
            path.setAttribute('stroke-linejoin', 'round');
            svg.append(path);
            emblem.append(svg);
            edit.append(emblem, detail, tail);
            row.append(edit);

            const tools = make('div', 'tw-draft-tools');
            const select = make('input', 'tw-draft-select');
            select.type = 'checkbox';
            select.checked = shellState.batchSelectedIds.has(item.itemId);
            select.dataset.wbSelect = item.itemId;
            select.setAttribute('aria-label', '选中 ' + item.name);
            const remove = control('从本次移除 ' + item.name, 'delete', 'data-wb-remove', item.itemId, false, 'tw-draft-remove');
            remove.dataset.testid = 'training-item-remove-' + item.itemId;
            tools.append(select,
                control('上移', 'expand_less', 'data-wb-move', item.itemId + ':-1', idx === 0),
                control('下移', 'expand_more', 'data-wb-move', item.itemId + ':1', idx === items.length - 1),
                control('替换 ' + item.name, 'swap_horiz', 'data-wb-replace', item.itemId),
                remove
            );
            row.append(tools);
            set.append(row);
        }
        if (items.length) workbench.append(set);
        listEl.replaceChildren(workbench);
        if (focusAttr) {
            const value = active.getAttribute(focusAttr);
            Array.from(listEl.querySelectorAll('[' + focusAttr + ']')).find(
                node => node.getAttribute(focusAttr) === value
            )?.focus({ preventScroll: true });
        }
        bindWorkbenchEvents(listEl);
    }

    function bindWorkbenchEvents(listEl) {
        if (listEl.dataset.tuWbBound === '1') return;
        listEl.dataset.tuWbBound = '1';
        listEl.addEventListener('click', (e) => {
            const db = window.data?.db;
            if (!db) return;
            const draft = activeDraftForContext(db, shellState.activeContext);
            const sel = e.target?.closest?.('[data-wb-select]');
            if (sel) {
                const id = sel.getAttribute('data-wb-select');
                if (sel.checked) shellState.batchSelectedIds.add(id);
                else shellState.batchSelectedIds.delete(id);
                renderWorkbench();
                return;
            }
            const editBtn = e.target?.closest?.('[data-wb-edit]');
            if (editBtn) {
                const id = editBtn.getAttribute('data-wb-edit');
                const item = draft.items.find((it) => it.itemId === id);
                if (!item) return;
                openDoseEditor({
                    item,
                    context: shellState.activeContext,
                    onSave: (updated) => {
                        const i = draft.items.findIndex((it) => it.itemId === id);
                        if (i >= 0) draft.items[i] = updated;
                        touchDraft(draft);
                        syncFreeDraftProjection(db, draft);
                        persistDataNow();
                    }
                });
                return;
            }
            const repBtn = e.target?.closest?.('[data-wb-replace]');
            if (repBtn) {
                const id = repBtn.getAttribute('data-wb-replace');
                openActionPicker({
                    context: shellState.activeContext,
                    replaceItemId: id,
                    onConfirmItems: (chosen) => {
                        if (!chosen.length) return;
                        const prev = getCatalogApi().previewImport(draft, [chosen[0]], { mode: 'append', duplicatePolicy: 'add-duplicate' });
                        const replacement = prev.pendingItems[0];
                        if (!replacement) return;
                        shellState.lastUndo = { draftId: draft.id, items: clone(draft.items) };
                        const i = draft.items.findIndex((it) => it.itemId === id);
                        if (i >= 0) draft.items[i] = replacement;
                        touchDraft(draft);
                        syncFreeDraftProjection(db, draft);
                        window.data.save();
                    }
                });
                return;
            }
            const mvBtn = e.target?.closest?.('[data-wb-move]');
            if (mvBtn) {
                const [id, dStr] = mvBtn.getAttribute('data-wb-move').split(':');
                const i = draft.items.findIndex((it) => it.itemId === id);
                const d = Number(dStr);
                if (i >= 0 && i + d >= 0 && i + d < draft.items.length) {
                    shellState.lastUndo = { draftId: draft.id, items: clone(draft.items) };
                    [draft.items[i], draft.items[i + d]] = [draft.items[i + d], draft.items[i]];
                    touchDraft(draft);
                    commitDraft(db, draft);
                    renderWorkbench();
                }
                return;
            }
            const rmBtn = e.target?.closest?.('[data-wb-remove]');
            if (rmBtn) {
                const id = rmBtn.getAttribute('data-wb-remove');
                shellState.lastUndo = { draftId: draft.id, items: clone(draft.items) };
                draft.items = draft.items.filter((it) => it.itemId !== id);
                shellState.batchSelectedIds.delete(id);
                touchDraft(draft);
                commitDraft(db, draft);
                renderWorkbench();
            }
        });
    }

    function workoutNavEl() {
        return document.querySelector('.nav-item[data-v7-page="workout"], .nav-item[onclick*="workout"]');
    }

    function activateFreeWorkoutTab() {
        const setSource = () => {
            const wEl = document.getElementById('workout');
            if (wEl) wEl.dataset.v7WorkoutSource = 'free';
            try { window.dispatchEvent(new CustomEvent('training:draft-changed')); } catch {}
        };
        setSource();
        if (document.getElementById('workout')?.classList.contains('active')) return;
        Promise.resolve(window.ui?.tab?.('workout', workoutNavEl())).then(setSource);
    }

    function importRehabWeek(weekStart = '', weekId = '') {
        const cat = getCatalogApi().buildExerciseCatalog(window.data?.db || {});
        const prescriptions = (cat?.choices || []).filter((c) => c.kind === 'prescription');
        const targetWeek = weekStart || prescriptions[0]?.sourceRevision || '';
        const choices = prescriptions.filter((c) => (!targetWeek || c.sourceRevision === targetWeek) && (!weekId || c.sourceId === weekId));
        if (!choices.length) {
            window.toast?.show?.('当前康复处方没有可导入动作', 'info');
            return false;
        }
        openImportPreview({
            title: targetWeek ? `导入周处方 (${targetWeek})` : '导入康复周处方',
            choices,
            context: { kind: 'free' },
            onCommitted: activateFreeWorkoutTab
        });
        return true;
    }

    function importPrescriptionAction(actionId) {
        const cat = getCatalogApi().buildExerciseCatalog(window.data?.db || {});
        const choices = (cat?.choices || []).filter((c) => c.kind === 'prescription' && (c.sourceActionId === actionId || c.prescriptionActionId === actionId || c.sourceItemId === actionId));
        if (!choices.length) {
            window.toast?.show?.('未找到对应处方动作', 'info');
            return false;
        }
        openImportPreview({
            title: '导入处方动作',
            choices,
            context: { kind: 'free' },
            onCommitted: activateFreeWorkoutTab
        });
        return true;
    }

    function importRoutineById(routineId) {
        const cat = getCatalogApi().buildExerciseCatalog(window.data?.db || {});
        const choices = (cat?.choices || []).filter((c) => c.kind === 'routine' && (c.sourceId === routineId || c.routineId === routineId));
        if (!choices.length) {
            window.toast?.show?.('该方案暂无可导入动作', 'info');
            return false;
        }
        openImportPreview({
            title: `导入方案 · ${choices[0].routineName || '个人方案'}`,
            choices,
            context: { kind: 'free' },
            onCommitted: activateFreeWorkoutTab
        });
        return true;
    }

    async function startTodayPlanContinuous(planId = '') {
        const plans = window.data?.getTodayDailyPlans?.() || [];
        const plan = planId ? plans.find((p) => p.id === planId) : window.data?.getTodayDailyPlan?.();
        if (!plan) return false;
        const first = (plan.items || []).find((i) => i && !i.deleted && ['todo', 'in-progress'].includes(i.status));
        if (!first) {
            window.toast?.show?.('今日计划已全部完成', 'info');
            return false;
        }
        return window.data.runPlanTask(plan.id, first.id, { continuous: true });
    }

    window.trainingUi = {
        formatDoseSummary,
        openActionPicker,
        openDoseEditor,
        openLibraryExerciseEditor,
        openImportPreview,
        openBatchEditModal,
        freeWorkbenchControls,
        undoFreeWorkbench,
        importRehabWeek,
        importPrescriptionAction,
        importRoutineById,
        startTodayPlanContinuous,
        appendFreeItem,
        renderWorkbench,
        activeDraftForContext,
        syncFreeDraftProjection,
        closeShell: () => requestShellClose(true),
        setContext(ctx) {
            shellState.activeContext = ctx || { kind: 'free' };
            renderWorkbench();
        },
        getState() {
            return shellState;
        }
    };
})();
