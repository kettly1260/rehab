// node scripts/css-overlap-report.mjs
// @ts-nocheck
// Property overlaps across CSS source files. Identical selectors can conflict
// when their rules can apply together in the same cascade layer. An incompatible
// declaration in a repeated rule in the same file also gates if its applicability
// is the same; conditional in-file overlaps remain visible for review.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import postcss from 'postcss';
import { cssFiles } from './css-sections.mjs';

const DEFAULT_THRESHOLD = 220;
const enumMediaFeatures = {
    orientation: ['portrait', 'landscape'],
    hover: ['none', 'hover'],
    pointer: ['none', 'coarse', 'fine'],
    'prefers-color-scheme': ['light', 'dark'],
    'prefers-reduced-motion': ['no-preference', 'reduce'],
    'prefers-reduced-transparency': ['no-preference', 'reduce']
};
const dimensions = /^(?:device-)?(?:width|height)$/;

function enumConstraint(key, value) {
    return { key, op: 'only', value };
}

function dimensionConstraint(feature, op, input) {
    if (!dimensions.test(feature)) return null;
    const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(px|em|rem)?$/.exec(input);
    if (!match || (!match[2] && Number(match[1]) !== 0)) return null;
    const value = Number(match[1]);
    if (!Number.isFinite(value)) return null;
    // Never assume a user font size to compare a relative unit with px.
    return { key: 'dimension:' + feature + ':' + (match[2] || 'px'), op, value };
}

function flip(op) { return op.replace(/[<>]/, c => c === '>' ? '<' : '>'); }

function mediaFeature(term) {
    const text = term.slice(1, -1);
    const pair = /^([\w-]+)\s*:\s*(.*?)\s*$/.exec(text.trim());
    if (pair) {
        const [, feature, value] = pair;
        const limit = /^(min|max)-(.+)$/.exec(feature);
        if (limit) return [dimensionConstraint(limit[2], limit[1] === 'min' ? '>=' : '<=', value)].filter(Boolean);
        const numeric = dimensionConstraint(feature, '=', value);
        if (numeric) return [numeric];
        // any-hover and any-pointer are not exclusive on multi-input devices.
        return Object.hasOwn(enumMediaFeatures, feature) && enumMediaFeatures[feature].includes(value)
            ? [enumConstraint('media:' + feature, value)] : [];
    }

    // Media Queries Level 4: value < width <= value, width >= value, etc.
    const tokens = text.split(/\s*(<=|>=|<|>|=)\s*/).map(t => t.trim());
    if (tokens.length === 3) {
        const [left, op, right] = tokens;
        return [dimensions.test(left) ? dimensionConstraint(left, op, right) : dimensionConstraint(right, flip(op), left)].filter(Boolean);
    }
    if (tokens.length === 5) {
        const [before, lo, feature, hi, after] = tokens;
        const lower = dimensionConstraint(feature, flip(lo), before);
        const upper = dimensionConstraint(feature, hi, after);
        if (lower && upper) return [lower, upper];
    }
    return [];
}

function mediaBranch(query, exact = false) {
    const parts = postcss.list.space(query.toLowerCase());
    const constraints = [];
    const unknown = exact ? null : [];
    if (parts[0] === 'only') parts.shift();
    if (!parts.length || parts[0] === 'not') return unknown;
    if (!parts[0].startsWith('(')) {
        const type = parts.shift();
        if (!['all', 'screen', 'print', 'speech'].includes(type)) return unknown;
        if (type !== 'all') constraints.push(enumConstraint('media:type', type));
        if (parts.length && parts.shift() !== 'and') return unknown;
    }
    for (let i = 0; i < parts.length; i += 2) {
        const term = parts[i];
        if (!term.startsWith('(') || !term.endsWith(')') ||
            (i + 1 < parts.length && (parts[i + 1] !== 'and' || i + 2 === parts.length))) return unknown;
        const known = mediaFeature(term);
        if (exact && !known.length) return null;
        constraints.push(...known);
    }
    return constraints;
}

function supportsBranch(params) {
    // Only prove simple, exact positive/negative supports atoms disjoint.
    // Unrecognized supports/container/scope logic stays conservative.
    const simple = /^(not\s+)?\(\s*([\w-]+)\s*:\s*([^()]+?)\s*\)$/.exec(params);
    return simple ? [enumConstraint('supports:' + simple[2] + ':' + simple[3], !simple[1])] : [];
}

function constraintState(constraints) {
    const states = new Map();
    for (const { key, op, value } of constraints) {
        if (op === 'only') {
            if (states.has(key) && states.get(key) !== value) return null;
            states.set(key, value);
            continue;
        }
        const span = states.get(key) || { lo: -Infinity, hi: Infinity, loClosed: true, hiClosed: true };
        if ((op === '>' || op === '>=' || op === '=') && (value > span.lo || (op === '>' && value === span.lo))) {
            span.lo = value;
            span.loClosed = op !== '>';
        }
        if ((op === '<' || op === '<=' || op === '=') && (value < span.hi || (op === '<' && value === span.hi))) {
            span.hi = value;
            span.hiClosed = op !== '<';
        }
        if (span.lo > span.hi || (span.lo === span.hi && (!span.loClosed || !span.hiClosed))) return null;
        states.set(key, span);
    }
    return states;
}

