// @ts-nocheck
(function () {
    const recordDialogFocus = new WeakMap();

    function recordFocusTarget(node) {
        return node instanceof HTMLElement && node !== document.body && node.isConnected &&
            !node.disabled && !node.closest('[hidden], [inert], [aria-hidden="true"]');
    }

    function actionBusySelector(key) {
        if (key === 'openDietModal') return '[onclick*="openDietModal"],[data-q="diet"],[data-plan-quick="diet"]';
        if (key === 'openWeightModal') return '[onclick*="openWeightModal"],[data-q="weight"],[data-plan-quick="weight"]';
        if (key === 'openExerciseModal') return '[onclick*="openExerciseModal"],[data-q="cardio"],[data-plan-quick="cardio"]';
        if (key === 'openPlanAiSheet') return '[onclick*="openPlanAiSheet"],[onclick*="openPlanTodayAiSheet"],[onclick*="createSelectedPlans"]';
        if (key === 'openNewPlanSheet') return '[onclick*="openNewPlanSheet"]';
        if (key === 'openPlanTaskDrawer') return '[onclick*="openPlanTaskDrawer"]';
        if (key === 'handlePlanTaskTap') return '[onclick*="handlePlanTaskTap"]';
        if (key === 'selectTodayPlan') return '[onclick*="selectTodayPlan"]';
        if (key === 'openPlanTodayAiSheet') return '[onclick*="openPlanTodayAiSheet"]';
        if (key === 'openPlanWeeklySheet') return '[onclick*="openPlanWeeklySheet"],.today-weekly-plan-btn';
        if (key === 'enhanceTodayPage') return '';
        if (key === 'openPlanTaskEdit') return '[onclick*="openPlanTaskEdit"]';
        if (key === 'checkAppUpdate') return '#profileUpdateCheckBtn';
        return '';
    }

    function actionBusyTextNode(node) {
        return node.querySelector('.pvf-check-label') ||
            Array.from(node.querySelectorAll('span'))
                .find((span) => !span.classList.contains('material-symbols-rounded'));
    }

    function dietMealForClock(date = new Date()) {
        const value = date instanceof Date ? date : new Date(date);
        const minutes = value.getHours() * 60 + value.getMinutes();
        if (minutes >= 5 * 60 && minutes < 10 * 60 + 30) return 'breakfast';
        if (minutes >= 10 * 60 + 30 && minutes < 15 * 60) return 'lunch';
        if (minutes >= 17 * 60 && minutes < 22 * 60) return 'dinner';
        return 'snack';
    }

    const runtimeStateKeys = ['_activeModalEl'];

    window.dataUiState = {
        // ---- Shared modal core (available before lazy feature modules) ----
        _activeModalEl: null,
        _closeActiveModalInternal() {
            const el =
                this._activeModalEl || document.querySelector('.md-modal[data-rl-modal="1"]');
            if (el) el.remove();
            this._activeModalEl = null;
            if (window.focusTrap?.release) window.focusTrap.release();
            const onClose = el?._rehabOnClose;
            if (onClose) { delete el._rehabOnClose; onClose(); }
            return true;
        },

        _closeActiveModal() {
            if (!window.navStack?.requestClose?.('modal')) this._closeActiveModalInternal();
        },

        async ensureFocusTrapReady() {
            if (window.focusTrap?.trap) return true;
            // Boot loader may not be bound yet on very early modal opens.
            if (typeof window.loadAppScript !== 'function') {
                for (let i = 0; i < 40 && typeof window.loadAppScript !== 'function'; i += 1) {
                    await new Promise((r) => setTimeout(r, 25));
                }
            }
            if (typeof window.loadAppScript !== 'function') return false;
            try {
                // force when trap is missing: script may be marked loaded from boot
                // while window.focusTrap was cleared or never bound.
                await window.loadAppScript('a11y-focus-trap', { force: !window.focusTrap?.trap });
            } catch {
                return false;
            }
            if (window.focusTrap?.trap) return true;
            // Rare: network settled before classic script body bound the API.
            for (let i = 0; i < 20 && !window.focusTrap?.trap; i += 1) {
                await new Promise((r) => setTimeout(r, 25));
            }
            return !!window.focusTrap?.trap;
        },

        async _openModal({ title, icon, bodyHtml, actionsHtml, onMount, onClose }) {
            if (this._activeModalEl) window.navStack?.popType?.('modal');
            this._closeActiveModalInternal();
            // H3: trap must be ready before display. Skip await when already loaded so
            // sync callers (onclick / unit harnesses) still see the modal immediately.
            if (!window.focusTrap?.trap) {
                await this.ensureFocusTrapReady();
            }
            const modal = document.createElement('div');
            modal.className = 'md-modal';
            modal.setAttribute('data-rl-modal', '1');
            modal.setAttribute('role', 'dialog');
            modal.setAttribute('aria-modal', 'true');
            modal.tabIndex = -1;
            modal.innerHTML = `
                <div class="md-modal-backdrop" data-modal-close></div>
                <div class="md-modal-card">
                    <div class="md-modal-head">
                        <strong>${icon ? `<span class="material-symbols-rounded" style="font-size:20px;vertical-align:-4px;margin-right:6px">${this.escapeHtml(icon)}</span>` : ''}${this.escapeHtml(title || '')}</strong>
                        <button class="md-icon-btn" type="button" data-modal-close aria-label="关闭" style="width:40px;height:40px;border:0;border-radius:999px;display:inline-grid;place-items:center;background:var(--md-sys-surface-container-high);color:var(--md-sys-on-surface-variant)">
                            <span class="material-symbols-rounded">close</span>
                        </button>
                    </div>
                    <div class="md-modal-body">${bodyHtml || ''}</div>
                    <div class="md-row modal-actions">${actionsHtml || ''}</div>
                </div>`;

            const close = () => this._closeActiveModal();
            modal.querySelectorAll('[data-modal-close]').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    close();
                });
            });

            document.body.appendChild(modal);
            this._activeModalEl = modal;
            modal._rehabOnClose = onClose;
            window.navStack?.push?.({
                type: 'modal',
                id: `routine-${Date.now()}`,
                close: () => this._closeActiveModalInternal(),
            });
            if (window.focusTrap?.trap) {
                window.focusTrap.trap(modal);
            }
            try {
                onMount?.(modal, close);
            } catch {}
            return modal;
        },

        _confirmModal({ title, icon, message, okText, cancelText, danger, onOk, onClose }) {
            const msg = this.escapeHtml(message || '').replace(/\n/g, '<br>');
            const showCancel = cancelText !== '';
            return this._openModal({
                title,
                icon,
                onClose,
                bodyHtml: `<div style="color:var(--md-sys-on-surface-variant);font-size:13px;line-height:1.45">${msg}</div>`,
                actionsHtml: `
                    ${showCancel ? `<button class=\"md-btn\" type=\"button\" data-modal-close>${this.escapeHtml(cancelText || '取消')}</button>` : ''}
                    <button class="md-btn md-btn-filled" type="button" data-rl-ok style="${danger ? 'background:var(--md-sys-error);color:var(--md-sys-on-error)' : ''}">${this.escapeHtml(okText || '确定')}</button>
                `,
                onMount: (root, close) => {
                    root.querySelector('[data-rl-ok]')?.addEventListener('click', (e) => {
                        e.preventDefault();
                        try {
                            onOk?.();
                        } finally {
                            close();
                        }
                    });
                },
            });
        },

        beginActionBusy(key, label) {
            this._actionBusy = this._actionBusy || {};
            if (this._actionBusy[key]) return false;
            this._actionBusy[key] = true;
            const selector = actionBusySelector(key);
            if (!selector) return true;
            document.querySelectorAll(selector).forEach((node) => {
                if (!(node instanceof HTMLElement)) return;
                if ('disabled' in node) {
                    if (node.dataset.busyDisabledSaved == null) node.dataset.busyDisabledSaved = String(!!node.disabled);
                    node.disabled = true;
                }
                node.setAttribute('aria-busy', 'true');
                node.classList.add('is-action-busy');
                if (node.dataset.busyLabelSaved != null) return;
                const textNode = actionBusyTextNode(node);
                if (textNode) {
                    node.dataset.busyLabelSaved = textNode.textContent || '';
                    textNode.textContent = label || '加载中';
                }
            });
            return true;
        },

        endActionBusy(key) {
            this._actionBusy = this._actionBusy || {};
            delete this._actionBusy[key];
            const selector = actionBusySelector(key);
            if (!selector) return;
            document.querySelectorAll(selector).forEach((node) => {
                if (!(node instanceof HTMLElement)) return;
                if ('disabled' in node && node.dataset.busyDisabledSaved != null) {
                    node.disabled = node.dataset.busyDisabledSaved === 'true';
                    delete node.dataset.busyDisabledSaved;
                }
                node.removeAttribute('aria-busy');
                node.classList.remove('is-action-busy');
                if (node.dataset.busyLabelSaved == null) return;
                const textNode = actionBusyTextNode(node);
                if (textNode) textNode.textContent = node.dataset.busyLabelSaved;
                delete node.dataset.busyLabelSaved;
            });
        },

        defaultDietMealForTime(date = new Date()) {
            return dietMealForClock(date);
        },

        applyClockDietMealDefault(date = new Date()) {
            this._dietMeal = this.defaultDietMealForTime(date);
            return this._dietMeal;
        },

        shiftHistoryMonth(delta) {
            this.historyMonthOffset += delta;
            this.selectedCalendarDate = null;
            this.renderHistory();
        },

        selectCalendarDate(dateStr) {
            this.selectedCalendarDate = this.selectedCalendarDate === dateStr ? null : dateStr;
            this.renderHistory();
        },

        setRecordView(view) {
            this.recordView = view || 'today';
            this.captureAdviceDraft?.();
            this.renderHistory();
        },

        setHealthView(view) {
            this.scrollToHealthView(view || 'diet');
        },

        ensureHealthViewCss(view) {
            if (view !== 'training') return;
            const promise = window.loadAppCss?.('42-health-profile');
            promise?.catch?.((e) => {
                window.errorBus?.report?.('records.healthProfileCss', e, { view });
            });
            return promise;
        },

        requestHealthProfileCss(reason = 'intent') {
            const promise = window.loadAppCss?.('42-health-profile');
            promise?.catch?.((e) => {
                window.errorBus?.report?.('records.healthProfileCss', e, { reason });
            });
            return promise;
        },

        bindHealthCssIntent() {
            if (this._healthCssIntentBound) return;
            this._healthCssIntentBound = true;
            const request = (reason) => this.requestHealthProfileCss(reason);
            document.addEventListener('pointerdown', (event) => {
                const target = event.target;
                if (!(target instanceof Element)) return;
                if (target.closest('[data-rc-view="training"], [data-health-view="training"], [data-route-view="training"], [data-health-entry="training"]')) {
                    request('pointerdown');
                }
            }, true);
            document.addEventListener('focusin', (event) => {
                const target = event.target;
                if (!(target instanceof Element)) return;
                if (target.closest('[data-rc-view="training"], [data-health-view="training"]')) request('focus');
            }, true);
        },

        setRoutineView(view) {
            this.captureAdviceDraft?.();
            if (view === 'advice') {
                const nav = document.querySelectorAll('.nav-item')[3];
                if (nav) ui.tab('ai-coach', nav);
                return;
            }
            const previous = this.normalizeRoutineView(this.routineView);
            const next = this.normalizeRoutineView(view);
            const order = this.routineViewOrder();
            const previousIndex = order.indexOf(previous);
            const nextIndex = order.indexOf(next);
            this._routineSwipeDirection = previous !== next
                ? (nextIndex > previousIndex ? 'next' : 'prev')
                : '';
            this.routineView = next;
            this.syncRoutineSubpageNav?.(next);
            this.renderRoutines();
            window.appRoute?.syncFromState?.();
            if (typeof CustomEvent === 'function') window.dispatchEvent?.(new CustomEvent('rehab:subroute'));
        },

        syncRoutineSubpageNav(view) {
            if (this._closingRoutineSubpage) return;
            const next = this.normalizeRoutineView(view);
            if (next === 'home') {
                window.navStack?.popType?.('subtab');
                return;
            }
            window.navStack?.open?.('subtab', 'routine', () => {
                    this._closingRoutineSubpage = true;
                    this.routineView = 'home';
                    window.appRoute?.syncFromState?.();
                    this.renderRoutines?.();
                    if (typeof CustomEvent === 'function') window.dispatchEvent?.(new CustomEvent('rehab:subroute'));
                    this._closingRoutineSubpage = false;
                    return true;
                });
        },

        backToProfileHome() {
            if (window.navStack?.find?.('subtab', 'routine') > 0) {
                window.navStack.close('subtab', 'routine');
                return;
            }
            this.setRoutineView('home');
        },

        routineViewOrder() {
            return ['home', 'library', 'weightloss', 'ai', 'sync', 'experiments'];
        },

        normalizeRoutineView(view) {
            if (view === 'settings') return 'ai';
            const order = this.routineViewOrder();
            return order.includes(view) ? view : 'home';
        },

        shiftRoutineView(delta) {
            const order = this.routineViewOrder();
            const current = this.normalizeRoutineView(this.routineView);
            const currentIndex = Math.max(0, order.indexOf(current));
            const nextIndex = Math.max(0, Math.min(order.length - 1, currentIndex + delta));
            if (nextIndex === currentIndex) return;
            this.setRoutineView(order[nextIndex]);
        },

        libraryViewOrder() {
            return ['actions', 'prescriptionActions', 'routines'];
        },

        normalizeLibraryView(view) {
            return this.libraryViewOrder().includes(view) ? view : 'actions';
        },

        setLibraryView(view, opts = {}) {
            const next = this.normalizeLibraryView(view);
            const prev = this.normalizeLibraryView(this.db?.libraryView);
            if (!this.db) this.db = {};
            this.db.libraryView = next;
            this.save?.();
            if (this.routineView !== 'library') {
                this.setRoutineView('library');
                return;
            }
            this.updateLibraryTabActive?.();
            this.syncLibraryDeckPosition?.(opts.smooth !== false);
            if (next !== prev) {
                this._libraryViewDirection = this.libraryViewOrder().indexOf(next) > this.libraryViewOrder().indexOf(prev) ? 'next' : 'prev';
                this.renderRoutines();
            }
        },

        setLibraryFilterTag(tag) {
            if (!this.db) this.db = {};
            this.db.libraryFilterTag = String(tag || '');
            this.save?.();
            if (this.routineView === 'library') this.renderRoutines();
        },

        shiftLibraryView(delta) {
            const order = this.libraryViewOrder();
            const current = this.normalizeLibraryView(this.db?.libraryView);
            const idx = Math.max(0, order.indexOf(current));
            const next = Math.max(0, Math.min(order.length - 1, idx + delta));
            if (next === idx) return;
            this.setLibraryView(order[next]);
        },

        syncLibraryDeckPosition(smooth = false) {
            const deck = document.getElementById('librarySwipeDeck');
            if (!deck) return;
            const order = this.libraryViewOrder();
            const index = Math.max(0, order.indexOf(this.normalizeLibraryView(this.db?.libraryView)));
            const left = index * deck.clientWidth;
            if (smooth) deck.scrollTo({ left, behavior: 'smooth' });
            else deck.scrollLeft = left;
        },

        onLibraryDeckScroll(deck) {
            this.updateLibrarySwipeEffects?.(deck);
            clearTimeout(this._libraryDeckScrollTimer);
            this._libraryDeckScrollTimer = setTimeout(() => {
                if (!deck?.clientWidth) return;
                const order = this.libraryViewOrder();
                const index = Math.max(0, Math.min(order.length - 1, Math.round(deck.scrollLeft / deck.clientWidth)));
                const nextView = order[index];
                if (!nextView) return;
                if (!this.db) this.db = {};
                if (this.db.libraryView !== nextView) this.db.libraryView = nextView;
                this.updateLibraryTabActive?.();
            }, 80);
        },

        updateLibrarySwipeEffects(deck = document.getElementById('librarySwipeDeck')) {
            if (!deck) return;
            if (!deck.clientWidth) {
                deck.querySelectorAll('.library-swipe-page').forEach(page => {
                    page.style.transform = '';
                    page.style.opacity = '';
                });
                return;
            }
            const progress = deck.scrollLeft / deck.clientWidth;
            deck.querySelectorAll('.library-swipe-page').forEach((page, index) => {
                const distance = Math.min(1, Math.abs(progress - index));
                const scale = 1 - distance * 0.02;
                const opacity = 1 - distance * 0.12;
                const translateY = distance * 3;
                page.style.transform = `scale(${scale}) translateY(${translateY}px)`;
                page.style.opacity = String(opacity);
            });
        },

        updateLibraryTabActive() {
            const current = this.normalizeLibraryView(this.db?.libraryView);
            document.querySelectorAll('[data-library-view]').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.libraryView === current);
            });
            const indicator = document.querySelector('.library-segment-indicator');
            if (indicator) {
                indicator.classList.toggle('is-actions', current === 'actions');
                indicator.classList.toggle('is-prescription-actions', current === 'prescriptionActions');
                indicator.classList.toggle('is-routines', current === 'routines');
            }
        },

        bindProfileSwipe(container) {
            if (!container || container.dataset.profileSwipeBound) return;
            container.dataset.profileSwipeBound = '1';
            container.addEventListener('pointerdown', e => this.onProfileSwipeStart(e));
            container.addEventListener('pointermove', e => this.onProfileSwipeMove(e));
            container.addEventListener('pointerup', e => this.onProfileSwipeEnd(e));
            container.addEventListener('pointercancel', () => this.resetProfileSwipe());
        },

        onProfileSwipeStart(e) {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (e.target?.closest?.('#librarySwipeDeck, .library-swipe-deck, [data-library-view]')) return;
            if (e.target?.closest?.('button,input,select,textarea,label,a,.routine-card-head,[contenteditable="true"]')) return;
            this._profileSwipe = { x: e.clientX, y: e.clientY, active: true, tracking: false };
        },

        onProfileSwipeMove(e) {
            const swipe = this._profileSwipe;
            if (!swipe?.active) return;
            const dx = e.clientX - swipe.x;
            const dy = e.clientY - swipe.y;
            if (!swipe.tracking) {
                if (Math.abs(dx) < 14 && Math.abs(dy) < 14) return;
                if (Math.abs(dy) > Math.abs(dx) * 0.9) {
                    this.resetProfileSwipe();
                    return;
                }
                swipe.tracking = true;
            }
            const content = document.getElementById('profileContent');
            if (content) {
                content.style.setProperty('--profile-swipe-x', `${Math.max(-28, Math.min(28, dx * 0.18))}px`);
                content.classList.add('profile-view-dragging');
            }
        },

        onProfileSwipeEnd(e) {
            const swipe = this._profileSwipe;
            if (!swipe?.active) return;
            const dx = e.clientX - swipe.x;
            const dy = e.clientY - swipe.y;
            this.resetProfileSwipe();
            if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
            this.shiftRoutineView(dx < 0 ? 1 : -1);
        },

        resetProfileSwipe() {
            this._profileSwipe = null;
            const content = document.getElementById('profileContent');
            if (!content) return;
            content.classList.remove('profile-view-dragging');
            content.style.removeProperty('--profile-swipe-x');
        },

        toggleCollapse(id) {
            this.captureAdviceDraft?.();
            this._collapse = this._collapse || {};
            const currentCollapsed = this.currentDomCollapseState(id);
            if (this._collapse[id] === undefined) {
                this._collapse[id] = currentCollapsed === null ? (id === 'dietPanel' ? true : false) : !currentCollapsed;
            } else {
                this._collapse[id] = !this._collapse[id];
            }
            if (this.applyCollapseStateToDom(id)) return;
            this.render();
        },

        currentDomCollapseState(id) {
            const container = this.findCollapseContainer(id);
            return container ? container.classList.contains('collapsed') : null;
        },

        applyCollapseStateToDom(id) {
            const container = this.findCollapseContainer(id);
            if (!container) return false;
            const button = this.findCollapseButton(id);
            const collapsed = !!this._collapse?.[id];
            container.classList.toggle('collapsed', collapsed);
            button?.setAttribute('aria-expanded', String(!collapsed));
            const icons = Array.from(button?.querySelectorAll('.material-symbols-rounded') || []);
            const icon = icons.findLast?.(el => /^expand_(more|less)$/.test(el.textContent.trim()))
                || icons.reverse().find(el => /^expand_(more|less)$/.test(el.textContent.trim()));
            if (icon) icon.textContent = collapsed ? 'expand_more' : 'expand_less';
            return true;
        },

        findCollapseContainer(id) {
            const button = this.findCollapseButton(id);
            return button?.closest('.pr-board-item, .collapsible-card, .diet-meal-group, .history-month-group, .history-older-group, .weight-history-card, .advice-month-group, .advice-date-group') || null;
        },

        findCollapseButton(id) {
            const button = Array.from(document.querySelectorAll('button[onclick^="data.toggleCollapse"]'))
                .find(btn => {
                    const handler = btn.getAttribute('onclick') || '';
                    return handler.includes(`'${id}'`) || handler.includes(`\"${id}\"`);
                });
            return button || null;
        },

        isCollapsed(id, defaultState = true) {
            this._collapse = this._collapse || {};
            return this._collapse[id] ?? defaultState;
        },

        setWeightRange(range) {
            this.setWeightTrendRange?.(range);
        },

        setWeightTrendRange(range) {
            this.weightTrendRange = range;
            this.weightRange = range;
            this.weightTrendGranularity = this.defaultWeightGranularity?.(range) || 'record';
            const latestKey = this.latestWeightDateKey?.() || this.logicalDateKey();
            this.weightTrendAnchorKey = this.resolveWeightTrendAnchor?.(range, latestKey) || latestKey;
            this.renderHistory();
        },

        setWeightTrendGranularity(granularity) {
            const range = this.normalizeWeightTrendRange?.() || this.weightTrendRange || 'month';
            const options = this.weightGranularityOptions?.(range) || ['record'];
            this.weightTrendGranularity = options.includes(granularity)
                ? granularity
                : (this.defaultWeightGranularity?.(range) || 'record');
            this.renderHistory();
        },

        setWeightRecordRange(range) {
            this.weightRecordRange = range;
            this.weightRecordGranularity = this.defaultWeightGranularity?.(range) || 'record';
            this.ensureWeightRecordAnchor?.();
            this.renderHistory();
        },

        setWeightRecordGranularity(granularity) {
            const range = this.normalizeWeightRecordRange?.() || this.weightRecordRange || 'month';
            const options = this.weightGranularityOptions?.(range) || ['record'];
            this.weightRecordGranularity = options.includes(granularity)
                ? granularity
                : (this.defaultWeightGranularity?.(range) || 'record');
            this.renderHistory();
        },

        shiftWeightRecordPeriod(delta) {
            if (typeof this.shiftWeightRecordAnchor === 'function') {
                this.shiftWeightRecordAnchor(delta);
                this.renderHistory();
            }
        },

        canOpenRecordDialog(modal, options = {}) {
            if (!modal?.classList.contains('hidden')) return false;
            if (options.originHash === undefined) return true;
            const top = window.navStack?.top?.();
            return window.location.hash === options.originHash && !['modal', 'sheet', 'drawer'].includes(top?.type);
        },

        showRecordDialog(modal, closeInternal, options = {}) {
            const close = modal.querySelector('.md-modal-head button[aria-label="关闭"]');
            const title = modal.querySelector('.md-modal-head strong');
            modal.setAttribute('role', 'dialog');
            modal.setAttribute('aria-modal', 'true');
            if (title) {
                title.id ||= modal.id + 'Title';
                modal.setAttribute('aria-labelledby', title.id);
            }
            if (close) close.dataset.modalClose = '';
            for (const field of modal.querySelectorAll('.md-field')) {
                const input = field.querySelector('input[id], select[id], textarea[id]');
                const label = field.querySelector('label');
                if (input && label && !label.htmlFor) label.htmlFor = input.id;
                if (input?.type === 'number' && !input.inputMode) input.inputMode = input.step === '1' ? 'numeric' : 'decimal';
            }
            modal.querySelector('#foodAiText')?.setAttribute('aria-label', '描述饮食');
            const trigger = recordFocusTarget(options.trigger) ? options.trigger : document.activeElement;
            const state = { trigger, resolveTrigger: options.resolveTrigger, hash: window.location.hash, trap: null };
            recordDialogFocus.set(modal, state);
            modal.classList.remove('hidden');
            modal.setAttribute('aria-hidden', 'false');
            const nav = window.navStack;
            nav?.open?.('modal', modal.id, closeInternal);
            close?.focus({ preventScroll: true });
            const attach = () => {
                if (recordDialogFocus.get(modal) !== state || state.trap || modal.classList.contains('hidden') ||
                    state.hash !== window.location.hash || (nav?.top && nav.top().id !== modal.id) ||
                    !modal.contains(document.activeElement)) return;
                if (window.focusTrap?.trap) {
                    state.trap = window.focusTrap;
                    state.trap.trap(modal);
                }
            };
            if (window.focusTrap?.trap) attach();
            else Promise.resolve(this.ensureFocusTrapReady?.()).then(attach, () => {});
            return true;
        },

        hideRecordDialog(modal) {
            if (!modal) return true;
            const state = recordDialogFocus.get(modal);
            recordDialogFocus.delete(modal);
            const top = window.navStack?.top?.();
            const self = top ? top.type === 'modal' && top.id === modal.id : modal.contains(document.activeElement);
            if (self && state?.trap && state.trap === window.focusTrap) state.trap.release({ restore: false });
            modal.classList.add('hidden');
            modal.setAttribute('aria-hidden', 'true');
            if (self && state) {
                const restore = () => {
                    const active = document.activeElement;
                    const current = window.navStack?.top?.();
                    if (recordDialogFocus.has(modal) || state.hash !== window.location.hash ||
                        (active && active !== document.body && !modal.contains(active)) ||
                        (['modal', 'sheet', 'drawer'].includes(current?.type) && current.id !== modal.id)) return;
                    const trigger = recordFocusTarget(state.trigger) ? state.trigger : state.resolveTrigger?.();
                    if (recordFocusTarget(trigger)) trigger.focus({ preventScroll: true });
                };
                restore();
                window.requestAnimationFrame?.(() => { restore(); window.requestAnimationFrame?.(restore); });
            }
            return true;
        },

        openWeightModal(options = {}) {
            const modal = document.getElementById('weightModal');
            if (!this.canOpenRecordDialog(modal, options)) return false;
            const date = document.getElementById('modalWeightDate');
            date.value = options.date || this.logicalDateKey();
            if (!date.value) date.value = this.logicalDateKey();
            document.getElementById('modalHeight').value = this.db.health.height || '';
            var scanBtn = document.getElementById('miScaleScanBtn');
            if (scanBtn) {
                scanBtn.style.display = this.isMiScaleExperimentEnabled?.() ? '' : 'none';
                scanBtn.disabled = false;
            }
            return this.showRecordDialog(modal, () => this.closeWeightModalInternal(), options);
        },

        closeWeightModal() {
            if (!window.navStack?.requestClose?.('modal', 'weightModal')) this.closeWeightModalInternal();
        },

        closeWeightModalInternal() {
            return this.hideRecordDialog(document.getElementById('weightModal'));
        },

        openDietModal(options = {}) {
            const modal = document.getElementById('dietModal');
            if (!this.canOpenRecordDialog(modal, options)) return false;
            const el = document.getElementById('dietModalContent');
            this.applyClockDietMealDefault?.();
            if (el) el.innerHTML = this.renderDietModalContent();
            this._foodCalUnit = 'kj';
            this.syncFoodCalLabel?.();
            this.setFoodSource('');
            const savedMode = this.db.health.dietInputMode || 'ai';
            this._dietInputMode = savedMode;
            this.setDietInputMode(savedMode);
            return this.showRecordDialog(modal, () => this.closeDietModalInternal(), options);
        },

        closeDietModal() {
            if (!window.navStack?.requestClose?.('modal', 'dietModal')) this.closeDietModalInternal();
        },

        closeDietModalInternal() {
            this.hideRecordDialog(document.getElementById('dietModal'));
            this.clearAiResults?.();
            return true;
        },

        renderDietModalContent() {
            const meal = this._dietMeal || this.defaultDietMealForTime?.() || 'lunch';
            const meals = [['breakfast','早餐'],['lunch','午餐'],['dinner','晚餐'],['snack','加餐']];
            return '<div class="diet-modal-body">' +
                '<div class="diet-meal-selector">' + meals.map(([k,v]) => '<button class="diet-meal-pill' + (meal===k ? ' active' : '') + '" onclick="data.setDietMeal(\''+k+'\')" type="button">' + v + '</button>').join('') + '</div>' +
                '<div class="diet-mode-tabs" role="tablist"><button class="diet-mode-tab active" data-mode="ai" onclick="data.setDietInputMode(\'ai\')" type="button"><span class="material-symbols-rounded">psychology</span>AI录入</button><button class="diet-mode-tab" data-mode="manual" onclick="data.setDietInputMode(\'manual\')" type="button"><span class="material-symbols-rounded">edit</span>手动录入</button></div>' +
                '<div id="foodAiArea"><div class="diet-ai-entry"><textarea id="foodAiText" class="diet-ai-input" rows="2" placeholder="描述这顿吃了什么..." oninput="data.autoResizeDietInput(this)"></textarea><button class="md-btn md-btn-filled diet-ai-run" onclick="data.aiParseFood()"><span class="material-symbols-rounded">psychology</span>AI识别</button></div>' +
                '<div id="foodAiResults" class="food-search-results"></div><div id="foodAiStatus" class="food-ai-status"></div></div>' +
                '<div id="foodSearchSuggest" class="food-search-results"></div>' +
                '<div id="foodManualArea" class="diet-manual-area hidden"><div class="md-grid diet-input-grid">' +
                '<div class="md-field span-full"><input type="text" id="foodName" placeholder=" " oninput="data.onFoodSearchInput()" onblur="data.autoFillFoodByName()"><label>食物名称</label></div>' +
                '<div class="md-field"><input type="number" id="foodGrams" step="1" placeholder=" " oninput="data.updateFoodComputedPreview()"><label>克数</label></div>' +
                '<div class="md-field"><select id="foodCalUnit" onchange="data.changeFoodCalUnit(this.value)"><option value="kj" selected>千焦 kJ</option><option value="kcal">千卡 kcal</option></select><label>热量单位</label></div>' +
                '<div class="md-field"><input type="number" id="foodCal" step="0.1" placeholder=" " oninput="data.updateFoodComputedPreview()"><label id="foodCalLabel">千焦 kJ/100g</label></div>' +
                '<div class="md-field"><input type="number" id="foodPro" step="0.1" placeholder=" " oninput="data.updateFoodComputedPreview()"><label>蛋白/100g</label></div>' +
                '<div class="md-field"><input type="number" id="foodCarb" step="0.1" placeholder=" " oninput="data.updateFoodComputedPreview()"><label>碳水/100g</label></div>' +
                '<div class="md-field"><input type="number" id="foodFat" step="0.1" placeholder=" " oninput="data.updateFoodComputedPreview()"><label>脂肪/100g</label></div>' +
                '<div id="foodCalUnitHint" class="food-cal-hint span-full">输入千焦后会自动换算为 kcal 保存和统计</div>' +
                '<div id="foodComputed" class="food-computed span-full">输入食物和重量后自动计算</div>' +
                '<div id="foodSourceHint" class="food-source-hint span-full">输入食物后可从食物库或 AI 自动填充营养</div>' +
                '<div class="diet-btn-row"><button class="md-btn md-btn-filled" onclick="data.addFoodLog()"><span class="material-symbols-rounded">add</span> 添加</button></div>' +
                '</div></div></div>';
        },

        openExerciseModal(options = {}) {
            const modal = document.getElementById('exerciseModal');
            if (!this.canOpenRecordDialog(modal, options)) return false;
            const el = document.getElementById('exerciseModalContent');
            if (el) el.innerHTML = this.renderExerciseModalContent();
            this.refreshExerciseLibrarySelects?.();
            return this.showRecordDialog(modal, () => this.closeExerciseModalInternal(), options);
        },

        closeExerciseModal() {
            if (!window.navStack?.requestClose?.('modal', 'exerciseModal')) this.closeExerciseModalInternal();
        },

        closeExerciseModalInternal() {
            return this.hideRecordDialog(document.getElementById('exerciseModal'));
        },

        renderExerciseModalContent() {
            const typeOptions = this.renderManualExerciseTypeOptions?.('walk') || '<option value="walk">步行</option><option value="run">跑步</option><option value="cycling">骑行</option><option value="swim">游泳</option><option value="strength">力量训练 (无氧)</option><option value="stretch">拉伸/瑜伽</option><option value="custom">自定义运动</option>';
            return '<div class="exercise-modal-body"><div class="md-grid exercise-grid">' +
                '<div class="md-field span-full"><select id="manualExerciseLibraryAction" onchange="data.applyExerciseLibraryAction(this.value)"><option value="">从动作库选择</option></select><label>动作库调用</label></div>' +
                '<div class="md-field"><select id="manualExerciseType" onchange="data.toggleManualCustomExercise(this.value)">' + typeOptions + '</select><label>运动种类</label></div>' +
                '<div class="md-field hidden" id="manualExerciseCustomField"><input type="text" id="manualExerciseCustom" placeholder=" "><label>动作 / 自定义名称</label></div>' +
                '<div class="md-field hidden" id="manualExerciseWeightField"><input type="number" id="manualExerciseWeight" step="0.5" placeholder=" "><label>外加负重 kg</label></div>' +
                '<div class="md-field hidden" id="manualExerciseSetsField"><input type="number" id="manualExerciseSets" step="1" placeholder=" "><label>组数</label></div>' +
                '<div class="md-field hidden" id="manualExerciseRepsField"><input type="number" id="manualExerciseReps" step="1" placeholder=" "><label>每组次数</label></div>' +
                '<div class="md-field"><input type="number" id="manualExerciseMinutes" step="1" placeholder=" "><label>时长 分钟</label></div>' +
                '<div class="md-field"><input type="number" id="manualExerciseCalories" step="1" placeholder=" "><label>热量 kcal</label></div>' +
                '<div class="md-field"><input type="number" id="manualExerciseDistance" step="0.1" placeholder=" "><label>距离 km</label></div>' +
                '<div class="md-field span-full"><input type="text" id="manualExerciseNote" placeholder=" "><label>备注</label></div>' +
                '<label class="md-switch span-full"><input type="checkbox" id="manualExerciseSaveToLibrary"><span>记住到动作库并可复用</span></label>' +
                '</div><button class="md-btn md-btn-filled" onclick="data.addExerciseFromModal()"><span class="material-symbols-rounded">add</span> 添加运动记录</button></div>';
        },

        addExerciseFromModal() {
            if (!this.addManualExercise()) return;
            ['manualExerciseCustom','manualExerciseWeight','manualExerciseSets','manualExerciseReps','manualExerciseMinutes','manualExerciseCalories','manualExerciseDistance','manualExerciseNote','manualExerciseLibraryAction'].forEach(function(id) { var el = document.getElementById(id); if (el) el.value = ''; });
            var t = document.getElementById('manualExerciseType'); if (t) t.value = 'walk';
            var saveLib = document.getElementById('manualExerciseSaveToLibrary'); if (saveLib) saveLib.checked = false;
            var cf = document.getElementById('manualExerciseCustomField'); if (cf) cf.classList.add('hidden');
            ['manualExerciseWeightField','manualExerciseSetsField','manualExerciseRepsField'].forEach(function(id) { var el = document.getElementById(id); if (el) el.classList.add('hidden'); });
            this.refreshExerciseLibrarySelects?.();
            if (typeof workout !== 'undefined' && workout.showToast) workout.showToast('运动记录已添加');
        },

        healthViewOrder() {
            return ['diet', 'weight', 'training', 'calendar'];
        },

        scrollToHealthView(view) {
            if (!view || view === 'overview') return this.backToRecordsOverview();
            if (!this.healthViewOrder().includes(view)) return;
            this.captureAdviceDraft?.();
            this.healthView = view;
            this.syncHealthSubtabNav(view);
            window.appRoute?.syncFromState?.();
            this.syncRecordsRouteDom();
        },

        syncHealthSubtabNav(view) {
            if (this._closingHealthSubtab) return;
            if (!view || view === 'overview') {
                window.navStack?.popType?.('subtab');
                return;
            }
            window.navStack?.open?.('subtab', 'health', () => {
                    this._closingHealthSubtab = true;
                    this.healthView = 'overview';
                    const r = typeof document !== 'undefined' ? document.getElementById('records') : null;
                    if (r?.dataset) {
                        r.dataset.v7RecordsMode = 'overview';
                        r.dataset.v7RecordsOverview = 'true';
                    }
                    window.appRoute?.syncFromState?.();
                    this.renderHistory?.();
                    if (r?.dataset) {
                        r.dataset.v7RecordsMode = 'overview';
                        r.dataset.v7RecordsOverview = 'true';
                    }
                    if (typeof CustomEvent === 'function') window.dispatchEvent?.(new CustomEvent('rehab:subroute'));
                    this._closingHealthSubtab = false;
                    return true;
                });
        },

        syncRecordsRouteDom() {
            const order = this.healthViewOrder();
            const view = order.includes(this.healthView) ? this.healthView : 'overview';
            const isOverview = view === 'overview';
            const root = typeof document !== 'undefined' ? document.getElementById('records') : null;
            if (root?.dataset) {
                root.dataset.v7RecordsMode = isOverview ? 'overview' : 'subview';
                root.dataset.v7RecordsOverview = String(isOverview);
                root.dataset.v7RecordsView = isOverview ? order[0] : view;
            }
            if (!isOverview) this.ensureHealthViewCss?.(view);
            this.renderRecordsPage?.();
            if (typeof CustomEvent === 'function') window.dispatchEvent?.(new CustomEvent('rehab:subroute'));
        },

        backToRecordsOverview() {
            if (window.navStack?.find?.('subtab', 'health') > 0) {
                window.navStack.close('subtab', 'health');
                return;
            }
            this.healthView = 'overview';
            this.syncRecordsRouteDom();
            window.appRoute?.syncFromState?.();
        },

        isAcpPluginEnabled() {
            return !!this.db?.prefs?.experiments?.acpAgent;
        },

        toggleAcpPlugin(enabled) {
            this.db.prefs = this.db.prefs || {};
            this.db.prefs.experiments = this.db.prefs.experiments || {};
            this.db.prefs.experiments.acpAgent = !!enabled;
            this.syncExperimentSettingsUi?.();
            this.save?.({ render: false });
            try { window.dispatchEvent?.(new CustomEvent('ai:acp-plugin-change', { detail: { enabled: !!enabled } })); } catch {}
            window.aiProviderManager?.renderSummary?.();
            window.aiTaskSettings?.render?.();
            if (window.toast) toast.show(enabled ? '已开启远程 ACP 插件，可在 AI 设置 > 供应商 中添加连接' : '已关闭远程 ACP 插件');
        },

        async ensureAcpRuntime() {
            if (!this.isAcpPluginEnabled?.()) throw new Error('请先在“实验功能”中开启远程 ACP 插件');
            if (window.acpClient) return window.acpClient;
            await window.loadAppScript?.('acp-client');
            if (!window.acpClient) throw new Error('远程 ACP 模块未加载完成');
            return window.acpClient;
        },

        syncExperimentSettingsUi() {
            const miToggle = document.getElementById('miScaleExperimentToggle');
            if (miToggle) {
                miToggle.checked = !!this.db?.prefs?.experiments?.miScaleBle;
                miToggle.closest?.('.md-switch')?.setAttribute('aria-checked', String(miToggle.checked));
            }
            const acpToggle = document.getElementById('acpExperimentToggle');
            if (acpToggle) {
                acpToggle.checked = this.isAcpPluginEnabled();
                acpToggle.closest?.('.md-switch')?.setAttribute('aria-checked', String(acpToggle.checked));
            }
            const quickAction = document.getElementById('acpExperimentQuickAction');
            if (quickAction) quickAction.classList.toggle('hidden', !this.isAcpPluginEnabled());
        }
    };
    Object.defineProperty(window.dataUiState, '__runtimeStateKeys', {
        value: runtimeStateKeys,
        enumerable: false
    });

    try {
        if (!window.__rehabHealthCssIntentBound) {
            window.dataUiState.bindHealthCssIntent?.call(window.dataUiState);
        }
    } catch {}
})();
