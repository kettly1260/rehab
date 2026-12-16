/* Tide AI Coach 对话历史、全历史搜索、版本管理、渐进流式输出与失败恢复 */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;
  const F = window.CoachFixtures;

  let nextRunSeq = 1;

  function activeMessages(list) {
    return (list || []).filter((m) => m && !m.deleted);
  }

  function addDays(dateStr, delta) {
    const d = new Date(`${dateStr}T00:00:00`);
    d.setDate(d.getDate() + delta);
    return d.toISOString().slice(0, 10);
  }

  function rangeCutoff(range) {
    if (range === 'today') return F.TODAY;
    if (range === 'week') return addDays(F.TODAY, -6);
    if (range === 'month') return addDays(F.TODAY, -29);
    return '0000-01-01';
  }

  function versionGroup(messages, rootId) {
    return activeMessages(messages)
      .filter((m) => m.role === 'assistant' && (m.replyToId === rootId || m.id === rootId))
      .sort((a, b) => Number(a.versionIdx || 1) - Number(b.versionIdx || 1));
  }

  function isActiveVersion(msg, group) {
    if (!msg) return false;
    if (msg.versionActive === true) return true;
    if (msg.versionActive === false) return false;
    const anyExplicit = group.some((g) => g.versionActive === true);
    if (anyExplicit) return false;
    return msg === group[group.length - 1];
  }

  function visibleTimelineMessages(state) {
    const all = activeMessages(state.messages);
    const cutoff = rangeCutoff(state.chatRange);
    const out = [];
    const seenGroups = new Set();

    for (const msg of all) {
      const d = String(msg.at || '').slice(0, 10);
      if (d < cutoff) continue;
      if (msg.role === 'assistant') {
        const rootId = msg.replyToId || msg.id;
        if (seenGroups.has(rootId)) continue;
        seenGroups.add(rootId);
        const grp = versionGroup(all, rootId);
        const chosen = grp.find((g) => isActiveVersion(g, grp)) || grp[grp.length - 1];
        if (chosen) out.push({ ...chosen, _versionGroup: grp });
      } else {
        out.push(msg);
      }
    }
    return out;
  }

  function searchAllHistory(state, query, includeAll) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const all = activeMessages(state.messages);
    const cutoff = includeAll ? '0000-01-01' : rangeCutoff(state.chatRange);
    const hits = [];

    for (const msg of all) {
      const d = String(msg.at || '').slice(0, 10);
      if (d < cutoff) continue;
      if (msg.role === 'assistant') {
        const grp = versionGroup(all, msg.replyToId || msg.id);
        if (!isActiveVersion(msg, grp)) continue;
      }
      const hay = [
        msg.content || '',
        msg.at || '',
        d,
        msg.model || '',
        msg.provider || '',
      ].join(' ').toLowerCase();

      if (!hay.includes(q)) continue;
      const content = String(msg.content || '');
      const pos = content.toLowerCase().indexOf(q);
      const start = Math.max(0, pos - 24);
      const snippet = (start > 0 ? '…' : '') + content.slice(start, start + 110).replace(/\s+/g, ' ');
      hits.push({
        id: msg.id,
        role: msg.role,
        at: msg.at,
        date: d,
        model: msg.model || '',
        snippet: snippet || `${d} · ${msg.model || ''}`,
      });
    }
    return hits.reverse();
  }

  function cycleVersion(app, rootId, delta) {
    const grp = versionGroup(app.state.messages, rootId);
    if (grp.length < 2) return;
    const curIdx = Math.max(0, grp.findIndex((g) => isActiveVersion(g, grp)));
    const nextIdx = (curIdx + delta + grp.length) % grp.length;
    const targetId = grp[nextIdx].id;
    grp.forEach((m) => {
      m.versionActive = m.id === targetId;
      if (m.id === targetId) m.lastViewedAt = Date.now();
    });
    app.renderMessages(false);
    app.renderRightInspector();
  }

  function togglePinVersion(app, rootId, versionId) {
    const grp = versionGroup(app.state.messages, rootId);
    const target = grp.find((g) => g.id === versionId);
    if (!target) return;
    target.versionPinned = !target.versionPinned;
    app.renderMessages(false);
    notify(target.versionPinned ? '已星标保留此回答版本' : '已取消版本星标');
  }

  function pruneVersions(state, rootId) {
    const grp = versionGroup(state.messages, rootId);
    if (grp.length <= F.MAX_VERSIONS) return;
    const active = grp.find((g) => isActiveVersion(g, grp));
    const candidates = grp
      .filter((g) => !g.versionPinned && g.id !== active?.id)
      .sort((a, b) => Number(a.lastViewedAt || 0) - Number(b.lastViewedAt || 0));
    while (grp.length > F.MAX_VERSIONS && candidates.length) {
      const rm = candidates.shift();
      rm.deleted = true;
      const idx = grp.findIndex((x) => x.id === rm.id);
      if (idx >= 0) grp.splice(idx, 1);
    }
  }

  function deleteSingleVersion(app, rootId, versionId) {
    const grp = versionGroup(app.state.messages, rootId);
    const target = grp.find((g) => g.id === versionId);
    if (!target) return;

    const prevActive = target.versionActive;
    target.deleted = true;
    const remaining = versionGroup(app.state.messages, rootId);
    if (prevActive && remaining.length) {
      remaining.forEach((m, idx) => { m.versionActive = idx === remaining.length - 1; });
    }
    app.renderMessages(false);
    app.showUndoBar('已删除该回答版本', () => {
      target.deleted = false;
      remaining.forEach((m) => { m.versionActive = false; });
      target.versionActive = true;
      app.renderMessages(false);
      notify('已恢复该回答版本');
    });
  }

  function deleteMessage(app, msgId) {
    const target = (app.state.messages || []).find((m) => m.id === msgId && !m.deleted);
    if (!target) return;
    target.deleted = true;
    const siblingReplies = target.role === 'user'
      ? activeMessages(app.state.messages).filter((m) => m.replyToId === target.id)
      : [];
    siblingReplies.forEach((r) => { r.deleted = true; });
    app.renderMessages(false);
    app.showUndoBar(target.role === 'user' ? '已删除提问及对应回答' : '已删除该条回答', () => {
      target.deleted = false;
      siblingReplies.forEach((r) => { r.deleted = false; });
      app.renderMessages(false);
      notify('已恢复对话记录');
    });
  }

  function openClearHistorySheet(app) {
    const count = activeMessages(app.state.messages).length;
    if (!count) {
      notify('当前没有可清空的对话历史');
      return;
    }
    const root = el('div', 'tideForm');
    root.append(
      sheet.note(`即将清空当前演示会话中的全部 ${count} 条连续对话记录（包含历史日期与多版本回答）。此操作不可直接找回，请确认。`),
      button('确认清空全部对话历史', 'primary submit', () => {
        app.stopActiveGeneration?.();
        app.state.messages = [];
        app.state.expandedLongIds.clear();
        app.state.selectedMsgId = null;
        sheet.dismiss('已清空全部对话历史');
        app.renderAll();
      }),
      button('取消', 'frost', () => sheet.dismiss()),
    );
    sheet.present('清空对话历史？', root);
  }

  function openEditPromptSheet(app, userMsgId) {
    const msg = activeMessages(app.state.messages).find((m) => m.id === userMsgId && m.role === 'user');
    if (!msg) return;
    const root = el('div', 'tideForm');
    const ta = el('textarea', 'tideTextarea');
    ta.value = msg.content || '';
    ta.rows = 4;
    const f = el('label', 'tideField');
    f.append('修改提问内容（将在原位置生成新回答版本，保留已有回答版本）', ta);
    root.append(f, button('保存并生成新版本回答', 'primary submit', () => {
      const nextText = ta.value.trim();
      if (!nextText) {
        notify('提问内容不能为空');
        return;
      }
      msg.content = nextText;
      msg.editedAt = new Date().toISOString();
      sheet.dismiss();
      generateReplyForUserMsg(app, msg);
    }));
    sheet.present('编辑问题并重问', root);
  }

  /* ---------- 模拟流式回复与错误恢复引擎 ---------- */

  function buildSimulatedReplyPayload(app, userMsg, options = {}) {
    const state = app.state;
    const snap = options.requestSnapshot || window.CoachModels.buildRequestSnapshot(state, {
      attachments: userMsg.attachments || [],
      contextModeOverride: options.contextModeOverride,
      forceTarget: options.forceTarget,
      fallbackFrom: options.fallbackFrom,
      consumeTempOverride: options.consumeTempOverride !== false && !options.forceTarget,
    });

    const modeOverride = snap.contextMode || 'auto';
    const tempState = {
      ...state,
      contextMode: modeOverride,
      enabledContexts: snap.enabledContexts || state.enabledContexts,
      activeTemplateId: snap.activeTemplateId || state.activeTemplateId,
      handoff: snap.handoff !== undefined ? snap.handoff : state.handoff,
      handoffRangeMode: snap.handoffRangeMode || state.handoffRangeMode || 'auto',
      draftAttachments: userMsg.attachments || [],
    };
    const pre = window.CoachContext.estimatePreSendContext(tempState, userMsg.content, snap.model, tempState.handoff);
    const activeRx = (pre.selectedData?.rehabWeeks || []).find((r) => r.isLatestActive);

    const requestMeta = {
      contextMode: modeOverride,
      attachedHealthRecordsCount: pre.totalAttachedRecords,
      counts: { ...pre.counts },
      rangeStart: pre.startDate,
      rangeEnd: pre.endDate,
      targetDate: pre.targetDate,
      carriedTurns: pre.chatTurnsCarried,
      attachmentsCount: (userMsg.attachments || []).length,
      template: pre.activeTemplateName,
      taskId: snap.taskId,
      modelId: snap.modelId,
      profileId: snap.profileId,
      reasoningDepth: snap.reasoningDepth,
      isTempOverride: Boolean(snap.isTempOverride),
      fallbackUsedFrom: snap.fallbackFrom || null,
      handoffTopic: snap.handoff?.topic || null,
      reportVersion: snap.handoff?.reportVer || snap.handoff?.reportVersion || null,
    };

    const parts = [];
    parts.push(`### 分析与建议（${snap.model.displayName} · 模拟流式回复）`);
    parts.push('');
    if (modeOverride === 'none') {
      parts.push('- **上下文声明**：本次采用「仅提问」模式，请求中未自动附加你的个人饮食、训练、体重、目标或阶段报告档案，仅基于你的文字问题、主动附带的附件与自由模板进行回答。');
    } else if (!pre.hasAnyData) {
      parts.push('- **记录状态**：当前已授权维度与范围内暂无关联健康记录，以下仅提供一般性健康原则参考，不编造不存在的指标。');
    } else {
      parts.push(`- **我的健康记录（${pre.rangeLabel} · ${pre.modeLabel}）**：已参照训练 ${pre.counts.history} 条、计划 ${pre.counts.dailyPlans} 份、饮食 ${pre.counts.foods} 条、体重 ${pre.counts.weights} 条${pre.counts.reports ? `、阶段报告 ${pre.counts.reports} 份` : ''}${pre.targetDate ? `（重点聚焦 ${pre.targetDate}）` : ''}。`);
    }

    const hasTrainingAuth = modeOverride !== 'none' && Boolean(snap.enabledContexts?.training);
    if (hasTrainingAuth && activeRx) {
      parts.push(`- **康复师处方 ${activeRx.version} 优先约束**：\`坐姿末端伸膝\` 维持 45–60° 生效（覆盖旧版 R7）；\`侧卧髋外展抬腿\` 处于 **观察中（不阻断正常训练）**；\`台阶控制上步\` **缺失剂量保持待确认**；\`单脚落地跳\` **明确停做**。`);
    } else if (modeOverride !== 'none' && !snap.enabledContexts?.training) {
      parts.push('- **数据授权边界**：已关闭「训练与康复」维度，本次未读取个人处方约束与含训练汇总的阶段报告。');
    }

    const atts = userMsg.attachments || [];
    if (atts.length) {
      const attNotes = atts.map((a) => {
        if (a.kind === 'image') return `图片 \`${a.name}\`（视觉任务处理）`;
        if (a.kind === 'text') return `文本 \`${a.name}\`（${a.truncated ? `已截断至 ${F.MAX_TEXT_CHARS.toLocaleString()} 字符` : '已读取全文'}）`;
        if (a.metaOnly) return `文档 \`${a.name}\`（仅读取元信息，未解析正文）`;
        return `文件 \`${a.name}\`（未解析）`;
      });
      parts.push(`- **已附带附件**：${attNotes.join('；')}。`);
    }

    parts.push('');
    parts.push('#### 下一步建议（仅作参考，不自动改写日程）');
    if (hasTrainingAuth) {
      parts.push('1. 结合今日实际体能与痛感反馈（疼痛评分 ≤ 3/10）稳步推进；若出现异常温热或刺痛，请即时停止并记录。');
      parts.push('2. 如需调整下周动作序列或剂量，请移交 Plan Studio 审阅确认，不直接覆盖有效处方。');
    } else {
      parts.push('1. 当前回答仅遵循你本次授权的数据范围与通用原则，未读取已排除维度的个人记录。');
    }

    let searchEvidence = [];
    const canSearch = (snap.networkMode || state.networkMode) !== 'off'
      && snap.taskId !== 'advice.vision'
      && state.simSearchMode !== 'unconfigured'
      && state.simSearchMode !== 'fail';

    if (canSearch && (/指南|证据|研究|蛋白|处方|建议|恢复|饮食/.test(userMsg.content || '') || (snap.networkMode || state.networkMode) === 'required')) {
      searchEvidence = [
        {
          id: 'sim-web-1',
          title: 'JOSPT 髌股关节疼痛临床实践指南摘要（模拟检索）',
          domain: 'jospt.org',
          url: 'https://www.jospt.org/',
          official: true,
          sourceType: 'guideline',
          readStatus: 'deep-read',
          snippet: '已深读摘要：股四头肌与髋外展肌协同强化对控制髌股关节负荷具有明确证据支持。',
        },
      ];
      if (state.simSearchMode === 'partial') {
        searchEvidence.push({
          id: 'sim-web-2',
          title: '次级检索来源（部分结果不可用，仅摘要）',
          domain: 'pubmed.ncbi.nlm.nih.gov',
          url: 'https://pubmed.ncbi.nlm.nih.gov/',
          official: true,
          sourceType: 'paper',
          readStatus: 'summary',
          snippet: '部分全文抓取超时，仅保留搜索摘要（未深读）。',
        });
      }
    }

    const contextEvidence = {
      range: pre.range,
      rangeLabel: pre.rangeLabel,
      startDate: pre.startDate,
      endDate: pre.endDate,
      targetDate: pre.targetDate,
      mode: modeOverride,
      enabledContexts: { ...pre.enabledContexts },
      counts: pre.counts,
      totalAttachedRecords: pre.totalAttachedRecords,
      truncations: pre.truncations,
      handoffTopic: snap.handoff?.topic || null,
      reportVersion: snap.handoff?.reportVer || snap.handoff?.reportVersion || null,
    };

    const inTok = Math.max(240, Math.round(pre.estimatedChars / 2.2));
    const outTok = Math.round(parts.join('\n').length * 0.85);
    const pRow = snap.model.pricing || { inUsdPer1kTok: 0, outUsdPer1kTok: 0 };
    const costUsd = Number(((inTok / 1000) * pRow.inUsdPer1kTok + (outTok / 1000) * pRow.outUsdPer1kTok).toFixed(4));

    return {
      eff: snap,
      requestMeta,
      fullText: parts.join('\n'),
      searchEvidence,
      contextEvidence,
      tokenUsage: { in: inTok, out: outTok },
      costUsd,
    };
  }

  function buildErrorPayload(errType, eff, requestMeta) {
    const map = {
      unconfigured: { status: 0, code: 'NO_PROVIDER', msg: '尚未配置 AI 供应商或 API Key，请前往「我的 → AI 设置」完成配置。', actions: ['profile'] },
      network: { status: 0, code: 'NETWORK_ERROR', msg: '网络连接异常，请检查网络后重新发送（原问题与附件已保留）。', actions: ['retry', 'switch'] },
      timeout: { status: 0, code: 'AI_TIMEOUT', msg: '请求等待响应超时，可重试或切换响应更快的模型。', actions: ['retry', 'fallback', 'switch'] },
      rate_limit: { status: 429, code: 'RATE_LIMIT', msg: '当前连接触发限流或额度不足（HTTP 429），可切换其他模型或稍后重试。', actions: ['fallback', 'switch', 'retry'] },
      auth: { status: 401, code: 'AUTH_FAILED', msg: '供应商鉴权失败（HTTP 401），请检查「我的 → AI 设置」中的 API Key（不在此暴露密钥）。', actions: ['profile', 'switch'] },
      model_unavailable: { status: 404, code: 'MODEL_NOT_FOUND', msg: '当前所选模型暂不可用（HTTP 404），请切换支持该任务的模型。', actions: ['switch', 'fallback'] },
      context_overflow: { status: 413, code: 'CONTEXT_LENGTH_EXCEEDED', msg: '本次请求上下文超过模型通道限制，建议使用「轻量重试」或「仅提问重试」。', actions: ['light', 'none', 'switch'] },
      upstream: { status: 502, code: 'BAD_GATEWAY', msg: '上游模型服务暂时返回异常（HTTP 502），可使用备用模型继续完成回答。', actions: ['fallback', 'retry', 'light'] },
      vision_unsupported: { status: 400, code: 'VISION_UNSUPPORTED', msg: '当前视觉任务所选模型不支持图片输入，请切换支持视觉的模型或移除图片附件。', actions: ['switch_vision', 'strip_images'] },
      background_abort: { status: 0, code: 'BACKGROUND_INTERRUPTED', msg: '页面切入后台导致流式连接中断，回到前台后可一键继续或重试。', actions: ['retry', 'fallback'] },
    };
    const info = map[errType] || map.network;
    return {
      content: info.msg,
      error: true,
      errorInfo: {
        type: errType,
        status: info.status,
        code: info.code,
        provider: eff.model.profileName,
        model: eff.model.modelId,
        requestChars: JSON.stringify(requestMeta).length + 640,
        startedAt: new Date().toISOString().slice(11, 19),
        failedAt: new Date().toISOString().slice(11, 19),
        actions: info.actions,
        rawNote: `模拟诊断：task=${eff.taskId}, profile=${eff.model.profileId}, mode=${requestMeta.contextMode}（已脱敏，不含凭据或完整健康载荷）`,
      },
    };
  }

  function generateReplyForUserMsg(app, userMsg, options = {}) {
    const state = app.state;
    app.stopActiveGeneration?.({ silent: true });

    const all = state.messages;
    const existingGroup = versionGroup(all, userMsg.id);
    existingGroup.forEach((m) => { m.versionActive = false; });

    const nextVerIdx = existingGroup.length
      ? Math.max(...existingGroup.map((g) => Number(g.versionIdx || 1))) + 1
      : 1;

    const payload = buildSimulatedReplyPayload(app, userMsg, options);
    const { eff, requestMeta } = payload;

    state.lastSimulatedRequest = requestMeta;

    // 校验视觉兼容性
    const hasImages = (userMsg.attachments || []).some((a) => a.kind === 'image');
    let activeErr = options.bypassSimError ? 'none' : (state.simErrorMode || 'none');
    if (activeErr === 'none' && hasImages && !eff.model.capabilities?.vision) {
      activeErr = 'vision_unsupported';
    }
    if (activeErr === 'none' && !eff.model.configured) {
      activeErr = 'unconfigured';
    }

    const assistantMsg = {
      id: `msg-a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'assistant',
      replyToId: userMsg.id,
      versionIdx: nextVerIdx,
      versionActive: true,
      versionPinned: false,
      at: new Date().toISOString().slice(0, 19),
      model: eff.model.modelId,
      modelDisplayName: eff.model.displayName,
      provider: eff.model.profileName,
      profileId: eff.model.profileId,
      taskId: eff.taskId,
      reasoningDepth: eff.reasoningDepth,
      fallbackUsedFrom: options.fallbackFrom || null,
      pending: true,
      streamStage: 'waiting',
      content: '',
      contextEvidence: payload.contextEvidence,
      searchEvidence: [],
      tokenUsage: null,
      costUsd: null,
    };

    // 插入到对应版本组最后（便于编辑重问在原地展开新版本）
    let insertAt = all.length;
    if (existingGroup.length) {
      const lastSibling = existingGroup[existingGroup.length - 1];
      const sibIdx = all.indexOf(lastSibling);
      if (sibIdx >= 0) insertAt = sibIdx + 1;
    } else {
      const uIdx = all.indexOf(userMsg);
      if (uIdx >= 0) insertAt = uIdx + 1;
    }
    all.splice(insertAt, 0, assistantMsg);
    pruneVersions(state, userMsg.id);

    const runId = nextRunSeq++;
    const stream = {
      runId,
      msgId: assistantMsg.id,
      aborted: false,
      timers: [],
    };
    state.activeStream = stream;

    app.setSendingState(true, 'waiting');
    app.renderMessages(true);

    const scheduleTimer = (fn, ms) => {
      const t = setTimeout(() => {
        if (stream.aborted || state.activeStream?.runId !== runId) return;
        fn();
      }, ms);
      stream.timers.push(t);
    };

    // 供自动化验证「停止后迟到数据不会覆盖已停止回答」的明确注入钩子
    app._lastStreamRun = {
      runId,
      injectLateChunk(chunk) {
        if (stream.aborted || state.activeStream?.runId !== runId || assistantMsg.stopped) {
          return false;
        }
        assistantMsg.content += chunk;
        app.renderSingleMessage(assistantMsg.id);
        return true;
      },
    };

    // 1. 失败分支
    if (activeErr !== 'none' && activeErr !== 'length_limit') {
      const delay = activeErr === 'unconfigured' || activeErr === 'vision_unsupported' ? 120 : 280;
      scheduleTimer(() => {
        const errObj = buildErrorPayload(activeErr, eff, requestMeta);
        assistantMsg.pending = false;
        assistantMsg.streamStage = 'error';
        assistantMsg.error = true;
        assistantMsg.errorInfo = errObj.errorInfo;
        assistantMsg.content = errObj.content;
        state.activeStream = null;
        app.setSendingState(false, 'idle');
        app.renderMessages(false);
      }, delay);
      return;
    }

    // 2. 渐进式流式分支
    const needSearch = payload.searchEvidence.length > 0 || state.simSearchMode === 'fail';
    let tOffset = 140;

    if (needSearch) {
      scheduleTimer(() => {
        assistantMsg.streamStage = 'searching';
        app.setSendingState(true, 'searching');
        app.renderSingleMessage(assistantMsg.id);
      }, tOffset);
      tOffset += 220;
    }

    const fullText = activeErr === 'length_limit'
      ? `${payload.fullText.slice(0, Math.floor(payload.fullText.length * 0.68))}\n\n（由于达到本次输出 Token 上限，以上内容已截断保留…）`
      : payload.fullText;

    const chunkSize = Math.max(24, Math.ceil(fullText.length / 8));
    const chunks = [];
    for (let i = 0; i < fullText.length; i += chunkSize) {
      chunks.push(fullText.slice(i, i + chunkSize));
    }

    chunks.forEach((chunk, idx) => {
      scheduleTimer(() => {
        if (idx === 0) {
          assistantMsg.pending = false;
          assistantMsg.streamStage = idx >= chunks.length - 2 ? 'finalizing' : 'generating';
          app.setSendingState(true, assistantMsg.streamStage);
        }
        assistantMsg.content += chunk;
        app.renderSingleMessage(assistantMsg.id);
        app.autoFollowIfEnabled();
      }, tOffset + idx * 75);
    });

    const endMs = tOffset + chunks.length * 75 + 60;
    scheduleTimer(() => {
      assistantMsg.pending = false;
      assistantMsg.streamStage = 'done';
      if (activeErr === 'length_limit') {
        assistantMsg.finishReason = 'max_tokens';
      }
      if (state.simSearchMode === 'fail') {
        assistantMsg.searchFailedNotice = '外部检索服务本次请求失败，以下内容未引用外部网页来源（不编造参考链接）。';
        assistantMsg.searchEvidence = [];
      } else {
        assistantMsg.searchEvidence = payload.searchEvidence;
      }
      assistantMsg.tokenUsage = payload.tokenUsage;
      assistantMsg.costUsd = payload.costUsd;
      state.activeStream = null;
      app.setSendingState(false, 'idle');
      app.renderMessages(false);
      app.autoFollowIfEnabled();
      app.renderRightInspector();
    }, endMs);
  }

  function stopActiveStream(app, opts = {}) {
    const stream = app.state.activeStream;
    if (!stream) return false;
    stream.aborted = true;
    stream.timers.forEach((t) => clearTimeout(t));
    stream.timers = [];
    app.state.activeStream = null;

    const msg = (app.state.messages || []).find((m) => m.id === stream.msgId);
    if (msg) {
      msg.pending = false;
      msg.stopped = true;
      msg.streamStage = 'stopped';
      if (!msg.content.trim()) {
        msg.content = '（已在首字生成前主动停止，无残留伪造输出。）';
      }
    }
    app.setSendingState(false, 'idle');
    if (!opts.silent) {
      app.renderMessages(false);
      notify('已停止生成，已保留当前回复内容');
    }
    return true;
  }

  window.CoachMessages = {
    activeMessages,
    versionGroup,
    isActiveVersion,
    visibleTimelineMessages,
    searchAllHistory,
    cycleVersion,
    togglePinVersion,
    deleteSingleVersion,
    deleteMessage,
    openClearHistorySheet,
    openEditPromptSheet,
    generateReplyForUserMsg,
    stopActiveStream,
  };
})();
