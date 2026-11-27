// @ts-nocheck
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { Duplex } from 'node:stream';
import test from 'node:test';
import vm from 'node:vm';
import { createAcpBridgeServer } from '../scripts/acp-ws-bridge.mjs';

function makeMockAcpScript() {
    return [
        "const rl = require('readline').createInterface({ input: process.stdin, crlfDelay: Infinity });",
        "const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');",
        "let pendingPermId = null;",
        "let pendingPromptId = null;",
        "let pendingSessionId = '';",
        "rl.on('line', line => {",
        "  if (!line.trim()) return;",
        "  const msg = JSON.parse(line);",
        "  if (msg.method === 'initialize') {",
        "    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentInfo: { name: 'mock-agy', title: 'Mock Antigravity' }, agentCapabilities: { promptCapabilities: { image: true, embeddedContext: true } } } });",
        "  } else if (msg.method === 'session/new') {",
        "    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess_mock_1', configOptions: [{ id: 'model', category: 'model', currentValue: 'gemini-3-pro', options: [{ value: 'gemini-3-pro', name: 'Gemini 3 Pro' }, { value: 'gemini-3-flash', name: 'Gemini 3 Flash' }] }] } });",
        "  } else if (msg.method === 'session/set_config_option') {",
        "    send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [{ id: msg.params.configId, category: 'model', currentValue: msg.params.value }] } });",
        "  } else if (msg.method === 'session/prompt') {",
        "    pendingPromptId = msg.id;",
        "    pendingSessionId = msg.params.sessionId;",
        "    const blocks = msg.params.prompt || [];",
        "    const hasCtx = blocks.some(b => b.type === 'resource' && /前序对话/.test(b.resource?.text || ''));",
        "    const textPart = blocks.find(b => b.type === 'text')?.text || '';",
        "    if (textPart.includes('NEED_PERM')) {",
        "      pendingPermId = 9001;",
        "      send({ jsonrpc: '2.0', id: pendingPermId, method: 'session/request_permission', params: { sessionId: pendingSessionId, toolCall: { title: 'Run check', kind: 'execute' }, options: [{ optionId: 'allow-once', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' }] } });",
        "      return;",
        "    }",
        "    const longPad = 'x'.repeat(200);",
        "    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: pendingSessionId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '思考中' } } } });",
        "    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: pendingSessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: (hasCtx ? '[CTX_OK]' : '[NO_CTX]') + textPart + ':' + longPad } } } });",
        "    send({ jsonrpc: '2.0', id: pendingPromptId, result: { stopReason: 'end_turn' } });",
        "  } else if (msg.id === pendingPermId && msg.result) {",
        "    const opt = msg.result.outcome?.optionId || 'none';",
        "    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: pendingSessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'PERM:' + opt } } } });",
        "    send({ jsonrpc: '2.0', id: pendingPromptId, result: { stopReason: 'end_turn' } });",
        "  }",
        "});"
    ].join('\n');
}

function createSocketPair() {
    const a = new Duplex({
        read() {},
        write(chunk, _enc, cb) {
            b.push(Buffer.from(chunk));
            cb();
        },
        final(cb) {
            b.push(null);
            cb();
        }
    });
    const b = new Duplex({
        read() {},
        write(chunk, _enc, cb) {
            a.push(Buffer.from(chunk));
            cb();
        },
        final(cb) {
            a.push(null);
            cb();
        }
    });
    for (const side of [a, b]) {
        side.on('close', () => {
            const peer = side === a ? b : a;
            if (!peer.destroyed) peer.destroy();
        });
    }
    return [a, b];
}

function encodeClientMaskedTextFrame(text) {
    const payload = Buffer.from(String(text || ''), 'utf8');
    const mask = crypto.randomBytes(4);
    let header;
    if (payload.length < 126) {
        header = Buffer.allocUnsafe(2);
        header[0] = 0x81;
        header[1] = 0x80 | payload.length;
    } else {
        header = Buffer.allocUnsafe(4);
        header[0] = 0x81;
        header[1] = 0x80 | 126;
        header.writeUInt16BE(payload.length, 2);
    }
    const masked = Buffer.allocUnsafe(payload.length);
    for (let i = 0; i < payload.length; i += 1) {
        masked[i] = payload[i] ^ mask[i & 3];
    }
    return Buffer.concat([header, mask, masked]);
}

