// @ts-nocheck
export const STANDARD_REASONING_TOKENS = Object.freeze([
    'auto', 'off', 'none', 'on', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'adaptive'
]);

export const REASONING_OVERRIDES_STORAGE_KEY = 'rehab.ai.reasoningOverrides.v1';

export const STANDARD_DEPTH_META = Object.freeze(Object.fromEntries([
    ['auto', '自动', '自动', '自动', 'auto_awesome', 'auto'],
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
    'auto', 'effort', 'openrouter-reasoning', 'enable-thinking',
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

function clampBudget(num) {
    const n = Math.floor(Number(num) || 0);
    if (!Number.isFinite(n) || n < 128) return 128;
    return Math.min(131072, n);
}

/** Normalize a route/storage reasoning token without losing budget or custom tokens. */
export function normalizeReasoningToken(value, fallback = 'auto') {
    const s = String(value == null ? '' : value).trim().toLowerCase();
    if (!s) return fallback;
    if (Object.prototype.hasOwnProperty.call(STANDARD_DEPTH_META, s)) return s;
    const budgetMatch = /^budget:(\d{3,6})$/.exec(s);
    if (budgetMatch) return `budget:${clampBudget(budgetMatch[1])}`;
    const customMatch = /^custom:([a-z0-9._-]{1,36})$/.exec(s);
    if (customMatch) return `custom:${customMatch[1]}`;
    return fallback;
}

/** Convert an upstream/user raw level token into a storable route depth token. */
export function toRouteDepthToken(rawValue, fallback = '') {
    const s = String(rawValue == null ? '' : rawValue).trim().toLowerCase();
    if (!s || s === 'unsupported') return fallback;
    const direct = normalizeReasoningToken(s, '');
    if (direct) return direct;
    if (/^\d{3,6}$/.test(s) && Number(s) >= 128) return `budget:${clampBudget(s)}`;
    if (/^[a-z0-9._-]{1,36}$/.test(s)) return `custom:${s}`;
    return fallback;
}

/** Strip internal `custom:` prefix when dispatching an exact upstream token. */
export function fromRouteDepthToken(token) {
    const norm = normalizeReasoningToken(token, '');
    if (!norm) return '';
    return norm.startsWith('custom:') ? norm.slice(7) : norm;
}

/** Describe a reasoning depth token for UI labels, chips, and menus. */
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

/** Layer 1: Extract sparse upstream reasoning metadata without adding undefined keys. */
export function extractUpstreamReasoningMeta(rawModel = {}, provider = '') {
    if (!rawModel || typeof rawModel !== 'object') return {};
    const capArr = Array.isArray(rawModel.capabilities) ? rawModel.capabilities.map(v => String(v || '').trim().toLowerCase()) : null;
    const capObj = rawModel.capabilities && typeof rawModel.capabilities === 'object' && !Array.isArray(rawModel.capabilities)
        ? rawModel.capabilities
        : {};
    const meta = {};

    const rawLevels = rawModel.thinking_levels
        || rawModel.thinkingLevels
        || rawModel.reasoning_efforts
        || rawModel.reasoningEfforts
        || rawModel.supported_reasoning_efforts
        || rawModel.thoughtLevels
        || rawModel.thinking?.levels
        || capObj.reasoningLevels
        || capObj.thinking_levels
        || capObj.reasoning_efforts
        || capObj.thoughtLevels;
    const levels = normalizeUpstreamLevelsList(rawLevels);
    if (levels.length) {
        meta.reasoning = true;
        meta.reasoningLevels = levels;
        meta.reasoningSource = 'upstream';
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
        const hasReasoning = paramSet.has('reasoning') || paramSet.has('reasoning_effort') || paramSet.has('thinking') || paramSet.has('include_reasoning');
        if (hasReasoning) {
            meta.reasoning = true;
            meta.reasoningSource = meta.reasoningSource || 'upstream';
            if (paramSet.has('reasoning') && !paramSet.has('reasoning_effort') && !capObj.reasoningParam) {
                meta.reasoningParam = 'openrouter-reasoning';
            }
        } else if (paramSet.size >= 3 && [...OPENROUTER_STANDARD_PARAMS].some(p => paramSet.has(p)) && meta.reasoning !== true) {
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

    if (typeof capObj.reasoningParam === 'string' && capObj.reasoningParam.trim()) {
        meta.reasoningParam = capObj.reasoningParam.trim();
    }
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
    if (paramStyle === 'auto' && !levels.length) return null;
    return { paramStyle, levels };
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

/** Layer 3: Read per-model reasoning override from localStorage safely (never writes on read). */
export function readModelReasoningOverride(storage, profileId = '', modelId = '') {
    const store = defaultStorage(storage);
    const mid = String(modelId || '').trim();
    if (!store || !mid) return null;
    try {
        const rawMap = JSON.parse(store.getItem(REASONING_OVERRIDES_STORAGE_KEY) || '{}');
        if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return null;
        const exactKey = overrideStorageKey(profileId, mid);
        const wildcardKey = overrideStorageKey('*', mid);
        return normalizeReasoningOverride(rawMap[exactKey] || rawMap[wildcardKey]);
    } catch {
        return null;
    }
}

/** Layer 3: Save or clear a per-model reasoning override without relying on removeItem. */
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

function normalizeProtocol(value) {
    return PROTOCOL_ALIASES[String(value || '').trim().toLowerCase()] || '';
}

function defaultLevelsForParamStyle(paramStyle) {
    if (paramStyle === 'enable-thinking' || paramStyle === 'thinking-type') return ['on'];
    if (paramStyle === 'gemini-level') return ['minimal', 'low', 'medium', 'high'];
    if (paramStyle === 'claude-budget' || paramStyle === 'gemini-budget') return ['low', 'medium', 'high', 'max'];
    if (paramStyle === 'openrouter-reasoning') return ['minimal', 'low', 'medium', 'high', 'xhigh'];
    if (paramStyle === 'none') return [];
    return ['low', 'medium', 'high'];
}

function inferStyleHint(token, paramStyle) {
    if (token === 'auto') return '跟随模型与任务默认策略';
    if (token === 'off') {
        if (paramStyle === 'enable-thinking') return 'enable_thinking: false';
        if (paramStyle === 'thinking-type') return 'thinking.type: disabled';
        return '不传推理参数，保持温度可用';
    }
    if (token === 'none') return paramStyle === 'gemini-budget' ? 'thinkingBudget: 0' : 'effort: none';
    if (token.startsWith('budget:')) return `budget: ${token.slice(7)} tokens`;
    if (paramStyle === 'enable-thinking') return 'enable_thinking: true';
    if (paramStyle === 'thinking-type') return 'thinking.type: enabled';
    if (paramStyle === 'claude-budget') return `budget_tokens: ${DEFAULT_THINKING_BUDGETS[token] || 4096}`;
    if (paramStyle === 'gemini-budget') return `thinkingBudget: ${token === 'max' || token === 'xhigh' ? 24576 : (DEFAULT_THINKING_BUDGETS[token] || 4096)}`;
    if (paramStyle === 'gemini-level') return `thinkingLevel: ${fromRouteDepthToken(token)}`;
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

function inferProtocolParamStyle(normProtocol, modelId, capabilities = {}) {
    const id = String(modelId || '').toLowerCase();
    if (capabilities?.reasoningParam === 'openrouter-reasoning' && normProtocol === 'openai-chat') return 'openrouter-reasoning';
    if (capabilities?.reasoningParam === 'thinkingLevel' && normProtocol === 'gemini') return 'gemini-level';
    if (normProtocol === 'claude') return 'claude-budget';
    if (normProtocol === 'gemini') return /gemini-3/i.test(id) ? 'gemini-level' : 'gemini-budget';
    if (normProtocol === 'openai-responses') return 'openai-responses';
    if (normProtocol === 'acp') return 'acp';
    if (/(^|[/_-])(qwen3(?!.*qwq)|deepseek-v3\.2|hunyuan-t1|ernie-x1)/i.test(id)) return 'enable-thinking';
    if (/(^|[/_-])glm-(4\.[567]|5)/i.test(id)) return 'thinking-type';
    return 'effort';
}

const makeProfile = (supported, source, sourceLabel, paramStyle, tokens = [], up = [], includeOff = true) => ({
    supported,
    source,
    sourceLabel,
    paramStyle,
    options: buildProfileOptions(tokens, paramStyle, up, includeOff)
});

/** Resolve all 3 layers (Override > Upstream > Protocol/Family) into one profile. */
export function resolveModelReasoningProfile(context = {}) {
    const normProtocol = normalizeProtocol(context.protocol || context.provider || 'openai');
    const id = String(context.modelId || context.model || '').trim();
    const lowerId = id.toLowerCase();
    const capabilities = context.capabilities && typeof context.capabilities === 'object' ? context.capabilities : {};
    const customOverride = normalizeReasoningOverride(context.customOverride);
    const inferredStyle = inferProtocolParamStyle(normProtocol || 'openai-chat', id, capabilities);

    // Layer 3: User per-model custom override takes highest priority
    if (customOverride) {
        const paramStyle = customOverride.paramStyle === 'auto' ? inferredStyle : customOverride.paramStyle;
        if (paramStyle === 'none') return makeProfile(false, 'custom', '自定义：不支持思考', 'none');
        const tokens = customOverride.levels.length ? customOverride.levels : defaultLevelsForParamStyle(paramStyle);
        return makeProfile(true, 'custom', '自定义覆盖', paramStyle, tokens);
    }

    // Layer 1: Live ACP thoughtLevels or discovered upstream levels
    const acpLevels = normProtocol === 'acp' ? normalizeUpstreamLevelsList(context.acpThoughtLevels) : [];
    const upstreamLevels = acpLevels.length
        ? acpLevels
        : normalizeUpstreamLevelsList(capabilities.reasoningLevels || capabilities.reasoningModes);
    if (upstreamLevels.length) {
        const hasOffLike = upstreamLevels.some(item => item.value === 'off' || item.value === 'none');
        return makeProfile(
            true,
            'upstream',
            acpLevels.length ? 'ACP 远端直取' : '上游接口直取',
            inferredStyle,
            upstreamLevels.map(item => item.value),
            upstreamLevels,
            !hasOffLike
        );
    }

    if (capabilities.reasoning === false) {
        const fromUpstream = capabilities.reasoningSource === 'upstream';
        return makeProfile(false, fromUpstream ? 'upstream' : 'capability', fromUpstream ? '上游声明不支持推理' : '模型声明不支持推理', 'none');
    }

    // Layer 2: Protocol & Model-family structural inference
    if (normProtocol === 'acp') {
        return makeProfile(true, 'protocol', 'ACP 协议（刷新可获取精确档位）', 'acp', ['low', 'medium', 'high']);
    }

    if (normProtocol === 'gemini') {
        if (/gemini-3/i.test(lowerId) || capabilities.reasoningParam === 'thinkingLevel') {
            return makeProfile(true, 'family', 'Gemini Thinking Level', 'gemini-level', ['minimal', 'low', 'medium', 'high']);
        }
        if (/gemini-2\.5|flash-thinking/i.test(lowerId) || capabilities.reasoning === true) {
            return makeProfile(true, 'family', 'Gemini Thinking Budget', 'gemini-budget', ['low', 'medium', 'high', 'max']);
        }
        return makeProfile(false, 'family', '该模型默认不支持思考', 'gemini-budget');
    }

    if (normProtocol === 'claude') {
        if (/claude-(3-7|3\.7|4|opus-4|sonnet-4|haiku-4\.5)/i.test(lowerId) || capabilities.reasoning === true) {
            return makeProfile(true, 'family', 'Claude Extended Thinking', 'claude-budget', ['low', 'medium', 'high', 'max']);
        }
        return makeProfile(false, 'family', '该模型默认不支持思考', 'claude-budget');
    }

    const s = inferredStyle;
    const isResp = s === 'openai-responses';
    if (/(^|[/_-])(qwen3(?!.*qwq)|deepseek-v3\.2|hunyuan-t1|ernie-x1)/i.test(lowerId)) {
        return makeProfile(true, 'family', isResp ? 'Responses Effort' : '开关型思考 (enable_thinking)', s, isResp ? ['low', 'medium', 'high'] : ['on']);
    }
    if (/(^|[/_-])glm-(4\.[567]|5)/i.test(lowerId)) {
        return makeProfile(true, 'family', isResp ? 'Responses Effort' : '开关型思考 (thinking.type)', s, isResp ? ['low', 'medium', 'high'] : ['on']);
    }
    if (/(^|[/_-])(deepseek-r1|deepseek-reasoner|qwq)([/_:-]|$)/i.test(lowerId)) {
        return makeProfile(true, 'family', '内置推理模型', s, ['low', 'medium', 'high']);
    }
    if (/grok-3-mini/i.test(lowerId)) {
        return makeProfile(true, 'family', 'Grok Effort (low / high)', s, ['low', 'high']);
    }
    if (/(^|[/_-])(gpt-5\.[1-9]\d*|o[134]-pro)([/_:-]|$)/i.test(lowerId)) {
        return makeProfile(true, 'family', 'OpenAI Extended Effort', s, ['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
    }
    if (/(^|[/_-])(gpt-5|doubao-seed)([/_:-]|$)/i.test(lowerId)) {
        return makeProfile(true, 'family', 'Effort (minimal–high)', s, ['minimal', 'low', 'medium', 'high']);
    }
    if (/(^|[/_-])o[134]([/_-]|$)/i.test(lowerId) || capabilities.reasoning === true) {
        const isOpenRouter = s === 'openrouter-reasoning' || /openrouter\.ai/i.test(String(context.baseUrl || ''));
        return makeProfile(
            true,
            capabilities.reasoningSource === 'upstream' ? 'upstream' : 'family',
            capabilities.reasoningSource === 'upstream' ? '上游声明支持推理' : 'Reasoning Effort',
            s,
            isOpenRouter ? ['minimal', 'low', 'medium', 'high', 'xhigh'] : ['low', 'medium', 'high']
        );
    }
    if (/(^|[/_-])(gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-3\.5|deepseek-chat|qwen2\.5|qwen-max|qwen-plus|qwen-turbo)([/_:-]|$)/i.test(lowerId)) {
        return makeProfile(false, 'family', '常规对话模型（可自定义覆盖）', s);
    }
    return makeProfile(false, 'fallback', '通用兼容协议（按需选用或自定义）', s, ['low', 'medium', 'high']);
}

function resolveBudgetTokens(depth, style) {
    if (depth.startsWith('budget:')) return clampBudget(depth.slice(7));
    if ((depth === 'max' || depth === 'xhigh') && style === 'gemini-budget') return 24576;
    return DEFAULT_THINKING_BUDGETS[depth] || 4096;
}

function coerceEffortValue(depth) {
    const raw = fromRouteDepthToken(depth);
    if (raw === 'on' || raw === 'adaptive') return 'medium';
    if (raw === 'max') return 'xhigh';
    if (raw.startsWith('budget:')) {
        const n = Number(raw.slice(7)) || 4096;
        return n >= 8192 ? 'high' : (n <= 1024 ? 'low' : 'medium');
    }
    return raw;
}

function defaultRoutingError(code, message, details = {}) {
    const error = new Error(message);
    error.code = code;
    Object.assign(error, details);
    return error;
}

/** Unified adaptive request-parameter builder preserving legacy buildReasoningOptions contracts. */
export function buildAdaptiveReasoningOptions(options = {}, { routingError = defaultRoutingError } = {}) {
    const protocol = normalizeProtocol(options.protocol || options.provider);
    const modelId = String(options.modelId || options.model || '').trim();
    const capabilities = options.capabilities && typeof options.capabilities === 'object' ? options.capabilities : {};
    const customOverride = normalizeReasoningOverride(options.customOverride);
    const requestedDepth = normalizeReasoningToken(options.reasoningDepth, 'auto');
    const visibleOutputTokens = Number.isFinite(Number(options.maxOutputTokens))
        ? Math.max(0, Math.floor(Number(options.maxOutputTokens)))
        : 0;
    const base = {
        requestedDepth,
        effectiveDepth: 'off',
        supported: true,
        params: {},
        omitTemperature: false,
        maxOutputTokens: visibleOutputTokens,
        visibleOutputTokens,
        thinkingBudget: 0
    };

    const profile = resolveModelReasoningProfile({
        provider: options.provider,
        protocol,
        baseUrl: options.baseUrl || '',
        modelId,
        capabilities,
        customOverride
    });

    if (requestedDepth === 'off') {
        if (protocol === 'openai-chat' && (profile.paramStyle === 'enable-thinking' || profile.paramStyle === 'thinking-type')) {
            return {
                ...base,
                params: profile.paramStyle === 'thinking-type'
                    ? { thinking: { type: 'disabled' } }
                    : { enable_thinking: false }
            };
        }
        return base;
    }

    const explicitlyUnsupported = capabilities.reasoning === false || customOverride?.paramStyle === 'none';
    const inferredSupport = profile.supported === true && profile.source !== 'fallback';
    if (requestedDepth === 'auto' && (explicitlyUnsupported || !protocol || (capabilities.reasoning !== true && !inferredSupport))) {
        return { ...base, supported: !explicitlyUnsupported };
    }

    if (!protocol) {
        throw routingError(
            'AI_REASONING_UNSUPPORTED',
            `Reasoning is not supported by ${protocol || 'unknown protocol'}${modelId ? ` / ${modelId}` : ''}`,
            { protocol, modelId }
        );
    }

    const candidateModes = profile.options.map(item => item.value).filter(v => v !== 'auto' && v !== 'off' && v !== 'none');
    let effectiveDepth = requestedDepth;
    if (requestedDepth === 'auto') {
        const styleDefault = (profile.paramStyle === 'enable-thinking' || profile.paramStyle === 'thinking-type') ? 'on' : 'medium';
        const preferred = normalizeReasoningToken(capabilities.defaultReasoningDepth, styleDefault);
        effectiveDepth = candidateModes.includes(preferred) ? preferred : (candidateModes[0] || preferred);
    }

    const result = { ...base, effectiveDepth, omitTemperature: true };
    const style = customOverride && customOverride.paramStyle !== 'auto'
        ? customOverride.paramStyle
        : profile.paramStyle;

    if (protocol === 'openai-responses') {
        result.params = { reasoning: { effort: coerceEffortValue(effectiveDepth) } };
        return result;
    }

    if (protocol === 'openai-chat') {
        if (style === 'enable-thinking') {
            const enabled = effectiveDepth !== 'off' && effectiveDepth !== 'none';
            result.params = { enable_thinking: enabled };
            if (!enabled) result.omitTemperature = false;
        } else if (style === 'thinking-type') {
            const enabled = effectiveDepth !== 'off' && effectiveDepth !== 'none';
            result.params = { thinking: { type: enabled ? 'enabled' : 'disabled' } };
            if (!enabled) result.omitTemperature = false;
        } else if (style === 'openrouter-reasoning') {
            if (effectiveDepth.startsWith('budget:')) {
                result.params = { reasoning: { max_tokens: resolveBudgetTokens(effectiveDepth, style) } };
            } else if (effectiveDepth === 'none') {
                result.params = { reasoning: { enabled: false } };
            } else if (effectiveDepth === 'on' || effectiveDepth === 'adaptive') {
                result.params = { reasoning: { enabled: true } };
            } else {
                const raw = fromRouteDepthToken(effectiveDepth);
                result.params = { reasoning: { effort: raw === 'max' ? 'xhigh' : raw } };
            }
        } else {
            result.params = { reasoning_effort: coerceEffortValue(effectiveDepth) };
        }
        return result;
    }

    if (protocol === 'claude') {
        if (effectiveDepth === 'none') return base;
        const thinkingBudget = resolveBudgetTokens(effectiveDepth, 'claude-budget');
        result.params = { thinking: { type: 'enabled', budget_tokens: thinkingBudget } };
        result.thinkingBudget = thinkingBudget;
        result.maxOutputTokens = visibleOutputTokens + thinkingBudget;
        return result;
    }

    if (protocol === 'gemini') {
        if (effectiveDepth === 'none') {
            result.params = { thinkingConfig: { thinkingBudget: 0 } };
            result.omitTemperature = false;
            return result;
        }
        if (style === 'gemini-level' && !effectiveDepth.startsWith('budget:')) {
            const raw = fromRouteDepthToken(effectiveDepth);
            const level = ['minimal', 'low', 'medium', 'high'].includes(raw)
                ? raw
                : (raw === 'xhigh' || raw === 'max' ? 'high' : 'medium');
            result.params = { thinkingConfig: { thinkingLevel: level } };
            return result;
        }
        const thinkingBudget = resolveBudgetTokens(effectiveDepth, 'gemini-budget');
        result.params = { thinkingConfig: { thinkingBudget } };
        result.thinkingBudget = thinkingBudget;
        return result;
    }

    throw routingError(
        'AI_REASONING_UNSUPPORTED',
        `Reasoning is not supported by ${protocol || 'unknown protocol'}${modelId ? ` / ${modelId}` : ''}`,
        { protocol, modelId }
    );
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
    normalizeReasoningOverride,
    overrideStorageKey,
    readModelReasoningOverride,
    writeModelReasoningOverride,
    resolveModelReasoningProfile,
    buildAdaptiveReasoningOptions
};

if (typeof globalThis !== 'undefined') {
    globalThis.aiReasoningPure = api;
}
if (typeof window !== 'undefined') {
    window.aiReasoningPure = api;
}