function constraintsPossible(constraints) {
    return constraintState(constraints) !== null;
}

function mediaIdentity(queries) {
    // Canonicalize the fully understood intersection, so nested and combined
    // equivalent ranges count alike. Unknown fragments never get erased.
    let alternatives = [[]];
    for (const query of queries) {
        if (alternatives.length * query.length > 128) return null;
        alternatives = alternatives.flatMap(branch => query.map(next => branch.concat(next)));
    }
    const states = alternatives.map(constraintState).filter(Boolean);
    const signatures = [...new Set(states.map(state => JSON.stringify([...state.entries()].sort(([a], [b]) => a.localeCompare(b)))))];
    return signatures.includes('[]') ? ['[]'] : signatures.sort();
}

function canOverlap(left, right) {
    const queries = left.conditions.concat(right.conditions);
    const fixed = queries.filter(query => query.length === 1).flatMap(query => query[0]);
    const choices = queries.filter(query => query.length > 1);
    if (!constraintsPossible(fixed)) return false;
    function choose(i, constraints) {
        if (i === choices.length) return true;
        return choices[i].some(branch => {
            const next = constraints.concat(branch);
            return constraintsPossible(next) && choose(i + 1, next);
        });
    }
    return choose(0, fixed);
}

function ruleScope(rule, file) {
    const parents = [];
    for (let node = rule.parent; node && node.type !== 'root'; node = node.parent) parents.unshift(node);
    const layers = [];
    const keyframes = [];
    const nesting = [];
    const conditions = [];
    const context = [];
    const identity = [];
    const knownMedia = [];
    const allMedia = [];
    for (const node of parents) {
        if (node.type === 'rule') nesting.push(node.selector);
        if (node.type !== 'atrule') continue;
        const name = node.name.toLowerCase();
        if (name === 'layer') {
            // Reopening a named layer does not create a new order boundary.
            layers.push(node.params || '(anonymous ' + file + ':' + node.source.start.line + ':' + node.source.start.column + ')');
        } else if (/^(?:-\w+-)?keyframes$/.test(name)) {
            keyframes.push('@' + name + ' ' + node.params);
        } else {
            const label = '@' + name + (node.params ? ' ' + node.params : '');
            context.push(label);
            if (name === 'media') {
                const branches = postcss.list.comma(node.params);
                const exact = branches.map(query => mediaBranch(query, true));
                conditions.push(exact.map((branch, i) => branch ?? mediaBranch(branches[i])));
                allMedia.push(label);
                if (exact.every(Boolean)) knownMedia.push(exact);
                else identity.push(label); // Compare opaque queries by exact syntax.
            } else if (name === 'supports') {
                const support = supportsBranch(node.params);
                conditions.push([support]);
                identity.push(support.length ? support[0] : label);
            } else identity.push(label);
        }
    }
    const applicability = JSON.stringify([identity, mediaIdentity(knownMedia) ?? allMedia]);
    return { layer: layers.join('.'), keyframes, nesting, conditions, context, applicability };
}

function selectorName(selector, keyframes) {
    if (!keyframes.length) return selector;
    if (selector.toLowerCase() === 'from') return '0%';
    if (selector.toLowerCase() === 'to') return '100%';
    return /^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(selector) ? Number(selector.slice(0, -1)) + '%' : selector;
}

function parseRules(content, file) {
    const contents = [];
    postcss.parse(content, { from: file }).walkRules(rule => {
        const declarations = new Map();
        for (const declaration of rule.nodes || []) {
            if (declaration.type !== 'decl') continue;
            // CSS custom properties are case-sensitive; normal names are not.
            const property = declaration.prop.startsWith('--') ? declaration.prop : declaration.prop.toLowerCase();
            if (declarations.get(property)?.important && !declaration.important) continue;
            declarations.set(property, { value: declaration.value.trim(), important: Boolean(declaration.important) });
        }
        if (!declarations.size) return;
        const scope = ruleScope(rule, file);
        const { layer, nesting, keyframes, context, conditions, applicability } = scope;
        // Rule#selectors uses PostCSS list parsing, not a split inside :is() or strings.
        for (const selector of rule.selectors.filter(Boolean)) {
            const base = selectorName(selector, keyframes);
            const scopePrefix = [layer ? '@layer ' + layer : '', ...keyframes, ...nesting].filter(Boolean);
            contents.push({
                key: JSON.stringify([layer, keyframes, nesting, base]),
                selector: scopePrefix.concat(base).join(' → '),
                declarations, conditions, context, applicability, file, line: rule.source.start.line
            });
        }
    });
    return contents;
}

function witness(prop, rule, entry) {
    const { file, line, context } = rule;
    return { prop, file, line, context, value: entry.value + (entry.important ? ' !important' : '') };
}