function createInMemoryBridgeWebSocketClass(server) {
    return class BridgeWebSocket extends EventEmitter {
        static CONNECTING = 0;
        static OPEN = 1;
        static CLOSING = 2;
        static CLOSED = 3;

        constructor(rawUrl, protocols) {
            super();
            this.readyState = BridgeWebSocket.CONNECTING;
            this._upgraded = false;
            this._rx = Buffer.alloc(0);
            const [clientSide, serverSide] = createSocketPair();
            this._clientSide = clientSide;
            const parsed = new URL(rawUrl);
            const wsKey = crypto.randomBytes(16).toString('base64');
            const protoHeader = Array.isArray(protocols) ? protocols.join(', ') : (protocols || '');
            const req = {
                url: `${parsed.pathname}${parsed.search}`,
                headers: {
                    host: parsed.host || '127.0.0.1:8787',
                    'sec-websocket-key': wsKey,
                    ...(protoHeader ? { 'sec-websocket-protocol': protoHeader } : {})
                }
            };

            clientSide.on('data', chunk => {
                this._rx = Buffer.concat([this._rx, chunk]);
                if (!this._upgraded) {
                    const headerEnd = this._rx.indexOf('\r\n\r\n');
                    if (headerEnd < 0) return;
                    const statusLine = this._rx.subarray(0, headerEnd).toString('utf8').split('\r\n')[0] || '';
                    this._rx = this._rx.subarray(headerEnd + 4);
                    if (!statusLine.startsWith('HTTP/1.1 101')) {
                        this.readyState = BridgeWebSocket.CLOSED;
                        clientSide.destroy();
                        this.emit('error', new Error(statusLine));
                        this.emit('close', { code: 1006 });
                        return;
                    }
                    this._upgraded = true;
                    this.readyState = BridgeWebSocket.OPEN;
                    this.emit('open');
                }
                while (this._rx.length >= 2) {
                    const b0 = this._rx[0];
                    const b1 = this._rx[1];
                    const opcode = b0 & 0x0f;
                    let len = b1 & 0x7f;
                    let offset = 2;
                    if (len === 126) {
                        if (this._rx.length < 4) return;
                        len = this._rx.readUInt16BE(2);
                        offset = 4;
                    }
                    if (this._rx.length < offset + len) return;
                    const payload = this._rx.subarray(offset, offset + len);
                    this._rx = this._rx.subarray(offset + len);
                    if (opcode === 0x8) {
                        this.readyState = BridgeWebSocket.CLOSED;
                        clientSide.destroy();
                        this.emit('close', { code: 1000 });
                        return;
                    }
                    if (opcode === 0x1) {
                        this.emit('message', { data: payload.toString('utf8') });
                    }
                }
            });

            clientSide.on('close', () => {
                if (this.readyState !== BridgeWebSocket.CLOSED) {
                    this.readyState = BridgeWebSocket.CLOSED;
                    this.emit('close', { code: 1006 });
                }
            });

            queueMicrotask(() => {
                server.emit('upgrade', req, serverSide, Buffer.alloc(0));
            });
        }

        addEventListener(type, fn, opts) {
            if (opts?.once) this.once(type, fn);
            else this.on(type, fn);
        }

        removeEventListener(type, fn) {
            this.off(type, fn);
        }

        send(text) {
            this._clientSide.write(encodeClientMaskedTextFrame(text));
        }

        close() {
            if (this.readyState === BridgeWebSocket.CLOSED) return;
            this.readyState = BridgeWebSocket.CLOSED;
            this._clientSide.destroy();
            this.emit('close', { code: 1000 });
        }
    };
}

