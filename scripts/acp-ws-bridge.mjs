// @ts-nocheck
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { decodeAcpTokenSubprotocol } from '../acp-protocol-pure.mjs';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function sha256Equal(a, b) {
    const da = crypto.createHash('sha256').update(String(a || ''), 'utf8').digest();
    const db = crypto.createHash('sha256').update(String(b || ''), 'utf8').digest();
    return crypto.timingSafeEqual(da, db);
}

function encodeWsFrame(opcode, payloadBuf = Buffer.alloc(0)) {
    const len = payloadBuf.length;
    let header;
    if (len < 126) {
        header = Buffer.allocUnsafe(2);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = len;
    } else if (len < 65536) {
        header = Buffer.allocUnsafe(4);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = 126;
        header.writeUInt16BE(len, 2);
    } else {
        header = Buffer.allocUnsafe(10);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = 127;
        header.writeBigUInt64BE(BigInt(len), 2);
    }
    return Buffer.concat([header, payloadBuf]);
}

function encodeTextFrame(text) {
    return encodeWsFrame(0x1, Buffer.from(String(text || ''), 'utf8'));
}

function tryConsumeWsFrame(buffer) {
    if (buffer.length < 2) return null;
    const b0 = buffer[0];
    const b1 = buffer[1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let offset = 2;

    if (len === 126) {
        if (buffer.length < offset + 2) return null;
        len = buffer.readUInt16BE(offset);
        offset += 2;
    } else if (len === 127) {
        if (buffer.length < offset + 8) return null;
        const bigLen = buffer.readBigUInt64BE(offset);
        if (bigLen > BigInt(16 * 1024 * 1024)) {
            throw new Error('WebSocket frame too large');
        }
        len = Number(bigLen);
        offset += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (buffer.length < offset + maskLen + len) return null;

    let payload = buffer.subarray(offset + maskLen, offset + maskLen + len);
    if (masked) {
        const mask = buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i += 1) {
            unmasked[i] = payload[i] ^ mask[i & 3];
        }
        payload = unmasked;
    }

    return {
        fin,
        opcode,
        payload,
        rest: buffer.subarray(offset + maskLen + len)
    };
}

function extractCandidateToken(req, requestUrl) {
    const subprotoToken = decodeAcpTokenSubprotocol(req.headers['sec-websocket-protocol'] || '');
    if (subprotoToken) return subprotoToken;
    const auth = String(req.headers.authorization || '').trim();
    if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
    return String(requestUrl.searchParams.get('token') || '').trim();
}

function normalizePath(rawPath) {
    const clean = String(rawPath || '/acp').trim();
    const withLeading = clean.startsWith('/') ? clean : `/${clean}`;
    return withLeading.length > 1 ? withLeading.replace(/\/+$/, '') : withLeading;
}

export function createAcpBridgeServer(options = {}) {
    const host = String(options.host || '127.0.0.1');
    const port = Number.isFinite(Number(options.port)) ? Number(options.port) : 8787;
    const endpointPath = normalizePath(options.path || '/acp');
    const token = String(options.token || '');
    const command = String(options.command || 'agy');
    const args = Array.isArray(options.args)
        ? options.args.map(String)
        : String(options.args || 'acp').split(/[\s,]+/).filter(Boolean);
    const cwd = String(options.cwd || process.cwd());
    const pingIntervalMs = Number.isFinite(Number(options.pingIntervalMs)) ? Number(options.pingIntervalMs) : 25000;
    const activeSockets = new Set();

    const server = http.createServer((req, res) => {
        const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }
        if (req.method === 'GET' && url.pathname === '/healthz') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                ok: true,
                protocol: 'acp-ws-bridge',
                path: endpointPath,
                command,
                args,
                cwd,
                authRequired: Boolean(token),
                activeConnections: activeSockets.size
            }));
            return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Not Found' }));
    });

    server.on('upgrade', (req, socket) => {
        const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        const pathname = normalizePath(requestUrl.pathname);
        if (pathname !== endpointPath && pathname !== '/') {
            socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
            socket.destroy();
            return;
        }

        if (token) {
            const candidate = extractCandidateToken(req, requestUrl);
            if (!candidate || !sha256Equal(candidate, token)) {
                socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
                socket.destroy();
                return;
            }
        }

        const wsKey = String(req.headers['sec-websocket-key'] || '').trim();
        if (!wsKey) {
            socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
            socket.destroy();
            return;
        }

        const acceptKey = crypto.createHash('sha1').update(wsKey + WS_GUID, 'utf8').digest('base64');
        const offered = String(req.headers['sec-websocket-protocol'] || '')
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);
        const headers = [
            'HTTP/1.1 101 Switching Protocols',
            'Upgrade: websocket',
            'Connection: Upgrade',
            `Sec-WebSocket-Accept: ${acceptKey}`
        ];
        if (offered.includes('acp.jsonrpc.v1')) {
            headers.push('Sec-WebSocket-Protocol: acp.jsonrpc.v1');
        }
        headers.push('', '');
        socket.write(headers.join('\r\n'));

        activeSockets.add(socket);
        const useShell = process.platform === 'win32' && !/\.(exe|js|mjs|cjs)$/i.test(command);
        const child = spawn(command, args, {
            cwd,
            stdio: ['pipe', 'pipe', 'pipe'],
            env: process.env,
            windowsHide: true,
            shell: useShell
        });

        let closed = false;
        let rxBuffer = Buffer.alloc(0);
        let textChunks = [];
        const pingTimer = pingIntervalMs > 0
            ? setInterval(() => {
                if (!closed && !socket.destroyed) {
                    try { socket.write(encodeWsFrame(0x9)); } catch {}
                }
            }, pingIntervalMs)
            : null;
        if (pingTimer?.unref) pingTimer.unref();

        const rl = child.stdout
            ? readline.createInterface({ input: child.stdout, crlfDelay: Infinity })
            : null;

        const teardown = (closeCode = 1000, closeReason = '') => {
            if (closed) return;
            closed = true;
            activeSockets.delete(socket);
            if (pingTimer) clearInterval(pingTimer);
            try { rl?.close(); } catch {}
            if (!socket.destroyed) {
                try {
                    const reasonBuf = Buffer.from(String(closeReason || '').slice(0, 120), 'utf8');
                    const closePayload = Buffer.allocUnsafe(2 + reasonBuf.length);
                    closePayload.writeUInt16BE(closeCode, 0);
                    reasonBuf.copy(closePayload, 2);
                    socket.write(encodeWsFrame(0x8, closePayload));
                } catch {}
                try { socket.end(); } catch {}
            }
            if (!child.killed) {
                try { child.kill(); } catch {}
            }
        };

        child.on('error', err => {
            if (!socket.destroyed) {
                try {
                    const errFrame = JSON.stringify({
                        jsonrpc: '2.0',
                        id: null,
                        error: { code: -32000, message: `Failed to spawn ACP command "${command}": ${err.message}` }
                    });
                    socket.write(encodeTextFrame(errFrame));
                } catch {}
            }
            teardown(1011, 'Failed to spawn ACP command');
        });

        child.on('exit', () => teardown(1000, 'ACP process exited'));

        rl?.on('line', line => {
            const clean = String(line || '').trim();
            if (!clean || closed || socket.destroyed) return;
            try {
                socket.write(encodeTextFrame(clean));
            } catch {
                teardown(1011, 'Socket write failed');
            }
        });

        child.stderr?.on('data', chunk => {
            if (options.quiet !== true) {
                process.stderr.write(`[acp-bridge:${command}] ${String(chunk)}`);
            }
        });

        socket.on('data', chunk => {
            rxBuffer = Buffer.concat([rxBuffer, chunk]);
            try {
                let frame;
                while ((frame = tryConsumeWsFrame(rxBuffer)) !== null) {
                    rxBuffer = frame.rest;
                    if (frame.opcode === 0x8) {
                        teardown(1000, 'Client closed');
                        return;
                    }
                    if (frame.opcode === 0x9) {
                        if (!closed && !socket.destroyed) socket.write(encodeWsFrame(0xA, frame.payload));
                        continue;
                    }
                    if (frame.opcode === 0xA) continue;
                    if (frame.opcode === 0x1 || frame.opcode === 0x0) {
                        textChunks.push(frame.payload);
                        if (frame.fin) {
                            const fullText = Buffer.concat(textChunks).toString('utf8');
                            textChunks = [];
                            if (fullText.trim() && child.stdin && !child.stdin.destroyed) {
                                child.stdin.write(`${fullText.replace(/\r?\n/g, ' ')}\n`);
                            }
                        }
                    }
                }
            } catch {
                teardown(1009, 'Frame error');
            }
        });

        socket.on('close', () => teardown(1000, 'Socket closed'));
        socket.on('error', () => teardown(1011, 'Socket error'));
    });

    return {
        server,
        listen() {
            return new Promise((resolve, reject) => {
                server.once('error', reject);
                server.listen(port, host, () => {
                    server.removeListener('error', reject);
                    const addr = server.address();
                    resolve({
                        host: typeof addr === 'object' && addr ? addr.address : host,
                        port: typeof addr === 'object' && addr ? addr.port : port,
                        path: endpointPath
                    });
                });
            });
        },
        close() {
            for (const sock of activeSockets) {
                try { sock.destroy(); } catch {}
            }
            activeSockets.clear();
            return new Promise(resolve => server.close(() => resolve()));
        }
    };
}