export function analyzeCssOverlap(sources) {
    const bySelector = new Map();
    for (const { file, content } of sources) {
        for (const rule of parseRules(content, file)) {
            if (!bySelector.has(rule.key)) bySelector.set(rule.key, []);
            bySelector.get(rule.key).push(rule);
        }
    }

    const conflicts = [];
    const duplicates = [];
    const complements = [];
    const internalConflicts = [];
    const internalOverrides = [];
    for (const occurrences of bySelector.values()) {
        if (occurrences.length < 2) continue;
        const { selector } = occurrences[0];
        const crossFiles = new Set();
        const conflictPairs = [];
        const duplicatePairs = [];
        const internalConflictPairs = [];
        const internalPairs = [];
        for (let i = 0; i < occurrences.length; i++) {
            const left = occurrences[i];
            for (const right of occurrences.slice(i + 1)) {
                if (!canOverlap(left, right)) continue;
                const separateFiles = left.file !== right.file;
                if (separateFiles) {
                    crossFiles.add(left.file);
                    crossFiles.add(right.file);
                }
                for (const [prop, a] of left.declarations) {
                    const b = right.declarations.get(prop);
                    if (!b) continue;
                    const different = a.value !== b.value || a.important !== b.important;
                    if (!different && !separateFiles) continue;
                    const sameApplicability = left.applicability === right.applicability;
                    const pairs = separateFiles ? (different ? conflictPairs : duplicatePairs)
                        : sameApplicability ? internalConflictPairs : internalPairs;
                    pairs.push([witness(prop, left, a), witness(prop, right, b)]);
                }
            }
        }
        const files = [...crossFiles];
        if (conflictPairs.length) conflicts.push({ selector, files, pairs: conflictPairs });
        else if (duplicatePairs.length) duplicates.push({ selector, files, pairs: duplicatePairs });
        else if (files.length) complements.push({ selector, files, pairs: [] });
        for (const [list, pairs] of [[internalConflicts, internalConflictPairs], [internalOverrides, internalPairs]]) {
            if (pairs.length) list.push({ selector, files: [...new Set(pairs.map(([a]) => a.file))], pairs });
        }
    }
    const gateConflictCount = new Set([...conflicts, ...internalConflicts].map(group => group.selector)).size;
    return { conflicts, duplicates, complements, internalConflicts, internalOverrides, gateConflictCount };
}

export function cssOverlapFails(result, threshold = DEFAULT_THRESHOLD) {
    return result.gateConflictCount > threshold;
}

function formatGroup({ selector, files, pairs }) {
    const side = w => w.value + ' (' + w.file + ':' + w.line + (w.context.length ? ' ' + w.context.join(' ∩ ') : '') + ')';
    return [selector, '  files: ' + files.join(', '), ...pairs.map(([a, b]) =>
        '    ' + a.prop + ': ' + side(a) + ' | ' + side(b))].join('\n');
}

export function renderCssOverlapReport(result, threshold = DEFAULT_THRESHOLD) {
    const labels = [
        ['REAL CONFLICTS (cross-file, declarations can overlap)', result.conflicts],
        ['DUPLICATES (cross-file, declarations can overlap)', result.duplicates],
        ['COMPLEMENTS (cross-file, disjoint properties)', result.complements],
        ['INTERNAL CONFLICTS (same file and applicability; included in gate)', result.internalConflicts],
        ['INTERNAL OVERRIDES (same file; different applicability may overlap)', result.internalOverrides]
    ];
    return [
        '# css overlap report',
        '# real-conflict threshold: ' + threshold,
        '# gate conflict selectors (union): ' + result.gateConflictCount,
        '',
        ...labels.flatMap(([label, groups]) => ['## ' + label + ': ' + groups.length, groups.map(formatGroup).join('\n\n') || '(none)', ''])
    ].join('\n');
}

async function main() {
    const root = process.cwd();
    const outDir = path.join(root, 'build');
    const outFile = path.join(outDir, 'css-overlap-report.txt');
    const threshold = Number(process.env.CSS_REAL_CONFLICT_MAX ?? DEFAULT_THRESHOLD);
    if (!Number.isSafeInteger(threshold) || threshold < 0) throw new Error('CSS_REAL_CONFLICT_MAX must be a nonnegative integer');
    const sources = await Promise.all(cssFiles.map(async file => ({
        file, content: await readFile(path.join(root, 'css-src', file), 'utf8')
    })));
    const result = analyzeCssOverlap(sources);
    const { conflicts, duplicates, complements, internalConflicts, internalOverrides, gateConflictCount } = result;
    await mkdir(outDir, { recursive: true });
    await writeFile(outFile, renderCssOverlapReport(result, threshold), 'utf8');
    console.log('css-overlap-report: conflicts=' + conflicts.length + ' duplicates=' + duplicates.length +
        ' complements=' + complements.length + ' internalConflicts=' + internalConflicts.length +
        ' internalOverrides=' + internalOverrides.length + ' gateConflicts=' + gateConflictCount);
    console.log('written: ' + path.relative(root, outFile));
    if (cssOverlapFails(result, threshold)) {
        console.error('\nFAIL: ' + gateConflictCount + ' distinct conflict selectors exceed threshold ' + threshold + '.');
        process.exitCode = 1;
    }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await main();
