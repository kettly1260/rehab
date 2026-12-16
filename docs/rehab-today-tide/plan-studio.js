/* Rehab Tide Phase 05 — Plan Studio 主控制器、跨页同步、交互抽屉与事务管理 */
(() => {
  'use strict';

  const S = window.TideShell;
  const E = window.PlanStudioEngine;
  const F = window.PlanStudioFixtures;
  const V = window.PlanStudioViews;
  const { el, button, icon, notify, sheet } = S;
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

  const VIEW_META = {
    week: { title: '周计划工作台', sub: '统一多目标日程 · 去重真实时长与完成进度' },
    day: { title: '单日训练安排', sub: '执行顺序、完整参数编辑与安全保护检查' },
    brief: { title: '计划简报与周期', sub: '独立训练覆盖周期、自然周边界与生成前配置核对' },
    goals: { title: '目标、时间与规则', sub: '独立目标预算、可用时间冲突、共享明细与长期规则' },
    review: { title: '计划调整与审阅', sub: '自然语言局部调整、逐项审阅、确认应用与安全撤销' },
  };

  const FROM_MAP = {
    today: { label: '返回今日', url: 'index.html' },
    workout: { label: '返回训练', url: 'workout.html' },
    records: { label: '返回记录', url: 'records.html' },
    'ai-coach': { label: '返回 AI 教练', url: 'coach.html' },
    profile: { label: '返回我的', url: 'profile.html?section=goals' },
  };

  function parseLaunchParams() {
    try {
      const q = new URLSearchParams(location.search);
      const view = q.get('view');
      const from = q.get('from') || 'today';
      return {
        view: VIEW_META[view] ? view : 'week',
        from,
        date: q.get('date') || '',
      };
    } catch {
      return { view: 'week', from: 'today', date: '' };
    }
  }

  const app = {
    state: null,
    launch: parseLaunchParams(),
    railCollapsed: false,
    undoTimer: null,
    _rendering: false,
    _renderPending: false,

    init() {
      const saved = S.planStudioStateStore?.load?.();
      if (saved && saved.plan && saved.profileSnapshot) {
        this.state = saved;
      } else {
        this.state = F.createInitialStudioState();
        this.saveState();
      }
      if (this.launch.view && VIEW_META[this.launch.view]) {
        this.state.activeView = this.launch.view;
      }
      if (this.launch.date) {
        this.state.selectedDate = this.launch.date;
      }
      this.syncProfileFreshness(true);
      this.consumeQueuedProposals();
      this.saveState();
      this.bindShellEvents();
      this.syncSessionBar();
      this.render();
    },

    saveState() {
      S.planStudioStateStore?.save?.(this.state);
    },

    resetDemo() {
      S.planStudioStateStore?.clear?.();
      this.state = F.createInitialStudioState();
      this.saveState();
      this.render();
      notify('已重置 Plan Studio 演示状态（保留 Profile 已保存配置）');
    },

    syncProfileFreshness(autoOnFirstBoot = false) {
      const latest = S.planStudioHandoff?.readEnvelope?.();
      if (!latest || !latest.revisionId) return;
      if (!this.state.loadedProfileRevisionId) {
        this.state.loadedProfileRevisionId = latest.revisionId;
        this.state.profileSnapshot = clone(latest.snapshot);
        return;
      }
      if (autoOnFirstBoot && this.state.loadedProfileRevisionId !== latest.revisionId) {
        // 提示过期，不静默覆盖待审阅变更
        this.markStaleChanges(latest.revisionId);
      }
    },

    markStaleChanges(latestRevId) {
      const rxVer = S.planStudioHandoff?.read?.()?.activePrescription?.version || '';
      const curRxVer = this.state.profileSnapshot?.activePrescription?.version || '';
      (this.state.changes || []).forEach((c) => {
        if (c.reviewStatus === 'pending' || c.reviewStatus === 'accepted') {
          if ((c.profileRevisionId && c.profileRevisionId !== latestRevId) || (rxVer && curRxVer && rxVer !== curRxVer)) {
            c.reviewStatus = 'expired';
            c.expiredReason = `Profile 配置已更新至 ${latestRevId}，旧建议需重新核对`;
          }
        }
      });
    },

    resyncFromProfile() {
      const reloaded = S.planStudioHandoff?.reload?.();
      if (!reloaded || !reloaded.snapshot) {
        notify('未检测到可用的 Profile 配置快照');
        return;
      }
      this.state.loadedProfileRevisionId = reloaded.revisionId;
      this.state.profileSnapshot = clone(reloaded.snapshot);

      // 统一处方校验覆盖当前主计划与全部备选计划（停做即刻生效、完整替换移出旧处方项、不改写已完成历史）
      E.reconcilePlanWithActiveRx(this.state.plan, this.state.profileSnapshot);
      (this.state.altPlans || []).forEach((ap) => E.reconcilePlanWithActiveRx(ap, this.state.profileSnapshot));

      const rx = E.getAuthoritativeRx(this.state.profileSnapshot);
      const rxVer = rx?.version || 'R8';
      (this.state.changes || []).forEach((c) => {
        if (c.reviewStatus === 'pending' || c.reviewStatus === 'accepted') {
          if (E.isActionStoppedInRx(c.actionId, rx) && c.op !== 'delete') {
            c.reviewStatus = 'blocked';
            c.blockedReason = `「${c.actionName}」已在最新处方 ${rxVer} 中明确停做，禁止执行或调整`;
          } else if (c.rxVersion && c.rxVersion !== rxVer) {
            c.reviewStatus = 'expired';
            c.expiredReason = `处方已更新至 ${rxVer}（原建议基于 ${c.rxVersion}），需重新核对`;
          }
        }
      });

      this.saveState();
      this.render();
      notify(`已同步最新配置与处方（${rxVer} · ${reloaded.revisionId}）`);
    },

    consumeQueuedProposals() {
      const queued = (S.planProposalQueue?.list?.() || []).filter((p) => p.status === 'queued');
      if (!queued.length) return;
      const period = this.getPeriod();
      const targetDate = this.state.selectedDate || period.today;
      queued.forEach((p) => {
        const exists = (this.state.changes || []).some((c) => c.proposalId === p.id);
        if (!exists) {
          this.state.changes.unshift({
            id: `chg-ext-${p.id}`,
            proposalId: p.id,
            targetPlanId: this.state.plan.id,
            targetPlanName: this.state.plan.name,
            sourceKind: 'ai',
            sourceLabel: p.source === 'records' ? '来自 Records 复盘建议' : '来自 AI Coach 变更提案',
            scope: 'single_day',
            op: 'unbound_proposal',
            requiresBinding: true,
            date: p.targetDate || targetDate,
            taskId: null,
            actionId: '',
            actionName: p.title,
            basePlanVersion: this.state.plan.version,
            profileRevisionId: this.state.loadedProfileRevisionId,
            rxVersion: E.getAuthoritativeRx(this.state.profileSnapshot)?.version || 'R8',
            beforeText: p.currentPlan || '尚未指定具体训练项',
            afterText: p.suggestedPlan || '请先关联当前计划中的具体非处方动作再确认应用',
            reason: p.reason || '跨模块移交建议，需绑定具体任务与可执行调整后才能写入计划',
            timeDeltaMin: 0,
            goalImpact: (p.targetsAndActions || []).join('、') || '跨模块协同建议（待关联任务）',
            touchesPrescription: false,
            touchesLocked: false,
            touchesDone: false,
            riskLevel: 'review',
            requiresConfirm: true,
            reviewStatus: 'needs_confirm',
          });
        }
        S.planProposalQueue.markConsumed(p.id);
      });
      this.saveState();
    },

    getEffectiveGoals() {
      const base = this.state.profileSnapshot?.enabledTrainingGoals || [];
      const ov = this.state.planGoalOverrides || {};
      return base.map((g) => (ov[g.id] ? { ...g, ...ov[g.id], isPlanOverride: true } : g));
    },

    getEffectiveAvailability() {
      const base = this.state.profileSnapshot?.availability || {
        weeklyAvailableMinutes: this.state.profileSnapshot?.weeklyAvailableMinutes ?? 280,
        perDayMinutes: { 1: 45, 2: 45, 3: 40, 4: 45, 5: 40, 6: 65, 0: 0 },
        restWeekdays: [0],
        tempUnavailableDates: [],
        allowMultipleSessionsPerDay: true,
      };
      return this.state.planAvailabilityOverrides
        ? { ...base, ...this.state.planAvailabilityOverrides }
        : base;
    },

    getPeriod() {
      const cfg = this.state.plan.periodCfg || { mode: 'weeks', weeks: 2, startDate: this.state.today };
      const avail = this.getEffectiveAvailability();
      return E.buildPlanPeriod({
        ...cfg,
        baseDate: this.state.today,
        followUpDate: this.state.profileSnapshot?.activePrescription?.followUpDate || '',
        restWeekdays: avail.restWeekdays || [0],
        tempUnavailableDates: avail.tempUnavailableDates || [],
      });
    },

    getDayTasks(date) {
      return (this.state.plan.tasks || [])
        .filter((t) => !t.deleted && t.date === date)
        .slice()
        .sort((a, b) => (Number(a.order || 99) - Number(b.order || 99)));
    },

    switchView(view) {
      if (!VIEW_META[view]) return;
      this.state.activeView = view;
      this.saveState();
      this.render();
    },

    updatePlanPeriod(nextCfg) {
      const prev = this.state.plan.periodCfg || {};
      const merged = { ...prev, ...nextCfg };
      const p = E.buildPlanPeriod({
        ...merged,
        baseDate: this.state.today,
        followUpDate: this.state.profileSnapshot?.activePrescription?.followUpDate || '',
        restWeekdays: this.getEffectiveAvailability().restWeekdays || [0],
        tempUnavailableDates: this.getEffectiveAvailability().tempUnavailableDates || [],
      });
      this.state.plan.periodCfg = {
        mode: merged.mode,
        weeks: merged.weeks,
        startDate: p.startDate,
        endDate: p.endDate,
      };
      this.state.selectedWeekIdx = 0;
      if (p.days.length && !p.days.some((d) => d.date === this.state.selectedDate)) {
        this.state.selectedDate = p.days[0].date;
      }
      this.saveState();
      this.render();
      notify(`已更新计划覆盖周期：${p.startDate} ~ ${p.endDate}（共 ${p.weeks.length} 周）`);
    },

    generatePlanFromBrief(opts = {}) {
      const latestSnap = S.planStudioHandoff?.read?.();
      if (latestSnap?.revisionId) {
        this.state.loadedProfileRevisionId = latestSnap.revisionId;
        this.state.profileSnapshot = clone(latestSnap);
      }
      const period = this.getPeriod();
      const effectiveGoals = this.getEffectiveGoals();
      const activeGoalIds = new Set(effectiveGoals.map((g) => g.id));
      const periodDateMap = new Map((period.days || []).map((d) => [d.date, d]));
      const rx = E.getAuthoritativeRx(this.state.profileSnapshot);
      const idPrefix = this.state.plan.id === 'plan-active-main' ? '' : `${this.state.plan.id}-`;

      const existingTasks = this.state.plan.tasks || [];
      const doneOnes = existingTasks.filter((t) => !t.deleted && t.status === 'done');

      // 保留用户已锁定任务：先经过最新处方权威校验，再区分无冲突保留 vs 与新周期/休息日/目标冲突确认（P52-10）
      const safeLockedOnes = [];
      const conflictingLocked = [];
      existingTasks
        .filter((t) => !t.deleted && t.status !== 'done' && t.locked === true && t.rxStatus !== 'stopped' && !t.hardStopped)
        .forEach((rawLocked) => {
          const tCopy = clone(rawLocked);
          E.reconcileTaskWithActiveRx(tCopy, rx);
          if (tCopy.deleted || tCopy.rxStatus === 'stopped' || tCopy.hardStopped) return;
          const dayInfo = periodDateMap.get(tCopy.date);
          const goalActive = !(tCopy.goalIds || []).length || tCopy.goalIds.some((gid) => activeGoalIds.has(gid));
          let reason = '';
          if (!dayInfo) reason = `${tCopy.date} 不在新的计划周期内`;
          else if (dayInfo.isRest) reason = `${tCopy.date} 在新设置中为休息日`;
          else if (!goalActive) reason = '对应训练目标已暂停';

          if (reason) conflictingLocked.push({ task: tCopy, reason });
          else safeLockedOnes.push(tCopy);
        });

      if (conflictingLocked.length > 0 && !opts.lockConflictDecision) {
        const box = el('div', 'tideForm');
        box.id = 'psRegenLockConflictSheet';
        box.append(sheet.note('检测到您手动锁定的任务与新排期条件存在以下冲突，请选择处理方式（不会静默丢弃锁定）：'));
        conflictingLocked.forEach(({ task, reason }) => {
          const item = el('div', 'psCard warn');
          item.append(el('strong', '', `${task.date} · ${task.name}`), el('small', 'secondary', `冲突原因：${reason}`));
          box.append(item);
        });
        const btns = el('div', 'tideActions');
        const keepBtn = button('保留锁定任务并继续生成', 'tideMiniBtn solid', () => {
          sheet.dismiss();
          this.generatePlanFromBrief({ ...opts, lockConflictDecision: 'keep' });
        });
        keepBtn.id = 'psRegenKeepLockedBtn';
        const dropBtn = button('仅保留无冲突项，移除冲突锁定', 'tideMiniBtn warn', () => {
          sheet.dismiss();
          this.generatePlanFromBrief({ ...opts, lockConflictDecision: 'drop' });
        });
        dropBtn.id = 'psRegenDropLockedBtn';
        btns.append(button('取消', 'tideMiniBtn', () => sheet.dismiss()), dropBtn, keepBtn);
        box.append(btns);
        sheet.present('重新生成确认：存在冲突的已锁定任务', box);
        return;
      }

      const keptLockedOnes = opts.lockConflictDecision === 'keep'
        ? [...safeLockedOnes, ...conflictingLocked.map((c) => c.task)]
        : safeLockedOnes;

      const preserved = [...doneOnes, ...keptLockedOnes];
      const freshTasks = F.buildTasksFromSnapshot(this.state.profileSnapshot, period, {
        idPrefix,
        isInitialDemo: false,
        existingTaskIds: preserved.map((t) => t.taskId),
        effectiveGoals,
        availability: this.getEffectiveAvailability(),
      });
      const preservedKeys = new Set(preserved.map((t) => `${t.date}::${t.actionId}`));
      const merged = [
        ...preserved,
        ...freshTasks.filter((t) => !preservedKeys.has(`${t.date}::${t.actionId}`)),
      ];
      // 最终唯一 ID 兜底检查
      const seenTaskIds = new Set();
      merged.forEach((t, idx) => {
        if (!t.taskId || seenTaskIds.has(t.taskId)) {
          t.taskId = `${idPrefix}tsk-${String(t.date || '').replace(/-/g, '')}-u${idx}`;
        }
        seenTaskIds.add(t.taskId);
      });

      this.state.plan.tasks = merged;
      E.reconcilePlanWithActiveRx(this.state.plan, this.state.profileSnapshot);
      this.state.plan.version += 1;
      this.state.plan.updatedAt = new Date().toISOString();
      this.saveState();
      this.switchView('week');
      notify(`已生成完整周期日程（保留 ${keptLockedOnes.length} 项锁定任务与 ${doneOnes.length} 项已完成记录）`);
    },

    openRxStaleConflictSheet(consistency) {
      const box = el('div', 'tideForm');
      box.id = 'psStaleLaunchSheet';
      box.append(sheet.note(`检测到后台最新有效处方已更新为 ${consistency.latestRxVersion || '最新版'}，当前日程尚未完成同步核对，已拦截直接启动或执行。`));
      (consistency.conflicts || []).forEach((cf) => {
        const card = el('div', 'psCard danger');
        card.append(el('strong', '', cf.actionName || '处方冲突'), el('small', 'secondary', cf.reason));
        box.append(card);
      });
      const btns = el('div', 'tideActions');
      const syncBtn = button('立即同步最新处方并重核', 'tideMiniBtn solid', () => {
        this.resyncFromProfile();
        sheet.dismiss('已同步最新处方，请核对更新后的今日清单');
      });
      syncBtn.id = 'psSyncAndRecheckLaunchBtn';
      btns.append(button('关闭', 'tideMiniBtn', () => sheet.dismiss()), syncBtn);
      box.append(btns);
      sheet.present(`处方已更新 (${consistency.latestRxVersion}) · 请先同步核对`, box);
    },

    /* ---------- 单日任务编辑、排序、移动、锁定、增删与方案联动 ---------- */
    toggleTaskDone(taskId) {
      const t = (this.state.plan.tasks || []).find((x) => x.taskId === taskId);
      const rx = E.getAuthoritativeRx(this.state.profileSnapshot);
      if (!t || t.rxStatus === 'stopped' || E.isActionStoppedInRx(t.actionId, rx)) {
        notify('该动作在最新处方中处于明确停做状态，禁止标记执行');
        return;
      }
      if (t.status !== 'done') {
        const consistency = E.checkDayRxConsistency([t], this.state.profileSnapshot);
        if (!consistency.consistent) {
          this.openRxStaleConflictSheet(consistency);
          return;
        }
        if (!E.isTaskExecutable(t, rx)) {
          notify('缺失完整有效剂量，不可标记执行完成');
          return;
        }
      }
      t.status = t.status === 'done' ? 'todo' : 'done';
      if (t.status === 'done') {
        t.doneAt = new Date().toISOString();
        this.state.completedHistoryFacts.unshift({
          id: `ps-hf-${Date.now().toString(36)}`,
          date: t.date,
          actionId: t.actionId,
          actionName: t.name,
          summary: `已完成 ${V.formatDoseLine(t)}（历史不可变）`,
        });
      }
      this.state.plan.version += 1;
      this.saveState();
      this.render();
    },

    toggleTaskLock(taskId) {
      const t = (this.state.plan.tasks || []).find((x) => x.taskId === taskId);
      if (!t) return;
      t.locked = !t.locked;
      t.manualEditVersion = this.state.plan.version + 1;
      this.state.plan.version += 1;
      this.saveState();
      this.render();
      notify(t.locked ? `已锁定「${t.name}」，AI 不可静默修改` : `已解锁「${t.name}」`);
    },

    reorderTask(taskId, dir) {
      const t = (this.state.plan.tasks || []).find((x) => x.taskId === taskId);
      if (!t) return;
      const sameDay = this.getDayTasks(t.date);
      const idx = sameDay.findIndex((x) => x.taskId === taskId);
      const swapIdx = idx + dir;
      if (idx < 0 || swapIdx < 0 || swapIdx >= sameDay.length) return;
      const other = sameDay[swapIdx];
      const tmp = t.order;
      t.order = other.order;
      other.order = tmp;
      t.manualEditVersion = this.state.plan.version + 1;
      this.state.plan.version += 1;
      this.saveState();
      this.render();
    },

    deleteTask(taskId) {
      const t = (this.state.plan.tasks || []).find((x) => x.taskId === taskId);
      if (!t) return;
      if (E.isRxProtected(t, this.state.profileSnapshot) || t.locked || t.status === 'done') {
        notify('受处方保护、已锁定或已完成任务不可直接删除');
        return;
      }
      t.deleted = true;
      t.manualEditVersion = this.state.plan.version + 1;
      this.state.plan.version += 1;
      this.saveState();
      this.render();
      notify(`已删除「${t.name}」`);
    },

    openTaskEditorSheet(task) {
      const box = el('div', 'tideForm');
      const d = clone(task.dose || { mode: 'reps', sets: null, reps: null, work: null, rest: 45, actionRest: 60, side: '双侧' });
      const isRx = E.isRxProtected(task, this.state.profileSnapshot);
      const isWatch = task.rxStatus === 'watch';
      const origSets = task.dose?.sets;
      const origReps = task.dose?.reps;
      const origWork = task.dose?.work;

      if (isRx) {
        box.append(sheet.note(`处方来源动作（${task.rxVersion || 'R8'}）· ${isWatch ? '观察中动作不可超过原处方剂量加量' : '请按实际核对确认后保存'}。`));
      }

      const modeSel = el('select', 'tideSelect');
      [['reps', '计数 (reps)'], ['alt-reps', '单侧交替计数'], ['paced-reps', '节拍计数'], ['hold', '保持秒数 (hold)'], ['alt-hold', '单侧交替保持']].forEach(([v, l]) => {
        const o = el('option', '', l);
        o.value = v;
        if (d.mode === v) o.selected = true;
        modeSel.append(o);
      });

      const setsInp = el('input', 'tideInput');
      setsInp.id = 'psEditSetsInp';
      setsInp.type = 'number';
      setsInp.placeholder = '留空=待确认';
      setsInp.value = d.sets ?? '';

      const repsInp = el('input', 'tideInput');
      repsInp.id = 'psEditRepsInp';
      repsInp.type = 'number';
      repsInp.placeholder = '次数（保持类可空）';
      repsInp.value = d.reps ?? '';

      const workInp = el('input', 'tideInput');
      workInp.id = 'psEditWorkInp';
      workInp.type = 'number';
      workInp.placeholder = '保持/节拍秒数';
      workInp.value = d.work ?? d.repDurationSec ?? '';

      const restInp = el('input', 'tideInput');
      restInp.id = 'psEditRestInp';
      restInp.type = 'number';
      restInp.value = d.rest ?? 45;

      const actRestInp = el('input', 'tideInput');
      actRestInp.id = 'psEditActRestInp';
      actRestInp.type = 'number';
      actRestInp.value = d.actionRest ?? 60;

      const wrap = (lbl, n) => {
        const f = el('label', 'tideField');
        f.append(el('span', '', lbl), n);
        return f;
      };
      const g = el('div', 'psGrid2');
      g.append(
        wrap('执行模式', modeSel),
        wrap('组数', setsInp),
        wrap('每组次数', repsInp),
        wrap('保持 / 单次秒数', workInp),
        wrap('组间休息 (秒)', restInp),
        wrap('动作间休息 (秒)', actRestInp),
      );
      box.append(g);

      const btns = el('div', 'tideActions');
      const saveBtn = button('确认保存剂量', 'tideMiniBtn solid', () => {
        const nextSets = setsInp.value === '' ? null : Math.max(0, Number(setsInp.value));
        const nextReps = repsInp.value === '' ? null : Math.max(0, Number(repsInp.value));
        const nextWork = workInp.value === '' ? null : Math.max(0, Number(workInp.value));
        const nextMode = modeSel.value;
        const candidateDose = {
          ...d,
          mode: nextMode,
          sets: nextSets,
          reps: nextReps,
          work: nextWork,
          repDurationSec: nextMode === 'paced-reps' ? nextWork : d.repDurationSec,
          rest: Math.max(0, Number(restInp.value) || 0),
          actionRest: Math.max(0, Number(actRestInp.value) || 0),
        };
        if (isWatch && (
          (origSets != null && nextSets != null && nextSets > origSets)
          || (origReps != null && nextReps != null && nextReps > origReps)
          || (origWork != null && nextWork != null && nextWork > origWork)
        )) {
          notify('观察中动作保留执行条件，禁止自动加量超过处方原值');
          return;
        }
        const evalRes = S.doseContract.evaluateDose(candidateDose, task.rxStatus || 'normal');
        if (!evalRes.complete) {
          notify(`剂量仍不完整（缺：${evalRes.missingFields.join('、')}），请填齐后再保存`);
          return;
        }
        task.dose = candidateDose;
        task.doseSource = 'user_confirmed';
        task.doseConfirmedRxVersion = E.getAuthoritativeRx(this.state.profileSnapshot)?.version || task.rxVersion || '';
        task.manualEditVersion = this.state.plan.version + 1;
        this.state.plan.version += 1;
        this.saveState();
        sheet.dismiss(`已保存「${task.name}」剂量（仅更新当前计划）`);
        this.render();
      });
      saveBtn.id = 'psSaveTaskEditBtn';
      btns.append(button('取消', 'tideMiniBtn', () => sheet.dismiss()), saveBtn);
      box.append(btns);
      sheet.present(`编辑动作：${task.name}`, box);
    },

    openMoveTaskSheet(task) {
      const box = el('div', 'tideForm');
      const period = this.getPeriod();
      box.append(sheet.note(`仅移动「${task.name}」（原日期 ${task.date}）到您明确指定的日期，不批量迁移其他任务。`));
      const sel = el('select', 'tideSelect');
      sel.id = 'psMoveTargetDateSel';
      period.days.filter((d) => d.date !== task.date && !d.isPast).forEach((d) => {
        const o = el('option', '', `${d.date}（${d.weekday}${d.isRest ? ' · 休息日' : ''}）`);
        o.value = d.date;
        sel.append(o);
      });
      const btns = el('div', 'tideActions');
      const confirmBtn = button('确认移动到选定日期', 'tideMiniBtn solid', () => {
        if (!sel.value) return;
        const targetDay = sel.value;
        task.date = targetDay;
        task.manualEditVersion = this.state.plan.version + 1;
        this.state.plan.version += 1;
        this.saveState();
        sheet.dismiss(`已将「${task.name}」移至 ${targetDay}`);
        this.render();
      });
      confirmBtn.id = 'psConfirmMoveTaskBtn';
      btns.append(button('取消', 'tideMiniBtn', () => sheet.dismiss()), confirmBtn);
      box.append(sel, btns);
      sheet.present(`移动任务：${task.name}`, box);
    },

    openRestDaySheet(date) {
      const box = el('div', 'tideForm');
      const avail = this.getEffectiveAvailability();
      const unavail = new Set(avail.tempUnavailableDates || []);
      const isCurRest = unavail.has(date) || (avail.restWeekdays || []).includes(new Date(`${date}T12:00:00`).getDay());
      const dayTasks = this.getDayTasks(date).filter((t) => t.rxStatus !== 'stopped' && t.status !== 'done');
      const period = this.getPeriod();

      box.append(sheet.note(`${date}（${E.weekdayLabel(date)}）当前有 ${dayTasks.length} 项待执行任务。设置休息日绝不会隐藏或静默丢弃已有任务，更不会整周迁移到第一天。`));

      if (dayTasks.length && !isCurRest) {
        const listNote = el('div', 'psCard inset');
        listNote.append(
          el('strong', '', `受影响任务预览（${dayTasks.length} 项）`),
          ...dayTasks.map((t) => el('small', 'secondary', `• ${t.name}（${V.formatDoseLine(t)}）`)),
        );
        box.append(listNote);

        const targetSel = el('select', 'tideSelect');
        targetSel.id = 'psRestCarryDateSel';
        period.days.filter((d) => d.date !== date && !d.isRest && !d.isPast).forEach((d) => {
          const o = el('option', '', `顺延至：${d.date}（${d.weekday}）`);
          o.value = d.date;
          targetSel.append(o);
        });
        box.append(targetSel);

        const btns = el('div', 'tideActions');
        const keepMarkBtn = button('仅设为休息日（任务保留在原日不丢弃）', 'tideMiniBtn', () => {
          unavail.add(date);
          this.state.planAvailabilityOverrides = { ...avail, tempUnavailableDates: [...unavail] };
          this.saveState();
          sheet.dismiss(`已将 ${date} 设为休息日，原有任务完整保留`);
          this.render();
        });
        keepMarkBtn.id = 'psRestKeepTasksBtn';

        const genChgBtn = button('生成调整建议（不直接改动）', 'tideMiniBtn solid', () => {
          const td = targetSel.value;
          unavail.add(date);
          this.state.planAvailabilityOverrides = { ...avail, tempUnavailableDates: [...unavail] };
          dayTasks.forEach((t) => {
            this.state.changes.unshift({
              id: `chg-rest-${Date.now().toString(36)}-${t.taskId}`,
              targetPlanId: this.state.plan.id,
              targetPlanName: this.state.plan.name,
              sourceKind: 'ai',
              sourceLabel: '休息日顺延建议',
              scope: 'single_day',
              op: 'move',
              date,
              targetDate: td,
              taskId: t.taskId,
              actionId: t.actionId,
              actionName: t.name,
              basePlanVersion: this.state.plan.version,
              profileRevisionId: this.state.loadedProfileRevisionId,
              rxVersion: E.getAuthoritativeRx(this.state.profileSnapshot)?.version || 'R8',
              beforeText: `${date}（新设休息日）`,
              afterText: `移至指定日期 ${td}`,
              reason: `响应将 ${date} 设为休息日，需您确认后移至 ${td}。`,
              timeDeltaMin: 0,
              goalImpact: '保持周目标完成总量',
              touchesPrescription: E.isRxProtected(t, this.state.profileSnapshot),
              touchesLocked: Boolean(t.locked),
              touchesDone: false,
              riskLevel: E.isRxProtected(t, this.state.profileSnapshot) ? 'review' : 'low',
              requiresConfirm: E.isRxProtected(t, this.state.profileSnapshot),
              reviewStatus: 'pending',
            });
          });
          this.saveState();
          sheet.dismiss('已生成休息日迁移审阅建议');
          this.switchView('review');
        });
        genChgBtn.id = 'psRestGenReviewBtn';
        btns.append(keepMarkBtn, genChgBtn);
        box.append(btns);
      } else {
        const togBtn = button(isCurRest ? '取消本日休息日标记' : '确认设为休息日', 'tideMiniBtn solid', () => {
          const wd = new Date(`${date}T12:00:00`).getDay();
          let nextRestWd = [...(avail.restWeekdays || [])];
          if (isCurRest) {
            unavail.delete(date);
            nextRestWd = nextRestWd.filter((x) => x !== wd);
          } else {
            unavail.add(date);
          }
          this.state.planAvailabilityOverrides = { ...avail, restWeekdays: nextRestWd, tempUnavailableDates: [...unavail] };
          this.saveState();
          sheet.dismiss(isCurRest ? `已将 ${date} 恢复为可训练日` : `已将 ${date} 设为休息日`);
          this.render();
        });
        togBtn.id = 'psRestDirectToggleBtn';
        box.append(togBtn);
      }

      sheet.present(`休息日设置 · ${date}`, box);
    },

    openAddTaskSheet(date) {
      const box = el('div', 'tideForm');
      const rx = E.getAuthoritativeRx(this.state.profileSnapshot);
      const rxVer = rx?.version || 'R8';
      const rxMap = new Map((rx?.actions || []).map((a) => [a.actionId, a]));
      const catalog = [
        { actionId: 'act-goblet-squat', name: '高脚杯深蹲', kind: 'strength', goalIds: ['goal-strength'], dose: { mode: 'manual-reps', sets: 3, reps: 10, work: 0, rest: 75, actionRest: 90, loadKg: 14, side: '双侧' } },
        { actionId: 'act-band-row', name: '弹力带坐姿划船', kind: 'strength', goalIds: ['goal-strength'], dose: { mode: 'paced-reps', sets: 3, reps: 12, repDurationSec: 3, rest: 60, actionRest: 60, side: '双侧' } },
        { actionId: 'act-zone2-bike', name: '室内功率单车 Zone 2', kind: 'cardio', goalIds: ['goal-cardio'], dose: { mode: 'hold', sets: 1, reps: 0, work: 1500, rest: 0, actionRest: 0, side: '持续' } },
        { actionId: 'act-bridge-brick', name: '骨盆内收夹砖臀桥', kind: 'rehab', goalIds: ['goal-rehab', 'goal-strength'], dose: { mode: 'hold', sets: 3, reps: 0, work: 30, rest: 40, actionRest: 60, side: '双侧' } },
        { actionId: 'act-leg-ext', name: '坐姿末端伸膝', kind: 'rehab', goalIds: ['goal-rehab'], dose: { mode: 'reps', sets: 3, reps: 12, work: 0, rest: 45, actionRest: 60, side: '右侧主导' } },
        { actionId: 'act-foam-itb', name: '泡沫轴放松大腿外侧', kind: 'stretch', goalIds: ['goal-rehab'], dose: { mode: 'alt-hold', sets: 2, reps: 0, work: 45, rest: 20, actionRest: 30, side: '双侧交替' } },
        { actionId: 'act-single-hop', name: '单脚落地跳', kind: 'rehab', goalIds: ['goal-rehab'], dose: { mode: 'reps', sets: 0, reps: 0, work: 0, side: '右侧' } },
      ];
      box.append(sheet.note(`向 ${date} 添加训练动作（已接入最新处方 ${rxVer} 安全检查，停做动作禁止添加）。`));
      catalog.forEach((item) => {
        const rxHit = rxMap.get(item.actionId);
        const isStopped = rxHit?.status === 'stopped';
        const row = button(
          isStopped ? `${item.name}（${rxVer} 已停做 · 禁止添加）` : `${item.name}`,
          `tideMiniBtn${isStopped ? ' danger' : ''}`,
          () => {
            if (isStopped) {
              notify(`拦截：「${item.name}」在最新处方 ${rxVer} 中明确停做，不可加入计划`);
              return;
            }
            const activeIds = new Set(this.getEffectiveGoals().map((g) => g.id));
            const gIds = item.goalIds.filter((id) => activeIds.has(id));
            this.state.plan.tasks.push({
              taskId: `tsk-add-${Date.now().toString(36)}`,
              date,
              sessionId: item.kind === 'cardio' ? 'ses-evening' : 'ses-morning',
              sessionLabel: item.kind === 'cardio' ? '晚间有氧' : '日间主训练',
              order: 50,
              category: item.kind === 'stretch' ? 'cooldown' : 'main',
              actionId: item.actionId,
              prescriptionActionId: rxHit ? (rxHit.prescriptionActionId || `rx-${item.actionId}`) : null,
              name: rxHit?.name || item.name,
              kind: item.kind,
              sourceKind: rxHit ? 'prescription' : 'manual',
              rxVersion: rxVer,
              rxStatus: rxHit?.status || 'normal',
              hardStopped: false,
              dose: clone(rxHit ? rxHit.dose : item.dose),
              doseSource: rxHit ? (rxHit.doseSource || 'clinician') : 'user_confirmed',
              painRule: rxHit?.painRule || '≤ 2/10',
              goalIds: gIds.length ? gIds : [...activeIds].slice(0, 1),
              status: 'todo',
              locked: false,
              manualEditVersion: this.state.plan.version + 1,
            });
            this.state.plan.version += 1;
            this.saveState();
            sheet.dismiss(`已添加「${item.name}」到 ${date}`);
            this.render();
          },
        );
        box.append(row);
      });
      sheet.present(`添加训练 · ${date}`, box);
    },

    openReplaceActionSheet(task) {
      const box = el('div', 'tideForm');
      const rx = E.getAuthoritativeRx(this.state.profileSnapshot);
      const rxVer = rx?.version || 'R8';
      const alts = [
        { actionId: 'act-db-press', name: '坐姿哑铃推举', dose: { mode: 'manual-reps', sets: 3, reps: 10, work: 0, rest: 75, actionRest: 90, loadKg: 10, side: '双侧' } },
        { actionId: 'act-band-row', name: '弹力带坐姿划船', dose: { mode: 'paced-reps', sets: 3, reps: 12, repDurationSec: 3, rest: 60, actionRest: 60, side: '双侧' } },
        { actionId: 'act-calf-stretch', name: '拉伸带辅助小腿牵伸', dose: { mode: 'alt-hold', sets: 2, reps: 0, work: 35, rest: 15, actionRest: 30, side: '双侧交替' } },
      ].filter((a) => a.actionId !== task.actionId);
      box.append(sheet.note(`将「${task.name}」替换为以下备选动作（已校验最新处方 ${rxVer}）：`));
      alts.forEach((a) => {
        const stopped = E.isActionStoppedInRx(a.actionId, rx);
        box.append(button(stopped ? `${a.name}（${rxVer} 已停做）` : a.name, `tideMiniBtn${stopped ? ' danger' : ''}`, () => {
          if (stopped) {
            notify(`「${a.name}」在处方 ${rxVer} 中明确停做，不可替换为该动作`);
            return;
          }
          task.actionId = a.actionId;
          task.name = a.name;
          task.dose = clone(a.dose);
          task.manualEditVersion = this.state.plan.version + 1;
          this.state.plan.version += 1;
          this.saveState();
          sheet.dismiss(`已替换为「${a.name}」`);
          this.render();
        }));
      });
      sheet.present(`更换动作：${task.name}`, box);
    },

    openTaskHistorySheet(task) {
      const box = el('div', 'tideForm');
      const facts = (this.state.completedHistoryFacts || []).filter((f) => f.actionId === task.actionId);
      box.append(sheet.note(`按动作身份匹配历史执行记录（同名不同身份的动作严格隔离）。`));
      if (!facts.length) box.append(el('p', 'note', '该动作暂无历史完成记录。'));
      else {
        facts.forEach((f) => {
          const c = el('div', 'psCard inset');
          c.append(el('strong', '', `${f.date} · ${f.actionName}`), el('small', 'secondary', f.summary));
          box.append(c);
        });
      }
      sheet.present(`动作历史：${task.name}`, box);
    },

    openStoppedInfoSheet(task) {
      const box = el('div', 'tideForm');
      const c = el('div', 'psCard danger');
      c.append(
        el('strong', '', `当前处方（${task.rxVersion}）已明确停做「${task.name}」`),
        el('small', 'secondary', 'AI、本地备用调整及普通编辑均不可解除此停做限制。如需恢复，请前往「我的 → 康复处方」录入最新康复师确认处方。'),
      );
      const goRxBtn = button('前往「我的 → 康复处方」核对恢复 →', 'tideMiniBtn accent', () => {
        sheet.dismiss();
        location.href = 'profile.html?from=plan-studio&section=prescriptions';
      });
      box.append(c, goRxBtn);
      sheet.present('明确停做保护说明', box);
    },

    openLoadRoutineSheet(date) {
      const box = el('div', 'tideForm');
      const routines = this.state.profileSnapshot?.savedRoutines || [];
      const rx = E.getAuthoritativeRx(this.state.profileSnapshot);
      const rxVer = rx?.version || 'R8';
      const rxMap = new Map((rx?.actions || []).map((a) => [a.actionId, a]));

      box.append(sheet.note(`从方案库载入训练方案到 ${date}（已按当前最新处方 ${rxVer} 校验，明确停做动作将被自动拦截排除）：`));
      routines.forEach((rt, rIdx) => {
        const stoppedInRt = (rt.items || []).filter((it) => E.isActionStoppedInRx(it.actionId, rx));
        const btn = button(
          stoppedInRt.length ? `${rt.name}（${rt.itemsCount} 项 · 将拦截 ${stoppedInRt.length} 项停做）` : `${rt.name}（${rt.itemsCount} 项）`,
          'tideMiniBtn',
          () => {
            const blockedNames = [];
            let loadedCount = 0;
            (rt.items || []).forEach((it, idx) => {
              if (E.isActionStoppedInRx(it.actionId, rx)) {
                blockedNames.push(it.name);
                return;
              }
              const rxHit = rxMap.get(it.actionId);
              const useRxDose = Boolean(rxHit && (rxHit.doseSource === 'pending' || rxHit.status === 'watch'));
              const taskObj = {
                taskId: `tsk-rt-${Date.now().toString(36)}-${idx}`,
                date,
                sessionId: 'ses-routine',
                sessionLabel: rt.name,
                order: 60 + idx,
                category: 'main',
                actionId: it.actionId,
                prescriptionActionId: rxHit ? (rxHit.prescriptionActionId || `rx-${it.actionId}`) : null,
                name: rxHit?.name || it.name,
                kind: rxHit ? 'rehab' : (it.kind || 'strength'),
                sourceKind: rxHit ? 'prescription' : 'routine',
                rxVersion: rxVer,
                rxStatus: rxHit ? rxHit.status : 'normal',
                hardStopped: false,
                dose: clone(useRxDose ? rxHit.dose : it.dose),
                doseSource: rxHit?.doseMissing ? 'pending' : (rxHit ? (rxHit.doseSource || 'clinician') : 'user_confirmed'),
                painRule: rxHit?.painRule || '≤ 2/10',
                goalIds: this.getEffectiveGoals().slice(0, 1).map((g) => g.id),
                status: 'todo',
                locked: false,
                manualEditVersion: this.state.plan.version + 1,
              };
              E.reconcileTaskWithActiveRx(taskObj, rx);
              if (taskObj.rxStatus === 'stopped' || taskObj.hardStopped || taskObj.deleted) {
                blockedNames.push(it.name);
                return;
              }
              this.state.plan.tasks.push(taskObj);
              loadedCount += 1;
            });
            if (loadedCount > 0) this.state.plan.version += 1;
            this.saveState();
            const msg = blockedNames.length
              ? `已载入 ${loadedCount} 项，按 ${rxVer} 拦截停做动作：${blockedNames.join('、')}`
              : `已将「${rt.name}」载入 ${date}`;
            sheet.dismiss(msg);
            this.render();
          },
        );
        btn.id = `psLoadRoutineBtn_${rt.routineId || rt.id || rIdx}`;
        box.append(btn);
      });
      sheet.present('载入训练方案', box);
    },

    openSaveRoutineSheet(date) {
      const box = el('div', 'tideForm');
      const inp = el('input', 'tideInput');
      inp.id = 'psSaveRoutineNameInp';
      inp.value = `${date} 训练组合`;
      const rx = E.getAuthoritativeRx(this.state.profileSnapshot);
      const dayExec = this.getDayTasks(date).filter((t) => E.isTaskExecutable(t, rx) || (t.status === 'done' && !E.isActionStoppedInRx(t.actionId, rx)));
      box.append(sheet.note(`将当日 ${dayExec.length} 项非停做有效动作与完整训练参数保存为可复用方案：`), inp);
      const saveBtn = button('保存为方案模板', 'tideMiniBtn solid', () => {
        if (!inp.value.trim()) return;
        const confirmed = S.demoConfigStore?.loadConfirmed?.();
        const nextRt = {
          id: `rt-ps-${Date.now().toString(36)}`,
          name: inp.value.trim(),
          source: 'plan-studio',
          sourceLabel: '来自 Plan Studio',
          updatedAt: this.state.today,
          note: `保存自 ${date} 单日日程`,
          items: dayExec.map((t) => ({ actionId: t.actionId, name: t.name, kind: t.kind, dose: clone(t.dose) })),
        };
        if (confirmed?.library) {
          confirmed.library.routines = [nextRt, ...(confirmed.library.routines || [])];
          S.demoConfigStore.saveConfirmed(confirmed, S.demoConfigStore.getRevMeta());
        }
        this.state.profileSnapshot.savedRoutines = [
          { routineId: nextRt.id, ...nextRt, itemsCount: nextRt.items.length },
          ...(this.state.profileSnapshot.savedRoutines || []),
        ];
        this.saveState();
        sheet.dismiss(`已保存方案「${nextRt.name}」`);
      });
      saveBtn.id = 'psConfirmSaveRoutineBtn';
      box.append(saveBtn);
      sheet.present('保存为训练方案', box);
    },

    launchWorkoutForDay(date) {
      const rx = E.getAuthoritativeRx(this.state.profileSnapshot);
      const dayTasks = this.getDayTasks(date);
      const consistency = E.checkDayRxConsistency(dayTasks, this.state.profileSnapshot);
      if (!consistency.consistent) {
        this.openRxStaleConflictSheet(consistency);
        return;
      }
      const exec = dayTasks.filter((t) => E.isTaskExecutable(t, rx));
      if (!exec.length) {
        notify('当日没有可直接开始的有效动作（待确认与停做动作已保护隔离）');
        return;
      }
      const stoppedNames = dayTasks.filter((t) => t.rxStatus === 'stopped' || t.hardStopped || E.isActionStoppedInRx(t.actionId, rx)).map((t) => t.name);
      const pendingNames = dayTasks.filter((t) => !t.deleted && t.status !== 'done' && t.rxStatus !== 'stopped' && !E.isActionStoppedInRx(t.actionId, rx) && !E.compileTaskDuration(t).executable).map((t) => t.name);

      const mapDoseToWorkoutItem = (t) => {
        const d = t.dose || {};
        const m = String(d.mode || 'reps').toLowerCase();
        const wMode = m === 'hold' || m === 'timed-set' ? 'timed-set'
          : (m === 'alt-hold' || m === 'repeated-hold') ? 'repeated-hold'
          : m === 'paced-reps' ? 'paced-reps'
          : 'manual-reps';
        const isHold = wMode === 'timed-set' || wMode === 'repeated-hold';
        const durMeta = E.compileTaskDuration(t);
        return {
          id: t.actionId,
          taskId: t.taskId,
          name: t.name,
          kind: t.kind || 'rehab',
          area: t.bodyPart || '综合',
          gear: '自重 / 常规器材',
          mode: wMode,
          sets: Number(d.sets || 1),
          reps: isHold ? null : Number(d.reps || 1),
          repDurationSec: wMode === 'paced-reps' ? Number(d.repDurationSec || d.work || 3) : null,
          repDurationIncludesHold: wMode === 'paced-reps' ? false : null,
          holdSec: wMode === 'repeated-hold' ? Number(d.holdSec ?? d.work ?? 30) : null,
          setDurationSec: wMode === 'timed-set' ? Number(d.setDurationSec ?? d.work ?? 60) : null,
          restSec: Number(d.rest ?? 45),
          restAfterItemSec: Number(d.actionRest ?? 60),
          load: d.loadKg ? { v: Number(d.loadKg), u: 'kg' } : { v: 0, u: 'bodyweight' },
          sideMode: String(d.side || '').includes('交替') ? 'both-sequential' : String(d.side || '').includes('右侧') ? 'right-only' : String(d.side || '').includes('左侧') ? 'left-only' : 'none',
          rpe: 6,
          minutes: Math.max(1, Math.round(((durMeta.minSec + durMeta.maxSec) / 2) / 60)),
          watchStatus: t.rxStatus === 'watch' ? 'watch' : '',
          source: t.sourceKind === 'prescription' ? 'prescription' : 'personal',
          rxVersion: rx?.version || t.rxVersion || 'R8',
          note: `${t.sessionLabel || '统一计划'} · 痛感上限 ${t.painRule || '≤ 2/10'}`,
          limit: t.rxStatus === 'watch' ? '观察中动作：保持原处方条件，出现痛感即止' : '',
        };
      };

      S.workoutHandoff?.set?.({
        source: 'plan-studio',
        planId: this.state.plan.id,
        planName: this.state.plan.name,
        planVersion: this.state.plan.version,
        rxVersion: rx?.version || 'R8',
        rxWeekStart: rx?.weekStart || '',
        rxFollowUpDate: rx?.followUpDate || '',
        rxSourceLabel: rx?.sourceLabel || '当前有效康复处方',
        date,
        stoppedNames,
        pendingNames,
        items: exec.map(mapDoseToWorkoutItem),
      });

      location.href = `workout.html?from=plan-studio&date=${encodeURIComponent(date)}`;
    },

    /* ---------- 计划切换、近期窗口、目标临时覆盖与规则抽屉 ---------- */
    openPlanSwitchSheet() {
      const box = el('div', 'tideForm');
      // 切换列表展示及确认切换前，必须先按最新有效处方逐一重核所有候选计划（P0-1）
      E.reconcilePlanWithActiveRx(this.state.plan, this.state.profileSnapshot);
      (this.state.altPlans || []).forEach((ap) => E.reconcilePlanWithActiveRx(ap, this.state.profileSnapshot));
      const rxVer = E.getAuthoritativeRx(this.state.profileSnapshot)?.version || 'R8';
      const all = [this.state.plan, ...(this.state.altPlans || [])];
      all.forEach((p) => {
        const execCnt = (p.tasks || []).filter((t) => !t.deleted && t.rxStatus !== 'stopped').length;
        const opt = sheet.option(
          'calendar',
          p.name,
          `版本 v${p.version} · ${rxVer} 同步 · ${execCnt} 项有效任务`,
          () => {
            if (p.id !== this.state.plan.id) {
              E.reconcilePlanWithActiveRx(p, this.state.profileSnapshot);
              const old = this.state.plan;
              this.state.altPlans = [old, ...(this.state.altPlans || []).filter((x) => x.id !== p.id)];
              this.state.plan = p;
              this.state.activePlanId = p.id;
              this.saveState();
              this.render();
            }
            sheet.dismiss(`已切换计划：${p.name}（已按 ${rxVer} 校验）`);
          },
          p.id === this.state.plan.id,
        );
        opt.id = `psSwitchPlanOpt_${p.id}`;
        box.append(opt);
      });
      sheet.present('切换当前训练计划', box);
    },

    openRecentWindowSheet() {
      const box = el('div', 'tideForm');
      const period = this.getPeriod();
      const goals = this.getEffectiveGoals();
      const nextDays = period.days.filter((d) => !d.isPast).slice(0, 5);
      box.append(sheet.note('近期 3–5 天统一日程预览（已去重物理预计时长）：'));
      nextDays.forEach((d) => {
        const acc = E.computeScheduleAccounting(this.state.plan, goals, [d.date]);
        box.append(sheet.option('calendar', `${d.date}（${d.weekday}）`, d.isRest ? '休息日' : `实际 ${acc.actualDisplay} · ${acc.frequency.actionInstancesCount} 项`, () => {
          this.state.selectedDate = d.date;
          sheet.dismiss();
          this.switchView('day');
        }, d.date === this.state.selectedDate));
      });
      sheet.present('近期训练安排', box);
    },

    openGoalOverrideSheet(goal) {
      const box = el('div', 'tideForm');
      box.append(sheet.note(`此处仅调整「本次计划」中「${goal.label}」的临时预算，不会覆盖「我的」长期设置。`));
      const mInp = el('input', 'tideInput');
      mInp.id = 'psOverrideMinInp';
      mInp.type = 'number';
      mInp.value = String(goal.sessionMinutes);
      const fInp = el('input', 'tideInput');
      fInp.id = 'psOverrideFreqInp';
      fInp.type = 'number';
      fInp.value = String(goal.weeklyFreq);
      const wrap = (lbl, n) => {
        const f = el('label', 'tideField');
        f.append(el('span', '', lbl), n);
        return f;
      };
      const g = el('div', 'psGrid2');
      g.append(wrap('本次计划单次时长 (分)', mInp), wrap('本次计划每周次数', fInp));
      const btns = el('div', 'tideActions');
      const applyLocal = button('仅应用于本次计划', 'tideMiniBtn solid', () => {
        this.state.planGoalOverrides[goal.id] = {
          sessionMinutes: Math.max(5, Math.min(180, Number(mInp.value) || goal.sessionMinutes)),
          weeklyFreq: Math.max(1, Math.min(14, Number(fInp.value) || goal.weeklyFreq)),
        };
        this.saveState();
        sheet.dismiss('已更新本次计划临时预算（长期配置保持独立）');
        this.render();
      });
      applyLocal.id = 'psSaveGoalOverrideBtn';
      btns.append(button('取消', 'tideMiniBtn', () => sheet.dismiss()), applyLocal);
      box.append(g, btns);
      sheet.present(`临时调整目标：${goal.label}`, box);
    },

    openAvailabilitySheet() {
      const box = el('div', 'tideForm');
      const avail = this.getEffectiveAvailability();
      const inp = el('input', 'tideInput');
      inp.id = 'psAvailWeeklyMinInp';
      inp.type = 'number';
      inp.value = String(avail.weeklyAvailableMinutes ?? 280);
      const multiChk = el('input');
      multiChk.type = 'checkbox';
      multiChk.checked = Boolean(avail.allowMultipleSessionsPerDay);
      const chkLbl = el('label', 'tideCheck');
      chkLbl.append(multiChk, el('span', '', '允许同日安排多次独立训练会话'));
      const f = el('label', 'tideField');
      f.append(el('span', '', '每周实际可用总分钟数'), inp);
      const saveBtn = button('保存本次可用时间设置', 'tideMiniBtn solid', () => {
        this.state.planAvailabilityOverrides = {
          ...avail,
          weeklyAvailableMinutes: Math.max(30, Math.min(1500, Number(inp.value) || 280)),
          allowMultipleSessionsPerDay: multiChk.checked,
        };
        this.saveState();
        sheet.dismiss('已更新可用时间预算');
        this.render();
      });
      saveBtn.id = 'psSaveAvailBtn';
      box.append(f, chkLbl, saveBtn);
      sheet.present('可用时间与会话限制', box);
    },

    openAddRuleSheet() {
      const box = el('div', 'tideForm');
      const txtInp = el('textarea', 'tideTextarea');
      txtInp.id = 'psNewRuleTextInp';
      txtInp.rows = 2;
      txtInp.placeholder = '例如：未来两周单车阻力不超过中等，深蹲保持无痛区间';
      const scopeSel = el('select', 'tideSelect');
      scopeSel.id = 'psNewRuleScopeSel';
      [
        ['once', '仅本次生效'],
        ['current_plan', '仅当前计划有效'],
        ['current_phase', '当前康复阶段有效'],
        ['date_range', '指定有效期'],
        ['long_term', '长期有效（同步至我的配置）'],
      ].forEach(([v, l]) => {
        const o = el('option', '', l);
        o.value = v;
        scopeSel.append(o);
      });
      const dateInp = el('input', 'tideInput');
      dateInp.type = 'date';
      dateInp.value = E.addDays(this.state.today, 14);
      const saveBtn = button('确认保存规则', 'tideMiniBtn solid', () => {
        if (!txtInp.value.trim()) return;
        const sc = scopeSel.value;
        const rule = {
          id: `rule-ps-${Date.now().toString(36)}`,
          scope: sc,
          status: 'active',
          source: '用户主动确认规则',
          text: txtInp.value.trim(),
          validUntil: sc === 'date_range' ? dateInp.value : '',
          createdAt: this.state.today,
          canOverrideContraindication: false,
        };
        if (sc === 'long_term') {
          this.state.profileSnapshot.longTermRules = [rule, ...(this.state.profileSnapshot.longTermRules || [])];
          const confirmed = S.demoConfigStore?.loadConfirmed?.();
          if (confirmed?.ai) {
            confirmed.ai.longTermRules = [rule, ...(confirmed.ai.longTermRules || [])];
            S.demoConfigStore.saveConfirmed(confirmed, S.demoConfigStore.getRevMeta());
          }
        } else {
          this.state.studioRules = [rule, ...(this.state.studioRules || [])];
        }
        this.saveState();
        sheet.dismiss('已保存规则并纳入排程与本地备用约束');
        this.render();
      });
      saveBtn.id = 'psSaveNewRuleBtn';
      box.append(txtInp, scopeSel, dateInp, saveBtn);
      sheet.present('新增训练规则', box);
    },

    /* ---------- 自然语言调整、审阅、原子应用与安全撤销 ---------- */
    handleNaturalRequest(text, forceFallback = false) {
      const res = E.parseNaturalPlanRequest(text, {
        plan: this.state.plan,
        profileSnap: this.state.profileSnapshot,
        selectedDate: this.state.selectedDate,
        period: this.getPeriod(),
        studioRules: this.state.studioRules,
      }, { forceFallback });

      if (res.needsClarification) {
        const box = el('div', 'tideForm');
        box.append(sheet.note(res.summary || '请先明确调整范围：'));
        (res.questions || []).forEach((q) => box.append(el('small', 'secondary', `• ${q}`)));
        sheet.present('需要补充调整范围', box);
        return;
      }

      if (res.ruleCandidate) {
        this.state.pendingRuleCandidates = [res.ruleCandidate];
        this.saveState();
        this.render();
        notify('已识别规则请求，请选择生效范围确认保存');
        return;
      }

      if (res.bodyGoalCycleProposal) {
        const box = el('div', 'tideForm');
        box.append(
          sheet.note(res.summary),
          el('small', 'secondary', res.bodyGoalCycleProposal.reason),
          button('前往「我的 → 健康目标与体型」评估并应用 →', 'tideMiniBtn solid', () => {
            sheet.dismiss();
            location.href = 'profile.html?from=plan-studio&section=goals';
          }),
        );
        sheet.present('体型目标周期调整识别', box);
        return;
      }

      if (res.changes?.length) {
        const baseVer = this.state.plan.version;
        const rev = this.state.loadedProfileRevisionId;
        const rxVer = E.getAuthoritativeRx(this.state.profileSnapshot)?.version || 'R8';
        res.changes.forEach((c) => {
          this.state.changes.unshift({
            ...c,
            targetPlanId: c.targetPlanId || this.state.plan.id,
            targetPlanName: c.targetPlanName || this.state.plan.name,
            basePlanVersion: baseVer,
            profileRevisionId: rev,
            rxVersion: rxVer,
          });
        });
        this.state.autoAdjustConfig.lastMode = forceFallback ? 'local_fallback' : 'ai_review';
        this.saveState();
        this.render();
        notify(res.summary);
      } else {
        notify(res.summary || '未找到可调整的非受保护目标任务');
      }
    },

    confirmRuleCandidate(candId, scope) {
      const cand = (this.state.pendingRuleCandidates || []).find((x) => x.id === candId);
      if (!cand) return;
      const rule = {
        id: `rule-conf-${Date.now().toString(36)}`,
        scope,
        status: 'active',
        source: '用户确认（自然语言转长期规则）',
        text: cand.text,
        createdAt: this.state.today,
        canOverrideContraindication: false,
      };
      if (scope === 'long_term') {
        this.state.profileSnapshot.longTermRules = [rule, ...(this.state.profileSnapshot.longTermRules || [])];
        const confirmed = S.demoConfigStore?.loadConfirmed?.();
        if (confirmed?.ai) {
          confirmed.ai.longTermRules = [rule, ...(confirmed.ai.longTermRules || [])];
          S.demoConfigStore.saveConfirmed(confirmed, S.demoConfigStore.getRevMeta());
        }
      } else {
        this.state.studioRules = [rule, ...(this.state.studioRules || [])];
      }
      this.state.pendingRuleCandidates = (this.state.pendingRuleCandidates || []).filter((x) => x.id !== candId);
      this.saveState();
      this.render();
      notify(scope === 'long_term' ? '已保存为长期有效规则（后续生成将统一遵守）' : '已保存为限定范围规则');
    },

    setChangeStatus(changeId, status) {
      const chg = (this.state.changes || []).find((c) => c.id === changeId);
      if (!chg || chg.blockedReason) return;
      if (status === 'accepted' && (chg.op === 'unbound_proposal' || chg.requiresBinding)) {
        notify('该跨模块建议尚未绑定具体任务与改动参数，请先点击「关联具体任务」');
        this.openBindProposalSheet(chg);
        return;
      }
      if (status === 'accepted' && chg.targetPlanId && chg.targetPlanId !== this.state.plan.id) {
        notify(`该建议属于「${chg.targetPlanName || chg.targetPlanId}」，请先切回对应计划`);
        return;
      }
      chg.reviewStatus = status;
      this.saveState();
      this.render();
    },

    openBindProposalSheet(chg) {
      const box = el('div', 'tideForm');
      const activeRules = E.getActiveRules(this.state.profileSnapshot, this.state.studioRules);
      const eligible = (this.state.plan.tasks || []).filter((t) =>
        !t.deleted
        && t.status !== 'done'
        && !t.locked
        && !E.isRxProtected(t, this.state.profileSnapshot)
        && !E.isActionProtectedByRule(t, activeRules, this.state.profileSnapshot)
        && t.rxStatus !== 'stopped'
        && t.rxStatus !== 'watch',
      );
      if (!eligible.length) {
        box.append(sheet.note('当前计划中没有可由建议微调的非处方非锁定动作（处方与保护规则已拦截）。'));
        box.append(button('关闭', 'tideMiniBtn', () => sheet.dismiss()));
        sheet.present('关联具体任务', box);
        return;
      }
      box.append(sheet.note(`将跨模块建议「${chg.actionName}」绑定到当前计划中的具体非处方动作，并确认具体参数改动：`));
      const taskSel = el('select', 'tideSelect');
      taskSel.id = 'psBindTaskSel';
      eligible.forEach((t) => {
        const o = el('option', '', `${t.date} · ${t.name}（${V.formatDoseLine(t)}）`);
        o.value = t.taskId;
        taskSel.append(o);
      });
      const restInp = el('input', 'tideInput');
      restInp.id = 'psBindRestInp';
      restInp.type = 'number';
      restInp.min = '0';
      const syncDefault = () => {
        const selT = eligible.find((x) => x.taskId === taskSel.value) || eligible[0];
        restInp.value = String(Math.max(15, Number(selT?.dose?.rest ?? 60) - 15));
      };
      syncDefault();
      taskSel.addEventListener('change', syncDefault);

      const wrap = (l, n) => { const f = el('label', 'tideField'); f.append(el('span', '', l), n); return f; };
      box.append(wrap('选择关联动作', taskSel), wrap('目标组间休息（秒）', restInp));
      const confirmBtn = button('确认绑定并转为可审阅调整', 'tideMiniBtn solid', () => {
        const target = eligible.find((x) => x.taskId === taskSel.value);
        const nextRest = Number(restInp.value);
        if (!target || restInp.value === '' || !Number.isFinite(nextRest) || nextRest < 0) {
          notify('请输入有效的非负休息秒数');
          return;
        }
        const nextDose = { ...clone(target.dose), rest: nextRest };
        if (!E.computeDoseFieldChanges(target.dose, nextDose).length) {
          notify('绑定后的休息时间与当前完全一致，请设置明确变化');
          return;
        }
        chg.op = 'modify_dose';
        chg.requiresBinding = false;
        chg.taskId = target.taskId;
        chg.actionId = target.actionId;
        chg.actionName = target.name;
        chg.date = target.date;
        chg.targetPlanId = this.state.plan.id;
        chg.targetPlanName = this.state.plan.name;
        chg.basePlanVersion = this.state.plan.version;
        chg.beforeText = V.formatDoseLine(target);
        chg.patchDose = nextDose;
        chg.afterText = `${nextDose.sets} 组 · 组休调整为 ${nextRest}s`;
        chg.reviewStatus = 'accepted';
        this.saveState();
        sheet.dismiss('已关联任务并接受该调整（尚未写入计划）');
        this.render();
      });
      confirmBtn.id = 'psConfirmBindProposalBtn';
      box.append(confirmBtn);
      sheet.present(`关联跨模块建议：${chg.actionName}`, box);
    },

    openEditChangeSheet(chg) {
      const box = el('div', 'tideForm');
      const d = clone(chg.patchDose || { mode: 'reps', sets: 3, reps: 10, rest: 45 });
      const sInp = el('input', 'tideInput');
      sInp.id = 'psChgEditSetsInp';
      sInp.type = 'number';
      sInp.min = '1';
      sInp.step = '1';
      sInp.value = d.sets ?? '';
      const rInp = el('input', 'tideInput');
      rInp.id = 'psChgEditRestInp';
      rInp.type = 'number';
      rInp.min = '0';
      rInp.value = d.rest ?? 45;
      const wrap = (l, n) => { const f = el('label', 'tideField'); f.append(el('span', '', l), n); return f; };
      box.append(wrap('建议组数（须 >= 1 整数）', sInp), wrap('建议组间休息 (秒 >= 0)', rInp));
      const saveBtn = button('保存修改后的建议', 'tideMiniBtn solid', () => {
        const nextSets = Number(sInp.value);
        const nextRest = Number(rInp.value);
        if (sInp.value === '' || !Number.isInteger(nextSets) || nextSets < 1) {
          notify('组数无效：必须为大于等于 1 的整数');
          return;
        }
        if (rInp.value === '' || !Number.isFinite(nextRest) || nextRest < 0) {
          notify('组间休息时间不能为负数');
          return;
        }
        const candidate = { ...d, sets: nextSets, rest: nextRest };
        const evalRes = S.doseContract?.evaluateDose?.(candidate, 'normal');
        if (!evalRes?.complete) {
          notify(`参数仍不完整（缺：${(evalRes?.missingFields || []).join('、')}）`);
          return;
        }
        chg.patchDose = candidate;
        chg.afterText = `${chg.patchDose.sets} 组 × ${chg.patchDose.reps ?? '—'} 次（组休 ${chg.patchDose.rest}s）`;
        chg.reviewStatus = 'accepted';
        this.saveState();
        sheet.dismiss('已更新并接受该调整建议');
        this.render();
      });
      saveBtn.id = 'psSaveChgEditBtn';
      box.append(saveBtn);
      sheet.present(`编辑建议：${chg.actionName}`, box);
    },

    recheckExpiredChange(changeId) {
      const chg = (this.state.changes || []).find((c) => c.id === changeId);
      if (!chg) return;
      chg.basePlanVersion = this.state.plan.version;
      chg.profileRevisionId = this.state.loadedProfileRevisionId;
      chg.rxVersion = E.getAuthoritativeRx(this.state.profileSnapshot)?.version || 'R8';
      chg.reviewStatus = 'pending';
      chg.expiredReason = '';
      this.saveState();
      this.render();
      notify('已按最新版本重新核对，请重新确认接受');
    },

    batchAcceptLowRisk() {
      let count = 0;
      (this.state.changes || []).forEach((c) => {
        if (E.isEligibleForLowRiskBatch(c, this.state)) {
          c.reviewStatus = 'accepted';
          count += 1;
        }
      });
      this.saveState();
      this.render();
      notify(`已批量接受 ${count} 项低风险建议（受处方/锁定/拦截项已跳过，尚未写入计划）`);
    },

    applyAcceptedBatch() {
      const res = E.applyAcceptedChanges(this.state);
      if (!res.applied) {
        this.saveState();
        this.render();
        const box = el('div', 'tideForm');
        box.append(sheet.note('应用校验未通过：未产生任何部分应用，原计划与版本号保持不变。'));
        (res.conflicts || []).forEach((cf) => {
          const item = el('div', 'psCard danger');
          item.append(el('strong', '', cf.actionName || '存在冲突'), el('small', 'secondary', cf.reason));
          box.append(item);
        });
        box.append(button('关闭并重新核对建议', 'tideMiniBtn solid', () => sheet.dismiss()));
        sheet.present('无法应用：请先处理以下冲突', box);
        return;
      }
      this.saveState();
      this.render();
      this.showUndoBar(res.batch);
      notify(`已确认应用 ${res.batch.diffs.length} 项调整（计划更新至 v${res.batch.nextVersion}）`);
    },

    undoBatch(batchId) {
      const res = E.undoAppliedBatch(batchId, this.state, { allowPartialSafeUndo: true });
      if (res.rejected && res.code === 'plan_mismatch') {
        const box = el('div', 'tideForm');
        box.id = 'psCrossPlanUndoRejectSheet';
        box.append(sheet.note('跨计划撤销已拒绝：您当前查看的是另一份计划，原计划中的该条调整记录及撤销资格完整保留。'));
        (res.conflicts || []).forEach((cf) => {
          const c = el('div', 'psCard danger');
          c.append(el('strong', '', cf.actionName || '跨计划冲突'), el('small', 'secondary', cf.reason));
          box.append(c);
        });
        box.append(button('关闭', 'tideMiniBtn solid', () => sheet.dismiss()));
        sheet.present('无法跨计划撤销（原撤销资格保留）', box);
        return;
      }
      this.saveState();
      this.render();
      if (res.conflicts?.length) {
        const box = el('div', 'tideForm');
        box.append(sheet.note(`已完成安全撤销（回滚 ${res.undoneCount} 项无冲突字段改动），以下后续变动或受保护状态已完整保留：`));
        res.conflicts.forEach((cf) => {
          const c = el('div', 'psCard warn');
          c.append(el('strong', '', cf.actionName || '保护保留'), el('small', 'secondary', cf.reason));
          box.append(c);
        });
        box.append(button('我已知晓', 'tideMiniBtn solid', () => sheet.dismiss()));
        sheet.present('撤销完成（已保留后续改动）', box);
      } else {
        notify(`已撤销该批调整（恢复 ${res.undoneCount} 项改动）`);
      }
    },

    showUndoBar(batch) {
      const bar = document.getElementById('psUndoBar');
      if (!bar || !batch) return;
      clearTimeout(this.undoTimer);
      bar.replaceChildren(
        el('span', '', `已应用 ${batch.diffs.length} 项调整`),
        button('安全撤销', 'tideMiniBtn warn', () => {
          clearTimeout(this.undoTimer);
          bar.hidden = true;
          this.undoBatch(batch.batchId);
        }),
      );
      bar.hidden = false;
      this.undoTimer = setTimeout(() => { bar.hidden = true; }, 6000);
    },

    /* ---------- 顶部栏、侧边栏与全局横幅 ---------- */
    renderBanners() {
      const staleEl = document.getElementById('psStaleBanner');
      const fresh = S.planStudioHandoff?.checkFreshness?.(this.state.loadedProfileRevisionId);
      if (staleEl) {
        if (fresh && fresh.status === 'stale') {
          this.markStaleChanges(fresh.latestRevisionId);
          const strip = el('div', 'tideStrip warn');
          strip.id = 'psProfileStaleStrip';
          const b = el('div', 'tideStripBody');
          b.append(
            el('strong', '', '「我的」健康档案或康复处方已更新'),
            el('small', '', `当前工作台载入版本为 ${this.state.loadedProfileRevisionId}，最新配置为 ${fresh.latestRevisionId}。旧版本建议已标记过期，请先重新同步。`),
          );
          const acts = el('div', 'tideStripActions');
          const syncBtn = button('重新同步最新配置', 'tideMiniBtn solid', () => this.resyncFromProfile());
          syncBtn.id = 'psSyncProfileSnapshotBtn';
          acts.append(syncBtn);
          strip.append(icon('alert'), b, acts);
          staleEl.replaceChildren(strip);
          staleEl.hidden = false;
        } else {
          staleEl.replaceChildren();
          staleEl.hidden = true;
        }
      }

      const conflictEl = document.getElementById('psConflictBanner');
      if (conflictEl) {
        const goals = this.getEffectiveGoals();
        const avail = this.getEffectiveAvailability();
        const period = this.getPeriod();
        const wAcc = E.computeScheduleAccounting(this.state.plan, goals, period.weeks[0]?.days.map((d) => d.date) || []);
        const cf = E.evaluateBudgetConflict(goals, avail, wAcc);
        if (cf.hasConflict && this.state.activeView !== 'goals') {
          const strip = el('div', 'tideStrip warn psCompactConflict');
          strip.id = 'psBudgetConflictStrip';
          const b = el('div', 'tideStripBody');
          b.append(
            el('strong', '', `周预算冲突 · 尚缺 ${cf.deficitNetMin} 分钟（未削减目标）`),
            el('small', '', `周净需求 ${cf.netRequiredMin} 分钟 / 可用 ${cf.weeklyAvailableMin} 分钟`),
          );
          const acts = el('div', 'tideStripActions');
          acts.append(button('查看差额', 'tideMiniBtn accent', () => this.switchView('goals')));
          strip.append(icon('clock'), b, acts);
          conflictEl.replaceChildren(strip);
          conflictEl.hidden = false;
        } else {
          conflictEl.replaceChildren();
          conflictEl.hidden = true;
        }
      }
    },

    renderSideRail() {
      const body = document.getElementById('psSideRailBody');
      if (!body) return;
      body.replaceChildren();

      const snap = this.state.profileSnapshot || {};
      const goals = this.getEffectiveGoals();
      const period = this.getPeriod();
      const wDates = period.weeks[this.state.selectedWeekIdx]?.days.map((d) => d.date) || [];
      const acc = E.computeScheduleAccounting(this.state.plan, goals, wDates);
      const pendingCount = (this.state.changes || []).filter((c) => c.reviewStatus === 'pending' || c.reviewStatus === 'accepted').length;
      const activeRules = E.getActiveRules(snap, this.state.studioRules);

      const b1 = el('div', 'psRailBlock');
      b1.append(
        el('strong', '', `本周去重实算：${acc.actualDisplay}`),
        el('p', '', `已完成 ${acc.completedDisplay} · 剩余 ${acc.remainingDisplay} · 各目标累计贡献 ${acc.totalContributionDisplay}（共享省时 ${acc.sharedSavedDisplay}）。`),
      );

      const b2 = el('div', 'psRailBlock');
      const rx = snap.activePrescription;
      b2.append(
        el('strong', '', rx ? `处方权威：${rx.version}` : '暂无处方'),
        el('p', '', rx ? `有效处方优先于 AI 推断；${rx.actions.filter((a) => a.hardStopped).length} 项停做、${rx.actions.filter((a) => a.doseMissing).length} 项缺参、${rx.actions.filter((a) => a.watchNonBlocking).length} 项观察中。` : '请前往「我的」录入康复处方。'),
      );

      const b3 = el('div', 'psRailBlock');
      b3.append(
        el('strong', '', `待审阅调整：${pendingCount} 项`),
        el('p', '', `已生效规则 ${activeRules.length} 条 · 当前计划版本 v${this.state.plan.version}`),
        button('前往调整与审阅 →', 'tideMiniBtn accent', () => this.switchView('review')),
      );

      body.append(b1, b2, b3);
    },

    render() {
      if (this._rendering) {
        this._renderPending = true;
        return;
      }
      this._rendering = true;
      try {
        const view = this.state.activeView || 'week';
        const meta = VIEW_META[view] || VIEW_META.week;
        document.getElementById('psPageTitle').textContent = meta.title;
        document.getElementById('psPageSub').textContent = meta.sub;
        document.getElementById('psPlanBadge').textContent = `v${this.state.plan.version} · ${this.state.profileSnapshot?.activePrescription?.version || 'R8'}`;

        document.querySelectorAll('#psSubNav button[data-view]').forEach((btn) => {
          btn.setAttribute('aria-selected', String(btn.dataset.view === view));
        });

        this.renderBanners();
        const host = document.getElementById('psContent');
        if (host && document.activeElement && host.contains(document.activeElement)) {
          try { document.activeElement.blur(); } catch {}
        }
        let node = null;
        if (view === 'week') node = V.renderWeekView(this);
        else if (view === 'day') node = V.renderDayView(this);
        else if (view === 'brief') node = V.renderBriefView(this);
        else if (view === 'goals') node = V.renderGoalsView(this);
        else if (view === 'review') node = V.renderReviewView(this);
        host.replaceChildren(node || el('p', 'note', '加载中…'));
        this.renderSideRail();
      } finally {
        this._rendering = false;
        if (this._renderPending) {
          this._renderPending = false;
          this.render();
        }
      }
    },

    syncSessionBar() {
      const demo = S.workoutDemoSession?.get?.();
      if (demo?.running) {
        S.sessionBar.show({
          title: demo.title || '进行中的训练',
          sub: demo.sub || '活动训练保活中',
          pct: demo.pct || '50%',
          paused: Boolean(demo.paused),
          onTogglePause: () => {
            S.workoutDemoSession.set({ ...demo, paused: !demo.paused, running: true });
            this.syncSessionBar();
          },
          onOpen: () => { location.href = 'workout.html'; },
          onStop: () => {
            S.workoutDemoSession.set(null);
            this.syncSessionBar();
          },
        });
        document.documentElement.style.setProperty('--ps-bottom-pad', 'calc(168px + env(safe-area-inset-bottom))');
      } else {
        S.sessionBar.hide();
        document.documentElement.style.setProperty('--ps-bottom-pad', 'calc(116px + env(safe-area-inset-bottom))');
      }
    },

    bindShellEvents() {
      document.querySelectorAll('#psSubNav button[data-view]').forEach((btn) => {
        btn.addEventListener('click', () => this.switchView(btn.dataset.view));
      });
      document.getElementById('psReturnBtn')?.addEventListener('click', () => {
        const backInfo = FROM_MAP[this.launch.from] || FROM_MAP.today;
        location.href = backInfo.url;
      });
      document.getElementById('psBriefBtn')?.addEventListener('click', () => this.switchView('brief'));
      document.getElementById('psAiQuickBtn')?.addEventListener('click', () => this.switchView('review'));
      document.getElementById('psToggleRailBtn')?.addEventListener('click', (e) => {
        this.railCollapsed = !this.railCollapsed;
        document.getElementById('psShell')?.classList.toggle('is-rail-collapsed', this.railCollapsed);
        e.currentTarget.setAttribute('aria-pressed', String(!this.railCollapsed));
      });
      document.getElementById('psDemoResetBtn')?.addEventListener('click', () => {
        const box = el('div', 'tideForm');
        box.append(sheet.note('重新从当前「我的」配置快照重建演示计划，或同步最新配置更新。'));
        box.append(
          button('重新同步 Profile 最新配置', 'tideMiniBtn accent', () => { sheet.dismiss(); this.resyncFromProfile(); }),
          button('模拟切换「正在训练」浮条', 'tideMiniBtn', () => {
            const cur = S.workoutDemoSession?.get?.();
            if (cur?.running) S.workoutDemoSession.set(null);
            else S.workoutDemoSession.set({ title: '膝关节稳定训练 · 进行中', sub: '第 2/3 组', pct: '58%', paused: false, running: true });
            this.syncSessionBar();
            sheet.dismiss('已切换活动训练浮条');
          }),
          button('重置 Plan Studio 演示日程', 'tideMiniBtn danger', () => { sheet.dismiss(); this.resetDemo(); }),
        );
        sheet.present('工作台演示与同步', box);
      });
      window.addEventListener('focus', () => this.renderBanners());
    },
  };

  window.PlanStudioApp = app;
  document.addEventListener('DOMContentLoaded', () => app.init());
})();
