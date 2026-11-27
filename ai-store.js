// @ts-nocheck
const ai = {
    KEY: 'rehab_pro_ai_cfg',
    MODELS_KEY: 'rehab_pro_ai_models',
    CANDIDATES_KEY: 'rehab_pro_ai_model_candidates',
    KEYS_KEY: 'rehab_pro_ai_keys',
    IDB_NAME: 'rehab_ai_store',
    IDB_VERSION: 1,
    IDB_STORE: 'kv',
    cfg: {
        activeProfileId: '',
        profiles: [],
        provider: 'openai',
        model: '',
        baseUrl: '',
        extraVisionKeywords: '',
        requestTimeoutMs: 300000,
        taskRoutes: {},
        searchSchemaVersion: 1,
        searchProviders: [],
        networkDefaults: {},
        enabled: false
    },
    models: [],
    modelCandidates: {},
    keyMap: {},
    overrideModel: null,
    dbPromise: null,

    async init(options = {}) {
        const { saveData = true, renderData = false } = options;
        this.cfg = {
            activeProfileId: '',
            profiles: [],
            provider: 'openai',
            model: '',
            baseUrl: '',
            extraVisionKeywords: '',
            requestTimeoutMs: 0,
            taskRoutes: {},
            searchSchemaVersion: 1,
            searchProviders: [],
            networkDefaults: {},
            enabled: false
        };
        this.models = [];
        this.modelCandidates = {};
        this.keyMap = {};
        this.overrideModel = null;

        await this.initDb();

        // 1) 先从 IndexedDB 恢复（主来源）
        try {
            const saved = await this.idbGet(this.KEY);
            if (saved) this.cfg = { ...this.cfg, ...JSON.parse(saved) };
        } catch {}
        try {
            const savedModels = await this.idbGet(this.MODELS_KEY);
            if (savedModels) this.models = JSON.parse(savedModels);
        } catch {}
        try {
            const savedCandidates = await this.idbGet(this.CANDIDATES_KEY);
            if (savedCandidates) this.modelCandidates = JSON.parse(savedCandidates);
        } catch {}
        try {
            const savedKeys = await this.idbGet(this.KEYS_KEY);
            if (savedKeys) this.keyMap = JSON.parse(savedKeys);
        } catch {}

        // 2) 回退到 localStorage（兼容旧版本 / IndexedDB 不可用）
        if (!this.cfg.profiles?.length) {
            try {
                const saved = localStorage.getItem(this.KEY);
                if (saved) this.cfg = { ...this.cfg, ...JSON.parse(saved) };
            } catch {}
        }
        if (!this.models?.length) {
            try {
                const savedModels = localStorage.getItem(this.MODELS_KEY);
                if (savedModels) this.models = JSON.parse(savedModels);
            } catch {}
        }
        if (!Object.keys(this.modelCandidates || {}).length) {
            try {
                const savedCandidates = localStorage.getItem(this.CANDIDATES_KEY);
                if (savedCandidates) this.modelCandidates = JSON.parse(savedCandidates);
            } catch {}
        }
        if (!Object.keys(this.keyMap).length) {
            try {
                const savedKeys = localStorage.getItem(this.KEYS_KEY);
                if (savedKeys) this.keyMap = JSON.parse(savedKeys);
            } catch {}
        }

        // 3) 从主数据回退。这样即使单独的 AI 存储被清理，也能恢复档案、Base URL、模型等非敏感配置。
        if ((!this.cfg.profiles || !this.cfg.profiles.length) && typeof data !== 'undefined' && data.db?.aiProfiles?.length) {
            this.cfg.profiles = data.db.aiProfiles;
            this.cfg.activeProfileId = data.db.aiActiveId || this.cfg.profiles[0]?.id || '';
        }
        if ((!this.cfg.taskRoutes || !Object.keys(this.cfg.taskRoutes).length) && typeof data !== 'undefined' && data.db?.aiTaskRoutes) {
            this.cfg.taskRoutes = data.db.aiTaskRoutes;
        }
        if ((!this.cfg.searchProviders || !this.cfg.searchProviders.length) && typeof data !== 'undefined' && data.db?.aiSearchConfig) {
            this.cfg.searchSchemaVersion = data.db.aiSearchConfig.searchSchemaVersion || 1;
            this.cfg.searchProviders = data.db.aiSearchConfig.searchProviders || [];
            this.cfg.networkDefaults = data.db.aiSearchConfig.networkDefaults || {};
        }
        if (typeof data !== 'undefined' && Number(data.db?.aiRequestTimeoutMs) > 0 && Number(this.cfg.requestTimeoutMs) <= 0) {
            this.cfg.requestTimeoutMs = Number(data.db.aiRequestTimeoutMs);
        }

        // 4) 兼容旧 per-profile localStorage key
        (this.cfg.profiles || []).forEach(p => {
            const legacy = this.apiKeyForLegacy(p.id);
            if (legacy && !this.keyMap[p.id]) this.keyMap[p.id] = legacy;
        });

        this.cfg.profiles = Array.isArray(this.cfg.profiles) ? this.cfg.profiles : [];
        this.models = Array.isArray(this.models) ? this.models : [];
        this.modelCandidates = this.modelCandidates && typeof this.modelCandidates === 'object' ? this.modelCandidates : {};
        this.keyMap = this.keyMap && typeof this.keyMap === 'object' ? this.keyMap : {};
        this.cfg.taskRoutes = this.cfg.taskRoutes && typeof this.cfg.taskRoutes === 'object' ? this.cfg.taskRoutes : {};
        this.cfg.searchProviders = Array.isArray(this.cfg.searchProviders) ? this.cfg.searchProviders : [];
        this.cfg.networkDefaults = this.cfg.networkDefaults && typeof this.cfg.networkDefaults === 'object' ? this.cfg.networkDefaults : {};
        this.cfg.requestTimeoutMs = Math.max(30000, Math.min(900000, Number(this.cfg.requestTimeoutMs) || 300000));
        if (typeof this.migrateLegacyModelCache === 'function') await this.migrateLegacyModelCache();
        if (!this.cfg.activeProfileId && this.cfg.profiles.length) {
            this.cfg.activeProfileId = this.cfg.profiles[0].id;
        }

        this.loadActiveProfileToForm();
        await this.persist();
        await this.persistKeyMap();
        if (saveData) this.persistDataDb(renderData);
        this.syncUI();
        this.checkEncrypted();
        try { window.dispatchEvent(new CustomEvent('ai:ready')); } catch {}
    },

    // --- IndexedDB ---
    initDb() {
        if (this.dbPromise) return this.dbPromise;
        this.dbPromise = new Promise((resolve, reject) => {
            if (!('indexedDB' in window)) {
                resolve(null);
                return;
            }
            const req = indexedDB.open(this.IDB_NAME, this.IDB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(this.IDB_STORE)) {
                    db.createObjectStore(this.IDB_STORE);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        }).catch(() => null);
        return this.dbPromise;
    },

    async idbGet(key) {
        const db = await this.initDb();
        if (!db) return '';
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.IDB_STORE, 'readonly');
            const store = tx.objectStore(this.IDB_STORE);
            const req = store.get(key);
            req.onsuccess = () => resolve(req.result || '');
            req.onerror = () => reject(req.error);
        }).catch(() => '');
    },

    async idbSet(key, value) {
        const db = await this.initDb();
        if (!db) return;
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.IDB_STORE, 'readwrite');
            const store = tx.objectStore(this.IDB_STORE);
            store.put(value, key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        }).catch(() => {});
    },

    async idbDelete(key) {
        const db = await this.initDb();
        if (!db) return;
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.IDB_STORE, 'readwrite');
            const store = tx.objectStore(this.IDB_STORE);
            store.delete(key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        }).catch(() => {});
    },

    findProfile(id) {
        return (this.cfg.profiles || []).find(p => p.id === id) || null;
    },

    setOverride(override = {}) {
        const profileId = override.profileId || this.cfg.activeProfileId || '';
        this.overrideModel = {
            profileId,
            provider: override.provider || this.findProfile(profileId)?.provider || this.cfg.provider || 'openai',
            model: override.model || this.findProfile(profileId)?.model || this.cfg.model || ''
        };
        try { window.dispatchEvent(new CustomEvent('ai:override-change', { detail: this.overrideModel })); } catch {}
    },

    clearOverride() {
        this.overrideModel = null;
        try { window.dispatchEvent(new CustomEvent('ai:override-change')); } catch {}
    },

    getEffectiveConfig() {
        const profile = this.findProfile(this.overrideModel?.profileId) || this.findProfile(this.cfg.activeProfileId);
        const fallback = profile || {
            id: this.cfg.activeProfileId || '',
            provider: this.cfg.provider || 'openai',
            model: this.cfg.model || '',
            baseUrl: this.cfg.baseUrl || '',
            extraVisionKeywords: this.cfg.extraVisionKeywords || ''
        };
        const profileId = this.overrideModel?.profileId || fallback.id || this.cfg.activeProfileId || '';
        const provider = this.overrideModel?.provider || fallback.provider || this.cfg.provider || 'openai';
        const model = this.overrideModel?.model || fallback.model || this.cfg.model || '';
        return {
            profileId,
            provider,
            model,
            baseUrl: fallback.baseUrl || this.cfg.baseUrl || '',
            acpCwd: fallback.acpCwd || '',
            extraVisionKeywords: fallback.extraVisionKeywords || this.cfg.extraVisionKeywords || '',
            enabled: !!((fallback.baseUrl || this.cfg.baseUrl) && model && (this.isProviderPluginEnabled ? this.isProviderPluginEnabled(provider) : true)),
            apiKey: profileId ? this.apiKeyFor(profileId) : ''
        };
    },
};

if (typeof window !== 'undefined') window.ai = ai;
