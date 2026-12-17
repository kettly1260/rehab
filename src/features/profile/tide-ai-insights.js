import { paneKit } from './tide-pane-editors.js';
import { providerRoomGlyph } from './tide-provider-room.js';

const fmt = number => number.toLocaleString('zh-CN');
const amount = n => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null);

export function summarizeCoachUsage(api, priceTable) {
    const today = api.dateFromKey(api.logicalDateKey(new Date()));
    const from = new Date(today);
    from.setDate(1);
    const week = new Date(today);
    week.setDate(week.getDate() - (week.getDay() + 6) % 7);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const rows = new Map();
    const total = { today: 0, week: 0, recent: 0, weekIn: 0, weekOut: 0, input: 0, output: 0, knownCost: 0, unknown: false };
    for (const message of api.activeRecords(api.db.health?.aiAdviceChat || [])) {
        if (message.role !== 'assistant' || !message.tokenUsage) continue;
        const date = api.parseHistoryDate(message.at);
        if (!Number.isFinite(+date) || date < Math.min(+from, +week) || date >= tomorrow) continue;
        const input = amount(message.tokenUsage.in) || 0;
        const output = amount(message.tokenUsage.out) || 0;
        if (date >= week) { total.week++; total.weekIn += input; total.weekOut += output; }
        if (date < from) continue;
        const m = message.model || '未记录模型';
        const provider = message.provider || '未记录协议';
        const key = JSON.stringify([provider, m]);
        if (!rows.has(key)) rows.set(key, { model: m, provider, calls: 0, input: 0, output: 0, knownCost: 0, unknown: false });
        const row = rows.get(key);
        const cost = amount(message.costUsd);
        // The original writer stored zero when price was unavailable.
        const known = cost !== null && (cost > 0 || Boolean(priceTable?.findPrice?.(message.provider, message.model)));
        if (date >= today) total.today++;
        total.recent++; row.calls++;
        total.input += input; row.input += input;
        total.output += output; row.output += output;
        if (known) { total.knownCost += cost; row.knownCost += cost; }
        else total.unknown = row.unknown = true;
    }
    return { total, rows: Array.from(rows.values()) };
}

export function mountAiInsights(section, { host, data, content, jump }) {
    const { el, wrap, btn, badge, kv, note, card } = paneKit({ host });
    const page = wrap('pfSectionGroup tp-provider-room');
    page.dataset.tideAiInsights = section;
    const svgIcon = name => providerRoomGlyph(host, name);
    const row = (glyph, title, subtitle, status, click) => {
        const entry = click ? btn('', click) : el('div');
        entry.className = 'pfListRow';
        entry.append(wrap('pfRowIcon', svgIcon(glyph)), wrap('pfRowBody', el('strong', '', title), el('small', '', subtitle)),
            wrap('pfRowEnd', status && badge(status), click && svgIcon('right')));
        return entry;
    };
    const render = () => {
        if (!page.isConnected) return;
        const api = data();
        const ai = host.ai;
        const usage = summarizeCoachUsage(api, host.aiPricing);
        const { total } = usage;
        if (section === 'ai-usage') {
            const rows = usage.rows.map(item => row('memory', item.model, item.provider + ' · 调用 ' + item.calls + ' 次 · 入 ' +
                fmt(item.input) + ' / 出 ' + fmt(item.output),
            item.unknown ? item.knownCost > 0 ? '部分单价未知' : '未配置单价' : '≈ $' + item.knownCost.toFixed(4), null));
            const grid = kv([
                ['统计周期', '本月 · 教练记录'], ['今日 / 本周 / 本月调用', total.today + ' / ' + total.week + ' / ' + total.recent + ' 次'],
                ['输入 / 输出 Token', fmt(total.input) + ' / ' + fmt(total.output)],
                ['本周输入 / 输出 Token', fmt(total.weekIn) + ' / ' + fmt(total.weekOut)],
                ['推理 / 缓存 Token', '旧记录未单独保存'],
                ['已知单价估算费用', total.recent && (!total.unknown || total.knownCost > 0)
                    ? '≈ $' + total.knownCost.toFixed(4) + (total.unknown ? '（含未知）' : '') : total.recent ? '单价未知' : '暂无记录']
            ]);
            page.replaceChildren(card('AI 用量与费用透明面板', '仅统计本机已记录的教练调用；旧记录无法区分同协议下的连接。未知单价不会算作零费用。',
                [grid, rows.length ? wrap('pfList', ...rows) : note('本月还没有可统计的教练用量。')]));
            return;
        }
        const providers = (ai?.cfg?.profiles || []).filter(p => p.archived !== true);
        const enabled = new Set(providers.filter(p => p.enabled !== false && (p.provider !== 'acp' || ai.isProviderPluginEnabled?.('acp')))
            .map(p => p.id));
        const models = ai?.models || [];
        const current = providers.find(p => p.id === ai?.cfg?.activeProfileId);
        const overrides = Object.keys(ai?.cfg?.taskRoutes || {}).length;
        const tasks = ai?.getTaskDefinitions?.().length ?? '—';
        const search = (host.searchStore?.getProviders?.() || ai?.cfg?.searchProviders || []).filter(p => p.enabled && !p.archived).length;
        const templateCount = api.db?.aiTemplates?.length;
        const summary = kv([
            ['已启用供应商', enabled.size + ' / ' + providers.length + ' 个'],
            ['可用缓存模型', models.filter(m => enabled.has(m.profileId) && m.enabled !== false).length + ' 个（总缓存 ' + models.length + '）'],
            ['当前全局默认模型', current && ai.cfg.model ? ai.cfg.model + '（' + current.name + '）' : '未指定'],
            ['功能独立覆盖', overrides + ' / ' + tasks + ' 项任务'],
            ['外部联网搜索', search + ' 项已启用'], ['近期调用摘要', '今日 ' + total.today + ' 次 · 本月 ' + total.recent + ' 次']
        ]);
        const links = [
            ['ai-providers', 'key', '供应商与模型缓存', '多接口连接、安全凭据与模型目录', enabled.size + ' 启用'],
            ['ai-tasks', 'memory', '功能模型与任务路由', '全局默认、独立覆盖、回退与推理档位', overrides + ' 覆盖'],
            ['ai-search', 'globe', '联网检索服务与策略', '独立外部搜索服务与显式连接测试', search + ' 可用'],
            ['ai-prompts', 'folder', 'Prompt 模板、偏好与长期规则', '查看和管理已保存的模板', typeof templateCount === 'number' ? templateCount + ' 套模板' : ''],
            ['ai-usage', 'memory', 'AI 用量与费用统计', '本机已记录消耗，未知单价单独标示', total.recent + ' 次']
        ].map(([route, glyph, title, description, status]) => row(glyph, title, description, status, () => jump(route)));
        page.replaceChildren(card('AI 设置总览', '此处管理长期配置和默认路由；只打开页面不会发送请求。', [summary]),
            wrap('pfList', ...links));
    };
    content.replaceChildren(page);
    render();
    if (section === 'ai-usage' && !host.aiPricing) {
        Promise.resolve(host.loadAppScript?.('ai-pricing')).then(render).catch(() => {});
    }
    host.addEventListener('rehab:provider-room-updated', render);
    host.addEventListener('rehab:search-room-updated', render);
    host.addEventListener('ai:ready', render);
    return () => {
        host.removeEventListener('rehab:provider-room-updated', render);
        host.removeEventListener('rehab:search-room-updated', render);
        host.removeEventListener('ai:ready', render);
    };
}
