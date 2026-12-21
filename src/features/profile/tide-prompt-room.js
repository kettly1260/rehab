import { paneKit } from './tide-pane-editors.js';
import { providerRoomGlyph } from './tide-provider-room.js';

const SETTINGS_KEY = 'rehab_advice_settings';
const EDITOR_ID = 'tideProfileTemplateEditor';

export function mountPromptRoom({ host, data, content }) {
    const { el, wrap, btn, badge, note, card, field, select, input } = paneKit({ host });
    const page = wrap('pfSectionGroup tp-provider-room');
    page.dataset.tidePromptRoom = '';
    const status = note('');
    status.setAttribute('role', 'status');
    const list = wrap('pfList');
    const prefsSection = wrap('');
    prefsSection.hidden = true;
    let disposed = false, editors, loading;
    const connected = () => !disposed && page.isConnected;

    const readSettings = () => {
        try {
            const value = JSON.parse(host.localStorage.getItem(SETTINGS_KEY) || '{}');
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        } catch { return {}; }
    };
    const writeSettings = patch => {
        try { host.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...readSettings(), ...patch })); }
        catch { /* Keep db settings even when localStorage is unavailable. */ }
    };
    const operate = async operation => {
        try {
            if (!host.dataAiTemplates) await host.loadAppScript('ai-templates');
            const api = data();
            if (!api?.db || !host.dataAiTemplates) throw Error('Prompt owner unavailable');
            if (connected()) await operation(api, host.dataAiTemplates);
        } catch {
            if (connected()) status.textContent = '本机模板设置未能完成，请重试。';
        }
    };
    const withEditor = operation => operate(async (api, tpl) => {
        if (!editors) {
            loading ||= import('./tide-prompt-editor.js').catch(err => { loading = undefined; throw err; });
            const { createPromptEditors } = await loading;
            if (!connected()) return;
            editors ||= createPromptEditors({ host, data, page, list, prefsSection, status,
                writeSettings, templates, renderRows, operate });
        }
        return operation(editors, api, tpl);
    });
    const templates = api => {
        const existing = api?.db?.aiTemplates;
        // Cold Profile has not mounted Coach yet. Read the built-ins but only
        // materialize them when the owner explicitly saves, imports or deletes.
        return Array.isArray(existing) && existing.length ? existing
            : (host.dataAiTemplates?.DEFAULT_TEMPLATES || []);
    };
    const renderRows = api => {
        const rows = templates(api);
        const activeId = rows.find(item => item.id === api.db.aiTemplateActiveId)?.id || rows[0]?.id;
        list.replaceChildren(...(rows.length ? rows.map(template => {
            const active = template.id === activeId;
            const trigger = btn('', () => withEditor((owner, live, tpl) => owner.showEditor(live, tpl, template.id, trigger)));
            trigger.id = 'pfTplRow_' + template.id;
            trigger.className = 'pfListRow';
            trigger.setAttribute('aria-expanded', 'false');
            trigger.setAttribute('aria-haspopup', 'dialog');
            trigger.setAttribute('aria-controls', EDITOR_ID);
            trigger.append(wrap('pfRowIcon' + (active ? ' ok' : ''), providerRoomGlyph(host, 'folder')),
                wrap('pfRowBody', wrap('pfRowTitleLine', el('strong', '', template.name),
                    badge(active ? '当前模板' : template.scenario || '自定义')),
                el('small', '', (template.vars || []).map(v => '{' + v + '}').join('、') || '未声明变量')),
                wrap('pfRowEnd', providerRoomGlyph(host, 'right')));
            return trigger;
        }) : [note('尚无已保存模板。')]));
    };
    const incoming = input('aiTemplateImportInput', '', 'file', { accept: 'application/json,.json', hidden: true });
    incoming.addEventListener('change', () => withEditor((owner, api, tpl) => owner.importTemplates(incoming, api, tpl)));
    const retries = select('aiRetryMode', readSettings().retryMode || data()?.db?.aiRetryMode || 'versioned', [
        ['versioned', '保留多版本回复'], ['replace', '直接替换当前回复']
    ]);
    retries.addEventListener('change', () => operate(api => {
        if (!['replace', 'versioned'].includes(retries.value)) return;
        api.db.aiRetryMode = retries.value;
        writeSettings({ retryMode: retries.value });
        api.save?.({ render: false });
    }));
    const newBtn = btn('新建模板', () => withEditor((owner, api, tpl) => owner.showEditor(api, tpl, '', newBtn)), 'solid', 'pfEditTemplateBtn');
    newBtn.setAttribute('aria-haspopup', 'dialog');
    newBtn.setAttribute('aria-controls', EDITOR_ID);
    const prefsBtn = btn('管理长期偏好', () => withEditor((owner, api, tpl) => {
        prefsSection.hidden = !prefsSection.hidden;
        prefsBtn.setAttribute('aria-expanded', String(!prefsSection.hidden));
        owner.renderPrefs(api, tpl);
    }), '', 'pfPromptPrefsBtn');
    prefsBtn.setAttribute('aria-expanded', 'false');
    page.append(card('Prompt 模板管理', '可编辑 System / User 原文与变量。', [list, wrap('tideActions',
        btn('导入模板 JSON', () => incoming.click(), '', 'pfImportTemplateBtn'),
        btn('导出模板 JSON', () => withEditor((owner, api) => owner.exportTemplates(api)), '', 'pfExportTemplateBtn'),
        newBtn), incoming, status]),
    card('按任务长期偏好', '只影响新发起的请求，不改写历史，也不能解除康复处方门禁。', [prefsSection], prefsBtn),
    card('高级请求设置', '超时及备用模型在任务路由设置。', [field('重试策略', retries)]));
    content.replaceChildren(page);
    operate(api => renderRows(api));
    return () => { disposed = true; editors?.dispose(); incoming.value = ''; };
}
