import { paneKit } from './tide-pane-editors.js';

const glyphs = {
    key: 'M15 7a4 4 0 1 1-7.5 2L3 13.5V17h3v3h3l1.8-1.8A4 4 0 0 1 15 7Z',
    folder: 'M3 6.5A2.5 2.5 0 0 1 5.5 4h4l2 2.5h7A2.5 2.5 0 0 1 21 9v8.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5Z',
    globe: 'M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19ZM2.8 12h18.4M12 2.5a14 14 0 0 1 0 19M12 2.5a14 14 0 0 0 0 19',
    search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zm5 11.5 4.5 4.5',
    star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',
    memory: 'M7 7h10v10H7ZM9.5 10.5h5v3h-5ZM9 3v4m6-4v4m-6 10v4m6-4v4M3 9h4m-4 6h4m10-6h4m-4 6h4',
    right: 'm9 6 6 6-6 6'
};

export function providerRoomGlyph(host, name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = host.document.createElementNS(ns, 'svg');
    const path = host.document.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'tpr-glyph');
    path.setAttribute('d', glyphs[name] || glyphs.right);
    path.setAttribute('fill', name === 'star' ? 'currentColor' : 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.65');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    return svg;
}

/** @param {{host: any, content: HTMLElement, managerList?: boolean,
 * openProvider?: ((profile: any, trigger: HTMLElement, tab: string) => void) | null,
 * listState?: {archived?: boolean, tools?: boolean, query?: string}}} options */
