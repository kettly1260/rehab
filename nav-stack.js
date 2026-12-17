// @ts-nocheck
(function () {
    const ROOT = { type: 'tab', id: 'today', close: () => false };

    function isStandaloneDisplay() {
        try {
            const mm = window.matchMedia;
            return !!(mm?.('(display-mode: standalone)')?.matches || mm?.('(display-mode: minimal-ui)')?.matches || window.navigator?.standalone === true);
        } catch { return false; }
    }

    let suppressTimer = 0;

    function clearSuppress() {
        navStack._suppress = false;
        try { clearTimeout(suppressTimer); } catch {}
    }

    function syncUrl() {
        window.appRoute?.syncFromState?.();
    }

    function meta(t) {
        return { type: t?.type, id: t?.id };
    }

    function writeNav(method, extra, url, navIndex = navStack.stack.length - 1) {
        try {
            const state = { navIndex, rehabNav: true, mode: navStack.mode, ...extra };
            history[method](state, '', ...(url ? [url] : []));
            return true;
        } catch { return false; }
    }

    const navStack = {
        stack: [ROOT],
        _bound: false,
        _suppress: false,
        _handlingPop: false,
        mode: 'browser',

        init() {
            if (this._bound) return;
            this._bound = true;
            this.mode = isStandaloneDisplay() ? 'pwa' : 'browser';
            this.stack = [ROOT];
            writeNav('replaceState', { navRoot: true }, undefined, 0);
            window.addEventListener('popstate', (event) => this._onPopState(event));
            if (history.state?.navIndex > 0) {
                try { history.go(-history.state.navIndex); } catch {}
            }
        },

        top() {
            return this.stack[this.stack.length - 1] || ROOT;
        },

        push(entry, url) {
            if (!entry?.type || !entry?.id || typeof entry.close !== 'function') return;
            clearSuppress();
            this.stack.push(entry);
            writeNav(window.appRoute && history.state === null ? 'replaceState' : 'pushState', meta(entry), url);
        },

        open(type, id, close) {
            if (!type || !id || typeof close !== 'function') return;
            const entry = { type, id, close };
            const top = this.top();
            if (top.type === type && top.id === id) this.stack[this.stack.length - 1] = entry;
            else this.push(entry);
        },

        replaceTopModal(expected, id, close) {
            const top = this.top();
            const index = this.stack.length - 1;
            if (this._suppress || top !== expected || top.type !== 'modal'
                || history.state?.navIndex !== index || history.state?.id !== top.id) return false;
            const entry = { type: 'modal', id, close };
            if (!writeNav('replaceState', meta(entry))) return false;
            if (top.close() === false) {
                writeNav('replaceState', meta(top));
                return false;
            }
            this.stack[index] = entry;
            return true;
        },

        replaceTopOrPushTab(id, drawerId = '') {
            if (!id || id === 'today') return this.resetToRoot();
            const drawer = this.stack[1];
            if (drawerId && (this.stack.length !== 2 || drawer?.type !== 'drawer' || drawer.id !== drawerId
                || history.state?.id !== drawerId)) return false;
            clearSuppress();
            const entry = {
                type: 'tab',
                id,
                close: () => {
                    Promise.resolve(window.ui?._activateTab?.('today', document.querySelector('.nav-item')))
                        .then((ok) => { if (ok !== false) syncUrl(); });
                    return true;
                }
            };
            const tabUrl = window.appRoute && (id === 'ai-coach' ? '#/ai/advice' : '#/' + id);
            if (drawerId) {
                const previousUrl = location.href;
                if (!writeNav('replaceState', meta(entry), tabUrl)) return false;
                if (drawer.close() === false) {
                    writeNav('replaceState', meta(drawer), previousUrl);
                    return false;
                }
                this.stack[1] = entry;
                return true;
            }
            const i = this.find('tab');
            if (i > 0) {
                if (this.stack[i].id === id) { this.stack[i] = entry; return; }
                if (this.stack[i].id !== 'today') {
                    this.stack = this.stack.slice(0, i).concat([entry]);
                    writeNav('replaceState', { type: 'tab', id }, tabUrl);
                    return;
                }
            }
            if (window.appRoute && this.stack.length === 1 && history.state !== null) {
                try { history.replaceState(history.state, '', '#/today'); } catch {}
            }
            this.push(entry, tabUrl);
        },

        resetToRoot() {
            this.stack = [ROOT];
            writeNav('replaceState', { navRoot: true }, undefined, 0);
        },

        find(type, id = '') {
            return this.stack.map(entry => entry?.type === type && (!id || entry.id === id)).lastIndexOf(true);
        },

        popType(type, id = '') {
            const idx = this.find(type, id);
            if (idx < 1) return false;
            this.stack.splice(idx, 1);
            writeNav('replaceState');
            return true;
        },

        rewind(count = 1) {
            clearSuppress();
            this._suppress = true;
            try { history.go(-count); } catch {}
            suppressTimer = setTimeout(() => { this._suppress = false; }, 120);
        },

        close(type, id, fn) {
            const idx = this.find(type, id);
            if (idx < 1) return fn ? fn() !== false : false;
            if ((fn || this.stack[idx].close)() === false) return false;
            const count = this.stack.length - idx;
            this.stack.splice(idx);
            this.rewind(count);
            return true;
        },

        requestClose(type, id = '') {
            const top = this.top();
            if ((type && top.type !== type) || (id && top.id !== id) || top === ROOT || top.close?.() === false) return false;
            this.stack.pop();
            this.rewind();
            return true;
        },

        _onPopState(event) {
            if (this._suppress) {
                clearSuppress();
                syncUrl();
                return;
            }
            if (event?.state === null && window.appRoute) return;
            const top = this.top();
            const workoutGuard = window.workoutSystem || window.workout;
            if (workoutGuard?.isPlaying) {
                // Only the verified current Workout detail can return to its
                // immediate Workout owner without treating Back as an exit.
                const state = event?.state;
                const previous = this.stack[this.stack.length - 2];
                const review = top?.type === 'modal' && top.id === 'setReviewModal'
                    ? document.getElementById('setReviewModal') : null;
                const info = top?.type === 'modal' && top.id === 'tide-workout-info'
                    ? document.getElementById('tide-workout-info') : null;
                const ownReview = review?.getAttribute('aria-hidden') === 'false'
                    && !review.classList.contains('hidden') && window.workout?._reviewCtx;
                const ownInfo = info?.tagName === 'DIALOG' && info.open && info.dataset.workoutRunDetail === 'true';
                const dismissingReview = event?.isTrusted === true && (ownReview || ownInfo)
                    && document.getElementById('workout')?.classList.contains('active') && location.hash === '#/workout'
                    && previous?.type === 'tab' && previous.id === 'workout'
                    && state?.rehabNav === true && state.mode === this.mode && state.navIndex === this.stack.length - 2
                    && state.type === previous.type && state.id === previous.id;
                if (!dismissingReview) {
                    workoutGuard.handleBackGuard?.();
                    writeNav('pushState', meta(top));
                    // The traversal already changed the hash. Keep a blocked
                    // Workout exit from being replayed by the app hash listener.
                    if (event?.isTrusted === true && top?.type === 'tab' && top.id === 'workout'
                        && document.getElementById('workout')?.classList.contains('active')) syncUrl();
                    return;
                }
            }
            if (!top || top === ROOT || (top.type === 'tab' && top.id === 'today' && this.stack.length <= 1)) {
                if (this.mode === 'pwa' || isStandaloneDisplay()) {
                    writeNav('pushState', { navRoot: true, mode: 'pwa' }, undefined, 0);
                }
                return;
            }
            const closed = top.close?.() !== false;
            if (closed) {
                this._handlingPop = true;
                setTimeout(() => { this._handlingPop = false; }, 0);
                this.stack.pop();
                writeNav('replaceState', meta(this.top()), undefined, Math.max(0, this.stack.length - 1));
                syncUrl();
            } else {
                writeNav('pushState', meta(top));
            }
        }
    };

    window.navStack = navStack;
})();
