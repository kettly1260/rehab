/* Tide Records 周报与月报模块（Reports）：
   - 编辑式长文排版（报告周期与覆盖度 → 核心数据 → 阶段变化 → 训练与饮食 → 重要发现 → 后续建议）
   - 明确区分来源标签（客观记录 / 统计结果 / 离线规则 / AI 分析(模拟) / AI 建议(不自动生效)）
   - 周报与月报周期严格隔离；数据覆盖不足时诚实提示，不将缺失数据包装成改善
   - 版本管理（LIMIT=3，重新生成追加新版本不覆盖旧版，切换版本对应切换快照指标，单版本删除保留其他版本）
   - 历史报告快照不可变（原始记录修改后旧快照不变，仅提示可重新生成新版本）
   - AI Coach 上下文跳转入口 & Plan Studio 只读变更提案（绝不自动改写训练计划或处方） */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;
  const { TODAY, isoWeekKey, isoWeekRange } = window.RecordsFixtures;

  const fmtSpan = (start, end) => `${start.slice(5).replace('-', '/')}–${end.slice(5).replace('-', '/')}`;
  const WEEKLY_PERIODS = ['2026-W50', '2026-W51', '2026-W49', '2026-W48', '2026-W47'].map((wk) => {
    const r = isoWeekRange(wk);
    const note = wk === '2026-W51' ? ' · 本周进行中' : wk === '2026-W48' ? ' · 数据不足' : wk === '2026-W47' ? ' · 待生成' : '';
    return { key: wk, label: `第 ${r.weekNum} 周 (${fmtSpan(r.start, r.end)}${note})`, start: r.start, end: r.end };
  });

  const MONTHLY_PERIODS = [
    { key: '2026-12', label: '2026 年 12 月', start: '2026-12-01', end: '2026-12-31' },
    { key: '2026-11', label: '2026 年 11 月', start: '2026-11-01', end: '2026-11-30' },
    { key: '2026-10', label: '2026 年 10 月 (待生成)', start: '2026-10-01', end: '2026-10-31' },
  ];

  function currentPeriodMeta(kind, key) {
    const list = kind === 'monthly' ? MONTHLY_PERIODS : WEEKLY_PERIODS;
    const hit = list.find((p) => p.key === key);
    if (hit) return hit;
    if (kind === 'weekly' && /^\d{4}-W\d{2}$/.test(String(key || ''))) {
      const r = isoWeekRange(key);
      return { key: r.weekKey, label: `第 ${r.weekNum} 周 (${fmtSpan(r.start, r.end)})`, start: r.start, end: r.end };
    }
    return list[0];
  }

  function hashStringFNV(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function computeSnapshotFingerprint(app, start, end) {
    // 基于周期内全部活跃记录的内容哈希计算，修改任意单条记录的字段/数值（即使总条数不变）也能准确检出快照过期
    const wItems = app.sortedWeights()
      .filter((w) => w.date >= start && w.date <= end)
      .map((w) => `${w.id}:${w.date}:${w.weight}:${w.note || ''}`);
    const fItems = app.active(app.state.foods)
      .filter((f) => f.date >= start && f.date <= end)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((f) => `${f.id}:${f.date}:${f.meal}:${f.name}:${f.grams}:${Math.round(f.cal)}:${Number(f.pro || 0).toFixed(1)}`);
    const sItems = app.dedupeSessions(app.allSessions().filter((s) => s.date >= start && s.date <= end))
      .sort((a, b) => (a.sessionId || a.id).localeCompare(b.sessionId || b.id))
      .map((s) => `${s.sessionId || s.id}:${s.date}:${s.kind}:${s.duration}:${s.sets || 0}:${s.name}`);
    const fbItems = app.active(app.state.rehabFeedbacks)
      .filter((r) => r.date >= start && r.date <= end)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((r) => `${r.id}:${r.date}:${r.painScore ?? 'null'}:${r.rpe ?? 'null'}:${r.note || ''}`);

    const payload = `W[${wItems.join(';')}]|F[${fItems.join(';')}]|S[${sItems.join(';')}]|R[${fbItems.join(';')}]`;
    return `h:${hashStringFNV(payload)}|wt:${wItems.length}|fd:${fItems.length}|wk:${sItems.length}`;
  }

  function syncSeededFingerprints(app) {
    (app.state.reports || []).forEach((rep) => {
      if (rep.deleted || !rep.versions) return;
      const fp = computeSnapshotFingerprint(app, rep.periodStart, rep.periodEnd);
      rep.versions.forEach((v) => {
        if (!v.snapshotFingerprint) v.snapshotFingerprint = fp;
      });
    });
  }

  function computeLiveRangeMetrics(app, start, end) {
    const weights = app.sortedWeights().filter((w) => w.date >= start && w.date <= end);
    const foods = app.active(app.state.foods).filter((f) => f.date >= start && f.date <= end);
    const sessions = app.dedupeSessions(app.allSessions().filter((s) => s.date >= start && s.date <= end));
    const fbs = app.active(app.state.rehabFeedbacks).filter((r) => r.date >= start && r.date <= end && r.painScore != null);

    const trainMinutes = Math.round(sessions.reduce((sum, s) => sum + (s.duration || 0) / 60, 0));
    const cardioMinutes = Math.round(sessions.filter((s) => s.kind === 'cardio').reduce((sum, s) => sum + (s.duration || 0) / 60, 0));

    const dietDates = new Set(foods.map((f) => f.date));
    const totalCal = foods.reduce((sum, f) => sum + Number(f.cal || 0), 0);
    const avgKcal = dietDates.size ? Math.round(totalCal / dietDates.size) : null;

    const startWeight = weights.length ? weights[0].weight : null;
    const endWeight = weights.length ? weights.at(-1).weight : null;
    const weightDelta = weights.length >= 2 ? Number((endWeight - startWeight).toFixed(2)) : null;
    const avgPain = fbs.length ? Number((fbs.reduce((s, r) => s + Number(r.painScore), 0) / fbs.length).toFixed(1)) : null;

    const isInsufficient = weights.length < 2 && dietDates.size < 3 && sessions.length < 2;
    return {
      coverage: {
        weightDays: weights.length,
        dietDays: dietDates.size,
        trainingSessions: sessions.length,
        isInsufficient,
      },
      metrics: {
        weightDelta,
        startWeight,
        endWeight,
        trainMinutes,
        sessionCount: sessions.length,
        avgKcal,
        cardioMinutes,
        avgPain,
      },
    };
  }

  function currentReportObj(app) {
    const key = app.state.reportKind === 'monthly' ? app.state.reportMonthAnchor : app.state.reportWeekAnchor;
    return app.state.reports.find((r) => !r.deleted && r.kind === app.state.reportKind && r.periodKey === key) || null;
  }

  function render(app) {
    const { state, active, makeLedger, makePeriodPill, notify: ntf } = app;
    const key = state.reportKind === 'monthly' ? state.reportMonthAnchor : state.reportWeekAnchor;
    const pMeta = currentPeriodMeta(state.reportKind, key);
    const rep = currentReportObj(app);
    const ver = rep ? (rep.versions.find((v) => v.id === rep.activeVersionId) || rep.versions.at(-1)) : null;

    const taskKey = state.reportKind === 'monthly' ? 'report.weight.monthly' : 'report.weight.weekly';
    const currentModel = state.aiConfig.taskModels[taskKey] || 'Gemini 2.5 Pro (模拟)';

    const hero = document.getElementById('rcHero');
    const head = el('div', 'rcHeroHead');
    const left = el('div');
    left.append(el('span', 'rcHeroKicker', state.reportKind === 'monthly' ? '月度健康复盘' : '每周健康复盘（ISO 周）'));
    const numRow = el('div', 'rcHeroNumRow');
    numRow.append(el('h1', 'rcBigNum', key), el('span', 'rcUnit', `${pMeta.start} 至 ${pMeta.end}`));
    left.append(numRow);

    const kPill = makePeriodPill([['weekly', '周报'], ['monthly', '月报']], state.reportKind, (v) => {
      state.reportKind = v;
      app.renderAll();
    });
    head.append(left, kPill);

    const periodList = state.reportKind === 'monthly' ? MONTHLY_PERIODS : WEEKLY_PERIODS;
    const pChips = el('div', 'tideChips scroll');
    periodList.forEach((p) => {
      const c = button(p.label, 'tideChip', () => {
        if (state.reportKind === 'monthly') state.reportMonthAnchor = p.key;
        else state.reportWeekAnchor = p.key;
        app.renderAll();
      });
      c.setAttribute('aria-pressed', String(key === p.key));
      pChips.append(c);
    });

    // 以阅读为主的复盘头部：只放周期切换，模型与重新生成收纳到报告正文下方或空态生成区
    hero.replaceChildren(head, pChips);

    // 构造可复用的模型选择器（收纳至管理区或空态生成卡）
    function buildModelSelect() {
      const modelSel = el('select', 'tideSelect rcCompactSelect');
      modelSel.setAttribute('aria-label', '选择当前报告任务 AI 模型');
      [
        'Gemini 2.5 Pro (模拟)',
        'Claude Sonnet 4 (模拟)',
        'GPT-5 Mini (模拟)',
      ].forEach((mName) => {
        const opt = el('option', '', `模型：${mName}`);
        opt.value = mName;
        opt.selected = currentModel === mName;
        modelSel.append(opt);
      });
      modelSel.onchange = () => { state.aiConfig.taskModels[taskKey] = modelSel.value; };
      return modelSel;
    }

    // Main col: 1. 核心报告数据 -> 2. 分析正文 -> 3. 版本及管理操作
    const main = document.getElementById('rcMainCol');
    const bodySec = el('section', 'rcSection');

    if (app.state.lastReportError) {
      const errStrip = el('div', 'tideStrip warn');
      errStrip.append(icon('alert'));
      const eb = el('div', 'tideStripBody');
      eb.append(
        el('strong', '', 'AI 报告生成失败（已保留原有历史版本，未丢失数据）'),
        el('small', '', app.state.lastReportError),
      );
      const ea = el('div', 'tideStripActions');
      ea.append(button('关闭失败模拟并重试', 'tideMiniBtn accent', () => {
        state.aiConfig.reportSimulateError = false;
        app.state.lastReportError = '';
        generateReport(app, true, false);
      }));
      errStrip.append(eb, ea);
      bodySec.append(errStrip);
    }

    if (!rep || !ver) {
      const emptyCard = el('div', 'rcEmptyPromptCard');
      emptyCard.append(
        el('strong', '', `${key}（${pMeta.start} 至 ${pMeta.end}）尚未生成复盘报告`),
        el('p', 'note', '选择生成方式后将汇总本周期已记录的体重、饮食、训练与康复反馈。生成仅基于实际记录，不会影响其他历史周期。'),
        buildModelSelect(),
      );
      const emptyActs = el('div', 'rcHeroActions');
      const aiGenBtn = button('', 'primary', () => generateReport(app, true, false));
      aiGenBtn.append(icon('spark'), el('span', '', '生成 AI 复盘（模拟）'));
      const offGenBtn = button('', 'frost', () => generateReport(app, false, false));
      offGenBtn.append(icon('refresh'), el('span', '', '生成离线规则复盘'));
      emptyActs.append(aiGenBtn, offGenBtn);
      emptyCard.append(emptyActs);
      bodySec.append(emptyCard);
    } else {
      // 检查生成后原始记录是否发生过变更（保持历史快照不变，仅提示可重新生成）
      const liveFp = computeSnapshotFingerprint(app, rep.periodStart, rep.periodEnd);
      if (ver.snapshotFingerprint && ver.snapshotFingerprint !== liveFp) {
        const staleStrip = el('div', 'tideStrip warn');
        staleStrip.append(icon('info'));
        const stb = el('div', 'tideStripBody');
        stb.append(
          el('strong', '', '该周期原始健康记录已更新'),
          el('small', '', '当前保留的是生成时的历史快照；如需同步最新改动，可生成新版报告。'),
        );
        const sta = el('div', 'tideStripActions');
        sta.append(button('生成新版本', 'tideMiniBtn accent', () => generateReport(app, ver.sourceType !== 'offline', false)));
        staleStrip.append(stb, sta);
        bodySec.append(staleStrip);
      }

      // 1. 核心数据快照（首屏直接进入核心指标与正文）
      const m = ver.metrics;
      bodySec.append(
        makeLedger([
          { label: '体重变化（统计）', value: m.weightDelta != null ? `${m.weightDelta > 0 ? '+' : ''}${m.weightDelta.toFixed(2)} kg` : '样本不足', sub: m.startWeight != null ? `${m.startWeight} → ${m.endWeight} kg` : '少于 2 次测量' },
          { label: '训练统计', value: `${m.trainMinutes} 分钟`, sub: `共 ${m.sessionCount} 次去重会话` },
          { label: '有效日均摄入', value: m.avgKcal != null ? `${m.avgKcal} kcal` : '未记录', sub: `有记录 ${ver.coverage?.dietDays ?? 0} 天` },
          { label: '康复疼痛均值', value: m.avgPain != null ? `${m.avgPain}/10` : '未填写', sub: `有氧 ${m.cardioMinutes} 分钟` },
        ]),
      );

      // 数据覆盖度提示（F10 诚实局限）
      if (ver.coverage?.isInsufficient) {
        const covWarn = el('div', 'tideStrip warn');
        covWarn.append(icon('alert'));
        const cb = el('div', 'tideStripBody');
        cb.append(
          el('strong', '', '周期数据覆盖不足 · 统计结论存在局限'),
          el('small', '', `仅录得 ${ver.coverage.weightDays} 次体重、${ver.coverage.dietDays} 天饮食、${ver.coverage.trainingSessions} 次训练，暂无法构成完整趋势判断。`),
        );
        covWarn.append(cb);
        bodySec.append(covWarn);
      }

      // 2. 编辑式分析正文
      const addSection = (heading, provenanceLabel, provenanceCls, contentNode) => {
        const blk = el('div', 'rcReportBlock');
        const hRow = el('div', 'rcVerBar');
        hRow.append(el('h4', '', heading), el('span', `tideBadge ${provenanceCls}`, provenanceLabel));
        blk.append(hRow, contentNode);
        bodySec.append(blk);
      };

      addSection(
        '阶段变化与总结',
        ver.sourceType === 'offline' ? '离线规则' : (ver.model.includes('模拟') ? `AI · ${ver.model}` : `AI 模拟 · ${ver.model}`),
        ver.sourceType === 'offline' ? 'ok' : '',
        el('p', '', ver.summary),
      );

      const hiUl = el('ul', 'rcReportList');
      ver.highlights.forEach((h) => hiUl.append(el('li', '', h)));
      addSection('重要发现与训练饮食回顾', '统计结果 + 客观记录', '', hiUl);

      const sugUl = el('ul', 'rcReportList');
      ver.suggestions.forEach((s) => sugUl.append(el('li', '', s)));
      addSection('后续建议（不自动生效）', 'AI 建议（需人工审阅）', 'warn', sugUl);

      // 3. 版本切换与报告管理操作区（后置，不抢占首屏阅读位置）
      const mgmtBox = el('div', 'rcReportMgmt');
      const idx = Math.max(0, rep.versions.findIndex((v) => v.id === ver.id));
      const verBar = el('div', 'rcVerBar');
      const vPill = el('div', 'rcVerPill');
      const prevV = button('', '', () => cycleVersion(app, rep.id, -1));
      prevV.disabled = idx <= 0;
      prevV.setAttribute('aria-label', '上一版本');
      prevV.append(icon('left'));
      const nextV = button('', '', () => cycleVersion(app, rep.id, 1));
      nextV.disabled = idx >= rep.versions.length - 1;
      nextV.setAttribute('aria-label', '下一版本');
      nextV.append(icon('right'));
      const delV = button('', '', () => deleteVersion(app, rep.id, ver.id));
      delV.setAttribute('aria-label', '删除当前版本');
      delV.append(icon('trash'));
      vPill.append(prevV, el('span', '', `版本 ${idx + 1} / ${rep.versions.length}`), nextV, delV);

      const srcBadge = el('span', `tideBadge ${ver.sourceType === 'offline' ? 'ok' : ''}`, ver.sourceType === 'offline' ? '离线规则生成' : `AI 模拟 · ${ver.model}`);
      verBar.append(vPill, srcBadge, el('span', 'secondary', `生成于 ${ver.createdAt.slice(5, 16).replace('T', ' ')}`));

      const modelRow = el('div', 'rcHeadTools');
      modelRow.append(
        buildModelSelect(),
        button('重新生成 AI 新版本', 'tideMiniBtn accent', () => generateReport(app, true, false)),
        button('生成离线规则复盘', 'tideMiniBtn', () => generateReport(app, false, false)),
      );
      if (state.reportKind === 'weekly') {
        modelRow.append(button('判断周度降载', 'tideMiniBtn', () => generateReport(app, true, true)));
      }

      const handoffRow = el('div', 'rcHeroActions');
      handoffRow.append(
        button('进入 AI Coach 深入分析', 'frost', () => {
          const kindLabel = state.reportKind === 'monthly' ? '月报' : '周报';
          app.openAiContextSheet(
            `${rep.periodKey} ${kindLabel}深析`,
            `周期：${rep.periodStart} 至 ${rep.periodEnd}\n版本：${ver.id || 'v1'}（${ver.sourceType === 'offline' ? '离线规则' : ver.model}）\n训练：${m.sessionCount} 次 / ${m.trainMinutes} 分钟\n体重变化：${m.weightDelta ?? '不足'} kg\n疼痛均值：${m.avgPain ?? '未填'}/10\n处方版本：R8`,
            {
              topic: `${rep.periodKey} ${kindLabel}深入解读`,
              dateStart: rep.periodStart,
              dateEnd: rep.periodEnd,
              reportKey: rep.periodKey,
              reportKind: state.reportKind,
              reportVersion: ver.id || 'v1',
              rxVersion: 'R8',
              contexts: { diet: true, training: true, weight: true, goal: true },
              prompt: `请结合 ${rep.periodKey} ${kindLabel}（${rep.periodStart} 至 ${rep.periodEnd}，版本 ${ver.id || 'v1'}）的训练、体重与康复处方 R8 数据，给出深入分析。`,
            },
          );
        }),
        button('提交建议至 Plan Studio 审阅', 'frost', () => openPlanProposalSheet(app, rep, ver)),
        button('查看原始汇总范围', 'link', () => openPeriodContextSheet(app, rep.periodStart, rep.periodEnd)),
        button('演示失败模拟 →', 'link', () => app.openDemoSettingsSheet?.()),
      );

      mgmtBox.append(el('span', 'rcSubLabel', '版本与报告管理（重生成保留历史版本，最多 3 版）'), verBar, modelRow, handoffRow);
      bodySec.append(mgmtBox);
    }
    main.replaceChildren(bodySec);

    // Side col: 历史归档（点击回看对应周期报告）
    const side = document.getElementById('rcSideCol');
    const arcSec = el('section', 'rcSection');
    const aHead = el('div', 'sectionHead');
    const archives = active(state.reports).filter((r) => r.versions && r.versions.length > 0);
    aHead.append(el('h2', '', '历史报告归档'), el('span', 'secondary', `${archives.length} 份`));
    arcSec.append(aHead);

    if (!archives.length) {
      arcSec.append(el('p', 'note', '暂无历史归档报告。'));
    } else {
      archives.forEach((r) => {
        const latestVer = r.versions.find((v) => v.id === r.activeVersionId) || r.versions.at(-1);
        const btn = button('', `row${r.periodKey === key && r.kind === state.reportKind ? ' first' : ''}`, () => {
          state.reportKind = r.kind;
          if (r.kind === 'monthly') state.reportMonthAnchor = r.periodKey;
          else state.reportWeekAnchor = r.periodKey;
          app.renderAll();
        });
        const b = el('span');
        b.append(
          el('strong', '', `${r.kind === 'monthly' ? '月报' : '周报'} · ${r.periodKey}`),
          el('small', '', `${r.periodStart} 至 ${r.periodEnd} · ${r.versions.length} 个版本 · ${latestVer?.sourceType === 'offline' ? '离线规则' : latestVer?.model}`),
        );
        btn.append(icon('note', `emblem ${r.kind === 'monthly' ? 'teal' : 'blue'}`), b, icon('right', 'trail'));
        arcSec.append(btn);
      });
    }
    side.replaceChildren(arcSec);
  }

  function generateReport(app, useAi, isDeload) {
    const { state, nextId, notify: ntf, renderAll } = app;
    const key = state.reportKind === 'monthly' ? state.reportMonthAnchor : state.reportWeekAnchor;
    const pMeta = currentPeriodMeta(state.reportKind, key);

    if (useAi && state.aiConfig.reportSimulateError) {
      app.state.lastReportError = '模拟请求超时或模型返回异常，现有报告与旧版本保持完整未改动。';
      ntf('AI 报告生成失败，已保留原报告');
      renderAll();
      return;
    }
    app.state.lastReportError = '';

    let rep = state.reports.find((r) => !r.deleted && r.kind === state.reportKind && r.periodKey === key);
    if (!rep) {
      rep = {
        id: nextId('rep'),
        kind: state.reportKind,
        periodKey: key,
        periodStart: pMeta.start,
        periodEnd: pMeta.end,
        activeVersionId: '',
        deleted: false,
        versions: [],
      };
      state.reports.unshift(rep);
    }

    const { coverage, metrics } = computeLiveRangeMetrics(app, pMeta.start, pMeta.end);
    const taskKey = state.reportKind === 'monthly' ? 'report.weight.monthly' : 'report.weight.weekly';
    const modelName = useAi ? (state.aiConfig.taskModels[taskKey] || 'Gemini 2.5 Pro (模拟)') : 'offline';
    const verId = nextId('ver');

    let summaryText;
    if (coverage.isInsufficient) {
      summaryText = `${key} 有效数据覆盖不足（体重 ${coverage.weightDays} 次、饮食 ${coverage.dietDays} 天、训练 ${coverage.trainingSessions} 次），无法形成可靠趋势结论。`;
    } else if (isDeload) {
      summaryText = `降载评估（${key}）：周期累计 ${metrics.sessionCount} 次训练（${metrics.trainMinutes} 分钟），疼痛均值 ${metrics.avgPain ?? '未填'}/10。若连续升高或 ≥4/10 建议下调 20% 容量；此评估不自动改动处方。`;
    } else if (useAi) {
      summaryText = `AI 复盘（本地模拟 · ${key}）：统计 ${metrics.sessionCount} 次去重训练（${metrics.trainMinutes} 分钟），有效日均摄入 ${metrics.avgKcal ?? '未录'} kcal，体重变化 ${metrics.weightDelta != null ? `${metrics.weightDelta} kg` : '样本不足'}。`;
    } else {
      summaryText = `离线规则复盘（${key}）：严格汇总已记录数据——训练 ${metrics.sessionCount} 次（${metrics.trainMinutes} 分钟），体重 ${metrics.weightDelta != null ? `${metrics.weightDelta > 0 ? '+' : ''}${metrics.weightDelta} kg` : '样本不足'}，未对缺失日做插值。`;
    }

    const ver = {
      id: verId,
      sourceType: useAi ? 'ai-sim' : 'offline',
      model: modelName,
      createdAt: new Date().toISOString(),
      snapshotFingerprint: computeSnapshotFingerprint(app, pMeta.start, pMeta.end),
      coverage,
      metrics,
      summary: summaryText,
      highlights: [
        `覆盖天数：体重 ${coverage.weightDays} 次 · 饮食 ${coverage.dietDays} 天 · 训练 ${coverage.trainingSessions} 次`,
        metrics.avgPain != null ? `已填康复疼痛均值 ${metrics.avgPain}/10（未填项未计入 0）` : '本周期无已填疼痛分值',
      ],
      suggestions: [
        isDeload ? '若计划微调动作剂量，请进入 Plan Studio 审阅确认，不自动覆盖 R8 处方' : '保持每周稳定记录频率以便连续观察趋势',
      ],
    };

    rep.versions = [...rep.versions, ver].slice(-3); // 保留最多 3 个版本，不覆盖旧版本
    rep.activeVersionId = verId;
    renderAll();
    ntf(`已为 ${key} 追加第 ${rep.versions.length} 个版本`);
  }

  function cycleVersion(app, repId, delta) {
    const rep = app.state.reports.find((r) => r.id === repId);
    if (!rep || !rep.versions.length) return;
    const idx = Math.max(0, rep.versions.findIndex((v) => v.id === rep.activeVersionId));
    const nextIdx = Math.max(0, Math.min(rep.versions.length - 1, idx + delta));
    rep.activeVersionId = rep.versions[nextIdx].id;
    app.renderAll();
  }

  function deleteVersion(app, repId, verId) {
    const rep = app.state.reports.find((r) => r.id === repId);
    if (!rep) return;
    const idx = rep.versions.findIndex((v) => v.id === verId);
    if (idx < 0) return;
    rep.versions.splice(idx, 1);
    if (!rep.versions.length) {
      rep.deleted = true;
      rep.activeVersionId = '';
    } else {
      const next = rep.versions[Math.min(idx, rep.versions.length - 1)];
      rep.activeVersionId = next.id;
    }
    app.renderAll();
    notify('已删除当前版本（其他版本保持完整）');
  }

  function openPlanProposalSheet(app, rep, ver) {
    const { sheet: sh } = app;
    const root = el('div', 'tideForm');
    const guard = el('div', 'tideStrip warn');
    guard.append(icon('shield'));
    const gb = el('div', 'tideStripBody');
    gb.append(
      el('strong', '', '严格保护：不直接改写训练计划或康复处方'),
      el('small', '', '所有 AI 调整建议仅生成只读 ChangeSet 草案，需进入 Plan Studio 人工审阅并批准后才会写入未来计划。'),
    );
    guard.append(gb);

    const blk = el('div', 'rcReportBlock');
    blk.append(
      el('h4', '', `来自 ${rep.periodKey} 的建议草案`),
      el('p', '', ver.suggestions[0] || '维持当前负荷与观察中动作剂量。'),
    );
    root.append(guard, blk, sh.action('前往 Plan Studio 审阅建议 →', () => {
      window.TideShell?.planProposalQueue?.enqueue?.({
        source: 'records',
        title: `阶段复盘建议（${rep.periodKey}）`,
        currentPlan: '当前周计划基准',
        suggestedPlan: ver.suggestions[0] || '维持当前负荷与观察中动作剂量。',
        reason: `源自 Records ${rep.periodKey} 阶段复盘`,
      });
      location.href = 'plan-studio.html?from=records&view=review';
    }));
    sh.present('Plan Studio 变更审阅入口', root);
  }

  function openPeriodContextSheet(app, start, end) {
    const { state, active, sheet: sh, makeLedger } = app;
    const fCount = active(state.foods).filter((f) => f.date >= start && f.date <= end).length;
    const wCount = active(state.weights).filter((w) => w.date >= start && w.date <= end).length;
    const tCount = app.dedupeSessions(app.allSessions().filter((s) => s.date >= start && s.date <= end)).length;
    const rCount = active(state.rehabFeedbacks).filter((r) => r.date >= start && r.date <= end).length;
    const root = el('div', 'tideForm');
    root.append(
      sh.note('仅将周期内实际已记录的数据纳入统计（跨目标共享训练时长只计一次），空白日期保持未记录状态。'),
      makeLedger([
        { label: '饮食明细', value: `${fCount} 条` },
        { label: '体重测量', value: `${wCount} 条` },
        { label: '训练与反馈', value: `${tCount + rCount} 条` },
      ], 3),
    );
    sh.present(`聚合口径 · ${start} 至 ${end}`, root);
  }

  window.RecordsReports = {
    render,
    computeLiveRangeMetrics,
    computeSnapshotFingerprint,
    syncSeededFingerprints,
  };
})();
