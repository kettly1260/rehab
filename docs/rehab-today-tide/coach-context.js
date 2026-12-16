/* Tide AI Coach 健康上下文管理、发送前预估与右侧检查器（严格对齐 coach-context.js） */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;
  const F = window.CoachFixtures;

  function parsePromptTargetDate(prompt = '') {
    const text = String(prompt || '');
    const explicit = text.match(/(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})/);
    if (explicit) {
      return `${explicit[1]}-${String(explicit[2]).padStart(2, '0')}-${String(explicit[3]).padStart(2, '0')}`;
    }
    const md = text.match(/(\d{1,2})月(\d{1,2})日/);
    if (md) {
      return `2026-${String(md[1]).padStart(2, '0')}-${String(md[2]).padStart(2, '0')}`;
    }
    if (/今天|今日/.test(text)) return F.TODAY;
    if (/昨天/.test(text)) return '2026-12-13';
    return '';
  }

  function parsePromptAnalysisRange(prompt = '') {
    const text = String(prompt || '');
    if (/30\s*天|近一?个月|本月|全月/.test(text)) return 'month';
    if (/7\s*天|近一周|本周|这周/.test(text)) return 'week';
    if (/全部历史|所有记录|完整历史|有史以来/.test(text)) return 'all';
    if (/今天|今日/.test(text)) return 'today';
    return '';
  }

  function detectAdviceFocus(prompt = '') {
    const text = String(prompt || '').toLowerCase().replace(/\s+/g, '');
    const has = (patterns) => patterns.some((p) => p.test(text));
    const diet = has([/饮食|早餐|午餐|晚餐|加餐|吃|摄入|食物|蛋白|碳水|脂肪|营养|热量|卡路里/]);
    const weight = has([/体重|体脂|bmi|公斤|kg|减重|减肥|增重|称重|掉秤|平台期/]);
    const training = has([/训练|运动|动作|组数|次数|强度|rpe|疼|痛|康复|处方|恢复|拉伸|力量|有氧|计划|日程|膝|肩|腰/]);
    const goal = has([/目标|达标|计划|调整|建议|减脂|增肌|维持/]) || diet || weight;
    const broad = has([/综合|整体|全部|全面|总结|复盘|周报|月报/]);
    const contexts = broad
      ? { diet: true, training: true, weight: true, goal: true }
      : { diet, training, weight, goal: goal || diet || weight };
    const active = ['diet', 'training', 'weight', 'goal'].filter((k) => contexts[k]);
    const labels = { diet: '饮食', training: '训练', weight: '体重', goal: '目标' };
    return {
      contexts,
      active,
      broad,
      hasFocus: broad || active.some((k) => k !== 'goal'),
      label: active.map((k) => labels[k]).join('、') || '综合',
      profileMode: training ? 'full' : (diet || weight || goal ? 'basic' : 'none'),
    };
  }

  function resolveContexts(prompt, mode, enabledDims) {
    if (mode === 'none') {
      const focus = detectAdviceFocus(prompt);
      focus.profileMode = 'none';
      return {
        contexts: { diet: false, training: false, weight: false, goal: false },
        focus,
      };
    }
    const focus = detectAdviceFocus(prompt);
    const requested = focus.hasFocus ? focus.contexts : { diet: true, training: true, weight: true, goal: true };
    const out = {};
    ['diet', 'training', 'weight', 'goal'].forEach((k) => {
      out[k] = Boolean(enabledDims[k]) && Boolean(requested[k]);
    });
    focus.profileMode = out.training ? 'full' : (out.diet || out.weight || out.goal ? 'basic' : 'none');
    return { contexts: out, focus };
  }

  function addDays(dateStr, delta) {
    const d = new Date(`${dateStr}T00:00:00`);
    d.setDate(d.getDate() + delta);
    return d.toISOString().slice(0, 10);
  }

  function buildDateRangeForKey(rangeKey) {
    if (rangeKey === 'today') return { start: F.TODAY, end: F.TODAY };
    if (rangeKey === 'month') return { start: addDays(F.TODAY, -29), end: F.TODAY };
    if (rangeKey === 'all') return { start: '2025-10-15', end: F.TODAY };
    return { start: addDays(F.TODAY, -6), end: F.TODAY };
  }

  function estimatePreSendContext(state, prompt = '', effectiveModel = null, handoff = null) {
    const dataset = F.HEALTH_DATASETS[state.goalProfileId] || F.HEALTH_DATASETS.multi;
    const requestedMode = state.contextMode || 'auto';
    const budget = effectiveModel?.contextBudget || F.BUDGET_STANDARD;
    const promptTargetDate = parsePromptTargetDate(prompt);
    const detectedRange = parsePromptAnalysisRange(prompt);
    const rangeLabels = { today: '今日', week: '最近7天', month: '最近30天', all: '全部健康记录', custom: '指定日期' };

    const handoffRange = handoff && (handoff.dateStart || handoff.dateEnd)
      ? { start: handoff.dateStart || handoff.dateEnd, end: handoff.dateEnd || handoff.dateStart }
      : null;

    let promptBounds = null;
    let promptRangeKey = detectedRange || '';
    if (promptTargetDate && (!detectedRange || detectedRange === 'today')) {
      promptBounds = { start: promptTargetDate, end: promptTargetDate };
      promptRangeKey = promptTargetDate === F.TODAY ? 'today' : 'custom';
    } else if (detectedRange) {
      promptBounds = buildDateRangeForKey(detectedRange);
    }

    let handoffConflict = null;
    if (handoffRange && promptBounds && (promptBounds.start !== handoffRange.start || promptBounds.end !== handoffRange.end)) {
      handoffConflict = {
        handoffStart: handoffRange.start,
        handoffEnd: handoffRange.end,
        promptStart: promptBounds.start,
        promptEnd: promptBounds.end,
        promptTargetDate: promptTargetDate || '',
      };
    }

    const useHandoffRange = handoffRange && (state.handoffRangeMode === 'handoff' || !promptBounds);
    let analysisRange = 'week';
    let startDate;
    let endDate;
    if (useHandoffRange) {
      startDate = handoffRange.start;
      endDate = handoffRange.end;
      analysisRange = startDate === endDate ? (startDate === F.TODAY ? 'today' : 'custom') : 'week';
    } else if (promptBounds) {
      startDate = promptBounds.start;
      endDate = promptBounds.end;
      analysisRange = promptRangeKey || 'custom';
    } else {
      const defBounds = buildDateRangeForKey('week');
      startDate = defBounds.start;
      endDate = defBounds.end;
      analysisRange = 'week';
    }

    const targetDate = (!useHandoffRange && promptTargetDate)
      ? promptTargetDate
      : (startDate === endDate ? startDate : '');

    const { contexts, focus } = resolveContexts(prompt, requestedMode, state.enabledContexts);
    const enabled = state.enabledContexts || {};

    const filterRange = (list) => (list || []).filter((item) => item.date >= startDate && item.date <= endDate);
    const isNoneMode = requestedMode === 'none';
    const reportsAuthorized = !isNoneMode
      && Boolean(enabled.training)
      && Boolean(enabled.diet)
      && Boolean(enabled.weight);

    let foods = !isNoneMode && contexts.diet ? filterRange(dataset.foods) : [];
    let history = !isNoneMode && contexts.training ? filterRange(dataset.history) : [];
    let weights = !isNoneMode && contexts.weight ? filterRange(dataset.weights) : [];
    let dailyPlans = !isNoneMode && contexts.training ? filterRange(dataset.dailyPlans) : [];
    let futurePlans = !isNoneMode && contexts.training ? (dataset.futurePlans || []) : [];
    let rehabWeeks = !isNoneMode && contexts.training ? (dataset.rehabWeeks || []) : [];
    let reports = (reportsAuthorized && (contexts.training || contexts.diet || focus.broad))
      ? (dataset.reports || [])
      : [];

    const reportExcludedReason = !isNoneMode
      && !reportsAuthorized
      && (contexts.training || contexts.diet || focus.broad)
      && (dataset.reports || []).length > 0
      ? '部分健康维度已关闭，为遵守数据授权边界，已自动排除含跨维度汇总的阶段报告。'
      : '';

    const targetCounts = {
      foods: !isNoneMode && targetDate && contexts.diet ? dataset.foods.filter((f) => f.date === targetDate).length : 0,
      history: !isNoneMode && targetDate && contexts.training ? dataset.history.filter((h) => h.date === targetDate).length : 0,
      weights: !isNoneMode && targetDate && contexts.weight ? dataset.weights.filter((w) => w.date === targetDate).length : 0,
    };

    const rawChars = 900
      + String(prompt || '').length
      + foods.length * 140
      + history.length * 320
      + weights.length * 60
      + dailyPlans.length * 260
      + futurePlans.length * 220
      + rehabWeeks.length * 420
      + reports.length * 380
      + (state.draftAttachments || []).reduce((n, a) => n + Math.min(a.sentChars || a.charCount || 0, F.MAX_TEXT_CHARS), 0);

    let effectiveMode = requestedMode;
    const truncations = [];

    if (requestedMode === 'auto' && rawChars > budget) {
      effectiveMode = 'light';
      truncations.push(`预计字符数（${rawChars}）超出 ${effectiveModel?.displayName || '当前模型'} 通道预算（${budget} 字符），自动降级为轻量模式。`);
    }

    if (effectiveMode === 'light') {
      const cap = (arr, label, isCrit) => {
        if (arr.length <= 3) return arr;
        const crit = arr.filter(isCrit);
        const norm = arr.filter((x) => !isCrit(x));
        const kept = [...crit, ...norm].slice(0, 3);
        truncations.push(`${label}从 ${arr.length} 条精简为 ${kept.length} 条（优先保留疼痛/中止等关键约束）`);
        return kept;
      };
      history = cap(history, '训练记录', (h) => h.manualStop || (h.painScore != null && h.painScore >= 4));
      foods = cap(foods, '饮食记录', () => false);
      rehabWeeks = rehabWeeks.slice(0, 2);
      futurePlans = futurePlans.slice(0, 2);
    }

    const totalAttachedRecords = foods.length
      + history.length
      + weights.length
      + dailyPlans.length
      + futurePlans.length
      + rehabWeeks.length
      + reports.length;
    const chatTurnsCarried = isNoneMode ? 0 : effectiveMode === 'light' ? 2 : 8;

    const noneNotice = isNoneMode
      ? '已开启「仅提问」：不自动附加任何个人健康档案（含阶段报告、训练计划、处方与历史记录）；仅携带你本次输入的文本、主动添加的附件与当前模板。'
      : '';

    const activeTpl = F.PROMPT_TEMPLATES.find((t) => t.id === state.activeTemplateId) || F.PROMPT_TEMPLATES[0];
    const attCount = (state.draftAttachments || []).length;

    return {
      isPreviewEstimate: true,
      requestedMode,
      effectiveMode,
      modeLabel: { auto: '自动', light: '轻量', none: '仅提问' }[effectiveMode] || '自动',
      focusLabel: focus.label,
      range: analysisRange,
      rangeLabel: rangeLabels[analysisRange] || '最近7天',
      startDate,
      endDate,
      targetDate: targetDate || null,
      targetCounts,
      handoffConflict,
      effectiveRangeMode: useHandoffRange ? 'handoff' : 'prompt',
      enabledContexts: { ...enabled },
      resolvedContexts: contexts,
      budget,
      estimatedChars: effectiveMode === 'none' ? (String(prompt || '').length + 280) : Math.min(rawChars, budget),
      chatTurnsCarried,
      activeTemplateName: activeTpl.name,
      userProvidedSummary: `本次提问文本${attCount ? ` + ${attCount} 个主动附件` : ''} + 模板「${activeTpl.name}」`,
      selectedData: {
        foods,
        history,
        weights,
        dailyPlans,
        futurePlans,
        rehabWeeks,
        reports,
      },
      counts: {
        dailyPlans: dailyPlans.length,
        history: history.length,
        foods: foods.length,
        weights: weights.length,
        futureDailyPlans: futurePlans.length,
        rehabWeekly: rehabWeeks.length,
        reports: reports.length,
      },
      totalAttachedRecords,
      reportExcludedReason,
      latestRxVersion: rehabWeeks.find((r) => r.isLatestActive)?.version || null,
      hasAnyData: totalAttachedRecords > 0,
      truncations,
      noneNotice,
      chatDisplayRange: state.chatRange,
    };
  }

  function renderContextInspectorBody(app, compact = false) {
    const state = app.state;
    const eff = window.CoachModels.resolveEffectiveTarget(state);
    const preview = estimatePreSendContext(state, app.getPromptText(), eff.model, state.handoff);
    const root = el('div', `coCtxInspector${compact ? ' is-compact' : ''}`);

    // 明确区分「聊天历史范围」vs「健康数据范围」
    if (state.chatRange === 'all') {
      const strip = el('div', 'tideStrip');
      strip.append(icon('info'));
      const b = el('div', 'tideStripBody');
      b.append(
        el('strong', '', '界面展示「全部聊天历史」≠ 发送全部健康记录'),
        el('small', '', `AI 本次实际按「${preview.rangeLabel} · ${preview.modeLabel}」预算携带，仅保留最近 ${preview.chatTurnsCarried} 轮对话摘要。`),
      );
      strip.append(b);
      root.append(strip);
    }

    const refreshDrawerIfOpen = () => {
      app.onModelOrContextChanged();
      if (document.getElementById('quickSheet')?.open) {
        if (root.parentElement?.classList?.contains('tideForm')) {
          window.CoachModels?.openReasoningAndSearchSheet?.(app, 'context');
        } else {
          openContextDrawer(app);
        }
      }
    };

    // 上下文模式
    const modeSec = el('div', 'coSheetCard');
    modeSec.append(el('strong', '', '上下文模式'));
    const modeRow = el('div', 'tideChips');
    [['auto', '自动'], ['light', '轻量'], ['none', '仅提问']].forEach(([m, lbl]) => {
      const b = button(lbl, 'tideChip', () => {
        state.contextMode = m;
        refreshDrawerIfOpen();
      });
      b.setAttribute('aria-pressed', String(state.contextMode === m));
      modeRow.append(b);
    });
    modeSec.append(modeRow);
    if (preview.noneNotice) {
      modeSec.append(el('small', 'secondary', preview.noneNotice));
    } else {
      modeSec.append(el('small', 'secondary', '自动按问题重点与模型通道预算裁剪；轻量模式优先保留疼痛/中止记录与最新处方。'));
    }

    // 四维开关
    const dimSec = el('div', 'coSheetCard');
    dimSec.append(el('strong', '', '允许发送的数据维度'));
    const dimRow = el('div', 'tideChips');
    [['diet', '饮食'], ['training', '训练与康复'], ['weight', '体重'], ['goal', '目标']].forEach(([k, lbl]) => {
      const b = button(lbl, 'tideChip', () => {
        state.enabledContexts[k] = !state.enabledContexts[k];
        refreshDrawerIfOpen();
      });
      b.disabled = state.contextMode === 'none';
      b.setAttribute('aria-pressed', String(state.contextMode !== 'none' && Boolean(state.enabledContexts[k])));
      dimRow.append(b);
    });
    dimSec.append(dimRow);

    // 发送前预估依据卡片（明确标注为预估，非最终快照）
    const prevSec = el('div', 'coSheetCard');
    prevSec.append(
      el('strong', '', '本次分析依据预览（发送前预估）'),
      el('small', 'secondary', `识别重点：${preview.focusLabel} · 预计数据范围：${preview.rangeLabel}（${preview.startDate} 至 ${preview.endDate}）`),
      el('small', 'secondary', `用户主动提供：${preview.userProvidedSummary}`),
    );
    if (preview.handoffConflict) {
      const c = preview.handoffConflict;
      const cBox = el('div', 'coConflictCard');
      cBox.append(
        el('strong', '', '移交范围与提问日期不一致'),
        el('small', 'secondary', `来源移交：${c.handoffStart}~${c.handoffEnd} · 提问指定：${c.promptStart}~${c.promptEnd}`),
      );
      const cBtns = el('div', 'tideChips');
      const usePromptBtn = button(`按提问日期 (${c.promptStart})`, 'tideChip', () => {
        state.handoffRangeMode = 'prompt';
        refreshDrawerIfOpen();
      });
      usePromptBtn.setAttribute('aria-pressed', String(preview.effectiveRangeMode === 'prompt'));
      const useHandoffBtn = button(`按移交范围 (${c.handoffStart})`, 'tideChip', () => {
        state.handoffRangeMode = 'handoff';
        refreshDrawerIfOpen();
      });
      useHandoffBtn.setAttribute('aria-pressed', String(preview.effectiveRangeMode === 'handoff'));
      cBtns.append(usePromptBtn, useHandoffBtn);
      cBox.append(cBtns);
      prevSec.append(cBox);
    }
    if (preview.targetDate) {
      prevSec.append(
        el('div', 'coTargetDateLine', `指定目标日期：${preview.targetDate}（当日饮食 ${preview.targetCounts.foods} 条 · 训练 ${preview.targetCounts.history} 条 · 体重 ${preview.targetCounts.weights} 条）`),
      );
    }

    if (state.contextMode === 'none') {
      prevSec.append(el('p', 'note', '「仅提问」模式：自动附加健康记录 0 条（已排除饮食、训练、体重、目标与阶段报告）。'));
    } else {
      const chips = el('div', 'coEvidenceChips');
      const items = [
        preview.resolvedContexts.training ? `训练计划 ${preview.counts.dailyPlans} 份` : (state.enabledContexts.training ? null : '训练已排除'),
        preview.resolvedContexts.training ? `已完成训练 ${preview.counts.history} 条` : null,
        preview.resolvedContexts.diet ? `饮食 ${preview.counts.foods} 条` : '饮食已排除',
        preview.resolvedContexts.weight ? `体重 ${preview.counts.weights} 条` : (state.enabledContexts.weight ? null : '体重已排除'),
        preview.resolvedContexts.training && preview.latestRxVersion ? `康复处方 ${preview.latestRxVersion}` : null,
        preview.resolvedContexts.training && preview.counts.futureDailyPlans ? `未来安排 ${preview.counts.futureDailyPlans} 份` : null,
        preview.counts.reports ? `阶段报告 ${preview.counts.reports} 份` : null,
      ].filter(Boolean);
      items.forEach((txt) => chips.append(el('span', 'tideBadge', txt)));
      prevSec.append(chips);
      if (preview.reportExcludedReason) {
        prevSec.append(el('small', 'secondary', preview.reportExcludedReason));
      }
      if (!preview.hasAnyData) {
        prevSec.append(el('p', 'note', '当前启用维度在所选范围下暂无健康记录，不会生成虚假统计或占位数据。'));
      }
    }

    prevSec.append(
      el('small', 'secondary', `模型通道上限：${preview.budget} 字符（${eff.model.displayName}）· 预估约 ${preview.estimatedChars} 字符 · 携带历史 ${preview.chatTurnsCarried} 轮 · 模板「${preview.activeTemplateName}」`),
    );

    if (preview.truncations.length) {
      const trBox = el('div', 'coTruncBox');
      preview.truncations.forEach((t) => trBox.append(el('small', '', `裁剪说明：${t}`)));
      prevSec.append(trBox);
    }

    // 提示词模板快捷切换
    const tplSec = el('div', 'coSheetCard');
    tplSec.append(el('strong', '', '提示词模板与长期偏好'));
    const tplRow = el('div', 'tideChips');
    F.PROMPT_TEMPLATES.forEach((tpl) => {
      const b = button(tpl.name, 'tideChip', () => {
        state.activeTemplateId = tpl.id;
        app.onModelOrContextChanged();
        if (document.getElementById('quickSheet')?.open) openContextDrawer(app);
      });
      b.setAttribute('aria-pressed', String(state.activeTemplateId === tpl.id));
      tplRow.append(b);
    });
    const activeTpl = F.PROMPT_TEMPLATES.find((t) => t.id === state.activeTemplateId) || F.PROMPT_TEMPLATES[0];
    tplSec.append(
      tplRow,
      el('small', 'secondary', activeTpl.summary),
      button('查看模板详情与长期偏好 →', 'link', () => openTemplateManagerSheet(app)),
    );

    root.append(modeSec, dimSec, prevSec, tplSec);
    return root;
  }

  function openContextDrawer(app) {
    const body = renderContextInspectorBody(app, false);
    sheet.present('本次分析依据与上下文管理', body);
  }

  function openTemplateManagerSheet(app) {
    const state = app.state;
    const root = el('div', 'tideForm');
    root.append(
      sheet.note('临时修改本次提问不会自动改写长期规则；长期偏好修改后需显式保存，完整模板导入导出归属 Phase 04 Profile。'),
    );

    const activeTpl = F.PROMPT_TEMPLATES.find((t) => t.id === state.activeTemplateId) || F.PROMPT_TEMPLATES[0];
    const tplCard = el('div', 'coSheetCard');
    tplCard.append(
      el('strong', '', `当前模板：${activeTpl.name}`),
      el('small', 'secondary', `系统角色摘要：${activeTpl.system}`),
    );

    const toneRow = el('div', 'tideChips');
    [['coach', '教练风格'], ['concise', '精简直接'], ['clinical', '循证严谨']].forEach(([k, lbl]) => {
      const b = button(lbl, 'tideChip', () => {
        state.promptPrefs.tone = k;
        openTemplateManagerSheet(app);
      });
      b.setAttribute('aria-pressed', String(state.promptPrefs.tone === k));
      toneRow.append(b);
    });

    const noteInp = el('textarea', 'tideTextarea');
    noteInp.value = state.promptPrefs.customNote || '';
    noteInp.placeholder = '例如：优先遵守最新康复师处方 R8';

    const prefCard = el('div', 'coSheetCard');
    prefCard.append(
      el('strong', '', '通用建议偏好（aiPromptPrefs.advice_general）'),
      toneRow,
      noteInp,
    );

    const acts = el('div', 'tideActions');
    acts.append(
      button('恢复默认偏好', 'frost', () => {
        state.promptPrefs = { ...F.DEFAULT_PROMPT_PREFS };
        notify('已恢复默认建议偏好');
        openTemplateManagerSheet(app);
      }),
      button('保存长期偏好', 'primary', () => {
        state.promptPrefs.customNote = noteInp.value.trim();
        sheet.dismiss('已保存长期提示词偏好（演示）');
        app.onModelOrContextChanged();
      }),
    );

    root.append(tplCard, prefCard, acts);
    sheet.present('提示词模板与长期偏好', root);
  }

  window.CoachContext = {
    parsePromptTargetDate,
    parsePromptAnalysisRange,
    detectAdviceFocus,
    estimatePreSendContext,
    renderContextInspectorBody,
    openContextDrawer,
    openTemplateManagerSheet,
  };
})();
