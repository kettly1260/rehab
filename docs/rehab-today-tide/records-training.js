/* Tide Records 训练与康复记录模块（Training & Rehab）：
   - 分类筛选（全部 / 康复 / 力量 / 有氧 / 拉伸 / 手工补录），分页渐进加载支持长历史
   - 按实际训练类型呈现差异化详情抽屉（力量容量与RPE/RIR、康复侧别剂量疼痛与处方版本、有氧距离与MET估算、部分完成/跳过状态）
   - 同名但身份独立的动作历史隔离（actionId / prescriptionActionId，绝不混淆「单腿硬拉·康复」与「单腿硬拉·力量」）
   - 力量 PR 排行（严格排除康复动作，遵循 reps <= 12 Epley 1RM）+ 26 周训练容量热力图（与实时增删同步）
   - 康复周记录与处方历史（R8 最新有效 vs R7/R6 历史事实不改写，观察中不阻断，已停做无解除绕过入口）
   - 跨目标共享会话实际时长去重统计 */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;
  const { TODAY, CARDIO_MET, RPE_LEVELS, ACTION_LIBRARY, addDays } = window.RecordsFixtures;
  const { buildTimeLinePlot, buildHeatmap } = window.RecordsCharts;

  const KIND_META = {
    rehab: { label: '康复', cls: 'rehab', icon: 'shield' },
    strength: { label: '力量', cls: 'strength', icon: 'dumbbell' },
    cardio: { label: '有氧', cls: 'cardio', icon: 'run' },
    stretch: { label: '拉伸', cls: 'fatloss', icon: 'stretch' },
  };

  function computeStrengthPrs(app) {
    // 严格只扫描力量训练记录（排除康复动作与 reps > 12），且按 actionId + name 隔离身份
    const map = new Map();
    const recordLift = (actionId, name, date, weightKg, reps) => {
      if (!name || !weightKg || weightKg <= 0 || !reps || reps <= 0 || reps > 12) return;
      const actDef = ACTION_LIBRARY.find((a) => a.actionId === actionId);
      if (actDef && actDef.domain === 'rehab') return; // 绝不将康复动作套入力量 PR
      const key = actionId || `name:${name}`;
      const oneRm = Number((weightKg * (1 + reps / 30)).toFixed(1));
      if (!map.has(key)) {
        map.set(key, { actionId: key, name, maxWeight: 0, maxReps: 0, oneRm: 0, history: [] });
      }
      const entry = map.get(key);
      entry.maxWeight = Math.max(entry.maxWeight, weightKg);
      entry.maxReps = Math.max(entry.maxReps, reps);
      entry.oneRm = Math.max(entry.oneRm, oneRm);
      entry.history.push({ date, weightKg, repsPerSet: reps, oneRm });
    };

    app.active(app.state.workouts).forEach((w) => {
      if (w.kind !== 'strength') return;
      (w.exercises || []).forEach((ex) => {
        recordLift(ex.actionId, ex.name, w.date, Number(ex.weightKg || 0), Number(ex.reps || 0));
      });
    });
    app.active(app.state.manualExercises).forEach((m) => {
      if (m.type !== 'strength') return;
      recordLift(m.actionId || `manual:${m.name}`, m.name, m.date, Number(m.weightKg || 0), Number(m.repsPerSet || 0));
    });

    return [...map.values()]
      .map((item) => ({ ...item, history: item.history.sort((a, b) => a.date.localeCompare(b.date)) }))
      .sort((a, b) => b.oneRm - a.oneRm);
  }

  function buildHeatmapDays(app) {
    // 182 天（26 周，以包含 TODAY 的周一到周日对齐；同一 sessionId 时长仅计一次）
    const dToday = window.RecordsFixtures.parseDay(TODAY);
    const dow = (dToday.getDay() + 6) % 7;
    const endSunday = addDays(TODAY, 6 - dow);
    const startMonday = addDays(endSunday, -181);
    const byDate = new Map();

    app.dedupeSessions(app.allSessions()).forEach((s) => {
      byDate.set(s.date, (byDate.get(s.date) || 0) + Math.round((s.duration || 0) / 60));
    });

    const days = [];
    for (let i = 0; i < 182; i += 1) {
      const date = addDays(startMonday, i);
      days.push({ date, minutes: byDate.get(date) || 0 });
    }
    return days;
  }

  function render(app) {
    const { state, active, periodMetrics, allSessions, dedupeSessions, makeLedger, confirmDeleteWithUndo } = app;
    const m = periodMetrics('week');
    const sessions = dedupeSessions(allSessions());
    const fbs = active(state.rehabFeedbacks);
    const weekFbs = fbs.filter((f) => f.date >= m.startKey && f.painScore != null);
    const filledPains = fbs.filter((f) => f.painScore != null);
    const weekAvgPain = weekFbs.length
      ? (weekFbs.reduce((s, f) => s + Number(f.painScore), 0) / weekFbs.length).toFixed(1)
      : '未填';

    const currentRx = state.rehabWeeks.find((w) => w.isLatestActive) || state.rehabWeeks[0];

    // 默认展示实际训练记录；若用户仅设为康复目标且尚未手动切过子标签，自动突出康复追踪
    const activeTab = state.trainingTab || (state.goals.length === 1 && state.goals[0] === 'rehab' ? 'rehab' : 'history');

    const hero = document.getElementById('rcHero');
    const head = el('div', 'rcHeroHead');
    const left = el('div');
    left.append(el('span', 'rcHeroKicker', `本周训练汇总（${m.startKey.slice(5)} 至今）· 处方 ${currentRx?.version || '无'}`));
    const numRow = el('div', 'rcHeroNumRow');
    numRow.append(el('h1', 'rcBigNum', String(m.minutes)), el('span', 'rcUnit', '分钟 / 本周实际时长'));
    left.append(numRow, el('p', 'rcHeroSub', `本周 ${m.count} 次训练（覆盖 ${m.trainingDays} 天 · 跨目标共享合并计时）· ${m.fatigueLevel}`));
    head.append(left);

    const ledger = makeLedger([
      { label: '本周训练 / 天数', value: `${m.count} 次 / ${m.trainingDays} 天`, sub: `${m.countDelta >= 0 ? '+' : ''}${m.countDelta} 较上周` },
      { label: '本周完成组数', value: `${m.totalSets} 组`, sub: `估算消耗 ${m.calories} kcal` },
      { label: '本周平均 RPE', value: m.avgRpe ? m.avgRpe.toFixed(1) : '未填', sub: '仅统计已填项' },
      { label: '本周疼痛均值', value: weekAvgPain === '未填' ? '未填' : `${weekAvgPain}/10`, sub: `本周已填 ${weekFbs.length} 条 · 累计 ${filledPains.length} 条` },
    ]);

    const acts = el('div', 'rcHeroActions');
    const fbBtn = button('', 'primary', () => openRehabFeedbackSheet(app));
    fbBtn.append(icon('heart'), el('span', '', '记录康复反馈'));
    const exBtn = button('', 'frost', () => openExerciseSheet(app));
    exBtn.append(icon('dumbbell'), el('span', '', '补录运动 / 力量'));

    const subSeg = el('div', 'rcSubSeg');
    subSeg.setAttribute('role', 'tablist');
    subSeg.setAttribute('aria-label', '训练与康复子视图');
    [
      ['history', '训练历史'],
      ['rehab', '康复追踪'],
      ['insights', '训练洞察'],
    ].forEach(([tabKey, tabLabel]) => {
      const tb = button(tabLabel, '', () => {
        state.trainingTab = tabKey;
        app.renderAll();
      });
      tb.setAttribute('role', 'tab');
      tb.setAttribute('data-training-tab', tabKey);
      tb.setAttribute('aria-pressed', String(activeTab === tabKey));
      subSeg.append(tb);
    });
    acts.append(fbBtn, exBtn);
    hero.replaceChildren(head, ledger, acts, subSeg);

    const main = document.getElementById('rcMainCol');
    const side = document.getElementById('rcSideCol');

    // 子视图构造：避免三条超长流全堆在同一页，同时保留所有功能入口
    function buildRehabSection() {
      const rehabSec = el('section', 'rcSection');
      const rHead = el('div', 'sectionHead');
      const rxTools = el('div', 'rcHeadTools');
      rxTools.append(
        button('+ 记反馈', 'link', () => openRehabFeedbackSheet(app)),
        button('管理处方（档案）', 'link', () => window.TideShell.openModulePreview('profile')),
      );
      rHead.append(el('h2', '', '康复周记录与处方'), rxTools);

      const weekChips = el('div', 'tideChips scroll');
      state.rehabWeeks.forEach((wk) => {
        const c = button(`${wk.version} · ${wk.weekStart}${wk.isLatestActive ? '（最新有效）' : '（历史）'}`, 'tideChip', () => {
          state.selectedRxWeek = wk.version;
          app.renderAll();
        });
        c.setAttribute('aria-pressed', String(state.selectedRxWeek === wk.version));
        weekChips.append(c);
      });

      const viewWk = state.rehabWeeks.find((w) => w.version === state.selectedRxWeek) || state.rehabWeeks[0];
      const rxStrip = el('div', `tideStrip${viewWk?.isLatestActive ? '' : ' warn'}`);
      rxStrip.append(icon('shield'));
      const rxb = el('div', 'tideStripBody');
      rxb.append(
        el('strong', '', viewWk?.isLatestActive
          ? `最新有效处方 ${viewWk.version}（${viewWk.weekStart} · ${viewWk.clinician}）`
          : `历史处方 ${viewWk?.version}（${viewWk?.weekStart} · 只读历史快照）`),
        el('small', '', viewWk?.note || ''),
      );
      const rxActions = el('div', 'tideStripActions');
      rxActions.append(button('问 AI 康复处方', 'tideMiniBtn accent', () => {
        app.openAiContextSheet(
          `康复处方 ${viewWk?.version || 'R8'} 与疼痛反馈分析`,
          `处方版本：${viewWk?.version || 'R8'}（${viewWk?.weekStart || ''}）\n本周疼痛均值：${weekAvgPain}/10 · 累计已填 ${filledPains.length} 条\n处方原则：最新有效处方优先于旧版限制与 AI 推断。`,
          {
            topic: `康复记录与处方 ${viewWk?.version || 'R8'}`,
            dateStart: viewWk?.weekStart || m.startKey,
            dateEnd: TODAY,
            rxVersion: viewWk?.version || 'R8',
            contexts: { diet: false, training: true, weight: false, goal: true },
            prompt: `结合最新康复师处方 ${viewWk?.version || 'R8'}（${viewWk?.weekStart || ''}）及近 7 次疼痛反馈（本周均值 ${weekAvgPain}/10），评估当前康复进度与安全注意事项。`,
          },
        );
      }));
      rxStrip.append(rxb, rxActions);

      const rxList = el('div', 'rcRxGrid');
      (viewWk?.actions || []).forEach((a) => {
        const cls = a.status === 'active' ? 'ok' : a.status === 'watch' ? 'warn' : a.status === 'stopped' ? 'stop' : '';
        const card = el('div', 'rcRxCard');
        const top = el('div', 'rcItemTitleRow');
        top.append(el('strong', '', a.name), el('span', `tideBadge ${cls}`, a.label));
        card.append(top, el('span', 'rcItemMeta', `${a.spec} · 疼痛上限 ${a.painLimit}`));

        if (a.status === 'watch') {
          card.append(el('span', 'rcItemMeta', '说明：观察中动作不禁止训练，可在限痛范围内照常执行。'));
        } else if (a.status === 'stopped') {
          card.append(el('span', 'rcItemMeta rcStopText', '限制：当前阶段已明确停做，需由康复师在处方档案中复核解锁。'));
        }

        if (a.actionId) {
          const histBtn = button('查看跨周与动作历史 →', 'link', () => openActionHistorySheet(app, a.actionId));
          card.append(histBtn);
        }
        rxList.append(card);
      });

      const painPts = filledPains.slice(-8).map((f) => ({
        date: f.date,
        value: Number(f.painScore),
        display: `疼痛 ${f.painScore}/10`,
        sourceLabel: '康复反馈',
        sub: `${f.taskName} · RPE ${f.rpe ?? '未填'}/5`,
      }));
      const rpeSec = filledPains.slice(-8).map((f) => ({ value: f.rpe ?? null }));
      const painPlot = buildTimeLinePlot({
        title: `近 ${painPts.length || 0} 条已填疼痛评分与 RPE 走势`,
        points: painPts,
        unit: '/10',
        primaryLabel: '疼痛评分 (0–10)',
        secondary: rpeSec,
        secondaryLabel: '主观体感 RPE (1–5)',
        minSpan: 4,
        granularityNote: '统计范围：仅统计明确打分的反馈（未填项不计作 0）',
        emptyText: '暂无已填写分值的疼痛记录',
        selectedIndex: state.selectedPainIdx,
        onSelect: (i) => { state.selectedPainIdx = i; },
      });

      const fbList = el('div');
      fbs.slice().reverse().slice(0, 6).forEach((fb) => {
        const rpeObj = RPE_LEVELS.find((r) => r.rpe === fb.rpe);
        const row = el('div', 'rcSpineItem');
        const dc = el('div', 'rcSpineDotCol');
        dc.append(el('i', 'rcSpineDot pain'));
        const body = button('', 'rcItemBody', () => openRehabFeedbackSheet(app, fb.id));
        const tr = el('div', 'rcItemTitleRow');
        const painBadgeText = fb.painScore != null ? `疼痛 ${fb.painScore}/10` : '疼痛未填';
        const painCls = fb.painScore == null ? '' : fb.painScore >= 4 ? 'warn' : 'ok';
        tr.append(
          el('strong', '', `${fb.taskName} · ${rpeObj ? `${rpeObj.emoji} ${rpeObj.label}` : '体感未填'}`),
          el('span', `tideBadge ${painCls}`, painBadgeText),
        );
        if (fb.noIncrease) tr.append(el('span', 'tideBadge', '暂不加量'));
        if (fb.unsuitable) tr.append(el('span', 'tideBadge stop', '不适合'));
        body.append(tr, el('span', 'rcItemMeta', `${fb.date}${fb.painPart ? ` · ${fb.painPart}` : ''}${fb.note ? ` · ${fb.note}` : ''}`));
        const right = el('div', 'rcItemRight');
        const del = button('', 'rcIconBtn danger', () => confirmDeleteWithUndo(state.rehabFeedbacks, fb.id, `${fb.taskName} 反馈`));
        del.setAttribute('aria-label', `删除 ${fb.taskName} 反馈`);
        del.append(icon('trash'));
        right.append(del);
        row.append(dc, body, right);
        fbList.append(row);
      });

      rehabSec.append(rHead, weekChips, rxStrip, rxList, painPlot, fbList);
      return rehabSec;
    }

    function buildHistorySection() {
      const histSec = el('section', 'rcSection');
      const hHead = el('div', 'sectionHead');
      // 分类筛选时仅在需要看全量或单一分类时保留去重；若只看某类，允许展示归属该类且跨目标关联的训练
      const baseList = state.trainingFilter === 'all' ? sessions : allSessions();
      const filtered = baseList.filter((s) => {
        if (state.trainingFilter === 'manual') return s.source === 'manual';
        if (state.trainingFilter === 'all') return true;
        return s.kind === state.trainingFilter;
      });
      hHead.append(el('h2', '', '训练历史记录'), el('span', 'secondary', `全部历史共 ${filtered.length} 次`));

      const filterChips = el('div', 'tideChips scroll');
      [
        ['all', '全部'],
        ['rehab', '康复'],
        ['strength', '力量'],
        ['cardio', '有氧'],
        ['stretch', '拉伸'],
        ['manual', '手工补录'],
      ].forEach(([k, lbl]) => {
        const c = button(lbl, 'tideChip', () => {
          state.trainingFilter = k;
          state.trainingVisibleLimit = 18;
          app.renderAll();
        });
        c.setAttribute('aria-pressed', String(state.trainingFilter === k));
        filterChips.append(c);
      });
      histSec.append(hHead, filterChips);

      if (!filtered.length) {
        histSec.append(el('p', 'note', '该训练分类下暂无历史记录。'));
      } else {
        const visibleList = filtered.slice(0, state.trainingVisibleLimit);
        const byMonth = new Map();
        visibleList.forEach((s) => {
          const ym = s.date.slice(0, 7);
          if (!byMonth.has(ym)) byMonth.set(ym, []);
          byMonth.get(ym).push(s);
        });

        [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0])).forEach(([ym, list], idx) => {
          const uniqMonth = dedupeSessions(list);
          const totMin = Math.round(uniqMonth.reduce((sum, x) => sum + (x.duration || 0) / 60, 0));
          const det = el('details', 'rcFold');
          det.open = idx === 0;
          const summ = el('summary');
          summ.append(el('span', '', `${ym.slice(0, 4)}年${Number(ym.slice(5, 7))}月`), el('small', '', `${uniqMonth.length} 次 · ${totMin} 分钟`));
          const body = el('div', 'rcFoldBody');

          list.forEach((s) => {
            const km = KIND_META[s.kind] || KIND_META.strength;
            const row = el('div', 'rcSpineItem');
            const dc = el('div', 'rcSpineDotCol');
            dc.append(el('i', `rcSpineDot ${s.kind === 'rehab' ? 'rehab' : 'training'}`));

            const itemBtn = button('', 'rcItemBody', () => openSessionDetailSheet(app, s));
            const tr = el('div', 'rcItemTitleRow');
            tr.append(
              el('strong', '', s.name),
              el('span', `tideBadge ${km.cls}`, km.label),
            );
            if (s.source === 'manual') tr.append(el('span', 'tideBadge', '手工补录'));
            if (s.manualStop || s.skippedCount > 0 || (s.planTotal && s.planDone < s.planTotal)) {
              tr.append(el('span', 'tideBadge warn', s.skippedCount ? `部分完成 · 跳过${s.skippedCount}项` : '部分完成'));
            }
            if (s.sharedGoals?.length > 1) {
              tr.append(el('span', 'tideBadge', `共享 ${s.sharedGoals.join('+')}`));
            }

            const metaBits = [`${s.date} ${s.time}`, `${s.sets || 0} 组`, s.actions.slice(0, 3).join('、')];
            if (s.avgRpe != null) metaBits.push(`RPE ${s.avgRpe.toFixed(1)}`);
            if (s.bodyFeedback) metaBits.push(s.bodyFeedback);
            itemBtn.append(tr, el('span', 'rcItemMeta', metaBits.filter(Boolean).join(' · ')));

            const right = el('div', 'rcItemRight');
            right.append(el('span', 'rcItemVal', `${Math.round((s.duration || 0) / 60)} 分`));
            const del = button('', 'rcIconBtn danger', () => confirmDeleteWithUndo(
              s.source === 'history' ? state.workouts : state.manualExercises,
              s.id,
              `${s.date} ${s.name}`,
            ));
            del.setAttribute('aria-label', `删除 ${s.name}`);
            del.append(icon('trash'));
            right.append(del);

            row.append(dc, itemBtn, right);
            body.append(row);
          });
          det.append(summ, body);
          histSec.append(det);
        });

        if (filtered.length > state.trainingVisibleLimit) {
          histSec.append(button(`加载更多历史记录（已显示 ${visibleList.length} / ${filtered.length}）`, 'more', () => {
            state.trainingVisibleLimit += 24;
            app.renderAll();
          }));
        }
      }
      return histSec;
    }

    function buildInsightsSections() {
      const prSec = el('section', 'rcSection');
      const prs = computeStrengthPrs(app);
      const prHead = el('div', 'sectionHead');
      prHead.append(el('h2', '', '力量 PR 排行'), el('span', 'secondary', `全部历史 · ${prs.length} 个力量动作`));
      prSec.append(prHead, el('p', 'note', '仅统计力量训练负重记录（reps ≤ 12 估算 1RM）；康复动作以疼痛与控制质量评估，不套用负重 PR。'));

      if (!prs.length) {
        prSec.append(el('p', 'note', '暂无可参与 PR 排行的力量负重记录。'));
      } else {
        prs.forEach((pr, idx) => {
          const det = el('details', 'rcFold');
          det.open = idx === 0;
          const summ = el('summary');
          summ.append(el('strong', '', pr.name), el('small', '', `1RM ${pr.oneRm.toFixed(1)} kg · ${pr.maxWeight}kg × ${pr.maxReps}`));
          const body = el('div', 'rcFoldBody');
          pr.history.slice().reverse().slice(0, 4).forEach((pt) => {
            body.append(el('div', 'rcItemMeta', `${pt.date} · ${pt.weightKg} kg × ${pt.repsPerSet} 次 · 估算 1RM ${pt.oneRm.toFixed(1)} kg`));
          });
          body.append(button('查看单动作完整走势 →', 'link', () => openActionHistorySheet(app, pr.actionId)));
          det.append(summ, body);
          prSec.append(det);
        });
      }

      const actSec = el('section', 'rcSection');
      const aHead = el('div', 'sectionHead');
      aHead.append(el('h2', '', '单动作独立历史'), el('span', 'secondary', '同名动作按身份严格隔离'));
      const actGrid = el('div', 'tideChips');
      ACTION_LIBRARY.filter((a) => ['act-rdl-rehab', 'act-rdl-strength', 'act-goblet', 'act-bridge'].includes(a.actionId)).forEach((act) => {
        const b = button(`${act.name}（${act.domain === 'rehab' ? '康复' : '力量'}）`, 'tideChip', () => openActionHistorySheet(app, act.actionId));
        actGrid.append(b);
      });
      actSec.append(aHead, actGrid);

      const heatSec = el('section', 'rcSection');
      const heatHead = el('div', 'sectionHead');
      heatHead.append(el('h2', '', '26 周训练热力图（近 182 天）'), button('前往日历查看', 'link', () => app.switchLens('calendar')));
      const heatPlot = buildHeatmap({
        days: buildHeatmapDays(app),
        selectedDateKey: state.selectedHeatCell?.date || TODAY,
        onSelectDay: (d) => {
          state.selectedHeatCell = d;
          state.selectedCalDate = d.date;
          state.calMonth = d.date.slice(0, 7);
          app.renderAll();
        },
      });
      heatSec.append(heatHead, heatPlot);
      return { prSec, actSec, heatSec };
    }

    const { prSec, actSec, heatSec } = buildInsightsSections();

    if (activeTab === 'rehab') {
      main.replaceChildren(buildRehabSection());
      side.replaceChildren(actSec);
    } else if (activeTab === 'insights') {
      main.replaceChildren(prSec, heatSec);
      side.replaceChildren(actSec);
    } else {
      // 默认训练历史，侧栏精简呈现 R8 处方摘要 + 快捷切换按钮（移动端不冗余堆长列表）
      main.replaceChildren(buildHistorySection());
      const navSide = el('section', 'rcSection');
      const nHead = el('div', 'sectionHead');
      nHead.append(el('h2', '', '快捷关联入口'), el('span', 'secondary', `当前处方 ${currentRx?.version || '无'}`));
      const rxMini = el('div', 'tideStrip');
      rxMini.append(icon('shield'));
      const rmb = el('div', 'tideStripBody');
      rmb.append(
        el('strong', '', `${currentRx?.version || 'R8'} 康复处方 · ${filledPains.length} 条疼痛反馈`),
        el('small', '', `本周疼痛均值 ${weekAvgPain === '未填' ? '未填' : `${weekAvgPain}/10`}；可切换至「康复追踪」核对动作状态与停做提示。`),
      );
      const rma = el('div', 'tideStripActions');
      rma.append(button('看康复追踪', 'tideMiniBtn accent', () => { state.trainingTab = 'rehab'; app.renderAll(); }));
      rxMini.append(rmb, rma);

      const insMini = el('div', 'tideStrip');
      insMini.append(icon('bars'));
      const imb = el('div', 'tideStripBody');
      imb.append(
        el('strong', '', '力量 PR 排行 · 26 周训练热力图'),
        el('small', '', '可查看单动作跨月负荷走势及同名动作区分。'),
      );
      const ima = el('div', 'tideStripActions');
      ima.append(button('看训练洞察', 'tideMiniBtn', () => { state.trainingTab = 'insights'; app.renderAll(); }));
      insMini.append(imb, ima);

      navSide.append(nHead, rxMini, insMini);
      side.replaceChildren(navSide);
    }
  }

  /* ---------- 按训练类型差异化呈现的训练详情抽屉 ---------- */

  function openSessionDetailSheet(app, s) {
    const { sheet: sh, state } = app;
    const km = KIND_META[s.kind] || KIND_META.strength;
    const root = el('div', 'tideForm');

    const topMeta = el('div', 'rcItemTitleRow');
    topMeta.append(
      el('span', `tideBadge ${km.cls}`, km.label),
      el('span', 'tideBadge', s.source === 'manual' ? '手工补录' : '训练记录'),
    );
    if (s.rxVersion) topMeta.append(el('span', 'tideBadge ok', `依据处方 ${s.rxVersion}`));
    if (s.sharedGoals?.length > 1) topMeta.append(el('span', 'tideBadge', `共享贡献：${s.sharedGoals.join(' & ')}（时长仅计一次）`));

    const summaryLedger = app.makeLedger([
      { label: '实际日期', value: s.date, sub: s.time || '' },
      { label: '实际时长', value: `${Math.round((s.duration || 0) / 60)} 分钟`, sub: s.avgRpe != null ? `RPE ${s.avgRpe.toFixed(1)}` : '未填 RPE' },
      { label: s.kind === 'cardio' ? 'MET 估算' : '实际组数', value: s.kind === 'cardio' ? `${s.calories || 0} kcal` : `${s.sets || 0} 组`, sub: s.planTotal ? `计划 ${s.planDone}/${s.planTotal}` : '' },
    ], 3);
    root.append(topMeta, summaryLedger);

    if (s.manualStop || s.skippedCount > 0) {
      const partStrip = el('div', 'tideStrip warn');
      partStrip.append(icon('alert'));
      const pb = el('div', 'tideStripBody');
      pb.append(
        el('strong', '', `未完整完成（完成 ${s.planDone ?? '?'} / ${s.planTotal ?? '?'} 项${s.skippedCount ? ` · 跳过 ${s.skippedCount} 项` : ''}）`),
        el('small', '', s.stopReason || '本次训练存在跳过或提前停止动作，不会标记为全部完成。'),
      );
      partStrip.append(pb);
      root.append(partStrip);
    }

    if (s.kind === 'cardio') {
      const blk = el('div', 'rcReportBlock');
      blk.append(
        el('h4', '', '有氧运动明细（MET 估算口径）'),
        el('p', '', `运动类型：${s.cardio?.type || s.name} · 强度系数：${s.cardio?.met || 4.0} MET`),
        el('p', '', `距离：${s.cardio?.distanceKm != null ? `${s.cardio.distanceKm} km` : '未记录距离'} · 估算消耗：${s.calories || 0} kcal`),
        el('p', '', `校准与备注：${s.cardio?.calibrationNote || s.note || '无附加备注'}`),
      );
      root.append(blk);
    } else if (s.kind === 'rehab' || s.kind === 'stretch') {
      const blk = el('div', 'rcReportBlock');
      blk.append(el('h4', '', '康复动作、侧别、剂量与身体反馈'));
      if (s.bodyFeedback) blk.append(el('p', '', `整次反馈：${s.bodyFeedback}`));
      (s.exercises || []).forEach((ex) => {
        const row = el('div', 'rcDetailRow');
        const head = el('div', 'rcItemTitleRow');
        head.append(
          el('strong', '', ex.name),
          el('span', 'tideBadge', ex.side || '双侧'),
          el('span', `tideBadge ${ex.skipped ? 'warn' : ex.completed ? 'ok' : 'warn'}`, ex.skipped ? '已跳过' : ex.completed ? '已完成' : '部分完成'),
        );
        row.append(
          head,
          el('span', 'rcItemMeta', `实际剂量：${ex.actualDose || '-'}（目标 ${ex.targetDose || '-'}）· 疼痛：${ex.painScore != null ? `${ex.painScore}/10` : '未填'}${ex.note ? ` · ${ex.note}` : ''}`),
        );
        if (ex.actionId) {
          row.append(button(`查看「${ex.name}」康复历史 →`, 'link', () => openActionHistorySheet(app, ex.actionId)));
        }
        blk.append(row);
      });
      root.append(blk);
    } else {
      // 力量训练明细
      const blk = el('div', 'rcReportBlock');
      const totalVol = (s.exercises || []).reduce((sum, ex) => sum + Number(ex.volumeKg || (ex.sets * ex.reps * ex.weightKg) || 0), 0);
      blk.append(el('h4', '', `力量动作与训练容量（合计 ${Math.round(totalVol)} kg）`));
      (s.exercises || []).forEach((ex) => {
        const row = el('div', 'rcDetailRow');
        if (ex.weightKg != null && ex.sets != null) {
          const vol = ex.volumeKg || (ex.sets * ex.reps * ex.weightKg) || 0;
          row.append(
            el('strong', '', `${ex.name} · ${ex.weightKg} ${ex.unit || 'kg'} × ${ex.sets} 组 × ${ex.reps} 次`),
            el('span', 'rcItemMeta', `容量 ${vol} kg · RPE ${ex.rpe ?? '未填'} / RIR ${ex.rir ?? '未填'}`),
          );
        } else {
          row.append(
            el('strong', '', `${ex.name} · ${ex.side || '双侧'}（康复/稳定项）`),
            el('span', 'rcItemMeta', `实际剂量：${ex.actualDose || '-'}（目标 ${ex.targetDose || '-'}）· 疼痛 ${ex.painScore != null ? `${ex.painScore}/10` : '未填'}${ex.note ? ` · ${ex.note}` : ''}`),
          );
        }
        if (ex.actionId) {
          row.append(button(`查看「${ex.name}」历史 →`, 'link', () => openActionHistorySheet(app, ex.actionId)));
        }
        blk.append(row);
      });
      root.append(blk);
    }

    root.append(
      button('在 AI Coach 中复盘本次训练', 'frost', () => {
        app.openAiContextSheet(
          `训练复盘 · ${s.name}`,
          `日期：${s.date} ${s.time || ''} · 时长 ${Math.round((s.duration || 0) / 60)} 分钟\n类型：${km.label}${s.rxVersion ? ` · 处方 ${s.rxVersion}` : ''}${s.bodyFeedback ? `\n反馈：${s.bodyFeedback}` : ''}`,
          {
            topic: `训练记录复盘 · ${s.name}`,
            dateStart: s.date,
            dateEnd: s.date,
            recordId: s.sessionId || s.id,
            rxVersion: s.rxVersion || '',
            contexts: { diet: false, training: true, weight: false, goal: true },
            prompt: `请复盘我在 ${s.date} 的「${s.name}」训练记录（${Math.round((s.duration || 0) / 60)} 分钟${s.rxVersion ? `，依据处方 ${s.rxVersion}` : ''}），并指出下一阶段注意点。`,
          },
        );
      }),
      button('查看当天完整日历档案', 'frost', () => {
        sh.dismiss();
        state.selectedCalDate = s.date;
        state.calMonth = s.date.slice(0, 7);
        app.switchLens('calendar');
      }),
    );
    sh.present(s.name, root);
  }

  /* ---------- 单动作独立历史抽屉（按 actionId 严格隔离同名动作） ---------- */

  function openActionHistorySheet(app, actionId) {
    const { state, active, sheet: sh } = app;
    const def = ACTION_LIBRARY.find((a) => a.actionId === actionId) || { actionId, name: actionId, domain: 'strength', defaultSide: '双侧' };
    let rangeDays = 90;
    let metricMode = def.domain === 'rehab' ? 'pain' : 'weight';

    const root = el('div', 'tideForm');
    const idStrip = el('div', 'tideStrip');
    idStrip.append(icon(def.domain === 'rehab' ? 'shield' : 'dumbbell'));
    const ib = el('div', 'tideStripBody');
    ib.append(
      el('strong', '', `${def.name} · ${def.domain === 'rehab' ? '康复动作身份' : '力量动作身份'}`),
      el('small', '', `唯一标识 ${def.actionId}${def.prescriptionActionId ? ` / 处方ID ${def.prescriptionActionId}` : ''} · ${def.defaultSide}（不混淆同名不同域动作）`),
    );
    idStrip.append(ib);

    const rangeBar = el('div', 'tideChips');
    const bodyHost = el('div', 'tideForm');

    function collectEntries() {
      const cutoff = addDays(TODAY, -rangeDays);
      const rows = [];
      active(state.workouts).forEach((w) => {
        if (w.date < cutoff) return;
        (w.exercises || []).forEach((ex) => {
          if (ex.actionId === actionId) {
            rows.push({
              date: w.date,
              sessionName: w.name,
              rxVersion: w.rxVersion,
              weightKg: Number(ex.weightKg || 0),
              reps: Number(ex.reps || 0),
              sets: Number(ex.sets || 0),
              volumeKg: Number(ex.volumeKg || (ex.sets * ex.reps * ex.weightKg) || 0),
              actualDose: ex.actualDose || `${ex.sets}×${ex.reps}`,
              painScore: ex.painScore ?? null,
              rpe: ex.rpe ?? w.avgRpe ?? null,
              skipped: Boolean(ex.skipped),
              note: ex.note || '',
            });
          }
        });
      });
      if (def.domain === 'strength') {
        active(state.manualExercises).forEach((m) => {
          if (m.date < cutoff || m.actionId !== actionId) return;
          rows.push({
            date: m.date,
            sessionName: '手工补录力量',
            weightKg: Number(m.weightKg || 0),
            reps: Number(m.repsPerSet || 0),
            sets: Number(m.sets || 0),
            volumeKg: Number(m.weightKg * m.sets * m.repsPerSet || 0),
            actualDose: `${m.sets} 组 × ${m.repsPerSet} 次`,
            painScore: null,
            rpe: m.rpe ?? null,
            skipped: false,
            note: m.note || '',
          });
        });
      }
      return rows.sort((a, b) => a.date.localeCompare(b.date));
    }

    function paint() {
      bodyHost.replaceChildren();
      const rows = collectEntries();

      if (def.domain === 'strength') {
        const mTabs = el('div', 'rcModeTabs');
        [['weight', '负重 kg'], ['reps', '次数'], ['volume', '容量 kg']].forEach(([mKey, lbl]) => {
          const b = button(lbl, '', () => { metricMode = mKey; paint(); });
          b.setAttribute('aria-pressed', String(metricMode === mKey));
          mTabs.append(b);
        });
        bodyHost.append(mTabs);

        const pts = rows.map((r) => ({
          date: r.date,
          value: metricMode === 'weight' ? r.weightKg : metricMode === 'reps' ? r.reps : r.volumeKg,
          display: metricMode === 'weight' ? `${r.weightKg} kg` : metricMode === 'reps' ? `${r.reps} 次` : `${r.volumeKg} kg`,
          sub: `${r.sets}×${r.reps} · ${r.sessionName}`,
        }));
        bodyHost.append(buildTimeLinePlot({
          title: `${def.name}（力量）长期变化`,
          points: pts,
          unit: metricMode === 'reps' ? ' 次' : ' kg',
          primaryLabel: metricMode === 'weight' ? '负重' : metricMode === 'reps' ? '每组次数' : '总容量',
          enableZoom: false,
        }));
      } else {
        const rxHistory = state.rehabWeeks
          .map((wk) => {
            const match = wk.actions.find((a) => a.actionId === actionId || a.prescriptionActionId === def.prescriptionActionId);
            return match ? { week: wk.version, date: wk.weekStart, ...match } : null;
          })
          .filter(Boolean);
        if (rxHistory.length) {
          const rxBox = el('div', 'rcReportBlock');
          rxBox.append(el('h4', '', '跨周处方演进轨迹'));
          rxHistory.forEach((item) => {
            rxBox.append(el('div', 'rcItemMeta', `${item.week} (${item.date}) · ${item.label} · ${item.spec}`));
          });
          bodyHost.append(rxBox);
        }

        const painPts = rows.filter((r) => r.painScore != null).map((r) => ({
          date: r.date,
          value: r.painScore,
          display: `疼痛 ${r.painScore}/10`,
          sub: `${r.actualDose} (${r.rxVersion || '训练'})`,
        }));
        bodyHost.append(buildTimeLinePlot({
          title: `${def.name}（康复）疼痛与耐受曲线`,
          points: painPts,
          unit: '/10',
          primaryLabel: '动作疼痛评分',
          minSpan: 4,
          enableZoom: false,
        }));
      }

      const listBlk = el('div', 'rcDayGroup');
      listBlk.append(el('div', 'rcDayLabel', `明细记录（共 ${rows.length} 次）`));
      rows.slice().reverse().slice(0, 12).forEach((r) => {
        const line = def.domain === 'strength'
          ? `${r.date} · ${r.weightKg}kg × ${r.sets}组×${r.reps}次（容量 ${r.volumeKg}kg）`
          : `${r.date} · ${r.actualDose} · ${r.skipped ? '跳过' : '完成'} · 疼痛 ${r.painScore != null ? `${r.painScore}/10` : '未填'}${r.note ? ` · ${r.note}` : ''}`;
        listBlk.append(el('div', 'rcItemMeta', line));
      });
      bodyHost.append(listBlk);
    }

    [[30, '近 30 天'], [90, '近 90 天'], [365, '近 1 年']].forEach(([d, lbl]) => {
      const b = button(lbl, 'tideChip', () => {
        rangeDays = d;
        [...rangeBar.children].forEach((c, idx) => c.setAttribute('aria-pressed', String([30, 90, 365][idx] === rangeDays)));
        paint();
      });
      b.setAttribute('aria-pressed', String(d === rangeDays));
      rangeBar.append(b);
    });

    paint();
    root.append(idStrip, rangeBar, bodyHost);
    sh.present(`单动作历史 · ${def.name}`, root);
  }

  /* ---------- 手工补录运动 / 力量训练抽屉 ---------- */

  function openExerciseSheet(app, presetDate = null) {
    const { state, latestWeight, notify: ntf, sheet: sh, nextId, renderAll } = app;
    const root = el('div', 'tideForm');
    const targetDate = presetDate || state.selectedDate || TODAY;

    if (targetDate !== TODAY) {
      const notice = el('div', 'tideStrip');
      notice.append(icon('calendar'));
      const nb = el('div', 'tideStripBody');
      nb.append(el('strong', '', `补录到历史日期 ${targetDate}`), el('small', '', '原型扩展 · 待确认（生产当前默认补录至今天）。'));
      notice.append(nb);
      root.append(notice);
    }

    const typeSel = el('select', 'tideSelect');
    Object.entries(CARDIO_MET).forEach(([k, [lbl, met]]) => {
      const opt = el('option', '', `${lbl} (${met} MET)`);
      opt.value = k;
      typeSel.append(opt);
    });
    typeSel.value = 'strength';

    const strengthActSel = el('select', 'tideSelect');
    ACTION_LIBRARY.filter((a) => a.domain === 'strength').forEach((a) => {
      const opt = el('option', '', `${a.name}（力量 · ${a.actionId}）`);
      opt.value = a.actionId;
      strengthActSel.append(opt);
    });

    const nameInp = el('input', 'tideInput'); nameInp.value = '高脚杯深蹲';
    const minInp = el('input', 'tideInput'); minInp.type = 'number'; minInp.inputMode = 'numeric'; minInp.value = '18';
    const wInp = el('input', 'tideInput'); wInp.type = 'number'; wInp.step = '0.5'; wInp.inputMode = 'decimal'; wInp.value = '18';
    const setsInp = el('input', 'tideInput'); setsInp.type = 'number'; setsInp.inputMode = 'numeric'; setsInp.value = '3';
    const repsInp = el('input', 'tideInput'); repsInp.type = 'number'; repsInp.inputMode = 'numeric'; repsInp.value = '10';
    const rpeInp = el('input', 'tideInput'); rpeInp.type = 'number'; rpeInp.step = '0.5'; rpeInp.placeholder = '选填 1-10';
    const distInp = el('input', 'tideInput'); distInp.type = 'number'; distInp.step = '0.1'; distInp.placeholder = '选填 km';
    const noteInp = el('input', 'tideInput'); noteInp.placeholder = '备注（可选）';

    const strengthBox = el('div', 'tideForm');
    const cardioBox = el('div', 'tideGrid2');

    const mk = (lbl, node) => { const lb = el('label', 'tideField'); lb.append(lbl, node); return lb; };
    const strengthGrid = el('div', 'tideGrid2');
    strengthGrid.append(mk('负重 (kg)', wInp), mk('实际组数', setsInp), mk('每组次数', repsInp), mk('RPE (选填)', rpeInp));
    strengthBox.append(mk('关联力量动作库', strengthActSel), strengthGrid);
    cardioBox.append(mk('距离 km（选填）', distInp));

    strengthActSel.onchange = () => {
      const act = ACTION_LIBRARY.find((a) => a.actionId === strengthActSel.value);
      if (act) nameInp.value = act.name;
    };

    function syncVis() {
      const isStr = typeSel.value === 'strength';
      strengthBox.hidden = !isStr;
      cardioBox.hidden = isStr;
      if (!isStr) nameInp.value = CARDIO_MET[typeSel.value]?.[0] || '有氧运动';
      else nameInp.value = ACTION_LIBRARY.find((a) => a.actionId === strengthActSel.value)?.name || '高脚杯深蹲';
    }
    typeSel.onchange = syncVis;
    syncVis();

    const gTop = el('div', 'tideGrid2');
    gTop.append(mk('运动类型', typeSel), mk('项目 / 动作名称', nameInp), mk('实际时长 (分钟)', minInp), mk('备注', noteInp));

    const libChk = el('label', 'tideCheck');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = true;
    libChk.append(cb, el('span', '', '记住到我的动作库（用于下次快速带入）'));

    root.append(gTop, strengthBox, cardioBox, libChk, sh.action('保存补录记录', () => {
      const mins = Math.max(1, Number(minInp.value || 15));
      const bw = latestWeight()?.weight || 65;
      const met = CARDIO_MET[typeSel.value]?.[1] || 4.0;
      const kcal = Math.round(met * bw * (mins / 60));
      const isStr = typeSel.value === 'strength';
      const ex = {
        id: nextId('ex'),
        date: targetDate,
        time: '17:40',
        type: typeSel.value,
        actionId: isStr ? strengthActSel.value : null,
        name: nameInp.value.trim() || CARDIO_MET[typeSel.value][0],
        weightKg: isStr ? Number(wInp.value || 0) : 0,
        sets: isStr ? Number(setsInp.value || 0) : 0,
        repsPerSet: isStr ? Number(repsInp.value || 0) : 0,
        rpe: isStr && rpeInp.value !== '' ? Number(rpeInp.value) : null,
        distanceKm: !isStr && distInp.value !== '' ? Number(distInp.value) : null,
        minutes: mins,
        calories: kcal,
        note: noteInp.value.trim(),
        deleted: false,
      };
      state.manualExercises.push(ex);
      sh.dismiss(`已补录「${ex.name}」${mins} 分钟（MET 估算 ${kcal} kcal）`);
      renderAll();
    }));
    sh.present('补录运动 / 力量训练', root);
  }

  /* ---------- 康复反馈记录抽屉（明确区分 0 分与未填写） ---------- */

  function openRehabFeedbackSheet(app, existingId = null) {
    const { state, sheet: sh, nextId, renderAll } = app;
    const existing = existingId ? state.rehabFeedbacks.find((f) => f.id === existingId) : null;
    let selectedRpe = existing?.rpe ?? null;
    const root = el('div', 'tideForm');

    const taskSel = el('select', 'tideSelect');
    ACTION_LIBRARY.forEach((a) => {
      const opt = el('option', '', `${a.name}（${a.domain === 'rehab' ? '康复' : a.domain === 'strength' ? '力量' : '拉伸'}）`);
      opt.value = a.actionId;
      opt.selected = existing ? existing.actionId === a.actionId || existing.taskName === a.name : a.actionId === 'act-bridge';
      taskSel.append(opt);
    });

    const rpeGrid = el('div', 'rcRpeGrid');
    RPE_LEVELS.forEach((item) => {
      const b = button('', 'rcRpeBtn', () => {
        selectedRpe = selectedRpe === item.rpe ? null : item.rpe;
        [...rpeGrid.children].forEach((c, i) => c.setAttribute('aria-pressed', String(RPE_LEVELS[i].rpe === selectedRpe)));
      });
      b.setAttribute('aria-pressed', String(item.rpe === selectedRpe));
      b.append(el('span', '', item.emoji), el('strong', '', item.label));
      rpeGrid.append(b);
    });

    const painSel = el('select', 'tideSelect');
    const unsetOpt = el('option', '', '未填写（不记为 0）');
    unsetOpt.value = '';
    unsetOpt.selected = existing ? existing.painScore == null : false;
    painSel.append(unsetOpt);
    for (let p = 0; p <= 10; p += 1) {
      const opt = el('option', '', `${p}/10${p === 0 ? '（明确无痛）' : ''}`);
      opt.value = String(p);
      opt.selected = existing ? existing.painScore === p : p === 2;
      painSel.append(opt);
    }

    const partInp = el('input', 'tideInput'); partInp.value = existing?.painPart || '右膝髌周';
    const noteInp = el('input', 'tideInput'); noteInp.value = existing?.note || ''; noteInp.placeholder = '角度控制、肿胀或恢复备注';

    const chkWrap = el('div', 'rcChecks');
    const flags = {
      wantsContinue: existing ? existing.wantsContinue : true,
      noIncrease: existing ? existing.noIncrease : false,
      keepNextTime: existing ? existing.keepNextTime : true,
      unsuitable: existing ? existing.unsuitable : false,
    };
    [
      ['wantsContinue', '还想继续此动作'],
      ['noIncrease', '暂不再加量'],
      ['keepNextTime', '下次保持剂量'],
      ['unsuitable', '不适合（建议替换）'],
    ].forEach(([key, label]) => {
      const lb = el('label');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = flags[key];
      cb.onchange = () => { flags[key] = cb.checked; };
      lb.append(cb, label);
      chkWrap.append(lb);
    });

    const g2 = el('div', 'tideGrid2');
    const f1 = el('label', 'tideField'); f1.append('疼痛评分 (0–10 / 未填)', painSel);
    const f2 = el('label', 'tideField'); f2.append('疼痛部位', partInp);
    g2.append(f1, f2);
    const fTask = el('label', 'tideField'); fTask.append('关联动作', taskSel);
    const fNote = el('label', 'tideField'); fNote.append('体感备注', noteInp);

    root.append(fTask, el('span', 'tideField', '主观体感等级（可留空不填）'), rpeGrid, g2, chkWrap, fNote, sh.action(existing ? '更新反馈' : '保存康复反馈', () => {
      const act = ACTION_LIBRARY.find((a) => a.actionId === taskSel.value);
      const painVal = painSel.value === '' ? null : Number(painSel.value);
      const payload = {
        date: existing?.date || state.selectedDate || TODAY,
        time: existing?.time || '17:35',
        actionId: act?.actionId || null,
        taskName: act?.name || '康复动作',
        rpe: selectedRpe,
        painScore: painVal,
        painPart: partInp.value.trim(),
        ...flags,
        note: noteInp.value.trim(),
        deleted: false,
      };
      if (existing) Object.assign(existing, payload);
      else state.rehabFeedbacks.push({ id: nextId('rf'), ...payload });
      sh.dismiss(`已保存「${payload.taskName}」反馈 · 疼痛 ${painVal != null ? `${painVal}/10` : '未填'}`);
      renderAll();
    }));
    sh.present(existing ? '编辑康复反馈' : '记录康复反馈', root);
  }

  window.RecordsTraining = {
    render,
    openSessionDetailSheet,
    openActionHistorySheet,
    openExerciseSheet,
    openRehabFeedbackSheet,
    computeStrengthPrs,
  };
})();
