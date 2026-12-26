// @ts-nocheck

function reasoningPure() {
    return (typeof window !== 'undefined' && window.aiReasoningPure)
        || (typeof globalThis !== 'undefined' && globalThis.aiReasoningPure)
        || null;
}

function normalizeProvider(provider = '') {
    return String(provider || '').trim() || 'openai';
}

function normalizeSource(source = '') {
    return source === 'manual' ? 'manual' : 'discovered';
}

function normalizeUrl(baseUrl = '') {
    const value = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!value) return '';
    try {
        const url = new URL(value);
        // The host is canonicalized by URL; path/query casing can identify a
        // different gateway or model namespace and must not be folded.
        return url.origin + url.pathname.replace(/\/+$/, '') + url.search;
    } catch { return value; }
}

export function endpointFingerprint(baseUrl = '') {
    const input = normalizeUrl(baseUrl);
    if (!input) return '';
    let hash = 2166136261;
    for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return `ep_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

const CAPABILITY_METADATA_VERSION = 1;
const TRANSPORT_CAPABILITIES = ['text', 'streaming', 'vision'];

function capabilityObject(model) {
    return model?.capabilities && typeof model.capabilities === 'object' && !Array.isArray(model.capabilities)
        ? model.capabilities : {};
}

function declaredBoolean(...values) {
    if (values.includes(false)) return false;
    if (values.includes(true)) return true;
}

export function catalogDirectionalModalities(model, direction) {
    const caps = capabilityObject(model);
    const camel = direction === 'input' ? 'inputModalities' : 'outputModalities';
    const snake = direction + '_modalities';
    const sources = [model?.[snake], model?.[camel], model?.architecture?.[snake],
        model?.architecture?.[camel], caps[snake], caps[camel]];
    for (const value of sources) {
        const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,+|]/) : [];
        const tokens = list.filter(item => typeof item === 'string').map(item => item.trim().toLowerCase()).filter(Boolean);
        if (tokens.length) return tokens;
    }
    return [];
}

function hasModality(list, kind) {
    if (kind === 'image') return list.some(token => token === 'image' || token === 'image_url'
        || token === 'input_image' || token.startsWith('image/'));
    return list.some(token => token === 'text' || token === 'input_text' || token === 'output_text'
        || token.startsWith('text/'));
}

export function catalogVisionFromMeta(model = {}, { trustPositive = true } = {}) {
    const caps = capabilityObject(model);
    const direct = declaredBoolean(model.vision, model.supports_image_input, caps.vision, caps.supports_image_input);
    const inputs = catalogDirectionalModalities(model, 'input');
    if (direct === false || (inputs.length && !hasModality(inputs, 'image'))) return false;
    if ((inputs.length && hasModality(inputs, 'image')) || (trustPositive && direct === true)) return true;
}

function catalogTextFromMeta(model, caps, trustPositive = true) {
    const explicit = declaredBoolean(model.text, caps.text);
    const inputs = catalogDirectionalModalities(model, 'input');
    const outputs = catalogDirectionalModalities(model, 'output');
    if (explicit === false || (inputs.length && !hasModality(inputs, 'text'))
        || (outputs.length && !hasModality(outputs, 'text'))) return false;
    // Unknown is still eligible for a normal prompt; it is not proof that
    // every model in a generic /models response accepts text.
    if ((trustPositive && explicit === true) || hasModality(inputs, 'text')) return true;
}

function legacyNormalizedModel(model) {
    return model?.capabilityMetadataVersion !== CAPABILITY_METADATA_VERSION
        && !!(model?.source && model?.profileId && model?.lastSeenAt);
}

export function modelMatchesEndpoint(model, profile) {
    return !!(model && profile
        && (!model.profileId || String(model.profileId) === String(profile.id || ''))
        && (!model.provider || normalizeProvider(model.provider) === normalizeProvider(profile.provider))
        && (!model.endpointFingerprint || model.endpointFingerprint === endpointFingerprint(profile.baseUrl || '')));
}

function cleanTransportEvidence(raw, identity) {
    if (!identity.endpointFingerprint || raw?.version !== 1 || raw.profileId !== identity.profileId
        || raw.modelId !== identity.modelId || raw.provider !== identity.provider
        || raw.endpointFingerprint !== identity.endpointFingerprint) return null;
    const observed = {};
    for (const name of TRANSPORT_CAPABILITIES) {
        const date = raw.observed?.[name];
        if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(date)
            && Number.isFinite(Date.parse(date))) observed[name] = date;
    }
    return Object.keys(observed).length ? { version: 1, ...identity, observed } : null;
}

function identityFor(model, profile) {
    return {
        profileId: String(profile?.id || ''),
        modelId: String(model?.id || ''),
        provider: normalizeProvider(profile?.provider),
        endpointFingerprint: endpointFingerprint(profile?.baseUrl || '')
    };
}

export function withObservedModelTransport(model, profile, evidence = {}, observedAt = new Date().toISOString()) {
    if (!modelMatchesEndpoint(model, profile) || !model.id || !profile.id) return model;
    const identity = identityFor(model, profile);
    if (!identity.endpointFingerprint) return model;
    const prior = cleanTransportEvidence(model.transportEvidence, identity);
    const observed = { ...prior?.observed };
    let changed = false;
    for (const name of TRANSPORT_CAPABILITIES) {
        if (evidence[name] === true && !observed[name]) {
            observed[name] = observedAt;
            changed = true;
        }
    }
    if (!changed) return model;
    const transportEvidence = cleanTransportEvidence({ version: 1, ...identity, observed }, identity);
    return transportEvidence ? { ...model, transportEvidence } : model;
}

export function capabilitiesForEndpoint(model, profile) {
    if (!modelMatchesEndpoint(model, profile)) return {};
    const current = { ...capabilityObject(model) };
    if (model.capabilityMetadataVersion !== CAPABILITY_METADATA_VERSION) {
        // v533 normalized both missing and explicit false to false. We cannot
        // recover a negative claim from those cached booleans.
        if (current.streaming === false) delete current.streaming;
        if (current.json === false) delete current.json;
        if (legacyNormalizedModel(model)) {
            const vision = catalogVisionFromMeta(model, { trustPositive: false });
            if (vision === undefined) delete current.vision; else current.vision = vision;
            const text = catalogTextFromMeta(model, current, false);
            if (text === undefined) delete current.text; else current.text = text;
            if (current.reasoning === true && current.reasoningSource !== 'upstream'
                && current.reasoningSource !== 'manual' && !current.reasoningParam && !current.reasoningLevels?.length) {
                delete current.reasoning;
            }
        }
    }
    const observed = cleanTransportEvidence(model.transportEvidence, identityFor(model, profile))?.observed;
    // Observed wire success cannot overrule negatives or a failed image probe.
    for (const name of ['text', 'streaming']) {
        if (observed?.[name] && current[name] === undefined) current[name] = true;
    }
    const checks = model.endpointFingerprint ? model.connectionChecks : null;
    const failedProbe = ['rejected', 'not-verified', 'blocked'].includes(checks?.image?.status);
    if (model.endpointFingerprint) {
        if (model.manualCapabilities?.vision === false) current.vision = false;
        else if (current.vision === undefined && (model.manualCapabilities?.vision === true
            || checks?.image?.status === 'verified'
            || checks?.imageVerifiedAt)) current.vision = true;
    }
    if (current.vision === undefined && observed?.vision && !failedProbe) current.vision = true;
    return current;
}

// Distinguish image transport from the stronger synthetic probe.
export function visionInputStatusForEndpoint(model, profile) {
    if (!modelMatchesEndpoint(model, profile)) return { status: 'unknown', label: '图片输入待确认' };
    const caps = capabilitiesForEndpoint(model, profile);
    if (caps.vision === false) return { status: 'unsupported', label: '不支持图片输入' };
    const checks = model.endpointFingerprint ? model.connectionChecks : null;
    const imageCheck = checks?.image;
    const seen = cleanTransportEvidence(model.transportEvidence, identityFor(model, profile))?.observed?.vision;
    if (imageCheck?.status === 'verified') return { status: 'verified', badge: '读图已验证', label: '专项读图已验证' };
    if (['rejected','not-verified','blocked'].includes(imageCheck?.status))
        return { status: 'probe-failed', badge: '专项读图未通过', label: seen ? '图片调用成功，专项读图未通过' : '专项读图未通过' };
    if (checks?.imageVerifiedAt) return { status: 'verified', badge: '读图已验证', label: '此前专项读图已验证' };
    if (seen) return { status: 'observed', badge: '图片调用成功', label: '图片调用成功，未做专项读图校验' };
    if (caps.vision === true) return { status: 'declared', badge: '视觉', label: '支持图片输入（未实测）' };
    return { status: 'unknown', label: '图片输入待确认' };
}

function inferVendor(model = {}, provider = '') {
    return String(model.vendor || model.owned_by || model.ownedBy || model.publisher || '').trim()
        || ({ claude: 'Anthropic', gemini: 'Google', openai: 'OpenAI', 'openai-responses': 'OpenAI' })[provider]
        || provider;
}

export function inferModelFamily(model = {}) {
    const id = String(model.id || model.name || '').toLowerCase();
    const owner = String(model.owned_by || model.ownedBy || model.vendor || model.publisher || '').trim();
    const rules = [
        [/claude/, 'Claude'], [/gemini/, 'Gemini'], [/(^|[/_-])gpt([/_-]|$)|(^|[/_-])o[134]([/_-]|$)/, 'OpenAI'],
        [/deepseek/, 'DeepSeek'], [/qwen|qwq/, 'Qwen'], [/glm/, 'GLM'], [/llama/, 'Llama'],
        [/mistral|mixtral/, 'Mistral'], [/command-r/, 'Command'], [/embedding|embed/, 'Embedding']
    ];
    return rules.find(([pattern]) => pattern.test(id))?.[1] || owner || '其他';
}

function inferIconKey(vendor = '', provider = '', modelId = '') {
    const value = `${vendor} ${modelId}`.toLowerCase();
    if (/anthropic|claude/.test(value)) return 'claude';
    if (/google|gemini/.test(value)) return 'gemini';
    if (/deepseek/.test(value)) return 'deepseek';
    if (/qwen|alibaba|dashscope/.test(value)) return 'qwen';
    if (/openai|gpt|o[134]-/.test(value)) return 'openai';
    return provider || 'generic';
}

function inferSizeTier(modelId = '') {
    const id = String(modelId || '').toLowerCase();
    if (/mini|nano|flash|haiku|small|lite|\b7b\b|\b8b\b/.test(id)) return 'small';
    if (/opus|pro|max|large|\b70b\b|\b72b\b|\b120b\b/.test(id)) return 'large';
    return 'unknown';
}

export function normalizeCatalogModel(model = {}, context = {}) {
    const provider = normalizeProvider(context.provider || model.provider);
    const id = String(model.id || model.name || '').replace(/^models\//, '').trim();
    const fetchedAt = String(context.fetchedAt || model.fetchedAt || new Date().toISOString());
    const vendor = inferVendor(model, provider);
    const profileId = String(context.profileId || model.profileId || '').trim();
    const fingerprint = String(context.endpointFingerprint || (context.baseUrl
        ? endpointFingerprint(context.baseUrl) : model.endpointFingerprint) || '');
    const transportEvidence = cleanTransportEvidence(model.transportEvidence, {
        profileId, modelId: id, provider, endpointFingerprint: fingerprint
    });
    const upstreamCapabilities = capabilityObject(model);
    const legacy = legacyNormalizedModel(model);
    const visionCapability = catalogVisionFromMeta(model, { trustPositive: !legacy });
    const declaredStreaming = declaredBoolean(upstreamCapabilities.streaming, model.streaming);
    const declaredJson = declaredBoolean(upstreamCapabilities.json, upstreamCapabilities.json_mode,
        upstreamCapabilities.response_format_json, model.json, model.json_mode);
    const webSearchCapability = declaredBoolean(upstreamCapabilities.webSearch, upstreamCapabilities.web_search, model.webSearch, model.web_search);
    const nativeWebSearchChat = declaredBoolean(upstreamCapabilities.nativeWebSearchChat, model.nativeWebSearchChat);
    const upstreamReasoning = reasoningPure()?.extractUpstreamReasoningMeta?.(model, provider, context.baseUrl || '') || {};
    const explicitReasoningFalse = upstreamCapabilities.reasoning === false || model.reasoning === false || upstreamReasoning.reasoning === false;
    const explicitReasoningTrue = upstreamCapabilities.reasoning === true || model.reasoning === true || upstreamReasoning.reasoning === true;
    const reasoningCapability = explicitReasoningFalse
        ? false
        : (explicitReasoningTrue && (!legacy || upstreamReasoning.reasoningSource || upstreamReasoning.reasoningParam
            || upstreamReasoning.reasoningLevels?.length) ? true : undefined);
    return {
        ...model,
        id,
        displayName: String(model.displayName || model.display_name || id),
        profileId,
        provider,
        endpointFingerprint: fingerprint,
        transportEvidence: transportEvidence || undefined,
        capabilityMetadataVersion: CAPABILITY_METADATA_VERSION,
        vision: visionCapability,
        vendor,
        family: String(model.family || inferModelFamily(model)),
        owned_by: String(model.owned_by || model.ownedBy || vendor),
        iconKey: String(model.iconKey || inferIconKey(vendor, provider, id)),
        capabilities: {
            text: catalogTextFromMeta(model, upstreamCapabilities, !legacy),
            vision: visionCapability,
            streaming: legacy && declaredStreaming === false ? undefined : declaredStreaming,
            json: legacy && declaredJson === false ? undefined : declaredJson,
            webSearch: webSearchCapability,
            nativeWebSearchChat,
            reasoning: reasoningCapability,
            ...(upstreamReasoning.reasoningLevels ? { reasoningLevels: upstreamReasoning.reasoningLevels } : {}),
            ...(upstreamReasoning.reasoningModes ? { reasoningModes: upstreamReasoning.reasoningModes } : {}),
            ...(upstreamReasoning.reasoningParam ? { reasoningParam: upstreamReasoning.reasoningParam } : {}),
            ...(upstreamReasoning.reasoningSource ? { reasoningSource: upstreamReasoning.reasoningSource } : {}),
            ...(upstreamReasoning.defaultReasoningDepth ? { defaultReasoningDepth: upstreamReasoning.defaultReasoningDepth } : {})
        },
        sizeTier: String(model.sizeTier || inferSizeTier(id)),
        source: normalizeSource(context.source || model.source),
        enabled: model.enabled !== false,
        fetchedAt,
        lastSeenAt: String(context.lastSeenAt || model.lastSeenAt || fetchedAt)
    };
}

function sortCatalog(models = []) {
    return models.sort((a, b) => {
        const profileOrder = String(a.profileId || '').localeCompare(String(b.profileId || ''));
        if (profileOrder !== 0) return profileOrder;
        return String(a.id || '').localeCompare(String(b.id || ''));
    });
}

export function replaceDiscoveredModelsForProfile(existing = [], incoming = [], context = {}) {
    const profileId = String(context.profileId || '').trim();
    const current = Array.isArray(existing) ? existing : [];
    const previousById = new Map(current
        .filter(model => String(model?.profileId || '') === profileId)
        .map(model => [String(model?.id || ''), model]));
    const kept = current.filter(model => {
        return String(model?.profileId || '') !== profileId || normalizeSource(model?.source) === 'manual';
    });
    const discovered = (Array.isArray(incoming) ? incoming : [])
        .filter(model => normalizeSource(previousById.get(String(model?.id || ''))?.source) !== 'manual')
        .map(model => {
            const previous = previousById.get(String(model?.id || ''));
            return normalizeCatalogModel({
                ...model, enabled: previous?.enabled ?? model?.enabled,
                displayName: previous?.displayName || model?.displayName,
                alias: previous?.alias || model?.alias,
                ...(previous && modelMatchesEndpoint(previous, { id: profileId, provider: context.provider, baseUrl: context.baseUrl })
                    ? { referenceChoice: previous.referenceChoice, referenceModel: model.referenceModel || previous.referenceModel,
                        manualCapabilities: previous.manualCapabilities, connectionChecks: previous.connectionChecks,
                        transportEvidence: previous.transportEvidence || model.transportEvidence }
                    : {})
            }, {
                ...context, profileId, source: 'discovered'
            });
        })
        .filter(model => model.id);
    return sortCatalog([...kept, ...discovered]);
}

export function clearModelCatalog(models = [], options = {}) {
    const profileId = String(options.profileId || '').trim();
    const includeManual = options.includeManual === true;
    return (Array.isArray(models) ? models : []).filter(model => {
        if (profileId && String(model?.profileId || '') !== profileId) return true;
        if (!includeManual && normalizeSource(model?.source) === 'manual') return true;
        return false;
    });
}

export function migrateLegacyModelCatalog(models = [], profiles = []) {
    const profileList = Array.isArray(profiles) ? profiles : [];
    return (Array.isArray(models) ? models : []).map(model => {
        if (model?.profileId) return normalizeCatalogModel(model, model);
        const provider = normalizeProvider(model?.provider);
        const matches = profileList.filter(profile => normalizeProvider(profile?.provider) === provider);
        if (matches.length !== 1) {
            return normalizeCatalogModel({ ...model, migrationStatus: 'needs-refresh' }, {
                provider,
                source: model?.source || 'discovered'
            });
        }
        const profile = matches[0];
        return normalizeCatalogModel({ ...model, migrationStatus: 'migrated' }, {
            profileId: profile.id,
            provider,
            baseUrl: profile.baseUrl || '',
            source: model?.source || 'discovered'
        });
    });
}

if (typeof window !== 'undefined') {
    window.aiModelCatalogPure = {
        capabilitiesForEndpoint,
        catalogDirectionalModalities,
        catalogVisionFromMeta,
        clearModelCatalog,
        endpointFingerprint,
        inferModelFamily,
        migrateLegacyModelCatalog,
        modelMatchesEndpoint,
        normalizeCatalogModel,
        replaceDiscoveredModelsForProfile,
        withObservedModelTransport, visionInputStatusForEndpoint
    };
}
