import { mountComposerViewport } from './composer-viewport.js';
import { createTideConversations } from './tide-conversations.js';
import { createTideHistory } from './tide-history.js';
import { createTideEvidence } from './tide-evidence.js';
import { createTideJumps, createTideRailToggles } from './tide-jumps.js';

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
    const bar = make('header', 'tc-bar', `
        <strong id="aiCoachPageTitle" role="heading" aria-level="1">AI 教练</strong>
        <div class="tc-bar-actions">
            <button class="tc-pill" data-tc-action="search" type="button" aria-label="搜历史" aria-controls="tc-search-drawer" aria-haspopup="dialog" aria-expanded="false">${icon('search')}<span>搜索</span></button>
            <button class="tc-pill" data-tc-action="context" type="button" aria-label="上下文与分析依据">${icon('tune')}<span>自动</span></button>
            <button class="tc-pill tc-more-trigger" data-tc-action="more" type="button" aria-label="更多操作" aria-controls="tc-more" aria-expanded="false">${icon('more_vert')}</button>
        </div>
        <div class="tc-float-menu" id="tc-more" hidden>
            <button data-tc-action="latest" type="button">回到最新</button>
            <button data-tc-action="regenerate" type="button">重新生成最近回复</button>
            <button data-tc-action="providers" type="button">供应商设置</button>
        </div>`);
    const wide = host.matchMedia?.('(min-width: 1024px)') || { matches: false };
    const conversations = createTideConversations(root, data, host);
    data._coachSessions = conversations;
    mountComposerViewport(root, data, scope, host);
    data.adviceRange = 'all';
    const historyView = createTideHistory(doc, data, wide, conversations);
    const historyDrawer = make('dialog', 'tc-conversations-drawer',
        '<header><strong id="tc-conversations-label">历史会话</strong><button class="tc-pill" type="button" data-tc-action="close-history">关闭</button></header>');
    historyDrawer.id = 'tc-conversations-drawer';
    historyDrawer.setAttribute('aria-labelledby', 'tc-conversations-label');
    const searchDrawer = make('dialog', 'tc-conversations-drawer tc-search-drawer',
        '<header><strong id="tc-search-label">搜索聊天记录</strong><button class="tc-pill" type="button" data-tc-action="close-search" aria-label="关闭搜索">关闭</button></header>');
    searchDrawer.id = 'tc-search-drawer';
    searchDrawer.setAttribute('aria-labelledby', 'tc-search-label');
    searchDrawer.append(historyView.searchSection);
    root.append(historyDrawer, searchDrawer);
    let searchFocus = null;
    const closeHistory = (restore = true) => {
        if (!historyDrawer.open) return true;
        historyDrawer.close();
        if (restore && !scope.disposed) focus(bar.querySelector('[data-tc-action="sessions"]'));
        if (!scope.disposed) refresh();
        return true;
    };
    const closeSearch = () => {
        if (!searchDrawer.open) return true;
        searchDrawer.close();
        historyView.clearSearch();
        if (!scope.disposed) { focus(searchFocus?.isConnected ? searchFocus : searchButton); refresh(); }
        searchFocus = null;
        return true;
    };
    const requestHistoryClose = () => { if (!host.navStack?.requestClose?.('modal', historyDrawer.id)) closeHistory(); };
    const requestSearchClose = () => { if (!host.navStack?.requestClose?.('modal', searchDrawer.id)) closeSearch(); };
    historyView.onSessionDone(() => { if (!wide.matches) requestHistoryClose(); });
    historyView.onSearchDone(() => { searchFocus = conversations.focusTarget?.(); requestSearchClose(); });
    scope.listen(historyDrawer, 'cancel', event => { event.preventDefault(); requestHistoryClose(); });
    scope.listen(searchDrawer, 'cancel', event => { event.preventDefault(); requestSearchClose(); });
    const history = historyView.section;
    const evidence = make('aside', 'tc-evidence', `
        <div class="tc-evidence-tabs" role="group" aria-label="依据类型">
            <button class="tc-pill" data-tc-action="preview" type="button" aria-pressed="true">发送前依据</button>
            <button class="tc-pill" data-tc-action="evidence" type="button" aria-pressed="false">回答证据</button>
        </div>
        <div class="tc-evidence-preview coCtxStack"></div>
        <div class="tc-evidence-answer coCtxStack" hidden></div>`);
    evidence.id = 'tc-evidence';
    evidence.setAttribute('aria-label', '上下文与证据检查');
    const drawer = make('dialog', 'tc-context-drawer', `
        <div class="tc-drawer-handle" aria-hidden="true"><span></span></div>
        <header class="tc-drawer-head"><h2 id="tc-context-title">本次分析依据与上下文管理</h2>
        <button class="tc-pill" data-tc-action="close-context" type="button" aria-label="关闭分析依据" autofocus>${icon('close')}</button></header>`);
    drawer.id = 'tc-context-drawer';
    drawer.setAttribute('aria-labelledby', 'tc-context-title');
    root.append(drawer);
    const more = bar.querySelector('#tc-more');
    const moreButton = bar.querySelector('.tc-more-trigger');
    const contextButton = bar.querySelector('[data-tc-action="context"]');
    const searchButton = bar.querySelector('[data-tc-action="search"]');
    const preview = evidence.querySelector('.tc-evidence-preview');
    const answer = evidence.querySelector('.tc-evidence-answer');
    const drawerTitle = drawer.querySelector('h2');
    const details = createTideEvidence(root, data);
    const tabs = evidence.querySelector('.tc-evidence-tabs');
    const divider = make('div', 'tc-divider', '<span></span>');
    const jumps = createTideJumps(root, data, scope, host, () => focus(searchButton));
    const rails = createTideRailToggles(root, bar, data, scope);
    let page = null;
    let tools = null;
    let composer = null;
    let insightOpen = false;
    let insightButton = null;
    let insight = null;
    let lastAnswer;
    let previewTimer;
    let drawerTrigger;
    if (wide?.matches && data) {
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
    const focus = node => node?.focus({ preventScroll: true });
    const closeMore = (restore = false) => {
        more.hidden = true;
        moreButton.setAttribute('aria-expanded', 'false');
        if (restore) focus(moreButton);
    };
    const showInsights = open => {
        insightOpen = open;
        insight?.classList.toggle('expanded', open);
        insightButton?.setAttribute('aria-expanded', String(open));
    };

    const previewVisible = () => (wide.matches || drawer.open) && !preview.hidden;
    function renderPreview(key = '') {
        if (!previewVisible()) return;
        const manage = () => {
            const open = () => { if (!scope.disposed) void data?._tideOpenPromptProfile?.(); };
            if (!drawer.open) return open();
            drawer.addEventListener('close', open, { once: true });
            requestContextClose();
        };
        preview.replaceChildren(...details.preview(renderPreview, manage));
        if (key) focus(preview.querySelector('[data-ctx-value="' + host.CSS.escape(key) + '"]'));
    }
    function renderAnswer() {
        const selected = details.currentAnswer();
        if (selected === lastAnswer && answer.firstChild) return;
        lastAnswer = selected;
        answer.replaceChildren(...details.answer(selected));
    }

    function place(nextPage) {
        page = nextPage;
        const list = page.querySelector('[data-advice-virtual-list]');
        const quicks = page.querySelector('.advice-v6-suggestions-card');
        const latest = page.querySelector('#adviceNewMessageBtn');
        insight = page.querySelector('.ai-insight');
        composer = page.querySelector('.advice-composer-stack');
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
            list.setAttribute('tabindex', '0');
        }
        tools = make('div', 'tc-composer-controls');
        if (composer) {
            const attach = composer.querySelector('#adviceAttachButton');
            if (attach) {
                const glyph = make('span', 'tc-attach-glyph');
                glyph.setAttribute('aria-hidden', 'true');
                attach.replaceChildren(glyph);
                attach.setAttribute('aria-label', '添加图片或文件附件');
                attach.title = '添加附件';
                tools.append(attach.closest('.advice-attach-actions') || attach);
            }
            const input = composer.querySelector('#advicePrompt');
            if (input) {
                input.placeholder = '结合你的健康记录或康复处方提问…';
                const draft = data.restoreAdviceDraft?.() || '';
                if (input.value !== draft) {
                    input.value = draft;
                    data.onAdvicePromptInput?.(input);
                }
            }
            composer.append(tools);
            jumps.mount(composer, latest);
            observer?.disconnect();
            observer?.observe(composer);
        }
        page.classList.add('tc-page');
        page.replaceChildren(...[bar, wide?.matches && history, wide?.matches && evidence, insight, divider, list, composer].filter(Boolean));
        if (!wide.matches && history.parentElement !== historyDrawer) historyDrawer.append(history);
        void conversations.refresh(list);
        void conversations.updateSessions();
        if (!wide?.matches && evidence.parentElement !== drawer) drawer.append(evidence);
    }

    function refresh() {
        const nextPage = content?.querySelector('.advice-v6-page');
        if (!nextPage) return null;
        if (nextPage !== page) place(nextPage);
        const mode = { auto: '自动', light: '轻量', none: '仅提问' }[data?.adviceContextMode] || '自动';
        setText(divider.firstElementChild, conversations.sessionLabel());
        const enabled = ['diet', 'training', 'weight', 'goal'].filter(key => data?.adviceContexts?.[key] !== false).length;
        setText(contextButton.lastElementChild, mode === '自动' && enabled < 4 ? `${enabled}/4` : mode);
        if (!wide.matches && history.parentElement !== historyDrawer) historyDrawer.append(history);
        if (wide.matches && page && history.parentElement !== page) {
            if (historyDrawer.open) requestHistoryClose();
            bar.after(history);
        }
        const sessionsButton = bar.querySelector('[data-tc-action="sessions"]');
        sessionsButton?.setAttribute('aria-controls', wide.matches ? history.id : historyDrawer.id);
        sessionsButton?.setAttribute('aria-haspopup', wide.matches ? 'false' : 'dialog');
        root.classList.toggle('tc-has-session', wide.matches || historyDrawer.open);
        sessionsButton?.setAttribute('aria-expanded', String(historyDrawer.open || wide.matches && !root.classList.contains('tc-left-folded')));
        searchButton.setAttribute('aria-expanded', String(searchDrawer.open));
        contextButton.setAttribute('aria-expanded', String(drawer.open || wide.matches && !root.classList.contains('tc-right-folded')));
        contextButton.setAttribute('aria-controls', wide?.matches ? evidence.id : drawer.id);
        contextButton.setAttribute('aria-haspopup', wide?.matches ? 'false' : 'dialog');
        if (!preview.firstChild && previewVisible()) renderPreview();
        if ((wide.matches || drawer.open) && !answer.hidden) renderAnswer();
        jumps.refresh();
        const empty = page.querySelector('.advice-empty');
        if (empty && !data?.adviceSearchQuery && !empty.classList.contains('tc-welcome')) {
            empty.classList.add('tc-welcome');
            empty.innerHTML = `${icon('auto_awesome')}<h2>Rehab 个人健康教练</h2>
                <p>可结合本机训练、饮食、体重和康复处方提问。打开本页不会发送数据。</p>
                <button data-tc-action="start" type="button">怎样开始记录我的健康数据？ ${icon('chevron_right')}</button>
                <button data-tc-action="records" type="button">前往「记录」 ${icon('chevron_right')}</button>`;
        }
        return tools;
    }

    function showEvidence(answering) {
        preview.hidden = answering;
        answer.hidden = !answering;
        tabs.firstElementChild.setAttribute('aria-pressed', String(!answering));
        tabs.lastElementChild.setAttribute('aria-pressed', String(answering));
        if (answering) renderAnswer();
        else renderPreview();
    }

    function closeContext() {
        if (!drawer.open) return true;
        drawer.close();
        if (!wide?.matches && data) {
            data.adviceContextOpen = false;
            preview.replaceChildren();
        }
        contextButton.setAttribute('aria-expanded', String(Boolean(wide?.matches)));
        if (root.classList.contains('active')) focus(drawerTrigger?.isConnected ? drawerTrigger : contextButton);
        drawerTrigger = null;
        return true;
    }
    const requestContextClose = () => {
        if (!host.navStack?.requestClose?.('modal', drawer.id)) closeContext();
    };
    function openContext(trigger, answering) {
        if (host.navStack?._suppress || drawer.open) return;
        if (wide.matches) rails.right();
        if (!wide.matches) {
            drawerTrigger = trigger;
            setText(drawerTitle, answering ? '回答详情与快照依据' : '本次分析依据与上下文管理');
            drawer.showModal();
            host.navStack?.open?.('modal', drawer.id, closeContext);
        }
        showEvidence(answering);
        refresh();
        if (wide.matches) focus(answering ? tabs.lastElementChild : tabs.firstElementChild);
    }
    const showPreview = () => {
        showEvidence(false);
        refresh();
    };
    if (wide) scope.listen(wide, 'change', () => {
        if (wide.matches) {
            if (drawer.open) requestContextClose();
            // History is still in its narrow drawer until the first wide
            // refresh. Move it into the page before placing the inspector.
            if (page && history.parentElement !== page) {
                if (historyDrawer.open) requestHistoryClose();
                bar.after(history);
            }
            history.after(evidence);
            showPreview();
        } else {
            drawer.append(evidence);
            refresh();
        }
    });
    scope.listen(drawer, 'cancel', event => {
        event.preventDefault();
        requestContextClose();
    });
    scope.listen(root, 'input', event => {
        if (event.target?.id !== 'advicePrompt' || !previewVisible()) return;
        host.clearTimeout(previewTimer);
        previewTimer = host.setTimeout(renderPreview, 250);
    });
    scope.listen(host, 'ai:task-route-change', () => renderPreview());
    scope.listen(root, 'click', event => {
        const provenance = event.target?.closest?.('.advice-evidence-card, .advice-source-trail');
        if (provenance) details.select(provenance.closest('[data-advice-id]')?.dataset.adviceId);
        const button = event.target?.closest?.('[data-tc-action]');
        if (!button || !root.contains(button)) return;
        const action = button.dataset.tcAction;
        if (action === 'message-evidence') {
            details.select(button.closest('[data-advice-id]')?.dataset.adviceId);
            return openContext(button, true);
        }
        if (action === 'insight') return showInsights(!insightOpen);
        if (action === 'more') {
            more.hidden = !more.hidden;
            moreButton.setAttribute('aria-expanded', String(!more.hidden));
            if (!more.hidden) focus(more.querySelector('button'));
            return;
        }
        if (action === 'close-history') return requestHistoryClose();
        if (action === 'close-search') return requestSearchClose();
        if (action === 'sessions') {
            if (wide.matches) rails.toggleLeft();
            else {
                if (historyDrawer.open) return requestHistoryClose();
                historyDrawer.showModal();
                host.navStack?.open?.('modal', historyDrawer.id, closeHistory);
                historyView.focusSession();
            }
            refresh();
            return;
        }
        if (action === 'search') {
            if (searchDrawer.open) return requestSearchClose();
            searchDrawer.showModal();
            host.navStack?.open?.('modal', searchDrawer.id, closeSearch);
            refresh();
            focus(historyView.input);
            return;
        }
        if (action === 'context') return openContext(button, false);
        if (action === 'close-context') return requestContextClose();
        if (action === 'preview') return showPreview();
        if (action === 'evidence') return showEvidence(true);
        closeMore(more.contains(button));
        if (action === 'providers') return host.appRoute?.openProviderSettings?.();
        if (action === 'latest') {
            if (drawer.open) requestContextClose();
            void conversations.toLatest();
        }
        if (action === 'regenerate') data?.regenerateAdvice?.();
        if (action === 'start') data?.useAdvicePrompt?.('我刚使用 Rehab，应该从哪些健康记录开始？');
        if (action === 'records') host.ui?.tab?.('records', doc.querySelector('.nav-item[data-v7-page="records"]'));
    });
    scope.listen(doc, 'click', event => { if (!more.hidden && !bar.contains(event.target)) closeMore(); });
    scope.listen(root, 'keydown', event => {
        if (event.key === 'Escape' && !event.isComposing && !more.hidden) {
            event.preventDefault();
            closeMore(true);
        } else if (event.key === 'Escape' && !event.isComposing && searchDrawer.open) {
            event.preventDefault(); requestSearchClose();
        } else if (event.key === 'Escape' && !event.isComposing && historyDrawer.open) {
            event.preventDefault(); requestHistoryClose();
        }
    });

    return {
        refresh,
        dispose() {
            host.navStack?.popType?.('modal', drawer.id);
            host.clearTimeout(previewTimer);
            drawer.remove();
            host.navStack?.popType?.('modal', historyDrawer.id);
            host.navStack?.popType?.('modal', searchDrawer.id);
            if (historyDrawer.open) historyDrawer.close();
            if (searchDrawer.open) searchDrawer.close();
            historyDrawer.remove(); searchDrawer.remove();
            historyView.dispose();
            conversations.dispose();
            if (data._coachSessions === conversations) delete data._coachSessions;
            observer?.disconnect();
            root.style.removeProperty('--tc-compose-size');
            delete root.dataset.tideCoach;
            root.classList.remove('tc-has-session');
            content?.replaceChildren();
            if (inactiveTitle && content) content.before(inactiveTitle);
        }
    };
}
