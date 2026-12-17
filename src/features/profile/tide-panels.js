import { PROFILE_ENTRIES } from './tide-catalog.js';

// Mount existing editors on demand without duplicating stores.
export function profilePanels({ data, host, doc, content, elements, jump, isCurrent }) {
    const { node, icon, button } = elements;
    const call = (name, ...args) => data()?.[name]?.(...args);
    const action = (text, glyph, perform) => button('action', perform, icon(glyph), text);
    const detail = text => node('p', 'panel-caption', text);
    const summary = (title, text) => {
        const line = node('div', 'fact');
        line.append(node('strong', '', title), node('small', '', text));
        return line;
    };
    let previousMarkup = '', editors, editorLoad;
    const loadEditors = () => editorLoad ||= import('./tide-pane-editors.js').then(m => (editors = m), error => {
        editorLoad = null;
        throw error;
    });
    const editor = (id, week) => openLocal('编辑器', async () => {
        const module = await loadEditors();
        return trigger => module.editHealthPane(data(), host, trigger, id, week);
    });
    const heading = (title, text = '') => {
        const card = node('section', 'card');
        card.append(node('h3', '', title));
        if (text) card.append(detail(text));
        return card;
    };

    function chips(values) {
        const result = node('div', 'chips');
        for (const [title, value, extra] of values) {
            const one = node('span', 'chip');
            one.append(title + ' ', node('strong', '', value));
            if (extra) one.append(' ' + extra);
            result.append(one);
        }
        return result;
    }

    function menu(title, glyph, perform, caption = '') {
        const text = node('span', 'entry-copy');
        text.append(node('strong', '', title));
        if (caption) text.append(node('small', '', caption));
        return button('entry', perform, icon(glyph, 'emblem'), text, icon('chevron_right', 'chevron'));
    }

    const templates = /** @type {HTMLTemplateElement|null} */ (doc.getElementById('profileSettingsTemplates'))?.content;
    const template = section => templates?.querySelector('[data-settings="' + section + '"]');

    function settings(source, children) {
        if (!source) return null;
        const root = node('div', 'native-settings');
        root.id = 'profileSettings';
        const card = /** @type {HTMLElement} */ (source.cloneNode(false));
        card.classList.remove('hidden');
        card.append(...children.filter(Boolean));
        root.append(card);
        return root;
    }

    function clones(children) { return Array.from(children || []).filter(Boolean).map(child => child.cloneNode(true)); }

    function repaintLegacy(name, renderer) {
        // This sink accepts only reviewed legacy renderer output.
        const html = call(renderer) || '';
        if (content.firstElementChild?.getAttribute('data-native-panel') === name && previousMarkup === html) return;
        if (name === 'goals' && !editors) {
            const wait = detail('正在加载体型预算…');
            content.replaceChildren(wait);
            loadEditors().then(() => { if (wait.isConnected) repaintLegacy(name, renderer); },
                () => { wait.textContent = '体型预算未加载，请返回重试。'; });
            return;
        }
        const input = /** @type {HTMLInputElement|null} */ (doc.activeElement);
        const activeId = content.contains(input) && input?.id;
        const selection = input?.tagName === 'INPUT' && [input.selectionStart, input.selectionEnd];
        const native = node('div', 'native-content');
        native.id = 'profileContent';
        native.dataset.nativePanel = native.dataset.tidePane = name;
        previousMarkup = html;
        native.innerHTML = html;
        if (name === 'goals') editors.layoutGoals(native, data(), host);
        content.replaceChildren(native);
        if (['actions', 'prescription-actions', 'routines'].includes(name)) call('bindLibraryActions', native);
        const replacement = /** @type {HTMLInputElement|null} */ (activeId && doc.getElementById(activeId));
        if (!replacement || !native.contains(replacement)) return;
        replacement.focus({ preventScroll: true });
        if (selection && replacement.tagName === 'INPUT' && selection.every(value => value != null)) {
            try { replacement.setSelectionRange(selection[0], selection[1]); } catch {}
        }
    }

    const links = {
        'ai-providers': ['打开供应商管理', event => host.aiProviderManager?.open?.('', event.currentTarget), '连接测试需手动触发。'],
        'ai-search': ['打开搜索服务设置', event => host.searchSettings?.open?.(event.currentTarget), '打开设置不会检索。'],
        'ai-usage': ['查看用量统计', event => openUsage(event)],
        appearance: ['打开主题设置', event => host.theme?.openSheet?.(event.currentTarget)],
        voice: ['打开语音设置', () => host.workoutVoice?.openSettings?.(), '支持 Web Speech / Legado。']
    };
    function singleAction(section) {
        const { title, icon, caption } = PROFILE_ENTRIES.get(section) || {};
        const [label, perform, tip = ''] = links[section];
        const card = heading(title, caption + '。' + tip);
        card.dataset.profileLauncher = section;
        card.append(action(label, icon, perform));
        return [card];
    }

    const ready = names => names.every(name => typeof data()?.[name] === 'function');
    async function ensureMethods(script, names) {
        if (ready(names)) return;
        await host.loadAppScript?.(script);
        if (!ready(names)) call('refreshModules');
        if (!ready(names)) throw new Error('Profile editor unavailable: ' + script);
    }

    function openLocal(label, load) {
        return async event => {
            const trigger = event.currentTarget;
            const focused = doc.activeElement;
            trigger.disabled = true;
            try {
                const open = await load();
                const active = doc.activeElement;
                if (trigger.isConnected && isCurrent() && [trigger, focused, doc.body].includes(active)) {
                    trigger.disabled = false;
                    trigger.focus({ preventScroll: true });
                    await open(trigger);
                }
            } catch {
                if (trigger.isConnected && isCurrent()) host.toast?.show?.(label + '未能打开，请重试。', 'error');
            } finally { trigger.disabled = false; }
        };
    }

    const openUsage = openLocal('用量记录', async () => {
        await ensureMethods('history-view', ['showAiUsageDialog']);
        return () => call('showAiUsageDialog');
    });

    const openSchedule = openLocal('训练设置', async () => {
        const { openTrainingScheduleEditor } = await import('./training-schedule-editor.js');
        return () => openTrainingScheduleEditor(data(), host);
    });

    function preparePrompts() {
        const root = content.querySelector('#profileSettings');
        const retryMode = /** @type {HTMLSelectElement|null} */ (root?.querySelector('#aiRetryMode'));
        if (!root || !retryMode) return;
        const initialized = () => {
            retryMode.value = data()?.db?.aiRetryMode || 'versioned';
        };
        const methods = ['saveAdviceSettings', 'toggleTemplateManager', 'exportTemplates', 'importTemplates'];
        if (ready(methods)) {
            initialized();
            return;
        }
        const controls = /** @type {(HTMLButtonElement|HTMLInputElement|HTMLSelectElement)[]} */ (
            Array.from(root.querySelectorAll(':is(button, input, select):enabled'))
        );
        const status = detail('');
        status.setAttribute('role', 'status');
        root.prepend(status);
        controls.forEach(control => { control.disabled = true; });
        const load = async () => {
            status.textContent = '正在加载本地 Prompt 设置…';
            root.setAttribute('aria-busy', 'true');
            try {
                await ensureMethods('advice-panel', methods);
                if (!root.isConnected) return;
                // The legacy attach frame also sets this selector.
                await new Promise(resolve => host.requestAnimationFrame(() => resolve(undefined)));
                if (!root.isConnected) return;
                initialized();
                controls.forEach(control => { control.disabled = false; });
                status.remove();
            } catch {
                if (!root.isConnected) return;
                status.textContent = '未能加载本地 Prompt 设置。';
                status.append(button('action', load, '重试'));
            } finally { root.removeAttribute('aria-busy'); }
        };
        load();
    }

    function useAi(section, model) {
        if (section === 'ai-overview') {
            const card = heading('连接与模型', model.peers
                ? model.activePeers + ' 已启用 · ' + model.peers + ' 个供应商'
                : '未配置供应商；不会发送请求。');
            for (const item of PROFILE_ENTRIES.values()) {
                if (item.route === 'ai' && item.id !== section) card.append(menu(item.title, item.icon, () => jump(item.id)));
            }
            return [card];
        }
        const ai = template('ai');
        const selected = section === 'ai-tasks'
            ? clones(ai?.querySelectorAll('#aiModelCacheStatus, .ai-settings-section[aria-labelledby="aiTimeoutSettingsTitle"], .ai-settings-section[aria-labelledby="aiTaskSettingsTitle"]'))
            : clones([ai?.querySelector('#aiRetryMode')?.closest('.ai-encrypt-section')]);
        const panel = settings(ai, selected);
        if (panel && section === 'ai-tasks') {
            const fold = /** @type {HTMLDetailsElement|null} */ (panel.querySelector('.ai-task-overrides-fold'));
            if (fold) fold.open = true;
        }
        return panel ? [panel] : [heading('设置暂不可用', '表单未加载，可刷新重试。')];
    }

    const backupControls = node => node.querySelector('[onclick^="backup."]');

    function syncPanel(retainedForm) {
        const source = template('sync');
        if (!source) return [heading('同步设置暂不可用')];
        const head = heading('同步空间', '打开或保存设置不会同步。旧空间只读。');
        const panel = retainedForm || settings(source, []);
        return [head, panel, menu('备份、导入与导出', 'inventory_2', () => jump('backup'))].filter(Boolean);
    }

    function backups() {
        const source = template('sync');
        const rows = Array.from(source?.querySelectorAll('.sync-backup-row') || [])
            .filter(backupControls);
        const controls = settings(source, clones([...rows, source?.querySelector('#backupImportInput')]));
        if (controls) controls.dataset.tidePane = 'backup';
        const head = heading('本地备份与恢复检查', '检查不会覆盖当前资料，恢复仍受保护。');
        const ai = template('ai');
        const encrypted = heading('加密 AI 配置', '上传、解密需明确操作；搜索不显示配置与密钥。');
        const exportConfig = ai?.querySelector('#aiEncryptPass')?.closest('.ai-encrypt-section');
        if (exportConfig) encrypted.append(exportConfig.cloneNode(true));
        const decryptConfig = data()?.db?.encryptedAi && ai?.querySelector('#aiDecryptSection');
        if (decryptConfig) encrypted.append(decryptConfig.cloneNode(true));
        return [head, controls, encrypted].filter(Boolean);
    }

    function system() {
        const source = template('experiments');
        const experiments = settings(source, clones(Array.from(source?.children || []).filter(child =>
            !child.classList.contains('ai-card-header')
        )));
        const version = call('detectAppVersion') || (host.appUpdate?.version ? 'v' + host.appUpdate.version : '未知');
        const status = '离线缓存' + (host.navigator?.serviceWorker?.controller ? '已接管' : '尚未接管');
        const card = heading('当前版本 ' + version, status + ' · 活动训练期间不会强制更新');
        const operations = node('div', 'actions');
        const update = button('action', () => call('checkAppUpdate'),
            icon('system_update'), node('span', '', '检测更新'));
        update.id = 'profileUpdateCheckBtn';
        update.disabled = !('serviceWorker' in host.navigator) || !!host.appUpdate?.checking;
        operations.append(update, action('复制版本信息', 'content_copy', () => call('copyAppVersionInfo')),
            action('调试工具', 'bug_report', () => call('toggleDebugTools')),
            action('安装 App', 'system_update', () => {
                if (host.__rehabInstallPrompt) host.pwaSupport?.install?.();
                else host.toast?.show?.('请从浏览器菜单添加到主屏幕。', 'info');
            }));
        const cachedName = node('span', '', '暂未获取');
        const localCache = detail('本地离线缓存名称：');
        localCache.append(cachedName);
        card.append(localCache, operations);
        Promise.resolve(call('refreshSwCacheName')).then(() => {
            if (cachedName.isConnected && data()?._cachedSwName) cachedName.textContent = data()._cachedSwName;
        }).catch(() => {});
        return [experiments, card].filter(Boolean);
    }

    function afterMount(section, retainedForm) {
        if (section === 'sync') {
            if (retainedForm) host.syncStatus?.render?.();
            else {
                const form = content.querySelector('#profileSettings');
                loadEditors().then(m => {
                    if (form?.isConnected) m.layoutSync(form, template('sync'), host);
                }, () => { if (form?.isConnected) form.textContent = '同步表单未加载，请返回重试。'; });
            }
        } else if (section === 'ai-tasks' || section === 'ai-prompts') {
            host.ai?.syncUI?.();
            if (section === 'ai-tasks') host.aiTaskSettings?.render?.();
            else preparePrompts();
        } else if (section === 'backup') {
            host.ai?.checkEncrypted?.();
        } else if (section === 'system') {
            call('syncExperimentSettingsUi');
        }
        host.credentialFields?.init?.();
    }

    const native = {
        goals: 'renderWeightLossPlanCard', actions: 'renderActionLibrary',
        'prescription-actions': 'renderPrescriptionActionLibrary', routines: 'renderRoutineLibraryPane',
        equipment: 'renderPlanEquipmentCard'
    };
    return {
        chips, menu, openSchedule,
        clear() { previousMarkup = ''; },
        paint(section, model, changed, retainedForm = null) {
            if (native[section]) return repaintLegacy(section, native[section]);
            if (!changed && links[section] && content.firstElementChild?.getAttribute('data-profile-launcher') === section) return;
            if (!changed && ['ai-tasks', 'ai-prompts', 'sync', 'backup', 'system'].includes(section)) return;
            previousMarkup = '';
            if (section === 'health-profile' || section === 'prescriptions') {
                const props = { node, heading, chips, action, call, editor, summary, detail, menu, jump, data, host };
                const render = module => content.replaceChildren(...(section === 'health-profile'
                    ? module.renderHealthPane(model, props) : module.renderRxPane(model, props)));
                if (editors) render(editors);
                else {
                    const wait = detail('正在加载档案…');
                    content.replaceChildren(wait);
                    loadEditors().then(m => { if (wait.isConnected) render(m); }, () => { wait.textContent = '未能加载，请返回重试。'; });
                }
                return;
            }
            const nodes = links[section] ? singleAction(section)
                : section.startsWith('ai-') ? useAi(section, model)
                : section === 'sync' ? syncPanel(retainedForm)
                : section === 'backup' ? backups()
                : section === 'system' ? system() : [];
            content.replaceChildren(...nodes);
            afterMount(section, retainedForm);
        }
    };
}
