const actions = [
    ['scrollAdviceToTop', 'vertical_align_top', '回到顶部'],
    ['scrollAdviceToPrevBubble', 'expand_less', '上一段对话'],
    ['scrollAdviceToNextBubble', 'expand_more', '下一段对话'],
    ['jumpAdviceToLatest', 'vertical_align_bottom', '回到最新']
];

/** Navigate the mounted conversation, asking its repository for the adjacent page at a boundary. */
export async function runTideConversationJump(root, data, method) {
    const sessions = data?._coachSessions;
    if (!sessions || !root.querySelector('.tc-session-timeline')) return data?.[method]?.();
    if (method === 'scrollAdviceToTop') return sessions.toOldest?.();
    if (method === 'jumpAdviceToLatest') return data?.jumpAdviceToLatest?.() ?? sessions.toLatest?.();
    data?.pauseStreamForScroll?.();

    const backwards = method === 'scrollAdviceToPrevBubble';
    const direction = backwards ? 'older' : 'newer';
    const sessionId = sessions.currentSessionId();
    const current = () => root.classList.contains('active') &&
        data._coachSessions === sessions && sessionId === sessions.currentSessionId();
    const step = () => {
        const scroll = data._adviceScrollContainer?.();
        const list = root.querySelector('.tc-session-timeline');
        if (!scroll || !list) return false;
        const doc = root.ownerDocument;
        const isDocument = scroll === doc.scrollingElement;
        const viewportTop = isDocument ? 0 : scroll.getBoundingClientRect().top + scroll.clientTop;
        const stickyBottom = root.querySelector('.tc-bar')?.getBoundingClientRect().bottom ?? viewportTop;
        const top = Math.max(viewportTop, stickyBottom) + 8;
        const y = data._adviceCurrentScrollY?.(scroll) ?? scroll.scrollTop;
        const max = data._adviceMaxScrollY?.(scroll) ?? scroll.scrollHeight - scroll.clientHeight;
        const user = list.querySelectorAll('.tc-message-row .advice-bubble.user');
        const bubbles = Array.from(user.length ? user : list.querySelectorAll('.tc-message-row .advice-bubble'));
        if (backwards) bubbles.reverse();
        for (const bubble of bubbles) {
            const rect = bubble.getBoundingClientRect();
            if (!rect.height) continue;
            const offset = rect.top - top;
            if (backwards ? offset >= -8 : offset <= 8) continue;
            const target = Math.max(0, Math.min(max, y + offset));
            if (Math.abs(target - y) <= 2) continue;
            data._adviceSetScrollY?.(scroll, target, false);
            return true;
        }
        return false;
    };
    if (step()) return true;
    const edge = backwards ? '.tc-page-older:not([hidden])' : '.tc-page-newer:not([hidden])';
    if (root.querySelector(edge) && await sessions.page?.(direction) && current()) return step();
    return false;
}

