/* Rehab Tide Phase 05 — Plan Studio 同源状态与排程数据集（唯一配置源来自 Profile 快照协议，不独立硬编码目标与处方） */
(() => {
  'use strict';

  const S = window.TideShell;
  const E = window.PlanStudioEngine;
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

  function ensureProfileSnapshot() {
    let snap = S?.planStudioHandoff?.read?.() || null;
    if (snap && snap.revisionId) return snap;

    // 若用户直接打开 Plan Studio 而未先访问 Profile，从统一原型演示配置源初始化并发布同一契约
    const confirmed = S?.demoConfigStore?.loadConfirmed?.();
    const baseState = window.ProfileFixtures?.createInitialState?.(confirmed?.scenario || 'standard');
    if (!baseState) return null;

    if (confirmed?.health) {
      if (confirmed.health.trainingGoals) baseState.health.trainingGoals = clone(confirmed.health.trainingGoals);
      if (confirmed.health.bodyGoal) baseState.health.bodyGoal = { ...baseState.health.bodyGoal, ...clone(confirmed.health.bodyGoal) };
      if (confirmed.health.weights) baseState.health.weights = clone(confirmed.health.weights);
      if (confirmed.health.weeklyAvailableMinutes != null) baseState.health.weeklyAvailableMinutes = confirmed.health.weeklyAvailableMinutes;
      if (confirmed.health.availability) baseState.health.availability = { ...baseState.health.availability, ...clone(confirmed.health.availability) };
    }
    if (confirmed?.prescriptions) {
      baseState.prescriptions = { ...baseState.prescriptions, ...clone(confirmed.prescriptions) };
    }
    if (confirmed?.library) {
      baseState.library.routines = clone(confirmed.library.routines || baseState.library.routines);
      baseState.library.customEquipment = clone(confirmed.library.customEquipment || baseState.library.customEquipment);
      baseState.library.planPrefs = { ...baseState.library.planPrefs, ...clone(confirmed.library.planPrefs || {}) };
    }
    if (confirmed?.ai) {
      baseState.ai.longTermRules = clone(confirmed.ai.longTermRules || baseState.ai.longTermRules);
      baseState.ai.taskRoutes = clone(confirmed.ai.taskRoutes || baseState.ai.taskRoutes);
      baseState.ai.globalDefault = clone(confirmed.ai.globalDefault || baseState.ai.globalDefault);
    }

    const h = baseState.health;
    const rx = baseState.prescriptions.weeks.find((w) => w.isCurrent) || null;
    const sesAdjMap = baseState.prescriptions.sessionAdjustments || {};
    const equipIds = h.profile.preferences.equipment || [];
    const allEquip = [...baseState.library.builtinEquipment, ...baseState.library.customEquipment];
    const latestW = (h.weights || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-1)[0] || null;
    const hasActiveRx = Boolean(rx && rx.actions?.some((a) => a.status !== 'stopped'));
    const bodyEval = S?.bodyGoalCalc?.evaluateBodyGoal?.({
      goalType: h.bodyGoal.goalType,
      currentWeightKg: latestW ? latestW.weight : null,
      currentWeightDate: latestW ? latestW.date : '',
      targetWeightKg: h.bodyGoal.targetWeightKg,
      desiredDurationDays: h.bodyGoal.desiredDurationDays,
      desiredTargetDate: h.bodyGoal.desiredTargetDate,
      hasActiveRehabConstraint: hasActiveRx,
      maintainObserveDays: h.bodyGoal.maintainObserveDays,
    });

    const payload = {
      enabledTrainingGoals: h.trainingGoals.filter((g) => g.enabled && !g.paused).map((g) => ({ ...clone(g), status: 'active' })),
      pausedGoalsPreserved: h.trainingGoals.filter((g) => !g.enabled || g.paused).map((g) => ({ ...clone(g), status: g.paused ? 'paused' : 'disabled' })),
      weeklyAvailableMinutes: h.weeklyAvailableMinutes ?? 280,
      availability: clone(h.availability || { weeklyAvailableMinutes: 280, perDayMinutes: { 1: 45, 2: 45, 3: 40, 4: 45, 5: 40, 6: 65, 0: 0 }, restWeekdays: [0], tempUnavailableDates: [], allowMultipleSessionsPerDay: true }),
      bodyGoal: {
        id: h.bodyGoal.id || 'body-goal-main',
        goalType: h.bodyGoal.goalType || 'loss',
        currentWeightKg: latestW ? latestW.weight : null,
        currentWeightDate: latestW ? latestW.date : null,
        currentWeightSource: latestW ? latestW.source : null,
        targetWeightKg: h.bodyGoal.targetWeightKg ?? null,
        cycleMode: h.bodyGoal.cycleMode || 'recommended',
        desiredDurationDays: h.bodyGoal.desiredDurationDays ?? 49,
        desiredTargetDate: h.bodyGoal.desiredTargetDate || '',
        aiRecommendedDays: bodyEval?.aiRecommendedDays ?? null,
        requiredWeeklyChangeKg: bodyEval?.requiredWeeklyChangeKg ?? null,
        feasibility: bodyEval?.feasibility || 'insufficient_data',
        feasibilityLabel: bodyEval?.feasibilityLabel || '',
        confirmedPlan: h.bodyGoal.dietGoal ? clone(h.bodyGoal.dietGoal) : null,
        staleNeedsReeval: Boolean(h.bodyGoal.staleNeedsReeval),
      },
      activePrescription: rx ? {
        id: rx.id,
        version: rx.version,
        parentVersion: rx.parentVersion || null,
        updateMode: rx.updateMode || 'partial',
        weekStart: rx.weekStart,
        followUpDate: rx.followUpDate || null,
        sourceKind: rx.sourceKind || 'clinician',
        sourceLabel: rx.sourceLabel || null,
        status: 'active_confirmed',
        actions: rx.actions.map((a) => {
          const stopped = a.status === 'stopped';
          const evalRes = S?.doseContract?.evaluateDose?.(a.dose, a.status) || { complete: false, executable: false, missingFields: [] };
          return {
            ...clone(a),
            doseMissing: !stopped && !evalRes.complete,
            doseEvaluation: evalRes,
            executable: !stopped && evalRes.executable,
            watchNonBlocking: a.status === 'watch',
            hardStopped: stopped,
            sessionAdjustment: sesAdjMap[a.actionId] ? clone(sesAdjMap[a.actionId]) : null,
          };
        }),
      } : null,
      availableEquipment: equipIds.map((id) => ({ id, label: allEquip.find((e) => e.id === id)?.label || id, source: 'user' })),
      trainingStage: { value: baseState.library.planPrefs.stage, label: '术后 / 康复期', source: 'user' },
      cooldownPreference: { ...clone(baseState.library.planPrefs), source: 'user' },
      longTermRules: (baseState.ai.longTermRules || []).map((r) => ({ ...clone(r), canOverrideContraindication: false })),
      savedRoutines: baseState.library.routines.filter((r) => !r.archived).map((r) => ({ routineId: r.id, ...clone(r), itemsCount: r.items.length })),
      planAiTaskConfigs: [
        { taskId: 'plan.week', label: '一周训练计划', isInherited: false, primary: { profileId: 'prof-gemini', modelId: 'gemini-3-pro', displayName: 'Gemini 3 Pro', providerName: 'Google Gemini 连接' }, fallbacks: [{ profileId: 'prof-claude', modelId: 'claude-3-7-sonnet', displayName: 'Claude 3.7 Sonnet' }], fallbackMode: 'manual', reasoningDepth: 'high', networkMode: 'off', usable: true, statusReason: '可用' },
        { taskId: 'plan.today', label: '今日训练计划', isInherited: true, primary: { profileId: 'prof-claude', modelId: 'claude-3-7-sonnet', displayName: 'Claude 3.7 Sonnet', providerName: 'Anthropic 连接' }, fallbacks: [], fallbackMode: 'manual', reasoningDepth: 'medium', networkMode: 'off', usable: true, statusReason: '可用' },
        { taskId: 'plan.adjust', label: '明日自动调整', isInherited: true, primary: { profileId: 'prof-claude', modelId: 'claude-3-7-sonnet', displayName: 'Claude 3.7 Sonnet', providerName: 'Anthropic 连接' }, fallbacks: [], fallbackMode: 'manual', reasoningDepth: 'medium', networkMode: 'off', usable: true, statusReason: '可用' },
        { taskId: 'goal.body', label: '减重与增肌方案', isInherited: true, primary: { profileId: 'prof-claude', modelId: 'claude-3-7-sonnet', displayName: 'Claude 3.7 Sonnet', providerName: 'Anthropic 连接' }, fallbacks: [], fallbackMode: 'manual', reasoningDepth: 'high', networkMode: 'off', usable: true, statusReason: '可用' },
      ],
    };

    const revMeta = S?.demoConfigStore?.getRevMeta?.() || {};
    const revSeq = (revMeta.revSeq || 0) + 1;
    const digest = 'init-' + Math.abs(JSON.stringify(payload).length).toString(16);
    snap = {
      snapshotVersion: 'profile-to-plan-studio-v2',
      contractVersion: 'profile-to-plan-studio-v2',
      revisionId: `pf-rev-${revSeq}-${digest}`,
      configDigest: digest,
      exportedAt: new Date().toISOString(),
      isPrototypeMock: true,
      ...payload,
    };
    S?.demoConfigStore?.saveConfirmed?.(baseState, { revSeq, lastDigest: digest, currentRevisionId: snap.revisionId });
    S?.planStudioHandoff?.publish?.(snap);
    return snap;
  }

  function buildTasksFromSnapshot(snap, period, opts = {}) {
    const idPrefix = String(opts.idPrefix || '');
    const isInitialDemo = Boolean(opts.isInitialDemo);
    const usedIds = new Set(opts.existingTaskIds || []);
    const rx = E.getAuthoritativeRx?.(snap) || snap?.activePrescription;
    const rxVer = rx?.version || 'R8';
    const rxMap = new Map((rx?.actions || []).map((a) => [a.actionId, a]));
    const activeGoals = opts.effectiveGoals || snap?.enabledTrainingGoals || [];
    const activeGoalIds = new Set(activeGoals.map((g) => g.id));
    const goalById = new Map(activeGoals.map((g) => [g.id, g]));
    // 严格按启用且未暂停的目标过滤；绝不静默把有氧或力量兜底归属到康复目标
    const linkGoals = (ids) => ids.filter((id) => activeGoalIds.has(id));

    const makeTaskId = (legacyShowcaseId, date, slug) => {
      if (isInitialDemo && legacyShowcaseId) {
        const legacy = `${idPrefix}${legacyShowcaseId}`;
        if (!usedIds.has(legacy)) {
          usedIds.add(legacy);
          return legacy;
        }
      }
      const dateTag = String(date || period?.today || E.getLocalToday()).replace(/-/g, '');
      const base = `${idPrefix}tsk-${dateTag}-${slug}`;
      let cand = base;
      let seq = 2;
      while (usedIds.has(cand)) {
        cand = `${base}-${seq}`;
        seq += 1;
      }
      usedIds.add(cand);
      return cand;
    };

    const days = period?.days || [];
    const weeks = period?.weeks || [];
    const trainableDays = days.filter((d) => !d.isRest);
    const w0Days = (weeks[0]?.days || days).filter((d) => !d.isRest && !d.isPast);
    const d0 = w0Days[0]?.date || trainableDays[0]?.date || period.today;
    const d1 = w0Days[1]?.date || trainableDays[1]?.date || d0;
    const d2 = w0Days[2]?.date || trainableDays[2]?.date || d1;
    const d3 = w0Days[3]?.date || trainableDays[3]?.date || d2;

    const realToday = E.getLocalToday();
    const allowInitialDone = Boolean(isInitialDemo && !idPrefix && d0 && d0 <= realToday);

    const rxLeg = rxMap.get('act-leg-ext');
    const rxBridge = rxMap.get('act-bridge-brick');
    const rxAbd = rxMap.get('act-side-abduction');
    const rxStep = rxMap.get('act-step-up');
    const rxHop = rxMap.get('act-single-hop');
    const tasks = [];

    const pushIfGoalActive = (taskObj) => {
      const validGoals = linkGoals(taskObj.goalIds || []);
      if (!validGoals.length) return;
      tasks.push({ ...taskObj, goalIds: validGoals });
    };

    const makeRxTask = ({
      taskId,
      slug,
      date,
      sessionId,
      sessionLabel,
      order,
      category = 'main',
      rxAct,
      goalIds,
      defaultStatus = 'todo',
      doneAt = '',
      locked = false,
      allowStopped = false,
    }) => {
      if (!rxAct) return;
      const isStopped = rxAct.status === 'stopped';
      if (isStopped && !allowStopped) return;
      const validGoals = linkGoals(goalIds);
      if (!validGoals.length) return;
      const resolvedId = makeTaskId(taskId, date, slug || rxAct.actionId || 'rx');
      tasks.push({
        taskId: resolvedId,
        date,
        sessionId,
        sessionLabel,
        order,
        category,
        actionId: rxAct.actionId,
        prescriptionActionId: rxAct.prescriptionActionId || `rx-${rxAct.actionId}`,
        name: rxAct.name,
        bodyPart: rxAct.bodyPart || '下肢',
        kind: 'rehab',
        sourceKind: 'prescription',
        rxVersion: rxVer,
        rxStatus: rxAct.status,
        hardStopped: isStopped,
        dose: clone(rxAct.dose),
        doseSource: rxAct.doseSource || (rxAct.doseMissing ? 'pending' : 'clinician'),
        painRule: isStopped ? '禁止' : (rxAct.painRule || '≤ 2/10'),
        goalIds: validGoals,
        status: isStopped ? 'todo' : defaultStatus,
        ...(doneAt ? { doneAt } : {}),
        locked: isStopped ? true : Boolean(locked),
        manualEditVersion: 0,
      });
    };

    // 第 1 周：仅依据当前真实有效处方 & 启用目标排期，严禁跨到休息日、重建已替换项或为未来/重排生成已完成记录
    if (d0) {
      makeRxTask({
        taskId: 'tsk-d0-leg',
        slug: 'leg-ext',
        date: d0,
        sessionId: 'ses-morning',
        sessionLabel: '日间主训练',
        order: 1,
        category: 'warmup',
        rxAct: rxLeg,
        goalIds: ['goal-rehab'],
        defaultStatus: allowInitialDone ? 'done' : 'todo',
        doneAt: allowInitialDone ? `${d0}T09:15:00` : '',
      });
      makeRxTask({
        taskId: 'tsk-d0-bridge',
        slug: 'bridge-brick',
        date: d0,
        sessionId: 'ses-morning',
        sessionLabel: '日间主训练',
        order: 2,
        rxAct: rxBridge,
        goalIds: ['goal-rehab', 'goal-strength'], // E01：两目标共享执行
      });
      makeRxTask({
        taskId: 'tsk-d0-abd',
        slug: 'side-abd',
        date: d0,
        sessionId: 'ses-morning',
        sessionLabel: '日间主训练',
        order: 3,
        rxAct: rxAbd,
        goalIds: ['goal-rehab'],
      });
      pushIfGoalActive({
        taskId: makeTaskId('tsk-d0-squat', d0, 'goblet-squat'),
        date: d0,
        sessionId: 'ses-morning',
        sessionLabel: '日间主训练',
        order: 4,
        category: 'main',
        actionId: 'act-goblet-squat',
        prescriptionActionId: null,
        name: '高脚杯深蹲',
        bodyPart: '股四头肌',
        kind: 'strength',
        sourceKind: 'plan',
        rxVersion: rxVer,
        rxStatus: 'normal',
        dose: { mode: 'manual-reps', sets: 3, reps: 10, work: 0, rest: 75, actionRest: 90, loadKg: 14, side: '双侧' },
        doseSource: 'user_confirmed',
        painRule: '≤ 2/10',
        goalIds: ['goal-strength'],
        status: 'todo',
        locked: false,
        manualEditVersion: 0,
      });
      makeRxTask({
        taskId: 'tsk-d0-stepup',
        slug: 'step-up',
        date: d0,
        sessionId: 'ses-morning',
        sessionLabel: '日间主训练',
        order: 5,
        rxAct: rxStep,
        goalIds: ['goal-rehab'],
      });
      pushIfGoalActive({
        taskId: makeTaskId('tsk-d0-bike', d0, 'zone2-bike'),
        date: d0,
        sessionId: 'ses-evening',
        sessionLabel: '晚间有氧',
        order: 6,
        category: 'main',
        actionId: 'act-zone2-bike',
        prescriptionActionId: null,
        name: '室内功率单车 Zone 2',
        bodyPart: '心肺',
        kind: 'cardio',
        sourceKind: 'plan',
        rxVersion: rxVer,
        rxStatus: 'normal',
        dose: { mode: 'hold', sets: 1, reps: 0, work: 1500, rest: 0, actionRest: 0, side: '持续' },
        doseSource: 'user_confirmed',
        painRule: '≤ 2/10',
        goalIds: ['goal-cardio'],
        status: 'todo',
        locked: false,
        manualEditVersion: 0,
      });
      // 停做保护记录项（仅展示隔离，不入可执行清单）
      makeRxTask({
        taskId: 'tsk-d0-hop',
        slug: 'single-hop',
        date: d0,
        sessionId: 'ses-morning',
        sessionLabel: '日间主训练',
        order: 99,
        rxAct: rxHop,
        goalIds: ['goal-rehab'],
        allowStopped: true,
      });
    }

    // 第 1 周次日：同名不同身份隔离（act-rdl-rehab vs act-rdl-strength）与 3 目标共享
    if (d1) {
      const rdlRx = rxMap.get('act-rdl-rehab');
      if (rdlRx?.status !== 'stopped') {
        pushIfGoalActive({
          taskId: makeTaskId('tsk-d1-rdl-rehab', d1, 'rdl-rehab'),
          date: d1,
          sessionId: 'ses-d1',
          sessionLabel: '明日核心控制',
          order: 1,
          category: 'main',
          actionId: 'act-rdl-rehab',
          prescriptionActionId: rdlRx ? (rdlRx.prescriptionActionId || 'rx-rdl') : null,
          name: '单腿硬拉',
          bodyPart: '右髋（平衡垫控制）',
          kind: 'rehab',
          sourceKind: rdlRx ? 'prescription' : 'plan',
          rxVersion: rxVer,
          rxStatus: rdlRx?.status || 'continued',
          dose: clone(rdlRx?.dose || { mode: 'alt-reps', sets: 2, reps: 8, work: 0, rest: 45, actionRest: 60, loadKg: 0, side: '单侧交替（平衡控制）' }),
          doseSource: rdlRx ? (rdlRx.doseSource || 'clinician') : 'user_confirmed',
          painRule: '≤ 2/10',
          goalIds: ['goal-rehab', 'goal-strength', 'goal-cardio'],
          status: 'todo',
          locked: false,
          manualEditVersion: 0,
        });
      }
      pushIfGoalActive({
        taskId: makeTaskId('tsk-d1-rdl-strength', d1, 'rdl-strength'),
        date: d1,
        sessionId: 'ses-d1',
        sessionLabel: '明日核心控制',
        order: 2,
        category: 'main',
        actionId: 'act-rdl-strength',
        prescriptionActionId: null,
        name: '单腿硬拉',
        bodyPart: '臀部 / 腘绳肌（哑铃负重）',
        kind: 'strength',
        sourceKind: 'plan',
        rxVersion: rxVer,
        rxStatus: 'normal',
        dose: { mode: 'alt-reps', sets: 3, reps: 10, work: 0, rest: 75, actionRest: 90, loadKg: 12, side: '双侧交替（哑铃负重）' },
        doseSource: 'user_confirmed',
        painRule: '≤ 2/10',
        goalIds: ['goal-strength'],
        status: 'todo',
        locked: false,
        manualEditVersion: 0,
      });
      pushIfGoalActive({
        taskId: makeTaskId('tsk-d1-row', d1, 'band-row'),
        date: d1,
        sessionId: 'ses-d1',
        sessionLabel: '明日核心控制',
        order: 3,
        category: 'main',
        actionId: 'act-band-row',
        prescriptionActionId: null,
        name: '弹力带坐姿划船',
        bodyPart: '背部',
        kind: 'strength',
        sourceKind: 'plan',
        rxVersion: rxVer,
        rxStatus: 'normal',
        dose: { mode: 'paced-reps', sets: 3, reps: 12, repDurationSec: 3, rest: 60, actionRest: 60, side: '双侧' },
        doseSource: 'user_confirmed',
        painRule: '≤ 2/10',
        goalIds: ['goal-strength'],
        status: 'todo',
        locked: false,
        manualEditVersion: 0,
      });
    }

    // 第 1 周第 3 个训练日：恢复与激活（不硬编码已移除处方项）
    if (d2 && d2 !== d1) {
      makeRxTask({
        taskId: 'tsk-d2-bridge',
        slug: 'bridge-brick',
        date: d2,
        sessionId: 'ses-d2',
        sessionLabel: '恢复与激活',
        order: 1,
        rxAct: rxBridge,
        goalIds: ['goal-rehab', 'goal-strength'],
      });
      pushIfGoalActive({
        taskId: makeTaskId('tsk-d2-bike', d2, 'zone2-bike'),
        date: d2,
        sessionId: 'ses-d2',
        sessionLabel: '恢复与激活',
        order: 2,
        category: 'main',
        actionId: 'act-zone2-bike',
        prescriptionActionId: null,
        name: '室内功率单车 Zone 2',
        bodyPart: '心肺',
        kind: 'cardio',
        sourceKind: 'plan',
        rxVersion: rxVer,
        rxStatus: 'normal',
        dose: { mode: 'hold', sets: 1, reps: 0, work: 1800, rest: 0, actionRest: 0, side: '持续' },
        doseSource: 'user_confirmed',
        painRule: '≤ 2/10',
        goalIds: ['goal-cardio'],
        status: 'todo',
        locked: false,
        manualEditVersion: 0,
      });
    }

    // 第 1 周第 4 个训练日：上肢 + 康复（已锁定任务示例）
    if (d3 && d3 !== d2) {
      makeRxTask({
        taskId: 'tsk-d3-leg',
        slug: 'leg-ext',
        date: d3,
        sessionId: 'ses-d3',
        sessionLabel: '护膝强化',
        order: 1,
        rxAct: rxLeg,
        goalIds: ['goal-rehab'],
        locked: true,
      });
      pushIfGoalActive({
        taskId: makeTaskId('tsk-d3-press', d3, 'db-press'),
        date: d3,
        sessionId: 'ses-d3',
        sessionLabel: '护膝强化',
        order: 2,
        category: 'main',
        actionId: 'act-db-press',
        prescriptionActionId: null,
        name: '坐姿哑铃推举',
        bodyPart: '肩部',
        kind: 'strength',
        sourceKind: 'plan',
        rxVersion: rxVer,
        rxStatus: 'normal',
        dose: { mode: 'manual-reps', sets: 3, reps: 10, work: 0, rest: 75, actionRest: 90, loadKg: 10, side: '双侧' },
        doseSource: 'user_confirmed',
        painRule: '≤ 2/10',
        goalIds: ['goal-strength'],
        status: 'todo',
        locked: false,
        manualEditVersion: 0,
      });
    }

    // 从第 2 周到周期最后一周，按每周真实可用日、首尾不完整周比例频次与有效处方动态完整排程（强制日期唯一 taskId）
    const activeRxExecutable = (rx?.actions || []).filter((a) => {
      if (a.status === 'stopped') return false;
      const ev = S?.doseContract?.evaluateDose?.(a.dose, a.status);
      return Boolean(ev?.executable);
    });

    for (let wIdx = 1; wIdx < weeks.length; wIdx += 1) {
      const wk = weeks[wIdx];
      const wkTrain = (wk.days || []).filter((d) => !d.isRest && !d.isPast);
      if (!wkTrain.length) continue;

      const rehabGoal = goalById.get('goal-rehab');
      const strengthGoal = goalById.get('goal-strength');
      const cardioGoal = goalById.get('goal-cardio');

      const rehabDaysCount = rehabGoal
        ? E.allocatePartialWeekFreq(rehabGoal.weeklyFreq, wk.spanDaysCount, wkTrain.length)
        : 0;
      const strengthDaysCount = strengthGoal
        ? E.allocatePartialWeekFreq(strengthGoal.weeklyFreq, wk.spanDaysCount, wkTrain.length)
        : 0;
      const cardioDaysCount = cardioGoal
        ? E.allocatePartialWeekFreq(cardioGoal.weeklyFreq, wk.spanDaysCount, wkTrain.length)
        : 0;

      wkTrain.forEach((dayObj, dPos) => {
        const sLabel = dayObj.postFollowUpRxRecheck
          ? `第 ${wIdx + 1} 周（复诊后待重核）`
          : `第 ${wIdx + 1} 周协同训练`;
        const sessionId = `ses-${dayObj.date.replace(/-/g, '')}-w${wIdx}`;
        let orderSeed = 1;

        if (dPos < rehabDaysCount && activeRxExecutable.length) {
          const rxItem = activeRxExecutable[(wIdx + dPos) % activeRxExecutable.length];
          const secRxItem = activeRxExecutable.length > 1 ? activeRxExecutable[(wIdx + dPos + 1) % activeRxExecutable.length] : null;
          const picks = secRxItem && secRxItem.actionId !== rxItem.actionId ? [rxItem, secRxItem] : [rxItem];
          picks.forEach((pAct, pIdx) => {
            makeRxTask({
              taskId: null,
              slug: `rx-${pIdx}-${pAct.actionId}`,
              date: dayObj.date,
              sessionId,
              sessionLabel: sLabel,
              order: orderSeed++,
              rxAct: pAct,
              goalIds: pAct.actionId === 'act-bridge-brick' ? ['goal-rehab', 'goal-strength'] : ['goal-rehab'],
            });
          });
        }

        if (dPos < strengthDaysCount) {
          const isLower = (wIdx + dPos) % 2 === 0;
          pushIfGoalActive({
            taskId: makeTaskId(null, dayObj.date, isLower ? 'goblet-squat' : 'band-row'),
            date: dayObj.date,
            sessionId,
            sessionLabel: sLabel,
            order: orderSeed++,
            category: 'main',
            actionId: isLower ? 'act-goblet-squat' : 'act-band-row',
            prescriptionActionId: null,
            name: isLower ? '高脚杯深蹲' : '弹力带坐姿划船',
            bodyPart: isLower ? '股四头肌' : '背部',
            kind: 'strength',
            sourceKind: 'plan',
            rxVersion: rxVer,
            rxStatus: 'normal',
            dose: isLower
              ? { mode: 'manual-reps', sets: 3, reps: 10, work: 0, rest: 75, actionRest: 90, loadKg: 14, side: '双侧' }
              : { mode: 'paced-reps', sets: 3, reps: 12, repDurationSec: 3, rest: 60, actionRest: 60, side: '双侧' },
            doseSource: 'user_confirmed',
            painRule: '≤ 2/10',
            goalIds: ['goal-strength'],
            status: 'todo',
            locked: false,
            manualEditVersion: 0,
          });
        }

        if (dPos < cardioDaysCount) {
          pushIfGoalActive({
            taskId: makeTaskId(null, dayObj.date, 'zone2-bike'),
            date: dayObj.date,
            sessionId: cardioGoal && strengthDaysCount > dPos ? `${sessionId}-ev` : sessionId,
            sessionLabel: sLabel,
            order: orderSeed++,
            category: 'main',
            actionId: 'act-zone2-bike',
            prescriptionActionId: null,
            name: '室内功率单车 Zone 2',
            bodyPart: '心肺',
            kind: 'cardio',
            sourceKind: 'plan',
            rxVersion: rxVer,
            rxStatus: 'normal',
            dose: { mode: 'hold', sets: 1, reps: 0, work: 1800, rest: 0, actionRest: 0, side: '持续' },
            doseSource: 'user_confirmed',
            painRule: '≤ 2/10',
            goalIds: ['goal-cardio'],
            status: 'todo',
            locked: false,
            manualEditVersion: 0,
          });
        }

        if (dPos === wkTrain.length - 1 && (rehabGoal || cardioGoal)) {
          pushIfGoalActive({
            taskId: makeTaskId(null, dayObj.date, 'calf-stretch'),
            date: dayObj.date,
            sessionId,
            sessionLabel: sLabel,
            order: orderSeed++,
            category: 'cooldown',
            actionId: 'act-calf-stretch',
            prescriptionActionId: null,
            name: '拉伸带辅助小腿牵伸',
            bodyPart: '小腿',
            kind: 'stretch',
            sourceKind: 'plan',
            rxVersion: rxVer,
            rxStatus: 'normal',
            dose: { mode: 'alt-hold', sets: 2, reps: 0, work: 35, rest: 15, actionRest: 30, side: '双侧交替' },
            doseSource: 'user_confirmed',
            painRule: '≤ 2/10',
            goalIds: ['goal-rehab', 'goal-cardio'],
            status: 'todo',
            locked: false,
            manualEditVersion: 0,
          });
        }
      });
    }

    return tasks;
  }

  function buildInitialChanges(snap, plan, period) {
    const trainDays = (period.days || []).filter((d) => !d.isRest);
    const d1 = trainDays[1]?.date || period.days[1]?.date || E.addDays(period.today, 1);
    const d2 = trainDays[2]?.date || period.days[2]?.date || E.addDays(period.today, 2);
    const d3 = trainDays[3]?.date || period.days[3]?.date || E.addDays(period.today, 3);
    const rxVer = snap?.activePrescription?.version || 'R8';
    const baseVer = plan.version;
    const rev = snap?.revisionId || '';
    const targetPlanId = plan.id;
    const targetPlanName = plan.name;

    return [
      {
        id: 'chg-init-1',
        targetPlanId,
        targetPlanName,
        sourceKind: 'ai',
        sourceLabel: '计划调整建议',
        scope: 'single_day',
        op: 'modify_dose',
        date: d1,
        taskId: 'tsk-d1-row',
        actionId: 'act-band-row',
        actionName: '弹力带坐姿划船',
        basePlanVersion: baseVer,
        profileRevisionId: rev,
        rxVersion: rxVer,
        beforeText: '3 组 × 12 次（组休 60s）',
        afterText: '3 组 × 12 次（组休缩至 45s，节省约 1 分钟）',
        patchDose: { mode: 'paced-reps', sets: 3, reps: 12, repDurationSec: 3, rest: 45, actionRest: 60, side: '双侧' },
        reason: '非处方上肢辅助动作缩短组间休息，提高明日日程紧凑度且不影响右膝恢复。',
        timeDeltaMin: -1,
        goalImpact: '下肢与上肢基础力量节奏更紧凑',
        touchesPrescription: false,
        touchesLocked: false,
        touchesDone: false,
        riskLevel: 'low',
        requiresConfirm: false,
        reviewStatus: 'pending',
      },
      {
        id: 'chg-init-2',
        targetPlanId,
        targetPlanName,
        sourceKind: 'ai',
        sourceLabel: '计划调整建议',
        scope: 'single_day',
        op: 'move',
        date: d2,
        targetDate: d3,
        taskId: 'tsk-d2-bike',
        actionId: 'act-zone2-bike',
        actionName: '室内功率单车 Zone 2',
        basePlanVersion: baseVer,
        profileRevisionId: rev,
        rxVersion: rxVer,
        beforeText: `${d2}（${E.weekdayLabel(d2)}）`,
        afterText: `移至 ${d3}（${E.weekdayLabel(d3)}）均衡每周有氧分布`,
        reason: '将单车从高康复日调整至后一天，让周目标节奏更均匀。',
        timeDeltaMin: 0,
        goalImpact: '低冲击有氧减脂总时长不变',
        touchesPrescription: false,
        touchesLocked: false,
        touchesDone: false,
        riskLevel: 'low',
        requiresConfirm: false,
        reviewStatus: 'pending',
      },
      {
        id: 'chg-init-3',
        targetPlanId,
        targetPlanName,
        sourceKind: 'ai',
        sourceLabel: '自动负荷建议（受处方护栏拦截）',
        scope: 'single_day',
        op: 'modify_dose',
        date: d3,
        taskId: 'tsk-d3-leg',
        actionId: 'act-leg-ext',
        actionName: '坐姿末端伸膝',
        basePlanVersion: baseVer,
        profileRevisionId: rev,
        rxVersion: rxVer,
        beforeText: `康复师 ${rxVer} 处方：3 组 × 12 次（已锁定）`,
        afterText: '建议改为 4 组 × 12 次以延长单次康复时长',
        patchDose: { mode: 'reps', sets: 4, reps: 12, work: 0, rest: 45, actionRest: 60, side: '右侧主导' },
        reason: '受保护：AI 不得擅自修改康复师处方剂量或绕过用户锁定任务。',
        timeDeltaMin: +3,
        goalImpact: '涉及有效康复处方与锁定状态',
        touchesPrescription: true,
        touchesLocked: true,
        touchesDone: false,
        riskLevel: 'blocked',
        requiresConfirm: true,
        blockedReason: '受保护：有效处方剂量与已锁定任务禁止由 AI 覆盖或批量接受绕过',
        reviewStatus: 'blocked',
      },
    ];
  }

  function createInitialStudioState() {
    const snap = ensureProfileSnapshot();
    const today = E.getLocalToday();
    const followUp = snap?.activePrescription?.followUpDate || E.addDays(today, 4);
    const restWeekdays = snap?.availability?.restWeekdays || [0];
    const tempUnavailableDates = snap?.availability?.tempUnavailableDates || [];

    const periodCfg = {
      mode: 'weeks',
      weeks: 2,
      startDate: today,
      endDate: E.addDays(today, 13),
    };
    const period = E.buildPlanPeriod({
      ...periodCfg,
      baseDate: today,
      followUpDate: followUp,
      restWeekdays,
      tempUnavailableDates,
    });

    const plan = {
      id: 'plan-active-main',
      name: '护膝康复与基础力量协同计划',
      version: 1,
      updatedAt: new Date().toISOString(),
      periodCfg,
      tasks: buildTasksFromSnapshot(snap, period, { isInitialDemo: true }),
    };

    const backupPlan = {
      id: 'plan-recovery-lite',
      name: '轻量恢复与有氧维持备选计划',
      version: 1,
      updatedAt: new Date().toISOString(),
      periodCfg: { mode: 'weeks', weeks: 1, startDate: today, endDate: E.addDays(today, 6) },
      tasks: buildTasksFromSnapshot(snap, period, { idPrefix: 'alt-', isInitialDemo: false }).filter((t) => t.kind === 'rehab' || t.kind === 'cardio'),
    };
    E.reconcilePlanWithActiveRx(plan, snap);
    E.reconcilePlanWithActiveRx(backupPlan, snap);

    return {
      schema: 'tide-plan-studio-state-v1',
      today,
      activeView: 'week', // 'week' | 'day' | 'brief' | 'goals' | 'review'
      selectedDate: today,
      selectedWeekIdx: 0,
      activePlanId: plan.id,
      loadedProfileRevisionId: snap?.revisionId || '',
      profileSnapshot: snap,
      plan,
      altPlans: [backupPlan],
      // Plan Studio 本次计划临时覆盖（不自动污染 Profile 长期目标配置）
      planGoalOverrides: {},
      planAvailabilityOverrides: null,
      studioRules: [],
      pendingRuleCandidates: [],
      changes: buildInitialChanges(snap, plan, period),
      appliedBatches: [],
      autoAdjustConfig: {
        allowLowRiskAutoPolish: true,
        requireReviewForPrescription: true,
        lastMode: 'ai_review', // 'ai_review' | 'local_fallback'
      },
      completedHistoryFacts: [
        { id: 'ps-hf-1', date: E.addDays(today, -2), actionId: 'act-leg-ext', actionName: '坐姿末端伸膝', summary: '已完成 3 组 × 12 次 · 痛感 1/10（历史不可变）' },
        { id: 'ps-hf-2', date: E.addDays(today, -1), actionId: 'act-zone2-bike', actionName: '室内功率单车 Zone 2', summary: '已完成 25 分钟 · 平均心率 131 bpm（历史不可变）' },
      ],
    };
  }

  window.PlanStudioFixtures = {
    ensureProfileSnapshot,
    buildTasksFromSnapshot,
    buildInitialChanges,
    createInitialStudioState,
  };
})();
