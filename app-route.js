// @ts-nocheck
(function () {
    const TOP_LEVEL = ['today', 'workout', 'records', 'ai-coach', 'profile'];
    const HEALTH_VIEWS = ['overview', 'diet', 'weight', 'training', 'calendar'];
    const PROFILE_VIEWS = ['home', 'library', 'weightloss', 'ai', 'sync', 'experiments'];
    const ADVICE_RANGES = ['today', 'week', 'month', 'all'];

    function normalizePage(value) {
        const raw = String(value || '').trim();
        const page = ({ ai: 'ai-coach', advice: 'ai-coach', me: 'profile', training: 'workout' })[raw] || raw;
        return TOP_LEVEL.includes(page) ? page : 'today';
    }

    function parseHash(hash) {
        const raw = String(hash || '').replace(/^#/, '').replace(/^!/, '').replace(/^\/?/, '');
        const [pathPart, queryPart = ''] = raw.split('?');
        const parts = pathPart.split('/').map((v) => {
            try { return decodeURIComponent(v.trim()); } catch { return v.trim(); }
        }).filter(Boolean);
        const page = normalizePage(parts[0] || 'today');
        const query = new URLSearchParams(queryPart);
        const route = { page };

        if (page === 'ai-coach') {
            route.view = 'advice';
            const range = query.get('range') || parts[2] || '';
            if (ADVICE_RANGES.includes(range)) route.adviceRange = range;
            return route;
        }
        const view = parts[1] || query.get('view') || '';
        if (page === 'records' && HEALTH_VIEWS.includes(view)) route.healthView = view;
        if (page === 'profile' && PROFILE_VIEWS.includes(view)) route.routineView = view;
        return route;
    }

    function serializeRoute(route = {}) {
        const page = normalizePage(route.page);
        if (page === 'ai-coach') {
            return '/ai/advice' + (ADVICE_RANGES.includes(route.adviceRange) && route.adviceRange !== 'today' ? '?range=' + route.adviceRange : '');
        }
        const sub = page === 'records'
            ? (HEALTH_VIEWS.includes(route.healthView) && route.healthView !== 'overview' ? route.healthView : '')
            : page === 'profile'
                ? (PROFILE_VIEWS.includes(route.routineView) && route.routineView !== 'home' ? route.routineView : '')
                : '';
        return '/' + page + (sub ? '/' + sub : '');
    }

    function currentRouteFromState() {
        const data = window.data || {};
        const page = normalizePage(data._activePageId || document.querySelector('.page.active')?.id || 'today');
        return {
            page,
            healthView: data.healthView,
            routineView: data.routineView,
            adviceRange: data.adviceRange
        };
    }

    function replaceHash(path) {
        const next = '#' + path;
        if (window.location.hash === next) return;
        try { history.replaceState(history.state, '', next); }
        catch { window.location.hash = path; }
    }

    const appRoute = {
        _applying: false,
        _applyingToken: 0,
        _intentToken: 0,
        parseHash,
        serializeRoute,

        beginNavigation() {
            this._intentToken += 1;
            return this._intentToken;
        },

        isApplying() {
            return !!this._applying && this._applyingToken === this._intentToken;
        },

        syncFromState() {
            if (this.isApplying()) return;
            replaceHash(serializeRoute(currentRouteFromState()));
        },

        async apply(route, options = {}) {
            const d = window.data;
            if (!window.ui || !d) return;
            if (window.closeTidePlanStudioBeforeRouting && !await window.closeTidePlanStudioBeforeRouting()) return false;
            const intentToken = options.intentToken ?? this.beginNavigation();
            const navigationToken = window.ui.beginNavigation?.();
            const next = route || parseHash(window.location.hash);
            const page = normalizePage(next.page);
            const nav = document.querySelectorAll('.nav-item')[Math.max(0, TOP_LEVEL.indexOf(page))];
            this._applying = true;
            this._applyingToken = intentToken;
            const isStale = () => intentToken !== this._intentToken || (navigationToken != null && !window.ui.isCurrentNavigation?.(navigationToken));
            try {
                // FIND-08
                const prevAdvice = d.adviceRange;
                const stagedHealth = page === 'records' ? (next.healthView || 'overview') : null;
                const stagedRoutine = page === 'profile' ? (next.routineView || 'home') : null;
                const stagedAdvice = page === 'ai-coach' ? (next.adviceRange || 'today') : null;
                // FIND-09
                if (!options.preserveModal) d._closeActiveModalInternal?.();
                const activated = await window.ui._activateTab(page, nav, { preserveSubroute: true, navigationToken });
                if (isStale() || activated === false) return false;
                if (stagedHealth != null) window.data.healthView = stagedHealth;
                if (stagedRoutine != null) d.routineView = stagedRoutine;
                if (stagedAdvice != null) d.adviceRange = stagedAdvice;
                if (page === 'today') window.navStack?.resetToRoot?.();
                else window.navStack?.replaceTopOrPushTab?.(page);
                if (page === 'profile') {
                    d.syncRoutineSubpageNav?.(d.routineView || 'home');
                    d.renderProfilePage?.();
                } else if (page === 'records') {
                    d.syncHealthSubtabNav?.(d.healthView || 'overview');
                    d.syncRecordsRouteDom?.();
                } else if (page === 'ai-coach' && prevAdvice !== d.adviceRange) {
                    d.renderAiCoachPage?.();
                }
            } finally {
                if (this._applyingToken === intentToken) this._applying = false;
            }
            if (isStale()) return false;
            this.syncFromState();
            return true;
        },

        async applyCurrent() {
            await this.apply(parseHash(window.location.hash));
        },

        async openProviderSettings() {
            if (!(await this.apply({ page: 'profile', routineView: 'ai' }))) return false;
            const profile = document.getElementById('profile');
            const root = document.getElementById('profileTideRoot');
            if (!profile?.classList.contains('active') || !root) return false;
            const handled = !root.dispatchEvent(new CustomEvent('rehab:profile-open-detail', {
                cancelable: true, detail: { id: 'ai-providers' }
            }));
            if (!handled) window.toast?.show?.('供应商设置暂时无法打开，请从「我的」重试。', 'info');
            return handled;
        },

        init() {
            if (!window.location.hash) replaceHash('/today');
            window.addEventListener('hashchange', () => {
                if (window.navStack?._suppress || window.navStack?._handlingPop) return;
                this.applyCurrent();
            });
        }
    };

    window.appRoute = appRoute;
})();