function parseCliArgs(argv = []) {
    const out = {
        host: process.env.ACP_BRIDGE_HOST || '127.0.0.1',
        port: Number(process.env.ACP_BRIDGE_PORT || 8787),
        path: process.env.ACP_BRIDGE_PATH || '/acp',
        token: process.env.ACP_BRIDGE_TOKEN || '',
        command: process.env.ACP_COMMAND || 'agy',
        args: process.env.ACP_ARGS || 'acp',
        cwd: process.env.ACP_CWD || process.cwd(),
        help: false
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') out.help = true;
        else if (arg === '--host' && argv[i + 1]) out.host = argv[++i];
        else if (arg === '--port' && argv[i + 1]) out.port = Number(argv[++i]);
        else if (arg === '--path' && argv[i + 1]) out.path = argv[++i];
        else if (arg === '--token' && argv[i + 1]) out.token = argv[++i];
        else if (arg === '--cmd' && argv[i + 1]) out.command = argv[++i];
        else if (arg === '--args' && argv[i + 1]) out.args = argv[++i];
        else if (arg === '--cwd' && argv[i + 1]) out.cwd = argv[++i];
    }
    return out;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.help) {
        console.log([
            'Antigravity ACP WebSocket Pure Bridge (WebSocket <-> agy acp stdio)',
            '',
            'Usage:',
            '  node scripts/acp-ws-bridge.mjs [options]',
            '',
            'Options:',
            '  --host <addr>    Bind host (default: 127.0.0.1)',
            '  --port <port>    Bind port (default: 8787)',
            '  --path <path>    WebSocket path (default: /acp)',
            '  --token <secret> Auth token (recommended for remote access)',
            '  --cmd <bin>      ACP command binary (default: agy)',
            '  --args <args>    ACP command args (default: acp)',
            '  --cwd <dir>      Remote agent workspace directory (default: cwd)',
            '',
            'Examples:',
            '  # Local dev: ws://127.0.0.1:8787/acp',
            '  node scripts/acp-ws-bridge.mjs --token my-secret-token',
            '',
            '  # Remote HTTPS PWA (expose via Tailscale Serve / Cloudflare Tunnel -> wss://...):',
            '  tailscale serve --bg http://127.0.0.1:8787'
        ].join('\n'));
        process.exit(0);
    }

    const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(opts.host);
    if (!isLoopback && !opts.token) {
        console.warn('[acp-ws-bridge] WARNING: Binding non-loopback host without --token is insecure!');
    }

    const bridge = createAcpBridgeServer(opts);
    const info = await bridge.listen();
    console.log(`[acp-ws-bridge] listening on ws://${info.host}:${info.port}${info.path}`);
    console.log(`[acp-ws-bridge] health check: http://${info.host}:${info.port}/healthz`);
    console.log(`[acp-ws-bridge] target command: ${opts.command} ${opts.args} (cwd=${opts.cwd})`);
    const shutdown = () => {
        bridge.close().then(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}
