import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const REVIEWED_HTML_SINK_FILES = new Map([
  ['action-history.js', { sinks: 1, review: 'rendered action history rows escape record text through renderSafe.' }],
  ['advice-attachments.js', { sinks: 2, review: 'attachment preview markup is controlled; user captions use textContent.' }],
  ['advice-panel.js', { sinks: 10, review: 'AI advice HTML funnels through renderAdviceMarkdown/render helpers before DOM insertion.' }],
  ['advice-render.js', { sinks: 3, review: 'Markdown/table helpers sanitize with escapeHtml; model icon updates use the shared chip renderer.' }],
  ['advice-stream-renderer.js', { sinks: 5, review: 'stream chunks are rendered through the supplied markdown renderer.' }],
  ['advice-template-manager.js', { sinks: 2, review: 'template manager HTML comes from renderTemplateManagerContent with escaped fields.' }],
  ['advice-virtual-list.js', { sinks: 6, review: 'virtual rows are produced by reviewed renderItem/renderAdviceMessages callbacks.' }],
  ['ai-models.js', { sinks: 2, review: 'model labels and ids are escaped before list rendering.' }],
  ['ai-profile.js', { sinks: 1, review: 'select options are built from escaped profile names.' }],
  ['credential-fields.js', { sinks: 1, review: 'static icon-only button markup.' }],
  ['data-ui-core.js', { sinks: 1, review: 'boot-shared modal shell escapes title/icon; caller-provided modal bodies remain separately reviewed.' }],
  ['data-ui-state.js', { sinks: 3, review: 'shared modal shell escapes title/icon; caller-provided modal bodies and diet/exercise renderers remain separately reviewed.' }],
  ['data-views.js', { sinks: 4, review: 'Today and Records delegate to their single feature owners without building legacy HTML shells.' }],
  ['food-log.js', { sinks: 9, review: 'food search and modal renderers escape names before HTML insertion.' }],
  ['health-diet.js', { sinks: 1, review: 'diet modal renderer owns escaping for food log fields.' }],
  ['health-profile.js', { sinks: 8, review: 'profile editors escape profile, condition, exam, and action fields.' }],
  ['health-weight.js', { sinks: 3, review: 'weight chart/list renderers escape record labels before template use.' }],
  ['plan-ai.js', { sinks: 7, review: 'Plan AI uses the same escaped preview renderer on first open and when repainting the existing owned dialog; indices are from array iteration.' }],
  ['plan-cooldown.js', { sinks: 3, review: 'cooldown and session progression prompt markup is generated from structured local plan state with escaped action labels.' }],
  ['plan-equipment.js', { sinks: 2, review: 'equipment cards are generated from structured action metadata.' }],
  ['plan-feedback.js', { sinks: 1, review: 'feedback panel markup is generated from controlled status text.' }],
  ['plan-ui.js', { sinks: 5, review: 'plan UI sections and task drawer refresh compose reviewed plan renderers; Today enhancement only dispatches a feature render.' }],
  ['pwa-support.js', { sinks: 2, review: 'install/update banners use static controlled markup.' }],
  ['report-panel.js', { sinks: 3, review: 'Report selection uses the common escaped report renderer rather than inserting a separate archive body.' }],
  ['routine-library.js', { sinks: 6, review: 'Routine/action renderers escape library names and notes; the removed Profile shell now dispatches to its feature owner.' }],
  ['routine-plan.js', { sinks: 7, review: 'routine plan and starter template draft renderers escape routine/template/action fields.' }],
  ['sync-status.js', { sinks: 1, review: 'Dynamic synchronization diagnostics are escaped through renderSafe before insertion.' }],
  ['sync-ui.js', { sinks: 1, review: 'sync settings panel uses reviewed credential renderers.' }],
  ['toast.js', { sinks: 1, review: 'toast text is escaped before innerHTML assignment.' }],
  ['training-ui.js', { sinks: 15, review: 'unified task shell, picker, dose editor, import preview, batch editor, and workbench renderers escape all untrusted names, dosages, descriptions, and notes through esc().' }],
  ['weekly-summary.js', { sinks: 10, review: 'weekly and monthly summary renderers escape metadata and render AI content through the reviewed markdown renderer.' }],
  ['workout-readiness.js', { sinks: 1, review: 'readiness card markup is generated from controlled readiness state.' }],
]);

const SINK_PATTERN = /\b(?:innerHTML|insertAdjacentHTML)\b/g;
const ROOT = process.cwd();

function countHtmlSinks(source) {
  return Array.from(source.matchAll(SINK_PATTERN)).length;
}

const entries = await readdir(ROOT, { withFileTypes: true });
const problems = [];
let reviewedFiles = 0;
let reviewedSinks = 0;

for (const entry of entries) {
  if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
  const filePath = path.join(ROOT, entry.name);
  const source = await readFile(filePath, 'utf8');
  const sinks = countHtmlSinks(source);
  if (!sinks) continue;

  const reviewed = REVIEWED_HTML_SINK_FILES.get(entry.name);
  if (!reviewed) {
    problems.push(`${entry.name}: ${sinks} HTML sink(s) are not reviewed. Add escaping or document the safety review in scripts/check-html-safety.mjs.`);
    continue;
  }
  if (sinks !== reviewed.sinks) {
    problems.push(`${entry.name}: expected ${reviewed.sinks} reviewed HTML sink(s), found ${sinks}. Re-review escaping before updating the baseline.`);
    continue;
  }
  reviewedFiles += 1;
  reviewedSinks += sinks;
}

for (const file of REVIEWED_HTML_SINK_FILES.keys()) {
  if (!entries.some((entry) => entry.isFile() && entry.name === file)) {
    problems.push(`${file}: reviewed HTML sink file no longer exists.`);
  }
}

if (problems.length) {
  console.error(`HTML safety check failed (${problems.length} issue${problems.length === 1 ? '' : 's'}):`);
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}

console.log(`OK (${reviewedFiles} reviewed files, ${reviewedSinks} HTML sinks)`);
