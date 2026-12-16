/* Rehab Tide Phase 04 — Profile 主控制器、导航栈、设置搜索、未保存守卫与 Plan Studio 移交接口 */
(() => {
  'use strict';

  const S = window.TideShell;
  const F = window.ProfileFixtures;
  const { el, button, icon, notify, sheet } = S;

  const DEEP_CLONE = F.DEEP_CLONE;
  const DEFAULT_ROUTE = { section: 'home', sub: '', detailId: '' };

  function parseInitialRoute() {
    try {
      const q = new URLSearchParams(location.search);
      const sec = q.get('section') || 'home';
      const exists = F.SECTIONS.some((s) => s.id === sec);
      return {
        section: exists ? sec : 'home',
        sub: q.get('sub') || '',
        detailId: q.get('detail') || '',
      };
    } catch {
      return { ...DEFAULT_ROUTE };
    }
  }

  function parseHandoff() {
    const q = new URLSearchParams(location.search);
    const from = q.get('from');
    const peek = S.coachHandoff?.peek?.();
    if (from) {
      const map = {
        'ai-coach': { label: '返回 AI 教练', url: 'coach.html', title: '来自 AI 教练' },
        records: { label: '返回记录', url: 'records.html', title: '来自记录' },
        workout: { label: '返回训练', url: 'workout.html', title: '来自训练' },
        today: { label: '返回今日', url: 'index.html', title: '来自今日' },
      };
      return { ...(map[from] || { label: '返回来源', url: peek?.returnUrl || 'index.html', title: '跨模块跳转' }), topic: peek?.topic || '' };
    }
    const srcMap = { 'ai-coach': 'AI 教练', records: '记录', workout: '训练', today: '今日' };
    if (peek?.returnUrl) {
      return { label: peek.returnLabel || '返回来源', url: peek.returnUrl, title: `来自 ${srcMap[peek.source] || peek.source || '其他模块'}`, topic: peek.topic || '' };
    }
    return null;
  }

  function formatDoseSummary(dose) {
    if (!dose || typeof dose !== 'object') return '剂量待确认';
    const mode = dose.mode || 'reps';
    const sets = dose.sets;
    const reps = dose.reps;
    const work = dose.work;
    if (sets === 0 && reps === 0 && work === 0) return '0 组（已停做）';
    if (sets == null && reps == null && work == null) return '缺失剂量 · 待确认';
    const sTxt = sets == null ? '组数待定' : `${sets} 组`;
    let vTxt = '';
    if (mode === 'hold' || mode === 'alt-hold') {
      vTxt = work == null ? '时长待定' : `${work} 秒`;
    } else {
      vTxt = reps == null ? '次数待定' : `${reps} 次`;
    }
    const sideTxt = mode.startsWith('alt') ? '（单侧交替）' : '';
    const loadTxt = dose.loadKg != null && dose.loadKg > 0 ? ` · ${dose.loadKg} kg` : '';
    return `${sTxt} × ${vTxt}${sideTxt}${loadTxt}`;
  }

  function maskSecret(str) {
    const val = String(str || '').trim();
    if (!val) return '';
    if (val.length <= 6) return '••••••';
    return `${val.slice(0, 4)}••••••${val.slice(-4)}`;
  }

  function computeSnapshotDigest(payload) {
    const str = JSON.stringify(payload);
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function formatSize(kb) {
    return kb >= 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${kb} KB`;
  }

  function makeTag(text, tone = '') {
    const span = el('span', `pfTagBadge${tone ? ` ${tone}` : ''}`, text);
    return span;
  }

  function makeSwitch(checked, label, onToggle) {
    const btn = button('', 'pfSwitch', () => onToggle(!checked));
    btn.setAttribute('role', 'switch');
    btn.setAttribute('aria-checked', String(Boolean(checked)));
    btn.setAttribute('aria-label', label);
    btn.append(el('i'));
    return btn;
  }

  function makeRow(opts = {}) {
    const isBtn = typeof opts.onClick === 'function';
    const tag = isBtn ? 'button' : 'div';
    const hasIcon = Boolean(opts.icon);
    const row = el(tag, `pfListRow${hasIcon ? '' : ' noIcon'}`);
    if (isBtn) {
      row.type = 'button';
      row.onclick = (e) => {
        if (opts.id) app.lastTriggerId = opts.id;
        opts.onClick(e);
      };
    }
    if (opts.id) row.id = opts.id;
    if (opts.dataset) Object.entries(opts.dataset).forEach(([k, v]) => { row.dataset[k] = String(v); });
    if (hasIcon) {
      const box = el('span', `pfRowIcon${opts.tone ? ` ${opts.tone}` : ''}`);
      box.append(icon(opts.icon));
      row.append(box);
    }
    const body = el('div', 'pfRowBody');
    const titleLine = el('div', 'pfRowTitleLine');
    titleLine.append(el('strong', '', opts.title || ''));
    if (opts.badge) titleLine.append(makeTag(opts.badge, opts.badgeTone || ''));
    if (opts.extraBadges) opts.extraBadges.forEach(([t, tone]) => titleLine.append(makeTag(t, tone)));
    body.append(titleLine);
    if (opts.sub) body.append(el('small', '', opts.sub));
    row.append(body);

    const end = el('div', 'pfRowEnd');
    if (opts.status) end.append(el('span', 'pfStatusText', opts.status));
    if (opts.trailingEl) end.append(opts.trailingEl);
    if (isBtn && opts.chevron !== false) end.append(icon('right'));
    row.append(end);
    return row;
  }

  function makeFold(summaryText, nodes, defaultOpen = false) {
    const d = el('details', 'pfFold');
    if (defaultOpen) d.open = true;
    const s = el('summary');
    s.append(el('span', '', summaryText), icon('down'));
    const body = el('div', 'pfFoldBody');
    nodes.forEach((n) => n && body.append(n));
    d.append(s, body);
    return d;
  }

  function makeCard(title, subtitle, bodyNodes = [], opts = {}) {
    const card = el('section', `pfCard${opts.tone ? ` ${opts.tone}` : ''}`);
    if (title || subtitle || opts.headAction) {
      const head = el('div', 'pfCardHead');
      const t = el('div', 'pfCardTitle');
      if (title) {
        const line = el('div', 'pfRowTitleLine');
        line.append(el('strong', '', title));
        if (opts.badge) line.append(makeTag(opts.badge, opts.badgeTone || ''));
        t.append(line);
      }
      if (subtitle) t.append(el('small', '', subtitle));
      head.append(t);
      if (opts.headAction) head.append(opts.headAction);
      card.append(head);
    }
    bodyNodes.forEach((n) => n && card.append(n));
    return card;
  }

  const app = {
    el, button, icon, notify, sheet,
    F,
    state: F.createInitialState('standard'),
    route: parseInitialRoute(),
    handoff: parseHandoff(),
    searchQuery: '',
    uiMemory: {
      scrollBySection: {},
      actionSearch: '',
      actionKind: 'all',
      actionBodyPart: 'all',
      actionPageSize: 30,
      modelSearch: '',
      modelProviderFilter: 'all',
      modelCapFilter: 'all',
      modelShowCount: 24,
      taskGroupFilter: 'all',
      selectedProviderId: 'prof-claude',
      selectedTaskId: 'advice.chat',
      selectedRxVersion: 'R8',
      rightCollapsed: false,
      activeWorkoutSim: false,
    },
    dirty: null,
    undoTimer: null,
    lastTriggerId: '',
    _popHandling: false,
    _rendering: false,
    _renderPending: false,
    _revSeq: 0,
    _lastDigest: '',
    _currentRevisionId: '',

    _hydrated: false,

    hydrateFromStore() {
      const saved = S.demoConfigStore?.loadConfirmed?.();
      if (saved && typeof saved === 'object') {
        const base = F.createInitialState(saved.scenario || 'standard');
        if (saved.health) {
          if (saved.health.profile) base.health.profile = DEEP_CLONE(saved.health.profile);
          if (Array.isArray(saved.health.weights)) base.health.weights = DEEP_CLONE(saved.health.weights);
          if (saved.health.bodyGoal) base.health.bodyGoal = { ...base.health.bodyGoal, ...DEEP_CLONE(saved.health.bodyGoal), previewPlan: null };
          if (Array.isArray(saved.health.trainingGoals)) base.health.trainingGoals = DEEP_CLONE(saved.health.trainingGoals);
          if (saved.health.weeklyAvailableMinutes !== undefined) base.health.weeklyAvailableMinutes = saved.health.weeklyAvailableMinutes;
          if (saved.health.availability) base.health.availability = { ...base.health.availability, ...DEEP_CLONE(saved.health.availability) };
          if (saved.health.weeklyActualStats) base.health.weeklyActualStats = { ...base.health.weeklyActualStats, ...DEEP_CLONE(saved.health.weeklyActualStats) };
        }
        if (saved.prescriptions) {
          base.prescriptions.currentVersion = saved.prescriptions.currentVersion || base.prescriptions.currentVersion;
          if (Array.isArray(saved.prescriptions.weeks)) base.prescriptions.weeks = DEEP_CLONE(saved.prescriptions.weeks);
          if (Array.isArray(saved.prescriptions.historyFacts)) base.prescriptions.historyFacts = DEEP_CLONE(saved.prescriptions.historyFacts);
          if (saved.prescriptions.sessionAdjustments) base.prescriptions.sessionAdjustments = DEEP_CLONE(saved.prescriptions.sessionAdjustments);
          if (Array.isArray(saved.prescriptions.auditLog)) base.prescriptions.auditLog = DEEP_CLONE(saved.prescriptions.auditLog);
          if (Array.isArray(saved.prescriptions.retroactiveCandidates)) base.prescriptions.retroactiveCandidates = DEEP_CLONE(saved.prescriptions.retroactiveCandidates);
        }
        if (saved.library) {
          if (Array.isArray(saved.library.coreActions) && saved.library.coreActions.length) {
            const coreById = new Map(saved.library.coreActions.map((a) => [a.actionId, a]));
            base.library.actions = base.library.actions.map((a) => (coreById.has(a.actionId) ? DEEP_CLONE(coreById.get(a.actionId)) : a));
            saved.library.coreActions.forEach((a) => {
              if (!base.library.actions.some((x) => x.actionId === a.actionId)) base.library.actions.unshift(DEEP_CLONE(a));
            });
          }
          if (Array.isArray(saved.library.routines)) base.library.routines = DEEP_CLONE(saved.library.routines);
          if (Array.isArray(saved.library.customEquipment)) base.library.customEquipment = DEEP_CLONE(saved.library.customEquipment);
          if (saved.library.planPrefs) base.library.planPrefs = { ...base.library.planPrefs, ...DEEP_CLONE(saved.library.planPrefs) };
        }
        if (saved.ai) {
          if (saved.ai.globalDefault) base.ai.globalDefault = DEEP_CLONE(saved.ai.globalDefault);
          if (saved.ai.taskRoutes) base.ai.taskRoutes = DEEP_CLONE(saved.ai.taskRoutes);
          if (saved.ai.promptPrefs) base.ai.promptPrefs = DEEP_CLONE(saved.ai.promptPrefs);
          if (Array.isArray(saved.ai.longTermRules)) base.ai.longTermRules = DEEP_CLONE(saved.ai.longTermRules);
          if (saved.ai.requestConfig) base.ai.requestConfig = { ...base.ai.requestConfig, ...DEEP_CLONE(saved.ai.requestConfig) };
        }
        this.state = base;
        this._revSeq = Number(saved.revSeq || 0);
        this._lastDigest = String(saved.lastDigest || '');
        this._currentRevisionId = String(saved.currentRevisionId || '');
      } else {
        this.state = F.createInitialState('standard');
        const env = S.planStudioHandoff?.readEnvelope?.();
        const m = String(env?.revisionId || '').match(/^pf-rev-(\d+)-/);
        if (m) this._revSeq = Math.max(this._revSeq, Number(m[1]));
      }
      this._hydrated = true;
    },

    persistConfirmedState() {
      if (!this._hydrated) return;
      const snap = this.publishPlanStudioSnapshot();
      S.demoConfigStore?.saveConfirmed?.(this.state, {
        revSeq: this._revSeq,
        lastDigest: this._lastDigest,
        currentRevisionId: snap?.revisionId || this._currentRevisionId,
      });
    },

    getLatestWeight() {
      const ws = this.state?.health?.weights;
      if (!Array.isArray(ws) || !ws.length) return null;
      return ws.slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))[ws.length - 1];
    },

    makeTag,
    makeSwitch,
    makeRow,
    makeFold,
    makeCard,
    formatDoseSummary,
    maskSecret,
    formatSize,

    /* ---------- 未保存变更守卫（A09 / J16 / P0-4） ---------- */
    markDirty(key, summary, onSave, onDiscard, opts = {}) {
      this.dirty = { key, summary, onSave, onDiscard, silentBar: Boolean(opts.silentBar) };
      this.syncDirtyBar();
    },
    clearDirty() {
      this.dirty = null;
      this.syncDirtyBar();
    },
    updateBottomPadding() {
      const dirtyH = this.dirty && !this.dirty.silentBar ? 112 : 0;
      const sessionH = this.isSessionActive() ? 76 : 0;
      const total = 128 + dirtyH + sessionH;
      document.documentElement.style.setProperty('--pf-bottom-pad', `calc(${total}px + env(safe-area-inset-bottom))`);
    },
    syncDirtyBar() {
      const bar = document.getElementById('pfDirtyBar');
      if (!bar) return;
      if (!this.dirty || this.dirty.silentBar) {
        bar.hidden = true;
        this.updateBottomPadding();
        return;
      }
      document.getElementById('pfDirtyTitle').textContent = '当前表单有未保存更改';
      document.getElementById('pfDirtySummary').textContent = this.dirty.summary || '离开前请确认保存或放弃修改';
      bar.hidden = false;
      this.updateBottomPadding();
    },
    guardLeave(proceed) {
      if (!this.dirty) {
        proceed();
        return;
      }
      const box = el('div', 'tideForm');
      box.append(
        sheet.note(`检测到尚未保存的修改：${this.dirty.summary || '当前设置已修改但未写入'}。请选择处理方式：`),
      );
      const btns = el('div', 'tideActions');
      btns.append(
        button('继续留在此页编辑', 'tideMiniBtn', () => sheet.dismiss()),
        button('放弃修改并离开', 'tideMiniBtn danger', () => {
          const discard = this.dirty?.onDiscard;
          this.clearDirty();
          sheet.dismiss('已放弃未保存修改');
          discard?.();
          proceed();
        }),
        button('保存更改并继续', 'tideMiniBtn solid', () => {
          const save = this.dirty?.onSave;
          const ok = save ? save() : true;
          if (ok !== false) {
            this.clearDirty();
            sheet.dismiss('已保存更改');
            proceed();
          }
        }),
      );
      box.append(btns);
      sheet.present('有未保存的编辑内容', box);
    },

    showUndo(message, onUndo) {
      const bar = document.getElementById('pfUndoBar');
      if (!bar) return;
      clearTimeout(this.undoTimer);
      bar.replaceChildren(
        el('span', '', message),
        button('撤销', 'tideMiniBtn accent', () => {
          clearTimeout(this.undoTimer);
          bar.hidden = true;
          onUndo?.();
        }),
      );
      bar.hidden = false;
      this.undoTimer = setTimeout(() => { bar.hidden = true; }, 5000);
    },

    /* ---------- 导航栈与位置/焦点/筛选恢复 ---------- */
    navigate(next, opts = {}) {
      const target = typeof next === 'string'
        ? { section: next, sub: opts.sub || '', detailId: opts.detailId || '' }
        : { section: next.section || 'home', sub: next.sub || '', detailId: next.detailId || '' };

      if (target.section === this.route.section && target.sub === this.route.sub && target.detailId === this.route.detailId) {
        return;
      }

      const execute = () => {
        this.uiMemory.scrollBySection[this.route.section] = window.scrollY;
        const prevSection = this.route.section;
        this.route = target;
        if (!this._popHandling && opts.push !== false) {
          const url = new URL(location.href);
          if (target.section === 'home') url.searchParams.delete('section');
          else url.searchParams.set('section', target.section);
          if (target.sub) url.searchParams.set('sub', target.sub);
          else url.searchParams.delete('sub');
          history.pushState({ pfRoute: target, prevSection }, '', url);
        }
        this.render();
        const restoreScroll = opts.restoreScroll ? (this.uiMemory.scrollBySection[target.section] || 0) : 0;
        window.scrollTo({ top: restoreScroll, behavior: 'instant' });
        if (opts.restoreFocus && this.lastTriggerId) {
          document.getElementById(this.lastTriggerId)?.focus?.({ preventScroll: true });
        }
      };

      if (opts.bypassGuard) execute();
      else this.guardLeave(execute);
    },

    goBack() {
      if (this.route.section === 'home') return;
      this.guardLeave(() => {
        if (history.state?.pfRoute && history.length > 1) {
          history.back();
        } else {
          this.navigate('home', { restoreScroll: true, restoreFocus: true, bypassGuard: true });
        }
      });
    },

    /* ---------- 演示情景与活动训练浮条协同 ---------- */
    syncSessionBar() {
      const demo = S.workoutDemoSession?.get?.();
      const active = this.uiMemory.activeWorkoutSim || Boolean(demo?.running);
      if (active) {
        const title = demo?.title || '膝关节稳定训练 · 坐姿末端伸膝';
        const sub = demo?.sub || '活动训练进行中 · 第 2/3 组（保护锁生效）';
        S.sessionBar.show({
          title,
          sub,
          pct: demo?.pct || '58%',
          paused: Boolean(demo?.paused),
          onTogglePause: () => {
            const nextPaused = !demo?.paused;
            S.workoutDemoSession?.set?.({ title, sub, pct: demo?.pct || '58%', paused: nextPaused, running: true });
            this.syncSessionBar();
            notify(nextPaused ? '演示训练已暂停' : '演示训练已继续');
          },
          onOpen: () => { location.href = 'workout.html'; },
          onStop: () => {
            this.uiMemory.activeWorkoutSim = false;
            S.workoutDemoSession?.set?.(null);
            this.syncSessionBar();
            this.render();
            notify('已结束模拟活动训练');
          },
        });
        this.updateBottomPadding();
      } else {
        S.sessionBar.hide();
        this.updateBottomPadding();
      }
    },

    isSessionActive() {
      return this.uiMemory.activeWorkoutSim || Boolean(S.workoutDemoSession?.get?.()?.running);
    },

    openDemoModal() {
      const box = el('div', 'tideForm');
      box.append(sheet.note('仅用于原型验证不同档案完整度与活动训练期间保护机制，不读写生产 IndexedDB。'));

      const scenLabel = el('strong', '', '1. 切换演示健康档案');
      const scenBtns = el('div', 'tideActions');
      [
        ['standard', '林夏 · 完整档案（R8 + 多目标）'],
        ['incomplete', '空缺档案（无身高/体重 · 验证不编造）'],
      ].forEach(([key, label]) => {
        const b = button(label, `tideMiniBtn${this.state.scenario === key ? ' accent' : ''}`, () => {
          this.clearDirty();
          this.state = F.createInitialState(key);
          this._hydrated = true;
          this.persistConfirmedState();
          this.render();
          sheet.dismiss(`已切换至：${label}`);
        });
        scenBtns.append(b);
      });

      const activeRow = makeRow({
        icon: 'wave',
        title: '模拟「正在进行训练」保护态',
        sub: '用于测试方案加载拦截、数据恢复保护、语音修改不重启计时与更新延迟机制',
        trailingEl: makeSwitch(this.isSessionActive(), '模拟活动训练', (next) => {
          this.uiMemory.activeWorkoutSim = next;
          if (next) {
            S.workoutDemoSession?.set?.({ title: '膝关节稳定训练 · 进行中', sub: '第 2/3 组 · 保护锁已开启', pct: '58%', paused: false, running: true });
          } else {
            S.workoutDemoSession?.set?.(null);
          }
          this.syncSessionBar();
          this.render();
          sheet.dismiss(next ? '已开启活动训练模拟条' : '已关闭活动训练模拟');
        }),
      });

      const resetBtn = button('重置全部 Profile 演示状态', 'tideMiniBtn danger', () => {
        this.clearDirty();
        S.demoConfigStore?.reset?.();
        this.state = F.createInitialState('standard');
        this._hydrated = true;
        this.uiMemory.activeWorkoutSim = false;
        S.workoutDemoSession?.set?.(null);
        this.syncSessionBar();
        this.persistConfirmedState();
        this.render();
        sheet.dismiss('已还原初始演示数据');
      });

      box.append(scenLabel, scenBtns, activeRow, resetBtn);
      sheet.present('演示情景与保护测试', box);
    },

    /* ---------- Profile 首页（信息架构 A–F 摘要 + 状态同源） ---------- */
    renderHome() {
      const host = el('div', 'pfSectionGroup');
      const h = this.state.health;
      const p = h.profile;
      const latestW = this.getLatestWeight();
      const activeGoals = h.trainingGoals.filter((g) => g.enabled && !g.paused);
      const currentRx = this.state.prescriptions.weeks.find((w) => w.isCurrent);
      const enabledProviders = this.state.ai.providers.filter((pr) => pr.enabled && !pr.archived);
      const activeModels = this.state.ai.models.filter((m) => enabledProviders.some((pr) => pr.id === m.profileId));
      const overrideCount = Object.keys(this.state.ai.taskRoutes).length;
      const themeState = window.TideStyle?.getState?.() || { cfg: { name: '鼠尾草绿' }, mode: 'auto' };
      const modeName = { auto: '跟随系统', light: '浅色', dark: '深色' }[themeState.mode] || '跟随系统';
      const syncMeta = this.state.dataSync;
      const syncLabel = syncMeta.offlineSimulated
        ? '离线（本地已保存）'
        : syncMeta.mode === 'none'
          ? '仅本地保存'
          : syncMeta.healthState === 'error'
            ? `同步失败 · 待处理 ${syncMeta.pendingQueue.length}`
            : `云端已同步 · ${syncMeta.lastSuccessAt}`;

      // 1. 顶部紧凑健康身份区（禁大头像宣传 Hero）
      const idCard = el('section', 'pfIdentityCard');
      idCard.id = 'pfIdentityCard';
      const idTop = el('div', 'pfIdentityTop');
      const idMain = el('div', 'pfIdentityMain');
      idMain.append(el('div', 'pfMonogram', (p.name || 'R').slice(0, 1)));
      const idMeta = el('div', 'pfIdentityMeta');
      const goalSummary = activeGoals.length
        ? activeGoals.map((g) => g.label).join(' · ')
        : h.bodyGoal.dietGoal ? '已设营养预算（训练目标待启用）' : '尚未设置健康目标';
      idMeta.append(
        el('strong', '', p.name || '未命名档案'),
        el('small', '', `${goalSummary} · 阶段：${this.stageLabel()}`),
      );
      idMain.append(idMeta);
      const editBtn = button('编辑档案', 'tideMiniBtn accent', () => this.navigate('health-profile'));
      editBtn.id = 'pfHomeEditHealthBtn';
      idTop.append(idMain, editBtn);

      const pills = el('div', 'pfIdentityPills');
      if (latestW) {
        const chip = el('span', 'pfStatChip');
        chip.append('最新体重 ', el('strong', '', `${latestW.weight.toFixed(1)} kg`), ` (${latestW.date})`);
        pills.append(chip);
      }
      if (p.heightCm) {
        const chip = el('span', 'pfStatChip');
        chip.append('身高 ', el('strong', '', `${p.heightCm} cm`));
        pills.append(chip);
      }
      if (latestW && p.heightCm) {
        const bmi = latestW.weight / ((p.heightCm / 100) ** 2);
        const chip = el('span', 'pfStatChip');
        chip.append('BMI ', el('strong', '', bmi.toFixed(1)));
        pills.append(chip);
      }
      if (!latestW && !p.heightCm) {
        const chip = el('span', 'pfStatChip');
        chip.append('身体指标：', el('strong', '', '暂无测量记录（未编造）'));
        pills.append(chip);
      }
      if (currentRx) {
        const chip = el('span', 'pfStatChip');
        chip.append('康复阶段 ', el('strong', '', `${currentRx.version} 生效中`));
        pills.append(chip);
      }
      idCard.append(idTop, pills);
      host.append(idCard);

      // A–F 分组设置列表（每组紧凑分组，显示同源状态摘要）
      const groups = [
        {
          title: 'A. 我的健康',
          hint: '档案、目标与当前康复处方',
          items: [
            {
              id: 'nav-health-profile',
              section: 'health-profile',
              icon: 'stethoscope',
              tone: 'rehab',
              title: '健康档案与身体数据',
              sub: '基础资料、医生确诊/自述区分、检查结果与过敏偏好',
              status: `${p.conditions.length} 诊断 · ${p.examResults.length} 检查`,
            },
            {
              id: 'nav-goals',
              section: 'goals',
              icon: 'scale',
              title: '健康目标与体型',
              badge: '多目标',
              badgeTone: 'newDesign',
              sub: '独立单次时长、每周频率与体型方案预览',
              status: activeGoals.length ? `${activeGoals.length} 项启用` : '未启用',
            },
            {
              id: 'nav-prescriptions',
              section: 'prescriptions',
              icon: 'shield',
              tone: 'rehab',
              title: '康复处方',
              badge: currentRx ? `${currentRx.version} 生效` : '未录入',
              badgeTone: 'rehab',
              sub: '自然语言录入、AI 差异审阅、观察与停做门禁',
              status: currentRx ? `${currentRx.actions.length} 动作` : '待录入',
            },
          ],
        },
        {
          title: 'B. 训练资源',
          hint: '与 Workout 共享同一动作与方案身份',
          items: [
            {
              id: 'nav-actions',
              section: 'actions',
              icon: 'dumbbell',
              title: '动作库与历史关联',
              sub: '普通动作、康复处方动作、DoseV2 与跨周关联',
              status: `${this.state.library.actions.filter((a) => !a.archived).length} 动作`,
            },
            {
              id: 'nav-routines',
              section: 'routines',
              icon: 'folder',
              title: '训练方案库',
              sub: '方案维护、完整 DoseV2 保存与加载草稿',
              status: `${this.state.library.routines.filter((r) => !r.archived).length} 方案`,
            },
            {
              id: 'nav-equipment',
              section: 'equipment',
              icon: 'sliders',
              title: '器材与训练偏好',
              sub: '内置/自定义器材、阶段偏好与放松模式',
              status: `${this.state.health.profile.preferences.equipment.length} 件器材`,
            },
          ],
        },
        {
          title: 'C. AI 与智能服务',
          hint: '长期供应商、15 项任务路由与安全凭据',
          items: [
            {
              id: 'nav-ai-overview',
              section: 'ai-overview',
              icon: 'spark',
              title: 'AI 设置总览',
              sub: '供应商连接、默认模型、覆盖与用量一览',
              status: `${enabledProviders.length} 启用 · ${activeModels.length} 模型`,
            },
            {
              id: 'nav-ai-providers',
              section: 'ai-providers',
              icon: 'key',
              title: '供应商与模型缓存',
              sub: 'OpenAI / Responses / Claude / Gemini / ACP（凭据遮蔽）',
              status: `${enabledProviders.length}/${this.state.ai.providers.filter((x) => !x.archived).length} 启用`,
            },
            {
              id: 'nav-ai-tasks',
              section: 'ai-tasks',
              icon: 'cpu',
              title: '功能模型与 15 项任务路由',
              sub: '全局默认、按任务覆盖、备用回退与推理深度',
              status: `覆盖 ${overrideCount}/15`,
            },
            {
              id: 'nav-ai-search',
              section: 'ai-search',
              icon: 'globe',
              title: '联网检索服务',
              sub: 'Tavily / Brave / SearXNG 等外部搜索与测试',
              status: `${this.state.ai.searchProviders.filter((s) => s.enabled).length} 项可用`,
            },
            {
              id: 'nav-ai-prompts',
              section: 'ai-prompts',
              icon: 'note',
              title: 'Prompt 模板、偏好与长期规则',
              sub: '模板导入导出、按任务偏好、规则作用域与请求设置',
              status: `${this.state.ai.templates.length} 套模板`,
            },
            {
              id: 'nav-ai-usage',
              section: 'ai-usage',
              icon: 'bars',
              title: 'AI 用量与费用',
              sub: 'Token 消耗、分模型/任务统计与未知价格标识',
              status: `${this.state.ai.usageStats.recentCalls} 次调用`,
            },
          ],
        },
        {
          title: 'D. 外观与体验',
          hint: '全局跨模块共用主题与语音体验',
          items: [
            {
              id: 'nav-appearance',
              section: 'appearance',
              icon: 'palette',
              title: '主题与外观',
              sub: '6 套主题、明暗独立 6 色源、材质滑杆与 6 模块预览',
              status: `${window.TideStyle?.getActiveThemeInfo?.()?.kind === 'custom' ? `自定义·${window.TideStyle.getActiveThemeInfo().name}` : themeState.cfg.name} · ${modeName}`,
            },
            {
              id: 'nav-voice',
              section: 'voice',
              icon: 'volume',
              title: '训练语音与偏好',
              sub: 'Web Speech / Legado 音源、优先级、语言与触觉反馈',
              status: this.state.voice.enabled ? `${this.voicePriorityLabel()} · ${this.state.voice.rate}x` : '已关闭',
            },
          ],
        },
        {
          title: 'E. 数据与同步',
          hint: 'Local-first 数据归属与可核查恢复',
          items: [
            {
              id: 'nav-sync',
              section: 'sync',
              icon: 'cloud',
              tone: syncMeta.healthState === 'error' ? 'warn' : 'ok',
              title: '云端同步与诊断',
              sub: '仅本地 / S3 / WebDAV 配置、失败队列与冲突检查',
              status: syncLabel,
            },
            {
              id: 'nav-backup',
              section: 'backup',
              icon: 'hardDrive',
              title: '备份、导入导出与加密 AI 同步',
              sub: 'JSON/GZ/CSV、分步导入校验、快照恢复与加密 AI 配置',
              status: `最近快照 ${this.state.dataSync.snapshots[0]?.date || '无'}`,
            },
          ],
        },
        {
          title: 'F. 系统',
          hint: '实验能力、版本更新与脱敏诊断',
          items: [
            {
              id: 'nav-system',
              section: 'system',
              icon: 'wrench',
              title: '实验功能、应用信息与诊断',
              sub: '小米体重秤、ACP 开关、PWA 状态与脱敏调试报告',
              status: `${this.state.appInfo.version}`,
            },
          ],
        },
      ];

      groups.forEach((grp) => {
        const sec = el('section', 'pfSectionGroup');
        const head = el('div', 'pfSectionHead');
        head.append(el('h2', '', grp.title), el('small', '', grp.hint));
        const list = el('div', 'pfList');
        grp.items.forEach((item) => {
          list.append(makeRow({
            id: item.id,
            icon: item.icon,
            tone: item.tone,
            title: item.title,
            badge: item.badge,
            badgeTone: item.badgeTone,
            sub: item.sub,
            status: item.status,
            onClick: () => this.navigate(item.section),
          }));
        });
        sec.append(head, list);
        host.append(sec);
      });

      return host;
    },

    stageLabel() {
      const map = {
        unset: '未设置',
        post_op: '术后 / 康复期',
        cutting: '减脂期',
        bulking: '增肌期',
        maintenance: '维持期',
        custom: this.state.library.planPrefs.customStageLabel || '自定义阶段',
      };
      return map[this.state.library.planPrefs.stage] || '未设置';
    },

    voicePriorityLabel() {
      const map = {
        'online-first': '在线优先',
        'local-first': '本地优先',
        'online-only': '仅在线',
        'local-only': '仅本地',
      };
      return map[this.state.voice.priority] || '在线优先';
    },

    /* ---------- 统一设置搜索（[新增设计]） ---------- */
    searchSections(q) {
      const needle = String(q || '').trim().toLowerCase();
      if (!needle) return [];
      return F.SECTIONS.filter((s) => s.id !== 'home').filter((s) =>
        `${s.label} ${s.sub} ${s.group} ${s.keywords}`.toLowerCase().includes(needle),
      );
    },

    renderSearchHits(container, q) {
      if (!container) return;
      const hits = this.searchSections(q);
      if (!q.trim()) {
        container.replaceChildren();
        return;
      }
      if (!hits.length) {
        container.replaceChildren(el('p', 'note', `未找到匹配「${q}」的设置项`));
        return;
      }
      container.replaceChildren(...hits.map((s) => {
        const b = button('', 'pfSearchHit', () => {
          document.getElementById('pfMobileSearchPanel').hidden = true;
          this.navigate(s.id);
        });
        const body = el('div', 'pfSearchHitBody');
        body.append(el('strong', '', s.label), el('small', '', `${s.group} · ${s.sub}`));
        b.append(body, icon('right'));
        return b;
      }));
    },

    /* ---------- 跨模块配置移交快照（深拷贝隔离、零凭据、可识别修订版本） ---------- */
    buildPlanPayload() {
      const h = this.state.health;
      const rx = this.state.prescriptions.weeks.find((w) => w.isCurrent) || null;
      const sesAdjMap = this.state.prescriptions.sessionAdjustments || {};
      const equipIds = h.profile.preferences.equipment || [];
      const allEquip = [...this.state.library.builtinEquipment, ...this.state.library.customEquipment];

      // 仅导出 Plan Studio 所需任务模型身份与策略，绝不包含供应商 baseUrl、API Key 或凭据对象
      const aiTasks = F.TASK_DEFINITIONS.filter((t) => t.id.startsWith('plan.') || t.id === 'rehab.weekly' || t.id === 'goal.body')
        .map((t) => {
          const eff = window.ProfileAI?.resolveTaskEffective?.(this.state, t.id);
          return {
            taskId: t.id,
            label: t.label,
            isInherited: Boolean(eff?.isInherited),
            primary: eff?.primaryRef ? {
              profileId: eff.primaryRef.profileId,
              modelId: eff.primaryRef.modelId,
              displayName: eff.mod?.displayName || eff.primaryRef.modelId,
              providerName: eff.prov?.name || eff.primaryRef.profileId,
            } : null,
            fallbacks: (eff?.fallbacks || []).map((ref) => {
              const fm = (this.state.ai.models || []).find((m) => m.profileId === ref.profileId && m.modelId === ref.modelId);
              return {
                profileId: ref.profileId,
                modelId: ref.modelId,
                displayName: fm?.displayName || ref.modelId,
              };
            }),
            fallbackMode: eff?.fallbackMode || 'manual',
            reasoningDepth: eff?.reasoningDepth || t.defaultReasoningDepth || 'auto',
            networkMode: eff?.network?.mode || 'off',
            usable: Boolean(eff?.usable?.ok),
            statusReason: eff?.usable?.ok ? (eff?.cap?.note || '可用') : (eff?.usable?.reason || '模型或供应商不可用'),
          };
        });

      const hasActiveRx = Boolean(rx && rx.actions?.some((a) => a.status !== 'stopped'));
      const latestW = this.getLatestWeight();
      const bg = h.bodyGoal || {};
      const bodyEval = S.bodyGoalCalc?.evaluateBodyGoal?.({
        goalType: bg.goalType || 'loss',
        currentWeightKg: latestW ? latestW.weight : null,
        currentWeightDate: latestW ? latestW.date : '',
        targetWeightKg: bg.targetWeightKg ?? null,
        desiredDurationDays: bg.desiredDurationDays ?? null,
        desiredTargetDate: bg.desiredTargetDate || '',
        hasActiveRehabConstraint: hasActiveRx,
        maintainObserveDays: bg.maintainObserveDays ?? 28,
      }) || null;

      return {
        enabledTrainingGoals: h.trainingGoals.filter((g) => g.enabled && !g.paused).map((g) => ({
          id: g.id,
          domain: g.domain,
          label: g.label,
          sessionMinutes: g.sessionMinutes,
          weeklyFreq: g.weeklyFreq,
          priority: g.priority,
          stageTarget: g.stageTarget || null,
          constraints: g.constraints || null,
          source: g.source || 'user',
          status: 'active',
        })),
        pausedGoalsPreserved: h.trainingGoals.filter((g) => !g.enabled || g.paused).map((g) => ({
          id: g.id,
          domain: g.domain,
          label: g.label,
          sessionMinutes: g.sessionMinutes,
          weeklyFreq: g.weeklyFreq,
          priority: g.priority,
          stageTarget: g.stageTarget || null,
          constraints: g.constraints || null,
          source: g.source || 'user',
          status: g.paused ? 'paused' : 'disabled',
        })),
        weeklyAvailableMinutes: h.weeklyAvailableMinutes ?? null,
        availability: DEEP_CLONE(h.availability || {
          weeklyAvailableMinutes: h.weeklyAvailableMinutes ?? 280,
          perDayMinutes: { 1: 45, 2: 45, 3: 40, 4: 45, 5: 40, 6: 65, 0: 0 },
          restWeekdays: [0],
          tempUnavailableDates: [],
          allowMultipleSessionsPerDay: true,
        }),
        bodyGoal: {
          id: bg.id || 'body-goal-main',
          goalType: bg.goalType || 'loss',
          currentWeightKg: latestW ? latestW.weight : null,
          currentWeightDate: latestW ? latestW.date : null,
          currentWeightSource: latestW ? latestW.source : null,
          targetWeightKg: bg.targetWeightKg ?? null,
          cycleMode: bg.cycleMode || 'recommended',
          desiredDurationDays: bg.desiredDurationDays ?? null,
          desiredTargetDate: bg.desiredTargetDate || '',
          aiRecommendedDays: bodyEval?.aiRecommendedDays ?? null,
          requiredWeeklyChangeKg: bodyEval?.requiredWeeklyChangeKg ?? null,
          feasibility: bodyEval?.feasibility || 'insufficient_data',
          feasibilityLabel: bodyEval?.feasibilityLabel || '',
          confirmedPlan: bg.dietGoal ? DEEP_CLONE(bg.dietGoal) : null,
          staleNeedsReeval: Boolean(bg.staleNeedsReeval),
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
            const evalRes = S.doseContract?.evaluateDose?.(a.dose, a.status) || { complete: false, executable: false, missingFields: ['dose'], stateByField: {} };
            const missingDose = !stopped && !evalRes.complete;
            const sesAdj = sesAdjMap[a.actionId] ? DEEP_CLONE(sesAdjMap[a.actionId]) : null;
            if (sesAdj && sesAdj.rxVersionAtTime && sesAdj.rxVersionAtTime !== rx.version) {
              sesAdj.needsRecheck = true;
            }
            return {
              actionId: a.actionId,
              prescriptionActionId: a.prescriptionActionId,
              name: a.name,
              bodyPart: a.bodyPart || null,
              status: a.status,
              dose: DEEP_CLONE(a.dose),
              doseSource: a.doseSource || 'pending',
              doseMissing: missingDose,
              doseEvaluation: evalRes,
              executable: !stopped && evalRes.executable,
              inheritedFromVersion: a.inheritedFromVersion || null,
              painRule: a.painRule || null,
              watchNonBlocking: a.status === 'watch',
              hardStopped: stopped,
              sessionAdjustment: sesAdj,
            };
          }),
        } : null,
        availableEquipment: equipIds.map((id) => ({
          id,
          label: allEquip.find((e) => e.id === id)?.label || id,
          source: 'user',
        })),
        trainingStage: {
          value: this.state.library.planPrefs.stage,
          label: this.stageLabel(),
          source: this.state.library.planPrefs.stage === 'unset' ? 'unset' : 'user',
        },
        cooldownPreference: {
          mode: this.state.library.planPrefs.cooldownMode,
          showCooldownDock: this.state.library.planPrefs.showCooldownDock,
          askBeforeProgression: this.state.library.planPrefs.askBeforeProgression,
          source: 'user',
        },
        longTermRules: (this.state.ai.longTermRules || []).map((r) => ({
          id: r.id,
          scope: r.scope,
          scopeLabel: r.scopeLabel || (r.scope === 'long_term' ? '长期有效' : r.scope === 'stage' ? '当前阶段有效' : r.scope === 'session' ? '本次临时' : '已失效'),
          status: r.status || (r.scope === 'expired' ? 'expired' : 'active'),
          text: r.text,
          source: r.source || 'user',
          createdAt: r.createdAt || null,
          canOverrideContraindication: false,
        })),
        savedRoutines: this.state.library.routines.filter((r) => !r.archived).map((r) => ({
          routineId: r.id,
          id: r.id,
          name: r.name,
          source: r.source,
          sourceLabel: r.sourceLabel || r.source,
          updatedAt: r.updatedAt || null,
          itemsCount: r.items.length,
          items: DEEP_CLONE(r.items || []),
        })),
        planAiTaskConfigs: aiTasks,
      };
    },

    getPlanStudioSnapshot() {
      const payload = DEEP_CLONE(this.buildPlanPayload());
      const digest = computeSnapshotDigest(payload);
      if (digest !== this._lastDigest || !this._currentRevisionId) {
        const envMeta = S.planStudioHandoff?.readEnvelope?.();
        const envMatch = String(envMeta?.revisionId || '').match(/^pf-rev-(\d+)-/);
        const storedSeq = envMatch ? Number(envMatch[1]) : 0;
        this._revSeq = Math.max(this._revSeq, storedSeq) + 1;
        this._lastDigest = digest;
        this._currentRevisionId = `pf-rev-${this._revSeq}-${digest}`;
      }
      return DEEP_CLONE({
        snapshotVersion: 'profile-to-plan-studio-v2',
        contractVersion: 'profile-to-plan-studio-v2',
        revisionId: this._currentRevisionId,
        configDigest: digest,
        exportedAt: new Date().toISOString(),
        isPrototypeMock: true,
        ...payload,
      });
    },

    publishPlanStudioSnapshot() {
      const snap = this.getPlanStudioSnapshot();
      const existing = S.planStudioHandoff?.readEnvelope?.();
      if (!existing || existing.revisionId !== snap.revisionId || existing.configDigest !== snap.configDigest) {
        S.planStudioHandoff?.publish?.(snap);
      }
      return snap;
    },

    openStudioHandoffSheet() {
      const snap = this.publishPlanStudioSnapshot();
      const box = el('div', 'tideForm');
      box.append(
        sheet.note(`已生成只读配置快照（修订标识：${snap.revisionId}），供训练计划工作台读取，不包含任何供应商接口密钥或连接凭据。`),
      );
      const grid = el('div', 'pfKvGrid');
      [
        ['已启用训练目标', `${snap.enabledTrainingGoals.length} 项（暂停保留 ${snap.pausedGoalsPreserved.length} 项）`],
        ['当前有效处方', snap.activePrescription ? `${snap.activePrescription.version}（${snap.activePrescription.actions.length} 动作）` : '尚未录入'],
        ['可用器材 / 阶段', `${snap.availableEquipment.length} 件 · ${snap.trainingStage.label}`],
        ['规则 / 方案库', `${snap.longTermRules.filter((r) => r.status === 'active').length} 条生效 · ${snap.savedRoutines.length} 套完整方案`],
      ].forEach(([k, v]) => {
        const c = el('div', 'pfKvCell');
        c.append(el('span', '', k), el('strong', '', v));
        grid.append(c);
      });
      const pre = el('pre', 'pfMonoBox', JSON.stringify(snap, null, 2));
      box.append(grid, makeFold('查看完整配置快照 JSON（已脱敏、深拷贝隔离）', [pre], false));
      const acts = el('div', 'tideActions');
      const copyBtn = button('复制配置快照 JSON', 'tideMiniBtn', () => {
        navigator.clipboard?.writeText?.(JSON.stringify(snap, null, 2)).catch(() => {});
        notify('已复制脱敏后的配置快照');
      });
      const goBtn = button('进入 Plan Studio 工作台 →', 'tideMiniBtn solid', () => {
        sheet.dismiss();
        location.href = 'plan-studio.html?from=profile&view=brief';
      });
      acts.append(copyBtn, goBtn);
      box.append(acts);
      sheet.present('训练计划配置快照', box);
    },

    /* ---------- 渲染桌面端左右栏与主路由 ---------- */
    renderLeftRail() {
      const h = this.state.health;
      const w = this.getLatestWeight();
      const latestW = w ? `${w.weight.toFixed(1)} kg` : '未测体重';
      const currentRx = this.state.prescriptions.weeks.find((w) => w.isCurrent);
      const idBox = document.getElementById('pfLeftIdentity');
      if (idBox) {
        idBox.replaceChildren();
        const top = el('div', 'pfLeftIdentityTop');
        top.append(el('strong', '', h.profile.name || '未命名'), makeTag(currentRx ? currentRx.version : '无处方', 'rehab'));
        idBox.append(top, el('small', '', `${latestW} · 目标 ${h.trainingGoals.filter((g) => g.enabled && !g.paused).length} 项`));
      }

      const nav = document.getElementById('pfLeftNav');
      if (!nav) return;
      nav.replaceChildren();
      let lastGroup = '';
      const q = this.searchQuery.trim().toLowerCase();
      F.SECTIONS.forEach((s) => {
        if (q && s.id !== 'home' && !`${s.label} ${s.sub} ${s.group} ${s.keywords}`.toLowerCase().includes(q)) return;
        if (s.group !== lastGroup) {
          lastGroup = s.group;
          nav.append(el('div', 'pfNavGroupTitle', s.group));
        }
        const btn = button('', 'pfNavItem', () => this.navigate(s.id));
        btn.id = `pfLeftNav-${s.id}`;
        if (this.route.section === s.id) btn.setAttribute('aria-current', 'location');
        btn.append(icon(s.icon), el('span', '', s.label), el('small', '', s.id === 'home' ? '' : s.group.split('.')[0]));
        nav.append(btn);
      });
    },

    renderRightRail() {
      const body = document.getElementById('pfRightBody');
      if (!body) return;
      body.replaceChildren();

      const secMeta = F.SECTIONS.find((s) => s.id === this.route.section) || F.SECTIONS[0];
      const ctx = el('div', 'pfRightBlock');
      ctx.append(
        el('strong', '', `当前位置：${secMeta.label}`),
        el('p', '', secMeta.sub),
      );

      const guard = el('div', 'pfRightBlock');
      guard.append(
        el('strong', '', '跨模块一致语义'),
        el('p', '', 'Profile 负责长期档案与全局规则。修改档案与预算不改写历史训练事实；AI 路由按「全局默认 → 单任务覆盖」继承。'),
      );

      const activeRx = this.state.prescriptions.weeks.find((w) => w.isCurrent);
      const rxBox = el('div', 'pfRightBlock');
      rxBox.append(
        el('strong', '', activeRx ? `当前处方：${activeRx.version}` : '当前未录入处方'),
        el('p', '', activeRx ? activeRx.summary : '前往「康复处方」录入最新门诊处方。'),
      );

      const themeInfo = window.TideStyle?.getActiveThemeInfo?.();
      const themeState = window.TideStyle?.getState?.();
      const thBox = el('div', 'pfRightBlock');
      const themeLabel = themeInfo?.kind === 'custom'
        ? `自定义 · ${themeInfo.name}`
        : `${themeState?.cfg?.name || 'Sage'}`;
      thBox.append(
        el('strong', '', `当前外观：${themeLabel}`),
        el('p', '', `模式：${themeState?.mode === 'dark' ? '深色' : themeState?.mode === 'light' ? '浅色' : '跟随系统'} · 透明度 ${100 - (themeState?.cfg?.opacity || 83)}% · 模糊 ${themeState?.cfg?.blur || 27}px`),
      );

      body.append(ctx, rxBox, thBox, guard);
    },

    render() {
      if (this._rendering) {
        this._renderPending = true;
        return;
      }
      this._rendering = true;
      try {
        const sec = F.SECTIONS.find((s) => s.id === this.route.section) || F.SECTIONS[0];
        document.getElementById('pfPageTitle').textContent = sec.label;
        document.getElementById('pfPageSub').textContent = sec.sub;
        const backBtn = document.getElementById('pfBackBtn');
        if (backBtn) backBtn.hidden = sec.id === 'home';

        const hBanner = document.getElementById('pfHandoffBanner');
        if (hBanner) {
          if (this.handoff) {
            const strip = el('div', 'tideStrip');
            const b = el('div', 'tideStripBody');
            b.append(
              el('strong', '', this.handoff.title || '跨模块跳转'),
              el('small', '', this.handoff.topic ? `关注主题：${this.handoff.topic} · 修改设置后可直接返回来源页` : '完成设置核对后可一键返回原页面'),
            );
            const acts = el('div', 'tideStripActions');
            acts.append(
              button(this.handoff.label || '返回来源', 'tideMiniBtn accent', () => {
                this.guardLeave(() => { location.href = this.handoff.url; });
              }),
              button('关闭提示', 'tideMiniBtn', () => {
                this.handoff = null;
                S.coachHandoff?.clear?.();
                this.render();
              }),
            );
            strip.append(icon('arrow'), b, acts);
            hBanner.replaceChildren(strip);
            hBanner.hidden = false;
          } else {
            hBanner.replaceChildren();
            hBanner.hidden = true;
          }
        }

        const content = document.getElementById('pfContent');
        if (content && document.activeElement && content.contains(document.activeElement)) {
          try { document.activeElement.blur(); } catch {}
        }
        let node = null;
        switch (sec.id) {
          case 'home': node = this.renderHome(); break;
          case 'health-profile': node = window.ProfileHealth?.renderProfile?.(this); break;
          case 'goals': node = window.ProfileHealth?.renderGoals?.(this); break;
          case 'prescriptions': node = window.ProfilePrescriptions?.render?.(this); break;
          case 'actions': node = window.ProfileLibrary?.renderActions?.(this); break;
          case 'routines': node = window.ProfileLibrary?.renderRoutines?.(this); break;
          case 'equipment': node = window.ProfileLibrary?.renderEquipment?.(this); break;
          case 'ai-overview': node = window.ProfileAI?.renderOverview?.(this); break;
          case 'ai-providers': node = window.ProfileAI?.renderProviders?.(this); break;
          case 'ai-tasks': node = window.ProfileAI?.renderTasks?.(this); break;
          case 'ai-search': node = window.ProfileAI?.renderSearch?.(this); break;
          case 'ai-prompts': node = window.ProfileAI?.renderPrompts?.(this); break;
          case 'ai-usage': node = window.ProfileAI?.renderUsage?.(this); break;
          case 'appearance': node = window.ProfilePreferences?.renderAppearance?.(this); break;
          case 'voice': node = window.ProfilePreferences?.renderVoice?.(this); break;
          case 'sync': node = window.ProfileData?.renderSync?.(this); break;
          case 'backup': node = window.ProfileData?.renderBackup?.(this); break;
          case 'system': node = window.ProfileData?.renderSystem?.(this); break;
          default: node = this.renderHome();
        }
        content.replaceChildren(node || el('p', 'note', '模块加载中…'));
        this.persistConfirmedState();
        this.renderLeftRail();
        this.renderRightRail();
        this.syncDirtyBar();
      } finally {
        this._rendering = false;
        if (this._renderPending) {
          this._renderPending = false;
          this.render();
        }
      }
    },

    init() {
      this.hydrateFromStore();
      history.replaceState({ pfRoute: this.route }, '', location.href);

      window.addEventListener('popstate', (e) => {
        const target = e.state?.pfRoute || { ...DEFAULT_ROUTE };
        if (this.dirty) {
          // 若存在未保存更改，先拉回当前状态并提示用户确认
          history.pushState({ pfRoute: this.route }, '', location.href);
          this.guardLeave(() => {
            this._popHandling = true;
            this.navigate(target, { push: false, restoreScroll: true, restoreFocus: true, bypassGuard: true });
            this._popHandling = false;
          });
          return;
        }
        this._popHandling = true;
        this.navigate(target, { push: false, restoreScroll: true, restoreFocus: true, bypassGuard: true });
        this._popHandling = false;
      });

      document.getElementById('pfBackBtn')?.addEventListener('click', () => this.goBack());
      document.getElementById('pfDemoBtn')?.addEventListener('click', () => this.openDemoModal());
      document.getElementById('pfMobileDemoBtn')?.addEventListener('click', () => this.openDemoModal());
      document.getElementById('pfRightDemoBtn')?.addEventListener('click', () => this.openDemoModal());
      document.getElementById('pfStudioExportBtn')?.addEventListener('click', () => this.openStudioHandoffSheet());

      document.getElementById('pfToggleRightBtn')?.addEventListener('click', (e) => {
        this.uiMemory.rightCollapsed = !this.uiMemory.rightCollapsed;
        document.getElementById('pfShell')?.classList.toggle('is-right-collapsed', this.uiMemory.rightCollapsed);
        e.currentTarget.setAttribute('aria-pressed', String(!this.uiMemory.rightCollapsed));
      });

      // 桌面与移动端统一设置搜索
      const deskSearch = document.getElementById('pfDesktopSearch');
      const deskClear = document.getElementById('pfDesktopSearchClear');
      deskSearch?.addEventListener('input', () => {
        this.searchQuery = deskSearch.value;
        if (deskClear) deskClear.hidden = !this.searchQuery;
        this.renderLeftRail();
      });
      deskClear?.addEventListener('click', () => {
        this.searchQuery = '';
        deskSearch.value = '';
        deskClear.hidden = true;
        this.renderLeftRail();
      });

      const mobPanel = document.getElementById('pfMobileSearchPanel');
      const mobInp = document.getElementById('pfMobileSearch');
      const mobClear = document.getElementById('pfMobileSearchClear');
      const mobRes = document.getElementById('pfMobileSearchResults');
      document.getElementById('pfMobileSearchBtn')?.addEventListener('click', () => {
        mobPanel.hidden = !mobPanel.hidden;
        if (!mobPanel.hidden) mobInp?.focus();
      });
      mobInp?.addEventListener('input', () => {
        if (mobClear) mobClear.hidden = !mobInp.value;
        this.renderSearchHits(mobRes, mobInp.value);
      });
      mobClear?.addEventListener('click', () => {
        mobInp.value = '';
        mobClear.hidden = true;
        this.renderSearchHits(mobRes, '');
      });

      // 浮动未保存提示条按钮
      document.getElementById('pfDirtySaveBtn')?.addEventListener('click', () => {
        const ok = this.dirty?.onSave ? this.dirty.onSave() : true;
        if (ok !== false) {
          this.clearDirty();
          notify('已保存当前更改');
        }
      });
      document.getElementById('pfDirtyDiscardBtn')?.addEventListener('click', () => {
        const d = this.dirty?.onDiscard;
        this.clearDirty();
        d?.();
        notify('已放弃未保存更改');
      });

      window.addEventListener('rehab:palette', () => {
        if (this.route.section !== 'appearance') this.renderRightRail();
        if (this.route.section === 'home') this.render();
      });

      this.syncSessionBar();
      this.render();
    },
  };

  window.ProfileApp = app;
  window.TideProfileStudio = {
    getPlanStudioSnapshot: () => app.getPlanStudioSnapshot(),
    publishSnapshot: () => app.publishPlanStudioSnapshot(),
    readPublishedSnapshot: () => S.planStudioHandoff?.read?.() || null,
    checkSnapshotFreshness: (revId) => S.planStudioHandoff?.checkFreshness?.(revId),
    reloadSnapshot: () => S.planStudioHandoff?.reload?.() || null,
  };

  document.addEventListener('DOMContentLoaded', () => app.init());
})();
