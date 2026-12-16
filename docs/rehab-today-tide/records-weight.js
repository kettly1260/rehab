/* Tide Records 体重模块（Weight）：
   - 极简克制的核心数据（最新体重、变化与目标对照、BMI 仅在有身高时计算、增减结合用户目标客观表达）
   - 长期趋势图（7天/30天/90天/1年/全部 + 记录/周均/月均粒度 + 真实时间间距 + 缩放平移 + 诚实单点/空态）
   - 独立历史记录账本（周/月/年/全部周期翻页、分组折叠、新增/删除与 5 秒撤销；不冒充生产编辑能力）
   - 简洁体重录入抽屉 + 小米体重秤实验门禁（未启用时仅作说明，启用后模拟读取成功/不支持/失败与手动替代） */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;
  const { TODAY, addDays, parseDay } = window.RecordsFixtures;
  const { buildTimeLinePlot, shortDay } = window.RecordsCharts;

  function rangeStartKey(range) {
    if (range === 'week') return addDays(TODAY, -6);
    if (range === 'month') return addDays(TODAY, -29);
    if (range === 'quarter') return addDays(TODAY, -89);
    if (range === 'year') return addDays(TODAY, -364);
    return '1900-01-01';
  }

  function granularityOptionsForRange(range) {
    return range === 'year' || range === 'all' ? ['record', 'week', 'month'] : ['record'];
  }

  function defaultGranularityForRange(range) {
    if (range === 'year') return 'week';
    if (range === 'all') return 'month';
    return 'record';
  }

  function aggregateWeights(points, granularity) {
    if (granularity === 'record' || points.length <= 1) {
      return points.map((p) => ({
        ...p,
        sourceLabel: p.source === 'mi-scale' ? '蓝牙秤测量' : '原始测量',
      }));
    }
    const buckets = new Map();
    points.forEach((p) => {
      let key;
      if (granularity === 'month') {
        key = p.date.slice(0, 7);
      } else {
        const d = parseDay(p.date);
        const dow = (d.getDay() + 6) % 7;
        key = addDays(p.date, -dow);
      }
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(p);
    });
    return [...buckets.entries()].map(([k, list]) => {
      const avg = list.reduce((s, x) => s + x.weight, 0) / list.length;
      return {
        id: `agg-${k}`,
        date: list.at(-1).date,
        label: granularity === 'month' ? `${k} 月均` : `${shortDay(k)} 周均`,
        weight: Number(avg.toFixed(2)),
        sourceLabel: granularity === 'month' ? `月均值（${list.length} 次）` : `周均值（${list.length} 次）`,
        note: `共 ${list.length} 次测量平均`,
      };
    });
  }

  function weightDeltaTone(delta, app) {
    // 不统一用绿/红判断体重增减好坏，结合用户实际目标表达
    const goalType = app.state.dietGoalType;
    const goalKg = app.state.goalWeightKg;
    const curKg = app.latestWeight()?.weight;
    if (Math.abs(delta) < 0.05) return { text: '基本持平', cls: '' };
    if (goalType === 'gain' || (goalKg && curKg && goalKg > curKg + 0.5)) {
      return { text: delta > 0 ? '符合增重方向' : '轻微回落', cls: delta > 0 ? 'is-pos' : '' };
    }
    if (goalType === 'loss' || (goalKg && curKg && goalKg < curKg - 0.5)) {
      return { text: delta < 0 ? '符合减重方向' : '小幅回升', cls: delta < 0 ? 'is-pos' : '' };
    }
    return { text: delta < 0 ? '较前期下降' : '较前期上升', cls: '' };
  }

  function weightAnalysis(points, app) {
    if (points.length < 2) {
      return { avgText: '--', trend: '样本不足（需 ≥2 条）', deltaText: '--', cls: '' };
    }
    const first = points[0];
    const last = points.at(-1);
    const delta = last.weight - first.weight;
    const days = Math.max(1, Math.round((parseDay(last.date) - parseDay(first.date)) / 86400000));
    const perDay = delta / days;
    const tone = weightDeltaTone(delta, app);
    return {
      avgText: `${perDay > 0 ? '+' : ''}${perDay.toFixed(3)} kg/天`,
      trend: tone.text,
      deltaText: `${delta > 0 ? '+' : ''}${delta.toFixed(2)} kg`,
      cls: tone.cls,
    };
  }

  function weightRecordWindow(all, range, shift) {
    if (range === 'all') return { label: '全部测量记录', items: all };
    if (range === 'year') {
      const yr = String(2026 + shift);
      return { label: `${yr} 年`, items: all.filter((w) => w.date.startsWith(yr)) };
    }
    if (range === 'month') {
      const d = new Date(2026, 11 + shift, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return { label: `${d.getFullYear()}年${d.getMonth() + 1}月`, items: all.filter((w) => w.date.startsWith(ym)) };
    }
    const start = addDays(TODAY, -6 + shift * 7);
    const end = addDays(TODAY, shift * 7);
    return { label: `${shortDay(start)} – ${shortDay(end)}`, items: all.filter((w) => w.date >= start && w.date <= end) };
  }

  function render(app) {
    const { state, sortedWeights, bmiMeta, makeLedger, makePeriodPill, softDeleteWithUndo } = app;
    const all = sortedWeights();
    const cur = all.at(-1) || null;
    const prev = all.length >= 2 ? all.at(-2) : null;
    const delta = cur && prev ? cur.weight - prev.weight : null;
    const bmi = cur && state.heightCm ? bmiMeta(cur.weight, state.heightCm) : null;

    const startKey = rangeStartKey(state.weightTrendRange);
    const ranged = all.filter((w) => w.date >= startKey);
    const allowedGrans = granularityOptionsForRange(state.weightTrendRange);
    if (!allowedGrans.includes(state.weightGranularity)) {
      state.weightGranularity = defaultGranularityForRange(state.weightTrendRange);
    }
    const displayed = aggregateWeights(ranged, state.weightGranularity);
    const analysis = weightAnalysis(displayed, app);

    const hero = document.getElementById('rcHero');
    const head = el('div', 'rcHeroHead');
    const left = el('div');
    left.append(el('span', 'rcHeroKicker', state.heightCm ? `体重与长期趋势 · 身高 ${state.heightCm} cm` : '体重与长期趋势 · 未设身高'));

    const numRow = el('div', 'rcHeroNumRow');
    numRow.append(el('h1', 'rcBigNum', cur ? cur.weight.toFixed(2) : '未记录'), el('span', 'rcUnit', cur ? 'kg' : ''));
    const subCopy = !cur
      ? '暂无体重测量记录，点击下方录入'
      : delta == null
        ? `${cur.date} · 首次记录（仅 1 条样本）`
        : `${cur.date} · 较上次 ${delta > 0 ? '+' : ''}${delta.toFixed(2)} kg${cur.source === 'mi-scale' ? ' · 小米体重秤' : ''}`;
    left.append(numRow, el('p', 'rcHeroSub', subCopy));
    head.append(left);

    const ledgerCells = [
      {
        label: 'BMI 指数',
        value: bmi ? bmi.val.toFixed(1) : '--',
        sub: bmi ? bmi.label : state.heightCm ? '待记录体重' : '未设身高',
        cls: bmi?.cls === 'ok' ? 'is-pos' : '',
      },
      {
        label: '区间变化',
        value: analysis.deltaText,
        sub: analysis.trend,
        cls: analysis.cls,
      },
      {
        label: state.goalWeightKg != null ? '目标体重' : '日均速率',
        value: state.goalWeightKg != null ? `${state.goalWeightKg.toFixed(1)} kg` : analysis.avgText,
        sub: state.goalWeightKg != null
          ? (cur ? `还差 ${(cur.weight - state.goalWeightKg).toFixed(1)} kg` : '已设置目标')
          : '未设目标体重',
      },
    ];

    // 最新体重与变化（紧缩头部，让体重趋势直接占据首屏重心）
    const acts = el('div', 'rcHeroActions');
    const addW = button('', 'primary', () => openWeightSheet(app, false));
    addW.append(icon('scale'), el('span', '', '记录体重'));
    acts.append(addW);

    if (state.experiments.miScaleBle) {
      const bleBtn = button('', 'frost', () => openWeightSheet(app, true));
      bleBtn.append(icon('bluetooth'), el('span', '', '蓝牙秤读取'));
      acts.append(bleBtn);
    }
    const repBtn = button('', 'frost', () => {
      state.reportKind = 'weekly';
      app.switchLens('reports');
    });
    repBtn.append(icon('note'), el('span', '', '体重周期报告'));
    const aiWeightBtn = button('', 'frost', () => {
      const startDate = ranged[0]?.date || TODAY;
      const endDate = ranged.at(-1)?.date || TODAY;
      app.openAiContextSheet(
        '体重变化趋势分析',
        `趋势范围：${state.weightTrendRange}（${startDate} 至 ${endDate}，共 ${ranged.length} 条记录）\n区间变化：${analysis.deltaText}（${analysis.trend}）`,
        {
          topic: '体重变化趋势分析',
          dateStart: startDate,
          dateEnd: endDate,
          contexts: { diet: true, training: false, weight: true, goal: true },
          prompt: `请分析我在 ${startDate} 至 ${endDate} 期间（共 ${ranged.length} 条测量，区间变化 ${analysis.deltaText}）的体重变化趋势与平台期原因。`,
        },
      );
    });
    aiWeightBtn.append(icon('spark'), el('span', '', '问 AI 体重趋势'));
    acts.append(repBtn, aiWeightBtn);

    hero.replaceChildren(head, acts);

    // Main col: 1. 趋势图 -> 2. 阶段指标与健康参考
    const main = document.getElementById('rcMainCol');
    const trendSec = el('section', 'rcSection');
    const tHead = el('div', 'sectionHead');
    tHead.append(el('h2', '', '体重变化趋势'), el('span', 'secondary', `当前范围 ${ranged.length} 条测量`));

    const rangeRow = el('div', 'rcHeadTools');
    const rangeChips = el('div', 'tideChips scroll');
    [['week', '7天'], ['month', '30天'], ['quarter', '90天'], ['year', '1年'], ['all', '全部']].forEach(([k, label]) => {
      const c = button(label, 'tideChip', () => {
        state.weightTrendRange = k;
        state.weightGranularity = defaultGranularityForRange(k);
        state.selectedTrendPointIdx = null;
        app.renderAll();
      });
      c.setAttribute('aria-pressed', String(state.weightTrendRange === k));
      rangeChips.append(c);
    });
    rangeRow.append(rangeChips);

    if (allowedGrans.length > 1) {
      const granLabels = { record: '记录', week: '周均', month: '月均' };
      const granPill = makePeriodPill(
        allowedGrans.map((g) => [g, granLabels[g]]),
        state.weightGranularity,
        (v) => {
          state.weightGranularity = v;
          state.selectedTrendPointIdx = null;
          app.renderAll();
        },
      );
      rangeRow.append(granPill);
    }

    const pts = displayed.map((p) => ({
      date: p.date,
      label: p.label || p.date,
      value: p.weight,
      display: `${p.weight.toFixed(2)} kg`,
      sourceLabel: p.sourceLabel,
      sub: p.note || '',
    }));

    const granTitle = state.weightGranularity === 'month' ? '月均值趋势' : state.weightGranularity === 'week' ? '周均值趋势' : '原始测量轨迹';
    const plot = buildTimeLinePlot({
      title: `体重趋势（${granTitle}）`,
      points: pts,
      unit: ' kg',
      goal: state.goalWeightKg,
      goalLabel: '目标',
      primaryLabel: state.weightGranularity === 'record' ? '测量体重' : '周期均值',
      minSpan: 2.0,
      gapBreakDays: state.weightGranularity === 'record' ? 5 : null,
      granularityNote: state.weightGranularity === 'record'
        ? '按真实日期间隔排布，未测量日期不补齐'
        : `按${state.weightGranularity === 'week' ? '周一为始周均值' : '自然月均值'}聚合`,
      selectedIndex: state.selectedTrendPointIdx,
      onSelect: (i) => { state.selectedTrendPointIdx = i; },
    });

    trendSec.append(tHead, rangeRow, plot);

    // 阶段指标后移至趋势图之后
    const statsSec = el('section', 'rcSection');
    const stHead = el('div', 'sectionHead');
    stHead.append(el('h2', '', '阶段指标与参考'));
    if (!state.heightCm || state.goalWeightKg == null) {
      stHead.append(button('在档案补充身高/目标 →', 'link', () => window.TideShell.openModulePreview('profile')));
    }
    statsSec.append(stHead, makeLedger(ledgerCells, 3));
    main.replaceChildren(trendSec, statsSec);

    // Side col: 独立周期体重历史账本
    const side = document.getElementById('rcSideCol');
    const recSec = el('section', 'rcSection');
    const rHead = el('div', 'sectionHead');
    rHead.append(el('h2', '', '体重记录账本'), button('+ 记录', 'link', () => openWeightSheet(app, false)));

    const recRange = el('div', 'tideChips scroll');
    [['week', '周'], ['month', '月'], ['year', '年'], ['all', '全部']].forEach(([k, label]) => {
      const c = button(label, 'tideChip', () => {
        state.weightRecordRange = k;
        state.weightRecordShift = 0;
        state.weightShowAllOld = false;
        app.renderAll();
      });
      c.setAttribute('aria-pressed', String(state.weightRecordRange === k));
      recRange.append(c);
    });

    const periodInfo = weightRecordWindow(all, state.weightRecordRange, state.weightRecordShift);
    const navBar = el('div', 'rcCalBar');
    const prevBtn = button('', 'rcIconBtn', () => { state.weightRecordShift -= 1; app.renderAll(); });
    prevBtn.setAttribute('aria-label', '上一周期');
    prevBtn.disabled = state.weightRecordRange === 'all';
    prevBtn.append(icon('left'));
    const nextBtn = button('', 'rcIconBtn', () => { state.weightRecordShift = Math.min(0, state.weightRecordShift + 1); app.renderAll(); });
    nextBtn.setAttribute('aria-label', '下一周期');
    nextBtn.disabled = state.weightRecordRange === 'all' || state.weightRecordShift >= 0;
    nextBtn.append(icon('right'));
    navBar.append(prevBtn, el('strong', '', `${periodInfo.label}（${periodInfo.items.length} 条）`), nextBtn);

    const listEl = el('div');
    const descItems = periodInfo.items.slice().reverse();
    if (!descItems.length) {
      listEl.append(el('p', 'note', '该周期暂无体重测量记录。'));
    } else {
      const renderRow = (w) => {
        const row = el('div', 'rcSpineItem');
        const dc = el('div', 'rcSpineDotCol');
        dc.append(el('i', 'rcSpineDot weight'));
        const body = el('div', 'rcItemBody');
        const tr = el('div', 'rcItemTitleRow');
        tr.append(el('strong', '', `${w.weight.toFixed(2)} kg`));
        if (w.source === 'mi-scale') tr.append(el('span', 'tideBadge', '小米体重秤'));
        body.append(tr, el('span', 'rcItemMeta', `${w.date}${w.impedance ? ` · 阻抗 ${w.impedance}Ω` : ''}${w.note ? ` · ${w.note}` : ''}`));
        const right = el('div', 'rcItemRight');
        const del = button('', 'rcIconBtn danger', () => softDeleteWithUndo(state.weights, w.id, `${w.date} ${w.weight.toFixed(2)}kg`));
        del.setAttribute('aria-label', `删除 ${w.date} 体重`);
        del.append(icon('trash'));
        right.append(del);
        row.append(dc, body, right);
        return row;
      };

      const isGroupedRange = state.weightRecordRange === 'year' || state.weightRecordRange === 'all';
      const recentSlice = isGroupedRange ? [] : descItems.slice(0, 3);
      const olderSlice = isGroupedRange ? descItems : descItems.slice(3);

      recentSlice.forEach((w) => listEl.append(renderRow(w)));

      if (olderSlice.length) {
        const byMonth = new Map();
        olderSlice.forEach((w) => {
          const ym = w.date.slice(0, 7);
          if (!byMonth.has(ym)) byMonth.set(ym, []);
          byMonth.get(ym).push(w);
        });
        const monthKeys = [...byMonth.keys()].sort((a, b) => b.localeCompare(a));
        const visibleMonths = state.weightShowAllOld ? monthKeys : monthKeys.slice(0, 4);
        visibleMonths.forEach((ym, idx) => {
          const mItems = byMonth.get(ym);
          const det = el('details', 'rcFold');
          det.open = isGroupedRange && idx === 0;
          const summ = el('summary');
          summ.append(el('span', '', `${ym.slice(0, 4)}年${Number(ym.slice(5, 7))}月`), el('small', '', `${mItems.length} 条记录`));
          const mBody = el('div', 'rcFoldBody');
          mItems.forEach((w) => mBody.append(renderRow(w)));
          det.append(summ, mBody);
          listEl.append(det);
        });
        if (!state.weightShowAllOld && monthKeys.length > 4) {
          listEl.append(button(`展开全部 ${monthKeys.length} 个月份历史`, 'more', () => {
            state.weightShowAllOld = true;
            app.renderAll();
          }));
        }
      }
    }

    const scopeNote = el('p', 'note', '生产当前支持体重的新增、删除与撤销；暂不提供单条历史记录行内修改，若需纠偏可删除后按原日期重新录入。');
    recSec.append(rHead, recRange, navBar, listEl, scopeNote);
    side.replaceChildren(recSec);
  }

  function openWeightSheet(app, startWithBle = false) {
    const { state, bmiMeta, notify: ntf, sheet: sh, nextId, renderAll } = app;
    const root = el('div', 'tideForm');

    const dInp = el('input', 'tideInput');
    dInp.type = 'date';
    dInp.value = state.selectedDate || TODAY;

    const wInp = el('input', 'tideInput');
    wInp.type = 'number';
    wInp.step = '0.05';
    wInp.inputMode = 'decimal';
    wInp.placeholder = '例如 64.05';

    const nInp = el('input', 'tideInput');
    nInp.placeholder = '备注（如：晨起空腹）';

    let bleSource = null;
    const bmiLive = el('p', 'note', state.heightCm
      ? `当前身高 ${state.heightCm} cm · 填入体重后自动计算 BMI`
      : '未设置身高 · 保存体重时仅记录数值，暂不换算 BMI（可在档案补充身高）');

    function updateBmi() {
      const kg = Number(wInp.value || 0);
      if (!state.heightCm) {
        bmiLive.textContent = kg > 0 ? '未设置身高，暂不计算 BMI' : '未设置身高 · 填入体重后直接保存';
        return;
      }
      const meta = bmiMeta(kg, state.heightCm);
      bmiLive.textContent = meta ? `预计 BMI：${meta.val.toFixed(1)}（${meta.label}）` : '请输入有效体重（kg）';
    }
    wInp.oninput = updateBmi;

    // 小米体重秤实验门禁区
    const bleBox = el('div', 'rcDraftCard');
    function paintBleBox(statusMsg = '', statusTone = '') {
      bleBox.replaceChildren();
      if (!state.experiments.miScaleBle) {
        const top = el('div', 'rcVerBar');
        top.append(el('strong', '', '小米体重秤蓝牙读取'), el('span', 'tideBadge', '实验功能未启用'));
        const hint = el('p', 'note', '当前实验开关已关闭，不展示可用硬件连接（生产需在「我的 → 实验功能」开启且仅限支持 Web Bluetooth 的浏览器）。');
        const enableDemo = button('开启蓝牙秤实验演示', 'tideMiniBtn', () => {
          state.experiments.miScaleBle = true;
          paintBleBox();
          app.renderAll();
        });
        bleBox.append(top, hint, enableDemo);
        return;
      }

      const top = el('div', 'rcVerBar');
      top.append(el('strong', '', '小米体重秤蓝牙读取（实验）'), el('span', 'tideBadge ok', '实验已启用 · 原型模拟'));
      const simSel = el('select', 'tideSelect');
      [
        ['success', '模拟结果：读取成功（64.05 kg · 阻抗 482 Ω）'],
        ['unsupported', '模拟结果：当前浏览器不支持 Web Bluetooth'],
        ['fail', '模拟结果：扫描超时 / 读取失败'],
      ].forEach(([val, lbl]) => {
        const opt = el('option', '', lbl);
        opt.value = val;
        opt.selected = state.bleSimOutcome === val;
        simSel.append(opt);
      });
      simSel.onchange = () => { state.bleSimOutcome = simSel.value; };

      const bleStatus = el('p', `note${statusTone ? ` ${statusTone}` : ''}`, statusMsg || '点击下方按钮模拟连接并等待稳定读数（不调用真实蓝牙硬件）。');
      const scanBtn = button('', 'frost', () => {
        bleStatus.textContent = '正在等待上秤并接收蓝牙广播（30s 超时演示）…';
        setTimeout(() => {
          if (state.bleSimOutcome === 'unsupported') {
            bleSource = null;
            bleStatus.textContent = '读取受阻：当前环境不支持 Web Bluetooth 或非安全上下文，请直接使用下方手动录入。';
            ntf('当前环境不支持蓝牙读取，已切换手动录入');
            wInp.focus();
            return;
          }
          if (state.bleSimOutcome === 'fail') {
            bleSource = null;
            bleStatus.textContent = '读取失败：未在 30 秒内检测到稳定体重信号，请检查体重秤或直接手动录入。';
            ntf('蓝牙读取失败，可直接使用手动录入');
            wInp.focus();
            return;
          }
          bleSource = { impedance: 482, sourceId: `ms-${dInp.value || TODAY}-demo` };
          wInp.value = '64.05';
          nInp.value = '小米体重秤蓝牙同步（演示）';
          updateBmi();
          bleStatus.textContent = '读取成功：64.05 kg · 体脂阻抗 482 Ω（已填入下方，请核对后保存）。';
          ntf('模拟蓝牙读数已填入：64.05 kg');
        }, 220);
      });
      scanBtn.append(icon('bluetooth'), el('span', '', '开始读取体重秤'));

      const offLink = button('关闭实验开关', 'link', () => {
        state.experiments.miScaleBle = false;
        bleSource = null;
        paintBleBox();
        app.renderAll();
      });
      bleBox.append(top, simSel, bleStatus, scanBtn, offLink);
    }

    paintBleBox();
    if (startWithBle && state.experiments.miScaleBle) {
      bleBox.querySelector('button.frost')?.click();
    }

    const g2 = el('div', 'tideGrid2');
    const mk = (lbl, node) => { const lb = el('label', 'tideField'); lb.append(lbl, node); return lb; };
    g2.append(mk('测量日期', dInp), mk('体重 (kg)', wInp));

    root.append(g2, mk('备注（选填）', nInp), bmiLive, bleBox, sh.action('保存体重记录', () => {
      const kg = Number(wInp.value || 0);
      if (kg <= 0 || kg > 400) {
        ntf('请输入有效体重数值（kg）');
        return;
      }
      const rec = {
        id: nextId('wt'),
        date: dInp.value || TODAY,
        time: '17:30',
        weight: Number(kg.toFixed(2)),
        note: nInp.value.trim(),
        source: bleSource ? 'mi-scale' : 'manual',
        sourceId: bleSource?.sourceId,
        impedance: bleSource?.impedance,
        deleted: false,
      };
      state.weights.push(rec);
      sh.dismiss(`已保存 ${rec.date} 体重 ${rec.weight.toFixed(2)} kg`);
      renderAll();
    }));
    sh.present('记录体重', root);
  }

  window.RecordsWeight = {
    render,
    openWeightSheet,
    aggregateWeights,
    weightAnalysis,
    weightRecordWindow,
    rangeStartKey,
  };
})();
