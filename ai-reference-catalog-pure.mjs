// @ts-nocheck
const bundledUrl = new URL('./assets/reference-models.json', import.meta.url);
const catalogUrl = 'https://models.dev/catalog.json';
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:@+~/-]{0,159}$/.test(value);
const inputTypes = new Set(['text', 'image', 'audio', 'video', 'pdf', 'file']);
const validLevel = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/.test(value);
const array = value => Array.isArray(value) ? value : [];
const parsedUrls = new Set([
    'developers.openai.com', 'docs.cloud.google.com', 'api-docs.deepseek.com',
    'platform.kimi.ai', 'docs.bigmodel.cn'
]);

function normalizeControl(input) {
    const levels = [...new Set(array(input?.values).filter(validLevel))];
    const kind = input?.type;
    if (kind === 'effort' && levels.length) return { kind, levels };
    if (kind === 'toggle') return { kind };
    if (kind === 'budget_tokens') {
        const control = { kind };
        if (Number.isSafeInteger(input.min) && input.min >= 0) control.min = input.min;
        if (Number.isSafeInteger(input.max) && input.max >= (control.min || 0)) control.max = input.max;
        return control;
    }
    return null;
}

function referenceReasoning(raw, supportsReasoning) {
    if (supportsReasoning !== true) return null;
    const controls = array(raw?.controls).map(normalizeControl).filter(Boolean);
    const primary = controls.find(item => item.kind === 'effort') || controls[0];
    return primary
        ? { ...primary, levels: primary.levels || [], canToggle: controls.some(item => item.kind === 'toggle'), controls,
            ...(validLevel(raw?.default) && primary.levels?.includes(raw.default) ? { default: raw.default } : {}) }
        : { kind: 'unreported', levels: [], canToggle: false, controls: [] };
}

function publicSource(row, snapshot) {
    const host = validId(row.h) ? row.h : '';
    const source = { label: 'Models.dev 模型目录', url: catalogUrl, kind: 'catalog', host, capturedOn: snapshot.capturedOn };
    if (typeof row.d === 'string') {
        try {
            const url = new URL(row.d);
            if (url.protocol === 'https:' && parsedUrls.has(url.hostname) && !url.username && !url.password && !url.port) {
                return { ...source, label: '厂商官方文档＋Models.dev', url: url.href, kind: 'official', catalogUrl };
            }
        } catch { /* Bad source metadata is not an official source. */ }
    }
    return source;
}

export function normalizeReferenceCatalog(snapshot) {
    if (snapshot?.schema !== 1 || !Array.isArray(snapshot.models) || snapshot.models.length > 10000) {
        throw new TypeError('模型参考目录格式无效');
    }
    const byCanonicalId = new Map();
    const matches = new Map();
    const documentedAliases = new Map();
    const foldedSpellings = new Map();
    const add = (id, model) => {
        if (!validId(id)) return;
        if (!matches.has(id)) matches.set(id, new Map());
        matches.get(id).set(model.canonicalId, model);
        const key = id.toLowerCase();
        if (!foldedSpellings.has(key)) foldedSpellings.set(key, new Set());
        foldedSpellings.get(key).add(id);
    };
    for (const row of snapshot.models) {
        if (!validId(row?.id) || !row.id.includes('/') || byCanonicalId.has(row.id)) continue;
        const inputModalities = [...new Set(array(row.i).filter(item => inputTypes.has(item)))];
        const outputModalities = [...new Set(array(row.o).filter(item => inputTypes.has(item)))];
        const supportsReasoning = typeof row.r === 'boolean' ? row.r : null;
        const model = {
            canonicalId: row.id,
            name: typeof row.n === 'string' && row.n.trim() ? row.n.trim().slice(0, 160) : row.id,
            inputModalities, outputModalities, supportsReasoning,
            contextWindow: Number.isSafeInteger(row.c) && row.c > 0 ? row.c : null,
            tools: typeof row.t === 'boolean' ? row.t : null,
            structuredOutput: typeof row.j === 'boolean' ? row.j : null,
            reasoning: referenceReasoning({ controls: row.e, default: row.f }, supportsReasoning),
            source: publicSource(row, snapshot)
        };
        byCanonicalId.set(row.id, model);
        add(row.id, model);
        add(row.id.slice(row.id.indexOf('/') + 1), model);
        for (const alias of array(row.a)) {
            add(alias, model);
            if (!validId(alias)) continue;
            if (!documentedAliases.has(alias)) documentedAliases.set(alias, new Map());
            documentedAliases.get(alias).set(model.canonicalId, model);
        }
    }
    return { version: snapshot.schema, capturedOn: snapshot.capturedOn, byCanonicalId, matches, documentedAliases, foldedSpellings };
}

