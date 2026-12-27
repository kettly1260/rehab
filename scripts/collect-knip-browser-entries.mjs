import { posix } from 'node:path';
import ts from 'typescript';

const SCRIPT_PATH = /^(?:\.\/)?(?:[\w.-]+\/)*[\w.-]+\.(?:[cm]?[jt]s)$/;
const SCRIPT_NAME = /^(?:[\w.-]+\/)*[\w.-]+$/;
const pathOnly = (value) => value.split(/[?#]/, 1)[0].replace(/^\.\//, '');
const localName = (value) => !pathOnly(value).split('/').some((part) => part.startsWith('.'));

/** @param {ts.Node | undefined} node */
function textOf(node) {
    return node && ts.isStringLiteralLike(node) ? node.text : undefined;
}

/** @param {ts.Node | undefined} node @param {string} name */
function strings(node, name) {
    if (node && ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Set') {
        node = node.arguments?.[0];
    }
    if (!node || !ts.isArrayLiteralExpression(node)) throw new Error('Knip: expected literal array or Set for ' + name);
    return node.elements.map((element) => {
        const value = textOf(element);
        if (value === undefined) throw new Error('Knip: nonliteral entry in ' + name);
        return value;
    });
}

/** @param {ts.Node | undefined} node @param {string} name */
function stringArrayMap(node, name) {
    if (!node || !ts.isObjectLiteralExpression(node)) throw new Error('Knip: expected literal map for ' + name);
    return new Map(node.properties.map((property) => {
        if (!ts.isPropertyAssignment(property) || !(ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))) {
            throw new Error('Knip: nonliteral key in ' + name);
        }
        return [property.name.text, strings(property.initializer, name + '.' + property.name.text)];
    }));
}

/** @param {ts.Node} source @param {(node: ts.Node) => void} visit */
function walk(source, visit) {
    visit(source);
    ts.forEachChild(source, (node) => walk(node, visit));
}

/** @param {ts.Node} source */
function declarations(source) {
    /** @type {Map<string, ts.Expression>} */
    const bindings = new Map();
    walk(source, (node) => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
            bindings.set(node.name.text, node.initializer);
        }
    });
    return bindings;
}

/**
 * Recognize string-based browser entry points without executing HTML or SW code.
 * Roots represent loading/cache references, not proof every export is used.
 * @param {string} html
 * @param {string} sw
 * @param {(path: string) => boolean} [exists]
 * @param {{ readScript?: (path: string) => string | undefined, includeOffline?: boolean }} [options]
 */
export function collectKnipBrowserEntries(html, sw, exists = () => true, { readScript, includeOffline = true } = {}) {
    const paths = new Set();
    const names = new Set();
    const reachable = new Set();
    const addPath = (value, entry = true) => {
        if (!value || !SCRIPT_PATH.test(pathOnly(value)) || !localName(value)) return;
        const path = pathOnly(value);
        if (!exists(path)) return;
        if (entry) paths.add(path);
        reachable.add(path);
    };
    const addName = (value) => {
        if (value && SCRIPT_NAME.test(value) && localName(value)) names.add(value);
    };
    const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
    const scripts = [...withoutComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
    const app = scripts.find(([, attrs]) => /\bid\s*=\s*(["'])rehab-app-main\1/i.test(attrs));
    if (!app) throw new Error('Knip: rehab-app-main script missing');
    const parse = (code) => ts.createSourceFile('browser-entry.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const bindings = declarations(parse(app[2]));
    const pageDeps = stringArrayMap(bindings.get('PAGE_DEPS'), 'PAGE_DEPS');
    const prerequisites = stringArrayMap(bindings.get('SCRIPT_PREREQUISITES'), 'SCRIPT_PREREQUISITES');
    const mjs = new Set(strings(bindings.get('MJS_SCRIPTS'), 'MJS_SCRIPTS'));
    for (const values of pageDeps.values()) values.forEach(addName);

    function loadedFrom(code, owner = '') {
        const addImport = (value) => {
            if (!owner) addPath(value);
            else if (value?.startsWith('.')) addPath(posix.join(posix.dirname(owner), value), false);
        };
        walk(parse(code), (node) => {
            if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) addImport(textOf(node.moduleSpecifier));
            if (!ts.isCallExpression(node)) return;
            const expr = node.expression;
            const callee = ts.isIdentifier(expr) ? expr.text : ts.isPropertyAccessExpression(expr) ? expr.name.text : '';
            const arg = textOf(node.arguments[0]);
            if (callee === 'loadScript' || callee === 'loadAppScript') addName(arg);
            const args = node.arguments[0];
            if (callee === 'loadAppScripts' && args && ts.isArrayLiteralExpression(args)) {
                for (const value of args.elements) addName(textOf(value));
            }
            if (expr.kind === ts.SyntaxKind.ImportKeyword) addImport(arg);
            if (callee === 'resolveAssetUrl' || callee === 'importScripts' || callee === 'register') addPath(arg);
        });
    }
    for (const [, attrs, code] of scripts) {
        for (const [, , value] of attrs.matchAll(/(?:^|\s)(?:src|data-src)\s*=\s*(["'])([^"']+)\1/gi)) addPath(value);
        loadedFrom(code);
    }
    if (includeOffline) {
        const offline = declarations(parse(sw));
        for (const manifest of ['ASSETS', 'RUNTIME_CACHE_FIRST_ASSETS','CURRENT_SYNC_LAZY_ASSETS']) {
            for (const asset of strings(offline.get(manifest), manifest)) addPath(asset);
        }
    }
    const handledNames = new Set();
    const handledPaths = new Set();
    while (handledNames.size < names.size || handledPaths.size < reachable.size) {
        // Set iteration expands only prerequisite chains reached by a real loader.
        for (const name of names) {
            if (handledNames.has(name)) continue;
            handledNames.add(name);
            addPath(name + (mjs.has(name) ? '.mjs' : '.js'));
            (prerequisites.get(name) || []).forEach(addName);
        }
        for (const path of reachable) {
            if (handledPaths.has(path)) continue;
            handledPaths.add(path);
            const source = readScript?.(path);
            if (source) loadedFrom(source, path);
        }
    }
    return [...paths].sort();
}
