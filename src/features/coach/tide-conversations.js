import { LEGACY_COACH_SESSION_ID, getCoachSessionId, newCoachSessionId, createCoachSessionRepository } from './session-data.js';
import { createCoachPagedList } from './coach-paged-list.js';

const SESSION_KEY = 'rehab-coach-active-session-v1';
const PAGE = 30;
const titleNew = '新对话';
const stamp = (msg, unsaved = false) => {
    let attachmentKey = '';
    try { attachmentKey = JSON.stringify(msg.attachments || []); } catch {}
    return JSON.stringify([unsaved, msg.content, msg.updatedAt, msg.pending, msg.error, msg.stopped, msg.model, msg.versionActive, msg.versionPinned, msg.versionGroup?.map(x => [x.id, x.versionActive, x.versionPinned]), attachmentKey]);
};

export function createTideConversations(root, data, host) {
    const doc = root.ownerDocument;
    const working = () => data.db?.health?.aiAdviceChat || [];
    const reads = new AbortController();
    const repo = createCoachSessionRepository({ getStore: () => data.advice?.store || host.dataStore?.advice?.store, getWorkingSet: working,
        getStorage: store => store === host.adviceCollections ? host.storageIdb : null, key: data.DB_KEY });
    let active, initial;
    try { active = host.sessionStorage.getItem(SESSION_KEY); } catch {}
    if (!active) { active = LEGACY_COACH_SESSION_ID; initial = true; }
    let list, scroller, observer, top, back, more, timeline, renderer, currentEmpty;
    let refreshSerial = 0;
    let lastPage, mounted = new Map(), seq = 0, disposed = false, paging = false, userScroll = false, historySelection = false;
    let sessions = [];
    let focusTarget = null;
    let positionId = '';
    /** @type {(sessions: any[], active: string, title: string) => void} */
    let onSessions = () => {};
    const hasLive = () => Boolean(data._adviceSending);
    const valid = n => !disposed && n === seq && root.isConnected;
    const mark = (tag, text = '') => { const node = doc.createElement(tag); node.textContent = text; return node; };
    const sessionLabel = () => active === LEGACY_COACH_SESSION_ID ? '旧聊天历史' : sessions.find(s => s.id === active)?.title || titleNew;
    const currentSessionId = () => active;
    function notify() {
        if (disposed) return;
        const label = sessionLabel();
        const header = root.querySelector('.tc-divider > span');
        if (header && header.textContent !== label) header.textContent = label;
        onSessions(sessions, active, label);
    }
    function allowSwitch() {
        if (hasLive()) {
            host.toast?.show?.('请先结束或停止当前回复，再切换会话。', 'info'); return false;
        }
        if (data._adviceAttachments?.length) {
            host.toast?.show?.('这条草稿已附有文件，请先发送或移除附件，再切换会话。', 'info'); return false;
        }
        return true;
    }
    function setPagingState() {
        if (!top) return;
        const known = renderer?.getState();
        top.hidden = !lastPage?.hasOlder && !known?.hasOlder;
        back.hidden = !lastPage?.hasNewer && !known?.hasNewer;
        more.disabled = back.disabled = paging;
    }
    function reset() {
        observer?.disconnect();
        scroller?.removeEventListener('wheel', scrollIntent);
        scroller?.removeEventListener('touchmove', scrollIntent);
        scroller?.removeEventListener('keydown', scrollIntent);
        renderer?.destroy();
        list = scroller = observer = top = back = more = timeline = renderer = currentEmpty = null;
        lastPage = null; mounted = new Map(); focusTarget = null; userScroll = false;
    }
    function rowOf(msg) {
        const row = mark('div');
        row.className = 'tc-message-row';
        row.dataset.messageId = String(msg.id);
        if (msg.pending || data._activeAdvicePendingId === msg.id) row.classList.add('is-streaming');
        const idx = data.findAdviceMessageIndexById?.(msg.id);
        const view = { ...msg, idx: Number.isInteger(idx) ? idx : -1, showDateMeta: true,
            versionGroup: msg.role === 'assistant' && msg.versionGroup?.length > 1 ? msg.versionGroup : null };
        const currentNewest = !lastPage?.hasNewer && String(lastPage?.newestId ?? '') === String(msg.id);
        const liveNewest = String(data._activeAdvicePendingId || '') === String(msg.id);
        row.innerHTML = data.renderAdviceMessage(view, currentNewest || liveNewest, '');
        const versions = [
            ['上一个版本', 'cycleAdviceVersion', -1], ['下一个版本', 'cycleAdviceVersion', 1],
            ['星标版本', 'pinAdviceVersion', msg.id], ['取消星标版本', 'pinAdviceVersion', msg.id],
            ['删除当前版本', 'deleteAdviceVersion', msg.id],
        ];
        for (const [label, action, arg] of versions) {
            for (const button of row.querySelectorAll('button[aria-label="' + label + '"]')) {
                button.removeAttribute('onclick');
                button.addEventListener('click', () => void versionAction(msg, action, arg));
            }
        }
        if (!(idx >= 0)) {
            // Cold copies can be read/copied; load the exact local turn before edit/retry/delete.
            row.querySelectorAll('button[aria-label="复制"]').forEach(button => {
                button.removeAttribute('onclick');
                button.addEventListener('click', () => { void host.navigator.clipboard?.writeText(msg.content || '').catch(() => {}); });
            });
            for (const [label, action] of [['编辑重问','openEditAdviceMessage'],['重试','retryAdviceFrom'],['删除','deleteAiAdviceMessage']]) {
                for (const button of row.querySelectorAll('button[aria-label="' + label + '"]')) {
                    button.removeAttribute('onclick');
                    button.addEventListener('click', () => void hydrateAction(msg.id, action));
                }
            }
        }
        return row;
    }
    async function hydrateAction(id, action) {
        if (hasLive() || disposed) return;
        const epoch = seq, selected = active;
        try {
            const result = await repo.getPage(selected, { aroundId: id, limit: PAGE, signal: reads.signal });
            if (!valid(epoch) || !result.targetFound || !result.records.some(r => String(r.id) === String(id))) return;
            const current = working();
            const ids = new Set(current.map(r => String(r.id)));
            // In-memory enrichment only; existing mutation paths stay authoritative.
            for (const row of result.records) if (!ids.has(String(row.id))) current.push(row);
            data[action]?.(-1, id);
        } catch { if (valid(epoch)) host.toast?.show?.('找不到这条本地消息，请稍后重试。', 'info'); }
    }
    async function versionAction(row, action, arg) {
        if (hasLive() || disposed) return;
        const epoch = seq, selected = active;
        try {
            const variants = await repo.getVersionRecords(selected, row.id);
            if (!valid(epoch) || !variants.length) return;
            const current = working();
            const ids = new Set(current.map(r => String(r.id)));
            for (const item of variants) if (!ids.has(String(item.id))) current.push(item);
            const groupId = row.replyToId || row.id;
            await data[action]?.(groupId, arg);
            if (!valid(epoch)) return;
            repo.invalidate();
            const after = current.filter(item => getCoachSessionId(item) === selected && !item.deleted &&
                item.role === 'assistant' && (item.replyToId || item.id) === groupId);
            const target = after.find(item => item.versionActive) || after.at(-1);
            if (historySelection && target) {
                positionId = target.id;
                await refresh(data._adviceMessageList?.(), { force: true, aroundId: target.id });
            } else void refresh();
        } catch {
            if (valid(epoch)) host.toast?.show?.('暂时无法打开这条回复的本地版本。', 'info');
        }
    }
    function scrollIntent() { userScroll = true; }
    function mount(target) {
        if (!target || !target.isConnected) return false;
        if (list === target && renderer) return true;
        reset();
        list = target;
        scroller = data._adviceScrollContainer?.() || doc.scrollingElement;
        // The scroll host may change from document to the shell after its layout settles.
        if (scroller === doc.scrollingElement) {
            let n = list;
            while (n && n !== doc.body) {
                if (/^(auto|scroll)$/.test(host.getComputedStyle(n).overflowY)) { scroller = n; break; }
                n = n.parentElement;
            }
        }
        top = mark('div'); top.className = 'tc-page-older';
        more = mark('button', '加载更早消息'); more.type = 'button'; more.className = 'tc-pill';
        more.addEventListener('click', () => void page('older'));
        top.append(more);
        timeline = mark('div'); timeline.className = 'tc-session-timeline coMessages';
        back = mark('button', '加载较新消息'); back.type = 'button'; back.className = 'tc-pill tc-page-newer';
        back.addEventListener('click', () => void page('newer'));
        list.replaceChildren(top, timeline, back);
        renderer = createCoachPagedList({ viewport: scroller, container: timeline, renderRow: rowOf, batchSize: PAGE, nearBottom: 48,
            shouldFollow: () => data._adviceSending || data._adviceUserScrollPaused ? !!data._adviceFollowStream && !data._adviceUserScrollPaused && !data._adviceTouchActive : undefined,
            patchRow: (row,next,previous) => {
                // Streaming DOM owns its tail; an asynchronous store refresh
                // must not replace the active renderer or focused text.
                return Boolean(next.pending && previous.pending && String(next.id) === String(data._activeAdvicePendingId));
            } });
        data.bindAdviceScrollListener?.();
        scroller?.addEventListener('wheel', scrollIntent, { passive: true });
        scroller?.addEventListener('touchmove', scrollIntent, { passive: true });
        scroller?.addEventListener('keydown', scrollIntent);
        if (typeof host.IntersectionObserver === 'function') {
            observer = new host.IntersectionObserver(entries => {
                if (!userScroll || !entries.some(entry => entry.isIntersecting)) return;
                userScroll = false;
                void page('older');
            }, { root: scroller === doc.scrollingElement ? null : scroller, rootMargin: '0px' });
            observer.observe(top);
        }
        setPagingState();
        return true;
    }
    function publish(records) {
        data._adviceVirtualFallbackRecords = records;
        data._adviceVirtualSnapshot = { mode: 'session', count: records.length };
        const summary = doc.getElementById('adviceMessageSummary');
        if (summary) summary.textContent = records.length ? sessionLabel() + ' · ' + records.length + ' 条' : sessionLabel();
        notify();
    }
    function resetTo(result, messageId) {
        const rows = result.records || [];
        lastPage = { ...result };
        mounted = new Map(rows.map(x => [String(x.id), stamp(x, data._adviceUnsavedReplies?.has(x.id))]));
        currentEmpty?.remove();
        currentEmpty = null;
        renderer.setItems(rows, { follow: !data._adviceUserScrollPaused && (!data._adviceSending || data._adviceFollowStream) });
        if (!rows.length) {
            currentEmpty = mark('div');
            currentEmpty.innerHTML = data.renderAdviceMessages([], 0);
            timeline.append(currentEmpty);
        }
        setPagingState();
        publish(rows);
        if (messageId !== '') focusRow(messageId);
    }
    function focusRow(id) {
        if (!renderer.jumpTo(id)) return;
        const match = [...timeline.querySelectorAll('[data-message-id]')].find(n => n.dataset.messageId === String(id));
        if (!match) return;
        const target = match.querySelector('[data-advice-id]') || match;
        focusTarget = target;
        target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
    }
    async function refresh(target = data._adviceMessageList?.(), { force = false, aroundId = '', edge = /** @type {'latest'|'oldest'} */ ('latest') } = {}) {
        if (!mount(target)) return false;
        const requested = aroundId !== '' ? aroundId : (!lastPage && historySelection ? positionId : '');
        const epoch = seq, selected = active;
        const refreshId = ++refreshSerial;
        try {
            const result = await repo.getPage(selected, { limit: PAGE, edge, signal: reads.signal, ...(requested !== '' ? { aroundId: requested } : {}) });
            if (!valid(epoch) || refreshId !== refreshSerial || active !== selected || list !== target || !renderer) return false;
            const rows = result.records || [];
            if (force || requested !== '' || !lastPage || !mounted.size) {
                if (requested !== '' && result.targetFound === false) return false;
                resetTo(result, requested);
                if (edge === 'oldest') {
                    historySelection = result.hasNewer;
                    positionId = result.oldestId ?? '';
                }
                return true;
            }
            const added = [];
            for (const row of rows) {
                const id = String(row.id), next = stamp(row, data._adviceUnsavedReplies?.has(row.id));
                if (mounted.has(id)) {
                    if (mounted.get(id) !== next) {
                        // Updating the final reply may change its heading or
                        // controls. Restore the visible paragraph, rather than
                        // merely the outer row, when replacing live content.
                        const oldNode = renderer.getMountedNode(id);
                        const reading = oldNode?.classList.contains('is-streaming') && !row.pending
                            ? data._captureAdviceStreamAnchor?.(oldNode.querySelector('.advice-bubble-content'))
                            : null;
                        mounted.set(id, next);
                        renderer.update(row);
                        if (reading) {
                            const restoreReading = () => data._restoreAdviceStreamAnchor?.(
                                renderer?.getMountedNode(id)?.querySelector('.advice-bubble-content'), reading);
                            restoreReading();
                            // Final chrome and markdown can settle on the next
                            // layout frame. The anchor's epoch rejects gestures.
                            host.requestAnimationFrame(restoreReading);
                        }
                    }
                } else if (!historySelection && result.newestId !== lastPage.newestId) added.push(row);
            }
            // A deleted/superseded visible row must not remain selectable or appear in context.
            const visibleRowIds = new Set(rows.map(r => String(r.id)));
            const changed = working().some(r => getCoachSessionId(r) === active && mounted.has(String(r.id)) &&
                (r.deleted || r.versionActive === false) && !visibleRowIds.has(String(r.id)));
            if (changed && !historySelection) {
                resetTo(result);
                return;
            }
            if (added.length) {
                for (const row of added) mounted.set(String(row.id), stamp(row, data._adviceUnsavedReplies?.has(row.id)));
                renderer.append(added);
            }
            if (!historySelection) {
                if (lastPage.oldestId == null) lastPage.oldestId = result.oldestId;
                lastPage.newestId = result.newestId;
                lastPage.total = result.total;
            }
            setPagingState();
            publish(rows);
        } catch (e) {
            if (!valid(epoch)) return;
            console.warn('[coach-conversations] local page failed', e);
            if (!mounted.size && timeline?.isConnected) {
                timeline.querySelector('.tc-session-failure')?.remove();
                const note = mark('p', '本地历史暂时无法读取，请切换会话后重试。');
                note.className = 'tc-session-failure';
                timeline.append(note);
            }
        }
    }
    async function page(direction) {
        const older = direction === 'older';
        if (paging || !lastPage) return false;
        const known = renderer?.getState();
        if (older ? known?.hasOlder : known?.hasNewer) {
            const shifted = older ? renderer.loadOlder() : renderer.loadNewer();
            setPagingState();
            return Boolean(shifted);
        }
        if (older ? !lastPage.hasOlder : !lastPage.hasNewer) return false;
        const epoch = seq, selected = active, target = list;
        paging = true; setPagingState();
        try {
            const result = await repo.getPage(selected, { limit: PAGE, signal: reads.signal, ...(older ? { beforeId: lastPage.oldestId } : { afterId: lastPage.newestId }) });
            if (!valid(epoch) || selected !== active || target !== list) return false;
            const rows = (result.records || []).filter(r => !mounted.has(String(r.id)));
            if (older) {
                if (rows.length) renderer.prepend(rows);
                lastPage.oldestId = result.oldestId ?? lastPage.oldestId;
                lastPage.hasOlder = result.hasOlder && rows.length > 0;
            } else {
                if (rows.length) renderer.append(rows, { follow: false });
                lastPage.newestId = result.newestId ?? lastPage.newestId;
                lastPage.hasNewer = result.hasNewer && rows.length > 0;
                historySelection = lastPage.hasNewer;
                if (!historySelection) positionId = '';
            }
            for (const row of rows) mounted.set(String(row.id), stamp(row, data._adviceUnsavedReplies?.has(row.id)));
            return rows.length > 0;
        } catch {
            if (valid(epoch)) host.toast?.show?.('本地历史暂时无法读取，请重试。', 'info');
            return false;
        } finally { if (valid(epoch)) { paging = false; setPagingState(); } }
    }
    async function updateSessions() {
        const epoch = seq;
        try {
            const next = await repo.listSessions({signal: reads.signal});
            if (!valid(epoch)) return;
            sessions = (Array.isArray(next) ? next : []).map(s => ({ ...s, id: s.id || s.sessionId, title: (s.id || s.sessionId) === LEGACY_COACH_SESSION_ID ? '旧聊天历史' : s.title }));
            if (initial) {
                initial = false;
                if (!sessions.some(s => s.id === active) && !hasLive() && !doc.getElementById('advicePrompt')?.value && !data._adviceAttachments?.length)
                    return void switchTo(sessions[0]?.id || newCoachSessionId());
            }
            notify();
        } catch { /* The current chat remains usable from its working set. */ }
    }
    async function switchTo(id, messageId = '') {
        if (!id || disposed || (id !== active && !allowSwitch())) return false;
        initial = false;
        if (id !== active) {
            data.captureAdviceDraft?.();
            active = id;
            try { host.sessionStorage.setItem(SESSION_KEY, active); } catch {}
            data._adviceDraft = undefined;
            const input = doc.getElementById('advicePrompt');
            if (input) {
                input.value = data.restoreAdviceDraft?.() || '';
                data.onAdvicePromptInput?.(input);
            }
            data._adviceTopChromeOffset = 0;
            data._adviceFollowStream = false;
            data._adviceUserScrollPaused = false;
        }
        seq += 1; paging = false; historySelection = messageId !== ''; positionId = messageId;
        if (renderer) {
            renderer.setItems([]); mounted = new Map(); lastPage = null;
            setPagingState();
        }
        notify();
        await refresh(data._adviceMessageList?.(), { force: true, aroundId: messageId });
        void updateSessions();
        return true;
    }
    async function navigateEdge(edge) {
        if (disposed || !list?.isConnected) return false;
        if (edge === 'latest') {
            data.resumeStreamFromScroll?.();
            data._adviceUserScrollPaused = false;
            data.hideAdviceNewMessageButton?.();
            if (data._adviceSending && lastPage && !lastPage.hasNewer && !historySelection && !renderer?.getState().hasNewer) {
                // Current newest page already owns the live stream. Scroll it
                // directly instead of replacing the stream's DOM again.
                const viewport = data._adviceScrollContainer?.() || scroller;
                data._adviceSetScrollY?.(viewport,data._adviceMaxScrollY?.(viewport),false,true);
                return true;
            }
        } else data.pauseStreamForScroll?.();
        const epoch = ++seq;
        paging = false;
        positionId = '';
        historySelection = edge === 'oldest';
        const ok = await refresh(list, { force: true, edge });
        if (!ok || !valid(epoch) || !scroller) return false;
        const align = () => {
            if (!valid(epoch) || !scroller) return;
            // The provisional scroll host can change once the page is mounted.
            const viewport = data._adviceScrollContainer?.() || scroller;
            if (edge === 'latest') {
                const max = data._adviceMaxScrollY?.(viewport) ?? Math.max(0, viewport.scrollHeight - viewport.clientHeight);
                if (data._adviceSetScrollY) data._adviceSetScrollY(viewport, max, false);
                else viewport.scrollTop = max;
                return;
            }
            // The oldest page is the actual beginning of the session. Align
            // to scrollTop zero, not to an offset below its header/sentinel.
            if (data._adviceSetScrollY) data._adviceSetScrollY(viewport, 0, false);
            else viewport.scrollTop = 0;
        };
        align();
        host.requestAnimationFrame(align);
        return true;
    }
    function toLatest() { return navigateEdge('latest'); }
    function toOldest() { return navigateEdge('oldest'); }
    function dispose() { disposed = true; seq += 1; reads.abort('coach-view-disposed'); reset(); }
    return {
        repo, currentSessionId, sessionLabel, focusTarget: () => focusTarget, onSessions(cb) { onSessions = cb; notify(); },
        refresh, updateSessions, switchTo, newSession: () => switchTo(newCoachSessionId()), toLatest, toOldest, page, dispose,
        get sessionRows() { return sessions; },
        rowsForContext() { return working().filter(r => getCoachSessionId(r) === active); }
    };
}
