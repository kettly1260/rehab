// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    buildAcpPromptBlocks,
    createJsonRpcError,
    createJsonRpcNotification,
    createJsonRpcRequest,
    createJsonRpcResponse,
    decodeAcpTokenSubprotocol,
    encodeAcpTokenSubprotocol,
    extractAcpSessionUpdate,
    extractDiscoveredAcpModels,
    normalizeAcpEndpointUrl,
    parseJsonRpcMessage,
    resolveAcpModelSwitchCalls
} from '../acp-protocol-pure.mjs';

test('normalizeAcpEndpointUrl normalizes http/https and rejects ws under https page', () => {
    assert.equal(normalizeAcpEndpointUrl('http://127.0.0.1:8787/acp/'), 'ws://127.0.0.1:8787/acp');
    assert.equal(normalizeAcpEndpointUrl('https://remote.example.ts.net/acp/'), 'wss://remote.example.ts.net/acp');
    assert.equal(normalizeAcpEndpointUrl('ws://127.0.0.1:8787/acp', 'http:'), 'ws://127.0.0.1:8787/acp');
    assert.throws(() => normalizeAcpEndpointUrl('', 'https:'), /WebSocket/);
    assert.throws(() => normalizeAcpEndpointUrl('ws://127.0.0.1:8787/acp', 'https:'), /HTTPS/);
    assert.throws(() => normalizeAcpEndpointUrl('ftp://example.com', 'https:'), /仅支持/);
});

test('encodeAcpTokenSubprotocol and decodeAcpTokenSubprotocol round-trip unicode tokens', () => {
    assert.deepEqual(encodeAcpTokenSubprotocol(''), []);
    const subprotocols = encodeAcpTokenSubprotocol('tok_测试_123+abc/=');
    assert.equal(subprotocols.length, 2);
    assert.equal(subprotocols[0], 'acp.jsonrpc.v1');
    assert.equal(decodeAcpTokenSubprotocol(subprotocols.join(', ')), 'tok_测试_123+abc/=');
    assert.equal(decodeAcpTokenSubprotocol('acp.jsonrpc.v1'), '');
});

test('JSON-RPC helpers and parser classify request, response, notification, and invalid', () => {
    const req = createJsonRpcRequest(1, 'initialize', { protocolVersion: 1 });
    assert.equal(parseJsonRpcMessage(JSON.stringify(req)).kind, 'request');
    const note = createJsonRpcNotification('session/cancel', { sessionId: 's1' });
    assert.equal(parseJsonRpcMessage(JSON.stringify(note)).kind, 'notification');
    const ok = createJsonRpcResponse(1, { protocolVersion: 1 });
    assert.equal(parseJsonRpcMessage(JSON.stringify(ok)).kind, 'response');
    const err = createJsonRpcError(1, -32601, 'Not found');
    assert.equal(parseJsonRpcMessage(JSON.stringify(err)).kind, 'response');
    assert.equal(parseJsonRpcMessage('not json').kind, 'invalid');
    assert.equal(parseJsonRpcMessage(JSON.stringify({ id: 1 })).kind, 'invalid');
});