function loadBrowserAcpStack({ WebSocketImpl, acpPluginEnabled = true } = {}) {
    const pureSrc = readFileSync(new URL('../acp-protocol-pure.mjs', import.meta.url), 'utf8')
        .replace(/export\s+(const|function)\s+/g, '$1 ');
    const clientSrc = readFileSync(new URL('../acp-client.js', import.meta.url), 'utf8');
    const aiStoreSrc = readFileSync(new URL('../ai-store.js', import.meta.url), 'utf8');
    const aiProfileSrc = readFileSync(new URL('../ai-profile.js', import.meta.url), 'utf8');
    const aiModelCacheSrc = readFileSync(new URL('../ai-model-cache.js', import.meta.url), 'utf8');
    const aiRoutingPureSrc = readFileSync(new URL('../ai-routing-pure.mjs', import.meta.url), 'utf8')
        .replace(/export\s+(const|function)\s+/g, '$1 ');
    const aiRoutingSrc = readFileSync(new URL('../ai-routing.js', import.meta.url), 'utf8');
    const aiApiSrc = readFileSync(new URL('../ai-api.js', import.meta.url), 'utf8');

    const sandbox = {
        console,
        setTimeout,
        clearTimeout,
        URL,
        TextEncoder,
        TextDecoder,
        btoa,
        atob,
        AbortController,
        DOMException,
        WebSocket: WebSocketImpl || globalThis.WebSocket,
        CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
        data: {
            db: { prefs: { experiments: { acpAgent: acpPluginEnabled } } },
            isAcpPluginEnabled() { return !!this.db.prefs.experiments.acpAgent; },
            async ensureAcpRuntime() {
                if (!this.isAcpPluginEnabled()) throw new Error('ACP disabled');
                return sandbox.window.acpClient;
            }
        },
        window: {
            location: { protocol: 'http:' },
            addEventListener() {},
            dispatchEvent() {},
            toast: { show() {} },
            WebSocket: WebSocketImpl || globalThis.WebSocket
        }
    };
    sandbox.globalThis = sandbox;
    sandbox.window.window = sandbox.window;
    sandbox.window.data = sandbox.data;
    vm.createContext(sandbox);

    vm.runInContext(pureSrc, sandbox);
    vm.runInContext(clientSrc, sandbox);
    vm.runInContext(aiStoreSrc, sandbox);
    vm.runInContext(aiProfileSrc, sandbox);
    vm.runInContext(aiModelCacheSrc, sandbox);
    vm.runInContext(`${aiRoutingPureSrc}\nwindow.aiRoutingPure = { REASONING_DEPTHS, FALLBACK_MODES, normalizeTaskRegistry, registerTaskDefinitions, normalizeTaskRoute, resolveTaskRoute, buildFallbackSequence, buildReasoningOptions, isRetryableAiError, ...(typeof requiredCapabilityState === 'function' ? { requiredCapabilityState } : {}) };`, sandbox);
    vm.runInContext(aiRoutingSrc, sandbox);
    vm.runInContext(aiApiSrc, sandbox);
    sandbox.ai = sandbox.window.ai;
    return sandbox;
}

