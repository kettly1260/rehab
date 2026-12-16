/* Tide AI Coach 主控制器：Tide × Personal Intelligence × Editorial Conversation
   - 移动端极简顶部控制 + 底部悬浮玻璃输入层；桌面端三栏宽屏编辑阅读布局（可收起侧栏）
   - IME 中文输入法组合保护、草稿恢复、向上阅读暂停自动跟随、1,040 条冷历史窗口与直达跳转
   - 跨模块上下文移交（进入不自动发送）、活动训练浮条协同与完整演示控制台 */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;
  const F = window.CoachFixtures;
  const M = window.CoachModels;
  const C = window.CoachContext;
  const A = window.CoachAttachments;
  const E = window.CoachEvidence;
  const MSG = window.CoachMessages;

  const DRAFT_KEY = 'rehab.tide.v3x.coachDraft';
  const PAGE_STATE_KEY = 'rehab.tide.v3x.coachPageState';

  const $ = (id) => document.getElementById(id);

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function createInitialState() {
    let savedMeta = {};
    try {
      const raw = sessionStorage.getItem(PAGE_STATE_KEY);
      if (raw) savedMeta = JSON.parse(raw);
    } catch {}

    const params = new URLSearchParams(location.search);
    const presetParam = params.get('preset');
    const goalParam = params.get('goal');
    const convPreset = ['standard', 'empty', 'large'].includes(presetParam) ? presetParam : 'standard';

    const messages = convPreset === 'empty'
      ? []
      : convPreset === 'large'
        ? F.generateLargeHistory(1040)
        : F.seededMessages();

    return {
      goalProfileId: F.HEALTH_DATASETS[goalParam] ? goalParam : 'multi',
      convPreset,
      messages,
      chatRange: savedMeta.chatRange || 'today',
      renderWindow: 40,
      searchOpen: Boolean(savedMeta.searchOpen || savedMeta.searchQuery),
      searchQuery: savedMeta.searchQuery || '',
      searchIncludeAll: Boolean(savedMeta.searchIncludeAll),
      activeHitId: null,
      contextMode: 'auto',
      enabledContexts: { diet: true, training: true, weight: true, goal: true },
      activeTemplateId: 'tpl-custom',
      promptPrefs: clone(F.DEFAULT_PROMPT_PREFS),
      taskRoutes: clone(F.DEFAULT_TASK_ROUTES),
      tempOverrides: {},
      favoriteModels: ['prof-claude::claude-3-7-sonnet', 'prof-openai::gpt-4o'],
      recentModels: {
        'advice.chat': ['prof-claude::claude-3-7-sonnet', 'prof-openai::gpt-4o'],
        'advice.vision': ['prof-openai::gpt-4o', 'prof-gemini::gemini-3-pro'],
      },
      pickerScope: 'current',
      networkMode: 'auto',
      acpEnabled: false,
      simErrorMode: 'none',
      simSearchMode: 'normal',
      enterToSend: true,
      insightsExpanded: false,
      quickSuggestionsExpanded: false,
      leftCollapsed: false,
      rightCollapsed: false,
      rightTab: 'preview', // 'preview' | 'evidence'
      selectedMsgId: null,
      draftAttachments: [],
      savedRoutines: clone(F.HEALTH_DATASETS.multi.routines || []),
      pendingProposals: [],
      expandedLongIds: new Set(),
      activeStream: null,
      userScrollPaused: false,
      hasUnseenContent: false,
      jumpDockPinned: false,
      isComposing: false,
      handoff: null,
      handoffRangeMode: 'auto',
      lastSimulatedRequest: null,
    };
  }

  const state = createInitialState();
  let undoTimer = null;

  function persistPageState() {
    try {
      sessionStorage.setItem(PAGE_STATE_KEY, JSON.stringify({
        chatRange: state.chatRange,
        searchOpen: state.searchOpen,
        searchQuery: state.searchQuery,
        searchIncludeAll: state.searchIncludeAll,
      }));
    } catch {}
  }

  function getPromptText() {
    return String($('coPrompt')?.value || '');
  }

  function setPromptText(val) {
    const ta = $('coPrompt');
    if (!ta) return;
    ta.value = String(val || '');
    autoResizePrompt();
    try {
      if (ta.value) sessionStorage.setItem(DRAFT_KEY, ta.value);
      else sessionStorage.removeItem(DRAFT_KEY);
    } catch {}
    updateSendButton();
    requestAnimationFrame(syncComposerInset);
  }

  function autoResizePrompt() {
    const ta = $('coPrompt');
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(132, Math.max(36, ta.scrollHeight))}px`;
    syncComposerInset();
  }

  function syncComposerInset() {
    const wrap = document.querySelector('.coComposerWrap');
    const center = $('coCenter');
    if (!wrap || !center) return;
    if (window.innerWidth >= 1024) {
      center.style.removeProperty('--co-bottom-space');
      return;
    }
    const rect = wrap.getBoundingClientRect();
    if (!rect.height) return;
    const occupiedFromBottom = Math.max(0, window.innerHeight - rect.top);
    center.style.setProperty('--co-bottom-space', `${Math.ceil(occupiedFromBottom + 22)}px`);
  }

  function showUndoBar(label, onUndo) {
    const bar = $('coUndoBar');
    if (!bar) return;
    clearTimeout(undoTimer);
    bar.replaceChildren(
      el('span', '', label),
      button('撤销', 'tideMiniBtn accent', () => {
        clearTimeout(undoTimer);
        bar.hidden = true;
        onUndo?.();
      }),
    );
    bar.hidden = false;
    undoTimer = setTimeout(() => { bar.hidden = true; }, 5000);
  }

  /* ---------- 跨模块上下文移交 & 活动训练浮条 ---------- */

  function initHandoffAndSessionBar() {
    const handoff = window.TideShell?.coachHandoff?.peek?.();
    if (handoff && handoff.source) {
      state.handoff = handoff;
      if (handoff.contexts) {
        state.enabledContexts = { ...state.enabledContexts, ...handoff.contexts };
      }
      if (handoff.prompt && !getPromptText()) {
        setPromptText(handoff.prompt);
      }
    }

    const activeDemo = window.TideShell?.workoutDemoSession?.get?.();
    if (activeDemo) {
      showActiveWorkoutBar(activeDemo);
    }
  }

  function showActiveWorkoutBar(info) {
    document.documentElement.classList.toggle('co-has-session-bar', Boolean(info));
    if (!info) {
      window.TideShell?.sessionBar?.hide();
      return;
    }
    window.TideShell?.sessionBar?.show({
      title: info.title || '右膝稳定性训练（演示）',
      sub: info.sub || '后台计时运行中 · 切换 Coach 不创建第二套训练会话',
      pct: info.pct || '45%',
      paused: Boolean(info.paused),
      onTogglePause: () => {
        const next = { ...info, paused: !info.paused, sub: !info.paused ? '已暂停计时 · 不影响 Coach 对话' : '继续计时 · 不影响 Coach 对话' };
        window.TideShell?.workoutDemoSession?.set(next);
        showActiveWorkoutBar(next);
      },
      onOpen: () => { location.href = 'workout.html'; },
      onStop: () => {
        window.TideShell?.workoutDemoSession?.set(null);
        window.TideShell?.sessionBar?.hide();
        notify('已结束演示训练保活条');
      },
    });
  }

  function renderHandoffBanner() {
    const host = $('coHandoffBanner');
    if (!host) return;
    if (!state.handoff) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }
    const h = state.handoff;
    host.hidden = false;
    const strip = el('div', 'tideStrip coHandoffStrip');
    strip.append(icon('spark'));
    const body = el('div', 'tideStripBody');
    const sourceMap = { today: '今日洞察', records: '记录模块', workout: '训练结算' };
    const metaBits = [
      sourceMap[h.source] || '跨模块移交',
      h.topic || '上下文分析',
      h.dateStart ? (h.dateEnd && h.dateEnd !== h.dateStart ? `${h.dateStart} 至 ${h.dateEnd}` : h.dateStart) : '',
      h.reportKey ? `${h.reportKey}${h.reportVersion ? ` (${h.reportVersion})` : ''}` : '',
      h.rxVersion ? `处方 ${h.rxVersion}` : '',
    ].filter(Boolean);
    body.append(
      el('strong', '', `${metaBits.join(' · ')}（未自动发送）`),
      el('small', '', `${h.summary || '已预填分析上下文与问题，请在确认数据依据后手动点击发送。'}（跨页演示摘要尚未接入生产数据库，由 Sol 后续桥接）`),
    );
    const acts = el('div', 'tideStripActions');
    if (h.returnUrl) {
      acts.append(button(h.returnLabel || '返回来源', 'tideMiniBtn accent', () => {
        location.href = h.returnUrl;
      }));
    }
    acts.append(button('清除', 'tideMiniBtn', () => {
      state.handoff = null;
      state.handoffRangeMode = 'auto';
      window.TideShell?.coachHandoff?.clear?.();
      try {
        const u = new URL(location.href);
        ['from', 'topic', 'date', 'start', 'end', 'reportKey', 'reportVer', 'returnUrl', 'prompt'].forEach((k) => u.searchParams.delete(k));
        history.replaceState(null, '', u.pathname + (u.searchParams.toString() ? `?${u.searchParams.toString()}` : '') + u.hash);
      } catch {}
      renderHandoffBanner();
      onModelOrContextChanged();
    }));
    strip.append(body, acts);
    host.replaceChildren(strip);
  }

  /* ---------- 本地健康洞察（按需展开） & 建议提问 ---------- */

  function quickPromptsForState() {
    const ds = F.HEALTH_DATASETS[state.goalProfileId] || F.HEALTH_DATASETS.multi;
    if (state.goalProfileId === 'empty-data') {
      return [
        { label: '我刚使用 Rehab，如何开始记录基础数据？', action: 'fill' },
        { label: '前往「记录」录入第一条饮食或体重 →', action: 'goto_records' },
      ];
    }
    if (state.goalProfileId === 'rehab') {
      return [
        { label: '分析最近康复训练、疼痛反馈与 R8 处方是否匹配', action: 'fill' },
        { label: '查看坐姿伸膝 45–60° 与观察中动作的注意事项', action: 'fill' },
        { label: '本周休息日与温和负荷安排合理吗？', action: 'fill' },
      ];
    }
    if (state.goalProfileId === 'gain') {
      return [
        { label: '分析本周力量训练容量与蛋白质盈余是否达标', action: 'fill' },
        { label: '在保护右膝的前提下，上肢与下肢怎么分配？', action: 'fill' },
        { label: '结合今日饮食给出睡前加餐建议', action: 'fill' },
      ];
    }
    return [
      { label: '分析最近康复训练与疼痛变化（依据 R8 处方）', action: 'fill' },
      { label: '分析本周多目标训练负荷是否合理', action: 'fill' },
      { label: '分析近两周体重变化趋势与平台期可能原因', action: 'fill' },
      { label: '根据今日饮食提供晚餐蛋白质与营养建议', action: 'fill' },
      { label: '深入解读 2026-W50 周报与降载评估结论', action: 'fill' },
    ];
  }

  function renderInsightsBar() {
    const host = $('coInsights');
    if (!host) return;
    const ds = F.HEALTH_DATASETS[state.goalProfileId] || F.HEALTH_DATASETS.multi;
    const diag = F.diagnoseLocalRules(ds);
    const hasMessages = MSG.activeMessages(state.messages).length > 0;
    if (!hasMessages && state.goalProfileId === 'empty-data') {
      host.hidden = true;
      host.replaceChildren();
      return;
    }
    host.hidden = false;
    const topRule = diag.rules[0];

    const box = el('section', `coInsightBar${state.insightsExpanded ? ' is-open' : ''}`);
    const head = button('', 'coInsightHead', () => {
      state.insightsExpanded = !state.insightsExpanded;
      renderInsightsBar();
    });
    head.setAttribute('aria-expanded', String(state.insightsExpanded));
    const badgeCls = topRule?.severity === 'stop' ? 'stop' : topRule?.severity === 'warn' ? 'warn' : 'ok';
    head.append(
      icon('shield'),
      el('span', `tideBadge ${badgeCls}`, topRule?.tag || '已记录事实'),
      el('strong', '', topRule ? topRule.title : '今日健康洞察与规则检查'),
      el('small', 'coInsightSub', topRule ? topRule.subtitle : '按需展开查看数据依据'),
      icon(state.insightsExpanded ? 'up' : 'down', 'trail'),
    );
    box.append(head);

    if (state.insightsExpanded) {
      const body = el('div', 'coInsightBody');
      const m = diag.metrics;
      const facts = el('div', 'coInsightFacts');
      [
        ['今日训练', m.trainCountToday != null ? `${m.trainCountToday} 次` : '--'],
        ['今日蛋白', m.proIntake != null ? `${m.proIntake}${m.proGoal ? `/${m.proGoal}` : ''} g` : '未记'],
        ['今日热量', m.calIntake != null ? `${m.calIntake}${m.calGoal ? `/${m.calGoal}` : ''} kcal` : '未记'],
        ['有效处方', m.rxVersion || '无'],
      ].forEach(([k, v]) => {
        const cell = el('div', 'coFactCell');
        cell.append(el('span', '', k), el('strong', '', v));
        facts.append(cell);
      });
      body.append(facts);

      diag.rules.forEach((r) => {
        const rc = el('div', 'coRuleCard');
        const rt = el('div', 'coRuleTop');
        rt.append(el('span', `tideBadge ${r.severity === 'stop' ? 'stop' : r.severity === 'warn' ? 'warn' : ''}`, r.tag), el('strong', '', r.title));
        const rAct = button('围绕此规则问 AI', 'tideMiniBtn accent', () => {
          setPromptText(r.prompt);
          $('coPrompt')?.focus();
        });
        rc.append(rt, el('small', 'secondary', r.fact), rAct);
        body.append(rc);
      });

      if (hasMessages) {
        const qWrap = el('div', 'coQuickGrid compact');
        quickPromptsForState().forEach((q) => {
          const qb = button(q.label, 'coQuickChip', () => {
            if (q.action === 'goto_records') { location.href = 'records.html'; return; }
            setPromptText(q.label);
            $('coPrompt')?.focus();
          });
          qWrap.append(qb);
        });
        body.append(el('small', 'secondary', '快速提问（已折叠收纳，避免遮挡对话）'), qWrap);
      }
      box.append(body);
    }

    host.replaceChildren(box);
  }

  /* ---------- 历史时间线、搜索面板与消息渲染 ---------- */

  function renderLeftRailAndSearch() {
    const rangeGroups = [document.getElementById('coLeftRangeTabs'), document.getElementById('coMobileRangeTabs')].filter(Boolean);
    const ranges = [['today', '今日'], ['week', '7天'], ['month', '30天'], ['all', '全部']];
    rangeGroups.forEach((grp) => {
      grp.replaceChildren(...ranges.map(([k, lbl]) => {
        const b = button(lbl, 'tideChip', () => {
          state.chatRange = k;
          state.renderWindow = 40;
          persistPageState();
          renderLeftRailAndSearch();
          renderMessages(false);
          renderRightInspector();
        });
        b.setAttribute('aria-pressed', String(state.chatRange === k));
        return b;
      }));
    });

    const mobileSearchHost = $('coMobileSearchPanel');
    if (mobileSearchHost) {
      mobileSearchHost.hidden = !state.searchOpen;
    }

    // 同步桌面端搜索输入框与全历史开关
    const inputs = [document.getElementById('coDesktopSearchInp'), document.getElementById('coMobileSearchInp')].filter(Boolean);
    inputs.forEach((inp) => {
      if (inp.value !== state.searchQuery) inp.value = state.searchQuery;
    });
    const toggles = [document.getElementById('coDesktopSearchAll'), document.getElementById('coMobileSearchAll')].filter(Boolean);
    toggles.forEach((cb) => {
      cb.checked = state.searchIncludeAll;
    });

    const hits = MSG.searchAllHistory(state, state.searchQuery, state.searchIncludeAll);
    const resultHosts = [document.getElementById('coDesktopSearchResults'), document.getElementById('coMobileSearchResults')].filter(Boolean);

    resultHosts.forEach((host) => {
      if (!state.searchQuery.trim()) {
        // 桌面左侧显示日期与会话快捷索引
        const visible = MSG.visibleTimelineMessages(state);
        const dateSet = [...new Set(visible.map((m) => String(m.at || '').slice(0, 10)))].reverse().slice(0, 8);
        if (!dateSet.length) {
          host.replaceChildren(el('p', 'note', '输入关键词、日期（如 2026-10-18）或模型名称（如 gemini）搜索记录。'));
        } else {
          const idxList = el('div', 'coDateIndex');
          idxList.append(el('small', 'secondary', `当前范围日期索引（${visible.length} 条）`));
          dateSet.forEach((d) => {
            const count = visible.filter((m) => String(m.at || '').slice(0, 10) === d).length;
            idxList.append(button(`${d} · ${count} 条`, 'coIndexBtn', () => jumpToDate(d)));
          });
          host.replaceChildren(idxList);
        }
        return;
      }

      if (!hits.length) {
        host.replaceChildren(el('p', 'note', state.searchIncludeAll ? '全部历史中暂无匹配消息。' : '当前范围暂无匹配，可勾选「搜全部历史」检索冷历史。'));
        return;
      }

      const list = el('div', 'coSearchHitList');
      list.append(el('small', 'secondary', `找到 ${hits.length} 条匹配（点击定位原消息）`));
      hits.slice(0, 30).forEach((h) => {
        const btn = button('', 'coSearchHit', () => jumpToMessage(h.id));
        const top = el('div', 'coSearchHitHead');
        top.append(el('strong', '', h.role === 'user' ? '我的提问' : 'AI 回答'), el('span', '', `${h.date}${h.model ? ` · ${h.model}` : ''}`));
        const snip = el('small', '', h.snippet);
        E.highlightElementText(snip, state.searchQuery);
        btn.append(top, snip);
        list.append(btn);
      });
      host.replaceChildren(list);
    });
  }

  function jumpToDate(dateStr) {
    const target = MSG.visibleTimelineMessages(state).find((m) => String(m.at || '').slice(0, 10) === dateStr);
    if (target) jumpToMessage(target.id);
  }

  function jumpToMessage(msgId) {
    const allVis = MSG.visibleTimelineMessages(state);
    let idx = allVis.findIndex((m) => m.id === msgId);
    if (idx < 0) {
      // 目标消息在更早时间范围，自动切换至「全部」以定位冷历史
      state.chatRange = 'all';
      persistPageState();
      renderLeftRailAndSearch();
      const fullVis = MSG.visibleTimelineMessages(state);
      idx = fullVis.findIndex((m) => m.id === msgId);
      if (idx < 0) return;
      const distFromEnd = fullVis.length - idx;
      if (distFromEnd > state.renderWindow) {
        state.renderWindow = Math.min(fullVis.length, distFromEnd + 10);
      }
    } else {
      const distFromEnd = allVis.length - idx;
      if (distFromEnd > state.renderWindow) {
        state.renderWindow = Math.min(allVis.length, distFromEnd + 10);
      }
    }
    state.activeHitId = msgId;
    state.selectedMsgId = msgId;
    renderMessages(false);
    renderRightInspector();
    requestAnimationFrame(() => {
      const node = document.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`);
      node?.scrollIntoView({ block: 'center', behavior: 'auto' });
    });
  }

  function buildMessageNode(msg) {
    const isUser = msg.role === 'user';
    const isSelected = state.selectedMsgId === msg.id;
    const isHit = state.activeHitId === msg.id;
    const article = el('article', `coMsg ${isUser ? 'is-user' : 'is-ai'}${isSelected ? ' is-selected' : ''}${isHit ? ' is-hit' : ''}${msg.error ? ' is-error' : ''}`);
    article.dataset.msgId = msg.id;

    if (isUser) {
      const bubble = el('div', 'coUserBubble');
      if (Array.isArray(msg.attachments) && msg.attachments.length) {
        const attRow = el('div', 'coMsgAttRow');
        msg.attachments.forEach((att) => {
          const chip = button('', 'coMsgAttChip', () => A.openAttachmentDetail(appApi, att));
          if (att.kind === 'image' && att.thumb) {
            const img = el('img', 'coMsgAttThumb');
            img.src = att.thumb;
            img.alt = '';
            chip.append(img);
          } else {
            chip.append(icon(att.kind === 'image' ? 'image' : 'fileText'));
          }
          const lbl = att.metaOnly ? `${att.name} · 仅元信息` : att.truncated ? `${att.name} · 已截断` : att.name;
          chip.append(el('span', '', lbl));
          attRow.append(chip);
        });
        bubble.append(attRow);
      }

      const txt = el('p', 'coUserText', msg.content || '');
      if (state.searchQuery.trim()) E.highlightElementText(txt, state.searchQuery);
      bubble.append(txt);

      const foot = el('div', 'coUserFoot');
      foot.append(el('time', '', String(msg.at || '').slice(11, 16) || ''));
      if (msg.editedAt) foot.append(el('span', '', '· 已编辑'));
      const actions = el('div', 'coMsgInlineActions');
      actions.append(
        button('编辑重问', 'coMiniLink', () => MSG.openEditPromptSheet(appApi, msg.id)),
        button('删除', 'coMiniLink danger', () => MSG.deleteMessage(appApi, msg.id)),
      );
      foot.append(actions);
      bubble.append(foot);
      article.append(bubble);
      return article;
    }

    // AI 回答（Editorial Paper Prose）
    const head = el('div', 'coAiHead');
    const author = el('div', 'coAiAuthor');
    author.append(
      icon('spark'),
      el('strong', '', 'AI 教练'),
      el('span', 'tideBadge', '模拟'),
    );
    if (msg.fallbackUsedFrom) {
      author.append(el('span', 'tideBadge ok', `备用完成：${msg.modelDisplayName || msg.model}`));
    } else if (msg.model) {
      author.append(el('span', 'coAiModelTag', msg.modelDisplayName || msg.model));
    }
    if (msg.stopped) author.append(el('span', 'tideBadge stop', '已停止'));
    if (msg.finishReason && /max_tokens|length/i.test(msg.finishReason)) author.append(el('span', 'tideBadge warn', '达到上限'));
    if (msg.pending) {
      const stageMap = {
        waiting: '等待首字…',
        searching: '正在模拟检索资料…',
        generating: '正在生成回答…',
        finalizing: '正在整理回答…',
      };
      author.append(el('span', 'coStreamBadge', stageMap[msg.streamStage] || '生成中…'));
    }

    const headRight = el('div', 'coAiHeadRight');
    const verGrp = msg._versionGroup || [msg];
    if (verGrp.length > 1) {
      const rootId = msg.replyToId || msg.id;
      const activeIdx = Math.max(0, verGrp.findIndex((v) => v.id === msg.id));
      const vBox = el('div', 'coVerSwitch');
      const prevB = button('', 'coIconBtn', () => MSG.cycleVersion(appApi, rootId, -1));
      prevB.setAttribute('aria-label', '上一版本');
      prevB.append(icon('left'));
      const nextB = button('', 'coIconBtn', () => MSG.cycleVersion(appApi, rootId, 1));
      nextB.setAttribute('aria-label', '下一版本');
      nextB.append(icon('right'));
      const pinB = button('', `coIconBtn${msg.versionPinned ? ' is-active' : ''}`, () => MSG.togglePinVersion(appApi, rootId, msg.id));
      pinB.setAttribute('aria-label', msg.versionPinned ? '取消星标版本' : '星标此版本');
      pinB.append(icon(msg.versionPinned ? 'starFilled' : 'star'));
      vBox.append(prevB, el('span', 'coVerLabel', `${activeIdx + 1}/${verGrp.length}`), nextB, pinB);
      headRight.append(vBox);
    }

    head.append(author, headRight);
    article.append(head);

    // 正文区域与长回复折叠
    const raw = String(msg.content || '');
    const isLong = !msg.pending && !state.searchQuery.trim() && raw.length > F.LONG_REPLY_THRESHOLD;
    const isExpanded = state.expandedLongIds.has(msg.id);
    let shownText = raw;
    if (isLong && !isExpanded) {
      const cutAt = raw.indexOf('\n### 四、');
      shownText = cutAt > 400 ? raw.slice(0, cutAt).trimEnd() : raw.slice(0, 920);
    }

    if (msg.pending && !raw) {
      const skel = el('div', 'coSkeleton');
      skel.append(el('i'), el('i'), el('i'));
      article.append(skel);
    } else if (msg.error) {
      article.append(buildErrorCard(msg));
    } else {
      const body = E.renderMarkdownNode(shownText, state.searchQuery.trim());
      article.append(body);
      if (isLong) {
        const foldBar = el('div', 'coLongToggleBar');
        if (!isExpanded) {
          foldBar.append(el('small', 'secondary', `为保持对话浏览节奏已折叠显示（全文 ${raw.length.toLocaleString()} 字符，未删除或裁剪模型输出）`));
        }
        foldBar.append(button(isExpanded ? '收起长回复' : `展开完整回复（共 ${raw.length.toLocaleString()} 字符）`, 'tideMiniBtn accent', () => {
          if (isExpanded) state.expandedLongIds.delete(msg.id);
          else state.expandedLongIds.add(msg.id);
          renderMessages(false);
        }));
        article.append(foldBar);
      }
    }

    if (msg.stopped) {
      const stNotice = el('div', 'coNoticeStrip stop');
      stNotice.append(icon('stop'), el('span', '', '已主动停止生成，上方部分回复已完整保留；可继续追问或重新生成。'));
      article.append(stNotice);
    }

    if (msg.finishReason && /max_tokens|length/i.test(msg.finishReason)) {
      const lim = el('div', 'coNoticeStrip warn');
      lim.append(icon('alert'), el('span', '', '回复达到模型输出上限，结尾可能未说完。'));
      lim.append(button('继续生成后续', 'tideMiniBtn accent', () => {
        setPromptText('请接着上一条未说完的内容继续补充完整。');
        sendCurrentPrompt();
      }));
      article.append(lim);
    }

    if (msg.searchFailedNotice) {
      const sf = el('div', 'coNoticeStrip warn');
      sf.append(icon('alert'), el('span', '', msg.searchFailedNotice));
      article.append(sf);
    }

    // 方案库保存与 Plan Studio 只读提案入口
    const routines = !msg.pending && !msg.error ? E.extractRoutineBlocks(raw) : [];
    if (routines.length || msg.planProposal) {
      const linkRow = el('div', 'coLinkActions');
      routines.forEach((rt) => {
        linkRow.append(button(`核对并保存「${rt.name}」至方案库`, 'tideMiniBtn accent', () => E.openRoutineSaveSheet(appApi, rt)));
      });
      if (msg.planProposal) {
        linkRow.append(button('预览计划调整并移交 Plan Studio', 'tideMiniBtn', () => E.openPlanProposalSheet(appApi, msg.planProposal)));
      }
      article.append(linkRow);
    }

    // 证据与外部来源折叠面板
    const webFold = E.renderWebSourcesFold(msg.searchEvidence, () => E.openWebSourcesSheet(msg));
    if (webFold) article.append(webFold);
    const evFold = E.renderContextEvidenceFold(msg.contextEvidence);
    if (evFold) article.append(evFold);

    // 底部常用操作 + 更多菜单（避免将所有版本操作平铺）
    if (!msg.pending) {
      const foot = el('div', 'coAiFoot');
      foot.append(
        button('复制', 'coMiniLink', () => {
          navigator.clipboard?.writeText?.(raw).catch(() => {});
          notify('已复制回答内容');
        }),
        button('重新生成', 'coMiniLink', () => {
          const u = MSG.activeMessages(state.messages).find((m) => m.id === msg.replyToId);
          if (u) MSG.generateReplyForUserMsg(appApi, u);
        }),
        button('详情与依据', 'coMiniLink', () => {
          state.selectedMsgId = msg.id;
          state.rightTab = 'evidence';
          renderRightInspector();
          if (window.innerWidth < 1024) openMessageDetailSheet(msg);
          else notify('已在右侧检查区更新该回答的详情与数据依据');
        }),
        button('更多', 'coMiniLink', () => openMessageMoreSheet(msg)),
      );
      article.append(foot);
    }

    return article;
  }

  function buildErrorCard(msg) {
    const info = msg.errorInfo || {};
    const card = el('div', 'coErrorCard');
    const head = el('div', 'coErrorHead');
    head.append(icon('alert'), el('strong', '', msg.content || '请求失败'));
    card.append(head);

    const acts = el('div', 'coErrorActions');
    const actTypes = info.actions || ['retry'];
    const uMsg = MSG.activeMessages(state.messages).find((m) => m.id === msg.replyToId);

    if (actTypes.includes('light') && uMsg) {
      acts.append(button('轻量重试', 'tideMiniBtn accent', () => MSG.generateReplyForUserMsg(appApi, uMsg, { contextModeOverride: 'light', bypassSimError: true })));
    }
    if (actTypes.includes('none') && uMsg) {
      acts.append(button('仅提问重试', 'tideMiniBtn', () => MSG.generateReplyForUserMsg(appApi, uMsg, { contextModeOverride: 'none', bypassSimError: true })));
    }
    if (actTypes.includes('fallback') && uMsg) {
      const route = state.taskRoutes[msg.taskId || 'advice.chat'];
      const fbRef = route?.fallbacks?.[0];
      const fbModel = fbRef ? M.findModel(fbRef.profileId, fbRef.modelId) : F.MODELS[2];
      acts.append(button(`使用备用模型 (${fbModel.displayName}) 重试`, 'tideMiniBtn accent', () => {
        MSG.generateReplyForUserMsg(appApi, uMsg, { forceTarget: fbModel, fallbackFrom: msg.model, bypassSimError: true });
      }));
    }
    if (actTypes.includes('retry') && uMsg) {
      acts.append(button('重新发送', 'tideMiniBtn accent', () => MSG.generateReplyForUserMsg(appApi, uMsg, { bypassSimError: true })));
    }
    if (actTypes.includes('switch')) {
      acts.append(button('切换模型', 'tideMiniBtn', () => M.openModelPicker(appApi, msg.taskId)));
    }
    if (actTypes.includes('switch_vision')) {
      acts.append(button('切换视觉模型', 'tideMiniBtn accent', () => M.openModelPicker(appApi, 'advice.vision')));
    }
    if (actTypes.includes('strip_images') && uMsg) {
      acts.append(button('移除图片仅用文本重问', 'tideMiniBtn', () => {
        uMsg.attachments = (uMsg.attachments || []).filter((a) => a.kind !== 'image');
        MSG.generateReplyForUserMsg(appApi, uMsg, { bypassSimError: true });
      }));
    }
    if (actTypes.includes('profile')) {
      acts.append(button('前往 AI 配置（Profile）', 'tideMiniBtn', () => {
        window.TideShell?.coachHandoff?.set({
          source: 'ai-coach',
          returnUrl: 'coach.html',
          returnLabel: '返回 AI 教练',
          topic: 'AI 供应商与凭据排查',
        });
        location.href = 'profile.html?from=ai-coach&section=ai-providers';
      }));
    }
    card.append(acts);

    const det = el('details', 'coRawFold');
    det.append(el('summary', '', '查看失败诊断详情（已脱敏，不含 API 凭据）'));
    const grid = el('div', 'coDiagGrid');
    [
      ['错误分类', info.type || 'unknown'],
      ['HTTP / 错误码', `${info.status || '无'} · ${info.code || ''}`],
      ['供应商 / 模型', `${info.provider || ''} · ${info.model || ''}`],
      ['请求时间 / 长度', `${info.startedAt || ''} · ${info.requestChars || 0} 字符`],
    ].forEach(([k, v]) => {
      const cell = el('div', 'coKvItem');
      cell.append(el('span', '', k), el('strong', '', v));
      grid.append(cell);
    });
    det.append(grid);
    if (info.rawNote) det.append(el('small', 'secondary', info.rawNote));
    card.append(det);

    return card;
  }

  function openMessageDetailSheet(msg) {
    const root = el('div', 'tideForm');
    const card = el('div', 'coSheetCard');
    card.append(
      el('strong', '', `${msg.modelDisplayName || msg.model || 'AI 教练'} · ${msg.provider || ''}`),
      el('small', 'secondary', `时间：${String(msg.at || '').replace('T', ' ')} · 任务：${msg.taskId || 'advice.chat'} · 推理：${msg.reasoningDepth || 'auto'}`),
      el('small', 'secondary', msg.tokenUsage ? `用量：输入 ${msg.tokenUsage.in} / 输出 ${msg.tokenUsage.out} tokens · 模拟费用 $${Number(msg.costUsd || 0).toFixed(4)}` : '用量：流式中断或未计费'),
    );
    root.append(card);
    const ev = E.renderContextEvidenceFold(msg.contextEvidence);
    if (ev) {
      ev.open = true;
      root.append(ev);
    }
    if (msg.searchEvidence?.length) {
      const wf = E.renderWebSourcesFold(msg.searchEvidence);
      if (wf) {
        wf.open = true;
        root.append(wf);
      }
    }
    sheet.present('回答详情与数据依据快照', root);
  }

  function openMessageMoreSheet(msg) {
    const verGrp = msg._versionGroup || [msg];
    const rootId = msg.replyToId || msg.id;
    const items = [
      sheet.option('info', '查看回答详情与快照依据', '模型、Token、模拟费用与实际携带记录', () => {
        sheet.dismiss();
        openMessageDetailSheet(msg);
      }),
    ];
    if (verGrp.length > 1) {
      items.push(
        sheet.option(msg.versionPinned ? 'starFilled' : 'star', msg.versionPinned ? '取消星标版本' : '星标保留此版本', '避免后续版本超过 10 个时被自动清理', () => {
          sheet.dismiss();
          MSG.togglePinVersion(appApi, rootId, msg.id);
        }),
        sheet.option('trash', '仅删除当前回答版本', `保留其余 ${verGrp.length - 1} 个版本（支持撤销）`, () => {
          sheet.dismiss();
          MSG.deleteSingleVersion(appApi, rootId, msg.id);
        }),
      );
    } else {
      items.push(
        sheet.option('trash', '删除此条回答', '支持 5 秒内撤销恢复', () => {
          sheet.dismiss();
          MSG.deleteMessage(appApi, msg.id);
        }),
      );
    }
    sheet.present('更多消息操作', ...items);
  }

  function renderMessages(scrollBottom = false) {
    const host = $('coMessages');
    if (!host) return;

    const visible = MSG.visibleTimelineMessages(state);
    if (!visible.length) {
      const empty = el('div', 'coEmptyState');
      empty.append(
        el('div', 'coEmptyIcon', '').appendChild(icon('spark')).parentNode,
        el('h1', '', 'Rehab 个人健康教练'),
        el('p', 'secondary', state.goalProfileId === 'empty-data'
          ? '当前暂无健康记录。你可以先去「记录」补充饮食/体重/训练，或从下方开启通用健康咨询。'
          : '结合你的健康记录、康复处方 R8 与长期目标进行专业分析（以下为本地模拟交互）。'),
      );
      const grid = el('div', 'coQuickGrid');
      quickPromptsForState().forEach((q) => {
        const b = button(q.label, 'coQuickCard', () => {
          if (q.action === 'goto_records') { location.href = 'records.html'; return; }
          setPromptText(q.label);
          $('coPrompt')?.focus();
        });
        b.append(icon('right', 'trail'));
        grid.append(b);
      });
      empty.append(grid);
      host.replaceChildren(empty);
      updateJumpControls();
      return;
    }

    const total = visible.length;
    const hiddenCount = Math.max(0, total - state.renderWindow);
    const windowed = hiddenCount ? visible.slice(hiddenCount) : visible;

    const frag = document.createDocumentFragment();
    if (hiddenCount > 0) {
      const olderBar = el('div', 'coOlderBar');
      olderBar.append(button(`加载更早记录（还有 ${hiddenCount} 条）`, 'tideMiniBtn', () => {
        state.renderWindow += 60;
        renderMessages(false);
      }));
      frag.append(olderBar);
    }

    let prevDate = '';
    windowed.forEach((msg) => {
      const d = String(msg.at || '').slice(0, 10);
      if (d && d !== prevDate) {
        prevDate = d;
        const sep = el('div', 'coDateSep');
        sep.append(el('span', '', d === F.TODAY ? `今天 · ${d}` : d));
        frag.append(sep);
      }
      frag.append(buildMessageNode(msg));
    });

    host.replaceChildren(frag);
    updateJumpControls();

    if (scrollBottom && !state.userScrollPaused) {
      requestAnimationFrame(() => scrollToLatest(false));
    }
  }

  function renderSingleMessage(msgId) {
    const elNode = document.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`);
    const vis = MSG.visibleTimelineMessages(state);
    const msg = vis.find((m) => m.id === msgId);
    if (!msg) return;
    const fresh = buildMessageNode(msg);
    if (elNode) elNode.replaceWith(fresh);
    else renderMessages(true);
  }

  /* ---------- 自动跟随、手动向上阅读暂停与浮动快速跳转 ---------- */

  function isNearBottom() {
    const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    return max - window.scrollY < 96;
  }

  function scrollToLatest(resume = true) {
    if (resume) {
      state.userScrollPaused = false;
      state.hasUnseenContent = false;
    }
    const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: max, behavior: 'auto' });
    updateNewMsgBadge();
  }

  function autoFollowIfEnabled() {
    if (state.userScrollPaused) {
      state.hasUnseenContent = true;
      updateNewMsgBadge();
      return;
    }
    scrollToLatest(false);
  }

  function updateNewMsgBadge() {
    const btn = $('coNewMsgBtn');
    if (!btn) return;
    btn.hidden = !(state.userScrollPaused && (state.hasUnseenContent || state.activeStream));
  }

  function updateJumpControls() {
    const dock = $('coJumpDock');
    if (!dock) return;
    const count = MSG.visibleTimelineMessages(state).length;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const showOnDemand = count >= 2 && (maxScroll > 120 && (window.scrollY > 90 || state.userScrollPaused || state.jumpDockPinned));
    dock.hidden = !showOnDemand;
  }

  function stepBubble(dir) {
    const nodes = [...document.querySelectorAll('.coMsg')];
    if (!nodes.length) return;
    const mid = window.innerHeight * 0.42;
    let cur = nodes.findIndex((n) => n.getBoundingClientRect().bottom > mid);
    if (cur < 0) cur = nodes.length - 1;
    const next = Math.max(0, Math.min(nodes.length - 1, cur + dir));
    nodes[next]?.scrollIntoView({ block: 'center', behavior: 'auto' });
  }

  /* ---------- 输入区与状态同步 ---------- */

  function renderComposer() {
    const eff = M.resolveEffectiveTarget(state);
    const attachBtn = $('coAttachBtn');
    if (attachBtn) {
      const attCount = state.draftAttachments.length;
      attachBtn.replaceChildren(icon('paperclip'));
      if (attCount > 0) {
        attachBtn.append(el('span', 'coMiniCount', String(attCount)));
      }
      attachBtn.title = attCount ? `已添加 ${attCount} 个附件（点击管理）` : '添加图片或文件附件';
      attachBtn.setAttribute('aria-label', attachBtn.title);
    }

    const chip = $('coModelBtn');
    if (chip) {
      const shortLbl = M.shortDisplayName ? M.shortDisplayName(eff.model) : eff.model.displayName;
      chip.replaceChildren(
        icon(eff.taskId === 'advice.vision' ? 'image' : 'cpu'),
        el('span', 'coModelChipText', eff.isTempOverride ? `${shortLbl} · 临时` : shortLbl),
      );
      chip.title = `${eff.model.displayName}（${eff.model.profileName} · ${eff.model.modelId}${eff.isTempOverride ? ' · 仅本次请求' : ''}）`;
    }

    const tuneBtn = $('coTuneBtn');
    if (tuneBtn) {
      const depth = M.describeDepth(eff.reasoningDepth, eff.model);
      const netLbl = state.networkMode === 'off' ? '离线' : state.networkMode === 'required' ? '必联网' : '自动联网';
      const depthShort = eff.model.capabilities?.reasoning ? depth.shortLabel : '直答';
      const nodes = [icon('sliders'), el('span', '', depthShort)];
      if (state.networkMode !== 'off') {
        nodes.push(icon('globe', 'coSubIcon'));
      }
      tuneBtn.replaceChildren(...nodes);
      tuneBtn.title = `综合设置 · 思考：${depth.label} · ${netLbl}`;
      tuneBtn.setAttribute('aria-label', tuneBtn.title);
    }

    const topCtxBtn = $('coTopCtxBtn');
    const topCtxLbl = $('coTopCtxLabel');
    if (topCtxBtn && topCtxLbl) {
      const modeShort = { auto: '自动', light: '轻量', none: '仅问' }[state.contextMode] || '自动';
      const modeFull = { auto: '自动依据', light: '轻量依据', none: '仅提问' }[state.contextMode] || '自动依据';
      const activeDims = ['diet', 'training', 'weight', 'goal'].filter((k) => state.enabledContexts[k]).length;
      const lbl = state.contextMode === 'auto' && activeDims < 4 ? `${activeDims}/4` : modeShort;
      topCtxLbl.textContent = lbl;
      topCtxBtn.title = `健康上下文：${modeFull}（启用 ${state.contextMode === 'none' ? 0 : activeDims}/4 维度）`;
      topCtxBtn.setAttribute('aria-label', topCtxBtn.title);
    }

    // 附件条与视觉模型兼容性警告
    const attHost = $('coComposerAtts');
    if (attHost) {
      if (!state.draftAttachments.length) {
        attHost.hidden = true;
        attHost.replaceChildren();
      } else {
        attHost.hidden = false;
        const chips = state.draftAttachments.map((att) => {
          const item = el('div', `coDraftAtt${att.status === 'processing' ? ' is-processing' : ''}`);
          const previewBtn = button('', 'coDraftAttMain', () => A.openAttachmentDetail(appApi, att));
          if (att.kind === 'image' && att.thumb) {
            const img = el('img', 'coMsgAttThumb');
            img.src = att.thumb;
            img.alt = '';
            previewBtn.append(img);
          } else {
            previewBtn.append(icon(att.kind === 'image' ? 'image' : 'fileText'));
          }
          const sub = att.status === 'processing'
            ? '处理中…'
            : att.metaOnly
              ? '仅元信息'
              : att.truncated
                ? '已截断(50k)'
                : att.kind === 'unsupported'
                  ? '不支持'
                  : '就绪';
          previewBtn.append(el('span', 'coDraftAttName', att.name), el('small', '', sub));
          const rm = button('', 'coDraftAttRm', () => A.removeAttachment(appApi, att.id));
          rm.setAttribute('aria-label', `移除 ${att.name}`);
          rm.append(icon('close'));
          item.append(previewBtn, rm);
          return item;
        });

        // 视觉不兼容提醒（可一键切换视觉模型或移除图片）
        const hasImages = state.draftAttachments.some((a) => a.kind === 'image');
        if (hasImages && !eff.model.capabilities?.vision) {
          const warn = el('div', 'coVisionWarn');
          warn.append(
            el('span', '', `当前视觉任务模型「${eff.model.displayName}」不支持图片输入`),
            button('切换视觉模型', 'tideMiniBtn accent', () => M.openModelPicker(appApi, 'advice.vision')),
            button('移除图片', 'tideMiniBtn', () => {
              state.draftAttachments = state.draftAttachments.filter((a) => a.kind !== 'image');
              onModelOrContextChanged();
            }),
          );
          attHost.replaceChildren(...chips, warn);
        } else {
          attHost.replaceChildren(...chips);
        }
      }
    }

    updateSendButton();
    requestAnimationFrame(syncComposerInset);
  }

  function updateSendButton() {
    const btn = $('coSendBtn');
    if (!btn) return;
    const isSending = Boolean(state.activeStream);
    const hasText = Boolean(getPromptText().trim());
    const hasReadableAtt = state.draftAttachments.some((a) => a.status !== 'failed');
    btn.disabled = !isSending && !hasText && !hasReadableAtt;
    btn.classList.toggle('is-stop', isSending);
    btn.setAttribute('aria-label', isSending ? '停止生成' : '发送问题');
    btn.title = isSending ? '停止生成' : '发送问题';
    btn.replaceChildren(icon(isSending ? 'stop' : 'send'));
  }

  function setSendingState(active, stage) {
    updateSendButton();
    const st = $('coStreamStatus');
    if (st) {
      if (!active) {
        st.hidden = true;
        st.textContent = '';
      } else {
        const lbl = { waiting: '等待首字…', searching: '正在联网检索…', generating: '正在流式生成…', finalizing: '正在整理回复…' }[stage] || '生成中…';
        st.hidden = false;
        st.textContent = lbl;
      }
    }
  }

  function renderRightInspector() {
    const host = $('coRightBody');
    if (!host) return;
    const tabPreview = $('coTabPreview');
    const tabEvidence = $('coTabEvidence');
    if (tabPreview) tabPreview.setAttribute('aria-pressed', String(state.rightTab === 'preview'));
    if (tabEvidence) tabEvidence.setAttribute('aria-pressed', String(state.rightTab === 'evidence'));

    if (state.rightTab === 'preview') {
      host.replaceChildren(C.renderContextInspectorBody(appApi, true));
      return;
    }

    // 回答证据与来源 Tab
    const vis = MSG.visibleTimelineMessages(state).filter((m) => m.role === 'assistant');
    const target = vis.find((m) => m.id === state.selectedMsgId) || vis[vis.length - 1];
    if (!target) {
      host.replaceChildren(el('p', 'note', '发送问题并获得回答后，可在此检查该回答实际携带的数据依据与外部联网来源。'));
      return;
    }

    const wrap = el('div', 'tideForm');
    const head = el('div', 'coSheetCard');
    head.append(
      el('strong', '', `${target.modelDisplayName || target.model || 'AI 教练'} · 依据快照`),
      el('small', 'secondary', `生成时间：${String(target.at || '').replace('T', ' ')} · 不会因之后改设置而被改写`),
    );
    wrap.append(head);
    const ev = E.renderContextEvidenceFold(target.contextEvidence);
    if (ev) {
      ev.open = true;
      wrap.append(ev);
    }
    const wf = E.renderWebSourcesFold(target.searchEvidence, () => E.openWebSourcesSheet(target));
    if (wf) {
      wf.open = true;
      wrap.append(wf);
    } else {
      wrap.append(el('p', 'note', '该条回答未引用外部联网资料。'));
    }
    host.replaceChildren(wrap);
  }

  function onModelOrContextChanged() {
    renderComposer();
    renderRightInspector();
    renderInsightsBar();
  }

  function sendCurrentPrompt() {
    if (state.activeStream) {
      MSG.stopActiveStream(appApi);
      return;
    }
    const text = getPromptText().trim();
    if (!text && !state.draftAttachments.length) return;

    const userMsg = {
      id: `msg-u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'user',
      at: new Date().toISOString().slice(0, 19),
      content: text || '请分析我附带的图片或文件附件。',
      attachments: state.draftAttachments.map((a) => ({ ...a })),
    };

    const requestSnapshot = M.buildRequestSnapshot(state, {
      attachments: userMsg.attachments,
      consumeTempOverride: true,
    });

    state.messages.push(userMsg);
    state.draftAttachments = [];
    state.userScrollPaused = false;
    state.hasUnseenContent = false;
    state.selectedMsgId = null;

    setPromptText('');
    renderComposer();
    renderInsightsBar();
    renderLeftRailAndSearch();
    MSG.generateReplyForUserMsg(appApi, userMsg, { requestSnapshot });
  }

  /* ---------- 更多菜单与集中演示控制台 ---------- */

  function openMoreMenuSheet() {
    const items = [
      sheet.option('sliders', '本次分析依据与模板设置', '调节自动/轻量/仅提问模式、四维数据与提示词模板', () => {
        sheet.dismiss();
        C.openContextDrawer(appApi);
      }),
      sheet.option('cpu', '综合设置 · 推理、联网与依据', '切换思考深度、联网策略、数据维度与提示词模板', () => {
        sheet.dismiss();
        M.openReasoningAndSearchSheet(appApi);
      }),
      sheet.option('arrowDown', state.jumpDockPinned ? '隐藏快捷跳转工具' : '固定显示快捷跳转工具', '在输入区上方显示或隐藏置顶/段落跳转按钮', () => {
        state.jumpDockPinned = !state.jumpDockPinned;
        updateJumpControls();
        sheet.dismiss(state.jumpDockPinned ? '已固定显示快捷跳转工具' : '已切换为按需显示快捷跳转');
      }),
      sheet.option('sliders', '桌面 Enter 发送设置', state.enterToSend ? '当前：Enter 发送 / Shift+Enter 换行（点击切换）' : '当前：Enter 换行 / Ctrl+Enter 发送（点击切换）', () => {
        state.enterToSend = !state.enterToSend;
        sheet.dismiss(state.enterToSend ? '已切换为 Enter 发送' : '已切换为 Ctrl/Cmd+Enter 发送');
      }),
      sheet.option('info', '演示设置与测试情景开关', '切换目标档案、1,040 条大历史、12 种失败模拟与搜索故障', () => {
        sheet.dismiss();
        openDemoSettingsSheet();
      }),
      sheet.option('trash', '清空全部对话历史', '需要二次确认，防止误删连续历史', () => {
        sheet.dismiss();
        MSG.openClearHistorySheet(appApi);
      }),
    ];
    sheet.present('AI Coach 更多操作', ...items);
  }

  function openDemoSettingsSheet() {
    const root = el('div', 'tideForm');
    root.append(
      sheet.note('演示开关与故障模拟集中收纳于此，绝不干扰正常产品主界面。所有回答、联网与价格均为本地模拟。'),
    );

    const profSel = el('select', 'tideSelect');
    Object.values(F.HEALTH_DATASETS).forEach((ds) => {
      const opt = el('option', '', ds.label);
      opt.value = ds.id;
      opt.selected = state.goalProfileId === ds.id;
      profSel.append(opt);
    });
    profSel.onchange = () => {
      state.goalProfileId = profSel.value;
      onModelOrContextChanged();
      notify(`已切换演示健康档案：${F.HEALTH_DATASETS[profSel.value].label}`);
    };

    const convSel = el('select', 'tideSelect');
    [
      ['standard', '标准多场景演示对话'],
      ['empty', '空状态（无历史对话）'],
      ['large', '大历史压力情景（1,040 条跨 14 个月）'],
    ].forEach(([id, lbl]) => {
      const opt = el('option', '', lbl);
      opt.value = id;
      opt.selected = state.convPreset === id;
      convSel.append(opt);
    });
    convSel.onchange = () => {
      MSG.stopActiveStream(appApi, { silent: true });
      state.convPreset = convSel.value;
      state.messages = convSel.value === 'empty'
        ? []
        : convSel.value === 'large'
          ? F.generateLargeHistory(1040)
          : F.seededMessages();
      state.renderWindow = 40;
      state.activeHitId = null;
      renderAll();
      notify(`已切换对话预设：${convSel.selectedOptions[0].textContent}`);
    };

    const errSel = el('select', 'tideSelect');
    F.SIM_ERROR_MODES.forEach((em) => {
      const opt = el('option', '', em.label);
      opt.value = em.id;
      opt.selected = state.simErrorMode === em.id;
      errSel.append(opt);
    });
    errSel.onchange = () => {
      state.simErrorMode = errSel.value;
      notify(`下次发送将模拟：${errSel.selectedOptions[0].textContent}`);
    };

    const searchSel = el('select', 'tideSelect');
    [
      ['normal', '正常模拟联网'],
      ['partial', '部分来源不可用（仅摘要）'],
      ['fail', '搜索服务失败（不伪造来源）'],
      ['unconfigured', '搜索服务未配置'],
    ].forEach(([k, lbl]) => {
      const opt = el('option', '', lbl);
      opt.value = k;
      opt.selected = state.simSearchMode === k;
      searchSel.append(opt);
    });
    searchSel.onchange = () => {
      state.simSearchMode = searchSel.value;
      notify(`已设联网模拟：${searchSel.selectedOptions[0].textContent}`);
    };

    const mk = (lbl, node) => { const f = el('label', 'tideField'); f.append(lbl, node); return f; };

    const acpChk = el('label', 'tideCheck');
    const acpCb = el('input'); acpCb.type = 'checkbox'; acpCb.checked = state.acpEnabled;
    acpCb.onchange = () => { state.acpEnabled = acpCb.checked; };
    acpChk.append(acpCb, el('span', '', '启用 ACP 代理增强扩展入口（关闭时不显示虚假能力）'));

    const workoutChk = el('label', 'tideCheck');
    const wkCb = el('input'); wkCb.type = 'checkbox'; wkCb.checked = Boolean(window.TideShell?.workoutDemoSession?.get?.());
    wkCb.onchange = () => {
      if (wkCb.checked) {
        const info = { title: '右膝稳定性训练 · 坐姿末端伸膝', sub: '后台计时运行中 · 04:18', pct: '48%', paused: false };
        window.TideShell?.workoutDemoSession?.set(info);
        showActiveWorkoutBar(info);
      } else {
        window.TideShell?.workoutDemoSession?.set(null);
        showActiveWorkoutBar(null);
      }
    };
    workoutChk.append(wkCb, el('span', '', '模拟活动训练期间进入 Coach（显示保活浮条，不冲突输入区）'));

    root.append(
      mk('健康档案预设', profSel),
      mk('对话历史规模', convSel),
      mk('下次回复异常模拟（12 种状态）', errSel),
      mk('联网搜索模拟状态', searchSel),
      acpChk,
      workoutChk,
    );
    sheet.present('AI Coach 演示设置与异常模拟', root);
  }

  function renderAll() {
    renderHandoffBanner();
    renderInsightsBar();
    renderLeftRailAndSearch();
    renderMessages(false);
    renderComposer();
    renderRightInspector();
  }

  const appApi = {
    get state() { return state; },
    getPromptText,
    setPromptText,
    renderAll,
    renderMessages,
    renderSingleMessage,
    renderComposer,
    renderRightInspector,
    onModelOrContextChanged,
    setSendingState,
    autoFollowIfEnabled,
    showUndoBar,
    stopActiveGeneration: (opts) => MSG.stopActiveStream(appApi, opts),
  };

  window.CoachApp = appApi;

  /* ---------- 8. 事件绑定与启动 ---------- */

  function wire() {
    // 恢复输入草稿
    try {
      const savedDraft = sessionStorage.getItem(DRAFT_KEY);
      if (savedDraft) setPromptText(savedDraft);
    } catch {}

    initHandoffAndSessionBar();

    const ta = $('coPrompt');
    if (ta) {
      ta.addEventListener('compositionstart', () => { state.isComposing = true; });
      ta.addEventListener('compositionend', () => { state.isComposing = false; });
      ta.addEventListener('input', () => {
        autoResizePrompt();
        try {
          if (ta.value) sessionStorage.setItem(DRAFT_KEY, ta.value);
          else sessionStorage.removeItem(DRAFT_KEY);
        } catch {}
        updateSendButton();
        renderRightInspector();
      });
      ta.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        if (state.isComposing || e.isComposing || e.keyCode === 229) return;
        const isDesktop = window.innerWidth >= 861;
        if (state.enterToSend && isDesktop && !e.shiftKey) {
          e.preventDefault();
          sendCurrentPrompt();
        } else if ((e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          sendCurrentPrompt();
        }
      });
    }

    $('coSendBtn')?.addEventListener('click', sendCurrentPrompt);
    $('coAttachBtn')?.addEventListener('click', () => A.openAttachmentSheet(appApi));
    $('coModelBtn')?.addEventListener('click', () => M.openModelPicker(appApi));
    $('coTuneBtn')?.addEventListener('click', () => M.openReasoningAndSearchSheet(appApi));
    $('coTopCtxBtn')?.addEventListener('click', () => C.openContextDrawer(appApi));
    $('coTopMoreBtn')?.addEventListener('click', openMoreMenuSheet);
    $('coLeftDemoBtn')?.addEventListener('click', openDemoSettingsSheet);
    $('coRightDemoBtn')?.addEventListener('click', openDemoSettingsSheet);

    $('coTopSearchBtn')?.addEventListener('click', () => {
      state.searchOpen = !state.searchOpen;
      persistPageState();
      renderLeftRailAndSearch();
      if (state.searchOpen) $('coMobileSearchInp')?.focus();
    });

    const wireSearchInput = (inpId, clearId) => {
      const inp = $(inpId);
      const clr = $(clearId);
      inp?.addEventListener('input', () => {
        state.searchQuery = inp.value;
        persistPageState();
        renderLeftRailAndSearch();
        renderMessages(false);
      });
      clr?.addEventListener('click', () => {
        state.searchQuery = '';
        state.activeHitId = null;
        persistPageState();
        renderLeftRailAndSearch();
        renderMessages(false);
      });
    };
    wireSearchInput('coDesktopSearchInp', 'coDesktopSearchClear');
    wireSearchInput('coMobileSearchInp', 'coMobileSearchClear');

    const wireSearchAll = (cbId) => {
      const cb = $(cbId);
      cb?.addEventListener('change', () => {
        state.searchIncludeAll = cb.checked;
        persistPageState();
        renderLeftRailAndSearch();
      });
    };
    wireSearchAll('coDesktopSearchAll');
    wireSearchAll('coMobileSearchAll');

    // 桌面双侧栏折叠
    const shell = $('coShell');
    $('coToggleLeftBtn')?.addEventListener('click', () => {
      state.leftCollapsed = !state.leftCollapsed;
      shell?.classList.toggle('is-left-collapsed', state.leftCollapsed);
      $('coToggleLeftBtn')?.setAttribute('aria-pressed', String(!state.leftCollapsed));
    });
    $('coToggleRightBtn')?.addEventListener('click', () => {
      state.rightCollapsed = !state.rightCollapsed;
      shell?.classList.toggle('is-right-collapsed', state.rightCollapsed);
      $('coToggleRightBtn')?.setAttribute('aria-pressed', String(!state.rightCollapsed));
    });

    $('coTabPreview')?.addEventListener('click', () => { state.rightTab = 'preview'; renderRightInspector(); });
    $('coTabEvidence')?.addEventListener('click', () => { state.rightTab = 'evidence'; renderRightInspector(); });

    // 浮动快速跳转与新消息按钮
    $('coJumpTopBtn')?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'auto' }));
    $('coJumpPrevBtn')?.addEventListener('click', () => stepBubble(-1));
    $('coJumpNextBtn')?.addEventListener('click', () => stepBubble(1));
    $('coJumpBottomBtn')?.addEventListener('click', () => scrollToLatest(true));
    $('coNewMsgBtn')?.addEventListener('click', () => scrollToLatest(true));

    // 监测用户主动向上阅读，暂停自动跟随 & 按需显示跳转栏
    let lastScrollY = window.scrollY;
    window.addEventListener('scroll', () => {
      const y = window.scrollY;
      if (state.activeStream && y < lastScrollY - 8 && !isNearBottom()) {
        state.userScrollPaused = true;
        updateNewMsgBadge();
      } else if (isNearBottom() && state.userScrollPaused) {
        state.userScrollPaused = false;
        state.hasUnseenContent = false;
        updateNewMsgBadge();
      }
      updateJumpControls();
      lastScrollY = y;
    }, { passive: true });

    const composerWrap = document.querySelector('.coComposerWrap');
    if (composerWrap && typeof ResizeObserver === 'function') {
      new ResizeObserver(() => syncComposerInset()).observe(composerWrap);
    }
    window.addEventListener('resize', syncComposerInset, { passive: true });

    renderAll();
    syncComposerInset();
  }

  wire();
})();