test('extractDiscoveredAcpModels and resolveAcpModelSwitchCalls handle configOptions, legacy models, and fallback', () => {
    const initCaps = {
        agentInfo: { name: 'antigravity', title: 'Antigravity' },
        agentCapabilities: { promptCapabilities: { image: true, embeddedContext: true } }
    };
    const groupedSession = {
        configOptions: [
            {
                id: 'model',
                category: 'model',
                currentValue: 'gemini-3-pro',
                options: [
                    { group: 'Gemini', options: [{ value: 'gemini-3-pro', name: 'Gemini 3 Pro' }, { value: 'gemini-3-flash', name: 'Gemini 3 Flash' }] },
                    { value: 'claude-4-sonnet', name: 'Claude 4 Sonnet' }
                ]
            },
            {
                id: 'thought_level',
                category: 'thought_level',
                currentValue: 'medium',
                options: [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }]
            }
        ]
    };
    const models = extractDiscoveredAcpModels(initCaps, groupedSession);
    assert.deepEqual(models.map(m => m.id), ['gemini-3-pro', 'gemini-3-flash', 'claude-4-sonnet']);
    assert.equal(models[0].capabilities.vision, true);
    assert.equal(models[2].vendor, 'Anthropic');

    const switchCalls = resolveAcpModelSwitchCalls(groupedSession, 'gemini-3-flash', 'high');
    assert.deepEqual(switchCalls, [
        { method: 'session/set_config_option', params: { configId: 'model', value: 'gemini-3-flash' } },
        { method: 'session/set_config_option', params: { configId: 'thought_level', value: 'high' } }
    ]);

    const legacySession = {
        models: {
            currentModelId: 'model-a',
            availableModels: [{ modelId: 'model-a', name: 'Model A' }, { modelId: 'model-b', name: 'Model B' }]
        }
    };
    assert.deepEqual(extractDiscoveredAcpModels(initCaps, legacySession).map(m => m.id), ['model-a', 'model-b']);
    assert.deepEqual(resolveAcpModelSwitchCalls(legacySession, 'model-b', 'auto'), [
        { method: 'session/set_model', params: { modelId: 'model-b' } }
    ]);

    const defaultModels = extractDiscoveredAcpModels({ agentInfo: { title: 'Antigravity CLI' } }, {});
    assert.deepEqual(defaultModels.map(m => ({ id: m.id, displayName: m.displayName })), [
        { id: 'acp-default', displayName: 'Antigravity CLI' }
    ]);
});

test('buildAcpPromptBlocks preserves multi-turn chat history, health records, and image across embeddedContext modes', () => {
    const messages = [
        { role: 'system', content: '你是一个康复与训练分析助手。' },
        { role: 'user', content: '昨天深蹲后膝盖有点酸' },
        { role: 'assistant', content: '建议今天降低负重并观察疼痛评分。' },
        { role: 'user', content: '【健康档案】\n膝关节既往史\n\n用户提问：今天可以继续练腿吗？' }
    ];
    const image = { base64: 'YWJj', mimeType: 'image/jpeg' };

    const embedded = buildAcpPromptBlocks({
        messages,
        image,
        agentCapabilities: { promptCapabilities: { embeddedContext: true } }
    });
    assert.equal(embedded[0].type, 'resource');
    assert.equal(embedded[0].resource.uri, 'rehab://coach/context.md');
    assert.match(embedded[0].resource.text, /康复与训练分析偏好/);
    assert.match(embedded[0].resource.text, /昨天深蹲后膝盖有点酸/);
    assert.match(embedded[0].resource.text, /降低负重/);
    assert.equal(embedded[1].type, 'text');
    assert.match(embedded[1].text, /今天可以继续练腿吗/);
    assert.equal(embedded[2].type, 'image');
    assert.equal(embedded[2].data, 'YWJj');

    const fallback = buildAcpPromptBlocks({
        messages,
        agentCapabilities: { promptCapabilities: { embeddedContext: false } }
    });
    assert.equal(fallback.length, 1);
    assert.equal(fallback[0].type, 'text');
    assert.match(fallback[0].text, /昨天深蹲后膝盖有点酸/);
    assert.match(fallback[0].text, /今天可以继续练腿吗/);
});

test('extractAcpSessionUpdate handles message chunks, thought chunks, and tool calls', () => {
    assert.deepEqual(extractAcpSessionUpdate({
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hello' } }
    }), { kind: 'message', text: 'hello' });
    assert.deepEqual(extractAcpSessionUpdate({
        update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } }
    }), { kind: 'thought', text: 'thinking' });
    assert.deepEqual(extractAcpSessionUpdate({
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc_1', title: 'Read file', status: 'completed' }
    }), { kind: 'tool', toolCallId: 'tc_1', title: 'Read file', status: 'completed' });
});
