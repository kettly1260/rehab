/* Tide Records 核心编排器：
   - 管理全局记录日期（selectedDate）、趋势区间、报告周期三套严格隔离的时间状态
   - 依据用户实际目标动态调整总览信息优先级（不以热量预算推断减脂）
   - 协调 Diet / Weight / Training / Calendar / Reports 渲染（仅挂载当前活跃子视图）
   - 支持 URL 参数深链接、浏览器历史栈恢复（lens / date / calMonth / scrollY）及 5 秒撤销 */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;
  const F = window.RecordsFixtures;
  const { TODAY, MEAL_META, RPE_LEVELS, PROFILE_PRESETS, parseDay, addDays, createInitialState } = F;
  const { buildTimeLinePlot, shortDay } = window.RecordsCharts;

  let S = createInitialState('multi', false);

  function nextId(prefix) {
    S.uidSeq += 1;
    return `${prefix}-${S.uidSeq}`;
  }

  function active(list) {
    return (list || []).filter((x) => x && !x.deleted);
  }

  function sortedWeights() {
    return active(S.weights).slice().sort((a, b) => a.date.localeCompare(b.date));
  }

  function latestWeight() {
    return sortedWeights().at(-1) || null;
  }

  function bmiMeta(kg, cm = S.heightCm) {
    if (!kg || !cm) return null;
    const val = kg / ((cm / 100) ** 2);
    if (val < 18.5) return { val, label: '偏瘦', cls: 'warn' };
    if (val < 24.0) return { val, label: '正常', cls: 'ok' };
    if (val < 28.0) return { val, label: '偏胖', cls: 'warn' };
    return { val, label: '肥胖', cls: 'stop' };
  }

  function dietGoals() {
    const cal = S.dietGoalDailyCal;
    if (!cal || cal <= 0) return { cal: null, pro: null, carb: null, fat: null };
    const latest = latestWeight()?.weight || 65;
    if (S.dietGoalType === 'gain') {
      const pro = Math.round(latest * 1.8);
      const fat = Math.round((cal * 0.25) / 9);
      const carb = Math.max(0, Math.round((cal - pro * 4 - fat * 9) / 4));
      return { cal, pro, carb, fat };
    }
    return {
      cal,
      pro: Math.round((cal * 0.27) / 4),
      carb: Math.round((cal * 0.43) / 4),
      fat: Math.round((cal * 0.30) / 9),
    };
  }

  function dayFoods(date) {
    return active(S.foods).filter((f) => f.date === date);
  }

  function foodSummary(date) {
    return dayFoods(date).reduce(
      (acc, f) => {
        acc.cal += Number(f.cal || 0);
        acc.pro += Number(f.pro || 0);
        acc.carb += Number(f.carb || 0);
        acc.fat += Number(f.fat || 0);
        return acc;
      },
      { cal: 0, pro: 0, carb: 0, fat: 0 },
    );
  }

  function allSessions() {
    const hist = active(S.workouts).map((w) => ({ ...w, source: 'history' }));
    const manual = active(S.manualExercises).map((m) => ({
      id: m.id,
      sessionId: `man-${m.id}`,
      date: m.date,
      time: m.time || '19:00',
      kind: m.type === 'strength' ? 'strength' : m.type === 'stretch' ? 'stretch' : 'cardio',
      name: `${m.name}${m.sets ? ` (${m.sets}×${m.repsPerSet})` : ''}`,
      actions: [m.name],
      duration: (m.minutes || 0) * 60,
      sets: m.sets || 0,
      avgRpe: m.rpe ?? null,
      calories: m.calories || 0,
      exercises: m.type === 'strength'
        ? [{ actionId: m.actionId, name: m.name, sets: m.sets, reps: m.repsPerSet, weightKg: m.weightKg, unit: 'kg', rpe: m.rpe, volumeKg: m.weightKg * m.sets * m.repsPerSet }]
        : [],
      cardio: m.type !== 'strength' ? { type: m.name, distanceKm: m.distanceKm, calories: m.calories, calibrationNote: m.note || 'MET 估算' } : undefined,
      source: 'manual',
    }));
    return [...hist, ...manual].sort((a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || ''));
  }

  function dedupeSessions(list) {
    const seen = new Map();
    (list || []).forEach((s) => {
      const sid = s.sessionId || s.id;
      if (!seen.has(sid)) {
        seen.set(sid, s);
      } else {
        const cur = seen.get(sid);
        if (cur.isSharedGoalSlice && !s.isSharedGoalSlice) seen.set(sid, s);
      }
    });
    return [...seen.values()];
  }

  function periodMetrics(kind = 'week', anchorDate = S.selectedDate || TODAY) {
    const now = parseDay(anchorDate) || parseDay(TODAY);
    let startKey;
    let prevStartKey;
    let prevEndKey;
    if (kind === 'month') {
      startKey = `${anchorDate.slice(0, 7)}-01`;
      const prevD = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      prevStartKey = `${prevD.getFullYear()}-${String(prevD.getMonth() + 1).padStart(2, '0')}-01`;
      const prevEndD = new Date(now.getFullYear(), now.getMonth(), 0);
      prevEndKey = F.dayKey(prevEndD);
    } else {
      const dow = (now.getDay() + 6) % 7;
      startKey = addDays(anchorDate, -dow);
      prevStartKey = addDays(startKey, -7);
      prevEndKey = addDays(startKey, -1);
    }

    const sessions = allSessions();
    const curRaw = sessions.filter((w) => w.date >= startKey && w.date <= anchorDate);
    const prevRaw = sessions.filter((w) => w.date >= prevStartKey && w.date <= prevEndKey);

    const dedupMetrics = (arr) => {
      const uniq = dedupeSessions(arr);
      const days = new Set(uniq.map((s) => s.date));
      return {
        count: uniq.length,
        days: days.size,
        minutes: uniq.reduce((sum, s) => sum + Math.round((s.duration || 0) / 60), 0),
        calories: uniq.reduce((sum, s) => sum + Number(s.calories || 0), 0),
        sets: uniq.reduce((sum, s) => sum + Number(s.sets || 0), 0),
      };
    };

    const cur = dedupMetrics(curRaw);
    const prev = dedupMetrics(prevRaw);
    const rpes = curRaw.map((w) => w.avgRpe).filter((v) => v != null);
    const avgRpe = rpes.length ? rpes.reduce((a, b) => a + b, 0) / rpes.length : null;

    const activeDates = new Set([
      ...sessions.map((w) => w.date),
      ...active(S.foods).map((f) => f.date),
      ...active(S.weights).map((w) => w.date),
    ]);
    let streak = 0;
    for (let i = 0; i < 60; i += 1) {
      if (activeDates.has(addDays(anchorDate, -i))) streak += 1;
      else break;
    }

    const fbs = active(S.rehabFeedbacks).filter((r) => r.date >= startKey && r.date <= anchorDate && r.painScore != null);
    const avgPain = fbs.length ? fbs.reduce((a, b) => a + Number(b.painScore), 0) / fbs.length : null;

    const loadSpike = prev.minutes > 0 ? cur.minutes / prev.minutes : 1;
    const highRpe = avgRpe != null && avgRpe >= 8.5;
    const fatigue = highRpe || (loadSpike >= 1.5 && cur.minutes >= 60) || (cur.count >= 5 && cur.minutes >= 90);
    const deload = fatigue && (cur.minutes >= 180 || highRpe);
    const fatigueLevel = cur.count === 0 ? '暂无训练记录' : deload ? '建议降载' : fatigue ? '注意恢复' : '节奏正常';

    return {
      startKey,
      count: cur.count,
      trainingDays: cur.days,
      countDelta: cur.count - prev.count,
      minutes: cur.minutes,
      minDelta: cur.minutes - prev.minutes,
      calories: cur.calories,
      totalSets: cur.sets,
      avgRpe,
      avgPain,
      streak,
      fatigueLevel,
    };
  }

  /* ================= 撤销与确认删除 ================= */

  let undoTimer = null;
  function showUndoBar(message, onUndo) {
    const bar = document.getElementById('rcUndoBar');
    if (!bar) return;
    clearTimeout(undoTimer);
    const undoBtn = button('撤销', '', () => {
      clearTimeout(undoTimer);
      bar.hidden = true;
      onUndo?.();
    });
    bar.replaceChildren(el('span', '', message), undoBtn);
    bar.hidden = false;
    undoTimer = setTimeout(() => { bar.hidden = true; }, 5000);
  }

  function softDeleteWithUndo(list, id, label) {
    const rec = list.find((x) => x.id === id);
    if (!rec || rec.deleted) return;
    rec.deleted = true;
    renderAll();
    showUndoBar(`已删除「${label}」`, () => {
      rec.deleted = false;
      renderAll();
      notify(`已恢复「${label}」`);
    });
  }

  function softDeleteBatchWithUndo(list, ids, message) {
    if (!ids.length) return;
    showUndoBar(message, () => {
      ids.forEach((id) => {
        const rec = list.find((x) => x.id === id);
        if (rec) rec.deleted = false;
      });
      renderAll();
      notify('已撤销最近一次批量添加');
    });
  }

  function confirmDeleteWithUndo(list, id, label) {
    const root = el('div', 'tideForm');
    root.append(
      sheet.note(`确认删除历史记录「${label}」？删除后可在 5 秒内点击底部撤销浮条恢复。`),
      el('div', 'tideActions', ''),
    );
    const actRow = root.lastChild;
    actRow.append(
      button('取消', 'frost', () => sheet.dismiss()),
      button('确认删除', 'primary', () => {
        sheet.dismiss();
        softDeleteWithUndo(list, id, label);
      }),
    );
    sheet.present('删除历史记录', root);
  }

  /* ================= UI 工具原语 ================= */

  function makePeriodPill(options, activeVal, onChange) {
    const pill = el('div', 'rcPeriodPill');
    pill.setAttribute('role', 'group');
    options.forEach(([val, label]) => {
      const b = button(label, '', () => onChange(val));
      b.setAttribute('aria-pressed', String(activeVal === val));
      pill.append(b);
    });
    return pill;
  }

  function makeLedger(cells, cols = 4) {
    const grid = el('div', `rcLedger${cols === 3 ? ' cols-3' : cols === 2 ? ' cols-2' : ''}`);
    cells.forEach(({ label, value, sub = '', cls = '' }) => {
      const cell = el('div', 'rcLedgerCell');
      cell.append(el('span', '', label), el('strong', '', String(value)));
      if (sub) cell.append(el('small', cls, sub));
      grid.append(cell);
    });
    return grid;
  }

  /* ================= 总览视图 (Overview) ================= */

  function renderOverview() {
    const date = S.selectedDate;
    const m = periodMetrics(S.overviewPeriod, date);
    const w = latestWeight();
    const dayFoodList = dayFoods(date);
    const dayFoodSum = foodSummary(date);
    const goals = dietGoals();
    const fbs = active(S.rehabFeedbacks).filter((r) => r.date <= date && r.painScore != null);
    const latestPain = fbs.at(-1) || null;
    const hasAnyData = active(S.weights).length > 0 || active(S.foods).length > 0 || allSessions().length > 0;

    // 根据用户目标动态调整总览首屏突出指标（不以热量预算自动推断减脂）
    const primaryGoal = S.goals[0] || (S.dietGoalType === 'gain' ? 'gain' : S.dietGoalType === 'loss' ? 'fatloss' : 'rehab');
    let heroKicker = `${S.overviewPeriod === 'week' ? '本周观察' : '本月观察'} · ${date === TODAY ? '截至今天' : `截至 ${date}`}`;
    let heroBig = '--';
    let heroUnit = '';
    let heroSub = '';

    if (!hasAnyData) {
      heroBig = '暂无记录';
      heroSub = '当前档案没有任何体重、饮食或训练记录，可使用下方快捷入口开始记录。';
    } else if (primaryGoal === 'fatloss') {
      heroKicker += ' · 减脂优先级';
      heroBig = w ? w.weight.toFixed(2) : '未测体重';
      heroUnit = w ? 'kg 最新体重' : '';
      heroSub = `${dayFoodList.length ? `当日摄入 ${Math.round(dayFoodSum.cal)} kcal` : '当日未记饮食'}${goals.cal ? `（预算 ${goals.cal} kcal）` : ''} · 连续记录 ${m.streak} 天`;
    } else if (primaryGoal === 'gain') {
      heroKicker += ' · 增肌优先级';
      heroBig = dayFoodList.length ? `${dayFoodSum.pro.toFixed(0)}g` : '未记饮食';
      heroUnit = dayFoodList.length ? '当日蛋白摄入' : '';
      heroSub = `${goals.pro ? `蛋白目标 ${goals.pro}g · ` : ''}本阶段训练 ${m.count} 次（${m.minutes} 分钟）`;
    } else {
      heroKicker += ' · 康复与整体观察';
      heroBig = String(m.count);
      heroUnit = '次训练';
      heroSub = `连续记录 ${m.streak} 天 · 疼痛反馈 ${latestPain ? `${latestPain.painScore}/10` : '未填写'} · ${m.fatigueLevel}`;
    }

    const hero = document.getElementById('rcHero');
    const head = el('div', 'rcHeroHead');
    const left = el('div');
    left.append(el('span', 'rcHeroKicker', heroKicker));
    const numRow = el('div', 'rcHeroNumRow');
    numRow.append(el('h1', 'rcBigNum', heroBig), el('span', 'rcUnit', heroUnit));
    left.append(numRow, el('p', 'rcHeroSub', heroSub));
    const pPill = makePeriodPill([['week', '本周'], ['month', '本月']], S.overviewPeriod, (v) => {
      S.overviewPeriod = v;
      renderAll();
    });
    head.append(left, pPill);

    // 精选 3 个最关键真实指标，文案直观自然，紧缩首屏垂直占位
    const keyCells = primaryGoal === 'fatloss'
      ? [
        { label: '当日饮食', value: dayFoodList.length ? `${Math.round(dayFoodSum.cal)} kcal` : '未记录', sub: dayFoodList.length ? `蛋白 ${dayFoodSum.pro.toFixed(0)}g` : '当日尚未录入' },
        { label: '阶段训练', value: `${m.count} 次 / ${m.minutes} 分`, sub: m.fatigueLevel },
        { label: '目标体重', value: S.goalWeightKg != null ? `${S.goalWeightKg.toFixed(1)} kg` : '未设目标', sub: w && S.goalWeightKg ? `差 ${(w.weight - S.goalWeightKg).toFixed(1)} kg` : '' },
      ]
      : primaryGoal === 'gain'
        ? [
          { label: '当日热量', value: dayFoodList.length ? `${Math.round(dayFoodSum.cal)} kcal` : '未记录', sub: goals.cal ? `目标 ${goals.cal} kcal` : '未设目标' },
          { label: '最新体重', value: w ? `${w.weight.toFixed(2)} kg` : '未测量', sub: w ? w.date : '暂无测量' },
          { label: '阶段训练', value: `${m.count} 次`, sub: `累计 ${m.totalSets} 组` },
        ]
        : [
          { label: '最新体重', value: w ? `${w.weight.toFixed(2)} kg` : '未测量', sub: w ? w.date : '暂无测量' },
          { label: '当日饮食', value: dayFoodList.length ? `${Math.round(dayFoodSum.cal)} kcal` : '未记录', sub: dayFoodList.length ? `${dayFoodList.length} 项记录` : '当日尚未录入' },
          { label: '康复反馈', value: latestPain ? `${latestPain.painScore}/10` : '未填写', sub: latestPain ? latestPain.taskName : '暂无评分' },
        ];

    const acts = el('div', 'rcHeroActions rcQuickRow');
    const qDiet = button('', 'primary', () => window.RecordsDiet.openDietSheet(appApi, 'ai', 'lunch'));
    qDiet.append(icon('camera'), el('span', '', '记录饮食'));
    const qWeight = button('', 'frost', () => window.RecordsWeight.openWeightSheet(appApi, false));
    qWeight.append(icon('scale'), el('span', '', '记录体重'));
    const qEx = button('', 'frost', () => window.RecordsTraining.openExerciseSheet(appApi));
    qEx.append(icon('dumbbell'), el('span', '', '补录运动/力量'));
    const qFb = button('', 'frost', () => window.RecordsTraining.openRehabFeedbackSheet(appApi));
    qFb.append(icon('heart'), el('span', '', '康复反馈'));
    acts.append(qDiet, qWeight, qEx, qFb);

    hero.replaceChildren(head, makeLedger(keyCells, 3), acts);

    // Main col: 近期核心趋势 + 统一时间线
    const main = document.getElementById('rcMainCol');
    const trendSec = el('section', 'rcSection');
    const trendHead = el('div', 'sectionHead');
    trendHead.append(el('h2', '', '近期趋势观察'), el('span', 'secondary', '按真实日期排布'));

    const defaultMetric = primaryGoal === 'gain' ? 'training' : primaryGoal === 'rehab' ? 'pain' : 'weight';
    if (!S.overviewMetric) S.overviewMetric = defaultMetric;

    const metricChips = el('div', 'tideChips scroll');
    [['weight', '体重轨迹'], ['diet', '热量摄入'], ['training', '训练时长'], ['pain', '疼痛与 RPE']].forEach(([k, lbl]) => {
      const c = button(lbl, 'tideChip', () => {
        S.overviewMetric = k;
        S.selectedTrendPointIdx = null;
        renderAll();
      });
      c.setAttribute('aria-pressed', String(S.overviewMetric === k));
      metricChips.append(c);
    });

    let plot;
    if (S.overviewMetric === 'weight') {
      const pts = sortedWeights().slice(-12).map((x) => ({
        date: x.date, value: x.weight, display: `${x.weight.toFixed(2)} kg`,
        sourceLabel: x.source === 'mi-scale' ? '蓝牙秤' : '手动测量', sub: x.note,
      }));
      plot = buildTimeLinePlot({
        title: '近阶段体重测量走势', points: pts, unit: ' kg',
        goal: S.goalWeightKg, primaryLabel: '测量体重', minSpan: 2.0,
        selectedIndex: S.selectedTrendPointIdx, onSelect: (i) => { S.selectedTrendPointIdx = i; },
      });
    } else if (S.overviewMetric === 'diet') {
      const pts = Array.from({ length: 7 }, (_, i) => addDays(date, i - 6))
        .filter((d) => dayFoods(d).length > 0)
        .map((d) => {
          const sum = foodSummary(d);
          return { date: d, value: Math.round(sum.cal), display: `${Math.round(sum.cal)} kcal`, sourceLabel: '饮食记录', sub: `蛋白 ${sum.pro.toFixed(0)}g` };
        });
      plot = buildTimeLinePlot({
        title: '近 7 天已记录饮食热量（空白日不按 0 计）', points: pts, unit: ' kcal',
        goal: goals.cal, primaryLabel: '实际摄入', minSpan: 400, gapBreakDays: 1.5,
        selectedIndex: S.selectedTrendPointIdx, onSelect: (i) => { S.selectedTrendPointIdx = i; },
      });
    } else if (S.overviewMetric === 'training') {
      const pts = Array.from({ length: 7 }, (_, i) => {
        const d = addDays(date, i - 6);
        const daySes = dedupeSessions(allSessions().filter((s) => s.date === d));
        const mins = daySes.reduce((acc, s) => acc + Math.round((s.duration || 0) / 60), 0);
        return { date: d, value: mins, display: `${mins} 分钟`, sourceLabel: mins ? '实际训练' : '无训练' };
      });
      plot = buildTimeLinePlot({
        title: '近 7 天实际训练时长（已合并跨目标共享）', points: pts, unit: ' 分钟',
        primaryLabel: '实际时长', minSpan: 20,
        selectedIndex: S.selectedTrendPointIdx, onSelect: (i) => { S.selectedTrendPointIdx = i; },
      });
    } else {
      const fList = fbs.slice(-8);
      const pts = fList.map((f) => ({ date: f.date, value: f.painScore, display: `疼痛 ${f.painScore}/10`, sourceLabel: '康复反馈', sub: f.taskName }));
      const sec = fList.map((f) => ({ value: f.rpe ?? null }));
      plot = buildTimeLinePlot({
        title: '近期康复疼痛与 RPE 变化', points: pts, unit: '/10',
        primaryLabel: '疼痛评分', secondary: sec, secondaryLabel: 'RPE (1–5)', minSpan: 4,
        selectedIndex: S.selectedTrendPointIdx, onSelect: (i) => { S.selectedTrendPointIdx = i; },
      });
    }
    trendSec.append(trendHead, metricChips, plot);

    // 统一时间线
    const tlSec = el('section', 'rcSection');
    const tlHead = el('div', 'sectionHead');
    tlHead.append(el('h2', '', '健康日志时间线'), button('在日历查看 →', 'link', () => switchLens('calendar')));
    const tlFilter = el('div', 'tideChips scroll');
    [['all', '全部'], ['diet', '饮食'], ['weight', '体重'], ['training', '训练'], ['rehab', '康复反馈']].forEach(([k, lbl]) => {
      const c = button(lbl, 'tideChip', () => { S.timelineFilter = k; renderAll(); });
      c.setAttribute('aria-pressed', String(S.timelineFilter === k));
      tlFilter.append(c);
    });
    tlSec.append(tlHead, tlFilter, buildTimelineList(S.timelineFilter, date));
    main.replaceChildren(trendSec, tlSec);

    // Side col: 阶段复盘卡 + 14 天节律 + AI Coach 上下文
    const side = document.getElementById('rcSideCol');
    const repSec = el('section', 'rcSection');
    const latestRep = active(S.reports).find((r) => r.kind === 'weekly') || active(S.reports)[0];
    const latestVer = latestRep?.versions?.at(-1);
    const repHead = el('div', 'sectionHead');
    repHead.append(el('h2', '', '阶段复盘与归档'), button('打开全部报告 →', 'link', () => switchLens('reports')));

    const repCard = el('div', 'rcReportBlock');
    if (latestVer) {
      const badge = el('span', `tideBadge ${latestVer.sourceType === 'offline' ? 'ok' : ''}`, latestVer.sourceType === 'offline' ? '离线规则' : latestVer.model);
      const top = el('div', 'rcVerBar');
      top.append(el('h4', '', `${latestRep.periodKey} 周报快照`), badge);
      repCard.append(top, el('p', '', latestVer.summary), button('阅读完整报告与历史版本 →', 'link', () => switchLens('reports')));
    } else {
      repCard.append(el('h4', '', '暂无阶段复盘'), el('p', '', '进入报告页可基于真实日志生成离线或模拟 AI 周报/月报。'));
    }

    const rHead = el('div', 'sectionHead');
    rHead.append(el('h2', '', '近两周记录节律'), el('span', 'secondary', '点按日期跳日历'));
    repSec.append(repHead, repCard, rHead, buildTwoWeekStrip(date));

    const coachStrip = el('div', 'tideStrip');
    coachStrip.append(icon('spark'));
    const cb = el('div', 'tideStripBody');
    cb.append(el('strong', '', 'AI Coach 个人档案解读'), el('small', '', `将 ${date} 档案与近阶段记录带入教练对话。`));
    const ca = el('div', 'tideStripActions');
    ca.append(button('深入分析', 'tideMiniBtn accent', () => openAiContextSheet('总览健康档案分析', `当前日期 ${date}，近阶段训练 ${m.count} 次（${m.minutes} 分钟），最新体重 ${w ? `${w.weight} kg` : '未测'}。`)));
    coachStrip.append(cb, ca);
    repSec.append(coachStrip);
    side.replaceChildren(repSec);
  }

  function buildTwoWeekStrip(anchorDate) {
    const wrap = el('div', 'rcSection');
    const head = el('div', 'rcTwoWeekHead');
    ['一', '二', '三', '四', '五', '六', '日'].forEach((d) => head.append(el('span', '', d)));
    const grid = el('div', 'rcTwoWeekGrid');
    const now = parseDay(anchorDate) || parseDay(TODAY);
    const dow = (now.getDay() + 6) % 7;
    const startKey = addDays(anchorDate, -(dow + 7));
    const hasActivity = new Set([
      ...allSessions().map((w) => w.date),
      ...active(S.foods).map((f) => f.date),
      ...active(S.weights).map((w) => w.date),
      ...active(S.rehabFeedbacks).map((r) => r.date),
    ]);
    for (let i = 0; i < 14; i += 1) {
      const k = addDays(startKey, i);
      const b = button(String(Number(k.slice(8, 10))), `rcTwoWeekDay${hasActivity.has(k) ? ' has-rec' : ''}${k === anchorDate ? ' is-today' : ''}`, () => {
        S.selectedCalDate = k;
        S.calMonth = k.slice(0, 7);
        switchLens('calendar');
      });
      b.setAttribute('aria-label', `${k}${hasActivity.has(k) ? ' 有记录' : ' 无记录'}`);
      grid.append(b);
    }
    wrap.append(head, grid);
    return wrap;
  }

  function buildTimelineList(filter, anchorDate) {
    const entries = [];
    if (filter === 'all' || filter === 'weight') {
      active(S.weights).filter((w) => w.date <= anchorDate).slice(-6).forEach((w) => {
        entries.push({
          date: w.date, time: w.time || '07:20', tone: 'weight',
          badge: w.source === 'mi-scale' ? '蓝牙秤' : '体重', badgeCls: '',
          title: `${w.weight.toFixed(2)} kg`,
          meta: w.note || (w.impedance ? `阻抗 ${w.impedance} Ω` : '体重测量'),
          val: `${w.weight.toFixed(1)} kg`,
          onOpen: () => switchLens('weight'),
          onDelete: () => softDeleteWithUndo(S.weights, w.id, `${w.date} ${w.weight.toFixed(2)}kg`),
        });
      });
    }
    if (filter === 'all' || filter === 'diet') {
      const byDayMeal = new Map();
      active(S.foods).filter((f) => f.date <= anchorDate && f.date >= addDays(anchorDate, -6)).forEach((f) => {
        const key = `${f.date}|${f.meal}`;
        if (!byDayMeal.has(key)) byDayMeal.set(key, []);
        byDayMeal.get(key).push(f);
      });
      byDayMeal.forEach((list, key) => {
        const [d, meal] = key.split('|');
        const cal = Math.round(list.reduce((s, x) => s + Number(x.cal || 0), 0));
        const pro = list.reduce((s, x) => s + Number(x.pro || 0), 0);
        entries.push({
          date: d, time: list[0].time || '12:30', tone: 'diet',
          badge: MEAL_META[meal] || '饮食', badgeCls: 'cardio',
          title: `${list.map((x) => x.name).slice(0, 2).join('、')}${list.length > 2 ? ` 等${list.length}项` : ''}`,
          meta: `蛋白 ${pro.toFixed(0)}g`,
          val: `${cal} kcal`,
          onOpen: () => { S.selectedDate = d; switchLens('diet'); },
          onDelete: list.length === 1 ? () => softDeleteWithUndo(S.foods, list[0].id, list[0].name) : null,
        });
      });
    }
    if (filter === 'all' || filter === 'training') {
      dedupeSessions(allSessions()).filter((s) => s.date <= anchorDate).slice(0, 12).forEach((s) => {
        entries.push({
          date: s.date, time: s.time || '19:00',
          tone: s.kind === 'rehab' ? 'rehab' : 'training',
          badge: s.kind === 'cardio' ? '有氧' : s.kind === 'rehab' ? '康复' : s.kind === 'stretch' ? '拉伸' : '力量',
          badgeCls: s.kind === 'cardio' ? 'cardio' : s.kind === 'rehab' ? 'rehab' : s.kind === 'stretch' ? 'fatloss' : 'strength',
          title: s.name,
          meta: `${s.actions.slice(0, 3).join(' · ')}${s.avgRpe != null ? ` · RPE ${s.avgRpe.toFixed(1)}` : ''}`,
          val: `${Math.round((s.duration || 0) / 60)} 分`,
          onOpen: () => window.RecordsTraining.openSessionDetailSheet(appApi, s),
          onDelete: () => confirmDeleteWithUndo(s.source === 'history' ? S.workouts : S.manualExercises, s.id, s.name),
        });
      });
    }
    if (filter === 'all' || filter === 'rehab') {
      active(S.rehabFeedbacks).filter((r) => r.date <= anchorDate).slice(-8).forEach((fb) => {
        const rpeObj = RPE_LEVELS.find((r) => r.rpe === fb.rpe);
        entries.push({
          date: fb.date, time: fb.time || '20:00', tone: 'pain',
          badge: '康复反馈', badgeCls: fb.painScore == null ? '' : fb.painScore >= 4 ? 'warn' : 'ok',
          title: `${fb.taskName} · ${rpeObj ? `${rpeObj.emoji} ${rpeObj.label}` : '体感未填'}`,
          meta: `疼痛 ${fb.painScore != null ? `${fb.painScore}/10` : '未填'}${fb.note ? ` · ${fb.note}` : ''}`,
          val: fb.painScore != null ? `${fb.painScore}/10` : '未填',
          onOpen: () => window.RecordsTraining.openRehabFeedbackSheet(appApi, fb.id),
          onDelete: () => confirmDeleteWithUndo(S.rehabFeedbacks, fb.id, `${fb.taskName}反馈`),
        });
      });
    }

    entries.sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
    const sliced = entries.slice(0, 14);
    if (!sliced.length) return el('p', 'note', '该筛选条件与日期前暂无记录。');

    const grouped = new Map();
    sliced.forEach((e) => {
      if (!grouped.has(e.date)) grouped.set(e.date, []);
      grouped.get(e.date).push(e);
    });

    const container = el('div');
    grouped.forEach((list, d) => {
      const grp = el('div', 'rcDayGroup');
      const label = d === TODAY ? `今天 · ${shortDay(d)}` : d === addDays(TODAY, -1) ? `昨天 · ${shortDay(d)}` : d;
      const head = el('div', 'rcDayLabel');
      head.append(el('span', '', label), el('span', '', `${list.length} 条`));
      grp.append(head);

      list.forEach((it) => {
        const row = el('div', 'rcSpineItem');
        const dotCol = el('div', 'rcSpineDotCol');
        dotCol.append(el('i', `rcSpineDot ${it.tone}`));
        const body = button('', 'rcItemBody', it.onOpen || (() => {}));
        const titleRow = el('div', 'rcItemTitleRow');
        titleRow.append(el('span', `tideBadge ${it.badgeCls}`, it.badge), el('strong', '', it.title));
        body.append(titleRow, el('span', 'rcItemMeta', `${it.time}${it.meta ? ` · ${it.meta}` : ''}`));
        const right = el('div', 'rcItemRight');
        right.append(el('span', 'rcItemVal', it.val));
        if (it.onDelete) {
          const del = button('', 'rcIconBtn danger', it.onDelete);
          del.setAttribute('aria-label', `删除${it.title}`);
          del.append(icon('trash'));
          right.append(del);
        }
        row.append(dotCol, body, right);
        grp.append(row);
      });
      container.append(grp);
    });
    return container;
  }

  /* ================= 抽屉：用户目标设置 / 演示设置 / 日期选择器 / 快捷记录 / AI 上下文 ================= */

  function openGoalPrefsSheet() {
    const root = el('div', 'tideForm');
    root.append(sheet.note('调整你的健康目标与参考线。修改目标仅改变信息优先级与目标显示，不会重置已有饮食、体重或训练记录。'));

    const goalOpts = [
      { id: 'multi', label: '多目标（康复 + 减脂 + 力量）', sub: '同时追踪康复反馈、热量控制与力量渐进', goals: ['rehab', 'fatloss', 'strength'], dietGoalType: 'loss', cal: 1800, wt: 61.0, metric: 'weight' },
      { id: 'fatloss', label: '减脂优先', sub: '总览突出体重变化与每日饮食控制', goals: ['fatloss'], dietGoalType: 'loss', cal: 1750, wt: 61.0, metric: 'weight' },
      { id: 'gain', label: '增肌优先', sub: '总览突出当日蛋白摄入与训练容量', goals: ['gain'], dietGoalType: 'gain', cal: 2350, wt: 67.5, metric: 'training' },
      { id: 'rehab', label: '康复优先（含热量参考但非减脂）', sub: '总览突出训练恢复与疼痛反馈；有热量预算也不会误判为减脂', goals: ['rehab'], dietGoalType: null, cal: 2000, wt: null, metric: 'pain' },
      { id: 'unset', label: '暂不设定目标与身高参考', sub: '只保留客观录入数据，隐藏目标完成率与 BMI 换算', goals: [], dietGoalType: null, cal: null, wt: null, metric: 'weight' },
    ];

    const curKey = !S.goals.length && !S.dietGoalDailyCal && !S.goalWeightKg
      ? 'unset'
      : S.goals.length > 1
        ? 'multi'
        : S.goals[0] || 'multi';

    goalOpts.forEach((opt) => {
      root.append(sheet.option(
        'user',
        opt.label,
        opt.sub,
        () => {
          S.goals = [...opt.goals];
          S.dietGoalType = opt.dietGoalType;
          S.dietGoalDailyCal = opt.cal;
          S.goalWeightKg = opt.wt;
          S.heightCm = opt.id === 'unset' ? null : (S.heightCm || 172);
          S.overviewMetric = opt.metric;
          S.trainingTab = opt.id === 'rehab' ? 'rehab' : 'history';
          sheet.dismiss(`目标偏好已更新：${opt.label}（保留全部已有记录）`);
          renderAll();
        },
        curKey === opt.id,
      ));
    });
    sheet.present('健康目标偏好', root);
  }

  function openDemoSettingsSheet() {
    const root = el('div', 'tideForm');
    root.append(sheet.note('仅用于原型演示测试（修改预设情景会恢复对应测试数据集；正式版将直接使用个人真实档案）。'));

    root.append(el('div', 'rcSubLabel', '1. 切换演示数据档案（会重置当前示例记录）'));
    const profSel = el('select', 'tideInput');
    Object.values(PROFILE_PRESETS).forEach((p) => {
      const o = el('option', '', p.label);
      o.value = p.id;
      o.selected = S.profileId === p.id;
      profSel.append(o);
    });
    root.append(profSel);

    root.append(el('div', 'rcSubLabel', '2. 饮食 AI 识别与核实状态模拟'));
    const dietErrSel = el('select', 'tideInput');
    [
      ['none', '正常（文本/图片识别 + 联网核实）'],
      ['no-config', '未配置 AI 模型'],
      ['vision-unsupported', '当前模型不支持图片识别'],
      ['network-fail', '网络请求失败（可换备用模型重试）'],
      ['timeout', '识别响应超时'],
      ['empty', '未识别出具体食物'],
      ['partial-unverified', '部分候选处于待核实状态'],
      ['verify-fail', '联网核实服务暂不可用'],
    ].forEach(([val, lbl]) => {
      const o = el('option', '', lbl);
      o.value = val;
      o.selected = S.aiConfig.simulateError === val;
      dietErrSel.append(o);
    });
    root.append(dietErrSel);

    root.append(el('div', 'rcSubLabel', '3. 报告 AI 生成与蓝牙秤实验模拟'));
    const repFailCk = el('input');
    repFailCk.type = 'checkbox';
    repFailCk.checked = Boolean(S.aiConfig.reportSimulateError);
    const repLbl = el('label', 'rcCheckLabel');
    repLbl.append(repFailCk, el('span', '', '模拟阶段报告 AI 生成失败（保留已有版本并支持重试）'));

    const bleCk = el('input');
    bleCk.type = 'checkbox';
    bleCk.checked = Boolean(S.experiments.miScaleBle);
    const bleLbl = el('label', 'rcCheckLabel');
    bleLbl.append(bleCk, el('span', '', '启用小米蓝牙体脂秤实验读取入口'));

    const bleSel = el('select', 'tideInput');
    [
      ['success', '蓝牙模拟：读取成功（64.05 kg）'],
      ['fail', '蓝牙模拟：超时/断开失败'],
      ['unsupported', '蓝牙模拟：浏览器不支持 Web Bluetooth'],
    ].forEach(([val, lbl]) => {
      const o = el('option', '', lbl);
      o.value = val;
      o.selected = S.bleSimOutcome === val;
      bleSel.append(o);
    });
    const checksWrap = el('div', 'rcChecks');
    checksWrap.append(repLbl, bleLbl);
    root.append(checksWrap, bleSel);

    const acts = el('div', 'tideActions');
    acts.append(
      button('恢复默认正常态', 'frost', () => {
        S.aiConfig.simulateError = 'none';
        S.aiConfig.configured = true;
        S.aiConfig.visionSupported = true;
        S.aiConfig.reportSimulateError = false;
        S.experiments.miScaleBle = false;
        S.bleSimOutcome = 'success';
        sheet.dismiss('已恢复默认演示参数');
        renderAll();
      }),
      button('应用演示设置', 'primary', () => {
        const nextProf = profSel.value;
        const resetRequested = nextProf !== S.profileId;
        if (resetRequested) {
          S = createInitialState(nextProf, bleCk.checked);
          window.RecordsReports?.syncSeededFingerprints?.(appApi);
        }
        S.experiments.miScaleBle = bleCk.checked;
        S.bleSimOutcome = bleSel.value;
        S.aiConfig.simulateError = dietErrSel.value;
        S.aiConfig.configured = dietErrSel.value !== 'no-config';
        S.aiConfig.visionSupported = dietErrSel.value !== 'vision-unsupported';
        S.aiConfig.reportSimulateError = repFailCk.checked;
        sheet.dismiss(resetRequested ? `已载入档案「${PROFILE_PRESETS[nextProf]?.label || nextProf}」` : '演示设置已更新');
        renderAll();
      }),
    );
    root.append(acts);
    sheet.present('演示与测试设置', root);
  }

  function openDatePickSheet() {
    const root = el('div', 'tideForm');
    const inp = el('input', 'tideInput');
    inp.type = 'date';
    inp.value = S.selectedDate;
    const f = el('label', 'tideField');
    f.append('选择记录查看日期', inp);
    root.append(
      f,
      sheet.note('切换全局记录日期会同步更新总览、饮食明细与日历选中日；不会覆盖图表趋势范围与周报/月报周期。'),
      el('div', 'tideActions', ''),
    );
    const acts = root.lastChild;
    acts.append(
      button('返回今天', 'frost', () => {
        setSelectedDate(TODAY);
        sheet.dismiss('已返回今天 2026-12-14');
      }),
      button('确认切换', 'primary', () => {
        if (inp.value) setSelectedDate(inp.value);
        sheet.dismiss(`已切换至 ${inp.value || TODAY}`);
      }),
    );
    sheet.present('选择记录日期', root);
  }

  function openQuickRecordSheet() {
    sheet.present(
      '快速记录',
      sheet.option('camera', 'AI 识别 / 记饮食', '文本或图片识别、联网核实与手动 kJ/kcal 录入', () => window.RecordsDiet.openDietSheet(appApi, 'ai', 'lunch')),
      sheet.option('scale', '记录体重', '简洁录入体重，可选实验蓝牙秤读取', () => window.RecordsWeight.openWeightSheet(appApi, false)),
      sheet.option('dumbbell', '补录运动 / 力量训练', '支持有氧 MET 估算与力量动作库 PR 联动', () => window.RecordsTraining.openExerciseSheet(appApi)),
      sheet.option('heart', '记录康复反馈', '疼痛评分（含未填写选项）、体感 RPE 与限痛标记', () => window.RecordsTraining.openRehabFeedbackSheet(appApi)),
    );
  }

  function openAiContextSheet(title, promptPreview, meta = {}) {
    const root = el('div', 'tideForm');
    const lensLabels = { overview: '总览', diet: '饮食', weight: '体重', training: '训练', calendar: '日历', reports: '报告' };
    const reportSuffix = meta.reportKey ? `&reportKey=${encodeURIComponent(meta.reportKey)}&reportKind=${encodeURIComponent(meta.reportKind || S.reportKind)}` : '';
    const returnUrl = `records.html?lens=${encodeURIComponent(S.lens)}&date=${encodeURIComponent(S.selectedDate)}${reportSuffix}`;
    root.append(
      sheet.note('将严格按下方真实上下文与数据边界移交 AI Coach 模块（进入后可检查和修改，不自动发送或调用请求）。'),
      el('div', 'rcReportBlock'),
    );
    root.lastChild.append(el('h4', '', `上下文范围：${title}`), el('p', '', promptPreview));
    root.append(sheet.action('在 AI Coach 中打开（不自动发送）', () => {
      window.TideShell?.coachHandoff?.set({
        source: 'records',
        returnUrl,
        returnLabel: `返回记录 · ${lensLabels[S.lens] || S.lens}`,
        topic: meta.topic || title,
        dateStart: meta.dateStart || S.selectedDate,
        dateEnd: meta.dateEnd || S.selectedDate,
        recordId: meta.recordId || '',
        reportKey: meta.reportKey || '',
        reportVersion: meta.reportVersion || '',
        rxVersion: meta.rxVersion || '',
        contexts: meta.contexts || null,
        summary: promptPreview,
        prompt: meta.prompt || `请基于以下记录帮我分析：${title}\n${promptPreview}`,
      });
      location.href = `coach.html?from=records&topic=${encodeURIComponent(meta.topic || title)}&date=${encodeURIComponent(meta.dateStart || S.selectedDate)}`;
    }));
    sheet.present(`AI 上下文入口 · ${title}`, root);
  }

  /* ================= 路由、日期同步与浏览器返回栈 ================= */

  function syncDateStrip() {
    const strip = document.getElementById('rcDateStrip');
    const lbl = document.getElementById('dateLabel');
    const todayBtn = document.getElementById('dateTodayBtn');
    const isToday = S.selectedDate === TODAY;
    if (strip) strip.hidden = !(S.lens === 'overview' || S.lens === 'diet');
    if (lbl) lbl.textContent = isToday ? `今天 · ${shortDay(TODAY)}` : `${S.selectedDate}`;
    if (todayBtn) todayBtn.hidden = isToday;
  }

  function setSelectedDate(dateStr) {
    S.selectedDate = dateStr || TODAY;
    S.selectedCalDate = S.selectedDate;
    S.calMonth = S.selectedDate.slice(0, 7);
    renderAll();
  }

  function pushNavCheckpoint() {
    try {
      history.pushState({
        lens: S.lens,
        selectedDate: S.selectedDate,
        calMonth: S.calMonth,
        selectedCalDate: S.selectedCalDate,
        trainingTab: S.trainingTab,
        trainingFilter: S.trainingFilter,
        scrollY: window.scrollY,
      }, '', `?lens=${encodeURIComponent(S.lens)}&date=${encodeURIComponent(S.selectedDate)}`);
    } catch {
      /* file:// 环境部分限制下静默跳过 */
    }
  }

  function switchLens(next, pushHistory = true) {
    if (pushHistory && next !== S.lens) pushNavCheckpoint();
    S.lens = next;
    S.selectedTrendPointIdx = null;
    S.selectedPainIdx = null;
    renderAll();
  }

  function syncHeaderStatus() {
    const pill = document.getElementById('reportPillBtn');
    const lbl = document.getElementById('reportPillLabel');
    const profLbl = document.getElementById('goalProfileLabel');
    const demoBtn = document.getElementById('demoSettingsBtn');
    if (profLbl) {
      if (S.profileId === 'empty') profLbl.textContent = '空白档案';
      else if (S.profileId === 'single-weight') profLbl.textContent = '单条体重';
      else if (!S.goals.length) profLbl.textContent = '未设目标';
      else if (S.goals.length > 1) profLbl.textContent = '多目标';
      else profLbl.textContent = { fatloss: '减脂', gain: '增肌', rehab: '康复', strength: '力量' }[S.goals[0]] || '多目标';
    }
    if (demoBtn) {
      const hasSim = S.aiConfig.simulateError !== 'none' || S.aiConfig.reportSimulateError || S.experiments.miScaleBle || S.profileId !== 'multi';
      demoBtn.classList.toggle('has-new', hasSim);
    }
    if (pill) pill.setAttribute('aria-current', String(S.lens === 'reports'));
    if (lbl) lbl.textContent = '阶段报告';
    const segButtons = document.querySelectorAll('#rcLensSeg button');
    segButtons.forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.lens === S.lens));
    });
  }

  function renderAll() {
    syncHeaderStatus();
    syncDateStrip();
    if (S.lens === 'diet') window.RecordsDiet.render(appApi);
    else if (S.lens === 'weight') window.RecordsWeight.render(appApi);
    else if (S.lens === 'training') window.RecordsTraining.render(appApi);
    else if (S.lens === 'calendar') window.RecordsCalendar.render(appApi);
    else if (S.lens === 'reports') window.RecordsReports.render(appApi);
    else renderOverview();
  }

  const appApi = {
    get state() { return S; },
    sheet,
    notify,
    nextId,
    active,
    sortedWeights,
    latestWeight,
    bmiMeta,
    dietGoals,
    dayFoods,
    foodSummary,
    allSessions,
    dedupeSessions,
    periodMetrics,
    softDeleteWithUndo,
    softDeleteBatchWithUndo,
    confirmDeleteWithUndo,
    makePeriodPill,
    makeLedger,
    setSelectedDate,
    switchLens,
    pushNavCheckpoint,
    openAiContextSheet,
    openDemoSettingsSheet,
    renderAll,
  };

  window.RecordsApp = appApi;

  function boot() {
    const params = new URLSearchParams(location.search);
    const profParam = params.get('profile');
    const bleParam = params.get('ble');
    if (profParam && PROFILE_PRESETS[profParam]) {
      S = createInitialState(profParam, bleParam === '1');
    } else if (bleParam === '1') {
      S.experiments.miScaleBle = true;
    }
    const lensParam = params.get('lens');
    if (['overview', 'diet', 'weight', 'training', 'calendar', 'reports'].includes(lensParam)) {
      S.lens = lensParam;
    }
    const dateParam = params.get('date');
    if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      S.selectedDate = dateParam;
      S.selectedCalDate = dateParam;
      S.calMonth = dateParam.slice(0, 7);
    }
    const repKindParam = params.get('reportKind');
    if (repKindParam === 'weekly' || repKindParam === 'monthly') {
      S.reportKind = repKindParam;
    }
    const repKeyParam = params.get('reportKey');
    if (repKeyParam) {
      if (S.reportKind === 'monthly') S.reportMonthAnchor = repKeyParam;
      else S.reportWeekAnchor = repKeyParam;
    }

    window.RecordsReports?.syncSeededFingerprints?.(appApi);

    try {
      history.replaceState({
        lens: S.lens,
        selectedDate: S.selectedDate,
        calMonth: S.calMonth,
        selectedCalDate: S.selectedCalDate,
        trainingTab: S.trainingTab,
        trainingFilter: S.trainingFilter,
        scrollY: 0,
      }, '', location.href);
    } catch {
      /* ignore */
    }

    window.addEventListener('popstate', (e) => {
      const st = e.state;
      if (!st) return;
      S.lens = st.lens || 'overview';
      S.selectedDate = st.selectedDate || TODAY;
      S.calMonth = st.calMonth || TODAY.slice(0, 7);
      S.selectedCalDate = st.selectedCalDate || TODAY;
      S.trainingTab = st.trainingTab || 'history';
      S.trainingFilter = st.trainingFilter || 'all';
      renderAll();
      if (typeof st.scrollY === 'number') {
        requestAnimationFrame(() => window.scrollTo(0, st.scrollY));
      }
    });

    document.querySelectorAll('#rcLensSeg button').forEach((b) => {
      b.onclick = () => switchLens(b.dataset.lens);
    });
    document.getElementById('reportPillBtn').onclick = () => switchLens(S.lens === 'reports' ? 'overview' : 'reports');
    document.getElementById('goalPrefsBtn').onclick = openGoalPrefsSheet;
    document.getElementById('demoSettingsBtn').onclick = openDemoSettingsSheet;
    document.getElementById('datePrevBtn').onclick = () => setSelectedDate(addDays(S.selectedDate, -1));
    document.getElementById('dateNextBtn').onclick = () => setSelectedDate(addDays(S.selectedDate, 1));
    document.getElementById('dateTodayBtn').onclick = () => setSelectedDate(TODAY);
    document.getElementById('datePickBtn').onclick = openDatePickSheet;
    document.getElementById('recordsFab').onclick = openQuickRecordSheet;

    renderAll();
  }

  boot();
})();
