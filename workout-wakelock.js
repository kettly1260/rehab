// @ts-nocheck
(function () {
    const errorBus = window.errorBus;
    const state = {
        sentinel: /** @type {any} */ (null),
        sentinelToken: null,
        runToken: null,
        warned: false,
        training: false,
        generation: 0,
        attempted: false,
        pending: null
    };

    function logOnce(msg) {
        if (state.warned) return;
        state.warned = true;
        try { console.info(msg); } catch {}
    }

    function renderStatus() {
        const btn = document.getElementById('wakeLockStatusButton');
        if (!btn) return;
        const active = isActive();
        btn.classList.toggle('hidden', !state.training && !active);
        btn.classList.toggle('is-active', active);
        const icon = btn.querySelector('.material-symbols-rounded');
        const glyph = active ? 'lock' : 'lock_open';
        if (icon && icon.textContent !== glyph) icon.textContent = glyph;
        const title = active ? '屏幕常亮中' : '屏幕常亮已释放，点击重新申请';
        if (btn.title !== title) btn.title = title;
    }

    function request(runToken = null, { automatic = false } = {}) {
        const currentToken = runToken != null ? runToken : (window.workout?._runToken ?? null);
        if (!state.training || state.runToken !== currentToken) {
            state.training = true;
            state.runToken = currentToken;
            state.generation++;
            state.attempted = false;
            state.pending = null;
            renderStatus();
        }
        if (state.pending) return state.pending;
        if (document.hidden || (automatic && state.attempted)) return Promise.resolve(isActive());
        state.attempted = true;
        const generation = state.generation;
        const pending = acquire(currentToken, generation).finally(() => {
            if (state.pending === pending) state.pending = null;
        });
        state.pending = pending;
        return pending;
    }

    async function acquire(currentToken, generation) {
        try {
            if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
                logOnce('[wakelock] Wake Lock API unavailable');
                renderStatus();
                return false;
            }
            if (state.sentinel) {
                if (currentToken == null || state.sentinelToken === currentToken) {
                    renderStatus();
                    return true;
                }
                const old = state.sentinel;
                state.sentinel = null;
                state.sentinelToken = null;
                try { await old?.release?.(); } catch {}
            }
            if (generation !== state.generation) return false;
            const sentinel = await navigator.wakeLock.request('screen');
            const isStale = !state.training || generation !== state.generation || (currentToken != null && (state.runToken !== currentToken || (window.workout?._runToken != null && window.workout._runToken !== currentToken)));
            if (isStale) {
                try { await sentinel?.release?.(); } catch {}
                return false;
            }
            state.sentinel = sentinel;
            state.sentinelToken = currentToken;
            const onRelease = () => {
                if (state.sentinel === sentinel) {
                    state.sentinel = null;
                    state.sentinelToken = null;
                    renderStatus();
                }
            };
            if (sentinel?.addEventListener) {
                sentinel.addEventListener('release', onRelease);
            } else if ('onrelease' in sentinel) {
                sentinel.onrelease = onRelease;
            }
            renderStatus();
            return true;
        } catch (e) {
            if (generation === state.generation) {
                state.sentinel = null;
                state.sentinelToken = null;
                renderStatus();
            }
            if (e?.name === 'NotAllowedError') {
                logOnce('[wakelock] Wake Lock permission denied');
            } else {
                try { errorBus?.report?.('wakelock', e); } catch {}
            }
            return false;
        }
    }

    async function release(runToken = null) {
        if (!state.training && !state.pending && !state.sentinel) return;
        const token = runToken != null ? runToken : (window.workout?._runToken ?? null);
        if (typeof token === 'number' && typeof state.runToken === 'number' && token < state.runToken) {
            return;
        }
        state.training = false;
        state.runToken = null;
        state.generation++;
        state.attempted = false;
        state.pending = null;
        const s = state.sentinel;
        state.sentinel = null;
        state.sentinelToken = null;
        renderStatus();
        if (!s?.release) return;
        try { await s.release(); } catch (e) {
            if (e?.name === 'NotAllowedError') {
                logOnce('[wakelock] Wake Lock permission denied');
            } else {
                try { errorBus?.report?.('wakelock', e); } catch {}
            }
        }
    }

    function isActive() {
        return !!state.sentinel;
    }

    document.addEventListener('visibilitychange', () => {
        if (!state.training) return;
        if (!document.hidden) request(window.workout?._runToken ?? null);
    });

    window.addEventListener('workout:state', (e) => {
        const d = e?.detail || {};
        const token = d.runToken ?? (window.workout?._runToken ?? null);
        if (d.status === 'playing') request(token, { automatic: true });
        if (d.status === 'paused') release(token);
        if (d.status === 'stopped' || d.status === 'idle') release(token);
    });

    window.workoutWakeLock = { request, release, isActive, renderStatus };
})();
