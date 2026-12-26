// @ts-nocheck
(function () {
    function renderPlainText(text = '') {
        const safe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return safe(String(text || '')).replace(/\n/g, '<br>');
    }

    const maxLiveChunk = 96;
    const smallBacklog = 64;
    function createScheduler() {
        let mode = 'live', chunkPerFrame = 8, scheduled = false, lastFrame = null;
        return {
            setMode(next) { mode = next; lastFrame = null; },
            getMode() { return mode; },
            setChunkPerFrame(n) { chunkPerFrame = Math.max(1, Math.min(maxLiveChunk, Math.floor(Number(n) || 8))); },
            tick(bufferLen, now) {
                if (mode === 'paused') return 0;
                if (mode === 'fast') return bufferLen;
                const elapsed = lastFrame === null || !Number.isFinite(now) ? 1000 / 60 : Math.max(8, Math.min(33, now - lastFrame));
                lastFrame = Number.isFinite(now) ? now : null;
                const budget = bufferLen <= smallBacklog ? chunkPerFrame : Math.max(chunkPerFrame, Math.ceil(bufferLen * elapsed / 250));
                return Math.min(bufferLen, maxLiveChunk, budget);
            },
            schedule(fn) {
                if (scheduled) return;
                scheduled = true;
                requestAnimationFrame(now => { scheduled = false; fn(now); });
            }
        };
    }

    const highSurrogate = code => code >= 0xD800 && code <= 0xDBFF;
    const lowSurrogate = code => code >= 0xDC00 && code <= 0xDFFF;
    const completePrefix = text => text.length - Number(highSurrogate(text.charCodeAt(text.length - 1)));
    const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    // Examine only the small reveal window plus known look-ahead, never the
    // entire growing answer. Exceptionally long clusters make code-point
    // progress under the cap. A future chunk may extend the last grapheme.
    function liveChunkSize(buffer, budget) {
        const available = completePrefix(buffer);
        let n = Math.min(available, budget);
        if (n > 0 && highSurrogate(buffer.charCodeAt(n - 1)) && lowSurrogate(buffer.charCodeAt(n))) n = n === 1 ? 2 : n - 1;
        if (n > 0 && n < available && graphemes) {
            const look = buffer.slice(0, Math.min(available, n + 32));
            const cluster = graphemes.segment(look).containing(n - 1);
            const end = cluster && cluster.index + cluster.segment.length;
            if (end > n) {
                if (cluster.index > 0) n = cluster.index;
                else if (end <= maxLiveChunk && (end < look.length || look.length === available)) n = end;
            }
        }
        return n;
    }

    function pendingAccumulatedSuffix(state, accumulated) {
        const target = String(accumulated || '');
        const shown = String(state?.shown || '');
        const buffer = String(state?.buffer || '');
        const expected = shown + buffer;
        return target.startsWith(expected) ? target.slice(expected.length) : null;
    }

    function create(target, opts = {}) {
        const scheduler = createScheduler();
        scheduler.setChunkPerFrame(opts.chunkPerFrame);
        const render = typeof opts.renderMarkdown === 'function'
            ? (text) => String(opts.renderMarkdown(text) || '')
            : renderPlainText;
        const state = {
            buffer: '',
            shown: '',
            committedText: '',
            committedHtml: '',
            tail: '',
            tailRendered: '',
            destroyed: false,
            autoScroll: false
        };
        let stableEl = null;
        let tailEl = null;
        const animatedTokens = new WeakSet();

        function ensureNodes() {
            if (stableEl && tailEl && stableEl.isConnected && tailEl.isConnected) return;
            target.innerHTML = '';
            stableEl = document.createElement('span');
            stableEl.setAttribute('data-stream', 'stable');
            tailEl = document.createElement('span');
            tailEl.setAttribute('data-stream', 'tail');
            tailEl.setAttribute('data-no-stream-cursor', '');
            target.append(stableEl, tailEl);
        }

        function stableBoundary(text) {
            const value = String(text || '');
            let inCode = false;
            let boundary = 0;
            const lines = value.split('\n');
            let pos = 0;
            lines.forEach(line => {
                const end = pos + line.length + 1;
                if (line.trim().startsWith('```')) inCode = !inCode;
                if (!inCode && !line.trim()) boundary = end;
                pos = end;
            });
            return Math.max(0, Math.min(boundary, value.length));
        }

        function animateTokens(root) {
            root.querySelectorAll('p, li, h1, h2, h3').forEach(el => {
                if (animatedTokens.has(el)) return;
                animatedTokens.add(el);
                el.classList.add('m3e-token-in');
            });
        }

        function renderTail() {
            ensureNodes();
            if (!state.tail) {
                if (state.tailRendered) {
                    tailEl.innerHTML = '';
                    state.tailRendered = '';
                }
                return;
            }
            const nextHtml = render(state.tail);
            if (nextHtml === state.tailRendered) return;
            const shouldAnimate = !state.tailRendered;
            tailEl.innerHTML = nextHtml;
            state.tailRendered = nextHtml;
            if (shouldAnimate) animateTokens(tailEl);
        }

        function commitStable() {
            const boundary = stableBoundary(state.shown);
            if (boundary <= state.committedText.length) return;
            const stableText = state.shown.slice(state.committedText.length, boundary);
            if (!stableText) return;
            ensureNodes();
            const chunk = document.createElement('span');
            chunk.setAttribute('data-stream', 'committed');
            chunk.innerHTML = render(stableText);
            animateTokens(chunk);
            stableEl.appendChild(chunk);
            state.committedText = state.shown.slice(0, boundary);
            state.committedHtml = stableEl.innerHTML;
        }

        function emit(detail) {
            try { window.dispatchEvent(new CustomEvent('advice:render-state', { detail })); } catch {}
        }

        function renderFrame(now) {
            if (state.destroyed) return;
            const fast = scheduler.getMode() === 'fast';
            const budget = scheduler.tick(state.buffer.length, now);
            const n = fast ? budget : liveChunkSize(state.buffer, budget);
            if (n <= 0) {
                if (fast) finishFast();
                return;
            }
            const chunk = state.buffer.slice(0, n);
            state.buffer = state.buffer.slice(n);
            state.shown += chunk;
            const anchor = opts.beforeRender?.();
            ensureNodes();
            commitStable();
            state.tail = state.shown.slice(state.committedText.length);
            renderTail();
            opts.afterRender?.(anchor);
            if (fast) finishFast();
            if (state.buffer.length) scheduler.schedule(renderFrame);
        }

        function enqueue(chunk) {
            if (state.destroyed) return;
            state.buffer += String(chunk || '');
            scheduler.schedule(renderFrame);
        }

        function seed(text) {
            if (state.destroyed) return;
            const incoming = String(text || ''), boundary = completePrefix(incoming);
            state.shown = incoming.slice(0, boundary);
            state.buffer = incoming.slice(boundary);
            state.committedText = '';
            state.committedHtml = '';
            state.tail = state.shown;
            state.tailRendered = '';
            const anchor = opts.beforeRender?.();
            stableEl = null;
            tailEl = null;
            ensureNodes();
            renderTail();
            opts.afterRender?.(anchor);
        }

        function pause(reason = 'manual') {
            scheduler.setMode('paused');
            emit({ mode: 'paused', reason, bufferedChars: state.buffer.length });
        }

        function resume() {
            scheduler.setMode('live');
            emit({ mode: 'live', bufferedChars: state.buffer.length });
            scheduler.schedule(renderFrame);
        }

        function finishFast() {
            scheduler.setMode('live');
            emit({ mode: 'live', bufferedChars: state.buffer.length });
        }

        function flushAll() {
            scheduler.setMode('fast');
            emit({ mode: 'fast', bufferedChars: state.buffer.length });
            scheduler.schedule(renderFrame);
        }

        function destroy() {
            state.destroyed = true;
        }

        return { enqueue, seed, pause, resume, flushAll, destroy, getState: () => ({ ...state, mode: scheduler.getMode() }) };
    }

    window.adviceStreamRenderer = { create, pendingAccumulatedSuffix };
})();
