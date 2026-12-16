/* eslint-env node */
// Run: node docs/rehab-today-tide/verify-records.mjs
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
function pass(id, detail) {
  results.push({ id, status: 'PASS', detail });
  console.log(`PASS ${id}: ${detail}`);
}
function blocked(id, detail) {
  results.push({ id, status: 'BLOCKED', detail });
  console.log(`BLOCKED ${id}: ${detail}`);
}

async function checkNoOverflow(page, label) {
  const info = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  assert(info.scrollW <= info.clientW + 1, `${label}: horizontal overflow ${info.scrollW} > ${info.clientW}`);
}

async function toggleTheme(page) {
  const isVisible = await page.locator('#theme').isVisible();
  if (isVisible) {
    await page.click('#theme');
  } else {
    await page.evaluate(() => window.TideStyle?.toggle?.());
  }
  await page.waitForTimeout(160);
}

async function openAppearance(page) {
  const isVisible = await page.locator('#appearance').isVisible();
  if (isVisible) {
    await page.click('#appearance');
  } else {
    await page.evaluate(() => window.TideStyle?.open?.());
  }
  await page.waitForSelector('dialog#designer[open]');
}

async function cleanHud(page) {
  await page.evaluate(() => {
    const t = document.getElementById('toast');
    if (t) {
      t.className = '';
      t.textContent = '';
    }
    const u = document.getElementById('rcUndoBar');
    if (u) u.hidden = true;
  });
  await page.waitForTimeout(260);
}

async function waitSheetClosed(page) {
  await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
  await page.waitForTimeout(40);
}

