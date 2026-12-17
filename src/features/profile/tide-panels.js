import { PROFILE_ENTRIES, profileTrainingSummary } from './tide-catalog.js';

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
    let previousMarkup = '';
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
        const input = /** @type {HTMLInputElement|null} */ (doc.activeElement);
        const activeId = content.contains(input) && input?.id;
        const selection = input?.tagName === 'INPUT' && [input.selectionStart, input.selectionEnd];
        const native = node('div', 'native-content');
        native.id = 'profileContent';
        native.dataset.nativePanel = name;
        previousMarkup = html;
        native.innerHTML = html;
        content.replaceChildren(native);
        if (['actions', 'prescription-actions', 'routines'].includes(name)) call('bindLibraryActions', native);
        const replacement = /** @type {HTMLInputElement|null} */ (activeId && doc.getElementById(activeId));
        if (!replacement || !native.contains(replacement)) return;
        replacement.focus({ preventScroll: true });
        if (selection && replacement.tagName === 'INPUT' && selection.every(value => value != null)) {
            try { replacement.setSelectionRange(selection[0], selection[1]); } catch {}
        }
    }

    function health(model) {
        const profile = heading('基础资料', '资料与测量分开记录；修改档案不改历史体重。');
        profile.append(chips([
            ['姓名', model.name], ['最近体重', model.weightLabel || '未记录', model.weightDate],
            ['身高', model.heightLabel || '未记录'],
            ['BMI', model.bmi || '—'], ['年龄', model.age == null ? '—' : model.age + ' 岁'],
            ['静息心率', model.pulse == null ? '—' : model.pulse + ' bpm']
        ]));
        const tools = node('div', 'actions');
        tools.append(action('编辑档案', 'edit', () => call('openProfileModal')),
            action('训练周总结', 'summarize', () => call('openWeeklySummarySheet')),
            action('训练月总结', 'calendar_month', () => call('openMonthlySummarySheet')));
        profile.append(tools);
        const conditions = heading('身体状况与检查', '来源按档案显示；未注明不视为医生确诊。');
        for (const condition of model.conditions) {
            const sources = { doctor: '医生确诊', clinician: '医生确诊', clinical: '医生确诊', rehab: '康复评估', self: '本人自述', self_reported: '本人自述' };
            const source = sources[condition.source] || '来源未标明';
            const line = summary(condition.label || '未命名记录', [source, condition.bodyPart].filter(Boolean).join(' · '));
            if (condition.note) line.append(detail(condition.note));
            if (Array.isArray(condition.avoid) && condition.avoid.length) line.append(detail('档案注明避免：' + condition.avoid.join('、')));
            conditions.append(line);
        }
        for (const exam of model.exams) {
            const line = node('details', 'fact');
            line.append(node('summary', '', [exam.date, exam.item || '检查记录'].filter(Boolean).join(' · ')));
            if (exam.result) line.append(detail(exam.result));
            if (exam.note) line.append(detail(exam.note));
            conditions.append(line);
        }
        if (!model.conditions.length && !model.exams.length) conditions.append(detail('暂无身体状况或检查记录。'));
        const preferences = heading('过敏、不耐受与偏好', '健康限制与偏好分别记录。');
        preferences.append(detail('过敏或不耐受：' + (model.allergies.join('、') || '未记录')),
            detail('偏好运动：' + (model.sports.join('、') || '未记录')),
            detail('档案器材：' + (model.equipment.join('、') || '未记录')));
        const log = profileTrainingSummary(data(), host);
        const training = heading('训练与恢复概览', log.goalLabel || '来自训练历史与已保存反馈。');
        training.append(chips([['本周训练', log.weekDone + ' 次'], ['周目标', log.weekDone + '/' + log.weekGoal + ' 次'],
            ['累计训练', log.total + ' 次'], ['恢复评估', log.recovery],
            ['最近疼痛反馈', log.pain == null ? '未记录' : log.pain + '/10']]));
        return [profile, training, conditions, preferences];
    }

    function prescriptions(model) {
        const latest = heading('康复周处方', model.rx
            ? [model.rxVersion && '版本 ' + model.rxVersion, '周开始 ' + model.week,
                model.rx.followUpDate && '复诊 ' + model.rx.followUpDate].filter(Boolean).join(' · ')
            : '暂无已录入的康复周处方。');
        const tools = node('div', 'actions');
        tools.append(action('录入周处方', 'edit_note', () => call('openRehabWeeklySheet')));
        if (model.rx) tools.append(action('核对本周处方', 'clinical_notes', () => call('openRehabWeeklySheet', model.week)));
        tools.append(action('查看处方动作库', 'exercise', () => jump('prescription-actions')));
        latest.append(tools);
        const actions = heading('本周动作与剂量', '仅显示已保存处方，不解除停做。开练前仍需核对新处方。');
        const items = Array.isArray(model.rx?.actions) ? model.rx.actions.filter(item => item && !item.deleted) : [];
        for (const item of items) {
            const status = item.status ? call('rehabStatusLabel', item.status) || item.status : '状态未记录';
            const dose = item.spec ? call('rehabSpecLabel', item.spec, item.status) : '剂量待补充';
            actions.append(summary(item.name || item.displayName || '未命名动作', [status, dose].filter(Boolean).join(' · ')));
        }
        if (!items.length) actions.append(detail('暂无可显示的动作。'));
        const archive = heading('既往记录', '按周核对既往处方；未确认不视为当前处方。');
        for (const week of model.prescriptions.slice(1)) archive.append(
            menu(week.weekStart, 'history', () => call('openRehabWeeklySheet', week.weekStart))
        );
        if (model.prescriptions.length <= 1) archive.append(detail('暂无既往周处方。'));
        return [latest, actions, archive];
    }

    const links = {
        'ai-providers': ['打开供应商管理', () => host.aiProviderManager?.open?.(), '连接测试需手动触发。'],
        'ai-search': ['打开搜索服务设置', () => host.searchSettings?.open?.(), '打开设置不会检索。'],
        'ai-usage': ['查看用量统计', event => openUsage(event)],
        appearance: ['打开主题设置', () => host.theme?.openSheet?.()],
        voice: ['打开语音设置', () => host.workoutVoice?.openSettings?.(), '支持 Web Speech / Legado。']
    };
    function singleAction(section) {
        const { title, icon, caption } = PROFILE_ENTRIES.get(section) || {};
        const [label, perform, tip = ''] = links[section];
        const card = heading(title, caption + '。' + tip);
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
            trigger.disabled = true;
            try {
                const open = await load();
                if (trigger.isConnected && isCurrent()) await open();
            } catch {
                if (trigger.isConnected) host.toast?.show?.(label + '未能打开，请重试。', 'error');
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
        const syncActions = source.querySelector('.sync-actions');
        const controls = /** @type {HTMLElement} */ (syncActions?.cloneNode(false));
        if (controls && syncActions) controls.append(...clones(Array.from(syncActions.children)
            .filter(child => child.id !== 'backupImportInput' && !backupControls(child))));
        const head = heading('同步空间', '打开设置不自动同步。旧空间只读；Sol 用独立空间。');
        const panel = retainedForm || settings(source, [...clones(Array.from(source.children).filter(child => child !== syncActions)), controls]);
        return [head, panel, menu('备份、导入与导出', 'inventory_2', () => jump('backup'))].filter(Boolean);
    }

    function backups() {
        const source = template('sync');
        const rows = Array.from(source?.querySelectorAll('.sync-backup-row') || [])
            .filter(backupControls);
        const controls = settings(source, clones([...rows, source?.querySelector('#backupImportInput')]));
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
            if (!retainedForm) host.sync?.initUI?.();
            host.syncStatus?.render?.();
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
            if (!changed && ['ai-tasks', 'ai-prompts', 'sync', 'backup', 'system'].includes(section)) return;
            previousMarkup = '';
            const nodes = section === 'health-profile' ? health(model)
                : section === 'prescriptions' ? prescriptions(model)
                : links[section] ? singleAction(section)
                : section.startsWith('ai-') ? useAi(section, model)
                : section === 'sync' ? syncPanel(retainedForm)
                : section === 'backup' ? backups()
                : section === 'system' ? system() : [];
            content.replaceChildren(...nodes);
            afterMount(section, retainedForm);
        }
    };
}
