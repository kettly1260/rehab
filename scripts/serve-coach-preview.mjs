import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mime = new Map([
    ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
    ['.mjs', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
    ['.svg', 'image/svg+xml'], ['.woff2', 'font/woff2'], ['.png', 'image/png'],
    ['.ico', 'image/x-icon'], ['.json', 'application/json']
]);

async function previewFingerprint(root) {
    const hash = createHash('sha256');
    async function walk(dir) {
        const entries = await readdir(path.join(root, dir), { withFileTypes: true });
        entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
        for (const entry of entries) {
            const rel = dir ? dir + '/' + entry.name : entry.name;
            const file = path.join(root, rel);
            if (entry.isDirectory()) await walk(rel);
            else if (entry.isFile()) {
                hash.update(rel + '\0');
                hash.update(createHash('sha256').update(await readFile(file)).digest());
            } else throw new Error('Unexpected staged preview entry: ' + rel);
        }
    }
    await walk('');
    return hash.digest('hex').slice(0, 16);
}

// Only packed static assets are served. Never use the formal origin or a prior preview port.
export async function startCoachPreview(staged) {
    const root = await realpath(staged);
    const id = await previewFingerprint(root);
    let networkEnabled = true;
    const requests = [];
    const server = createServer(async (req, res) => {
        if (!networkEnabled) { req.socket.destroy(); return; }
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        requests.push(url.pathname + url.search);
        try {
            if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
            const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname).slice(1);
            const file = path.resolve(root, rel);
            const fromRoot = path.relative(root, file);
            if (!fromRoot || fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) {
                res.writeHead(404).end(); return;
            }
            const info = await stat(file);
            if (!info.isFile()) { res.writeHead(404).end(); return; }
            res.writeHead(200, {
                'Content-Type': mime.get(path.extname(file)) || 'application/octet-stream',
                'Cache-Control': 'no-store',
                'Content-Length': info.size
            });
            if (req.method === 'HEAD') res.end();
            else createReadStream(file).pipe(res);
        } catch { res.writeHead(404).end(); }
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(undefined));
    });
    const listening = server.address();
    if (!listening || typeof listening === 'string') throw new Error('Preview did not bind to a loopback TCP port');
    const origin = 'http://127.0.0.1:' + listening.port;
    return {
        id, origin, requests,
        url: route => origin + '/index.html?preview=' + id + '#/' + route,
        disconnect() { networkEnabled = false; server.closeAllConnections(); },
        close: () => new Promise(resolve => server.close(resolve))
    };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/serve-coach-preview.mjs <fresh-packed-dir>');
    const preview = await startCoachPreview(process.argv[2]);
    console.log(preview.url('today'));
}
