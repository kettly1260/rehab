// Independent local session management and message search surfaces. No model/provider calls.
export function createTideHistory(doc, data, wide, conversations) {
    const make = (tag, cls = '', text = '') => {
        const el = doc.createElement(tag);
        el.className = cls;
        el.textContent = text;
        return el;
    };
    const button = (cls, label, action) => {
        const el = make('button', cls, label);
        el.type = 'button';
        el.addEventListener('click', action);
        return el;
    };
    const section = make('aside', 'tc-history coHistory tc-session-sidebar');
    section.id = 'tc-history';
    section.setAttribute('aria-label', '会话管理');
    const heading = make('div', 'tc-session-heading');
    const title = make('strong', '', '历史会话');
    const create = button('tc-pill', '＋ 新建对话', async () => {
        if (await conversations.newSession()) sessionDone();
    });
    heading.append(title, create);

    const searchLabel = make('small', '', '搜索所有本地会话');
    const box = make('div', 'coSearchBox');
    const lens = make('span', 'material-symbols-rounded', 'search');
    lens.setAttribute('aria-hidden', 'true');
    const input = make('input');
    input.id = 'adviceSearchInput';
    input.type = 'search';
    input.autocomplete = 'off';
    input.placeholder = '内容、日期或模型';
    input.setAttribute('aria-label', '搜索聊天记录');
    const clear = button('coSearchClear', '×', () => {
        input.value = '';
        search();
        input.focus();
    });
    clear.setAttribute('aria-label', '清空搜索');
    box.append(lens, input, clear);
    const results = make('div', 'coHistoryResults tc-session-list');
    section.append(heading, results);
    const searchSection = make('section', 'coHistory tc-search-content');
    searchSection.setAttribute('aria-label', '搜索聊天记录');
    const matches = make('div', 'coHistoryResults tc-search-results');
    matches.setAttribute('aria-live', 'polite');
    searchSection.append(searchLabel, box, matches);
    let searchTimer, serial = 0, rows = [], active = '', activeTitle = '';
    let sessionDone = () => {};
    let searchDone = () => {};
    const note = text => make('small', 'coHistoryStatus', text);

    function drawSessions() {
        const items = rows.slice();
        if (!items.some(row => row.id === active)) items.unshift({ id: active, title: activeTitle });
        results.replaceChildren(...items.filter(row => row.id).map(row => {
            const el = button('coSearchHit tc-session-entry', row.title || (row.id === 'legacy' ? '旧聊天历史' : '新对话'), async () => {
                if (await conversations.switchTo(row.id)) sessionDone();
            });
            if (row.id === active) el.setAttribute('aria-current', 'true');
            return el;
        }));
    }
    function snippet(record, query) {
        const line = make('small');
        const text = String(record.content || '').replace(/\s+/g, ' ').trim();
        const match = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
        if (match < 0) {
            line.textContent = text.slice(0, 96) + (text.length > 96 ? '…' : '');
            return line;
        }
        const from = Math.max(0, match - 26);
        const to = Math.max(match + query.length, Math.min(text.length, from + 96));
        line.append((from ? '…' : '') + text.slice(from, match),
            make('mark', 'coHistoryMark', text.slice(match, match + query.length)),
            text.slice(match + query.length, to) + (to < text.length ? '…' : ''));
        return line;
    }
    function search() {
        const token = ++serial;
        clearTimeout(searchTimer);
        const query = input.value.trim();
        if (!query) { matches.replaceChildren(note('输入关键词，搜索所有本地会话中的消息')); return; }
        if (query.length < 2) { matches.replaceChildren(note('输入至少两个字后搜索')); return; }
        matches.replaceChildren(note('正在搜索本地会话…'));
        searchTimer = setTimeout(async () => {
            try {
                const hits = await conversations.repo.search(query, { limit: 30 });
                if (serial !== token || !searchSection.isConnected) return;
                if (!hits.length) { matches.replaceChildren(note('没有匹配的消息。')); return; }
                matches.replaceChildren(note('找到 ' + hits.length + ' 条消息'), ...hits.map(hit => {
                    const record = hit.record || {};
                    const label = rows.find(s => s.id === hit.sessionId)?.title || (hit.sessionId === 'legacy' ? '旧聊天历史' : '对话');
                    const el = button('coSearchHit', '', async () => {
                        if (!(await conversations.switchTo(hit.sessionId, hit.messageId))) return;
                        input.value = '';
                        search();
                        searchDone();
                    });
                    el.append(make('strong', '', label), snippet(record, query));
                    return el;
                }));
            } catch {
                if (serial === token) matches.replaceChildren(note('暂时无法搜索，请重试。'));
            }
        }, 150);
    }
    input.addEventListener('input', search);
    conversations.onSessions((next, id, label) => {
        const prior = JSON.stringify([rows.map(r => [r.id,r.title]), active, activeTitle]);
        rows = next; active = id; activeTitle = label;
        if (prior !== JSON.stringify([rows.map(r => [r.id,r.title]), active, activeTitle])) drawSessions();
    });
    search();
    return {
        section, searchSection, input,
        clearSearch() { input.value = ''; search(); },
        focusSession() { const selected = /** @type {HTMLButtonElement} */ (results.querySelector('[aria-current="true"]') || create); selected.focus({preventScroll:true}); },
        onSessionDone(cb) { sessionDone = cb; },
        onSearchDone(cb) { searchDone = cb; },
        dispose() { serial += 1; clearTimeout(searchTimer); }
    };
}
