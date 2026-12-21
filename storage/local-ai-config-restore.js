import { currentRestoreAiCipher, sameRestoreAiCipher } from './local-backup-ai.js';

// Used only after explicit confirmation in Profile. Existing AI stores
// remain the durable owners of profiles, keys, routes and derived caches.
/** @param {any} ai @param {string} password @param {any} host @param {any} expected */
export async function restoreEncryptedAi(ai, password, host = window, expected = null) {
    const data = host.data;
    if (!password) return { ok: false, reason: 'missing-password' };
    if (!host.crypto?.subtle) return { ok: false, reason: 'insecure' };
    if (data._dbWriteBlocked) return { ok: false, reason: 'stale' };
    if (ai._encryptedImportBusy) return { ok: false, reason: 'busy' };
    ai._encryptedImportBusy = true;
    try {
        const selected = await currentRestoreAiCipher(host);
        if (expected && !sameRestoreAiCipher(expected, selected)) return { ok: false, reason: 'cipher-changed' };
        if (!selected) return { ok: false, reason: 'missing-cipher' };
        if (data._dbWriteBlocked) return { ok: false, reason: 'stale' };
        let cfg;
        try {
            cfg = JSON.parse(await ai.decryptData(selected.cipher, password));
            const ids = new Set();
            if (!Array.isArray(cfg?.profiles) || cfg.profiles.some(p => {
                if (typeof p?.id !== 'string' || !p.id || ids.has(p.id)
                    || ['__proto__', 'prototype', 'constructor'].includes(p.id)
                    || ['name', 'provider', 'baseUrl', 'model', 'extraVisionKeywords', 'apiKey'].some(k => p[k] != null && typeof p[k] !== 'string')) return true;
                ids.add(p.id);
                return false;
            }) || (cfg.models != null && (!Array.isArray(cfg.models) || cfg.models.some(m => typeof m?.id !== 'string')))) {
                return { ok: false, reason: 'bad-cipher' };
            }
        } catch {
            return { ok: false, reason: 'bad-cipher' };
        }
        if (data._dbWriteBlocked) return { ok: false, reason: 'stale' };
        const current = await currentRestoreAiCipher(host);
        if (data._dbWriteBlocked) return { ok: false, reason: 'stale' };
        if (!sameRestoreAiCipher(selected, current)) return { ok: false, reason: 'cipher-changed' };
        const profiles = cfg.profiles.map((p, index) => ({
            id: p.id, name: p.name, provider: p.provider, baseUrl: p.baseUrl, model: p.model,
            extraVisionKeywords: p.extraVisionKeywords || '', enabled: p.enabled !== false,
            archived: p.archived === true, sortOrder: p.sortOrder ?? p.order ?? index
        }));
        ai.cfg.profiles = profiles;
        ai.cfg.activeProfileId = profiles.find(p => p.id === cfg.activeProfileId)?.id || profiles[0]?.id || '';
        ai.keyMap = Object.fromEntries(cfg.profiles.filter(p => p.apiKey).map(p => [p.id, p.apiKey]));
        await ai.persistKeyMap();
        ai.models = cfg.models || ai.models;
        ai.modelCandidates = cfg.modelCandidates || cfg.discoverySnapshots || ai.modelCandidates || {};
        ai.cfg.taskRoutes = cfg.taskRoutes && typeof cfg.taskRoutes === 'object' ? cfg.taskRoutes : (ai.cfg.taskRoutes || {});
        ai.cfg.requestTimeoutMs = ai.normalizeRequestTimeoutMs(cfg.requestTimeoutMs || ai.cfg.requestTimeoutMs);
        if (cfg.search) await host.searchStore?.importEncryptedPayload?.(cfg.search, false);
        await ai.idbSet(ai.MODELS_KEY, JSON.stringify(ai.models));
        try { localStorage.setItem(ai.MODELS_KEY, JSON.stringify(ai.models)); } catch {}
        await ai.persistModelCandidates?.();
        ai.loadActiveProfileToForm();
        await ai.persist();
        const saved = async key => await ai.idbGet(key) || host.localStorage.getItem(key) || '';
        const savedConfig = JSON.parse(await saved(ai.KEY) || 'null');
        if (JSON.stringify(savedConfig?.profiles) !== JSON.stringify(profiles)
            || savedConfig?.activeProfileId !== ai.cfg.activeProfileId
            || JSON.stringify(savedConfig?.taskRoutes) !== JSON.stringify(ai.cfg.taskRoutes)
            || await saved(ai.KEYS_KEY) !== JSON.stringify(ai.keyMap)
            || await saved(ai.MODELS_KEY) !== JSON.stringify(ai.models)) return { ok: false, reason: 'storage' };
        // Keep the non-secret in-memory mirror current without scheduling a cloud write.
        ai.syncToDataDb();
        ai.syncUI();
        return { ok: true, profiles: profiles.length };
    } catch {
        return { ok: false, reason: 'storage' };
    } finally {
        ai._encryptedImportBusy = false;
    }
}
