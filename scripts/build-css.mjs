// @ts-nocheck
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cssFiles, unlayeredCssFiles } from './css-sections.mjs';

// Only these individually reviewed, exact source selectors may be stripped.
const REVIEWED = new Map([
  ['07-layout-page-header.css', new Set([
    '.page-header',
    '.page-header .material-symbols-rounded',
    '.page-header h2'
  ])],
  ['51-v6-today.css', new Set([
    '.today-shell-skeleton',
    '.today-quick-skeleton'
  ])]
]);

async function reviewedAudit(root) {
  const { auditUnusedCss } = await import('./audit-unused-css.mjs');
  const { files } = await auditUnusedCss({ root, eager: [...REVIEWED.keys()], lazy: [] });
  // Limit the audit to the reviewed CSS files, but always scan production markup and scripts.
  return new Map(files.map(file => [file.file, new Set(file.staticCandidates)]));
}

function stripReviewed(file, content, audit, postcss) {
  const approved = REVIEWED.get(file);
  if (!approved) return content;
  const staticCandidates = audit.get('css-src/' + file);
  for (const selector of approved) {
    if (!staticCandidates?.has(selector)) {
      throw new Error('Reviewed CSS needs re-verification: ' + file + ' ' + selector);
    }
  }

  const root = postcss.parse(content, { from: file });
  const spans = [];
  const seen = new Set();
  root.walkRules(rule => {
    const matches = rule.selectors.filter(selector => approved.has(selector));
    if (!matches.length) return;
    // A changed mixed selector is a new review; never remove a live sibling.
    if (matches.length !== rule.selectors.length || matches.some(selector => seen.has(selector))) {
      throw new Error('Reviewed CSS rule shape changed: ' + file + ' ' + rule.selector);
    }
    for (const selector of matches) seen.add(selector);
    spans.push([rule.source.start.offset, rule.source.end.offset]);
  });
  if (seen.size !== approved.size) throw new Error('Missing reviewed CSS rule: ' + file);
  // Splice parser-provided offsets so unrelated CSS and formatting are unchanged.
  for (const [start, end] of spans.reverse()) {
    content = content.slice(0, start) + content.slice(end);
  }
  postcss.parse(content, { from: file });
  return content;
}

function layerFor(file) {
  const n = Number((file.match(/^(\d+)/) || [])[1] || 0);
  if (file === '99-custom-overrides.css') return 'overrides';
  if (n === 32) return 'utilities';
  if (n === 1 || n === 2) return 'base';
  if (n >= 60 && n < 70) return 'v7';
  return 'components';
}

function collectSelectors(file, content, acc) {
  const stripped = content.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}@]+)\{/g;
  let match;
  while ((match = re.exec(stripped))) {
    const selector = match[1].trim();
    if (!selector || selector.includes('\n    from') || selector.includes('\n    to')) continue;
    selector.split(',').map(s => s.trim()).filter(Boolean).forEach(s => {
      acc.set(s, [...(acc.get(s) || []), file]);
    });
  }
}

export async function buildCss({ root = process.cwd(), purgeReviewed = false } = {}) {
  const audit = purgeReviewed ? await reviewedAudit(root) : null;
  const postcss = purgeReviewed ? (await import('postcss')).default : null;
  const chunks = ['@layer fonts, base, components, v7, utilities, overrides;\n'];
  const selectorMap = new Map();
  for (const file of cssFiles) {
    let content = (await readFile(path.join(root, 'css-src', file), 'utf8')).replaceAll('\r\n', '\n');
    if (audit) content = stripReviewed(file, content, audit, postcss);
    collectSelectors(file, content, selectorMap);
    if (unlayeredCssFiles.includes(file)) {
      // Preserve the original precedence and separation of the v543 trailing overrides.
      chunks.push('\n\n\n' + content);
    } else {
      chunks.push('@layer ' + layerFor(file) + ' {\n' + content + '\n}\n');
    }
  }

  // Unpinned optional minifiers would make this release depend on what happens to be
  // installed on the build host; preserve the deterministic layered v543 output.
  const output = chunks.join('').replaceAll('\r\n', '\n');
  const duplicates = [...selectorMap.entries()]
    .filter(([, files]) => new Set(files).size > 1)
    .sort((a, b) => a[0].localeCompare(b[0]));
  const report = duplicates.length
    ? duplicates.map(([selector, files]) => selector + '\n  ' + [...new Set(files)].join(', ')).join('\n\n')
    : 'No duplicate selectors found.';
  // Write nothing until all safety checks and reads have succeeded.
  const outDir = path.join(root, 'build');
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'generated.css'), output, 'utf8');
  await writeFile(path.join(outDir, 'css-dedup-report.txt'), report + '\n', 'utf8');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some(arg => arg !== '--purge-reviewed')) {
    throw new Error('Usage: node scripts/build-css.mjs [--purge-reviewed]');
  }
  const purgeReviewed = args.includes('--purge-reviewed');
  await buildCss({ purgeReviewed });
  console.log('Generated build/generated.css from ' + cssFiles.length + ' source files' +
    (purgeReviewed ? ' (five reviewed selector branches removed)' : ' (no purge)'));
}
