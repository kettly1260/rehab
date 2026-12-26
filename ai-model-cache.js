// @ts-nocheck
Object.assign(ai, {
    normalizeProvider(provider = '') {
        return String(provider || '').trim() || 'openai';
    },

    providerLabel(provider = '') {
        const key = this.normalizeProvider(provider);
        return ({ openai: 'OpenAI', 'openai-responses': 'Responses', claude: 'Claude', gemini: 'Gemini', acp: 'Antigravity ACP' })[key] || key;
    },

    requiresApiKey(provider = '') { return this.normalizeProvider(provider) !== 'acp'; },
    isProviderPluginEnabled(provider = '') {
        return this.normalizeProvider(provider) !== 'acp'
            || (typeof this.cfg?.acpPluginEnabled === 'boolean'
                ? this.cfg.acpPluginEnabled
                : (typeof window === 'undefined' || !window.data || !!window.data.db?.prefs?.experiments?.acpAgent));
    },
    hasProfileCredentials(profile = null) {
        return !!profile && (!this.requiresApiKey(profile.provider) || !!this.apiKeyFor?.(profile.id));
    },

    async _acp() {
        if (!this.isProviderPluginEnabled('acp')) throw new Error('请先开启远程 ACP 插件');
        return window.acpClient || (await (window.data?.ensureAcpRuntime?.() || window.loadAppScript?.('acp-client').then(() => window.acpClient)));
    },

    isModelEnabled(model = {}) {
        return model?.enabled !== false;
    },

    async loadModelCatalogPure() {
        if (window.aiModelCatalogPure) return window.aiModelCatalogPure;
        if (!this._modelCatalogPurePromise) {
            this._modelCatalogPurePromise = import('./ai-model-catalog-pure.mjs').then(module => {
                window.aiModelCatalogPure = window.aiModelCatalogPure || module;
                return window.aiModelCatalogPure;
            });
        }
        return this._modelCatalogPurePromise;
    },

    async loadReasoningReferences() {
        if (this._reasoningReferences) return true;
        if (!this._reasoningReferenceLoad) {
            this._reasoningReferenceLoad = import('./ai-reference-catalog-pure.mjs')
                .then(async mod => {
                    const catalog = await mod.loadReferenceCatalog();
                    this._reasoningReferences = (id, override) =>
                        mod.findModelReference(catalog, id, { canonicalId: override });
                    return true;
                }).catch(() => false).finally(() => {
                    this._reasoningReferenceLoad = null;
                });
        }
        return this._reasoningReferenceLoad;
    },

    getReasoningReference(profileId, modelId, provider, baseUrl) {
        const profile = this.findProfile?.(profileId);
        if (!profile || !modelId || (provider && this.normalizeProvider(profile.provider) !== this.normalizeProvider(provider))) return null;
        const helper = window.aiModelCatalogPure;
        if (baseUrl && (helper?.endpointFingerprint ? helper.endpointFingerprint(profile.baseUrl) !== helper.endpointFingerprint(baseUrl) : profile.baseUrl !== baseUrl)) return null;
        const item = this.models?.find(row => row.profileId === profileId && row.id === modelId);
        if (!item || item.enabled === false || helper?.modelMatchesEndpoint?.(item, profile) === false) return null;
        return this._reasoningReferences ? this._reasoningReferences(modelId, item.referenceChoice)
            : item.referenceModel || null;
    },

    async commitModelCatalog(next, options = {}) {
        const base = this._catalogBase, snapshot = JSON.stringify(next), live = JSON.stringify(this.models || []);
        const cfg = JSON.stringify(this.cfg), keys = JSON.stringify(this.keyMap || {});
        const { commitCatalog } = await import('./src/features/profile/catalog-mutation.js');
        if (base !== this._catalogBase || live !== JSON.stringify(this.models || []) || cfg !== JSON.stringify(this.cfg) || keys !== JSON.stringify(this.keyMap || {})) throw Error('目录或模型引用已变化，请刷新后重试');
        return commitCatalog(this, window, JSON.parse(snapshot), { ...options, base });
    },

    async persistModelCache() {
        return this.commitModelCatalog(this.models || [], { legacy: true, strict: true });
    },

    async persistModelCandidates() {
        const candidates = this.modelCandidates || {};
        if (typeof this._catalogCandidatesBase !== 'string') throw Error('模型目录需刷新');
        this.modelCandidates = JSON.parse(this._catalogCandidatesBase);
        try { return await this.commitModelCatalog(this.models || [], { strict: true, aux: { candidates } }); }
        catch(e) { this._catalogCandidateDraft = candidates; throw e; }
    },

    replaceModelSnapshot(profileId, incoming = [], context = {}) {
        const helper = window.aiModelCatalogPure;
        if (!helper?.replaceDiscoveredModelsForProfile) return this.models || [];
        return helper.replaceDiscoveredModelsForProfile(this.models || [], incoming, {
            ...context,
            profileId
        });
    },

    async clearCurrentModelCache(includeManual = false) {
        return this.clearModelCache(this.cfg.activeProfileId || '', includeManual);
    },

    async clearCurrentProfileModelCache(includeManual = false) {
        return this.clearCurrentModelCache(includeManual);
    },

    async clearAllModelCache(includeManual = false) {
        return this.clearModelCache('', includeManual);
    },

    async clearAllModelCaches(includeManual = false) {
        return this.clearAllModelCache(includeManual);
    },

    async migrateLegacyModelCache(strict = false) {
        if (!(this.models || []).some(model => !model?.profileId)) return this.models || [];
        const helper = await this.loadModelCatalogPure();
        if (!helper?.migrateLegacyModelCatalog) return this.models || [];
        await this.commitModelCatalog(helper.migrateLegacyModelCatalog(this.models || [], this.cfg.profiles || []), { strict });
        return this.models;
    },

    async clearModelCache(profileId = '', includeManual = false) {
        const helper = await this.loadModelCatalogPure();
        if (!helper?.clearModelCatalog) return;
        try { await this.commitModelCatalog(helper.clearModelCatalog(this.models || [], { profileId, includeManual }), { strict: true }); }
        catch (e) { window.toast?.show?.(e.message, 'error'); return false; }
        this.renderModels?.(this.models, false);
        const statusEl = document.getElementById('aiFetchStatus');
        if (statusEl) statusEl.textContent = profileId ? '已清除当前连接的模型缓存' : '已清除全部模型缓存';
    },

    setFormProvider(provider = '') {
        const normalized = this.normalizeProvider(provider);
        const select = document.getElementById('aiProvider');
        if (select) select.value = normalized;
        this.cfg.provider = normalized;
    },

    async toggleModelEnabled(id, provider = '', profileId = '') {
        const normalizedProvider = this.normalizeProvider(provider || this.cfg.provider || 'openai');
        const targetProfileId = String(profileId || this.cfg.activeProfileId || '');
        const idx = (this.models || []).findIndex(model => {
            const sameProfile = String(model.profileId || '') === targetProfileId;
            return sameProfile && String(model.id || '') === String(id || '');
        });
        if (idx < 0 || !targetProfileId || this.findProfile(targetProfileId)?.provider !== normalizedProvider) return false;
        const nextEnabled = this.models[idx].enabled === false;
        const next = this.models.map((m, i) => i === idx ? { ...m, enabled: nextEnabled } : m);
        try { await this.commitModelCatalog(next, { strict: true }); }
        catch (e) { window.toast?.show?.(e.message, 'error'); return false; }
        this.renderModels?.(this.models, false);
        const statusEl = document.getElementById('aiFetchStatus');
        if (statusEl) statusEl.textContent = nextEnabled ? '已启用' : '已隐藏';
        return true;
    },

    mergeModelCache(existing = [], incoming = []) {
        const map = new Map();
        const add = (model) => {
            const provider = this.normalizeProvider(model?.provider);
            const profileId = String(model?.profileId || '').trim();
            const id = String(model?.id || '').trim();
            if (!id) return;
            const key = `${profileId || `legacy:${provider}`}::${id}`;
            const previous = map.get(key);
            const enabled = model?.enabled === false ? false : (model?.enabled === true ? true : (previous?.enabled ?? true));
            map.set(key, { ...previous, ...model, profileId, provider, id, enabled });
        };
        (Array.isArray(existing) ? existing : []).forEach(add);
        (Array.isArray(incoming) ? incoming : []).forEach(add);
        return Array.from(map.values()).sort((a, b) => {
            const profileOrder = String(a.profileId || '').localeCompare(String(b.profileId || ''));
            if (profileOrder !== 0) return profileOrder;
            return String(a.id || '').localeCompare(String(b.id || ''));
        });
    }
});
