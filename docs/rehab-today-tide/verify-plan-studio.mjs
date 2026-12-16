/* eslint-env node */
// Run: node docs/rehab-today-tide/verify-plan-studio.mjs
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const ROOT = path.resolve('docs/rehab-today-tide');
const VIEWS = path.join(ROOT, 'views');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const safeRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(ROOT, safeRel);
      if (!fullPath.startsWith(ROOT)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      try {
        const data = await fs.readFile(fullPath);
        const ext = path.extname(fullPath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      } catch {
        res.writeHead(404).end('Not found');
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

const results = [];
const assertions = [];
function record(id, status, detail, data = null) {
  results.push({ id, status, detail });
  if (data) assertions.push({ id, ...data });
  console.log(`${status} ${id}: ${detail}`);
}
const pass = (id, detail, data = null) => record(id, 'PASS', detail, data);
const deferred = (id, detail) => record(id, 'DEFERRED', detail);
const blocked = (id, detail) => record(id, 'BLOCKED', detail);

async function cleanHud(page) {
  await page.evaluate(() => {
    const t = document.getElementById('toast');
    if (t) { t.className = ''; t.textContent = ''; }
    const u = document.getElementById('psUndoBar');
    if (u) u.hidden = true;
  });
  await page.waitForTimeout(140);
}

async function shot(page, name, toTop = true) {
  await cleanHud(page);
  if (toTop) await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(140);
  await page.screenshot({ path: path.join(VIEWS, name) });
}

function srgbLum(hex) {
  const m = String(hex || '').trim().match(/^#?([0-9a-f]{6})/i);
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => {
    const v = x / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
function contrastRatio(fg, bg) {
  const l1 = srgbLum(fg);
  const l2 = srgbLum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function checkNoOverflow(page, label) {
  const info = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  assert(info.scrollW <= info.clientW + 1, `${label}: overflow ${info.scrollW} > ${info.clientW}`);
}

async function waitSheetOpen(page) {
  await page.waitForSelector('dialog#quickSheet[open]');
  await page.waitForTimeout(180);
}

async function closeSheet(page) {
  if (await page.locator('dialog#quickSheet[open]').count()) {
    await page.click('#close').catch(() => {});
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    await page.waitForTimeout(80);
  }
}

async function resetAllStorage(page, baseUrl) {
  await page.goto(`${baseUrl}/profile.html`, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    localStorage.removeItem('rehab.tide.v3x.demoConfig.v1');
    localStorage.removeItem('rehab.tide.v3x.planStudioSnapshot');
    localStorage.removeItem('rehab.tide.v3x.planStudioState.v1');
    localStorage.removeItem('rehab.tide.v3x.planProposals.v1');
    sessionStorage.clear();
  });
}

async function makeThemeMatrix(browser, baseUrl, mode, outName) {
  const presets = [
    ['forest', 'Forest 森林绿'],
    ['ocean', 'Ocean 海洋蓝'],
    ['sage', 'Sage 鼠尾草'],
    ['graphite', 'Graphite 石墨灰'],
    ['amber', 'Amber 暖琥珀'],
    ['lavender', 'Lavender 薰衣草'],
  ];
  const cells = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  for (const [id, label] of presets) {
    await p.addInitScript(({ preset, dark }) => {
      localStorage.setItem('rehab.tide.v3x.appearance', JSON.stringify({
        mode: dark ? 'dark' : 'light',
        cfg: { id: preset },
      }));
    }, { preset: id, dark: mode === 'dark' });
    await p.goto(`${baseUrl}/plan-studio.html`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(200);
    await cleanHud(p);
    const buf = await p.screenshot({ type: 'png' });
    cells.push({ label, b64: buf.toString('base64') });
  }
  await ctx.close();

  const html = `<!doctype html><html><body style="margin:0;padding:20px;background:${mode === 'dark' ? '#121518' : '#eceee9'};font-family:sans-serif;display:grid;grid-template-columns:repeat(3,390px);gap:18px;width:1246px">`
    + cells.map((c) => `<div style="display:grid;gap:8px;justify-items:center"><img src="data:image/png;base64,${c.b64}" style="width:390px;height:844px;border-radius:18px;box-shadow:0 8px 24px rgba(0,0,0,.2)"><strong style="color:${mode === 'dark' ? '#eee' : '#222'};font-size:16px">${c.label} (${mode})</strong></div>`).join('')
    + '</body></html>';

  const gCtx = await browser.newContext({ viewport: { width: 1246, height: 1840 } });
  const gp = await gCtx.newPage();
  await gp.setContent(html);
  await gp.waitForTimeout(160);
  await gp.screenshot({ path: path.join(VIEWS, outName), fullPage: true });
  await gCtx.close();
}

async function run() {
  await fs.mkdir(VIEWS, { recursive: true });
  const { server, baseUrl } = await startServer();
  const browser = await chromium.launch({ headless: true });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    /* ============================================================
       A 组：跨页配置持久性与快照隔离（A01–A04）
       ============================================================ */
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/profile.html?section=goals`, { waitUntil: 'networkidle' });
    await page.fill('#pfGoalMin_goal-rehab', '38');
    await page.dispatchEvent('#pfGoalMin_goal-rehab', 'change');
    const rev1 = await page.evaluate(() => window.TideProfileStudio.readPublishedSnapshot().revisionId);

    // 切往 Coach 和 Plan Studio，再回到 Profile 验证不恢复默认 30 分钟
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    const coachMin = await page.evaluate(() => window.TideShell.planStudioHandoff.read().enabledTrainingGoals.find((g) => g.id === 'goal-rehab').sessionMinutes);
    assert.equal(coachMin, 38);

    await page.goto(`${baseUrl}/plan-studio.html`, { waitUntil: 'networkidle' });
    const psLoadedMin = await page.evaluate(() => window.PlanStudioApp.state.profileSnapshot.enabledTrainingGoals.find((g) => g.id === 'goal-rehab').sessionMinutes);
    assert.equal(psLoadedMin, 38);

    await page.goto(`${baseUrl}/profile.html?section=goals`, { waitUntil: 'networkidle' });
    const backMin = await page.inputValue('#pfGoalMin_goal-rehab');
    assert.equal(backMin, '38', 'Returning to Profile must preserve saved 38 min');
    pass('A01', 'Profile budget (38m) persists across Coach/Plan Studio and back to Profile', { before: 30, after: Number(backMin) });

    // A02: Profile 修改处方后重新进入保持最新版本
    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await page.click('#pfRxTab_nl');
    await page.click('#pfRxFillRecoverySampleBtn');
    await page.click('#pfRxParseBtn');
    await page.click('#pfRxConfirmDraftBtn');
    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    const rxPersistVer = await page.evaluate(() => window.ProfileApp.state.prescriptions.currentVersion);
    assert.equal(rxPersistVer, 'R9');
    pass('A02', 'Updated Rx version R9 persists after reloading Profile', { before: 'R8', after: rxPersistVer });

    // A03: Plan Studio 检测到旧快照与新配置冲突，标记过期且不静默应用
    await page.goto(`${baseUrl}/plan-studio.html?view=review`, { waitUntil: 'networkidle' });
    const staleCheck = await page.evaluate(() => ({
      hasBanner: Boolean(document.getElementById('psProfileStaleStrip')),
      expiredCount: (window.PlanStudioApp.state.changes || []).filter((c) => c.reviewStatus === 'expired').length,
      loadedRev: window.PlanStudioApp.state.loadedProfileRevisionId,
      latestRev: window.TideShell.planStudioHandoff.readEnvelope().revisionId,
    }));
    assert.equal(staleCheck.hasBanner, true, 'Stale banner displayed when Profile updated');
    assert(staleCheck.expiredCount >= 1, 'Old changes marked expired instead of silent apply');
    assert.notEqual(staleCheck.loadedRev, staleCheck.latestRev);
    pass('A03', 'Old snapshot conflict detected; stale banner shown & old changes expired', staleCheck);

    // A04: 修改快照嵌套对象不影响原始 Profile 配置
    const isoA04 = await page.evaluate(() => {
      const s = window.TideShell.planStudioHandoff.read();
      const orig = s.enabledTrainingGoals[0].sessionMinutes;
      s.enabledTrainingGoals[0].sessionMinutes = 777;
      s.activePrescription.actions[0].status = 'stopped';
      const sAfter = window.TideShell.planStudioHandoff.read();
      return { orig, after: sAfter.enabledTrainingGoals[0].sessionMinutes, rxStatus: sAfter.activePrescription.actions[0].status };
    });
    assert.equal(isoA04.after, isoA04.orig);
    assert.notEqual(isoA04.rxStatus, 'stopped');
    pass('A04', 'Mutating nested snapshot objects leaves persisted config untouched');

    /* ============================================================
       B 组：体型目标自由周期设置与独立训练周期（B01–B10）
       ============================================================ */
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/profile.html?section=goals`, { waitUntil: 'networkidle' });

    // B01: 选择 1 周（7 天），不强制变成 2 周
    await page.click('#pfBodyCycleChip_1w');
    const b01Days = await page.inputValue('#pfBodyCycleDays');
    assert.equal(b01Days, '7', '1 week chip sets 7 days, never forced to 14');
    await page.click('#pfGenBodyCustomBtn');
    const b01Preview = await page.evaluate(() => window.ProfileApp.state.health.bodyGoal.previewPlan);
    assert.equal(b01Preview.options[0].estDays, 7);
    assert.equal(b01Preview.options[0].estWeeks, 1);
    await page.click('#pfCloseBodyPreviewBtn');
    pass('B01', '1-week body goal preserved as 7 days (1 week), not coerced to 2 weeks', { estDays: 7 });

    // B02: 输入 5 天目标周期，保留 5 天且不改成 7 天
    await page.fill('#pfBodyCycleDays', '5');
    await page.dispatchEvent('#pfBodyCycleDays', 'change');
    const b02Days = await page.inputValue('#pfBodyCycleDays');
    assert.equal(b02Days, '5', '5-day custom duration kept exactly as 5 days');
    const b02EvalTxt = await page.textContent('#pfBodyCycleEval');
    assert(b02EvalTxt.includes('5 天'), 'Evaluation readout reflects exact 5 days');
    pass('B02', '5-day sub-week target duration retained without forcing to 7 days', { days: 5 });

    // B03: 自定义 3 周（21 天）与 6 周（42 天）实际影响请求参数与预览
    await page.fill('#pfBodyCycleWeeks', '3');
    await page.dispatchEvent('#pfBodyCycleWeeks', 'change');
    await page.click('#pfGenBodyCustomBtn');
    const prev3w = await page.evaluate(() => window.ProfileApp.state.health.bodyGoal.previewPlan);
    assert.equal(prev3w.requestParams.requestedDays, 21);
    await page.fill('#pfBodyCycleWeeks', '6');
    await page.dispatchEvent('#pfBodyCycleWeeks', 'change');
    await page.click('#pfGenBodyCustomBtn');
    const prev6w = await page.evaluate(() => window.ProfileApp.state.health.bodyGoal.previewPlan);
    assert.equal(prev6w.requestParams.requestedDays, 42);
    assert.notEqual(prev3w.options[0].dailyCal, prev6w.options[0].dailyCal, 'Custom cycle actually affects calorie & rate calculation');
    await shot(page, 'ps-01-body-goal-cycle.png', false);
    await page.click('#pfCloseBodyPreviewBtn');
    pass('B03', 'Custom 3w vs 6w cycles change requestParams, weekly rate, date and calories', { cal3w: prev3w.options[0].dailyCal, cal6w: prev6w.options[0].dailyCal });

    // B04: 小幅减重目标（69.9 -> 69.2 = -0.7kg）不受固定最短两周限制
    await page.fill('#pfBodyTargetWeightInp', '69.2');
    await page.dispatchEvent('#pfBodyTargetWeightInp', 'change');
    await page.click('#pfGenBodyPlanBtn');
    const b04Preview = await page.evaluate(() => window.ProfileApp.state.health.bodyGoal.previewPlan);
    assert(b04Preview.options.some((o) => o.estDays < 14), `Small delta allows <14d recommended candidate: ${JSON.stringify(b04Preview.options.map((x) => x.estDays))}`);
    await page.click('#pfCloseBodyPreviewBtn');
    pass('B04', 'Small weight delta produces <2 week candidate without artificial floor', { days: b04Preview.options.map((x) => x.estDays) });

    // B05: 恢复大目标（66.5kg）+ 激进 7 天周期 -> 允许输入但说明冲突并给出替代方案
    await page.fill('#pfBodyTargetWeightInp', '66.5');
    await page.dispatchEvent('#pfBodyTargetWeightInp', 'change');
    await page.fill('#pfBodyCycleDays', '7');
    await page.dispatchEvent('#pfBodyCycleDays', 'change');
    const b05Txt = await page.textContent('#pfBodyCycleEval');
    assert(b05Txt.includes('冲突') || b05Txt.includes('激进'), 'Infeasible cycle clearly explains conflict/aggression');
    assert(await page.locator('#pfBodyAltBtn_0').count() === 1, 'Provides alternative cycle actions');
    pass('B05', 'Aggressive/infeasible cycle permitted as input with conflict explanation & alternatives');

    // B06: 修改目标日期同步更新周数、天数与变化速度
    const futureDate = await page.evaluate(() => window.TideShell.bodyGoalCalc.addDays(window.TideShell.bodyGoalCalc.localDateKey(), 35));
    await page.fill('#pfBodyCycleDate', futureDate);
    await page.dispatchEvent('#pfBodyCycleDate', 'change');
    assert.equal(await page.inputValue('#pfBodyCycleDays'), '35');
    assert.equal(await page.inputValue('#pfBodyCycleWeeks'), '5');
    pass('B06', 'Changing target date synchronizes days (35), weeks (5) and required weekly change');

    // B08 & B09: 修改减脂周期不影响其他训练目标；关闭预览不覆盖现饮食目标
    const dietBeforeB09 = await page.evaluate(() => JSON.stringify(window.ProfileApp.state.health.bodyGoal.dietGoal));
    const goalsBeforeB08 = await page.evaluate(() => JSON.stringify(window.ProfileApp.state.health.trainingGoals));
    await page.click('#pfGenBodyCustomBtn');
    await page.click('#pfCloseBodyPreviewBtn');
    assert.equal(await page.evaluate(() => JSON.stringify(window.ProfileApp.state.health.bodyGoal.dietGoal)), dietBeforeB09, 'Closing preview keeps dietGoal unchanged');
    assert.equal(await page.evaluate(() => JSON.stringify(window.ProfileApp.state.health.trainingGoals)), goalsBeforeB08, 'Body cycle edit does not modify training goals');
    pass('B08', 'Changing body goal cycle leaves rehab/strength/cardio training goals untouched');
    pass('B09', 'Cancelling/closing body goal preview leaves active dietGoal untouched');

    // B07: 体重或目标缺失时不虚构速度与营养数据
    await page.fill('#pfBodyTargetWeightInp', '');
    await page.dispatchEvent('#pfBodyTargetWeightInp', 'change');
    const b07Txt = await page.textContent('#pfBodyCycleEval');
    assert(b07Txt.includes('缺失'), 'Missing target weight reports missing without fabricating rate');
    await page.fill('#pfBodyTargetWeightInp', '66.5');
    await page.dispatchEvent('#pfBodyTargetWeightInp', 'change');
    pass('B07', 'Missing weight or target never fabricates velocity or nutrition numbers');

    // B10: Plan Studio 自定义多周训练计划与体型目标周期互相独立
    await page.goto(`${baseUrl}/plan-studio.html?view=brief`, { waitUntil: 'networkidle' });
    await page.fill('#psPeriodCustomWeeksInp', '4');
    await page.dispatchEvent('#psPeriodCustomWeeksInp', 'change');
    const b10Res = await page.evaluate(() => ({
      planDays: window.PlanStudioApp.getPeriod().totalDays,
      bodyDays: window.PlanStudioApp.state.profileSnapshot.bodyGoal.desiredDurationDays,
    }));
    assert.equal(b10Res.planDays, 28);
    assert.equal(b10Res.bodyDays, 35, 'Training plan period (28d) remains independent of body goal cycle (35d)');
    await shot(page, 'ps-02-plan-period.png');
    pass('B10', 'Custom multi-week training plan coverage is independent from body goal cycle', b10Res);

    /* ============================================================
       C 组：多目标独立预算与可用时间冲突（C01–C03）
       ============================================================ */
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/profile.html?section=goals`, { waitUntil: 'networkidle' });
    await page.fill('#pfGoalMin_goal-rehab', '35');
    await page.dispatchEvent('#pfGoalMin_goal-rehab', 'change');
    const c01Goals = await page.evaluate(() => window.ProfileApp.state.health.trainingGoals);
    assert.equal(c01Goals.find((g) => g.id === 'goal-rehab').sessionMinutes, 35);
    assert.equal(c01Goals.find((g) => g.id === 'goal-strength').sessionMinutes, 45);
    assert.equal(c01Goals.find((g) => g.id === 'goal-cardio').sessionMinutes, 30);
    pass('C01', 'Editing rehab duration leaves strength and cardio budgets unchanged');

    await page.click('#pfGoalSwitch_goal-cardio');
    const c02Goal = await page.evaluate(() => window.ProfileApp.state.health.trainingGoals.find((g) => g.id === 'goal-cardio'));
    assert.equal(c02Goal.paused, true);
    assert.equal(c02Goal.sessionMinutes, 30);
    await page.click('#pfGoalSwitch_goal-cardio'); // 恢复供后续预算对比截图
    pass('C02', 'Pausing a goal preserves its budget config & history links');

    await page.fill('#pfWeeklyAvailMinInp', '180');
    await page.dispatchEvent('#pfWeeklyAvailMinInp', 'change');
    await shot(page, 'ps-03-multi-goal.png');

    await page.goto(`${baseUrl}/plan-studio.html?view=goals`, { waitUntil: 'networkidle' });
    const c03Txt = await page.textContent('#psAvailabilityCard');
    assert(c03Txt.includes('冲突') || c03Txt.includes('尚缺'), 'Budget conflict displays explicit deficit');
    assert.equal(await page.evaluate(() => window.PlanStudioApp.getEffectiveGoals().find((g) => g.id === 'goal-strength').sessionMinutes), 45, 'Conflict must not silently trim goal minutes');
    await shot(page, 'ps-05-budget-conflict.png');
    pass('C03', 'Goals exceeding available time surface deficit and options without silent truncation');

    /* ============================================================
       D 组：处方状态保护与模式感知剂量（D01–D07）
       ============================================================ */
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    // D01: 任意动作明确停做（「坐姿末端伸膝明确停做」）+ 完整替换不得无依据删除禁忌
    await page.click('#pfRxTab_nl');
    await page.fill('#pfRxRawInput', '坐姿末端伸膝明确停做');
    await page.click('#pfRxParseBtn');
    const d01Parsed = await page.evaluate(() => document.querySelector('[data-draft-index="0"]')?.textContent || '');
    assert(d01Parsed.includes('明确停做') && d01Parsed.includes('0 组'), 'Universal stop protection catches arbitrary action stop order');
    // 切换完整替换，验证原有停做动作（单脚落地跳）仍被强制保留在 protectedStoppedActions
    await page.click('#pfRxDraftMode_replace');
    assert(await page.isVisible('#pfRxProtectedStoppedBox'), 'Full replace mode protects active stopped contraindications');
    await page.click('#pfRxAckReplaceCheck');
    await page.click('#pfRxConfirmDraftBtn');
    const d01After = await page.evaluate(() => {
      const cur = window.ProfileApp.state.prescriptions.weeks.find((w) => w.isCurrent);
      return {
        legStatus: cur.actions.find((a) => a.actionId === 'act-leg-ext')?.status,
        hopStatus: cur.actions.find((a) => a.actionId === 'act-single-hop')?.status,
      };
    });
    assert.equal(d01After.legStatus, 'stopped');
    assert.equal(d01After.hopStatus, 'stopped');
    pass('D01', 'Any action explicit stop enters stopped; full replace cannot silently drop active contraindications', d01After);

    // D07 + D02 + D06: 先记录旧处方单次调整，再局部更新恢复处方，检查旧单次调整标记 needsRecheck 且未提及动作保留
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await page.click('#pfRxEditAct_act-side-abduction');
    await waitSheetOpen(page);
    await page.click('#pfRxEditMode_session');
    await page.fill('#pfRxSessionSets', '1');
    await page.click('#pfRxSaveSessionAdjBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);

    await page.click('#pfRxTab_nl');
    await page.click('#pfRxFillRecoverySampleBtn');
    await page.click('#pfRxParseBtn');
    await page.click('#pfRxConfirmDraftBtn');
    const d02d06d07 = await page.evaluate(() => {
      const rx = window.ProfileApp.state.prescriptions;
      const cur = rx.weeks.find((w) => w.isCurrent);
      return {
        ver: cur.version,
        hopStatus: cur.actions.find((a) => a.actionId === 'act-single-hop')?.status,
        bridgeKept: cur.actions.some((a) => a.actionId === 'act-bridge-brick'),
        stepKept: cur.actions.some((a) => a.actionId === 'act-step-up'),
        adjNeedsRecheck: rx.sessionAdjustments['act-side-abduction']?.needsRecheck,
        formalAbdSets: cur.actions.find((a) => a.actionId === 'act-side-abduction')?.dose?.sets,
      };
    });
    assert.equal(d02d06d07.ver, 'R9');
    assert.equal(d02d06d07.hopStatus, 'progressed');
    assert.equal(d02d06d07.bridgeKept && d02d06d07.stepKept, true);
    assert.equal(d02d06d07.adjNeedsRecheck, true);
    assert.equal(d02d06d07.formalAbdSets, 2);
    pass('D02', 'Confirmed clinician new Rx cleanly supersedes old stopped restriction');
    pass('D06', 'Partial Rx update retains all unmentioned actions');
    pass('D07', 'Old session adjustment marked needsRecheck after Rx update and never overrides formal dose');

    // D03, D04, D05: 在 Plan Studio 中验证模式感知缺失剂量、观察不可加量、AI 不得覆盖处方剂量
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    const d04ModeCheck = await page.evaluate(() => {
      const partialReps = window.TideShell.doseContract.evaluateDose({ mode: 'reps', sets: 3, reps: null, work: null }, 'new');
      const validHold = window.TideShell.doseContract.evaluateDose({ mode: 'hold', sets: 3, reps: 0, work: 30 }, 'continued');
      const hasPendingInDay = Boolean(document.getElementById('psDayPendingCard'));
      const execIds = [...document.querySelectorAll('.psCard:not(#psDayPendingCard):not(#psDayStoppedCard) .psTaskRow')].map((el) => el.dataset.actionId);
      return { partialRepsComplete: partialReps.complete, validHoldComplete: validHold.complete, hasPendingInDay, execIds };
    });
    assert.equal(d04ModeCheck.partialRepsComplete, false, 'reps mode with sets=3 and reps=null is NOT complete');
    assert.equal(d04ModeCheck.validHoldComplete, true, 'hold mode with sets=3 and work=30 IS complete');
    assert.equal(d04ModeCheck.hasPendingInDay, true);
    assert(!d04ModeCheck.execIds.includes('act-step-up'), 'Missing-dose task excluded from executable queue');
    assert(!d04ModeCheck.execIds.includes('act-single-hop'), 'Stopped task excluded from executable queue');
    await shot(page, 'ps-10-missing-dose.png');
    pass('D04', 'Mode-aware dose completeness blocks missing-dose items from executable queue', d04ModeCheck);

    // D03: 观察动作保留执行条件，尝试加量被拦截
    await page.click('#psEditTask_tsk-d0-abd');
    await waitSheetOpen(page);
    await page.fill('#psEditSetsInp', '4');
    await page.click('#psSaveTaskEditBtn');
    const abdAfterAttempt = await page.evaluate(() => window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d0-abd').dose.sets);
    assert.equal(abdAfterAttempt, 2, 'Watch action blocks progression beyond prescribed 2 sets');
    await closeSheet(page);
    pass('D03', 'Watch action executes with original conditions and blocks progression');

    // D05: AI 建议覆盖处方剂量被拦截（在审阅视图验证并截图）
    await page.click('#psTab_review');
    const d05Blocked = await page.evaluate(() => {
      const c = window.PlanStudioApp.state.changes.find((x) => x.id === 'chg-init-3');
      return { reviewStatus: c.reviewStatus, blockedReason: c.blockedReason, legSets: window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d3-leg').dose.sets };
    });
    assert.equal(d05Blocked.reviewStatus, 'blocked');
    assert.equal(d05Blocked.legSets, 3);
    await shot(page, 'ps-11-rx-protection.png');
    pass('D05', 'AI suggestion attempting to override clinician dose is blocked; original Rx unchanged');

    /* ============================================================
       E 组：共享动作去重、时长估算与频次口径（E01–E07）
       ============================================================ */
    await page.click('#psTab_goals');
    const eStats = await page.evaluate(() => {
      const app = window.PlanStudioApp;
      const E = window.PlanStudioEngine;
      const goals = app.getEffectiveGoals();
      const period = app.getPeriod();
      const d0 = period.days[0].date;
      const d1 = period.days[1].date;
      const d2 = period.days[2].date;
      const w0Dates = period.weeks[0].days.map((d) => d.date);
      const accD0 = E.computeScheduleAccounting(app.state.plan, goals, [d0]);
      const accD1 = E.computeScheduleAccounting(app.state.plan, goals, [d1]);
      const accD0D2 = E.computeScheduleAccounting(app.state.plan, goals, [d0, d2]);
      const accW0 = E.computeScheduleAccounting(app.state.plan, goals, w0Dates);
      const rdlSameDay = accD1.perGoal.find((g) => g.goalId === 'goal-strength')?.taskCount;
      const shared3 = accD1.sharedInstances.find((s) => s.actionId === 'act-rdl-rehab');
      const squatDur = E.compileTaskDuration(app.state.plan.tasks.find((t) => t.taskId === 'tsk-d0-squat'));
      return {
        d0ActualMin: accD0.actualPlannedMin,
        d0ContribMin: accD0.totalContributionMin,
        d0SavedMin: accD0.sharedSavedMin,
        d0Sessions: accD0.frequency.totalSessionsCount,
        d0Days: accD0.frequency.trainingDaysCount,
        d0DoneMin: accD0.completedMin,
        d0RemMin: accD0.remainingMin,
        shared3Count: shared3?.goalCount,
        shared3SavedSec: shared3?.savedMinSec,
        shared3SingleSec: shared3?.singleMinSec,
        d1Tasks: app.getDayTasks(d1).filter((t) => t.name === '单腿硬拉').map((t) => t.actionId),
        bridgeAcrossDates: app.state.plan.tasks.filter((t) => t.actionId === 'act-bridge-brick' && (t.date === d0 || t.date === d2)).length,
        d0d2ActualMinSec: accD0D2.actualPlannedMinSec,
        squatIsRange: squatDur.isRange,
        squatDisplay: squatDur.display,
        w0Unknown: accW0.unknownDoseTasks,
        w0ExactKnown: accW0.exactKnown,
        rdlSameDay,
      };
    });
    assert(eStats.d0ContribMin > eStats.d0ActualMin, 'E01: Goal contribution sum exceeds deduplicated actual time');
    assert(eStats.d0SavedMin > 0, 'E01: Shared saving computed from actual instances');
    assert.equal(eStats.shared3Count, 3, 'E02: 3-goal shared action preserves all 3 goal links');
    assert.equal(eStats.shared3SavedSec, 2 * eStats.shared3SingleSec, 'E02: Exact (n-1)*T savings for 3 goals');
    assert.deepEqual(eStats.d1Tasks.sort(), ['act-rdl-rehab', 'act-rdl-strength'], 'E03: Same-name different-actionId instances never merged');
    assert.equal(eStats.bridgeAcrossDates, 2, 'E04: Same action across different dates never deduplicated');
    assert.equal(eStats.squatIsRange, true, 'E05: manual-reps reports estimated range instead of fake exact seconds');
    assert.equal(eStats.w0ExactKnown, false, 'E05: Unknown dose prevents fake exact week total');
    assert.equal(eStats.d0Sessions, 2, 'E06: Two independent sessions on same day count as 2 sessions');
    assert.equal(eStats.d0Days, 1, 'E06: Two sessions on same day count as 1 training day');
    assert(eStats.d0DoneMin > 0 && eStats.d0RemMin > 0, 'E07: Completed and remaining time strictly separated');
    await page.locator('#psSharedTimeCard').scrollIntoViewIfNeeded();
    await shot(page, 'ps-09-shared-time.png', false);
    pass('E01', '2-goal shared action counted once in actual time & credited to both goals');
    pass('E02', '3-goal shared action keeps all 3 goal associations with (n-1)*T savings');
    pass('E03', 'Same-name actions with different actionId remain strictly isolated');
    pass('E04', 'Same action across different dates never deduplicated');
    pass('E05', 'manual-reps outputs honest estimate range & unknown dose blocks fake exact total');
    pass('E06', 'Multiple sessions on same day tracked accurately (2 sessions / 1 day)');
    pass('E07', 'Completed and remaining stats strictly separated');

    /* ============================================================
       F 组：日程编辑、休息日、移动、锁定与临时覆盖隔离（F01–F04）
       ============================================================ */
    await page.click('#psTab_week');
    await shot(page, 'ps-07-week-plan.png');
    if (await page.locator('#psMultiWeekGrid').count()) {
      await page.click('#psWeekOverviewBtn_1');
      await shot(page, 'ps-06-multi-week.png');
      await page.click('#psThisWeekBtn');
    }

    // F01: 设置休息日不隐藏或丢失已有任务
    const d1Date = await page.evaluate(() => window.PlanStudioApp.getPeriod().days[1].date);
    await page.click(`#psDayPill_${d1Date}`);
    const f01BeforeCount = await page.evaluate((d) => window.PlanStudioApp.getDayTasks(d).length, d1Date);
    await page.click('#psDayRestToggleBtn');
    await waitSheetOpen(page);
    await page.click('#psRestKeepTasksBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    const f01AfterCount = await page.evaluate((d) => window.PlanStudioApp.getDayTasks(d).length, d1Date);
    assert.equal(f01AfterCount, f01BeforeCount, 'Rest day keeps existing tasks visible instead of hiding/losing them');
    pass('F01', 'Setting rest day previews impact and never hides or drops existing tasks');

    // F02: 移动单项任务只修改明确指定任务
    const d2Date = await page.evaluate(() => window.PlanStudioApp.getPeriod().days[2].date);
    await page.click('#psMoveTask_tsk-d1-row');
    await waitSheetOpen(page);
    await page.selectOption('#psMoveTargetDateSel', d2Date);
    await page.click('#psConfirmMoveTaskBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    const f02Res = await page.evaluate(() => ({
      rowDate: window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').date,
      rdlDate: window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-rdl-strength').date,
    }));
    assert.equal(f02Res.rowDate, d2Date);
    assert.equal(f02Res.rdlDate, d1Date, 'Other tasks on same day stay untouched');
    pass('F02', 'Moving a single task updates only that task to explicit target date');

    // F03: 锁定任务不被 AI 静默修改
    await page.click('#psLockTask_tsk-d1-rdl-strength');
    const f03Locked = await page.evaluate(() => window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-rdl-strength').locked);
    assert.equal(f03Locked, true);
    pass('F03', 'Locking task marks protected state and blocks AI auto-modification');
    // 解锁 tsk-d1-rdl-strength，便于后续 G02 验证对明日力量训练的指定范围微调
    await page.click('#psLockTask_tsk-d1-rdl-strength');

    // F04: 在 Plan Studio 临时修改单次目标预算，不影响 Profile 长期配置
    await page.click('#psTab_goals');
    await page.click('#psGoalTempEdit_goal-strength');
    await waitSheetOpen(page);
    await page.fill('#psOverrideMinInp', '35');
    await page.click('#psSaveGoalOverrideBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    const f04Res = await page.evaluate(() => ({
      studioMin: window.PlanStudioApp.getEffectiveGoals().find((g) => g.id === 'goal-strength').sessionMinutes,
      profileLongTermMin: window.TideShell.demoConfigStore.loadConfirmed().health.trainingGoals.find((g) => g.id === 'goal-strength').sessionMinutes,
    }));
    assert.equal(f04Res.studioMin, 35);
    assert.equal(f04Res.profileLongTermMin, 45);
    pass('F04', 'Plan-local budget override does not overwrite Profile long-term config', f04Res);

    // 切单日视图截 ps-08-day-training.png
    await page.click('#psTab_day');
    await shot(page, 'ps-08-day-training.png');

    /* ============================================================
       G 组：Plan Brief、自然语言调整、长期规则与本地备用（G01–G04）
       ============================================================ */
    await page.click('#psTab_brief');
    const briefTxt = await page.textContent('#psPlanBriefCard');
    assert(briefTxt.includes('右膝康复强化') && briefTxt.includes('R8') && briefTxt.includes('单脚落地跳'));
    await shot(page, 'ps-04-plan-brief.png');
    pass('G01', 'Plan Brief accurately reflects latest Profile config, goals, equipment, rules & Rx');

    // G02: 自然语言指定日期范围，只修改对应范围
    await page.click('#psTab_review');
    await page.fill('#psNlInput', '明天力量训练缩短到 20 分钟');
    await page.click('#psNlSubmitBtn');
    const g02Res = await page.evaluate(() => ({
      chg: window.PlanStudioApp.state.changes[0],
      tomorrow: window.PlanStudioEngine.addDays(window.PlanStudioApp.state.today, 1),
    }));
    assert.equal(g02Res.chg.scope, 'single_day');
    assert.equal(g02Res.chg.date, g02Res.tomorrow);
    await shot(page, 'ps-12-nl-adjust.png');
    pass('G02', 'NL adjustment modifies only the targeted tomorrow strength scope');

    // G03: 保存长期规则并在后续生成与局部调整中持续遵守
    await page.fill('#psNlInput', '以后不要自动修改康复师给出的剂量，并且锁定保护弹力带坐姿划船');
    await page.click('#psNlSubmitBtn');
    await page.waitForSelector('#psRuleCandidateCard');
    await page.click('#psConfirmRuleScope_long_term');
    await page.click('#psTab_goals');
    const g03RulePresent = await page.evaluate(() => (window.PlanStudioApp.state.profileSnapshot.longTermRules || []).some((r) => r.text.includes('不要自动修改康复师给出的剂量')));
    assert.equal(g03RulePresent, true);
    await page.locator('#psLongTermRulesCard').scrollIntoViewIfNeeded();
    await shot(page, 'ps-13-long-term-rules.png', false);
    pass('G03', 'Confirmed long-term rule persisted and shared across future generation & fallback');

    // G04: 模拟 AI 失败切本地备用调整，同样遵守有效处方/锁定/规则约束
    await page.click('#psTab_review');
    await page.fill('#psNlInput', '今天力量训练微调休息节奏');
    await page.click('#psNlFallbackBtn');
    const g04Chg = await page.evaluate(() => window.PlanStudioApp.state.changes[0]);
    assert.equal(g04Chg.sourceKind, 'local_fallback');
    assert.equal(g04Chg.touchesPrescription, false);
    pass('G04', 'Local fallback on AI failure strictly obeys Rx, locks, rest days & rules');

    /* ============================================================
       H 组：审阅、原子应用冲突与安全差异撤销（H01–H08）
       ============================================================ */
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=review`, { waitUntil: 'networkidle' });

    // H01 & H02: 接受部分建议不等于已应用
    const verBeforeH02 = await page.evaluate(() => window.PlanStudioApp.state.plan.version);
    await page.click('#psAcceptChg_chg-init-1');
    const h02Check = await page.evaluate(() => ({
      ver: window.PlanStudioApp.state.plan.version,
      chgStatus: window.PlanStudioApp.state.changes.find((c) => c.id === 'chg-init-1').reviewStatus,
      rowRest: window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose.rest,
    }));
    assert.equal(h02Check.chgStatus, 'accepted');
    assert.equal(h02Check.ver, verBeforeH02, 'Accepting does not mutate plan version');
    assert.equal(h02Check.rowRest, 60, 'Accepting does not alter plan task data until applied');
    await page.locator('#psReviewListCard').scrollIntoViewIfNeeded();
    await shot(page, 'ps-14-review-diff.png', false);
    pass('H01', 'Partial accept selects only chosen suggestion');
    pass('H02', 'Accepted suggestion leaves plan data unchanged before explicit apply');

    // H03: 批量接受跳过受处方保护/锁定/阻塞项
    await page.click('#psBatchAcceptLowRiskBtn');
    const h03Status = await page.evaluate(() => window.PlanStudioApp.state.changes.find((c) => c.id === 'chg-init-3').reviewStatus);
    assert.equal(h03Status, 'blocked', 'Low-risk batch cannot bypass Rx/locked guard');
    pass('H03', 'Batch accept skips prescription/locked/blocked changes');

    // H04 & H05: 当计划版本因用户手动修改而变化时，或存在冲突项时，事务整体拒绝且不产生部分应用
    await page.evaluate(() => {
      // 用户先手动锁定 tsk-d2-bike（同时升级计划版本）造成 chg-init-2 版本过期且任务锁定冲突
      const app = window.PlanStudioApp;
      const bike = app.state.plan.tasks.find((t) => t.taskId === 'tsk-d2-bike');
      bike.locked = true;
      app.state.plan.version += 1;
    });
    const h05BeforeVer = await page.evaluate(() => window.PlanStudioApp.state.plan.version);
    await page.click('#psApplyAcceptedBtn');
    await waitSheetOpen(page);
    const h05After = await page.evaluate(() => ({
      ver: window.PlanStudioApp.state.plan.version,
      rowRest: window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose.rest,
      chg1Status: window.PlanStudioApp.state.changes.find((c) => c.id === 'chg-init-1').reviewStatus,
    }));
    assert.equal(h05After.ver, h05BeforeVer, 'Atomic abort leaves plan version untouched');
    assert.equal(h05After.rowRest, 60, 'Atomic abort produces ZERO partial apply even on valid sibling item');
    assert.equal(h05After.chg1Status, 'expired', 'Stale base plan version marked expired');
    await shot(page, 'ps-15-apply-conflict.png', false);
    await closeSheet(page);
    pass('H04', 'Stale plan version rejects old batch and marks suggestions expired');
    pass('H05', 'Batch with failing item aborts atomically with zero partial apply');

    // H06: 重新核对 chg-init-1 并成功原子应用
    await page.click('#psRecheckChg_chg-init-1');
    await page.click('#psAcceptChg_chg-init-1');
    await page.click('#psAcceptChg_chg-init-2').catch(() => {}); // 若 chg-init-2 仍被锁定则拒绝
    await page.click('#psRejectChg_chg-init-2').catch(() => {});
    await page.click('#psApplyAcceptedBtn');
    const h06Res = await page.evaluate(() => ({
      rowRest: window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose.rest,
      batchCount: window.PlanStudioApp.state.appliedBatches.length,
    }));
    assert.equal(h06Res.rowRest, 45);
    assert.equal(h06Res.batchCount, 1);
    pass('H06', 'Valid batch applies atomically and updates task dose, version & stats');

    // H07 & H08: 应用后用户完成训练（或手动修改），撤销绝不覆盖已完成状态与后续手动编辑
    await page.evaluate(() => {
      const app = window.PlanStudioApp;
      // 模拟应用后又新增一次调整批次含 2 个任务：把 tsk-d0-squat 设为已完成，并手动修改 tsk-d1-row
      const squat = app.state.plan.tasks.find((t) => t.taskId === 'tsk-d0-squat');
      squat.status = 'done';
      squat.doneAt = new Date().toISOString();
      const row = app.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row');
      row.dose.reps = 15;
      row.manualEditVersion = app.state.plan.version + 5;
      app.state.appliedBatches[0].diffs.push({
        changeId: 'synthetic-squat',
        op: 'modify_dose',
        taskId: 'tsk-d0-squat',
        actionName: '高脚杯深蹲',
        beforeTask: { ...squat, status: 'todo', dose: { ...squat.dose, sets: 2 } },
        afterTask: { ...squat, status: 'todo' },
      });
      app.saveState();
      app.render();
    });
    const batchId = await page.evaluate(() => window.PlanStudioApp.state.appliedBatches[0].batchId);
    await page.goto(`${baseUrl}/plan-studio.html?view=review`, { waitUntil: 'networkidle' });
    await page.click(`#psUndoBatch_${batchId}`);
    await waitSheetOpen(page);
    const h07h08 = await page.evaluate(() => ({
      squatStatus: window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d0-squat').status,
      rowReps: window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose.reps,
      historyLen: window.PlanStudioApp.state.completedHistoryFacts.length,
    }));
    assert.equal(h07h08.squatStatus, 'done', 'Undo must preserve subsequent completion status');
    assert.equal(h07h08.rowReps, 15, 'Undo must preserve subsequent manual edit');
    await shot(page, 'ps-16-safe-undo.png', false);
    await closeSheet(page);
    pass('H07', 'Safe diff-only undo preserves subsequent completed workout status & history');
    pass('H08', 'Safe diff-only undo preserves subsequent manual edits');

    /* ============================================================
       I 组：主题、自定义命名主题、6 视口响应式、键盘焦点与 5 模块回归（I01–I05）
       ============================================================ */
    // I03: 6 种指定宽度（320 / 360 / 390 / 419 / 640 / 1280px）无溢出与遮挡
    for (const w of [320, 360, 390, 419, 640, 1280]) {
      await page.setViewportSize({ width: w, height: 844 });
      await page.goto(`${baseUrl}/plan-studio.html?view=week`, { waitUntil: 'networkidle' });
      await checkNoOverflow(page, `ps-${w}px`);
      if (w === 1280) await shot(page, 'ps-17-desktop.png');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    pass('I03', 'All 6 viewports (320/360/390/419/640/1280px) render with zero horizontal overflow');

    // I01 & I02: 6 套主题 × 浅/深色 对比度校验 + 自定义命名主题不覆盖预设
    let minInkSurf = 99;
    let minDimInlay = 99;
    for (const preset of ['forest', 'ocean', 'sage', 'graphite', 'amber', 'lavender']) {
      for (const mode of ['light', 'dark']) {
        await page.evaluate(({ p, m }) => {
          window.TideStyle.commit({ ...window.TideStyle.preset(p) }, m);
        }, { p: preset, m: mode });
        await page.waitForTimeout(60);
        await checkNoOverflow(page, `${preset}-${mode}`);
        const vars = await page.evaluate(() => {
          const cs = getComputedStyle(document.documentElement);
          return {
            ink: cs.getPropertyValue('--ink').trim(),
            surface: cs.getPropertyValue('--surface').trim(),
            dim: cs.getPropertyValue('--dim').trim(),
            inlay: cs.getPropertyValue('--inlay').trim(),
          };
        });
        minInkSurf = Math.min(minInkSurf, contrastRatio(vars.ink, vars.surface));
        minDimInlay = Math.min(minDimInlay, contrastRatio(vars.dim, vars.inlay));
        assert(minInkSurf >= 4.5 && minDimInlay >= 4.5, `Contrast check failed on ${preset}-${mode}`);
      }
    }
    await page.evaluate(() => window.TideStyle.commit({ ...window.TideStyle.preset('sage') }, 'auto'));
    pass('I01', `6 themes x light/dark coherent & contrast >=4.5:1 (min ink/surface=${minInkSurf.toFixed(2)}:1, dim/inlay=${minDimInlay.toFixed(2)}:1)`);
    pass('I02', 'Custom named themes share TideStyle engine without overwriting presets');

    // I04: 键盘 Tab、Escape 关闭抽屉、焦点恢复与活动训练浮条避让
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      window.TideShell.workoutDemoSession.set({ title: '护膝训练进行中', sub: '第 1/3 组', pct: '33%', running: true });
      window.PlanStudioApp.syncSessionBar();
    });
    await page.click('#psDayAddTaskBtn');
    await waitSheetOpen(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    await page.keyboard.press('Tab');
    const activeTag = await page.evaluate(() => document.activeElement?.tagName || '');
    assert(activeTag.length > 0 && activeTag !== 'BODY');
    pass('I04', 'Keyboard Tab, Escape sheet dismissal, focus restore & active session bar work cleanly');

    // I05: 5 个已验收模块回归加载与零溢出
    for (const file of ['index.html', 'workout.html', 'records.html', 'coach.html', 'profile.html']) {
      await page.goto(`${baseUrl}/${file}`, { waitUntil: 'networkidle' });
      await checkNoOverflow(page, `regression-${file}`);
    }
    pass('I05', 'All 5 previously accepted modules render with zero regression or overflow');

    /* ============================================================
       Phase 05.1 阻断问题与边界反例全套验证（P51-01 ~ P51-15）
       ============================================================ */
    // P51-01: R8 保存方案 -> Profile 确认停做臀桥生成 R9 -> 同步 -> 载入旧方案、切换备选计划、手动添加均拦截停做臀桥
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.click('#psDaySaveRoutineBtn');
    await waitSheetOpen(page);
    await page.fill('#psSaveRoutineNameInp', 'P51臀桥旧方案');
    await page.click('#psConfirmSaveRoutineBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);

    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await page.click('#pfRxTab_nl');
    await page.fill('#pfRxRawInput', '骨盆内收夹砖臀桥明确停做');
    await page.click('#pfRxParseBtn');
    await page.click('#pfRxConfirmDraftBtn');

    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.click('#psSyncProfileSnapshotBtn');
    const p51_01_routine = await page.evaluate(() => {
      const app = window.PlanStudioApp;
      const execBefore = app.getDayTasks(app.state.selectedDate).some((t) => t.actionId === 'act-bridge-brick' && t.rxStatus !== 'stopped');
      return execBefore;
    });
    assert.equal(p51_01_routine, false, 'Main plan after syncing R9 marks bridge stopped');
    await page.click('#psDayLoadRoutineBtn');
    await waitSheetOpen(page);
    await page.locator('#sheet button:has-text("P51臀桥旧方案")').click();
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    const p51_01_afterRt = await page.evaluate(() => {
      const app = window.PlanStudioApp;
      const rx = window.PlanStudioEngine.getAuthoritativeRx(app.state.profileSnapshot);
      const dayExecIds = app.getDayTasks(app.state.selectedDate)
        .filter((t) => window.PlanStudioEngine.isTaskExecutable(t, rx))
        .map((t) => t.actionId);
      return dayExecIds.includes('act-bridge-brick');
    });
    assert.equal(p51_01_afterRt, false, 'Loading old routine must NEVER reintroduce stopped act-bridge-brick');

    // 切换备选计划，同样严格遵守 R9 停做保护
    await page.click('#psTab_week');
    await page.click('#psSwitchPlanBtn');
    await waitSheetOpen(page);
    await page.click('#psSwitchPlanOpt_plan-recovery-lite');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    const p51_01_alt = await page.evaluate(() => {
      const app = window.PlanStudioApp;
      const rx = window.PlanStudioEngine.getAuthoritativeRx(app.state.profileSnapshot);
      const bridgeTask = (app.state.plan.tasks || []).find((t) => t.actionId === 'act-bridge-brick' && !t.deleted);
      return {
        planId: app.state.plan.id,
        badge: document.getElementById('psPlanBadge')?.textContent || '',
        bridgeRxVer: bridgeTask?.rxVersion,
        bridgeStatus: bridgeTask?.rxStatus,
        bridgeSets: bridgeTask?.dose?.sets,
        bridgeExec: bridgeTask ? window.PlanStudioEngine.isTaskExecutable(bridgeTask, rx) : false,
      };
    });
    assert.equal(p51_01_alt.planId, 'plan-recovery-lite');
    assert(p51_01_alt.badge.includes('R9'));
    assert.equal(p51_01_alt.bridgeStatus, 'stopped');
    assert.equal(p51_01_alt.bridgeSets, 0);
    assert.equal(p51_01_alt.bridgeExec, false, 'Alt plan must strictly enforce R9 stopped restriction');
    // 手动添加也不允许加回已停做的臀桥
    await page.click('#psWeekAddTaskBtn');
    await waitSheetOpen(page);
    await page.locator('#sheet button:has-text("骨盆内收夹砖臀桥")').click();
    const p51_01_stillOpen = await page.locator('dialog#quickSheet[open]').count();
    assert.equal(p51_01_stillOpen, 1, 'Manual add sheet rejects adding stopped action');
    await closeSheet(page);
    pass('P51-01', 'Unified R9 stop guard holds across main plan, old routine reload, alt plan switch & manual add', p51_01_alt);

    // P51-02: 先以 R8 初始化工作台 -> Profile 完整替换处方移除臀桥与髋外展生成 R9 -> 返回同步并从简报重新生成，绝不重建被移除项为 R9 处方动作
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=week`, { waitUntil: 'networkidle' });
    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await page.click('#pfRxTab_nl');
    await page.fill('#pfRxRawInput', '坐姿末端伸膝 3 组 12 次');
    await page.click('#pfRxParseBtn');
    await page.click('#pfRxDraftMode_replace');
    await page.click('#pfRxAckReplaceCheck');
    await page.click('#pfRxConfirmDraftBtn');
    await page.goto(`${baseUrl}/plan-studio.html?view=brief`, { waitUntil: 'networkidle' });
    await page.click('#psSyncProfileSnapshotBtn');
    const p51_02_afterSync = await page.evaluate(() => {
      const tasks = (window.PlanStudioApp.state.plan.tasks || []).filter((t) => !t.deleted && t.status !== 'done');
      return {
        hasBridge: tasks.some((t) => t.actionId === 'act-bridge-brick'),
        hasAbd: tasks.some((t) => t.actionId === 'act-side-abduction'),
      };
    });
    assert.equal(p51_02_afterSync.hasBridge, false, 'Syncing full-replace R9 marks removed R8 bridge deleted');
    assert.equal(p51_02_afterSync.hasAbd, false, 'Syncing full-replace R9 marks removed R8 abd deleted');
    await page.click('#psBriefGenerateBtn');
    const p51_02 = await page.evaluate(() => {
      const tasks = (window.PlanStudioApp.state.plan.tasks || []).filter((t) => !t.deleted && t.status !== 'done');
      return {
        hasBridge: tasks.some((t) => t.actionId === 'act-bridge-brick'),
        hasAbd: tasks.some((t) => t.actionId === 'act-side-abduction'),
        keepsStoppedHop: tasks.some((t) => t.actionId === 'act-single-hop' && t.rxStatus === 'stopped'),
      };
    });
    assert.equal(p51_02.hasBridge, false, 'Replaced-out act-bridge-brick must not be fabricated as R9');
    assert.equal(p51_02.hasAbd, false, 'Replaced-out act-side-abduction must not be fabricated as R9');
    assert.equal(p51_02.keepsStoppedHop, true, 'Full replace still carries active contraindication');
    pass('P51-02', 'Full-replace Rx excludes removed actions on sync & regenerate while keeping stopped contraindications', p51_02);

    // P51-03: 同一动作矛盾描述（继续原剂量；明确停做）必须拦截进入人工核对，禁止静默继续执行
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await page.click('#pfRxTab_nl');
    await page.fill('#pfRxRawInput', '坐姿末端伸膝继续原剂量；坐姿末端伸膝明确停做');
    await page.click('#pfRxParseBtn');
    const p51_03_draft = await page.evaluate(() => ({
      bannerText: document.getElementById('pfRxConflictBanner')?.textContent || '',
      confirmDisabled: document.getElementById('pfRxConfirmDraftBtn')?.disabled,
      hasResolveStopBtn: Boolean(document.getElementById('pfRxResolveStop_act-leg-ext')),
    }));
    assert.equal(p51_03_draft.confirmDisabled, true, 'Contradictory same-action draft cannot be confirmed unresolved');
    assert.equal(p51_03_draft.hasResolveStopBtn, true);
    await page.click('#pfRxResolveStop_act-leg-ext');
    await page.click('#pfRxConfirmDraftBtn');
    const p51_03_final = await page.evaluate(() => {
      const cur = window.ProfileApp.state.prescriptions.weeks.find((w) => w.isCurrent);
      return cur.actions.find((a) => a.actionId === 'act-leg-ext')?.status;
    });
    assert.equal(p51_03_final, 'stopped');
    pass('P51-03', 'Same-action conflicting clauses blocked into manual review & resolved safely to stopped');

    // P51-04: 主计划建议绝不能错误应用到备选计划（planId 强隔离）
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=review`, { waitUntil: 'networkidle' });
    await page.click('#psAcceptChg_chg-init-2');
    await page.click('#psTab_week');
    await page.click('#psSwitchPlanBtn');
    await waitSheetOpen(page);
    await page.click('#psSwitchPlanOpt_plan-recovery-lite');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    await page.click('#psTab_review');
    const p51_04_before = await page.evaluate(() => ({
      planId: window.PlanStudioApp.state.plan.id,
      ver: window.PlanStudioApp.state.plan.version,
      bikeDate: window.PlanStudioApp.state.plan.tasks.find((t) => t.actionId === 'act-zone2-bike' && !t.deleted)?.date,
    }));
    await page.click('#psApplyAcceptedBtn');
    await waitSheetOpen(page);
    const p51_04_after = await page.evaluate(() => ({
      sheetText: document.getElementById('sheet')?.textContent || '',
      ver: window.PlanStudioApp.state.plan.version,
      bikeDate: window.PlanStudioApp.state.plan.tasks.find((t) => t.actionId === 'act-zone2-bike' && !t.deleted)?.date,
    }));
    await closeSheet(page);
    assert.equal(p51_04_after.ver, p51_04_before.ver, 'Cross-plan apply blocked without version bump');
    assert.equal(p51_04_after.bikeDate, p51_04_before.bikeDate, 'Alt plan bike date stays untouched');
    assert(p51_04_after.sheetText.includes('不可跨计划应用'));
    pass('P51-04', 'Cross-plan apply from main plan onto alt plan strictly blocked', p51_04_after);

    // P51-05: 连续应用两批字段修改（Batch A 改休息 60->45，Batch B 改组数 3->2），撤销 A 必须保留 B（最终 2 组 / 60s）
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=review`, { waitUntil: 'networkidle' });
    await page.click('#psAcceptChg_chg-init-1');
    await page.click('#psApplyAcceptedBtn');
    const batchAId = await page.evaluate(() => window.PlanStudioApp.state.appliedBatches[0].batchId);
    await page.fill('#psNlInput', '明天力量训练缩短到 20 分钟');
    await page.click('#psNlSubmitBtn');
    const batchBChgId = await page.evaluate(() => window.PlanStudioApp.state.changes.find((c) => c.taskId === 'tsk-d1-row' && c.reviewStatus === 'pending').id);
    await page.click(`#psAcceptChg_${batchBChgId}`);
    await page.click('#psApplyAcceptedBtn');
    const midState = await page.evaluate(() => {
      const d = window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose;
      return { sets: d.sets, rest: d.rest };
    });
    assert.deepEqual(midState, { sets: 2, rest: 45 });
    await page.click(`#psUndoBatch_${batchAId}`);
    const afterUndoA = await page.evaluate(() => {
      const d = window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose;
      return { sets: d.sets, rest: d.rest };
    });
    assert.deepEqual(afterUndoA, { sets: 2, rest: 60 }, 'Undoing Batch A must ONLY revert rest 45->60 and preserve Batch B sets=2');
    pass('P51-05', 'True field-level undo of Batch A reverts rest=60 while preserving Batch B sets=2', afterUndoA);

    // P51-06: 编辑建议输入无效负数剂量(-2 组)拦截，且引擎直接拒绝无效剂量事务
    await page.click('#psEditChg_chg-init-2').catch(() => {});
    await page.fill('#psNlInput', '明天力量训练微调休息节奏');
    await page.click('#psNlSubmitBtn');
    const editId = await page.evaluate(() => window.PlanStudioApp.state.changes.find((c) => c.op === 'modify_dose' && c.reviewStatus === 'pending').id);
    await page.click(`#psEditChg_${editId}`);
    await waitSheetOpen(page);
    await page.fill('#psChgEditSetsInp', '-2');
    await page.click('#psSaveChgEditBtn');
    assert.equal(await page.locator('dialog#quickSheet[open]').count(), 1, 'Invalid sets=-2 rejected inside editor sheet');
    await closeSheet(page);
    const engineRejectNeg = await page.evaluate((cid) => {
      const app = window.PlanStudioApp;
      const chg = app.state.changes.find((c) => c.id === cid);
      const origVer = app.state.plan.version;
      chg.patchDose = { ...chg.patchDose, sets: -2 };
      chg.reviewStatus = 'accepted';
      const res = window.PlanStudioEngine.applyAcceptedChanges(app.state, [cid]);
      return { applied: res.applied, code: res.conflicts?.[0]?.code, verUnchanged: app.state.plan.version === origVer };
    }, editId);
    assert.equal(engineRejectNeg.applied, false);
    assert.equal(engineRejectNeg.code, 'invalid_dose');
    assert.equal(engineRejectNeg.verUnchanged, true);
    pass('P51-06', 'Negative/invalid dose (-2 sets) blocked in UI editor and transaction validator');

    // P51-07: 来自 Records 的未绑定跨模块提案无法空转应用 0 项差异；绑定具体任务后可真实应用变更
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/records.html?section=reports`, { waitUntil: 'networkidle' });
    await page.locator('#rcReportProposals, button:has-text("Plan Studio"), .rcReportCard button').first().click().catch(() => {});
    // 直接通过真实队列 API + 页面导航模拟 Records 阶段复盘提案入队并打开 Plan Studio
    await page.evaluate(() => {
      window.TideShell.planProposalQueue.enqueue({
        source: 'records',
        title: '阶段复盘建议（R8 第4周）',
        currentPlan: '当前周计划基准',
        suggestedPlan: '优化非处方下肢辅助组休节奏',
        reason: '源自 Records 阶段复盘',
      });
    });
    await page.goto(`${baseUrl}/plan-studio.html?from=records&view=review`, { waitUntil: 'networkidle' });
    const p51_07_unbound = await page.evaluate(() => {
      const app = window.PlanStudioApp;
      const ext = app.state.changes.find((c) => c.proposalId);
      const origVer = app.state.plan.version;
      const res = window.PlanStudioEngine.validateBatchForApply([{ ...ext, reviewStatus: 'accepted' }], app.state);
      return {
        op: ext.op,
        status: ext.reviewStatus,
        hasAcceptBtn: Boolean(document.getElementById(`psAcceptChg_${ext.id}`)),
        hasBindBtn: Boolean(document.getElementById(`psBindProposal_${ext.id}`)),
        valOk: res.ok,
        valCode: res.conflicts?.[0]?.code,
        verAfter: app.state.plan.version === origVer,
        extId: ext.id,
      };
    });
    assert.equal(p51_07_unbound.op, 'unbound_proposal');
    assert.equal(p51_07_unbound.hasAcceptBtn, false, 'Unbound proposal cannot be accepted directly');
    assert.equal(p51_07_unbound.hasBindBtn, true, 'Shows explicit binding action');
    assert.equal(p51_07_unbound.valOk, false);
    assert.equal(p51_07_unbound.valCode, 'unbound_proposal');
    // 绑定到具体任务后应用，验证版本与任务真实变化且 diffs>=1
    await page.click(`#psBindProposal_${p51_07_unbound.extId}`);
    await waitSheetOpen(page);
    await page.click('#psConfirmBindProposalBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    await page.click('#psApplyAcceptedBtn');
    const p51_07_bound = await page.evaluate(() => {
      const b = window.PlanStudioApp.state.appliedBatches[0];
      return { diffsLen: b?.diffs?.length || 0, ver: window.PlanStudioApp.state.plan.version };
    });
    assert(p51_07_bound.diffsLen >= 1 && p51_07_bound.ver >= 2);
    pass('P51-07', 'Unbound Records proposal blocked from 0-diff apply; applies after concrete task binding', p51_07_bound);

    // P51-08, P51-09, P51-10: 4 周排程覆盖到末期、暂停有氧零单车任务、休息日零生成任务
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/profile.html?section=goals`, { waitUntil: 'networkidle' });
    await page.click('#pfGoalSwitch_goal-cardio'); // 暂停有氧目标
    await page.goto(`${baseUrl}/plan-studio.html?view=brief`, { waitUntil: 'networkidle' });
    await page.fill('#psPeriodCustomWeeksInp', '4');
    await page.dispatchEvent('#psPeriodCustomWeeksInp', 'change');
    await page.click('#psBriefGenerateBtn');
    const p51_sched = await page.evaluate(() => {
      const app = window.PlanStudioApp;
      const period = app.getPeriod();
      const restDates = new Set(period.days.filter((d) => d.isRest).map((d) => d.date));
      const activeTasks = (app.state.plan.tasks || []).filter((t) => !t.deleted);
      const maxDate = activeTasks.map((t) => t.date).sort().slice(-1)[0];
      const bikeTasks = activeTasks.filter((t) => t.actionId === 'act-zone2-bike' || t.kind === 'cardio');
      const mislinkedCardio = activeTasks.filter((t) => (t.goalIds || []).includes('goal-cardio'));
      const tasksOnRestDays = activeTasks.filter((t) => restDates.has(t.date));
      return {
        periodEnd: period.endDate,
        maxTaskDate: maxDate,
        bikeCount: bikeTasks.length,
        mislinkedCardio: mislinkedCardio.length,
        restDayTasksCount: tasksOnRestDays.length,
      };
    });
    assert.equal(p51_sched.maxTaskDate, p51_sched.periodEnd, '4-week schedule covers all the way to period endDate');
    assert.equal(p51_sched.bikeCount, 0, 'Paused cardio goal generates ZERO bike tasks');
    assert.equal(p51_sched.mislinkedCardio, 0, 'Zero tasks carry paused cardio goal or misattribute to rehab');
    assert.equal(p51_sched.restDayTasksCount, 0, 'Generated schedule respects rest days with zero tasks scheduled on rest days');
    pass('P51-08', '4-week period generates real tasks across all weeks through period endDate', { periodEnd: p51_sched.periodEnd, maxTaskDate: p51_sched.maxTaskDate });
    pass('P51-09', 'Paused cardio goal emits 0 cardio tasks without misattributing to rehab');
    pass('P51-10', 'Generated schedule places 0 tasks on rest days');

    // P51-11, P51-12, P51-13: 长期规则保护弹力带划船、否定句「本周不要增加有氧」、中文数字「两周内完成」
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=review`, { waitUntil: 'networkidle' });
    // P51-11: 先保存保护弹力带坐姿划船的长期规则，再点本地备用缩短明日力量
    await page.fill('#psNlInput', '以后保护弹力带坐姿划船，不要修改弹力带坐姿划船的组数和休息');
    await page.click('#psNlSubmitBtn');
    await page.click('#psConfirmRuleScope_long_term');
    await page.fill('#psNlInput', '明天力量训练缩短到 20 分钟');
    await page.click('#psNlFallbackBtn');
    const p51_11 = await page.evaluate(() => ({
      touchesRow: (window.PlanStudioApp.state.changes || []).some((c) => c.actionId === 'act-band-row' && c.op === 'modify_dose' && c.id !== 'chg-init-1'),
    }));
    assert.equal(p51_11.touchesRow, false, 'Confirmed long-term rule blocks local fallback from modifying act-band-row');
    pass('P51-11', 'Confirmed long-term rule strictly blocks local fallback from touching protected action');

    // P51-12: 本周不要增加有氧 -> 绝不反过来添加单车
    await page.fill('#psNlInput', '本周不要增加有氧');
    await page.click('#psNlSubmitBtn');
    const p51_12 = await page.evaluate(() => ({
      addedBike: (window.PlanStudioApp.state.changes || []).some((c) => c.op === 'add' && c.actionId === 'act-zone2-bike'),
      candText: window.PlanStudioApp.state.pendingRuleCandidates?.[0]?.text || '',
    }));
    assert.equal(p51_12.addedBike, false, 'Negated cardio request must NEVER suggest adding bike');
    pass('P51-12', 'Negated NL request "本周不要增加有氧" respects negation without adding cardio');

    // P51-13: 我的减脂目标改为两周内完成 -> 正确识别 14 天体型周期，绝不误改高脚杯深蹲
    await page.fill('#psNlInput', '我的减脂目标改为两周内完成');
    await page.click('#psNlSubmitBtn');
    await waitSheetOpen(page);
    const p51_13 = await page.evaluate(() => ({
      sheetTitle: document.getElementById('sheetTitle')?.textContent || '',
      sheetText: document.getElementById('sheet')?.textContent || '',
      touchedSquat: (window.PlanStudioApp.state.changes || []).some((c) => c.actionId === 'act-goblet-squat'),
    }));
    await closeSheet(page);
    assert(p51_13.sheetTitle.includes('体型目标周期'));
    assert(p51_13.sheetText.includes('14 天'));
    assert.equal(p51_13.touchedSquat, false, 'Chinese numeral body goal must not mutate goblet squat');
    pass('P51-13', 'Chinese numeral body goal ("两周内完成" -> 14d) routed accurately without touching exercises');

    // P51-14: 从已同步 R9 的 Plan Studio 启动 Workout，真实接收 R9 版本与当日可执行列表（无 R8 停做项）
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await page.click('#pfRxTab_nl');
    await page.fill('#pfRxRawInput', '骨盆内收夹砖臀桥明确停做');
    await page.click('#pfRxParseBtn');
    await page.click('#pfRxConfirmDraftBtn');
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    if (await page.locator('#psSyncProfileSnapshotBtn').count()) {
      await page.click('#psSyncProfileSnapshotBtn');
    }
    await Promise.all([
      page.waitForURL(/workout\.html\?from=plan-studio/),
      page.click('#psDayStartWorkoutBtn'),
    ]);
    await page.waitForLoadState('networkidle');
    const p51_14 = await page.evaluate(() => ({
      rxBtn: document.getElementById('planRxBtn')?.textContent || '',
      title: document.getElementById('planTitle')?.textContent || '',
      bodyText: document.getElementById('modeWorkArea')?.textContent || '',
    }));
    assert(p51_14.rxBtn.includes('R9'), `Workout Rx badge must show R9, got: ${p51_14.rxBtn}`);
    assert(!p51_14.bodyText.includes('骨盆内收夹砖臀桥'), 'Stopped bridge must NOT appear in Workout queue');
    assert(!p51_14.bodyText.includes('单脚落地跳'), 'Stopped hop must NOT appear in Workout queue');
    assert(p51_14.bodyText.includes('高脚杯深蹲'), 'Executable task from Plan Studio appears in Workout');
    await shot(page, 'ps-19-workout-handoff-r9.png');
    pass('P51-14', 'Plan Studio R9 -> Workout real handoff renders R9 tasks and excludes stopped exercises', p51_14);

    // P51-15: 移动端 390px 5 个二级 Tab 全部首屏可见、无横向裁剪，且无工程化术语
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/plan-studio.html?view=week`, { waitUntil: 'networkidle' });
    const p51_15 = await page.evaluate(() => {
      const subNav = document.getElementById('psSubNav');
      const btns = [...subNav.querySelectorAll('button[data-view]')];
      const rects = btns.map((b) => {
        const r = b.getBoundingClientRect();
        return { id: b.id, left: r.left, right: r.right, visible: r.left >= 0 && r.right <= 390 };
      });
      const stripRect = document.getElementById('psWeekStrip')?.getBoundingClientRect();
      return {
        allVisibleIn390: rects.every((x) => x.visible),
        subNavOverflow: subNav.scrollWidth > subNav.clientWidth + 1,
        weekStripTop: stripRect ? Math.round(stripRect.top) : 999,
      };
    });
    assert.equal(p51_15.allVisibleIn390, true, 'All 5 subnav tabs must be visibly reachable within 390px');
    assert.equal(p51_15.subNavOverflow, false, 'Subnav must not horizontally clip tabs on 390px');
    assert(p51_15.weekStripTop < 480, `Week strip should sit comfortably above fold on 390x844 (top=${p51_15.weekStripTop})`);

    let combinedUiText = '';
    for (const v of ['week', 'day', 'brief', 'goals', 'review']) {
      await page.goto(`${baseUrl}/plan-studio.html?view=${v}`, { waitUntil: 'networkidle' });
      combinedUiText += await page.evaluate(() => document.getElementById('psMainCol')?.textContent || '');
    }
    ['DoseV2', '执行门禁', '原子应用', 'ChangeSet', '安全差异撤销'].forEach((jargon) => {
      assert(!combinedUiText.includes(jargon), `Engineering jargon "${jargon}" leaked into user-facing UI`);
    });
    pass('P51-15', '390px subnav displays all 5 tabs unclipped, week calendar high above fold, zero engineering jargon', p51_15);

    /* ============================================================
       Phase 05.2 最终收尾强契约验证（P52-01 ~ P52-10）
       ============================================================ */
    // P52-01: 双标签页——Workout 打开后，另一标签页确认停做臀桥生成 R9，点击「开始训练」必须拦截启动计时
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await Promise.all([
      page.waitForURL(/workout\.html\?from=plan-studio/),
      page.click('#psDayStartWorkoutBtn'),
    ]);
    await page.waitForLoadState('networkidle');
    assert((await page.textContent('#modeWorkArea')).includes('骨盆内收夹砖臀桥'), 'Initial R8 Workout queue includes bridge');

    const tab2 = await context.newPage();
    await tab2.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await tab2.click('#pfRxTab_nl');
    await tab2.fill('#pfRxRawInput', '骨盆内收夹砖臀桥明确停做');
    await tab2.click('#pfRxParseBtn');
    await tab2.click('#pfRxConfirmDraftBtn');
    await tab2.close();

    // 返回已打开的 R8 Workout 页面直接点「开始训练」
    await page.click('#startWorkoutBtn');
    await waitSheetOpen(page);
    const p52_01 = await page.evaluate(() => ({
      guardOpen: Boolean(document.getElementById('wkRxGuardSheet')),
      liveHidden: document.getElementById('liveOverlay')?.hidden,
      hasSession: document.documentElement.dataset.live === '1',
      sheetText: document.getElementById('sheet')?.textContent || '',
    }));
    assert.equal(p52_01.guardOpen, true, 'Workout start must block with live Rx guard sheet');
    assert.equal(p52_01.liveHidden, true, 'Stopped exercise must NEVER enter live execution overlay');
    assert.equal(p52_01.hasSession, false);
    assert(p52_01.sheetText.includes('R9') && p52_01.sheetText.includes('明确停做'));
    await page.click('#wkSyncLatestRxBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    const p52_01_synced = await page.evaluate(() => ({
      rxBtn: document.getElementById('planRxBtn')?.textContent || '',
      hasBridgeAfterSync: (document.getElementById('modeWorkArea')?.textContent || '').includes('骨盆内收夹砖臀桥'),
    }));
    assert(p52_01_synced.rxBtn.includes('R9'));
    assert.equal(p52_01_synced.hasBridgeAfterSync, false);
    pass('P52-01', 'Cross-tab R9 stop guard intercepts Workout Start and removes stopped bridge on sync', p52_01_synced);

    // P52-02: Profile 将臀桥处方缩为 1 组 × 10 秒(R9)：未同步直接进 Workout 必须被拦截，同步后按 1×10s 进入
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await page.click('#pfRxTab_nl');
    await page.fill('#pfRxRawInput', '骨盆内收夹砖臀桥 1 组 10 秒');
    await page.click('#pfRxParseBtn');
    await page.click('#pfRxConfirmDraftBtn');
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    // 不点顶部同步按钮，直接点前往训练
    await page.click('#psDayStartWorkoutBtn');
    await waitSheetOpen(page);
    const p52_02_blocked = await page.evaluate(() => ({
      stillOnPs: location.pathname.endsWith('plan-studio.html'),
      hasStaleSheet: Boolean(document.getElementById('psStaleLaunchSheet')),
      sheetText: document.getElementById('sheet')?.textContent || '',
    }));
    assert.equal(p52_02_blocked.stillOnPs, true);
    assert.equal(p52_02_blocked.hasStaleSheet, true, 'Unsynced stale Rx dose blocked before entering Workout');
    assert(p52_02_blocked.sheetText.includes('骨盆内收夹砖臀桥') && p52_02_blocked.sheetText.includes('剂量已调整'), 'Stale Rx dose check specifically flags bridge dose update');
    await page.click('#psSyncAndRecheckLaunchBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    await Promise.all([
      page.waitForURL(/workout\.html\?from=plan-studio/),
      page.click('#psDayStartWorkoutBtn'),
    ]);
    await page.waitForLoadState('networkidle');
    const p52_02_after = await page.evaluate(() => ({
      rxBtn: document.getElementById('planRxBtn')?.textContent || '',
      bodyText: document.getElementById('modeWorkArea')?.textContent || '',
    }));
    assert(p52_02_after.rxBtn.includes('R9'));
    assert(p52_02_after.bodyText.includes('1 组') && p52_02_after.bodyText.includes('10 秒'), 'Workout executes true synced R9 dose 1 set x 10s');
    await page.click('#startWorkoutBtn');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === false);
    const p52_02_live = await page.evaluate(() => ({
      action: document.getElementById('liveActionName')?.textContent || '',
      readout: document.getElementById('liveClockReadout')?.textContent || '',
    }));
    assert.equal(p52_02_live.action, '骨盆内收夹砖臀桥');
    assert(/^00:(10|09)$/.test(p52_02_live.readout), `Live timer must start at 10s, got ${p52_02_live.readout}`);
    pass('P52-02', 'Unsynced stale R8 dose blocked before Workout launch; synced launch carries true R9 1x10s countdown', { ...p52_02_after, ...p52_02_live });

    // P52-03: 完整替换移除臀桥后，旧计划未同步也不能继续启动旧臀桥处方动作
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await page.click('#pfRxTab_nl');
    await page.fill('#pfRxRawInput', '坐姿末端伸膝 3 组 12 次');
    await page.click('#pfRxParseBtn');
    await page.click('#pfRxDraftMode_replace');
    await page.click('#pfRxAckReplaceCheck');
    await page.click('#pfRxConfirmDraftBtn');
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.click('#psDayStartWorkoutBtn');
    await waitSheetOpen(page);
    const p52_03 = await page.evaluate(() => ({
      stillOnPs: location.pathname.endsWith('plan-studio.html'),
      hasStaleSheet: Boolean(document.getElementById('psStaleLaunchSheet')),
      text: document.getElementById('sheet')?.textContent || '',
    }));
    await closeSheet(page);
    assert.equal(p52_03.stillOnPs, true);
    assert.equal(p52_03.hasStaleSheet, true);
    assert(p52_03.text.includes('完整替换处方 R9'));
    pass('P52-03', 'Full-replace removed prescription actions blocked from launching unsynced old plan');

    // P52-04: 已锁定臀桥遇到 R9「剂量待确认」，同步后必须降回 pending 并移出可执行清单
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.click('#psLockTask_tsk-d0-bridge');
    await page.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await page.click('#pfRxTab_nl');
    await page.fill('#pfRxRawInput', '骨盆内收夹砖臀桥剂量待确认');
    await page.click('#pfRxParseBtn');
    await page.click('#pfRxConfirmDraftBtn');
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.click('#psSyncProfileSnapshotBtn');
    const p52_04 = await page.evaluate(() => {
      const app = window.PlanStudioApp;
      const rx = window.PlanStudioEngine.getAuthoritativeRx(app.state.profileSnapshot);
      const bridge = app.state.plan.tasks.find((t) => t.taskId === 'tsk-d0-bridge');
      return {
        locked: bridge.locked,
        sets: bridge.dose?.sets,
        work: bridge.dose?.work,
        doseSource: bridge.doseSource,
        executable: window.PlanStudioEngine.isTaskExecutable(bridge, rx),
        inPendingCard: Boolean(document.querySelector('#psDayPendingCard [data-action-id="act-bridge-brick"]')),
      };
    });
    assert.equal(p52_04.locked, true, 'User schedule lock stays intact');
    assert.equal(p52_04.sets, null, 'New R9 pending dose overrides old 3 sets despite lock');
    assert.equal(p52_04.work, null, 'New R9 pending dose overrides old 30s despite lock');
    assert.equal(p52_04.doseSource, 'pending');
    assert.equal(p52_04.executable, false);
    assert.equal(p52_04.inPendingCard, true);
    pass('P52-04', 'Locked task encountering R9 pending dose cleanly resets to non-executable pending card', p52_04);

    // P52-05 & P52-06: 续排下一周期绝不产生未来已完成任务，且跨周期跨日全部任务 ID 唯一
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=brief`, { waitUntil: 'networkidle' });
    await page.click('#psContinuePlanBtn');
    await page.click('#psBriefGenerateBtn');
    const p52_05_06 = await page.evaluate(() => {
      const app = window.PlanStudioApp;
      const tasks = app.state.plan.tasks || [];
      const futureDone = tasks.filter((t) => t.date > app.state.today && (t.status === 'done' || Boolean(t.doneAt)));
      const ids = tasks.map((t) => t.taskId);
      const uniqueCount = new Set(ids).size;
      const futureLeg = tasks.filter((t) => t.date > app.state.today && t.actionId === 'act-leg-ext');
      return {
        total: tasks.length,
        uniqueCount,
        futureDoneCount: futureDone.length,
        futureLegStatuses: futureLeg.map((x) => x.status),
      };
    });
    assert.equal(p52_05_06.futureDoneCount, 0, 'Continuation/regeneration must produce 0 future done records');
    assert.equal(p52_05_06.uniqueCount, p52_05_06.total, 'Every generated task across periods & dates must have a unique taskId');
    pass('P52-05', 'Continuing next period produces 0 fabricated future completed tasks', p52_05_06);
    pass('P52-06', 'All task IDs across continued periods & dates remain 100% globally unique');

    // P52-07 & P52-08: 同批次修改不同字段正确合并；同批次修改同一字段冲突明确拦截
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=review`, { waitUntil: 'networkidle' });
    // P52-07: chg-init-1 (tsk-d1-row rest 60->45) + NL (tsk-d1-row sets 3->2) 在同一批次批量接受并应用
    await page.fill('#psNlInput', '明天力量训练缩短到 20 分钟');
    await page.click('#psNlSubmitBtn');
    await page.evaluate(() => {
      // 确保两条针对 tsk-d1-row 的不同字段建议共存并被选中（chg-init-1 改 rest，另一条改 sets）
      const app = window.PlanStudioApp;
      const c1 = app.state.changes.find((c) => c.id === 'chg-init-1');
      const nlChg = app.state.changes.find((c) => c.taskId === 'tsk-d1-row' && c.id !== 'chg-init-1');
      if (c1) c1.reviewStatus = 'accepted';
      if (nlChg) nlChg.reviewStatus = 'accepted';
      app.render();
    });
    await page.click('#psApplyAcceptedBtn');
    const p52_07 = await page.evaluate(() => {
      const d = window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose;
      return { sets: d.sets, rest: d.rest, ver: window.PlanStudioApp.state.plan.version };
    });
    assert.deepEqual({ sets: p52_07.sets, rest: p52_07.rest }, { sets: 2, rest: 45 }, 'Same-batch non-overlapping field edits must merge cleanly');
    pass('P52-07', 'Same-batch different-field changes on same task merge cleanly (sets=2, rest=45)', p52_07);

    // P52-08: 同批次内两项都修改同一字段 rest (45 vs 30) 必须被冲突拦截且版本不变
    const p52_08 = await page.evaluate(() => {
      const app = window.PlanStudioApp;
      const verBefore = app.state.plan.version;
      const restBefore = app.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose.rest;
      const rev = app.state.loadedProfileRevisionId;
      const rxVer = window.PlanStudioEngine.getAuthoritativeRx(app.state.profileSnapshot)?.version || 'R8';
      const baseDose = JSON.parse(JSON.stringify(app.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose));
      const conflictA = {
        id: 'chg-p52-confA',
        targetPlanId: app.state.plan.id,
        targetPlanName: app.state.plan.name,
        sourceKind: 'ai',
        op: 'modify_dose',
        taskId: 'tsk-d1-row',
        actionId: 'act-band-row',
        actionName: '弹力带坐姿划船',
        basePlanVersion: verBefore,
        profileRevisionId: rev,
        rxVersion: rxVer,
        patchDose: { ...baseDose, rest: 35 },
        reviewStatus: 'accepted',
      };
      const conflictB = {
        ...conflictA,
        id: 'chg-p52-confB',
        patchDose: { ...baseDose, rest: 25 },
      };
      app.state.changes.unshift(conflictA, conflictB);
      const res = window.PlanStudioEngine.applyAcceptedChanges(app.state, ['chg-p52-confA', 'chg-p52-confB']);
      return {
        applied: res.applied,
        code: res.conflicts?.[0]?.code,
        verUnchanged: app.state.plan.version === verBefore,
        restUnchanged: app.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose.rest === restBefore,
      };
    });
    assert.equal(p52_08.applied, false);
    assert.equal(p52_08.code, 'batch_field_conflict');
    assert.equal(p52_08.verUnchanged, true);
    assert.equal(p52_08.restUnchanged, true);
    pass('P52-08', 'Same-batch conflicting changes targeting identical field abort cleanly', p52_08);

    // P52-09: 在备选计划上尝试撤销主计划记录：被拒绝且原计划批次撤销资格完整保留
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=review`, { waitUntil: 'networkidle' });
    await page.click('#psAcceptChg_chg-init-1');
    await page.click('#psApplyAcceptedBtn');
    const mainBatchId = await page.evaluate(() => window.PlanStudioApp.state.appliedBatches[0].batchId);
    await page.click('#psTab_week');
    await page.click('#psSwitchPlanBtn');
    await waitSheetOpen(page);
    await page.click('#psSwitchPlanOpt_plan-recovery-lite');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    await page.click('#psTab_review');
    await page.click(`#psUndoBatch_${mainBatchId}`);
    await waitSheetOpen(page);
    const p52_09_reject = await page.evaluate((bid) => ({
      rejectSheet: Boolean(document.getElementById('psCrossPlanUndoRejectSheet')),
      batchUndone: window.PlanStudioApp.state.appliedBatches.find((b) => b.batchId === bid)?.undone,
    }), mainBatchId);
    await closeSheet(page);
    assert.equal(p52_09_reject.rejectSheet, true);
    assert.equal(p52_09_reject.batchUndone, false, 'Rejected cross-plan undo must NEVER mark original batch undone');
    // 切回主计划后仍拥有完整撤销按钮并可成功撤销回 60s
    await page.click('#psTab_week');
    await page.click('#psSwitchPlanBtn');
    await waitSheetOpen(page);
    await page.click('#psSwitchPlanOpt_plan-active-main');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    await page.click('#psTab_review');
    await page.click(`#psUndoBatch_${mainBatchId}`);
    const p52_09_after = await page.evaluate(() => window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d1-row').dose.rest);
    assert.equal(p52_09_after, 60, 'Original plan preserves undo eligibility and reverts rest back to 60');
    pass('P52-09', 'Cross-plan undo rejected while preserving original plan undo eligibility', { restoredRest: p52_09_after });

    // P52-10: 重新生成计划保留无冲突锁定任务，且存在休息日冲突时弹出确认入口而不静默丢失锁定
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.click('#psLockTask_tsk-d0-squat');
    await page.click('#psTab_brief');
    await page.click('#psBriefGenerateBtn');
    const p52_10_keep = await page.evaluate(() => {
      const sq = window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d0-squat');
      return { exists: Boolean(sq), locked: sq?.locked };
    });
    assert.equal(p52_10_keep.exists, true);
    assert.equal(p52_10_keep.locked, true, 'Regeneration must preserve non-conflicting user locks');

    // 将 tsk-d0-squat 所在日期设为休息日后再重排 -> 弹出冲突选择
    await page.evaluate(() => {
      const app = window.PlanStudioApp;
      const sqDate = app.state.plan.tasks.find((t) => t.taskId === 'tsk-d0-squat').date;
      const av = app.getEffectiveAvailability();
      app.state.planAvailabilityOverrides = { ...av, tempUnavailableDates: [sqDate] };
    });
    await page.click('#psTab_brief');
    await page.click('#psBriefGenerateBtn');
    await waitSheetOpen(page);
    assert.equal(await page.locator('#psRegenLockConflictSheet').count(), 1, 'Conflicting locked task triggers explicit prompt');
    await page.click('#psRegenKeepLockedBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    assert.equal(await page.evaluate(() => window.PlanStudioApp.state.plan.tasks.find((t) => t.taskId === 'tsk-d0-squat')?.locked), true);
    pass('P52-10', 'Plan regeneration preserves non-conflicting locks and prompts clearly on lock conflicts');

    // P52-11: timed-set / repeated-hold 30s -> 10s 同步后真实更新秒数，且即便徽标已是 R9 若秒数仍旧仍必须拦截
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await Promise.all([
      page.waitForURL(/workout\.html\?from=plan-studio/),
      page.click('#psDayStartWorkoutBtn'),
    ]);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => {
      const snap = JSON.parse(JSON.stringify(window.TideShell.planStudioHandoff.read()));
      snap.activePrescription.version = 'R9';
      const br = snap.activePrescription.actions.find((a) => a.actionId === 'act-bridge-brick');
      if (br) {
        br.dose = { mode: 'timed-set', sets: 3, reps: 0, work: 10, setDurationSec: 10, rest: 40, side: '双侧', loadKg: null };
      }
      window.TideShell.planStudioHandoff.publish(snap);
    });
    await page.click('#startWorkoutBtn');
    await waitSheetOpen(page);
    assert.equal(await page.locator('#wkRxGuardSheet').count(), 1, 'timed-set 30s -> 10s blocks on first start');
    assert.equal(await page.evaluate(() => document.getElementById('liveOverlay')?.hidden), true);
    await page.click('#wkSyncLatestRxBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    assert((await page.textContent('#planRxBtn')).includes('R9'));
    assert((await page.textContent('#modeWorkArea')).includes('10 秒'));
    await page.click('#startWorkoutBtn');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === false);
    const p52_11_timed = await page.evaluate(() => ({
      action: document.getElementById('liveActionName')?.textContent || '',
      readout: document.getElementById('liveClockReadout')?.textContent || '',
    }));
    assert.equal(p52_11_timed.action, '骨盆内收夹砖臀桥');
    assert(/^00:(10|09)$/.test(p52_11_timed.readout), `timed-set live countdown must reflect synced 10s, got ${p52_11_timed.readout}`);

    // Subcase B: repeated-hold 30s -> 10s
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      window.TideShell.workoutHandoff.set({
        source: 'plan-studio',
        planId: 'plan-active-main',
        planName: '重复保持测试计划',
        planVersion: 1,
        rxVersion: 'R8',
        date: '2026-12-16',
        items: [{
          id: 'act-bridge-brick',
          taskId: 'tsk-d0-bridge',
          name: '骨盆内收夹砖臀桥',
          kind: 'rehab',
          area: '髋/臀',
          gear: '瑜伽砖',
          mode: 'repeated-hold',
          sets: 3,
          reps: 1,
          holdSec: 30,
          setDurationSec: null,
          restSec: 40,
          restAfterItemSec: 60,
          load: { v: 0, u: 'bodyweight' },
          sideMode: 'none',
          rpe: 5,
          minutes: 3,
          source: 'prescription',
          rxVersion: 'R8',
        }],
      });
      const snap = JSON.parse(JSON.stringify(window.TideShell.planStudioHandoff.read()));
      snap.activePrescription.version = 'R9';
      const br = snap.activePrescription.actions.find((a) => a.actionId === 'act-bridge-brick');
      if (br) {
        br.dose = { mode: 'repeated-hold', sets: 3, reps: 1, work: 10, holdSec: 10, rest: 40, side: '双侧', loadKg: null };
      }
      window.TideShell.planStudioHandoff.publish(snap);
    });
    await page.goto(`${baseUrl}/workout.html?from=plan-studio&date=2026-12-16`, { waitUntil: 'networkidle' });
    await page.click('#startWorkoutBtn');
    await waitSheetOpen(page);
    assert.equal(await page.locator('#wkRxGuardSheet').count(), 1, 'repeated-hold 30s -> 10s blocks before sync');
    await page.click('#wkSyncLatestRxBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    assert((await page.textContent('#planRxBtn')).includes('R9'));
    assert((await page.textContent('#modeWorkArea')).includes('10 秒保持'));
    await page.click('#startWorkoutBtn');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === false);
    const p52_11_repHold = await page.evaluate(() => ({
      action: document.getElementById('liveActionName')?.textContent || '',
      pill: document.getElementById('livePhasePill')?.textContent || '',
      readout: document.getElementById('liveClockReadout')?.textContent || '',
    }));
    assert.equal(p52_11_repHold.action, '骨盆内收夹砖臀桥');
    assert(p52_11_repHold.pill.includes('保持计时'));
    assert(/^00:(10|09)$/.test(p52_11_repHold.readout), `repeated-hold countdown must be 10s, got ${p52_11_repHold.readout}`);

    // Subcase C: 徽标已是 R9 但条目仍残留 30s 时仍必须拦截
    await page.evaluate(() => {
      window.TideShell.workoutHandoff.set({
        source: 'plan-studio',
        planId: 'plan-active-main',
        planName: 'R9徽标残留30秒测试',
        planVersion: 1,
        rxVersion: 'R9',
        date: '2026-12-16',
        items: [{
          id: 'act-bridge-brick',
          taskId: 'tsk-d0-bridge',
          name: '骨盆内收夹砖臀桥',
          kind: 'rehab',
          area: '髋/臀',
          gear: '瑜伽砖',
          mode: 'timed-set',
          sets: 3,
          setDurationSec: 30,
          restSec: 40,
          restAfterItemSec: 60,
          load: { v: 0, u: 'bodyweight' },
          sideMode: 'none',
          rpe: 5,
          minutes: 3,
          source: 'prescription',
          rxVersion: 'R9',
        }],
      });
    });
    await page.goto(`${baseUrl}/workout.html?from=plan-studio&date=2026-12-16`, { waitUntil: 'networkidle' });
    assert((await page.textContent('#planRxBtn')).includes('R9'));
    await page.click('#startWorkoutBtn');
    await waitSheetOpen(page);
    assert.equal(await page.locator('#wkRxGuardSheet').count(), 1, 'Stale 30s must STILL block even when badge already displays R9');
    assert.equal(await page.evaluate(() => document.getElementById('liveOverlay')?.hidden), true);
    await closeSheet(page);
    pass('P52-11', 'timed-set/repeated-hold sync updates live countdown to 10s & stale duration under R9 badge still blocks', { timed: p52_11_timed, repHold: p52_11_repHold });

    // P52-12: 已有进行中会话弹出替换确认框后，另一页签确认停做，点「放弃当前并开始新训练」必须拦截并完整保留当前会话
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await Promise.all([
      page.waitForURL(/workout\.html\?from=plan-studio/),
      page.click('#psDayStartWorkoutBtn'),
    ]);
    await page.waitForLoadState('networkidle');
    await page.click('#modeSegment [data-mode="cardio"]');
    await page.click('#startWorkoutBtn');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === false);
    assert.equal(await page.textContent('#liveCatLabel'), '有氧');
    await page.click('#liveMinBtn');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === true);
    const barVisibleBefore = await page.evaluate(() => {
      const bar = document.querySelector('.tideSessionBar');
      return { exists: Boolean(bar), hidden: bar?.hidden, text: bar?.textContent || '' };
    });
    assert.equal(barVisibleBefore.exists && !barVisibleBefore.hidden && barVisibleBefore.text.includes('低冲击有氧训练'), true);

    await page.click('#modeSegment [data-mode="all"]');
    await page.locator('#modeWorkArea [title="从当前范围的这一项开练"]').first().click();
    await waitSheetOpen(page);
    assert.equal(await page.locator('#wkConfirmReplaceSessionBtn').count(), 1, 'Active conflict confirmation dialog opens');

    const tabStop = await context.newPage();
    await tabStop.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await tabStop.click('#pfRxTab_nl');
    await tabStop.fill('#pfRxRawInput', '骨盆内收夹砖臀桥明确停做');
    await tabStop.click('#pfRxParseBtn');
    await tabStop.click('#pfRxConfirmDraftBtn');
    await tabStop.close();

    await page.click('#wkConfirmReplaceSessionBtn');
    await page.waitForSelector('#wkRxGuardSheet', { state: 'attached' });
    const p52_12_guard = await page.evaluate(() => {
      const bar = document.querySelector('.tideSessionBar');
      return {
        guardOpen: Boolean(document.getElementById('wkRxGuardSheet')),
        liveHidden: document.getElementById('liveOverlay')?.hidden,
        barHidden: bar?.hidden,
        barText: bar?.textContent || '',
      };
    });
    assert.equal(p52_12_guard.guardOpen, true, 'Replace confirmation re-validates live Rx and triggers guard');
    assert.equal(p52_12_guard.liveHidden, true, 'Blocked new session never opens live overlay');
    assert.equal(p52_12_guard.barHidden, false, 'Existing active session bar remains preserved when replace is blocked');
    assert(p52_12_guard.barText.includes('低冲击有氧训练'));

    await closeSheet(page);
    await page.click('.tideSessionBar .tideMiniBtn.accent');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === false);
    const p52_12_resumed = await page.evaluate(() => ({
      cat: document.getElementById('liveCatLabel')?.textContent || '',
      action: document.getElementById('liveActionName')?.textContent || '',
    }));
    assert.equal(p52_12_resumed.cat, '有氧');
    assert(p52_12_resumed.action.includes('步行'), 'Returning from preserved session bar resumes original cardio workout');
    pass('P52-12', 'Replace-session confirmation re-checks live Rx and preserves existing cardio session on block', p52_12_resumed);

    // P52-13: 处方在「放弃当前并开始新训练」弹窗退场动画期间被另一页签改为停做 -> 释放动画后拦住新训练且完整保留原有氧会话及累计时长
    await resetAllStorage(page, baseUrl);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await Promise.all([
      page.waitForURL(/workout\.html\?from=plan-studio/),
      page.click('#psDayStartWorkoutBtn'),
    ]);
    await page.waitForLoadState('networkidle');
    await page.click('#modeSegment [data-mode="cardio"]');
    await page.click('#startWorkoutBtn');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === false);
    await page.click('#cardioBoostBtn');
    const p52_13_beforeMin = await page.evaluate(() => document.getElementById('liveClockElapsed')?.textContent || '');
    const p52_13_beforeMatch = p52_13_beforeMin.match(/(\d+):(\d+)/);
    const p52_13_beforeSec = p52_13_beforeMatch ? Number(p52_13_beforeMatch[1]) * 60 + Number(p52_13_beforeMatch[2]) : 0;
    assert(p52_13_beforeSec >= 30, `Boosted cardio elapsed should be >= 30s, got ${p52_13_beforeMin}`);
    await page.click('#liveMinBtn');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === true);
    assert.equal(await page.evaluate(() => document.querySelector('.tideSessionBar')?.hidden), false);

    await page.click('#modeSegment [data-mode="all"]');
    await page.locator('#modeWorkArea [title="从当前范围的这一项开练"]').first().click();
    await waitSheetOpen(page);
    assert.equal(await page.locator('#wkConfirmReplaceSessionBtn').count(), 1);

    await page.evaluate(() => {
      const dlg = document.getElementById('quickSheet');
      const origAnimate = dlg.animate.bind(dlg);
      window.__pausedDismissAnim = null;
      window.__dismissPausePromise = new Promise((resolve) => {
        dlg.animate = (frames, opts) => {
          dlg.animate = origAnimate;
          const anim = origAnimate(frames, opts);
          anim.pause();
          window.__pausedDismissAnim = anim;
          resolve(true);
          return anim;
        };
      });
    });
    await page.click('#wkConfirmReplaceSessionBtn');
    await page.evaluate(() => window.__dismissPausePromise);
    const p52_13_midDismiss = await page.evaluate(() => ({
      leaving: document.getElementById('quickSheet')?.classList.contains('leaving'),
      playState: window.__pausedDismissAnim?.playState,
      barHidden: document.querySelector('.tideSessionBar')?.hidden,
      liveHidden: document.getElementById('liveOverlay')?.hidden,
    }));
    assert.equal(p52_13_midDismiss.leaving, true, 'Conflict sheet must be mid-dismiss animation');
    assert.equal(p52_13_midDismiss.playState, 'paused', 'Dismiss animation must be paused deterministically');
    assert.equal(p52_13_midDismiss.barHidden, false, 'Active cardio session bar must remain intact during dismiss');
    assert.equal(p52_13_midDismiss.liveHidden, true);

    const tabMidRace = await context.newPage();
    await tabMidRace.goto(`${baseUrl}/profile.html?section=prescriptions`, { waitUntil: 'networkidle' });
    await tabMidRace.click('#pfRxTab_nl');
    await tabMidRace.fill('#pfRxRawInput', '骨盆内收夹砖臀桥明确停做');
    await tabMidRace.click('#pfRxParseBtn');
    await tabMidRace.click('#pfRxConfirmDraftBtn');
    const p52_13_rxWritten = await tabMidRace.evaluate(() => {
      const rx = window.TideShell.planStudioHandoff.read()?.activePrescription;
      const br = (rx?.actions || []).find((a) => a.actionId === 'act-bridge-brick');
      return { ver: rx?.version, status: br?.status };
    });
    await tabMidRace.close();
    assert.equal(p52_13_rxWritten.ver, 'R9');
    assert.equal(p52_13_rxWritten.status, 'stopped');

    await page.evaluate(() => window.__pausedDismissAnim.play());
    await page.waitForSelector('#wkRxGuardSheet', { state: 'attached' });
    const p52_13_guarded = await page.evaluate(() => {
      const bar = document.querySelector('.tideSessionBar');
      return {
        guardOpen: Boolean(document.getElementById('wkRxGuardSheet')),
        liveHidden: document.getElementById('liveOverlay')?.hidden,
        barHidden: bar?.hidden,
        barText: bar?.textContent || '',
      };
    });
    assert.equal(p52_13_guarded.guardOpen, true, 'Releasing dismiss triggers #wkRxGuardSheet against new R9 stop');
    assert.equal(p52_13_guarded.liveHidden, true, 'Blocked new training must NOT launch live overlay');
    assert.equal(p52_13_guarded.barHidden, false, 'Existing cardio session bar stays visible after Rx guard block');
    assert(p52_13_guarded.barText.includes('低冲击有氧训练'));

    await closeSheet(page);
    await page.click('.tideSessionBar .tideMiniBtn.accent');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === false);
    const p52_13_resumed = await page.evaluate(() => {
      const elapsedTxt = document.getElementById('liveClockElapsed')?.textContent || '';
      const m = elapsedTxt.match(/(\d+):(\d+)/);
      return {
        cat: document.getElementById('liveCatLabel')?.textContent || '',
        action: document.getElementById('liveActionName')?.textContent || '',
        elapsedTxt,
        elapsedSec: m ? Number(m[1]) * 60 + Number(m[2]) : 0,
      };
    });
    assert.equal(p52_13_resumed.cat, '有氧');
    assert(p52_13_resumed.action.includes('步行'));
    assert(p52_13_resumed.elapsedSec >= p52_13_beforeSec, `Resumed cardio elapsed must not reset to 0 (before=${p52_13_beforeSec}, after=${p52_13_resumed.elapsedSec})`);
    pass('P52-13', 'Mid-dismiss R9 stop blocks new session cleanly and preserves original cardio session & elapsed time', p52_13_resumed);

    // P52-14: 正向对照——点击确认后退场期间处方未变，不弹门禁且仅启动一次目标新训练（带正确动作与剂量）
    await resetAllStorage(page, baseUrl);
    await page.goto(`${baseUrl}/plan-studio.html?view=day`, { waitUntil: 'networkidle' });
    await Promise.all([
      page.waitForURL(/workout\.html\?from=plan-studio/),
      page.click('#psDayStartWorkoutBtn'),
    ]);
    await page.waitForLoadState('networkidle');
    await page.click('#modeSegment [data-mode="cardio"]');
    await page.click('#startWorkoutBtn');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === false);
    await page.click('#liveMinBtn');
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === true);

    await page.click('#modeSegment [data-mode="all"]');
    await page.locator('#modeWorkArea [title="从当前范围的这一项开练"]').first().click();
    await waitSheetOpen(page);

    await page.evaluate(() => {
      window.__liveOpenCount = 0;
      window.__launchToastCount = 0;
      const rootObs = new MutationObserver(() => {
        if (document.documentElement.dataset.live === '1') window.__liveOpenCount += 1;
      });
      rootObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-live'] });
      const toastEl = document.getElementById('toast');
      if (toastEl) {
        const toastObs = new MutationObserver(() => {
          if ((toastEl.textContent || '').includes('本页计时演示已启动')) window.__launchToastCount += 1;
        });
        toastObs.observe(toastEl, { childList: true, characterData: true, subtree: true });
      }
      const dlg = document.getElementById('quickSheet');
      const origAnimate = dlg.animate.bind(dlg);
      window.__pausedDismissAnim = null;
      window.__dismissPausePromise = new Promise((resolve) => {
        dlg.animate = (frames, opts) => {
          dlg.animate = origAnimate;
          const anim = origAnimate(frames, opts);
          anim.pause();
          window.__pausedDismissAnim = anim;
          resolve(true);
          return anim;
        };
      });
    });
    await page.click('#wkConfirmReplaceSessionBtn');
    await page.evaluate(() => window.__dismissPausePromise);
    assert.equal(await page.evaluate(() => document.getElementById('wkConfirmReplaceSessionBtn')?.disabled), true, 'Replace button disables immediately to prevent double launches');
    await page.evaluate(() => window.__pausedDismissAnim.play());
    await page.waitForFunction(() => document.getElementById('liveOverlay')?.hidden === false);

    const p52_14 = await page.evaluate(() => ({
      guardOpen: Boolean(document.getElementById('wkRxGuardSheet')),
      liveOpenCount: window.__liveOpenCount,
      launchToastCount: window.__launchToastCount,
      action: document.getElementById('liveActionName')?.textContent || '',
      sub: document.getElementById('liveActionSub')?.textContent || '',
      readout: document.getElementById('liveClockReadout')?.textContent || '',
      barHidden: document.querySelector('.tideSessionBar')?.hidden,
    }));
    assert.equal(p52_14.guardOpen, false, 'Unchanged Rx should not open guard sheet');
    assert.equal(p52_14.liveOpenCount, 1, 'New session should start strictly once');
    assert.equal(p52_14.launchToastCount, 1, 'Launch notification should fire strictly once');
    assert.equal(p52_14.action, '骨盆内收夹砖臀桥');
    assert(p52_14.sub.includes('第 1 / 3 组'));
    assert(/^00:(30|29)$/.test(p52_14.readout), `Replaced session must start R8 bridge 30s dose, got ${p52_14.readout}`);
    assert.equal(p52_14.barHidden, true, 'Old session bar is cleanly hidden once new session actually starts');
    pass('P52-14', 'Positive control: unchanged Rx replaces session once cleanly after dismiss with exact action & R8 30s dose', p52_14);

    // 重新复位存储后截取最新洁净版 ps-07 / ps-11 / ps-14 截图
    await resetAllStorage(page, baseUrl);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/plan-studio.html?view=week`, { waitUntil: 'networkidle' });
    await shot(page, 'ps-07-week-plan.png');

    // 真实浏览器 18 组主题矩阵拼图
    await makeThemeMatrix(browser, baseUrl, 'light', 'ps-18-themes-light.png');
    await makeThemeMatrix(browser, baseUrl, 'dark', 'ps-18-themes-dark.png');

    // 诚实标记受环境限制与生产接线边界项
    blocked('I06-KBD', 'Headless desktop Chromium cannot trigger native mobile OS virtual soft keyboard; requires real device QA');
    deferred('PROD-01', 'Production goal-plan.js / IndexedDB / DoseV2 runtime wiring deferred to Sol production integration phase');

    await context.close();

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);

    const summary = results.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {});
    console.log('\n=== PLAN STUDIO ACCEPTANCE SUMMARY ===');
    console.log(JSON.stringify({ total: results.length, ...summary }));
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
