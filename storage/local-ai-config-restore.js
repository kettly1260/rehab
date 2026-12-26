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
    const base = ai._catalogBase, beforeCfg = JSON.stringify(ai.cfg), beforeKeys = JSON.stringify(ai.keyMap || {});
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
        if (base !== ai._catalogBase || beforeCfg !== JSON.stringify(ai.cfg) || beforeKeys !== JSON.stringify(ai.keyMap || {})) return { ok: false, reason: 'stale' };
        const next = {
            ...ai.cfg, profiles, activeProfileId: profiles.find(p => p.id === cfg.activeProfileId)?.id || profiles[0]?.id || '',
            taskRoutes: cfg.taskRoutes && typeof cfg.taskRoutes === 'object' ? cfg.taskRoutes : ai.cfg.taskRoutes || {},
            requestTimeoutMs: ai.normalizeRequestTimeoutMs(cfg.requestTimeoutMs || ai.cfg.requestTimeoutMs)
        };
        const keys = Object.fromEntries(cfg.profiles.filter(p => p.apiKey).map(p => [p.id, p.apiKey]));
        const candidates = cfg.modelCandidates || cfg.discoverySnapshots || ai.modelCandidates || {};
        await ai.commitModelCatalog(cfg.models || ai.models, { strict: true,
            aux: { cfg: next, keys, candidates }, validate() { if (data._dbWriteBlocked) throw Error('stale'); } });
        if (cfg.search) await host.searchStore?.importEncryptedPayload?.(cfg.search, false);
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
