import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectKnipBrowserEntries } from './collect-knip-browser-entries.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.join(root, '.tmp', 'audit-unused');
const knipPath = path.join(root, 'node_modules', 'knip');
const knipMeta = JSON.parse(readFileSync(path.join(knipPath, 'package.json'), 'utf8'));
const knipBin = typeof knipMeta.bin === 'string' ? knipMeta.bin : knipMeta.bin.knip;

function readReport(args, label) {
    const stdout = execFileSync(process.execPath, args, {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'inherit']
    });
    try {
        return JSON.parse(stdout);
    } catch (cause) {
        throw new Error(label + ' did not emit a JSON report', { cause });
    }
}

const code = readReport([path.join(knipPath, knipBin), '--config', 'scripts/knip.config.mjs', '--include', 'files,exports,types',
    '--reporter', 'json', '--no-exit-code', '--no-progress'], 'Knip');
const styles = readReport(['scripts/audit-unused-css.mjs', '--json'], 'PurgeCSS');
if (!Array.isArray(code.issues) || !styles.summary ||
    !['staticCandidateCount', 'runtimeReviewCount', 'unregisteredCssFiles'].every(key => Number.isInteger(styles.summary[key]))) {
    throw new TypeError('Unexpected scanner report schema.');
}

const exists = (name) => existsSync(path.join(root, name));
const sourceCache = new Map();
const readScript = (name) => {
    if (/^(?:lib|assets)\//.test(name)) return undefined;
    if (!sourceCache.has(name)) sourceCache.set(name, readFileSync(path.join(root, name), 'utf8'));
    return sourceCache.get(name);
};
const indexHtml = readScript('index.html');
const serviceWorker = readScript('sw.js');
const appLoader = new Set(collectKnipBrowserEntries(indexHtml, serviceWorker, exists, { readScript, includeOffline: false }));
const offlineAlso = collectKnipBrowserEntries(indexHtml, serviceWorker, exists, { readScript });
const loaderEvidence = {
    caveat: 'Extra roots discovered via offline manifests; ordinary imports are not compared here, so this is not proof a file is unused.',
    appLoaderRoots: [...appLoader],
    extraRootsFromOfflineManifest: offlineAlso.filter(name => !appLoader.has(name))
};

mkdirSync(output, { recursive: true });
for (const [name, report] of [['knip.json', code], ['purgecss.json', styles], ['browser-entry-roots.json', loaderEvidence]]) {
    writeFileSync(path.join(output, name), JSON.stringify(report, null, 2) + '\n', 'utf8');
}

const exportsCount = code.issues.reduce((total, issue) => total + (issue.exports?.length ?? 0), 0);
const typesCount = code.issues.reduce((total, issue) => total + (issue.types?.length ?? 0), 0);
const filesCount = code.issues.reduce((total, issue) => total + (issue.files?.length ?? 0), 0);
console.log('Knip candidates: ' + filesCount + ' files, ' + exportsCount + ' exports, ' + typesCount + ' types.');
console.log('PurgeCSS candidates: ' + styles.summary.staticCandidateCount + ' static, ' +
    styles.summary.runtimeReviewCount + ' need runtime review; ' + styles.summary.unregisteredCssFiles + ' unregistered files.');
console.log('Report only: .tmp/audit-unused/{knip,purgecss,browser-entry-roots}.json.');
