// @ts-nocheck
(function attachAcpClient(root) {
    'use strict';

    const warmConnections = new Map();

    function proto() {
        const helper = root.acpProtocolPure;
        if (!helper) throw new Error('ACP 协议模块未就绪');
        return helper;
    }

    function createAbortError(message = 'AI 请求已取消') {
        if (typeof DOMException === 'function') {
            return new DOMException(message, 'AbortError');
        }
        const err = new Error(message);
        err.name = 'AbortError';
        return err;
    }

    function makeModalEl(tag, className, textValue = null) {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (textValue != null) el.textContent = String(textValue);
        return el;
    }

    function requestPermissionFromUser(params = {}, signal = null) {
        return new Promise(resolve => {
            if (signal?.aborted || typeof document === 'undefined' || !document.body) {
                resolve({ outcome: { outcome: 'cancelled' } });
                return;
            }
            const modal = makeModalEl('div', 'md-modal');
            modal.setAttribute('data-acp-permission-modal', '1');
            modal.setAttribute('role', 'dialog');
            modal.setAttribute('aria-modal', 'true');
            modal.tabIndex = -1;

            const backdrop = makeModalEl('div', 'md-modal-backdrop');
            const card = makeModalEl('div', 'md-modal-card');
            const head = makeModalEl('div', 'md-modal-head');
            const titleWrap = makeModalEl('strong');
            const icon = makeModalEl('span', 'material-symbols-rounded', 'shield');
            icon.style.cssText = 'font-size:20px;vertical-align:-4px;margin-right:6px';
            titleWrap.append(icon, document.createTextNode('远程 ACP 权限请求'));

            const closeBtn = makeModalEl('button', 'md-icon-btn');
            closeBtn.type = 'button';
            closeBtn.setAttribute('aria-label', '关闭');
            closeBtn.append(makeModalEl('span', 'material-symbols-rounded', 'close'));
            head.append(titleWrap, closeBtn);

            const body = makeModalEl('div', 'md-modal-body');
            const titleText = String(params?.toolCall?.title || params?.title || '远程 Agent 请求执行工具操作');
            body.append(makeModalEl('p', '', titleText));

            const rawDetail = params?.toolCall?.rawInput
                ? (typeof params.toolCall.rawInput === 'string'
                    ? params.toolCall.rawInput
                    : JSON.stringify(params.toolCall.rawInput, null, 2))
                : String(params?.toolCall?.command || params?.toolCall?.kind || '');
            if (rawDetail) {
                const pre = makeModalEl('pre', '', rawDetail.slice(0, 600));
                pre.style.cssText = 'white-space:pre-wrap;word-break:break-word;font-size:12px;max-height:180px;overflow:auto;margin-top:8px;padding:8px;border-radius:8px;background:var(--md-sys-surface-container-low,#f5f5f5)';
                body.append(pre);
            }

            const actions = makeModalEl('div', 'md-row modal-actions');
            const options = Array.isArray(params?.options) && params.options.length
                ? params.options
                : [
                    { optionId: 'allow-once', name: '允许本次', kind: 'allow_once' },
                    { optionId: 'reject-once', name: '拒绝', kind: 'reject_once' }
                ];

            let settled = false;
            const finish = outcome => {
                if (settled) return;
                settled = true;
                signal?.removeEventListener?.('abort', onAbort);
                try { modal.remove(); } catch {}
                try { root.focusTrap?.release?.(); } catch {}
                resolve({ outcome });
            };
            const onAbort = () => finish({ outcome: 'cancelled' });
            signal?.addEventListener?.('abort', onAbort, { once: true });
            backdrop.addEventListener('click', () => finish({ outcome: 'cancelled' }));
            closeBtn.addEventListener('click', () => finish({ outcome: 'cancelled' }));

            options.forEach((opt, idx) => {
                const optId = String(opt?.optionId || opt?.id || `opt_${idx}`);
                const isReject = /reject|deny/i.test(String(opt?.kind || optId));
                const btn = makeModalEl('button', `md-btn ${isReject ? 'md-btn-tonal' : 'md-btn-filled'}`, String(opt?.name || opt?.label || optId));
                btn.type = 'button';
                btn.addEventListener('click', () => finish({ outcome: 'selected', optionId: optId }));
                actions.append(btn);
            });

            card.append(head, body, actions);
            modal.append(backdrop, card);
            document.body.append(modal);
            try { root.focusTrap?.trap?.(modal); } catch {}
        });
    }

    function openConnection({ baseUrl, apiKey = '', signal = null, connectTimeoutMs = 15000 } = {}) {
        const P = proto();
        const WebSocketCtor = root.WebSocket || globalThis.WebSocket;
        if (typeof WebSocketCtor !== 'function') {
            return Promise.reject(new Error('当前环境不支持 WebSocket'));
        }
        const pageProtocol = root.location?.protocol || '';
        const wsUrl = P.normalizeAcpEndpointUrl(baseUrl, pageProtocol);
        const subprotocols = P.encodeAcpTokenSubprotocol(apiKey);

        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                reject(createAbortError());
                return;
            }
            let ws;
            try {
                ws = subprotocols.length ? new WebSocketCtor(wsUrl, subprotocols) : new WebSocketCtor(wsUrl);
            } catch (err) {
                reject(new Error(`无法创建 WebSocket 连接：${err?.message || err}`));
                return;
            }

            let nextId = 1;
            let settled = false;
            const pending = new Map();
            const sessionListeners = new Map();
            let initResult = null;

            const cleanupPending = err => {
                for (const [id, entry] of pending.entries()) {
                    pending.delete(id);
                    entry.reject(err);
                }
            };

            const closeConn = () => {
                try {
                    if (ws.readyState === WebSocketCtor.OPEN || ws.readyState === WebSocketCtor.CONNECTING) {
                        ws.close(1000, 'client done');
                    }
                } catch {}
            };

            const sendJson = payload => {
                if (ws.readyState !== WebSocketCtor.OPEN) {
                    throw new Error('ACP WebSocket 连接已断开');
                }
                ws.send(JSON.stringify(payload));
            };

            const request = (method, params = {}, reqSignal = null) => new Promise((res, rej) => {
                if (reqSignal?.aborted) {
                    rej(createAbortError());
                    return;
                }
                const id = nextId++;
                const onAbort = () => {
                    pending.delete(id);
                    rej(createAbortError());
                };
                reqSignal?.addEventListener?.('abort', onAbort, { once: true });
                pending.set(id, {
                    resolve: value => {
                        reqSignal?.removeEventListener?.('abort', onAbort);
                        res(value);
                    },
                    reject: err => {
                        reqSignal?.removeEventListener?.('abort', onAbort);
                        rej(err);
                    }
                });
                try {
                    sendJson(P.createJsonRpcRequest(id, method, params));
                } catch (err) {
                    pending.delete(id);
                    reqSignal?.removeEventListener?.('abort', onAbort);
                    rej(err);
                }
            });

            const notify = (method, params = {}) => {
                try {
                    sendJson(P.createJsonRpcNotification(method, params));
                } catch {}
            };

            const onConnectAbort = () => {
                clearTimeout(connectTimer);
                closeConn();
                if (!settled) {
                    settled = true;
                    reject(createAbortError());
                }
            };
            signal?.addEventListener?.('abort', onConnectAbort, { once: true });

            const connectTimer = setTimeout(() => {
                if (settled) return;
                settled = true;
                signal?.removeEventListener?.('abort', onConnectAbort);
                closeConn();
                reject(new Error('连接远程 ACP 超时，请检查桥接服务或网络隧道是否在线'));
            }, connectTimeoutMs);

            ws.addEventListener('message', event => {
                const parsed = P.parseJsonRpcMessage(String(event?.data || ''));
                if (parsed.kind === 'invalid' || !parsed.message) return;
                const msg = parsed.message;
                if (parsed.kind === 'response') {
                    const entry = pending.get(msg.id);
                    if (!entry) return;
                    pending.delete(msg.id);
                    if ('error' in msg && msg.error) {
                        const err = new Error(String(msg.error.message || 'ACP 请求失败'));
                        err.code = 'ACP_RPC_ERROR';
                        err.rpcCode = msg.error.code;
                        entry.reject(err);
                    } else {
                        entry.resolve(msg.result);
                    }
                    return;
                }
                if (parsed.kind === 'notification') {
                    if (msg.method === 'session/update') {
                        const sid = String(msg.params?.sessionId || '');
                        const listener = sessionListeners.get(sid);
                        listener?.(msg.params);
                    }
                    return;
                }
                if (parsed.kind === 'request') {
                    if (msg.method === 'session/request_permission') {
                        const sid = String(msg.params?.sessionId || '');
                        const activeListener = sessionListeners.get(sid);
                        const reqSignal = activeListener?.signal || null;
                        Promise.resolve(client.requestPermissionFromUser(msg.params, reqSignal))
                            .then(result => sendJson(P.createJsonRpcResponse(msg.id, result)))
                            .catch(() => {
                                try {
                                    sendJson(P.createJsonRpcResponse(msg.id, { outcome: { outcome: 'cancelled' } }));
                                } catch {}
                            });
                    } else {
                        try {
                            sendJson(P.createJsonRpcError(msg.id, -32601, 'Client capability not supported in browser PWA'));
                        } catch {}
                    }
                }
            });

            ws.addEventListener('error', () => {
                const err = new Error('ACP WebSocket 连接失败，请确认地址、Token 与 TLS 配置');
                err.code = 'NETWORK_ERROR';
                cleanupPending(err);
                if (!settled) {
                    settled = true;
                    clearTimeout(connectTimer);
                    signal?.removeEventListener?.('abort', onConnectAbort);
                    reject(err);
                }
            });

            ws.addEventListener('close', () => {
                const err = new Error('ACP WebSocket 连接已关闭');
                err.code = 'ACP_CLOSED';
                cleanupPending(err);
                if (!settled) {
                    settled = true;
                    clearTimeout(connectTimer);
                    signal?.removeEventListener?.('abort', onConnectAbort);
                    reject(err);
                }
            });

            ws.addEventListener('open', async () => {
                try {
                    initResult = await request('initialize', {
                        protocolVersion: 1,
                        clientCapabilities: {},
                        clientInfo: { name: 'training-assistant', version: '1.0.0' }
                    }, signal);
                    if (settled) return;
                    settled = true;
                    clearTimeout(connectTimer);
                    signal?.removeEventListener?.('abort', onConnectAbort);
                    resolve({
                        ws,
                        get initResult() { return initResult; },
                        isOpen: () => ws.readyState === WebSocketCtor.OPEN,
                        request,
                        notify,
                        registerSessionListener: (sessionId, fn, reqSignal) => {
                            if (reqSignal && typeof fn === 'function') fn.signal = reqSignal;
                            sessionListeners.set(sessionId, fn);
                        },
                        unregisterSessionListener: sessionId => {
                            sessionListeners.delete(sessionId);
                        },
                        close: closeConn
                    });
                } catch (err) {
                    if (settled) return;
                    settled = true;
                    clearTimeout(connectTimer);
                    signal?.removeEventListener?.('abort', onConnectAbort);
                    closeConn();
                    reject(err);
                }
            });
        });
    }

    async function getWarmConnection({ profileId = '', baseUrl = '', apiKey = '', signal = null } = {}) {
        const P = proto();
        const normalizedUrl = P.normalizeAcpEndpointUrl(baseUrl, root.location?.protocol || '');
        const key = `${profileId}|${normalizedUrl}|${String(apiKey || '')}`;
        const existing = warmConnections.get(key);
        if (existing && existing.isOpen()) return existing;
        if (existing) warmConnections.delete(key);
        const conn = await openConnection({ baseUrl: normalizedUrl, apiKey, signal });
        warmConnections.set(key, conn);
        conn.ws.addEventListener('close', () => {
            if (warmConnections.get(key) === conn) warmConnections.delete(key);
        }, { once: true });
        return conn;
    }

    const client = {
        requestPermissionFromUser,

        enhanceProviderForm({ profile, provider, baseUrl, apiKey, actions, field }) {
            if (!provider || !baseUrl || !apiKey || !actions || typeof field !== 'function') return null;
            let acpCwd = actions.parentElement?.querySelector?.('[data-acp-cwd-wrap]');
            if (!acpCwd) {
                acpCwd = field('远端工作目录 cwd（可选）', profile?.acpCwd || '', 'text');
                acpCwd.label.dataset.acpCwdWrap = '1';
                acpCwd.input.dataset.acpCwd = '1';
                actions.parentElement.insertBefore(acpCwd.label, actions);
            }
            const sync = () => {
                const isAcp = provider.value === 'acp';
                const urlCap = baseUrl.label.querySelector('span');
                const keyCap = apiKey.label.querySelector('span');
                if (urlCap) urlCap.textContent = isAcp ? '远程 WebSocket 地址 (wss:// 或 ws://)' : 'Base URL';
                if (keyCap) keyCap.textContent = isAcp ? '鉴权 Token（可选）' : 'API Key';
                baseUrl.input.placeholder = isAcp ? 'wss://your-host.ts.net/acp' : '';
                acpCwd.label.classList.toggle('hidden', !isAcp);
            };
            sync();
            return sync;
        },

        readFormExtra(content, profile) {
            const val = content?.querySelector?.('[data-acp-cwd]')?.value ?? profile?.acpCwd ?? '';
            return { acpCwd: String(val || '').trim() };
        },

        async afterDiscover(manager, profileId, models) {
            if (Array.isArray(models) && models.length && models.length <= 10) {
                await manager.addCandidates(profileId, models, document.createElement('div'));
            }
        },

        callFromAi({ messages = [], effective = {}, key = '', stream = false, onToken = null, opts = {}, signal = null } = {}) {
            return this.promptTurn({
                effective: { ...effective, apiKey: key || effective.apiKey || '' },
                messages,
                promptText: opts.promptText || '',
                systemText: opts.systemText || '',
                image: opts.acpImage || null,
                stream,
                onToken,
                onProgress: opts.onProgress,
                signal
            });
        },

        async discoverModels({ baseUrl = '', apiKey = '', cwd = '.', signal = null, timeoutMs = 20000 } = {}) {
            const AbortCtor = root.AbortController || globalThis.AbortController;
            const ctrl = typeof AbortCtor === 'function' ? new AbortCtor() : null;
            const onExternalAbort = () => ctrl?.abort?.(signal?.reason);
            if (signal?.aborted) throw createAbortError();
            signal?.addEventListener?.('abort', onExternalAbort, { once: true });
            const timer = setTimeout(() => ctrl?.abort?.(new Error('获取 ACP 模型超时')), timeoutMs);
            let conn = null;
            try {
                conn = await openConnection({ baseUrl, apiKey, signal: ctrl?.signal || signal, connectTimeoutMs: timeoutMs });
                const sessionResult = await conn.request('session/new', {
                    cwd: String(cwd || '.').trim() || '.',
                    mcpServers: []
                }, ctrl?.signal || signal);
                return proto().extractDiscoveredAcpModels(conn.initResult, sessionResult);
            } finally {
                clearTimeout(timer);
                signal?.removeEventListener?.('abort', onExternalAbort);
                conn?.close?.();
            }
        },

        async promptTurn({
            effective = {},
            messages = [],
            promptText = '',
            systemText = '',
            image = null,
            stream = true,
            onToken = null,
            onProgress = null,
            signal = null
        } = {}) {
            const P = proto();
            const conn = await getWarmConnection({
                profileId: effective.profileId || '',
                baseUrl: effective.baseUrl || '',
                apiKey: effective.apiKey || '',
                signal
            });
            const sessionResult = await conn.request('session/new', {
                cwd: String(effective.acpCwd || '.').trim() || '.',
                mcpServers: []
            }, signal);
            const sessionId = String(sessionResult?.sessionId || '');
            if (!sessionId) throw new Error('ACP 未返回有效的 sessionId');

            const switchCalls = P.resolveAcpModelSwitchCalls(
                sessionResult,
                effective.modelId || effective.model || '',
                effective.reasoningDepth || 'auto'
            );
            for (const call of switchCalls) {
                try {
                    await conn.request(call.method, { sessionId, ...call.params }, signal);
                } catch (err) {
                    if (err?.rpcCode !== -32601 && err?.rpcCode !== -32602) throw err;
                }
            }

            const prompt = P.buildAcpPromptBlocks({
                messages,
                promptText,
                systemText,
                image,
                agentCapabilities: conn.initResult?.agentCapabilities || conn.initResult?.capabilities || {}
            });

            let accumulated = '';
            let abortedBySignal = false;
            const onAbort = () => {
                abortedBySignal = true;
                conn.notify('session/cancel', { sessionId });
            };
            if (signal?.aborted) {
                onAbort();
                throw createAbortError();
            }
            signal?.addEventListener?.('abort', onAbort, { once: true });

            conn.registerSessionListener(sessionId, params => {
                const upd = P.extractAcpSessionUpdate(params);
                if (upd.kind === 'message' && upd.text) {
                    accumulated += upd.text;
                    if (stream && typeof onToken === 'function') {
                        onToken(upd.text, accumulated, { provider: 'acp' });
                    }
                } else if (upd.kind === 'thought' || upd.kind === 'tool') {
                    if (typeof onProgress === 'function') {
                        onProgress({ stage: upd.kind, title: upd.title || '', status: upd.status || '' });
                    }
                    if (stream && typeof onToken === 'function') {
                        onToken('', accumulated, { provider: 'acp', keepAlive: true });
                    }
                }
            }, signal);

            try {
                await conn.request('session/prompt', { sessionId, prompt }, signal);
                if (abortedBySignal || signal?.aborted) throw createAbortError();
                return accumulated;
            } finally {
                signal?.removeEventListener?.('abort', onAbort);
                conn.unregisterSessionListener(sessionId);
            }
        }
    };

    root.acpClient = client;
})(typeof window !== 'undefined' ? window : globalThis);
