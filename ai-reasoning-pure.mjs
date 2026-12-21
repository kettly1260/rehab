// @ts-nocheck
export const STANDARD_REASONING_TOKENS = Object.freeze([
    'auto', 'off', 'none', 'on', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'adaptive'
]);

export const REASONING_OVERRIDES_STORAGE_KEY = 'rehab.ai.reasoningOverrides.v1';

export const STANDARD_DEPTH_META = Object.freeze(Object.fromEntries([
    ['auto', '供应商默认', '默认', '默认', 'auto_awesome', 'auto'],
    ['off', '直接回答', '关闭', '直答', 'block', 'off'],
    ['none', '无推理 (none)', '无', '无推理', 'block', 'off'],
    ['on', '开启思考', '开启', '思考', 'psychology', 'medium'],
    ['minimal', '极简思考', '极简', '极简', 'speed', 'low'],
    ['low', '轻量思考', '低', '轻量', 'self_improvement', 'low'],
    ['medium', '标准思考', '中', '标准', 'psychology', 'medium'],
    ['high', '深入思考', '高', '深入', 'tips_and_updates', 'high'],
    ['xhigh', '超深思考', '超高', '超深', 'science', 'high'],
    ['max', '最大思考', '最大', '最大', 'science', 'high'],
    ['adaptive', '自适应思考', '自适应', '自适应', 'psychology', 'medium']
].map(([value, label, title, shortLabel, icon, cssTier]) => [
    value,
    Object.freeze({ value, label, title, shortLabel, icon, cssTier })
])));

const PROTOCOL_ALIASES = Object.freeze({
    openai: 'openai-chat',
    'openai-compatible': 'openai-chat',
    'openai-chat': 'openai-chat',
    'openai-responses': 'openai-responses',
    anthropic: 'claude',
    claude: 'claude',
    google: 'gemini',
    gemini: 'gemini',
    acp: 'acp'
});

const PARAM_STYLES = new Set([
    'auto', 'effort', 'openai-responses', 'openrouter-reasoning', 'enable-thinking',
    'thinking-type', 'claude-budget', 'gemini-level', 'gemini-budget', 'none', 'acp'
]);

const DEFAULT_THINKING_BUDGETS = Object.freeze({
    minimal: 1024,
    low: 1024,
    medium: 4096,
    on: 4096,
    adaptive: 4096,
    high: 8192,
    xhigh: 16384,
    max: 16384
});

const OPENROUTER_STANDARD_PARAMS = new Set([
    'temperature', 'max_tokens', 'top_p', 'tools', 'seed', 'stop', 'response_format'
]);

function validBudget(num) {
    const n = Number(num);
    return Number.isInteger(n) && n >= 128 && n <= 131072 ? n : null;
}

/** Preserve budget and custom tokens. */
export function normalizeReasoningToken(value, fallback = 'auto') {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    if (!s) return fallback;
    if (Object.prototype.hasOwnProperty.call(STANDARD_DEPTH_META, s)) return s;
    const budgetMatch = /^budget:(\d{3,6})$/.exec(s);
    if (budgetMatch) {
        const value = validBudget(budgetMatch[1]);
        return value == null ? fallback : `budget:${value}`;
    }
    const customMatch = /^custom:([a-z0-9._-]{1,36})$/.exec(s);
    if (customMatch) return `custom:${customMatch[1]}`;
    return fallback;
}

export function toRouteDepthToken(rawValue, fallback = '') {
    const s = String(rawValue == null ? '' : rawValue).trim().toLowerCase();
    if (!s || s === 'unsupported') return fallback;
    const direct = normalizeReasoningToken(s, '');
    if (direct) return direct;
    if (/^\d+$/.test(s)) return validBudget(s) == null ? fallback : `budget:${Number(s)}`;
    if (/^[a-z0-9._-]{1,36}$/.test(s)) return `custom:${s}`;
    return fallback;
}

/** Strip internal `custom:` prefix when dispatching an exact upstream token. */
export function fromRouteDepthToken(token) {
    const norm = normalizeReasoningToken(token, '');
    if (!norm) return '';
    return norm.startsWith('custom:') ? norm.slice(7) : norm;
}

