// @ts-nocheck
(function attachAiProviderManager(root) {
    'use strict';

    const text = value => String(value == null ? '' : value);
    const cleanBaseUrl = value => text(value).trim().replace(/\/+$/, '');
    const sameEndpoint = (a, b) => Boolean(a && b && a.provider === b.provider
        && cleanBaseUrl(a.baseUrl) === cleanBaseUrl(b.baseUrl)
        && (a.provider !== 'acp' || text(a.acpCwd).trim() === text(b.acpCwd).trim()));
    const byId = id => document.getElementById(id);
    const el = (tag, className, content) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (content != null) node.textContent = content;
        return node;
    };
    const option = (value, label) => {
        const node = el('option', '', label);
        node.value = value;
        return node;
    };
    const empty = label => el('div', 'ai-provider-empty', label);
    const modelLabel = (model, detail) => {
        const label = el('span', 'ai-provider-model-labels');
        label.append(el('strong', '', model.displayName || model.id), el('small', '', detail));
        return label;
    };
    const focus = node => node?.focus({ preventScroll: true });
    const focusTitle = () => focus(byId('aiProviderManagerTitle'));
    const group = (title, ...fields) => {
        const box = el('fieldset', 'tide-provider-fields');
        box.append(el('legend', '', title), ...fields);
        return box;
    };
    const icon = name => {
        const node = el('span', 'material-symbols-rounded', name);
        node.setAttribute('aria-hidden', 'true');
        return node;
    };
    const button = (label, iconName, className = '', click) => {
        const node = el('button', className);
        node.type = 'button';
        if (iconName) node.append(icon(iconName));
        if (label) node.append(label);
        if (click) node.addEventListener('click', click);
        return node;
    };
    const iconButton = (glyph, title, click, style = '') => {
        const node = button('', glyph, 'ai-icon-btn ' + style, click);
        node.title = title;
        return node;
    };
    const familyFor = model => {
        const owner = text(model?.owned_by || model?.vendor || model?.publisher).trim();
        if (owner) return owner;
        const id = text(model?.id).toLowerCase();
        const rules = [
            [/^(gpt-|chatgpt-)/, 'GPT'], [/^o[134](?:-|$)/, 'OpenAI o-series'],
            [/claude/, 'Claude'], [/gemini/, 'Gemini'], [/deepseek/, 'DeepSeek'],
            [/qwen|qwq/, 'Qwen'], [/llama/, 'Llama'], [/mistral|mixtral/, 'Mistral'],
            [/embedding|embed/, 'Embedding']
        ];
        return rules.find(([pattern]) => pattern.test(id))?.[1] || '其他';
    };
    const profileList = (archived = false) => [...(root.ai?.cfg?.profiles || [])]
        .filter(profile => (profile.archived === true) === archived)
        .sort((a, b) => Number(a.enabled === false) - Number(b.enabled === false)
            || Number(a.sortOrder || 0) - Number(b.sortOrder || 0)
            || text(a.name).localeCompare(text(b.name)));
    const pendingModels = () => (root.ai?.models || []).filter(model => !text(model?.profileId).trim());

    const manager = {
        profileId: '',
        panel: 'list',
        detailTab: 'config',

        open(profileId = '', trigger, roomTab = '') {
            const frame = byId('aiProviderManager');
            if (!frame) return;
            const hidden = frame.classList.contains('hidden');
            if (roomTab && !hidden) return;
            this.roomEditor = Boolean(roomTab);
            if (hidden) {
                this.opener = trigger || document.activeElement;
                this.listState = {};
                this.pendingListFocus = null;
            }
            this.profileId = text(profileId);
            this.panel = roomTab === 'migration' ? 'migration' : this.profileId || roomTab ? 'detail' : 'list';
            this.detailTab = roomTab === 'models' ? 'models' : 'config';
            frame.classList.remove('hidden');
            frame.setAttribute('aria-hidden', 'false');
            this.render();
            focusTitle();
            root.navStack?.open?.('modal', 'aiProviderManager', () => this.close(true));
            if (!roomTab && this.panel !== 'list') root.navStack?.open?.('panel', 'aiProviderManagerPanel', () => this.showList(true));
        },

        close(direct) {
            if (!direct && root.navStack?.close?.('modal', 'aiProviderManager', () => this.close(true))) return;
            const fromRoom = this.roomEditor;
            this.roomEditor = false;
            byId('aiProviderManager')?.classList.add('hidden');
            byId('aiProviderManager')?.setAttribute('aria-hidden', 'true');
            this.disposeListRoom?.();
            this.disposeListRoom = null;
            byId('aiProviderManagerBody')?.replaceChildren();
            this.panel = 'list';
            this.profileId = '';
            this.detailTab = 'config';
            focus(this.opener);
            this.opener = null;
            if (fromRoom) root.dispatchEvent(new CustomEvent('rehab:provider-room-updated'));
            return true;
        },

        back() {
            return this.panel === 'list' ? this.close() : this.showList();
        },

        openPanel(panel, profileId = '') {
            this.panel = panel === 'migration' ? 'migration' : 'detail';
            this.profileId = this.panel === 'detail' ? text(profileId) : '';
            this.detailTab = 'config';
            this.render();
            focusTitle();
            root.navStack?.open?.('panel', 'aiProviderManagerPanel', () => this.showList(true));
        },

        showList(direct) {
            if (this.roomEditor) return this.close();
            if (!direct && root.navStack?.requestClose?.('panel', 'aiProviderManagerPanel')) return;
            const returnId = this.profileId ? 'profile:' + this.profileId : this.panel === 'migration' ? 'pending' : 'add';
            this.panel = 'list';
            this.profileId = '';
            this.detailTab = 'config';
            this.pendingListFocus = returnId;
            this.render();
            focusTitle();
            return true;
        },

        async persist({ redraw = true } = {}) {
            await root.ai.persist();
            root.ai.persistDataDb(false);
            root.ai.syncUI();
            if (redraw) this.render();
            else { this.renderSummary(); root.dispatchEvent(new CustomEvent('rehab:provider-room-updated')); }
            root.aiTaskSettings?.render?.();
        },

        renderSummary() {
            const profiles = (root.ai?.cfg?.profiles || []).filter(profile => profile.archived !== true);
            const summary = byId('aiProviderSummary');
            if (summary) summary.textContent = `${profiles.filter(profile => profile.enabled !== false).length} 已启用 / ${profiles.length} 个供应商`;
        },

        render() {
            this.renderSummary();
            const title = byId('aiProviderManagerTitle');
            const body = byId('aiProviderManagerBody');
            if (!body || body.closest('.hidden')) return;
            this.disposeListRoom?.();
            this.disposeListRoom = null;
            body.replaceChildren();
            if (this.panel === 'detail') this.renderDetail(body, title);
            else if (this.panel === 'migration') this.renderMigration(body, title);
            else this.renderList(body, title);
        },

        async renderList(body, title) {
            if (title) title.textContent = '供应商';
            const slot = el('div', 'pfPane tide-profile-sheet tide-provider-manager-list');
            body.append(slot);
            try {
                const [{ mountProviderRoom }] = await Promise.all([
                    import('./src/features/profile/tide-provider-room.js'),
                    root.loadAppCss?.('68-tide-profile-components'),
                    root.loadAppCss?.('68-tide-provider-room'),
                    root.loadAppCss?.('68-tide-health')
                ]);
                if (!slot.isConnected || this.panel !== 'list') return;
                this.disposeListRoom = mountProviderRoom({
                    host: root, content: slot, managerList: true, listState: this.listState,
                    openProvider: (profile, _trigger, tab) => this.openPanel(tab === 'migration' ? 'migration' : 'detail', profile?.id)
                });
                const back = this.pendingListFocus;
                this.pendingListFocus = null;
                if (back) focus(slot.querySelector(`[data-manager-return="${CSS.escape(back)}"]`) || byId('aiProviderManagerTitle'));
            } catch {
                if (slot.isConnected) slot.replaceChildren(empty('供应商界面暂未加载'), button('重试', 'refresh', 'md-btn md-btn-tonal', () => this.render()));
            }
        },

        renderMigration(body, title) {
            if (title) title.textContent = '待确认模型';
            const models = pendingModels();
            const profiles = profileList(false);
            const selected = new Set();
            const toolbar = el('div', 'ai-provider-toolbar');
            const target = el('select');
            target.setAttribute('aria-label', '指定供应商');
            target.append(option('', '选择目标供应商'), ...profiles.map(profile => option(profile.id, profile.name || profile.id)));
            const assign = button('指定所选', 'assignment', 'md-btn md-btn-filled');
            assign.disabled = true;
            const update = () => { assign.disabled = !target.value || !selected.size; };
            target.addEventListener('change', update);
            assign.addEventListener('click', async () => {
                root.ai.models = (root.ai.models || []).map(model => selected.has(model) && !model.profileId
                    ? { ...model, profileId: target.value, migrationStatus: 'confirmed' }
                    : model);
                await root.ai.persistModelCache();
                this.render();
            });
            toolbar.append(target, assign);
            const list = el('div', 'ai-provider-list');
            models.forEach(model => {
                const row = el('div', 'ai-provider-model-row');
                const check = el('input');
                check.type = 'checkbox';
                check.setAttribute('aria-label', `选择 ${model.id}`);
                check.addEventListener('change', () => { if (check.checked) selected.add(model); else selected.delete(model); update(); });
                const labels = modelLabel(model, `${model.provider || '未知类型'} · ${model.id}`);
                const remove = iconButton('delete', '删除待确认模型', async () => {
                    if (!confirm(`删除待确认模型 ${model.id}？`)) return;
                    root.ai.models = (root.ai.models || []).filter(item => item !== model);
                    await root.ai.persistModelCache();
                    this.render();
                }, 'is-danger');
                row.append(check, labels, remove);
                list.append(row);
            });
            if (!models.length) list.append(empty('没有待确认模型'));
            body.append(toolbar, list);
        },

        field(labelText, value = '', type = 'text') {
            const label = el('label', 'ai-provider-field');
            const input = el('input');
            input.type = type;
            input.value = value;
            label.append(el('span', '', labelText), input);
            return { label, input };
        },

        renderDetail(body, title) {
            const profile = (root.ai.cfg.profiles || []).find(item => item.id === this.profileId) || null;
            if (title) title.textContent = profile?.name || '添加供应商';
            const tabs = el('div', 'ai-provider-tabs');
            const configTab = button('配置', 'tune', '', () => selectTab(false));
            const modelsTab = button('模型', 'inventory_2', '', () => selectTab(true));
            const content = el('div');
            const selectTab = models => {
                this.detailTab = models ? 'models' : 'config';
                for (const [tab, active] of [[configTab, !models], [modelsTab, models]]) {
                    tab.classList.toggle('is-active', active);
                    tab.setAttribute('aria-pressed', String(active));
                }
                if (models) this.renderModelsPanel(content, profile); else this.renderConfig(content, profile);
            };
            tabs.append(configTab, modelsTab);
            body.append(tabs, content);
            selectTab(this.detailTab === 'models');
        },

        renderConfig(content, profile) {
            content.replaceChildren();
            content.className = 'ai-provider-config';
            const name = this.field('供应商名称', profile?.name || '');
            const typeWrap = el('label', 'ai-provider-field');
            const provider = el('select');
            [['openai', 'OpenAI 兼容'], ['openai-responses', 'OpenAI Responses'], ['claude', 'Claude'], ['gemini', 'Gemini'],
                ...(root.ai?.isProviderPluginEnabled?.('acp') || profile?.provider === 'acp' ? [['acp', 'Antigravity ACP (远程)']] : [])
            ].forEach(([value, label]) => provider.append(option(value, label)));
            provider.value = profile?.provider || 'openai';
            typeWrap.append(el('span', '', '接口类型'), provider);
            const baseUrl = this.field('Base URL', profile?.baseUrl || '', 'url');
            const apiKey = this.field('API Key', profile ? root.ai.apiKeyFor(profile.id) : '', 'password');
            apiKey.input.autocomplete = 'off';
            const actions = el('div', 'ai-provider-detail-actions tide-provider-savebar');
            const note = el('small', 'tide-provider-note', '保存并验证时才会连接。');
            let acpFields;
            const syncAcpUi = () => {
                if (acpFields) return acpFields.then(sync => sync?.());
                if (provider.value !== 'acp') return;
                acpFields = root.ai._acp().then(client => {
                    if (note.isConnected) return client?.enhanceProviderForm?.({ profile, provider, baseUrl, apiKey, actions: note, field: this.field });
                }).catch(() => { acpFields = null; });
            };
            provider.addEventListener('change', syncAcpUi);
            const save = button('保存并验证', 'save', 'md-btn md-btn-filled', () => this.saveDetails({
                profile, name: name.input.value, provider: provider.value, baseUrl: baseUrl.input.value, apiKey: apiKey.input.value,
                ...(provider.value === 'acp' ? root.acpClient?.readFormExtra?.(content, profile) : {})
            }, save));
            actions.append(button('取消', '', 'md-btn md-btn-tonal', () => this.showList()));
            if (profile) {
                const archive = button(profile.archived ? '恢复' : '归档', profile.archived ? 'restart_alt' : 'inventory_2', 'md-btn md-btn-tonal',
                    () => profile.archived ? this.restore(profile.id) : this.archive(profile.id));
                const remove = button('永久删除', 'delete_forever', 'md-btn md-btn-text ai-cache-danger', () => this.removeProvider(profile.id));
                actions.append(archive, remove);
            }
            actions.append(save);
            const status = el('div', 'ai-provider-bulk-status');
            status.id = 'aiProviderDetailStatus';
            status.setAttribute('role', 'status');
            const connection = group('连接与凭据', baseUrl.label, apiKey.label, note);
            connection.classList.add('tide-provider-connection');
            content.append(group('名称与协议', name.label, typeWrap), connection, status, actions);
            syncAcpUi();
        },

        async saveDetails(values, trigger) {
            const name = text(values.name).trim() || '未命名供应商';
            const baseUrl = cleanBaseUrl(values.baseUrl);
            const apiKey = text(values.apiKey).trim();
            if (!baseUrl || (!apiKey && root.ai?.requiresApiKey?.(values.provider) !== false)) return alert('请填写地址和凭据');
            trigger.disabled = true;
            const feedback = byId('aiProviderDetailStatus');
            if (feedback) feedback.textContent = '正在保存并读取模型目录…';
            const id = values.profile?.id || `provider_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            const meta = {
                ...(values.profile || {}), id, name, provider: values.provider, baseUrl,
                ...(values.provider === 'acp' ? { acpCwd: text(values.acpCwd).trim() } : {}),
                model: values.profile?.model || '', enabled: values.profile?.enabled !== false,
                archived: values.profile?.archived === true, sortOrder: values.profile?.sortOrder ?? profileList().length
            };
            let saved = false;
            let verified = false;
            let status = '';
            try {
                const helper = values.profile ? await root.ai.loadModelCatalogPure() : null;
                const index = root.ai.cfg.profiles.findIndex(item => item.id === id);
                if (values.profile && index < 0) throw new Error('profile deleted');
                const previous = index >= 0 ? root.ai.cfg.profiles[index] : null;
                const changed = !!previous && (!sameEndpoint(previous, meta) || root.ai.apiKeyFor(id) !== apiKey);
                if (index >= 0) root.ai.cfg.profiles[index] = meta; else root.ai.cfg.profiles.push(meta);
                if (apiKey) root.ai.keyMap[id] = apiKey; else delete root.ai.keyMap[id];
                if (changed) this.invalidateEndpointEvidence(meta, helper);
                if (root.ai.cfg.activeProfileId === id) root.ai.loadActiveProfileToForm();
                await root.ai.persistKeyMap();
                await root.ai.persist();
                saved = true;
                if (changed) await Promise.all([root.ai.persistModelCache(), root.ai.persistModelCandidates()]);
                root.ai.persistDataDb(false);
                const models = await this.discover(id);
                if (!values.profile && values.provider === 'acp' && trigger.isConnected) {
                    await root.acpClient?.afterDiscover?.(this, id, models);
                }
                verified = true;
                status = (changed ? '连接已更新。' : '供应商已保存。') + '已读取模型目录，不代表各项能力已经实测。';
            } catch (error) {
                // Do not echo arbitrary gateway responses, which may include credential-bearing URLs.
                const http = text(error?.status || error?.message).match(/^(4\d{2}|5\d{2})$/)?.[1];
                status = saved ? `供应商已保存，验证失败${http ? `（HTTP ${http}）` : ''}。可在此修改后重试，或永久删除此连接。`
                    : '未能保存供应商，请重试。';
            } finally {
                trigger.disabled = false;
                if (trigger.isConnected && this.panel === 'detail' && this.profileId === (values.profile?.id || '')) {
                    // Move from the draft to the actual saved ID, even when verification fails.
                    // Re-rendering then exposes deletion and makes retry edit rather than duplicate it.
                    if (saved) {
                        this.profileId = id;
                        this.detailTab = verified && !values.profile ? 'models' : 'config';
                        this.render();
                        focusTitle();
                        if (this.detailTab === 'models') root.toast?.show?.(status, 'success');
                    }
                    const feedback = byId('aiProviderDetailStatus');
                    if (feedback) feedback.textContent = status;
                }
                this.renderSummary();
                root.dispatchEvent(new CustomEvent('rehab:provider-room-updated'));
            }
        },

        invalidateEndpointEvidence(profile, helper) {
            root.aiReasoningPure?.clearProfileReasoningOverrides?.(null, profile.id);
            root.ai.models = (root.ai.models || []).map(model => {
                if (model.profileId !== profile.id) return model;
                const { id, displayName, alias, family, sizeTier, enabled, source } = model;
                return helper.normalizeCatalogModel({ id, displayName, alias, family, sizeTier, enabled, source }, {
                    profileId: profile.id, provider: profile.provider, baseUrl: profile.baseUrl
                });
            });
            if (root.ai.modelCandidates) delete root.ai.modelCandidates[profile.id];
        },

        async _fetchProfileModels(profile, key) {
            if (profile.provider === 'acp') return root.ai.fetchAcpModels(profile.baseUrl, key, profile.acpCwd);
            if (profile.provider === 'gemini') return root.ai.fetchGeminiModels(profile.baseUrl, key);
            if (profile.provider === 'claude') return root.ai.fetchClaudeModels(profile.baseUrl, key);
            return root.ai.fetchOpenAIModels(profile.baseUrl, key);
        },

        async discover(profileId) {
            const profile = root.ai.findProfile(profileId);
            if (!profile) throw new Error('供应商不存在');
            const key = root.ai.apiKeyFor(profileId);
            const models = await this._fetchProfileModels(profile, key);
            if (!Array.isArray(models) || !models.length) throw new Error('接口返回空模型列表，已保留上次结果');
            const fetchedAt = new Date().toISOString();
            const helper = await root.ai.loadModelCatalogPure();
            if (!sameEndpoint(profile, root.ai.findProfile(profileId)) || key !== root.ai.apiKeyFor(profileId)) {
                throw new Error('连接已变更，请重新刷新');
            }
            let normalized = models.map(model => helper.normalizeCatalogModel(model, {
                profileId, provider: profile.provider, baseUrl: profile.baseUrl, fetchedAt, source: 'discovered'
            })).filter(model => model.id);
            if (!normalized.length) throw new Error('接口未返回有效模型 ID');
            try {
                const ui = await import('./src/features/profile/provider-capability-editor.js');
                const current = new Map((root.ai.models || []).filter(m => m.profileId === profileId).map(m => [m.id, m]));
                normalized = await ui.enrichModels(normalized.map(m => ({ ...m, referenceChoice: current.get(m.id)?.referenceChoice })), profile);
            } catch { /* A missing optional catalog must not invalidate gateway discovery. */ }
            if (!sameEndpoint(profile, root.ai.findProfile(profileId)) || key !== root.ai.apiKeyFor(profileId)) {
                throw new Error('连接已变更，请重新刷新');
            }
            root.ai.modelCandidates = { ...(root.ai.modelCandidates || {}), [profileId]: { fetchedAt, models: normalized } };
            const refreshed = new Map(normalized.map(model => [model.id, model]));
            let updated = false;
            root.ai.models = (root.ai.models || []).map(model => {
                const fresh = model.profileId === profileId && refreshed.get(model.id);
                if (!fresh) return model;
                updated = true;
                return { ...fresh, displayName: model.displayName || fresh.displayName, alias: model.alias || fresh.alias,
                    family: model.family || fresh.family, enabled: model.enabled !== false, source: model.source || fresh.source,
                    referenceChoice: model.referenceChoice || fresh.referenceChoice,
                    referenceModel: fresh.referenceModel || model.referenceModel,
                    manualCapabilities: model.manualCapabilities, connectionChecks: model.connectionChecks,
                    transportEvidence: model.transportEvidence };
            });
            await root.ai.persistModelCandidates();
            if (updated) await root.ai.persistModelCache();
            return normalized;
        },

        async validateProvider(profileId) {
            const profile = root.ai.findProfile(profileId);
            if (!profile) throw new Error('供应商不存在');
            return this._fetchProfileModels(profile, root.ai.apiKeyFor(profileId));
        },

        renderModelsPanel(content, profile) {
            content.replaceChildren();
            content.className = 'ai-provider-models';
            if (!profile) {
                content.append(empty('请先保存供应商'));
                return;
            }
            const toolbar = el('div', 'ai-provider-toolbar');
            const refresh = button('刷新候选', 'refresh', 'md-btn md-btn-tonal', async () => {
                refresh.disabled = true;
                try { await this.discover(profile.id); this.renderModelsPanel(content, profile); }
                catch (error) { alert(text(error?.message || error)); }
                finally { refresh.disabled = false; }
            });
            const manual = button('手动添加', 'add', 'md-btn md-btn-tonal', () => this.addManual(profile.id, content));
            const clear = iconButton('delete_sweep', '清除候选记录', async () => {
                if (!confirm('仅清除候选记录，已添加模型和功能绑定不受影响。继续吗？')) return;
                delete root.ai.modelCandidates[profile.id]; await root.ai.persistModelCandidates(); this.renderModelsPanel(content, profile);
            });
            const enrich = button('自动补齐能力', '', 'md-btn md-btn-tonal', async () => {
                enrich.disabled = true;
                try {
                    const ui = await import('./src/features/profile/provider-capability-editor.js');
                    const count = await ui.enrichProvider(root.ai, profile, sameEndpoint);
                    this.renderModelsPanel(content, profile);
                    root.toast?.show?.('目录已匹配 ' + count + ' 个模型；未发送测试请求', 'success');
                } catch (error) { root.toast?.show?.(text(error?.message || error), 'error'); }
                finally { enrich.disabled = false; }
            });
            toolbar.append(refresh, manual, enrich, clear);
            const added = (root.ai.models || []).filter(model => model.profileId === profile.id);
            const snapshot = root.ai.modelCandidates?.[profile.id] || {};
            const candidates = (snapshot.models || []).filter(model => root.aiModelCatalogPure?.modelMatchesEndpoint?.(model, profile) !== false);
            const snapshotMeta = el('div', 'ai-provider-bulk-status', candidates.length && snapshot.fetchedAt
                ? `上次成功刷新：${new Date(snapshot.fetchedAt).toLocaleString()}`
                : '尚无成功刷新记录');
            const candidateSection = this.modelSection('候选模型', candidates, added, profile, true, content);
            const candidateIds = new Set(candidates.map(model => model.id));
            const addedRows = added.map(model => ({ ...model, notDiscovered: candidates.length > 0 && !candidateIds.has(model.id) }));
            const addedSection = this.modelSection('已添加模型', addedRows, addedRows, profile, false, content);
            content.append(toolbar, snapshotMeta, candidateSection, addedSection);
        },

        modelSection(titleText, models, added, profile, selectable, host) {
            const section = el('section', 'ai-provider-model-section');
            const heading = el('div', 'ai-provider-model-heading');
            heading.append(el('strong', '', `${titleText} (${models.length})`));
            const groups = new Map();
            models.forEach(model => { const family = familyFor(model); if (!groups.has(family)) groups.set(family, []); groups.get(family).push(model); });
            const addedIds = new Set(added.map(model => model.id));
            const selected = new Set();
            let updateCommit;
            if (selectable && models.length) {
                const commit = button('添加 0 个模型', 'playlist_add', 'md-btn md-btn-filled');
                const caption = commit.lastChild;
                commit.disabled = true;
                commit.addEventListener('click', () => this.addCandidates(profile.id, models.filter(model => selected.has(model.id)), host));
                heading.append(commit);
                updateCommit = () => { caption.textContent = `添加 ${selected.size} 个模型`; commit.disabled = !selected.size; };
            }
            section.append(heading);
            if (!models.length) {
                section.append(empty(selectable ? '暂无候选快照' : '尚未添加模型'));
                return section;
            }
            let searchInput = null;
            if (selectable) {
                const searchBar = el('div', 'ai-provider-toolbar ai-provider-model-search');
                searchInput = el('input');
                searchInput.type = 'search';
                searchInput.placeholder = '搜索候选模型';
                const selectVisible = button('全选结果', 'checklist', 'md-btn md-btn-tonal');
                selectVisible.addEventListener('click', () => {
                    section.querySelectorAll('.ai-provider-model-row').forEach(row => {
                        if (row.hidden) return;
                        const input = row.querySelector('input[type="checkbox"]');
                        if (!input || input.disabled) return;
                        input.checked = true;
                        const model = models.find(item => item.id === row.dataset.modelId);
                        if (model) selected.add(model.id);
                    });
                    updateCommit?.();
                });
                searchBar.append(searchInput, selectVisible);
                section.append(searchBar);
            }
            groups.forEach((rows, family) => {
                const group = el('div', 'ai-model-family');
                const groupHead = el('div', 'ai-model-family-title');
                groupHead.append(el('strong', '', family));
                if (selectable) {
                    const chooseGroup = button('全选分组', '', 'md-btn md-btn-text');
                    chooseGroup.addEventListener('click', () => {
                        rows.filter(model => !addedIds.has(model.id)).forEach(model => selected.add(model.id));
                        group.querySelectorAll('input[type="checkbox"]').forEach(input => { if (!input.disabled) input.checked = true; });
                        updateCommit?.();
                    });
                    groupHead.append(chooseGroup);
                }
                group.append(groupHead);
                rows.forEach(model => {
                    const row = el('div', 'ai-provider-model-row');
                    row.dataset.modelId = model.id;
                    row.dataset.search = `${model.displayName || ''} ${model.id || ''} ${family}`.toLowerCase();
                    if (selectable) {
                        const check = el('input'); check.type = 'checkbox';
                        check.disabled = addedIds.has(model.id);
                        check.setAttribute('aria-label', `选择 ${model.id}`);
                        check.addEventListener('change', () => { if (check.checked) selected.add(model.id); else selected.delete(model.id); updateCommit?.(); });
                        row.append(check);
                    }
                    row.append(modelLabel(model, model.referenceModel ? model.id + ' · 已匹配能力目录' : model.id));
                    if (selectable && addedIds.has(model.id)) row.append(el('span', 'ai-model-added', '已添加'));
                    if (!selectable) {
                        if (model.notDiscovered) row.append(el('span', 'ai-model-added', '本次未发现'));
                        const rename = iconButton('edit', '修改显示名称', () => this.renameModel(profile.id, model.id, host));
                        const remove = iconButton('delete', '删除模型', () => this.removeModel(profile.id, model.id, host), 'is-danger');
                        const capabilities = iconButton('tune', '能力与实测', async () => {
                            capabilities.disabled = true;
                            try {
                                const ui = await import('./src/features/profile/provider-capability-editor.js');
                                ui.openCapabilityEditor({ root, profile, id: model.id, row, opener: capabilities,
                                    sameEndpoint, onSave: () => this.renderModelsPanel(host, root.ai.findProfile(profile.id)) });
                            } catch { root.toast?.show?.('暂时无法打开能力设置', 'error'); }
                            finally { capabilities.disabled = false; }
                        });
                        capabilities.setAttribute('aria-label', '能力与实测 ' + model.id);
                        capabilities.setAttribute('aria-expanded', 'false');
                        const actions = el('div', 'ai-capability-row-actions');
                        actions.append(capabilities, rename, remove);
                        row.classList.add('has-capability-actions');
                        row.append(actions);
                    }
                    group.append(row);
                });
                section.append(group);
            });
            searchInput?.addEventListener('input', () => {
                const query = searchInput.value.trim().toLowerCase();
                section.querySelectorAll('.ai-model-family').forEach(group => {
                    let visible = 0;
                    group.querySelectorAll('.ai-provider-model-row').forEach(row => {
                        row.hidden = !row.dataset.search.includes(query);
                        if (!row.hidden) visible += 1;
                    });
                    group.hidden = visible === 0;
                });
            });
            return section;
        },

        async addCandidates(profileId, models, host) {
            const helper = await root.ai.loadModelCatalogPure();
            const parseManual = models.some(m => Array.isArray(m?.manualUnknownCapabilities))
                ? (await import('./src/features/profile/provider-manual-capabilities.js')).normalizeManualCapabilities : null;
            const profile = root.ai.findProfile(profileId);
            if (!profile) return;
            try {
                const ui = await import('./src/features/profile/provider-capability-editor.js');
                models = await ui.enrichModels(models, profile);
            } catch { /* Preserve manual and gateway-only model import when offline. */ }
            if (!sameEndpoint(profile, root.ai.findProfile(profileId))) return;
            const existing = new Map((root.ai.models || []).map(model => [`${model.profileId}::${model.id}`, model]));
            models.forEach(candidate => {
                const { manualUnknownCapabilities, ...model } = candidate || {};
                const key = `${profileId}::${model.id}`;
                if (!model.id || existing.has(key) || helper.modelMatchesEndpoint?.(model, profile) === false) return;
                const normalized = helper.normalizeCatalogModel(model, { profileId, provider: profile.provider, baseUrl: profile.baseUrl, source: model.source || 'manual' });
                const unknown = parseManual && Array.isArray(manualUnknownCapabilities)
                    ? parseManual(manualUnknownCapabilities.join(',')).custom
                    : [];
                if (unknown.length) normalized.capabilities = {
                    ...normalized.capabilities,
                    ...Object.fromEntries(unknown.map(capability => [capability, null]))
                };
                existing.set(key, normalized);
            });
            root.ai.models = Array.from(existing.values());
            await root.ai.persistModelCache();
            this.renderModelsPanel(host, profile);
            root.aiTaskSettings?.render?.();
        },

        async addManual(profileId, host) {
            const id = text(prompt('输入原始模型 ID')).trim();
            if (!id) return;
            const displayName = text(prompt('显示名称（可留空）', id)).trim() || id;
            const family = text(prompt('模型分组（可留空）', '')).trim();
            const capabilityInput = text(prompt('能力标签（可留空，逗号分隔，如 vision,reasoning,json,webSearch）', '')).trim();
            const manual = await import('./src/features/profile/provider-manual-capabilities.js');
            const { known, custom } = manual.normalizeManualCapabilities(capabilityInput);
            await this.addCandidates(profileId, [{
                id, displayName, family, capabilities: known, manualUnknownCapabilities: custom, source: 'manual'
            }], host);
        },

        impactedTasks(profileId, modelId) {
            return Object.entries(root.ai.cfg.taskRoutes || {}).filter(([, route]) => {
                const refs = [route?.primary, ...(route?.fallbacks || [])];
                return refs.some(ref => ref?.profileId === profileId && (modelId == null || ref.modelId === modelId));
            }).map(([taskId]) => root.ai.getTaskDefinition?.(taskId)?.label || taskId);
        },

        async removeModel(profileId, modelId, host) {
            const impacted = this.impactedTasks(profileId, modelId);
            const message = impacted.length ? `该模型正被以下功能使用：\n${impacted.join('\n')}\n\n删除后将标记为失效，继续吗？` : `删除模型 ${modelId}？`;
            if (!confirm(message)) return;
            root.ai.models = (root.ai.models || []).filter(model => !(model.profileId === profileId && model.id === modelId));
            await root.ai.persistModelCache();
            this.renderModelsPanel(host, root.ai.findProfile(profileId));
            root.aiTaskSettings?.render?.();
        },

        async renameModel(profileId, modelId, host) {
            const model = (root.ai.models || []).find(item => item.profileId === profileId && item.id === modelId);
            if (!model) return;
            const name = text(prompt('显示名称', model.displayName || model.id)).trim();
            if (!name) return;
            model.displayName = name;
            await root.ai.persistModelCache();
            this.renderModelsPanel(host, root.ai.findProfile(profileId));
        },

        async toggle(profileId) {
            const profile = root.ai.findProfile(profileId); if (!profile) return;
            profile.enabled = profile.enabled === false;
            await this.persist({ redraw: false });
        },

        async archive(profileId) {
            if (!confirm('归档后已有功能绑定将保留并标红。继续吗？')) return;
            const profile = root.ai.findProfile(profileId); if (!profile) return;
            profile.enabledBeforeArchive = profile.enabled !== false;
            profile.archived = true; profile.enabled = false;
            this.showList();
            await this.persist();
        },

        async restore(profileId, fromList = false) {
            const profile = root.ai.findProfile(profileId); if (!profile) return;
            profile.archived = false;
            profile.enabled = profile.enabledBeforeArchive !== false;
            delete profile.enabledBeforeArchive;
            if (!fromList) this.showList();
            await this.persist({ redraw: !fromList });
        },

        async removeProvider(profileId) {
            if (!root.ai.findProfile(profileId)) return;
            const impacted = this.impactedTasks(profileId);
            if (!confirm(`永久删除供应商、凭据和模型？${impacted.length ? `\n将影响 ${impacted.length} 个功能绑定。` : ''}`)) return;
            root.ai.cfg.profiles = root.ai.cfg.profiles.filter(profile => profile.id !== profileId);
            root.ai.models = (root.ai.models || []).filter(model => model.profileId !== profileId);
            if (root.ai.modelCandidates) delete root.ai.modelCandidates[profileId];
            delete root.ai.keyMap[profileId];
            root.aiReasoningPure?.clearProfileReasoningOverrides?.(null, profileId);
            await root.ai.idbDelete(root.ai.apiKeyKey(profileId));
            try { localStorage.removeItem(root.ai.apiKeyKey(profileId)); } catch {}
            if (root.ai.cfg.activeProfileId === profileId) {
                root.ai.cfg.activeProfileId = profileList(false)[0]?.id || '';
                root.ai.loadActiveProfileToForm();
            }
            await Promise.all([root.ai.persistKeyMap(), root.ai.persistModelCache(), root.ai.persistModelCandidates()]);
            this.showList();
            await this.persist();
        },

        async reorder(fromId, toId) {
            if (!fromId || !toId || fromId === toId) return;
            const rows = profileList().slice().sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
            const from = rows.findIndex(item => item.id === fromId); const to = rows.findIndex(item => item.id === toId);
            if (from < 0 || to < 0) return;
            const [moved] = rows.splice(from, 1); rows.splice(to, 0, moved);
            rows.forEach((profile, index) => { profile.sortOrder = index; });
            await this.persist({ redraw: false });
        }
    };

    root.aiProviderManager = manager;
    root.addEventListener('ai:ready', () => manager.renderSummary());
    root.addEventListener('ai:catalog-changed', () => manager.renderSummary());
})(window);
