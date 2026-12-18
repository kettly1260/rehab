const actions = [
    ['scrollAdviceToTop', 'vertical_align_top', '回到顶部'],
    ['scrollAdviceToPrevBubble', 'expand_less', '上一段对话'],
    ['scrollAdviceToNextBubble', 'expand_more', '下一段对话'],
    ['jumpAdviceToLatest', 'vertical_align_bottom', '回到最新']
];

/** A Tide jump rail; all scrolling and paused-stream handling stay with Advice. */
export function createTideJumps(root, data, scope, host, focusFallback) {
    const doc = root.ownerDocument;
    const rail = doc.createElement('div');
    rail.className = 'tc-composer-rail';
    const dock = doc.createElement('div');
    dock.className = 'tc-jump-dock';
    dock.setAttribute('role', 'group');
    dock.setAttribute('aria-label', '对话快速跳转');
    dock.hidden = true;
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
        scope.listen(button, 'click', () => data?.[method]?.());
    }
    let frame = 0;
    const refresh = () => {
        if (frame) return;
        frame = host.requestAnimationFrame(() => {
            frame = 0;
            const scroll = data?._adviceScrollContainer?.();
            const show = Boolean(rail.isConnected && scroll && root.classList.contains('active') && !data.adviceSearchQuery
                && scroll.scrollHeight - scroll.clientHeight > 120
                && (scroll.scrollTop > 90 || data._adviceUserScrollPaused)
                && root.querySelectorAll('.advice-bubble').length > 1);
            if (dock.hidden === !show) return;
            if (!show && dock.contains(doc.activeElement)) focusFallback();
            dock.hidden = !show;
        });
    };
    scope.listen(host, 'scroll', refresh, { capture: true, passive: true });
    scope.listen(host, 'resize', refresh);
    scope.add(() => { if (frame) host.cancelAnimationFrame(frame); });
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
        ['left', 'tc-history', '对话历史边栏', left],
        ['right', 'tc-evidence', '依据检查边栏', bar.querySelector('.tc-bar-actions')]
    ];
    const openers = {};
    for (const [side, id, label, target] of sides) {
        const trigger = doc.createElement('button'), symbol = doc.createElement('span');
        const folded = `tc-${side}-folded`;
        trigger.className = 'tc-pill tc-desktop-rail';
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
                bar.querySelector(`[data-tc-action="${side === 'left' ? 'search' : 'context'}"]`)
                    ?.setAttribute('aria-expanded', String(visible));
            };
            if (data?.preserveAdviceScroll) data.preserveAdviceScroll(layout);
            else layout();
        };
        openers[side] = () => show(true);
        scope.listen(trigger, 'click', () => show(root.classList.contains(folded)));
        scope.add(() => root.classList.remove(folded));
    }
    return openers;
}
