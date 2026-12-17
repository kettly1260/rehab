const WIDE = '(min-width: 1024px)';
const icon = glyph => `<span class="material-symbols-rounded" aria-hidden="true">${glyph}</span>`;

export function createTideCoachLayout(root, data, scope, host) {
    const doc = root.ownerDocument;
    const inactiveTitle = root.querySelector(':scope > #aiCoachPageTitle');
    const content = root.querySelector('#aiCoachContent');
    const make = (tag, className, html) => {
        const node = doc.createElement(tag);
        node.className = className;
        if (html) node.innerHTML = html;
        return node;
    };
    const bar = make('header', 'tc-bar v7-soft-glass', `
        <strong id="aiCoachPageTitle" role="heading" aria-level="1">AI 教练</strong>
        <div class="tc-bar-actions">
            <button class="tc-pill" data-tc-action="search" type="button" aria-label="搜历史" aria-controls="tc-history" aria-expanded="false">${icon('search')}<span>搜历史</span></button>
            <button class="tc-pill" data-tc-action="context" type="button" aria-label="上下文与分析依据" aria-controls="tc-evidence" aria-expanded="false">${icon('tune')}<span>自动</span></button>
            <button class="tc-pill tc-more-trigger" data-tc-action="more" type="button" aria-label="更多操作" aria-controls="tc-more" aria-expanded="false">${icon('more_vert')}</button>
        </div>
        <div class="tc-float-menu" id="tc-more" hidden>
            <button data-tc-action="latest" type="button">回到最新</button>
            <button data-tc-action="regenerate" type="button">重新生成最近回复</button>
            <button data-tc-action="clear" type="button">清空对话</button>
        </div>`);
    const history = make('aside', 'tc-history v7-soft-glass', '<strong>对话历史</strong><small>仅查本地，不会触发 AI 联网</small><div class="tc-filters"></div>');
    history.id = 'tc-history';
    history.setAttribute('aria-label', '对话历史与检索');
    const evidence = make('aside', 'tc-evidence', `
        <div class="tc-evidence-tabs" role="group" aria-label="依据类型">
            <button class="tc-pill" data-tc-action="context" type="button" aria-pressed="true">发送前依据</button>
            <button class="tc-pill" data-tc-action="evidence" type="button" aria-pressed="false">回答证据</button>
        </div>
        <div class="tc-evidence-preview"><button class="tc-pill" data-tc-action="context" type="button">查看预估依据</button></div>
        <div class="tc-evidence-answer" hidden><strong>最近一条回答的依据</strong><p></p><button class="tc-pill" data-tc-action="latest" type="button">回到对话查看</button></div>`);
    evidence.id = 'tc-evidence';
    evidence.setAttribute('aria-label', '上下文与证据检查');
    const more = bar.querySelector('#tc-more');
    const moreButton = bar.querySelector('.tc-more-trigger');
    const contextButton = bar.querySelector('[data-tc-action="context"]');
    const searchButton = bar.querySelector('[data-tc-action="search"]');
    const preview = evidence.querySelector('.tc-evidence-preview');
    const previewButton = preview.firstElementChild;
    const answer = evidence.querySelector('.tc-evidence-answer');
    const tabs = evidence.querySelector('.tc-evidence-tabs');
    const filterContent = history.querySelector('.tc-filters');
    const divider = make('div', 'tc-divider', '<span></span>');
    const wide = host.matchMedia?.(WIDE);
    let page = null;
    let tools = null;
    let composer = null;
    let insightOpen = false;
    let inspectAnswer = false;
    let insightButton = null;
    let insight = null;
    if (wide?.matches && data) {
        data.adviceSearchOpen = true;
        data.adviceContextOpen = true;
    }
    inactiveTitle?.remove();
    root.dataset.tideCoach = 'true';

    const observer = typeof host.ResizeObserver === 'function' ? new host.ResizeObserver(([entry]) => {
        if (entry?.target !== composer) return;
        const size = entry.borderBoxSize?.[0]?.blockSize || entry.target.getBoundingClientRect().height;
        const value = `${Math.ceil(size)}px`;
        if (root.style.getPropertyValue('--tc-compose-size') !== value) root.style.setProperty('--tc-compose-size', value);
    }) : null;
    const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
    const closeMore = (restore = false) => {
        more.hidden = true;
        moreButton.setAttribute('aria-expanded', 'false');
        if (restore) moreButton.focus({ preventScroll: true });
    };
    const showInsights = open => {
        insightOpen = open;
        insight?.classList.toggle('expanded', open);
        insightButton?.setAttribute('aria-expanded', String(open));
    };

    function place(nextPage) {
        page = nextPage;
        const filter = page.querySelector('.advice-v6-filter-bar');
        const range = filter?.querySelector('.advice-range-tabs');
        const search = filter?.querySelector('.advice-search-panel');
        const context = filter?.querySelector('.advice-context-popover');
        const list = page.querySelector('[data-advice-virtual-list]');
        const quicks = page.querySelector('.advice-v6-suggestions-card');
        const latest = page.querySelector('#adviceNewMessageBtn');
        insight = page.querySelector('.ai-insight');
        composer = page.querySelector('.advice-composer-stack');
        filterContent.replaceChildren(...[range, search].filter(Boolean));
        preview.replaceChildren(context || previewButton);
        if (quicks) {
            more.querySelector('.advice-v6-suggestions-card')?.remove();
            quicks.open = false;
            more.append(quicks);
        }
        const heading = insight?.querySelector('.ai-insight-header');
        if (heading) {
            insightButton = make('button', 'ai-insight-header tc-insight-button');
            insightButton.type = 'button';
            insightButton.dataset.tcAction = 'insight';
            insightButton.append(...heading.childNodes);
            const source = insightButton.querySelector('.ai-insight-tag');
            if (source) insightButton.querySelector('.ai-avatar')?.after(source);
            heading.replaceWith(insightButton);
            showInsights(insightOpen);
        }
        if (list) {
            list.setAttribute('role', 'region');
            list.setAttribute('aria-label', '对话时间线');
        }
        tools = make('div', 'tc-composer-controls');
        if (composer) {
            const attach = composer.querySelector('#adviceAttachButton');
            if (attach) {
                attach.replaceChildren(make('span', 'tc-attach-glyph', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="m9 15 6.7-6.7a2.5 2.5 0 0 0-3.54-3.54L5.1 11.8a4.5 4.5 0 0 0 6.36 6.37l7.07-7.08"/></svg>'));
                attach.setAttribute('aria-label', '添加图片或文件附件');
                attach.title = '添加附件';
                tools.append(attach.closest('.advice-attach-actions') || attach);
            }
            const input = composer.querySelector('#advicePrompt');
            if (input) input.placeholder = '结合你的健康记录或康复处方提问…';
            composer.append(tools);
            if (latest) composer.prepend(latest);
            observer?.disconnect();
            observer?.observe(composer);
        }
        page.classList.add('tc-page');
        page.replaceChildren(...[bar, history, evidence, insight, divider, list, composer].filter(Boolean));
    }

    function refresh() {
        const nextPage = content?.querySelector('.advice-v6-page');
        if (!nextPage) return null;
        if (nextPage !== page) place(nextPage);
        const mode = { auto: '自动', light: '轻量', none: '仅提问' }[data?.adviceContextMode] || '自动';
        const dateScope = { week: '最近 7 天', month: '最近 30 天', all: '全部历史' }[data?.adviceRange];
        const day = data?.logicalDateKey?.();
        setText(divider.firstElementChild, data?.adviceSearchQuery ? '本地聊天搜索' : dateScope || (day ? `今天 · ${day}` : '今天'));
        const enabled = ['diet', 'training', 'weight', 'goal'].filter(key => data?.adviceContexts?.[key] !== false).length;
        setText(contextButton.lastElementChild, mode === '自动' && enabled < 4 ? `${enabled}/4` : mode);
        const hasSearch = Boolean(filterContent.querySelector('#adviceSearchInput'));
        root.classList.toggle('tc-has-search', hasSearch);
        root.classList.toggle('tc-has-context', preview.firstElementChild !== previewButton || inspectAnswer);
        searchButton.setAttribute('aria-expanded', String(hasSearch));
        contextButton.setAttribute('aria-expanded', String(preview.firstElementChild !== previewButton || inspectAnswer));
        const empty = page.querySelector('.advice-empty');
        if (empty && !data?.adviceSearchQuery && !empty.classList.contains('tc-welcome')) {
            empty.classList.add('tc-welcome');
            empty.innerHTML = `${icon('auto_awesome')}<h2>Rehab 个人健康教练</h2>
                <p>可以结合本机的训练、饮食、体重和康复处方提问。打开此页不会发送数据。</p>
                <button data-tc-action="start" type="button">怎样开始记录我的健康数据？ ${icon('chevron_right')}</button>
                <button data-tc-action="records" type="button">前往「记录」 ${icon('chevron_right')}</button>`;
        }
        return tools;
    }

    function showEvidence(answering) {
        inspectAnswer = answering;
        preview.hidden = answering;
        answer.hidden = !answering;
        tabs.firstElementChild.setAttribute('aria-pressed', String(!answering));
        tabs.lastElementChild.setAttribute('aria-pressed', String(answering));
        if (answering) {
            const rows = data?.db?.health?.aiAdviceChat || [];
            const recent = rows.findLast(row => row?.role === 'assistant' && !row.deleted && !row.pending && !row.error);
            const details = recent?.contextEvidence;
            const sourceCount = Array.isArray(recent?.searchEvidence) ? recent.searchEvidence.length : 0;
            setText(answer.querySelector('p'), recent
                ? [details?.rangeLabel, sourceCount ? `${sourceCount} 条已记录来源` : '没有联网来源', '完整依据随回答保留。'].filter(Boolean).join(' · ')
                : '还没有可查看的回答。');
        }
    }
    scope.listen(root, 'click', event => {
        const button = event.target?.closest?.('[data-tc-action]');
        if (!button || !root.contains(button)) return;
        const action = button.dataset.tcAction;
        if (action === 'insight') return showInsights(!insightOpen);
        if (action === 'more') {
            more.hidden = !more.hidden;
            moreButton.setAttribute('aria-expanded', String(!more.hidden));
            if (!more.hidden) more.querySelector('[data-tc-action]')?.focus({ preventScroll: true });
            return;
        }
        if (action === 'search') {
            if (!wide?.matches || !data?.adviceSearchOpen) data?.toggleAdviceSearch?.();
            // Reparent before focusing so a touch can open the keyboard on the actual field.
            refresh();
            if (wide?.matches || data?.adviceSearchOpen) root.querySelector('#adviceSearchInput')?.focus({ preventScroll: true });
            else searchButton.focus({ preventScroll: true });
            return;
        }
        if (action === 'context') {
            const viewingAnswer = inspectAnswer;
            showEvidence(false);
            if (!data?.adviceContextOpen || (!wide?.matches && !viewingAnswer)) data?.toggleAdviceContextPanel?.();
            refresh();
            if (!data?.adviceContextOpen) contextButton.focus({ preventScroll: true });
            return;
        }
        if (action === 'evidence') return showEvidence(true);
        closeMore(more.contains(button));
        if (action === 'latest') data?.scrollAdviceToLatest?.(true);
        if (action === 'regenerate') data?.regenerateAdvice?.();
        if (action === 'clear') data?.clearAdviceChat?.();
        if (action === 'start') data?.useAdvicePrompt?.('我刚使用 Rehab，应该从哪些健康记录开始？');
        if (action === 'records') host.ui?.tab?.('records', doc.querySelector('.nav-item[data-v7-page="records"]'));
    });
    scope.listen(doc, 'click', event => { if (!more.hidden && !bar.contains(event.target)) closeMore(); });
    scope.listen(root, 'keydown', event => {
        if (event.key === 'Escape' && !event.isComposing && !more.hidden) {
            event.preventDefault();
            closeMore(true);
        }
    });

    return {
        refresh,
        dispose() {
            observer?.disconnect();
            root.style.removeProperty('--tc-compose-size');
            delete root.dataset.tideCoach;
            root.classList.remove('tc-has-search', 'tc-has-context');
            content?.replaceChildren();
            if (inactiveTitle && content) content.before(inactiveTitle);
        }
    };
}