/** A Tide jump rail with native paged navigation and a legacy fallback. */
export function createTideJumps(root, data, scope, host, focusFallback) {
    const doc = root.ownerDocument;
    const rail = doc.createElement('div');
    rail.className = 'tc-composer-rail';
    const dock = doc.createElement('div');
    dock.className = 'tc-jump-dock';
    dock.setAttribute('role', 'group');
    dock.setAttribute('aria-label', '对话快速跳转');
    dock.hidden = true;
    let navigating = false;
    for (const [method, glyph, label] of actions) {
        const button = doc.createElement('button'), symbol = doc.createElement('span');
        button.type = 'button';
        button.title = label;
        button.setAttribute('aria-label', label);
        symbol.className = 'material-symbols-rounded';
        symbol.textContent = glyph;
        symbol.setAttribute('aria-hidden', 'true');
        button.append(symbol);
        dock.append(button);
        scope.listen(button, 'click', () => {
            if (navigating) return;
            navigating = true;
            void runTideConversationJump(root, data, method).catch(() => {})
                .finally(() => { navigating = false; refresh(); });
        });
    }
    let frame = 0;
    const refresh = () => {
        if (frame) return;
        frame = host.requestAnimationFrame(() => {
            frame = 0;
            const scroll = data?._adviceScrollContainer?.();
            const paged = root.querySelector('.tc-session-timeline');
            const hasPage = root.querySelector('.tc-page-older:not([hidden]), .tc-page-newer:not([hidden])');
            const show = Boolean(rail.isConnected && scroll && root.classList.contains('active') && !data.adviceSearchQuery
                && (paged ? hasPage || (scroll.scrollHeight - scroll.clientHeight > 4 && scroll.scrollTop > 2 &&
                    paged.querySelector('.advice-bubble')) : scroll.scrollHeight - scroll.clientHeight > 120 &&
                    (scroll.scrollTop > 90 || data._adviceUserScrollPaused) && root.querySelectorAll('.advice-bubble').length > 1));
            if (dock.hidden === !show) return;
            if (!show && dock.contains(doc.activeElement)) focusFallback();
            dock.hidden = !show;
        });
    };
    scope.listen(host, 'scroll', refresh, { capture: true, passive: true });
    scope.listen(host, 'resize', refresh);
    const observer = typeof host.MutationObserver === 'function' ? new host.MutationObserver(refresh) : null;
    observer?.observe(root, { childList: true, subtree: true });
    scope.add(() => { observer?.disconnect(); if (frame) host.cancelAnimationFrame(frame); });
    return { refresh, mount(composer, latest) {
        if (latest) latest.textContent = '↓ 有新内容 · 回到最新';
        rail.replaceChildren(...(latest ? [latest, dock] : [dock]));
        composer.prepend(rail);
    } };
}

/** Desktop rails collapse in place, retaining the actual search/inspector DOM. */
export function createTideRailToggles(root, bar, data, scope) {
    const doc = root.ownerDocument;
    const left = doc.createElement('span');
    left.className = 'tc-bar-left';
    left.append(bar.firstElementChild);
    bar.prepend(left);
    const sides = [
        ['left', 'tc-history', '会话管理', left],
        ['right', 'tc-evidence', '依据检查边栏', bar.querySelector('.tc-bar-actions')]
    ];
    const openers = {};
    for (const [side, id, label, target] of sides) {
        const trigger = doc.createElement('button'), symbol = doc.createElement('span');
        const folded = `tc-${side}-folded`;
        trigger.className = 'tc-pill tc-desktop-rail' + (side === 'left' ? ' tc-session-trigger' : '');
        if (side === 'left') { trigger.dataset.tcAction = 'sessions'; trigger.title = label; }
        trigger.type = 'button';
        trigger.setAttribute('aria-controls', id);
        trigger.setAttribute('aria-expanded', 'true');
        trigger.setAttribute('aria-label', label);
        symbol.className = 'tc-rail-glyph';
        symbol.setAttribute('aria-hidden', 'true');
        trigger.append(symbol);
        if (side === 'left') target.prepend(trigger);
        else target.append(trigger);
        const show = visible => {
            if (root.classList.contains(folded) !== visible) return;
            const layout = () => {
                root.classList.toggle(folded, !visible);
                trigger.setAttribute('aria-expanded', String(visible));
                bar.querySelector(`[data-tc-action="${side === 'left' ? 'sessions' : 'context'}"]`)
                    ?.setAttribute('aria-expanded', String(visible));
            };
            if (data?.preserveAdviceScroll) data.preserveAdviceScroll(layout);
            else layout();
        };
        openers[side] = () => show(true);
        if (side === 'left') openers.toggleLeft = () => show(root.classList.contains(folded));
        else scope.listen(trigger, 'click', () => show(root.classList.contains(folded)));
        scope.add(() => root.classList.remove(folded));
    }
    return openers;
}