function resolveReferenceSpelling(catalog, spelling) {
    if (catalog.byCanonicalId.has(spelling)) return catalog.byCanonicalId.get(spelling);
    const alternatives = catalog.matches.get(spelling);
    if (alternatives?.size === 1) return alternatives.values().next().value;
    const explicitAliases = catalog.documentedAliases?.get(spelling);
    if (explicitAliases?.size !== 1 || !alternatives?.size) return null;
    const [canonicalIdForAlias, reference] = explicitAliases.entries().next().value;
    const lab = canonicalIdForAlias.split('/', 1)[0];
    // A documented first-party rolling alias can coincide with the bare name
    // of that lab's historical canonical entry. Never choose across labs.
    return [...alternatives.keys()].every(id => id.split('/', 1)[0] === lab) ? reference : null;
}

// Look up hints for a configured model without changing its endpoint/API ID.
// Exact spellings win. A case-only fallback never masks an exact conflict or
// chooses between distinct canonical IDs represented by multiple spellings.
export function findModelReference(catalog, originalModelId, { canonicalId = '' } = {}) {
    if (!catalog?.byCanonicalId || !catalog?.matches) return null;
    if (canonicalId) return validId(canonicalId) ? catalog.byCanonicalId.get(canonicalId) || null : null;
    if (!validId(originalModelId)) return null;
    if (catalog.matches.has(originalModelId)) return resolveReferenceSpelling(catalog, originalModelId);
    const spellings = catalog.foldedSpellings?.get(originalModelId.toLowerCase());
    if (!spellings?.size) return null;
    if (spellings.size === 1) return resolveReferenceSpelling(catalog, spellings.values().next().value);

    let unique;
    for (const spelling of spellings) {
        for (const reference of catalog.matches.get(spelling).values()) {
            if (unique && reference !== unique) return null;
            unique = reference;
        }
    }
    return unique || null;
}

export function listModelReferences(catalog, query = '', { limit = 20 } = {}) {
    const rows = [...(catalog?.byCanonicalId?.values() || [])];
    const q = typeof query === 'string' ? query.trim().toLowerCase().slice(0, 160) : '';
    return rows.filter(row => !q || row.canonicalId.toLowerCase().includes(q) || row.name.toLowerCase().includes(q))
        .sort((a, b) => {
            const rank = row => row.canonicalId.toLowerCase() === q ? 0 : row.canonicalId.toLowerCase().includes(q) ? 1 : 2;
            return rank(a) - rank(b) || a.canonicalId.localeCompare(b.canonicalId);
        }).slice(0, Math.max(0, Math.min(Number.isInteger(limit) ? limit : 20, 100)));
}

let inFlight;
export function loadReferenceCatalog({ fetcher = globalThis.fetch, reload = false } = {}) {
    const cached = fetcher === globalThis.fetch;
    if (cached && inFlight && !reload) return inFlight;
    const current = (async () => {
        // Fetch only the application's own bundled snapshot. Never transmit IDs,
        // API URLs, credentials or user data to the catalog's upstream site.
        if (globalThis.location?.origin && bundledUrl.origin !== globalThis.location.origin) {
            throw new Error('仅允许读取同源模型参考目录');
        }
        const response = await fetcher(bundledUrl, { credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!response.ok) throw new Error('暂时无法加载模型参考目录');
        return normalizeReferenceCatalog(await response.json());
    })();
    if (cached) {
        inFlight = current;
        current.catch(() => { if (inFlight === current) inFlight = undefined; });
    }
    return current;
}
