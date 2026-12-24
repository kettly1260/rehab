import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import postcss from 'postcss';
import { buildCss } from '../scripts/build-css.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const reviewed = new Set([
  '.page-header', '.page-header .material-symbols-rounded', '.page-header h2',
  '.today-shell-skeleton', '.today-quick-skeleton'
]);

test('reviewed CSS build strips only reviewed rules, preserves the v543 tail and fails closed', async () => {
  const scratch = path.join(root, '.tmp');
  await mkdir(scratch, { recursive: true });
  const work = await mkdtemp(path.join(scratch, 'css-reviewed-'));
  assert.equal(path.dirname(work), scratch);
  try {
    await cp(path.join(root, 'css-src'), path.join(work, 'css-src'), { recursive: true });
    const index = path.join(work, 'index.html');
    const output = path.join(work, 'build', 'generated.css');
    await writeFile(index, '<main><script>element.className = "ta-" + part;</script></main>');

    await buildCss({ root: work });
    const before = await readFile(output, 'utf8');
    const ast = postcss.parse(before);
    const spans = [];
    const found = new Set();
    ast.walkRules(rule => {
      if (!rule.selectors.every(selector => reviewed.has(selector))) return;
      for (const selector of rule.selectors) found.add(selector);
      const start = rule.source?.start;
      const end = rule.source?.end;
      assert.ok(start && end, 'Expected source offsets for reviewed CSS rule: ' + rule.selector);
      spans.push([start.offset, end.offset]);
    });
    assert.deepEqual(found, reviewed);
    assert.equal(spans.length, 4);
    let expected = before;
    for (const [start, end] of spans.reverse()) expected = expected.slice(0, start) + expected.slice(end);

    await buildCss({ root: work, purgeReviewed: true });
    const after = await readFile(output, 'utf8');
    assert.equal(after, expected);
    const badges = await readFile(path.join(work, 'css-src', '98-v543-model-badges.css'), 'utf8');
    assert.ok(after.endsWith(badges.replaceAll('\r\n', '\n')));
    await buildCss({ root: work, purgeReviewed: true });
    assert.equal(await readFile(output, 'utf8'), after);

    await writeFile(index, '<header class="page-header"><h2>Title</h2></header>');
    await assert.rejects(buildCss({ root: work, purgeReviewed: true }), /needs re-verification/);
    assert.equal(await readFile(output, 'utf8'), after);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