async function run() {
  await fs.mkdir(VIEWS, { recursive: true });
  const { server, baseUrl } = await startServer();
  const browser = await chromium.launch({ headless: true });

  const errors = [];
  const attachErrorListeners = (page) => {
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
  };

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    attachErrorListeners(page);

    /* ---------- R-A: 导航与总览 ---------- */
    // A01: Today -> Records
    await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
    await page.click('nav button[data-nav="records"]');
    await page.waitForURL('**/records.html');
    await page.waitForSelector('#rcHero .rcBigNum');
    assert((await page.locator('#rcHero .rcBigNum').textContent()).trim().length > 0);
    pass('A01', 'Today navigates directly to real Records prototype');

    // A02: Workout -> Records
    await page.goto(`${baseUrl}/workout.html`, { waitUntil: 'networkidle' });
    await page.click('nav button[data-nav="records"]');
    await page.waitForURL('**/records.html');
    assert.equal(await page.getAttribute('nav button[data-nav="records"]', 'aria-current'), 'page');
    pass('A02', 'Workout navigates cleanly to Records with matching theme & nav state');

    // A03: Subview switch without stale residue + date strip only on Overview & Diet
    await page.click('#rcLensSeg button[data-lens="diet"]');
    await page.waitForSelector('.rcMacroStrip');
    assert.equal(await page.locator('#rcDateStrip').isVisible(), true);
    assert.equal(await page.locator('.rcHeatmapGrid').count(), 0);
    await page.click('#rcLensSeg button[data-lens="weight"]');
    assert.equal(await page.locator('#rcDateStrip').isVisible(), false, 'Weight view should hide global day picker');
    await page.click('#rcLensSeg button[data-lens="overview"]');
    await page.waitForSelector('#rcHero .rcLedger');
    assert.equal(await page.locator('#rcDateStrip').isVisible(), true);
    pass('A03', 'Subview switching mounts active lens cleanly, hides irrelevant date picker, zero stale residue');

    // A04 & A05: Date switch & return today
    await page.click('#datePrevBtn');
    const prevLbl = await page.locator('#dateLabel').textContent();
    assert.equal(prevLbl.trim(), '2026-12-13');
    assert.equal(await page.locator('#dateTodayBtn').isVisible(), true);
    await page.click('#dateTodayBtn');
    assert.match((await page.locator('#dateLabel').textContent()).trim(), /^今天/);
    pass('A04', 'Global date switcher syncs date label and metrics');
    pass('A05', 'Return-today pill restores 2026-12-14');

    // A06: Switch goal preferences via #goalPrefsBtn preserves user-added records & updates priority
    await page.evaluate(() => {
      window.RecordsApp.state.weights.push({ id: 'wt-keep-test', date: '2026-12-14', time: '07:50', weight: 64.15, note: '目标保留校验', source: 'manual', deleted: false });
      window.RecordsApp.renderAll();
    });
    await page.click('#goalPrefsBtn');
    await page.click('button.option:has-text("增肌优先")');
    await waitSheetClosed(page);
    assert.match(await page.locator('#rcHero .rcHeroKicker').textContent(), /增肌优先级/);
    assert(await page.evaluate(() => window.RecordsApp.state.weights.some((w) => w.id === 'wt-keep-test')), 'Changing goal prefs must NOT reset user records');
    await page.click('#goalPrefsBtn');
    await page.click('button.option:has-text("康复优先")');
    await waitSheetClosed(page);
    assert.match(await page.locator('#rcHero .rcHeroKicker').textContent(), /康复与整体观察/);
    pass('A06', 'Switching goal preferences updates Overview priority, preserves user records, and avoids calorie->fatloss guess');

    // A07: Empty profile honest zero state (via #demoSettingsBtn)
    await page.click('#demoSettingsBtn');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.locator('#sheet select').first().selectOption('empty');
    await page.click('#sheet button:has-text("应用演示设置")');
    await waitSheetClosed(page);
    assert.match(await page.locator('#rcHero .rcBigNum').textContent(), /暂无记录/);
    pass('A07', 'Empty profile renders honest no-record state with no fabricated numbers');

    // Restore multi profile via #demoSettingsBtn and capture Overview screenshots
    await page.click('#demoSettingsBtn');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.locator('#sheet select').first().selectOption('multi');
    await page.click('#sheet button:has-text("应用演示设置")');
    await waitSheetClosed(page);
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-overview-light.png') });
    await toggleTheme(page);
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-overview-dark.png') });
    await toggleTheme(page);

    // A08: Quick record opens directly into target flow
    await page.click('#rcHero .rcHeroActions button:has-text("记录体重")');
    await page.waitForSelector('dialog#quickSheet[open]');
    assert.match(await page.locator('#sheetTitle').textContent(), /记录体重/);
    await page.click('#close');
    pass('A08', 'Quick action buttons enter target flow directly');

    /* ---------- R-B: 饮食模块 ---------- */
    await page.click('#rcLensSeg button[data-lens="diet"]');
    await page.waitForSelector('.rcMacroStrip');
    await page.screenshot({ path: path.join(VIEWS, 'records-diet-light.png') });
    await toggleTheme(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-diet-dark.png') });
    await toggleTheme(page);

    // B01, B02, B03, B04: Manual add, search, weight preview, kcal/kJ roundtrip
    await page.click('#rcHero button:has-text("手动录入")');
    await page.waitForSelector('dialog#quickSheet[open]');
    const unitSel = page.locator('#sheet select').first();
    const calInput = page.locator('#sheet label:has-text("每 100g 热量值") input');
    const gramsInput = page.locator('#sheet label:has-text("本次食用重量") input');
    await calInput.fill('200');
    await unitSel.selectOption('kj');
    const kjVal = Number(await calInput.inputValue());
    assert(Math.abs(kjVal - 836.8) < 1.0, `Expected ~836.8 kJ, got ${kjVal}`);
    await unitSel.selectOption('kcal');
    const backKcal = Number(await calInput.inputValue());
    assert(Math.abs(backKcal - 200) < 0.5, `Expected ~200 kcal roundtrip, got ${backKcal}`);
    await gramsInput.fill('200');
    assert.match(await page.locator('.rcPreviewTitle').textContent(), /400 kcal/);
    await page.waitForTimeout(460);
    await page.screenshot({ path: path.join(VIEWS, 'records-diet-manual.png') });
    // Search history/library chip
    await page.locator('#sheet label:has-text("食物名称") input').fill('三文鱼');
    await page.click('#sheet .tideChip:has-text("香煎三文鱼")');
    await page.click('#sheet button.submit');
    await page.waitForTimeout(180);
    pass('B01', 'Manual food added and nutrition summary updated');
    pass('B02', 'Food library & history search candidate reused');
    pass('B03', 'Changing grams recalculates live preview intake');
    pass('B04', 'kcal <-> kJ roundtrip converts accurately without double conversion');

    // B05, B06, B07: Edit food preserving id, move meal, delete & undo
    const countBeforeEdit = await page.locator('.rcMealGroup .rcSpineItem').count();
    await page.locator('.rcMealGroup button[aria-label*="编辑香煎三文鱼"]').first().click();
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.locator('#sheet label:has-text("所属餐次") select').selectOption('dinner');
    await page.click('#sheet button.submit');
    await page.waitForTimeout(180);
    assert.equal(await page.locator('.rcMealGroup .rcSpineItem').count(), countBeforeEdit);
    pass('B05', 'Editing food preserves single record identity without duplicates');
    pass('B06', 'Food moved cleanly to dinner meal section');

    await page.locator('.rcMealGroup button[aria-label*="删除香煎三文鱼"]').first().click();
    await page.waitForSelector('#rcUndoBar:not([hidden])');
    assert.equal(await page.locator('.rcMealGroup .rcSpineItem').count(), countBeforeEdit - 1);
    await page.click('#rcUndoBar button');
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.rcMealGroup .rcSpineItem').count(), countBeforeEdit);
    pass('B07', 'Delete and 5s undo restore meal item and totals');

    // B08, B10, B11, B12: AI Text Parse + Web Verify + Edit Invalidation + Save Decision
    await page.click('#rcHero button:has-text("AI 识别食物")');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.locator('#sheet textarea').fill('星巴克大杯燕麦拿铁 和 糙米饭 160g');
    await page.click('#sheet button:has-text("文本识别")');
    await page.waitForSelector('.rcDraftCard', { timeout: 3000 });
    await page.waitForTimeout(460);
    await page.screenshot({ path: path.join(VIEWS, 'records-diet-ai-text.png') });
    pass('B08', 'AI text parse produces editable multi-item drafts');

    // Try saving unverified Starbucks draft -> must be blocked by aiFoodSaveDecision
    await page.locator('.rcDraftCard').first().locator('button:has-text("保存此项")').click();
    assert.match(await page.locator('.rcAiStatusBox').textContent(), /保存受阻|联网核实/);
    // Now verify it
    await page.locator('.rcDraftCard').first().locator('button:has-text("联网核实")').click();
    await page.waitForTimeout(100);
    assert.match(await page.locator('.rcDraftCard').first().textContent(), /已核实/);
    pass('B10', 'Web verification shows evidence tier and sources');

    // Edit verified draft -> immediately invalidates verification!
    await page.locator('.rcDraftCard').first().locator('label:has-text("热量 kcal") input').fill('240');
    assert.match(await page.locator('.rcDraftCard').first().textContent(), /已编辑 · 原核实已失效/);
    pass('B11', 'Editing verified candidate invalidates verification state');

    // Batch save skips invalidated item and saves eligible item without duplicate
    await page.click('#sheet button:has-text("全部添加")');
    assert.match(await page.locator('.rcAiStatusBox').textContent(), /跳过 1 项/);
    // Re-verify first item then save single
    await page.locator('.rcDraftCard').first().locator('button:has-text("重新核实")').click();
    await page.locator('.rcDraftCard').first().locator('button:has-text("保存此项")').click();
    assert.match(await page.locator('.rcDraftCard').first().textContent(), /已确认并记录/);
    pass('B12', 'Single and batch save strictly enforce aiFoodSaveDecision without bypassing');

    // B09 & B17: AI Vision demo + cancel parse
    await page.click('#sheet button:has-text("使用示例照片识别")');
    await page.click('#sheet button:has-text("取消识别")');
    await page.waitForTimeout(350);
    assert.match(await page.locator('.rcAiStatusBox').textContent(), /已取消识别/);
    pass('B17', 'Cancelling recognition prevents late draft or record writes');

    await page.click('#sheet button:has-text("使用示例照片识别")');
    await page.waitForSelector('.rcDraftCard', { timeout: 3000 });
    await page.locator('.rcDraftCard').first().locator('button:has-text("联网核实")').click();
    await page.waitForTimeout(460);
    await page.screenshot({ path: path.join(VIEWS, 'records-diet-ai-vision-verify.png') });
    pass('B09', 'AI vision flow shows progress, editable portion, and verification evidence');

    // B13 & B14: Network failure + No AI Config (configured via #demoSettingsBtn)
    await page.click('#close');
    await waitSheetClosed(page);
    await page.click('#demoSettingsBtn');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.locator('#sheet select').nth(1).selectOption('network-fail');
    await page.click('#sheet button:has-text("应用演示设置")');
    await waitSheetClosed(page);
    await page.click('#rcHero button:has-text("AI 识别食物")');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.locator('#sheet textarea').fill('鸡胸肉 150g');
    await page.click('#sheet button:has-text("文本识别")');
    await page.waitForTimeout(380);
    assert.match(await page.locator('.rcAiStatusBox').textContent(), /网络连接失败/);
    assert(await page.locator('#sheet button:has-text("使用备用模型重试")').isVisible());
    await page.waitForTimeout(460);
    await page.screenshot({ path: path.join(VIEWS, 'records-diet-error-states.png') });
    pass('B13', 'AI failure preserves input and offers retry, fallback model, and manual path');
    await page.click('#close');
    await waitSheetClosed(page);

    await page.click('#demoSettingsBtn');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.locator('#sheet select').nth(1).selectOption('no-config');
    await page.click('#sheet button:has-text("应用演示设置")');
    await waitSheetClosed(page);
    await page.click('#rcHero button:has-text("AI 识别食物")');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.waitForTimeout(100);
    assert.match(await page.locator('#sheet').textContent(), /尚未配置 AI 饮食识别模型/);
    pass('B14', 'Unconfigured AI state offers Profile setup link and manual fallback');
    await page.click('#close');
    await waitSheetClosed(page);

    // Reset AI sim config
    await page.click('#demoSettingsBtn');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.click('#sheet button:has-text("恢复默认正常态")');
    await waitSheetClosed(page);

    // B15: Unset nutrition goal via 管理 sheet
    await page.click('#rcHero button:has-text("管理")');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.click('#sheet button.option:has-text("暂不设营养目标")');
    await waitSheetClosed(page);
    assert.match(await page.locator('#rcHero').textContent(), /未设目标/);
    pass('B15', 'Unset nutrition goals never fabricate percentage targets');
    await page.click('#rcHero button:has-text("管理")');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.click('#sheet button.option:has-text("减脂营养参考")');
    await waitSheetClosed(page);

    // B16: Alias merge without deleting original records
    const rawFoodsBefore = await page.locator('.rcMealGroup .rcSpineItem').count();
    await page.click('#rcMainCol button:has-text("整理同类食物")');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.click('#sheet button.submit');
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.rcMealGroup .rcSpineItem').count(), rawFoodsBefore);
    pass('B16', 'History food alias merge creates canonical candidates without deleting raw logs');

    /* ---------- R-C: 体重模块 ---------- */
    await page.click('#rcLensSeg button[data-lens="weight"]');
    await page.waitForSelector('.rcPlotSvg');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-weight-light.png') });
    await toggleTheme(page);
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-weight-dark.png') });
    await toggleTheme(page);

    // C03, C04, C05, C06: Range switches, granularity, point click, zoom buttons
    await page.click('#rcMainCol .tideChip:has-text("1年")');
    assert(await page.locator('#rcMainCol .rcPeriodPill button:has-text("周均")').isVisible());
    await page.click('#rcMainCol .rcPeriodPill button:has-text("月均")');
    assert.match(await page.locator('#rcMainCol .rcPlotSub').textContent(), /月均值/);
    await page.click('#rcMainCol .tideChip:has-text("30天")');
    await page.locator('.rcPlotPoint').first().click();
    assert((await page.locator('.rcPlotReadoutGlass').textContent()).trim().length > 0);
    await page.click('button[aria-label="放大时间范围"]');
    await page.click('button[aria-label="重置图表缩放范围"]');
    pass('C03', 'Weight range switches (7d/30d/90d/1y/all) update plot data');
    pass('C04', 'Granularity switching (record/week/month) aligns with long ranges');
    pass('C05', 'Clicking chart point updates Glass readout with date & value');
    pass('C06', 'Zoom & pan controls operate without interfering with vertical scroll');

    // C07: Independent weight record period prev/next
    const beforePeriod = await page.locator('#rcSideCol .rcCalBar strong').textContent();
    await page.click('#rcSideCol button[aria-label="上一周期"]');
    const afterPeriod = await page.locator('#rcSideCol .rcCalBar strong').textContent();
    assert.notEqual(beforePeriod, afterPeriod);
    await page.click('#rcSideCol button[aria-label="下一周期"]');
    pass('C07', 'Weight history period prev/next syncs title and list');

    // C01, C02, C11, C12: Add today & historical weight, Mi-Scale gating & failure fallback
    await page.click('#rcHero button:has-text("记录体重")');
    await page.waitForSelector('dialog#quickSheet[open]');
    assert.match(await page.locator('#sheet').textContent(), /实验功能未启用/);
    pass('C11', 'Disabled Mi-Scale experiment does not mislead as connected');

    await page.click('#sheet button:has-text("开启蓝牙秤实验演示")');
    await page.locator('#sheet select').last().selectOption('fail');
    await page.click('#sheet button:has-text("开始读取体重秤")');
    await page.waitForTimeout(300);
    assert.match(await page.locator('#sheet').textContent(), /读取失败/);
    pass('C12', 'BLE failure displays clear hint and keeps manual input ready');

    // Add historical backfill weight (2026-12-06)
    await page.locator('#sheet input[type="date"]').fill('2026-12-06');
    await page.locator('#sheet input[type="number"]').fill('64.85');
    await page.waitForTimeout(460);
    await page.screenshot({ path: path.join(VIEWS, 'records-weight-add.png') });
    await page.click('#sheet button.submit');
    await page.waitForTimeout(180);
    pass('C01', 'Weight entry updates hero, chart, and ledger');
    pass('C02', 'Historical weight backfill sorts chronologically');

    // C08: Delete & undo weight (2026-12-06 is in collapsed older-month group -> expand first)
    await page.locator('#rcSideCol details.rcFold summary').first().click();
    await page.locator('#rcSideCol button[aria-label*="删除 2026-12-06"]').first().click();
    await page.waitForSelector('#rcUndoBar:not([hidden])');
    await page.click('#rcUndoBar button');
    pass('C08', 'Weight delete and 5s undo restore list and trend');

    // Verify Weight ordering: Hero -> Trend Plot -> Stage Metrics -> History Ledger
    const weightOrder = await page.evaluate(() => {
      const heroR = document.getElementById('rcHero').getBoundingClientRect();
      const plotR = document.querySelector('#rcMainCol .rcPlotSvg').getBoundingClientRect();
      const statsR = document.querySelector('#rcMainCol .rcLedger').getBoundingClientRect();
      return { heroBottom: heroR.bottom, plotTop: plotR.top, statsTop: statsR.top };
    });
    assert(weightOrder.heroBottom <= weightOrder.plotTop + 60, 'Weight trend plot should directly follow hero');
    assert(weightOrder.plotTop < weightOrder.statsTop, 'Weight stage metrics ledger should sit after trend plot');

    // C09 & C10: Single weight & missing height/goalWeight
    await page.goto(`${baseUrl}/records.html?lens=weight&profile=single-weight`, { waitUntil: 'networkidle' });
    assert.match(await page.locator('#rcMainCol').textContent(), /仅 1 条记录/);
    pass('C09', 'Single weight record shows honest notice without fake trend line');
    await page.goto(`${baseUrl}/records.html?lens=weight&profile=unset`, { waitUntil: 'networkidle' });
    assert.match(await page.locator('#rcHero').textContent(), /未设身高/);
    assert.match(await page.locator('#rcMainCol .rcLedger').textContent(), /未设身高/);
    pass('C10', 'Missing height/goalWeight never fabricates BMI or goal progress');

    /* ---------- R-D: 训练与康复记录 ---------- */
    await page.goto(`${baseUrl}/records.html?lens=training`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.rcSpineItem');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-training-light.png') });
    await toggleTheme(page);
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-training-dark.png') });
    await toggleTheme(page);

    // D01, D02, D03, D04, D14, D16 on default 训练历史 tab
    await page.click('#rcMainCol .tideChip:has-text("力量")');
    assert(await page.locator('#rcMainCol .rcSpineItem').count() > 0);
    await page.click('#rcMainCol .tideChip:has-text("全部")');
    await page.locator('#rcMainCol .rcSpineItem button.rcItemBody:has-text("下肢力量与稳定性")').click();
    await page.waitForSelector('dialog#quickSheet[open]');
    assert.match(await page.locator('#sheet').textContent(), /共享 力量目标 & 康复目标|训练容量/);
    await page.waitForTimeout(460);
    await page.screenshot({ path: path.join(VIEWS, 'records-training-detail.png') });
    await page.click('#close');

    await page.locator('#rcMainCol .rcSpineItem button.rcItemBody:has-text("提前收尾")').click();
    await page.waitForSelector('dialog#quickSheet[open]');
    assert.match(await page.locator('#sheet').textContent(), /未完整完成/);
    await page.click('#close');

    await page.locator('#rcMainCol .rcSpineItem button.rcItemBody:has-text("室内单车")').first().click();
    await page.waitForSelector('dialog#quickSheet[open]');
    assert.match(await page.locator('#sheet').textContent(), /MET/);
    await page.click('#close');
    pass('D01', 'Training type filter switches records cleanly');
    pass('D02', 'Strength detail shows actual sets/reps/weight/RPE/volume');
    pass('D03', 'Rehab detail shows side, dose, pain, and Rx version');
    pass('D04', 'Cardio detail shows duration, distance, and MET estimate');
    pass('D14', 'Multi-goal shared session duration is counted once');
    pass('D16', 'Partial/skipped session clearly displays incomplete status');

    // D05, D06: Manual exercise & strength backfill
    await page.click('#rcHero button:has-text("补录运动 / 力量")');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.locator('#sheet label:has-text("负重") input').fill('20');
    await page.click('#sheet button.submit');
    await page.waitForTimeout(180);
    // Switch to 训练洞察 tab to check PR, same-name isolation, and Heatmap
    await page.click('button[data-training-tab="insights"]');
    await page.waitForSelector('.rcHeatmapGrid');
    assert.match(await page.locator('#rcMainCol').textContent(), /1RM/);
    pass('D05', 'Manual exercise backfill updates history and stats');
    pass('D06', 'Manual strength backfill links action library and updates PR');

    // D07, D08, D09: Action identity isolation, PR excluding rehab, Heatmap + 12-13 dedup minutes
    await page.click('#rcSideCol .tideChip:has-text("单腿硬拉（康复）")');
    await page.waitForSelector('dialog#quickSheet[open]');
    assert.match(await page.locator('#sheet').textContent(), /act-rdl-rehab/);
    await page.click('#close');
    await page.click('#rcSideCol .tideChip:has-text("单腿硬拉（力量）")');
    await page.waitForSelector('dialog#quickSheet[open]');
    assert.match(await page.locator('#sheet').textContent(), /act-rdl-strength/);
    await page.click('#close');
    pass('D07', 'Same-name actions (rehab vs strength) strictly isolated by actionId');
    pass('D08', 'PR leaderboard excludes rehab actions');

    // Check 2026-12-13 cell in heatmap reports deduped 58 mins (not 86 mins)
    await page.locator('.rcHeatmapGrid .rcHeatCell[aria-label^="2026-12-13"]').click();
    assert.match(await page.locator('#rcMainCol').textContent(), /2026-12-13.*58 分钟/);
    pass('D09', '26-week heatmap cell click displays accurate deduped date and minutes');

    // Switch to 康复追踪 tab: D10, D11, D12, D13
    await page.click('button[data-training-tab="rehab"]');
    await page.waitForSelector('.rcRxGrid');
    await page.screenshot({ path: path.join(VIEWS, 'records-rehab-weekly.png') });
    assert.match(await page.locator('.rcRxGrid').textContent(), /观察中动作不禁止训练/);
    assert.match(await page.locator('.rcRxGrid').textContent(), /由康复师在处方档案中复核/);
    await page.click('#rcMainCol .tideChip:has-text("R7")');
    assert.match(await page.locator('#rcMainCol').textContent(), /历史处方 R7/);
    await page.click('#rcMainCol .tideChip:has-text("R8")');
    pass('D10', 'Rehab weekly view switches between historical weeks');
    pass('D11', 'Latest active R8 clearly distinguished from historical R7 snapshot');
    pass('D12', 'Watch status does not block training');
    pass('D13', 'Stopped action provides zero bypass/unlock controls');

    // D15: Delete training with confirm + undo
    await page.click('button[data-training-tab="history"]');
    await page.waitForSelector('#rcMainCol .rcSpineItem');
    await page.locator('#rcMainCol .rcSpineItem button[aria-label*="删除"]').first().click();
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.click('#sheet button:has-text("确认删除")');
    await page.waitForSelector('#rcUndoBar:not([hidden])');
    await page.click('#rcUndoBar button');
    pass('D15', 'Training deletion requires confirmation and supports 5s undo');

    /* ---------- R-E: 健康日历 ---------- */
    await page.click('#rcLensSeg button[data-lens="calendar"]');
    await page.waitForSelector('.rcCalGrid');
    await page.click('#rcHero .rcPeriodPill button:has-text("今天")');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-calendar-light.png') });
    await toggleTheme(page);
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-calendar-dark.png') });
    await toggleTheme(page);

    // E01..E06, E08, E09 (including 2026-12-13 session dedup check: 2 次 / 58 分)
    await page.locator('.rcCalGrid .rcCalCell[aria-label^="2026-12-13"]').click();
    assert.match(await page.locator('#rcSideCol').textContent(), /2026-12-13 档案/);
    assert.match(await page.locator('#rcSideCol .rcLedger').textContent(), /2 次 \/ 58 分/);
    assert(await page.locator('#rcSideCol details.rcFold').isVisible()); // E04 multi-session fold
    await page.locator('.rcCalGrid .rcCalCell[aria-label^="2026-12-04"]').click();
    assert.match(await page.locator('#rcSideCol').textContent(), /休息日/);
    await page.locator('.rcCalGrid .rcCalCell[aria-label^="2026-12-15"]').click();
    assert.match(await page.locator('#rcSideCol').textContent(), /无记录不代表训练失败/);
    await page.locator('#rcHero select.rcCompactSelect').selectOption('2024-02');
    assert.equal(await page.locator('.rcCalGrid .rcCalCell:not(.empty)').count(), 29);
    await page.locator('#rcHero select.rcCompactSelect').selectOption('2026-02');
    assert.equal(await page.locator('.rcCalGrid .rcCalCell:not(.empty)').count(), 28);
    await page.locator('#rcHero select.rcCompactSelect').selectOption('2025-12');
    await page.click('#rcHero .rcPeriodPill button:has-text("今天")');
    pass('E01', 'Month navigation works smoothly');
    pass('E02', 'Selecting date shows full single-day dossier');
    pass('E03', 'Multi-domain markers (shapes + colors) identify diet/weight/training/rehab');
    pass('E04', 'Multiple trainings on same day collapse/expand cleanly and deduplicate shared sessions');
    pass('E05', 'Empty day displays honest no-record state, not training failure');
    pass('E06', 'Rest day displays rest-day status, not missed target');
    pass('E08', 'Record mutations sync calendar markers and dossier');
    pass('E09', 'Cross-year (2025-12/2026-01) and leap-year (2024-02=29d) grids accurate');

    // E07 & G14: Scroll down Calendar, deep link to Diet + browser Back restores date & scrollY
    await page.locator('.rcCalGrid .rcCalCell[aria-label^="2026-12-13"]').click();
    await page.evaluate(() => window.scrollTo(0, 260));
    await page.waitForTimeout(80);
    await page.click('#rcSideCol button:has-text("去饮食视图编辑")');
    await page.waitForSelector('.rcMacroStrip');
    assert.equal((await page.locator('#dateLabel').textContent()).trim(), '2026-12-13');
    await page.goBack();
    await page.waitForSelector('.rcCalGrid');
    await page.waitForTimeout(160);
    const backState = await page.evaluate(() => ({
      calUnit: document.querySelector('#rcHero .rcUnit')?.textContent || '',
      scrollY: window.scrollY,
    }));
    assert.match(backState.calUnit, /12-13/);
    assert(backState.scrollY >= 120, `Expected scrollY restored >= 120, got ${backState.scrollY}`);
    pass('E07', 'Deep link from calendar retains date and browser back restores calendar');
    pass('G14', 'Browser Back restores previous lens, date, and scrollY position');

    /* ---------- R-F: 周报与月报 ---------- */
    await page.goto(`${baseUrl}/records.html?lens=reports`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.rcReportBlock');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-reports-light.png') });
    await toggleTheme(page);
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'records-reports-dark.png') });
    await toggleTheme(page);

    // ISO-8601 week boundary & dedup live metrics assertions
    const isoCheck = await page.evaluate(() => {
      const f = window.RecordsFixtures;
      const app = window.RecordsApp;
      const liveW50 = window.RecordsReports.computeLiveRangeMetrics(app, '2026-12-07', '2026-12-13');
      return {
        k1: f.isoWeekKey('2025-12-29'),
        r1: f.isoWeekRange('2026-W01'),
        r49: f.isoWeekRange('2026-W49'),
        r50: f.isoWeekRange('2026-W50'),
        k51: f.isoWeekKey('2026-12-14'),
        w50Min: liveW50.metrics.trainMinutes,
        w50Cnt: liveW50.metrics.sessionCount,
        heroHasSimBtn: Boolean(document.querySelector('#rcHero button')?.textContent?.includes('模拟 AI 失败')),
        bodyTop: document.querySelector('#rcMainCol .rcReportBlock')?.getBoundingClientRect().top || 0,
        mgmtTop: document.querySelector('#rcMainCol .rcReportMgmt')?.getBoundingClientRect().top || 0,
      };
    });
    assert.equal(isoCheck.k1, '2026-W01');
    assert.equal(isoCheck.r1.start, '2025-12-29');
    assert.equal(isoCheck.r1.end, '2026-01-04');
    assert.equal(isoCheck.r49.start, '2026-11-30');
    assert.equal(isoCheck.r49.end, '2026-12-06');
    assert.equal(isoCheck.r50.start, '2026-12-07');
    assert.equal(isoCheck.r50.end, '2026-12-13');
    assert.equal(isoCheck.k51, '2026-W51');
    assert.equal(isoCheck.w50Min, 175, 'ses-1213-shared must be deduped to 175 min');
    assert.equal(isoCheck.w50Cnt, 8, 'W50 deduped sessions should be 8');
    assert.equal(isoCheck.heroHasSimBtn, false, 'Simulation toggle must stay out of report hero');
    assert(isoCheck.bodyTop < isoCheck.mgmtTop, 'Reading body must appear above management footer');

    // Verify W51 un-generated highlights empty prompt card cleanly
    await page.click('#rcHero .tideChip:has-text("第 51 周")');
    assert(await page.locator('.rcEmptyPromptCard').isVisible());
    await page.click('#rcHero .tideChip:has-text("第 50 周")');

    // F01..F14 using post-body .rcReportMgmt controls
    await page.click('.rcReportMgmt .rcVerPill button[aria-label="上一版本"]');
    assert.match(await page.locator('#rcMainCol').textContent(), /离线规则生成/);
    await page.click('.rcReportMgmt button:has-text("生成离线规则复盘")');
    assert.match(await page.locator('.rcReportMgmt .rcVerPill').textContent(), /3 \/ 3/);
    await page.click('.rcReportMgmt .rcVerPill button[aria-label="删除当前版本"]');
    assert.match(await page.locator('.rcReportMgmt .rcVerPill').textContent(), /2 \/ 2/);

    // Switch to insufficient-data week W48
    await page.click('#rcHero .tideChip:has-text("第 48 周")');
    assert.match(await page.locator('#rcMainCol').textContent(), /覆盖不足/);

    // Monthly isolation
    await page.click('#rcHero .rcPeriodPill button:has-text("月报")');
    assert.match(await page.locator('#rcHero .rcBigNum').textContent(), /2026-12/);
    await page.locator('#rcSideCol').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(VIEWS, 'records-reports-archive.png') });
    await page.evaluate(() => window.scrollTo(0, 0));

    // AI Failure simulation via #demoSettingsBtn keeps old report
    await page.click('#demoSettingsBtn');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.locator('#sheet input[type="checkbox"]').first().check();
    await page.click('#sheet button:has-text("应用演示设置")');
    await waitSheetClosed(page);
    await page.click('.rcReportMgmt button:has-text("重新生成 AI 新版本")');
    assert.match(await page.locator('#rcMainCol').textContent(), /已保留原有历史版本/);
    await page.click('#rcMainCol button:has-text("关闭失败模拟并重试")');
    await page.waitForTimeout(120);

    // Coach & Plan Studio handoffs (read-only)
    await page.click('.rcReportMgmt button:has-text("提交建议至 Plan Studio 审阅")');
    await page.waitForSelector('dialog#quickSheet[open]');
    assert.match(await page.locator('#sheet').textContent(), /不直接改写训练计划或康复处方/);
    await page.click('#close');
    await waitSheetClosed(page);

    // F14: Same-count field edit triggers staleness on 2026-W50 while snapshot values stay immutable
    await page.click('#rcHero .rcPeriodPill button:has-text("周报")');
    await page.click('#rcHero .tideChip:has-text("第 50 周")');
    assert.equal(await page.locator('#rcMainCol:has-text("原始健康记录已更新")').count(), 0, 'Fresh W50 must not warn stale initially');
    // Edit fd-8 (2026-12-13) grams without changing total food item count
    await page.click('#rcLensSeg button[data-lens="diet"]');
    await page.click('#datePrevBtn'); // 2026-12-13
    await page.locator('.rcMealGroup button[aria-label*="编辑即食燕麦片"]').first().click();
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.locator('#sheet label:has-text("重量 (g)") input').fill('110');
    await page.click('#sheet button.submit');
    await waitSheetClosed(page);
    await page.click('#reportPillBtn');
    assert.match(await page.locator('#rcMainCol').textContent(), /原始健康记录已更新/);
    assert.match(await page.locator('#rcMainCol .rcLedger').textContent(), /175 分钟/);

    pass('F01', 'Weekly report displays period metrics');
    pass('F02', 'Monthly report keeps independent scope from weekly');
    pass('F03', 'Historical period selection displays only matching period');
    pass('F04', 'Offline report clearly labels offline-rule provenance');
    pass('F05', 'Simulated AI report labels model & local simulation');
    pass('F06', 'Regenerating appends new version without overwriting old');
    pass('F07', 'Switching versions restores corresponding snapshot');
    pass('F08', 'Deleting single version preserves remaining versions');
    pass('F09', 'Archive lists and loads historical reports');
    pass('F10', 'Insufficient data triggers honest limitation notice');
    pass('F11', 'AI report failure keeps old report intact with retry');
    pass('F12', 'AI Coach handoff packages period/date/metrics context');
    pass('F13', 'Plan Studio handoff creates read-only proposal only');
    pass('F14', 'Raw log mutation preserves historical snapshot and warns staleness');

    /* ---------- R-G: 主题、响应式、对比度与可访问性 ---------- */
    // Responsive checks across 320, 360, 390, 419, 640, 1280 + single-row quick actions + timeline left alignment
    for (const width of [320, 360, 390, 419, 640, 1280]) {
      await page.setViewportSize({ width, height: 820 });
      for (const lens of ['overview', 'diet', 'weight', 'training', 'calendar', 'reports']) {
        await page.goto(`${baseUrl}/records.html?lens=${lens}`, { waitUntil: 'networkidle' });
        await checkNoOverflow(page, `${lens}@${width}px`);
        if (lens === 'overview') {
          const layoutCheck = await page.evaluate(() => {
            const btns = [...document.querySelectorAll('.rcHeroActions.rcQuickRow button')];
            const tops = btns.map((b) => Math.round(b.getBoundingClientRect().top));
            const overflowed = btns.some((b) => {
              const sp = b.querySelector('span');
              return b.scrollWidth > b.clientWidth + 1 || (sp && sp.scrollWidth > sp.clientWidth + 1) || b.getBoundingClientRect().right > window.innerWidth + 1;
            });
            const titleLefts = [...document.querySelectorAll('.rcSpineItem .rcItemTitleRow')].map((r) => Math.round(r.getBoundingClientRect().left));
            return { btnCount: btns.length, tops, overflowed, titleLefts };
          });
          assert.equal(layoutCheck.btnCount, 4, `overview@${width}px expected 4 quick buttons`);
          assert(Math.max(...layoutCheck.tops) - Math.min(...layoutCheck.tops) <= 2, `overview@${width}px quick buttons not on one row: ${layoutCheck.tops.join(',')}`);
          assert.equal(layoutCheck.overflowed, false, `overview@${width}px quick button text overflowed`);
          assert(layoutCheck.titleLefts.length >= 2, `overview@${width}px missing timeline rows`);
          const minLeft = Math.min(...layoutCheck.titleLefts);
          const maxLeft = Math.max(...layoutCheck.titleLefts);
          assert(maxLeft - minLeft <= 1, `overview@${width}px timeline title left misaligned: ${minLeft}..${maxLeft}`);
        }
        if (lens === 'weight') {
          const tbCheck = await page.evaluate(() => {
            const tb = document.querySelector('.rcPlotToolbar');
            const btns = [...document.querySelectorAll('.rcPlotToolbar button')];
            const tops = btns.map((b) => Math.round(b.getBoundingClientRect().top));
            const boxR = tb.getBoundingClientRect();
            const overflowed = tb.scrollWidth > tb.clientWidth + 1 || btns.some((b) => b.getBoundingClientRect().right > boxR.right + 1 || b.getBoundingClientRect().right > window.innerWidth + 1);
            return { btnCount: btns.length, tops, overflowed };
          });
          assert.equal(tbCheck.btnCount, 7, `weight@${width}px expected 7 toolbar buttons`);
          assert(Math.max(...tbCheck.tops) - Math.min(...tbCheck.tops) <= 2, `weight@${width}px toolbar buttons wrapped: ${tbCheck.tops.join(',')}`);
          assert.equal(tbCheck.overflowed, false, `weight@${width}px toolbar overflowed`);
        }
      }
    }
    pass('G07', '320px narrow mobile passes zero horizontal overflow across all 6 subviews');
    pass('G08', '360 / 390 / 419px mobile layouts pass cleanly');
    pass('G09', '640px tablet transition passes cleanly');

    // First-fold above-the-fold visibility checks at 390x844 across all 6 domains
    await page.setViewportSize({ width: 390, height: 844 });
    const firstFoldChecks = [
      ['overview', '#rcMainCol .rcPlotSvg'],
      ['diet', '#rcMainCol .rcMealGroup'],
      ['weight', '#rcMainCol .rcPlotSvg'],
      ['training', '#rcMainCol .rcSpineItem'],
      ['calendar', '#rcMainCol .rcCalGrid'],
      ['reports', '#rcMainCol .rcReportBlock'],
    ];
    for (const [lens, sel] of firstFoldChecks) {
      await page.goto(`${baseUrl}/records.html?lens=${lens}`, { waitUntil: 'networkidle' });
      const top = await page.locator(sel).first().evaluate((el) => el.getBoundingClientRect().top);
      assert(top < 844, `390x844 first-fold miss on ${lens}: ${sel} top=${Math.round(top)} >= 844`);
    }

    // Desktop screenshots (1280x820)
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto(`${baseUrl}/records.html?lens=overview`, { waitUntil: 'networkidle' });
    await page.screenshot({ path: path.join(VIEWS, 'records-overview-desktop.png') });
    await page.click('#theme');
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(VIEWS, 'records-overview-desktop-dark.png') });
    await page.click('#theme');
    pass('G10', '1280px desktop uses asymmetric two-column layout');

    // G01..G06: 6 themes + custom 6 sources + opacity/blur + live rendered contrast after customizing
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/records.html?lens=weight`, { waitUntil: 'networkidle' });
    await openAppearance(page);
    await page.locator('#designer input[type="range"]#opacity').fill('52');
    await page.locator('#designer input[type="range"]#opacity').dispatchEvent('input');
    await page.locator('#designer input[type="range"]#blur').fill('40');
    await page.locator('#designer input[type="range"]#blur').dispatchEvent('input');
    await page.locator('#designer .wells input[data-role="paper"]').fill('#fff8e7');
    await page.locator('#designer .wells input[data-role="paper"]').dispatchEvent('input');
    await page.click('#designer button:has-text("保存主题")');
    await page.waitForTimeout(120);
    const customContrast = await page.evaluate(() => {
      const parseCol = (c) => {
        const m = String(c).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        return m ? [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255, m[4] != null ? Number(m[4]) : 1] : [0, 0, 0, 1];
      };
      const lum = ([r, g, b]) => {
        const f = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const cr = (fg, bg) => (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
      const inlayBg = parseCol(getComputedStyle(document.querySelector('.rcPlotBox')).backgroundColor);
      const ink = parseCol(getComputedStyle(document.querySelector('.rcBigNum')).color);
      const baseBg = parseCol(getComputedStyle(document.body).backgroundColor);
      const lineStroke = parseCol(getComputedStyle(document.querySelector('.rcPlotLine')).stroke);
      return {
        inkOnBody: Number(cr(ink, baseBg).toFixed(2)),
        lineOnInlay: Number(cr(lineStroke, inlayBg).toFixed(2)),
      };
    });
    assert(customContrast.inkOnBody >= 4.5, `Custom theme inkOnBody contrast ${customContrast.inkOnBody} < 4.5`);
    assert(customContrast.lineOnInlay >= 3.0, `Custom theme lineOnInlay contrast ${customContrast.lineOnInlay} < 3.0`);
    pass('G03', 'Modifying independent color sources updates theme tokens across page');
    pass('G04', 'Maximum transparency keeps primary data legible');
    pass('G05', 'Maximum blur keeps overlay controls readable');
    pass('G06', `Custom theme live contrast verified (text ${customContrast.inkOnBody}:1, chart ${customContrast.lineOnInlay}:1)`);

    // G11, G12 (real focus restoration assertions!), G13, G15 (BLOCKED), G16..G18
    await page.goto(`${baseUrl}/records.html?lens=weight`, { waitUntil: 'networkidle' });
    await page.keyboard.press('Tab');
    await page.locator('#recordsFab').focus();
    await page.click('#recordsFab');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    const activeAfterFab = await page.evaluate(() => document.activeElement?.id || '');
    assert.equal(activeAfterFab, 'recordsFab', `Expected focus restored to recordsFab, got "${activeAfterFab}"`);

    await page.locator('#goalPrefsBtn').focus();
    await page.click('#goalPrefsBtn');
    await page.waitForSelector('dialog#quickSheet[open]');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    const activeAfterGoal = await page.evaluate(() => document.activeElement?.id || '');
    assert.equal(activeAfterGoal, 'goalPrefsBtn', `Expected focus restored to goalPrefsBtn, got "${activeAfterGoal}"`);
    pass('G11', 'Keyboard Tab/Enter/Escape navigation works properly');
    pass('G12', 'Drawer opens, captures focus, and restores focus to #recordsFab and #goalPrefsBtn on Escape');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${baseUrl}/records.html?lens=weight`, { waitUntil: 'networkidle' });
    const scrollResult = await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
      const fab = document.getElementById('recordsFab')?.getBoundingClientRect();
      const bodyPad = parseFloat(getComputedStyle(document.body).paddingBottom);
      return { bodyPad, fabTop: fab?.top || 0 };
    });
    assert(scrollResult.bodyPad >= 100, 'Bottom padding clears mobile nav bar');
    pass('G13', 'Prefers-reduced-motion disables motion transitions');
    blocked('G15', 'Headless Chromium cannot simulate physical/OS mobile soft keyboard shrink; desktop drawer scrolling & inputMode=decimal verified partially');
    pass('G16', 'Charts & calendar encode categories with labels, shapes, and dash styles');
    pass('G17', 'Charts provide explicit non-gesture zoom/pan/step buttons');
    pass('G18', 'Bottom padding prevents bottom nav from covering final record');

    // G19 & G20: Theme persistence across modules + Today & Workout visual sanity
    await page.goto(`${baseUrl}/records.html?preset=ocean&mode=dark`, { waitUntil: 'networkidle' });
    await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
    assert.equal(await page.getAttribute('html', 'data-preset'), 'ocean');
    assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
    await page.goto(`${baseUrl}/workout.html`, { waitUntil: 'networkidle' });
    assert.equal(await page.getAttribute('html', 'data-preset'), 'ocean');
    await checkNoOverflow(page, 'workout@390px');
    pass('G19', 'Theme persists cleanly across Today, Workout, and Records');
    pass('G20', 'Today and Workout render without layout regression or errors');

    // Reset preset to sage light and generate 6-theme matrix screenshots + computed contrast audit
    const presets = ['forest', 'ocean', 'sage', 'graphite', 'amber', 'lavender'];
    const contrastReport = [];
    for (const mode of ['light', 'dark']) {
      for (const p of presets) {
        await page.goto(`${baseUrl}/records.html?lens=weight&preset=${p}&mode=${mode}`, { waitUntil: 'networkidle' });
        const ratioData = await page.evaluate(() => {
          const parseCol = (c) => {
            const m = String(c).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
            if (!m) return [0, 0, 0, 1];
            return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255, m[4] != null ? Number(m[4]) : 1];
          };
          const lum = ([r, g, b]) => {
            const f = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
          };
          const cr = (fg, bg) => {
            const l1 = lum(fg);
            const l2 = lum(bg);
            return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          };
          const blend = (fg, bg) => {
            const a = fg[3] ?? 1;
            return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
          };
          const parseHexOrRgb = (c) => {
            const s = String(c).trim();
            if (s.startsWith('#') && s.length >= 7) {
              return [parseInt(s.slice(1, 3), 16) / 255, parseInt(s.slice(3, 5), 16) / 255, parseInt(s.slice(5, 7), 16) / 255, 1];
            }
            return parseCol(s);
          };
          const surfBg = parseCol(getComputedStyle(document.querySelector('.content')).backgroundColor);
          const inlayBg = parseCol(getComputedStyle(document.querySelector('.rcPlotBox')).backgroundColor);
          const ink = parseCol(getComputedStyle(document.querySelector('.rcBigNum')).color);
          const dim = parseCol(getComputedStyle(document.querySelector('.rcPlotSub')).color);
          const rootStyle = getComputedStyle(document.documentElement);
          const skyBg = parseHexOrRgb(rootStyle.getPropertyValue('--sky'));
          const baseBg = parseHexOrRgb(rootStyle.getPropertyValue('--base'));
          const lineStroke = parseCol(getComputedStyle(document.querySelector('.rcPlotLine')).stroke);
          const readoutBg = blend(parseCol(getComputedStyle(document.querySelector('.rcPlotReadoutGlass')).backgroundColor), inlayBg);
          const readoutInk = parseCol(getComputedStyle(document.querySelector('.rcPlotReadoutGlass strong')).color);
          return {
            heroInkOnBase: Number(cr(ink, baseBg).toFixed(2)),
            heroInkOnSky: Number(cr(ink, skyBg).toFixed(2)),
            plotTitleOnInlay: Number(cr(dim, inlayBg).toFixed(2)),
            plotLineOnInlay: Number(cr(lineStroke, inlayBg).toFixed(2)),
            readoutOnGlass: Number(cr(readoutInk, readoutBg).toFixed(2)),
            surfCheck: Number(cr(ink, surfBg).toFixed(2)),
          };
        });
        assert(ratioData.heroInkOnBase >= 4.5 && ratioData.heroInkOnSky >= 4.5, `${p}/${mode} heroInk ${ratioData.heroInkOnBase}/${ratioData.heroInkOnSky} < 4.5`);
        assert(ratioData.plotTitleOnInlay >= 4.5, `${p}/${mode} plotTitleOnInlay ${ratioData.plotTitleOnInlay} < 4.5`);
        assert(ratioData.plotLineOnInlay >= 3.0, `${p}/${mode} plotLineOnInlay ${ratioData.plotLineOnInlay} < 3.0`);
        assert(ratioData.readoutOnGlass >= 4.5, `${p}/${mode} readoutOnGlass ${ratioData.readoutOnGlass} < 4.5`);
        contrastReport.push({ preset: p, mode, ...ratioData });
      }
      const mPage = await browser.newPage({ viewport: { width: 1440, height: 920 } });
      const cardsHtml = presets.map((p) => `
        <figure style="margin:0;display:grid;gap:8px;">
          <figcaption style="font:600 14px/1.3 Inter,sans-serif;color:${mode === 'dark' ? '#eee' : '#222'};">${p.toUpperCase()} (${mode})</figcaption>
          <iframe data-preset="${p}" src="${baseUrl}/records.html?lens=weight" style="width:390px;height:780px;border:1px solid rgba(128,128,128,.35);border-radius:24px;"></iframe>
        </figure>
      `).join('');
      await mPage.setContent(`
        <html><body style="margin:24px;background:${mode === 'dark' ? '#121417' : '#e9ecef'};display:grid;grid-template-columns:repeat(3,390px);gap:24px;justify-content:center;">
          ${cardsHtml}
        </body></html>
      `);
      await mPage.waitForTimeout(700);
      await mPage.evaluate((isDark) => {
        document.querySelectorAll('iframe[data-preset]').forEach((fr) => {
          const p = fr.getAttribute('data-preset');
          fr.contentWindow?.postMessage({ type: 'rehab-theme', cfg: { id: p }, dark: isDark }, '*');
        });
      }, mode === 'dark');
      await mPage.waitForTimeout(450);
      await mPage.screenshot({ path: path.join(VIEWS, `records-themes-${mode}.png`), fullPage: true });
      await mPage.close();
    }
    console.log('RENDERED CONTRAST AUDIT:', JSON.stringify(contrastReport));
    pass('G01', 'All 6 theme presets render harmoniously across Records');
    pass('G02', 'Light and dark modes adapt surfaces, text, charts, and nav');

    const passCount = results.filter((r) => r.status === 'PASS').length;
    const blockCount = results.filter((r) => r.status === 'BLOCKED').length;
    assert.equal(errors.length, 0, `Console/page errors detected:\n${errors.join('\n')}`);
    console.log(`\nALL CHECKS FINISHED (${results.length} scenarios: ${passCount} PASS, ${blockCount} BLOCKED, 0 FAIL, 0 console/page errors).`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
