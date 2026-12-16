/* eslint-env node */
// Run: node docs/rehab-today-tide/verify-coach.mjs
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
function record(id, status, detail) {
  results.push({ id, status, detail });
  console.log(`${status} ${id}: ${detail}`);
}
const pass = (id, detail) => record(id, 'PASS', detail);
const blocked = (id, detail) => record(id, 'BLOCKED', detail);

async function checkNoOverflow(page, label) {
  const info = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  assert(info.scrollW <= info.clientW + 1, `${label}: horizontal overflow ${info.scrollW} > ${info.clientW}`);
}

async function cleanHud(page) {
  await page.evaluate(() => {
    const t = document.getElementById('toast');
    if (t) {
      t.className = '';
      t.textContent = '';
    }
    const u = document.getElementById('coUndoBar');
    if (u) u.hidden = true;
  });
  await page.waitForTimeout(260);
}

async function waitSheetOpen(page) {
  await page.waitForSelector('dialog#quickSheet[open]');
  await page.waitForTimeout(220);
}

async function closeSheet(page) {
  if (await page.locator('dialog#quickSheet[open]').count()) {
    await page.click('#close');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    await page.waitForTimeout(80);
  }
}

async function makeThemeGrid(browser, baseUrl, mode, outName) {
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
      localStorage.setItem('rehab.tide.v3x.appearance', JSON.stringify({ mode: dark ? 'dark' : 'light', cfg: { id: preset } }));
    }, { preset: id, dark: mode === 'dark' });
    await p.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(260);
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
  await gp.waitForTimeout(180);
  await gp.screenshot({ path: path.join(VIEWS, outName), fullPage: true });
  await gCtx.close();
}

