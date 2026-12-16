/* Tide AI Coach 证据呈现、Markdown 与响应式表格渲染、联网来源、方案库保存与 Plan Studio 只读提案 */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeRegExp(s) {
    return String(s ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function highlightElementText(rootEl, keyword) {
    const kw = String(keyword || '').trim();
    if (!kw || !rootEl) return;
    const re = new RegExp(escapeRegExp(kw), 'gi');
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => {
      const val = node.nodeValue || '';
      if (!val || !re.test(val)) return;
      re.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0;
      let m;
      while ((m = re.exec(val))) {
        if (m.index > last) frag.append(document.createTextNode(val.slice(last, m.index)));
        const mark = document.createElement('mark');
        mark.className = 'coHit';
        mark.textContent = m[0];
        frag.append(mark);
        last = m.index + m[0].length;
      }
      if (last < val.length) frag.append(document.createTextNode(val.slice(last)));
      node.replaceWith(frag);
    });
  }

  /* ---------- 方案块提取（对齐 advice-panel.js extractAdviceRoutineBlocks） ---------- */

  function extractRoutineBlocks(text = '') {
    const blocks = [];
    const source = String(text || '');
    const re = /```routine\s*([\s\S]*?)```/gi;
    let m;
    while ((m = re.exec(source))) {
      try {
        const parsed = JSON.parse(String(m[1] || '').trim());
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.actions) && parsed.actions.length) {
          blocks.push({
            name: String(parsed.name || 'AI 建议方案').slice(0, 80),
            tags: Array.isArray(parsed.tags) ? parsed.tags.map(String).slice(0, 8) : ['AI建议'],
            actions: parsed.actions.map((a) => ({
              name: String(a.name || '动作').slice(0, 80),
              phase: ['warmup', 'main', 'cooldown'].includes(a.phase) ? a.phase : 'main',
              sets: Math.max(1, Number(a.sets || 1)),
              reps: Number(a.reps || 0),
              work: Number(a.work || 0),
              actionRest: Number(a.actionRest || 60),
            })),
          });
        }
      } catch {}
    }
    return blocks;
  }

  /* ---------- 响应式 Markdown 表格（对齐 advice-render.js） ---------- */

  function parseTable(lines, startIdx) {
    const rows = [];
    let i = startIdx;
    for (; i < lines.length; i += 1) {
      const t = lines[i].trim();
      if (!t || !t.startsWith('|') || !t.endsWith('|')) break;
      const cells = t.slice(1, -1).split('|').map((c) => c.trim());
      if (rows.length && cells.length !== rows[0].length) break;
      rows.push(cells);
    }
    if (rows.length < 3) return null;
    if (!rows[1].every((c) => /^[:\-|\s]+$/.test(c))) return null;
    return {
      header: rows[0],
      dataRows: rows.slice(2),
      endIdx: i,
      colCount: rows[0].length,
      rowCount: rows.length - 2,
    };
  }

  function isComparisonTable(table) {
    if (!table || table.colCount < 3) return false;
    const verdictCol = table.colCount - 1;
    const hdr = String(table.header[verdictCol] || '').trim();
    if (!/^(结论|更优|优选|推荐|判定|结果|建议)$/.test(hdr)) return false;
    return table.dataRows.some((r) => /优|推荐|首选|更好|✓/.test(r[verdictCol] || ''));
  }

  function renderInlineHtml(escapedLine) {
    return escapedLine
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');
  }

  function renderTableMarkup(table, rawTable) {
    const header = table.header;
    let body = '';

    if (isComparisonTable(table)) {
      const cards = table.dataRows.map((row) => {
        const last = row.length - 1;
        const cells = [];
        for (let c = 1; c < last; c += 1) {
          cells.push(`<div class="coCmpCell"><span>${renderInlineHtml(escapeHtml(header[c] || ''))}</span><strong>${renderInlineHtml(escapeHtml(row[c] || ''))}</strong></div>`);
        }
        return `<div class="coCmpCard"><div class="coCmpHead"><strong>${renderInlineHtml(escapeHtml(row[0] || ''))}</strong><span class="tideBadge ok">${renderInlineHtml(escapeHtml(row[last] || ''))}</span></div><div class="coCmpGrid">${cells.join('')}</div></div>`;
      }).join('');
      body = `<div class="coCmpCards">${cards}</div>`;
    } else if (table.colCount === 2 && table.rowCount <= 8) {
      body = `<div class="coKvGrid">${table.dataRows.map((r) => `<div class="coKvItem"><span>${renderInlineHtml(escapeHtml(r[0] || ''))}</span><strong>${renderInlineHtml(escapeHtml(r[1] || ''))}</strong></div>`).join('')}</div>`;
    } else {
      const ths = header.map((h) => `<th>${renderInlineHtml(escapeHtml(h))}</th>`).join('');
      const trs = table.dataRows.map((r) => `<tr>${r.map((c, ci) => `<td${ci > 0 && /^[\d.+\-%–—]+$/.test(c.trim()) ? ' class="num"' : ''}>${renderInlineHtml(escapeHtml(c))}</td>`).join('')}</tr>`).join('');
      body = `<div class="coTableWrap"><table class="coTable"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div><div class="coTableHint">可左右滑动查看完整数据列</div>`;
    }

    return `${body}<details class="coRawFold"><summary>查看原始表格</summary><pre><code>${escapeHtml(rawTable)}</code></pre></details>`;
  }

  function renderMarkdownNode(text = '', keyword = '') {
    const wrap = el('div', 'coProse');
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const html = [];
    let listType = '';
    let inCode = false;
    let codeLang = '';
    let codeBuf = [];

    const closeList = () => {
      if (listType) {
        html.push(listType === 'ol' ? '</ol>' : '</ul>');
        listType = '';
      }
    };

    for (let i = 0; i < lines.length; i += 1) {
      const rawLine = lines[i];
      const line = rawLine.trimEnd();

      if (line.startsWith('```')) {
        closeList();
        if (!inCode) {
          inCode = true;
          codeLang = line.slice(3).trim().toLowerCase();
          codeBuf = [];
        } else {
          if (codeLang === 'routine') {
            html.push('<div class="coRoutineStub"><span>已解析结构化训练方案草案（点击下方「核对并保存至方案库」预览动作与剂量）</span></div>');
          } else {
            html.push(`<pre class="coCodeBlock"><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);
          }
          inCode = false;
          codeLang = '';
          codeBuf = [];
        }
        continue;
      }

      if (inCode) {
        codeBuf.push(rawLine);
        continue;
      }

      if (!line.trim()) {
        closeList();
        continue;
      }

      const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        closeList();
        const lvl = Math.min(4, Math.max(2, hMatch[1].length));
        html.push(`<h${lvl}>${renderInlineHtml(escapeHtml(hMatch[2]))}</h${lvl}>`);
        continue;
      }

      const qMatch = line.match(/^>\s?(.*)$/);
      if (qMatch) {
        closeList();
        html.push(`<blockquote>${renderInlineHtml(escapeHtml(qMatch[1]))}</blockquote>`);
        continue;
      }

      if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
        const tbl = parseTable(lines, i);
        if (tbl) {
          closeList();
          const rawTbl = lines.slice(i, tbl.endIdx).join('\n');
          html.push(renderTableMarkup(tbl, rawTbl));
          i = tbl.endIdx - 1;
          continue;
        }
      }

      const olMatch = line.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        if (listType !== 'ol') {
          closeList();
          listType = 'ol';
          html.push('<ol>');
        }
        html.push(`<li>${renderInlineHtml(escapeHtml(olMatch[1]))}</li>`);
        continue;
      }

      const ulMatch = line.match(/^[-*]\s+(.+)$/);
      if (ulMatch) {
        if (listType !== 'ul') {
          closeList();
          listType = 'ul';
          html.push('<ul>');
        }
        html.push(`<li>${renderInlineHtml(escapeHtml(ulMatch[1]))}</li>`);
        continue;
      }

      closeList();
      html.push(`<p>${renderInlineHtml(escapeHtml(line))}</p>`);
    }

    closeList();
    if (inCode) {
      if (codeLang === 'routine') {
        html.push('<div class="coRoutineStub"><span>方案草稿生成中…</span></div>');
      } else {
        html.push(`<pre class="coCodeBlock"><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);
      }
    }

    wrap.innerHTML = html.join('');
    if (keyword) highlightElementText(wrap, keyword);
    return wrap;
  }

  /* ---------- 四层来源与结构化证据卡片 ---------- */

  function renderContextEvidenceFold(ev) {
    if (!ev || typeof ev !== 'object') return null;
    const det = el('details', 'coEvidenceFold');
    const summ = el('summary');
    const dateSpan = ev.startDate && ev.endDate ? `（${ev.startDate} 至 ${ev.endDate}）` : '';
    const modeLabel = { auto: '自动', light: '轻量', none: '仅提问' }[ev.mode] || ev.mode || '自动';
    summ.append(
      icon('sliders'),
      el('span', '', `数据依据：${ev.rangeLabel || ev.range || '范围'}${dateSpan} · ${modeLabel}`),
      icon('down', 'trail'),
    );

    const body = el('div', 'coEvidenceBody');
    const chips = el('div', 'coEvidenceChips');
    const c = ev.counts || {};
    const list = [];
    if (c.history) list.push(`训练记录 ${c.history} 条`);
    if (c.dailyPlans) list.push(`训练计划 ${c.dailyPlans} 份`);
    if (c.futureDailyPlans) list.push(`未来安排 ${c.futureDailyPlans} 份`);
    if (c.foods) list.push(`饮食记录 ${c.foods} 条`);
    if (c.weights) list.push(`体重记录 ${c.weights} 条`);
    if (c.rehabWeekly) list.push(`康复处方 ${c.rehabWeekly} 周`);
    if (c.reports) list.push(`阶段报告 ${c.reports} 份`);
    if (!list.length) list.push('本次未自动附带个人健康记录');
    list.forEach((txt) => chips.append(el('span', 'tideBadge', txt)));
    body.append(chips);

    if (Array.isArray(ev.truncations) && ev.truncations.length) {
      const tr = el('div', 'coTruncBox');
      ev.truncations.forEach((t) => tr.append(el('small', '', `裁剪说明：${t}`)));
      body.append(tr);
    }

    det.append(summ, body);
    return det;
  }

  function renderWebSourcesFold(sources, onInspectSources) {
    const valid = (Array.isArray(sources) ? sources : []).filter((s) => String(s?.url || '').startsWith('https://'));
    if (!valid.length) return null;

    const det = el('details', 'coEvidenceFold');
    const summ = el('summary');
    summ.append(
      icon('globe'),
      el('span', '', `外部联网来源 · ${valid.length} 项（模拟检索）`),
      icon('down', 'trail'),
    );

    const body = el('div', 'coEvidenceBody');
    const ul = el('ul', 'coSourceList');
    valid.forEach((src) => {
      const li = el('li', 'coSourceItem');
      const head = el('div', 'coSourceHead');
      const a = el('a', '', src.title || src.domain || '外部来源');
      a.href = src.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      const readBadge = el('span', `tideBadge ${src.readStatus === 'deep-read' ? 'ok' : ''}`, src.readStatus === 'deep-read' ? '已深读' : '仅摘要');
      head.append(a, readBadge);
      if (src.official) head.append(el('span', 'tideBadge strength', '权威来源'));
      li.append(head, el('small', 'secondary', `${src.domain || ''} · ${src.snippet || ''}`));
      ul.append(li);
    });
    body.append(ul);
    if (typeof onInspectSources === 'function') {
      body.append(button('在右侧/抽屉查看完整来源分离说明 →', 'link', onInspectSources));
    }
    det.append(summ, body);
    return det;
  }

  function openWebSourcesSheet(msg) {
    const sources = (msg?.searchEvidence || []).filter((s) => String(s?.url || '').startsWith('https://'));
    const root = el('div', 'tideForm');
    root.append(
      sheet.note('界面严格区分「我的健康记录 / 康复师处方 R8 / AI 推断 / 外部资料」四类信息；AI 外部检索不会覆盖你的有效康复处方。'),
    );
    if (!sources.length) {
      root.append(el('p', 'note', '该条回答未引用外部联网来源（不编造虚假引用编号或参考文献）。'));
    } else {
      sources.forEach((src) => {
        const card = el('div', 'coSheetCard');
        const head = el('div', 'coSourceHead');
        const a = el('a', '', src.title || src.domain);
        a.href = src.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        head.append(a, el('span', `tideBadge ${src.readStatus === 'deep-read' ? 'ok' : ''}`, src.readStatus === 'deep-read' ? '已深读正文' : '仅搜索摘要'));
        card.append(head, el('small', 'secondary', `${src.domain} · ${src.sourceType || '参考'}`), el('p', 'note', src.snippet || ''));
        root.append(card);
      });
    }
    sheet.present('外部来源与证据详情', root);
  }

  /* ---------- 方案库核对保存 & Plan Studio 只读移交 ---------- */

  function openRoutineSaveSheet(app, routine) {
    if (!routine) return;
    const root = el('div', 'tideForm');
    root.append(
      sheet.note('保存至方案库前可先核对与编辑名称/动作；保存到方案库仅新增模板方案，绝不自动覆盖今日或未来训练日程。'),
    );

    const nameInp = el('input', 'tideInput');
    nameInp.value = routine.name || 'AI 建议方案';
    const tagsInp = el('input', 'tideInput');
    tagsInp.value = (routine.tags || ['AI建议']).join(', ');

    const f1 = el('label', 'tideField'); f1.append('方案名称', nameInp);
    const f2 = el('label', 'tideField'); f2.append('标签（逗号分隔）', tagsInp);

    const previewBox = el('div', 'coSheetCard');
    previewBox.append(el('strong', '', `动作清单核对（共 ${routine.actions.length} 项）`));
    routine.actions.forEach((a, idx) => {
      const dose = a.work ? `${a.sets} 组 × ${a.work} 秒` : `${a.sets} 组 × ${a.reps} 次`;
      previewBox.append(el('div', 'coRoutineRow', `${idx + 1}. ${a.name} · ${dose}`));
    });

    const saveBtn = button('确认保存到方案库（演示）', 'primary submit', () => {
      const cleanName = nameInp.value.trim();
      if (!cleanName) {
        notify('请输入方案名称');
        return;
      }
      app.state.savedRoutines.push({
        id: `rt-${Date.now().toString(36)}`,
        name: cleanName,
        tags: tagsInp.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
        actions: routine.actions,
        savedAt: new Date().toISOString(),
      });
      sheet.dismiss(`已将「${cleanName}」保存至方案库（未改动训练日程）`);
      app.onModelOrContextChanged();
    });

    root.append(f1, f2, previewBox, saveBtn);
    sheet.present('核对并保存至方案库', root);
  }

  function openPlanProposalSheet(app, proposal) {
    if (!proposal) return;
    const root = el('div', 'tideForm');
    root.append(
      sheet.note('以下变更提案仅作只读预览并移交 Plan Studio 审阅；Phase 03 AI Coach 绝不自动修改真实训练计划或覆盖康复处方。'),
    );

    const diffCard = el('div', 'coSheetCard');
    diffCard.append(
      el('strong', '', proposal.title),
      el('div', 'coProposalRow', `原计划：${proposal.currentPlan}`),
      el('div', 'coProposalRow is-next', `建议调整：${proposal.suggestedPlan}`),
      el('small', 'secondary', `修改理由：${proposal.reason}`),
    );

    const scopeCard = el('div', 'coSheetCard');
    scopeCard.append(el('strong', '', '涉及目标与动作'));
    (proposal.targetsAndActions || []).forEach((t) => scopeCard.append(el('span', 'tideBadge', t)));

    const guardCard = el('div', 'coSheetCard');
    guardCard.append(el('strong', '', 'R8 处方保护条件'));
    (proposal.guards || []).forEach((g) => guardCard.append(el('small', 'secondary', `• ${g}`)));

    const acts = el('div', 'tideActions');
    acts.append(
      button('标记待 Plan Studio 审阅（不自动应用）', 'primary', () => {
        app.state.pendingProposals.push({ ...proposal, queuedAt: new Date().toISOString() });
        window.TideShell?.planProposalQueue?.enqueue?.({
          source: 'ai-coach',
          title: proposal.title,
          currentPlan: proposal.currentPlan,
          suggestedPlan: proposal.suggestedPlan,
          reason: proposal.reason,
          targetsAndActions: proposal.targetsAndActions || [],
          guards: proposal.guards || [],
        });
        sheet.dismiss('已生成只读变更提案，等待 Plan Studio（Phase 05）审阅确认');
      }),
      button('前往 Plan Studio 审阅调整 →', 'frost', () => {
        window.TideShell?.planProposalQueue?.enqueue?.({
          source: 'ai-coach',
          title: proposal.title,
          currentPlan: proposal.currentPlan,
          suggestedPlan: proposal.suggestedPlan,
          reason: proposal.reason,
          targetsAndActions: proposal.targetsAndActions || [],
          guards: proposal.guards || [],
        });
        sheet.dismiss();
        location.href = 'plan-studio.html?from=ai-coach&view=review';
      }),
    );

    root.append(diffCard, scopeCard, guardCard, acts);
    sheet.present('Plan Studio 计划变更提案预览', root);
  }

  window.CoachEvidence = {
    escapeHtml,
    highlightElementText,
    extractRoutineBlocks,
    renderMarkdownNode,
    renderContextEvidenceFold,
    renderWebSourcesFold,
    openWebSourcesSheet,
    openRoutineSaveSheet,
    openPlanProposalSheet,
  };
})();
