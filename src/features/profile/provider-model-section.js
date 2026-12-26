// @ts-nocheck
// Model-tab renderer loaded only when explicitly opened.
export function paintProviderModels(manager, content, profile, kit) {
    const { root, el, empty, button, iconButton, modelLabel, text, sameEndpoint } = kit;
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
        function renderModelsPanel(content, profile) {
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
                const candidates = { ...root.ai.modelCandidates }; delete candidates[profile.id];
                try { await root.ai.commitModelCatalog(root.ai.models, { strict: true, aux: { candidates } }); this.renderModelsPanel(content, profile); }
                catch(e) { alert(e.message); }
            });
            const enrich = button('自动补齐能力', '', 'md-btn md-btn-tonal', async () => {
                enrich.disabled = true;
                try {
                    const ui = await import('./provider-capability-editor.js');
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
            const candidateSection = modelSection.call(this, '候选模型', candidates, added, profile, true, content);
            const candidateIds = new Set(candidates.map(model => model.id));
            const addedRows = added.map(model => ({ ...model, notDiscovered: candidates.length > 0 && !candidateIds.has(model.id) }));
            const addedSection = modelSection.call(this, '已添加模型', addedRows, addedRows, profile, false, content);
            content.append(toolbar, snapshotMeta, candidateSection, addedSection);
        }

        function modelSection(titleText, models, added, profile, selectable, host) {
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
            if (!selectable && models.length) heading.append(button('批量管理', '', 'md-btn md-btn-tonal', async () => {
                const ui = await import('./model-batch.js');
                ui.mountBatch({ host: root, target: host, models, search: true,
                    close: () => this.renderModelsPanel(host, root.ai.findProfile(profile.id)) });
            }));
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
                                const ui = await import('./provider-capability-editor.js');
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
        }
    renderModelsPanel.call(manager, content, profile);
}
