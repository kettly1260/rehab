import { paneKit } from './tide-pane-editors.js';

const EDITOR_ID = 'tideProfileTemplateEditor';
const isMap = value => value && typeof value === 'object' && !Array.isArray(value);
const safeKey = key => ['__proto__', 'prototype', 'constructor'].every(value => key !== value);

// The detailed forms are only loaded when the user chooses to edit, import
// or export. The Prompt room and the Coach use path do not load this module.
export function createPromptEditors({ host, data, page, list, prefsSection, status, writeSettings, templates, renderRows, operate }) {
    const { el, wrap, btn, note, field, fold, select, input } = paneKit({ host });
    const editor = el('dialog', 'pfTaskSheet tide-profile-sheet');
    editor.id = EDITOR_ID;
    editor.setAttribute('aria-labelledby', EDITOR_ID + 'Title');
    const prefList = wrap('tideForm');
    let editorTrigger = null;
    let nextFocus = '';
    let disposed = false;

    const today = api => api.logicalDateKey?.() || new Date().toISOString().slice(0, 10);
    const download = (name, payload) => {
        const url = host.URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
        const a = el('a');
        a.href = url;
        a.download = name;
        host.document.body.append(a);
        a.click();
        a.remove();
        host.setTimeout(() => host.URL.revokeObjectURL(url), 1000);
    };
    const save = api => api.save?.({ render: false });
    const activeId = api => {
        const rows = templates(api);
        return rows.find(t => t.id === api.db.aiTemplateActiveId)?.id || rows[0]?.id || '';
    };
    const closeEditor = (api, restoreFocus = true) => {
        const focusId = nextFocus || editorTrigger?.id || 'pfEditTemplateBtn';
        nextFocus = '';
        editorTrigger = null;
        if (editor.open) editor.close();
        editor.replaceChildren();
        if (page.isConnected) {
            renderRows(api);
            if (restoreFocus) host.document.getElementById(focusId)?.focus({ preventScroll: true });
        }
        return true;
    };
    const requestEditorClose = api => {
        if (!host.navStack?.requestClose?.('modal', EDITOR_ID)) closeEditor(api);
    };

    async function showEditor(api, tpl, id, trigger) {
        if (editor.open || disposed) return;
        await host.loadAppCss?.('68-tide-task-routes');
        if (editor.open || disposed || !trigger.isConnected || !page.isConnected) return;
        const original = templates(api).find(entry => entry.id === id);
        if (id && !original) return;
        const base = original || { name: '', scenario: 'custom', user: '{prompt}', system: '', vars: ['prompt'] };
        const name = input('pfTemplateName', base.name, 'text', { maxLength: 160 });
        const scenario = input('pfTemplateScenario', base.scenario, 'text', { maxLength: 100 });
        const vars = input('pfTemplateVars', (base.vars || []).join(', '), 'text', { maxLength: 1200 });
        const system = input('pfTemplateSystem', base.system, 'textarea', { rows: 4 });
        const user = input('pfTemplateUser', base.user, 'textarea', { rows: 7 });
        const localStatus = note('');
        localStatus.setAttribute('role', 'status');
        const preview = el('pre', 'pfMonoBox');
        const paintPreview = () => { preview.textContent = '[System]\n' + system.value + '\n\n[User]\n' + user.value; };
        system.addEventListener('input', paintPreview);
        user.addEventListener('input', paintPreview);
        paintPreview();
        editorTrigger = trigger;
        const controls = wrap('tideActions',
            btn('取消', () => requestEditorClose(api)),
            btn('保存模板', () => {
                const label = name.value.trim();
                if (!label || !user.value.trim()) { localStatus.textContent = '请填写模板名称和 User 原文。'; return; }
                const current = templates(api);
                if (id && !current.some(t => t.id === id)) { localStatus.textContent = '模板已被移除，请重新打开。'; return; }
                const saved = tpl.sanitizeTemplate({ ...(id ? { id } : {}), name: label, scenario: scenario.value.trim(),
                    vars: [...new Set(vars.value.split(/[,，\s]+/).filter(Boolean))], system: system.value, user: user.value });
                const previouslyActive = activeId(api);
                api.db.aiTemplates = id ? current.map(t => t.id === id ? saved : t) : [...current, saved];
                if (!api.db.aiTemplates.some(t => t.id === api.db.aiTemplateActiveId)) {
                    api.db.aiTemplateActiveId = previouslyActive || saved.id;
                    writeSettings({ templateId: api.db.aiTemplateActiveId });
                }
                save(api);
                nextFocus = 'pfTplRow_' + saved.id;
                requestEditorClose(api);
                status.textContent = '模板已保存。';
            }, 'solid'));
        if (id) controls.append(btn('设为教练默认', () => {
            if (!templates(api).some(t => t.id === id)) return;
            api.db.aiTemplateActiveId = id;
            writeSettings({ templateId: id });
            save(api);
            requestEditorClose(api);
            status.textContent = '教练默认模板已更新。仅提问模式仍不附加模板。';
        }), btn('删除模板', () => {
            if (!host.confirm('删除这个模板？此操作不会修改历史消息。')) return;
            const previouslyActive = activeId(api);
            api.db.aiTemplates = templates(api).filter(t => t.id !== id);
            if (previouslyActive === id || api.db.aiTemplateActiveId === id) {
                api.db.aiTemplateActiveId = api.db.aiTemplates[0]?.id || '';
                writeSettings({ templateId: api.db.aiTemplateActiveId });
            }
            save(api);
            nextFocus = 'pfEditTemplateBtn';
            requestEditorClose(api);
            status.textContent = '模板已删除。';
        }));
        const defaultTemplate = tpl.DEFAULT_TEMPLATES?.find(t => t.id === id);
        if (defaultTemplate) controls.append(btn('恢复默认内容', () => {
            name.value = defaultTemplate.name;
            scenario.value = defaultTemplate.scenario;
            vars.value = (defaultTemplate.vars || []).join(', ');
            system.value = defaultTemplate.system;
            user.value = defaultTemplate.user;
            paintPreview();
            localStatus.textContent = '默认内容已填入，保存后才会应用。';
        }));
        const title = el('h2', '', id ? '编辑 Prompt 模板' : '新建 Prompt 模板');
        title.id = EDITOR_ID + 'Title';
        const close = btn('关闭', () => requestEditorClose(api), '', 'pfTemplateCloseBtn');
        close.classList.add('pfTaskClose');
        editor.replaceChildren(wrap('pfTaskGrip', el('span')), wrap('pfTaskHead', title, close),
            wrap('pfTaskBody', wrap('tideForm', note('仅影响未来请求，不能改写历史或解除处方门禁。'),
                field('模板名称', name), field('场景', scenario), field('变量（逗号分隔）', vars),
                field('System Prompt', system), field('User Template', user), fold('实时预览最终模板内容', [preview]), controls, localStatus)));
        for (const item of list.querySelectorAll('[aria-expanded]')) item.setAttribute('aria-expanded', String(item.id === 'pfTplRow_' + id));
        editor.showModal();
        host.navStack?.open?.('modal', EDITOR_ID, () => closeEditor(api));
        close.focus({ preventScroll: true });
    }

    const preferenceValue = (meta, value) => {
        if (meta.type === 'textarea') return typeof value === 'string' ? value : undefined;
        if (meta.type === 'tags') return Array.isArray(value) && value.every(x => typeof x === 'string') ? [...value] : undefined;
        if (meta.type === 'toggle') return typeof value === 'boolean' ? value : undefined;
        if (meta.type === 'number') return Number.isInteger(value) && value >= (meta.min ?? 1) && value <= (meta.max ?? 5) ? value : undefined;
        const options = new Set((meta.options || []).map(option => option.value));
        if (meta.type === 'multi-chips') return Array.isArray(value) && value.every(option => options.has(option)) ? [...value] : undefined;
        return options.has(value) ? value : undefined;
    };
    const preferenceForm = (api, tpl, taskId, meta) => {
        const defaults = tpl.DEFAULT_PROMPT_PREFS[taskId] || {};
        const values = () => tpl.getPromptPrefs(taskId, api.db);
        const preview = el('pre', 'pfMonoBox', '');
        const updatePreview = () => {
            const messages = tpl.buildPromptMessages(taskId, {}, api.db)?.messages || [];
            preview.textContent = messages.length ? messages.map(m => '[' + m.role + ']\n' + m.content).join('\n\n') : '此用途暂无预览';
        };
        const set = (key, value) => {
            const previous = isMap(api.db.aiPromptPrefs) ? api.db.aiPromptPrefs : {};
            const current = { ...previous[taskId], [key]: value };
            if (JSON.stringify(value) === JSON.stringify(defaults[key])) delete current[key];
            const next = { ...previous };
            if (Object.keys(current).length) next[taskId] = current;
            else delete next[taskId];
            api.db.aiPromptPrefs = next;
            save(api);
            updatePreview();
        };
        const fields = meta.fields.map(f => {
            const value = values()[f.key];
            if (f.type === 'multi-chips') {
                const toggles = (f.options || []).map(opt => {
                    const check = input('', '', 'checkbox', { checked: Array.isArray(value) && value.includes(opt.value) });
                    check.addEventListener('change', () => {
                        const current = new Set(values()[f.key] || []);
                        if (check.checked) current.add(opt.value); else current.delete(opt.value);
                        set(f.key, [...current]);
                    });
                    return field(opt.label, check);
                });
                const multi = el('fieldset', 'tideForm');
                multi.append(el('legend', '', f.label), ...toggles);
                return multi;
            }
            if (f.type === 'textarea' || f.type === 'tags') {
                const tags = f.type === 'tags';
                const editor = input('', tags ? (Array.isArray(value) ? value.join('、') : '') : value || '', tags ? 'text' : 'textarea');
                editor.addEventListener('change', () => set(f.key, tags ? editor.value.split(/[、,，]/).map(v => v.trim()).filter(Boolean) : editor.value));
                return field(f.label, editor);
            }
            if (f.type === 'toggle') {
                const check = input('', '', 'checkbox', { checked: value === true });
                check.addEventListener('change', () => set(f.key, check.checked));
                return field(f.label, check);
            }
            const opts = f.type === 'number' ? Array.from({ length: (f.max ?? 5) - (f.min ?? 1) + 1 }, (_, i) => {
                const val = i + (f.min ?? 1);
                return { value: val, label: String(val) };
            }) : (f.options || []);
            const choice = select('', String(value), opts.map(opt => [String(opt.value), opt.label]));
            choice.addEventListener('change', () => {
                const opt = opts.find(opt => String(opt.value) === choice.value);
                if (opt) set(f.key, opt.value);
            });
            return field(f.label, choice);
        });
        updatePreview();
        const block = fold(meta.label, [note(meta.desc), ...fields, fold('查看提示词预览（本机）', [preview]),
            wrap('tideActions', btn('恢复此用途默认', () => {
                tpl.resetPromptPrefs(taskId, api.db, () => save(api));
                const replacement = preferenceForm(api, tpl, taskId, meta);
                replacement.open = true;
                block.replaceWith(replacement);
                replacement.querySelector('summary')?.focus();
            }))]);
        return block;
    };
    const renderPrefs = (api, tpl) => {
        if (prefsSection.hidden) return;
        prefList.replaceChildren(...['conversation', 'structured'].map(group => wrap('tideForm',
            el('strong', '', group === 'conversation' ? '用户对话型 AI' : '结构化后台任务'),
            ...Object.entries(tpl.TASK_PREF_META).filter(([, meta]) => (meta.category || 'structured') === group)
                .map(([id, meta]) => preferenceForm(api, tpl, id, meta)))));
    };
    const parsedFile = async file => {
        const sample = file.files?.[0];
        if (!sample || sample.size > 2_000_000) throw Error('invalid file');
        return JSON.parse(await sample.text());
    };
    const importTemplates = (incomingTemplates, api, tpl) => (async () => {
        try {
            const parsed = await parsedFile(incomingTemplates);
            const items = Array.isArray(parsed) ? parsed : parsed?.templates;
            if (!Array.isArray(items) || !items.length || items.length > 300 || items.some(t => !isMap(t) ||
                typeof t.name !== 'string' || !t.name.trim() || typeof t.user !== 'string' || !t.user.trim())) throw Error('invalid templates');
            const next = tpl.normalizeTemplates(items);
            if (new Set(next.map(t => t.id)).size !== next.length) throw Error('duplicate ids');
            if (disposed || !page.isConnected || !host.confirm('导入会替换现有模板。是否继续？')) return;
            api.db.aiTemplates = next;
            api.db.aiTemplateActiveId = next.find(t => t.id === api.db.aiTemplateActiveId)?.id || next[0]?.id || '';
            writeSettings({ templateId: api.db.aiTemplateActiveId });
            save(api);
            closeEditor(api, false);
            status.textContent = '模板已导入。';
        } catch { if (page.isConnected) status.textContent = '模板格式无效，当前模板未改动。'; }
        finally { incomingTemplates.value = ''; }
    })();
    const incomingPrefs = input('aiPrefsImportInput', '', 'file', { accept: 'application/json,.json', hidden: true });
    incomingPrefs.addEventListener('change', () => operate(async (api, tpl) => {
        try {
            const parsed = await parsedFile(incomingPrefs);
            const items = parsed?.aiPromptPrefs || parsed?.prefs || parsed;
            if (!isMap(items)) throw Error('invalid preferences');
            const incoming = {};
            for (const [taskId, meta] of Object.entries(tpl.TASK_PREF_META)) {
                if (!Object.hasOwn(items, taskId) || !isMap(items[taskId])) continue;
                const next = {};
                for (const f of meta.fields) {
                    if (!safeKey(f.key) || !Object.hasOwn(items[taskId], f.key)) continue;
                    const v = preferenceValue(f, items[taskId][f.key]);
                    if (v !== undefined) next[f.key] = v;
                }
                if (Object.keys(next).length) incoming[taskId] = next;
            }
            if (!Object.keys(incoming).length) throw Error('no known prefs');
            if (disposed || !page.isConnected) return;
            const next = { ...api.db.aiPromptPrefs };
            for (const [id, values] of Object.entries(incoming)) next[id] = { ...next[id], ...values };
            api.db.aiPromptPrefs = next;
            save(api);
            renderPrefs(api, tpl);
            status.textContent = '已合并已识别的长期偏好。';
        } catch { if (page.isConnected) status.textContent = '偏好格式无效，当前设置未改动。'; }
        finally { incomingPrefs.value = ''; }
    }));

    editor.addEventListener('cancel', event => {
        event.preventDefault();
        requestEditorClose(data());
    });
    editor.addEventListener('click', event => {
        if (event.target !== editor) return;
        const rect = editor.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) requestEditorClose(data());
    });
    prefsSection.append(
        wrap('tideActions',
            btn('导入偏好 JSON', () => incomingPrefs.click()),
            btn('导出偏好 JSON', () => operate(api => download('rehab-ai-prefs-' + today(api) + '.json', { aiPromptPrefs: api.db.aiPromptPrefs || {} }))),
            btn('全部恢复默认', () => operate((api, tpl) => {
                if (!host.confirm('恢复所有用途的长期偏好？')) return;
                tpl.resetAllPromptPrefs(api.db, () => save(api));
                renderPrefs(api, tpl);
                status.textContent = '长期偏好已恢复默认。';
            }))),
        prefList, incomingPrefs
    );
    page.append(editor);
    return {
        showEditor, importTemplates, renderPrefs,
        exportTemplates(api) { download('rehab-ai-templates-' + today(api) + '.json', { templates: templates(api) }); },
        dispose() {
            disposed = true;
            if (editor.open) {
                closeEditor(data(), false);
                host.navStack?.popType?.('modal', EDITOR_ID);
            }
            incomingPrefs.value = '';
            editor.remove();
        }
    };
}