export function describeReasoningDepth(value, profile = null) {
    const token = normalizeReasoningToken(value, 'auto');
    const matched = Array.isArray(profile?.options)
        ? profile.options.find(item => item && item.value === token)
        : null;
    if (matched) return matched;
    if (Object.prototype.hasOwnProperty.call(STANDARD_DEPTH_META, token)) {
        return { ...STANDARD_DEPTH_META[token], rawValue: token, hint: '' };
    }
    if (token.startsWith('budget:')) {
        const n = Number(token.slice(7)) || 4096;
        const k = n >= 1024 ? `${Math.round(n / 102.4) / 10}k` : String(n);
        const cssTier = n <= 2048 ? 'low' : (n < 8192 ? 'medium' : 'high');
        return {
            value: token,
            rawValue: token,
            label: `思考预算 ${n} tokens`,
            title: k,
            shortLabel: k,
            hint: `budget_tokens: ${n}`,
            icon: 'tune',
            cssTier
        };
    }
    const raw = fromRouteDepthToken(token) || token;
    return {
        value: token,
        rawValue: raw,
        label: `自定义档位 (${raw})`,
        title: raw.slice(0, 6),
        shortLabel: raw.slice(0, 8),
        hint: `upstream: ${raw}`,
        icon: 'tune',
        cssTier: 'medium'
    };
}

function normalizeUpstreamLevelsList(rawList) {
    if (!Array.isArray(rawList) || !rawList.length) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
        const isObj = item && typeof item === 'object' && !Array.isArray(item);
        const rawVal = String(isObj ? (item.value ?? item.id ?? item.level ?? item.name ?? '') : item).trim();
        const token = toRouteDepthToken(rawVal, '');
        if (!token || seen.has(token)) continue;
        seen.add(token);
        const label = String(isObj ? (item.name ?? item.label ?? item.title ?? '') : '').trim();
        const description = String(isObj ? (item.description ?? item.hint ?? '') : '').trim();
        out.push({
            value: token,
            rawValue: fromRouteDepthToken(token),
            ...(label ? { label } : {}),
            ...(description ? { description } : {})
        });
    }
    return out;
}

/** Keep upstream metadata sparse. */
export function extractUpstreamReasoningMeta(rawModel = {}, provider = '', baseUrl = '') {
    if (!rawModel || typeof rawModel !== 'object') return {};
    const capArr = Array.isArray(rawModel.capabilities) ? rawModel.capabilities.map(v => String(v || '').trim().toLowerCase()) : null;
    const capObj = rawModel.capabilities && typeof rawModel.capabilities === 'object' && !Array.isArray(rawModel.capabilities)
        ? rawModel.capabilities
        : {};
    const meta = {};
    const officialOpenRouter = nativeHost(baseUrl, /^\/api\/v1\/?$/) === 'openrouter.ai';
    const officialDeepSeek = nativeHost(baseUrl, /^\/(?:v1\/?)?$/) === 'api.deepseek.com';

    const rawLevels = rawModel.thinking_levels
        || rawModel.thinkingLevels
        || rawModel.reasoning_efforts
        || rawModel.reasoningEfforts
        || rawModel.supported_reasoning_efforts
        || rawModel.thoughtLevels
        || rawModel.thinking?.levels
        || (officialDeepSeek ? rawModel.effort?.supported_levels : null)
        || capObj.reasoningLevels
        || capObj.thinking_levels
        || capObj.reasoning_efforts
        || capObj.thoughtLevels;
    const levels = normalizeUpstreamLevelsList(rawLevels);
    if (levels.length) {
        meta.reasoning = true;
        meta.reasoningLevels = levels;
        meta.reasoningSource = 'upstream';
        if ([rawModel.reasoning_efforts, rawModel.reasoningEfforts, rawModel.supported_reasoning_efforts, capObj.reasoning_efforts,
            officialDeepSeek ? rawModel.effort?.supported_levels : null].some(v => v === rawLevels)) {
            const protocol = normalizeProtocol(provider);
            if (protocol === 'openai-responses') meta.reasoningParam = 'openai-responses';
            if (protocol === 'openai-chat') meta.reasoningParam = 'effort';
        }
        if (officialDeepSeek && rawLevels === rawModel.effort?.supported_levels
            && ['deepseek-flash', 'deepseek-v4-pro'].includes(rawModel.id)
            && ['openai-responses', 'openai-chat'].includes(normalizeProtocol(provider))
            && !levels.some(item => item.value === 'none')) {
            meta.reasoningLevels = [{ value: 'none', rawValue: 'none' }, ...levels];
        }
    }

    if (Array.isArray(capObj.reasoningModes) && capObj.reasoningModes.length) {
        const modes = [...new Set(capObj.reasoningModes.map(v => toRouteDepthToken(v, '')).filter(Boolean))];
        if (modes.length) {
            meta.reasoningModes = modes;
            if (!meta.reasoningLevels) {
                meta.reasoningLevels = modes.map(value => ({ value, rawValue: fromRouteDepthToken(value) }));
            }
        }
    }

    const rawParams = rawModel.supported_parameters || rawModel.supportedParameters || capObj.supported_parameters;
    if (Array.isArray(rawParams) && rawParams.length) {
        const paramSet = new Set(rawParams.map(v => String(v || '').trim().toLowerCase()).filter(Boolean));
        const hasReasoning = [...paramSet].some(value => ['reasoning', 'reasoning_effort', 'thinking', 'enable_thinking', 'thinking.type', 'thinkinglevel', 'thinkingbudget'].includes(value));
        if (hasReasoning) {
            meta.reasoning = true;
            meta.reasoningSource = meta.reasoningSource || 'upstream';
            const protocol = normalizeProtocol(provider);
            if (!capObj.reasoningParam) {
                if (protocol === 'openai-responses' && paramSet.has('reasoning')) meta.reasoningParam = 'openai-responses';
                if (protocol === 'openai-chat' && paramSet.has('reasoning_effort')) meta.reasoningParam = 'effort';
                if (protocol === 'openai-chat' && paramSet.has('enable_thinking')) meta.reasoningParam = 'enable-thinking';
                if (protocol === 'openai-chat' && paramSet.has('thinking.type')) meta.reasoningParam = 'thinking-type';
                if (officialOpenRouter && protocol === 'openai-chat' && paramSet.has('reasoning') && !paramSet.has('reasoning_effort') && !meta.reasoningParam) meta.reasoningParam = 'openrouter-reasoning';
                if (protocol === 'gemini' && paramSet.has('thinkinglevel')) meta.reasoningParam = 'gemini-level';
                if (protocol === 'gemini' && paramSet.has('thinkingbudget')) meta.reasoningParam = 'gemini-budget';
            }
        } else if (officialOpenRouter && paramSet.size >= 3 && [...OPENROUTER_STANDARD_PARAMS].some(p => paramSet.has(p)) && meta.reasoning !== true) {
            meta.reasoning = false;
            meta.reasoningSource = 'upstream';
        }
    }

    if (rawModel.thinking === true || rawModel.thinking?.supported === true) {
        meta.reasoning = true;
        meta.reasoningSource = 'upstream';
    } else if ((rawModel.thinking === false || rawModel.thinking?.supported === false) && meta.reasoning !== true) {
        meta.reasoning = false;
        meta.reasoningSource = 'upstream';
    }

    if (capArr && (capArr.includes('thinking') || capArr.includes('reasoning'))) {
        meta.reasoning = true;
        meta.reasoningSource = 'upstream';
    }

    if ([capObj.reasoning, rawModel.reasoning, rawModel.thinking, rawModel.thinking?.supported].includes(false)) {
        meta.reasoning = false;
        meta.reasoningSource = 'upstream';
    }
    const declaredStyle = capObj.reasoningParam || rawModel.reasoning_param || rawModel.reasoningParam;
    if (typeof declaredStyle === 'string' && declaredStyle.trim()) meta.reasoningParam = declaredStyle.trim();
    if (typeof capObj.reasoningSource === 'string' && capObj.reasoningSource.trim() && !meta.reasoningSource) {
        meta.reasoningSource = capObj.reasoningSource.trim();
    }
    if (capObj.defaultReasoningDepth != null) {
        const def = toRouteDepthToken(capObj.defaultReasoningDepth, '');
        if (def) meta.defaultReasoningDepth = def;
    }

    return meta;
}

