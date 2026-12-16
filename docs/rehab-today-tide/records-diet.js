/* Tide Records 饮食模块（Nutrition）：
   - 饮食总览、目标态（含未设目标不虚构比例、超标中性表达）
   - 餐次时间线（早/午/晚/加餐折叠、直接添加、编辑保留身份、移动餐次、删除与 5 秒撤销）
   - AI 饮食录入（文本 + 图片、分阶段进度、主动取消防迟到写入、多候选编辑、扩展营养按需展开）
   - 食物证据与核实状态机（strict aiFoodSaveDecision、编辑后失效重核、批量保存跳过未核实/待确认）
   - 手动录入（搜索食物库/历史/常用、kcal/kJ 精确换算不重复转换、每 100g vs 本次摄入明确区分）
   - AI 合并历史同类食物（保留原始饮食记录，仅写入 foodAliasGroups 规范候选）
   - 全异常状态模拟（无 AI 配置、模型不支持图片、网络失败含备用模型重试、超时、空结果、部分不可保存） */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;
  const { TODAY, KCAL_PER_KJ, MEAL_META, FOOD_LIBRARY, addDays } = window.RecordsFixtures;
  const { buildDietBarChart } = window.RecordsCharts;

  const VERIFY_LABELS = {
    'not-required': { text: 'AI 估算（未触发强制核实）', cls: '' },
    pending: { text: '待联网核实', cls: 'warn' },
    verified: { text: '已核实 · 官方/数据库匹配', cls: 'ok' },
    estimated: { text: 'AI 估算 · 暂无官方精确匹配', cls: 'warn' },
    'needs-confirmation': { text: '待确认（份量/规格存疑）', cls: 'warn' },
    unavailable: { text: '核实失败 / 无可用证据', cls: 'err' },
    invalidated: { text: '已编辑 · 原核实已失效', cls: 'warn' },
  };

  function foodVerificationSaveDecision(stateObj, policy = {}) {
    const state = stateObj?.state || (stateObj?.required ? 'pending' : 'not-required');
    if (state === 'not-required' || state === 'verified' || (state === 'estimated' && policy.fallback === 'local-estimate')) {
      return { allowed: true, state, reason: '' };
    }
    const reason = {
      pending: '仍在等待联网核实',
      'needs-confirmation': '仍有规格、份量或改动项待确认',
      unavailable: '联网核实不可用',
      invalidated: '内容已编辑，需重新联网核实',
      estimated: '当前策略不允许保存未核实估算',
    }[state] || '需要先完成联网核实';
    return { allowed: false, state, reason };
  }

  function needsAutoVerify(name, confidence = 0.85, policyMode = 'auto') {
    if (policyMode === 'required') return true;
    if (policyMode === 'off') return false;
    if (confidence > 0 && confidence < 0.65) return true;
    return /(kfc|mcdonald|starbucks|subway|burger|麦当劳|肯德基|星巴克|瑞幸|喜茶|奈雪|包装|条码|菜单|套餐|外卖|去掉|加|换|双倍|半份)/i.test(String(name || ''));
  }

  function buildHistoryCandidates(app, keyword = '') {
    const q = keyword.trim().toLowerCase();
    const activeFoods = app.active(app.state.foods);
    const aliasLookup = new Map();
    (app.state.foodAliasGroups || []).forEach((grp) => {
      grp.aliases.forEach((a) => aliasLookup.set(a.toLowerCase(), grp.canonical));
    });

    const grouped = new Map();
    activeFoods.forEach((f) => {
      const canonical = aliasLookup.get(f.name.toLowerCase()) || f.name;
      if (q && !canonical.toLowerCase().includes(q) && !f.name.toLowerCase().includes(q)) return;
      if (!grouped.has(canonical)) {
        grouped.set(canonical, {
          name: canonical,
          count: 0,
          mergedAliases: new Set(),
          calPer100g: f.calPer100g || Math.round((f.cal * 100) / Math.max(1, f.grams)),
          proPer100g: f.proPer100g || Number(((f.pro * 100) / Math.max(1, f.grams)).toFixed(1)),
          carbPer100g: f.carbPer100g || Number(((f.carb * 100) / Math.max(1, f.grams)).toFixed(1)),
          fatPer100g: f.fatPer100g || Number(((f.fat * 100) / Math.max(1, f.grams)).toFixed(1)),
          lastGrams: f.grams || 150,
          lastDate: f.date,
        });
      }
      const g = grouped.get(canonical);
      g.count += 1;
      g.mergedAliases.add(f.name);
      if (f.date > g.lastDate) {
        g.lastDate = f.date;
        g.lastGrams = f.grams || g.lastGrams;
      }
    });
    return [...grouped.values()].sort((a, b) => b.lastDate.localeCompare(a.lastDate) || b.count - a.count);
  }

  function render(app) {
    const { state, active, dayFoods, foodSummary, dietGoals, makeLedger, makePeriodPill, softDeleteWithUndo, setSelectedDate } = app;
    const date = state.selectedDate;
    const goals = dietGoals();
    const list = dayFoods(date);
    const sum = foodSummary(date);
    const hasLogs = list.length > 0;
    const hasGoal = Boolean(goals.cal && goals.cal > 0);

    let statusText;
    if (!hasLogs) {
      statusText = '当天尚未记录饮食（未记录不代表摄入为 0 kcal）';
    } else if (!hasGoal) {
      statusText = `已记录 ${list.length} 项饮食 · 未设定每日热量与营养目标`;
    } else {
      const rem = Math.round(goals.cal - sum.cal);
      statusText = rem >= 400
        ? `距离每日参考预算还有 ${rem} kcal`
        : rem >= 0
          ? `接近每日参考预算 · 剩余 ${rem} kcal`
          : `高于每日参考预算 ${Math.abs(rem)} kcal（中性记录，供阶段观察）`;
    }

    const hero = document.getElementById('rcHero');
    const head = el('div', 'rcHeroHead');
    const left = el('div');
    const goalTag = state.dietGoalType === 'gain' ? '增肌参考' : state.dietGoalType === 'loss' ? '减脂参考' : '未设目标';
    left.append(el('span', 'rcHeroKicker', `${date === TODAY ? '今日营养摄入' : `${date} 营养摄入`} · ${goalTag}`));

    const numRow = el('div', 'rcHeroNumRow');
    numRow.append(
      el('h1', 'rcBigNum', hasLogs ? String(Math.round(sum.cal)) : '未记录'),
      el('span', 'rcUnit', hasLogs ? (hasGoal ? `/ ${goals.cal} kcal` : 'kcal') : ''),
    );
    left.append(numRow, el('p', 'rcHeroSub', statusText));
    const manageBtn = button('管理', 'tideMiniBtn', () => openDietManageSheet(app));
    manageBtn.setAttribute('aria-label', '饮食目标与历史食物管理');
    head.append(left, manageBtn);

    // 三大营养素细条（紧凑三列，未设目标时只展示实际摄入）
    const macros = el('div', 'rcMacroStrip');
    [
      ['蛋白', sum.pro, goals.pro, 'pro'],
      ['碳水', sum.carb, goals.carb, 'carb'],
      ['脂肪', sum.fat, goals.fat, 'fat'],
    ].forEach(([name, cur, target, cls]) => {
      const item = el('div', `rcMacroItem ${cls}`);
      const top = el('div', 'rcMacroTop');
      const valText = hasLogs ? `${cur.toFixed(0)}g` : '--';
      top.append(
        el('b', '', `${name} ${valText}`),
        el('small', '', target ? `/ ${target}g` : '未设'),
      );
      const track = el('div', 'rcMacroTrack');
      if (target && hasLogs) {
        const fill = el('i');
        fill.style.width = `${Math.min(100, Math.round((cur / target) * 100))}%`;
        track.append(fill);
      }
      item.append(top, track);
      macros.append(item);
    });

    const acts = el('div', 'rcHeroActions');
    const aiBtn = button('', 'primary', () => openDietSheet(app, 'ai', 'lunch'));
    aiBtn.append(icon('camera'), el('span', '', 'AI 识别食物'));
    const manBtn = button('', 'frost', () => openDietSheet(app, 'manual', 'lunch'));
    manBtn.append(icon('edit'), el('span', '', '手动录入 (kcal/kJ)'));
    acts.append(aiBtn, manBtn);
    hero.replaceChildren(head, macros, acts);

    // Main col: 餐次时间线（优先进入首屏）
    const main = document.getElementById('rcMainCol');
    const mealSec = el('section', 'rcSection');
    const mHead = el('div', 'sectionHead');
    const tools = el('div', 'rcHeadTools');
    tools.append(button('整理同类食物', 'link', () => openFoodDedupeSheet(app)));
    mHead.append(el('h2', '', `${date === TODAY ? '今日' : date.slice(5)}餐次账本`), tools);
    mealSec.append(mHead);

    ['breakfast', 'lunch', 'dinner', 'snack'].forEach((meal) => {
      const mList = list.filter((f) => f.meal === meal);
      const subCal = Math.round(mList.reduce((s, f) => s + Number(f.cal || 0), 0));
      const subPro = mList.reduce((s, f) => s + Number(f.pro || 0), 0);
      const det = el('details', 'rcMealGroup');
      if (mList.length > 0 || meal === 'dinner') det.open = true;

      const summ = el('summary', 'rcMealHead');
      summ.append(
        icon('meal'),
        el('span', '', MEAL_META[meal]),
        el('small', '', mList.length ? `${mList.length} 项 · ${subCal} kcal · 蛋白 ${subPro.toFixed(0)}g` : '未记录'),
      );

      const body = el('div', 'rcMealBody');
      if (!mList.length) {
        body.append(el('p', 'note', `暂无${MEAL_META[meal]}记录`));
      } else {
        mList.forEach((f) => {
          const row = el('div', 'rcSpineItem');
          const dc = el('div', 'rcSpineDotCol');
          dc.append(el('i', 'rcSpineDot diet'));

          const info = el('div', 'rcItemBody');
          const tr = el('div', 'rcItemTitleRow');
          tr.append(el('strong', '', `${f.name}${f.grams ? ` ${f.grams}g` : ''}`));

          // 严格区分：食物库 / 手动 / AI 估算 / 已核实，禁止用绿勾掩盖未核实 AI 结果
          const evStatus = f.foodEvidence?.status;
          if (evStatus === 'verified') {
            tr.append(el('span', 'tideBadge ok', '已核实'));
          } else if (f.source === 'ai-food-parse') {
            tr.append(el('span', 'tideBadge warn', 'AI 估算'));
          } else if (f.calUnit === 'kj') {
            tr.append(el('span', 'tideBadge', 'kJ 换算'));
          } else {
            tr.append(el('span', 'tideBadge', f.sourceLabel || '手动录入'));
          }

          const extParts = [];
          if (f.fiber) extParts.push(`纤维 ${f.fiber}g`);
          if (f.sodium) extParts.push(`钠 ${f.sodium}mg`);
          if (f.cooking) extParts.push(f.cooking);
          info.append(
            tr,
            el('span', 'rcItemMeta', `P ${Number(f.pro || 0).toFixed(1)}g · C ${Number(f.carb || 0).toFixed(1)}g · F ${Number(f.fat || 0).toFixed(1)}g${extParts.length ? ` · ${extParts.join(' · ')}` : ''}`),
          );

          const right = el('div', 'rcItemRight');
          right.append(el('span', 'rcItemVal', `${Math.round(f.cal)} kcal`));
          const editBtn = button('', 'rcIconBtn', () => openEditFoodSheet(app, f.id));
          editBtn.setAttribute('aria-label', `编辑${f.name}`);
          editBtn.append(icon('edit'));
          const delBtn = button('', 'rcIconBtn danger', () => softDeleteWithUndo(state.foods, f.id, f.name));
          delBtn.setAttribute('aria-label', `删除${f.name}`);
          delBtn.append(icon('trash'));
          right.append(editBtn, delBtn);

          row.append(dc, info, right);
          body.append(row);
        });
      }

      const addRow = el('div', 'rcMealAddRow');
      addRow.append(
        button(`+ 手动添加`, 'tideMiniBtn', () => openDietSheet(app, 'manual', meal)),
        button(`+ AI 识别添加`, 'tideMiniBtn accent', () => openDietSheet(app, 'ai', meal)),
      );
      body.append(addRow);
      det.append(summ, body);
      mealSec.append(det);
    });
    main.replaceChildren(mealSec);

    // Side col: 近 7 天营养柱图 + 口径说明 + AI 上下文入口
    const side = document.getElementById('rcSideCol');
    const barSec = el('section', 'rcSection');
    const bHead = el('div', 'sectionHead');
    bHead.append(el('h2', '', '近 7 天热量与营养'), el('span', 'secondary', '点击柱条切换查看日期'));

    const days7 = Array.from({ length: 7 }, (_, i) => {
      const k = addDays(date, i - 6);
      const dayItems = dayFoods(k);
      const s = foodSummary(k);
      return { date: k, cal: s.cal, pro: s.pro, hasLogs: dayItems.length > 0, isToday: k === TODAY };
    });

    const barChart = buildDietBarChart({
      days: days7,
      goalCal: goals.cal,
      selectedDate: date,
      onPickDate: (picked) => setSelectedDate(picked),
    });

    const loggedDays = days7.filter((d) => d.hasLogs);
    const avgKcal = loggedDays.length ? Math.round(loggedDays.reduce((a, b) => a + b.cal, 0) / loggedDays.length) : null;
    const avgPro = loggedDays.length ? Math.round(loggedDays.reduce((a, b) => a + b.pro, 0) / loggedDays.length) : null;

    const summaryLedger = makeLedger([
      { label: '7天有效记录', value: `${loggedDays.length} / 7 天`, sub: '缺失日不计入均值' },
      { label: '日均摄入', value: avgKcal != null ? `${avgKcal} kcal` : '--', sub: avgPro != null ? `蛋白 ${avgPro} g/天` : '暂无数据' },
    ], 2);

    const coachStrip = el('div', 'tideStrip');
    coachStrip.append(icon('spark'));
    const cb = el('div', 'tideStripBody');
    cb.append(
      el('strong', '', 'AI 饮食上下文分析'),
      el('small', '', `将 ${date} 餐次明细与近 7 天营养结构（仅含已记录日）带入 AI Coach。`),
    );
    const cAct = el('div', 'tideStripActions');
    cAct.append(button('分析今日饮食', 'tideMiniBtn accent', () => app.openAiContextSheet(
      '今日饮食与营养结构',
      `分析 ${date}（共 ${list.length} 条，${Math.round(sum.cal)} kcal，蛋白 ${sum.pro.toFixed(1)} g）及近 7 天趋势。`,
      {
        topic: `${date} 饮食与营养结构`,
        dateStart: date,
        dateEnd: date,
        contexts: { diet: true, training: false, weight: false, goal: true },
        prompt: `请分析我在 ${date} 的饮食记录（共 ${list.length} 条，${Math.round(sum.cal)} kcal，蛋白 ${sum.pro.toFixed(1)} g）以及近 7 天营养结构是否合理。`,
      },
    )));
    coachStrip.append(cb, cAct);

    barSec.append(bHead, barChart, summaryLedger, coachStrip);
    side.replaceChildren(barSec);
  }

  /* ---------- 饮食录入抽屉（AI 文本/图片 + 异常模拟 + 联网核实 + 手动录入） ---------- */

  function openDietSheet(app, initialMode = 'ai', defaultMeal = 'lunch') {
    const { state, active, notify: ntf, sheet: sh, nextId, renderAll, softDeleteBatchWithUndo } = app;
    const targetDate = state.selectedDate;
    let mode = initialMode;
    let meal = defaultMeal;
    let calUnit = 'kcal';
    let drafts = [];
    let addedIdx = new Set();
    let activeParseToken = 0;
    let parseTimer = null;
    let savedTextInput = '';
    let photoFileName = '';
    let simOpen = false;

    const root = el('div', 'tideForm');
    if (targetDate !== TODAY) {
      const dateNotice = el('div', 'tideStrip');
      dateNotice.append(icon('calendar'));
      const nb = el('div', 'tideStripBody');
      nb.append(
        el('strong', '', `记录到历史日期 ${targetDate}`),
        el('small', '', '原型扩展 · 待确认（当前生产环境饮食补录默认记在当天）。'),
      );
      dateNotice.append(nb);
      root.append(dateNotice);
    }

    const modeBar = el('div', 'rcModeTabs');
    const aiTab = button('AI 识别（演示）', '', () => { mode = 'ai'; paintBody(); });
    const manTab = button('手动录入', '', () => { mode = 'manual'; paintBody(); });
    modeBar.append(aiTab, manTab);

    const mealChips = el('div', 'tideChips scroll');
    Object.entries(MEAL_META).forEach(([k, label]) => {
      const c = button(label, 'tideChip', () => {
        meal = k;
        [...mealChips.children].forEach((b, i) => b.setAttribute('aria-pressed', String(Object.keys(MEAL_META)[i] === meal)));
      });
      c.setAttribute('aria-pressed', String(k === meal));
      mealChips.append(c);
    });

    const bodyHost = el('div', 'tideForm');
    root.append(modeBar, mealChips, bodyHost);

    function createDraftFromParsed(p, sourceTask) {
      const needsReq = needsAutoVerify(p.name, p.confidence || 0.85, state.aiConfig.verifyPolicyMode);
      return {
        ...p,
        sourceTask,
        verification: p.forceNeedsConfirm
          ? { required: true, state: 'needs-confirmation', evidence: null, requiredUserInput: ['请确认餐厅份量规格（大杯/标准杯或酱料是否去掉）'] }
          : { required: needsReq, state: needsReq ? 'pending' : 'not-required', evidence: null, requiredUserInput: [] },
      };
    }

    function parseMockItems(txt) {
      const items = [];
      if (/星巴克|拿铁|麦当劳|肯德基/.test(txt)) {
        items.push({
          name: txt.includes('拿铁') ? '星巴克大杯燕麦拿铁（去糖浆）' : '肯德基香辣鸡腿堡（去酱）',
          grams: 320, cal: 195, pro: 6.8, carb: 24.5, fat: 7.2,
          fiber: 1.6, sugar: 9.0, sodium: 135, saturatedFat: 1.4,
          ingredients: ['浓缩咖啡', '燕麦奶'], cooking: '饮品调制', confidence: 0.58,
        });
      }
      if (txt.includes('三文鱼')) {
        items.push({
          name: '香煎三文鱼', grams: 140, cal: 288, pro: 30.9, carb: 0, fat: 17.4,
          fiber: 0, sugar: 0, sodium: 83, saturatedFat: 3.9,
          ingredients: ['大西洋三文鱼', '海盐'], cooking: '平底锅少油煎', confidence: 0.88,
        });
      }
      if (txt.includes('鸡胸')) {
        items.push({
          name: '香煎鸡胸肉', grams: 150, cal: 248, pro: 46.5, carb: 0, fat: 5.4,
          fiber: 0, sugar: 0, sodium: 111, saturatedFat: 1.5,
          ingredients: ['鸡胸肉', '黑胡椒'], cooking: '少油香煎', confidence: 0.9,
        });
      }
      if (txt.includes('米') || txt.includes('饭')) {
        items.push({
          name: '糙米饭', grams: 160, cal: 179, pro: 4.2, carb: 37.6, fat: 1.4,
          fiber: 2.9, sugar: 0.6, sodium: 8, saturatedFat: 0.3,
          ingredients: ['糙米', '水'], cooking: '电饭煲蒸煮', confidence: 0.92,
        });
      }
      if (txt.includes('豆浆')) {
        items.push({
          name: '无糖豆浆', grams: 250, cal: 83, pro: 7.5, carb: 4.5, fat: 4.0,
          fiber: 1.3, sugar: 1.0, sodium: 45, saturatedFat: 0.5,
          ingredients: ['黄豆', '水'], cooking: '现磨煮沸', confidence: 0.9,
        });
      }
      if (txt.includes('蛋')) {
        items.push({
          name: '水煮蛋', grams: 100, cal: 143, pro: 12.6, carb: 1.1, fat: 9.5,
          fiber: 0, sugar: 0.4, sodium: 124, saturatedFat: 3.1,
          ingredients: ['鸡蛋'], cooking: '水煮', confidence: 0.95,
        });
      }
      if (!items.length) {
        items.push({
          name: txt.slice(0, 18) || '复合餐食估算', grams: 180, cal: 235, pro: 15.0, carb: 24.0, fat: 8.0,
          fiber: 2.0, sugar: 3.0, sodium: 260, saturatedFat: 2.1,
          ingredients: ['混合食材'], cooking: '常规烹调', confidence: 0.72,
        });
      }
      return items;
    }

    function paintAiPanel() {
      bodyHost.replaceChildren();

      // 无 AI 配置态（B14）
      if (!state.aiConfig.configured || state.aiConfig.simulateError === 'no-config') {
        const warn = el('div', 'tideStrip warn');
        warn.append(icon('alert'));
        const wb = el('div', 'tideStripBody');
        wb.append(
          el('strong', '', '尚未配置 AI 饮食识别模型'),
          el('small', '', '需要启用 AI 提供商与 API Key 才可使用文本/图片识别；你仍可直接使用手动录入。'),
        );
        const wActs = el('div', 'tideStripActions');
        wActs.append(
          button('前往 AI 配置（Profile）', 'tideMiniBtn', () => window.TideShell.openModulePreview('profile')),
          button('改用手动录入', 'tideMiniBtn accent', () => { mode = 'manual'; paintBody(); }),
        );
        warn.append(wb, wActs);
        bodyHost.append(warn, button('调整演示设置 →', 'link', () => app.openDemoSettingsSheet?.()));
        return;
      }

      const taField = el('label', 'tideField');
      taField.append(`饮食描述（模型：${state.aiConfig.taskModels['food.text']}）`);
      const ta = el('textarea', 'tideTextarea');
      ta.placeholder = '例如：香煎三文鱼 140g、糙米饭 160g、星巴克大杯燕麦拿铁';
      ta.value = savedTextInput;
      ta.oninput = () => { savedTextInput = ta.value; };
      taField.append(ta);

      // 图片选择与识别（真实 file input + 演示照片按钮）
      const photoRow = el('div', 'rcPhotoRow');
      const fileInput = el('input', 'rcHiddenInput');
      fileInput.type = 'file';
      fileInput.accept = 'image/*';
      fileInput.id = 'rcFoodPhotoInput';
      const fileLabel = el('label', 'tideMiniBtn rcFileLabel');
      fileLabel.htmlFor = 'rcFoodPhotoInput';
      fileLabel.append(icon('camera'), el('span', '', photoFileName ? `已选：${photoFileName}` : '选择/拍摄餐食照片'));
      const demoPhotoBtn = button('使用示例照片识别', 'tideMiniBtn', () => {
        photoFileName = 'demo-salmon-bowl.jpg';
        startAiParse('food.vision', '香煎三文鱼 140g、水煮蛋 100g、糙米饭 160g', false);
      });
      fileInput.onchange = () => {
        const f = fileInput.files?.[0];
        if (!f) return;
        photoFileName = f.name;
        startAiParse('food.vision', savedTextInput || '香煎三文鱼 140g、糙米饭 160g、水煮蛋 100g', false);
      };
      photoRow.append(fileInput, fileLabel, demoPhotoBtn);

      const statusBox = el('div', 'rcAiStatusBox');
      statusBox.id = 'rcAiStatusBox';
      statusBox.hidden = true;
      const resultsBox = el('div', 'tideForm');

      function setStatus(kind, msg, extraBtns = []) {
        statusBox.hidden = false;
        statusBox.className = `rcAiStatusBox tideStrip${kind === 'err' || kind === 'warn' ? ' warn' : ''}`;
        statusBox.replaceChildren(icon(kind === 'err' ? 'alert' : 'spark'));
        const sb = el('div', 'tideStripBody');
        sb.append(el('strong', '', msg));
        statusBox.append(sb);
        if (extraBtns.length) {
          const sa = el('div', 'tideStripActions');
          extraBtns.forEach((b) => sa.append(b));
          statusBox.append(sa);
        }
      }

      function verifyDraft(idx) {
        const d = drafts[idx];
        if (!d) return;
        if (state.aiConfig.simulateError === 'verify-fail') {
          d.verification = { required: true, state: 'unavailable', evidence: null, requiredUserInput: ['联网检索超时或无匹配来源'] };
          renderDrafts();
          ntf(`「${d.name}」联网核实不可用`);
          return;
        }
        d.verification = {
          required: true,
          state: 'verified',
          evidence: {
            status: 'verified',
            confidenceTier: 'official-exact',
            query: `${d.name} ${d.grams}g 营养成分`,
            sources: ['中国食物成分表（演示）', '品牌公开营养表（演示）'],
            assumptions: [`按 ${d.grams}g 净重换算`],
          },
          requiredUserInput: [],
        };
        renderDrafts();
        ntf(`已联网核实「${d.name}」`);
      }

      function renderDrafts() {
        resultsBox.replaceChildren();
        if (!drafts.length) return;
        const policy = { fallback: state.aiConfig.verifyFallback };
        const totCal = Math.round(drafts.reduce((s, d) => s + Number(d.cal || 0), 0));
        const remainingCount = drafts.filter((_, idx) => !addedIdx.has(idx)).length;

        const batchBtn = button('', 'primary', () => {
          const addedLogs = [];
          const skippedReasons = [];
          drafts.forEach((d, idx) => {
            if (addedIdx.has(idx)) return;
            const dec = foodVerificationSaveDecision(d.verification, policy);
            if (!dec.allowed) {
              skippedReasons.push(`${d.name}（${dec.reason}）`);
              return;
            }
            const log = buildFoodLogFromDraft(d, targetDate, meal, nextId);
            state.foods.push(log);
            addedLogs.push(log);
            addedIdx.add(idx);
          });
          if (addedLogs.length) {
            renderAll();
            softDeleteBatchWithUndo(
              state.foods,
              addedLogs.map((l) => l.id),
              `已批量添加 ${addedLogs.length} 项饮食`,
            );
          }
          if (skippedReasons.length) {
            setStatus('warn', `已添加 ${addedLogs.length} 项，跳过 ${skippedReasons.length} 项：${skippedReasons.join('；')}`);
          } else if (addedLogs.length) {
            setStatus('ok', `已全部添加 ${addedLogs.length} 项到${MEAL_META[meal]}`);
          }
          renderDrafts();
        });
        batchBtn.style.width = '100%';
        batchBtn.disabled = remainingCount === 0;
        batchBtn.append(icon('check'), el('span', '', remainingCount ? `全部添加 (${remainingCount}/${drafts.length} · ${totCal} kcal)` : '全部候选已保存'));
        resultsBox.append(batchBtn);

        drafts.forEach((d, idx) => {
          const added = addedIdx.has(idx);
          const vState = d.verification?.state || 'not-required';
          const badgeMeta = VERIFY_LABELS[vState] || VERIFY_LABELS['not-required'];
          const dec = foodVerificationSaveDecision(d.verification, policy);

          const card = el('div', `rcDraftCard${added ? ' is-added' : ''}`);
          const top = el('div', 'rcVerBar');
          const titleBox = el('div', 'rcItemTitleRow');
          titleBox.append(
            el('strong', '', `${d.name} (${d.grams}g)`),
            el('span', `tideBadge ${badgeMeta.cls}`, badgeMeta.text),
            el('span', 'tideBadge', d.sourceTask === 'food.vision' ? '图片估算' : '文本估算'),
          );
          const rmBtn = button('', 'rcIconBtn', () => {
            drafts.splice(idx, 1);
            addedIdx = new Set([...addedIdx].filter((i) => i !== idx).map((i) => (i > idx ? i - 1 : i)));
            renderDrafts();
          });
          rmBtn.setAttribute('aria-label', `移除候选 ${d.name}`);
          rmBtn.append(icon('close'));
          top.append(titleBox, rmBtn);

          const gGrid = el('div', 'tideGrid2');
          const mkNum = (lbl, field, step = '1') => {
            const f = el('label', 'tideField');
            f.append(lbl);
            const inp = el('input', 'tideInput');
            inp.type = field === 'name' ? 'text' : 'number';
            if (field !== 'name') { inp.step = step; inp.inputMode = 'decimal'; }
            inp.value = String(d[field] ?? '');
            inp.disabled = added;
            inp.oninput = () => {
              d[field] = field === 'name' ? inp.value : Number(inp.value || 0);
              if (d.verification && (d.verification.required || d.verification.state !== 'not-required' || d.verification.evidence)) {
                d.verification = { required: true, state: 'invalidated', evidence: null, requiredUserInput: ['参数已修改，请重新联网核实后保存'] };
                renderDrafts();
              }
            };
            f.append(inp);
            return f;
          };
          gGrid.append(mkNum('食物名称', 'name'), mkNum('估计重量 g', 'grams'), mkNum('热量 kcal', 'cal'), mkNum('蛋白 g', 'pro', '0.1'), mkNum('碳水 g', 'carb', '0.1'), mkNum('脂肪 g', 'fat', '0.1'));

          // 扩展营养信息（按需展开）
          const extDet = el('details', 'rcFold');
          const extSum = el('summary');
          extSum.append(el('span', '', '扩展成分与来源说明'), el('small', '', `${d.cooking || '未填烹饪'} · 置信 ${Math.round((d.confidence || 0.8) * 100)}%`));
          const extBody = el('div', 'rcFoldBody');
          extBody.append(
            el('div', 'rcItemMeta', `纤维 ${d.fiber || 0}g · 糖 ${d.sugar || 0}g · 钠 ${d.sodium || 0}mg · 饱和脂肪 ${d.saturatedFat || 0}g`),
            el('div', 'rcItemMeta', `主要配料：${(d.ingredients || []).join('、') || '未拆解'} · 烹饪方式：${d.cooking || '常规'}`),
          );
          if (d.verification?.evidence) {
            extBody.append(el('div', 'rcItemMeta', `证据级别：${d.verification.evidence.confidenceTier} · 来源：${d.verification.evidence.sources.join(' / ')}`));
          }
          if (d.verification?.requiredUserInput?.length) {
            extBody.append(el('div', 'rcItemMeta rcWarnText', `待确认：${d.verification.requiredUserInput.join('；')}`));
          }
          extDet.append(extSum, extBody);

          const foot = el('div', 'tideActions');
          if (!added) {
            const vBtn = button(vState === 'invalidated' ? '已编辑，重新核实' : vState === 'verified' ? '已核实 · 重核' : '联网核实', 'tideMiniBtn', () => verifyDraft(idx));
            const saveOne = button('保存此项', 'tideMiniBtn accent', () => {
              const check = foodVerificationSaveDecision(d.verification, policy);
              if (!check.allowed) {
                ntf(`无法保存「${d.name}」：${check.reason}`);
                setStatus('warn', `「${d.name}」保存受阻：${check.reason}`);
                return;
              }
              const log = buildFoodLogFromDraft(d, targetDate, meal, nextId);
              state.foods.push(log);
              addedIdx.add(idx);
              renderDrafts();
              renderAll();
              softDeleteBatchWithUndo(state.foods, [log.id], `已保存「${log.name}」`);
            });
            if (!dec.allowed) {
              saveOne.title = dec.reason;
            }
            foot.append(vBtn, saveOne);
          } else {
            foot.append(el('span', 'tideBadge ok', '已确认并记录'));
          }

          card.append(top, gGrid, extDet, foot);
          resultsBox.append(card);
        });
      }

      function startAiParse(sourceTask, inputStr, isFallbackRetry) {
        clearTimeout(parseTimer);
        activeParseToken += 1;
        const myToken = activeParseToken;

        if (sourceTask === 'food.vision' && (!state.aiConfig.visionSupported || state.aiConfig.simulateError === 'vision-unsupported')) {
          setStatus('err', `当前模型不支持图片识别（${state.aiConfig.taskModels['food.vision']}）`, [
            button('改用文本描述', 'tideMiniBtn', () => ta.focus()),
            button('手动录入', 'tideMiniBtn accent', () => { mode = 'manual'; paintBody(); }),
          ]);
          return;
        }

        const simErr = isFallbackRetry ? 'none' : state.aiConfig.simulateError;
        const txt = (inputStr || '').trim() || '香煎鸡胸肉 150g、糙米饭 160g、无糖豆浆 250g';
        savedTextInput = txt;
        ta.value = txt;

        const cancelBtn = button('取消识别', 'tideMiniBtn danger', () => {
          activeParseToken += 1;
          clearTimeout(parseTimer);
          setStatus('warn', '已取消识别，未写入任何食物记录。');
        });
        setStatus('ok', sourceTask === 'food.vision' ? '正在读取照片、压缩并请求识别…' : '正在解析食物与估算营养成分…', [cancelBtn]);

        parseTimer = setTimeout(() => {
          if (myToken !== activeParseToken) return; // 已取消，绝不产生迟到写入
          if (simErr === 'network-fail' || simErr === 'timeout') {
            const msg = simErr === 'timeout' ? '识别超时，已保留你的原始输入。' : '网络连接失败，已保留你的原始输入。';
            setStatus('err', msg, [
              button('重试', 'tideMiniBtn', () => startAiParse(sourceTask, txt, false)),
              button('使用备用模型重试', 'tideMiniBtn accent', () => startAiParse(sourceTask, txt, true)),
              button('转为手动录入', 'tideMiniBtn', () => { mode = 'manual'; paintBody(); }),
            ]);
            return;
          }
          if (simErr === 'empty') {
            drafts = [];
            renderDrafts();
            setStatus('warn', '未从输入中识别出可记录的食物，请补充食材或改用手动录入。', [
              button('手动录入', 'tideMiniBtn accent', () => { mode = 'manual'; paintBody(); }),
            ]);
            return;
          }
          const parsed = parseMockItems(txt);
          if (simErr === 'partial-unverified') {
            parsed.push({
              name: '门店特色沙拉套餐（待核实规格）',
              grams: 340, cal: 410, pro: 22, carb: 28, fat: 21,
              fiber: 4.5, sugar: 6.0, sodium: 580, saturatedFat: 4.2,
              ingredients: ['鸡肉', '生菜', '油醋汁'], cooking: '冷拌', confidence: 0.52, forceNeedsConfirm: true,
            });
          }
          drafts = parsed.map((p) => createDraftFromParsed(p, sourceTask));
          addedIdx = new Set();
          setStatus('ok', `已识别 ${drafts.length} 项候选（AI 估算非精确测量，请核对份量与核实状态）`);
          renderDrafts();
        }, 260);
      }

      const acts = el('div', 'tideActions');
      const parseTextBtn = button('', 'primary', () => startAiParse('food.text', ta.value, false));
      parseTextBtn.append(icon('spark'), el('span', '', '文本识别'));
      acts.append(parseTextBtn);

      bodyHost.append(
        sh.note('原型本地模拟：食物识别与联网核实仅作界面演示，修改名称或克重后需重新核实，待核实项不会直接写入正式记录。'),
        taField,
        photoRow,
        acts,
        statusBox,
        resultsBox,
      );
      if (drafts.length) renderDrafts();
    }

    function paintManualPanel() {
      bodyHost.replaceChildren();
      const nameField = el('label', 'tideField');
      nameField.append('食物名称（搜索本地食物库 / 历史 / 常用）');
      const nameInp = el('input', 'tideInput');
      nameInp.placeholder = '例如：鸡胸肉 / 三文鱼 / 吐司';
      nameField.append(nameInp);

      const gramsField = el('label', 'tideField');
      gramsField.append('本次食用重量 (g)');
      const gInp = el('input', 'tideInput');
      gInp.type = 'number';
      gInp.inputMode = 'decimal';
      gInp.value = '150';
      gramsField.append(gInp);

      const topRow = el('div', 'tideGrid2');
      topRow.append(nameField, gramsField);

      let candTab = 'all';
      const candTabs = el('div', 'tideChips scroll');
      const candList = el('div', 'tideChips scroll');

      const unitSel = el('select', 'tideSelect');
      [['kcal', '每 100g · 千卡 (kcal)'], ['kj', '每 100g · 千焦 (kJ)']].forEach(([u, lbl]) => {
        const opt = el('option', '', lbl);
        opt.value = u;
        opt.selected = calUnit === u;
        unitSel.append(opt);
      });
      const cInp = el('input', 'tideInput'); cInp.type = 'number'; cInp.step = '0.1'; cInp.inputMode = 'decimal'; cInp.value = '165';
      const pInp = el('input', 'tideInput'); pInp.type = 'number'; pInp.step = '0.1'; pInp.inputMode = 'decimal'; pInp.value = '31.0';
      const cbInp = el('input', 'tideInput'); cbInp.type = 'number'; cbInp.step = '0.1'; cbInp.inputMode = 'decimal'; cbInp.value = '0';
      const fInp = el('input', 'tideInput'); fInp.type = 'number'; fInp.step = '0.1'; fInp.inputMode = 'decimal'; fInp.value = '3.6';

      const fiberInp = el('input', 'tideInput'); fiberInp.type = 'number'; fiberInp.step = '0.1'; fiberInp.value = '0';
      const sugarInp = el('input', 'tideInput'); sugarInp.type = 'number'; sugarInp.step = '0.1'; sugarInp.value = '0';
      const sodiumInp = el('input', 'tideInput'); sodiumInp.type = 'number'; sodiumInp.step = '1'; sodiumInp.value = '0';
      const satInp = el('input', 'tideInput'); satInp.type = 'number'; satInp.step = '0.1'; satInp.value = '0';

      // 明确区分：每 100g 基准值 vs 本次份量实际摄入预览
      const previewBox = el('div', 'rcPreviewCard');
      function updatePreview() {
        const grams = Math.max(0, Number(gInp.value || 0));
        const rawPer100 = Number(cInp.value || 0);
        const kcal100 = calUnit === 'kj' ? rawPer100 * KCAL_PER_KJ : rawPer100;
        const kj100 = kcal100 / KCAL_PER_KJ;
        const actualKcal = Math.round((kcal100 * grams) / 100);
        const actualPro = ((Number(pInp.value || 0) * grams) / 100).toFixed(1);
        const actualCarb = ((Number(cbInp.value || 0) * grams) / 100).toFixed(1);
        const actualFat = ((Number(fInp.value || 0) * grams) / 100).toFixed(1);
        previewBox.replaceChildren(
          el('div', 'rcPreviewTitle', `本次实际摄入（${grams}g）：${actualKcal} kcal`),
          el('div', 'rcItemMeta', `蛋白 ${actualPro}g · 碳水 ${actualCarb}g · 脂肪 ${actualFat}g`),
          el('div', 'rcItemMeta', `基准换算（每 100g）：${kcal100.toFixed(1)} kcal = ${kj100.toFixed(1)} kJ`),
        );
      }

      function applyCandidate(item) {
        nameInp.value = item.name;
        if (item.lastGrams) gInp.value = String(item.lastGrams);
        cInp.value = calUnit === 'kj' ? (item.calPer100g / KCAL_PER_KJ).toFixed(1) : String(item.calPer100g);
        pInp.value = String(item.proPer100g);
        cbInp.value = String(item.carbPer100g);
        fInp.value = String(item.fatPer100g);
        fiberInp.value = String(item.fiberPer100g || 0);
        sugarInp.value = String(item.sugarPer100g || 0);
        sodiumInp.value = String(item.sodiumPer100g || 0);
        satInp.value = String(item.satFatPer100g || 0);
        updatePreview();
      }

      function paintCandidates() {
        const q = nameInp.value.trim().toLowerCase();
        const hist = buildHistoryCandidates(app, nameInp.value);
        let list = [];
        if (candTab === 'history') {
          list = hist.map((h) => ({ ...h, tag: h.mergedAliases.size > 1 ? `合并${h.mergedAliases.size}项` : '历史' }));
        } else if (candTab === 'frequent') {
          list = FOOD_LIBRARY.filter((x) => x.frequent && (!q || x.name.toLowerCase().includes(q))).map((x) => ({ ...x, tag: '常用' }));
        } else {
          const histSet = new Set(hist.map((h) => h.name));
          const lib = FOOD_LIBRARY.filter((x) => !histSet.has(x.name) && (!q || x.name.toLowerCase().includes(q))).map((x) => ({ ...x, tag: '食物库' }));
          list = [...hist.map((h) => ({ ...h, tag: h.mergedAliases.size > 1 ? `合并${h.mergedAliases.size}` : '历史' })), ...lib];
        }
        candList.replaceChildren(...list.slice(0, 8).map((item) => {
          const chip = button(`${item.name} · ${item.tag}`, 'tideChip', () => applyCandidate(item));
          return chip;
        }));
      }

      [['all', '全部候选'], ['history', '历史食物'], ['frequent', '常用食物']].forEach(([k, lbl]) => {
        const b = button(lbl, 'tideChip', () => {
          candTab = k;
          [...candTabs.children].forEach((c, idx) => c.setAttribute('aria-pressed', String(['all', 'history', 'frequent'][idx] === candTab)));
          paintCandidates();
        });
        b.setAttribute('aria-pressed', String(k === candTab));
        candTabs.append(b);
      });

      nameInp.oninput = paintCandidates;
      [gInp, cInp, pInp, cbInp, fInp].forEach((inp) => { inp.oninput = updatePreview; });
      unitSel.onchange = () => {
        const nextUnit = unitSel.value;
        if (nextUnit === calUnit) return;
        const cur = Number(cInp.value || 0);
        if (cur > 0) {
          cInp.value = nextUnit === 'kj'
            ? (cur / KCAL_PER_KJ).toFixed(1)
            : (cur * KCAL_PER_KJ).toFixed(1);
        }
        calUnit = nextUnit;
        updatePreview();
      };

      const per100Grid = el('div', 'tideGrid2');
      const mk = (lbl, node) => { const lb = el('label', 'tideField'); lb.append(lbl, node); return lb; };
      per100Grid.append(
        mk('热量单位（每 100g）', unitSel),
        mk('每 100g 热量值', cInp),
        mk('蛋白 / 100g (g)', pInp),
        mk('碳水 / 100g (g)', cbInp),
        mk('脂肪 / 100g (g)', fInp),
      );

      const advFold = el('details', 'rcFold');
      const advSum = el('summary');
      advSum.append(el('span', '', '高级营养参数（选填，每 100g）'), el('small', '', '纤维 / 糖 / 钠 / 饱和脂肪'));
      const advGrid = el('div', 'tideGrid2');
      advGrid.append(mk('膳食纤维 (g)', fiberInp), mk('糖 (g)', sugarInp), mk('钠 (mg)', sodiumInp), mk('饱和脂肪 (g)', satInp));
      const advBody = el('div', 'rcFoldBody');
      advBody.append(advGrid);
      advFold.append(advSum, advBody);

      const dedupeLink = button('整理与合并历史同类食物名称 →', 'link', () => openFoodDedupeSheet(app));

      const saveBtn = sh.action('保存饮食记录', () => {
        const name = nameInp.value.trim();
        const grams = Number(gInp.value || 0);
        const rawCal = Number(cInp.value || 0);
        if (!name || grams <= 0 || rawCal <= 0) {
          ntf('请填写食物名称、有效克数与每 100g 热量');
          return;
        }
        const calPer100g = Number((calUnit === 'kj' ? rawCal * KCAL_PER_KJ : rawCal).toFixed(1));
        const log = {
          id: nextId('fd'),
          date: targetDate,
          meal,
          name,
          grams,
          cal: Math.round((calPer100g * grams) / 100),
          calUnit,
          calInputPer100g: Number(rawCal.toFixed(1)),
          calPer100g,
          pro: Number(((Number(pInp.value || 0) * grams) / 100).toFixed(1)),
          carb: Number(((Number(cbInp.value || 0) * grams) / 100).toFixed(1)),
          fat: Number(((Number(fInp.value || 0) * grams) / 100).toFixed(1)),
          proPer100g: Number(pInp.value || 0),
          carbPer100g: Number(cbInp.value || 0),
          fatPer100g: Number(fInp.value || 0),
          fiber: Number(((Number(fiberInp.value || 0) * grams) / 100).toFixed(1)),
          sugar: Number(((Number(sugarInp.value || 0) * grams) / 100).toFixed(1)),
          sodium: Math.round((Number(sodiumInp.value || 0) * grams) / 100),
          saturatedFat: Number(((Number(satInp.value || 0) * grams) / 100).toFixed(1)),
          source: 'manual',
          sourceLabel: calUnit === 'kj' ? '千焦自动换算' : '手动录入',
          time: '17:25',
          deleted: false,
        };
        state.foods.push(log);
        sh.dismiss(`已保存「${log.name}」· ${log.cal} kcal`);
        renderAll();
      });

      paintCandidates();
      updatePreview();
      bodyHost.append(topRow, candTabs, candList, previewBox, per100Grid, advFold, dedupeLink, saveBtn);
    }

    function paintBody() {
      aiTab.setAttribute('aria-pressed', String(mode === 'ai'));
      manTab.setAttribute('aria-pressed', String(mode === 'manual'));
      if (mode === 'ai') paintAiPanel();
      else paintManualPanel();
    }

    paintBody();
    sh.present('记录饮食与 AI 识别', root);
  }

  function buildFoodLogFromDraft(d, date, meal, nextId) {
    const grams = Math.max(1, Number(d.grams || 100));
    const cal = Math.round(Number(d.cal || 0));
    const verified = d.verification?.state === 'verified';
    return {
      id: nextId('fd'),
      date,
      meal,
      name: d.name,
      grams,
      cal,
      calUnit: 'kcal',
      calInputPer100g: Math.round((cal * 100) / grams),
      calPer100g: Math.round((cal * 100) / grams),
      pro: Number(d.pro || 0),
      carb: Number(d.carb || 0),
      fat: Number(d.fat || 0),
      proPer100g: Number(((Number(d.pro || 0) * 100) / grams).toFixed(1)),
      carbPer100g: Number(((Number(d.carb || 0) * 100) / grams).toFixed(1)),
      fatPer100g: Number(((Number(d.fat || 0) * 100) / grams).toFixed(1)),
      fiber: Number(d.fiber || 0),
      sugar: Number(d.sugar || 0),
      sodium: Number(d.sodium || 0),
      saturatedFat: Number(d.saturatedFat || 0),
      ingredients: d.ingredients || [],
      cooking: d.cooking || '',
      source: 'ai-food-parse',
      sourceLabel: verified ? 'AI 识别 · 已核实' : 'AI 估算',
      foodEvidence: d.verification?.evidence || { status: d.verification?.state || 'estimated', confidenceTier: 'database-estimate' },
      time: '17:20',
      deleted: false,
    };
  }

  function openEditFoodSheet(app, id) {
    const { state, notify: ntf, sheet: sh, renderAll } = app;
    const f = state.foods.find((x) => x.id === id);
    if (!f) return;
    let calUnit = f.calUnit || 'kcal';
    const root = el('div', 'tideForm');

    const mealSel = el('select', 'tideSelect');
    Object.entries(MEAL_META).forEach(([k, label]) => {
      const opt = el('option', '', label);
      opt.value = k;
      opt.selected = f.meal === k;
      mealSel.append(opt);
    });
    const nameInp = el('input', 'tideInput'); nameInp.value = f.name;
    const gInp = el('input', 'tideInput'); gInp.type = 'number'; gInp.inputMode = 'decimal'; gInp.value = String(f.grams);
    const unitSel = el('select', 'tideSelect');
    [['kcal', '每 100g · kcal'], ['kj', '每 100g · kJ']].forEach(([u, l]) => {
      const opt = el('option', '', l);
      opt.value = u;
      opt.selected = calUnit === u;
      unitSel.append(opt);
    });
    const cInp = el('input', 'tideInput'); cInp.type = 'number'; cInp.step = '0.1'; cInp.value = String(f.calInputPer100g || f.calPer100g);
    const pInp = el('input', 'tideInput'); pInp.type = 'number'; pInp.step = '0.1'; pInp.value = String(f.proPer100g);
    const cbInp = el('input', 'tideInput'); cbInp.type = 'number'; cbInp.step = '0.1'; cbInp.value = String(f.carbPer100g);
    const fInp = el('input', 'tideInput'); fInp.type = 'number'; fInp.step = '0.1'; fInp.value = String(f.fatPer100g);

    const previewEl = el('div', 'rcPreviewCard');
    function updatePreview() {
      const grams = Math.max(0, Number(gInp.value || 0));
      const raw = Number(cInp.value || 0);
      const kcal100 = calUnit === 'kj' ? raw * KCAL_PER_KJ : raw;
      previewEl.replaceChildren(
        el('div', 'rcPreviewTitle', `更新后实际摄入：${Math.round((kcal100 * grams) / 100)} kcal`),
        el('div', 'rcItemMeta', `保留原记录 ID（${f.id}），不会产生重复条目`),
      );
    }

    unitSel.onchange = () => {
      const next = unitSel.value;
      if (next === calUnit) return;
      const cur = Number(cInp.value || 0);
      if (cur > 0) cInp.value = next === 'kj' ? (cur / KCAL_PER_KJ).toFixed(1) : (cur * KCAL_PER_KJ).toFixed(1);
      calUnit = next;
      updatePreview();
    };
    [gInp, cInp, pInp, cbInp, fInp].forEach((inp) => { inp.oninput = updatePreview; });

    const g2 = el('div', 'tideGrid2');
    const mk = (lbl, node) => { const lb = el('label', 'tideField'); lb.append(lbl, node); return lb; };
    g2.append(
      mk('所属餐次', mealSel),
      mk('食物名称', nameInp),
      mk('重量 (g)', gInp),
      mk('热量单位', unitSel),
      mk('每 100g 热量', cInp),
      mk('蛋白 / 100g', pInp),
      mk('碳水 / 100g', cbInp),
      mk('脂肪 / 100g', fInp),
    );

    updatePreview();
    root.append(g2, previewEl, sh.action('保存修改', () => {
      const grams = Number(gInp.value || 0);
      const rawCal = Number(cInp.value || 0);
      if (!nameInp.value.trim() || grams <= 0 || rawCal <= 0) {
        ntf('请输入有效食物参数');
        return;
      }
      const kcal100 = calUnit === 'kj' ? rawCal * KCAL_PER_KJ : rawCal;
      f.meal = mealSel.value;
      f.name = nameInp.value.trim();
      f.grams = grams;
      f.calUnit = calUnit;
      f.calInputPer100g = Number(rawCal.toFixed(1));
      f.calPer100g = Number(kcal100.toFixed(1));
      f.proPer100g = Number(pInp.value || 0);
      f.carbPer100g = Number(cbInp.value || 0);
      f.fatPer100g = Number(fInp.value || 0);
      f.cal = Math.round((kcal100 * grams) / 100);
      f.pro = Number(((f.proPer100g * grams) / 100).toFixed(1));
      f.carb = Number(((f.carbPer100g * grams) / 100).toFixed(1));
      f.fat = Number(((f.fatPer100g * grams) / 100).toFixed(1));
      sh.dismiss(`已更新「${f.name}」· ${f.cal} kcal`);
      renderAll();
    }));
    sh.present(`编辑饮食记录 · ${f.name}`, root);
  }

  function openFoodDedupeSheet(app) {
    const { state, sheet: sh, renderAll } = app;
    const candidateGroups = [
      { canonical: '香煎鸡胸肉', aliases: ['香煎鸡胸肉', '煎鸡胸', '鸡胸肉煎'], checked: true },
      { canonical: '希腊酸奶（无糖）', aliases: ['希腊酸奶（无糖）', '无糖希腊酸奶'], checked: true },
    ];

    const root = el('div', 'tideForm');
    root.append(sh.note('识别历史饮食中的同类别名并建立检索归并组。归并后不会删除或改写你原有的每日饮食记录。'));

    candidateGroups.forEach((grp) => {
      const matchedLogs = state.foods.filter((f) => !f.deleted && grp.aliases.includes(f.name));
      const box = el('label', 'rcDraftCard rcCheckCard');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = grp.checked;
      cb.onchange = () => { grp.checked = cb.checked; };
      const copy = el('div', 'rcItemBody');
      copy.append(
        el('strong', '', `规范名：${grp.canonical}`),
        el('span', 'rcItemMeta', `匹配到 ${matchedLogs.length} 条历史记录（含：${grp.aliases.join(' / ')}）`),
      );
      box.append(cb, copy);
      root.append(box);
    });

    root.append(sh.action('应用候选归并（保留原始记录）', () => {
      const chosen = candidateGroups.filter((g) => g.checked).map((g) => ({
        canonical: g.canonical,
        aliases: [...g.aliases],
        updatedAt: Date.now(),
      }));
      state.foodAliasGroups = chosen;
      sh.dismiss(`已生成 ${chosen.length} 组历史别名归并，原始饮食明细保持完整`);
      renderAll();
    }));
    sh.present('AI 合并历史同类食物', root);
  }

  function openDietManageSheet(app) {
    const { state, sheet: sh } = app;
    const root = el('div', 'tideForm');
    root.append(sh.note('设置每日营养参考目标、联网核实要求或整理历史同类食物名称。修改目标不会重置已有餐次记录。'));

    root.append(el('div', 'rcSubLabel', '每日营养参考目标'));
    [
      ['loss', '减脂营养参考（1800 kcal / 天）', '突出热量预算剩余与蛋白质达标'],
      ['gain', '增肌营养参考（2350 kcal / 天）', '按体重比例推荐更高蛋白质与碳水'],
      ['none', '暂不设营养目标', '仅客观记录实际摄入，不显示完成百分比'],
    ].forEach(([v, title, sub]) => {
      root.append(sh.option('meal', title, sub, () => {
        if (v === 'none') {
          state.dietGoalType = null;
          state.dietGoalDailyCal = null;
          state.goals = state.goals.filter((g) => g !== 'fatloss' && g !== 'gain');
        } else {
          state.dietGoalType = v;
          state.dietGoalDailyCal = v === 'gain' ? 2350 : 1800;
        }
        sh.dismiss(v === 'none' ? '已取消营养目标' : `已切换为${v === 'gain' ? '增肌' : '减脂'}营养参考`);
        app.renderAll();
      }, (state.dietGoalType || 'none') === v));
    });

    root.append(el('div', 'rcSubLabel', 'AI 食物联网核实规则'));
    const polSel = el('select', 'tideInput');
    [
      ['auto', '智能核实：外食/品牌/低置信度需核实'],
      ['required', '严格核实：所有 AI 食物必须联网核实后保存'],
    ].forEach(([val, lbl]) => {
      const o = el('option', '', lbl);
      o.value = val;
      o.selected = state.aiConfig.verifyPolicyMode === val;
      polSel.append(o);
    });
    polSel.onchange = () => {
      state.aiConfig.verifyPolicyMode = polSel.value;
      notify('已更新食物核实规则');
    };
    root.append(polSel);

    root.append(
      sh.option('library', '整理与合并历史同类食物名称', '将如「煎鸡胸 / 香煎鸡胸肉」合并进搜索候选', () => openFoodDedupeSheet(app)),
      sh.option('info', '打开演示与异常状态模拟', '切换无 AI 配置、网络失败、图片不支持等测试场景', () => app.openDemoSettingsSheet?.()),
    );
    sh.present('饮食记录管理', root);
  }

  window.RecordsDiet = {
    render,
    openDietSheet,
    openEditFoodSheet,
    openFoodDedupeSheet,
    openDietManageSheet,
    foodVerificationSaveDecision,
  };
})();
