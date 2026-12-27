// @ts-nocheck
Object.assign(ai, {
    // --- Profiles ---
    currentFormProfile(forceNew = false) {
        const activeId = !forceNew && this.cfg.activeProfileId ? this.cfg.activeProfileId : `profile_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        return {
            id: activeId,
            name: (document.getElementById('aiProfileName')?.value || '').trim() || '未命名配置',
            provider: document.getElementById('aiProvider')?.value || 'openai',
            baseUrl: (document.getElementById('aiBaseUrl')?.value || '').trim().replace(/\/+$/, ''),
            model: (document.getElementById('aiModel')?.value || '').trim(),
            extraVisionKeywords: (document.getElementById('aiExtraVisionKeywords')?.value || '').trim(),
            apiKey: (document.getElementById('aiApiKey')?.value || '').trim() || this.apiKeyFor(activeId)
        };
    },

    apiKeyKey(id) { return `rehab_pro_ai_key_${id}`; },
    apiKeyForLegacy(id) {
        if (!id) return '';
        try { return localStorage.getItem(this.apiKeyKey(id)) || ''; } catch { return ''; }
    },
    apiKeyFor(id) { return id ? (this.keyMap[id] || '') : ''; },

    normalizeRequestTimeoutMs(value) {
        return Math.max(30000, Math.min(900000, Math.round(Number(value) || 300000)));
    },

    async setRequestTimeoutSeconds(value) {
        this.cfg.requestTimeoutMs = this.normalizeRequestTimeoutMs(Number(value) * 1000);
        await this.persist();
        this.persistDataDb(false);
        this.syncUI();
        window.toast?.show?.(`AI 最长等待时间已设为 ${Math.round(this.cfg.requestTimeoutMs / 1000)} 秒`, 'success');
    },

    async persistKeyMap() {
        await this.idbSet(this.KEYS_KEY, JSON.stringify(this.keyMap));
        try { localStorage.setItem(this.KEYS_KEY, JSON.stringify(this.keyMap)); } catch {}
    },

    async saveProfile(forceNew = false) {
        const profile = this.currentFormProfile(forceNew);
        if (!profile.baseUrl) return alert('请填写 Base URL');
        if (!profile.apiKey) return alert('请填写 API Key');

        const idx = this.cfg.profiles.findIndex(p => p.id === profile.id);
        const previous = idx >= 0 ? this.cfg.profiles[idx] : null;
        const meta = {
            id: profile.id,
            name: profile.name,
            provider: profile.provider,
            baseUrl: profile.baseUrl,
            model: profile.model,
            extraVisionKeywords: profile.extraVisionKeywords,
            enabled: previous?.enabled !== false,
            archived: previous?.archived === true,
            sortOrder: Number.isFinite(previous?.sortOrder) ? previous.sortOrder : this.cfg.profiles.length
        };
        const profiles = this.cfg.profiles.slice();
        if (idx >= 0) profiles[idx] = meta; else profiles.push(meta);
        const next = (this.models || []).map(m => m.profileId === 'temp' ? { ...m, profileId: profile.id } : m);
        try {
            await this.commitModelCatalog(next, { strict: true,
                aux: { cfg: { ...this.cfg, profiles, activeProfileId: profile.id }, keys: { ...this.keyMap, [profile.id]: profile.apiKey } } });
        } catch(e) { alert(e.message); return; }
        this.persistDataDb(false);
        this.syncUI();
        alert(forceNew ? '已添加供应商' : '供应商已保存');
    },

    saveCurrentProfile() { return this.saveProfile(false); },
    saveAsNewProfile() { return this.saveProfile(true); },

    async deleteCurrentProfile() {
        const id = this.cfg.activeProfileId;
        if (!id) return;
        const profiles = this.cfg.profiles.filter(p => p.id !== id);
        const taskRoutes = Object.fromEntries(Object.entries(this.cfg.taskRoutes || {}).flatMap(([taskId, route]) => {
            if (route?.primary?.profileId === id) return [];
            return [[taskId, { ...route, fallbacks: (route?.fallbacks || []).filter(item => item?.profileId !== id) }]];
        }));
        const keys = { ...this.keyMap }, candidates = { ...this.modelCandidates };
        delete keys[id]; delete candidates[id];
        try {
            await this.commitModelCatalog(this.models.filter(m => m.profileId !== id), { strict: true,
                aux: { cfg: { ...this.cfg, profiles, taskRoutes, activeProfileId: profiles[0]?.id || '' }, keys, candidates, deleteKeys: [this.apiKeyKey(id)] } });
        } catch(e) { alert(e.message); return; }
        this.persistDataDb(false);
        this.syncUI();
    },

    async selectProfile(id) {
        this.cfg.activeProfileId = id || '';
        this.loadActiveProfileToForm();
        await this.persist();
        this.persistDataDb(false);
        this.syncUI();
    },

    loadActiveProfileToForm() {
        const profile = this.cfg.profiles.find(p => p.id === this.cfg.activeProfileId);
        if (profile) {
            this.cfg.provider = profile.provider || 'openai';
            this.cfg.baseUrl = profile.baseUrl || '';
            this.cfg.model = profile.model || '';
            this.cfg.extraVisionKeywords = profile.extraVisionKeywords || '';
            this.refreshDefaultReady();
        } else {
            this.cfg.provider = 'openai';
            this.cfg.baseUrl = '';
            this.cfg.model = '';
            this.cfg.extraVisionKeywords = '';
            this.cfg.enabled = false;
        }
    },

    refreshDefaultReady() {
        const p = this.findProfile(this.cfg.activeProfileId);
        const m = (this.models || []).find(row => row.profileId === p?.id && row.id === p?.model);
        this.cfg.enabled = !!(p?.baseUrl && p.model && p.enabled !== false && !p.archived
            && (this.hasProfileCredentials?.(p) ?? !!this.apiKeyFor(p.id)) && this.isProviderPluginEnabled?.(p.provider) !== false
            && m && m.enabled !== false && window.aiModelCatalogPure?.modelMatchesEndpoint(m, p) !== false);
        const status = document.getElementById('aiStatus');
        if (status) {
            status.textContent = this.cfg.enabled ? '已配置' : '未配置';
            status.className = 'ai-status ' + (this.cfg.enabled ? 'ai-ready' : 'ai-off');
        }
    },

    configPayload(cfg = this.cfg) {
        return JSON.stringify({
            activeProfileId: cfg.activeProfileId,
            profiles: cfg.profiles,
            provider: cfg.provider,
            model: cfg.model,
            baseUrl: cfg.baseUrl,
            extraVisionKeywords: cfg.extraVisionKeywords || '',
            requestTimeoutMs: this.normalizeRequestTimeoutMs(cfg.requestTimeoutMs),
            taskRoutes: cfg.taskRoutes || {},
            searchSchemaVersion: 1,
            searchProviders: cfg.searchProviders || [],
            networkDefaults: cfg.networkDefaults || {},
            enabled: cfg.enabled
        });
    },

    async persist() {
        this.refreshDefaultReady();
        const payload = this.configPayload();
        await this.idbSet(this.KEY, payload);
        try { localStorage.setItem(this.KEY, payload); } catch {}
    },

    persistDataDb(render = true) {
        this.syncToDataDb();
        if (typeof data === 'undefined' || !data.db) return;
        if (typeof data.save !== 'function') return;
        data.save({ render });
    },

    syncToDataDb() {
        if (typeof data === 'undefined' || !data.db) return;
        data.db.aiProfiles = this.cfg.profiles || [];
        data.db.aiActiveId = this.cfg.activeProfileId || '';
        data.db.aiRequestTimeoutMs = this.normalizeRequestTimeoutMs(this.cfg.requestTimeoutMs);
        // Model discovery is derived, endpoint-scoped local cache. Do not sync it through the main database.
        data.db.aiModels = [];
        data.db.aiTaskRoutes = this.cfg.taskRoutes || {};
        data.db.aiSearchConfig = {
            searchSchemaVersion: 1,
            searchProviders: this.cfg.searchProviders || [],
            networkDefaults: this.cfg.networkDefaults || {}
        };
    },

    checkEncrypted() {
        const el = document.getElementById('aiDecryptSection');
        if (el) el.classList.toggle('hidden', !data.db?.encryptedAi);
    },

    syncUI() {
        const p = document.getElementById('aiProvider');
        const b = document.getElementById('aiBaseUrl');
        const m = document.getElementById('aiModel');
        const extraVisionKeywords = document.getElementById('aiExtraVisionKeywords');
        const k = document.getElementById('aiApiKey');
        const n = document.getElementById('aiProfileName');
        const requestTimeoutSeconds = document.getElementById('aiRequestTimeoutSeconds');
        const select = document.getElementById('aiProfileSelect');
        const current = this.cfg.profiles.find(x => x.id === this.cfg.activeProfileId);
        if (p) p.value = this.cfg.provider || 'openai';
        if (b) b.value = this.cfg.baseUrl || '';
        if (m) m.value = this.cfg.model || '';
        if (extraVisionKeywords) extraVisionKeywords.value = this.cfg.extraVisionKeywords || current?.extraVisionKeywords || '';
        if (k) k.value = this.apiKeyFor(this.cfg.activeProfileId) || '';
        if (n) n.value = current?.name || '';
        if (requestTimeoutSeconds) requestTimeoutSeconds.value = String(Math.round(this.normalizeRequestTimeoutMs(this.cfg.requestTimeoutMs) / 1000));
        if (select) {
            const esc = window.renderSafe?.escapeHtml || (v => String(v ?? ''));
            const options = this.cfg.profiles.length
                ? this.cfg.profiles.map(pr => `<option value="${esc(pr.id)}" ${pr.id === this.cfg.activeProfileId ? 'selected' : ''}>${esc(pr.name)} (${esc(pr.provider || 'openai')})</option>`).join('')
                : '<option value="">未保存配置</option>';
            select.innerHTML = options;
        }
        const status = document.getElementById('aiStatus');
        if (status) {
            status.textContent = this.cfg.enabled ? '已配置' : '未配置';
            status.className = 'ai-status ' + (this.cfg.enabled ? 'ai-ready' : 'ai-off');
        }
        if (this.models.length && typeof this.renderModels === 'function') {
            this.renderModels(this.models, true);
        }
        this.checkEncrypted();
        try { window.dispatchEvent(new CustomEvent('ai:ready')); } catch {}
    },
    // --- Encryption (AES-GCM + PBKDF2) ---
    async deriveKey(password, salt) {
        const enc = new TextEncoder();
        const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
        return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, keyMaterial, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    },
    toB64(buf) { return btoa(String.fromCharCode(...new Uint8Array(buf))); },
    fromB64(b64) { return Uint8Array.from(atob(b64), c => c.charCodeAt(0)); },

    async encryptData(plaintext, password) {
        const enc = new TextEncoder();
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const key = await this.deriveKey(password, salt);
        const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext));
        return { s: this.toB64(salt), i: this.toB64(iv), d: this.toB64(encrypted) };
    },

    async decryptData(obj, password) {
        const key = await this.deriveKey(password, this.fromB64(obj.s));
        const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: this.fromB64(obj.i) }, key, this.fromB64(obj.d));
        return new TextDecoder().decode(decrypted);
    },

    async exportToSync(password) {
        if (typeof password !== 'string' || password.length < 4) return { ok: false, reason: 'missing-password' };
        if (!window.crypto?.subtle) return { ok: false, reason: 'insecure' };
        if (data._dbWriteBlocked) return { ok: false, reason: 'stale' };
        if (data._readyState !== 'ready') return { ok: false, reason: 'storage' };
        if (this._encryptedExportBusy) return { ok: false, reason: 'busy' };
        this._encryptedExportBusy = true;
        try {
            const db = data.db;
            const profiles = this.cfg.profiles.map(p => ({ ...p, apiKey: this.apiKeyFor(p.id) }));
            await window.searchStore?.init?.();
            const { commitEncryptedAiExport, encryptedVoiceSnapshot } = await import('./storage/local-ai-config-export.js');
            const voice = encryptedVoiceSnapshot(db.voice);
            const voiceProof = JSON.stringify(db.voice);
            const payload = JSON.stringify({
                activeProfileId: this.cfg.activeProfileId,
                profiles,
                models: this.models || [],
                modelCandidates: this.modelCandidates || {},
                taskRoutes: this.cfg.taskRoutes || {},
                requestTimeoutMs: this.normalizeRequestTimeoutMs(this.cfg.requestTimeoutMs),
                search: window.searchStore?.exportEncryptedPayload?.() || {
                    config: { searchSchemaVersion: 1, searchProviders: this.cfg.searchProviders || [], networkDefaults: this.cfg.networkDefaults || {} }, keyMap: {}
                },
                ...(voice === undefined ? {} : { voice }),
                supplierSchemaVersion: 2
            });
            return await commitEncryptedAiExport(this, password, payload, data, db, profiles.length, window, {
                voiceProof, voiceEngines: voice?.engines.length || 0,
                searchProviders: (window.searchStore?.getConfiguredProviders?.() || this.cfg.searchProviders || []).length
            });
        } catch(error) {
            return { ok: false, reason: error?.message === 'voice-invalid' ? 'voice-invalid' : 'storage' };
        } finally {
            this._encryptedExportBusy = false;
        }
    },

    async previewFromSync(password, expected = null) {
        const { previewEncryptedAi } = await import('./storage/local-ai-config-restore.js');
        return previewEncryptedAi(this, password, window, expected);
    },

    async importFromSync(password, expected = null, previewToken = null) {
        const { restoreEncryptedAi } = await import('./storage/local-ai-config-restore.js');
        return restoreEncryptedAi(this, password, window, expected, previewToken);
    }
});
