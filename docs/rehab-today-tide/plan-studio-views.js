/* Rehab Tide Phase 05 — Plan Studio 五大核心视图渲染与交互抽屉 */
(() => {
  'use strict';

  const S = window.TideShell;
  const E = window.PlanStudioEngine;

  const DOMAIN_LABEL = {
    rehab: '康复',
    strength: '力量',
    fatloss: '有氧减脂',
    stretch: '柔韧放松',
  };

  const RX_STATUS_META = {
    progressed: { label: '已进阶', tone: 'rehab' },
    continued: { label: '继续执行', tone: 'ok' },
    new: { label: '本周新增', tone: 'rehab' },
    watch: { label: '观察中（不自动加量）', tone: 'warn' },
    stopped: { label: '明确停做', tone: 'danger' },
    needs_review: { label: '待人工核对', tone: 'warn' },
  };

  const REVIEW_STATUS_META = {
    pending: { label: '待审阅', tone: 'accent' },
    accepted: { label: '已接受（未应用）', tone: 'ok' },
    rejected: { label: '已拒绝', tone: '' },
    blocked: { label: '已阻止', tone: 'danger' },
    needs_confirm: { label: '需要确认', tone: 'warn' },
    applied: { label: '已应用', tone: 'ok' },
    undone: { label: '已撤销', tone: '' },
    expired: { label: '已过期（需核对）', tone: 'warn' },
  };

  function badge(text, tone = '') {
    return S.el('span', `psBadge${tone ? ` ${tone}` : ''}`, text);
  }

  function formatDoseLine(task) {
    const d = task?.dose;
    if (!d || typeof d !== 'object') return '缺失剂量 · 待确认';
    if (task.rxStatus === 'stopped' || task.hardStopped) return '0 组（明确停做）';
    const evalRes = S.doseContract?.evaluateDose?.(d, task.rxStatus || task.status);
    if (evalRes && !evalRes.complete) {
      return `待确认（缺：${evalRes.missingFields.map((f) => ({ sets: '组数', reps: '次数', work: '时长', repDurationSec: '单次时长', holdSec: '保持秒数', manual_review: '人工核对' }[f] || f)).join('、')}）`;
    }
    const mode = String(d.mode || 'reps');
    const isHold = mode === 'hold' || mode === 'alt-hold' || mode === 'timed-set';
    const valTxt = isHold
      ? `${d.setDurationSec ?? d.holdSec ?? d.work} 秒`
      : `${d.reps} 次`;
    const altTxt = mode.startsWith('alt') || String(d.side || '').includes('交替') ? ' · 交替' : '';
    const loadTxt = d.loadKg ? ` · ${d.loadKg}kg` : '';
    const restTxt = Number(d.rest || 0) > 0 ? ` · 组休${d.rest}s` : '';
    const actRestTxt = Number(d.actionRest || 0) > 0 ? ` · 换项休${d.actionRest}s` : '';
    return `${d.sets} 组 × ${valTxt}${altTxt}${loadTxt}${restTxt}${actRestTxt}`;
  }

  function makeTaskCard(app, task, opts = {}) {
    const { el, button } = S;
    const dur = E.compileTaskDuration(task);
    const isStopped = task.rxStatus === 'stopped' || task.hardStopped;
    const isPending = !isStopped && !dur.known;
    const isDone = task.status === 'done';
    const goals = app.getEffectiveGoals();

    const row = el('div', `psTaskRow${isStopped ? ' is-stopped' : isPending ? ' is-pending' : ''}${isDone ? ' is-done' : ''}`);
    row.dataset.taskId = task.taskId;
    row.dataset.actionId = task.actionId;

    const top = el('div', 'psTaskTop');
    const info = el('div', 'psTaskInfo');
    const titleLine = el('div', 'psTaskTitleLine');
    titleLine.append(el('strong', '', task.name));

    if (isStopped) titleLine.append(badge('明确停做', 'danger'));
    else if (isPending) titleLine.append(badge('缺失剂量 · 待确认', 'warn'));
    else if (task.rxStatus === 'watch') titleLine.append(badge('观察中', 'warn'));
    else if (isDone) titleLine.append(badge('已完成', 'ok'));

    if (task.locked && !isStopped) titleLine.append(badge('已锁定', 'accent'));
    if ((task.goalIds || []).length >= 2 && !isStopped) titleLine.append(badge(`共享 ×${task.goalIds.length}`, 'rehab'));

    // 目标简标（克制展现，不过度堆叠）
    const goalLabels = (task.goalIds || []).map((gid) => {
      const g = goals.find((x) => x.id === gid);
      return g ? (DOMAIN_LABEL[g.domain] || g.label) : null;
    }).filter(Boolean);
    const rxTag = task.sourceKind === 'prescription' ? ` · 处方 ${task.rxVersion || 'R8'}` : '';
    const sessionTag = task.sessionLabel ? ` · ${task.sessionLabel}` : '';
    const meta1 = el('div', 'psTaskMeta', `${formatDoseLine(task)}${rxTag}${sessionTag}`);
    const meta2 = el('div', 'psTaskMeta', `贡献目标：${goalLabels.join(' + ') || '未归属'}${task.painRule ? ` · 痛感 ${task.painRule}` : ''}`);

    info.append(titleLine, meta1, meta2);

    const right = el('div', 'psTaskRight');
    right.append(el('span', 'psTaskDur', dur.display));
    if (task.rxStatus === 'watch') right.append(el('small', 'secondary', '不自动加量'));
    top.append(info, right);
    row.append(top);

    if (opts.compact !== true) {
      const acts = el('div', 'psTaskActions');
      if (!isStopped) {
        if (isPending) {
          const fillBtn = button('补充确认剂量', 'tideMiniBtn accent', () => app.openTaskEditorSheet(task));
          fillBtn.id = `psFillDose_${task.taskId}`;
          acts.append(fillBtn);
        } else {
          const togBtn = button(isDone ? '撤回完成' : '标记完成', `tideMiniBtn${isDone ? '' : ' accent'}`, () => app.toggleTaskDone(task.taskId));
          togBtn.id = `psToggleDone_${task.taskId}`;
          acts.append(togBtn);
        }
        const editBtn = button('编辑 / 休息', 'tideMiniBtn', () => app.openTaskEditorSheet(task));
        editBtn.id = `psEditTask_${task.taskId}`;
        const mvBtn = button('移动日期', 'tideMiniBtn', () => app.openMoveTaskSheet(task));
        mvBtn.id = `psMoveTask_${task.taskId}`;
        const lockBtn = button(task.locked ? '解锁' : '锁定', 'tideMiniBtn', () => app.toggleTaskLock(task.taskId));
        lockBtn.id = `psLockTask_${task.taskId}`;
        acts.append(editBtn, mvBtn, lockBtn);

        if (opts.showReorder) {
          const upBtn = button('上移', 'tideMiniBtn', () => app.reorderTask(task.taskId, -1));
          const downBtn = button('下移', 'tideMiniBtn', () => app.reorderTask(task.taskId, 1));
          acts.append(upBtn, downBtn);
        }
        if (opts.showMore) {
          const histBtn = button('历史', 'tideMiniBtn', () => app.openTaskHistorySheet(task));
          acts.append(histBtn);
          if (!E.isRxProtected(task, app.state.profileSnapshot) && !task.locked && !isDone) {
            const repBtn = button('换动作', 'tideMiniBtn', () => app.openReplaceActionSheet(task));
            const delBtn = button('删除', 'tideMiniBtn danger', () => app.deleteTask(task.taskId));
            acts.append(repBtn, delBtn);
          }
        }
      } else {
        const infoBtn = button('查看停做说明', 'tideMiniBtn', () => app.openStoppedInfoSheet(task));
        infoBtn.id = `psStoppedInfo_${task.taskId}`;
        acts.append(infoBtn);
      }
      row.append(acts);
    }

    return row;
  }

  /* ---------- 视图 1：周计划（默认工作台主页面） ---------- */
  function renderWeekView(app) {
    const { el, button } = S;
    const host = el('div', 'psSection');
    const period = app.getPeriod();
    const weeks = period.weeks;
    const weekIdx = Math.max(0, Math.min(weeks.length - 1, app.state.selectedWeekIdx));
    const activeWeek = weeks[weekIdx] || weeks[0];
    const activeGoals = app.getEffectiveGoals();
    const weekDates = activeWeek.days.map((d) => d.date);
    const weekAcc = E.computeScheduleAccounting(app.state.plan, activeGoals, weekDates);
    const selDay = period.days.find((d) => d.date === app.state.selectedDate) || activeWeek.days[0];
    const dayAcc = E.computeScheduleAccounting(app.state.plan, activeGoals, [selDay.date]);

    // 1. 周期导航、计划切换与多周概览
    const topCard = el('section', 'psCard');
    const head = el('div', 'psCardHead');
    const titleBox = el('div', 'psCardTitle');
    const tl = el('div', 'psCardTitleLine');
    tl.append(
      el('strong', '', `${activeWeek.isoWeekKey}（第 ${weekIdx + 1} / ${weeks.length} 周）`),
      badge(`${activeWeek.startDate} ~ ${activeWeek.endDate}`, 'accent'),
    );
    if (activeWeek.isPartialWeek) tl.append(badge(`非完整周（${activeWeek.spanDaysCount} 天）`, 'warn'));
    if (activeWeek.hasPostFollowUp) tl.append(badge('含复诊后日程 · 处方届时需重核', 'rehab'));
    titleBox.append(tl, el('small', '', `${app.state.plan.name} · 计划 ${period.totalDays} 天 · 跨 ${weeks.length} 个自然周 · v${app.state.plan.version} · 有效处方 ${app.state.profileSnapshot?.activePrescription?.version || 'R8'}`));

    const navActs = el('div', 'tideActions');
    const prevW = button('上一周', 'tideMiniBtn', () => {
      if (weekIdx > 0) {
        app.state.selectedWeekIdx = weekIdx - 1;
        app.state.selectedDate = weeks[weekIdx - 1].days[0].date;
        app.render();
      }
    });
    prevW.id = 'psPrevWeekBtn';
    prevW.disabled = weekIdx <= 0;

    const todayW = button('本周', 'tideMiniBtn', () => {
      app.state.selectedWeekIdx = 0;
      app.state.selectedDate = period.today;
      app.render();
    });
    todayW.id = 'psThisWeekBtn';

    const nextW = button('下一周', 'tideMiniBtn', () => {
      if (weekIdx < weeks.length - 1) {
        app.state.selectedWeekIdx = weekIdx + 1;
        app.state.selectedDate = weeks[weekIdx + 1].days[0].date;
        app.render();
      }
    });
    nextW.id = 'psNextWeekBtn';
    nextW.disabled = weekIdx >= weeks.length - 1;

    const switchPlanBtn = button('切换计划', 'tideMiniBtn', () => app.openPlanSwitchSheet());
    switchPlanBtn.id = 'psSwitchPlanBtn';
    const recent37Btn = button('近期 3–7 天', 'tideMiniBtn', () => app.openRecentWindowSheet());
    recent37Btn.id = 'psRecentWindowBtn';
    navActs.append(prevW, todayW, nextW, recent37Btn, switchPlanBtn);
    head.append(titleBox, navActs);
    topCard.append(head);

    // 7 天日历条（优先置顶，确保手机端首屏直接可见周日历与当天时长）
    const strip = el('div', 'psWeekStrip');
    strip.id = 'psWeekStrip';
    activeWeek.days.forEach((d) => {
      const dTasks = app.getDayTasks(d.date).filter((t) => t.rxStatus !== 'stopped');
      const dAcc = E.computeScheduleAccounting(app.state.plan, activeGoals, [d.date]);
      const goalDomains = [...new Set(dTasks.flatMap((t) => (t.goalIds || []).map((gid) => activeGoals.find((g) => g.id === gid)?.domain).filter(Boolean)))];

      const pill = button('', `psDayPill${d.isRest ? ' is-rest' : ''}${d.isPast ? ' is-past' : ''}`, () => {
        app.state.selectedDate = d.date;
        app.render();
      });
      pill.id = `psDayPill_${d.date}`;
      pill.setAttribute('aria-pressed', String(d.date === app.state.selectedDate));
      pill.append(
        el('span', 'psDayWd', d.isToday ? '今天' : d.weekday),
        el('span', 'psDayDate', d.shortLabel),
      );
      const dots = el('div', 'psGoalDots');
      goalDomains.forEach((dom) => dots.append(el('i', `psDot ${dom}`)));
      pill.append(dots);
      pill.append(el('span', 'psDayMin', d.isRest && !dTasks.length ? '休息日' : (dAcc.unknownDoseTasks > 0 && dAcc.actualPlannedMin === 0 ? '待确认' : `${dAcc.actualPlannedMin}分`)));
      strip.append(pill);
    });
    topCard.append(strip);

    // 若为多周计划，显示可点击切换的多周概览条（置于 7 日历条下方以保障手机首屏）
    if (weeks.length > 1) {
      const mw = el('div', 'psMultiWeekGrid');
      mw.id = 'psMultiWeekGrid';
      weeks.forEach((wk, i) => {
        const wkAcc = E.computeScheduleAccounting(app.state.plan, activeGoals, wk.days.map((d) => d.date));
        const btn = button('', 'psWeekCardBtn', () => {
          app.state.selectedWeekIdx = i;
          app.state.selectedDate = wk.days[0].date;
          app.render();
        });
        btn.id = `psWeekOverviewBtn_${i}`;
        btn.setAttribute('aria-pressed', String(i === weekIdx));
        btn.append(
          el('strong', '', `第 ${i + 1} 周 · ${wk.isoWeekKey}${wk.isPartialWeek ? '（部分周）' : ''}`),
          el('small', '', `${wk.startDate.slice(5)}~${wk.endDate.slice(5)} · 实算 ${wkAcc.actualDisplay}${wk.hasPostFollowUp ? ' · 含复诊后待重核' : ''}`),
        );
        mw.append(btn);
      });
      topCard.append(mw);
    }

    // 本周实际时长 vs 目标贡献（严格分离，绝不混淆）
    const kv = el('div', 'psKvGrid cols4');
    [
      ['本周去重实际时长', weekAcc.actualDisplay, `已完成 ${weekAcc.completedDisplay} · 剩余 ${weekAcc.remainingDisplay}`],
      ['各目标贡献总和', weekAcc.totalContributionDisplay, `含跨目标共享节省 ${weekAcc.sharedSavedDisplay}`],
      ['实际训练频次', `${weekAcc.frequency.trainingDaysCount} 天 · ${weekAcc.frequency.totalSessionsCount} 次会话`, `可执行动作 ${weekAcc.frequency.actionInstancesCount} 项`],
      ['待确认 / 复诊提醒', `${weekAcc.unknownDoseTasks} 项待确认`, `停做隔离 ${weekAcc.stoppedTasks} 项 · 复诊 ${app.state.profileSnapshot?.activePrescription?.followUpDate || '待定'}`],
    ].forEach(([k, v, sub]) => {
      const cell = el('div', 'psKvCell');
      cell.append(el('span', '', k), el('strong', '', v), el('small', '', sub));
      kv.append(cell);
    });
    topCard.append(kv);

    // 周目标预算与贡献进度条（统一日程下的透明分目标贡献）
    const goalBars = el('div', 'psTaskList');
    weekAcc.perGoal.forEach((gp) => {
      const row = el('div', 'psGoalProgRow');
      const pct = gp.requiredWeeklyMinutes > 0 ? Math.min(100, Math.round((gp.plannedContributionMin / gp.requiredWeeklyMinutes) * 100)) : 0;
      const topLine = el('div', 'psGoalProgTop');
      topLine.append(
        el('strong', '', `${gp.label}（${gp.requiredMinutesPerSession}分 × ${gp.requiredWeeklyFreq}次 = 要求 ${gp.requiredWeeklyMinutes}分）`),
        el('span', '', `贡献 ${gp.plannedDisplay} · ${gp.sessionsCount} 次会话`),
      );
      const track = el('div', 'psProgressTrack');
      const fill = el('div', `psProgressFill ${gp.domain}`);
      fill.style.width = `${pct}%`;
      track.append(fill);
      row.append(topLine, track);
      goalBars.append(row);
    });
    topCard.append(goalBars);
    host.append(topCard);

    // 2. 选中当日日程摘要与快速操作
    const dayCard = el('section', 'psCard');
    const dHead = el('div', 'psCardHead');
    const dTitle = el('div', 'psCardTitle');
    const dLine = el('div', 'psCardTitleLine');
    dLine.append(
      el('strong', '', `${selDay.date}（${selDay.weekday}）${selDay.isToday ? ' · 今日' : ''}`),
      badge(selDay.isRest ? '休息日设置' : `实际预计 ${dayAcc.actualDisplay}`, selDay.isRest ? 'warn' : 'accent'),
    );
    if (selDay.postFollowUpRxRecheck) dLine.append(badge('复诊后日程 · 处方届时重核', 'rehab'));
    dTitle.append(dLine, el('small', '', `已完成 ${dayAcc.completedDisplay} · 剩余 ${dayAcc.remainingDisplay} · ${dayAcc.frequency.totalSessionsCount} 个独立会话`));

    const dActs = el('div', 'tideActions');
    const toggleRestBtn = button(selDay.isRest ? '调整休息日设置' : '设为休息日（先预览影响）', 'tideMiniBtn', () => app.openRestDaySheet(selDay.date));
    toggleRestBtn.id = 'psDayRestToggleBtn';
    const addActBtn = button('+ 添加训练', 'tideMiniBtn', () => app.openAddTaskSheet(selDay.date));
    addActBtn.id = 'psWeekAddTaskBtn';
    const goDayBtn = button('单日详情与排序 →', 'tideMiniBtn accent', () => app.switchView('day'));
    goDayBtn.id = 'psGoDayViewBtn';
    dActs.append(toggleRestBtn, addActBtn, goDayBtn);
    dHead.append(dTitle, dActs);
    dayCard.append(dHead);

    const dayTasks = app.getDayTasks(selDay.date);
    if (selDay.isRest && dayTasks.some((t) => t.rxStatus !== 'stopped')) {
      const warn = el('div', 'psCard warn');
      warn.append(
        el('strong', '', '该日当前标为休息日，但仍有已排任务（未隐藏或静默删除）'),
        el('small', 'secondary', '您可以点击「调整休息日设置」将任务明确移动到指定日期，或取消休息日标记。'),
      );
      dayCard.append(warn);
    }

    const activeTasks = dayTasks.filter((t) => t.status !== 'done' && t.rxStatus !== 'stopped');
    const stoppedTasks = dayTasks.filter((t) => t.rxStatus === 'stopped');
    const doneTasks = dayTasks.filter((t) => t.status === 'done');

    const tList = el('div', 'psTaskList');
    if (!activeTasks.length && !stoppedTasks.length && !doneTasks.length) {
      tList.append(el('p', 'note', selDay.isRest ? '休息日无待执行训练安排，保持轻松活动与恢复。' : '该日暂无训练任务，点击「+ 添加训练」或从方案库载入。'));
    } else {
      activeTasks.forEach((t) => tList.append(makeTaskCard(app, t, { showReorder: false, showMore: false })));
    }
    dayCard.append(tList);

    if (doneTasks.length) {
      const doneFold = el('details', 'psDetails');
      doneFold.id = 'psWeekDoneFold';
      const sum = el('summary');
      sum.append(el('span', '', `已完成动作（${doneTasks.length} 项 · ${dayAcc.completedDisplay}）`), S.icon('down'));
      const dBody = el('div', 'psDetailsBody');
      doneTasks.forEach((t) => dBody.append(makeTaskCard(app, t, { showReorder: false, showMore: false })));
      doneFold.append(sum, dBody);
      dayCard.append(doneFold);
    }

    if (stoppedTasks.length) {
      const stopFold = el('details', 'psDetails');
      stopFold.id = 'psWeekStoppedFold';
      const sum = el('summary');
      sum.append(el('span', '', `停做保护隔离区（${stoppedTasks.length} 项 · 不入可执行清单）`), S.icon('down'));
      const sBody = el('div', 'psDetailsBody');
      stoppedTasks.forEach((t) => sBody.append(makeTaskCard(app, t, { showReorder: false, showMore: false })));
      stopFold.append(sum, sBody);
      dayCard.append(stopFold);
    }

    host.append(dayCard);
    return host;
  }

  /* ---------- 视图 2：单日训练安排（完整参数编辑、排序与安全限制隔离） ---------- */
  function renderDayView(app) {
    const { el, button } = S;
    const host = el('div', 'psSection');
    const period = app.getPeriod();
    const selDay = period.days.find((d) => d.date === app.state.selectedDate) || period.days[0];
    const activeGoals = app.getEffectiveGoals();
    const activeRx = E.getAuthoritativeRx(app.state.profileSnapshot);
    const dayAcc = E.computeScheduleAccounting(app.state.plan, activeGoals, [selDay.date]);
    const dayTasks = app.getDayTasks(selDay.date);

    const stoppedList = dayTasks.filter((t) => t.rxStatus === 'stopped' || t.hardStopped || E.isActionStoppedInRx(t.actionId, activeRx));
    const nonStoppedTodo = dayTasks.filter((t) => t.status !== 'done' && !stoppedList.includes(t));
    const executableTodo = nonStoppedTodo.filter((t) => E.isTaskExecutable(t, activeRx));
    const pendingIncomplete = nonStoppedTodo.filter((t) => !executableTodo.includes(t));
    const doneList = dayTasks.filter((t) => t.status === 'done');

    const headCard = el('section', 'psCard');
    const h = el('div', 'psCardHead');
    const tBox = el('div', 'psCardTitle');
    const tl = el('div', 'psCardTitleLine');
    tl.append(el('strong', '', `${selDay.date} · 单日训练安排`), badge(`${dayAcc.actualDisplay}`, 'accent'));
    tBox.append(tl, el('small', '', `按实际执行顺序排列 · 已完成 ${dayAcc.completedDisplay} · 待执行 ${dayAcc.remainingDisplay} · ${dayAcc.frequency.totalSessionsCount} 个会话`));

    const acts = el('div', 'tideActions');
    const addBtn = button('+ 添加训练', 'tideMiniBtn', () => app.openAddTaskSheet(selDay.date));
    addBtn.id = 'psDayAddTaskBtn';
    const loadRtBtn = button('载入方案', 'tideMiniBtn', () => app.openLoadRoutineSheet(selDay.date));
    loadRtBtn.id = 'psDayLoadRoutineBtn';
    const saveRtBtn = button('存为方案', 'tideMiniBtn', () => app.openSaveRoutineSheet(selDay.date));
    saveRtBtn.id = 'psDaySaveRoutineBtn';
    const startBtn = button('前往训练执行 →', 'tideMiniBtn solid', () => app.launchWorkoutForDay(selDay.date));
    startBtn.id = 'psDayStartWorkoutBtn';
    acts.append(addBtn, loadRtBtn, saveRtBtn, startBtn);
    h.append(tBox, acts);
    headCard.append(h);

    if (pendingIncomplete.length || stoppedList.length) {
      const guardBox = el('div', 'psCard warn');
      guardBox.id = 'psDayExecutableGuard';
      guardBox.append(
        el('strong', '', '安全限制提醒'),
        el('small', 'secondary', `待确认参数（${pendingIncomplete.length} 项）与明确停做动作（${stoppedList.length} 项）不会进入可执行清单；请先核对补充参数或保持停做隔离。`),
      );
      headCard.append(guardBox);
    }
    host.append(headCard);

    // 可执行任务序列
    const execCard = el('section', 'psCard');
    execCard.append(el('strong', '', `可执行训练清单（${executableTodo.length} 项）`));
    const list = el('div', 'psTaskList');
    if (!executableTodo.length) {
      list.append(el('p', 'note', '当日暂无待执行且剂量完整的训练动作。'));
    } else {
      executableTodo.forEach((t) => list.append(makeTaskCard(app, t, { showReorder: true, showMore: true })));
    }
    execCard.append(list);
    host.append(execCard);

    // 缺失待确认独立展示区（不可直接开始执行）
    if (pendingIncomplete.length) {
      const pendCard = el('section', 'psCard warn');
      pendCard.id = 'psDayPendingCard';
      pendCard.append(el('strong', '', `待确认剂量动作（${pendingIncomplete.length} 项 · 不可直接进入训练执行）`));
      const pList = el('div', 'psTaskList');
      pendingIncomplete.forEach((t) => pList.append(makeTaskCard(app, t, { showReorder: false, showMore: true })));
      pendCard.append(pList);
      host.append(pendCard);
    }

    // 明确停做隔离区
    if (stoppedList.length) {
      const stopCard = el('section', 'psCard danger');
      stopCard.id = 'psDayStoppedCard';
      stopCard.append(el('strong', '', `明确停做保护动作（${stoppedList.length} 项 · 不可执行）`));
      const sList = el('div', 'psTaskList');
      stoppedList.forEach((t) => sList.append(makeTaskCard(app, t, { showReorder: false, showMore: false })));
      stopCard.append(sList);
      host.append(stopCard);
    }

    // 已完成动作（默认折叠但随时可展开查看）
    if (doneList.length) {
      const doneCard = el('section', 'psCard');
      const fold = el('details', 'psDetails');
      fold.id = 'psDayDoneFold';
      const sum = el('summary');
      sum.append(el('span', '', `已完成动作（${doneList.length} 项 · ${dayAcc.completedDisplay}）`), S.icon('down'));
      const body = el('div', 'psDetailsBody');
      doneList.forEach((t) => body.append(makeTaskCard(app, t, { showReorder: false, showMore: true })));
      fold.append(sum, body);
      doneCard.append(fold);
      host.append(doneCard);
    }

    return host;
  }

  /* ---------- 视图 3：计划简报与覆盖周期（PS-02 + Section 08/09） ---------- */
  function renderBriefView(app) {
    const { el, button } = S;
    const host = el('div', 'psSection');
    const snap = app.state.profileSnapshot || {};
    const period = app.getPeriod();
    const cfg = app.state.plan.periodCfg;
    const bg = snap.bodyGoal || {};
    const rx = snap.activePrescription;
    const activeRules = E.getActiveRules(snap, app.state.studioRules);
    const activeGoals = app.getEffectiveGoals();
    const pendingDoseItems = (rx?.actions || []).filter((a) => a.doseMissing);
    const stoppedItems = (rx?.actions || []).filter((a) => a.hardStopped);
    const keepItems = (rx?.actions || []).filter((a) => !a.hardStopped && !a.doseMissing);
    const aiCfg = (snap.planAiTaskConfigs || []).find((x) => x.taskId === 'plan.week') || (snap.planAiTaskConfigs || [])[0];

    // 1. 训练计划覆盖周期独立设置（与体型目标达成周期完全独立）
    const pCard = el('section', 'psCard');
    pCard.id = 'psPeriodConfigCard';
    const pHead = el('div', 'psCardHead');
    const pTitle = el('div', 'psCardTitle');
    pTitle.append(
      el('strong', '', '训练计划覆盖周期（与体型目标周期相互独立）'),
      el('small', '', `当前覆盖：${period.startDate} ~ ${period.endDate}（共 ${period.totalDays} 天 · ${period.weeks.length} 个自然周）${period.crossesYear ? ' · 跨年周期' : period.crossesMonth ? ' · 跨月周期' : ''}`),
    );
    pHead.append(pTitle, badge(bg.desiredDurationDays ? `体型周期独立：${bg.desiredDurationDays} 天` : '体型周期未设', 'accent'));
    pCard.append(pHead);

    const quickRow = el('div', 'tideChips');
    [
      { id: 'today', label: '今日计划', mode: 'today', weeks: 1 },
      { id: '1w', label: '1 周', mode: 'weeks', weeks: 1 },
      { id: '2w', label: '2 周', mode: 'weeks', weeks: 2 },
      { id: '4w', label: '4 周', mode: 'weeks', weeks: 4 },
      { id: '6w', label: '6 周', mode: 'weeks', weeks: 6 },
      { id: '8w', label: '8 周', mode: 'weeks', weeks: 8 },
      { id: '12w', label: '12 周', mode: 'weeks', weeks: 12 },
      { id: 'rem', label: '仅调整剩余周期', mode: 'remaining_only', weeks: cfg.weeks || 2 },
    ].forEach((opt) => {
      const active = cfg.mode === opt.mode && (opt.mode !== 'weeks' || Number(cfg.weeks) === opt.weeks);
      const b = button(opt.label, 'tideChip', () => app.updatePlanPeriod({ mode: opt.mode, weeks: opt.weeks }));
      b.id = `psPeriodChip_${opt.id}`;
      b.setAttribute('aria-pressed', String(active));
      quickRow.append(b);
    });
    pCard.append(quickRow);

    const pInputs = el('div', 'psGrid3');
    const wInp = el('input', 'tideInput');
    wInp.type = 'number';
    wInp.min = '1';
    wInp.max = '52';
    wInp.id = 'psPeriodCustomWeeksInp';
    wInp.value = String(cfg.weeks || 2);
    wInp.addEventListener('change', () => {
      const w = Math.max(1, Math.min(52, Math.round(Number(wInp.value) || 2)));
      app.updatePlanPeriod({ mode: 'weeks', weeks: w });
    });

    const sInp = el('input', 'tideInput');
    sInp.type = 'date';
    sInp.id = 'psPeriodStartInp';
    sInp.value = period.startDate;
    const eInp = el('input', 'tideInput');
    eInp.type = 'date';
    eInp.id = 'psPeriodEndInp';
    eInp.value = period.endDate;
    const applyCustomDates = () => {
      if (sInp.value && eInp.value) {
        app.updatePlanPeriod({ mode: 'custom_dates', startDate: sInp.value, endDate: eInp.value });
      }
    };
    sInp.addEventListener('change', applyCustomDates);
    eInp.addEventListener('change', applyCustomDates);

    const wrap = (lbl, node) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), node);
      return f;
    };
    pInputs.append(wrap('自定义覆盖周数（任意正整数）', wInp), wrap('自定义开始日期', sInp), wrap('自定义结束日期', eInp));
    pCard.append(pInputs);

    // 首尾不完整周与复诊界限说明
    const partialWeeks = period.weeks.filter((w) => w.isPartialWeek);
    if (partialWeeks.length || period.weeks.some((w) => w.hasPostFollowUp)) {
      const hint = el('div', 'psCard inset');
      hint.append(
        el('strong', '', '自然周边界与复诊提示'),
        ...(partialWeeks.length
          ? [el('small', 'secondary', `• 含 ${partialWeeks.length} 个非完整自然周（${partialWeeks.map((w) => `${w.isoWeekKey}:${w.spanDaysCount}天`).join('、')}），已按实际可用天数比例安排频次，不强行塞满整周次数。`)]
          : []),
        ...(rx?.followUpDate && period.endDate > rx.followUpDate
          ? [el('small', 'secondary', `• 计划覆盖跨越下次康复复诊日（${rx.followUpDate}），复诊日之后的未来训练已标明「处方届时需重新确认」。`)]
          : []),
      );
      pCard.append(hint);
    }

    const contBtn = button('从已有计划延续生成下一阶段', 'tideMiniBtn', () => {
      const nextStart = E.addDays(period.endDate, 1);
      app.updatePlanPeriod({ mode: 'custom_dates', startDate: nextStart, endDate: E.addDays(nextStart, 13) });
      S.notify(`已从 ${nextStart} 延续排期`);
    });
    contBtn.id = 'psContinuePlanBtn';
    pCard.append(contBtn);
    host.append(pCard);

    // 2. Plan Brief（AI 生成前简报，完整读取 Profile 配置）
    const briefCard = el('section', 'psCard');
    briefCard.id = 'psPlanBriefCard';
    briefCard.append(
      el('strong', '', 'AI 生成前计划简报'),
      el('small', 'secondary', `直接承接来自「我的」最新配置快照（修订 ${app.state.loadedProfileRevisionId || '同步中'}），不要求重复填写已有信息。`),
    );

    const bGrid = el('div', 'psKvGrid');
    [
      ['本次计划目标与独立预算', activeGoals.map((g) => `${g.label} ${g.sessionMinutes}分×${g.weeklyFreq}次`).join('；') || '暂未启用目标'],
      ['计划覆盖周期与可用时间', `${period.startDate} ~ ${period.endDate} · 每周可用 ${app.getEffectiveAvailability().weeklyAvailableMinutes ?? '未设'} 分钟`],
      ['当前有效康复处方', rx ? `${rx.version}（${rx.weekStart} · 复诊 ${rx.followUpDate || '待定'}）` : '暂无处方'],
      ['必须保留的有效处方动作', keepItems.map((a) => `${a.name}${a.watchNonBlocking ? '(观察)' : ''}`).join('、') || '无'],
      ['明确停止（绝对排除）', stoppedItems.map((a) => a.name).join('、') || '无'],
      ['缺失待确认剂量', pendingDoseItems.map((a) => a.name).join('、') || '全部完整'],
      ['可用器材与休息日', `${(snap.availableEquipment || []).map((e) => e.label).join('、') || '徒手'} · 休息日：${(app.getEffectiveAvailability().restWeekdays || []).map((d) => `周${'日一二三四五六'[d]}`).join('、') || '未设'}`],
      ['已生效长期规则', `${activeRules.length} 条生效中（${activeRules.slice(0, 2).map((r) => r.text).join('；')}）`],
      ['已确认体型及营养目标', bg.confirmedPlan ? `${{ loss: '减脂', gain: '增肌', maintain: '维持' }[bg.goalType] || ''} · 目标 ${bg.targetWeightKg ?? '—'}kg · 期望 ${bg.desiredDurationDays ?? '—'}天 · 饮食 ${bg.confirmedPlan.dailyCal} kcal/日` : `目标 ${bg.targetWeightKg ?? '尚未设置'}（未确认应用饮食方案）`],
      ['当前使用 AI 模型', aiCfg?.primary ? `${aiCfg.primary.displayName}（${aiCfg.primary.providerName} · 推理 ${aiCfg.reasoningDepth}）` : '未配置模型'],
    ].forEach(([k, v]) => {
      const c = el('div', 'psKvCell');
      c.append(el('span', '', k), el('strong', '', v));
      bGrid.append(c);
    });
    briefCard.append(bGrid);

    const briefActs = el('div', 'tideActions');
    const genNowBtn = button('使用现有配置生成计划建议', 'tideMiniBtn solid', () => app.generatePlanFromBrief());
    genNowBtn.id = 'psBriefGenerateBtn';
    const tempAdjBtn = button('仅临时调整本次计划', 'tideMiniBtn', () => app.switchView('goals'));
    tempAdjBtn.id = 'psBriefTempAdjustBtn';
    const backProfBtn = button('前往「我的」修改长期配置', 'tideMiniBtn', () => {
      location.href = 'profile.html?from=plan-studio&section=goals';
    });
    backProfBtn.id = 'psBriefGoProfileBtn';
    briefActs.append(genNowBtn, tempAdjBtn, backProfBtn);
    briefCard.append(briefActs);
    host.append(briefCard);

    return host;
  }

  /* ---------- 视图 4：多目标、时间统计与长期规则 ---------- */
  function renderGoalsView(app) {
    const { el, button } = S;
    const host = el('div', 'psSection');
    const snap = app.state.profileSnapshot || {};
    const activeGoals = app.getEffectiveGoals();
    const pausedGoals = snap.pausedGoalsPreserved || [];
    const avail = app.getEffectiveAvailability();
    const period = app.getPeriod();
    const week0Dates = period.weeks[0]?.days.map((d) => d.date) || [];
    const weekAcc = E.computeScheduleAccounting(app.state.plan, activeGoals, week0Dates);
    const conflict = E.evaluateBudgetConflict(activeGoals, avail, weekAcc);

    // 1. 多目标独立预算（区分 Profile 长期配置 vs 本次计划临时覆盖）
    const gCard = el('section', 'psCard');
    gCard.id = 'psGoalsConfigCard';
    const gHead = el('div', 'psCardHead');
    const gTitle = el('div', 'psCardTitle');
    gTitle.append(
      el('strong', '', '多目标独立预算（单次计划覆盖 vs 长期配置）'),
      el('small', '', '在 Plan Studio 调整仅作用于本次计划，不会静默覆盖「我的」中的长期设置；如需同步长期设置请主动点击保存。'),
    );
    const resetOvBtn = button('还原长期目标配置', 'tideMiniBtn', () => {
      app.state.planGoalOverrides = {};
      app.state.planAvailabilityOverrides = null;
      app.saveState();
      app.render();
      S.notify('已还原为 Profile 长期目标配置');
    });
    resetOvBtn.id = 'psResetGoalOverridesBtn';
    gHead.append(gTitle, resetOvBtn);
    gCard.append(gHead);

    const gList = el('div', 'psTaskList');
    activeGoals.forEach((g) => {
      const isOverridden = Boolean(app.state.planGoalOverrides[g.id]);
      const row = el('div', 'psTaskRow');
      row.dataset.goalId = g.id;
      const top = el('div', 'psTaskTop');
      const info = el('div', 'psTaskInfo');
      const tl = el('div', 'psTaskTitleLine');
      tl.append(
        el('strong', '', g.label),
        badge(DOMAIN_LABEL[g.domain] || g.domain, g.domain),
        badge(`优先级 ${g.priority}`),
      );
      if (isOverridden) tl.append(badge('仅本次计划调整', 'warn'));
      info.append(
        tl,
        el('div', 'psTaskMeta', `本次设定：${g.sessionMinutes} 分钟/次 × 每周 ${g.weeklyFreq} 次 = 目标需求 ${g.sessionMinutes * g.weeklyFreq} 分钟/周`),
      );
      const acts = el('div', 'psTaskActions');
      const adjBtn = button('仅调本次计划', 'tideMiniBtn', () => app.openGoalOverrideSheet(g));
      adjBtn.id = `psGoalTempEdit_${g.id}`;
      acts.append(adjBtn);
      top.append(info, acts);
      row.append(top);
      gList.append(row);
    });
    if (pausedGoals.length) {
      gList.append(el('small', 'secondary', `已暂停并保留原配置的目标（${pausedGoals.length} 项）：${pausedGoals.map((p) => `${p.label}(${p.sessionMinutes}分×${p.weeklyFreq}次)`).join('、')}`));
    }
    gCard.append(gList);
    host.append(gCard);

    // 2. 用户可用时间与预算冲突卡片（绝不静默删减目标时长）
    const avCard = el('section', `psCard${conflict.hasConflict ? ' warn' : ''}`);
    avCard.id = 'psAvailabilityCard';
    const avHead = el('div', 'psCardHead');
    avHead.append(
      (() => {
        const t = el('div', 'psCardTitle');
        t.append(
          el('strong', '', conflict.hasConflict ? `可用时间冲突：每周尚缺 ${conflict.deficitNetMin} 分钟` : '用户可用时间与休息日设置'),
          el('small', '', `各目标要求总和 ${conflict.rawRequiredMin} 分钟（共享节省 ${conflict.sharedSavedMin} 分钟后净需 ${conflict.netRequiredMin} 分钟） vs 每周实际可用 ${avail.weeklyAvailableMinutes ?? '未设'} 分钟`),
        );
        return t;
      })(),
      (() => {
        const b = button('编辑可用时间与休息日', 'tideMiniBtn accent', () => app.openAvailabilitySheet());
        b.id = 'psEditAvailabilityBtn';
        return b;
      })(),
    );
    avCard.append(avHead);
    if (conflict.hasConflict) {
      const ul = el('div', 'psTaskList');
      conflict.options.forEach((op) => {
        ul.append(el('small', 'secondary', `• 解决建议：${op.label}`));
      });
      avCard.append(ul);
    }
    host.append(avCard);

    // 3. 共享训练动作去重与双口径统计详情
    const shareCard = el('section', 'psCard');
    shareCard.id = 'psSharedTimeCard';
    shareCard.append(
      el('strong', '', '共享动作时间去重与频次口径明细'),
      el('small', 'secondary', '同一动作执行实例可同时服务 2 个及以上目标，但只执行 1 次、只计 1 次物理时长；重复贡献按 (n - 1) × T 实算。'),
    );
    const sKv = el('div', 'psKvGrid cols3');
    [
      ['去重后实际周时长', weekAcc.actualDisplay],
      ['各目标贡献之和', weekAcc.totalContributionDisplay],
      ['共享实省重叠时间', weekAcc.sharedSavedDisplay],
    ].forEach(([k, v]) => {
      const c = el('div', 'psKvCell');
      c.append(el('span', '', k), el('strong', '', v));
      sKv.append(c);
    });
    shareCard.append(sKv);
    if (weekAcc.sharedInstances.length) {
      const sList = el('div', 'psTaskList');
      weekAcc.sharedInstances.forEach((si) => {
        const row = el('div', 'psTaskRow');
        row.append(
          el('strong', '', `${si.date} · ${si.name}（服务 ${si.goalCount} 个目标）`),
          el('small', 'secondary', `单次物理时长 ${si.displaySingle}（只执行 1 次） · 重复贡献省时 (${si.goalCount} - 1) × T = ${si.displaySaved}`),
        );
        sList.append(row);
      });
      shareCard.append(sList);
    }
    host.append(shareCard);

    // 4. 长期规则与持续记忆（与 Profile 共享同一份生效约束）
    const ruleCard = el('section', 'psCard');
    ruleCard.id = 'psLongTermRulesCard';
    const rHead = el('div', 'psCardHead');
    rHead.append(
      (() => {
        const t = el('div', 'psCardTitle');
        t.append(
          el('strong', '', '长期规则与持续记忆'),
          el('small', '', '所有生成、局部修改与本地备用调整统一遵守以下生效规则；用户长期偏好绝不能解除临床明确禁忌。'),
        );
        return t;
      })(),
      (() => {
        const b = button('+ 新增规则', 'tideMiniBtn accent', () => app.openAddRuleSheet());
        b.id = 'psAddRuleBtn';
        return b;
      })(),
    );
    ruleCard.append(rHead);

    const allRules = [
      ...(snap.longTermRules || []),
      ...(app.state.studioRules || []),
    ];
    const rList = el('div', 'psTaskList');
    const scopeMap = {
      once: '仅本次',
      current_plan: '仅当前计划',
      current_phase: '当前康复阶段',
      date_range: '指定有效期',
      long_term: '长期有效',
      temporary: '仅本次',
    };
    allRules.forEach((r) => {
      const row = el('div', 'psTaskRow');
      row.dataset.ruleId = r.id;
      const tl = el('div', 'psTaskTitleLine');
      tl.append(
        badge(scopeMap[r.scope] || r.scopeLabel || '长期有效', r.status === 'active' ? 'accent' : ''),
        badge(r.status === 'active' ? '生效中' : '已失效', r.status === 'active' ? 'ok' : ''),
      );
      row.append(tl, el('strong', '', r.text), el('small', 'secondary', `来源：${r.source || '用户确认'}${r.validUntil ? ` · 有效期至 ${r.validUntil}` : ''} · 不可覆盖明确禁忌`));
      rList.append(row);
    });
    ruleCard.append(rList);
    host.append(ruleCard);

    return host;
  }

  /* ---------- 视图 5：AI 自然语言调整、计划调整建议审阅与安全撤销 ---------- */
  function renderReviewView(app) {
    const { el, button } = S;
    const host = el('div', 'psSection');
    const snap = app.state.profileSnapshot || {};
    const rxVer = snap.activePrescription?.version || 'R8';

    // 1. 自然语言局部调整入口 + 本地备用降级开关
    const nlCard = el('section', 'psCard');
    nlCard.id = 'psNlAdjustCard';
    nlCard.append(
      el('strong', '', '自然语言计划调整'),
      el('small', 'secondary', '先精确识别变更范围（单日/指定动作/剩余周期/体型周期/长期规则），输出进入下方「计划调整建议」逐项审阅，绝不直接改写。'),
    );

    const nlInp = el('textarea', 'tideTextarea');
    nlInp.id = 'psNlInput';
    nlInp.rows = 2;
    nlInp.placeholder = '例如：明天力量训练缩短到 20 分钟；周五没有时间，调整到周六；以后不要自动修改康复师给出的剂量…';

    const chipRow = el('div', 'tideChips');
    [
      '明天力量训练缩短到 20 分钟',
      '本周增加一次有氧',
      '周五没有时间，调整到周六',
      '康复训练保持不变，坐姿末端伸膝请锁定保留',
      '我的减脂目标改为两周内完成',
      '以后不要自动修改康复师给出的剂量',
    ].forEach((txt, idx) => {
      const c = button(txt, 'tideChip', () => { nlInp.value = txt; });
      c.id = `psNlQuickChip_${idx}`;
      chipRow.append(c);
    });

    const nlActs = el('div', 'tideActions');
    const genNlBtn = button('解析并生成调整建议', 'tideMiniBtn solid', () => app.handleNaturalRequest(nlInp.value, false));
    genNlBtn.id = 'psNlSubmitBtn';
    const fallbackBtn = button('模拟 AI 失败 → 本地备用调整', 'tideMiniBtn warn', () => app.handleNaturalRequest(nlInp.value || '明天力量训练缩短到 20 分钟', true));
    fallbackBtn.id = 'psNlFallbackBtn';
    nlActs.append(genNlBtn, fallbackBtn);
    nlCard.append(chipRow, nlInp, nlActs);

    // 若待确认规则候选存在，显示确认卡片（不静默自动保存）
    if (app.state.pendingRuleCandidates?.length) {
      app.state.pendingRuleCandidates.forEach((cand) => {
        const rc = el('div', 'psCard warn');
        rc.id = 'psRuleCandidateCard';
        rc.append(
          el('strong', '', '发现可能的长期规则要求（需您主动确认生效范围）'),
          el('small', 'secondary', `内容：「${cand.text}」 · ${cand.note}`),
        );
        const rBtns = el('div', 'tideActions');
        [
          ['once', '仅本次生效'],
          ['current_plan', '仅当前计划有效'],
          ['current_phase', '当前康复阶段有效'],
          ['long_term', '确认保存为长期规则'],
        ].forEach(([sc, lb]) => {
          const b = button(lb, sc === 'long_term' ? 'tideMiniBtn solid' : 'tideMiniBtn', () => app.confirmRuleCandidate(cand.id, sc));
          b.id = `psConfirmRuleScope_${sc}`;
          rBtns.append(b);
        });
        rBtns.append(button('暂不保存', 'tideMiniBtn', () => {
          app.state.pendingRuleCandidates = app.state.pendingRuleCandidates.filter((x) => x.id !== cand.id);
          app.render();
        }));
        rc.append(rBtns);
        nlCard.append(rc);
      });
    }
    host.append(nlCard);

    // 2. 计划调整建议审阅区（接受 ≠ 已应用；批处理严守保护白名单）
    const changes = app.state.changes || [];
    const pendingChanges = changes.filter((c) => c.reviewStatus === 'pending');
    const acceptedChanges = changes.filter((c) => c.reviewStatus === 'accepted');
    const lowRiskEligible = pendingChanges.filter((c) => E.isEligibleForLowRiskBatch(c, app.state));

    const revCard = el('section', 'psCard');
    revCard.id = 'psReviewListCard';
    const rHead = el('div', 'psCardHead');
    const rTitle = el('div', 'psCardTitle');
    rTitle.append(
      el('strong', '', `计划调整建议审阅（共 ${changes.length} 项）`),
      el('small', '', `已接受待应用：${acceptedChanges.length} 项 · 「接受建议」仅做标记，必须点击「应用已接受建议」才写入计划`),
    );
    const rActs = el('div', 'tideActions');
    const batchBtn = button(`批量接受低风险建议 (${lowRiskEligible.length})`, 'tideMiniBtn accent', () => app.batchAcceptLowRisk());
    batchBtn.id = 'psBatchAcceptLowRiskBtn';
    batchBtn.disabled = lowRiskEligible.length === 0;

    const applyBtn = button(`应用已接受建议 (${acceptedChanges.length})`, 'tideMiniBtn solid', () => app.applyAcceptedBatch());
    applyBtn.id = 'psApplyAcceptedBtn';
    applyBtn.disabled = acceptedChanges.length === 0;

    rActs.append(batchBtn, applyBtn);
    rHead.append(rTitle, rActs);
    revCard.append(rHead);

    const diffList = el('div', 'psTaskList');
    if (!changes.length) {
      diffList.append(el('p', 'note', '暂无待审阅的计划调整建议。'));
    } else {
      changes.forEach((c) => {
        const stMeta = REVIEW_STATUS_META[c.reviewStatus] || { label: c.reviewStatus, tone: '' };
        const planMismatch = Boolean(c.targetPlanId && c.targetPlanId !== app.state.plan.id);
        const cls = c.reviewStatus === 'blocked' ? ' is-blocked' : c.reviewStatus === 'accepted' ? ' is-accepted' : c.reviewStatus === 'expired' ? ' is-expired' : '';
        const card = el('div', `psDiffCard${cls}`);
        card.id = `psDiffCard_${c.id}`;
        card.dataset.changeId = c.id;

        const top = el('div', 'psCardHead');
        const tl = el('div', 'psCardTitleLine');
        tl.append(
          el('strong', '', `${c.date || '待定'} · ${c.actionName}`),
          badge(stMeta.label, stMeta.tone),
          badge(c.sourceKind === 'local_fallback' ? '本地备用' : c.sourceLabel || 'AI 建议', c.sourceKind === 'local_fallback' ? 'warn' : ''),
        );
        if (planMismatch) tl.append(badge(`所属：${c.targetPlanName || c.targetPlanId}`, 'warn'));
        if (c.touchesPrescription || c.touchesLocked) tl.append(badge(`受保护（${rxVer} / 锁定）`, 'danger'));
        top.append(tl, el('span', 'psTaskDur', c.timeDeltaMin ? `${c.timeDeltaMin > 0 ? '+' : ''}${c.timeDeltaMin} 分钟` : '时长不变'));

        const compare = el('div', 'psDiffCompare');
        const cBefore = el('div', 'psDiffCol');
        cBefore.append(el('span', '', '原有安排'), el('strong', '', c.beforeText || '—'));
        const cAfter = el('div', 'psDiffCol');
        cAfter.append(el('span', '', '建议调整'), el('strong', '', c.afterText || '—'));
        compare.append(cBefore, cAfter);

        const reasonEl = el('small', 'secondary', `理由：${c.reason}${c.goalImpact ? ` · 对目标影响：${c.goalImpact}` : ''}`);
        card.append(top, compare, reasonEl);
        if (planMismatch) {
          card.append(el('small', 'secondary', `计划归属提醒：该建议面向「${c.targetPlanName || c.targetPlanId}」，当前查看的是「${app.state.plan.name}」，不可跨计划应用。`));
        }
        if (c.blockedReason || c.expiredReason) {
          card.append(el('small', 'secondary', `拦截/过期说明：${c.blockedReason || c.expiredReason}`));
        }

        if (c.op === 'unbound_proposal' || c.requiresBinding) {
          if (c.reviewStatus !== 'rejected' && c.reviewStatus !== 'applied') {
            const btns = el('div', 'tideActions');
            const bindBtn = button('关联具体任务并设定改动', 'tideMiniBtn accent', () => app.openBindProposalSheet(c));
            bindBtn.id = `psBindProposal_${c.id}`;
            const rejBtn = button('暂不采用', 'tideMiniBtn', () => app.setChangeStatus(c.id, 'rejected'));
            rejBtn.id = `psRejectChg_${c.id}`;
            btns.append(bindBtn, rejBtn);
            card.append(btns);
          }
        } else if (c.reviewStatus === 'pending' || c.reviewStatus === 'accepted' || c.reviewStatus === 'rejected') {
          const btns = el('div', 'tideActions');
          if (c.reviewStatus !== 'accepted' && !c.blockedReason && !planMismatch) {
            const accBtn = button('接受建议', 'tideMiniBtn accent', () => app.setChangeStatus(c.id, 'accepted'));
            accBtn.id = `psAcceptChg_${c.id}`;
            btns.append(accBtn);
          }
          if (c.reviewStatus !== 'rejected') {
            const rejBtn = button('保留原安排', 'tideMiniBtn', () => app.setChangeStatus(c.id, 'rejected'));
            rejBtn.id = `psRejectChg_${c.id}`;
            btns.append(rejBtn);
          }
          if (!c.blockedReason && c.op === 'modify_dose' && !planMismatch) {
            const editChgBtn = button('编辑建议', 'tideMiniBtn', () => app.openEditChangeSheet(c));
            editChgBtn.id = `psEditChg_${c.id}`;
            btns.append(editChgBtn);
          }
          card.append(btns);
        } else if (c.reviewStatus === 'expired') {
          const recheckBtn = button('重新核对并重置为待审阅', 'tideMiniBtn accent', () => app.recheckExpiredChange(c.id));
          recheckBtn.id = `psRecheckChg_${c.id}`;
          card.append(recheckBtn);
        }

        diffList.append(card);
      });
    }
    revCard.append(diffList);
    host.append(revCard);

    // 3. 已应用记录与安全差异撤销（严禁恢复整份旧快照覆盖后续已完成或手动编辑）
    const batches = app.state.appliedBatches || [];
    const histCard = el('section', 'psCard');
    histCard.id = 'psAppliedHistoryCard';
    histCard.append(
      el('strong', '', '已应用记录与安全撤销'),
      el('small', 'secondary', '撤销仅精确回滚该批修改过的字段；后续已完成训练、手动编辑、后续批调整与新版处方均会完整保留。'),
    );
    if (!batches.length) {
      histCard.append(el('p', 'note', '尚未应用任何调整批次。'));
    } else {
      const bList = el('div', 'psTaskList');
      batches.forEach((b) => {
        const analysis = b.undone ? null : E.analyzeUndoConflicts(b, app.state);
        const row = el('div', 'psTaskRow');
        row.dataset.batchId = b.batchId;
        const tl = el('div', 'psTaskTitleLine');
        tl.append(
          el('strong', '', b.summary),
          badge(b.undone ? '已安全撤销' : `已应用 · v${b.nextVersion}`, b.undone ? '' : 'ok'),
        );
        row.append(tl, el('small', 'secondary', `包含 ${(b.diffs || []).length} 项差异：${(b.diffs || []).map((d) => d.actionName).join('、')}`));
        if (!b.undone) {
          if (analysis?.conflicts?.length) {
            analysis.conflicts.forEach((cf) => {
              row.append(el('small', 'secondary', `保护提示：${cf.reason}`));
            });
          }
          const uBtn = button(analysis?.conflicts?.length ? '安全撤销（保留受保护后续变动）' : '安全撤销此批调整', 'tideMiniBtn warn', () => app.undoBatch(b.batchId));
          uBtn.id = `psUndoBatch_${b.batchId}`;
          row.append(uBtn);
        } else if (b.undoConflicts?.length) {
          row.append(el('small', 'secondary', `已保留 ${b.undoConflicts.length} 项后续受保护变更，仅回滚 ${b.undoneCount} 项无冲突差异。`));
        }
        bList.append(row);
      });
      histCard.append(bList);
    }
    host.append(histCard);

    // 4. 自动调整策略区分说明
    const autoCard = el('section', 'psCard inset');
    autoCard.append(
      el('strong', '', '自动调整与来源边界'),
      el('small', 'secondary', '系统明确区分：AI 调整建议 / 本地备用调整 / 用户手动修改 / 预先允许的低风险优化 / 必须审阅的变更；绝不为了凑时长或减脂期限而提高康复处方剂量。'),
    );
    host.append(autoCard);

    return host;
  }

  window.PlanStudioViews = {
    DOMAIN_LABEL,
    RX_STATUS_META,
    REVIEW_STATUS_META,
    badge,
    formatDoseLine,
    makeTaskCard,
    renderWeekView,
    renderDayView,
    renderBriefView,
    renderGoalsView,
    renderReviewView,
  };
})();
