// @ts-nocheck

function toBase64Url(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(encoded) {
    const padded = String(encoded || '').replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

export function resolveAcpTransport(rawUrl, pageProtocol = '') {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) {
        throw new Error('请填写远程 ACP 地址（https:// 或 wss://）');
    }
    let url;
    try {
        url = new URL(trimmed);
    } catch {
        throw new Error('远程 ACP 地址格式无效，请输入完整的 https:// 或 wss:// 地址');
    }
    if (!['ws:', 'wss:', 'http:', 'https:'].includes(url.protocol)) {
        throw new Error('远程 ACP 仅支持 https://、wss://、http:// 或 ws:// 地址');
    }
    if (url.pathname.length > 1) {
        url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    }
    if (String(pageProtocol || '').toLowerCase() === 'https:' && (url.protocol === 'ws:' || url.protocol === 'http:')) {
        throw new Error('当前页面为 HTTPS，浏览器禁止明文连接，请使用 https:// 或 wss:// 安全地址');
    }
    const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
    const isSecure = url.protocol === 'https:' || url.protocol === 'wss:';
    const httpUrlObj = new URL(url.toString());
    httpUrlObj.protocol = isSecure ? 'https:' : 'http:';
    const wsUrlObj = new URL(url.toString());
    wsUrlObj.protocol = isSecure ? 'wss:' : 'ws:';
    const httpUrl = httpUrlObj.toString();
    const wsUrl = wsUrlObj.toString();
    return {
        primary: isHttp ? 'http' : 'ws',
        fallback: isHttp ? 'ws' : 'http',
        httpUrl,
        wsUrl,
        canonicalUrl: isHttp ? httpUrl : wsUrl
    };
}

export function normalizeAcpEndpointUrl(rawUrl, pageProtocol = '') {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) {
        throw new Error('请填写远程 ACP WebSocket 地址（wss:// 或 ws://）');
    }
    let url;
    try {
        url = new URL(trimmed);
    } catch {
        throw new Error('远程 ACP 地址格式无效，请输入完整的 wss:// 或 ws:// 地址');
    }
    if (url.protocol === 'http:') url.protocol = 'ws:';
    else if (url.protocol === 'https:') url.protocol = 'wss:';
    else if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
        throw new Error('远程 ACP 仅支持 ws://、wss://、http:// 或 https:// 地址');
    }
    if (url.pathname.length > 1) {
        url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    }
    if (String(pageProtocol || '').toLowerCase() === 'https:' && url.protocol === 'ws:') {
        throw new Error('当前页面为 HTTPS，浏览器禁止连接明文 ws://，请使用 wss:// 安全隧道地址');
    }
    return url.toString();
}

export function parseSseChunk(buffer = '') {
    const raw = String(buffer || '');
    const hasTrailingCr = raw.endsWith('\r');
    const body = (hasTrailingCr ? raw.slice(0, -1) : raw).replace(/\r\n/g, '\n');
    const holdTail = hasTrailingCr ? '\r' : '';
    const parts = body.split('\n\n');
    const incomplete = parts.pop() ?? '';
    const rest = `${incomplete}${holdTail}`;
    const events = [];
    for (const block of parts) {
        if (!block) continue;
        let event = 'message';
        let id = '';
        const dataLines = [];
        for (const line of block.split('\n')) {
            if (!line || line.startsWith(':')) continue;
            const colonIdx = line.indexOf(':');
            const field = colonIdx >= 0 ? line.slice(0, colonIdx) : line;
            let value = colonIdx >= 0 ? line.slice(colonIdx + 1) : '';
            if (value.startsWith(' ')) value = value.slice(1);
            if (field === 'event') event = value || 'message';
            else if (field === 'data') dataLines.push(value);
            else if (field === 'id') id = value;
        }
        if (dataLines.length) {
            events.push({ event, data: dataLines.join('\n'), id });
        }
    }
    return { events, rest };
}

export function encodeAcpTokenSubprotocol(token = '') {
    const clean = String(token || '').trim();
    if (!clean) return [];
    const bytes = new TextEncoder().encode(clean);
    return ['acp.jsonrpc.v1', `acp-token.${toBase64Url(bytes)}`];
}

export function decodeAcpTokenSubprotocol(header = '') {
    const parts = String(header || '')
        .split(',')
        .map(item => item.trim())
        .filter(Boolean);
    const tokenEntry = parts.find(item => item.startsWith('acp-token.'));
    if (!tokenEntry) return '';
    try {
        const bytes = fromBase64Url(tokenEntry.slice('acp-token.'.length));
        return new TextDecoder().decode(bytes);
    } catch {
        return '';
    }
}

export function createJsonRpcRequest(id, method, params = {}) {
    return { jsonrpc: '2.0', id, method: String(method || ''), params };
}

