// @ts-nocheck
(function attachSearchSettings(root) {
    const el = (tag, className, content) => { const node = document.createElement(tag); if (className) node.className = className; if (content != null) node.textContent = String(content); return node; };
    const icon = name => {
        const node = el('span', 'material-symbols-rounded', name);
        node.setAttribute('aria-hidden', 'true');
        return node;
    };
    const NETWORK_ONBOARDING_KEY = 'rehab.ai.networkOnboarding.v1';
    const text = value => String(value == null ? '' : value);
    const readJson = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || '') || fallback; } catch (_) { return fallback; } };
    function privacyCopy(taskId) {
        const id = text(taskId).trim();
        if (id.startsWith('food.')) return '仅发送餐品、品牌、地区、规格和用户明确附带的订单或图片信息；不会发送完整健康档案。';
        if (id.startsWith('advice.')) return '仅发送当前问题、必要的对话片段和用户明确附带的图片或附件摘要。';
        if (id.startsWith('rehab.')) return '仅发送本次康复处方文本、用户明确提供的症状更新和任务所需上下文。';
        if (id.startsWith('plan.')) return '仅发送生成当前计划所需的目标、限制和用户明确提供的上下文。';
        return '仅发送完成当前任务所需的信息，不会自动附带无关健康记录。';
    }
    function sourcePolicyChoices(taskId) {
        const profile = root.searchPolicyPure?.domainProfileForTask?.(taskId) || 'any';
        if (profile === 'food') return [['official-preferred', '品牌官方优先'], ['official-only', '仅品牌官方来源'], ['any', '允许所有来源']];
        if (profile === 'health') return [['official-preferred', '指南与公共卫生优先'], ['official-only', '仅指南与公共卫生来源'], ['any', '允许所有来源']];
        if (profile === 'training-health') return [['official-preferred', '训练健康来源优先'], ['official-only', '仅指南与公共卫生来源'], ['any', '允许所有来源']];
        return [['official-preferred', '官方优先'], ['official-only', '仅官方来源'], ['any', '允许所有来源']];
    }
    function updateProviderSelection(providerIds, providerId, checked) {
        const current = [...new Set((Array.isArray(providerIds) ? providerIds : []).map(value => text(value).trim()).filter(Boolean))];
        const id = text(providerId).trim();
        if (!id) return current;
        return checked ? [...current.filter(value => value !== id), id] : current.filter(value => value !== id);
    }
    function moveProviderSelection(providerIds, providerId, delta) {
        const current = updateProviderSelection(providerIds, '', false);
        const index = current.indexOf(text(providerId).trim());
        const target = Math.max(0, Math.min(current.length - 1, index + Number(delta || 0)));
        if (index < 0 || index === target) return current;
        const next = [...current];
        const [item] = next.splice(index, 1);
        next.splice(target, 0, item);
        return next;
    }
    const shouldShowOnboarding = (previousMode, nextMode, seen = false) => previousMode === 'off' && ['auto', 'required'].includes(nextMode) && seen !== true;
    const onboardingSeen = taskId => readJson(NETWORK_ONBOARDING_KEY, {})?.[text(taskId).trim()] === true;
    function markOnboardingSeen(taskId) {
        const stored = readJson(NETWORK_ONBOARDING_KEY, {});
        const next = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
        next[text(taskId).trim()] = true;
        try { localStorage.setItem(NETWORK_ONBOARDING_KEY, JSON.stringify(next)); } catch (_) { /* local-only preference */ }
    }
    function taskSection(options = {}) {
        const taskId = text(options.taskId).trim();
        const currentNetwork = options.currentNetwork;
        const saveRoute = options.saveRoute;
        if (!taskId || typeof currentNetwork !== 'function' || typeof saveRoute !== 'function') return null;
        const network = currentNetwork();
        const section = el('section', 'ai-task-network-settings');
        section.append(el('h3', '', '联网检索'), el('small', '', privacyCopy(taskId)));
        const saveNetwork = async patch => {
            const previous = currentNetwork();
            const nextNetwork = { ...previous, ...patch };
            if (shouldShowOnboarding(previous.mode, nextNetwork.mode, onboardingSeen(taskId))) {
                root.toast?.show?.(privacyCopy(taskId), 'info', 8000);
                markOnboardingSeen(taskId);
            }
            return saveRoute(nextNetwork);
        };
        const selectField = (label, choices, value, change) => {
            const wrap = el('label', 'ai-task-control');
            const select = el('select', 'ai-task-select');
            choices.forEach(([id, name]) => { const option = document.createElement('option'); option.value = id; option.textContent = name; select.append(option); });
            select.value = value; select.addEventListener('change', () => change(select.value));
            wrap.append(el('span', 'ai-task-control-label', label), select); return wrap;
        };
        section.append(
            selectField('联网模式', [['off', '不联网'], ['auto', '需要时联网'], ['required', '本次必须先核实']], network.mode, mode => saveNetwork({ mode })),
            selectField('执行顺序', [['native-first', '原生优先'], ['native-only', '仅模型原生'], ['external-first', '外部服务优先'], ['external-only', '仅外部服务']], network.execution, execution => saveNetwork({ execution })),
            selectField('来源策略', sourcePolicyChoices(taskId), network.sourcePolicy, sourcePolicy => saveNetwork({ sourcePolicy })),
            selectField('不可用时', [['local-estimate', '保留本地估算'], ['ask-user', '要求补充信息'], ['fail', '停止并提示失败']], network.fallback, fallback => saveNetwork({ fallback }))
        );
        const capability = root.searchRegistry?.nativeCapabilityState?.({ ...(root.ai?.resolveTaskConfig?.(taskId) || {}), network })
            || { usable: false, reason: '当前模型的原生联网能力尚未确认', actions: ['改用外部服务优先'] };
        const capabilityBox = el('div', `ai-task-network-capability is-${capability.usable ? 'available' : 'unavailable'}`);
        capabilityBox.append(icon(capability.usable ? 'verified' : 'info'), el('span', '', capability.reason));
        (capability.actions || []).slice(0, 3).forEach(action => {
            const button = el('button', 'md-btn md-btn-tonal', action); button.type = 'button';
            button.addEventListener('click', () => {
                if (action.includes('外部服务优先')) return saveNetwork({ execution: 'external-first' });
                if (action.includes('移除') && action.includes('域名')) return saveNetwork({ allowedDomains: [] });
                if (action.includes('配置外部搜索服务')) { options.closeSheet?.(); return manager.open(); }
                return undefined;
            });
            capabilityBox.append(button);
        });
        section.append(capabilityBox);
        const advanced = document.createElement('details'); advanced.className = 'ai-task-network-advanced'; advanced.append(el('summary', '', '高级选项'));
        const providerBox = el('div', 'ai-task-network-providers'); providerBox.append(el('strong', '', '外部服务顺序'));
        const providers = root.searchStore?.getProviders?.() || [];
        const byId = new Map(providers.map(provider => [provider.id, provider]));
        const selectedProviders = Array.isArray(network.providerIds) ? network.providerIds : [];
        const allProviderIds = [...new Set([...selectedProviders, ...providers.map(provider => provider.id)])];
        if (!allProviderIds.length) providerBox.append(el('small', '', '尚未配置外部搜索服务'));
        allProviderIds.forEach(providerId => {
            const provider = byId.get(providerId);
            const selectedIndex = selectedProviders.indexOf(providerId);
            const selected = selectedIndex >= 0;
            const state = !provider ? '已删除' : provider.archived ? '已归档' : provider.enabled === false ? '已禁用' : '';
            const line = el('div', 'ai-task-network-provider');
            const check = document.createElement('input'); check.type = 'checkbox'; check.checked = selected; check.disabled = !selected && !!state;
            check.addEventListener('change', () => saveNetwork({ providerIds: updateProviderSelection(currentNetwork().providerIds || [], providerId, check.checked) }));
            line.append(check, el('span', '', `${selected ? `${selectedIndex + 1}. ` : ''}${provider?.name || providerId}${state ? ` · ${state}` : ''}`));
            if (selected) {
                const controls = el('span', 'ai-task-network-provider-order');
                for (const [symbol, title, delta] of [['arrow_upward', '上移', -1], ['arrow_downward', '下移', 1]]) {
                    const move = el('button', 'md-icon-btn ai-task-network-order-btn'); move.type = 'button'; move.title = title; move.setAttribute('aria-label', title); move.append(icon(symbol), el('span', 'ai-task-order-caption', title));
                    move.disabled = delta < 0 ? selectedIndex === 0 : selectedIndex === selectedProviders.length - 1;
                    move.addEventListener('click', () => saveNetwork({ providerIds: moveProviderSelection(currentNetwork().providerIds || [], providerId, delta) }));
                    controls.append(move);
                }
                line.append(controls);
            }
            providerBox.append(line);
        });
        const domains = el('textarea', 'ai-task-network-domains'); domains.rows = 3; domains.placeholder = 'example.com，一行一个；最多 20 项'; domains.value = (network.allowedDomains || []).join('\n');
        domains.addEventListener('change', () => saveNetwork({ allowedDomains: domains.value.split(/[\n,，\s]+/).filter(Boolean) }));
        const domainField = el('label', 'ai-task-control'); domainField.append(el('span', 'ai-task-control-label', '任务域名白名单（只会收紧全局规则）'), domains);
        advanced.append(providerBox, domainField); section.append(advanced);
        return section;
    }
    const byId = id => document.getElementById(id);
    const focus = node => node?.focus({ preventScroll: true });
    const focusTitle = () => focus(byId('searchProviderManagerTitle'));
    const group = (title, className, ...fields) => {
        const box = el('fieldset', 'tide-provider-fields ' + className);
        box.append(el('legend', '', title), ...fields);
        return box;
    };
    const manager = {
        panel: 'list',
        open(trigger, roomBox) {
            const frame = byId('searchProviderManager');
            if (!frame) return;
            const hidden = frame.classList.contains('hidden');
            if (roomBox && !hidden) return;
            this.roomEditor = Boolean(roomBox);
            if (hidden) this.opener = trigger || document.activeElement;
            frame.classList.remove('hidden');
            frame.setAttribute('aria-hidden', 'false');
            if (roomBox) this.edit(roomBox.provider || { id: 'search_' + Date.now().toString(36), name: '', type: 'tavily',
                enabled: true, archived: false, options: { maxResults: 5, timeoutMs: 8000 } }, trigger, !roomBox.provider);
            else this.renderList();
            focusTitle();
            root.navStack?.open?.('modal', 'searchProviderManager', () => this.close(true));
        },
        openRoomEditor(provider, trigger) {
            this.open(trigger, { provider });
        },
        close(direct = false) {
            if (!direct && root.navStack?.close?.('modal', 'searchProviderManager', () => this.close(true))) return true;
            const fromRoom = this.roomEditor;
            this.roomEditor = false;
            byId('searchProviderManager')?.classList.add('hidden');
            byId('searchProviderManager')?.setAttribute('aria-hidden', 'true');
            byId('searchProviderManagerBody')?.replaceChildren();
            this.panel = 'list';
            focus(this.opener);
            this.opener = null;
            this.listTrigger = null;
            if (fromRoom) root.dispatchEvent(new CustomEvent('rehab:search-room-updated'));
            return true;
        },
        back() {
            return this.panel === 'edit' ? this.showList() : this.close();
        },
        showList(direct = false) {
            if (this.roomEditor) return this.close();
            if (!direct && root.navStack?.requestClose?.('panel', 'searchProviderEditor')) return true;
            this.renderList(true);
            return true;
        },
        render() { return this.renderList(); },
        async renderList(restoreFocus = false) {
            this.panel = 'list';
            const title = byId('searchProviderManagerTitle');
            if (title) title.textContent = '联网检索';
            const body = byId('searchProviderManagerBody');
            if (!body) return;
            const renderToken = this.listRender = {};
            await root.searchStore?.init?.();
            if (this.listRender !== renderToken || this.panel !== 'list' || byId('searchProviderManager')?.classList.contains('hidden')) return;
            body.replaceChildren();
            const providers = root.searchStore?.getConfiguredProviders?.() || [];
            body.append(el('p', '', '内置免 Key 来源在教练或任务联网设置中选择，不需要在此添加。'));
            if (!providers.length) body.append(el('p', 'search-settings-empty', '未配置外部搜索服务；食物核实将保持离线或使用模型原生联网。'));
            providers.forEach((provider, index) => body.append(this.providerRow(provider, index, providers.length)));
            const add = el('button', 'md-btn md-btn-filled search-provider-add');
            add.type = 'button';
            add.dataset.managerReturn = 'add';
            add.append(icon('add'), document.createTextNode('添加搜索服务'));
            add.addEventListener('click', () => this.edit({ id: `search_${Date.now().toString(36)}`, name: '搜索服务', type: 'tavily', enabled: true, archived: false, options: { maxResults: 5, timeoutMs: 8000 } }, add, true));
            body.append(add);
            if (restoreFocus) {
                const previous = [...body.querySelectorAll('[data-manager-return]')].find(item => item.dataset.managerReturn === this.listTrigger);
                if (previous) focus(previous); else focusTitle();
            }
            this.updateSummary();
        },
        providerRow(provider, index = 0, total = 1) {
            const row = el('section', 'search-provider-row');
            const meta = el('div', 'search-provider-meta');
            meta.append(el('strong', '', provider.name), el('small', '', `${provider.type} · ${provider.archived ? '已归档' : provider.enabled ? '已启用' : '已停用'}`));

            const actions = el('div', 'search-provider-actions');
            const order = el('div', 'search-provider-order');
            order.setAttribute('aria-label', '调整搜索服务顺序');
            for (const [symbol, label, delta] of [['arrow_upward', '上移', -1], ['arrow_downward', '下移', 1]]) {
                const move = el('button', 'md-icon-btn search-provider-order-btn');
                move.type = 'button';
                move.title = label;
                move.setAttribute('aria-label', label);
                move.disabled = delta < 0 ? index === 0 : index === total - 1;
                move.append(icon(symbol));
                move.addEventListener('click', async () => {
                    await root.searchStore.moveProvider(provider.id, delta);
                    this.renderList();
                });
                order.append(move);
            }
            const edit = el('button', 'md-btn md-btn-tonal search-provider-manage-btn');
            edit.type = 'button';
            edit.dataset.managerReturn = 'provider:' + provider.id;
            edit.setAttribute('aria-label', `管理 ${provider.name}`);
            edit.append(icon('tune'), el('span', 'search-provider-manage-label', '管理'));
            edit.addEventListener('click', () => this.edit(provider, edit));
            actions.append(order, edit);
            row.append(meta, actions);
            return row;
        },
        edit(provider, trigger, isNew = false) {
            this.listTrigger = trigger?.dataset.managerReturn;
            this.panel = 'edit';
            if (!this.roomEditor) root.navStack?.open?.('panel', 'searchProviderEditor', () => this.showList(true));
            const title = byId('searchProviderManagerTitle');
            if (title) title.textContent = isNew ? '添加搜索服务' : '编辑搜索服务';
            const body = byId('searchProviderManagerBody');
            if (!body) return;
            body.replaceChildren();
            const form = el('form', 'search-provider-form');
            form.noValidate = true;

            const field = (label, value, type = 'text', placeholder = '') => {
                const wrap = el('label', 'search-provider-field');
                const input = document.createElement('input');
                input.className = 'search-provider-control';
                input.type = type;
                input.value = value || '';
                input.placeholder = placeholder || label;
                input.name = label;
                if (type === 'password') input.autocomplete = 'new-password';
                wrap.append(el('span', 'search-provider-field-label', label), input);
                return { wrap, input };
            };

            const name = field('名称', provider.name, 'text', '例如：Tavily 主服务');
            const key = field('API Key', '', 'password', '留空则保持现有密钥');
            key.wrap.classList.add('search-provider-field-wide');

            const typeWrap = el('label', 'search-provider-field');
            const type = document.createElement('select');
            type.className = 'search-provider-control';
            type.name = '类型';
            [
                ['tavily', 'Tavily'], ['brave', 'Brave Search'], ['exa', 'Exa'],
                ['jina', 'Jina Search / Reader'], ['serper', 'Serper'],
                ['searxng', 'SearXNG（自托管）'], ['duckduckgo', 'DuckDuckGo Instant Answers（实验）']
            ].forEach(([value, label]) => {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = label;
                option.selected = provider.type === value;
                type.append(option);
            });
            typeWrap.append(el('span', 'search-provider-field-label', '类型'), type);

            const endpoint = field('SearXNG 地址', provider.options?.baseUrl || '', 'url', 'https://search.example.com');
            endpoint.wrap.classList.add('search-provider-field-wide');

            const enabled = document.createElement('input');
            enabled.type = 'checkbox';
            enabled.checked = provider.enabled !== false;
            const enabledWrap = el('label', 'md-switch search-provider-enabled');
            enabledWrap.append(el('span', '', '启用此服务'), enabled);

            const actions = el('div', 'search-provider-form-actions tide-provider-savebar');
            const cancel = el('button', 'md-btn md-btn-tonal', '取消');
            cancel.type = 'button';
            cancel.addEventListener('click', () => this.showList());
            const archive = el('button', 'md-btn md-btn-tonal', provider.archived ? '取消归档' : '归档');
            archive.type = 'button';
            archive.addEventListener('click', async () => {
                await root.searchStore.archiveProvider(provider.id, !provider.archived);
                this.showList();
            });
            const remove = el('button', 'md-btn md-btn-tonal search-provider-remove', '删除');
            remove.type = 'button';
            remove.addEventListener('click', async () => {
                if (!root.confirm?.('删除此搜索服务及其本机密钥？')) return;
                await root.searchStore.removeProvider(provider.id);
                this.showList();
            });
            const test = el('button', 'md-btn md-btn-tonal', '测试连接');
            test.type = 'button';
            const save = el('button', 'md-btn md-btn-filled search-provider-save', '保存');
            save.type = 'submit';
            actions.append(cancel);
            if (!isNew) actions.append(archive, remove);
            actions.append(test, save);

            form.append(group('名称与类型', 'tide-provider-identity', name.wrap, typeWrap),
                group('连接设置', 'tide-provider-connection', endpoint.wrap, key.wrap, enabledWrap,
                    el('small', 'tide-provider-note', '只在手动测试时发送连接请求。')), actions);
            const value = () => ({ ...provider, name: name.input.value, type: type.value, enabled: enabled.checked, options: { ...provider.options, baseUrl: endpoint.input.value } });
            const refreshFields = () => {
                endpoint.wrap.hidden = type.value !== 'searxng';
                key.wrap.hidden = ['searxng', 'duckduckgo'].includes(type.value);
            };
            type.addEventListener('change', refreshFields);
            refreshFields();
            test.addEventListener('click', async () => {
                test.disabled = true;
                try {
                    await root.searchAdapters?.test?.(value(), key.input.value || root.searchStore?.apiKeyFor?.(provider.id));
                    root.toast?.show?.('搜索服务连接正常', 'success');
                } catch (error) {
                    root.toast?.show?.(root.searchAdapters?.errorMessage?.(error?.code) || '测试失败', 'error');
                } finally {
                    test.disabled = false;
                }
            });
            form.addEventListener('submit', async event => {
                event.preventDefault();
                await root.searchStore.saveProvider(value(), key.input.value);
                this.showList();
            });
            body.append(form);
            focusTitle();
        },
        updateSummary() {
            const node = document.getElementById('searchProviderSummary'); if (!node) return;
            const enabled = root.searchRegistry?.list?.(root.ai?.getTaskNetworkPolicy?.('food.verify') || {})?.length || 0;
            node.textContent = enabled ? `食物核实：可用 ${enabled} 个后备服务` : '未配置 · 仅使用本地估算';
        },
        taskSection,
        taskPolicy: { privacyCopy, sourcePolicyChoices, updateProviderSelection, moveProviderSelection,
            shouldShowOnboarding, onboardingSeen, markOnboardingSeen },
        _test: { privacyCopy, updateProviderSelection, moveProviderSelection, shouldShowOnboarding }
    };
    root.searchSettings = manager;
    root.addEventListener?.('ai:ready', () => root.searchStore?.init?.().then(() => manager.updateSummary()).catch(() => {}));
})(window);
