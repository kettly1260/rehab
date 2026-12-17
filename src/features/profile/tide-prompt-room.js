import { paneKit } from './tide-pane-editors.js';
import { providerRoomGlyph } from './tide-provider-room.js';

export function mountPromptRoom({ host, data, content }) {
    const { el, wrap, btn, badge, note, card, field, select, input } = paneKit({ host });
    const page = wrap('pfSectionGroup tp-provider-room');
    page.dataset.tidePromptRoom = '';
    const row = (template, open) => {
        const api = data();
        const active = template.id === api.db.aiTemplateActiveId;
        const b = btn('', open);
        b.id = 'pfTplRow_' + template.id;
        b.className = 'pfListRow';
        b.append(wrap('pfRowIcon' + (active ? ' ok' : ''), providerRoomGlyph(host, 'folder')),
            wrap('pfRowBody', wrap('pfRowTitleLine', el('strong', '', template.name), badge(active ? '当前模板' : template.scenario || '自定义')),
                el('small', '', (template.vars || []).map(v => '{' + v + '}').join('、') || '未声明变量')),
            wrap('pfRowEnd', providerRoomGlyph(host, 'right')));
        return b;
    };
    const status = note('');
    status.setAttribute('role', 'status');
    const list = wrap('pfList');
    let editorWatch;
    const listTemplates = () => {
        const saved = data()?.db?.aiTemplates || [];
        return saved.length ? saved : host.dataAiTemplates?.DEFAULT_TEMPLATES || [];
    };
    const render = () => {
        if (!page.isConnected) return;
        const templates = listTemplates();
        list.replaceChildren(...(templates.length ? templates.map(t => row(t, e => edit(t.id, e.currentTarget))) : [note('尚无已保存模板。')]));
    };
    const ready = async () => {
        if (data()?.saveAdviceSettings && data()?.getAdviceTemplates) return data();
        for (const script of ['ai-templates', 'advice-template-manager', 'advice-panel']) await host.loadAppScript(script);
        const api = data();
        api.refreshModules?.();
        if (!api.saveAdviceSettings || !api.getAdviceTemplates) throw Error('Prompt owner unavailable');
        return api;
    };
    const withOwner = async operation => {
        try {
            const api = await ready();
            if (page.isConnected) await operation(api);
        } catch {
            if (page.isConnected) status.textContent = '本机模板设置未能完成，请重试。';
        }
    };
    const edit = (id, trigger) => withOwner(api => {
        if (!trigger.isConnected) return;
        host.dataAiTemplates?.ensureDefaultTemplates(api.db);
        api._prefAdvancedOpen = id !== null;
        api.toggleTemplateManager();
        if (id !== null && api._templateManagerOpen) api.editTemplateById(id);
        const sheet = host.document.getElementById('aiTemplateManagerSheet');
        if (!sheet || sheet.classList.contains('hidden')) return;
        editorWatch?.disconnect();
        editorWatch = new host.MutationObserver(() => {
            if (!sheet.classList.contains('hidden')) return;
            editorWatch.disconnect();
            if (!page.isConnected) return;
            render();
            (host.document.getElementById(trigger.id) || page.querySelector('#pfEditTemplateBtn'))?.focus({ preventScroll: true });
        });
        editorWatch.observe(sheet, { attributes: true, attributeFilter: ['class'] });
    });
    const file = input('aiTemplateImportInput', '', 'file', { accept: 'application/json', hidden: true });
    file.addEventListener('change', () => withOwner(async api => {
        const sample = file.files?.[0];
        if (!sample) return;
        try {
            const parsed = JSON.parse(await sample.text());
            const value = Array.isArray(parsed) ? parsed : parsed?.templates;
            if (!Array.isArray(value) || !value.length || value.some(t =>
                typeof t?.name !== 'string' || !t.name.trim() || typeof t.user !== 'string' || !t.user.trim())) throw Error('invalid');
            if (!page.isConnected || !host.confirm('导入会替换现有模板。是否继续？')) return;
            await api.handleTemplateImport({ target: file });
            render();
        } catch { if (page.isConnected) status.textContent = '模板格式无效，当前模板未改动。'; }
        finally { file.value = ''; }
    }));
    const savedMode = () => {
        try {
            const setting = JSON.parse(host.localStorage.getItem('rehab_advice_settings') || '{}').retryMode;
            if (setting === 'versioned' || setting === 'replace') return setting;
        } catch { /* use the live runtime setting */ }
        return data()?.db?.aiRetryMode || 'versioned';
    };
    const retry = select('aiRetryMode', savedMode(), [
        ['versioned', '保留多版本回复'], ['replace', '直接替换当前回复']
    ]);
    retry.addEventListener('change', () => {
        const value = retry.value;
        withOwner(api => { api.db.aiRetryMode = value; api.saveAdviceSettings(); retry.value = value; });
    });
    const actions = wrap('tideActions',
        btn('导入模板 JSON', () => file.click(), '', 'pfImportTemplateBtn'),
        btn('导出模板 JSON', () => withOwner(api => api.exportTemplates.call({
            getAdviceTemplates: listTemplates, logicalDateKey: () => api.logicalDateKey()
        })), '', 'pfExportTemplateBtn'),
        btn('编辑模板', e => edit('', e.currentTarget), 'solid', 'pfEditTemplateBtn'));
    page.append(card('Prompt 模板管理', '可编辑 System / User 原文与变量。', [list, actions, file, status]),
        card('按任务长期偏好', '只影响新发起的请求，不改写历史，也不能解除康复处方门禁。', [],
            btn('管理长期偏好', e => edit(null, e.currentTarget), '', 'pfPromptPrefsBtn')),
        card('高级请求设置', '超时及备用模型在任务路由设置。', [
            field('重试策略', retry)
        ]));
    content.replaceChildren(page);
    render();
    if (!host.dataAiTemplates) Promise.resolve(host.loadAppScript('ai-templates')).then(render).catch(() => {});
    return () => { editorWatch?.disconnect(); file.value = ''; };
}