export function parseCustomLevelsInput(input) {
    const items = Array.isArray(input)
        ? input
        : String(input == null ? '' : input).split(/[\s,;，；/]+/);
    const out = [];
    const seen = new Set();
    for (const raw of items) {
        const token = toRouteDepthToken(raw, '');
        if (!token || token === 'auto' || token === 'off' || seen.has(token)) continue;
        seen.add(token);
        out.push(token);
    }
    return out;
}

export function formatCustomLevelsInput(levels = []) {
    return (Array.isArray(levels) ? levels : [])
        .map(v => {
            const s = String(v || '').trim();
            if (s.startsWith('budget:')) return s.slice(7);
            if (s.startsWith('custom:')) return s.slice(7);
            return s;
        })
        .filter(Boolean)
        .join(', ');
}

export function normalizeReasoningOverride(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const styleRaw = String(raw.paramStyle || 'auto').trim().toLowerCase();
    const paramStyle = PARAM_STYLES.has(styleRaw) ? styleRaw : 'auto';
    const levels = parseCustomLevelsInput(raw.levels);
    const source = raw.wireMap && typeof raw.wireMap === 'object' ? raw.wireMap : {};
    const wireMap = Object.fromEntries(levels.filter(key => Object.hasOwn(source, key)
        && /^(?:[A-Za-z][A-Za-z0-9._-]{0,35}|[0-9]{1,6})$/.test(String(source[key]))).map(key => [key, String(source[key])]));
    if (paramStyle === 'auto' && !levels.length) return null;
    return { paramStyle, levels, ...(Object.keys(wireMap).length ? { wireMap } : {}) };
}

