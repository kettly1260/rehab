import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Production exclusions are explicit: Knip identifies candidates; it does not prove
// that a browser, classic script, worker or legacy migration cannot reach a file.
export const testOnlyFiles = new Set([
    'advice-stream-renderer-pure.mjs',
    'ai-store-pure.mjs',
    'error-bus-pure.js',
    'pr-tracker-pure.mjs',
    'src/features/plan-studio/move.js',
    'src/features/records/training-goal-completions.js',
    'storage/idb-collections-pure.js',
    'storage/migrate-pure.js',
    'storage/recovery-domains.js',
    'workout-wakelock-pure.js'
]);

export const retiredBrowserAssets = new Set(['lib/virtual-core.umd.js', 'lib/virtual-core.iife.js']);

const roots = ['assets', 'css-src', 'i18n', 'lib', 'src', 'storage'];
const required = [
    'index.html', 'manifest.json', 'sw.js', 'build/generated.css',
    'lib/flexsearch.light.js', 'src/app/bootstrap.js'
];

export async function prepareWebRelease(root, output) {
    if (existsSync(output)) throw new Error('Release output must be a new directory: ' + output);
    const manifest = new Set(['index.html', 'manifest.json', 'build/generated.css']);
    async function visit(relative) {
        for (const entry of await readdir(path.join(root, relative), {withFileTypes: true})) {
            const id = relative ? relative + '/' + entry.name : entry.name;
            if (entry.name.startsWith('.') || testOnlyFiles.has(id) || retiredBrowserAssets.has(id)) continue;
            if (!relative && !/\.(?:js|mjs|ico)$/.test(id)) continue;
            if (entry.isSymbolicLink()) throw new Error('Unexpected symlink in release inputs: ' + id);
            if (entry.isDirectory() && relative) await visit(id);
            else if (entry.isFile() && (relative || /\.(?:js|mjs|ico)$/.test(id))) manifest.add(id);
        }
    }
    await visit('');
    for (const dir of roots) await visit(dir);
    for (const id of required) if (!manifest.has(id) || !existsSync(path.join(root,id))) {
        throw new Error('Release input missing: ' + id);
    }
    const sw = await readFile(path.join(root, 'sw.js'), 'utf8');
    for (const [, entries] of sw.matchAll(/const\s+(?:ASSETS|RUNTIME_CACHE_FIRST_ASSETS|OFFLINE_ESSENTIAL_ASSETS)\s*=\s*(?:new Set\()?\[([\s\S]*?)\]/g)) {
        for (const [, raw] of entries.matchAll(/['"]([^'"\r\n]+)['"]/g)) {
            if (raw.startsWith('https://') || raw === './' || raw === '/') continue;
            const id = raw.replace(/^\.\//, '').split(/[?#]/)[0];
            if (!manifest.has(id)) throw new Error('Service worker asset excluded or missing: ' + raw);
        }
    }
    const html = await readFile(path.join(root,'index.html'), 'utf8');
    if (/\blib\/virtual-core\.(?:umd|iife)\b/.test(html)) {
        throw new Error('Retired virtual-core dependency still appears in the browser entry');
    }
    await mkdir(output, {recursive: false});
    for (const id of [...manifest].sort()) {
        const dest = path.join(output,id);
        await mkdir(path.dirname(dest), {recursive: true});
        await cp(path.join(root,id),dest,{errorOnExist:true,force:false});
    }
    await writeFile(path.join(output,'.nojekyll'), '');
    return manifest.size;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const output = process.argv[2];
    if (!output || process.argv.length !== 3) throw new Error('Usage: node scripts/prepare-web-release.mjs <new-output-directory>');
    const root = fileURLToPath(new URL('..', import.meta.url));
    console.log('Web release: ' + await prepareWebRelease(root,path.resolve(output)) + ' files plus .nojekyll');
}