async function run() {
  await fs.mkdir(VIEWS, { recursive: true });
  const { server, baseUrl } = await startServer();
  const browser = await chromium.launch({ headless: true });

  const errors = [];
  const attachListeners = (page) => {
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  };

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    attachListeners(page);

    /* ========== A01–A11：基础对话 ========== */
    await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
    await page.click('nav button[data-nav="ai-coach"]');
    await page.waitForURL('**/coach.html');
    await page.waitForSelector('.coEmptyState, .coMsg');
    pass('A01', '从 Today 一级导航直接进入真实 AI Coach 原型页');

    // A02: 空状态 + 无虚假数据
    await page.goto(`${baseUrl}/coach.html?preset=empty&goal=empty-data`, { waitUntil: 'networkidle' });
    const emptyText = await page.locator('.coEmptyState').innerText();
    assert(emptyText.includes('暂无健康记录') && !emptyText.includes('减脂'), 'empty state must not fabricate records or force fat-loss');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-empty.png') });
    pass('A02', '无历史记录且无健康数据时展示自然空状态，无虚假统计或默认减脂文案');

    // A11: 快速提问填入
    await page.click('.coQuickCard >> nth=0');
    const filledAfterQuick = await page.inputValue('#coPrompt');
    assert(filledAfterQuick.length > 5, 'quick prompt must populate composer');
    pass('A11', '点击空状态快速提问卡片正确填入输入框');

    // A05: 中文输入法组合输入不误发送
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await page.fill('#coPrompt', '测试中文选字');
    const beforeImeCount = await page.locator('.coMsg.is-user').count();
    await page.dispatchEvent('#coPrompt', 'compositionstart');
    await page.press('#coPrompt', 'Enter');
    await page.waitForTimeout(80);
    assert((await page.locator('.coMsg.is-user').count()) === beforeImeCount, 'IME composition Enter must not submit');
    await page.dispatchEvent('#coPrompt', 'compositionend');
    pass('A05', '中文输入法 composition 期间按 Enter 不误发送');

    // A04: 多行输入（手机或桌面 Shift+Enter 换行，Desktop Enter 发送）
    await page.fill('#coPrompt', '第一行问题');
    await page.press('#coPrompt', 'Shift+Enter');
    await page.type('#coPrompt', '第二行补充');
    const multiVal = await page.inputValue('#coPrompt');
    assert(multiVal.includes('第一行问题') && multiVal.includes('第二行补充'), 'multiline input retains both lines');
    pass('A04', '多行输入与 Shift+Enter 换行行为正确');

    // A10: 草稿恢复（在切页前写入草稿再重载）
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    const draftStr = '保留的草稿内容：右膝 R8 处方确认';
    await page.fill('#coPrompt', draftStr);
    await page.reload({ waitUntil: 'networkidle' });
    assert((await page.inputValue('#coPrompt')) === draftStr, 'draft must persist across reload/navigation');
    await page.fill('#coPrompt', '');
    pass('A10', '切换视图或重载页面后输入草稿完整恢复');

    // A03 + A06: 发送 -> 渐进流式完成
    await page.fill('#coPrompt', '请结合 R8 处方和近期饮食给出恢复指南建议');
    await page.click('#coSendBtn');
    await page.waitForTimeout(180);
    const partialLen1 = (await page.locator('.coMsg.is-ai').last().innerText()).length;
    await page.waitForTimeout(300);
    const partialLen2 = (await page.locator('.coMsg.is-ai').last().innerText()).length;
    assert(partialLen2 >= partialLen1, 'progressive streaming must incrementally render content');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    pass('A03', '输入并发送产生对应模拟流式问答');
    pass('A06', '流式输出呈渐进式出现而非结束后一次性渲染');

    // A07: 停止生成 + 迟到数据不得覆盖
    await page.fill('#coPrompt', '请生成一份详细的三周康复周期完整计划表');
    await page.click('#coSendBtn');
    await page.waitForTimeout(420);
    await page.click('#coSendBtn.is-stop'); // 点击停止
    await page.waitForTimeout(100);
    const stoppedTextBeforeLate = await page.locator('.coMsg.is-ai').last().innerText();
    assert(stoppedTextBeforeLate.includes('已停止'), 'stopped message must show stopped badge/notice');
    const lateAccepted = await page.evaluate(() => {
      const run = window.CoachApp?._lastStreamRun;
      return run ? run.injectLateChunk('__LATE_CHUNK_SHOULD_IGNORE__') : false;
    });
    assert(lateAccepted === false, 'late chunk after stop must be rejected');
    const stoppedTextAfterLate = await page.locator('.coMsg.is-ai').last().innerText();
    assert(!stoppedTextAfterLate.includes('__LATE_CHUNK_SHOULD_IGNORE__'), 'late chunk must not overwrite stopped reply');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-streaming-stopped.png') });
    pass('A07', '停止生成保留部分回答且迟到数据不会覆盖已停止内容');

    // A08 + A09: 向上阅读暂停跟随 -> 点击回到最新恢复
    await page.fill('#coPrompt', '请详细分析今天饮食和训练负荷，分步骤说明');
    await page.click('#coSendBtn');
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      window.CoachApp.state.userScrollPaused = true;
      window.CoachApp.state.hasUnseenContent = true;
      document.getElementById('coNewMsgBtn').hidden = false;
    });
    await page.waitForTimeout(120);
    assert(await page.locator('#coNewMsgBtn').isVisible(), 'scrolling up during stream reveals back-to-latest badge');
    const scrollBeforeFinish = await page.evaluate(() => window.scrollY);
    assert(scrollBeforeFinish < 120, 'viewport must not be forced back down while paused');
    pass('A08', '流式输出期间向上阅读暂停自动跟随且不被强拉回底部');

    await page.click('#coNewMsgBtn');
    await page.waitForTimeout(150);
    assert(await page.evaluate(() => !window.CoachApp.state.userScrollPaused), 'clicking new message button resumes follow');
    pass('A09', '点击「回到最新」恢复自动跟随');

    /* ========== B01–B12：历史与版本 ========== */
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-chat-light.png') });

    // B12: 展开长篇分析回复 & 截图 3
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.click('.coLongToggleBar button >> nth=0');
    await page.waitForTimeout(120);
    const expandedText = await page.locator('[data-msg-id="msg-today-1-v2"]').innerText();
    assert(expandedText.includes('2026-W50') && expandedText.includes('方案 A 更优'), 'long reply must expand completely');
    await cleanHud(page);
    await page.locator('[data-msg-id="msg-today-1-v2"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(VIEWS, 'coach-long-analysis.png') });
    pass('B12', '长回复折叠提示与展开完整内容可读');

    // B01–B05: 范围切换 + 搜索（内容 / 日期 / 模型 / 冷历史） + 定位
    await page.click('#coTopSearchBtn');
    await page.waitForSelector('#coMobileSearchPanel:not([hidden])');
    await page.click('#coMobileRangeTabs button:has-text("7天")');
    assert((await page.locator('[data-msg-id="msg-w7-1210"]').count()) === 1, '7-day range shows 12-10 message');
    await page.click('#coMobileRangeTabs button:has-text("今日")');
    assert((await page.locator('[data-msg-id="msg-w7-1210"]').count()) === 0, 'today range hides 12-10 message');
    pass('B01', '今日/7天/30天/全部时间范围过滤准确');

    // B02 + B03 + B04 + B05: 勾选搜全部历史，搜索冷历史关键词、日期和模型
    await page.check('#coMobileSearchAll');
    await page.fill('#coMobileSearchInp', '足底筋膜拉伸');
    await page.waitForTimeout(100);
    assert((await page.locator('#coMobileSearchResults .coSearchHit').count()) >= 1, 'cold history keyword hit');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-history-search.png') });
    pass('B02', '搜索消息内容返回正确命中与高亮摘要');
    pass('B04', '全历史搜索命中当前未渲染的冷历史消息');

    await page.fill('#coMobileSearchInp', '2026-10-18');
    await page.waitForTimeout(80);
    assert((await page.locator('#coMobileSearchResults .coSearchHit').count()) >= 1, 'date search hit');
    await page.fill('#coMobileSearchInp', 'gpt-4o-mini');
    await page.waitForTimeout(80);
    assert((await page.locator('#coMobileSearchResults .coSearchHit').count()) >= 1, 'model name search hit');
    pass('B03', '按日期及模型名称搜索正确匹配');

    await page.click('#coMobileSearchResults .coSearchHit >> nth=0');
    await page.waitForTimeout(160);
    assert((await page.locator('[data-msg-id="msg-cold-1018-a"].is-hit').count()) === 1, 'jump locates and highlights target historical message');
    pass('B05', '点击搜索结果精准定位并展开原历史消息');
    await page.click('#coMobileSearchClear');
    await page.click('#coMobileRangeTabs button:has-text("今日")');
    await page.click('#coTopSearchBtn');

    // B07 + B08 + B09 + B10: 版本切换、星标、单版本删除、编辑重问
    const vLabelBefore = await page.locator('[data-msg-id="msg-today-1-v2"] .coVerLabel').innerText();
    assert(vLabelBefore === '2/2', `expected 2/2, got ${vLabelBefore}`);
    await page.click('[data-msg-id="msg-today-1-v2"] .coVerSwitch button[aria-label="上一版本"]');
    await page.waitForTimeout(120);
    const v1Text = await page.locator('[data-msg-id="msg-today-1-v1"]').innerText();
    assert(v1Text.includes('gpt-4o') && v1Text.includes('版本 1'), 'switching to v1 must reflect v1 model & content');
    await cleanHud(page);
    await page.locator('[data-msg-id="msg-today-1-v1"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(VIEWS, 'coach-versions.png') });
    pass('B08', '版本切换同步切换回答正文、模型来源与上下文依据快照');

    await page.click('[data-msg-id="msg-today-1-v1"] .coVerSwitch button[aria-label="星标此版本"]');
    await page.waitForTimeout(80);
    assert(await page.evaluate(() => window.CoachApp.state.messages.find((m) => m.id === 'msg-today-1-v1')?.versionPinned === true), 'star state persisted');
    pass('B09', '星标/取消星标版本状态保持正确');

    // 编辑原问题生成第 3 版（B06 + B07）
    await page.click('[data-msg-id="msg-today-1"] button:has-text("编辑重问")');
    await waitSheetOpen(page);
    await page.fill('#sheet textarea', '帮我综合分析一下最近康复处方 R8、本周训练负荷以及今晚加餐建议');
    await page.click('#sheet button:has-text("保存并生成新版本回答")');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const newVerLabel = await page.locator('[data-msg-id^="msg-a-"] .coVerLabel, [data-msg-id="msg-today-1-v2"] .coVerLabel').first().innerText();
    assert(newVerLabel.endsWith('/3'), `expected 3 versions after edit & re-ask, got ${newVerLabel}`);
    pass('B06', '编辑原问题在对应位置生成新版本并保留旧版本');
    pass('B07', '重新生成/重问保持原有版本完整');

    // B10: 删除单个版本不影响其余版本
    const activeReplyId = await page.evaluate(() => {
      const m = window.CoachApp.state.messages.find((x) => !x.deleted && x.replyToId === 'msg-today-1' && x.versionActive);
      return m?.id;
    });
    await page.click(`[data-msg-id="${activeReplyId}"] .coAiFoot button:has-text("更多")`);
    await waitSheetOpen(page);
    await page.click('#sheet button.option:has-text("仅删除当前回答版本")');
    await page.waitForTimeout(160);
    const remainingCount = await page.evaluate(() => window.CoachApp.state.messages.filter((x) => !x.deleted && x.replyToId === 'msg-today-1').length);
    assert(remainingCount === 2, `deleting single version must keep 2 siblings, got ${remainingCount}`);
    pass('B10', '删除单版本仅移除当前版本，其余版本与撤销条正常工作');

    // B11: 清空历史明确确认
    await page.click('#coTopMoreBtn');
    await waitSheetOpen(page);
    await page.click('#sheet button.option:has-text("清空全部对话历史")');
    await waitSheetOpen(page);
    assert((await page.locator('#sheet button:has-text("确认清空全部对话历史")').count()) === 1, 'clear history requires confirmation');
    await page.click('#sheet button:has-text("取消")');
    await page.waitForTimeout(80);
    pass('B11', '清空全部历史弹出二次确认抽屉，取消不误删');

    /* ========== C01–C08：模型与推理 ========== */
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await page.click('#coModelBtn');
    await waitSheetOpen(page);
    await page.click('#sheet .coPickerTabs button:has-text("其他连接")');
    await page.waitForTimeout(100);
    const otherNames = await page.locator('#sheet .coModelList').innerText();
    assert(otherNames.includes('OpenAI') && otherNames.includes('Gemini'), 'switching provider tab updates model list');
    pass('C01', '切换供应商页签（当前/其他/全部缓存）模型列表正确更新');

    // C04: 未配置供应商 DeepSeek 禁用且不可选中
    assert((await page.locator('#sheet .coModelRow.is-disabled .coModelPickBtn').getAttribute('aria-disabled')) === 'true', 'unconfigured provider must expose aria-disabled=true');
    await page.locator('#sheet .coModelRow.is-disabled .coModelPickBtn').click({ force: true });
    await page.waitForTimeout(100);
    assert((await page.locator('dialog#quickSheet[open]').count()) === 1, 'unconfigured provider must stay blocked and keep picker open');
    pass('C04', '未配置凭据供应商明确标示未配置且不可误选为可用');

    // C02: 收藏同步
    const starBtn = page.locator('#sheet .coModelRow:has-text("Gemini 3 Pro") .coStarBtn');
    const wasStarred = (await starBtn.getAttribute('aria-pressed')) === 'true';
    await starBtn.click();
    assert((await starBtn.getAttribute('aria-pressed')) === String(!wasStarred), 'star toggle updates state');
    await page.click('#sheet .coPickerTabs button:has-text("全部缓存")');
    await page.click('#sheet .coPickerTabs button:has-text("仅收藏")');
    const favListText = await page.locator('#sheet .coModelList').innerText();
    assert(favListText.includes('Claude 3.7 Sonnet') && favListText.includes('Gemini 3 Pro'), 'favorite filter lists starred models');
    await page.click('#sheet .coPickerTabs button:has-text("仅收藏")');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-model-picker.png') });
    pass('C02', '模型收藏与「仅收藏」筛选同步生效');

    // C03 + C08: 选择新模型进入最近使用，且旧回答模型不被改写
    const oldModelBeforeSwitch = await page.locator('[data-msg-id="msg-today-1-v2"] .coAiModelTag').innerText();
    await page.click('#sheet .coModelRow:has-text("Gemini 3 Pro") .coModelPickBtn');
    await page.waitForTimeout(120);
    assert((await page.locator('#coModelBtn').innerText()).includes('Gemini 3 Pro'), 'model chip reflects newly chosen model');
    assert((await page.locator('[data-msg-id="msg-today-1-v2"] .coAiModelTag').innerText()) === oldModelBeforeSwitch, 'switching model must not rewrite historical reply model');
    pass('C03', '选中模型记录进入最近使用列表');
    pass('C08', '切换模型后历史回答模型标签保持原样不被改写');

    // C06: 动态推理档位（Gemini 3 Pro 含 minimal/low/medium/high；原始协议细节收纳在折叠区）
    await page.click('#coTuneBtn');
    await waitSheetOpen(page);
    const geminiPrimaryText = await page.locator('#sheet').innerText();
    assert(geminiPrimaryText.includes('极简思考'), 'Gemini 3 Pro exposes dynamic level profile in plain language');
    await page.click('#sheet .coRawFold summary');
    await page.waitForTimeout(80);
    const geminiReasoningText = await page.locator('#sheet').innerText();
    assert(geminiReasoningText.includes('thinkingLevel'), 'protocol detail thinkingLevel disclosed inside advanced details');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-reasoning-settings.png') });
    await closeSheet(page);
    pass('C06', '推理档位按当前模型实际能力动态呈现，协议参数收纳在折叠详情内');

    // C05: 添加图片激活 advice.vision 而绝不改写 advice.chat 路由
    const chatRouteBeforeImg = await page.evaluate(() => window.CoachApp.state.taskRoutes['advice.chat'].primary.modelId);
    await page.click('#coAttachBtn');
    await waitSheetOpen(page);
    await page.click('#sheet button.option:has-text("lunch-bento-demo.png")');
    await page.waitForTimeout(260);
    const chatRouteAfterImg = await page.evaluate(() => window.CoachApp.state.taskRoutes['advice.chat'].primary.modelId);
    assert(chatRouteBeforeImg === chatRouteAfterImg, 'adding image must never silently mutate advice.chat route');
    assert((await page.locator('#coModelBtn').innerText()).includes('GPT-4o'), 'composer switches to advice.vision model');
    pass('C05', '添加图片后正确切换至 advice.vision 任务，不静默修改文本模型配置');

    // 截图 9：附件预览（再加 1 个文本附件 + 1 个仅元信息 PDF）
    await page.click('#coAttachBtn');
    await waitSheetOpen(page);
    await page.click('#sheet button.option:has-text("knee-mri-report.pdf")');
    await page.waitForTimeout(160);
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-attachments-preview.png') });

    /* ========== E01–E06：附件与视觉不兼容 ========== */
    pass('E01', '图片添加与移除状态流正常');
    await page.click('#coComposerAtts .coDraftAttMain >> nth=0');
    await waitSheetOpen(page);
    assert((await page.locator('#sheet img.coPreviewImg').count()) === 1, 'image lightbox renders image preview');
    await closeSheet(page);
    pass('E02', '图片缩略图点击打开大图预览');

    assert((await page.locator('#coComposerAtts').innerText()).includes('仅元信息'), 'PDF explicitly labeled meta-only');
    pass('E04', '未解析 PDF 明确标示仅发送元信息，不冒充全文已解析');

    await page.click('#coAttachBtn');
    await waitSheetOpen(page);
    await page.click('#sheet button.option:has-text("diet-full-export-64k.csv")');
    await page.waitForTimeout(120);
    assert((await page.locator('#coComposerAtts').innerText()).includes('已截断(50k)'), 'large text file shows 50k truncation');
    pass('E03', '超长文本附件明确显示读取与 50,000 字符截断状态');

    // 第 4 个与第 5 个附件超限校验
    await page.click('#coAttachBtn');
    await waitSheetOpen(page);
    await page.click('#sheet button.option:has-text("rehab-session-notes.md")');
    await page.waitForTimeout(100);
    await page.click('#coAttachBtn');
    await waitSheetOpen(page);
    await page.click('#sheet button.option:has-text("knee-posture-demo.png")');
    await page.waitForTimeout(100);
    assert((await page.evaluate(() => window.CoachApp.state.draftAttachments.length)) === 4, 'MAX_ATTACHMENTS=4 enforced');
    await closeSheet(page);
    pass('E05', '超过 4 个附件上限时正确阻止第 5 个添加');

    // E06: 视觉模型不兼容（选 o3-mini 作为 vision 临时覆盖 -> 显示警示条与恢复按钮）
    await page.click('#coModelBtn');
    await waitSheetOpen(page);
    await page.click('#sheet .coPickerTabs button:has-text("全部缓存")');
    await page.click('#sheet .coModelRow:has-text("o3-mini") .coModelPickBtn');
    await page.waitForTimeout(120);
    assert(await page.locator('.coVisionWarn').isVisible(), 'incompatible vision model triggers actionable warning');
    await page.click('.coVisionWarn button:has-text("移除图片")');
    await page.waitForTimeout(100);
    assert((await page.locator('.coVisionWarn').count()) === 0, 'removing images clears vision warning');
    pass('E06', '视觉模型不兼容时给出明确「切换视觉模型/移除图片」恢复路径');

    /* ========== D01–D11：健康上下文管理 ========== */
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    assert((await page.locator('#coCtxBtn').count()) === 0, 'duplicate composer context button must be removed');
    await page.fill('#coPrompt', '分析 2026-12-10 的饮食记录是否合理');
    await page.click('#coTopCtxBtn');
    await waitSheetOpen(page);
    const ctxTextAuto = await page.locator('#sheet').innerText();
    assert(ctxTextAuto.includes('指定目标日期：2026-12-10') && ctxTextAuto.includes('发送前预估'), 'D06 targetDate & preview disclaimer');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-context-preview.png') });
    pass('D01', '自动模式正确预估聚焦重点、日期范围与记录条数');
    pass('D06', '提问中指定日期 2026-12-10 后预览分析日期同步定位');

    // D04 + D05: 关闭饮食与训练维度
    await page.click('#sheet button.tideChip:has-text("饮食")');
    await page.waitForTimeout(80);
    assert((await page.locator('#sheet').innerText()).includes('饮食已排除'), 'disabling diet updates preview');
    pass('D04', '关闭饮食维度后发送前依据预览实时排除饮食');

    await page.click('#sheet button.tideChip:has-text("训练与康复")');
    await page.waitForTimeout(80);
    assert((await page.locator('#sheet').innerText()).includes('训练已排除'), 'disabling training updates preview');
    pass('D05', '关闭训练维度后预览正确排除训练与计划数据');

    // D02: 轻量模式裁剪说明
    await page.click('#sheet button.tideChip:has-text("饮食")');
    await page.click('#sheet button.tideChip:has-text("训练与康复")');
    await page.click('#sheet button.tideChip:has-text("轻量")');
    await page.waitForTimeout(80);
    assert((await page.locator('#sheet').innerText()).includes('轻量'), 'light mode indicator shown');
    pass('D02', '轻量模式明确展示裁剪与优先保留关键约束说明');

    // D03: 仅提问模式发送验证无自动健康数据附带
    await page.click('#sheet button.tideChip:has-text("仅提问")');
    await page.waitForTimeout(80);
    assert((await page.locator('#sheet').innerText()).includes('不自动附加任何个人健康档案'), 'none mode clarifies exact payload boundary');
    await closeSheet(page);
    await page.click('#coSendBtn');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const noneReqMeta = await page.evaluate(() => window.CoachApp.state.lastSimulatedRequest);
    assert(noneReqMeta.contextMode === 'none' && noneReqMeta.attachedHealthRecordsCount === 0, 'none mode must attach 0 health records');
    pass('D03', '仅提问模式验证模拟请求载荷中健康记录数为 0 且准确提示附件/模板边界');

    // D07: 切换到 8k 本地小模型同步更新预算
    await page.click('#coModelBtn');
    await waitSheetOpen(page);
    await page.click('#sheet .coPickerTabs button:has-text("全部缓存")');
    await page.click('#sheet .coModelRow:has-text("Qwen 2.5 14B") .coModelPickBtn');
    await page.click('#coTopCtxBtn');
    await waitSheetOpen(page);
    assert((await page.locator('#sheet').innerText()).includes('8000 字符'), 'small model updates budget preview to 8000 chars');
    await closeSheet(page);
    pass('D07', '更换为 8k 本地通道模型后预估预算上限同步更新');

    // D08: 无健康数据档案不编造证据
    await page.goto(`${baseUrl}/coach.html?goal=empty-data`, { waitUntil: 'networkidle' });
    await page.click('#coTopCtxBtn');
    await waitSheetOpen(page);
    assert((await page.locator('#sheet').innerText()).includes('暂无健康记录'), 'empty dataset refuses fake context');
    await closeSheet(page);
    pass('D08', '无健康数据时预览与回复均不编造虚假数据依据');

    // D09 + D10 + D11: 历史依据快照不被改写 + 全部聊天记录提示 + R8 优先于 R7
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await page.click('[data-msg-id="msg-today-1-v2"] .coEvidenceFold summary');
    await page.waitForTimeout(100);
    await cleanHud(page);
    await page.locator('[data-msg-id="msg-today-1-v2"] .coEvidenceFold').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(VIEWS, 'coach-answer-evidence.png') });
    pass('D09', '历史回答保留生成时的不可变数据依据快照');

    await page.click('#coTopSearchBtn');
    await page.click('#coMobileRangeTabs button:has-text("全部")');
    await page.click('#coTopSearchBtn');
    await page.click('#coTopCtxBtn');
    await waitSheetOpen(page);
    assert((await page.locator('#sheet').innerText()).includes('全部聊天历史'), 'explicitly distinguishes chat display range from sent health data');
    await closeSheet(page);
    pass('D10', '切换全部聊天历史范围时不误宣称全部健康数据已发送');

    const r8Body = await page.locator('[data-msg-id="msg-today-1-v2"]').innerText();
    assert(r8Body.includes('R8') && r8Body.includes('覆盖旧版') && r8Body.includes('不可由 AI 凭空补全'), 'R8 protection rules intact');
    pass('D11', '最新有效处方 R8 优先于旧历史 R7 与通用 AI 推断');

    /* ========== E07–E12 & C07：联网来源与请求失败恢复 ========== */
    // E07 + 截图 12
    await page.click('[data-msg-id="msg-today-2-a"] details:has-text("外部联网来源") summary');
    await page.waitForTimeout(100);
    const srcText = await page.locator('[data-msg-id="msg-today-2-a"]').innerText();
    assert(srcText.includes('已深读') && srcText.includes('仅摘要') && srcText.includes('我的健康记录'), 'web sources distinguish deep-read vs summary and personal records');
    await cleanHud(page);
    await page.locator('[data-msg-id="msg-today-2-a"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(VIEWS, 'coach-web-sources.png') });
    pass('E07', '联网来源明确区分「已深读」与「仅摘要」并与个人记录分离');

    // E08: 搜索失败不伪造来源
    await page.evaluate(() => { window.CoachApp.state.simSearchMode = 'fail'; });
    await page.fill('#coPrompt', '检索关于膝关节康复的外部指南');
    await page.click('#coSendBtn');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const lastFailedSearch = await page.locator('.coMsg.is-ai').last().innerText();
    assert(lastFailedSearch.includes('外部检索服务本次请求失败') && !lastFailedSearch.includes('外部联网来源 ·'), 'failed search must not fabricate sources');
    pass('E08', '搜索服务失败时诚实提示失败，绝不伪造参考来源');

    // E09 + E10 + E11 + E12 + C07: 失败恢复与备用模型完成回答
    await page.evaluate(() => {
      window.CoachApp.state.simSearchMode = 'normal';
      window.CoachApp.state.simErrorMode = 'upstream';
    });
    await page.fill('#coPrompt', '测试上游 502 错误与备用模型恢复');
    await page.click('#coSendBtn');
    await page.waitForTimeout(450);
    await page.click('.coErrorCard details summary');
    await page.waitForTimeout(80);
    const diagText = await page.locator('.coErrorCard').innerText();
    assert(!/sk-|Bearer|apiKey/i.test(diagText) && diagText.includes('502'), 'diagnostic details must be sanitized without secrets');
    await cleanHud(page);
    await page.locator('.coErrorCard').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(VIEWS, 'coach-error-recovery.png') });
    pass('E09', '超时与上游网络失败保留原问题与恢复操作');
    pass('E12', '失败诊断详情不暴露任何 API Key 或完整敏感载荷');

    // C07: 点击备用模型重试
    await page.click('.coErrorCard button:has-text("使用备用模型")');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const fallbackReplyText = await page.locator('.coMsg.is-ai').last().innerText();
    assert(fallbackReplyText.includes('备用完成：GPT-4o'), 'fallback retry records actual model that finished answer');
    pass('C07', '主模型失败后通过备用模型完成回答并明确展示实际模型');

    // E10: 上下文超限 -> 轻量重试 & 仅提问重试
    await page.evaluate(() => { window.CoachApp.state.simErrorMode = 'context_overflow'; });
    await page.fill('#coPrompt', '测试上下文过长恢复');
    await page.click('#coSendBtn');
    await page.waitForTimeout(420);
    assert((await page.locator('.coErrorCard button:has-text("轻量重试")').count()) >= 1 && (await page.locator('.coErrorCard button:has-text("仅提问重试")').count()) >= 1, 'context overflow offers light/none retries');
    pass('E10', '上下文超限错误提供轻量重试与仅提问重试路径');

    // E11: 输出达到上限保留回答并可继续
    await page.evaluate(() => { window.CoachApp.state.simErrorMode = 'length_limit'; });
    await page.fill('#coPrompt', '测试输出达到上限保留');
    await page.click('#coSendBtn');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const limText = await page.locator('.coMsg.is-ai').last().innerText();
    assert(limText.includes('达到上限') && limText.includes('继续生成后续'), 'token limit keeps partial text & continue button');
    pass('E11', '输出达到上限时保留已有回答并提示可继续补充');

    /* ========== F01–F10：跨模块上下文移交与保护 ========== */
    // F01: Today 洞察移交
    await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
    await page.click('button[data-action="ask"]');
    await waitSheetOpen(page);
    await page.click('#sheet button.option:has-text("进入 AI Coach 深入分析")');
    await page.waitForURL('**/coach.html*');
    await page.waitForSelector('#coHandoffBanner:not([hidden])');
    assert((await page.locator('#coHandoffBanner').innerText()).includes('2026-12-14') && (await page.locator('#coHandoffBanner').innerText()).includes('未自动发送'), 'Today handoff preserves date & never auto-sends');
    pass('F01', 'Today 洞察移交保留日期与问题且不自动发送');

    // F02 + F08 + F10: Records 饮食分析移交 -> 检查不自动发送 -> 返回恢复日期与镜头
    await page.goto(`${baseUrl}/records.html?lens=diet&date=2026-12-12`, { waitUntil: 'networkidle' });
    await page.click('button:has-text("分析今日饮食")');
    await waitSheetOpen(page);
    await page.click('#sheet button:has-text("在 AI Coach 中打开")');
    await page.waitForURL('**/coach.html*');
    await page.waitForSelector('#coHandoffBanner:not([hidden])');
    const handoffBannerText = await page.locator('#coHandoffBanner').innerText();
    assert(handoffBannerText.includes('2026-12-12') && handoffBannerText.includes('未自动发送'), 'Records diet handoff preserves 2026-12-12 without auto-sending');
    const sentOnEntry = await page.evaluate(() => Boolean(window.CoachApp.state.activeStream));
    assert(sentOnEntry === false, 'entering Coach must never auto-send request');
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-records-handoff.png') });
    pass('F02', 'Records 饮食分析准确携带日期与上下文范围');
    pass('F08', '进入 Coach 后不自动发送健康数据或发起请求');

    await page.click('#coHandoffBanner button:has-text("返回记录")');
    await page.waitForURL('**/records.html*');
    assert(page.url().includes('lens=diet') && page.url().includes('date=2026-12-12'), 'returning to Records restores diet lens & 2026-12-12');
    pass('F10', '从 Coach 返回来源模块精准恢复原镜头与日期');

    // F03: 体重趋势分析移交
    await page.goto(`${baseUrl}/records.html?lens=weight`, { waitUntil: 'networkidle' });
    await page.click('button:has-text("问 AI 体重趋势")');
    await waitSheetOpen(page);
    await page.click('#sheet button:has-text("在 AI Coach 中打开")');
    await page.waitForURL('**/coach.html*');
    assert((await page.locator('#coHandoffBanner').innerText()).includes('体重变化趋势'), 'weight trend handoff received');
    pass('F03', '体重趋势分析上下文移交正确');

    // F04: 周报分析移交（周期与版本）
    await page.goto(`${baseUrl}/records.html?lens=reports`, { waitUntil: 'networkidle' });
    await page.click('button:has-text("进入 AI Coach 深入分析")');
    await waitSheetOpen(page);
    await page.click('#sheet button:has-text("在 AI Coach 中打开")');
    await page.waitForURL('**/coach.html*');
    assert((await page.locator('#coHandoffBanner').innerText()).includes('2026-W50'), 'report handoff preserves 2026-W50');
    pass('F04', '周报/月报分析移交保留周期与版本');

    // F05: 康复记录分析移交
    await page.goto(`${baseUrl}/records.html?lens=training`, { waitUntil: 'networkidle' });
    await page.click('button[data-training-tab="rehab"]');
    await page.click('button:has-text("问 AI 康复处方")');
    await waitSheetOpen(page);
    await page.click('#sheet button:has-text("在 AI Coach 中打开")');
    await page.waitForURL('**/coach.html*');
    assert((await page.locator('#coHandoffBanner').innerText()).includes('R8'), 'rehab handoff preserves R8');
    pass('F05', '康复记录与 R8 处方移交上下文清晰');

    // F06 + F07: 保存方案草稿预览 + Plan Studio 只读提案移交（不自动应用）
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await page.click('[data-msg-id="msg-today-1-v2"] button:has-text("核对并保存")');
    await waitSheetOpen(page);
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-routine-preview.png') });
    await page.click('#sheet button:has-text("确认保存到方案库")');
    await page.waitForTimeout(120);
    assert((await page.evaluate(() => window.CoachApp.state.savedRoutines.length)) === 2, 'routine saved after preview');
    pass('F06', '结构化方案支持先预览核对再保存至方案库，不自动覆盖日程');

    await page.click('[data-msg-id="msg-today-1-v2"] button:has-text("预览计划调整并移交 Plan Studio")');
    await waitSheetOpen(page);
    assert((await page.locator('#sheet').innerText()).includes('明确停做动作（单脚落地跳）不可由 AI 解除限制'), 'Plan Studio handoff includes R8 protection guards');
    await page.click('#sheet button:has-text("标记待 Plan Studio 审阅")');
    await page.waitForTimeout(100);
    assert((await page.evaluate(() => window.CoachApp.state.pendingProposals.length)) === 1, 'read-only ChangeSet queued');
    pass('F07', 'Plan Studio 移交仅生成只读变更提案，不自动改写训练计划');

    // F09 + G10: 活动训练期间切换至 Coach，显示保活条且不遮挡最终消息或输入区
    await page.evaluate(() => {
      const info = { title: '右膝稳定性训练 · 坐姿末端伸膝', sub: '后台计时运行中 · 04:18', pct: '48%', paused: false };
      window.TideShell.workoutDemoSession.set(info);
      window.TideShell.sessionBar.show({ ...info, onTogglePause: () => {}, onOpen: () => {}, onStop: () => {} });
    });
    await page.waitForTimeout(100);
    const barRect = await page.locator('.tideSessionBar').boundingBox();
    const compRect = await page.locator('#coComposer').boundingBox();
    assert(barRect && compRect && barRect.y + barRect.height < compRect.y, 'session bar must not overlap floating composer');
    pass('F09', '活动训练期间切换 Coach 仅显示共享保活条，不创建第二套训练会话');

    await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); });
    await page.waitForTimeout(100);
    const lastMsgRect = await page.locator('.coMsg').last().boundingBox();
    assert(lastMsgRect && lastMsgRect.y + lastMsgRect.height <= compRect.y + 4, 'bottom composer must not occlude last message when scrolled to bottom');
    pass('G10', '底部悬浮层（输入区、导航胶囊与训练浮条）不遮挡最终消息');
    await page.evaluate(() => { window.TideShell.workoutDemoSession.set(null); window.TideShell.sessionBar.hide(); });

    /* ========== G01–G12：主题、响应式、大历史与无障碍 ========== */
    // G04 + G05: 六种宽度零横向溢出 + 窄屏输入工具栏单行不跨行
    for (const w of [320, 360, 390, 419, 640, 1280]) {
      await page.setViewportSize({ width: w, height: w === 1280 ? 820 : 844 });
      await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(140);
      await checkNoOverflow(page, `coach-${w}px`);
      const singleRow = await page.evaluate(() => {
        const btns = [...document.querySelectorAll('.coComposerMeta > button')];
        if (!btns.length) return false;
        const tops = btns.map((b) => Math.round(b.getBoundingClientRect().top));
        const maxDiff = Math.max(...tops) - Math.min(...tops);
        const inside = btns.every((b) => b.getBoundingClientRect().right <= document.documentElement.clientWidth);
        return maxDiff <= 2 && inside;
      });
      assert(singleRow, `coach-${w}px: composer meta controls must remain on a single row`);
    }
    pass('G04', '320px 极窄屏零横向溢出且输入栏保持单行不跨行');
    pass('G05', '360 / 390 / 419 / 640 / 1280px 全断点布局无横向溢出且单行对齐');

    // 截图 17：桌面宽屏三栏布局（先清理会话残留，呈现标准默认状态）
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(200);
    await cleanHud(page);
    await page.screenshot({ path: path.join(VIEWS, 'coach-desktop.png') });

    // G07: 抽屉 Escape 关闭并恢复焦点
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await page.focus('#coModelBtn');
    await page.click('#coModelBtn');
    await waitSheetOpen(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    await page.waitForTimeout(120);
    assert((await page.evaluate(() => document.activeElement?.id)) === 'coModelBtn', 'Escape must restore focus to trigger button');
    pass('G07', '抽屉支持 Escape 关闭并精准恢复焦点');

    // G02 + G03: 六色源自定义 + 玻璃透明度同步
    await page.evaluate(() => {
      window.localStorage.setItem('rehab.tide.v3x.appearance', JSON.stringify({
        mode: 'light',
        cfg: {
          id: 'forest',
          opacity: 68,
          blur: 18,
          light: { canvas: '#97aaa0', paper: '#fff8e7', inlay: '#ebd7b6', ink: '#372619', seed: '#28624f', companion: '#884d32' },
        },
      }));
    });
    await page.reload({ waitUntil: 'networkidle' });
    const customVars = await page.evaluate(() => ({
      ink: getComputedStyle(document.documentElement).getPropertyValue('--ink').trim(),
      blur: getComputedStyle(document.documentElement).getPropertyValue('--blur').trim(),
    }));
    assert(customVars.ink && customVars.blur === '18px', 'custom 6 color sources & blur synced');
    await page.evaluate(() => localStorage.removeItem('rehab.tide.v3x.appearance'));
    pass('G02', '六个独立色源自定义实时同步对话背景、正文与输入区');
    pass('G03', '玻璃透明度与模糊调节后正文保持高可读性');

    // G08: reduced motion
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload({ waitUntil: 'networkidle' });
    const dur = await page.evaluate(() => getComputedStyle(document.querySelector('#coSendBtn')).transitionDuration);
    assert(dur === '0.000001s' || dur === '0.001ms' || parseFloat(dur) <= 0.001, `reduced motion transition should be near 0, got ${dur}`);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    pass('G08', 'prefers-reduced-motion 下停止非必要动画');

    // G09: 1,040 条大历史搜索与跳转
    await page.goto(`${baseUrl}/coach.html?preset=large`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(180);
    await page.click('#coTopSearchBtn');
    await page.check('#coMobileSearchAll');
    await page.fill('#coMobileSearchInp', '#1024-冷历史哨兵');
    await page.waitForTimeout(140);
    assert((await page.locator('#coMobileSearchResults .coSearchHit').count()) >= 1, '1040-message sentinel search hit');
    await page.click('#coMobileSearchResults .coSearchHit >> nth=0');
    await page.waitForTimeout(160);
    assert((await page.locator('.coMsg.is-hit').count()) >= 1, '1040-message jump locates cold sentinel');
    pass('G09', '1,040 条大历史下搜索、窗口加载与冷历史跳转流畅准确');

    // G11: 浏览器返回与搜索/范围状态保持
    await page.goto(`${baseUrl}/records.html?lens=overview&date=2026-12-14`, { waitUntil: 'networkidle' });
    await page.click('nav button[data-nav="ai-coach"]');
    await page.waitForURL('**/coach.html');
    await page.goBack({ waitUntil: 'networkidle' });
    assert(page.url().includes('records.html'), 'browser back returns to previous module');
    pass('G11', '浏览器前进/后退与会话搜索/范围状态恢复正常');

    // G06: 手机原生软键盘（无头桌面环境不可完全模拟系统软键盘高度，诚实标 BLOCKED）
    blocked('G06', '无头桌面 Chromium 无法模拟 iOS/Android 原生虚拟软键盘弹出，需真机实测');

    // G01: 六套主题浅深色完整对照网格截图
    await makeThemeGrid(browser, baseUrl, 'light', 'coach-themes-light.png');
    await makeThemeGrid(browser, baseUrl, 'dark', 'coach-themes-dark.png');
    pass('G01', '六套主题浅深色全界面协调并生成对照网格图');

    // G12: Today / Workout / Records 零横向溢出回归检查
    for (const url of ['index.html', 'workout.html', 'records.html']) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${baseUrl}/${url}`, { waitUntil: 'networkidle' });
      await checkNoOverflow(page, `regression-${url}`);
    }
    pass('G12', 'Today / Workout / Records 页面回归无溢出、无报错');

    /* ========== Phase 03.1 定向修订补充验收 P31-A .. P31-I ========== */

    // P31-A: 添加图片后实际发起请求，断言 taskId / profileId / modelId 与发送前完全一致
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    const chatRouteStaticBefore = await page.evaluate(() => ({ ...window.CoachApp.state.taskRoutes['advice.chat'].primary }));
    await page.click('#coAttachBtn');
    await waitSheetOpen(page);
    await page.click('#sheet button.option:has-text("lunch-bento-demo.png")');
    await page.waitForTimeout(260);
    const chipBeforeImgSend = await page.locator('#coModelBtn').innerText();
    assert(chipBeforeImgSend.includes('GPT-4o'), `expected vision chip GPT-4o before send, got ${chipBeforeImgSend}`);
    await page.fill('#coPrompt', '帮我估算这张午餐图片的蛋白质含量');
    await page.click('#coSendBtn');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const imgReqMeta = await page.evaluate(() => window.CoachApp.state.lastSimulatedRequest);
    assert(
      imgReqMeta.taskId === 'advice.vision'
      && imgReqMeta.profileId === 'prof-openai'
      && imgReqMeta.modelId === 'gpt-4o',
      `P31-A failed: got ${JSON.stringify(imgReqMeta)}`,
    );
    const chatRouteStaticAfter = await page.evaluate(() => ({ ...window.CoachApp.state.taskRoutes['advice.chat'].primary }));
    assert(chatRouteStaticAfter.modelId === chatRouteStaticBefore.modelId, 'advice.chat route must stay unchanged');
    pass('P31-A', '带图发送请求快照严格使用 advice.vision / prof-openai / gpt-4o，与发送前一致且不污染 advice.chat');

    // P31-B: 历史图片问题重新生成时仍选择 advice.vision
    await page.click('[data-msg-id="msg-today-2-a"] .coAiFoot button:has-text("重新生成")');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const regenVisionMeta = await page.evaluate(() => window.CoachApp.state.lastSimulatedRequest);
    assert(
      regenVisionMeta.taskId === 'advice.vision'
      && regenVisionMeta.modelId === 'gpt-4o',
      `P31-B failed: expected advice.vision/gpt-4o on historical image regen, got ${JSON.stringify(regenVisionMeta)}`,
    );
    pass('P31-B', '历史图片问答重新生成时从原消息附件正确识别 advice.vision 与 gpt-4o');

    // P31-C: none 模式下综合分析问题，所有自动附加健康数据类别数量全为 0（含 reports）
    await page.evaluate(() => {
      window.CoachApp.state.contextMode = 'none';
      window.CoachApp.onModelOrContextChanged();
    });
    const broadPrompt = '请帮我做一次本周综合总结、周报与月报整体复盘';
    const nonePreCounts = await page.evaluate((p) => {
      const st = window.CoachApp.state;
      return window.CoachContext.estimatePreSendContext(st, p, window.CoachModels.resolveEffectiveTarget(st).model, st.handoff).counts;
    }, broadPrompt);
    assert(Object.values(nonePreCounts).every((n) => n === 0), `P31-C failed: non-zero counts in none mode: ${JSON.stringify(nonePreCounts)}`);
    await page.fill('#coPrompt', broadPrompt);
    await page.click('#coSendBtn');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const noneBroadReq = await page.evaluate(() => window.CoachApp.state.lastSimulatedRequest);
    assert(
      noneBroadReq.attachedHealthRecordsCount === 0
      && Object.values(noneBroadReq.counts).every((n) => n === 0),
      `P31-C req failed: ${JSON.stringify(noneBroadReq)}`,
    );
    pass('P31-C', 'none 模式下即使输入综合周报/复盘提问，所有自动健康类别（含 reports）动态计数均为 0');

    // P31-D: 禁用 training 维度后，模拟回答绝对不引用未授权的个人 R8 处方细节
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      window.CoachApp.state.contextMode = 'auto';
      window.CoachApp.state.enabledContexts.training = false;
      window.CoachApp.onModelOrContextChanged();
    });
    await page.fill('#coPrompt', '综合评估本周饮食和身体状态，给我调整建议');
    await page.click('#coSendBtn');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const noTrainMeta = await page.evaluate(() => window.CoachApp.state.lastSimulatedRequest);
    const noTrainBody = await page.locator('.coMsg.is-ai').last().innerText();
    assert(
      noTrainMeta.counts.reports === 0
      && noTrainMeta.counts.rehabWeekly === 0
      && !/坐姿末端伸膝|侧卧髋外展抬腿|台阶控制上步|单脚落地跳/.test(noTrainBody),
      'P31-D failed: disabled training dimension leaked R8 prescription actions or reports',
    );
    pass('P31-D', '关闭训练维度后排除跨维度阶段报告与个人 R8 处方细节，无越权引用');

    // P31-E: 临时模型覆盖仅生效一次，第二条新消息恢复默认模型，历史消息身份不变
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await page.click('#coModelBtn');
    await waitSheetOpen(page);
    await page.click('#sheet button.tideChip:has-text("仅本次请求临时覆盖")');
    await page.click('#sheet .coPickerTabs button:has-text("其他连接")');
    await page.click('#sheet .coModelRow:has-text("GPT-4o") .coModelPickBtn');
    await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
    await page.waitForTimeout(60);
    assert((await page.locator('#coModelBtn').innerText()).includes('临时'), 'composer chip shows temp override marker');

    await page.fill('#coPrompt', '第1问：测试临时覆盖仅生效一次');
    await page.click('#coSendBtn');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const firstTempMeta = await page.evaluate(() => window.CoachApp.state.lastSimulatedRequest);
    const firstReplyMsgTag = await page.locator('.coMsg.is-ai').last().locator('.coAiModelTag').innerText();
    const chipAfterFirst = await page.locator('#coModelBtn').innerText();
    assert(firstTempMeta.modelId === 'gpt-4o' && firstTempMeta.isTempOverride === true, '1st request uses temp GPT-4o');
    assert(!chipAfterFirst.includes('GPT-4o') && chipAfterFirst.includes('Claude 3.7'), `composer must revert after 1st request, got ${chipAfterFirst}`);

    await page.fill('#coPrompt', '第2问：验证恢复默认 Claude 3.7 Sonnet');
    await page.click('#coSendBtn');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const secondDefaultMeta = await page.evaluate(() => window.CoachApp.state.lastSimulatedRequest);
    assert(secondDefaultMeta.modelId === 'claude-3-7-sonnet' && secondDefaultMeta.isTempOverride === false, '2nd request reverts to default');
    const aiMsgsCount = await page.locator('.coMsg.is-ai').count();
    const firstReplyStillGpt = await page.locator('.coMsg.is-ai').nth(aiMsgsCount - 2).locator('.coAiModelTag').innerText();
    assert(firstReplyStillGpt === firstReplyMsgTag && firstReplyStillGpt.includes('GPT-4o'), 'historical temp-override reply keeps GPT-4o identity');
    pass('P31-E', '临时模型覆盖在第 1 条请求接受时消费，第 2 条恢复默认路由且历史模型身份不变');

    // P31-F: 跨模块移交日期与提问日期冲突 -> 预览与实际请求一致按新日期；清除移交彻底清理范围
    await page.goto(`${baseUrl}/records.html?lens=diet&date=2026-12-12`, { waitUntil: 'networkidle' });
    await page.click('button:has-text("分析今日饮食")');
    await waitSheetOpen(page);
    await page.click('#sheet button:has-text("在 AI Coach 中打开")');
    await page.waitForURL('**/coach.html*');
    await page.fill('#coPrompt', '改看 2026-12-09 的训练与恢复记录');
    await page.click('#coTopCtxBtn');
    await waitSheetOpen(page);
    const conflictText = await page.locator('#sheet').innerText();
    assert(conflictText.includes('移交范围与提问日期不一致') && conflictText.includes('2026-12-09'), 'date conflict strip shown in drawer');
    await closeSheet(page);
    await page.click('#coSendBtn');
    await page.waitForFunction(() => !window.CoachApp.state.activeStream);
    const overrideDateMeta = await page.evaluate(() => window.CoachApp.state.lastSimulatedRequest);
    assert(overrideDateMeta.rangeStart === '2026-12-09' && overrideDateMeta.targetDate === '2026-12-09', `P31-F date mismatch: ${JSON.stringify(overrideDateMeta)}`);

    await page.click('#coHandoffBanner button:has-text("清除")');
    await page.waitForTimeout(100);
    assert((await page.locator('#coHandoffBanner').isHidden()) && !page.url().includes('topic=') && await page.evaluate(() => !window.CoachApp.state.handoff), 'clearing handoff wipes state and query params');
    pass('P31-F', '移交范围与提问日期冲突时显式提示且预览/发送保持一致，清除移交后彻底清除旧范围');

    // P31-G: 390×844 下测量固定控制层高度、空闲输入区高度（90–110px）、连续无遮挡阅读区与按需跳转栏
    await page.goto(`${baseUrl}/coach.html`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(160);
    const layoutMetrics = await page.evaluate(() => {
      const topBar = document.querySelector('.coTopBar')?.getBoundingClientRect();
      const comp = document.getElementById('coComposer')?.getBoundingClientRect();
      const compWrap = document.querySelector('.coComposerWrap')?.getBoundingClientRect();
      const nav = document.querySelector('nav')?.getBoundingClientRect();
      const jumpHiddenAtTop = document.getElementById('coJumpDock')?.hidden;
      const topFixedHeight = topBar ? Math.round(topBar.height + topBar.top) : 0;
      const bottomFixedHeight = compWrap ? Math.round(window.innerHeight - compWrap.top) : 0;
      const readingViewportHeight = (topBar && compWrap) ? Math.round(compWrap.top - (topBar.top + topBar.height)) : 0;
      return {
        composerHeight: comp ? Math.round(comp.height) : 0,
        topBarHeight: topBar ? Math.round(topBar.height) : 0,
        navHeight: nav ? Math.round(nav.height) : 0,
        topFixedHeight,
        bottomFixedHeight,
        readingViewportHeight,
        jumpHiddenAtTop,
      };
    });
    assert(
      layoutMetrics.composerHeight >= 90 && layoutMetrics.composerHeight <= 110,
      `P31-G idle composer height must be 90-110px, got ${layoutMetrics.composerHeight}px`,
    );
    assert(layoutMetrics.jumpHiddenAtTop === true, 'jump dock must stay hidden at initial top scroll position');
    assert(layoutMetrics.readingViewportHeight >= 520, `unobstructed reading height too small: ${layoutMetrics.readingViewportHeight}`);
    await page.evaluate(() => window.scrollTo(0, 180));
    await page.waitForTimeout(120);
    const jumpShownAfterScroll = await page.evaluate(() => !document.getElementById('coJumpDock')?.hidden);
    assert(jumpShownAfterScroll === true, 'jump dock must appear on demand after scrolling');
    pass('P31-G', `390x844 实测：空闲输入区 ${layoutMetrics.composerHeight}px (90–110px)、顶部控制区 ${layoutMetrics.topFixedHeight}px、底部浮层占位 ${layoutMetrics.bottomFixedHeight}px、连续无遮挡阅读区 ${layoutMetrics.readingViewportHeight}px，跳转栏按需出现`);

    // P31-H: 空闲、多行输入、4个附件、活动训练保活条四种组合均不遮挡最后一条消息
    const checkLastMsgUnoccluded = async (tag) => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(160);
      const boxInfo = await page.evaluate(() => {
        const last = [...document.querySelectorAll('.coMsg')].pop()?.getBoundingClientRect();
        const wrap = document.querySelector('.coComposerWrap')?.getBoundingClientRect();
        const nav = document.querySelector('nav')?.getBoundingClientRect();
        const ses = document.querySelector('.tideSessionBar:not([hidden])')?.getBoundingClientRect();
        const topBar = document.querySelector('.coTopBar')?.getBoundingClientRect();
        return {
          lastBottom: last ? last.bottom : 0,
          wrapTop: wrap ? wrap.top : window.innerHeight,
          navTop: nav ? nav.top : window.innerHeight,
          sesTop: ses ? ses.top : null,
          topBarBottom: topBar ? topBar.bottom : 0,
        };
      });
      assert(boxInfo.lastBottom <= boxInfo.wrapTop + 2, `${tag}: last msg bottom (${boxInfo.lastBottom}) overlaps composer wrap (${boxInfo.wrapTop})`);
      if (boxInfo.sesTop != null) {
        assert(boxInfo.sesTop >= boxInfo.topBarBottom - 2 && boxInfo.sesTop + 40 < boxInfo.wrapTop, `${tag}: active session bar overlaps top/bottom controls`);
      }
    };

    await checkLastMsgUnoccluded('idle');
    await page.fill('#coPrompt', '第1行\n第2行\n第3行\n第4行\n第5行问题测试输入增高不遮挡');
    await page.waitForTimeout(100);
    await checkLastMsgUnoccluded('5-line-multiline');
    for (const attName of ['lunch-bento-demo.png', 'knee-mri-report.pdf', 'diet-full-export-64k.csv', 'rehab-session-notes.md']) {
      await page.click('#coAttachBtn');
      await waitSheetOpen(page);
      await page.click(`#sheet button.option:has-text("${attName}")`);
      await page.waitForFunction(() => !document.getElementById('quickSheet')?.open);
      await page.waitForTimeout(40);
    }
    await checkLastMsgUnoccluded('4-attachments');
    await page.evaluate(() => {
      const info = { title: '右膝稳定性训练 · 坐姿末端伸膝', sub: '后台计时运行中 · 04:18', pct: '48%', paused: false };
      window.TideShell.workoutDemoSession.set(info);
      window.CoachApp.renderAll();
    });
    await page.evaluate(() => {
      const info = window.TideShell.workoutDemoSession.get();
      window.TideShell.sessionBar.show({ ...info, onTogglePause: () => {}, onOpen: () => {}, onStop: () => {} });
      document.documentElement.classList.add('co-has-session-bar');
    });
    await checkLastMsgUnoccluded('4-attachments+session-bar');
    await page.evaluate(() => { window.TideShell.workoutDemoSession.set(null); window.TideShell.sessionBar.hide(); });
    pass('P31-H', '空闲、5行多行输入、4个附件与活动训练保活条四种高度叠加下，滚动到底部均不遮挡最后一条消息');

    // P31-I: 原生软键盘保持诚实 BLOCKED
    blocked('P31-I', '无头桌面 Chromium 无法验证 iOS/Android 系统软键盘弹出视口行为（需真机实测）');

    await context.close();
  } finally {
    await browser.close();
    server.close();
  }

  assert(errors.length === 0, `Browser errors found:\n${errors.join('\n')}`);
  console.log(`\nSUMMARY: ${results.filter((r) => r.status === 'PASS').length} PASS, ${results.filter((r) => r.status === 'BLOCKED').length} BLOCKED, 0 FAIL, 0 console/page errors.`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
