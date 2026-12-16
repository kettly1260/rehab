/* Tide Records 健康日历模块（Calendar）：
   - 月历视图（月份切换、年份/月份跳转支持跨年与闰年29天、返回今天、类型筛选）
   - 移动端单元格整洁（仅保留非纯颜色的语义小标记与溢出计数，不堆文字墙）
   - 单日完整档案（训练列表支持多项折叠展开、饮食、体重、计划任务、康复反馈）
   - 严格区分：已完成训练 / 未完成计划 / 休息日 / 无记录（无记录≠失败，也不代表 0 kcal）
   - 跨视图深链接保留选中日期、月份与滚动位置，浏览器返回自动恢复 */
(() => {
  'use strict';

  const { el, button, icon, sheet } = window.TideShell;
  const { TODAY, MEAL_META, RPE_LEVELS } = window.RecordsFixtures;

  function render(app) {
    const { state, active, dayFoods, foodSummary, allSessions, dedupeSessions, makeLedger } = app;
    const [yr, mo] = state.calMonth.split('-').map(Number);
    const monthPrefix = state.calMonth;
    const allSes = dedupeSessions(allSessions());

    const activeDays = new Set([
      ...allSes.filter((w) => w.date.startsWith(monthPrefix)).map((w) => w.date),
      ...active(state.foods).filter((f) => f.date.startsWith(monthPrefix)).map((f) => f.date),
      ...active(state.weights).filter((w) => w.date.startsWith(monthPrefix)).map((w) => w.date),
      ...active(state.rehabFeedbacks).filter((r) => r.date.startsWith(monthPrefix)).map((r) => r.date),
    ]);

    const hero = document.getElementById('rcHero');
    const topBar = el('div', 'rcCalTopBar');
    const titleGrp = el('div', 'rcHeroNumRow');
    titleGrp.append(el('h1', 'rcBigNum', `${yr}年${mo}月`), el('span', 'rcUnit', `${activeDays.size} 天有记录 · 选中 ${state.selectedCalDate.slice(5)}`));

    const shiftPill = el('div', 'rcPeriodPill');
    shiftPill.append(
      button('上月', '', () => shiftCalMonth(app, -1)),
      button('今天', '', () => {
        state.calMonth = TODAY.slice(0, 7);
        state.selectedCalDate = TODAY;
        state.selectedDate = TODAY;
        app.renderAll();
      }),
      button('下月', '', () => shiftCalMonth(app, 1)),
    );
    topBar.append(titleGrp, shiftPill);

    // 合并月历跳转与记录类型筛选，保持紧凑让 7 列月历直接进入首屏
    const monthQuickBar = el('div', 'rcHeadTools');
    const monthJump = el('select', 'tideSelect rcCompactSelect');
    monthJump.setAttribute('aria-label', '快速跳转年月');
    [
      ['2026-12', '2026年12月'],
      ['2026-11', '2026年11月'],
      ['2026-02', '2026年02月（平年28天）'],
      ['2026-01', '2026年01月（跨年）'],
      ['2025-12', '2025年12月（跨年）'],
      ['2024-02', '2024年02月（闰年29天）'],
    ].forEach(([ym, lbl]) => {
      const opt = el('option', '', lbl);
      opt.value = ym;
      opt.selected = state.calMonth === ym;
      monthJump.append(opt);
    });
    if (![...monthJump.options].some((o) => o.value === state.calMonth)) {
      const customOpt = el('option', '', `${yr}年${String(mo).padStart(2, '0')}月`);
      customOpt.value = state.calMonth;
      customOpt.selected = true;
      monthJump.prepend(customOpt);
    }
    monthJump.onchange = () => {
      state.calMonth = monthJump.value;
      if (!state.selectedCalDate.startsWith(state.calMonth)) {
        state.selectedCalDate = `${state.calMonth}-01`;
        state.selectedDate = state.selectedCalDate;
      }
      app.renderAll();
    };

    const filterChips = el('div', 'tideChips scroll');
    [['all', '全部标记'], ['training', '训练 ■'], ['diet', '饮食 ●'], ['weight', '体重 ◆'], ['rehab', '康复 +']].forEach(([k, lbl]) => {
      const c = button(lbl, 'tideChip', () => {
        state.calFilter = k;
        app.renderAll();
      });
      c.setAttribute('aria-pressed', String(state.calFilter === k));
      filterChips.append(c);
    });
    monthQuickBar.append(monthJump, filterChips);

    hero.replaceChildren(topBar, monthQuickBar);

    // Main col: 7 列月历格栅（保持移动端精简，非纯色图形区分）
    const main = document.getElementById('rcMainCol');
    const calSec = el('section', 'rcSection');
    const wkHead = el('div', 'rcCalWeekdays');
    ['一', '二', '三', '四', '五', '六', '日'].forEach((w) => wkHead.append(el('span', '', w)));

    const first = new Date(yr, mo - 1, 1);
    const daysInMonth = new Date(yr, mo, 0).getDate();
    const leading = (first.getDay() + 6) % 7;

    const calGrid = el('div', 'rcCalGrid');
    for (let i = 0; i < leading; i += 1) calGrid.append(el('div', 'rcCalCell empty'));

    for (let d = 1; d <= daysInMonth; d += 1) {
      const key = `${yr}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const daySes = allSes.filter((s) => s.date === key);
      const hasTr = daySes.length > 0;
      const hasDi = dayFoods(key).length > 0;
      const hasWt = active(state.weights).some((w) => w.date === key);
      const hasRh = active(state.rehabFeedbacks).some((r) => r.date === key);
      const planInfo = state.dailyPlans[key];
      const mins = Math.round(daySes.reduce((sum, s) => sum + (s.duration || 0) / 60, 0));

      const cell = button('', `rcCalCell${key === TODAY ? ' is-today' : ''}${state.selectedCalDate === key ? ' selected' : ''}${planInfo?.restDay ? ' is-rest' : ''}`, () => {
        state.selectedCalDate = key;
        state.selectedDate = key;
        app.renderAll();
      });
      cell.setAttribute('aria-label', `${key}${hasTr ? ` 训练${daySes.length}项 ${mins}分钟` : ''}${hasDi ? ' 有饮食' : ''}${hasWt ? ' 有体重' : ''}${hasRh ? ' 有康复' : ''}${planInfo?.restDay ? ' 休息日' : ''}`);
      cell.append(el('span', 'rcCalDayNum', String(d)));

      const marks = el('div', 'rcCalMarks');
      const show = (type) => state.calFilter === 'all' || state.calFilter === type;
      if (show('training') && hasTr) marks.append(el('i', 'rcMark tr')); // 方形
      if (show('diet') && hasDi) marks.append(el('i', 'rcMark di'));     // 圆形
      if (show('weight') && hasWt) marks.append(el('i', 'rcMark wt'));   // 菱形
      if (show('rehab') && hasRh) marks.append(el('i', 'rcMark rh'));    // 十字/加号框
      cell.append(marks);

      const footText = daySes.length > 1
        ? `${daySes.length}次·${mins}′`
        : mins
          ? `${mins}分`
          : planInfo?.restDay
            ? '休'
            : '';
      cell.append(el('small', 'rcCalFoot', footText));
      calGrid.append(cell);
    }

    const legend = el('div', 'rcLegend');
    [
      ['tr', '训练（方形）'],
      ['di', '饮食（圆形）'],
      ['wt', '体重（菱形）'],
      ['rh', '康复反馈（描边方点）'],
    ].forEach(([cls, lbl]) => {
      const s = el('span');
      s.append(el('i', `rcMark ${cls}`), lbl);
      legend.append(s);
    });

    calSec.append(wkHead, calGrid, legend);
    main.replaceChildren(calSec);

    // Side col: 单日完整档案（Day Dossier）
    const side = document.getElementById('rcSideCol');
    const dosSec = el('section', 'rcSection');
    const date = state.selectedCalDate;
    const dayWorkouts = allSes.filter((s) => s.date === date);
    const dayFoodList = dayFoods(date);
    const daySum = foodSummary(date);
    const dayWt = active(state.weights).find((w) => w.date === date);
    const dayFbs = active(state.rehabFeedbacks).filter((r) => r.date === date);
    const planObj = state.dailyPlans[date] || null;
    const totMin = Math.round(dayWorkouts.reduce((s, w) => s + (w.duration || 0) / 60, 0));

    let dayStatusText = '无记录';
    let dayStatusCls = '';
    if (planObj?.restDay && !dayWorkouts.length) {
      dayStatusText = '休息日';
      dayStatusCls = 'ok';
    } else if (dayWorkouts.length) {
      const anyPartial = dayWorkouts.some((w) => w.manualStop || w.skippedCount > 0 || (w.planTotal && w.planDone < w.planTotal));
      dayStatusText = anyPartial ? '已完成部分训练' : '已完成训练';
      dayStatusCls = anyPartial ? 'warn' : 'ok';
    } else if (planObj?.tasks?.some((t) => t.status !== 'done')) {
      dayStatusText = '未完成计划';
      dayStatusCls = 'warn';
    }

    const dHead = el('div', 'sectionHead');
    const titleWrap = el('div', 'rcItemTitleRow');
    titleWrap.append(el('h2', '', `${date} 档案`), el('span', `tideBadge ${dayStatusCls}`, dayStatusText));
    dHead.append(titleWrap);

    dosSec.append(
      dHead,
      makeLedger([
        { label: '实际训练', value: dayWorkouts.length ? `${dayWorkouts.length} 次 / ${totMin} 分` : '无训练', sub: planObj?.restDay ? '当日为休息日' : dayWorkouts.length ? '点击下方查看详情' : '当天暂无训练记录' },
        { label: '饮食摄入', value: dayFoodList.length ? `${Math.round(daySum.cal)} kcal` : '未记录', sub: dayFoodList.length ? `P${daySum.pro.toFixed(0)} C${daySum.carb.toFixed(0)} F${daySum.fat.toFixed(0)}` : '当天尚未录入饮食' },
        { label: '当日体重', value: dayWt ? `${dayWt.weight.toFixed(2)} kg` : '未测量', sub: dayWt?.source === 'mi-scale' ? '小米蓝牙秤' : dayWt ? '手动录入' : '暂无测量' },
      ], 3),
    );

    if (!dayWorkouts.length && !dayFoodList.length && !dayWt && !dayFbs.length && !planObj) {
      const emptyBox = el('div', 'tideStrip');
      emptyBox.append(icon('info'));
      const eb = el('div', 'tideStripBody');
      eb.append(
        el('strong', '', `${date} 当天暂无记录`),
        el('small', '', '无记录不代表训练失败，也不代表当日摄入为 0 kcal。可补录历史体重（生产支持），或体验饮食/运动历史日期补录（原型扩展）。'),
      );
      emptyBox.append(eb);
      dosSec.append(emptyBox);
    }

    if (planObj) {
      const blk = el('div', 'rcDayGroup');
      blk.append(el('div', 'rcDayLabel', planObj.restDay ? '当日计划状态：休息日' : '计划任务与完成情况'));
      if (planObj.restDay) {
        blk.append(el('div', 'rcItemMeta', '已安排为恢复休息日，无待完成训练任务，不记为未达标。'));
      } else {
        planObj.tasks.forEach((t) => {
          const stText = t.status === 'done' ? '已完成' : t.status === 'in-progress' ? `进行中 (${t.done}/${t.total})` : '未完成计划';
          blk.append(el('div', 'rcItemMeta', `· ${t.name} — ${stText}`));
        });
      }
      dosSec.append(blk);
    }

    if (dayWorkouts.length) {
      const blk = el('div', 'rcDayGroup');
      blk.append(el('div', 'rcDayLabel', `实际训练 (${dayWorkouts.length} 项)`));
      const renderWorkoutRow = (w) => {
        const b = button('', 'rcCompactRow', () => {
          app.pushNavCheckpoint();
          window.RecordsTraining.openSessionDetailSheet(app, w);
        });
        b.append(
          el('strong', '', w.name),
          el('span', 'rcItemMeta', `${Math.round((w.duration || 0) / 60)} 分钟${w.avgRpe != null ? ` · RPE ${w.avgRpe.toFixed(1)}` : ''}`),
          icon('right'),
        );
        return b;
      };
      if (dayWorkouts.length > 1) {
        const det = el('details', 'rcFold');
        const summ = el('summary');
        summ.append(el('span', '', `共 ${dayWorkouts.length} 次训练 · 合计 ${totMin} 分钟`), el('small', '', '点击展开明细'));
        const fBody = el('div', 'rcFoldBody');
        dayWorkouts.forEach((w) => fBody.append(renderWorkoutRow(w)));
        det.append(summ, fBody);
        blk.append(det);
      } else {
        blk.append(renderWorkoutRow(dayWorkouts[0]));
      }
      dosSec.append(blk);
    }

    if (dayFoodList.length) {
      const blk = el('div', 'rcDayGroup');
      const fHead = el('div', 'rcDayLabel');
      fHead.append(
        el('span', '', `饮食 (${dayFoodList.length} 项 · ${Math.round(daySum.cal)} kcal)`),
        button('去饮食视图编辑 →', 'link', () => {
          app.pushNavCheckpoint();
          state.selectedDate = date;
          app.switchLens('diet');
        }),
      );
      blk.append(fHead);
      dayFoodList.forEach((f) => {
        blk.append(el('div', 'rcItemMeta', `· [${MEAL_META[f.meal]}] ${f.name} ${f.grams}g｜${Math.round(f.cal)} kcal`));
      });
      dosSec.append(blk);
    }

    if (dayWt) {
      const blk = el('div', 'rcDayGroup');
      const wHead = el('div', 'rcDayLabel');
      wHead.append(
        el('span', '', `体重：${dayWt.weight.toFixed(2)} kg`),
        button('去体重趋势 →', 'link', () => {
          app.pushNavCheckpoint();
          app.switchLens('weight');
        }),
      );
      blk.append(wHead);
      if (dayWt.note) blk.append(el('div', 'rcItemMeta', `备注：${dayWt.note}`));
      dosSec.append(blk);
    }

    if (dayFbs.length) {
      const blk = el('div', 'rcDayGroup');
      blk.append(el('div', 'rcDayLabel', `康复与身体反馈 (${dayFbs.length})`));
      dayFbs.forEach((fb) => {
        const rpeObj = RPE_LEVELS.find((r) => r.rpe === fb.rpe);
        blk.append(el('div', 'rcItemMeta', `· ${fb.taskName}｜${rpeObj?.label || '体感未填'} · 疼痛 ${fb.painScore != null ? `${fb.painScore}/10` : '未填'}${fb.note ? ` · ${fb.note}` : ''}`));
      });
      dosSec.append(blk);
    }

    // 快捷跳转与补录操作
    const dosActions = el('div', 'rcHeroActions');
    dosActions.append(
      button('补录当日体重', 'tideMiniBtn accent', () => {
        state.selectedDate = date;
        window.RecordsWeight.openWeightSheet(app, false);
      }),
      button('补录饮食（原型扩展）', 'tideMiniBtn', () => {
        state.selectedDate = date;
        window.RecordsDiet.openDietSheet(app, 'manual', 'lunch');
      }),
      button('补录运动（原型扩展）', 'tideMiniBtn', () => {
        window.RecordsTraining.openExerciseSheet(app, date);
      }),
    );
    dosSec.append(dosActions);
    side.replaceChildren(dosSec);
  }

  function shiftCalMonth(app, delta) {
    const [yr, mo] = app.state.calMonth.split('-').map(Number);
    const d = new Date(yr, mo - 1 + delta, 1);
    app.state.calMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!app.state.selectedCalDate.startsWith(app.state.calMonth)) {
      app.state.selectedCalDate = `${app.state.calMonth}-01`;
      app.state.selectedDate = app.state.selectedCalDate;
    }
    app.renderAll();
  }

  window.RecordsCalendar = {
    render,
    shiftCalMonth,
  };
})();