export function createJsonRpcNotification(method, params = {}) {
    return { jsonrpc: '2.0', method: String(method || ''), params };
}

export function createJsonRpcResponse(id, result = {}) {
    return { jsonrpc: '2.0', id, result };
}

export function createJsonRpcError(id, code = -32603, message = 'Internal error', data = undefined) {
    const error = { code: Number(code) || -32603, message: String(message || 'Internal error') };
    if (data !== undefined) error.data = data;
    return { jsonrpc: '2.0', id: id ?? null, error };
}

export function parseJsonRpcMessage(raw) {
    let msg = raw;
    if (typeof raw === 'string') {
        try {
            msg = JSON.parse(raw);
        } catch {
            return { kind: 'invalid', message: null };
        }
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') {
        return { kind: 'invalid', message: null };
    }
    const hasId = msg.id !== undefined && msg.id !== null;
    if (hasId && ('result' in msg || 'error' in msg)) {
        return { kind: 'response', message: msg };
    }
    if (hasId && typeof msg.method === 'string' && msg.method) {
        return { kind: 'request', message: msg };
    }
    if (!hasId && typeof msg.method === 'string' && msg.method) {
        return { kind: 'notification', message: msg };
    }
    return { kind: 'invalid', message: null };
}

function inferVendorFromId(modelId = '', agentName = '') {
    const s = `${modelId} ${agentName}`.toLowerCase();
    if (/claude|anthropic/.test(s)) return 'Anthropic';
    if (/gpt|openai|\bo[134]/.test(s)) return 'OpenAI';
    if (/deepseek/.test(s)) return 'DeepSeek';
    if (/qwen/.test(s)) return 'Qwen';
    return 'Google';
}

function flattenConfigOptions(options = []) {
    const items = [];
    for (const entry of Array.isArray(options) ? options : []) {
        if (!entry || typeof entry !== 'object') continue;
        if (Array.isArray(entry.options)) {
            for (const nested of entry.options) {
                if (nested && typeof nested === 'object') items.push(nested);
            }
        } else {
            items.push(entry);
        }
    }
    return items;
}

function extractThoughtMeta(configOptions = []) {
    const thoughtOpt = configOptions.find(opt =>
        opt && (opt.category === 'thought_level' || /^(thought_level|reasoning|thinking)/i.test(String(opt.id || '')))
    );
    const thoughtLevels = [];
    const seen = new Set();
    if (thoughtOpt) {
        for (const item of flattenConfigOptions(thoughtOpt.options)) {
            const value = String(item.value ?? item.id ?? '').trim();
            if (!value || seen.has(value)) continue;
            seen.add(value);
            thoughtLevels.push({
                value,
                label: String(item.name ?? item.label ?? item.title ?? value).trim() || value,
                description: String(item.description || '').trim(),
                mappedDepth: mapAcpThoughtToReasoningDepth(value)
            });
        }
    }
    return { thoughtOpt, thoughtLevels };
}

export function extractDiscoveredAcpModels(initResult = {}, sessionResult = {}) {
    const promptCaps = initResult?.agentCapabilities?.promptCapabilities
        || initResult?.capabilities?.promptCapabilities
        || {};
    const supportsVision = promptCaps.image !== false;
    const agentName = String(initResult?.agentInfo?.title || initResult?.agentInfo?.name || 'Antigravity ACP').trim();
    const collected = [];
    const seen = new Set();

    const configOptions = Array.isArray(sessionResult?.configOptions) ? sessionResult.configOptions : [];
    const { thoughtLevels } = extractThoughtMeta(configOptions);
    const levelCaps = thoughtLevels.length
        ? {
            reasoningLevels: thoughtLevels.map(({ value, label, description }) => ({ value, label, description })),
            reasoningSource: 'upstream'
        }
        : null;

    const addEntry = (id, name, description = '') => {
        const cleanId = String(id || '').trim();
        if (!cleanId || seen.has(cleanId)) return;
        seen.add(cleanId);
        collected.push({
            id: cleanId,
            displayName: String(name || cleanId).trim() || cleanId,
            description: String(description || '').trim(),
            vendor: inferVendorFromId(cleanId, agentName),
            capabilities: {
                text: true,
                vision: supportsVision,
                streaming: true,
                json: false,
                reasoning: true,
                ...(levelCaps || {})
            }
        });
    };

    for (const opt of configOptions) {
        if (!opt || typeof opt !== 'object') continue;
        if (opt.category === 'model' || opt.id === 'model' || opt.id === 'model_id') {
            for (const item of flattenConfigOptions(opt.options)) {
                addEntry(item.value ?? item.id ?? item.modelId, item.name ?? item.label ?? item.title ?? item.value ?? item.id, item.description);
            }
        }
    }

    const legacyModels = Array.isArray(sessionResult?.models?.availableModels) ? sessionResult.models.availableModels : [];
    for (const item of legacyModels) {
        if (!item || typeof item !== 'object') continue;
        addEntry(item.modelId ?? item.id ?? item.value, item.name ?? item.title ?? item.displayName ?? item.modelId ?? item.id, item.description);
    }

    if (!collected.length) {
        addEntry('acp-default', agentName || 'Antigravity ACP');
    }
    return collected;
}