export function formatConnectionReasoningInput(raw) {
    const override = normalizeReasoningOverride(raw);
    return override ? override.levels.map(level => {
        const name = fromRouteDepthToken(level);
        return Object.hasOwn(override.wireMap || {}, level) ? name + '=' + override.wireMap[level] : name;
    }).join(', ') : '';
}

export function parseConnectionReasoningInput(value, style = 'auto') {
    const tokens = String(value || '').trim().split(/[\s,;，；]+/).filter(Boolean);
    if (tokens.length > 20) return { error: '最多录入 20 个档位。' };
    if (tokens.length && style === 'none') return { error: '禁用思考设置时，请留空档位。' };
    const levels = [];
    const pairs = [];
    for (const item of tokens) {
        const [name, wire, extra] = item.split('=');
        const key = toRouteDepthToken(name, '');
        if (!key || key === 'auto' || (key === 'off' && !['thinking-type', 'enable-thinking'].includes(style))
            || levels.includes(key) || extra !== undefined
            || (wire !== undefined && !/^(?:[A-Za-z][A-Za-z0-9._-]{0,35}|[0-9]{1,6})$/.test(wire))) {
            return { error: '档位无效或重复；请输入档位或「档位=请求值」。' };
        }
        if (wire !== undefined && style === 'auto') return { error: '自定义请求值需要明确选择连接协议参数。' };
        levels.push(key);
        if (wire !== undefined) pairs.push([key, wire]);
    }
    return { override: normalizeReasoningOverride({ paramStyle: style, levels, wireMap: Object.fromEntries(pairs) }) };
}

function mappedWireValue(token, override, style) {
    const mapped = override?.wireMap?.[token];
    if (mapped == null) return null;
    if (['claude-budget', 'gemini-budget'].includes(style)) {
        if (style === 'gemini-budget' && mapped === '0') return '0';
        const budget = validBudget(mapped);
        return budget != null && (style !== 'claude-budget' || budget >= 1024) ? String(budget) : null;
    }
    if (style === 'gemini-level') return /^(?:minimal|low|medium|high|xhigh)$/i.test(mapped) ? mapped.toUpperCase() : null;
    if (['effort', 'openai-responses', 'openrouter-reasoning'].includes(style)) {
        return /^[A-Za-z][A-Za-z0-9._-]{0,35}$/.test(mapped) ? mapped : null;
    }
    return null;
}

export function overrideStorageKey(profileId = '', modelId = '') {
    const pid = String(profileId || '*').trim() || '*';
    const mid = String(modelId || '').trim();
    return mid ? `${pid}::${mid}` : '';
}

function defaultStorage(storage) {
    if (storage && typeof storage.getItem === 'function') return storage;
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

/** Read-only per-model override. */
export function readModelReasoningOverride(storage, profileId = '', modelId = '') {
    const store = defaultStorage(storage);
    const mid = String(modelId || '').trim();
    if (!store || !mid) return null;
    try {
        const rawMap = JSON.parse(store.getItem(REASONING_OVERRIDES_STORAGE_KEY) || '{}');
        if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return null;
        const exactKey = overrideStorageKey(profileId, mid);
        return normalizeReasoningOverride(rawMap[exactKey]);
    } catch {
        return null;
    }
}

/**
 * Clears without relying on removeItem.
 * @param {Storage|{getItem:(key:string)=>string|null,setItem:(key:string,value:string)=>void}|null} storage
 * @param {string} profileId
 * @param {string} modelId
 * @param {{paramStyle?:string,levels?:string|string[]}|null} overrideInput
 */
export function writeModelReasoningOverride(storage, profileId = '', modelId = '', overrideInput = null) {
    const store = defaultStorage(storage);
    const key = overrideStorageKey(profileId, modelId);
    if (!store || typeof store.setItem !== 'function' || !key) return null;
    let map = {};
    try {
        const parsed = JSON.parse(store.getItem(REASONING_OVERRIDES_STORAGE_KEY) || '{}');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) map = { ...parsed };
    } catch {}
    const normalized = normalizeReasoningOverride(overrideInput);
    if (normalized) map[key] = normalized;
    else delete map[key];
    try {
        store.setItem(REASONING_OVERRIDES_STORAGE_KEY, JSON.stringify(map));
    } catch {}
    return normalized;
}

export function clearProfileReasoningOverrides(storage, profileId = '') {
    const store = defaultStorage(storage);
    const id = String(profileId || '').trim();
    if (!store?.setItem || !id) return 0;
    try {
        const values = JSON.parse(store.getItem(REASONING_OVERRIDES_STORAGE_KEY) || '{}');
        if (!values || typeof values !== 'object' || Array.isArray(values)) return 0;
        const keys = Object.keys(values).filter(key => key.startsWith(id + '::'));
        if (!keys.length) return 0;
        for (const key of keys) delete values[key];
        store.setItem(REASONING_OVERRIDES_STORAGE_KEY, JSON.stringify(values));
        return keys.length;
    } catch { return 0; }
}