export function mountProviderRoom({ host, content, managerList = false, openProvider = null, listState = {} }) {
    const { el, wrap, btn, badge, note, card, input, select } = paneKit({ host });
    const svgIcon = name => providerRoomGlyph(host, name);
    const page = wrap('pfSectionGroup tp-provider-room');
    page.setAttribute('data-tide-provider-room', '');
    const ai = () => host.ai;
    const profiles = () => ai()?.cfg?.profiles || [];
    const models = () => ai()?.models || [];
    const sourceHref = value => {
        try { return new URL(value).origin; } catch { return '未配置连接地址'; }
    };
    const method = { openai: 'OpenAI 兼容', 'openai-responses': 'OpenAI Responses', claude: 'Claude', gemini: 'Gemini', acp: 'Antigravity ACP' };
    const label = p => method[p.provider] || p.provider || '接口未指定';
    const keyed = p => ai().requiresApiKey?.(p.provider) === false || Boolean(ai().apiKeyFor?.(p.id));
    const openEditor = openProvider || ((p, trigger, tab) => host.aiProviderManager?.open(p?.id, trigger, tab));
    const runManagement = async fn => {
        try { await fn(); }
        catch { host.toast?.show?.('操作未完成，请重试。', 'error'); }
    };
    const row = (glyph, title, mark, subtitle, status, tone, click) => {
        const rowButton = btn('', click);
        rowButton.className = 'pfListRow';
        rowButton.append(wrap('pfRowIcon ' + tone, svgIcon(glyph)), wrap('pfRowBody',
            wrap('pfRowTitleLine', el('strong', '', title), mark), el('small', '', subtitle)),
        wrap('pfRowEnd', status && el('span', 'pfStatusText', status), svgIcon('right')));
        return rowButton;
    };
    let tab = 'providers', archived = listState.archived === true, query = '', provider = 'all', capability = 'all', count = 24;
    let refreshing = false, providerTools = listState.tools ?? managerList, providerQuery = listState.query || '', providerStatus = '';
    let refreshingProviders = false;
    const seg = wrap('pfSeg');
    const area = wrap('pfSectionGroup');
    const tabs = ['providers', 'models'].map(name => {
        const control = btn('', () => { tab = name; render(); });
        control.id = 'pfAiTab_' + name;
        seg.append(control);
        return control;
    });
    if (!managerList) page.append(seg);
    page.append(area);
    const setTabs = () => {
        tabs[0].textContent = '供应商连接 (' + profiles().filter(p => !p.archived).length + ')';
        tabs[1].textContent = '模型目录 (' + models().length + ')';
        tabs.forEach((b, i) => b.setAttribute('aria-pressed', String(tab === (i ? 'models' : 'providers'))));
    };
    const providersView = () => {
        const list = wrap('pfList');
        const old = profiles().filter(p => p.archived);
        const tallies = new Map();
        for (const m of models()) tallies.set(m.profileId, (tallies.get(m.profileId) || 0) + 1);
        const sort = all => all.slice().sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
        const active = sort(profiles().filter(p => !p.archived));
        const matches = p => [p.name, p.provider, p.id].some(value =>
            String(value || '').toLowerCase().includes(providerQuery));
        const paintRows = (all, target) => {
            const entries = all.filter(matches);
            for (const p of entries) {
                const pending = p.provider === 'acp' && !ai().isProviderPluginEnabled?.('acp');
                const ready = keyed(p);
                const status = p.archived ? '' : pending ? '实验开关未启用' : !ready ? '未配置密钥'
                    : p.enabled === false ? '已停用' : '已启用 · ' + (tallies.get(p.id) || 0) + ' 模型';
                const link = row(p.archived ? 'folder' : 'key', p.name || '未命名供应商',
                    badge(p.archived ? '已归档' : label(p)), sourceHref(p.baseUrl) + ' · 凭据：' +
                    (keyed(p) ? '已配置或不需要' : '未配置'), status,
                    !ready || pending ? 'warn' : p.enabled !== false ? 'ok' : '', event => openEditor(p, event.currentTarget, 'config'));
                link.id = 'pfProvRow_' + p.id;
                link.dataset.managerReturn = 'profile:' + p.id;
                if (!providerTools) { target.append(link); continue; }
                const actions = wrap('tpr-provider-actions');
                const manager = host.aiProviderManager;
                const act = (key, title, fn) => {
                    const button = btn(title, () => runManagement(fn), '', 'pfProviderAction_' + p.id + '_' + key);
                    button.setAttribute('aria-label', title + ' ' + (p.name || p.id));
                    return button;
                };
                const pos = active.indexOf(p);
                if (p.archived) actions.append(act('restore', '恢复', () => manager?.restore(p.id, true)));
                else {
                    actions.append(act('toggle', p.enabled === false ? '启用' : '停用', () => manager?.toggle(p.id)));
                    if (pos > 0) actions.append(act('up', '上移', () => manager?.reorder(p.id, active[pos - 1].id)));
                    if (pos < active.length - 1) actions.append(act('down', '下移', () => manager?.reorder(p.id, active[pos + 1].id)));
                }
                target.append(wrap('tpr-provider-managed-row', link, actions));
            }
            if (!entries.length) target.append(note(providerQuery ? '没有匹配的供应商。' : '尚无供应商。'));
        };
        paintRows(active, list);
        const add = btn('新增供应商', e => openEditor(null, e.currentTarget, 'config'), 'solid', 'pfAddProviderBtn');
        add.dataset.managerReturn = 'add';
        const toggle = btn((archived ? '收起' : '查看') + '已归档供应商 (' + old.length + ')', () => {
            listState.archived = archived = !archived;
            render();
            area.querySelector('#pfToggleArchivedProvidersBtn')?.focus();
        }, '', 'pfToggleArchivedProvidersBtn');
        toggle.setAttribute('aria-expanded', String(archived));
        const older = wrap('pfList');
        if (archived) paintRows(sort(old), older);
        const pending = models().filter(m => !m.profileId).length;
        const migration = pending ? btn('待确认模型 (' + pending + ')', e => openEditor(null, e.currentTarget, 'migration')) : null;
        if (migration) migration.dataset.managerReturn = 'pending';
        const controls = wrap('tideActions');
        const tools = btn(providerTools ? '收起连接管理' : '搜索、排序与启停', () => {
            listState.tools = providerTools = !providerTools;
            if (!providerTools) listState.query = providerQuery = '';
            render();
            area.querySelector(providerTools ? '#pfProviderSearchInp' : '#pfProviderToolsBtn')?.focus();
        }, '', 'pfProviderToolsBtn');
        tools.setAttribute('aria-expanded', String(providerTools));
        controls.append(tools, toggle);
        if (migration) controls.append(migration);
        let management = null;
        if (providerTools) {
            const search = input('pfProviderSearchInp', providerQuery, 'search', { placeholder: '搜索供应商' });
            search.setAttribute('aria-label', '搜索供应商');
            search.addEventListener('input', () => {
                listState.query = providerQuery = search.value.trim().toLowerCase();
                list.replaceChildren(); paintRows(active, list);
                if (archived) { older.replaceChildren(); paintRows(sort(old), older); }
            });
            const actionStatus = note(providerStatus);
            actionStatus.setAttribute('role', 'status');
            const refresh = btn('刷新全部可用连接', async () => {
                if (refreshingProviders) return;
                refreshingProviders = refresh.disabled = true;
                try {
                    const ids = active.filter(p => p.enabled !== false && keyed(p)).map(p => p.id);
                    let ok = 0;
                    for (const id of ids) {
                        if (!page.isConnected) return;
                        try { await host.aiProviderManager?.discover(id); ok++; } catch { /* scoped failures shown in totals */ }
                    }
                    providerStatus = ids.length ? '刷新成功 ' + ok + ' / ' + ids.length : '没有已配置的供应商。';
                } finally { refreshingProviders = false; if (page.isConnected) render(); }
            }, 'accent', 'pfRefreshProvidersBtn');
            refresh.disabled = refreshingProviders;
            management = wrap('pfSectionGroup', wrap('tideForm', wrap('tpr-search', svgIcon('search'), search)),
                wrap('tideActions', refresh), actionStatus);
        }
        area.replaceChildren(card('AI 供应商管理', '供应商独立缓存；凭据默认遮蔽，主动连接才会联网。',
            [management, list, controls, archived && older], add));
    };
    const modelsView = () => {
        const search = input('pfModelSearchInp', query, 'search', { placeholder: '搜索模型名称、ID、别名或供应商' });
        search.setAttribute('aria-label', '搜索模型');
        const source = select('pfModelProviderFilter', provider, [['all', '全部供应商'], ...profiles().map(p => [p.id, p.name])]);
        const cap = select('pfModelCapFilter', capability, [['all', '全部能力'], ['vision', '仅视觉识图'], ['reasoning', '仅支持推理'], ['starred', '仅收藏模型']]);
        source.setAttribute('aria-label', '筛选供应商');
        cap.setAttribute('aria-label', '筛选模型能力');
        const refresh = btn('刷新模型缓存', async event => {
            const trigger = event.currentTarget;
            if (refreshing) return;
            refreshing = trigger.disabled = true;
            const ids = profiles().filter(p => !p.archived && p.enabled !== false && keyed(p)
                && (provider === 'all' || p.id === provider)).map(p => p.id);
            let ok = 0;
            try {
                for (const id of ids) {
                    if (!page.isConnected || tab !== 'models') return;
                    try { await host.aiProviderManager.discover(id); ok++; }
                    catch { /* keep other cached providers unchanged */ }
                }
                if (page.isConnected && tab === 'models') host.toast?.show?.(ids.length ? '目录已刷新；新模型仍需确认添加。成功 ' +
                    ok + ' / ' + ids.length : '没有已配置的供应商。');
            } finally {
                refreshing = false;
                // A successful refresh can re-render the trigger after a catalog event.
                const current = /** @type {HTMLButtonElement | null} */ (page.querySelector('#pfRefreshModelCacheBtn'));
                if (current) current.disabled = false;
            }
        }, 'accent', 'pfRefreshModelCacheBtn');
        refresh.disabled = refreshing;
        const manual = btn('手动添加模型', event => {
            const p = profiles().find(p => !p.archived && p.id === source.value) || profiles().find(p => !p.archived);
            if (p) openEditor(p, event.currentTarget, 'models');
            else host.toast?.show?.('请先新增供应商。');
        }, 'solid', 'pfManualAddModelBtn');
        const results = wrap('pfSectionGroup');
        let batch = null;
        const update = () => {
            const owners = new Map(profiles().map(p => [p.id, p]));
            const caps = (model, owner) => host.aiModelCatalogPure?.capabilitiesForEndpoint?.(model, owner) || {};
            const favorite = host.aiTaskSettings?.favoriteKeys?.() || new Set();
            const isStarred = m => favorite.has(m.profileId + '::' + m.id);
            const filtered = models().filter(m => {
                const p = owners.get(m.profileId);
                return (provider === 'all' || provider === m.profileId)
                    && (capability === 'all' || (capability === 'starred' ? isStarred(m) : caps(m, p)[capability] === true))
                    && (!query || [m.id, m.alias, m.displayName, p?.name, m.profileId].map(s => s || '').join(' ').toLowerCase().includes(query));
            });
            refresh.disabled = manual.disabled = !!batch || refreshing;
            if (batch) { batch.mountBatch({host, target: results, models: filtered, close: () => { batch = null; update(); }}); return; }
            const list = wrap('pfList');
            const manage = btn('批量管理', async () => { batch = await import('./model-batch.js'); update(); });
            for (const m of filtered.slice(0, count)) {
                const p = owners.get(m.profileId);
                const evidence = caps(m, p);
                const imageStatus = host.aiModelCatalogPure?.visionInputStatusForEndpoint?.(m, p);
                const imageLabel = imageStatus?.badge || (evidence.vision === true ? '视觉' : '');
                const imageBadge = imageLabel && badge(imageLabel, imageStatus?.status === 'probe-failed' ? 'warn' : 'ok');
                if (imageBadge && imageStatus?.label) imageBadge.title = imageStatus.label;
                const marks = wrap('tpr-badges', badge(p?.name || '未确认供应商'), imageBadge,
                    evidence.reasoning === true && badge('推理', 'rehab'), isStarred(m) && badge('已收藏', 'warn'));
                const matches = host.aiModelCatalogPure?.modelMatchesEndpoint?.(m, p) !== false;
                const availability = !p ? '待确认' : p.archived ? '供应商已归档'
                    : p.enabled === false || m.enabled === false ? '已停用' : !keyed(p) ? '缺密钥'
                        : matches ? '已添加' : '连接已变更，待刷新';
                const b = row(isStarred(m) ? 'star' : 'memory', m.displayName || m.id, marks,
                    'ID：' + m.id + (p ? ' · 所属：' + p.id : ''), availability, '',
                    e => openEditor(p, e.currentTarget, p ? 'models' : 'migration'));
                b.id = 'pfModelRow_' + (m.profileId || '') + '__' + m.id;
                list.append(b);
            }
            const more = filtered.length > count && btn('显示更多模型（剩余 ' + (filtered.length - count) + ' 个）', () => {
                count += 24;
                update();
            });
            results.replaceChildren(...[note('匹配 ' + filtered.length + ' 个模型'),
                filtered.length ? manage : null, filtered.length ? list : note('无匹配模型。'), more].filter(Boolean));
        };
        const filter = () => {
            provider = source.value;
            capability = cap.value;
            query = search.value.trim().toLowerCase();
            count = 24;
            update();
        };
        search.addEventListener('input', filter);
        source.addEventListener('change', filter);
        cap.addEventListener('change', filter);
        area.replaceChildren(card('模型发现与缓存管理', '同名模型按连接隔离，能力标记不代表实测。', [
            wrap('tideForm', wrap('tpr-search', svgIcon('search'), search), wrap('pfGrid2', source, cap), wrap('tideActions', refresh, manual))
        ]), results);
        update();
    };
    const render = () => {
        setTabs();
        if (tab === 'models') modelsView(); else providersView();
    };
    const changed = () => {
        if (!page.isConnected || page.querySelector('[data-model-batch]')) return;
        const old = host.document.activeElement;
        const rowId = old?.closest('.tpr-provider-managed-row')?.querySelector('.pfListRow')?.id;
        render();
        if (old?.id && !old.isConnected) {
            const target = host.document.getElementById(old.id) || (rowId && host.document.getElementById(rowId));
            target?.focus?.({ preventScroll: true });
        }
    };
    content.replaceChildren(page);
    render();
    host.addEventListener('ai:ready', changed);
    host.addEventListener('ai:catalog-changed', changed);
    host.addEventListener('rehab:provider-room-updated', changed);
    return () => {
        host.removeEventListener('ai:ready', changed);
        host.removeEventListener('ai:catalog-changed', changed);
        host.removeEventListener('rehab:provider-room-updated', changed);
    };
}