export function mapAcpThoughtToReasoningDepth(rawLevel = '') {
    const val = String(rawLevel || '').trim().toLowerCase();
    if (!val) return '';
    if (['off', 'none', 'disabled', 'disable', '0', 'false'].includes(val)) return 'off';
    if (['low', 'minimal', 'min', 'light', 'fast'].includes(val)) return 'low';
    if (['medium', 'med', 'normal', 'balanced', 'standard', 'default'].includes(val)) return 'medium';
    if (['high', 'max', 'maximum', 'xhigh', 'extra_high', 'extra-high', 'deep', 'extended'].includes(val)) return 'high';
    if (val === 'auto') return 'auto';
    return '';
}

export function extractAcpRemoteState(initResult = {}, sessionResult = {}) {
    const models = extractDiscoveredAcpModels(initResult, sessionResult);
    const configOptions = Array.isArray(sessionResult?.configOptions) ? sessionResult.configOptions : [];
    const modelOpt = configOptions.find(opt =>
        opt && (opt.category === 'model' || opt.id === 'model' || opt.id === 'model_id')
    );
    const { thoughtOpt, thoughtLevels } = extractThoughtMeta(configOptions);

    const hasModelInfo = Boolean(modelOpt || Array.isArray(sessionResult?.models?.availableModels));
    const currentModelId = String(
        modelOpt?.currentValue
        ?? modelOpt?.value
        ?? sessionResult?.models?.currentModelId
        ?? (hasModelInfo && models.length === 1 ? models[0].id : '')
    ).trim();
    const matchedModel = models.find(m => m.id === currentModelId);
    const currentModelName = matchedModel?.displayName || currentModelId;

    const thoughtConfigId = String(thoughtOpt?.id || '').trim();
    const currentThoughtLevel = String(thoughtOpt?.currentValue ?? thoughtOpt?.value ?? '').trim();
    const matchedThought = thoughtLevels.find(item => item.value === currentThoughtLevel);
    const currentThoughtLabel = matchedThought?.label || currentThoughtLevel;
    const mappedReasoningDepth = mapAcpThoughtToReasoningDepth(currentThoughtLevel);
    const agentName = String(initResult?.agentInfo?.title || initResult?.agentInfo?.name || 'Antigravity ACP').trim();

    return {
        agentName,
        hasModelInfo,
        hasThoughtInfo: Boolean(thoughtOpt),
        currentModelId,
        currentModelName,
        currentThoughtLevel,
        currentThoughtLabel,
        mappedReasoningDepth,
        thoughtConfigId,
        thoughtLevels,
        models
    };
}

export function resolveAcpModelSwitchCalls(sessionResult = {}, targetModelId = '', reasoningDepth = 'auto') {
    const calls = [];
    const wantedModel = String(targetModelId || '').trim();
    const configOptions = Array.isArray(sessionResult?.configOptions) ? sessionResult.configOptions : [];

    if (wantedModel && wantedModel !== 'acp-default') {
        const modelOpt = configOptions.find(opt =>
            opt && (opt.category === 'model' || opt.id === 'model' || opt.id === 'model_id')
        );
        if (modelOpt) {
            const current = modelOpt.currentValue ?? modelOpt.value;
            if (current !== wantedModel) {
                calls.push({
                    method: 'session/set_config_option',
                    params: { configId: modelOpt.id, value: wantedModel }
                });
            }
        } else if (Array.isArray(sessionResult?.models?.availableModels)) {
            if (sessionResult.models.currentModelId !== wantedModel) {
                calls.push({
                    method: 'session/set_model',
                    params: { modelId: wantedModel }
                });
            }
        }
    }

    const rawDepth = String(reasoningDepth || 'auto').trim().toLowerCase().replace(/^custom:/, '');
    if (rawDepth && rawDepth !== 'auto') {
        const thoughtOpt = configOptions.find(opt =>
            opt && (opt.category === 'thought_level' || /^(thought_level|reasoning|thinking)/i.test(String(opt.id || '')))
        );
        if (thoughtOpt) {
            const items = flattenConfigOptions(thoughtOpt.options);
            const matched = items.find(item => String(item.value ?? item.id ?? '').trim().toLowerCase() === rawDepth)
                || items.find(item => mapAcpThoughtToReasoningDepth(item.value ?? item.id ?? '') === rawDepth);
            if (matched) {
                const nextValue = matched.value ?? matched.id;
                if ((thoughtOpt.currentValue ?? thoughtOpt.value) !== nextValue) {
                    calls.push({
                        method: 'session/set_config_option',
                        params: { configId: thoughtOpt.id, value: nextValue }
                    });
                }
            }
        }
    }

    return calls;
}

