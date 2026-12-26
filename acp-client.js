// @ts-nocheck
(function attachAcpClient(root) {
    'use strict';

    const warmConnections = new Map();
    const remoteStates = new Map();
    const pickerLastRefreshAt = new Map();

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

    function createRpcChannel({ sendJson, closeTransport, isTransportOpen }) {
        const P = proto();
        let nextId = 1;
        let closed = false;
        const pending = new Map();
        const sessionListeners = new Map();
        const closeListeners = new Set();

        const handleTransportClosed = err => {
            if (closed) return;
            closed = true;
            const closeErr = err || new Error('ACP 连接已关闭');
            for (const [id, entry] of pending.entries()) {
                pending.delete(id);
                entry.reject(closeErr);
            }
            for (const fn of [...closeListeners]) {
                try { fn(); } catch {}
            }
            closeListeners.clear();
        };

        const request = (method, params = {}, reqSignal = null) => new Promise((res, rej) => {
            if (reqSignal?.aborted) {
                rej(createAbortError());
                return;
            }
            if (closed || !isTransportOpen()) {
                rej(new Error('ACP 连接已断开'));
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
            Promise.resolve()
                .then(() => sendJson(P.createJsonRpcRequest(id, method, params)))
                .catch(err => {
                    const entry = pending.get(id);
                    if (!entry) return;
                    pending.delete(id);
                    entry.reject(err);
                });
        });

        const notify = (method, params = {}) => {
            if (closed || !isTransportOpen()) return;
            Promise.resolve()
                .then(() => sendJson(P.createJsonRpcNotification(method, params)))
                .catch(() => {});
        };

        const handleIncomingText = rawText => {
            const parsed = P.parseJsonRpcMessage(String(rawText || ''));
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
                        .then(result => Promise.resolve().then(() => sendJson(P.createJsonRpcResponse(msg.id, result))).catch(() => {}))
                        .catch(() => {
                            Promise.resolve()
                                .then(() => sendJson(P.createJsonRpcResponse(msg.id, { outcome: { outcome: 'cancelled' } })))
                                .catch(() => {});
                        });
                } else {
                    Promise.resolve()
                        .then(() => sendJson(P.createJsonRpcError(msg.id, -32601, 'Client capability not supported in browser PWA')))
                        .catch(() => {});
                }
            }
        };

        return {
            request,
            notify,
            handleIncomingText,
            handleTransportClosed,
            registerSessionListener: (sessionId, fn, reqSignal) => {
                if (reqSignal && typeof fn === 'function') fn.signal = reqSignal;
                sessionListeners.set(sessionId, fn);
            },
            unregisterSessionListener: sessionId => {
                sessionListeners.delete(sessionId);
            },
            onClose: fn => {
                if (typeof fn !== 'function') return;
                if (closed) {
                    try { fn(); } catch {}
                    return;
                }
                closeListeners.add(fn);
            },
            isOpen: () => !closed && isTransportOpen(),
            close: () => closeTransport()
        };
    }

    function openWsConnection({ wsUrl, apiKey = '', signal = null, connectTimeoutMs = 15000 } = {}) {
        const P = proto();
        const WebSocketCtor = root.WebSocket || globalThis.WebSocket;
        if (typeof WebSocketCtor !== 'function') {
            return Promise.reject(new Error('当前环境不支持 WebSocket'));
        }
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

            let settled = false;
            let initResult = null;
            let channel;

            const closeConn = () => {
                try {
                    if (ws.readyState === WebSocketCtor.OPEN || ws.readyState === WebSocketCtor.CONNECTING) {
                        ws.close(1000, 'client done');
                    }
                } catch {}
                channel?.handleTransportClosed?.(new Error('ACP WebSocket 连接已关闭'));
            };

            const sendJson = payload => {
                if (ws.readyState !== WebSocketCtor.OPEN) {
                    throw new Error('ACP WebSocket 连接已断开');
                }
                ws.send(JSON.stringify(payload));
            };

            channel = createRpcChannel({
                sendJson,
                closeTransport: closeConn,
                isTransportOpen: () => ws.readyState === WebSocketCtor.OPEN
            });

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
                channel.handleIncomingText(event?.data || '');
            });

            ws.addEventListener('error', () => {
                const err = new Error('ACP WebSocket 连接失败，请确认地址、Token 与 TLS 配置');
                err.code = 'NETWORK_ERROR';
                channel.handleTransportClosed(err);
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
                channel.handleTransportClosed(err);
                if (!settled) {
                    settled = true;
                    clearTimeout(connectTimer);
                    signal?.removeEventListener?.('abort', onConnectAbort);
                    reject(err);
                }
            });

            ws.addEventListener('open', async () => {
                try {
                    initResult = await channel.request('initialize', {
                        protocolVersion: 1,
                        clientCapabilities: {},
                        clientInfo: { name: 'training-assistant', version: '1.0.0' }
                    }, signal);
                    if (settled) return;
                    settled = true;
                    clearTimeout(connectTimer);
                    signal?.removeEventListener?.('abort', onConnectAbort);
                    resolve({
                        transport: 'ws',
                        ws,
                        get initResult() { return initResult; },
                        isOpen: channel.isOpen,
                        request: channel.request,
                        notify: channel.notify,
                        registerSessionListener: channel.registerSessionListener,
                        unregisterSessionListener: channel.unregisterSessionListener,
                        onClose: channel.onClose,
                        close: channel.close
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

    async function openHttpConnection({ httpUrl, apiKey = '', signal = null, connectTimeoutMs = 15000 } = {}) {
        const P = proto();
        const fetchFn = root.fetch || globalThis.fetch;
        if (typeof fetchFn !== 'function') {
            throw new Error('当前环境不支持 Fetch 流式请求');
        }
        if (signal?.aborted) throw createAbortError();

        const AbortCtor = root.AbortController || globalThis.AbortController;
        const connCtrl = typeof AbortCtor === 'function' ? new AbortCtor() : null;
        const authHeaders = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
        let transportOpen = true;
        let clientId = '';
        let reader = null;
        let initResult = null;
        let settled = false;

        let resolveReady;
        let rejectReady;
        const readyPromise = new Promise((res, rej) => {
            resolveReady = res;
            rejectReady = rej;
        });
        readyPromise.catch(() => {});

        let channel;
        const closeTransport = () => {
            if (!transportOpen) return;
            transportOpen = false;
            const cid = clientId;
            try { connCtrl?.abort?.(); } catch {}
            try { reader?.cancel?.().catch?.(() => {}); } catch {}
            if (cid) {
                try {
                    Promise.resolve(fetchFn(httpUrl, {
                        method: 'DELETE',
                        headers: { 'X-ACP-Client-Id': cid, ...authHeaders },
                        keepalive: true
                    })).catch(() => {});
                } catch {}
            }
            const err = new Error('ACP HTTP 连接已关闭');
            err.code = 'ACP_CLOSED';
            rejectReady?.(err);
            channel?.handleTransportClosed?.(err);
        };

        const sendJson = async payload => {
            if (!transportOpen || !clientId) {
                throw new Error('ACP HTTP 连接已断开');
            }
            const postRes = await fetchFn(httpUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-ACP-Client-Id': clientId,
                    ...authHeaders
                },
                body: JSON.stringify(payload)
            });
            if (postRes.status === 401 || postRes.status === 403) {
                const err = new Error(`ACP 鉴权失败（${postRes.status}），请检查鉴权 Token`);
                err.code = 'ACP_AUTH_ERROR';
                err.status = postRes.status;
                throw err;
            }
            if (postRes.status === 410) {
                const err = new Error('ACP 远端会话已关闭');
                err.code = 'ACP_CLOSED';
                closeTransport();
                throw err;
            }
            if (!postRes.ok) {
                const err = new Error(`ACP HTTP 发送失败（HTTP ${postRes.status}）`);
                err.code = 'ACP_HTTP_ERROR';
                err.status = postRes.status;
                throw err;
            }
        };

        channel = createRpcChannel({
            sendJson,
            closeTransport,
            isTransportOpen: () => transportOpen && Boolean(clientId)
        });

        const onConnectAbort = () => {
            clearTimeout(connectTimer);
            closeTransport();
            if (!settled) {
                settled = true;
                rejectReady?.(createAbortError());
            }
        };
        signal?.addEventListener?.('abort', onConnectAbort, { once: true });

        const connectTimer = setTimeout(() => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener?.('abort', onConnectAbort);
            const err = new Error('连接远程 ACP 超时，请检查 HTTPS 服务或代理缓冲配置');
            err.code = 'TIMEOUT';
            rejectReady?.(err);
            closeTransport();
        }, connectTimeoutMs);

        try {
            const res = await fetchFn(httpUrl, {
                method: 'GET',
                headers: {
                    Accept: 'text/event-stream',
                    ...authHeaders
                },
                signal: connCtrl?.signal
            });
            if (res.status === 401 || res.status === 403) {
                const err = new Error(`ACP 鉴权失败（${res.status}），请检查鉴权 Token`);
                err.code = 'ACP_AUTH_ERROR';
                err.status = res.status;
                throw err;
            }
            if (!res.ok) {
                const err = new Error(`ACP HTTP 连接失败（HTTP ${res.status}）`);
                err.code = 'ACP_HTTP_ERROR';
                err.status = res.status;
                throw err;
            }
            if (!res.body || typeof res.body.getReader !== 'function') {
                throw new Error('当前浏览器不支持流式响应读取');
            }

            clientId = String(res.headers?.get?.('x-acp-client-id') || '').trim();
            if (clientId) resolveReady(clientId);

            reader = res.body.getReader();
            const decoder = new TextDecoder();
            let sseBuf = '';

            (async () => {
                try {
                    while (transportOpen) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        sseBuf += decoder.decode(value, { stream: true });
                        const parsed = P.parseSseChunk(sseBuf);
                        sseBuf = parsed.rest;
                        for (const ev of parsed.events) {
                            if (ev.event === 'ready') {
                                try {
                                    const readyObj = JSON.parse(ev.data);
                                    if (readyObj?.clientId && !clientId) {
                                        clientId = String(readyObj.clientId).trim();
                                    }
                                } catch {}
                                if (clientId) resolveReady(clientId);
                            } else {
                                channel.handleIncomingText(ev.data);
                            }
                        }
                    }
                    const endErr = new Error('ACP SSE 连接已结束');
                    endErr.code = 'ACP_CLOSED';
                    if (!clientId) rejectReady(endErr);
                    transportOpen = false;
                    channel.handleTransportClosed(endErr);
                } catch (err) {
                    transportOpen = false;
                    const streamErr = err?.name === 'AbortError'
                        ? createAbortError()
                        : new Error(`ACP SSE 读取中断：${err?.message || err}`);
                    if (!clientId) rejectReady(streamErr);
                    channel.handleTransportClosed(streamErr);
                }
            })();

            await readyPromise;
            initResult = await channel.request('initialize', {
                protocolVersion: 1,
                clientCapabilities: {},
                clientInfo: { name: 'training-assistant', version: '1.0.0' }
            }, signal);
            settled = true;
            clearTimeout(connectTimer);
            signal?.removeEventListener?.('abort', onConnectAbort);
            return {
                transport: 'http',
                get initResult() { return initResult; },
                isOpen: channel.isOpen,
                request: channel.request,
                notify: channel.notify,
                registerSessionListener: channel.registerSessionListener,
                unregisterSessionListener: channel.unregisterSessionListener,
                onClose: channel.onClose,
                close: channel.close
            };
        } catch (err) {
            settled = true;
            clearTimeout(connectTimer);
            signal?.removeEventListener?.('abort', onConnectAbort);
            closeTransport();
            throw err;
        }
    }

    async function openConnection({ baseUrl, apiKey = '', signal = null, connectTimeoutMs = 15000 } = {}) {
        const P = proto();
        const target = P.resolveAcpTransport(baseUrl, root.location?.protocol || '');
        const canRun = mode => (mode === 'http'
            ? typeof (root.fetch || globalThis.fetch) === 'function'
            : typeof (root.WebSocket || globalThis.WebSocket) === 'function');
        const tryTransport = mode => (mode === 'http'
            ? openHttpConnection({ httpUrl: target.httpUrl, apiKey, signal, connectTimeoutMs })
            : openWsConnection({ wsUrl: target.wsUrl, apiKey, signal, connectTimeoutMs }));

        if (!canRun(target.primary)) {
            if (canRun(target.fallback)) return tryTransport(target.fallback);
            throw new Error('当前环境不支持可用的远程 ACP 传输协议');
        }
        try {
            return await tryTransport(target.primary);
        } catch (primaryErr) {
            if (signal?.aborted || primaryErr?.name === 'AbortError' || primaryErr?.code === 'ACP_AUTH_ERROR') {
                throw primaryErr;
            }
            if (!canRun(target.fallback)) throw primaryErr;
            try {
                return await tryTransport(target.fallback);
            } catch (fallbackErr) {
                if (fallbackErr?.code === 'ACP_AUTH_ERROR') throw fallbackErr;
                throw primaryErr;
            }
        }
    }

    async function getWarmConnection({ profileId = '', baseUrl = '', apiKey = '', signal = null } = {}) {
        const P = proto();
        const target = P.resolveAcpTransport(baseUrl, root.location?.protocol || '');
        const key = `${profileId}|${target.canonicalUrl}|${String(apiKey || '')}`;
        const existing = warmConnections.get(key);
        if (existing && existing.isOpen()) return existing;
        if (existing) warmConnections.delete(key);
        const conn = await openConnection({ baseUrl, apiKey, signal });
        warmConnections.set(key, conn);
        conn.onClose?.(() => {
            if (warmConnections.get(key) === conn) warmConnections.delete(key);
        });
        return conn;
    }

    function recordRemoteState(profileId = '', initResult = {}, sessionResult = {}, transport = '') {
        const P = proto();
        const pid = String(profileId || '').trim();
        const prev = pid ? remoteStates.get(pid) : null;
        const parsed = P.extractAcpRemoteState(initResult, sessionResult);
        const keepPrevModels = !parsed.hasModelInfo && prev?.models?.length;
        const keepPrevThought = !parsed.hasThoughtInfo && prev;
        const merged = {
            profileId: pid,
            transport: transport || prev?.transport || '',
            agentName: parsed.agentName || prev?.agentName || 'Antigravity ACP',
            currentModelId: parsed.hasModelInfo ? parsed.currentModelId : (prev?.currentModelId || ''),
            currentModelName: parsed.hasModelInfo ? parsed.currentModelName : (prev?.currentModelName || ''),
            currentThoughtLevel: keepPrevThought ? (prev.currentThoughtLevel || '') : parsed.currentThoughtLevel,
            currentThoughtLabel: keepPrevThought ? (prev.currentThoughtLabel || '') : parsed.currentThoughtLabel,
            mappedReasoningDepth: keepPrevThought ? (prev.mappedReasoningDepth || '') : parsed.mappedReasoningDepth,
            thoughtConfigId: keepPrevThought ? (prev.thoughtConfigId || '') : parsed.thoughtConfigId,
            thoughtLevels: keepPrevThought ? (prev.thoughtLevels || []) : parsed.thoughtLevels,
            models: keepPrevModels ? prev.models : parsed.models,
            updatedAt: new Date().toISOString()
        };
        if (pid) remoteStates.set(pid, merged);
        try {
            const EventCtor = root.CustomEvent || globalThis.CustomEvent;
            if (typeof EventCtor === 'function') {
                root.dispatchEvent?.(new EventCtor('acp:remote-state', { detail: merged }));
            }
        } catch {}
        return merged;
    }

    async function mergeRemoteModelsIntoCatalog(profileId, baseUrl, models = [], thoughtLevels = [], currentModelId = '') {
        const ai = root.ai;
        if (!profileId || !ai || !Array.isArray(models) || !models.length) return false;
        const list = Array.isArray(ai.models) ? [...ai.models] : [];
        const normalizedLevels = Array.isArray(thoughtLevels) && thoughtLevels.length
            ? thoughtLevels.map(item => ({
                value: String(item?.value || '').trim(),
                label: String(item?.label || item?.value || '').trim(),
                description: String(item?.description || '').trim()
            })).filter(item => item.value)
            : null;
        const levelsSig = normalizedLevels ? JSON.stringify(normalizedLevels) : '';
        let changed = false;
        for (const item of models) {
            const id = String(item?.id || '').trim();
            if (!id) continue;
            const modelLevels = id === currentModelId ? normalizedLevels : null;
            const idx = list.findIndex(m => String(m?.profileId || '') === profileId && String(m?.id || '') === id);
            if (idx < 0) {
                const baseCaps = { ...(item.capabilities || { text: true, streaming: true }) };
                if (!modelLevels) { delete baseCaps.reasoningLevels; delete baseCaps.reasoningSource; delete baseCaps.reasoning; }
                list.push({
                    profileId,
                    provider: 'acp',
                    baseUrl: baseUrl || '',
                    id,
                    displayName: item.displayName || id,
                    description: item.description || '',
                    vendor: item.vendor || 'Google',
                    capabilities: modelLevels
                        ? { ...baseCaps, reasoning: true, reasoningSource: 'upstream', reasoningLevels: modelLevels }
                        : baseCaps,
                    enabled: true,
                    source: 'discovered'
                });
                changed = true;
            } else {
                const existing = list[idx];
                const existingCaps = existing.capabilities && typeof existing.capabilities === 'object' ? existing.capabilities : {};
                const needName = Boolean(item.displayName && existing.displayName !== item.displayName);
                const needLevels = Boolean(modelLevels && JSON.stringify(existingCaps.reasoningLevels || []) !== levelsSig);
                if (needName || needLevels) {
                    list[idx] = {
                        ...existing,
                        ...(needName ? { displayName: item.displayName } : {}),
                        ...(needLevels ? { capabilities: { ...existingCaps, reasoning: true, reasoningSource: 'upstream', reasoningLevels: modelLevels } } : {})
                    };
                    changed = true;
                }
            }
        }
        if (changed) {
            await ai.commitModelCatalog(list, { strict: true });
        }
        return changed;
    }

    const client = {
        requestPermissionFromUser,

        getCachedRemoteState(profileId = '') {
            return remoteStates.get(String(profileId || '').trim()) || null;
        },

        async applyRemoteStateToRoute(state = null, taskId = 'advice.chat') {
            if (!state || !root.ai?.setTaskRoute) return null;
            const current = root.ai.getTaskRoute?.(taskId) || {};
            const next = { ...current };
            if (state.profileId && state.currentModelId) {
                next.primary = { profileId: state.profileId, modelId: state.currentModelId };
            }
            const exactDepth = state.currentThoughtLevel
                ? (root.aiReasoningPure?.toRouteDepthToken?.(state.currentThoughtLevel, '') || state.mappedReasoningDepth)
                : state.mappedReasoningDepth;
            if (exactDepth) {
                next.reasoningDepth = exactDepth;
            }
            await root.ai.setTaskRoute(taskId, next);
            root.data?.refreshAdviceModelChip?.();
            try {
                const EventCtor = root.CustomEvent || globalThis.CustomEvent;
                if (typeof EventCtor === 'function') {
                    root.dispatchEvent?.(new EventCtor('advice:render-state'));
                }
            } catch {}
            return next;
        },

        async fetchRemoteState({
            profileId = '',
            baseUrl = '',
            apiKey = '',
            cwd = '',
            signal = null,
            timeoutMs = 15000,
            syncToLocal = false,
            taskId = 'advice.chat'
        } = {}) {
            const pid = String(profileId || '').trim();
            const profile = pid ? root.ai?.findProfile?.(pid) : null;
            const resolvedBaseUrl = String(baseUrl || profile?.baseUrl || '').trim();
            const resolvedKey = String(apiKey || (pid ? root.ai?.apiKeyFor?.(pid) : '') || '');
            const resolvedCwd = String(cwd || profile?.acpCwd || '.').trim() || '.';
            const base = root.ai?._catalogBase;

            const AbortCtor = root.AbortController || globalThis.AbortController;
            const ctrl = typeof AbortCtor === 'function' ? new AbortCtor() : null;
            const onExternalAbort = () => ctrl?.abort?.(signal?.reason);
            if (signal?.aborted) throw createAbortError();
            signal?.addEventListener?.('abort', onExternalAbort, { once: true });
            const timer = setTimeout(() => ctrl?.abort?.(new Error('读取远端 ACP 状态超时')), timeoutMs);
            try {
                const reqSignal = ctrl?.signal || signal;
                const conn = await getWarmConnection({
                    profileId: pid,
                    baseUrl: resolvedBaseUrl,
                    apiKey: resolvedKey,
                    signal: reqSignal
                });
                const sessionResult = await conn.request('session/new', {
                    cwd: resolvedCwd,
                    mcpServers: []
                }, reqSignal);
                const current = root.ai?.findProfile?.(pid);
                if (pid && (base !== root.ai?._catalogBase || !current || current.provider !== 'acp' || String(current.baseUrl || '').replace(/\/+$/, '') !== resolvedBaseUrl.replace(/\/+$/, '') || root.ai.apiKeyFor(pid) !== resolvedKey || String(current.acpCwd || '.').trim() !== resolvedCwd)) throw Error('连接或目录已变更，请重新刷新');
                const state = recordRemoteState(pid, conn.initResult, sessionResult, conn.transport);
                const modelsChanged = await mergeRemoteModelsIntoCatalog(pid, resolvedBaseUrl, state.models, state.thoughtLevels, state.currentModelId);
                if (syncToLocal && pid) {
                    await this.applyRemoteStateToRoute(state, taskId);
                }
                return { ...state, modelsChanged };
            } finally {
                clearTimeout(timer);
                signal?.removeEventListener?.('abort', onExternalAbort);
            }
        },

        enhancePicker(kind, content, panel, signal) {
            if (typeof document === 'undefined' || !content || signal?.aborted) return;
            const ai = root.ai;
            if (!ai) return;
            const taskId = panel?.advicePickerTaskId?.() || 'advice.chat';
            const effective = ai.resolveTaskConfig?.(taskId) || {};
            const profiles = Array.isArray(ai.cfg?.profiles) ? ai.cfg.profiles : [];
            const activeAcp = profiles.find(p => p && p.id === effective.profileId && p.provider === 'acp');
            const targetProfile = activeAcp || (kind === 'model'
                ? profiles.find(p => p && p.provider === 'acp' && p.enabled !== false && !p.archived)
                : null);
            if (!targetProfile) return;

            content.querySelector('[data-acp-live-bar]')?.remove?.();

            const bar = makeModalEl('div', '');
            bar.dataset.acpLiveBar = '1';
            bar.style.cssText = 'margin:0 0 10px;padding:10px 12px;border-radius:12px;background:var(--md-sys-surface-container-low,#f4f6f8);border:1px solid var(--md-sys-outline-variant,rgba(0,0,0,0.12));display:flex;flex-direction:column;gap:6px';

            const topRow = makeModalEl('div', '');
            topRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap';
            const title = makeModalEl('div', '');
            title.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600';
            const titleIcon = makeModalEl('span', 'material-symbols-rounded', 'cloud_sync');
            titleIcon.style.cssText = 'font-size:16px';
            const titleText = makeModalEl('span', '', `${targetProfile.name || '远程 ACP'} · 实时状态`);
            title.append(titleIcon, titleText);

            const btns = makeModalEl('div', '');
            btns.style.cssText = 'display:flex;align-items:center;gap:6px';

            const makeSmallBtn = (iconName, textVal) => {
                const b = makeModalEl('button', 'md-btn md-btn-tonal');
                b.type = 'button';
                b.style.cssText = 'min-height:28px;padding:2px 10px;font-size:12px;display:inline-flex;align-items:center;gap:4px';
                const ic = makeModalEl('span', 'material-symbols-rounded', iconName);
                ic.style.cssText = 'font-size:15px';
                b.append(ic, makeModalEl('span', '', textVal));
                return b;
            };

            const refreshBtn = makeSmallBtn('refresh', '刷新');
            const applyBtn = makeSmallBtn('sync', '同步为当前');
            btns.append(refreshBtn, applyBtn);
            topRow.append(title, btns);

            const summaryLine = makeModalEl('div', '', '尚未读取远端模型与思考等级');
            summaryLine.style.cssText = 'font-size:12px;line-height:1.45;word-break:break-word';
            const metaLine = makeModalEl('div', '');
            metaLine.style.cssText = 'font-size:11px;color:var(--md-sys-on-surface-variant,#666);line-height:1.35';

            bar.append(topRow, summaryLine, metaLine);
            content.prepend(bar);
            const isAttached = () => !signal?.aborted && bar.isConnected;

            const renderState = (state, statusMsg = '', isErr = false) => {
                if (state) {
                    const transLabel = state.transport === 'ws' ? 'WebSocket' : (state.transport === 'http' ? 'HTTPS' : 'ACP');
                    const modelText = state.currentModelName || state.currentModelId || '未返回';
                    const thoughtText = state.currentThoughtLabel || state.currentThoughtLevel || '未返回';
                    titleText.textContent = `${targetProfile.name || '远程 ACP'} · ${transLabel}`;
                    summaryLine.textContent = `远端当前：模型 ${modelText} ｜ 思考 ${thoughtText}`;
                    const levelsText = Array.isArray(state.thoughtLevels) && state.thoughtLevels.length
                        ? `支持思考档位：${state.thoughtLevels.map(item => item.label || item.value).join(' / ')}`
                        : '';
                    const timeText = state.updatedAt ? `最近刷新 ${state.updatedAt.slice(11, 19)}` : '';
                    metaLine.textContent = [statusMsg || timeText, levelsText].filter(Boolean).join(' · ');
                    applyBtn.disabled = !(state.currentModelId || state.mappedReasoningDepth);
                } else {
                    summaryLine.textContent = statusMsg || '点击“刷新”实时读取远端模型与思考等级';
                    metaLine.textContent = '';
                    applyBtn.disabled = true;
                }
                metaLine.style.color = isErr ? 'var(--md-sys-error,#b3261e)' : 'var(--md-sys-on-surface-variant,#666)';
                if (kind === 'model') {
                    content.querySelectorAll('[data-acp-remote-tag]').forEach(node => node.remove());
                    if (state?.currentModelId) {
                        content.querySelectorAll('.model-picker-row[data-model]').forEach(row => {
                            if (row.getAttribute('data-profile-id') === targetProfile.id
                                && row.getAttribute('data-model') === state.currentModelId) {
                                const tag = makeModalEl('span', '', '远端当前');
                                tag.dataset.acpRemoteTag = '1';
                                tag.style.cssText = 'font-size:11px;padding:1px 6px;border-radius:999px;background:var(--md-sys-primary-container,#e3effd);color:var(--md-sys-on-primary-container,#0842a0);margin-right:4px';
                                const main = row.querySelector('.model-picker-main');
                                (main ? main.nextSibling ? row.insertBefore(tag, main.nextSibling) : row.append(tag) : row.append(tag));
                            }
                        });
                    }
                } else if (kind === 'reasoning') {
                    content.querySelectorAll('[data-acp-remote-tag]').forEach(node => node.remove());
                    const exactToken = state?.currentThoughtLevel
                        ? (root.aiReasoningPure?.toRouteDepthToken?.(state.currentThoughtLevel, '') || state.mappedReasoningDepth)
                        : state?.mappedReasoningDepth;
                    if (exactToken || state?.mappedReasoningDepth) {
                        const buttons = Array.from(content.querySelectorAll('.ai-reasoning-menu-item'));
                        const targetBtn = buttons.find(btn => btn.dataset?.reasoningValue === exactToken)
                            || (state?.mappedReasoningDepth ? content.querySelector(`.ai-reasoning-menu-item.is-${state.mappedReasoningDepth}`) : null);
                        if (targetBtn) {
                            const tag = makeModalEl('span', '', '远端当前');
                            tag.dataset.acpRemoteTag = '1';
                            tag.style.cssText = 'font-size:11px;padding:1px 6px;border-radius:999px;background:var(--md-sys-primary-container,#e3effd);color:var(--md-sys-on-primary-container,#0842a0);margin-left:auto';
                            targetBtn.append(tag);
                        }
                    }
                }
            };

            const doRefresh = async manual => {
                if (!isAttached()) return;
                refreshBtn.disabled = true;
                const cached = this.getCachedRemoteState(targetProfile.id);
                renderState(cached, '正在实时读取远端模型与思考等级…');
                try {
                    const fresh = await this.fetchRemoteState({ profileId: targetProfile.id, taskId });
                    pickerLastRefreshAt.set(targetProfile.id, Date.now());
                    if (!isAttached()) return;
                    if (kind === 'model' && fresh.modelsChanged) root.advicePanel?.refreshOpenAdviceModelPicker?.call(panel);
                    renderState(fresh, '已实时同步远端状态');
                } catch (err) {
                    if (!isAttached()) return;
                    renderState(this.getCachedRemoteState(targetProfile.id), `刷新失败：${err?.message || err}`, true);
                    if (manual) root.toast?.show?.(`远端状态刷新失败：${err?.message || err}`, 'error');
                } finally {
                    if (isAttached()) refreshBtn.disabled = false;
                }
            };

            refreshBtn.addEventListener('click', () => doRefresh(true));
            applyBtn.addEventListener('click', async () => {
                if (!isAttached()) return;
                const latest = this.getCachedRemoteState(targetProfile.id);
                if (!latest) return;
                applyBtn.disabled = true;
                try {
                    await this.applyRemoteStateToRoute(latest, taskId);
                    if (!isAttached()) return;
                    root.toast?.show?.('已同步为远端当前模型与思考等级', 'success');
                    if (kind === 'model') panel?.closeAdviceModelPicker?.();
                    else renderState(latest, '已同步到本地教练面板');
                } finally {
                    if (isAttached()) applyBtn.disabled = false;
                }
            });

            const onRemotePush = ev => {
                if (!isAttached()) {
                    root.removeEventListener?.('acp:remote-state', onRemotePush);
                    return;
                }
                if (ev?.detail?.profileId === targetProfile.id) {
                    renderState(ev.detail, '远端实时推送更新');
                }
            };
            root.addEventListener?.('acp:remote-state', onRemotePush, { signal });

            const cachedNow = this.getCachedRemoteState(targetProfile.id);
            renderState(cachedNow);
            const lastAt = pickerLastRefreshAt.get(targetProfile.id) || 0;
            // The reasoning menu opens from the local snapshot. Its refresh button
            // remains the explicit way to fetch remote capabilities.
            if (kind === 'model' && (!cachedNow || Date.now() - lastAt > 3000)) {
                pickerLastRefreshAt.set(targetProfile.id, Date.now());
                doRefresh(false);
            }
        },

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
                if (urlCap) urlCap.textContent = isAcp ? '远程 ACP 地址 (https:// 或 wss://)' : 'Base URL';
                if (keyCap) keyCap.textContent = isAcp ? '鉴权 Token（可选）' : 'API Key';
                baseUrl.input.placeholder = isAcp ? 'https://your-domain.com/acp 或 wss://...' : '';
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
                onReasoningDispatch: opts.onReasoningDispatch,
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
            onReasoningDispatch = null,
            signal = null
        } = {}) {
            const P = proto();
            const profileId = String(effective.profileId || '').trim();
            const conn = await getWarmConnection({
                profileId,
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
            recordRemoteState(profileId, conn.initResult, sessionResult, conn.transport);

            const target = String(effective.modelId || effective.model || '').trim();
            const requestedDepth = String(effective.reasoningDepth || 'auto').trim().toLowerCase();
            const needsModel = target && target !== 'acp-default';
            let current = P.extractAcpRemoteState(conn.initResult, sessionResult);
            const modelSwitches = P.resolveAcpModelSwitchCalls(sessionResult, target, 'auto');
            const rejectDepth = () => Object.assign(new Error('ACP 未确认所选模型支持该思考档位，请选择供应商默认'), { code: 'AI_REASONING_UNSUPPORTED' });
            if (needsModel && current.currentModelId !== target && modelSwitches.length === 0) {
                throw Object.assign(new Error('ACP 无法确认所选模型，不发送提问'), { code: 'AI_MODEL_UNCONFIRMED' });
            }
            for (const call of modelSwitches) {
                // Never reuse thinking options returned for the previous model.
                const selected = await conn.request(call.method, { sessionId, ...call.params }, signal);
                current = P.extractAcpRemoteState(conn.initResult, selected || {});
                if (selected?.configOptions || selected?.models) recordRemoteState(profileId, conn.initResult, selected, conn.transport);
                if (current.currentModelId && needsModel && current.currentModelId !== target) {
                    throw Object.assign(new Error('ACP 未切换到所选模型，不发送提问'), { code: 'AI_MODEL_UNCONFIRMED' });
                }
            }
            let parameterSent = false;
            let confirmedDepth = null;
            if (requestedDepth !== 'auto') {
                if (!current.currentModelId || (needsModel && current.currentModelId !== target) || !current.thoughtConfigId) throw rejectDepth();
                const wanted = requestedDepth.replace(/^custom:/, '');
                const levels = current.thoughtLevels || [];
                const choice = levels.find(item => item.value.toLowerCase() === wanted)
                    || (!requestedDepth.startsWith('custom:') && levels.find(item => P.mapAcpThoughtToReasoningDepth(item.value) === wanted));
                if (!choice) throw rejectDepth();
                const currentValue = choice.value;
                if (current.currentThoughtLevel !== currentValue) {
                    const updated = await conn.request('session/set_config_option', { sessionId, configId: current.thoughtConfigId, value: currentValue }, signal);
                    const acknowledged = P.extractAcpRemoteState(conn.initResult, updated || {});
                    if (acknowledged.currentThoughtLevel !== currentValue || (acknowledged.currentModelId && acknowledged.currentModelId !== current.currentModelId)) throw rejectDepth();
                    recordRemoteState(profileId, conn.initResult, updated, conn.transport);
                    parameterSent = true;
                }
                confirmedDepth = requestedDepth;
            }
            onReasoningDispatch?.({ requestedDepth, parameterSent, sentDepth: parameterSent ? requestedDepth : null, confirmedDepth });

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
                } else if (upd.kind === 'config') {
                    const nextState = recordRemoteState(profileId, conn.initResult, { configOptions: upd.configOptions }, conn.transport);
                    if (typeof onProgress === 'function') {
                        onProgress({ stage: 'config', state: nextState });
                    }
                    try {
                        const EventCtor = root.CustomEvent || globalThis.CustomEvent;
                        if (typeof EventCtor === 'function') {
                            root.dispatchEvent?.(new EventCtor('advice:render-state'));
                        }
                    } catch {}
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
