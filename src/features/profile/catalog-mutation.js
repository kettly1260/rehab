// @ts-nocheck
// One local AI-catalog authority; no business database writes or network requests.
const encode = value => JSON.stringify(value);
export function configProof(cfg) {
    const profiles = Array.isArray(cfg.profiles) ? cfg.profiles : [], active = cfg.activeProfileId || profiles[0]?.id || '';
    const model = profiles.find(p => p.id === active)?.model || '';
    return encode([active, model, profiles, cfg.taskRoutes || {},
        Math.max(30000, Math.min(900000, Math.round(Number(cfg.requestTimeoutMs) || 300000))),
        cfg.searchProviders || [], cfg.networkDefaults || {}]);
}
const stale = () => Error('另一页面已修改目录或模型引用，请刷新后重试');
const liveChanged = () => Error('目录或模型引用已变化，请刷新后重试');
const blocked = () => Error('本机目录需刷新核对，暂不能继续写入');

export function commitCatalog(ai, host, next, options = {}) {
    if (ai._catalogBatchNeedsRefresh) return Promise.reject(blocked());
    const base = options.base ?? ai._catalogBase;
    if (typeof base !== 'string') return Promise.reject(blocked());
    const payload = encode(next), live = encode(ai.models || []), cfg = configProof(ai.cfg), keys = encode(ai.keyMap || {});
    const candidates = encode(ai.modelCandidates || {});
    const aux = JSON.parse(encode(options.aux || {}));
    if (aux.cfg) {
        const p = aux.cfg.profiles?.find(p => p.id === aux.cfg.activeProfileId);
        const m = next.find(m => m.profileId === p?.id && m.id === p?.model);
        aux.cfg = { ...aux.cfg, provider: p?.provider || 'openai', model: p?.model || '', baseUrl: p?.baseUrl || '',
            extraVisionKeywords: p?.extraVisionKeywords || '', enabled: !!(p?.baseUrl && p.model && p.enabled !== false && !p.archived && m && m.enabled !== false
                && (p.provider === 'acp' || (aux.keys || ai.keyMap)?.[p.id]) && ai.isProviderPluginEnabled?.(p.provider) !== false) };
    }
    const auxValues = {};
    if (aux.cfg) auxValues[ai.KEY] = ai.configPayload(aux.cfg);
    if (aux.keys) auxValues[ai.KEYS_KEY] = encode(aux.keys);
    if (aux.candidates) auxValues[ai.CANDIDATES_KEY] = encode(aux.candidates);
    const ensure = () => {
        if (ai._catalogBatchNeedsRefresh || ai._catalogBase !== base || encode(ai.models || []) !== live
            || configProof(ai.cfg) !== cfg || encode(ai.keyMap || {}) !== keys
            || (aux.candidates && encode(ai.modelCandidates || {}) !== candidates)) throw liveChanged();
        options.validate?.();
    };
    const run = async () => {
        let completed = false;
        try {
            ensure();
            if (!options.legacy && live !== base) throw liveChanged();
            const db = await ai.initDb();
            if (!db) throw Error('本机目录存储不可用，尚未修改');
            ensure();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(ai.IDB_STORE, 'readwrite'), store = tx.objectStore(ai.IDB_STORE);
                const targets = [[ai.MODELS_KEY, base, value => encode(JSON.parse(value))]];
                if (options.strict) {
                    targets.push([ai.KEY, cfg, value => configProof(JSON.parse(value))],
                        [ai.KEYS_KEY, keys, value => encode(JSON.parse(value))]);
                }
                if (aux.candidates) targets.push([ai.CANDIDATES_KEY, candidates, value => encode(JSON.parse(value))]);
                const reads = targets.map(([key]) => store.get(key));
                let error;
                tx.oncomplete = resolve;
                tx.onabort = () => reject(error || Error('目录写入未完成，请重试'));
                const ready = () => {
                    if (reads.some(req => req.readyState !== 'done')) return;
                    try {
                        ensure();
                        targets.forEach(([key, expected, normalize], i) => {
                            const fallback = key === ai.MODELS_KEY ? '[]' : '{}';
                            const stored = reads[i].result ?? host.localStorage.getItem(key) ?? fallback;
                            if (normalize(stored) !== expected) throw stale();
                        });
                        store.put(payload, ai.MODELS_KEY);
                        Object.entries(auxValues).forEach(([key,value]) => store.put(value,key));
                        for (const key of aux.deleteKeys || []) store.delete(key);
                    } catch (e) { error = e; try { tx.abort(); } catch {} }
                };
                reads.forEach(req => { req.onsuccess = ready; });
            });
            completed = true;
            try { ensure(); }
            catch (_) {
                ai._catalogBatchNeedsRefresh = true;
                throw Error('目录已写入，但本页有新修改未合并。请保留草稿并刷新核对，暂不能继续写入。');
            }
            ai._catalogBase = payload;
            ai.models = JSON.parse(payload);
            if (aux.cfg) ai.cfg = aux.cfg;
            if (aux.keys) ai.keyMap = aux.keys;
            if (aux.candidates) { ai.modelCandidates = aux.candidates; ai._catalogCandidatesBase = encode(aux.candidates); }
            try {
                host.localStorage.setItem(ai.MODELS_KEY, payload);
                Object.entries(auxValues).forEach(([key,value]) => host.localStorage.setItem(key,value));
                for (const key of aux.deleteKeys || []) host.localStorage.removeItem(key);
            } catch {}
            if (aux.cfg) ai.loadActiveProfileToForm?.(); else ai.refreshDefaultReady?.();
            try { host.dispatchEvent(new host.CustomEvent('ai:catalog-changed'));
                if (aux.candidates) host.dispatchEvent(new host.CustomEvent('ai:candidates-changed')); } catch {}
            return ai.models;
        } catch(error) {
            if (!completed && options.legacy && encode(ai.models || []) === live && ai._catalogBase === base) {
                ai._catalogDraft = payload; // uncommitted draft; memory only, not native/sync state
                ai.models = JSON.parse(base);
                ai.refreshDefaultReady?.();
            }
            throw error;
        }
    };
    const pending = (ai._catalogQueue || Promise.resolve()).then(run,run);
    ai._catalogQueue = pending.catch(()=>{});
    return pending;
}
