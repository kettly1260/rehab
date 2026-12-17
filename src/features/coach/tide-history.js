// Offline Coach history affordances. Render the exact records accepted by the
// existing working-set/IDB search; this view does not query storage itself.
const ranges = [['today', '今日'], ['week', '7天'], ['month', '30天'], ['all', '全部']];
const blank = [];

export function createTideHistory(doc, data, wide) {
    /** @template {keyof HTMLElementTagNameMap} T @param {T} tag @param {string} [cls] @param {string} [text] @returns {HTMLElementTagNameMap[T]} */
    const make = (tag, cls, text = '') => {
        const el = doc.createElement(tag);
        if (cls) el.className = cls;
        if (text) el.textContent = text;
        return el;
    };
    const button = (cls, label, click) => {
        const b = make('button', cls, label);
        b.type = 'button';
        b.addEventListener('click', click);
        return b;
    };
    const section = make('aside', 'tc-history coHistory');
    section.id = 'tc-history';
    section.setAttribute('aria-label', '对话历史与检索');
    const title = make('strong', 'coHistoryDesktop', '对话历史');
    const rangeLabel = make('small', 'coHistoryDesktop', '显示范围（仅控制页面可见记录）');
    const tabs = make('div', 'coHistoryChips');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', '对话时间范围');
    const choices = ranges.map(([id, label]) => button('coHistoryChip', label, () => data?.setAdviceRange?.(id)));
    tabs.append(...choices);
    const searchLabel = make('small', 'coHistoryDesktop', '搜索本地聊天记录（独立于 AI 联网）');
    const box = make('div', 'coSearchBox');
    const lens = make('span', 'material-symbols-rounded', 'search');
    lens.setAttribute('aria-hidden', 'true');
    const input = make('input');
    input.id = 'adviceSearchInput';
    input.type = 'search';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', '搜索聊天记录');
    const clear = button('coSearchClear', '×', () => {
        data?.clearAdviceSearch?.();
        if (data) data.adviceSearchOpen = true;
        refresh();
        input.focus();
    });
    clear.setAttribute('aria-label', '清空搜索');
    box.append(lens, input, clear);
    const cold = make('input');
    cold.type = 'checkbox';
    const scope = make('label', 'coHistoryScope');
    scope.append(cold, make('span', '', '搜索全部历史（包含冷历史，不局限于当前显示范围）'));
    const results = make('div', 'coHistoryResults');
    section.append(title, rangeLabel, tabs, searchLabel, box, scope, results);

    let oldRows;
    let oldMode;
    let oldQuery;
    let waiting = null;
    let placeholder = '';
    if (data) data._tideSearchAll ??= false;
    input.addEventListener('input', () => {
        waiting = data?._adviceVirtualFallbackRecords || blank;
        data?.onAdviceSearchInput?.(input);
        refresh();
    });
    cold.addEventListener('change', () => {
        if (!data) return;
        data._tideSearchAll = cold.checked;
        if (input.value.trim()) {
            waiting = data._adviceVirtualFallbackRecords || blank;
            data.onAdviceSearchInput?.(input);
            refresh();
        }
    });
    const day = record => data?.logicalDateKey?.(data.parseHistoryDate?.(record.at)) || String(record.at || '').slice(0, 10);
    function jump(id) {
        if (!id) return;
        const found = doc.querySelector('#ai-coach [data-advice-id="' + CSS.escape(String(id)) + '"]');
        if (!found) return;
        found.setAttribute('tabindex', '-1');
        try { found.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch { found.scrollIntoView(); }
        found.focus({ preventScroll: true });
    }
    function snippet(msg, q) {
        const line = make('small');
        const content = String(msg.content || '').replace(/\s+/g, ' ').trim();
        const pos = content.toLowerCase().indexOf(q.toLowerCase());
        if (pos < 0) {
            line.textContent = content.slice(0, 108) + (content.length > 108 ? '…' : '');
            return line;
        }
        const from = Math.max(0, pos - 30);
        const end = Math.min(content.length, Math.max(pos + q.length, from + 108));
        line.append((from ? '…' : '') + content.slice(from, pos),
            make('mark', 'coHistoryMark', content.slice(pos, pos + q.length)),
            content.slice(pos + q.length, end) + (end < content.length ? '…' : ''));
        return line;
    }
    const note = s => make('small', 'coHistoryStatus', s);
    function renderRows(records, mode, query) {
        if (query) {
            if (query.length < 2) return [note('输入至少 2 个字符后搜索历史记录')];
            if (waiting === records || mode === 'search-loading') return [note('正在搜索本地聊天记录…')];
            if (mode === 'search-error') return [note('历史搜索失败，请稍后重试')];
            if (!records.length) return [note(cold.checked ? '全部历史中暂无匹配消息。' : '当前范围暂无匹配，可勾选「搜索全部历史」。')];
            const nodes = [note('找到 ' + records.length + ' 条匹配（点击定位原消息）')];
            for (const record of records.slice().reverse()) {
                if (!record.id) continue;
                const hit = button('coSearchHit', '', () => jump(record.id));
                const head = make('span', 'coSearchHitHead');
                head.append(make('strong', '', record.role === 'user' ? '我的提问' : 'AI 回答'),
                    make('span', '', [day(record), record.model].filter(Boolean).join(' · ')));
                hit.append(head, snippet(record, query));
                nodes.push(hit);
            }
            return nodes;
        }
        const days = new Map();
        for (const record of records) {
            const d = day(record);
            if (!d || !record.id) continue;
            const item = days.get(d);
            if (item) item.count++;
            else days.set(d, { count: 1, id: record.id });
        }
        if (!days.size) return [note('输入关键词、日期或模型名称搜索记录。')];
        return [note(`当前范围日期索引（${records.length} 条）`),
            ...Array.from(days.entries()).reverse().slice(0, 8).map(([date, { id, count }]) =>
                button('coSearchHit coDateIndexBtn', date + ' · ' + count + ' 条', () => jump(id)))];
    }
    function refresh() {
        const query = String(data?.adviceSearchQuery || '');
        const desktop = wide.matches;
        const open = desktop || Boolean(data?.adviceSearchOpen || query);
        section.hidden = !open;
        if (!open) return false;
        if (input.value !== query) input.value = query;
        cold.checked = data?._tideSearchAll === true;
        const nextPlaceholder = desktop ? '内容、日期或模型名' : '搜索内容、日期（如 2026-10-18）或模型';
        if (placeholder !== nextPlaceholder) { input.placeholder = nextPlaceholder; placeholder = nextPlaceholder; }
        for (let i = 0; i < choices.length; i++) {
            choices[i].setAttribute('aria-pressed', String(ranges[i][0] === (data?.adviceRange || 'today')));
        }
        const records = data?._adviceVirtualFallbackRecords || blank;
        const mode = data?._adviceVirtualSnapshot?.mode;
        if (records !== oldRows || mode !== oldMode || query !== oldQuery) {
            oldRows = records;
            oldMode = mode;
            oldQuery = query;
            results.replaceChildren(...renderRows(records, mode, query.trim()));
            if (waiting !== records) waiting = null;
        }
        return true;
    }
    return { section, input, refresh };
}