export function buildAcpPromptBlocks({ messages = [], promptText = '', systemText = '', image = null, agentCapabilities = {} } = {}) {
    const msgList = Array.isArray(messages) ? messages : [];
    const sysParts = [];
    if (String(systemText || '').trim()) sysParts.push(String(systemText).trim());
    msgList.forEach(m => {
        if (m && m.role === 'system' && String(m.content || '').trim()) {
            sysParts.push(String(m.content).trim());
        }
    });

    const turns = msgList.filter(m => m && m.role !== 'system');
    let mainText = String(promptText || '').trim();
    let historyTurns = turns;
    if (!mainText && turns.length && turns[turns.length - 1].role === 'user') {
        mainText = String(turns[turns.length - 1].content || '').trim();
        historyTurns = turns.slice(0, -1);
    }

    const contextSections = [];
    if (sysParts.length) {
        contextSections.push(`### 康复与训练分析偏好\n${sysParts.join('\n\n')}`);
    }
    if (historyTurns.length) {
        const formattedTurns = historyTurns
            .filter(turn => String(turn?.content || '').trim())
            .map(turn => `**[${turn.role === 'assistant' ? '助手' : '用户'}]**\n${String(turn.content).trim()}`);
        if (formattedTurns.length) {
            contextSections.push(`### 当前聊天窗口前序对话上下文\n${formattedTurns.join('\n\n')}`);
        }
    }

    const blocks = [];
    const canEmbedResource = agentCapabilities?.promptCapabilities?.embeddedContext === true
        || agentCapabilities?.embeddedContext === true;
    if (contextSections.length) {
        const contextDoc = contextSections.join('\n\n');
        if (canEmbedResource) {
            blocks.push({
                type: 'resource',
                resource: {
                    uri: 'rehab://coach/context.md',
                    mimeType: 'text/markdown',
                    text: contextDoc
                }
            });
            blocks.push({
                type: 'text',
                text: mainText || '请结合上下文给出建议。'
            });
        } else {
            blocks.push({
                type: 'text',
                text: [contextDoc, '---', mainText || '请结合以上上下文给出建议。'].filter(Boolean).join('\n\n')
            });
        }
    } else {
        blocks.push({
            type: 'text',
            text: mainText || '你好'
        });
    }

    if (image && image.base64) {
        blocks.push({
            type: 'image',
            data: String(image.base64),
            mimeType: String(image.mimeType || 'image/jpeg')
        });
    }
    return blocks;
}

export function extractAcpSessionUpdate(params = {}) {
    const update = params?.update && typeof params.update === 'object' ? params.update : (params || {});
    const kind = String(update.sessionUpdate || update.type || '').trim();
    const readText = content => {
        if (typeof content === 'string') return content;
        if (content && typeof content === 'object') return String(content.text ?? content.value ?? '');
        return '';
    };
    if (kind === 'agent_message_chunk') {
        return { kind: 'message', text: readText(update.content) };
    }
    if (kind === 'agent_thought_chunk') {
        return { kind: 'thought', text: readText(update.content) };
    }
    if (kind === 'tool_call' || kind === 'tool_call_update') {
        return {
            kind: 'tool',
            toolCallId: String(update.toolCallId || ''),
            title: String(update.title || ''),
            status: String(update.status || '')
        };
    }
    if (kind === 'config_option_update' || kind === 'config_options_update') {
        const configOptions = Array.isArray(update.configOptions)
            ? update.configOptions
            : (Array.isArray(params?.configOptions) ? params.configOptions : []);
        return { kind: 'config', configOptions };
    }
    return { kind: 'other', rawKind: kind };
}

if (typeof window !== 'undefined') {
    window.acpProtocolPure = {
        resolveAcpTransport,
        normalizeAcpEndpointUrl,
        parseSseChunk,
        encodeAcpTokenSubprotocol,
        decodeAcpTokenSubprotocol,
        createJsonRpcRequest,
        createJsonRpcNotification,
        createJsonRpcResponse,
        createJsonRpcError,
        parseJsonRpcMessage,
        mapAcpThoughtToReasoningDepth,
        extractAcpRemoteState,
        extractDiscoveredAcpModels,
        resolveAcpModelSwitchCalls,
        buildAcpPromptBlocks,
        extractAcpSessionUpdate
    };
}
