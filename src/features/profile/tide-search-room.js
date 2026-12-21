import { paneKit } from './tide-pane-editors.js';
import { providerRoomGlyph } from './tide-provider-room.js';

export function mountSearchRoom({ host, content }) {
    const { el, wrap, btn, badge, note, card, fold } = paneKit({ host });
    const store = host.searchStore;
    const manager = host.searchSettings;
    const room = wrap('pfSectionGroup tp-provider-room');
    room.dataset.tideSearchRoom = '';
    const svgIcon = name => providerRoomGlyph(host, name);
    const types = { tavily: 'Tavily', brave: 'Brave Search', searxng: 'SearXNG', exa: 'Exa',
        jina: 'Jina', serper: 'Serper', duckduckgo: 'DuckDuckGo' };
    let loaded = false;
    const refresh = () => {
        const previousFocus = host.document.activeElement?.id;
        const providers = loaded ? store.getConfiguredProviders() : [];
        const builtins = loaded ? (store.getProviderChoices?.() || store.getProviders()).filter(p => p.builtin) : [];
        const active = providers.filter(p => p.enabled && !p.archived);
        const list = wrap('pfList');
        for (const provider of providers) {
            const name = provider.name || types[provider.type];
            const line = btn('', e => manager.openRoomEditor(provider, e.currentTarget));
            line.className = 'pfListRow';
            line.id = 'pfSearchProv_' + provider.id;
            line.append(wrap('pfRowIcon' + (provider.enabled && !provider.archived ? ' ok' : ''), svgIcon('globe')),
                wrap('pfRowBody', wrap('pfRowTitleLine', el('strong', '', name), badge(types[provider.type] || provider.type)),
                    el('small', '', provider.archived ? '已归档' : provider.enabled ? '已启用' : '已停用')),
                wrap('pfRowEnd', svgIcon('right')));
            const item = wrap('tpr-search-provider', line);
            if (!provider.archived) {
                const update = btn('', async e => {
                    const button = e.currentTarget;
                    button.disabled = true;
                    try { await store.saveProvider({ ...provider, enabled: !provider.enabled }); if (room.isConnected) refresh(); }
                    catch { host.toast?.show?.('未能保存搜索服务状态，请重试。'); button.disabled = false; }
                });
                update.id = 'pfSearchActive_' + provider.id;
                update.className = 'pfSwitch tpr-search-switch';
                update.setAttribute('role', 'switch');
                update.setAttribute('aria-checked', String(provider.enabled));
                update.setAttribute('aria-label', '启用 ' + name);
                update.append(el('i'));
                item.append(update);
            }
            list.append(item);
        }
        if (!providers.length) list.append(note(loaded ? '未配置外部搜索服务。' : '正在读取本机检索设置…'));
        const op = providers.map((provider, i) => {
            const order = wrap('tideActions');
            for (const [delta, label] of [[-1, '上移'], [1, '下移']]) {
                const move = btn(label, async () => { await store.moveProvider(provider.id, delta); if (room.isConnected) refresh(); });
                move.disabled = delta === -1 ? i === 0 : i === providers.length - 1;
                move.setAttribute('aria-label', label + ' ' + provider.name);
                order.append(move);
            }
            return wrap('pfCard inset', el('strong', '', provider.name), order);
        });
        const add = btn('新增搜索服务', e => manager.openRoomEditor(null, e.currentTarget), 'solid', 'pfSearchAddBtn');
        add.disabled = !loaded;
        room.replaceChildren(card('联网检索边界说明', '外部搜索服务与 AI 模型相互独立；关闭检索不会取消模型的对话分析能力。',
            [note((active.length ? '当前 ' + active.length + ' 个外部服务已启用。' : '当前未启用外部检索。') + ' 各任务按自身联网策略选用。'),
             note('教练使用外部服务时，可输入「联网搜索：公开关键词」，或提供要查阅的公开 HTTPS 链接。不会把个人记录或附件作为外部检索词。'),
             note('免模型密钥：可配置你自己的 HTTPS SearXNG 实例，需启用 JSON 返回并允许此网页访问。')]),
        card('内置免 Key 搜索', '在教练或任务联网设置中选用，不会自动发送查询。', builtins.map(p =>
            note(p.name + (p.available === false ? ' · ' + p.unavailableReason : '')))),
        card('自定义外部搜索服务', '支持 Tavily / Brave / SearXNG / Exa / Jina / Serper / DuckDuckGo',
            [list, op.length > 1 && fold('调整服务顺序', op)], add));
        if (previousFocus) host.document.getElementById(previousFocus)?.focus({ preventScroll: true });
    };
    content.replaceChildren(room);
    refresh();
    Promise.resolve(store.init()).then(() => { loaded = true; if (room.isConnected) refresh(); }).catch(() => {
        if (room.isConnected) room.replaceChildren(note('未能读取本机检索设置，请重新打开。'));
    });
    host.addEventListener('rehab:search-room-updated', refresh);
    host.addEventListener('rehab:local-search-changed', refresh);
    return () => {
        host.removeEventListener('rehab:search-room-updated', refresh);
        host.removeEventListener('rehab:local-search-changed', refresh);
    };
}
