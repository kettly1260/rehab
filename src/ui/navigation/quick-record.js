/**
 * Quick Record FAB and Bottom Sheet Controller
 * Manages the floating action button and the quick record action sheet
 * for Today and Records pages, or the real action picker on Workout.
 * @param {{ host?: any, documentRef?: any, events?: any }} [options]
 */
export function createQuickRecordController(options = {}) {
    const host = options.host || globalThis;
    const documentRef = options.documentRef || host.document;
    const events = options.events || null;
    let sheetEl = null;
    let fabEl = null;
    let isOpen = false;
    let isBusy = false;
    let opening = false;
    let disposed = false;
    let openedPage = null;
    let nativeDialog;
    let lastActiveElement = null;
    let focusFrame = 0;

    function routePage() {
        const root = documentRef.documentElement;
        return root.dataset.activePage || root.dataset.v7ActivePage || 'today';
    }

    function ensureElements() {
        sheetEl ||= documentRef.getElementById('quickRecordSheet');
        if (!fabEl) fabEl = documentRef.getElementById('quickRecordFab');
        return Boolean(sheetEl && fabEl);
    }

    function updateFabVisibility(activePage) {
        if (!ensureElements()) return;
        const page = activePage || routePage();
        const recordsEl = documentRef.getElementById('records');
        const rawHash = String(host.location?.hash || '');
        const isRecordsDiet = page === 'records' && (
            (recordsEl?.dataset?.v7RecordsOverview === 'false' && recordsEl?.dataset?.v7RecordsView === 'diet')
            || /^#!?\/?records\/diet(?:[/?]|$)/.test(rawHash)
        );
        if (documentRef.documentElement?.dataset) {
            if (isRecordsDiet) documentRef.documentElement.dataset.v7RecordsDiet = 'true';
            else delete documentRef.documentElement.dataset.v7RecordsDiet;
        }
        const addsWorkout = page === 'workout';
        const shouldShow = addsWorkout || page === 'today' || (page === 'records' && !isRecordsDiet);
        fabEl.classList.toggle('is-visible', shouldShow);
        fabEl.setAttribute('aria-hidden', shouldShow ? 'false' : 'true');
        fabEl.setAttribute('aria-label', addsWorkout ? '训练快捷操作' : '快捷记录');
        if (addsWorkout) fabEl.removeAttribute('aria-controls');
        else fabEl.setAttribute('aria-controls', 'quickRecordSheet');
        if (isOpen && openedPage !== page) closeInternal({ restoreFocus: false, popNav: true });
        if (!shouldShow) {
            cancelFocusRestore();
            if (isOpen) closeInternal({ restoreFocus: false, popNav: true });
        }
    }

    function canRestoreFocus(element) {
        if (!element || element === documentRef.body || element === documentRef.documentElement ||
            (element.ownerDocument && element.ownerDocument !== documentRef) ||
            element.isConnected === false || typeof element.focus !== 'function' || element.disabled ||
            element.closest?.('[hidden], [inert], [aria-hidden="true"]') ||
            (element.getClientRects && !element.getClientRects().length)) return false;
        return typeof element.tabIndex !== 'number' || element.tabIndex >= 0 ||
            element.hasAttribute?.('tabindex') || element.isContentEditable;
    }

    function cancelFocusRestore() {
        if (focusFrame) host.cancelAnimationFrame?.(focusFrame);
        focusFrame = 0;
    }

    function restoreCloseFocus(previous) {
        cancelFocusRestore();
        const target = previous?.isConnected === false ? fabEl : (previous || fabEl);
        const dismissedFocus = documentRef.activeElement;
        const dismissPage = routePage();
        let remainingFrames = 2;
        function restore() {
            focusFrame = 0;
            if (isOpen || routePage() !== dismissPage || target?.isConnected === false) return;
            const active = documentRef.activeElement;
            if (active && active !== dismissedFocus && active !== target && active !== documentRef.body &&
                active !== documentRef.documentElement && !sheetEl?.contains?.(active)) return;
            // The secondary-surface controller releases the FAB after its
            // next paint. Never focus a still-hidden control or another sheet.
            if (documentRef.body?.classList?.contains('v7-secondary-open')) {
                if (remainingFrames-- > 0 && host.requestAnimationFrame) focusFrame = host.requestAnimationFrame(restore);
                return;
            }
            if (canRestoreFocus(target)) {
                try { target.focus({ preventScroll: true }); } catch {}
            }
        }
        restore();
    }

    /** @param {HTMLElement|null} [trigger] */
    function open(trigger = null) {
        if (isBusy || isOpen || opening || disposed || !ensureElements()) return;
        const page = routePage();
        if (page === 'workout') {
            if (host.CustomEvent) host.dispatchEvent?.(new host.CustomEvent('workout:open-adder', {
                cancelable: true,
                detail: { trigger: fabEl }
            }));
            return;
        }
        if (page !== 'today' && page !== 'records') return;
        if (!nativeDialog && sheetEl.showModal) {
            opening = true;
            import('./tide-quick-dialog.js').then(async m => {
                await host.loadAppCss?.('64-tide-quick-record');
                if (!disposed && routePage() === page && fabEl.getAttribute('aria-hidden') !== 'true') {
                    nativeDialog = m.bindDialog(sheetEl, close);
                    show(page, trigger);
                }
            }).catch(() => {
                if (!disposed && routePage() === page) host.ui?.showToast?.('快捷记录未能加载，请重试');
            }).finally(() => { opening = false; });
            return;
        }
        show(page, trigger);
    }

    function show(page, trigger) {
        cancelFocusRestore();
        isBusy = true;
        isOpen = true;
        openedPage = page;
        // Mobile taps don't always focus their button before the click event.
        const previous = documentRef.activeElement;
        lastActiveElement = canRestoreFocus(trigger) ? trigger : canRestoreFocus(previous) ? previous : fabEl;

        fabEl.setAttribute('aria-expanded', 'true');
        sheetEl.classList.remove('hidden');
        sheetEl.setAttribute('aria-hidden', 'false');
        nativeDialog?.show(page);

        if (host.navStack?.open) {
            host.navStack.open('sheet', 'quick-record', () => {
                closeInternal({ restoreFocus: true, popNav: false });
                return true;
            });
        }

        const firstAction = sheetEl.querySelector('[data-q="diet"]');
        if (firstAction && typeof firstAction.focus === 'function') {
            try { firstAction.focus(); } catch {}
        }

        setTimeout(() => { isBusy = false; }, 160);
    }

    function closeInternal({ restoreFocus = true, popNav = true } = {}) {
        if (!isOpen && (!sheetEl || sheetEl.classList.contains('hidden'))) return;
        isOpen = false;
        openedPage = null;
        if (sheetEl) {
            nativeDialog?.hide();
            sheetEl.classList.add('hidden');
            sheetEl.setAttribute('aria-hidden', 'true');
        }
        if (fabEl) {
            fabEl.setAttribute('aria-expanded', 'false');
        }
        if (popNav && host.navStack?.popType) {
            try { host.navStack.popType('sheet', 'quick-record'); } catch {}
        }
        if (restoreFocus) restoreCloseFocus(lastActiveElement);
        lastActiveElement = null;
    }

    function close(options = {}) {
        if (options.restoreFocus !== false && options.popNav !== false &&
            host.navStack?.requestClose?.('sheet', 'quick-record')) return;
        closeInternal({ restoreFocus: true, popNav: true, ...options });
    }

    async function choose(actionType) {
        if (isBusy || (actionType === 'ask' && (!isOpen || openedPage !== 'today'))) return;
        isBusy = true;

        const options = { trigger: lastActiveElement || fabEl, originHash: host.location?.hash };
        closeInternal({ restoreFocus: false, popNav: true });

        const data = host.data;
        try {
            if (actionType === 'diet') {
                if (typeof data?.openDietModal === 'function') {
                    await data.openDietModal(options);
                }
            } else if (actionType === 'exercise') {
                if (typeof data?.openExerciseModal === 'function') {
                    await data.openExerciseModal(options);
                }
            } else if (actionType === 'weight') {
                if (typeof data?.openWeightModal === 'function') {
                    await data.openWeightModal(options);
                }
            } else if (actionType === 'ask') {
                await nativeDialog?.ask(host, documentRef);
            }
        } catch (e) {
            console.error('[quickRecord.choose] Failed to open modal:', actionType, e);
            if (host.ui?.showToast) {
                host.ui.showToast('无法打开记录表单，请稍后重试');
            }
        } finally {
            setTimeout(() => { isBusy = false; }, 200);
        }
    }

    function onKeyDown(event) {
        if (!isOpen) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
        }
    }

    documentRef.addEventListener('keydown', onKeyDown);

    const offMount = events?.on?.('feature:mounted', ({ id }) => {
        updateFabVisibility(id);
    });

    const onRouteSync = () => updateFabVisibility();
    host.addEventListener?.('rehab:subroute', onRouteSync);
    host.addEventListener?.('hashchange', onRouteSync);

    let observer = null;
    if (host.MutationObserver) {
        observer = new host.MutationObserver((mutations) => {
            for (const mutation of mutations) {
                if (mutation.attributeName === 'data-v7-active-page' || mutation.attributeName === 'data-active-page') {
                    updateFabVisibility();
                    break;
                }
            }
        });
        observer.observe(documentRef.documentElement, { attributes: true });
    }

    updateFabVisibility();

    const controller = Object.freeze({
        open,
        close,
        choose,
        updateVisibility: updateFabVisibility,
        isOpen: () => isOpen,
        dispose() {
            disposed = true;
            if (isOpen) closeInternal({ restoreFocus: false, popNav: true });
            cancelFocusRestore();
            nativeDialog?.dispose();
            documentRef.removeEventListener('keydown', onKeyDown);
            host.removeEventListener?.('rehab:subroute', onRouteSync);
            host.removeEventListener?.('hashchange', onRouteSync);
            if (offMount) offMount();
            if (observer) observer.disconnect();
            if (documentRef.documentElement?.dataset) {
                delete documentRef.documentElement.dataset.v7RecordsDiet;
            }
            if (host.quickRecord === controller) {
                delete host.quickRecord;
            }
        }
    });

    host.quickRecord = controller;

    return controller;
}
