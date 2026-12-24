import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareWebRelease } from '../../scripts/prepare-web-release.mjs';

// Development only. Keep the private Python service and vendored adapters
// out of the static web release. The given port matches the browser allowlist.
const root = fileURLToPath(new URL('../..', import.meta.url));
const bridge = fileURLToPath(new URL('./rehab_local_search.py', import.meta.url));
const supportedPorts = new Set(['18773', '18782']);
let port = '18773', buildOnly = false;
for (const [i, arg] of process.argv.slice(2).entries()) {
    const prev = process.argv[i + 1];
    if (prev === '--port') {
        if (!supportedPorts.has(arg)) throw new Error('Use localhost preview port 18773 or 18782.');
        port = arg;
    } else if (arg === '--build-only') buildOnly = true;
    else if (arg !== '--port' || !process.argv[i + 3]) {
        throw new Error('Usage: node tools/local-search/start-preview.mjs [--port 18773|18782] [--build-only]');
    }
}

const parent = path.join(root, '.tmp');
await mkdir(parent, { recursive: true });
const stage = await mkdtemp(path.join(parent, 'coach-search-preview-'));
const app = path.join(stage, 'app');
const count = await prepareWebRelease(root, app);
const hash = createHash('sha256');
async function hashTree(dir = '') {
    for (const item of (await readdir(path.join(app, dir), { withFileTypes: true })).sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
        const rel = dir ? dir + '/' + item.name : item.name;
        if (item.isDirectory()) await hashTree(rel);
        else if (item.isFile()) {
            hash.update(rel + '\0');
            hash.update(createHash('sha256').update(await readFile(path.join(app, rel))).digest());
        } else throw new Error('Unexpected staged preview entry: ' + rel);
    }
}
await hashTree();
const previewRevision = hash.digest('hex');
const id = previewRevision.slice(0, 16);
// Preview builds share the published version and can replace an earlier build
// at the same origin. Change the staged worker bytes so the ordinary update
// flow refreshes its precache without clearing the user's site data.
const worker = path.join(app, 'sw.js');
const workerText = await readFile(worker, 'utf8');
const revision = /const CACHE_ASSET_REVISION = ['"][a-f0-9]{64}['"]/;
if (!revision.test(workerText)) throw new Error('Cannot stamp the preview service worker revision.');
await writeFile(worker, workerText.replace(revision, "const CACHE_ASSET_REVISION = '" + previewRevision + "'"));
console.log(JSON.stringify({ app, id, count, url: 'http://127.0.0.1:' + port + '/index.html?preview=' + id + '#/ai-coach' }));

if (!buildOnly) {
    const preferred = process.env.REHAB_PREVIEW_PYTHON;
    const candidates = preferred ? [preferred] : process.platform === 'win32' ? ['python', 'py'] : ['python3'];
    const chosen = candidates.find(command => {
        const probe = spawnSync(command, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'],
            { timeout: 5000, stdio: 'ignore', windowsHide: true });
        return probe.status === 0;
    });
    if (!chosen) throw new Error('Python 3.10+ is required for the local search preview.');
    const child = spawn(chosen, [bridge, '--directory', app, '--port', String(port), '--node', process.execPath],
        { stdio: 'inherit', windowsHide: true });
    child.once('error', error => { console.error(error.message); process.exitCode = 1; });
    child.once('exit', code => { process.exitCode = code ?? 1; });
    for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => child.kill());
}
