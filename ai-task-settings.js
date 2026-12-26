// @ts-nocheck
(function attachAiTaskSettings(root) {
    'use strict';

    const DEPTHS = [
        { value: 'auto', label: '\u81ea\u52a8', title: '\u81ea\u52a8', shortLabel: '\u81ea\u52a8', icon: 'auto_awesome', cssTier: 'auto' },
        { value: 'off', label: '\u76f4\u63a5\u56de\u7b54', title: '\u5173\u95ed', shortLabel: '\u76f4\u7b54', icon: 'block', cssTier: 'off' },
        { value: 'low', label: '\u8f7b\u91cf\u601d\u8003', title: '\u4f4e', shortLabel: '\u8f7b\u91cf', icon: 'self_improvement', cssTier: 'low' },
        { value: 'medium', label: '\u6807\u51c6\u601d\u8003', title: '\u4e2d', shortLabel: '\u6807\u51c6', icon: 'psychology', cssTier: 'medium' },
        { value: 'high', label: '\u6df1\u5165\u601d\u8003', title: '\u9ad8', shortLabel: '\u6df1\u5165', icon: 'tips_and_updates', cssTier: 'high' }
    ];
    const EXTRA_FALLBACK_TOKENS = new Set(['none', 'on', 'minimal', 'xhigh', 'max', 'adaptive']);
    const PARAM_STYLE_OPTIONS = [
        ['auto', '\u81ea\u52a8\u8bc6\u522b\u534f\u8bae'],
        ['effort', 'Effort \u679a\u4e3e (reasoning_effort / effort)'],
        ['openai-responses', 'OpenAI Responses (reasoning.effort)'],
        ['openrouter-reasoning', 'OpenRouter reasoning \u5bf9\u8c61'],
        ['enable-thinking', '\u5f00\u5173\u578b (enable_thinking)'],
        ['thinking-type', '\u5f00\u5173\u578b (thinking.type)'],
        ['gemini-level', 'Gemini \u7b49\u7ea7 (thinkingLevel)'],
        ['gemini-budget', 'Gemini \u9884\u7b97 (thinkingBudget)'],
        ['claude-budget', 'Claude \u9884\u7b97 (budget_tokens)'],
        ['none', '\u4e0d\u652f\u6301\u601d\u8003 (\u4ec5\u76f4\u7b54)']
    ];
    const FAVORITES_KEY = 'rehab.ai.modelFavorites.v2';
    const RECENTS_KEY = 'rehab.ai.modelRecents.v1';
    let renderVersion = 0;
    let disposeQuickSheet;

    function text(value) {
        return String(value == null ? '' : value);
    }

    function safeStorage() {
        try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (_) { return null; }
    }

    function normalizeReasoningDepth(value) {
        if (root.aiReasoningPure?.normalizeReasoningToken) {
            return root.aiReasoningPure.normalizeReasoningToken(value, 'auto');
        }
        const depth = text(value).trim().toLowerCase();
        if (DEPTHS.some(item => item.value === depth) || EXTRA_FALLBACK_TOKENS.has(depth)) {
            return depth;
        }
        if (/^budget:\d{3,6}$/.test(depth) || /^custom:[a-z0-9._-]{1,36}$/.test(depth)) return depth;
        return 'auto';
    }

    function normalizeTaskDefinitions(input) {
        const definitions = Array.isArray(input)
            ? input
            : Object.entries(input || {}).map(([id, definition]) => ({ id, ...(definition || {}) }));
        return definitions
            .map(definition => ({
                ...definition,
                id: text(definition?.id || definition?.taskId).trim(),
                label: text(definition?.label || definition?.name || definition?.id || definition?.taskId).trim(),
                description: text(definition?.description || definition?.hint).trim()
            }))
            .filter(definition => definition.id);
    }

    function modelId(model) {
        return text(model?.modelId || model?.id || model?.model).trim();
    }

    function modelProfileId(model) {
        return text(model?.profileId || model?.connectionId).trim();
    }

    function modelKey(model) {
        return text(model?.key).trim() || `${modelProfileId(model)}::${modelId(model)}`;
    }

    function modelOptionLabel(model) {
        const connection = text(model?.profileName || model?.connectionName || model?.provider || '\u672a\u547d\u540d\u8fde\u63a5').trim();
        const labels = modelLabelCandidates(model);
        const name = labels.custom && labels.id ? `${labels.full} \u00b7 ${labels.id}` : labels.full;
        return `${connection} \u00b7 ${name}`;
    }

    function modelLabelCandidates(model) {
        return root.aiModelVisual.modelLabelCandidates(model);
    }

    function compactModelName(model) {
        return modelLabelCandidates(model).compact;
    }

    function resolveModelVisual(model) {
        return root.aiModelVisual.resolve({ modelId: modelId(model) || model?.displayName, provider: model?.provider || model?.profileName || model?.connectionName, iconKey: model?.iconKey || model?.vendor, local: true });
    }

    function registerCompactModelLabel(button, label) {
        const fit = () => [12, 11, 10].some(size => {
            label.style.fontSize = `${size}px`;
            return label.scrollWidth <= label.clientWidth + 1;
        });
        new root.ResizeObserver(fit).observe(button);
        root.requestAnimationFrame(fit);
        root.document.fonts.ready.then(fit);
    }

    function modelVisualNode(model, visual = resolveModelVisual(model)) {
        const slot = el('span', 'ai-model-connection-mark');
        slot.setAttribute('aria-hidden', 'true');
        if (visual.theme?.markBg) slot.style.setProperty('--ai-model-mark-bg', visual.theme.markBg);
        if (!visual.iconSrcs?.length) { slot.textContent = visual.mark || 'AI'; return slot; }
        const image = document.createElement('img');
        image.className = 'ai-model-visual-icon';
        image.alt = '';
        let index = 0;
        image.addEventListener('error', () => {
            index += 1;
            if (index < visual.iconSrcs.length) image.src = visual.iconSrcs[index];
            else image.replaceWith(document.createTextNode(visual.mark || 'AI'));
        });
        image.src = visual.iconSrcs[0];
        slot.append(image);
        return slot;
    }

    function readJson(key, fallback) {
        try { return JSON.parse(localStorage.getItem(key) || '') || fallback; } catch (_) { return fallback; }
    }

    function preferredModelKeys(storageKey, taskId, limit) {
        const stored = readJson(storageKey, taskId ? {} : []);
        const values = taskId && stored && typeof stored === 'object' && !Array.isArray(stored) ? stored[taskId] : stored;
        return [...new Set(Array.isArray(values) ? values.filter(value => typeof value === 'string' && /^[^:]+::.+$/.test(value)) : [])].slice(0, limit);
    }

    function favoriteKeys() {
        const stored = preferredModelKeys(FAVORITES_KEY, '', 100);
        try {
            if (localStorage.getItem(FAVORITES_KEY) !== null) return new Set(stored);
            const profiles = root.ai?.cfg?.profiles || [];
            const legacy = readJson('rehab_advice_settings', {}).starredModels || root.data?.adviceStarredModels || [];
            return new Set(legacy.flatMap(key => {
                if (typeof key !== 'string') return [];
                const i = key.indexOf('::'), owner = key.slice(0, i), id = key.slice(i + 2);
                if (i < 1 || !id) return [];
                const exact = profiles.find(p => p.id === owner);
                const matches = profiles.filter(p => p.provider === owner);
                return exact ? [key] : matches.length === 1 ? [matches[0].id + '::' + id] : [];
            }).slice(0, 100));
        } catch (_) { return new Set(stored); }
    }

    function setFavorites(tuples, enabled) {
        const values = favoriteKeys(), changed = [], reasons = {};
        for (const [profileId, id] of tuples) {
            if (!profileId || profileId.includes(':') || !id) { reasons['连接待确认'] = (reasons['连接待确认'] || 0) + 1; continue; }
            const key = profileId + '::' + id;
            if (values.has(key) === enabled) { reasons['状态已符合'] = (reasons['状态已符合'] || 0) + 1; continue; }
            if (enabled && values.size >= 100) { reasons['收藏已达100项'] = (reasons['收藏已达100项'] || 0) + 1; continue; }
            if (enabled) values.add(key); else values.delete(key);
            changed.push(JSON.stringify([profileId, id]));
        }
        if (changed.length) {
            const payload = JSON.stringify([...values]);
            localStorage.setItem(FAVORITES_KEY, payload);
            if (localStorage.getItem(FAVORITES_KEY) !== payload) throw Error('收藏记录未确认，请刷新后重试');
        }
        return { changed, reasons };
    }

    function toggleFavorite(model) {
        try { return setFavorites([[modelProfileId(model), modelId(model)]], !favoriteKeys().has(modelKey(model))); }
        catch (_) { return null; }
    }

    function rememberRecent(taskId, model) {
        const task = typeof taskId === 'string' ? taskId.trim() : '';
        const key = modelKey(model);
        if (!task || !/^[^:]+::.+$/.test(key)) return;
        const stored = readJson(RECENTS_KEY, {});
        const all = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
        all[task] = [key, ...preferredModelKeys(RECENTS_KEY, task, 3).filter(item => item !== key)].slice(0, 3);
        try { localStorage.setItem(RECENTS_KEY, JSON.stringify(all)); } catch (_) { /* storage may be unavailable */ }
    }

    function recentKeysForTask(taskId) {
        return typeof taskId === 'string' ? preferredModelKeys(RECENTS_KEY, taskId.trim(), 3) : [];
    }

    function routePrimary(route) {
        return route?.primary || (route?.modelId || route?.model ? route : null);
    }

    function routeFallback(route) {
        return Array.isArray(route?.fallbacks) ? route.fallbacks[0] || null : null;
    }

    function unavailableReason(route, models) {
        const primary = routePrimary(route);
        if (!primary) return models.length ? '' : '尚未选择模型';
        const profile = root.ai?.findProfile?.(modelProfileId(primary));
        if (!profile) return '供应商已删除';
        if (profile.archived === true) return '供应商已归档';
        if (profile.enabled === false) return '供应商已禁用';
        if (!models.some(model => modelKey(model) === modelKey(primary))) return '模型已删除或未添加';
        return '';
    }

    function modelRef(model) {
        if (!model) return null;
        return {
            profileId: modelProfileId(model),
            modelId: modelId(model)
        };
    }

    function modelCapabilityMeta(model) {
        const state = text(model?.capabilityState?.status || model?.capabilityState).trim().toLowerCase();
        if (state === 'compatible') {
            const status = model?.visionInputStatus;
            if (['observed','verified'].includes(status?.status)) return { state, label: status.badge, description: status.label };
            return { state, label: '\u80fd\u529b\u517c\u5bb9', description: '\u5df2\u786e\u8ba4\u6ee1\u8db3\u6b64\u529f\u80fd\u6240\u9700\u80fd\u529b' };
        }
        if (state === 'incompatible') {
            return { state, label: '\u80fd\u529b\u4e0d\u517c\u5bb9', description: '当前连接明确不支持该功能所需能力' };
        }
        return { state: 'unknown', label: '\u80fd\u529b\u672a\u77e5', description: '\u5c1a\u672a\u9a8c\u8bc1\u662f\u5426\u6ee1\u8db3\u6b64\u529f\u80fd\u6240\u9700\u80fd\u529b\uff0c\u4ecd\u53ef\u9009\u62e9' };
    }

    function el(tag, className, content) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (content != null) node.textContent = text(content);
        return node;
    }

    function icon(name) {
        const node = el('span', 'material-symbols-rounded', name);
        node.setAttribute('aria-hidden', 'true');
        return node;
    }

    function setStatus(message, isError) {
        const node = document.getElementById('aiModelCacheStatus');
        if (!node) return;
        node.textContent = text(message);
        node.classList.toggle('is-error', Boolean(isError));
    }

    async function callAi(methodNames, ...args) {
        const ai = root.ai;
        const method = methodNames.find(name => typeof ai?.[name] === 'function');
        if (!method) throw new Error(`AI adapter missing: ${methodNames[0]}`);
        return ai[method](...args);
    }

    function closeQuickSheet(direct, restoreFocus = true) {
        if (direct !== true && root.navStack?.requestClose?.('modal', 'aiModelPickerSheet')) return true;
        const dispose = disposeQuickSheet;
        disposeQuickSheet = null;
        const modal = document.getElementById('aiModelPickerSheet');
        if (!modal) { dispose?.(false); return true; }
        modal.classList.add('hidden');
        modal.classList.remove('ai-task-quick-sheet');
        modal.classList.remove('advice-model-picker-sheet');
        modal.setAttribute('aria-hidden', 'true');
        const card = modal.querySelector('.md-modal-sheet-card');
        card?.classList.remove('ai-task-quick-card');
        card?.classList.remove('advice-model-picker-card');
        const content = document.getElementById('aiModelPickerContent');
        if (content) { content.replaceChildren(); content.className = ''; }
        const heading = modal.querySelector('.md-modal-head strong');
        if (heading) heading.textContent = '\u9009\u62e9\u672c\u6b21\u6a21\u578b';
        dispose?.(restoreFocus);
        return true;
    }

    function openQuickSheet(title, build) {
        const modal = document.getElementById('aiModelPickerSheet');
        const body = document.getElementById('aiModelPickerContent');
        const card = modal?.querySelector('.md-modal-sheet-card');
        if (!modal || !body || !card) return;
        closeQuickSheet(true, false);
        const heading = modal.querySelector('.md-modal-head strong');
        if (heading) heading.textContent = title;
        modal.classList.add('ai-task-quick-sheet');
        card.classList.add('ai-task-quick-card');
        body.className = 'ai-task-quick-body';
        disposeQuickSheet = build(body, modal);
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
        root.navStack?.open?.('modal', 'aiModelPickerSheet', () => closeQuickSheet(true));
        modal.querySelector('[data-modal-close]')?.focus({ preventScroll: true });
    }

    function selectedModel(models, route) {
        const primary = routePrimary(route);
        const key = primary ? modelKey(primary) : '';
        return models.find(model => modelKey(model) === key) || primary;
    }

    function createCompactModelControl(taskId, models, route, save) {
        const selected = selectedModel(models, route);
        const button = el('button', 'ai-compact-model');
        const visual = resolveModelVisual(selected);
        const invalidReason = unavailableReason(route, models);
        const invalid = !!invalidReason && !!routePrimary(route);
        const stateLabel = models.length ? '\u9009\u62e9\u6a21\u578b' : '\u6682\u65e0\u6a21\u578b';
        const labels = selected ? modelLabelCandidates(selected) : { compact: stateLabel };
        const name = el('span', 'ai-compact-model-name', labels.compact);
        if (invalid) button.classList.add('is-invalid');
        button.type = 'button';
        if (visual.theme?.bg) button.style.setProperty('--ai-model-control-bg', visual.theme.bg);
        if (visual.theme?.color) button.style.setProperty('--ai-model-control-color', visual.theme.color);
        button.append(
            modelVisualNode(selected, visual),
            name,
            invalid ? icon('error') : icon('expand_more')
        );
        const fullIdentity = selected ? modelOptionLabel(selected) : stateLabel;
        button.setAttribute('aria-label', `\u9009\u62e9\u6a21\u578b\uff1a${fullIdentity}`);
        button.title = fullIdentity;
        registerCompactModelLabel(button, name);
        button.addEventListener('click', () => openQuickSheet(selected ? `\u9009\u62e9\u6a21\u578b \u00b7 ${fullIdentity}` : '\u9009\u62e9\u6a21\u578b', body => {
            const favorites = favoriteKeys();
            const recentKeys = recentKeysForTask(taskId);
            const ordered = [...models];
            const modelsByKey = new Map();
            ordered.forEach(model => {
                const key = modelKey(model);
                if (!modelsByKey.has(key)) modelsByKey.set(key, model);
            });
            if (invalidReason) body.append(el('div', 'ai-task-model-invalid', invalidReason));
            if (!ordered.length) {
                const empty = el('div', 'ai-task-settings-empty', '暂无可用模型');
                const manage = el('button', 'md-btn md-btn-filled', '管理供应商');
                manage.type = 'button';
                manage.addEventListener('click', async () => {
                    closeQuickSheet();
                    if (!root.aiProviderManager) await root.loadAppScript?.('ai-provider-manager');
                    root.aiProviderManager?.open?.();
                });
                body.append(empty, manage);
                return;
            }
            if (ordered.length > 8) {
                const searchToggle = el('button', 'ai-task-model-search-toggle');
                searchToggle.type = 'button';
                searchToggle.setAttribute('aria-label', '\u641c\u7d22\u6a21\u578b');
                searchToggle.append(icon('search'));
                const search = el('input', 'ai-task-model-search');
                search.type = 'search';
                search.placeholder = '\u641c\u7d22\u6a21\u578b';
                search.hidden = true;
                search.addEventListener('input', () => body.querySelectorAll('.ai-task-model-row').forEach(row => {
                    row.hidden = !text(row.dataset.search).toLowerCase().includes(search.value.trim().toLowerCase());
                }));
                searchToggle.addEventListener('click', () => {
                    search.hidden = !search.hidden;
                    searchToggle.classList.toggle('active', !search.hidden);
                    if (!search.hidden) search.focus();
                });
                const searchBar = el('div', 'ai-task-model-search-bar');
                searchBar.append(searchToggle, search);
                body.append(searchBar);
            }
            const appendRows = (label, rows) => {
                if (!rows.length) return;
                body.append(el('div', 'ai-task-model-section-title', label));
                rows.forEach(model => {
                const row = el('div', 'ai-task-model-row');
                row.dataset.search = modelOptionLabel(model);
                const choose = el('button', 'ai-task-model-main');
                choose.type = 'button';
                choose.append(modelVisualNode(model));
                const labels = el('span', 'ai-task-model-labels');
                const modelLabels = modelLabelCandidates(model);
                const connection = text(model?.profileName || model?.connectionName || model?.provider);
                const secondary = modelLabels.custom && modelLabels.id ? `${connection} \u00b7 ${modelLabels.id}` : connection;
                labels.append(el('strong', '', modelLabels.full), el('small', '', secondary));
                choose.append(labels);
                const capability = modelCapabilityMeta(model);
                const capabilityLabel = el('span', `ai-task-model-capability is-${capability.state}`, capability.label);
                capabilityLabel.title = capability.description;
                choose.dataset.capabilityState = capability.state;
                choose.setAttribute('aria-label', `\u9009\u62e9\u6a21\u578b\uff1a${modelOptionLabel(model)}\uff1b${capability.label}\uff0c${capability.description}`);
                choose.append(capabilityLabel);
                if (modelKey(model) === modelKey(selected)) choose.append(icon('check'));
                let selectionPromise = null;
                const selectModel = () => {
                    if (selectionPromise) return selectionPromise;
                    choose.disabled = true;
                    selectionPromise = Promise.resolve(save({ ...route, primary: modelRef(model) })).then(() => {
                        rememberRecent(taskId, model);
                        closeQuickSheet();
                        root.toast?.show?.(`\u5df2\u5207\u6362\u81f3 ${compactModelName(model)}`, 'success');
                    }).finally(() => {
                        choose.disabled = false;
                        selectionPromise = null;
                    });
                    return selectionPromise;
                };
                choose.disabled = capability.state === 'incompatible' || model?.unavailable === true;
                choose.addEventListener('click', () => {
                    if (!choose.disabled) return selectModel();
                });
                const isFavorite = favorites.has(modelKey(model));
                const star = el('button', `model-picker-star ${isFavorite ? 'active' : ''}`);
                star.type = 'button';
                star.setAttribute('aria-label', isFavorite ? '\u53d6\u6d88\u6536\u85cf' : '\u6536\u85cf');
                star.append(icon(isFavorite ? 'star' : 'star_border'));
                star.addEventListener('click', () => { toggleFavorite(model); star.classList.toggle('active', favoriteKeys().has(modelKey(model))); star.firstChild.textContent = star.classList.contains('active') ? 'star' : 'star_border'; });
                row.append(choose, star);
                body.append(row);
                });
            };
            const favoriteRows = Array.from(favorites, key => modelsByKey.get(key)).filter(Boolean);
            const favoriteSet = new Set(favoriteRows.map(modelKey));
            const recentRows = recentKeys.map(key => modelsByKey.get(key)).filter(model => model && !favoriteSet.has(modelKey(model)));
            const promoted = new Set([...favoriteSet, ...recentRows.map(modelKey)]);
            appendRows('\u6536\u85cf\u6a21\u578b', favoriteRows);
            appendRows('\u6700\u8fd1\u4f7f\u7528', recentRows);
            const groups = new Map();
            ordered.filter(model => !promoted.has(modelKey(model))).forEach(model => {
                const key = modelKey(model);
                if (promoted.has(key)) return;
                promoted.add(key);
                const group = text(model?.profileName || model?.connectionName || model?.provider).trim() || '\u5176\u4ed6\u8fde\u63a5';
                const family = text(model?.family).trim() || '\u5176\u4ed6';
                const familyGroup = `${group} · ${family}`;
                if (!groups.has(familyGroup)) groups.set(familyGroup, []);
                groups.get(familyGroup).push(model);
            });
            groups.forEach((rows, label) => appendRows(label, rows));
        }));
        return button;
    }

    function createSelect(label, models, selectedRef, onChange) {
        const wrap = el('label', 'ai-task-control');
        wrap.append(el('span', 'ai-task-control-label', label));
        const select = el('select', 'ai-task-select');
        const lookup = new Map();
        const empty = el('option', '', '\u4e0d\u4f7f\u7528\u5907\u7528\u6a21\u578b');
        empty.value = '';
        select.append(empty);
        for (const model of models) {
            const key = modelKey(model);
            if (!key || lookup.has(key)) continue;
            lookup.set(key, model);
            const option = document.createElement('option');
            option.value = key;
            option.textContent = modelOptionLabel(model);
            select.append(option);
        }
        const selectedKey = selectedRef ? modelKey(selectedRef) : '';
        if (selectedKey && !lookup.has(selectedKey)) {
            const unavailable = document.createElement('option');
            unavailable.value = selectedKey;
            unavailable.textContent = `${modelOptionLabel(selectedRef)} (\u5df2\u4e0d\u53ef\u7528)`;
            lookup.set(selectedKey, selectedRef);
            select.append(unavailable);
        }
        select.value = selectedKey;
        for (const option of select.options || []) {
            const item = lookup.get(option.value);
            if (item && (modelCapabilityMeta(item).state === 'incompatible' || item.unavailable === true)) option.disabled = true;
        }
        select.disabled = models.length === 0 && !selectedKey;
        select.addEventListener('change', () => onChange(lookup.get(select.value) || null));
        wrap.append(select);
        return wrap;
    }

    function preserveInheritedPrimary(taskId, previous, next) {
        const routes = root.ai?.cfg?.taskRoutes;
        if (!routes || routes[taskId]?.primary || modelKey(next?.primary) !== modelKey(previous?.primary)) return next;
        const { primary: _inherited, ...patch } = next;
        return patch;
    }

    function openTaskSettingsSheet(definition, route, models) {
        openQuickSheet(`${definition.label} \u00b7 \u5b8c\u6574\u8bbe\u7f6e`, body => {
            let current = { ...(route || {}) };
            const save = async next => {
                const patch = preserveInheritedPrimary(definition.id, current, next);
                current = next;
                await callAi(['setTaskRoute', 'saveTaskRoute'], definition.id, patch);
                root.dispatchEvent?.(new CustomEvent('ai:task-route-changed', { detail: { taskId: definition.id, route: next } }));
                render();
            };
            const fallback = createSelect('\u5907\u7528\u6a21\u578b', models, routeFallback(current), model => {
                checkbox.disabled = !model;
                if (!model) checkbox.checked = false;
                save({ ...current, fallbacks: model ? [modelRef(model)] : [], fallbackMode: model ? (current.fallbackMode || 'manual') : 'manual' });
            });
            const automatic = el('label', 'ai-task-fallback-toggle');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = current.fallbackMode === 'automatic';
            checkbox.disabled = !routeFallback(current);
            checkbox.addEventListener('change', () => save({ ...current, fallbackMode: checkbox.checked ? 'automatic' : 'manual' }));
            const toggleCopy = el('span', '');
            toggleCopy.append(el('strong', '', '\u4e3b\u6a21\u578b\u5931\u8d25\u540e\u81ea\u52a8\u4f7f\u7528\u5907\u7528\u6a21\u578b'), el('small', '', '\u9ed8\u8ba4\u5173\u95ed\uff1b\u6bcf\u6b21\u56de\u9000\u4ecd\u4f1a\u660e\u786e\u63d0\u793a'));
            automatic.append(checkbox, toggleCopy);
            const reset = el('button', 'md-btn md-btn-tonal');
            reset.type = 'button';
            reset.append(icon('restart_alt'), document.createTextNode('\u6062\u590d\u9ed8\u8ba4'));
            reset.addEventListener('click', async () => {
                await callAi(['resetTaskRoute'], definition.id);
                closeQuickSheet();
                render();
            });
            body.append(fallback, automatic);
            const currentNetwork = () => root.ai?.getTaskNetworkPolicy?.(definition.id, current) || { mode: 'off', execution: 'native-first', sourcePolicy: 'official-preferred', fallback: 'local-estimate', providerIds: [], allowedDomains: [] };
            const section = root.searchSettings?.taskSection?.({
                taskId: definition.id,
                currentNetwork,
                saveRoute: network => save({ ...current, network }),
                closeSheet: closeQuickSheet
            });
            if (section) body.append(section);
            body.append(reset);
        });
    }

    function resolveTargetContext(route, models = [], draftOverride = undefined) {
        const allModels = (Array.isArray(models) && models.length)
            ? models
            : (Array.isArray(root.ai?.models) ? root.ai.models : []);
        const primary = routePrimary(route) || (root.ai?.cfg?.activeProfileId && root.ai?.cfg?.model
            ? { profileId: root.ai.cfg.activeProfileId, modelId: root.ai.cfg.model }
            : null);
        const primaryKey = primary ? modelKey(primary) : '';
        const target = allModels.find(item => modelKey(item) === primaryKey) || primary || null;
        const pid = modelProfileId(target);
        const mid = modelId(target) || text(root.ai?.cfg?.model).trim();
        const profiles = Array.isArray(root.ai?.cfg?.profiles) ? root.ai.cfg.profiles : [];
        const profileCfg = profiles.find(item => item && item.id === pid) || root.ai?.findProfile?.(pid) || null;
        const provider = text(target?.provider || profileCfg?.provider || root.ai?.cfg?.provider || 'openai').trim() || 'openai';
        const baseUrl = text(profileCfg?.baseUrl || target?.baseUrl || root.ai?.cfg?.baseUrl || '').trim();
        const remoteAcp = provider === 'acp' && pid ? root.acpClient?.getCachedRemoteState?.(pid) : null;
        const acpState = remoteAcp?.currentModelId === mid ? remoteAcp : null;
        const pure = root.aiReasoningPure;
        const customOverride = draftOverride === undefined
            ? (pure?.readModelReasoningOverride?.(safeStorage(), pid, mid) || null) : draftOverride;
        const resolved = pure?.resolveModelReasoningProfile?.({
            provider,
            protocol: provider,
            baseUrl,
            modelId: mid,
            capabilities: target?.capabilities || {},
            acpThoughtLevels: acpState?.thoughtLevels || null,
            reasoningReference: root.ai?.getReasoningReference?.(pid, mid, provider, baseUrl),
            customOverride
        }) || {
            supported: true,
            source: 'fallback',
            sourceLabel: '\u901a\u7528\u6863\u4f4d',
            paramStyle: 'effort',
            options: DEPTHS
        };
        return {
            profileId: pid,
            modelId: mid,
            model: target,
            provider,
            customOverride,
            profile: resolved
        };
    }

    function reasoningMeta(value, route = null, models = []) {
        const current = normalizeReasoningDepth(value);
        const pure = root.aiReasoningPure;
        if (pure?.describeReasoningDepth) {
            const profile = route ? resolveTargetContext(route, models).profile : null;
            return pure.describeReasoningDepth(current, profile);
        }
        return DEPTHS.find(item => item.value === current)
            || (EXTRA_FALLBACK_TOKENS.has(current)
                ? { value: current, label: current, title: current, shortLabel: current, icon: 'psychology', cssTier: 'medium' }
                : DEPTHS[0]);
    }

    function reasoningTriggerBadgeText(selected) {
        const title = text(selected?.title || selected?.shortLabel || selected?.label).trim();
        if (title === '\u5173\u95ed') return '\u4e0d\u63a8\u7406';
        if (title.length <= 2) return `\u63a8\u7406${title}`;
        return title.slice(0, 4);
    }

    function safeCssTier(selected, depth) {
        const raw = text(selected?.cssTier || depth || 'auto').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
        return raw || 'auto';
    }

    function openReasoningMenu(route, models, save, { trigger = document.activeElement, panel } = {}) {
        const activeRoute = route && typeof route === 'object' ? route : {};
        const current = normalizeReasoningDepth(activeRoute.reasoningDepth);
        let slot = null;
        let edited = false;
        const renderSlot = () => {
            if (!slot) return;
            const ctx = resolveTargetContext(activeRoute, models);
            const profile = ctx.profile;
            const options = Array.isArray(profile?.options) && profile.options.length ? [...profile.options] : [...DEPTHS];
            if (!options.some(item => item.value === current)) {
                const extra = reasoningMeta(current, activeRoute, models);
                options.push({
                    ...extra,
                    hint: '\u5f53\u524d\u5df2\u9009\uff08\u8be5\u6a21\u578b\u672a\u58f0\u660e\u6b64\u6863\u4f4d\uff0c\u5efa\u8bae\u5207\u6362\uff09'
                });
            }
            const nodes = [];
            const sourceBar = el('div', 'ai-reasoning-source-bar');
            const modelTag = ctx.modelId ? `${compactModelName(ctx.model || { modelId: ctx.modelId })} \u00b7 ` : '';
            sourceBar.append(
                el('strong', '', `${modelTag}${profile.sourceLabel || '\u901a\u7528\u6863\u4f4d'}`),
                ...(ctx.customOverride ? [el('span', 'ai-reasoning-source-badge', '\u5df2\u8986\u76d6')] : [])
            );
            nodes.push(sourceBar);

            options.forEach(depth => {
                const tier = safeCssTier(depth, depth.value);
                const option = el('button', `ai-reasoning-menu-item is-${tier}`);
                option.type = 'button';
                option.dataset.reasoningValue = depth.value;
                option.disabled = depth.value !== 'auto' && !(profile?.options || []).some(item => item.value === depth.value);
                option.append(icon(depth.icon || 'psychology'));
                const labels = el('span', 'ai-task-model-labels');
                const subText = depth.description || depth.hint || depth.title || '';
                labels.append(el('strong', '', depth.label), el('small', '', subText));
                option.append(labels);
                if (depth.value === current) option.append(icon('check'));
                option.addEventListener('click', () => { if (!option.disabled) { closeQuickSheet(); save({ ...activeRoute, reasoningDepth: depth.value }); } });
                nodes.push(option);
            });

            const pure = root.aiReasoningPure;
            if (pure && ctx.modelId) {
                const customBox = el('details', 'ai-reasoning-custom-box');
                if (ctx.customOverride || profile.source === 'unknown') customBox.open = true;
                const summary = el('summary', 'ai-reasoning-custom-summary');
                summary.append(icon('tune'), el('span', '', '\u81ea\u5b9a\u4e49\u6b64\u6a21\u578b\u601d\u8003\u534f\u8bae\u4e0e\u6863\u4f4d'), icon('expand_more'));
                const form = el('div', 'ai-reasoning-custom-form');

                const styleField = el('label', 'ai-reasoning-custom-field');
                styleField.append(el('span', '', '\u53c2\u6570\u534f\u8bae'));
                const styleSelect = el('select', 'ai-reasoning-custom-select');
                PARAM_STYLE_OPTIONS.forEach(([val, lbl]) => {
                    const opt = el('option', '', lbl);
                    opt.value = val;
                    styleSelect.append(opt);
                });
                styleSelect.value = ctx.customOverride?.paramStyle || 'auto';
                styleField.append(styleSelect);

                const levelsField = el('label', 'ai-reasoning-custom-field');
                levelsField.append(el('span', '', '\u53ef\u7528\u6863\u4f4d\uff08\u9017\u53f7\u5206\u9694\uff0c\u5982 minimal, low, medium, high, xhigh \u6216 4096, 16384\uff09'));
                const levelsInput = el('input', 'ai-reasoning-custom-input');
                levelsInput.type = 'text';
                levelsInput.placeholder = 'low, high=max';
                levelsInput.value = pure.formatConnectionReasoningInput?.(ctx.customOverride) || '';
                levelsField.append(levelsInput);
                const status = el('small', 'ai-reasoning-custom-status');
                status.setAttribute('role', 'status');
                form.addEventListener('input', () => { edited = true; status.textContent = ''; });

                const actions = el('div', 'ai-reasoning-custom-actions');
                const writeOverride = value => {
                    const storage = safeStorage();
                    if (!storage) return false;
                    pure.writeModelReasoningOverride(storage, ctx.profileId, ctx.modelId, value);
                    return JSON.stringify(pure.readModelReasoningOverride(storage, ctx.profileId, ctx.modelId)) === JSON.stringify(value);
                };
                const resetBtn = el('button', 'md-btn md-btn-text', '\u6062\u590d\u9ed8\u8ba4');
                resetBtn.type = 'button';
                resetBtn.addEventListener('click', () => {
                    if (!writeOverride(null)) { status.textContent = '未能恢复默认，请检查本地存储。'; return; }
                    edited = false;
                    renderSlot();
                    render();
                });
                const saveBtn = el('button', 'md-btn md-btn-tonal', '\u4fdd\u5b58\u8986\u76d6');
                saveBtn.type = 'button';
                saveBtn.addEventListener('click', () => {
                    const parsed = pure.parseConnectionReasoningInput(levelsInput.value, styleSelect.value);
                    if (parsed.error) { status.textContent = parsed.error; return; }
                    const allowed = resolveTargetContext(activeRoute, models, parsed.override).profile.options.map(level => level.value);
                    if (parsed.override?.levels.some(level => !allowed.includes(level))) {
                        status.textContent = '档位与当前连接协议不兼容，请检查参数后再保存。';
                        return;
                    }
                    if (!writeOverride(parsed.override)) {
                        status.textContent = '未能保存，请检查当前连接和本地存储。';
                        return;
                    }
                    edited = false;
                    renderSlot();
                    render();
                });
                actions.append(resetBtn, saveBtn);
                form.append(styleField, levelsField, actions, status);
                customBox.append(summary, form);
                nodes.push(customBox);
            }
            slot.replaceChildren(...nodes);
        };

        openQuickSheet('\u63a8\u7406\u5f3a\u5ea6', (body, modal) => {
            slot = el('div', 'ai-reasoning-menu-slot');
            body.append(slot);
            renderSlot();
            const scope = new AbortController();
            const { signal } = scope;
            const refresh = () => { if (!signal.aborted && !edited) renderSlot(); };
            root.addEventListener?.('acp:remote-state', refresh, { signal });
            const initial = resolveTargetContext(activeRoute, models);
            if (initial.profile.source === 'unknown' && initial.provider !== 'acp') {
                void root.ai?.loadReasoningReferences?.().then(ok => { if (ok) refresh(); }).catch(() => {});
            }
            modal.addEventListener('keydown', event => {
                if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
                event.preventDefault();
                event.stopPropagation();
                closeQuickSheet();
            }, { signal });
            if (panel && root.data?.isAcpPluginEnabled?.()) {
                root.ai?._acp?.()?.then(client => {
                    if (!signal.aborted) client?.enhancePicker?.('reasoning', body, panel, signal);
                }).catch(error => root.errorBus?.report?.('advice.reasoning-picker', error));
            }
            return restore => {
                scope.abort();
                if (restore && trigger?.isConnected) trigger.focus({ preventScroll: true });
            };
        });
    }

    function createReasoningControl(route, models, save) {
        const current = normalizeReasoningDepth(route?.reasoningDepth);
        const selected = reasoningMeta(current, route, models);
        const tier = safeCssTier(selected, current);
        const button = el('button', `ai-reasoning-trigger is-${tier}`);
        button.type = 'button';
        button.dataset.label = reasoningTriggerBadgeText(selected);
        button.append(icon(selected.icon || 'psychology'));
        button.setAttribute('aria-label', `\u63a8\u7406\u5f3a\u5ea6\uff1a${selected.label}`);
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-controls', 'aiModelPickerSheet');
        button.addEventListener('click', () => openReasoningMenu(route, models, save, { trigger: button }));
        return button;
    }

    function createNetworkControl(taskId, route, save) {
        const current = root.ai?.getTaskNetworkPolicy?.(taskId, route) || { mode: 'off' };
        const modes = ['off', 'auto', 'required'];
        const rawMode = text(current.mode).toLowerCase();
        const mode = modes.includes(rawMode) ? rawMode : 'off';
        const [glyph, label] = mode === 'required' ? ['verified', '\u5148\u6838\u5b9e'] : mode === 'auto' ? ['search', '\u6309\u9700\u641c'] : ['cloud_off', '\u4e0d\u8054\u7f51'];
        const button = el('button', `ai-network-trigger is-${mode}`);
        button.type = 'button';
        button.dataset.label = label;
        button.append(icon(glyph));
        button.setAttribute('aria-label', `\u8054\u7f51\u68c0\u7d22\uff1a${label}`);
        button.addEventListener('click', () => {
            const nextMode = modes[(modes.indexOf(mode) + 1) % modes.length];
            save({ ...route, network: { ...current, mode: nextMode } });
        });
        return button;
    }

    async function saveRoute(taskId, nextRoute, row) {
        row.classList.add('is-saving');
        try {
            await callAi(['setTaskRoute', 'saveTaskRoute'], taskId, nextRoute);
            root.dispatchEvent?.(new CustomEvent('ai:task-route-changed', { detail: { taskId, route: nextRoute } }));
            await render();
        } catch (error) {
            row.classList.remove('is-saving');
            setStatus(error?.message || '\u4fdd\u5b58\u529f\u80fd\u6a21\u578b\u5931\u8d25', true);
        }
    }

    function createTaskRow(definition, route, models) {
        const row = el('section', 'ai-task-settings-row');
        row.dataset.taskId = definition.id;
        const primary = routePrimary(route);
        const invalidReason = unavailableReason(route, models);
        if (primary && invalidReason) row.classList.add('is-invalid');
        const meta = el('div', 'ai-task-meta');
        meta.append(el('strong', '', definition.label));
        if (definition.description) meta.append(el('small', '', definition.description));
        if (invalidReason) meta.append(el('small', 'ai-task-invalid-reason', invalidReason));

        const controls = el('div', 'ai-task-controls');
        const save = nextRoute => saveRoute(definition.id, preserveInheritedPrimary(definition.id, route, nextRoute), row);
        const quick = el('div', 'ai-task-quick-controls');
        quick.append(createCompactModelControl(definition.id, models, route, save));
        const utility = el('div', 'ai-task-utility-controls');
        utility.append(createReasoningControl(route, models, save));
        if (definition.id.startsWith('food.') || route?.network) utility.append(createNetworkControl(definition.id, route, save));
        if (definition.allowFallbacks !== false) {
            const more = el('button', `ai-task-route-more ${routeFallback(route) ? 'has-fallback' : ''}`);
            more.type = 'button';
            more.dataset.label = '\u8bbe\u7f6e';
            more.setAttribute('aria-label', '\u6a21\u578b\u8bbe\u7f6e');
            more.append(icon('tune'));
            more.addEventListener('click', () => openTaskSettingsSheet(definition, route, models));
            utility.append(more);
        }
        quick.append(utility);
        controls.append(quick);
        row.append(meta, controls);
        return row;
    }

    function shouldMountInlinePicker(container, taskId) {
        const key = text(taskId).trim();
        if (!container || !key) return false;
        return container.dataset.aiTaskPickerMountingFor !== key
            && container.dataset.aiTaskPickerMountedFor !== key;
    }

    async function mountInlinePicker(container, taskId, options = {}) {
        if (!container || !taskId) return;
        const key = text(taskId).trim();
        if (!options.force && !shouldMountInlinePicker(container, key)) return;
        try {
            const definition = (await callAi(['getTaskDefinitions'])).find(item => item.id === key);
            if (!definition || definition.localPicker === false) return;

            container.dataset.aiTaskPickerMountingFor = key;
            delete container.dataset.aiTaskPickerMountedFor;
            const [route, models] = await Promise.all([
                callAi(['getTaskRoute'], taskId),
                callAi(['listSelectableModels'], taskId)
            ]);
            const shell = el('div', 'ai-task-inline-picker');
            const title = el('div', 'ai-task-inline-title');
            title.append(icon('tune'), el('strong', '', `${definition.label} \u6a21\u578b`));
            const controls = el('div', 'ai-task-inline-controls');
            const save = async nextRoute => {
                shell.classList.add('is-saving');
                try {
                    await callAi(['setTaskRoute', 'saveTaskRoute'], taskId, nextRoute);
                    await mountInlinePicker(container, taskId, { force: true });
                } catch (error) {
                    shell.classList.remove('is-saving');
                    setStatus(error?.message || '\u4fdd\u5b58\u529f\u80fd\u6a21\u578b\u5931\u8d25', true);
                    throw error;
                }
            };
            const quick = el('div', 'ai-task-quick-controls');
            const choices = Array.isArray(models) ? models : [];
            quick.append(createCompactModelControl(taskId, choices, route || {}, save));
            quick.append(createReasoningControl(route || {}, choices, save));
            controls.append(quick);
            shell.append(title, controls);
            container.replaceChildren(shell);
            container.dataset.aiTaskPickerMountedFor = key;
        } catch (error) {
            container.replaceChildren(el('div', 'ai-task-settings-empty', error?.message || '\u529f\u80fd\u6a21\u578b\u52a0\u8f7d\u5931\u8d25'));
            container.dataset.aiTaskPickerMountedFor = key;
        } finally {
            delete container.dataset.aiTaskPickerMountingFor;
        }
    }

    function mountInlinePickers(scope, options = {}) {
        const rootNode = scope?.querySelectorAll ? scope : document;
        const nodes = [];
        if (rootNode?.matches?.('[data-ai-task-picker]')) nodes.push(rootNode);
        rootNode?.querySelectorAll?.('[data-ai-task-picker]').forEach(node => nodes.push(node));
        nodes.forEach(node => mountInlinePicker(node, text(node.dataset.aiTaskPicker).trim(), options));
    }

    function resolveInsertionTarget(container, reference) {
        return {
            parent: reference?.parentElement || container,
            before: reference || null
        };
    }

    function mountPlanAiPicker(options = {}) {
        const body = document.getElementById('planAiSheetBody');
        if (!body || !body.childElementCount) return;
        const taskId = root.data?._planAiMode === 'week' ? 'plan.week' : 'plan.today';
        let host = document.getElementById('planAiTaskPicker');
        if (!host) {
            host = el('div');
            host.id = 'planAiTaskPicker';
            const target = resolveInsertionTarget(body, body.querySelector('.plan-sheet-head')?.nextSibling || body.firstChild);
            target.parent.insertBefore(host, target.before);
        }
        // Force remount on retry or mode switch.
        if (!options.force && host.dataset.aiTaskPicker === taskId && host.childElementCount) return;
        host.dataset.aiTaskPicker = taskId;
        mountInlinePicker(host, taskId, options);
    }

    async function render() {
        const container = document.getElementById('aiTaskSettingsMatrix');
        if (!container) return;
        const version = ++renderVersion;
        container.replaceChildren(el('div', 'ai-task-settings-empty', '\u6b63\u5728\u52a0\u8f7d\u529f\u80fd\u914d\u7f6e\u2026'));
        try {
            const definitions = normalizeTaskDefinitions(await callAi(['getTaskDefinitions']));
            const entries = await Promise.all(definitions.map(async definition => ({
                definition,
                route: await callAi(['getTaskRoute'], definition.id) || {},
                models: await callAi(['listSelectableModels'], definition.id) || []
            })));
            if (version !== renderVersion) return;
            const fragment = document.createDocumentFragment();
            const groups = new Map();
            for (const entry of entries) {
                const name = entry.definition.group;
                let group = groups.get(name);
                if (!group) {
                    group = el('section', 'ai-task-settings-group');
                    group.append(el('h3', 'ai-task-settings-group-title', name));
                    groups.set(name, group);
                    fragment.append(group);
                }
                group.append(createTaskRow(entry.definition, entry.route, Array.isArray(entry.models) ? entry.models : []));
            }
            container.replaceChildren(fragment);
            if (!entries.length) {
                container.replaceChildren(el('div', 'ai-task-settings-empty', '\u6682\u65e0\u53ef\u914d\u7f6e\u7684 AI \u529f\u80fd'));
            }
        } catch (error) {
            if (version !== renderVersion) return;
            const message = root.ai
                ? (error?.message || '\u529f\u80fd\u6a21\u578b\u52a0\u8f7d\u5931\u8d25')
                : '\u4fdd\u5b58 AI \u8fde\u63a5\u540e\u5373\u53ef\u914d\u7f6e\u529f\u80fd\u6a21\u578b';
            container.replaceChildren(el('div', 'ai-task-settings-empty', message));
        }
    }

    async function runCacheAction(action, successMessage) {
        setStatus('\u6b63\u5728\u5904\u7406\u2026', false);
        try {
            if (await action() === false) throw Error('模型缓存操作未完成，请刷新后重试');
            setStatus(successMessage, false);
            await render();
        } catch (error) {
            setStatus(error?.message || '\u6a21\u578b\u7f13\u5b58\u64cd\u4f5c\u5931\u8d25', true);
        }
    }

    function refreshCurrentModels() {
        return runCacheAction(
            () => callAi(['fetchModels', 'refreshCurrentProfileModels']),
            '\u5df2\u5237\u65b0\u5f53\u524d\u8fde\u63a5\u7684\u6a21\u578b'
        );
    }

    function clearCurrentModelCache() {
        return runCacheAction(
            () => callAi(['clearCurrentProfileModelCache', 'clearCurrentModelCache']),
            '\u5df2\u6e05\u7406\u5f53\u524d\u8fde\u63a5\u7684\u6a21\u578b\u7f13\u5b58'
        );
    }

    function clearAllModelCaches() {
        return runCacheAction(
            () => callAi(['clearAllModelCaches', 'clearModelCache'], { scope: 'all' }),
            '\u5df2\u6e05\u7406\u5168\u90e8\u6a21\u578b\u7f13\u5b58'
        );
    }

    const api = {
        render,
        mountInlinePicker,
        mountInlinePickers,
        mountPlanAiPicker,
        refreshCurrentModels,
        clearCurrentModelCache,
        clearAllModelCaches,
        closeQuickSheet,
        openReasoningMenu,
        reasoningMeta,
        resolveTargetContext,
        PARAM_STYLE_OPTIONS,
        toggleFavorite,
        favoriteKeys,
        setFavorites,
        recentKeysForTask,
        rememberRecent,
        _test: { modelKey, modelOptionLabel, modelLabelCandidates, compactModelName, modelVisualNode, normalizeReasoningDepth, normalizeTaskDefinitions, shouldMountInlinePicker, resolveInsertionTarget }
    };
    root.aiTaskSettings = api;
    root.addEventListener?.('ai:catalog-changed', render);
    root.addEventListener?.('ai:task-routes-changed', render);
    root.addEventListener?.('ai:ready', () => { render(); mountInlinePickers(document, { force: true }); });
    if (typeof document !== 'undefined') {
        const boot = () => {
            render(); mountInlinePickers(document); mountPlanAiPicker();
            document.body && typeof MutationObserver === 'function' && new MutationObserver(rs => {
                rs.forEach(r => r.addedNodes.forEach(n => { n?.nodeType === 1 && mountInlinePickers(n); }));
            }).observe(document.body, { childList: true, subtree: true });
        };
        document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', boot, { once: true }) : queueMicrotask(boot);
    }
    root.addEventListener?.('click', event => {
        if (event.target?.closest?.('[data-plan-ai-mode]')) setTimeout(mountPlanAiPicker, 0);
    });
})(typeof window !== 'undefined' ? window : globalThis);
