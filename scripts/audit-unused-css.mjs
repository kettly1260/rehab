import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PurgeCSS } from 'purgecss';
import { cssFiles, lazyCssFiles } from './css-sections.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const APP_DIRS = ['src', 'storage', 'i18n'];
const SCRIPT = /\.(?:jsx?|mjs|cjs|tsx?)$/i;
const markup = /\.(?:html?|svg)$/i;
const sourceFile = (name) => (SCRIPT.test(name) && !/\.d\.ts$/i.test(name)) || markup.test(name);
const ignored = (name) => name.startsWith('.') || /^(?:node_modules|build|dist|coverage|test|tests|__tests__|fixtures|docs|prototypes)$/i.test(name);
const byPath = (a, b) => a.localeCompare(b, 'en');
const rel = (root, p) => path.relative(root, p).split(path.sep).join('/');

async function walk(root, dir, output, optional) {
    let entries;
    try {
        entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
        if (optional && error.code === 'ENOENT') return;
        throw error;
    }
    for (const entry of entries) {
        const name = entry.name;
        if (ignored(name)) continue;
        const target = path.join(dir, name);
        if (entry.isDirectory()) await walk(root, target, output, false);
        else if (entry.isFile() && (sourceFile(name) || (rel(root, target).startsWith('i18n/') && /\.json$/i.test(name)))) {
            output.push(target);
        }
    }
}

async function appContent(root) {
    const local = await readdir(root, { withFileTypes: true });
    const files = local
        .filter((entry) => entry.isFile() && !ignored(entry.name) && sourceFile(entry.name))
        .map((entry) => path.join(root, entry.name));
    for (const dir of APP_DIRS) await walk(root, path.join(root, dir), files, true);
    return files.sort(byPath);
}

// PurgeCSS cannot know the completed value of a template or concatenation.
// Preserve that uncertainty in a separate review bucket, not a global safelist.
function dynamicPrefixes(content) {
    const prefixes = new Set();
    for (const [, prefix] of content.matchAll(/\b([A-Za-z][\w-]{0,}-)\$\{/g)) prefixes.add(prefix);
    for (const [, , prefix] of content.matchAll(/(['"\x60])([A-Za-z][\w-]{0,}-)\1\s*\+/g)) prefixes.add(prefix);
    return [...prefixes].sort(byPath);
}

const datasetTokens = (content) => [...content.matchAll(/\.dataset(?:\?\.|\.)([A-Za-z_$][\w$]*)/g)]
    .map((m) => 'data-' + m[1].replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()));

function classify(selector, prefixes) {
    const selectorTokens = [...selector.matchAll(/[.#]([\w-]+)/g)].map((m) => m[1]);
    if (selectorTokens.some((token) => prefixes.some((prefix) => token.startsWith(prefix) && token.length > prefix.length))) {
        return 'dynamic-class-prefix';
    }
    if (/\[\s*(?:data-[\w-]+|aria-[\w-]+|role|class|id)(?=[\s~|^$*=\]])/i.test(selector)
        || /:(?:has|checked|disabled|enabled|open|popover-open|focus(?:-visible|-within)?|target|hover|active|user-invalid)\b/i.test(selector)) {
        return 'runtime-state';
    }
    return null;
}

/** Read inputs once and return an audit. Never write PurgeCSS's transformed stylesheet. */
export async function auditUnusedCss({ root = ROOT, eager = cssFiles, lazy = lazyCssFiles } = {}) {
    const contentPaths = await appContent(root);
    if (!contentPaths.some((file) => rel(root, file) === 'index.html')) {
        throw new Error('Expected index.html in the frontend source root');
    }
    const content = (await Promise.all(contentPaths.map((file) => readFile(file, 'utf8')))).join('\n');
    const prefixes = dynamicPrefixes(content);
    /** @type {Map<string, 'eager' | 'lazy'>} */
    const registered = new Map();
    for (const name of eager) registered.set(name, 'eager');
    for (const name of lazy) if (!registered.has(name)) registered.set(name, 'lazy');
    const registry = [...registered];
    const cssDir = path.join(root, 'css-src');
    const seen = await readdir(cssDir, { withFileTypes: true });
    const unregisteredCssFiles = seen
        .filter((entry) => entry.isFile() && /\.css$/i.test(entry.name) && !registered.has(entry.name))
        .map((entry) => 'css-src/' + entry.name)
        .sort(byPath);
    const inputs = await Promise.all(registry.map(async ([name]) => ({
        name: 'css-src/' + name,
        raw: await readFile(path.join(cssDir, name), 'utf8')
    })));
    const results = await new PurgeCSS().purge({
        content: [{ raw: content + '\n' + datasetTokens(content).join('\n'), extension: 'html' }],
        css: inputs,
        defaultExtractor: (source) => source.match(/[\w-]+/g) ?? [],
        rejected: true,
        fontFace: false,
        keyframes: false,
        variables: false
    });
    const files = results.map(({ file, rejected }, i) => {
        const staticCandidates = [];
        const runtimeReview = [];
        for (const selector of [...new Set((rejected ?? []).map((item) => item.trim()).filter(Boolean))].sort(byPath)) {
            const reason = classify(selector, prefixes);
            if (reason) runtimeReview.push({ selector, reason });
            else staticCandidates.push(selector);
        }
        return { file: file ?? inputs[i].name, registry: registry[i][1], staticCandidates, runtimeReview };
    }).filter((file) => file.staticCandidates.length || file.runtimeReview.length);
    return {
        schemaVersion: 1,
        reportOnly: true,
        summary: {
            sourceFiles: contentPaths.length,
            registeredCssFiles: registry.length,
            unregisteredCssFiles: unregisteredCssFiles.length,
            staticCandidateCount: files.reduce((total, file) => total + file.staticCandidates.length, 0),
            runtimeReviewCount: files.reduce((total, file) => total + file.runtimeReview.length, 0)
        },
        unregisteredCssFiles,
        files
    };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    if (process.argv.slice(2).some((arg) => arg !== '--json')) throw new Error('Usage: audit-unused-css.mjs [--json]');
    const report = await auditUnusedCss();
    if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
    else {
        const s = report.summary;
        console.log('PurgeCSS audit (report only; no deletion; all candidates need review):');
        console.log(s.sourceFiles + ' markup/code files, ' + s.registeredCssFiles + ' registered CSS files');
        console.log(s.staticCandidateCount + ' static candidates, ' + s.runtimeReviewCount + ' runtime-review candidates');
        for (const file of report.unregisteredCssFiles) console.log('Unregistered: ' + file);
        for (const { file, registry, staticCandidates, runtimeReview } of report.files) {
            console.log('\n' + file + ' (' + registry + ')');
            for (const selector of staticCandidates) console.log('  candidate: ' + selector);
            for (const { selector, reason } of runtimeReview) console.log('  runtime (' + reason + '): ' + selector);
        }
    }
}
