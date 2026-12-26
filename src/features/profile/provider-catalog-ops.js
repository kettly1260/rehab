// @ts-nocheck
// Provider discovery and import are loaded only on explicit catalog operations.
export async function discover(manager, root, sameEndpoint, profileId) {
            const source = root.ai.findProfile(profileId);
            if (!source) throw new Error('供应商不存在');
            const profile = { ...source };
            const key = root.ai.apiKeyFor(profileId), base = root.ai._catalogBase;
            const models = await manager._fetchProfileModels({ ...profile }, key);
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
                const ui = await import('./provider-capability-editor.js');
                const current = new Map((root.ai.models || []).filter(m => m.profileId === profileId).map(m => [m.id, m]));
                normalized = await ui.enrichModels(normalized.map(m => ({ ...m, referenceChoice: current.get(m.id)?.referenceChoice })), profile);
            } catch { /* A missing optional catalog must not invalidate gateway discovery. */ }
            if (!sameEndpoint(profile, root.ai.findProfile(profileId)) || key !== root.ai.apiKeyFor(profileId)) {
                throw new Error('连接已变更，请重新刷新');
            }
            if (base !== root.ai._catalogBase) throw Error('模型目录已变更，请重新刷新');
            const candidates = { ...(root.ai.modelCandidates || {}), [profileId]: { fetchedAt, models: normalized } };
            const refreshed = new Map(normalized.map(model => [model.id, model]));
            const next = (root.ai.models || []).map(model => {
                const fresh = model.profileId === profileId && refreshed.get(model.id);
                if (!fresh) return model;
                return { ...fresh, displayName: model.displayName || fresh.displayName, alias: model.alias || fresh.alias,
                    family: model.family || fresh.family, enabled: model.enabled !== false, source: model.source || fresh.source,
                    referenceChoice: model.referenceChoice || fresh.referenceChoice,
                    referenceModel: fresh.referenceModel || model.referenceModel,
                    manualCapabilities: model.manualCapabilities, connectionChecks: model.connectionChecks,
                    transportEvidence: model.transportEvidence };
            });
            await root.ai.commitModelCatalog(next, { strict: true, aux: { candidates } });
            return normalized;
        }

export async function addCandidates(manager, root, sameEndpoint, profileId, models, host) {
            const helper = await root.ai.loadModelCatalogPure();
            const parseManual = models.some(m => Array.isArray(m?.manualUnknownCapabilities))
                ? (await import('./provider-manual-capabilities.js')).normalizeManualCapabilities : null;
            const source = root.ai.findProfile(profileId);
            if (!source) return;
            const profile = { ...source };
            const keyAtStart = root.ai.apiKeyFor?.(profileId), base = root.ai._catalogBase;
            try {
                const ui = await import('./provider-capability-editor.js');
                models = await ui.enrichModels(models, profile);
            } catch { /* Preserve manual and gateway-only model import when offline. */ }
            if (!sameEndpoint(profile, root.ai.findProfile(profileId)) || keyAtStart !== root.ai.apiKeyFor?.(profileId) || base !== root.ai._catalogBase) { alert('连接或目录已变化，请重新选择模型'); return; }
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
            try { await root.ai.commitModelCatalog(Array.from(existing.values()), { strict: true }); }
            catch (e) { alert(e.message); return; }
            manager.renderModelsPanel(host, profile);
            root.aiTaskSettings?.render?.();
        }
