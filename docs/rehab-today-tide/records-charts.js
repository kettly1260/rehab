/* Tide Records 统一 SVG 图表模块：真实时间间距、非手势缩放/平移、非颜色语义编码、诚实空态与单点保护。
   所有颜色均来自 records.css 中基于 RehabPalette.tokens() 定义的 --rc-chart-* 集中变量。 */
(() => {
  'use strict';

  const { el, button, icon } = window.TideShell;
  const svgNS = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs = {}, text = '') {
    const node = document.createElementNS(svgNS, tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
    if (text) node.textContent = text;
    return node;
  }

  function parseTs(dateStr) {
    if (!dateStr) return 0;
    const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return 0;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0).getTime();
  }

  function shortDay(dateStr) {
    if (!dateStr || dateStr.length < 10) return String(dateStr || '');
    return `${Number(dateStr.slice(5, 7))}/${Number(dateStr.slice(8, 10))}`;
  }

  /**
   * 真实时间间距折线图（支持缩放窗口、平移、单点诚实态、缺失间隔标记、无手势替代控件）
   */
  function buildTimeLinePlot({
    title,
    points = [],
    unit = '',
    goal = null,
    goalLabel = '目标',
    secondary = null,
    secondaryLabel = '',
    primaryLabel = '主序列',
    minSpan = 1.6,
    gapBreakDays = null,
    emptyText = '该时间范围暂无测量记录',
    singlePointText = '仅 1 条记录，新增至少 2 个不同日期测量后显示连续趋势',
    granularityNote = '',
    enableZoom = true,
    onSelect = null,
    selectedIndex = null,
  }) {
    const box = el('div', 'rcPlotBox');
    const meta = el('div', 'rcPlotMeta');
    const titleWrap = el('div', 'rcPlotTitleCol');
    titleWrap.append(el('span', 'rcPlotTitle', title));
    if (granularityNote) titleWrap.append(el('small', 'rcPlotSub', granularityNote));
    const readoutEl = el('div', 'rcPlotReadoutGlass');
    meta.append(titleWrap, readoutEl);
    box.append(meta);

    if (!points.length) {
      readoutEl.textContent = '0 条记录';
      box.append(el('p', 'rcEmptyChartNote', emptyText));
      return box;
    }

    // 按时间顺序规范化数据点
    const norm = points.map((p, idx) => ({
      ...p,
      _origIdx: idx,
      _ts: p.ts ?? parseTs(p.date),
    })).sort((a, b) => a._ts - b._ts);

    let viewStart = 0;
    let viewEnd = 1;
    let activeOrigIdx = selectedIndex != null && norm.some((p) => p._origIdx === selectedIndex)
      ? selectedIndex
      : norm.at(-1)._origIdx;

    const chartCanvasWrap = el('div', 'rcPlotCanvasWrap');
    const toolbar = el('div', 'rcPlotToolbar');
    const legendRow = el('div', 'rcPlotLegend');

    // 图例：非纯颜色编码（实线+圆点 / 虚线+菱形 / 点线目标）
    const pLeg = el('span', 'rcLegItem');
    pLeg.append(el('i', 'rcLegLine solid'), el('span', '', primaryLabel));
    legendRow.append(pLeg);
    if (secondary?.length && secondaryLabel) {
      const sLeg = el('span', 'rcLegItem');
      sLeg.append(el('i', 'rcLegLine dashed'), el('span', '', secondaryLabel));
      legendRow.append(sLeg);
    }
    if (goal != null) {
      const gLeg = el('span', 'rcLegItem');
      gLeg.append(el('i', 'rcLegLine goal'), el('span', '', `${goalLabel} ${goal}${unit}`));
      legendRow.append(gLeg);
    }

    function updateReadout(pt) {
      const sourceText = pt.sourceLabel ? ` · ${pt.sourceLabel}` : '';
      readoutEl.replaceChildren(
        el('strong', '', pt.display || `${pt.value}${unit}`),
        el('small', '', `${pt.label || pt.date}${sourceText}`),
      );
      readoutEl.title = pt.sub ? `${pt.label || pt.date}${sourceText} · ${pt.sub}` : '';
    }

    function renderSvg() {
      const minTsAll = norm[0]._ts;
      const maxTsAll = norm.at(-1)._ts;
      const spanTsAll = Math.max(86400000, maxTsAll - minTsAll);
      const wStartTs = minTsAll + spanTsAll * viewStart;
      const wEndTs = minTsAll + spanTsAll * viewEnd;
      const visible = norm.filter((p) => p._ts >= wStartTs - 1 && p._ts <= wEndTs + 1);
      const pts = visible.length ? visible : norm;

      const W = 360;
      const H = 148;
      const padL = 38;
      const padR = 14;
      const padT = 12;
      const padB = 24;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;

      const vals = pts.map((p) => p.value);
      if (goal != null) vals.push(goal);
      if (secondary?.length) {
        pts.forEach((p) => {
          const sv = secondary[p._origIdx]?.value;
          if (sv != null) vals.push(sv);
        });
      }
      let minV = Math.min(...vals);
      let maxV = Math.max(...vals);
      if (maxV - minV < minSpan) {
        const mid = (maxV + minV) / 2;
        minV = mid - minSpan / 2;
        maxV = mid + minSpan / 2;
      } else {
        const pad = (maxV - minV) * 0.14;
        minV -= pad;
        maxV += pad;
      }

      const wSpan = Math.max(86400000, (pts.length > 1 ? wEndTs - wStartTs : 86400000));
      const toX = (ts) => (pts.length <= 1 ? padL + plotW / 2 : padL + ((ts - wStartTs) / wSpan) * plotW);
      const toY = (v) => padT + plotH - ((v - minV) / (maxV - minV)) * plotH;

      const svg = svgEl('svg', {
        class: 'rcPlotSvg',
        viewBox: `0 0 ${W} ${H}`,
        role: 'img',
        'aria-label': `${title}，共 ${norm.length} 条记录`,
      });

      const defs = svgEl('defs');
      const gradId = `rcG-${Math.random().toString(36).slice(2, 7)}`;
      const lg = svgEl('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '0', y2: '1' });
      lg.append(
        svgEl('stop', { offset: '0%', 'stop-color': 'var(--rc-chart-area-top)', 'stop-opacity': '0.24' }),
        svgEl('stop', { offset: '100%', 'stop-color': 'var(--rc-chart-area-bottom)', 'stop-opacity': '0.01' }),
      );
      defs.append(lg);
      svg.append(defs);

      // Y 轴网格与清晰标签
      const grid = svgEl('g', { class: 'rcPlotGrid' });
      for (let i = 0; i < 4; i += 1) {
        const y = padT + (plotH * i) / 3;
        const val = maxV - ((maxV - minV) * i) / 3;
        const txt = Math.abs(maxV - minV) >= 12 ? String(Math.round(val)) : val.toFixed(1);
        grid.append(
          svgEl('line', { x1: padL, x2: W - padR, y1: y.toFixed(1), y2: y.toFixed(1) }),
          svgEl('text', { x: padL - 6, y: (y + 3.5).toFixed(1), 'text-anchor': 'end' }, txt),
        );
      }

      // X 轴时间刻度（基于真实时间戳）
      if (pts.length === 1) {
        grid.append(svgEl('text', { x: toX(pts[0]._ts).toFixed(1), y: H - 6, 'text-anchor': 'middle' }, pts[0].short || shortDay(pts[0].date)));
      } else {
        [0, 0.5, 1].forEach((ratio) => {
          const ts = wStartTs + wSpan * ratio;
          const d = new Date(ts);
          const lbl = `${d.getMonth() + 1}/${d.getDate()}`;
          grid.append(svgEl('text', {
            x: (padL + plotW * ratio).toFixed(1),
            y: H - 6,
            'text-anchor': ratio === 0 ? 'start' : ratio === 1 ? 'end' : 'middle',
          }, lbl));
        });
      }
      svg.append(grid);

      // 目标参考线
      if (goal != null) {
        const gy = toY(goal);
        svg.append(svgEl('line', { class: 'rcPlotGoal', x1: padL, x2: W - padR, y1: gy.toFixed(1), y2: gy.toFixed(1) }));
        svg.append(svgEl('text', {
          x: W - padR,
          y: Math.max(padT + 9, gy - 4).toFixed(1),
          'text-anchor': 'end',
          class: 'rcPlotGoalLabel',
        }, `${goalLabel} ${goal}${unit}`));
      }

      // 若仅 1 条记录，只绘制单点与诚实提示，绝不伪造连续趋势线
      if (pts.length >= 2) {
        const coords = pts.map((p) => [toX(p._ts), toY(p.value), p]);
        if (gapBreakDays) {
          // 缺失间隔大于阈值时改用轻虚线跨越，避免伪装连续每日测量
          for (let i = 1; i < coords.length; i += 1) {
            const [x1, y1, p1] = coords[i - 1];
            const [x2, y2, p2] = coords[i];
            const daysDiff = (p2._ts - p1._ts) / 86400000;
            const isGap = daysDiff > gapBreakDays;
            if (!isGap) {
              const areaD = `M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)} L${x2.toFixed(1)} ${(padT + plotH).toFixed(1)} L${x1.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
              svg.append(svgEl('path', { d: areaD, fill: `url(#${gradId})` }));
            }
            svg.append(svgEl('line', {
              x1: x1.toFixed(1),
              y1: y1.toFixed(1),
              x2: x2.toFixed(1),
              y2: y2.toFixed(1),
              class: isGap ? 'rcPlotLine gap' : 'rcPlotLine',
            }));
          }
        } else {
          const dLine = coords.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
          const dArea = `${dLine} L${coords.at(-1)[0].toFixed(1)} ${(padT + plotH).toFixed(1)} L${coords[0][0].toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
          svg.append(svgEl('path', { d: dArea, fill: `url(#${gradId})` }));
          svg.append(svgEl('path', { d: dLine, class: 'rcPlotLine' }));
        }

        if (secondary?.length) {
          const secCoords = pts
            .map((p) => {
              const sv = secondary[p._origIdx]?.value;
              return sv != null ? [toX(p._ts), toY(sv)] : null;
            })
            .filter(Boolean);
          if (secCoords.length >= 2) {
            const secD = secCoords.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
            svg.append(svgEl('path', { d: secD, class: 'rcPlotLine sec' }));
          }
          secCoords.forEach(([sx, sy]) => {
            svg.append(svgEl('rect', {
              x: (sx - 2.8).toFixed(1),
              y: (sy - 2.8).toFixed(1),
              width: 5.6,
              height: 5.6,
              transform: `rotate(45 ${sx.toFixed(1)} ${sy.toFixed(1)})`,
              class: 'rcPlotSecNode',
            }));
          });
        }
      }

      // 数据点（键盘可聚焦、点击可选中）
      pts.forEach((p, visIdx) => {
        const cx = toX(p._ts);
        const cy = toY(p.value);
        const isActive = p._origIdx === activeOrigIdx;
        const dot = svgEl('circle', {
          cx: cx.toFixed(1),
          cy: cy.toFixed(1),
          r: isActive ? 5.2 : 3.8,
          class: `rcPlotPoint${isActive ? ' active' : ''}`,
          tabindex: '0',
          role: 'button',
          'aria-label': `${p.date} ${p.display || `${p.value}${unit}`}${p.sub ? ` ${p.sub}` : ''}`,
        });
        const pick = () => {
          activeOrigIdx = p._origIdx;
          updateReadout(p);
          renderSvg();
          onSelect?.(p._origIdx, p);
        };
        dot.addEventListener('click', pick);
        dot.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            pick();
          } else if (e.key === 'ArrowLeft' && visIdx > 0) {
            e.preventDefault();
            activeOrigIdx = pts[visIdx - 1]._origIdx;
            updateReadout(pts[visIdx - 1]);
            renderSvg();
            onSelect?.(activeOrigIdx, pts[visIdx - 1]);
          } else if (e.key === 'ArrowRight' && visIdx < pts.length - 1) {
            e.preventDefault();
            activeOrigIdx = pts[visIdx + 1]._origIdx;
            updateReadout(pts[visIdx + 1]);
            renderSvg();
            onSelect?.(activeOrigIdx, pts[visIdx + 1]);
          }
        });
        svg.append(dot);
      });

      chartCanvasWrap.replaceChildren(svg);
      if (norm.length === 1) {
        chartCanvasWrap.append(el('p', 'rcEmptyChartNote', singlePointText));
      }
      const curPt = norm.find((p) => p._origIdx === activeOrigIdx) || norm.at(-1);
      updateReadout(curPt);
      syncToolbar();
    }

    function zoomBy(factor) {
      const span = viewEnd - viewStart;
      const nextSpan = Math.min(1, Math.max(0.18, span * factor));
      const curPt = norm.find((p) => p._origIdx === activeOrigIdx) || norm.at(-1);
      const minTs = norm[0]._ts;
      const maxTs = norm.at(-1)._ts;
      const centerRatio = maxTs > minTs ? (curPt._ts - minTs) / (maxTs - minTs) : 0.5;
      let nextStart = centerRatio - nextSpan / 2;
      let nextEnd = centerRatio + nextSpan / 2;
      if (nextStart < 0) { nextEnd -= nextStart; nextStart = 0; }
      if (nextEnd > 1) { nextStart -= (nextEnd - 1); nextEnd = 1; }
      viewStart = Math.max(0, nextStart);
      viewEnd = Math.min(1, nextEnd);
      renderSvg();
    }

    function panBy(dir) {
      const span = viewEnd - viewStart;
      if (span >= 0.999) return;
      const step = span * 0.35 * dir;
      let nextStart = viewStart + step;
      let nextEnd = viewEnd + step;
      if (nextStart < 0) { nextEnd -= nextStart; nextStart = 0; }
      if (nextEnd > 1) { nextStart -= (nextEnd - 1); nextEnd = 1; }
      viewStart = Math.max(0, nextStart);
      viewEnd = Math.min(1, nextEnd);
      renderSvg();
    }

    function stepPoint(delta) {
      const pos = norm.findIndex((p) => p._origIdx === activeOrigIdx);
      const nextPos = Math.max(0, Math.min(norm.length - 1, pos + delta));
      const pt = norm[nextPos];
      activeOrigIdx = pt._origIdx;
      updateReadout(pt);
      renderSvg();
      onSelect?.(pt._origIdx, pt);
    }

    let prevPtBtn;
    let nextPtBtn;
    let zoomInBtn;
    let zoomOutBtn;
    let panLeftBtn;
    let panRightBtn;
    let resetBtn;

    function syncToolbar() {
      if (!prevPtBtn) return;
      const pos = norm.findIndex((p) => p._origIdx === activeOrigIdx);
      prevPtBtn.disabled = pos <= 0;
      nextPtBtn.disabled = pos >= norm.length - 1;
      if (enableZoom && norm.length >= 3) {
        const span = viewEnd - viewStart;
        zoomInBtn.disabled = span <= 0.2;
        zoomOutBtn.disabled = span >= 0.999;
        panLeftBtn.disabled = viewStart <= 0.001;
        panRightBtn.disabled = viewEnd >= 0.999;
        resetBtn.disabled = span >= 0.999;
      }
    }

    const mkIconBtn = (iconKey, ariaLabel, title, onClick) => {
      const b = button('', 'tideMiniBtn', onClick);
      b.setAttribute('aria-label', ariaLabel);
      b.title = title;
      b.append(icon(iconKey));
      return b;
    };

    if (norm.length >= 2) {
      prevPtBtn = mkIconBtn('prev', '查看前一个数据点', '上一点', () => stepPoint(-1));
      nextPtBtn = mkIconBtn('skip', '查看后一个数据点', '下一点', () => stepPoint(1));
      toolbar.append(prevPtBtn, nextPtBtn);

      if (enableZoom && norm.length >= 3) {
        panLeftBtn = mkIconBtn('left', '图表向左平移', '向左平移', () => panBy(-1));
        zoomOutBtn = mkIconBtn('minus', '缩小时间范围', '缩小范围', () => zoomBy(1.45));
        zoomInBtn = mkIconBtn('plus', '放大时间范围', '放大范围', () => zoomBy(0.68));
        panRightBtn = mkIconBtn('right', '图表向右平移', '向右平移', () => panBy(1));
        resetBtn = mkIconBtn('refresh', '重置图表缩放范围', '重置全部范围', () => { viewStart = 0; viewEnd = 1; renderSvg(); });
        toolbar.append(panLeftBtn, zoomOutBtn, zoomInBtn, panRightBtn, resetBtn);

        // 桌面端 Ctrl+滚轮缩放（不拦截普通纵向滚动）
        chartCanvasWrap.addEventListener('wheel', (e) => {
          if (!e.ctrlKey) return;
          e.preventDefault();
          zoomBy(e.deltaY > 0 ? 1.25 : 0.78);
        }, { passive: false });

        // 移动端双指水平捏合缩放（touch-action: pan-y 保证单指上下滑页面丝滑不受影响）
        let pinchStartDist = null;
        chartCanvasWrap.addEventListener('touchstart', (e) => {
          if (e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            if (Math.abs(dx) >= Math.abs(dy) * 0.7) {
              pinchStartDist = Math.hypot(dx, dy);
            }
          }
        }, { passive: true });
        chartCanvasWrap.addEventListener('touchend', (e) => {
          if (pinchStartDist && e.changedTouches.length >= 1 && e.touches.length === 0) {
            pinchStartDist = null;
          }
        }, { passive: true });
        chartCanvasWrap.addEventListener('touchmove', (e) => {
          if (pinchStartDist && e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.hypot(dx, dy);
            const ratio = dist / pinchStartDist;
            if (ratio > 1.22) { zoomBy(0.75); pinchStartDist = dist; }
            else if (ratio < 0.8) { zoomBy(1.3); pinchStartDist = dist; }
          }
        }, { passive: true });
      }
    }

    renderSvg();
    box.append(chartCanvasWrap, legendRow);
    if (toolbar.children.length) box.append(toolbar);
    return box;
  }

  /**
   * 7 天饮食热量柱状图（明确区分缺失日与 0 kcal，超目标使用中性辅色而不惩罚）
   */
  function buildDietBarChart({ days, goalCal, selectedDate, onPickDate }) {
    const box = el('div', 'rcPlotBox');
    const meta = el('div', 'rcPlotMeta');
    meta.append(
      el('span', 'rcPlotTitle', '近 7 天热量摄入对比'),
      el('span', 'secondary', goalCal ? `参考目标 ${goalCal} kcal` : '未设热量目标'),
    );
    const chart = el('div', 'rcBarChart');
    const maxCal = Math.max(goalCal ? goalCal * 1.15 : 1800, ...days.map((d) => d.cal || 0), 500);
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];

    days.forEach((d) => {
      const isSelected = d.date === selectedDate;
      const isOver = Boolean(goalCal && d.hasLogs && d.cal > goalCal);
      const col = button('', `rcBarCol${isSelected ? ' today' : ''}${isOver ? ' over' : ''}${!d.hasLogs ? ' missing' : ''}`, () => {
        onPickDate?.(d.date);
      });
      col.setAttribute('aria-label', `${d.date} ${d.hasLogs ? `${d.cal} kcal` : '无饮食记录'}`);
      const track = el('div', 'rcBarTrack');
      if (d.hasLogs) {
        const fill = el('b');
        fill.style.height = `${Math.max(8, Math.round((d.cal / maxCal) * 100))}%`;
        track.append(fill);
      } else {
        track.append(el('i', 'rcBarMissingMark'));
      }
      const dt = new Date(parseTs(d.date));
      col.append(
        el('small', '', d.hasLogs ? String(Math.round(d.cal)) : '未记'),
        track,
        el('span', '', d.isToday ? '今' : weekdays[dt.getDay()]),
      );
      chart.append(col);
    });

    const leg = el('div', 'rcPlotLegend');
    leg.append(
      (() => { const s = el('span', 'rcLegItem'); s.append(el('i', 'rcLegSwatch normal'), '已记录'); return s; })(),
      (() => { const s = el('span', 'rcLegItem'); s.append(el('i', 'rcLegSwatch active'), '当前选中日'); return s; })(),
      (() => { const s = el('span', 'rcLegItem'); s.append(el('i', 'rcLegSwatch missing'), '无记录（非 0 kcal）'); return s; })(),
    );
    box.append(meta, chart, leg);
    return box;
  }

  /**
   * 26 周训练容量热力图（日期、数值、层级图例与无颜色依赖说明）
   */
  function buildHeatmap({ days, selectedDateKey, onSelectDay }) {
    const box = el('div', 'rcPlotBox');
    const selectedObj = days.find((d) => d.date === selectedDateKey) || days.at(-1);
    const meta = el('div', 'rcPlotMeta');
    meta.append(
      el('span', 'rcPlotTitle', '近 26 周每日训练时长'),
      el('span', 'rcPlotReadout', selectedObj ? `${selectedObj.date} · ${selectedObj.minutes ? `${selectedObj.minutes} 分钟` : '无训练记录'}` : '点按或方向键查看'),
    );

    const scroll = el('div', 'rcHeatmapScroll');
    const grid = el('div', 'rcHeatmapGrid');
    const maxMins = Math.max(45, ...days.map((d) => d.minutes));

    days.forEach((d) => {
      const lv = d.minutes <= 0 ? 0 : d.minutes < 18 ? 1 : d.minutes < 30 ? 2 : d.minutes < Math.max(42, maxMins * 0.75) ? 3 : 4;
      const cell = button('', `rcHeatCell${d.date === selectedDateKey ? ' active' : ''}`, () => {
        onSelectDay?.(d);
      });
      cell.dataset.lv = String(lv);
      cell.setAttribute('aria-label', `${d.date} ${d.minutes ? `${d.minutes} 分钟训练` : '无训练记录'}`);
      grid.append(cell);
    });
    scroll.append(grid);

    const leg = el('div', 'rcHeatLegend');
    leg.append(el('span', '', '少 / 无'));
    [0, 1, 2, 3, 4].forEach((lv) => {
      const sw = el('i', 'rcHeatLegendBox');
      sw.dataset.lv = String(lv);
      leg.append(sw);
    });
    leg.append(el('span', '', '45+ 分钟'));

    box.append(meta, scroll, leg);
    return box;
  }

  window.RecordsCharts = {
    buildTimeLinePlot,
    buildDietBarChart,
    buildHeatmap,
    shortDay,
    parseTs,
  };
})();