function normalizeProtocol(value) {
    return PROTOCOL_ALIASES[String(value || '').trim().toLowerCase()] || '';
}

function inferStyleHint(token, paramStyle) {
    if (token === 'auto') return '不发送思考设置，使用当前连接的供应商默认值。';
    if (token === 'off') {
        if (paramStyle === 'enable-thinking') return 'enable_thinking: false';
        if (paramStyle === 'thinking-type') return 'thinking.type: disabled';
        if (paramStyle === 'openrouter-reasoning') return 'reasoning.enabled: false';
        if (paramStyle === 'acp') return 'ACP 远端明确声明关闭档位';
        return '思考关闭（当前连接明确支持）';
    }
    if (token === 'none') return paramStyle === 'gemini-budget' ? 'thinkingBudget: 0' : 'effort: none';
    if (token.startsWith('budget:')) return `budget: ${token.slice(7)} tokens`;
    if (paramStyle === 'enable-thinking') return 'enable_thinking: true';
    if (paramStyle === 'thinking-type') return 'thinking.type: enabled';
    if (paramStyle === 'claude-budget') return `budget_tokens: ${DEFAULT_THINKING_BUDGETS[token] || 4096}`;
    if (paramStyle === 'gemini-budget') return `thinkingBudget: ${token === 'max' || token === 'xhigh' ? 24576 : (DEFAULT_THINKING_BUDGETS[token] || 4096)}`;
    if (paramStyle === 'gemini-level') return `thinkingLevel: ${fromRouteDepthToken(token).toUpperCase()}`;
    if (paramStyle === 'openrouter-reasoning') return `reasoning.effort: ${fromRouteDepthToken(token)}`;
    if (paramStyle === 'openai-responses') return `reasoning.effort: ${fromRouteDepthToken(token)}`;
    if (paramStyle === 'acp') return `ACP thought_level: ${fromRouteDepthToken(token)}`;
    return `reasoning_effort: ${fromRouteDepthToken(token)}`;
}

function buildProfileOptions(tokens = [], paramStyle = 'effort', upstreamEntries = [], includeOff = true) {
    const upstreamMap = new Map(
        (Array.isArray(upstreamEntries) ? upstreamEntries : []).map(item => [item.value, item])
    );
    const seen = new Set();
    const list = [];
    const pushToken = rawToken => {
        const token = normalizeReasoningToken(rawToken, '');
        if (!token || seen.has(token)) return;
        seen.add(token);
        const base = describeReasoningDepth(token);
        const up = upstreamMap.get(token);
        const hint = up?.description || inferStyleHint(token, paramStyle);
        list.push({
            ...base,
            ...(up?.label ? { label: up.label, shortLabel: up.label.slice(0, 8) } : {}),
            ...(up?.description ? { description: up.description } : {}),
            hint
        });
    };
    pushToken('auto');
    if (includeOff) pushToken('off');
    tokens.forEach(pushToken);
    return list;
}

const REASONING_PROTOCOL_STYLES = {
    'openai-chat': ['effort', 'openrouter-reasoning', 'enable-thinking', 'thinking-type'],
    'openai-responses': ['openai-responses'],
    claude: ['claude-budget'],
    gemini: ['gemini-level', 'gemini-budget'],
    acp: ['acp']
};

function styleForProtocol(raw, protocol) {
    const value = String(raw || '').trim().toLowerCase();
    const style = ({
        reasoning_effort: 'effort', 'reasoning.effort': 'openai-responses',
        enable_thinking: 'enable-thinking', 'thinking.type': 'thinking-type',
        thinkingbudget: 'gemini-budget', thinkinglevel: 'gemini-level', budget_tokens: 'claude-budget'
    })[value] || value;
    const normalized = style === 'effort' && protocol === 'openai-responses' ? 'openai-responses' : style;
    return REASONING_PROTOCOL_STYLES[protocol]?.includes(normalized) ? normalized : '';
}

function nativeHost(baseUrl, allowedPath = /^\/v1\/?$/) {
    try {
        const url = new URL(baseUrl);
        if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash) return '';
        if (!allowedPath.test(url.pathname)) return '';
        return url.hostname;
    } catch { return ''; }
}

