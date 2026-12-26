// @ts-nocheck
Object.assign(ai, {
    VISION_MODELS_URL: 'assets/vision-models.json',

    async loadVisionWhitelist(force = false) {
        if (this.visionWhitelist && !force) return this.visionWhitelist;
        try {
            const res = await fetch(this.VISION_MODELS_URL, { cache: 'force-cache' });
            if (res.ok) this.visionWhitelist = await res.json();
        } catch {}
        this.visionWhitelist = this.visionWhitelist || { providers: {}, keywords: [], high_res_models: [], exclude_image_gen: [] };
        return this.visionWhitelist;
    },

    visionExtraKeywords() {
        const cfg = this.getEffectiveConfig ? this.getEffectiveConfig() : this.cfg;
        return cfg?.extraVisionKeywords || this.cfg?.extraVisionKeywords || '';
    },

    analyzeVisionModel(id, provider = '') {
        const helper = window.aiVisionPure;
        if (!helper?.analyzeVisionModel) {
            return { vision: false, highRes: false, isImageGen: false, source: 'unknown' };
        }
        return helper.analyzeVisionModel(id, provider || this.cfg?.provider || 'openai', this.visionWhitelist || {}, this.visionExtraKeywords());
    },

    // --- Model Fetching ---
    async fetchModels() {
        const baseUrl = (document.getElementById('aiBaseUrl')?.value || '').trim().replace(/\/+$/, '');
        const profileId = this.cfg.activeProfileId || 'temp';
        const apiKey = (document.getElementById('aiApiKey')?.value || '').trim() || this.apiKeyFor(profileId);
        const provider = this.normalizeProvider(document.getElementById('aiProvider')?.value || this.cfg.provider || 'openai');
        if (!baseUrl) return alert('请先填写 Base URL');
        if (!apiKey && (this.requiresApiKey ? this.requiresApiKey(provider) : true)) return alert('请先填写 API Key');
        const startProfile = this.findProfile?.(profileId), startBase = this._catalogBase;
        const startStamp = JSON.stringify(startProfile);
        const statusEl = document.getElementById('aiFetchStatus');
        if (statusEl) statusEl.textContent = '获取模型列表中...';
        try {
            await this.loadVisionWhitelist();
            await this.loadModelCatalogPure();
            let models = [];
            if (provider === 'acp') models = await this.fetchAcpModels(baseUrl, apiKey);
            else if (provider === 'gemini') models = await this.fetchGeminiModels(baseUrl, apiKey);
            else if (provider === 'claude') models = await this.fetchClaudeModels(baseUrl, apiKey);
            else models = await this.fetchOpenAIModels(baseUrl, apiKey);
            const scope = this.findProfile?.(profileId);
            if (scope?.provider === provider && scope.baseUrl?.replace(/\/+$/, '') === baseUrl) {
                const savedKey = this.apiKeyFor(profileId);
                try {
                    const ui = await import('./src/features/profile/provider-capability-editor.js');
                    const saved = new Map(this.models.filter(m => m.profileId === profileId).map(m => [m.id, m]));
                    models = await ui.enrichModels(models.map(m => ({ ...m, referenceChoice: saved.get(m.id)?.referenceChoice })), scope);
                } catch { /* Directory hints aren't required to refresh a model list. */ }
                const now = this.findProfile?.(profileId);
                if (!now || now.baseUrl !== scope.baseUrl || now.provider !== scope.provider || this.apiKeyFor(profileId) !== savedKey) throw new Error('连接已变更，请重新刷新');
            }
            if (startBase !== this._catalogBase || (startProfile && (JSON.stringify(this.findProfile(profileId)) !== startStamp || this.apiKeyFor(profileId) !== apiKey || startProfile.baseUrl?.replace(/\/+$/, '') !== baseUrl || startProfile.provider !== provider))) throw new Error('连接或目录已变更，请重新刷新');
            const next = this.replaceModelSnapshot(profileId, models, {
                provider,
                baseUrl,
                fetchedAt: new Date().toISOString()
            });
            await this.commitModelCatalog(next, { strict: profileId !== 'temp' });
            this.renderModels(this.models, false);
            if (statusEl) statusEl.textContent = `已获取 ${models.length} 个模型`;
            return true;
        } catch (e) {
            if (statusEl) statusEl.textContent = '获取失败: ' + (window.toast ? toast.sanitize(e) : e.message);
            return false;
        }
    },

    async fetchAcpModels(baseUrl, apiKey = '', cwd = '.') {
        return (await this._acp()).discoverModels({ baseUrl, apiKey, cwd });
    },

    async fetchOpenAIModels(baseUrl, apiKey) {
        const res = await fetch(`${baseUrl}/models`, { headers: { 'Authorization': `Bearer ${apiKey}` } });
        if (!res.ok) throw new Error(`${res.status}`);
        const json = await res.json();
        const helper = await this.loadModelCatalogPure();
        return this.sortDiscoveredModels((json.data || json.models || [])
            .map(model => this.shapeDiscoveredModel(model, 'openai', helper, baseUrl)));
    },

    shapeDiscoveredModel(model, provider, catalog, baseUrl) {
        const gemini = provider === 'gemini';
        const rawId = String(model.id || model.name || '');
        const id = gemini ? rawId.replace(/^models\//, '') : rawId;
        const rawCaps = model.capabilities && typeof model.capabilities === 'object' && !Array.isArray(model.capabilities)
            ? model.capabilities : {};
        const reasoningMeta = window.aiReasoningPure?.extractUpstreamReasoningMeta?.(model, provider, baseUrl) || {};
        const vision = catalog?.catalogVisionFromMeta?.(model);
        const vendor = model.vendor || model.owned_by || model.ownedBy || model.publisher
            || ({ gemini: 'Google', claude: 'Anthropic' })[provider] || '';
        const declaredGeminiStream = gemini && Array.isArray(model.supportedGenerationMethods)
            && model.supportedGenerationMethods.includes('streamGenerateContent') ? true : undefined;
        const visualHint = this.analyzeVisionModel(id, provider);
        return {
            id,
            displayName: model.display_name || model.displayName || id,
            vendor,
            owned_by: model.owned_by || model.ownedBy || vendor,
            capabilities: {
                ...rawCaps,
                ...reasoningMeta,
                vision,
                streaming: rawCaps.streaming ?? declaredGeminiStream,
                reasoning: rawCaps.reasoning === false || model.reasoning === false
                    ? false : reasoningMeta.reasoning ?? rawCaps.reasoning ?? model.reasoning
            },
            text: model.text,
            streaming: model.streaming,
            webSearch: model.webSearch,
            web_search: model.web_search,
            nativeWebSearchChat: model.nativeWebSearchChat,
            json: model.json,
            json_mode: model.json_mode,
            input_modalities: catalog?.catalogDirectionalModalities?.(model, 'input'),
            output_modalities: catalog?.catalogDirectionalModalities?.(model, 'output'),
            contextWindow: model.context_window || model.contextWindow || model.inputTokenLimit || null,
            maxOutputTokens: model.max_output_tokens || model.maxOutputTokens || model.outputTokenLimit || null,
            vision,
            highRes: vision === true && visualHint.highRes === true,
            isImageGen: visualHint.isImageGen === true
        };
    },

    sortDiscoveredModels(models) {
        return models.sort((a, b) => Number(a.isImageGen) - Number(b.isImageGen)
            || Number(b.vision === true) - Number(a.vision === true) || a.id.localeCompare(b.id));
    },

    async fetchGeminiModels(baseUrl, apiKey) {
        const res = await fetch(`${baseUrl}/models?key=${apiKey}`);
        if (!res.ok) throw new Error(`${res.status}`);
        const json = await res.json();
        const helper = await this.loadModelCatalogPure();
        return this.sortDiscoveredModels((json.models || []).map(model => this.shapeDiscoveredModel(model, 'gemini', helper, baseUrl)));
    },

    async fetchClaudeModels(baseUrl, apiKey) {
        const res = await fetch(`${baseUrl}/models`, {
            headers: {
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
                'anthropic-dangerous-direct-browser-access': 'true'
            }
        });
        if (!res.ok) throw new Error(`${res.status}`);
        const json = await res.json();
        const helper = await this.loadModelCatalogPure();
        return this.sortDiscoveredModels((json.data || json.models || [])
            .map(model => this.shapeDiscoveredModel(model, 'claude', helper, baseUrl)));
    },

    isVisionModel(id) {
        const verdict = this.analyzeVisionModel ? this.analyzeVisionModel(id, this.cfg?.provider || 'openai') : null;
        if (verdict && verdict.isImageGen) return false;
        if (verdict && verdict.vision) return true;
        const s = String(id).toLowerCase();
        return /vision|gpt-4o|gpt-4-turbo|gpt-4\.1|gemini-1\.5|gemini-2|gemini-3|gemini-pro-vision|claude-3|claude-4|claude-5|llava|moondream|pixtral|qwen-vl|qwen3-vl|glm-4v|glm-5v|minicpm-v/.test(s);
    },

    showCachedModels() {
        if (!this.models.length) return;
        this.migrateLegacyModelCache()
            .then(models => this.renderModels(models, false))
            .catch(() => this.renderModels(this.models, false));
    },

    renderModels(models, keepHidden = false) {
        const container = document.getElementById('aiModelList');
        if (!container) return;
        if (models.length === 0) {
            container.innerHTML = '<div class="ai-model-empty">未获取到模型</div>';
            if (!keepHidden) container.classList.remove('hidden');
            return;
        }
        const esc = window.renderSafe?.escapeHtml || (v => String(v ?? ''));
        const grouped = new Map();
        models.forEach(model => {
            const provider = this.normalizeProvider(model.provider);
            const profileId = String(model.profileId || '');
            const groupKey = profileId || `legacy:${provider}`;
            if (!grouped.has(groupKey)) grouped.set(groupKey, []);
            grouped.get(groupKey).push({ ...model, profileId, provider });
        });
        const activeProfileId = String(this.cfg.activeProfileId || '');
        const groupOrder = [activeProfileId, ...Array.from(grouped.keys()).filter(key => key !== activeProfileId).sort()].filter(Boolean);
        const badge = (m) => {
            if (m.isImageGen) return '<span class="ai-vision-badge ai-vision-badge-imagegen"><span class="material-symbols-rounded">palette</span>图像生成</span>';
            const status = m.visionInputStatus;
            const title = esc(status?.label || '图片输入待确认');
            const label = status?.badge || (m.vision ? '视觉' : '');
            if (label) return `<span class="ai-vision-badge" title="${title}"><span class="material-symbols-rounded">visibility</span>${label}</span>${m.highRes ? '<span class="ai-vision-badge ai-vision-badge-highres">高分辨率</span>' : ''}`;
            return `<span class="ai-vision-badge ai-vision-badge-unverified" title="${title}"><span class="material-symbols-rounded">visibility_off</span></span>`;
        };
        const row = (m, provider, profileId) => {
            const profile = this.cfg.profiles?.find(item => String(item.id || '') === String(m.profileId || profileId || ''));
            const scoped = window.aiModelCatalogPure?.capabilitiesForEndpoint?.(m, profile);
            const vision = (scoped || m.capabilities)?.vision;
            m = { ...m, vision, visionInputStatus: window.aiModelCatalogPure?.visionInputStatusForEndpoint?.(m, profile),
                highRes: vision === true && m.highRes === true };
            const on = this.isModelEnabled(m);
            return `<div class="ai-model-item ${m.vision ? 'has-vision' : ''} ${m.isImageGen ? 'is-imagegen' : ''} ${on ? '' : 'is-disabled'}"><button class="ai-model-select" type="button" data-model="${esc(m.id)}" data-provider="${esc(m.provider || provider)}" data-profile="${esc(m.profileId || profileId)}" ${on ? '' : 'disabled'} onclick="ai.selectModel(this.dataset.model,this.dataset.provider,this.dataset.profile)"><span class="ai-model-name">${esc(m.displayName || m.id)}</span>${badge(m)}</button><button class="ai-model-enable-toggle ${on ? 'is-on' : ''}" type="button" aria-pressed="${on}" aria-label="${on ? '停用' : '启用'}" data-model="${esc(m.id)}" data-provider="${esc(m.provider || provider)}" data-profile="${esc(m.profileId || profileId)}" onclick="ai.toggleModelEnabled(this.dataset.model,this.dataset.provider,this.dataset.profile)"><span class="material-symbols-rounded">${on ? 'toggle_on' : 'toggle_off'}</span></button></div>`;
        };
        const sections = groupOrder.filter(groupKey => grouped.has(groupKey)).map(groupKey => {
            const entries = grouped.get(groupKey);
            const provider = entries[0]?.provider || 'openai';
            const profileId = entries[0]?.profileId || '';
            const profile = (this.cfg.profiles || []).find(item => String(item.id || '') === profileId);
            const label = profile?.name || this.providerLabel(provider);
            return `
                <div class="ai-model-group">
                    <button class="ai-model-group-title ai-model-provider-toggle ${profileId === activeProfileId ? 'is-active' : ''}" type="button" data-provider="${esc(provider)}" data-profile="${esc(profileId)}" onclick="this.dataset.profile ? ai.selectProfile(this.dataset.profile) : ai.setFormProvider(this.dataset.provider)">${esc(label)} · ${esc(this.providerLabel(provider))}</button>
                    ${entries.map(m => row(m, provider, profileId)).join('')}
                </div>`;
        });
        container.innerHTML = sections.join('');
        if (!keepHidden) container.classList.remove('hidden');
        if (!this.visionWhitelist) {
            this.loadVisionWhitelist().then(() => this.renderModels(models, true)).catch(() => {});
        }
    },

    async selectModel(id, provider = '', profileId = '') {
        const providerMatches = (this.cfg.profiles || []).filter(profile =>
            this.normalizeProvider(profile.provider) === this.normalizeProvider(provider || this.cfg.provider));
        const targetProfile = profileId ? this.findProfile(profileId) : providerMatches.length === 1 ? providerMatches[0] : null;
        if (!targetProfile || targetProfile.enabled === false || targetProfile.archived === true) return;
        const normalizedProvider = this.normalizeProvider(targetProfile.provider);
        if (provider && this.normalizeProvider(provider) !== normalizedProvider) return;
        const targetModel = (this.models || []).find(item => item.id === id && item.profileId === targetProfile.id);
        const catalog = await this.loadModelCatalogPure();
        if (!targetModel || targetModel.enabled === false || !catalog.modelMatchesEndpoint(targetModel, targetProfile)
            || !this.hasProfileCredentials(targetProfile) || this.isProviderPluginEnabled(normalizedProvider) === false
            || this.findProfile(targetProfile.id) !== targetProfile || !(this.models || []).includes(targetModel)) return;
        this.cfg.activeProfileId = targetProfile.id;
        const input = document.getElementById('aiModel');
        if (input) input.value = id;
        const providerSelect = document.getElementById('aiProvider');
        if (providerSelect) providerSelect.value = normalizedProvider;
        this.cfg.provider = normalizedProvider;
        this.cfg.model = id;
        const idx = this.cfg.profiles.findIndex(p => p.id === this.cfg.activeProfileId);
        if (idx >= 0) {
            this.cfg.profiles[idx].provider = normalizedProvider;
            this.cfg.profiles[idx].model = id;
            this.loadActiveProfileToForm?.();
        }
        await this.persist();
        this.persistDataDb(false);
        this.syncUI?.();
        const container = document.getElementById('aiModelList');
        if (container) container.classList.add('hidden');
    },
});
