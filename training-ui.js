// @ts-nocheck
(function () {
    const ROOT_ID = 'trainingTaskShellRoot';
    const BG_IDS = ['today', 'workout', 'records', 'ai-coach', 'profile'];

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
    function commitDraft(db, draft) {
        syncFreeDraftProjection(db, draft);
        persistDataNow();
    }
    function renderFooter(footer, confirmAttr, confirmText, disabled = false) {
        footer.innerHTML = `<div class="tu-footer-row"><button type="button" class="md-btn tu-touch-btn" data-tu-action="back">取消</button><button type="button" class="md-btn md-btn-filled tu-touch-btn" ${confirmAttr}${disabled ? ' disabled' : ''}>${confirmText}</button></div>`;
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

    function syncFreeDraftProjection(db, draft) {
        if (!db || !draft || draft.context?.kind !== 'free') return;
        const doseApi = getDoseApi();
        const libraryOnly = (db.actions || []).filter((a) => a && a.libOnly === true);
        const now = Date.now();
        const projected = (draft.items || []).map((item) => {
            const eff = doseApi.resolveEffectiveDose(item);
            const scalar = doseApi.projectDoseV2ToLegacyFields(eff.dose, {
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
                doseV2: eff.dose,
                libOnly: false,
                deleted: false,
                updatedAt: now
            });
            return scalar;
        });
        db.actions = libraryOnly.concat(projected);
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
        if (document.body) {
            document.body.classList.toggle('tu-shell-open', Boolean(inert));
        }
        for (const id of BG_IDS) {
            const el = document.getElementById(id);
            if (!el) continue;
            if (inert) {
                el.setAttribute('inert', '');
                el.setAttribute('aria-hidden', 'true');
            } else {
                el.removeAttribute('inert');
                el.removeAttribute('aria-hidden');
            }
        }
        document.querySelectorAll('nav.md-nav-rail, .v7-bottom-nav, .v7-fab-quick-record, .quick-record-fab').forEach((nav) => {
            if (inert) {
                nav.setAttribute('inert', '');
                nav.setAttribute('aria-hidden', 'true');
            } else {
                nav.removeAttribute('inert');
                nav.removeAttribute('aria-hidden');
            }
        });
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
            // Confirm only on interactive back/close when unsaved changes exist
            const ok = typeof window.confirm === 'function' ? window.confirm('有尚未保存的修改，确定放弃并返回？') : true;
            if (!ok) return false;
        }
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
        window.focusTrap?.release?.({ restore: false });
        try {
            if (typeof window.scrollTo === 'function') window.scrollTo(0, shellState.scrollY || 0);
            shellState.openerEl?.focus?.();
        } catch {}
        shellState.openerEl = null;
        return true;
    }

    function requestShellClose(force = false) {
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
            return window.navStack.requestClose('modal', 'training-task-shell');
        }
        return closeShellInternal(force);
    }

    function openShellWithView(viewObj) {
        if (!shellState.open) {
            shellState.openerEl = document.activeElement;
            shellState.scrollY = window.scrollY || 0;
            shellState.open = true;
            shellState.stack = [viewObj];
            setBackgroundInert(true);
            window.navStack?.open?.('modal', 'training-task-shell', () => closeShellInternal(false));
        } else {
            shellState.stack.push(viewObj);
        }
        shellState.dirty = false;
        renderTopView();
    }

    function renderTopView() {
        const view = shellState.stack[shellState.stack.length - 1];
        if (!view) return;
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

    // ==================== V02: Unified Action Picker ====================
    function openActionPicker({
        context = shellState.activeContext,
        onConfirmItems = null,
        replaceItemId = ''
    } = {}) {
        const catApi = getCatalogApi();
        const state = {
            sourceFilter: 'all',
            query: '',
            selectedIds: new Set(),
            operationId: getDoseApi().createStableId('op'),
            submitting: false,
            savedLibraryNotice: ''
        };

        const renderPickerResults = (container) => {
            const catalog = catApi.buildExerciseCatalog(window.data?.db || {});
            const list = catApi.searchExerciseCatalog(catalog, {
                sourceFilter: state.sourceFilter,
                query: state.query
            });
            const listBox = container.querySelector('.tu-picker-results');
            if (!listBox) return;

            if (!list.length) {
                listBox.innerHTML = `<div class="tu-empty-box"><span class="material-symbols-rounded" aria-hidden="true">search_off</span><p>未找到匹配的动作</p><button type="button" class="md-btn md-btn-filled tu-touch-btn" data-picker-create><span class="material-symbols-rounded" aria-hidden="true">add</span><span class="tu-btn-label">新建动作「${esc(state.query.trim() || '自定义动作')}」</span></button></div>`;
            } else {
                listBox.innerHTML = list.map((c) => {
                    const checked = state.selectedIds.has(c.choiceId);
                    const meta = [c.sourceLabel, c.routineName, c.sourceRevision && c.kind === 'prescription' ? c.sourceRevision : '', c.missingDose ? '待补剂量' : '', c.archivedSource ? '原定义已归档' : ''].filter(Boolean).join(' · ');
                    return `<div class="tu-choice-row ${checked ? 'is-selected' : ''}" data-choice-id="${esc(c.choiceId)}"><button type="button" class="tu-choice-toggle tu-touch-btn" data-picker-toggle="${esc(c.choiceId)}" aria-pressed="${checked}" aria-label="选择 ${esc(c.name)}"><span class="material-symbols-rounded">${checked ? 'check_circle' : 'radio_button_unchecked'}</span></button><div class="tu-choice-main" data-picker-toggle="${esc(c.choiceId)}"><strong>${esc(c.name)}</strong><small>${esc(meta)}</small>${c.dosage ? `<span class="tu-choice-sub">${esc(c.dosage)}</span>` : ''}</div><button type="button" class="tu-icon-btn" data-picker-detail="${esc(c.choiceId)}" aria-label="查看详情 ${esc(c.name)}"><span class="material-symbols-rounded">info</span></button></div>`;
                }).join('');
            }
            const confirmBtn = document.querySelector('[data-testid="training-picker-confirm"]');
            if (confirmBtn) {
                const count = state.selectedIds.size;
                confirmBtn.disabled = count === 0 || state.submitting;
                confirmBtn.textContent = replaceItemId
                    ? (count ? '确认替换' : '请选择动作')
                    : (count ? `添加 ${count} 个动作` : '请选择动作');
            }
            const noticeEl = container.querySelector('.tu-picker-notice');
            if (noticeEl) {
                noticeEl.textContent = state.savedLibraryNotice;
                noticeEl.hidden = !state.savedLibraryNotice;
            }
        };

        const view = {
            title: replaceItemId ? '替换动作' : '选择动作',
            scopeLabel: context.kind === 'daily-plan' ? '加入当前今日计划' : '加入本次训练（不改变原处方或动作库）',
            render(content, footer) {
                content.innerHTML = `<section class="tu-picker" data-testid="training-action-picker"><div class="tu-picker-notice tu-banner-info" hidden></div><div class="tu-picker-search-bar"><div class="tu-search-field"><span class="material-symbols-rounded">search</span><input type="search" data-testid="training-picker-search" placeholder="搜索名称、别名、部位、器械、方案" value="${esc(state.query)}" aria-label="搜索动作"><button type="button" class="tu-icon-btn" data-picker-clear-search aria-label="清空搜索"${state.query ? '' : ' hidden'}><span class="material-symbols-rounded">close</span></button></div><button type="button" class="md-btn md-btn-tonal tu-touch-btn" data-picker-create><span class="material-symbols-rounded">add</span> 新建</button></div><div class="tu-filter-chips" role="tablist" aria-label="来源筛选">${SOURCE_FILTERS.map(([k, label]) => `<button type="button" role="tab" class="tu-chip ${state.sourceFilter === k ? 'is-active' : ''}" data-picker-filter="${k}" aria-selected="${state.sourceFilter === k}">${label}</button>`).join('')}</div><div class="tu-picker-results" role="list"></div></section>`;

                renderFooter(footer, 'data-testid="training-picker-confirm"', '请选择动作', true);

                const searchInput = content.querySelector('[data-testid="training-picker-search"]');
                const clearBtn = content.querySelector('[data-picker-clear-search]');

                searchInput.addEventListener('input', () => {
                    state.query = searchInput.value;
                    clearBtn.hidden = !state.query;
                    renderPickerResults(content);
                });

                clearBtn.addEventListener('click', () => {
                    state.query = '';
                    searchInput.value = '';
                    clearBtn.hidden = true;
                    renderPickerResults(content);
                    searchInput.focus();
                });

                content.addEventListener('click', (e) => {
                    const filterBtn = e.target?.closest?.('[data-picker-filter]');
                    if (filterBtn) {
                        state.sourceFilter = filterBtn.getAttribute('data-picker-filter') || 'all';
                        content.querySelectorAll('[data-picker-filter]').forEach((b) => {
                            const active = b.getAttribute('data-picker-filter') === state.sourceFilter;
                            b.classList.toggle('is-active', active);
                            b.setAttribute('aria-selected', String(active));
                        });
                        renderPickerResults(content);
                        return;
                    }
                    const detailBtn = e.target?.closest?.('[data-picker-detail]');
                    if (detailBtn) {
                        const cid = detailBtn.getAttribute('data-picker-detail');
                        const cat = catApi.buildExerciseCatalog(window.data?.db || {});
                        const choice = cat.choices.find((c) => c.choiceId === cid);
                        if (choice) openChoiceDetailStep(choice, state, () => renderTopView());
                        return;
                    }
                    const createBtn = e.target?.closest?.('[data-picker-create]');
                    if (createBtn) {
                        openLibraryExerciseEditor({
                            initialName: state.query.trim(),
                            onSaved: (created) => {
                                const cat = catApi.buildExerciseCatalog(window.data?.db || {});
                                const match = cat.choices.find((c) => c.sourceKind === 'personal' && c.exerciseId === created.id);
                                if (match) state.selectedIds.add(match.choiceId);
                                state.savedLibraryNotice = `「${created.name}」已保存到动作库并选中；若取消返回，库内动作仍会保留。`;
                            }
                        });
                        return;
                    }
                    const toggleEl = e.target?.closest?.('[data-picker-toggle]');
                    if (toggleEl) {
                        const cid = toggleEl.getAttribute('data-picker-toggle');
                        if (replaceItemId) {
                            state.selectedIds.clear();
                            state.selectedIds.add(cid);
                        } else if (state.selectedIds.has(cid)) {
                            state.selectedIds.delete(cid);
                        } else {
                            state.selectedIds.add(cid);
                        }
                        renderPickerResults(content);
                    }
                });

                footer.querySelector('[data-testid="training-picker-confirm"]').addEventListener('click', () => {
                    if (state.submitting || state.selectedIds.size === 0) return;
                    state.submitting = true;
                    const cat = catApi.buildExerciseCatalog(window.data?.db || {});
                    const chosen = Array.from(state.selectedIds)
                        .map((id) => cat.choices.find((c) => c.choiceId === id))
                        .filter(Boolean);
                    if (typeof onConfirmItems === 'function') {
                        onConfirmItems(chosen, state.operationId);
                    } else {
                        const draft = activeDraftForContext(window.data.db, context);
                        const preview = catApi.previewImport(draft, chosen, { operationId: state.operationId, mode: 'append', duplicatePolicy: 'add-duplicate' });
                        const res = catApi.commitImport(draft, preview);
                        const idx = window.data.db.workoutDrafts.findIndex((d) => d && d.id === draft.id);
                        if (idx >= 0) window.data.db.workoutDrafts[idx] = res.draft;
                        commitDraft(window.data.db, res.draft);
                        window.toast?.show?.(`已加入 ${res.appliedCount} 个动作`, 'success');
                    }
                    closeShellInternal(true);
                    renderWorkbench();
                });

                renderPickerResults(content);
            }
        };

        openShellWithView(view);
    }

    function openChoiceDetailStep(choice) {
        openShellWithView({
            title: choice.name || '动作详情',
            scopeLabel: `${choice.sourceLabel || '来源'} · 只读预览`,
            render(content, footer) {
                content.innerHTML = `
                    <div class="tu-detail-card">
                        <p><strong>来源：</strong>${esc(choice.sourceLabel || '-')}</p>
                        ${choice.sourceRevision ? `<p><strong>版本：</strong>${esc(choice.sourceRevision)}</p>` : ''}
                        ${choice.dosage ? `<p><strong>原文剂量：</strong>${esc(choice.dosage)}</p>` : ''}
                        ${choice.rawDescription ? `<p><strong>说明/限制：</strong>${esc(choice.rawDescription)}</p>` : ''}
                        ${choice.note ? `<p><strong>备注：</strong>${esc(choice.note)}</p>` : ''}
                        <p><strong>当前参数：</strong>${esc(formatDoseSummary({ dose: choice.dose }))}</p>
                        <p><strong>休息设置：</strong>${esc(formatRestSummary(choice.dose))}</p>
                    </div>`;
                footer.innerHTML = `<div class="tu-footer-row"><button type="button" class="md-btn md-btn-filled tu-touch-btn" data-tu-action="back">返回选择</button></div>`;
            }
        });
    }

    // ==================== V03: Unified Dose & Exercise Editor ====================
    function openDoseEditor({
        item,
        context = shellState.activeContext,
        scopeMode = 'session', // 'session' | 'library' | 'remaining'
        lockedBeforeSetIndex = 0,
        onSave = null,
        isNewLibrary = false
    }) {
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
            state.lastScrollTop = content.scrollTop || state.lastScrollTop;
            const d = state.working.dose;
            const s0 = d.sets[0] || doseApi.createSetSpec();
            const c0 = s0.common || {};
            const mode = d.mode || 'manual-reps';
            const riskInfo = doseApi.evaluateItemRiskAcknowledgement(state.working, {});
            const numVal = (v) => (v === null || v === undefined ? '' : String(v));

            const renderModeFields = (prefix, sd, setIndex = null, isLocked = false) => {
                const err = (field) => state.fieldErrors[setIndex == null ? field : `sets.${setIndex}.${field}`] || '';
                const disAttr = isLocked ? 'disabled' : '';
                const fieldHtml = (key, label, val, min = '0', step = '1', extraHint = '') => `
                    <div class="tu-field ${err(key) ? 'has-error' : ''}">
                        <label>${label}</label>
                        <input type="number" inputmode="decimal" min="${min}" step="${step}" data-dose-field="${key}" ${setIndex != null ? `data-set-idx="${setIndex}"` : ''} value="${esc(val)}" placeholder="待填写" ${disAttr}>
                        ${err(key) ? `<span class="tu-field-error" role="alert">${esc(err(key))}</span>` : (extraHint ? `<small class="tu-field-hint">${esc(extraHint)}</small>` : '')}
                    </div>`;

                if (mode === 'timed-set') {
                    return fieldHtml('setDurationSec', '每组持续时长（秒）', numVal(sd.setDurationSec), '1', '1', d.sideMode === 'both-sequential' ? '每侧各计此秒数' : '');
                }
                if (mode === 'repeated-hold') {
                    return fieldHtml('reps', '每组保持次数', numVal(sd.reps), '1', '1')
                        + fieldHtml('holdSec', '每次保持时长（秒）', numVal(sd.holdSec), '1', '1');
                }
                if (mode === 'paced-reps') {
                    return fieldHtml('reps', d.sideMode === 'both-sequential' ? '每侧次数' : '每组次数', numVal(sd.reps), '1', '1')
                        + fieldHtml('repDurationSec', '单次总时长（秒）', numVal(sd.repDurationSec), '1', '1')
                        + (Number(sd.holdSec || 0) > 0 ? `
                            <div class="tu-field tu-field-full">
                                <label class="tu-checkbox-row">
                                    <input type="checkbox" data-dose-field="repDurationIncludesHold" ${setIndex != null ? `data-set-idx="${setIndex}"` : ''} ${sd.repDurationIncludesHold === true ? 'checked' : ''} ${disAttr}>
                                    <span>单次总时长已包含保持时间（不重复相加）</span>
                                </label>
                            </div>` : '');
                }
                return fieldHtml('reps', d.sideMode === 'both-sequential' ? '每侧次数' : '每组次数', numVal(sd.reps), '1', '1', '手动计次：完成后点击确认');
            };

            const nf = (lbl, field, val, opts = {}) => {
                const si = opts.setIdx != null ? `data-set-idx="${opts.setIdx}"` : '';
                const ph = opts.ph ? `placeholder="${opts.ph}"` : '';
                const dis = opts.dis ? 'disabled' : '';
                const attr = opts.attr || `data-dose-field="${field}"`;
                return `<div class="tu-field"><label>${lbl}</label><input type="number" inputmode="${opts.im || 'numeric'}" min="${opts.min ?? 0}" ${opts.step ? `step="${opts.step}"` : ''} ${attr} ${si} value="${esc(numVal(val))}" ${ph} ${dis}></div>`;
            };

            const renderRestSection = (sd, setObj, setIndex = null) => {
                const ir = sd.intervalRest || null;
                return `<div class="tu-field-grid">
                    ${mode !== 'timed-set' ? nf('次间休息（秒）', 'restBetweenRepsSec', sd.restBetweenRepsSec, { setIdx: setIndex, ph: '0 表示不休息' })
                        + nf('每 N 次间隔（N）', 'intervalEvery', ir?.everyReps, { min: 1, setIdx: setIndex, ph: '留空表示不启用' })
                        + nf('第 N 次休息（秒）', 'intervalSeconds', ir?.seconds, { setIdx: setIndex, ph: '替代普通次休' }) : ''}
                    ${d.sideMode === 'both-sequential' ? nf('换边休息（秒）', 'restBetweenSidesSec', setObj.restBetweenSidesSec, { setIdx: setIndex, ph: '0' }) : ''}
                    ${nf('组间休息（秒）', 'restAfterSetSec', setObj.restAfterSetSec, { setIdx: setIndex, ph: '0' })}
                    ${setIndex == null ? nf('动作间休息（秒）', 'restAfterItemSec', d.restAfterItemSec, { ph: '0' }) : ''}
                </div>`;
            };

            const rxText = state.working.sourceSnapshot?.dosage || state.working.sourceSnapshot?.rawDescription || '';

            content.innerHTML = `<div class="tu-editor" data-testid="training-dose-editor">${state.errorMsg ? `<div class="tu-error-banner" role="alert">${esc(state.errorMsg)}</div>` : ''}<section class="tu-editor-section"><div class="tu-field"><label>动作名称</label><input type="text" data-item-field="name" value="${esc(state.working.name || '')}"></div><div class="tu-field-grid"><div class="tu-field"><label>执行模式</label><select data-dose-field="mode">${Object.entries(MODE_LABELS).map(([val, lbl]) => `<option value="${val}" ${mode === val ? 'selected' : ''}>${lbl}</option>`).join('')}</select></div><div class="tu-field"><label>侧别设置</label><select data-dose-field="sideMode">${Object.entries(SIDE_LABELS).map(([val, lbl]) => `<option value="${val}" ${d.sideMode === val ? 'selected' : ''}>${lbl}</option>`).join('')}</select></div></div>${d.sideMode === 'both-sequential' ? `<div class="tu-field"><label>先执行侧别</label><select data-dose-field="firstSide"><option value="left" ${d.firstSide !== 'right' ? 'selected' : ''}>先左后右</option><option value="right" ${d.firstSide === 'right' ? 'selected' : ''}>先右后左</option></select></div>` : ''}${rxText ? `<details class="tu-rx-readonly"><summary>查看处方原文（只读）</summary><p>${esc(rxText)}</p></details>` : ''}</section>${riskInfo.requiresRiskConfirm ? `<section class="tu-editor-section tu-risk-box"><strong>风险与条件限制确认（独立于剂量）</strong><p>${esc(state.working.sourceSnapshot?.coachNote || state.working.sourceSnapshot?.rawDescription || '此动作包含康复条件限制或谨慎提示')}</p><label class="tu-checkbox-row"><input type="checkbox" data-risk-confirm ${riskInfo.acknowledged ? 'checked' : ''} ${riskInfo.blockedByHardRule ? 'disabled' : ''}><span>${riskInfo.blockedByHardRule ? '已命中硬禁止规则，不可确认执行' : '我已阅读并确认当前身体状况符合执行条件'}</span></label></section>` : ''}<section class="tu-editor-section"><div class="tu-section-head"><strong>剂量参数</strong><div class="tu-seg-inline" role="group" aria-label="组参数设置方式"><button type="button" class="tu-chip ${!state.perSetExpanded ? 'is-active' : ''}" data-toggle-perset="uniform" ${scopeMode === 'remaining' && lockedBeforeSetIndex > 0 ? 'disabled' : ''}>各组相同</button><button type="button" class="tu-chip ${state.perSetExpanded ? 'is-active' : ''}" data-toggle-perset="perset">逐组设置 (${d.sets.length}组)</button></div></div>${!state.perSetExpanded ? `<div class="tu-field-grid"><div class="tu-field ${state.fieldErrors.sets ? 'has-error' : ''}"><label>组数</label><input type="number" inputmode="numeric" min="1" step="1" data-dose-field="setCount" value="${d.sets.length}"></div>${renderModeFields('common', c0, null, false)}${nf('组间休息（秒）', 'restAfterSetSec', s0.restAfterSetSec, { ph: '0' })}</div>` : `<div class="tu-perset-list">${d.sets.map((setObj, idx) => { const locked = scopeMode === 'remaining' && idx < lockedBeforeSetIndex; return `<div class="tu-set-card ${locked ? 'is-locked' : ''}" data-testid="training-set-${esc(setObj.setId)}"><div class="tu-set-card-head"><strong>第 ${idx + 1} 组${locked ? '（已完成 · 只读）' : ''}</strong><div class="tu-set-card-actions"><button type="button" class="tu-icon-btn" data-set-move="${idx}:-1" aria-label="上移第${idx + 1}组" ${locked || idx === 0 || (scopeMode === 'remaining' && idx - 1 < lockedBeforeSetIndex) ? 'disabled' : ''}><span class="material-symbols-rounded">expand_less</span></button><button type="button" class="tu-icon-btn" data-set-move="${idx}:1" aria-label="下移第${idx + 1}组" ${locked || idx === d.sets.length - 1 ? 'disabled' : ''}><span class="material-symbols-rounded">expand_more</span></button><button type="button" class="tu-icon-btn" data-set-remove="${idx}" aria-label="删除第${idx + 1}组" ${locked || d.sets.length <= 1 ? 'disabled' : ''}><span class="material-symbols-rounded">delete</span></button></div></div><div class="tu-field-grid">${renderModeFields('common', setObj.common, idx, locked)}${nf('本组后休息（秒）', 'restAfterSetSec', setObj.restAfterSetSec, { setIdx: idx, dis: locked })}${mode !== 'timed-set' ? nf('次间休息（秒）', 'restBetweenRepsSec', setObj.common.restBetweenRepsSec, { setIdx: idx, dis: locked }) : ''}${d.sideMode === 'both-sequential' ? nf('换边休息（秒）', 'restBetweenSidesSec', setObj.restBetweenSidesSec, { setIdx: idx, dis: locked }) + nf('左侧覆盖次数（可选）', '', setObj.leftOverride?.reps, { min: 1, ph: '同通用', dis: locked, attr: `data-side-override="${idx}:left:reps"` }) + nf('右侧覆盖次数（可选）', '', setObj.rightOverride?.reps, { min: 1, ph: '同通用', dis: locked, attr: `data-side-override="${idx}:right:reps"` }) : ''}</div></div>`; }).join('')}<button type="button" class="md-btn md-btn-tonal tu-touch-btn" data-set-add><span class="material-symbols-rounded">add</span> 新增一组</button></div>`}</section><details class="tu-editor-section tu-collapse-section" ${state.restExpanded ? 'open' : ''}><summary class="tu-collapse-summary"><strong>间隔与换边</strong><span>${esc(formatRestSummary(d))}</span></summary><div class="tu-collapse-body">${renderRestSection(c0, s0, null)}</div></details><section class="tu-editor-section"><div class="tu-field-grid">${nf('负荷', 'loadValue', c0.load?.value, { im: 'decimal', step: '0.5', ph: '可选' })}<div class="tu-field"><label>负荷单位</label><select data-dose-field="loadUnit"><option value="kg" ${(!c0.load?.unit || c0.load?.unit === 'kg') ? 'selected' : ''}>kg</option><option value="lb" ${c0.load?.unit === 'lb' ? 'selected' : ''}>lb</option><option value="band" ${c0.load?.unit === 'band' ? 'selected' : ''}>弹力带档位</option><option value="bodyweight" ${c0.load?.unit === 'bodyweight' ? 'selected' : ''}>自重</option></select></div><div class="tu-field ${state.fieldErrors.targetEffort ? 'has-error' : ''}"><label>目标 RPE（1–10）</label><input type="number" inputmode="decimal" min="1" max="10" step="0.5" data-dose-field="targetRpe" value="${esc(numVal(c0.targetEffort?.value))}" placeholder="可选"></div><div class="tu-field"><label>阶段/分类</label><select data-item-field="phase"><option value="warmup" ${state.working.phase === 'warmup' ? 'selected' : ''}>暖身</option><option value="main" ${(state.working.phase || 'main') === 'main' ? 'selected' : ''}>正式</option><option value="cooldown" ${state.working.phase === 'cooldown' ? 'selected' : ''}>放松</option></select></div></div><div class="tu-field"><label>备注（不影响剂量参数）</label><textarea rows="2" data-item-field="note" placeholder="动作要点、疼痛边界等">${esc(state.working.note || '')}</textarea></div></section>${scopeMode === 'session' && state.working.sourceRef?.kind !== 'prescription' && state.working.exerciseId ? `<section class="tu-editor-section"><label class="tu-checkbox-row"><input type="checkbox" data-scope-default ${state.updatePersonalDefaults ? 'checked' : ''}><span>同时更新个人动作库默认参数（不勾则仅本次生效）</span></label></section>` : ''}</div>`;

            content.scrollTop = state.lastScrollTop || 0;
        };

        const view = {
            title: isNewLibrary ? '新建动作' : (state.working.name || '编辑动作参数'),
            scopeLabel,
            render(content, footer) {
                renderEditorBody(content);

                renderFooter(footer, 'data-testid="training-editor-save"', scopeMode === 'library' ? '保存动作' : '保存本次修改');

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
                                s.common.repDurationIncludesHold = Boolean(target.checked);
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

                footer.querySelector('[data-testid="training-editor-save"]').addEventListener('click', () => {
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
                    closeShellInternal(true);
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

    // ==================== V04: Import Preview ====================
    function openImportPreview({ title = '导入预览', choices = [], context = shellState.activeContext, onCommitted = null } = {}) {
        const catApi = getCatalogApi();
        const draft = activeDraftForContext(window.data?.db, context);
        const state = { mode: 'append', duplicatePolicy: 'prompt', opId: getDoseApi().createStableId('op') };

        openShellWithView({
            title,
            scopeLabel: '不会更改原处方或原方案，可随时取消',
            render(content, footer) {
                const draw = () => {
                    const prev = catApi.previewImport(draft, choices, { mode: state.mode, duplicatePolicy: state.duplicatePolicy, operationId: state.opId });
                    content.innerHTML = `
                        <div class="tu-import-preview" data-testid="training-import-preview">
                            <div class="tu-editor-section">
                                <strong>导入方式</strong>
                                <div class="tu-seg-inline" style="margin-top:8px">
                                    <button type="button" class="tu-chip ${state.mode === 'append' ? 'is-active' : ''}" data-imp-mode="append">追加到当前草稿</button>
                                    <button type="button" class="tu-chip ${state.mode === 'replace' ? 'is-active' : ''}" data-imp-mode="replace">替换当前草稿 (${draft.items.length}项)</button>
                                </div>
                                ${prev.duplicates.length && state.mode === 'append' ? `
                                <div class="tu-banner-warn" style="margin-top:8px">
                                    <strong>检测到 ${prev.duplicates.length} 项本次已有：</strong>
                                    <div class="tu-seg-inline" style="margin-top:6px">
                                        <button type="button" class="tu-chip ${state.duplicatePolicy !== 'add-duplicate' ? 'is-active' : ''}" data-imp-dup="skip">跳过重复项</button>
                                        <button type="button" class="tu-chip ${state.duplicatePolicy === 'add-duplicate' ? 'is-active' : ''}" data-imp-dup="add-duplicate">仍然添加</button>
                                    </div>
                                </div>` : ''}
                            </div>
                            <div class="tu-import-list">
                                ${prev.pendingItems.map((it, idx) => `
                                    <div class="tu-item-card">
                                        <strong>${idx + 1}. ${esc(it.name)}</strong>
                                        <small>${esc(formatDoseSummary(it))}</small>
                                        ${it.validation?.missingPaths?.length ? `<span class="tu-badge-warn">待补充剂量（不会自动填默认值）</span>` : ''}
                                        ${it.policy?.riskConfirmRequired ? `<span class="tu-badge-warn">含风险限制（导入后需独立确认）</span>` : ''}
                                    </div>
                                `).join('') || '<div class="tu-empty-box"><p>没有待加入的条目</p></div>'}
                            </div>
                        </div>`;
                    renderFooter(footer, 'data-imp-commit', `确认加入 (${prev.pendingItems.length})`, !prev.pendingItems.length);
                };
                draw();
                content.addEventListener('click', (e) => {
                    const m = e.target?.closest?.('[data-imp-mode]');
                    if (m) { state.mode = m.getAttribute('data-imp-mode'); draw(); return; }
                    const d = e.target?.closest?.('[data-imp-dup]');
                    if (d) { state.duplicatePolicy = d.getAttribute('data-imp-dup'); draw(); return; }
                });
                footer.addEventListener('click', (e) => {
                    if (!e.target?.closest?.('[data-imp-commit]')) return;
                    const prev = catApi.previewImport(draft, choices, { mode: state.mode, duplicatePolicy: state.duplicatePolicy, operationId: state.opId });
                    if (state.mode === 'replace' && draft.items.length > 0) {
                        const ok = typeof window.confirm === 'function' ? window.confirm(`将替换当前 ${draft.items.length} 个动作（原草稿支持撤销），是否继续？`) : true;
                        if (!ok) return;
                    }
                    const res = catApi.commitImport(draft, prev, { confirmReplace: true });
                    shellState.lastUndo = { draftId: draft.id, items: res.previousItemsBackup };
                    const idx = window.data.db.workoutDrafts.findIndex((x) => x && x.id === draft.id);
                    if (idx >= 0) window.data.db.workoutDrafts[idx] = res.draft;
                    commitDraft(window.data.db, res.draft);
                    if (typeof onCommitted === 'function') onCommitted(res);
                    closeShellInternal(true);
                    renderWorkbench();
                });
            }
        });
    }

    // ==================== V01: Workbench & Batch Edit ====================
    function openBatchEditModal(context = shellState.activeContext) {
        const doseApi = getDoseApi();
        const draft = activeDraftForContext(window.data?.db, context);
        const ids = Array.from(shellState.batchSelectedIds);
        if (!ids.length) return;
        const mask = { restAfterSetSec: false, restAfterItemSec: false, reps: false };
        const vals = { restAfterSetSec: 45, restAfterItemSec: 60, reps: 10 };

        openShellWithView({
            title: `批量调整参数（已选 ${ids.length} 项）`,
            scopeLabel: '仅修改明确勾选的字段；0 为有效值；模式不兼容项将保留原样',
            render(content, footer) {
                const draw = () => {
                    const prev = doseApi.previewBatchDosePatch(draft.items, ids, mask, vals);
                    content.innerHTML = `
                        <div class="tu-batch-editor">
                            <div class="tu-editor-section">
                                <label class="tu-checkbox-row"><input type="checkbox" data-b-mask="restAfterSetSec" ${mask.restAfterSetSec ? 'checked' : ''}><span>修改组间休息（秒）</span></label>
                                <input type="number" min="0" data-b-val="restAfterSetSec" value="${vals.restAfterSetSec}">
                                <label class="tu-checkbox-row"><input type="checkbox" data-b-mask="restAfterItemSec" ${mask.restAfterItemSec ? 'checked' : ''}><span>修改动作间休息（秒）</span></label>
                                <input type="number" min="0" data-b-val="restAfterItemSec" value="${vals.restAfterItemSec}">
                                <label class="tu-checkbox-row"><input type="checkbox" data-b-mask="reps" ${mask.reps ? 'checked' : ''}><span>修改次数</span></label>
                                <input type="number" min="1" data-b-val="reps" value="${vals.reps}">
                            </div>
                            <div class="tu-editor-section">
                                <strong>兼容预览：将更新 ${prev.compatible.length} 项</strong>
                                ${prev.incompatible.length ? `<div class="tu-banner-warn" style="margin-top:6px">以下 ${prev.incompatible.length} 项模式不兼容，将保持原样：<ul>${prev.incompatible.map((x) => `<li>${esc(x.name)}：${esc(x.reasons.join('；'))}</li>`).join('')}</ul></div>` : ''}
                            </div>
                        </div>`;
                    renderFooter(footer, 'data-b-apply', '应用批量修改', !prev.compatible.length);
                };
                draw();
                content.addEventListener('change', (e) => {
                    if (e.target.matches('[data-b-mask]')) {
                        mask[e.target.getAttribute('data-b-mask')] = e.target.checked;
                        draw();
                    }
                });
                content.addEventListener('input', (e) => {
                    if (e.target.matches('[data-b-val]')) {
                        const k = e.target.getAttribute('data-b-val');
                        vals[k] = Number(e.target.value);
                    }
                });
                footer.addEventListener('click', (e) => {
                    if (!e.target?.closest?.('[data-b-apply]')) return;
                    const prev = doseApi.previewBatchDosePatch(draft.items, ids, mask, vals);
                    const applied = doseApi.applyBatchDosePatch(draft.items, prev);
                    shellState.lastUndo = { draftId: draft.id, items: clone(draft.items) };
                    draft.items = applied.items;
                    draft.revision = Number(draft.revision || 1) + 1;
                    draft.updatedAt = Date.now();
                    shellState.batchSelectedIds.clear();
                    commitDraft(window.data.db, draft);
                    closeShellInternal(true);
                    renderWorkbench();
                });
            }
        });
    }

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
            items: items.map((it) => [it.itemId, it.name, it.note, it.dose, Boolean(it.localRiskAcknowledgement)])
        });
        if (listEl.dataset.tuSignature === signature && listEl.querySelector('[data-testid="training-workbench"]')) {
            return;
        }
        listEl.dataset.tuSignature = signature;

        const headerActions = `<div class="tu-workbench-bar" data-testid="training-workbench"><div class="tu-workbench-bar-top"><strong>${shellState.activeContext.kind === 'daily-plan' ? '今日计划草稿' : '本次训练清单'} · ${items.length} 项</strong><div class="tu-workbench-btns"><button type="button" class="md-btn md-btn-filled tu-touch-btn" data-wb-add aria-label="添加动作" title="添加动作"><span class="material-symbols-rounded" aria-hidden="true">add</span><span class="tu-btn-label">添加</span></button>${items.length ? `<button type="button" class="md-btn md-btn-tonal tu-touch-btn" data-wb-batch aria-label="批量调参" title="批量调参" ${shellState.batchSelectedIds.size ? '' : 'disabled'}><span class="material-symbols-rounded" aria-hidden="true">tune</span><span class="tu-btn-label">批量${shellState.batchSelectedIds.size ? ` (${shellState.batchSelectedIds.size})` : ''}</span></button>` : ''}${shellState.lastUndo && shellState.lastUndo.draftId === draft.id ? `<button type="button" class="tu-icon-btn" data-wb-undo aria-label="撤销" title="撤销"><span class="material-symbols-rounded" aria-hidden="true">restart_alt</span></button>` : ''}</div></div>${validation.pendingCount > 0 ? `<div class="tu-banner-warn">有 ${validation.pendingCount} 项待补充参数或需风险确认</div>` : ''}</div>`;

        if (!items.length) {
            listEl.innerHTML = `${headerActions}<div class="empty-state tu-empty-workbench"><span class="material-symbols-rounded">playlist_add</span><p>本次训练清单为空</p><small>点击「添加动作」可从康复处方、个人动作库、方案或新建加入</small></div>`;
        } else {
            listEl.innerHTML = headerActions + items.map((item, idx) => {
                const eff = doseApi?.resolveEffectiveDose ? doseApi.resolveEffectiveDose(item) : { complete: true };
                const risk = doseApi?.evaluateItemRiskAcknowledgement ? doseApi.evaluateItemRiskAcknowledgement(item) : { acknowledged: true };
                const needsAttention = !eff.complete || !risk.acknowledged || risk.blockedByHardRule;
                const checked = shellState.batchSelectedIds.has(item.itemId);
                return `<div class="tu-item-card ${needsAttention ? 'is-pending' : ''}" data-testid="training-item-${esc(item.itemId)}" data-item-id="${esc(item.itemId)}"><div class="tu-item-head"><input type="checkbox" class="tu-item-select" data-wb-select="${esc(item.itemId)}" ${checked ? 'checked' : ''} aria-label="选中 ${esc(item.name)}"><div class="tu-item-main" data-wb-edit="${esc(item.itemId)}"><strong>${esc(item.name)}</strong><small>${esc(formatDoseSummary(item))}</small><span class="tu-item-rest">${esc(formatRestSummary(item.dose))}</span>${item.note ? `<span class="tu-item-note">备注：${esc(item.note)}</span>` : ''}${needsAttention ? `<span class="tu-badge-warn">${!eff.complete ? '待补参数' : '需确认风险限制'}</span>` : ''}</div></div><div class="tu-item-actions"><button type="button" class="tu-icon-btn" data-wb-move="${esc(item.itemId)}:-1" aria-label="上移" title="上移" ${idx === 0 ? 'disabled' : ''}><span class="material-symbols-rounded" aria-hidden="true">expand_less</span></button><button type="button" class="tu-icon-btn" data-wb-move="${esc(item.itemId)}:1" aria-label="下移" title="下移" ${idx === items.length - 1 ? 'disabled' : ''}><span class="material-symbols-rounded" aria-hidden="true">expand_more</span></button><button type="button" class="tu-icon-btn" data-wb-edit="${esc(item.itemId)}" aria-label="编辑 ${esc(item.name)}" title="编辑"><span class="material-symbols-rounded" aria-hidden="true">edit</span></button><button type="button" class="tu-icon-btn" data-wb-replace="${esc(item.itemId)}" aria-label="替换 ${esc(item.name)}" title="替换"><span class="material-symbols-rounded" aria-hidden="true">swap_horiz</span></button><button type="button" class="tu-icon-btn tu-danger-btn" data-testid="training-item-remove-${esc(item.itemId)}" data-wb-remove="${esc(item.itemId)}" aria-label="从本次移除 ${esc(item.name)}" title="移除"><span class="material-symbols-rounded" aria-hidden="true">delete</span></button></div></div>`;
            }).join('');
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
            if (e.target?.closest?.('[data-wb-add]')) {
                openActionPicker({ context: shellState.activeContext });
                return;
            }
            if (e.target?.closest?.('[data-wb-batch]')) {
                openBatchEditModal(shellState.activeContext);
                return;
            }
            if (e.target?.closest?.('[data-wb-undo]')) {
                if (shellState.lastUndo && shellState.lastUndo.draftId === draft.id) {
                    draft.items = shellState.lastUndo.items;
                    shellState.lastUndo = null;
                    commitDraft(db, draft);
                    renderWorkbench();
                }
                return;
            }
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
                        draft.revision = Number(draft.revision || 1) + 1;
                        draft.updatedAt = Date.now();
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
                        draft.revision = Number(draft.revision || 1) + 1;
                        draft.updatedAt = Date.now();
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
                    draft.revision = Number(draft.revision || 1) + 1;
                    draft.updatedAt = Date.now();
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
                draft.revision = Number(draft.revision || 1) + 1;
                draft.updatedAt = Date.now();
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
        Promise.resolve(window.ui?.tab?.('workout', workoutNavEl())).then(setSource);
    }

    function importRehabWeek(weekStart = '') {
        const cat = getCatalogApi().buildExerciseCatalog(window.data?.db || {});
        const prescriptions = (cat?.choices || []).filter((c) => c.kind === 'prescription');
        const targetWeek = weekStart || prescriptions[0]?.sourceRevision || '';
        const choices = prescriptions.filter((c) => !targetWeek || c.sourceRevision === targetWeek);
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
        const db = window.data?.db || {};
        const plans = window.data?.getTodayDailyPlans?.() || [];
        const plan = (planId && plans.find((p) => p.id === planId)) || window.data?.getTodayDailyPlan?.();
        if (!plan) return false;
        const pending = (plan.items || []).filter((i) => i && !i.deleted && (i.status === 'todo' || i.status === 'in-progress'));
        if (!pending.length) {
            window.toast?.show?.('今日计划已全部完成', 'info');
            return false;
        }
        for (const task of pending) {
            const spec = task.spec || {};
            const valid = Number(spec.sets || 0) >= 1 && (Number(spec.reps || 0) > 0 || Number(spec.work || 0) > 0);
            if (!valid || task.invalidSpec || task.policy?.missingDose) {
                window.toast?.show?.(`「${task.name || '动作'}」待补剂量参数，请先填写`, 'info');
                window.data?.openPlanTaskEdit?.(plan.id, task.id);
                return false;
            }
            if (task.requiresUserConfirm && !task.userConfirmed) {
                window.toast?.show?.(`「${task.name || '动作'}」需先确认风险条件`, 'error');
                window.data?.handlePlanTaskTap?.(plan.id, task.id);
                return false;
            }
        }
        const actions = pending.map((t) => window.data.buildWorkoutActionFromPlanTask(t, { asCooldown: t.category === 'cooldown' }));
        const rawQueue = window.data._planActions?.() || [];
        const previousPlan = rawQueue.filter((item) => !item?.plan && !String(item?.id || '').startsWith('plan-run-'));
        const sessionId = window.data.generateRecordId ? window.data.generateRecordId('session') : (`sess_${Date.now()}`);
        window.data._currentPlanSessionPlanId = plan.id;
        window.data._currentPlanSessionId = sessionId;
        window.data.activeRun = {
            planId: plan.id,
            taskId: pending[0].id,
            taskIds: pending.map((t) => t.id),
            executionMode: 'continuous',
            sessionId,
            previousPlan: clone(previousPlan),
            queueFollowup: false
        };
        if (window.workout) {
            window.workout.planContext = clone(window.data.activeRun);
        }
        pending.forEach((t) => window.data.updateItemStatus?.(plan.id, t.id, 'in-progress', {}, { save: false }));
        window.data._replacePlanActions?.(actions);
        window.data.save();
        await window.ui?.tab?.('workout', workoutNavEl());
        requestAnimationFrame(() => {
            window.workout?.setMode?.('strength');
            const root = document.getElementById('workout');
            if (root) root.dataset.v7WorkoutSource = 'plan';
            window.data?.renderWorkoutPlanCard?.();
            window.data?.updatePlanWorkoutBanner?.();
            if (!window.workout?.isPlaying) window.workout?.toggle?.();
        });
        return true;
    }

    window.trainingUi = {
        openActionPicker,
        openDoseEditor,
        openLibraryExerciseEditor,
        openImportPreview,
        openBatchEditModal,
        importRehabWeek,
        importPrescriptionAction,
        importRoutineById,
        startTodayPlanContinuous,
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