function documentedContract(protocol, rawId, baseUrl) {
    const host = nativeHost(baseUrl);
    const id = rawId.toLowerCase().replace(/^models\//, '');
    // Exact official host + registered model contract. Aliases on gateways do not inherit it.
    // developers.openai.com/api/docs/models/gpt-6.3-astra
    // ai.google.dev/api/generate-content (ThinkingConfig)
    if (host === 'api.openai.com' && ['openai-chat', 'openai-responses'].includes(protocol)) {
        const style = protocol === 'openai-chat' ? 'effort' : 'openai-responses';
        if (['gpt-6-astra', 'gpt-6.3-astra'].includes(id)) return { style, tokens: ['low', 'medium', 'high', 'xhigh', 'max'] };
        if (['gpt-5.4', 'gpt-5.4-2026-03-05'].includes(id)) return { style, tokens: ['none', 'low', 'medium', 'high', 'xhigh'] };
    }
    if (nativeHost(baseUrl, /^\/(?:v1\/?)?$/) === 'api.deepseek.com'
        && ['deepseek-flash', 'deepseek-v4-pro'].includes(id) && ['openai-chat', 'openai-responses'].includes(protocol)) {
        // api-docs.deepseek.com/guides/thinking_mode: medium/xhigh map to high, so only expose exact tiers.
        return { style: protocol === 'openai-chat' ? 'effort' : 'openai-responses', tokens: ['none', 'low', 'high', 'max'] };
    }
    if (protocol === 'openai-chat' && ['api.moonshot.ai', 'api.moonshot.cn'].includes(host)) {
        // platform.kimi.ai/docs/guide/use-thinking-models; MoonshotAI/Kimi-K2.5 official API example.
        if (['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3'].includes(id)) {
            return { style: 'effort', tokens: ['low', 'high', 'max'] };
        }
        if (id === 'kimi-k2.5') return { style: 'thinking-type', tokens: ['off'] };
    }
    if (protocol === 'openai-chat'
        && ['api.z.ai', 'open.bigmodel.cn'].includes(nativeHost(baseUrl, /^\/api\/paas\/v4\/?$/))
        && ['glm-4.6', 'glm-4.7', 'glm-5', 'glm-5.1', 'glm-5.2'].includes(id)) {
        // docs.z.ai/guides/capabilities/thinking-mode; no OFF guess for GLM 5.3/5.4.
        return { style: 'thinking-type', tokens: ['off'] };
    }
    if (nativeHost(baseUrl, /^\/v1beta\/?$/) === 'generativelanguage.googleapis.com' && protocol === 'gemini') {
        const levelContract = {
            'gemini-3-flash-preview': ['minimal', 'low', 'medium', 'high'],
            'gemini-3-pro-preview': ['low', 'high'],
            'gemini-3.1-pro-preview': ['low', 'medium', 'high'],
            'gemini-3.1-flash-lite': ['minimal', 'low', 'medium', 'high']
        };
        if (Object.hasOwn(levelContract, id)) return { style: 'gemini-level', tokens: levelContract[id] };
        if (id === 'gemini-2.5-pro') return { style: 'gemini-budget', tokens: ['low', 'medium', 'high'] };
        if (id === 'gemini-2.5-flash' || id === 'gemini-2.5-flash-lite') return { style: 'gemini-budget', tokens: ['none', 'low', 'medium', 'high'] };
    }
    return null;
}

function canRepresent(token, style, declared = false) {
    if (token === 'auto') return false;
    if (style === 'acp') return true;  // Remote config values are exact.
    if (style === 'enable-thinking' || style === 'thinking-type') return ['on', 'off'].includes(token);
    if (style === 'gemini-level') return ['minimal', 'low', 'medium', 'high', 'xhigh'].includes(token);
    if (style === 'claude-budget' || style === 'gemini-budget') {
        if (style === 'gemini-budget' && token === 'none') return true;
        if (token.startsWith('budget:')) return Number(token.slice(7)) >= (style === 'claude-budget' ? 1024 : 128);
        return Object.hasOwn(DEFAULT_THINKING_BUDGETS, token) && !['on', 'adaptive'].includes(token);
    }
    if (style === 'openrouter-reasoning') {
        if (['off', 'none', 'on'].includes(token) || token.startsWith('budget:')) return declared;
        // OpenRouter's max is not xhigh; don't substitute one for the other.
        if (token === 'max') return false;
    }
    return ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(token)
        || (declared && token.startsWith('custom:'));
}

const makeProfile = (supported, source, sourceLabel, paramStyle, tokens = [], upstream = []) => ({
    supported,
    source,
    sourceLabel,
    paramStyle,
    options: buildProfileOptions(tokens, paramStyle, upstream, false)
});

// A catalog proves the model's tiers, not that a particular gateway applies them.
// These are standard request shapes only; nonstandard mappings remain explicit.
function catalogEffortProfile(reference, protocol, declaredStyle) {
    const control = reference?.reasoning;
    if (reference?.supportsReasoning !== true || control?.kind !== 'effort') return null;
    const style = protocol === 'openai-responses' ? 'openai-responses'
        : protocol === 'openai-chat' ? (declaredStyle === 'openrouter-reasoning' ? declaredStyle : 'effort')
        : protocol === 'gemini' && reference.source?.host === 'google' ? 'gemini-level' : '';
    if (!style || (declaredStyle && declaredStyle !== style)) return null;
    const tokens = [...new Set((Array.isArray(control.levels) ? control.levels : [])
        .map(level => normalizeReasoningToken(level, '')).filter(level => level && canRepresent(level, style)))];
    return tokens.length ? makeProfile(true, 'catalog', '模型目录提供的思考档位；当前网关是否生效尚未验证。', style, tokens) : null;
}

/** Resolve one endpoint + procedure + model. Labels alone aren't protocol evidence. */
export function resolveModelReasoningProfile(context = {}) {
    const protocol = normalizeProtocol(context.protocol || context.provider);
    const id = String(context.modelId || context.model || '').trim();
    const caps = context.capabilities && typeof context.capabilities === 'object' ? context.capabilities : {};
    const override = normalizeReasoningOverride(context.customOverride);
    if (caps.reasoning === false || override?.paramStyle === 'none') {
        return makeProfile(false, caps.reasoningSource === 'upstream' ? 'upstream' : 'capability', '当前连接明确不支持思考设置', 'none');
    }

    const official = documentedContract(protocol, id, context.baseUrl);
    const declared = protocol === 'acp' ? 'acp' : styleForProtocol(caps.reasoningParam, protocol);
    const metadataLevels = normalizeUpstreamLevelsList(
        protocol === 'acp' && Array.isArray(context.acpThoughtLevels) && context.acpThoughtLevels.length
            ? context.acpThoughtLevels
            : caps.reasoningLevels?.length ? caps.reasoningLevels : caps.reasoningModes
    );
    const referenceProfile = !metadataLevels.length && (!caps.reasoningParam || declared)
        ? catalogEffortProfile(context.reasoningReference, protocol, declared) : null;
    const style = override?.paramStyle && override.paramStyle !== 'auto'
        ? styleForProtocol(override.paramStyle, protocol)
        : (declared || official?.style || referenceProfile?.paramStyle);
    if (!style) {
        return makeProfile(null, 'unknown', '没有可用的网关或模型目录档位；如有网关文档，可在供应商模型详情手动映射。', 'none');
    }

    // An explicit per-connection advanced override is not an autodetection result.
    if (override && override.levels.length) {
        const tokens = override.levels.filter(token => Object.hasOwn(override.wireMap || {}, token)
            ? mappedWireValue(token, override, style) !== null : canRepresent(token, style, true));
        if (['enable-thinking', 'thinking-type'].includes(style) && tokens.includes('on')) tokens.unshift('off');
        return makeProfile(tokens.length ? true : null, 'custom', '当前连接的手动覆盖（未验证）', style, tokens, tokens.filter(token => Object.hasOwn(override.wireMap || {}, token))
            .map(token => ({ value: token, description: '实际发送：' + mappedWireValue(token, override, style) })));
    }

    if (metadataLevels.length) {
        const allowed = metadataLevels.filter(entry => canRepresent(entry.value, style, true));
        // Preserve a declared negative, and never invent an OFF or another tier.
        return makeProfile(allowed.length ? true : null, 'upstream',
            allowed.length ? '当前连接已声明的思考档位' : '已识别协议，但未确认可发送的思考档位',
            style, allowed.map(entry => entry.value), allowed);
    }
    if (official?.style === style) {
        return makeProfile(true, 'documented', '官方端点文档声明的思考档位', style, official.tokens);
    }
    if (declared === style && ['enable-thinking', 'thinking-type'].includes(style)) {
        return makeProfile(true, 'upstream', '当前连接已声明可开关思考', style, ['off', 'on']);
    }
    if (referenceProfile?.paramStyle === style) return referenceProfile;
    return makeProfile(null, 'unknown', '当前连接尚未声明可用思考档位；使用供应商默认值。', style);
}

function resolveBudgetTokens(depth, style) {
    if (depth.startsWith('budget:')) return Number(depth.slice(7));
    if ((depth === 'max' || depth === 'xhigh') && style === 'gemini-budget') return 24576;
    return DEFAULT_THINKING_BUDGETS[depth];
}

function defaultRoutingError(code, message, details = {}) {
    const error = new Error(message);
    error.code = code;
    Object.assign(error, details);
    return error;
}

/** Build the actual wire settings. "Default" omits settings, not "disable reasoning". */
export function buildAdaptiveReasoningOptions(options = {}, { routingError = defaultRoutingError } = {}) {
    const protocol = normalizeProtocol(options.protocol || options.provider);
    const modelId = String(options.modelId || options.model || '').trim();
    const requestedDepth = normalizeReasoningToken(options.reasoningDepth, '');
    const visibleOutputTokens = Number.isFinite(Number(options.maxOutputTokens))
        ? Math.max(0, Math.floor(Number(options.maxOutputTokens)))
        : 0;
    const profile = resolveModelReasoningProfile({ ...options, protocol, modelId });
    const base = {
        requestedDepth: requestedDepth || 'auto',
        effectiveDepth: 'auto',
        sentDepth: null,
        supported: profile.supported,
        params: {},
        // OpenAI reasoning models (including defaults) may reject explicit temperature.
        omitTemperature: (profile.source !== 'catalog' && ['effort', 'openai-responses'].includes(profile.paramStyle) && profile.supported === true)
            || (profile.source === 'documented' && ['api.moonshot.ai', 'api.moonshot.cn'].includes(nativeHost(options.baseUrl))),
        maxOutputTokens: visibleOutputTokens,
        visibleOutputTokens,
        thinkingBudget: 0
    };
    if (requestedDepth === 'auto' || (!requestedDepth && !String(options.reasoningDepth || '').trim())) return base;
    const unsupported = () => routingError(
        'AI_REASONING_UNSUPPORTED',
        '当前连接未确认支持所选思考档位，请改用「供应商默认」或选择已声明的档位。',
        { protocol, modelId, requestedDepth: requestedDepth || null }
    );
    if (!profile.supported || !profile.options.some(option => option.value === requestedDepth)) throw unsupported();

    const result = { ...base, effectiveDepth: requestedDepth, sentDepth: requestedDepth, omitTemperature: true };
    const mapped = profile.source === 'custom'
        ? mappedWireValue(requestedDepth, normalizeReasoningOverride(options.customOverride), profile.paramStyle) : null;
    const raw = mapped ?? fromRouteDepthToken(requestedDepth);
    const budget = mapped != null && ['claude-budget', 'gemini-budget'].includes(profile.paramStyle)
        ? Number(mapped) : resolveBudgetTokens(requestedDepth, profile.paramStyle);
    switch (profile.paramStyle) {
        case 'openai-responses':
            result.params = { reasoning: { effort: raw } };
            break;
        case 'effort':
            result.params = { reasoning_effort: raw };
            break;
        case 'enable-thinking':
        case 'thinking-type': {
            const enabled = requestedDepth === 'on';
            result.params = profile.paramStyle === 'thinking-type'
                ? { thinking: { type: enabled ? 'enabled' : 'disabled' } }
                : { enable_thinking: enabled };
            result.omitTemperature = enabled || base.omitTemperature;
            break;
        }
        case 'openrouter-reasoning':
            result.params = { reasoning: requestedDepth.startsWith('budget:') ? { max_tokens: budget }
                : requestedDepth === 'off' || requestedDepth === 'none' || requestedDepth === 'on'
                    ? { enabled: requestedDepth === 'on' }
                    : { effort: raw } };
            break;
        case 'claude-budget':
            if (!budget) throw unsupported();
            result.params = { thinking: { type: 'enabled', budget_tokens: budget } };
            result.thinkingBudget = budget;
            result.maxOutputTokens = Math.max(1, visibleOutputTokens) + budget;
            break;
        case 'gemini-level':
            result.params = { thinkingConfig: { thinkingLevel: raw.toUpperCase() } };
            break;
        case 'gemini-budget':
            if (!budget && requestedDepth !== 'none' && mapped !== '0') throw unsupported();
            result.params = { thinkingConfig: { thinkingBudget: budget || 0 } };
            result.thinkingBudget = budget || 0;
            result.omitTemperature = requestedDepth !== 'none';
            break;
        default:
            // ACP settings require an acknowledged session-level RPC, not an HTTP body guess.
            throw unsupported();
    }
    return result;
}

const api = {
    STANDARD_REASONING_TOKENS,
    STANDARD_DEPTH_META,
    REASONING_OVERRIDES_STORAGE_KEY,
    normalizeReasoningToken,
    toRouteDepthToken,
    fromRouteDepthToken,
    describeReasoningDepth,
    extractUpstreamReasoningMeta,
    parseCustomLevelsInput,
    formatCustomLevelsInput,
    formatConnectionReasoningInput,
    normalizeReasoningOverride,
    overrideStorageKey,
    parseConnectionReasoningInput,
    readModelReasoningOverride,
    writeModelReasoningOverride,
    clearProfileReasoningOverrides,
    resolveModelReasoningProfile,
    buildAdaptiveReasoningOptions
};

if (typeof globalThis !== 'undefined') {
    globalThis.aiReasoningPure = api;
}
if (typeof window !== 'undefined') {
    window.aiReasoningPure = api;
}
