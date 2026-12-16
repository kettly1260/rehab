/* Rehab Tide Phase 05 — Plan Studio 确定性引擎（周期边界、DoseV2 时长、共享去重、自然语言与本地备用、原子事务与安全差异撤销） */
(() => {
  'use strict';

  const S = window.TideShell;
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

  function getLocalToday() {
    if (S?.bodyGoalCalc?.localDateKey) return S.bodyGoalCalc.localDateKey();
    const dt = new Date();
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function parseDate(str) {
    const m = String(str || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function formatDate(dt) {
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function addDays(dateStr, delta) {
    const dt = parseDate(dateStr) || new Date();
    dt.setDate(dt.getDate() + Math.round(Number(delta) || 0));
    return formatDate(dt);
  }

  function diffDays(fromStr, toStr) {
    const a = parseDate(fromStr);
    const b = parseDate(toStr);
    if (!a || !b) return 0;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  function shortDateLabel(dateStr) {
    const dt = parseDate(dateStr);
    if (!dt) return dateStr;
    return `${dt.getMonth() + 1}/${dt.getDate()}`;
  }

  function weekdayLabel(dateStr) {
    const dt = parseDate(dateStr);
    if (!dt) return '';
    return `周${'日一二三四五六'[dt.getDay()]}`;
  }

  /* ---------- 1. ISO 周与任意周期日历构建（支持跨月、跨年、首尾不完整周、过期日期、复诊节点） ---------- */
  function getIsoWeekInfo(dateStr) {
    const dt = parseDate(dateStr) || new Date();
    const target = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
    const dayNr = (target.getUTCDay() + 6) % 7; // Mon=0..Sun=6
    target.setUTCDate(target.getUTCDate() - dayNr + 3);
    const isoYear = target.getUTCFullYear();
    const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
    const firstDayNr = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNr + 3);
    const isoWeek = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86400000));
    return {
      isoYear,
      isoWeek,
      key: `${isoYear}-W${String(isoWeek).padStart(2, '0')}`,
      weekdayMon0: dayNr,
      weekdaySun0: dt.getDay(),
    };
  }

  function buildPlanPeriod({
    mode = 'weeks', // 'today' | 'weeks' | 'custom_dates' | 'continue_existing' | 'remaining_only'
    startDate = '',
    endDate = '',
    weeks = 2,
    baseDate = '',
    followUpDate = '',
    restWeekdays = [0],
    tempUnavailableDates = [],
  } = {}) {
    const today = baseDate || getLocalToday();
    let sDate = startDate || today;
    let eDate = endDate;

    if (mode === 'today') {
      sDate = today;
      eDate = today;
    } else if (mode === 'remaining_only') {
      sDate = today;
      if (!eDate || eDate < sDate) {
        const w = Math.max(1, Number(weeks) || 1);
        eDate = addDays(sDate, Math.round(w * 7) - 1);
      }
    } else if (mode === 'custom_dates' && startDate && endDate) {
      sDate = startDate;
      eDate = endDate >= startDate ? endDate : startDate;
    } else {
      const w = Math.max(1, Number(weeks) || 1);
      eDate = addDays(sDate, Math.round(w * 7) - 1);
    }

    const totalDays = Math.max(1, diffDays(sDate, eDate) + 1);
    const restSet = new Set(restWeekdays || []);
    const unavailSet = new Set(tempUnavailableDates || []);

    const days = [];
    for (let i = 0; i < totalDays; i += 1) {
      const date = addDays(sDate, i);
      const iso = getIsoWeekInfo(date);
      const isPast = date < today;
      const isToday = date === today;
      const isUnavailable = unavailSet.has(date);
      const isRest = restSet.has(iso.weekdaySun0) || isUnavailable;
      const postFollowUp = Boolean(followUpDate && date > followUpDate);
      days.push({
        date,
        shortLabel: shortDateLabel(date),
        weekday: weekdayLabel(date),
        weekdaySun0: iso.weekdaySun0,
        isoWeekKey: iso.key,
        isPast,
        isToday,
        isRest,
        isUnavailable,
        postFollowUpRxRecheck: postFollowUp,
      });
    }

    // 按 ISO 自然周分桶，准确标识首尾不足 7 天的不完整周
    const weekMap = new Map();
    days.forEach((d) => {
      if (!weekMap.has(d.isoWeekKey)) {
        weekMap.set(d.isoWeekKey, {
          isoWeekKey: d.isoWeekKey,
          days: [],
          startDate: d.date,
          endDate: d.date,
        });
      }
      const bucket = weekMap.get(d.isoWeekKey);
      bucket.days.push(d);
      bucket.endDate = d.date;
    });

    const weekBuckets = [...weekMap.values()].map((w, idx) => {
      const activeDaysCount = w.days.filter((d) => !d.isRest && !d.isPast).length;
      const spanDaysCount = w.days.length;
      const isPartialWeek = spanDaysCount < 7;
      const hasPostFollowUp = w.days.some((d) => d.postFollowUpRxRecheck);
      return {
        index: idx,
        isoWeekKey: w.isoWeekKey,
        startDate: w.startDate,
        endDate: w.endDate,
        spanDaysCount,
        activeDaysCount,
        isPartialWeek,
        hasPostFollowUp,
        days: w.days,
      };
    });

    return {
      mode,
      today,
      startDate: sDate,
      endDate: eDate,
      totalDays,
      requestedWeeks: Number(weeks) || Number((totalDays / 7).toFixed(1)),
      weeks: weekBuckets,
      days,
      crossesMonth: sDate.slice(0, 7) !== eDate.slice(0, 7),
      crossesYear: sDate.slice(0, 4) !== eDate.slice(0, 4),
    };
  }

  function allocatePartialWeekFreq(goalWeeklyFreq, spanDaysCount, activeDaysCount) {
    if (activeDaysCount <= 0) return 0;
    const proportional = Math.round((Number(goalWeeklyFreq || 1) * spanDaysCount) / 7);
    return Math.max(1, Math.min(activeDaysCount, proportional));
  }

  /* ---------- 2. DoseV2 时长编译与执行资格校验 ---------- */
  function compileTaskDuration(task = {}) {
    const rxStatus = String(task.rxStatus || '').toLowerCase();
    if (rxStatus === 'stopped' || task.hardStopped) {
      return {
        known: false,
        exact: false,
        isRange: false,
        executable: false,
        minSec: 0,
        maxSec: 0,
        display: '已停做（禁止）',
        reason: 'explicit_stopped',
      };
    }

    const evalRes = S?.doseContract?.evaluateDose?.(task.dose, rxStatus || task.status);
    if (!evalRes || !evalRes.complete) {
      return {
        known: false,
        exact: false,
        isRange: false,
        executable: false,
        minSec: 0,
        maxSec: 0,
        display: '待确认剂量（不估算）',
        reason: evalRes?.reason || 'missing_dose',
        missingFields: evalRes?.missingFields || ['dose'],
      };
    }

    const d = task.dose || {};
    const mode = String(d.mode || 'reps').toLowerCase();
    const sets = Math.max(1, Number(d.sets || 1));
    const reps = Number(d.reps || 0);
    const work = Number(d.setDurationSec ?? d.holdSec ?? d.repDurationSec ?? d.work ?? 0);
    const isAlt = mode.startsWith('alt') || d.sideMode === 'both-sequential' || String(d.side || '').includes('交替');
    const sides = isAlt ? 2 : 1;
    const setRest = Math.max(0, Number(d.rest ?? d.restAfterSetSec ?? 45));
    const switchRest = isAlt ? Math.max(0, Number(d.restBetweenSidesSec ?? 10)) : 0;
    const actionRest = Math.max(0, Number(d.actionRest ?? d.restAfterItemSec ?? 30));

    const totalSwitchRest = sides > 1 ? sets * switchRest : 0;
    const totalSetRest = sets > 1 ? (sets - 1) * setRest : 0;
    const totalTrailingRest = actionRest;

    if (mode === 'hold' || mode === 'alt-hold' || mode === 'timed-set' || mode === 'repeated-hold') {
      const workTotal = mode === 'repeated-hold'
        ? sets * sides * Math.max(1, reps) * work
        : sets * sides * work;
      const sec = Math.round(workTotal + totalSwitchRest + totalSetRest + totalTrailingRest);
      return {
        known: true,
        exact: true,
        isRange: false,
        executable: true,
        minSec: sec,
        maxSec: sec,
        workSec: workTotal,
        restSec: totalSwitchRest + totalSetRest + totalTrailingRest,
        display: formatMinRange(sec, sec, true),
        reason: 'ok',
      };
    }

    if (mode === 'paced-reps' && work > 0) {
      const workTotal = sets * sides * reps * work;
      const sec = Math.round(workTotal + totalSwitchRest + totalSetRest + totalTrailingRest);
      return {
        known: true,
        exact: true,
        isRange: false,
        executable: true,
        minSec: sec,
        maxSec: sec,
        workSec: workTotal,
        restSec: totalSwitchRest + totalSetRest + totalTrailingRest,
        display: formatMinRange(sec, sec, true),
        reason: 'ok',
      };
    }

    // manual-reps（手动计次）：无单次节拍时长时诚实输出估算范围，不伪装成精确秒数
    const perRepMin = 2.5;
    const perRepMax = 4.0;
    const minSec = Math.round(sets * sides * reps * perRepMin + totalSwitchRest + totalSetRest + totalTrailingRest);
    const maxSec = Math.round(sets * sides * reps * perRepMax + totalSwitchRest + totalSetRest + totalTrailingRest);
    return {
      known: true,
      exact: false,
      isRange: true,
      executable: true,
      minSec,
      maxSec,
      workSec: Math.round(sets * sides * reps * 3.2),
      restSec: totalSwitchRest + totalSetRest + totalTrailingRest,
      display: formatMinRange(minSec, maxSec, false),
      reason: 'manual_reps_estimated',
    };
  }

  function formatMinRange(minSec, maxSec, exact = true) {
    if (minSec <= 0 && maxSec <= 0) return '0 分钟';
    const minM = Math.max(1, Math.round(minSec / 60));
    const maxM = Math.max(1, Math.round(maxSec / 60));
    if (exact || minM === maxM) return exact ? `${minM} 分钟` : `约 ${minM} 分钟`;
    return `约 ${minM}–${maxM} 分钟`;
  }

  /* ---------- 3. 共享动作去重与统计口径（(n-1)*T 真实计算，不固定减 15m） ---------- */
  function computeScheduleAccounting(plan = {}, activeGoals = [], filterDates = null) {
    const activeGoalIds = new Set((activeGoals || []).map((g) => g.id));
    const dateSet = Array.isArray(filterDates) ? new Set(filterDates) : null;
    const tasks = (plan.tasks || []).filter((t) => !t.deleted && (!dateSet || dateSet.has(t.date)));

    const perGoal = {};
    (activeGoals || []).forEach((g) => {
      perGoal[g.id] = {
        goalId: g.id,
        label: g.label,
        domain: g.domain,
        requiredMinutesPerSession: g.sessionMinutes,
        requiredWeeklyFreq: g.weeklyFreq,
        requiredWeeklyMinutes: g.sessionMinutes * g.weeklyFreq,
        plannedContributionMinSec: 0,
        plannedContributionMaxSec: 0,
        completedMinSec: 0,
        completedMaxSec: 0,
        sessionKeys: new Set(),
        completedSessionKeys: new Set(),
        taskCount: 0,
      };
    });

    let actualPlannedMinSec = 0;
    let actualPlannedMaxSec = 0;
    let completedMinSec = 0;
    let completedMaxSec = 0;
    let remainingMinSec = 0;
    let remainingMaxSec = 0;
    let unknownDoseTasks = 0;
    let stoppedTasks = 0;
    let hasApproximate = false;

    const trainingDays = new Set();
    const sessionKeys = new Set();
    const sharedInstances = [];
    let executableInstancesCount = 0;

    tasks.forEach((task) => {
      if (task.rxStatus === 'stopped' || task.hardStopped) {
        stoppedTasks += 1;
        return;
      }
      const dur = compileTaskDuration(task);
      const linkedGoalIds = (task.goalIds || []).filter((id) => activeGoalIds.has(id));
      const isDone = task.status === 'done';

      if (!dur.known) {
        unknownDoseTasks += 1;
        linkedGoalIds.forEach((gid) => {
          if (perGoal[gid]) perGoal[gid].taskCount += 1;
        });
        return;
      }

      if (!dur.exact) hasApproximate = true;
      executableInstancesCount += 1;

      const sKey = `${task.date}::${task.sessionId || 'main'}`;
      trainingDays.add(task.date);
      sessionKeys.add(sKey);

      // 物理实际执行时间只计入一次（绝不按目标数量重复累计）
      actualPlannedMinSec += dur.minSec;
      actualPlannedMaxSec += dur.maxSec;

      if (isDone) {
        completedMinSec += dur.minSec;
        completedMaxSec += dur.maxSec;
      } else {
        remainingMinSec += dur.minSec;
        remainingMaxSec += dur.maxSec;
      }

      // 各目标贡献分别累计（保留全部 >=2 或 >=3 个目标）
      linkedGoalIds.forEach((gid) => {
        const bucket = perGoal[gid];
        if (!bucket) return;
        bucket.taskCount += 1;
        bucket.plannedContributionMinSec += dur.minSec;
        bucket.plannedContributionMaxSec += dur.maxSec;
        bucket.sessionKeys.add(sKey);
        if (isDone) {
          bucket.completedMinSec += dur.minSec;
          bucket.completedMaxSec += dur.maxSec;
          bucket.completedSessionKeys.add(sKey);
        }
      });

      // 同一动作执行实例关联 n >= 2 个有效目标，重复贡献为 (n - 1) * T
      if (linkedGoalIds.length >= 2) {
        const n = linkedGoalIds.length;
        sharedInstances.push({
          taskId: task.taskId,
          actionId: task.actionId,
          date: task.date,
          name: task.name,
          goalIds: linkedGoalIds,
          goalCount: n,
          singleMinSec: dur.minSec,
          singleMaxSec: dur.maxSec,
          savedMinSec: (n - 1) * dur.minSec,
          savedMaxSec: (n - 1) * dur.maxSec,
          displaySingle: dur.display,
          displaySaved: formatMinRange((n - 1) * dur.minSec, (n - 1) * dur.maxSec, dur.exact),
        });
      }
    });

    const goalList = Object.values(perGoal).map((g) => ({
      ...g,
      sessionsCount: g.sessionKeys.size,
      completedSessionsCount: g.completedSessionKeys.size,
      plannedContributionMin: Math.round(((g.plannedContributionMinSec + g.plannedContributionMaxSec) / 2) / 60),
      completedMin: Math.round(((g.completedMinSec + g.completedMaxSec) / 2) / 60),
      plannedDisplay: formatMinRange(g.plannedContributionMinSec, g.plannedContributionMaxSec, !hasApproximate),
    }));

    const totalContributionMinSec = goalList.reduce((acc, g) => acc + g.plannedContributionMinSec, 0);
    const totalContributionMaxSec = goalList.reduce((acc, g) => acc + g.plannedContributionMaxSec, 0);
    const sharedSavedMinSec = sharedInstances.reduce((acc, s) => acc + s.savedMinSec, 0);
    const sharedSavedMaxSec = sharedInstances.reduce((acc, s) => acc + s.savedMaxSec, 0);

    const exactKnown = !hasApproximate && unknownDoseTasks === 0;
    const actualDisplay = unknownDoseTasks > 0
      ? `${formatMinRange(actualPlannedMinSec, actualPlannedMaxSec, false)}（另有 ${unknownDoseTasks} 项待确认）`
      : formatMinRange(actualPlannedMinSec, actualPlannedMaxSec, !hasApproximate);

    return {
      actualPlannedMinSec,
      actualPlannedMaxSec,
      actualPlannedMin: Math.round(((actualPlannedMinSec + actualPlannedMaxSec) / 2) / 60),
      actualDisplay,
      completedMinSec,
      completedMaxSec,
      completedMin: Math.round(((completedMinSec + completedMaxSec) / 2) / 60),
      completedDisplay: formatMinRange(completedMinSec, completedMaxSec, !hasApproximate),
      remainingMinSec,
      remainingMaxSec,
      remainingMin: Math.round(((remainingMinSec + remainingMaxSec) / 2) / 60),
      remainingDisplay: formatMinRange(remainingMinSec, remainingMaxSec, !hasApproximate),
      totalContributionMinSec,
      totalContributionMaxSec,
      totalContributionMin: Math.round(((totalContributionMinSec + totalContributionMaxSec) / 2) / 60),
      totalContributionDisplay: formatMinRange(totalContributionMinSec, totalContributionMaxSec, !hasApproximate),
      sharedSavedMinSec,
      sharedSavedMaxSec,
      sharedSavedMin: Math.round(((sharedSavedMinSec + sharedSavedMaxSec) / 2) / 60),
      sharedSavedDisplay: formatMinRange(sharedSavedMinSec, sharedSavedMaxSec, !hasApproximate),
      sharedInstances,
      unknownDoseTasks,
      stoppedTasks,
      hasApproximate,
      exactKnown,
      perGoal: goalList,
      frequency: {
        trainingDaysCount: trainingDays.size,
        totalSessionsCount: sessionKeys.size,
        actionInstancesCount: executableInstancesCount,
      },
    };
  }

  function evaluateBudgetConflict(activeGoals = [], availability = {}, weekAccounting = null) {
    const rawRequiredMin = activeGoals.reduce((sum, g) => sum + (Number(g.sessionMinutes || 0) * Number(g.weeklyFreq || 0)), 0);
    const weeklyAvail = Number(availability?.weeklyAvailableMinutes ?? 0);
    const sharedSaved = Number(weekAccounting?.sharedSavedMin || 0);
    const netRequiredMin = Math.max(0, rawRequiredMin - sharedSaved);
    const deficitRawMin = weeklyAvail > 0 ? Math.max(0, rawRequiredMin - weeklyAvail) : 0;
    const deficitNetMin = weeklyAvail > 0 ? Math.max(0, netRequiredMin - weeklyAvail) : 0;

    return {
      rawRequiredMin,
      weeklyAvailableMin: weeklyAvail,
      sharedSavedMin: sharedSaved,
      netRequiredMin,
      deficitRawMin,
      deficitNetMin,
      hasConflict: weeklyAvail > 0 && deficitNetMin > 0,
      hasRawOverlapNeed: weeklyAvail > 0 && deficitRawMin > 0,
      options: weeklyAvail > 0 && deficitNetMin > 0 ? [
        { id: 'increase_avail', label: `将每周可用时间扩充 ${deficitNetMin} 分钟至 ${netRequiredMin} 分钟` },
        { id: 'increase_sharing', label: '通过跨目标共享动作减少重复用时（保留各目标目标分钟数）' },
        { id: 'adjust_low_prio', label: '仅在「本次计划」临时调低低优先级目标频率（不改长期配置）' },
      ] : [],
    };
  }

  /* ---------- 4. 长期规则匹配、统一处方校验与保护守卫 ---------- */
  const RULE_PROTECT_VERB_RE = /锁定|保护|保留|不变|不动|勿动|不要.*(?:删|改|动|调|减|加)|不可.*(?:删|改|动|调|减|加)|禁止.*(?:删|改|动|调|减|加)/;
  const RULE_RX_PROTECT_RE = /(?:康复师|处方).*(?:不要|别|勿|不可|禁止).*(?:改|调|删|动|变)/;

  function parseZhOrArabicNumber(raw) {
    const s = String(raw || '').trim();
    if (!s) return NaN;
    if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
    if (s === '半') return 0.5;
    if (s === '两') return 2;
    const map = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    if (s === '十') return 10;
    if (s.includes('十')) {
      const [h, t] = s.split('十');
      const tens = h ? (map[h] ?? NaN) : 1;
      const ones = t ? (map[t] ?? NaN) : 0;
      return tens * 10 + ones;
    }
    return map[s] ?? NaN;
  }

  function getAuthoritativeRx(profileSnap = null) {
    return S?.planStudioHandoff?.read?.()?.activePrescription || profileSnap?.activePrescription || null;
  }

  function isActionStoppedInRx(actionId, rx = null) {
    if (!actionId || !rx?.actions) return false;
    return rx.actions.some((a) => a.actionId === actionId && a.status === 'stopped');
  }

  function isTaskExecutable(task, rx = null) {
    if (!task || task.deleted || task.status === 'done') return false;
    if (task.rxStatus === 'stopped' || task.hardStopped) return false;
    const authRx = rx || getAuthoritativeRx(null);
    if (authRx && isActionStoppedInRx(task.actionId, authRx)) return false;
    const rxAct = authRx?.actions?.find((a) => a.actionId === task.actionId);
    if (authRx && !rxAct && task.sourceKind === 'prescription' && authRx.updateMode === 'replace') {
      return false;
    }
    const effectiveStatus = rxAct?.status || task.rxStatus || task.status;
    if (effectiveStatus === 'stopped') return false;
    if (rxAct) {
      const rxEval = S?.doseContract?.evaluateDose?.(rxAct.dose, rxAct.status);
      const rxIsPending = rxAct.doseMissing || rxAct.doseSource === 'pending' || !rxEval?.complete;
      if (rxIsPending && task.doseConfirmedRxVersion !== authRx.version) {
        return false;
      }
      if (task.sourceKind === 'prescription' && task.rxVersion && authRx.version && task.rxVersion !== authRx.version && computeDoseFieldChanges(task.dose, rxAct.dose).length > 0) {
        return false;
      }
    }
    return compileTaskDuration({ ...task, rxStatus: effectiveStatus, hardStopped: false }).executable;
  }

  function checkDayRxConsistency(tasks = [], profileSnap = null) {
    const latestEnv = S?.planStudioHandoff?.readEnvelope?.();
    const latestRx = latestEnv?.snapshot?.activePrescription || getAuthoritativeRx(profileSnap);
    const loadedRxVer = profileSnap?.activePrescription?.version || '';
    const latestRxVer = latestRx?.version || loadedRxVer;
    const rxMap = new Map((latestRx?.actions || []).map((a) => [a.actionId, a]));
    const conflicts = [];

    (tasks || []).forEach((t) => {
      if (!t || t.deleted || t.status === 'done') return;
      const rxAct = rxMap.get(t.actionId);
      if (rxAct?.status === 'stopped') {
        if (t.rxStatus !== 'stopped' || !t.hardStopped) {
          conflicts.push({
            taskId: t.taskId,
            actionId: t.actionId,
            actionName: t.name,
            code: 'stopped_in_latest_rx',
            reason: `「${t.name}」在最新有效处方 ${latestRxVer} 中已明确停做，必须先同步后再继续`,
          });
        }
        return;
      }
      if (!rxAct && t.sourceKind === 'prescription' && latestRx?.updateMode === 'replace') {
        conflicts.push({
          taskId: t.taskId,
          actionId: t.actionId,
          actionName: t.name,
          code: 'removed_by_replace',
          reason: `「${t.name}」已在最新完整替换处方 ${latestRxVer} 中移出，不能继续按旧处方启动`,
        });
        return;
      }
      if (rxAct) {
        const evalRx = S?.doseContract?.evaluateDose?.(rxAct.dose, rxAct.status);
        const rxPending = rxAct.doseMissing || rxAct.doseSource === 'pending' || !evalRx?.complete;
        if (rxPending) {
          const alreadyIsolated = t.doseSource === 'pending' && !isTaskExecutable(t, latestRx) && t.rxVersion === latestRxVer;
          if (!alreadyIsolated && t.doseConfirmedRxVersion !== latestRxVer) {
            conflicts.push({
              taskId: t.taskId,
              actionId: t.actionId,
              actionName: t.name,
              code: 'pending_in_latest_rx',
              reason: `「${t.name}」在处方 ${latestRxVer} 中剂量待确认，禁止直接沿用旧剂量执行`,
            });
          }
          return;
        }
        if (t.sourceKind === 'prescription' && !rxPending) {
          const doseDiff = computeDoseFieldChanges(t.dose, rxAct.dose);
          if (doseDiff.length > 0 && t.rxVersion !== latestRxVer) {
            conflicts.push({
              taskId: t.taskId,
              actionId: t.actionId,
              actionName: t.name,
              code: 'stale_rx_dose',
              reason: `「${t.name}」在 ${latestRxVer} 中剂量已调整（原任务仍为 ${t.rxVersion || '旧版'}），请先同步最新处方剂量`,
            });
          }
        }
      }
    });

    return {
      consistent: conflicts.length === 0,
      latestRxVersion: latestRxVer,
      loadedRxVersion: loadedRxVer,
      conflicts,
    };
  }

  function reconcileTaskWithActiveRx(task, rx) {
    if (!task || !rx || task.status === 'done') return { changed: false, removed: false };
    const rxMap = new Map((rx.actions || []).map((a) => [a.actionId, a]));
    const rxAct = rxMap.get(task.actionId);
    const prevRxVer = task.rxVersion || '';
    const isNewRxVer = Boolean(rx.version && prevRxVer && rx.version !== prevRxVer);
    const prevRxStatus = task.rxStatus;
    const prevWasStopped = task.rxStatus === 'stopped' || Boolean(task.hardStopped);

    if (!rxAct) {
      if (task.sourceKind === 'prescription' && rx.updateMode === 'replace') {
        task.deleted = true;
        task.removedByRxReplace = rx.version || '';
        return { changed: true, removed: true };
      }
      return { changed: false, removed: false };
    }

    task.rxVersion = rx.version || task.rxVersion;
    task.rxStatus = rxAct.status;
    task.hardStopped = rxAct.status === 'stopped';
    if (rxAct.status === 'stopped') {
      task.dose = clone(rxAct.dose || { mode: task.dose?.mode || 'reps', sets: 0, reps: 0, work: 0, side: task.dose?.side || '双侧', loadKg: null });
      task.painRule = '禁止';
      task.locked = true;
      task.doseSource = 'clinician';
      return { changed: true, stopped: true, removed: false };
    }

    if (prevWasStopped && !task.manualEditVersion) {
      task.locked = false;
    }

    // 新版处方若标记为剂量待确认（null/不完整），优先级高于任务锁定或旧版手动标识
    const evalRx = S?.doseContract?.evaluateDose?.(rxAct.dose, rxAct.status);
    const rxIsPending = rxAct.doseSource === 'pending' || Boolean(rxAct.doseMissing) || !evalRx?.complete;
    if (rxIsPending) {
      if (task.doseConfirmedRxVersion !== rx.version) {
        task.dose = clone(rxAct.dose);
        task.doseSource = 'pending';
        task.painRule = rxAct.painRule || task.painRule;
        return { changed: true, removed: false };
      }
      return { changed: prevRxStatus !== task.rxStatus, removed: false };
    }

    if (rxAct.status === 'watch') {
      const rxSets = rxAct.dose?.sets;
      const rxReps = rxAct.dose?.reps;
      const rxWork = rxAct.dose?.work;
      if (isNewRxVer || !task.manualEditVersion || task.sourceKind === 'prescription') {
        task.dose = clone(rxAct.dose);
        task.doseSource = rxAct.doseSource || 'clinician';
      } else if (task.dose) {
        if (rxSets != null && task.dose.sets != null && task.dose.sets > rxSets) task.dose.sets = rxSets;
        if (rxReps != null && task.dose.reps != null && task.dose.reps > rxReps) task.dose.reps = rxReps;
        if (rxWork != null && task.dose.work != null && task.dose.work > rxWork) task.dose.work = rxWork;
      }
      task.painRule = rxAct.painRule || task.painRule;
      return { changed: true, removed: false };
    }

    if (isNewRxVer || task.sourceKind === 'prescription' || prevWasStopped || !task.manualEditVersion) {
      task.dose = clone(rxAct.dose);
      task.doseSource = rxAct.doseSource || 'clinician';
      task.painRule = rxAct.painRule || task.painRule;
    }
    return { changed: true, removed: false };
  }

  function reconcilePlanWithActiveRx(plan, profileSnap = null) {
    const rx = getAuthoritativeRx(profileSnap);
    if (!plan || !Array.isArray(plan.tasks) || !rx) {
      return { changedCount: 0, stoppedIds: [], removedIds: [] };
    }
    let changedCount = 0;
    const stoppedIds = [];
    const removedIds = [];
    plan.tasks.forEach((t) => {
      const res = reconcileTaskWithActiveRx(t, rx);
      if (res.changed) changedCount += 1;
      if (res.stopped) stoppedIds.push(t.actionId);
      if (res.removed) removedIds.push(t.actionId);
    });
    return { changedCount, stoppedIds, removedIds };
  }

  function getActiveRules(profileSnap, studioRules = []) {
    const merged = [
      ...(profileSnap?.longTermRules || []),
      ...(studioRules || []),
    ];
    const seen = new Set();
    return merged.filter((r) => {
      if (!r || seen.has(r.id)) return false;
      seen.add(r.id);
      return r.status === 'active';
    });
  }

  function isActionProtectedByRule(task, activeRules = [], profileSnap = null) {
    const name = String(task?.name || '');
    return activeRules.some((r) => {
      if (r.actionId && r.actionId === task.actionId) return true;
      if (r.text && name && r.text.includes(name) && RULE_PROTECT_VERB_RE.test(r.text)) return true;
      if (r.text && RULE_RX_PROTECT_RE.test(r.text) && profileSnap && isRxProtected(task, profileSnap)) return true;
      return false;
    });
  }

  function isRxProtected(task, profileSnap) {
    if (!task) return false;
    if (task.sourceKind === 'prescription' || Boolean(task.prescriptionActionId)) return true;
    const rxActions = profileSnap?.activePrescription?.actions || [];
    return rxActions.some((a) => a.actionId === task.actionId);
  }

  /* ---------- 5. 自然语言局部修改 & 本地备用（遵守全部有效约束） ---------- */
  function parseNaturalPlanRequest(rawText, ctx = {}, { forceFallback = false } = {}) {
    const text = String(rawText || '').trim();
    const {
      plan,
      profileSnap,
      selectedDate,
      period,
      studioRules = [],
    } = ctx;

    const activeRules = getActiveRules(profileSnap, studioRules);
    const activeRx = getAuthoritativeRx(profileSnap);
    const rxVersion = activeRx?.version || 'R8';
    const rxActions = activeRx?.actions || [];
    const targetPlanId = plan?.id || '';
    const targetPlanName = plan?.name || '';
    const sourceKind = forceFallback ? 'local_fallback' : 'ai';
    const sourceLabel = forceFallback ? '本地备用调整（AI 不可用时安全降级）' : '计划调整建议';

    if (!text) {
      return { ok: false, needsClarification: true, message: '请输入调整要求，例如「明天力量训练缩短到 20 分钟」。' };
    }

    // 检查是否触及明确停做动作（例如尝试把停做动作加回）
    const stoppedMatch = rxActions.find((a) => a.status === 'stopped' && a.name && text.includes(a.name));
    if (stoppedMatch && !/停做|保持停做|禁止/.test(text)) {
      return {
        ok: true,
        scope: 'specific_action',
        sourceKind,
        summary: `安全拦截：「${stoppedMatch.name}」在当前处方 ${rxVersion} 中为明确停做，不可通过计划微调加入。`,
        changes: [
          {
            id: `chg-${Date.now().toString(36)}-blk`,
            targetPlanId,
            targetPlanName,
            sourceKind,
            sourceLabel,
            scope: 'specific_action',
            op: 'add',
            date: selectedDate,
            actionId: stoppedMatch.actionId,
            actionName: stoppedMatch.name,
            beforeText: `当前处方 ${rxVersion}：明确停做（禁止）`,
            afterText: '已拦截：需先在「我的 → 康复处方」录入最新康复师恢复处方',
            reason: '自然语言调整及本地备用方案均不得解除康复师明确停做限制。',
            timeDeltaMin: 0,
            goalImpact: '保护右膝安全边界',
            touchesPrescription: true,
            touchesLocked: false,
            touchesDone: false,
            riskLevel: 'blocked',
            requiresConfirm: true,
            blockedReason: `明确停做禁忌（${rxVersion}）不可绕过`,
            reviewStatus: 'blocked',
          },
        ],
      };
    }

    // 规则意图识别（必须进入用户确认入口，不得静默自动写入长期规则）
    if (/以后|长期|每次.*都|永远|不要自动修改康复师/.test(text)) {
      const ruleText = text.replace(/^(请|帮我)/, '').trim();
      return {
        ok: true,
        scope: 'new_long_term_rule',
        sourceKind,
        summary: '识别到可能的长期规则请求，请确认生效范围（未自动永久保存）。',
        ruleCandidate: {
          id: `rule-cand-${Date.now().toString(36)}`,
          text: ruleText,
          suggestedScope: 'long_term',
          note: '长期偏好不能解除医生或康复师明确禁忌。',
        },
        changes: [],
      };
    }

    // 体型目标周期调整意图（同时支持中文数字如「两周」与阿拉伯数字）
    const bodyCycleNumMatch = text.match(/([一二两三四五六七八九十半\d]+(?:\.\d+)?)\s*(?:个)?\s*(周|星期|天|月)/);
    if (/减脂|增肌|减重|体型|体重|目标周期/.test(text) && bodyCycleNumMatch) {
      const val = parseZhOrArabicNumber(bodyCycleNumMatch[1]);
      if (Number.isFinite(val) && val > 0) {
        const unit = bodyCycleNumMatch[2];
        const mul = unit === '天' ? 1 : unit === '月' ? 30 : 7;
        const nextDays = Math.max(1, Math.round(val * mul));
        return {
          ok: true,
          scope: 'body_goal_cycle',
          sourceKind,
          summary: `已识别体型目标周期调整为 ${nextDays} 天（不影响康复、力量与有氧训练目标）。`,
          bodyGoalCycleProposal: {
            desiredDurationDays: nextDays,
            reason: '仅调整体型营养参考周期；需前往「我的 → 健康目标与体型」确认后生效，绝不会改动当天训练动作。',
          },
          changes: [],
        };
      }
    }

    // 否定句与禁止加练约束守卫（例如「本周不要增加有氧」绝不能反过来新增单车）
    const NEGATED_ADD_RE = /(?:不要|别|勿|无需|不再|取消|禁止|避免|先不|暂不|不想|不能|不)\s*(?:再|去)?\s*(?:增加|加一次|安排一次|加练|新增|添加|多加)/;
    if (NEGATED_ADD_RE.test(text) && /有氧|单车|力量|加练|训练/.test(text)) {
      const ruleText = text.replace(/^(请|帮我)/, '').trim();
      return {
        ok: true,
        scope: 'new_rule_constraint',
        sourceKind,
        summary: `已理解约束「${ruleText}」：未增加或改写任何训练任务；如需保存为本计划约束请在下方确认。`,
        ruleCandidate: {
          id: `rule-neg-${Date.now().toString(36)}`,
          text: ruleText,
          suggestedScope: 'current_plan',
          note: '确认后仅作为范围约束，不会自动添加或修改已有计划项。',
        },
        changes: [],
      };
    }

    // 模糊请求必须先询问澄清，不通过关键词瞎猜批量改期
    if (text.length < 6 || (/调整一下|少练点|改一下|换个时间/.test(text) && !/明天|今天|周五|周六|周[一二三四日]|力量|有氧|康复/.test(text))) {
      return {
        ok: true,
        needsClarification: true,
        scope: 'ambiguous',
        summary: '您的描述缺少明确日期或目标范围，请补充后再生成建议：',
        questions: [
          '您希望调整哪一天（例如明天、周五或剩余周期）？',
          '主要调整哪个目标（力量、有氧，或保持康复处方不变）？',
        ],
        changes: [],
      };
    }

    const tasks = plan?.tasks || [];
    const changes = [];
    const tomorrow = addDays(period?.today || getLocalToday(), 1);
    const restDateSet = new Set((period?.days || []).filter((d) => d.isRest).map((d) => d.date));

    // 场景 A：指定日期（明天）力量训练缩短
    if (/明天/.test(text) && /力量/.test(text) && /缩短|减|控制|分钟/.test(text)) {
      const minMatch = text.match(/(\d+)\s*分钟/);
      const targetMin = minMatch ? Number(minMatch[1]) : 20;
      const targetTasks = tasks.filter((t) =>
        t.date === tomorrow
        && !t.deleted
        && t.status !== 'done'
        && !restDateSet.has(t.date)
        && (t.goalIds || []).includes('goal-strength')
        && !isRxProtected(t, profileSnap)
        && !t.locked
        && !isActionProtectedByRule(t, activeRules, profileSnap),
      );
      if (targetTasks.length) {
        const picked = targetTasks[targetTasks.length - 1];
        const nextSets = Math.max(1, Number(picked.dose?.sets || 3) - 1);
        changes.push({
          id: `chg-${Date.now().toString(36)}-str`,
          targetPlanId,
          targetPlanName,
          sourceKind,
          sourceLabel,
          scope: 'single_day',
          op: 'modify_dose',
          date: tomorrow,
          taskId: picked.taskId,
          actionId: picked.actionId,
          actionName: picked.name,
          beforeText: `${picked.dose?.sets ?? '—'} 组 × ${picked.dose?.reps ?? '—'} 次`,
          afterText: `${nextSets} 组 × ${picked.dose?.reps ?? '—'} 次（目标将明日力量控制在约 ${targetMin} 分钟内）`,
          patchDose: { ...clone(picked.dose), sets: nextSets },
          reason: `仅修改明日（${tomorrow}）非处方且未受规则保护的力量动作，其余日期与康复处方保持不变。`,
          timeDeltaMin: -4,
          goalImpact: '下肢与上肢基础力量（仅明日单日微调）',
          touchesPrescription: false,
          touchesLocked: Boolean(picked.locked),
          touchesDone: picked.status === 'done',
          riskLevel: 'low',
          requiresConfirm: false,
          reviewStatus: 'pending',
        });
      } else {
        return {
          ok: true,
          scope: 'single_day',
          sourceKind,
          summary: `明日（${tomorrow}）没有可安全缩减的未锁定非处方力量动作（已保护处方、长期规则与锁定任务，未改写其他日期）。`,
          changes: [],
        };
      }
    }

    // 场景 B：本周增加一次有氧（严格排除否定词）
    if (!NEGATED_ADD_RE.test(text) && (/有氧|单车|减脂/.test(text)) && (/(?:增加|加一次|安排一次|加练|新增)/.test(text))) {
      const availDay = (period?.days || []).find((d) => !d.isPast && !d.isRest && d.date !== selectedDate)
        || (period?.days || []).find((d) => !d.isPast && !d.isRest);
      if (!availDay) {
        return {
          ok: true,
          scope: 'single_day',
          sourceKind,
          summary: '当前周期内除休息日外暂无可安排的可用日期，未强行往休息日塞入有氧任务。',
          changes: [],
        };
      }
      changes.push({
        id: `chg-${Date.now().toString(36)}-cardio`,
        targetPlanId,
        targetPlanName,
        sourceKind,
        sourceLabel,
        scope: 'single_day',
        op: 'add',
        date: availDay.date,
        actionId: 'act-zone2-bike',
        actionName: '室内功率单车 Zone 2',
        newTask: {
          actionId: 'act-zone2-bike',
          name: '室内功率单车 Zone 2',
          category: 'main',
          kind: 'cardio',
          sourceKind: forceFallback ? 'local_fallback' : 'ai',
          goalIds: ['goal-cardio'],
          dose: { mode: 'hold', sets: 1, reps: 0, work: 1500, rest: 0, actionRest: 0, side: '持续', loadKg: null },
          doseSource: forceFallback ? 'local_fallback' : 'ai_draft',
          painRule: '≤ 2/10',
          locked: false,
          sessionId: 'ses-cardio-extra',
        },
        beforeText: `${availDay.date} 尚未安排额外有氧`,
        afterText: `新增「室内功率单车 Zone 2」1 组 × 25 分钟（避开休息日与高冲击）`,
        reason: '选择非休息日补充低冲击有氧，遵守右膝减震约束与其余日期原有安排。',
        timeDeltaMin: 25,
        goalImpact: '低冲击有氧减脂 +25 分钟',
        touchesPrescription: false,
        touchesLocked: false,
        touchesDone: false,
        riskLevel: 'low',
        requiresConfirm: false,
        reviewStatus: 'pending',
      });
    }

    // 场景 C：周五没时间，调整到周六（或周X调整到周Y）
    const moveMatch = text.match(/周([一二三四五六日天]).*(?:调整到|移到|改到|挪到).*周([一二三四五六日天])/);
    if (moveMatch) {
      const wdMap = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
      const fromWd = wdMap[moveMatch[1]];
      const toWd = wdMap[moveMatch[2]];
      const fromDay = (period?.days || []).find((d) => !d.isPast && d.weekdaySun0 === fromWd);
      const toDay = (period?.days || []).find((d) => !d.isPast && !d.isRest && d.weekdaySun0 === toWd && (!fromDay || d.date >= fromDay.date));
      if (fromDay && toDay) {
        const movable = tasks.filter((t) =>
          t.date === fromDay.date
          && !t.deleted
          && t.status !== 'done'
          && !t.locked
          && !isActionProtectedByRule(t, activeRules, profileSnap),
        );
        movable.forEach((t, i) => {
          const isRx = isRxProtected(t, profileSnap);
          changes.push({
            id: `chg-${Date.now().toString(36)}-mv-${i}`,
            targetPlanId,
            targetPlanName,
            sourceKind,
            sourceLabel,
            scope: 'single_day',
            op: 'move',
            date: fromDay.date,
            targetDate: toDay.date,
            taskId: t.taskId,
            actionId: t.actionId,
            actionName: t.name,
            beforeText: `${fromDay.date}（${fromDay.weekday}）`,
            afterText: `移至 ${toDay.date}（${toDay.weekday}）`,
            reason: `仅迁移明确指定的 ${fromDay.weekday} 未完成任务至 ${toDay.weekday}，不批量改动其他日期。`,
            timeDeltaMin: 0,
            goalImpact: '保持各目标总时长不变，仅调整执行日',
            touchesPrescription: isRx,
            touchesLocked: Boolean(t.locked),
            touchesDone: false,
            riskLevel: isRx ? 'review' : 'low',
            requiresConfirm: isRx,
            reviewStatus: 'pending',
          });
        });
      }
    }

    // 场景 D：明确保留/锁定某个康复动作或康复训练不变
    if (/保留|不变|锁定/.test(text) && /康复|臀桥|伸膝|外展/.test(text)) {
      const targetRx = tasks.filter((t) =>
        !t.deleted
        && t.status !== 'done'
        && (isRxProtected(t, profileSnap) || (t.goalIds || []).includes('goal-rehab'))
        && (!/臀桥|伸膝|外展/.test(text) || (t.name.includes('臀桥') && /臀桥/.test(text)) || (t.name.includes('伸膝') && /伸膝/.test(text)) || (t.name.includes('外展') && /外展/.test(text))),
      ).slice(0, 2);
      targetRx.forEach((t, idx) => {
        changes.push({
          id: `chg-${Date.now().toString(36)}-lk-${idx}`,
          targetPlanId,
          targetPlanName,
          sourceKind,
          sourceLabel,
          scope: 'specific_action',
          op: 'lock',
          date: t.date,
          taskId: t.taskId,
          actionId: t.actionId,
          actionName: t.name,
          beforeText: t.locked ? '已锁定' : '未锁定（可能随排程建议调整）',
          afterText: '锁定保护：保留治疗师处方要求，禁止 AI 自动修改或移除',
          reason: '响应您的要求，为有效康复项目添加保护锁。',
          timeDeltaMin: 0,
          goalImpact: '保障康复处方执行一致性',
          touchesPrescription: true,
          touchesLocked: false,
          touchesDone: false,
          riskLevel: 'review',
          requiresConfirm: true,
          reviewStatus: 'pending',
        });
      });
    }

    // 仅当显式启用本地备用降级或存在明确的负荷/休息/微调意图时，才生成安全组间休息调整；禁止无匹配乱改任意任务
    const hasExplicitTuneIntent = forceFallback || /休息|节奏|强度|微调|缩短|减短|轻一点|轻松|减压|缓解/.test(text);
    if (!changes.length && hasExplicitTuneIntent) {
      const todayKey = period?.today || getLocalToday();
      const preferredDate = /今天|今日/.test(text) ? todayKey : /明天/.test(text) ? tomorrow : selectedDate;
      const isEligible = (t) => !t.deleted
        && t.status !== 'done'
        && !t.locked
        && !restDateSet.has(t.date)
        && !isRxProtected(t, profileSnap)
        && !isActionProtectedByRule(t, activeRules, profileSnap)
        && t.rxStatus !== 'watch'
        && Number(t.dose?.rest || 0) > 0;
      const cand = tasks.find((t) => t.date === preferredDate && isEligible(t))
        || tasks.find((t) => t.date >= todayKey && isEligible(t));
      if (cand) {
        const nextRest = Math.max(30, Number(cand.dose?.rest ?? 60) - 15);
        changes.push({
          id: `chg-${Date.now().toString(36)}-gen`,
          targetPlanId,
          targetPlanName,
          sourceKind,
          sourceLabel,
          scope: 'single_day',
          op: 'modify_dose',
          date: cand.date,
          taskId: cand.taskId,
          actionId: cand.actionId,
          actionName: cand.name,
          beforeText: `组间休息 ${cand.dose?.rest ?? 60} 秒`,
          afterText: `组间休息调整为 ${nextRest} 秒（仅 ${cand.date}）`,
          patchDose: { ...clone(cand.dose), rest: nextRest },
          reason: forceFallback
            ? `本地备用规则生成：严格保护 ${rxVersion} 处方、休息日、已锁定任务与长期规则。`
            : '结合您的调整要求对选中日非处方且未受保护的动作进行轻量节奏优化。',
          timeDeltaMin: -1,
          goalImpact: '保持训练目标达标且不增加关节负担',
          touchesPrescription: false,
          touchesLocked: false,
          touchesDone: false,
          riskLevel: 'low',
          requiresConfirm: false,
          reviewStatus: 'pending',
        });
      }
    }

    if (!changes.length) {
      return {
        ok: true,
        needsClarification: true,
        scope: 'unmatched_or_protected',
        sourceKind,
        summary: '未能在受保护规则与有效处方边界内直接匹配具体改动，请明确需要微调的日期、动作或目标：',
        questions: [
          '所有涉及康复处方、已锁定及长期规则保护的动作均已自动受护跳过。',
          '可尝试明确指定，例如「明天力量训练缩短到 20 分钟」或「周五没有时间，调整到周六」。',
        ],
        changes: [],
      };
    }

    return {
      ok: true,
      scope: changes[0]?.scope || 'single_day',
      sourceKind,
      summary: forceFallback
        ? `模型请求失败，已切换至「本地备用调整」（严格遵守 ${rxVersion} 处方、锁定任务、休息日与 ${activeRules.length} 条有效规则），共生成 ${changes.length} 项审阅建议。`
        : `已按指定范围解析并生成 ${changes.length} 项「计划调整建议」（尚未写入正式计划，请逐项审阅后应用）。`,
      changes,
    };
  }

  /* ---------- 6. 审阅、应用前校验、原子应用与真正字段级安全撤销引擎 ---------- */
  const TRACKED_DOSE_KEYS = ['mode', 'sets', 'reps', 'work', 'repDurationSec', 'holdSec', 'setDurationSec', 'rest', 'actionRest', 'loadKg', 'side'];

  function computeDoseFieldChanges(beforeDose = {}, afterDose = {}) {
    const out = [];
    TRACKED_DOSE_KEYS.forEach((k) => {
      const b = beforeDose?.[k] ?? null;
      const a = afterDose?.[k] ?? null;
      if (b !== a) {
        out.push({ path: `dose.${k}`, key: k, before: clone(b), after: clone(a) });
      }
    });
    return out;
  }

  function isEligibleForLowRiskBatch(chg, state) {
    if (!chg || chg.reviewStatus !== 'pending') return false;
    if (chg.op === 'unbound_proposal' || chg.requiresBinding) return false;
    if (chg.targetPlanId && state?.plan?.id && chg.targetPlanId !== state.plan.id) return false;
    if (chg.riskLevel !== 'low' || chg.blockedReason || chg.requiresConfirm) return false;
    if (chg.touchesPrescription || chg.touchesLocked || chg.touchesDone) return false;
    const activeRules = getActiveRules(state?.profileSnapshot, state?.studioRules);
    const activeRx = getAuthoritativeRx(state?.profileSnapshot);
    if (chg.op === 'modify_dose' && chg.patchDose && activeRx) {
      const rxHit = activeRx.actions.find((a) => a.actionId === chg.actionId);
      if (rxHit) return false;
    }
    if (chg.taskId && state?.plan?.tasks) {
      const t = state.plan.tasks.find((x) => x.taskId === chg.taskId);
      if (t && (t.locked || t.status === 'done' || t.rxStatus === 'stopped' || t.rxStatus === 'watch' || isRxProtected(t, state.profileSnapshot) || isActionProtectedByRule(t, activeRules, state.profileSnapshot))) {
        return false;
      }
    }
    return true;
  }

  function validateBatchForApply(batchItems, state) {
    const conflicts = [];
    const plan = state.plan;
    const snap = state.profileSnapshot;
    const activeRx = getAuthoritativeRx(snap);
    const currentRxVer = activeRx?.version || '';
    const currentProfileRev = snap?.revisionId || '';
    const activeRules = getActiveRules(snap, state.studioRules);

    if (!batchItems.length) {
      conflicts.push({ changeId: '', code: 'empty_batch', reason: '没有可应用的「已接受」调整建议。' });
      return { ok: false, conflicts };
    }

    const touchedFieldsByTask = new Map(); // taskId -> Map<path, { changeId, value }>
    const deletedTasks = new Set();
    const recordFieldIntent = (chg, taskId, actionName, path, val) => {
      if (!touchedFieldsByTask.has(taskId)) touchedFieldsByTask.set(taskId, new Map());
      const fMap = touchedFieldsByTask.get(taskId);
      const prev = fMap.get(path);
      if (prev && prev.value !== val) {
        conflicts.push({
          changeId: chg.id,
          actionName,
          code: 'batch_field_conflict',
          reason: `同批次内存在冲突建议：多项调整试图把「${actionName}」的 ${path} 分别改为 ${prev.value ?? '—'} 与 ${val ?? '—'}，请保留其中一项后再应用。`,
        });
        return false;
      }
      fMap.set(path, { changeId: chg.id, value: val });
      return true;
    };

    batchItems.forEach((chg) => {
      if (chg.blockedReason || chg.reviewStatus === 'blocked') {
        conflicts.push({ changeId: chg.id, actionName: chg.actionName, reason: chg.blockedReason || '存在安全保护限制' });
        return;
      }
      if (chg.op === 'unbound_proposal' || chg.requiresBinding) {
        conflicts.push({
          changeId: chg.id,
          actionName: chg.actionName,
          code: 'unbound_proposal',
          reason: '跨模块建议尚未绑定到具体训练任务与可执行参数，无法直接升级计划版本（请先关联具体任务）。',
        });
        return;
      }
      if (!chg.targetPlanId || chg.targetPlanId !== plan.id) {
        conflicts.push({
          changeId: chg.id,
          actionName: chg.actionName,
          code: 'plan_mismatch',
          reason: `该建议属于计划「${chg.targetPlanName || chg.targetPlanId || '未知计划'}」，不可跨计划应用到当前「${plan.name}」。`,
        });
        return;
      }
      if (chg.basePlanVersion && chg.basePlanVersion !== plan.version) {
        conflicts.push({
          changeId: chg.id,
          actionName: chg.actionName,
          code: 'stale_plan_version',
          reason: `计划版本已从 v${chg.basePlanVersion} 变更为 v${plan.version}，请重新核对后再应用`,
        });
        return;
      }
      if (chg.profileRevisionId && currentProfileRev && chg.profileRevisionId !== currentProfileRev) {
        conflicts.push({
          changeId: chg.id,
          actionName: chg.actionName,
          code: 'stale_profile_revision',
          reason: '「我的」健康档案配置已更新，旧修订下的调整建议已过期，请先重新同步配置',
        });
        return;
      }
      if (chg.rxVersion && currentRxVer && chg.rxVersion !== currentRxVer) {
        conflicts.push({
          changeId: chg.id,
          actionName: chg.actionName,
          code: 'stale_rx_version',
          reason: `康复处方已升级为 ${currentRxVer}（原建议基于 ${chg.rxVersion}），需重新核对`,
        });
        return;
      }

      if (chg.op === 'add') {
        if (!chg.newTask || !chg.date) {
          conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'invalid_add', reason: '新增建议缺少任务结构或目标日期' });
          return;
        }
        if (isActionStoppedInRx(chg.newTask.actionId, activeRx)) {
          conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'stopped_rx', reason: `「${chg.actionName}」在当前处方 ${currentRxVer} 中明确停做，禁止加入计划` });
          return;
        }
        const addDose = chg.newTask.dose;
        const evalAdd = S?.doseContract?.evaluateDose?.(addDose, chg.newTask.rxStatus || 'normal');
        if (!evalAdd?.complete || Number(addDose?.rest ?? 0) < 0 || Number(addDose?.actionRest ?? 0) < 0) {
          conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'invalid_dose', reason: '新增动作缺少完整有效的训练剂量或休息时间无效' });
          return;
        }
        return;
      }

      if (!chg.taskId) {
        conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'missing_task', reason: '建议未绑定具体计划任务，无法产生有效计划变更' });
        return;
      }

      const target = (plan.tasks || []).find((t) => t.taskId === chg.taskId && !t.deleted);
      if (!target) {
        conflicts.push({ changeId: chg.id, actionName: chg.actionName, reason: '原任务在当前计划中不存在或已删除' });
        return;
      }
      if (deletedTasks.has(target.taskId) || (chg.op === 'delete' && touchedFieldsByTask.get(target.taskId)?.size)) {
        conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'batch_field_conflict', reason: `同批次内同时包含删除与修改「${target.name}」的冲突操作` });
        return;
      }
      if (target.status === 'done') {
        conflicts.push({ changeId: chg.id, actionName: chg.actionName, reason: '该动作已完成，禁止覆盖已完成训练事实' });
        return;
      }
      if (target.rxStatus === 'stopped' || target.hardStopped || isActionStoppedInRx(target.actionId, activeRx)) {
        conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'stopped_rx', reason: `「${chg.actionName}」在当前处方 ${currentRxVer} 中明确停做，禁止修改执行` });
        return;
      }
      if (target.locked && chg.op !== 'lock') {
        conflicts.push({ changeId: chg.id, actionName: chg.actionName, reason: '任务已锁定，禁止未解锁直接修改' });
        return;
      }
      if (chg.op !== 'lock' && isActionProtectedByRule(target, activeRules, snap)) {
        conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'rule_protected', reason: `「${target.name}」受已确认长期规则保护，禁止通过调整建议改动` });
        return;
      }
      if (chg.op === 'delete') {
        deletedTasks.add(target.taskId);
        recordFieldIntent(chg, target.taskId, target.name, 'deleted', true);
      } else if (chg.op === 'move') {
        if (!chg.targetDate || chg.targetDate === target.date) {
          conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'noop_move', reason: '移动建议未指定不同的有效目标日期' });
          return;
        }
        recordFieldIntent(chg, target.taskId, target.name, 'date', chg.targetDate);
      } else if (chg.op === 'lock') {
        if (target.locked) {
          conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'noop_lock', reason: '目标任务已处于锁定状态，无实际差异' });
          return;
        }
        recordFieldIntent(chg, target.taskId, target.name, 'locked', true);
      } else if (chg.op === 'modify_dose') {
        const rxAct = activeRx?.actions?.find((a) => a.actionId === target.actionId);
        if (rxAct && (rxAct.status === 'stopped' || rxAct.status === 'watch')) {
          conflicts.push({ changeId: chg.id, actionName: chg.actionName, reason: `处方动作处于「${rxAct.status}」状态，禁止通过建议加量或改写剂量` });
          return;
        }
        if (rxAct && chg.sourceKind !== 'user_confirmed_rx') {
          conflicts.push({ changeId: chg.id, actionName: chg.actionName, reason: 'AI 建议无权直接覆盖康复师有效处方剂量' });
          return;
        }
        if (!chg.patchDose || typeof chg.patchDose !== 'object') {
          conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'invalid_dose', reason: '缺少有效的目标训练参数' });
          return;
        }
        const evalPatch = S?.doseContract?.evaluateDose?.(chg.patchDose, target.rxStatus || 'normal');
        const restVal = Number(chg.patchDose.rest ?? 0);
        const actRestVal = Number(chg.patchDose.actionRest ?? 0);
        if (!evalPatch?.complete || !Number.isFinite(restVal) || restVal < 0 || !Number.isFinite(actRestVal) || actRestVal < 0) {
          conflicts.push({
            changeId: chg.id,
            actionName: chg.actionName,
            code: 'invalid_dose',
            reason: `调整后训练参数无效或缺失（${evalPatch?.missingFields?.join('、') || '参数非法'}），拒绝应用。`,
          });
          return;
        }
        const fChanges = computeDoseFieldChanges(target.dose, chg.patchDose);
        if (!fChanges.length) {
          conflicts.push({ changeId: chg.id, actionName: chg.actionName, code: 'noop_change', reason: '调整前后参数完全一致，不产生有效计划差异' });
          return;
        }
        fChanges.forEach((fc) => {
          recordFieldIntent(chg, target.taskId, target.name, fc.path, fc.after);
        });
      }
    });

    return { ok: conflicts.length === 0, conflicts };
  }

  function applyAcceptedChanges(state, changeIds = null) {
    const allChanges = state.changes || [];
    const targetItems = allChanges.filter((c) =>
      c.reviewStatus === 'accepted' && (!changeIds || changeIds.includes(c.id)),
    );

    const check = validateBatchForApply(targetItems, state);
    if (!check.ok) {
      check.conflicts.forEach((cf) => {
        const hit = allChanges.find((c) => c.id === cf.changeId);
        if (hit && (cf.code === 'stale_plan_version' || cf.code === 'stale_profile_revision' || cf.code === 'stale_rx_version')) {
          hit.reviewStatus = 'expired';
          hit.expiredReason = cf.reason;
        }
      });
      return { applied: false, conflicts: check.conflicts, batch: null };
    }

    const prevVersion = state.plan.version;
    const nextVersion = prevVersion + 1;
    const appliedAt = new Date().toISOString();
    const diffs = [];
    // 在批次变更前冻结任务基线，确保同批不同字段建议精确合并（P52-07）
    const baselineByTaskId = new Map((state.plan.tasks || []).map((t) => [t.taskId, clone(t)]));

    targetItems.forEach((chg) => {
      if (chg.op === 'add' && chg.newTask) {
        const newTaskId = chg.createdTaskId || `tsk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
        const created = {
          ...clone(chg.newTask),
          taskId: newTaskId,
          date: chg.date,
          status: 'todo',
          deleted: false,
          rxStatus: 'normal',
          rxVersion: getAuthoritativeRx(state.profileSnapshot)?.version || 'R8',
          manualEditVersion: 0,
        };
        state.plan.tasks.push(created);
        diffs.push({
          changeId: chg.id,
          op: 'add',
          taskId: newTaskId,
          actionName: created.name,
          fieldChanges: [{ path: 'deleted', key: 'deleted', before: true, after: false }],
          beforeTask: null,
          afterTask: clone(created),
        });
      } else if (chg.taskId) {
        const idx = state.plan.tasks.findIndex((t) => t.taskId === chg.taskId && !t.deleted);
        const baseline = baselineByTaskId.get(chg.taskId);
        if (idx >= 0 && baseline) {
          const target = state.plan.tasks[idx];
          let fieldChanges = [];
          if (chg.op === 'move' && chg.targetDate && chg.targetDate !== baseline.date) {
            target.date = chg.targetDate;
            fieldChanges = [{ path: 'date', key: 'date', before: baseline.date, after: target.date }];
          } else if (chg.op === 'modify_dose' && chg.patchDose) {
            fieldChanges = computeDoseFieldChanges(baseline.dose, chg.patchDose);
            fieldChanges.forEach((fc) => {
              target.dose[fc.key] = clone(fc.after);
            });
            target.doseSource = chg.sourceKind === 'local_fallback' ? 'local_fallback' : 'confirmed_ai';
          } else if (chg.op === 'lock' && !baseline.locked) {
            target.locked = true;
            fieldChanges = [{ path: 'locked', key: 'locked', before: false, after: true }];
          } else if (chg.op === 'delete' && !baseline.deleted) {
            target.deleted = true;
            fieldChanges = [{ path: 'deleted', key: 'deleted', before: false, after: true }];
          }
          if (fieldChanges.length) {
            target.lastBatchId = `batch-v${nextVersion}`;
            diffs.push({
              changeId: chg.id,
              op: chg.op,
              taskId: target.taskId,
              actionName: target.name,
              fieldChanges,
              beforeTask: clone(baseline),
              afterTask: clone(target),
            });
          }
        }
      }
      chg.reviewStatus = 'applied';
      chg.appliedAt = appliedAt;
    });

    if (!diffs.length) {
      return {
        applied: false,
        conflicts: [{ changeId: '', code: 'noop_batch', reason: '未产生任何实际任务变更，已阻止空事务升级计划版本。' }],
        batch: null,
      };
    }

    state.plan.version = nextVersion;
    state.plan.updatedAt = appliedAt;
    const batch = {
      batchId: `batch-v${nextVersion}-${Date.now().toString(36)}`,
      planId: state.plan.id,
      planName: state.plan.name,
      baseVersion: prevVersion,
      nextVersion,
      profileRevisionId: state.profileSnapshot?.revisionId || '',
      rxVersion: getAuthoritativeRx(state.profileSnapshot)?.version || 'R8',
      appliedAt,
      undone: false,
      summary: `应用 ${diffs.length} 项调整（v${prevVersion} → v${nextVersion}）`,
      diffs,
    };
    state.appliedBatches = state.appliedBatches || [];
    state.appliedBatches.unshift(batch);

    return { applied: true, conflicts: [], batch };
  }

  function analyzeUndoConflicts(batch, state) {
    if (!batch || batch.undone) {
      return { canUndoAll: false, conflicts: [{ reason: '该批次已撤销或不存在' }], safeDiffs: [] };
    }
    if (batch.planId && state?.plan?.id && batch.planId !== state.plan.id) {
      return {
        canUndoAll: false,
        conflicts: [{ actionName: batch.planName || batch.planId, code: 'plan_mismatch', reason: `该调整记录属于「${batch.planName || batch.planId}」，需切回对应计划后才可撤销` }],
        safeDiffs: [],
      };
    }
    const currentRxVer = getAuthoritativeRx(state.profileSnapshot)?.version || '';
    const conflicts = [];
    const safeDiffs = [];

    (batch.diffs || []).forEach((diff) => {
      const current = (state.plan.tasks || []).find((t) => t.taskId === diff.taskId);
      if (diff.op === 'add') {
        if (!current || current.deleted) {
          safeDiffs.push({ diff, safeFieldChanges: [{ path: 'deleted', key: 'deleted', before: true, after: false }], reason: '任务已不存在' });
          return;
        }
        if (current.status === 'done') {
          conflicts.push({ taskId: diff.taskId, actionName: diff.actionName, code: 'completed_after_apply', reason: `「${diff.actionName}」在应用后已完成训练，撤销不会删除已完成状态与历史事实` });
          return;
        }
        if (Number(current.manualEditVersion || 0) > batch.nextVersion) {
          conflicts.push({ taskId: diff.taskId, actionName: diff.actionName, code: 'manual_edit_after_apply', reason: `「${diff.actionName}」在应用后经过手动修改，撤销保留您的后续编辑` });
          return;
        }
        safeDiffs.push({ diff, safeFieldChanges: [{ path: 'deleted', key: 'deleted', before: true, after: false }] });
        return;
      }

      if (!current) {
        conflicts.push({ taskId: diff.taskId, actionName: diff.actionName, reason: '目标任务已被移除' });
        return;
      }
      if (current.status === 'done' && diff.afterTask?.status !== 'done') {
        conflicts.push({ taskId: diff.taskId, actionName: diff.actionName, code: 'completed_after_apply', reason: `「${diff.actionName}」在应用后已完成训练，撤销不覆盖完成状态` });
        return;
      }
      if (Number(current.manualEditVersion || 0) > batch.nextVersion) {
        conflicts.push({ taskId: diff.taskId, actionName: diff.actionName, code: 'manual_edit_after_apply', reason: `「${diff.actionName}」在应用后存在手动编辑，撤销不覆盖后续编辑` });
        return;
      }
      if (batch.rxVersion && currentRxVer && batch.rxVersion !== currentRxVer && isRxProtected(current, state.profileSnapshot)) {
        conflicts.push({ taskId: diff.taskId, actionName: diff.actionName, code: 'new_rx_version', reason: `处方已升级至 ${currentRxVer}，撤销不会回退新有效处方约束` });
        return;
      }

      if (diff.op === 'modify_dose') {
        const fcs = Array.isArray(diff.fieldChanges) && diff.fieldChanges.length
          ? diff.fieldChanges
          : computeDoseFieldChanges(diff.beforeTask?.dose, diff.afterTask?.dose);
        const safeFieldChanges = [];
        fcs.forEach((fc) => {
          const curVal = current.dose?.[fc.key] ?? null;
          if (curVal === (fc.after ?? null)) {
            safeFieldChanges.push(fc);
          } else {
            conflicts.push({
              taskId: diff.taskId,
              actionName: diff.actionName,
              code: 'overwritten_by_later_batch',
              reason: `「${diff.actionName}」的 ${fc.key} 已被后续调整改为 ${curVal ?? '—'}，撤销保留该后续修改`,
            });
          }
        });
        if (safeFieldChanges.length) {
          safeDiffs.push({ diff, safeFieldChanges });
        }
        return;
      }

      if (diff.op === 'move') {
        if (current.date !== diff.afterTask?.date) {
          conflicts.push({ taskId: diff.taskId, actionName: diff.actionName, code: 'overwritten_by_later_batch', reason: `「${diff.actionName}」日期已变更为 ${current.date}，撤销保留后续调整` });
          return;
        }
      } else if (diff.op === 'lock') {
        if (current.locked !== diff.afterTask?.locked) {
          conflicts.push({ taskId: diff.taskId, actionName: diff.actionName, code: 'overwritten_by_later_batch', reason: `「${diff.actionName}」锁定状态已被后续更改，保留现状` });
          return;
        }
      }
      safeDiffs.push({ diff, safeFieldChanges: diff.fieldChanges || [] });
    });

    return {
      canUndoAll: conflicts.length === 0,
      conflicts,
      safeDiffs,
    };
  }

  function undoAppliedBatch(batchId, state, { allowPartialSafeUndo = true } = {}) {
    const batch = (state.appliedBatches || []).find((b) => b.batchId === batchId);
    const analysis = analyzeUndoConflicts(batch, state);
    if (!batch || batch.undone) return { ok: false, undoneCount: 0, conflicts: analysis.conflicts };
    if (analysis.conflicts.some((c) => c.code === 'plan_mismatch')) {
      return {
        ok: false,
        rejected: true,
        code: 'plan_mismatch',
        undoneCount: 0,
        conflicts: analysis.conflicts,
        preservedProtected: false,
      };
    }
    if (!analysis.canUndoAll && !allowPartialSafeUndo) {
      return { ok: false, undoneCount: 0, conflicts: analysis.conflicts };
    }

    let undoneCount = 0;
    analysis.safeDiffs.forEach(({ diff, safeFieldChanges = [] }) => {
      if (diff.op === 'add') {
        const idx = state.plan.tasks.findIndex((t) => t.taskId === diff.taskId);
        if (idx >= 0) {
          state.plan.tasks[idx].deleted = true;
          undoneCount += 1;
        }
      } else if (diff.beforeTask) {
        const idx = state.plan.tasks.findIndex((t) => t.taskId === diff.taskId);
        if (idx >= 0) {
          const target = state.plan.tasks[idx];
          if (diff.op === 'move') {
            target.date = diff.beforeTask.date;
            undoneCount += 1;
          } else if (diff.op === 'modify_dose') {
            target.dose = target.dose || {};
            safeFieldChanges.forEach((fc) => {
              target.dose[fc.key] = clone(fc.before);
            });
            undoneCount += 1;
          } else if (diff.op === 'lock') {
            target.locked = diff.beforeTask.locked;
            undoneCount += 1;
          } else if (diff.op === 'delete') {
            target.deleted = false;
            undoneCount += 1;
          }
        }
      }
    });

    if (undoneCount > 0) {
      state.plan.version += 1;
      state.plan.updatedAt = new Date().toISOString();
    }
    batch.undone = true;
    batch.undoneAt = new Date().toISOString();
    batch.undoConflicts = clone(analysis.conflicts);
    batch.undoneCount = undoneCount;

    (batch.diffs || []).forEach((d) => {
      const c = (state.changes || []).find((x) => x.id === d.changeId);
      if (c) c.reviewStatus = 'undone';
    });

    return {
      ok: true,
      undoneCount,
      conflicts: analysis.conflicts,
      preservedProtected: analysis.conflicts.length > 0,
    };
  }

  window.PlanStudioEngine = {
    getLocalToday,
    addDays,
    diffDays,
    shortDateLabel,
    weekdayLabel,
    getIsoWeekInfo,
    buildPlanPeriod,
    allocatePartialWeekFreq,
    compileTaskDuration,
    formatMinRange,
    computeScheduleAccounting,
    evaluateBudgetConflict,
    parseZhOrArabicNumber,
    getAuthoritativeRx,
    isActionStoppedInRx,
    isTaskExecutable,
    checkDayRxConsistency,
    reconcileTaskWithActiveRx,
    reconcilePlanWithActiveRx,
    getActiveRules,
    isRxProtected,
    isActionProtectedByRule,
    parseNaturalPlanRequest,
    computeDoseFieldChanges,
    isEligibleForLowRiskBatch,
    validateBatchForApply,
    applyAcceptedChanges,
    analyzeUndoConflicts,
    undoAppliedBatch,
  };
})();