test('acp-ws-bridge enforces auth, discovers models, streams >126B chunks, and routes permission responses', async () => {
    const token = 'bridge_secret_测试';
    const bridge = createAcpBridgeServer({
        host: '127.0.0.1',
        port: 0,
        path: '/acp',
        token,
        command: process.execPath,
        args: ['-e', makeMockAcpScript()],
        pingIntervalMs: 0,
        quiet: true
    });
    const baseUrl = 'ws://127.0.0.1:8787/acp';
    const WebSocketImpl = createInMemoryBridgeWebSocketClass(bridge.server);

    try {
        // Verify /healthz handler directly
        let healthStatus = 0;
        let healthBody = '';
        await new Promise(resolve => {
            bridge.server.emit('request', { method: 'GET', url: '/healthz', headers: { host: '127.0.0.1:8787' } }, {
                setHeader() {},
                writeHead(code) { healthStatus = code; },
                end(body) { healthBody = String(body || ''); resolve(); }
            });
        });
        assert.equal(healthStatus, 200);
        const healthJson = JSON.parse(healthBody);
        assert.equal(healthJson.ok, true);
        assert.equal(healthJson.authRequired, true);

        const sandbox = loadBrowserAcpStack({ WebSocketImpl, acpPluginEnabled: true });

        // Wrong token must fail to upgrade (401)
        await assert.rejects(
            () => sandbox.window.acpClient.discoverModels({ baseUrl, apiKey: 'wrong-token', timeoutMs: 5000 }),
            /WebSocket|ACP/
        );

        // Correct token discovers models from mock ACP configOptions
        const discovered = await sandbox.window.acpClient.discoverModels({ baseUrl, apiKey: token, timeoutMs: 5000 });
        assert.deepEqual(Array.from(discovered, m => m.id), ['gemini-3-pro', 'gemini-3-flash']);

        // Configure ACP profile in ai runtime without requiring a regular API key
        sandbox.ai.cfg.profiles = [
            { id: 'acp_remote', name: '远程 Antigravity', provider: 'acp', baseUrl, model: 'gemini-3-flash', acpCwd: '.', enabled: true, archived: false }
        ];
        sandbox.ai.cfg.activeProfileId = 'acp_remote';
        sandbox.ai.keyMap = { acp_remote: token };
        sandbox.ai.models = discovered.map(m => ({ ...m, profileId: 'acp_remote', provider: 'acp', enabled: true }));
        await sandbox.ai.setTaskRoute('advice.chat', {
            primary: { profileId: 'acp_remote', modelId: 'gemini-3-flash' },
            reasoningDepth: 'auto'
        });

        assert.equal(sandbox.ai.listSelectableModels('advice.chat').length, 2);

        const streamed = [];
        const result = await sandbox.ai.runStream(
            'advice.chat',
            [
                { role: 'system', content: '结合康复档案回答' },
                { role: 'user', content: '之前聊天问题' },
                { role: 'assistant', content: '之前助手回复' },
                { role: 'user', content: '请评估今日训练' }
            ],
            2000,
            (delta, accumulated, meta) => {
                if (delta) streamed.push({ delta, accumulated, meta });
            },
            { returnMeta: true }
        );
        assert.equal(result.meta.provider, 'acp');
        assert.equal(result.meta.modelId, 'gemini-3-flash');
        assert.match(result.text, /^\[CTX_OK\]请评估今日训练:x{200}$/);
        assert.ok(streamed.length >= 1);

        // Permission round-trip via requestPermissionFromUser hook
        sandbox.window.acpClient.requestPermissionFromUser = async () => ({
            outcome: { outcome: 'selected', optionId: 'allow-once' }
        });
        const permReply = await sandbox.ai.run({
            taskId: 'advice.chat',
            messages: [{ role: 'user', content: 'NEED_PERM' }],
            stream: false
        });
        assert.equal(permReply, 'PERM:allow-once');
    } finally {
        await bridge.close();
    }
});

test('ACP plugin gating hides ACP profiles when disabled and allows key-less local ACP when enabled', async () => {
    const sandbox = loadBrowserAcpStack({ acpPluginEnabled: false });
    sandbox.ai.cfg.profiles = [
        { id: 'acp_1', name: '本地桥接 ACP', provider: 'acp', baseUrl: 'ws://127.0.0.1:8787/acp', model: 'acp-default', enabled: true, archived: false }
    ];
    sandbox.ai.cfg.activeProfileId = 'acp_1';
    sandbox.ai.models = [
        { profileId: 'acp_1', id: 'acp-default', provider: 'acp', displayName: 'Antigravity ACP', enabled: true }
    ];

    assert.equal(sandbox.ai.listSelectableModels('advice.chat').length, 0);
    assert.equal(sandbox.ai.resolveTaskConfig('advice.chat').enabled, false);

    sandbox.data.db.prefs.experiments.acpAgent = true;
    assert.equal(sandbox.ai.listSelectableModels('advice.chat').length, 1);
    assert.equal(sandbox.ai.resolveTaskConfig('advice.chat').enabled, true);
});
