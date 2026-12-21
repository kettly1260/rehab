// @ts-nocheck
// Credentials never enter ai.cfg/data.db. Metadata stays with AI configuration so
// ordinary backups remain useful without leaking API keys.
(function attachSearchStore(root) {
    const META_KEY = 'rehab_pro_search_cfg';
    const KEYS_KEY = 'rehab_pro_search_keys';
    const BUILTIN_SEARCH = Object.freeze([
        { id: 'rehab_builtin_parallel', type: 'parallelFree', name: 'Parallel 免费网页搜索',
            options: { maxResults: 5, timeoutMs: 11000 } },
        { id: 'rehab_builtin_wikipedia', type: 'wikipediaFree', name: 'Wikipedia 免费百科搜索',
            options: { maxResults: 5, timeoutMs: 6500 } }
    ].map(item => Object.freeze({ ...item, builtin: true, enabled: true, archived: false, options: Object.freeze(item.options) })));
    const LOCAL_SEARCH_ORIGINS = new Set(['http://127.0.0.1:18773', 'http://127.0.0.1:18782']);
    const LOCAL_SEARCH = Object.freeze([
        { id: 'rehab_builtin_local_ddg', type: 'localDdg', name: 'DuckDuckGo HTML（本机）' },
        { id: 'rehab_builtin_local_ddg_lite', type: 'localDdgLite', name: 'DuckDuckGo Lite（本机）' },
        { id: 'rehab_builtin_local_bing', type: 'localBing', name: 'Bing（本机）' }
    ].map(item => Object.freeze({ ...item, builtin: true, localBridge: true, enabled: true, archived: false,
        options: Object.freeze({ maxResults: 5, timeoutMs: 12000 }) })));
    const reserved = id => String(id || '').startsWith('rehab_builtin_');

    function pure() { return root.searchPolicyPure; }
    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function normalizedConfig(value) {
        const cfg = pure()?.normalizeSearchConfig?.(value) || { searchSchemaVersion: 1, searchProviders: [], networkDefaults: { sourcePolicy: 'official-preferred', allowedDomains: [], maxToolCalls: 2, maxResultChars: 12000 } };
        return { ...cfg, searchProviders: cfg.searchProviders.filter(provider => !reserved(provider.id)) };
    }
    function cleanKeyMap(value) {
        const out = {};
        if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
        for (const [id, key] of Object.entries(value)) {
            if (!reserved(id) && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && typeof key === 'string' && key.trim() && key.length <= 4096) out[id] = key.trim();
        }
        return out;
    }

    const store = {
        config: normalizedConfig(),
        keyMap: {},
        localBridgeReady: false,
        localBridgeCheckedAt: 0,

        isLocalBridgeOrigin() { return LOCAL_SEARCH_ORIGINS.has(root.location?.origin); },

        localBridgeStatusLabel() {
            if (!this.isLocalBridgeOrigin()) return '仅支持本机预览（127.0.0.1:18773 或 18782）';
            if (this.localBridgeReady) return '';
            if (!this.localBridgeCheckedAt) return '正在检查本机搜索桥';
            return '本机搜索桥未就绪';
        },

        checkLocalBridge({ force = false } = {}) {
            if (!this.isLocalBridgeOrigin()) return Promise.resolve(false);
            if (this.localBridgeCheck) return this.localBridgeCheck;
            if (!force && Date.now() - this.localBridgeCheckedAt < (this.localBridgeReady ? 60000 : 5000)) return Promise.resolve(this.localBridgeReady);
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 1800);
            this.localBridgeCheck = Promise.resolve().then(() => root.fetch('/__rehab/search/status', {
                credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
                headers: { Accept: 'application/json' }, signal: controller.signal
            })).then(async result => result.ok && (await result.json())?.ready === true).catch(() => false).then(ready => {
                const changed = this.localBridgeReady !== ready || !this.localBridgeCheckedAt;
                this.localBridgeReady = ready;
                this.localBridgeCheckedAt = Date.now();
                if (changed) root.dispatchEvent?.(new CustomEvent('rehab:local-search-changed'));
                return ready;
            }).finally(() => {
                clearTimeout(timer);
                this.localBridgeCheck = null;
            });
            return this.localBridgeCheck;
        },

        async init() {
            const ai = root.ai;
            let metadata = null;
            try { metadata = JSON.parse(await ai?.idbGet?.(META_KEY) || ''); } catch {}
            if (!metadata) {
                try { metadata = JSON.parse(localStorage.getItem(META_KEY) || ''); } catch {}
            }
            // ai.cfg is the durable non-secret mirror used by normal data sync.
            this.config = normalizedConfig(metadata || ai?.cfg?.searchConfig || {
                searchSchemaVersion: ai?.cfg?.searchSchemaVersion,
                searchProviders: ai?.cfg?.searchProviders,
                networkDefaults: ai?.cfg?.networkDefaults
            });
            try { this.keyMap = cleanKeyMap(JSON.parse(await ai?.idbGet?.(KEYS_KEY) || '')); } catch { this.keyMap = {}; }
            if (!Object.keys(this.keyMap).length) {
                try { this.keyMap = cleanKeyMap(JSON.parse(localStorage.getItem(KEYS_KEY) || '')); } catch {}
            }
            await this.persist(false);
            void this.checkLocalBridge();
            return this.getConfig();
        },

        getConfig() { return clone(this.config); },
        getConfiguredProviders() { return this.config.searchProviders.map(clone); },
        getProviders() { return [...this.getConfiguredProviders(), ...BUILTIN_SEARCH.map(clone),
            ...(this.isLocalBridgeOrigin() && this.localBridgeReady ? LOCAL_SEARCH.map(clone) : [])]; },
        getProviderChoices() {
            const providers = this.getProviders();
            if (this.isLocalBridgeOrigin() && this.localBridgeReady) return providers;
            return [...providers, ...LOCAL_SEARCH.map(item => ({
                ...clone(item), available: false, unavailableReason: this.localBridgeStatusLabel()
            }))];
        },
        apiKeyFor(id) { return this.keyMap[String(id || '')] || ''; },

        async persist(saveData = true) {
            const ai = root.ai;
            this.config = normalizedConfig(this.config);
            const encoded = JSON.stringify(this.config);
            await ai?.idbSet?.(META_KEY, encoded);
            try { localStorage.setItem(META_KEY, encoded); } catch {}
            if (ai?.cfg) {
                ai.cfg.searchSchemaVersion = this.config.searchSchemaVersion;
                ai.cfg.searchProviders = clone(this.config.searchProviders);
                ai.cfg.networkDefaults = clone(this.config.networkDefaults);
            }
            await ai?.persist?.();
            if (saveData) ai?.persistDataDb?.(false);
        },

        async persistKeyMap() {
            const encoded = JSON.stringify(cleanKeyMap(this.keyMap));
            await root.ai?.idbSet?.(KEYS_KEY, encoded);
            try { localStorage.setItem(KEYS_KEY, encoded); } catch {}
        },

        async saveProvider(provider, apiKey) {
            if (reserved(provider?.id)) throw new Error('内置服务按任务启用，无需配置。');
            const list = this.getConfiguredProviders();
            const index = list.findIndex(item => item.id === provider?.id);
            const next = pure()?.normalizeSearchProvider?.(provider, Math.max(0, index)) || null;
            if (!next) throw new Error('搜索服务配置无效');
            if (index >= 0) list[index] = next; else list.push(next);
            this.config = normalizedConfig({ ...this.config, searchProviders: list });
            if (typeof apiKey === 'string' && apiKey.trim()) {
                this.keyMap[next.id] = apiKey.trim();
                await this.persistKeyMap();
            }
            await this.persist();
            return clone(next);
        },

        async archiveProvider(id, archived = true) {
            if (reserved(id)) return;
            const list = this.getConfiguredProviders().map(provider => provider.id === id ? { ...provider, archived: !!archived } : provider);
            this.config = normalizedConfig({ ...this.config, searchProviders: list });
            await this.persist();
        },

        async moveProvider(id, delta = 0) {
            const list = this.getConfiguredProviders();
            const index = list.findIndex(item => item.id === id);
            const target = Math.max(0, Math.min(list.length - 1, index + Math.sign(Number(delta) || 0)));
            if (index < 0 || target === index) return;
            [list[index], list[target]] = [list[target], list[index]];
            list.forEach((item, sortOrder) => { item.sortOrder = sortOrder; });
            this.config = normalizedConfig({ ...this.config, searchProviders: list });
            await this.persist();
        },

        async removeProvider(id) {
            const safeId = String(id || '');
            if (reserved(safeId)) return;
            this.config = normalizedConfig({ ...this.config, searchProviders: this.getProviders().filter(item => item.id !== safeId) });
            delete this.keyMap[safeId];
            await this.persistKeyMap();
            await this.persist();
            // Remove only the affected external-provider references, never routes.
            const routes = root.ai?.cfg?.taskRoutes || {};
            for (const route of Object.values(routes)) {
                if (Array.isArray(route?.network?.providerIds)) route.network.providerIds = route.network.providerIds.filter(item => item !== safeId);
            }
            await root.ai?.persist?.();
            root.ai?.persistDataDb?.(false);
        },

        exportEncryptedPayload() { return { config: this.getConfig(), keyMap: cleanKeyMap(this.keyMap) }; },
        async importEncryptedPayload(payload = {}, saveData = true) {
            this.config = normalizedConfig(payload?.config);
            this.keyMap = cleanKeyMap(payload?.keyMap);
            await this.persistKeyMap();
            await this.persist(saveData);
        }
    };
    root.searchStore = store;
    root.addEventListener?.('ai:ready', () => { store.init().catch(() => {}); }, { once: true });
})(window);
