/* Rehab Tide Phase 04 — P04 AI 设置中心（供应商、模型、15 项任务路由、联网、Prompt、长期规则与用量） */
(() => {
  'use strict';

  function modelKey(ref) {
    return ref ? `${ref.profileId || ''}::${ref.modelId || ''}` : '';
  }

  function findProvider(state, profileId) {
    return state.ai.providers.find((p) => p.id === profileId) || null;
  }

  function findModel(state, ref) {
    if (!ref) return null;
    return state.ai.models.find((m) => m.profileId === ref.profileId && m.modelId === ref.modelId) || null;
  }

  function isModelUsable(state, ref) {
    const prov = ref ? findProvider(state, ref.profileId) : null;
    const mod = findModel(state, ref);
    if (!prov || !mod) return { ok: false, reason: '模型或供应商已删除' };
    if (prov.archived) return { ok: false, reason: `供应商「${prov.name}」已归档` };
    if (!prov.enabled) return { ok: false, reason: `供应商「${prov.name}」已停用` };
    if (!prov.hasKey) return { ok: false, reason: `供应商「${prov.name}」未配置 API Key` };
    if (prov.protocol === 'acp' && !state.experiments.acpEnabled) return { ok: false, reason: '需先在系统实验功能中启用远程 ACP' };
    return { ok: true, reason: '' };
  }

  function checkTaskCap(taskDef, mod) {
    if (!mod) return { status: 'missing', note: '模型不存在' };
    const req = taskDef.requiredCapabilities || [];
    const caps = mod.capabilities || {};
    if (!Object.keys(caps).length) return { status: 'unknown', note: '能力待确认（未声明能力矩阵）' };
    const missing = req.filter((c) => caps[c] !== true);
    if (missing.length) {
      return { status: 'incompatible', note: `缺少所需能力：${missing.join(', ')}` };
    }
    return { status: 'compatible', note: '能力完全匹配' };
  }

  function resolveTaskEffective(state, taskId) {
    const def = window.ProfileFixtures.TASK_DEFINITIONS.find((t) => t.id === taskId);
    const override = state.ai.taskRoutes[taskId] || null;
    const isInherited = !override || !override.primary;
    const primaryRef = isInherited ? state.ai.globalDefault : override.primary;
    const mod = findModel(state, primaryRef);
    const prov = primaryRef ? findProvider(state, primaryRef.profileId) : null;
    const usable = isModelUsable(state, primaryRef);
    const cap = checkTaskCap(def, mod);
    return {
      taskId,
      def,
      isInherited,
      primaryRef,
      mod,
      prov,
      usable,
      cap,
      reasoningDepth: override?.reasoningDepth || def?.defaultReasoningDepth || 'auto',
      fallbackMode: override?.fallbackMode || 'manual',
      fallbacks: override?.fallbacks || [],
      network: override?.network || { mode: 'off', execution: 'native-first', sourcePolicy: 'official-preferred', fallback: 'local-estimate', providerIds: [], allowedDomains: [] },
    };
  }

  function formatReasoningLabel(token) {
    const map = {
      auto: '自动',
      off: '关闭 / 直接回答',
      none: '不启用推理',
      on: '开启思考',
      minimal: '极简思考',
      low: '轻量思考',
      medium: '标准思考',
      high: '深入思考',
      xhigh: '超深思考',
      max: '最大思考',
    };
    if (String(token).startsWith('budget:')) return `自定义思考预算 ${token.slice(7)} tokens`;
    return map[token] || token;
  }

  function tasksUsingModel(state, profileId, modelId) {
    const hits = [];
    if (state.ai.globalDefault?.profileId === profileId && state.ai.globalDefault?.modelId === modelId) {
      hits.push('全局默认模型（影响所有继承任务）');
    }
    window.ProfileFixtures.TASK_DEFINITIONS.forEach((def) => {
      const ov = state.ai.taskRoutes[def.id];
      if (!ov) return;
      if (ov.primary?.profileId === profileId && ov.primary?.modelId === modelId) {
        hits.push(`${def.label} (${def.id}) 主模型`);
      }
      if ((ov.fallbacks || []).some((fb) => fb.profileId === profileId && fb.modelId === modelId)) {
        hits.push(`${def.label} (${def.id}) 备用模型`);
      }
    });
    return hits;
  }

  /* ---------- 10.1 AI 设置总览 ---------- */
  function renderOverview(app) {
    const { el, button, makeCard, makeRow } = app;
    const ai = app.state.ai;
    const enabledProvs = ai.providers.filter((p) => p.enabled && !p.archived);
    const activeMods = ai.models.filter((m) => enabledProvs.some((p) => p.id === m.profileId));
    const gMod = findModel(app.state, ai.globalDefault);
    const gProv = findProvider(app.state, ai.globalDefault?.profileId);
    const ovCount = Object.keys(ai.taskRoutes).length;
    const searchOn = ai.searchProviders.filter((s) => s.enabled).length;
    const host = el('div', 'pfSectionGroup');

    const grid = el('div', 'pfKvGrid');
    [
      ['已启用供应商', `${enabledProvs.length} / ${ai.providers.filter((p) => !p.archived).length} 个`],
      ['可用缓存模型', `${activeMods.length} 个（总缓存 ${ai.models.length}）`],
      ['当前全局默认模型', gMod ? `${gMod.displayName}（${gProv?.name || ''}）` : '未指定'],
      ['功能独立覆盖', `${ovCount} / ${app.F.TASK_DEFINITIONS.length} 项任务`],
      ['外部联网搜索', `${searchOn} 项已启用（默认 ${ai.searchProviders.find((s) => s.id === ai.defaultSearchProviderId)?.name || '无'}）`],
      ['近期调用摘要', `今日 ${ai.usageStats.todayCalls} 次 · 近 30 天 ${ai.usageStats.recentCalls} 次`],
    ].forEach(([k, v]) => {
      const c = el('div', 'pfKvCell');
      c.append(el('span', '', k), el('strong', '', v));
      grid.append(c);
    });
    host.append(makeCard('AI 设置总览', 'Profile 管理长期配置与默认路由；Coach 的临时模型切换仅生效单次请求', [grid]));

    const navList = el('div', 'pfList');
    [
      ['ai-providers', 'key', '供应商与模型缓存', '多接口连接管理、安全凭据、模型发现与别名', `${enabledProvs.length} 启用`],
      ['ai-tasks', 'cpu', '功能模型与 15 项任务路由', '全局默认、按任务独立覆盖、备用与推理档位', `${ovCount}/15 覆盖`],
      ['ai-search', 'globe', '联网检索服务与策略', '外部搜索引擎独立配置与连接模拟测试', `${searchOn} 可用`],
      ['ai-prompts', 'note', 'Prompt 模板、偏好与长期规则', '模板编辑导入导出、按任务偏好与请求超时重试', `${ai.templates.length} 套模板`],
      ['ai-usage', 'bars', 'AI 用量与费用统计', 'Token 消耗分解与未知单价透明标示', `${ai.usageStats.recentCalls} 次`],
    ].forEach(([sec, ic, title, sub, st]) => {
      navList.append(makeRow({
        icon: ic,
        title,
        sub,
        status: st,
        onClick: () => app.navigate(sec),
      }));
    });
    host.append(navList);
    return host;
  }

  /* ---------- 10.2–10.4 供应商与模型管理 ---------- */
  let provViewTab = 'providers'; // 'providers' | 'models'
  let showArchivedProviders = false;

  function renderProviders(app) {
    const { el, button, makeCard, makeRow, makeTag, sheet, notify } = app;
    const ai = app.state.ai;
    const host = el('div', 'pfSectionGroup');

    const seg = el('div', 'pfSeg');
    [
      ['providers', `供应商连接 (${ai.providers.filter((p) => !p.archived).length})`],
      ['models', `模型目录 (${ai.models.length})`],
    ].forEach(([k, lbl]) => {
      const b = button(lbl, '', () => { provViewTab = k; app.render(); });
      b.id = `pfAiTab_${k}`;
      b.setAttribute('aria-pressed', String(provViewTab === k));
      seg.append(b);
    });
    host.append(seg);

    if (provViewTab === 'providers') {
      const addBtn = button('新增供应商', 'tideMiniBtn solid', () => openProviderDetailSheet(app, null));
      addBtn.id = 'pfAddProviderBtn';

      const activeList = ai.providers
        .filter((p) => !p.archived)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const list = el('div', 'pfList');
      activeList.forEach((p) => {
        const modCount = ai.models.filter((m) => m.profileId === p.id).length;
        const isAcpBlocked = p.protocol === 'acp' && !app.state.experiments.acpEnabled;
        const statusTxt = isAcpBlocked
          ? '实验开关未启用'
          : !p.hasKey
            ? '未配置密钥'
            : p.enabled
              ? `已启用 · ${modCount} 模型`
              : '已停用';
        list.append(makeRow({
          id: `pfProvRow_${p.id}`,
          icon: 'key',
          tone: !p.hasKey || isAcpBlocked ? 'warn' : p.enabled ? 'ok' : '',
          title: p.name,
          badge: app.F.PROVIDER_PROTOCOLS.find((x) => x.id === p.protocol)?.label || p.protocol,
          sub: `${p.baseUrl} · 凭据：${p.hasKey ? p.maskedKey : '未填写'}（仅演示占位）`,
          status: statusTxt,
          onClick: () => openProviderDetailSheet(app, p),
        }));
      });

      const archivedList = ai.providers.filter((p) => p.archived);
      const foldNodes = [list];
      const archToggle = button(
        `${showArchivedProviders ? '收起' : '查看'}已归档供应商 (${archivedList.length})`,
        'tideMiniBtn',
        () => { showArchivedProviders = !showArchivedProviders; app.render(); },
      );
      archToggle.id = 'pfToggleArchivedProvidersBtn';
      foldNodes.push(archToggle);

      if (showArchivedProviders && archivedList.length) {
        const aList = el('div', 'pfList');
        archivedList.forEach((p) => {
          aList.append(makeRow({
            id: `pfProvRow_${p.id}`,
            icon: 'folder',
            title: p.name,
            badge: '已归档',
            sub: `${p.baseUrl} · 已保存模型：${ai.models.filter((m) => m.profileId === p.id).length}（历史回答标识保留不变）`,
            onClick: () => openProviderDetailSheet(app, p),
          }));
        });
        foldNodes.push(aList);
      }

      host.append(makeCard(
        'AI 供应商管理',
        '使用稳定 profileId 标识；API Key 默认遮蔽，原型绝不持久化或联网验证真实密钥',
        foldNodes,
        { headAction: addBtn },
      ));
      return host;
    }

    // 模型列表与缓存管理（10.4）
    const mem = app.uiMemory;
    const tools = el('div', 'tideForm');
    const searchBox = el('div', 'pfSearchBox');
    searchBox.append(app.icon('search'));
    const sInp = el('input');
    sInp.type = 'search';
    sInp.id = 'pfModelSearchInp';
    sInp.placeholder = '按模型名称、modelId、别名或供应商搜索…';
    sInp.value = mem.modelSearch;
    sInp.addEventListener('input', () => {
      mem.modelSearch = sInp.value;
      mem.modelShowCount = 24;
      renderModelRows();
    });
    searchBox.append(sInp);

    const filterGrid = el('div', 'pfGrid2');
    const pSel = el('select', 'tideSelect');
    pSel.id = 'pfModelProviderFilter';
    [['all', '全部供应商'], ...ai.providers.map((p) => [p.id, p.name])].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (mem.modelProviderFilter === v) o.selected = true;
      pSel.append(o);
    });
    pSel.addEventListener('change', () => {
      mem.modelProviderFilter = pSel.value;
      mem.modelShowCount = 24;
      renderModelRows();
    });

    const cSel = el('select', 'tideSelect');
    cSel.id = 'pfModelCapFilter';
    [['all', '全部能力'], ['vision', '仅视觉识图'], ['reasoning', '仅支持推理'], ['starred', '仅收藏模型']].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (mem.modelCapFilter === v) o.selected = true;
      cSel.append(o);
    });
    cSel.addEventListener('change', () => {
      mem.modelCapFilter = cSel.value;
      mem.modelShowCount = 24;
      renderModelRows();
    });
    filterGrid.append(pSel, cSel);

    const cacheActions = el('div', 'tideActions');
    const refreshCacheBtn = button('模拟批量刷新模型缓存', 'tideMiniBtn accent', () => {
      ai.lastModelCacheRefresh = `${app.state.today} ${new Date().toTimeString().slice(0, 5)}`;
      app.render();
      notify('已完成模型缓存模拟刷新（不触发真实远程请求）');
    });
    const addManualModelBtn = button('手动添加模型', 'tideMiniBtn solid', () => openAddModelSheet(app));
    addManualModelBtn.id = 'pfManualAddModelBtn';
    cacheActions.append(refreshCacheBtn, addManualModelBtn);

    tools.append(searchBox, filterGrid, cacheActions);
    const listHost = el('div', 'pfSectionGroup');

    function renderModelRows() {
      const q = mem.modelSearch.trim().toLowerCase();
      const filtered = ai.models.filter((m) => {
        if (mem.modelProviderFilter !== 'all' && m.profileId !== mem.modelProviderFilter) return false;
        if (mem.modelCapFilter === 'vision' && !m.capabilities?.vision) return false;
        if (mem.modelCapFilter === 'reasoning' && !m.capabilities?.reasoning) return false;
        if (mem.modelCapFilter === 'starred' && !m.starred) return false;
        if (q) {
          const prov = findProvider(app.state, m.profileId);
          const hay = `${m.displayName} ${m.modelId} ${m.alias || ''} ${prov?.name || ''} ${m.profileId}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      const shown = filtered.slice(0, mem.modelShowCount);
      const summary = el('p', 'note', `缓存更新于 ${ai.lastModelCacheRefresh} · 匹配 ${filtered.length} 个模型（按 {profileId, modelId} 严格隔离同名模型）`);
      const list = el('div', 'pfList');
      shown.forEach((m) => {
        const prov = findProvider(app.state, m.profileId);
        const badges = [];
        if (m.alias) badges.push([m.alias, 'accent']);
        if (m.capabilities?.vision) badges.push(['视觉', 'ok']);
        if (m.capabilities?.reasoning) badges.push(['推理', 'rehab']);
        if (m.starred) badges.push(['已收藏', 'warn']);
        list.append(makeRow({
          id: `pfModelRow_${m.profileId}__${m.modelId}`,
          icon: m.starred ? 'starFilled' : 'cpu',
          title: m.displayName,
          badge: prov?.name || m.profileId,
          extraBadges: badges,
          sub: `ID: ${m.modelId} · 所属：${m.profileId}${m.recent ? ' · 最近使用' : ''}`,
          status: prov?.archived ? '供应商已归档' : prov?.hasKey ? '可用' : '缺密钥',
          onClick: () => openModelDetailSheet(app, m),
        }));
      });
      const nodes = [summary, list];
      if (filtered.length > shown.length) {
        nodes.push(button(`显示更多模型（剩余 ${filtered.length - shown.length} 个）`, 'tideMiniBtn', () => {
          mem.modelShowCount += 24;
          renderModelRows();
        }));
      }
      listHost.replaceChildren(...nodes);
    }

    renderModelRows();
    host.append(makeCard('模型发现与缓存管理', '支持同名模型多供应商隔离、别名编辑、收藏与删除影响提示', [tools]), listHost);
    return host;
  }

  function openProviderDetailSheet(app, existing) {
    const { el, button, sheet, notify } = app;
    const isNew = !existing;
    const draft = existing ? app.F.DEEP_CLONE(existing) : {
      id: `prof-${Date.now().toString().slice(-5)}`,
      name: '',
      protocol: 'openai',
      baseUrl: 'https://api.example.invalid/v1',
      hasKey: false,
      maskedKey: '',
      enabled: true,
      archived: false,
      sortOrder: app.state.ai.providers.length + 1,
      lastVerifiedAt: '',
      lastVerifyStatus: 'unconfigured',
      lastVerifyMsg: '新建连接尚未模拟验证',
    };
    let tempKeyInput = '';
    let revealKeyEditor = false;
    let simMode = 'ok'; // 'ok' | 'fail'

    const form = el('div', 'tideForm');
    const idNote = el('p', 'note', `稳定供应商 ID：${draft.id}（修改显示名称不会破坏任务路由或历史记录标识）`);

    const nameInp = el('input', 'tideInput');
    nameInp.id = 'pfProvName';
    nameInp.value = draft.name;
    nameInp.placeholder = '如：我的工作区 OpenAI';

    const protoSel = el('select', 'tideSelect');
    protoSel.id = 'pfProvProtocol';
    app.F.PROVIDER_PROTOCOLS.forEach((pr) => {
      const o = el('option', '', pr.label);
      o.value = pr.id;
      if (draft.protocol === pr.id) o.selected = true;
      protoSel.append(o);
    });

    const urlInp = el('input', 'tideInput');
    urlInp.id = 'pfProvBaseUrl';
    urlInp.value = draft.baseUrl;
    urlInp.placeholder = 'https://...';

    const protoHintEl = el('p', 'note', '');
    function syncProtoUi() {
      const map = {
        openai: 'Chat Completions 兼容接口；原生联网需额外能力确认。',
        'openai-responses': 'OpenAI Responses 协议，原生支持 tools/web_search 与 reasoning effort。',
        claude: 'Anthropic Messages 协议，支持 budget_tokens 思考预算。',
        gemini: 'Google Generative AI 协议，支持 thinkingLevel 与 Google Search。',
        acp: '远程 Antigravity ACP 协议（受“系统 → 实验功能”开关控制）。',
      };
      protoHintEl.textContent = map[protoSel.value] || '';
      if (isNew && (!urlInp.dataset.touched)) {
        const defaults = {
          openai: 'https://api.openai.com/v1',
          'openai-responses': 'https://api.openai.com/v1',
          claude: 'https://api.anthropic.com',
          gemini: 'https://generativelanguage.googleapis.com',
          acp: 'wss://acp-demo.example.invalid',
        };
        urlInp.value = defaults[protoSel.value] || '';
      }
    }
    urlInp.addEventListener('input', () => { urlInp.dataset.touched = '1'; });
    protoSel.addEventListener('change', () => {
      draft.protocol = protoSel.value;
      syncProtoUi();
    });
    syncProtoUi();

    // P0-6 凭据安全区：默认遮蔽，主动触发后才显示输入框；仅内存掩码处理，绝不打印或写入 localStorage
    const keyHost = el('div', 'pfCard inset');
    keyHost.id = 'pfProvKeySection';
    function renderKeySection() {
      keyHost.replaceChildren();
      keyHost.append(
        el('strong', '', 'API 凭据安全管理（默认遮蔽 · 原型不连接真实服务器且不持久化真实密钥）'),
        el('small', 'secondary', `当前状态：${draft.hasKey ? `已配置占位凭据（${draft.maskedKey}）` : '尚未配置凭据'}`),
      );
      if (!revealKeyEditor) {
        const btn = button(draft.hasKey ? '主动更换 / 录入测试凭据' : '填写模拟 API Key', 'tideMiniBtn accent', () => {
          revealKeyEditor = true;
          renderKeySection();
        });
        btn.id = 'pfRevealKeyBtn';
        keyHost.append(btn);
      } else {
        const inp = el('input', 'tideInput');
        inp.type = 'password';
        inp.id = 'pfProvKeyInput';
        inp.autocomplete = 'new-password';
        inp.placeholder = '输入任意测试占位符（仅内存掩码处理，绝不持久化或外泄）';
        inp.value = tempKeyInput;
        inp.addEventListener('input', () => { tempKeyInput = inp.value; });
        const hideBtn = button('完成并继续遮蔽', 'tideMiniBtn', () => {
          if (tempKeyInput.trim()) {
            draft.hasKey = true;
            draft.maskedKey = app.maskSecret(tempKeyInput);
            tempKeyInput = ''; // 立即丢弃内存明文，仅留不可逆掩码摘要！
          }
          revealKeyEditor = false;
          renderKeySection();
        });
        keyHost.append(inp, hideBtn);
      }
    }
    renderKeySection();

    // 模拟验证开关与状态区（D03 / D04）
    const verifyBox = el('div', 'pfCard inset');
    const simSeg = el('div', 'pfSeg');
    [['ok', '模拟验证成功'], ['fail', '模拟鉴权失败（保留输入）']].forEach(([v, l]) => {
      const b = button(l, '', () => { simMode = v; paintSim(); });
      b.id = `pfProvSimMode_${v}`;
      simSeg.append(b);
    });
    const verifyMsg = el('small', 'secondary', draft.lastVerifyMsg || '尚未验证');
    function paintSim() {
      [...simSeg.children].forEach((ch, idx) => ch.setAttribute('aria-pressed', String((idx === 0 && simMode === 'ok') || (idx === 1 && simMode === 'fail'))));
    }
    paintSim();
    verifyBox.append(el('strong', '', '连接测试（模拟，不发起真实网络请求）'), simSeg, verifyMsg);

    const wrap = (lbl, n) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), n);
      return f;
    };

    const actions = el('div', 'tideActions');
    if (!isNew) {
      actions.append(
        button('模拟刷新可用模型', 'tideMiniBtn', () => {
          const newId = `discovered-${Date.now().toString().slice(-3)}`;
          app.state.ai.models.unshift({
            profileId: draft.id,
            modelId: newId,
            displayName: `${draft.name || draft.id} 发现模型 ${newId}`,
            alias: '新发现',
            capabilities: { text: true, vision: draft.protocol !== 'openai', streaming: true, json: true, reasoning: true },
            paramStyle: draft.protocol === 'claude' ? 'claude-budget' : draft.protocol === 'gemini' ? 'gemini-level' : 'effort',
            levels: ['low', 'medium', 'high'],
            supportsCustomBudget: false,
            contextBudget: 18000,
            sizeTier: 'flagship',
            pricing: null,
            starred: false,
            recent: false,
          });
          notify(`已为「${draft.name}」模拟发现 1 个新模型：${newId}`);
        }),
        button(draft.archived ? '恢复供应商' : '归档供应商', 'tideMiniBtn warn', () => {
          existing.archived = !draft.archived;
          existing.enabled = !existing.archived;
          const impacted = app.F.TASK_DEFINITIONS
            .map((t) => ({ t, r: resolveTaskEffective(app.state, t.id) }))
            .filter(({ r }) => r.primaryRef?.profileId === existing.id);
          sheet.dismiss(
            existing.archived
              ? `已归档「${existing.name}」（${impacted.length} 项任务显示受影响；历史回答保持不变）`
              : `已恢复「${existing.name}」`,
          );
          app.render();
        }),
      );
      if (draft.archived) {
        actions.append(button('永久删除供应商', 'tideMiniBtn danger', () => {
          app.state.ai.providers = app.state.ai.providers.filter((x) => x.id !== existing.id);
          app.state.ai.models = app.state.ai.models.filter((m) => m.profileId !== existing.id);
          sheet.dismiss('已永久删除归档供应商（历史回答快照仍保留）');
          app.render();
        }));
      }
    }

    const saveVerifyBtn = button('保存并模拟验证', 'tideMiniBtn solid', () => {
      if (!nameInp.value.trim()) { notify('请输入供应商名称'); return; }
      if (tempKeyInput.trim()) {
        draft.hasKey = true;
        draft.maskedKey = app.maskSecret(tempKeyInput);
        tempKeyInput = '';
      }
      if (simMode === 'fail' || !draft.hasKey) {
        verifyMsg.textContent = !draft.hasKey
          ? '模拟验证失败：尚未填写 API Key（已保留当前表单输入，未丢失）。'
          : '模拟验证失败（HTTP 401）：测试环境模拟鉴权错误（已完整保留您的名称与地址输入，不含凭据明文）。';
        verifyMsg.style.color = 'var(--stop)';
        notify('模拟验证失败，已保留当前输入');
        return;
      }
      draft.name = nameInp.value.trim();
      draft.protocol = protoSel.value;
      draft.baseUrl = urlInp.value.trim() || 'https://api.example.invalid/v1';
      draft.lastVerifiedAt = `${app.state.today} 22:00`;
      draft.lastVerifyStatus = 'ok';
      draft.lastVerifyMsg = '模拟验证通过（已安全保存掩码状态）';
      if (isNew) {
        app.state.ai.providers.push(draft);
        // 自动添加 1 个默认模型以便后续测试使用
        app.state.ai.models.unshift({
          profileId: draft.id,
          modelId: `${draft.protocol}-default-model`,
          displayName: `${draft.name} 默认模型`,
          alias: '',
          capabilities: { text: true, vision: true, streaming: true, json: true, reasoning: false },
          paramStyle: 'none',
          levels: [],
          supportsCustomBudget: false,
          contextBudget: 18000,
          sizeTier: 'flagship',
          pricing: null,
          starred: false,
          recent: false,
        });
      } else {
        Object.assign(existing, draft);
      }
      sheet.dismiss(`已保存并模拟验证「${draft.name}」`);
      app.render();
    });
    saveVerifyBtn.id = 'pfProvSaveVerifyBtn';

    actions.append(button('取消', 'tideMiniBtn', () => sheet.dismiss()), saveVerifyBtn);
    form.append(idNote, wrap('供应商名称', nameInp), wrap('接口协议类型', protoSel), protoHintEl, wrap('Base URL', urlInp), keyHost, verifyBox, actions);
    sheet.present(isNew ? '新增 AI 供应商' : `供应商详情：${draft.name}`, form);
  }

  function openAddModelSheet(app) {
    const { el, button, sheet, notify } = app;
    const form = el('div', 'tideForm');
    const pSel = el('select', 'tideSelect');
    app.state.ai.providers.filter((p) => !p.archived).forEach((p) => {
      const o = el('option', '', p.name);
      o.value = p.id;
      pSel.append(o);
    });
    const idInp = el('input', 'tideInput');
    idInp.id = 'pfNewModelId';
    idInp.placeholder = '如：gpt-4o 或 deepseek-chat';
    const nameInp = el('input', 'tideInput');
    nameInp.id = 'pfNewModelName';
    nameInp.placeholder = '显示名称（留空则同模型 ID）';
    const aliasInp = el('input', 'tideInput');
    aliasInp.placeholder = '别名（可选）';
    const visCheck = el('input');
    visCheck.type = 'checkbox';
    const visLbl = el('label', 'tideCheck');
    visLbl.append(visCheck, el('span', '', '支持图片 / 视觉识图 (vision)'));
    const reasCheck = el('input');
    reasCheck.type = 'checkbox';
    const reasLbl = el('label', 'tideCheck');
    reasLbl.append(reasCheck, el('span', '', '支持推理档位 (reasoning)'));

    const wrap = (lbl, n) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), n);
      return f;
    };
    const btns = el('div', 'tideActions');
    btns.append(
      button('取消', 'tideMiniBtn', () => sheet.dismiss()),
      button('添加到模型目录', 'tideMiniBtn solid', () => {
        const modelId = idInp.value.trim();
        if (!modelId) { notify('请输入模型 ID'); return; }
        const dup = app.state.ai.models.some((m) => m.profileId === pSel.value && m.modelId === modelId);
        if (dup) { notify('该供应商下已存在同名 modelId'); return; }
        app.state.ai.models.unshift({
          profileId: pSel.value,
          modelId,
          displayName: nameInp.value.trim() || modelId,
          alias: aliasInp.value.trim(),
          capabilities: { text: true, vision: visCheck.checked, streaming: true, json: true, reasoning: reasCheck.checked },
          paramStyle: reasCheck.checked ? 'effort' : 'none',
          levels: reasCheck.checked ? ['low', 'medium', 'high'] : [],
          supportsCustomBudget: false,
          contextBudget: 18000,
          sizeTier: 'custom',
          pricing: null,
          starred: false,
          recent: false,
        });
        sheet.dismiss(`已添加模型 ${modelId}（独立归属 ${pSel.value}）`);
        app.render();
      }),
    );
    form.append(wrap('所属供应商', pSel), wrap('模型 ID (modelId)', idInp), wrap('显示名称', nameInp), wrap('模型别名', aliasInp), visLbl, reasLbl, btns);
    sheet.present('手动添加模型', form);
  }

  function openModelDetailSheet(app, model) {
    const { el, button, sheet, notify } = app;
    const prov = findProvider(app.state, model.profileId);
    const affected = tasksUsingModel(app.state, model.profileId, model.modelId);
    const form = el('div', 'tideForm');

    const aliasInp = el('input', 'tideInput');
    aliasInp.id = 'pfModelAliasInput';
    aliasInp.value = model.alias || '';
    aliasInp.placeholder = '输入便于区分的别名（如：识图专用）';

    const fAlias = el('label', 'tideField');
    fAlias.append(el('span', '', `模型别名（仅作用于 ${prov?.name || model.profileId} :: ${model.modelId}，不影响其他供应商同名模型）`), aliasInp);

    const starBtn = button(model.starred ? '取消收藏' : '设为收藏模型', 'tideMiniBtn', () => {
      model.starred = !model.starred;
      sheet.dismiss(model.starred ? '已收藏该模型' : '已取消收藏');
      app.render();
    });

    const delBtn = button('删除该模型', 'tideMiniBtn danger', () => {
      const cBox = el('div', 'tideForm');
      cBox.append(
        sheet.note(
          affected.length
            ? `警告：以下 ${affected.length} 项配置正在引用「${model.displayName}（${prov?.name}）」：`
            : '当前没有任务路由引用该模型，可安全删除。',
        ),
        ...affected.map((h) => el('p', 'note', `• ${h}`)),
      );
      const cBtns = el('div', 'tideActions');
      cBtns.append(
        button('取消', 'tideMiniBtn', () => sheet.dismiss()),
        button('确认删除模型', 'tideMiniBtn danger', () => {
          app.state.ai.models = app.state.ai.models.filter((m) => !(m.profileId === model.profileId && m.modelId === model.modelId));
          sheet.dismiss(`已删除模型（${affected.length} 项关联路由将显示不可用提示）`);
          app.render();
        }),
      );
      cBox.append(cBtns);
      sheet.present('删除模型前检查影响范围', cBox);
    });
    delBtn.id = 'pfDeleteModelBtn';

    const saveBtn = button('保存别名', 'tideMiniBtn solid', () => {
      model.alias = aliasInp.value.trim();
      sheet.dismiss('已更新模型别名（同名不同供应商模型隔离不受影响）');
      app.render();
    });
    saveBtn.id = 'pfSaveModelAliasBtn';

    const btns = el('div', 'tideActions');
    btns.append(starBtn, delBtn, saveBtn);

    form.append(
      sheet.note(`联合身份：{ profileId: "${model.profileId}", modelId: "${model.modelId}" }`),
      el('p', 'note', `能力标签：${Object.entries(model.capabilities || {}).filter(([, v]) => v).map(([k]) => k).join('、') || '待确认'} · 被引用任务：${affected.length} 项`),
      fAlias,
      btns,
    );
    sheet.present(`模型设置：${model.displayName}`, form);
  }

  /* ---------- 11. 功能模型与全部 15 项任务路由 ---------- */
  function renderTasks(app) {
    const { el, button, makeCard, makeRow, makeTag, sheet, notify } = app;
    const ai = app.state.ai;
    const host = el('div', 'pfSectionGroup');

    // 全局默认模型卡
    const gMod = findModel(app.state, ai.globalDefault);
    const gProv = findProvider(app.state, ai.globalDefault?.profileId);
    const gBtn = button('更改全局默认模型', 'tideMiniBtn solid', () => {
      openPickModelForRef(app, {
        title: '选择全局默认模型',
        requireVision: false,
        currentRef: ai.globalDefault,
        onPick: (m) => {
          ai.globalDefault = { profileId: m.profileId, modelId: m.modelId };
          app.render();
          notify(`已将全局默认模型设为 ${m.displayName}（所有未独立覆盖的任务同步更新）`);
        },
      });
    });
    gBtn.id = 'pfChangeGlobalDefaultBtn';

    host.append(makeCard(
      '全局默认模型',
      '所有“继承全局默认”的功能任务会自动使用此模型；已独立配置的任务保持独立',
      [
        el('strong', '', gMod ? `${gMod.displayName} · ${gProv?.name || ''}` : '未配置默认模型'),
        el('small', 'secondary', `当前共有 ${Object.keys(ai.taskRoutes).length} / 15 项任务独立覆盖，其余均继承全局默认`),
        gBtn,
      ],
    ));

    // 分组筛选
    const groups = ['all', ...new Set(app.F.TASK_DEFINITIONS.map((t) => t.group))];
    const chips = el('div', 'tideChips scroll');
    groups.forEach((g) => {
      const c = button(g === 'all' ? '全部 15 项' : g, 'tideChip', () => {
        app.uiMemory.taskGroupFilter = g;
        app.render();
      });
      c.setAttribute('aria-pressed', String(app.uiMemory.taskGroupFilter === g));
      chips.append(c);
    });
    host.append(chips);

    // 渲染 15 项任务列表（明确显示：继承默认 / 独立配置 / 模型不可用 / 能力待确认 / 已配备用）
    const list = el('div', 'pfList');
    app.F.TASK_DEFINITIONS
      .filter((def) => app.uiMemory.taskGroupFilter === 'all' || def.group === app.uiMemory.taskGroupFilter)
      .forEach((def) => {
        const eff = resolveTaskEffective(app.state, def.id);
        const badges = [];
        let tone = '';
        if (!eff.usable.ok) {
          badges.push(['模型不可用', 'danger']);
          tone = 'danger';
        } else if (eff.cap.status === 'incompatible') {
          badges.push(['能力不兼容', 'danger']);
          tone = 'danger';
        } else if (eff.cap.status === 'unknown') {
          badges.push(['能力待确认', 'warn']);
          tone = 'warn';
        } else if (eff.isInherited) {
          badges.push(['继承默认', '']);
        } else {
          badges.push(['独立配置', 'accent']);
        }
        if (eff.fallbacks.length) badges.push([`备用 ${eff.fallbacks.length}`, 'ok']);

        list.append(makeRow({
          id: `pfTaskRow_${def.id}`,
          icon: def.requiredCapabilities.includes('vision') ? 'image' : 'cpu',
          tone,
          title: def.label,
          badge: badges[0][0],
          badgeTone: badges[0][1],
          extraBadges: badges.slice(1),
          sub: `${def.group} · ${eff.mod?.displayName || '缺失'}（${eff.prov?.name || '无连接'}） · 推理：${formatReasoningLabel(eff.reasoningDepth)}`,
          status: eff.network.mode === 'off' ? '不联网' : eff.network.mode === 'required' ? '必核实' : '按需联网',
          onClick: () => openTaskDetailSheet(app, def.id),
        }));
      });

    host.append(makeCard(
      '功能模型与 15 项任务路由',
      '点击任意任务配置主模型、备用模型、回退策略、动态推理深度与联网策略',
      [list],
    ));

    // 不可变历史回答对照提示（验证 P0-3）
    const histFold = app.makeFold(
      '历史 AI 回答模型身份保护验证（修改当前路由不改写历史）',
      ai.immutableHistoryReplies.map((r) => el('small', 'secondary', `${r.date} · ${r.displayName} (${r.profileId}::${r.modelId}) — ${r.snippet}`)),
      false,
    );
    host.append(histFold);
    return host;
  }

  function openPickModelForRef(app, opts) {
    const { el, button, sheet, notify } = app;
    const box = el('div', 'tideForm');
    if (opts.requireVision) {
      box.append(sheet.note('此任务为图片识图任务：不支持视觉能力的纯文本模型已被拦截，禁止静默选用。'));
    }
    const list = el('div', 'pfList');
    app.state.ai.models.slice(0, 18).forEach((m) => {
      const prov = findProvider(app.state, m.profileId);
      const usable = isModelUsable(app.state, { profileId: m.profileId, modelId: m.modelId });
      const lacksVision = opts.requireVision && m.capabilities?.vision === false;
      const selected = opts.currentRef?.profileId === m.profileId && opts.currentRef?.modelId === m.modelId;
      list.append(app.makeRow({
        id: `pfPick_${m.profileId}__${m.modelId}`,
        icon: selected ? 'checkCircle' : 'cpu',
        tone: !usable.ok || lacksVision ? 'warn' : selected ? 'ok' : '',
        title: `${m.displayName}${m.alias ? ` (${m.alias})` : ''}`,
        badge: prov?.name || m.profileId,
        extraBadges: m.capabilities?.vision ? [['支持视觉', 'ok']] : [['仅文本', '']],
        sub: `${m.modelId}${!usable.ok ? ` · 不可用：${usable.reason}` : lacksVision ? ' · 不兼容：缺少视觉能力' : ''}`,
        status: selected ? '当前' : '',
        onClick: () => {
          if (!usable.ok) { notify(`不可选择：${usable.reason}`); return; }
          if (lacksVision) { notify('图片任务禁止静默选择不支持视觉能力的模型'); return; }
          sheet.back();
          opts.onPick(m);
        },
      }));
    });
    box.append(list);
    sheet.present(opts.title, box);
  }

  function openTaskDetailSheet(app, taskId) {
    const { el, button, sheet, notify } = app;
    const def = app.F.TASK_DEFINITIONS.find((t) => t.id === taskId);
    const requireVision = def.requiredCapabilities.includes('vision');
    const host = el('div', 'tideForm');

    function ensureOverride() {
      if (!app.state.ai.taskRoutes[taskId]) {
        const eff = resolveTaskEffective(app.state, taskId);
        app.state.ai.taskRoutes[taskId] = {
          primary: app.F.DEEP_CLONE(eff.primaryRef),
          reasoningDepth: eff.reasoningDepth,
          fallbackMode: eff.fallbackMode,
          fallbacks: app.F.DEEP_CLONE(eff.fallbacks),
          network: app.F.DEEP_CLONE(eff.network),
        };
      }
      return app.state.ai.taskRoutes[taskId];
    }

    function paint() {
      host.replaceChildren();
      const eff = resolveTaskEffective(app.state, taskId);
      const statusCard = el('div', `pfCard ${!eff.usable.ok || eff.cap.status === 'incompatible' ? 'danger' : 'inset'}`);
      statusCard.append(
        el('strong', '', def.label),
        el('small', 'secondary', `来源：${eff.isInherited ? '继承全局默认' : '独立覆盖配置'} · 主模型：${eff.mod?.displayName || '未指定'}（${eff.prov?.name || ''}）`),
        el('small', 'secondary', eff.usable.ok ? eff.cap.note : eff.usable.reason),
        app.makeFold('查看技术标识（任务 ID 与模型联合身份）', [
          el('small', 'secondary', `任务 ID：${def.id} · 所需能力：${def.requiredCapabilities.join(', ')}`),
          el('small', 'secondary', `联合身份：${eff.primaryRef ? `${eff.primaryRef.profileId}::${eff.primaryRef.modelId}` : '无'}`),
        ], false),
      );
      host.append(statusCard);

      // 主模型操作 + 恢复继承默认
      const primaryActs = el('div', 'tideActions');
      const pickPrimBtn = button('更换主模型（独立覆盖）', 'tideMiniBtn accent', () => {
        openPickModelForRef(app, {
          title: `为 ${def.label} 选择主模型`,
          requireVision,
          currentRef: eff.primaryRef,
          onPick: (m) => {
            const ov = ensureOverride();
            ov.primary = { profileId: m.profileId, modelId: m.modelId };
            paint();
            app.render();
            notify(`已独立设置 ${def.label} 主模型为 ${m.displayName}`);
          },
        });
      });
      pickPrimBtn.id = 'pfTaskPickPrimaryBtn';
      primaryActs.append(pickPrimBtn);

      if (!eff.isInherited) {
        const resetBtn = button('恢复继承全局默认', 'tideMiniBtn', () => {
          delete app.state.ai.taskRoutes[taskId];
          paint();
          app.render();
          notify(`已移除 ${def.label} 的独立覆盖，恢复继承全局默认`);
        });
        resetBtn.id = 'pfTaskResetInheritBtn';
        primaryActs.append(resetBtn);
      }
      host.append(primaryActs);

      // 备用模型与回退策略（D16）
      const fbBox = el('div', 'pfCard inset');
      const fbMod = eff.fallbacks[0] ? findModel(app.state, eff.fallbacks[0]) : null;
      const fbProv = eff.fallbacks[0] ? findProvider(app.state, eff.fallbacks[0].profileId) : null;
      const fbSeg = el('div', 'pfSeg');
      [['manual', '手动确认重试'], ['auto', '自动静默回退']].forEach(([mVal, mLbl]) => {
        const b = button(mLbl, '', () => {
          const ov = ensureOverride();
          ov.fallbackMode = mVal;
          paint();
          app.render();
        });
        b.setAttribute('aria-pressed', String(eff.fallbackMode === mVal));
        fbSeg.append(b);
      });
      const pickFbBtn = button(fbMod ? `更换备用：${fbMod.displayName} (${fbProv?.name})` : '设置备用模型', 'tideMiniBtn', () => {
        openPickModelForRef(app, {
          title: `为 ${def.label} 选择备用模型`,
          requireVision,
          currentRef: eff.fallbacks[0],
          onPick: (m) => {
            const ov = ensureOverride();
            ov.fallbacks = [{ profileId: m.profileId, modelId: m.modelId }];
            paint();
            app.render();
            notify(`已设置备用模型为 ${m.displayName}（主备身份保持独立）`);
          },
        });
      });
      pickFbBtn.id = 'pfTaskPickFallbackBtn';
      fbBox.append(el('strong', '', '备用模型与回退策略'), fbSeg, pickFbBtn);
      host.append(fbBox);

      // 动态推理深度（D15：根据主模型能力变化，协议细节放入高级设置）
      const reasBox = el('div', 'pfCard inset');
      const levels = eff.mod?.capabilities?.reasoning
        ? ['auto', ...(eff.mod.levels || ['low', 'medium', 'high'])]
        : ['off'];
      const reasChips = el('div', 'tideChips');
      levels.forEach((lv) => {
        const c = button(formatReasoningLabel(lv), 'tideChip', () => {
          const ov = ensureOverride();
          ov.reasoningDepth = lv;
          paint();
          app.render();
        });
        c.setAttribute('aria-pressed', String(eff.reasoningDepth === lv));
        reasChips.append(c);
      });
      const protoDetails = app.makeFold('高级协议参数（按模型自动适配）', [
        el('small', 'secondary', `当前模型协议样式：${eff.mod?.paramStyle || 'none'} · 支持档位：${levels.join(', ')}`),
        el('small', 'secondary', eff.mod?.supportsCustomBudget
          ? '支持自定义思考预算（budget_tokens: 128 – 131072）'
          : '该模型按档位映射（Effort / Gemini thinkingLevel / enable_thinking）'),
      ], false);
      reasBox.append(el('strong', '', '推理档位设置'), reasChips, protoDetails);
      host.append(reasBox);

      // 任务联网策略（D17）
      const netBox = el('div', 'pfCard inset');
      const netModeSel = el('select', 'tideSelect');
      [['off', '不联网'], ['auto', '需要时联网'], ['required', '必须先联网核实']].forEach(([v, l]) => {
        const o = el('option', '', l);
        o.value = v;
        if (eff.network.mode === v) o.selected = true;
        netModeSel.append(o);
      });
      netModeSel.addEventListener('change', () => {
        const ov = ensureOverride();
        ov.network.mode = netModeSel.value;
        paint();
        app.render();
      });

      const execSel = el('select', 'tideSelect');
      [['native-first', '模型原生优先'], ['native-only', '仅模型原生'], ['external-first', '外部搜索服务优先'], ['external-only', '仅外部搜索服务']].forEach(([v, l]) => {
        const o = el('option', '', l);
        o.value = v;
        if (eff.network.execution === v) o.selected = true;
        execSel.append(o);
      });
      execSel.addEventListener('change', () => {
        const ov = ensureOverride();
        ov.network.execution = execSel.value;
        app.render();
      });

      const wrap = (lbl, n) => {
        const f = el('label', 'tideField');
        f.append(el('span', '', lbl), n);
        return f;
      };
      const netGrid = el('div', 'pfGrid2');
      netGrid.append(wrap('任务联网开关', netModeSel), wrap('执行顺序', execSel));
      const netCapHint = eff.mod?.capabilities?.webSearch
        ? '当前主模型声明支持原生联网检索；同时可结合外部搜索服务。'
        : '当前主模型不支持或未确认原生联网，联网时建议选择“外部搜索服务优先”。';
      netBox.append(el('strong', '', '任务联网策略'), netGrid, el('small', 'secondary', netCapHint));
      host.append(netBox);
    }

    paint();
    sheet.present(`任务路由详情：${def.label}`, host);
  }

  /* ---------- 12. 联网检索服务设置 ---------- */
  function renderSearch(app) {
    const { el, button, makeCard, makeRow, makeSwitch, sheet, notify } = app;
    const ai = app.state.ai;
    const host = el('div', 'pfSectionGroup');

    host.append(makeCard(
      '联网检索边界说明',
      '外部搜索服务与 AI 模型供应商相互独立；关闭外部搜索服务不会取消模型本身的对话分析能力。',
      [
        el('p', 'note', `当前默认外部搜索服务：${ai.searchProviders.find((s) => s.id === ai.defaultSearchProviderId)?.name || '未设置'} · 所有连接测试均为模拟，不穿过生产授权边界。`),
      ],
    ));

    const addBtn = button('新增搜索服务', 'tideMiniBtn solid', () => openSearchProviderSheet(app, null));
    const list = el('div', 'pfList');
    ai.searchProviders.forEach((sp) => {
      const isDefault = ai.defaultSearchProviderId === sp.id;
      list.append(makeRow({
        id: `pfSearchProv_${sp.id}`,
        icon: 'globe',
        tone: sp.enabled ? 'ok' : '',
        title: sp.name,
        badge: isDefault ? '默认服务' : sp.type,
        badgeTone: isDefault ? 'accent' : '',
        sub: `${sp.statusNote}${sp.hasKey ? ` · 凭据：${sp.maskedKey}` : ''}`,
        trailingEl: makeSwitch(sp.enabled, `启用${sp.name}`, (on) => {
          sp.enabled = on;
          sp.statusNote = on ? '已启用（本地模拟）' : '已停用（AI 对话能力不受影响）';
          app.render();
          notify(on ? `已启用 ${sp.name}` : `已关闭 ${sp.name}（仅停用外部检索，AI 模型可继续使用）`);
        }),
        onClick: () => openSearchProviderSheet(app, sp),
      }));
    });
    host.append(makeCard('外部搜索服务列表', '支持 Tavily / Brave / SearXNG / Exa / Jina / Serper / DuckDuckGo', [list], { headAction: addBtn }));
    return host;
  }

  function openSearchProviderSheet(app, existing) {
    const { el, button, sheet, notify } = app;
    const isNew = !existing;
    const sp = existing ? app.F.DEEP_CLONE(existing) : {
      id: `sp-${Date.now().toString().slice(-4)}`,
      name: '',
      type: 'tavily',
      enabled: true,
      hasKey: false,
      maskedKey: '',
      maxResults: 5,
      timeoutMs: 8000,
      status: 'ok',
      statusNote: '新建服务待模拟测试',
    };
    let tempKey = '';
    const form = el('div', 'tideForm');
    const nameInp = el('input', 'tideInput');
    nameInp.value = sp.name;
    nameInp.placeholder = '如：Tavily 医学核实';
    const typeSel = el('select', 'tideSelect');
    app.F.SEARCH_PROVIDER_TYPES.forEach((t) => {
      const o = el('option', '', t.label);
      o.value = t.id;
      if (sp.type === t.id) o.selected = true;
      typeSel.append(o);
    });
    const keyInp = el('input', 'tideInput');
    keyInp.type = 'password';
    keyInp.placeholder = sp.hasKey ? `已配置（${sp.maskedKey}），输入新值可替换` : '输入模拟 API Key（DuckDuckGo 可留空）';
    keyInp.addEventListener('input', () => { tempKey = keyInp.value; });

    const testNote = el('small', 'secondary', sp.statusNote);
    const wrap = (lbl, n) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), n);
      return f;
    };

    const btns = el('div', 'tideActions');
    btns.append(
      button('模拟连接测试', 'tideMiniBtn', () => {
        testNote.textContent = '模拟连接测试成功：返回 5 条测试摘要（未真实联网，无凭据泄漏）';
        testNote.style.color = 'var(--success)';
      }),
      button('设为默认搜索服务', 'tideMiniBtn accent', () => {
        app.state.ai.defaultSearchProviderId = sp.id;
        notify(`已将 ${sp.name || sp.id} 设为默认外部搜索服务`);
      }),
      button('保存', 'tideMiniBtn solid', () => {
        if (!nameInp.value.trim()) { notify('请输入服务名称'); return; }
        sp.name = nameInp.value.trim();
        sp.type = typeSel.value;
        if (tempKey.trim()) {
          sp.hasKey = true;
          sp.maskedKey = app.maskSecret(tempKey);
          tempKey = '';
        }
        if (isNew) app.state.ai.searchProviders.push(sp);
        else Object.assign(existing, sp);
        sheet.dismiss('已保存搜索服务配置');
        app.render();
      }),
    );
    form.append(wrap('服务名称', nameInp), wrap('服务类型', typeSel), wrap('凭据配置（默认遮蔽）', keyInp), testNote, btns);
    sheet.present(isNew ? '新增搜索服务' : `配置搜索服务：${sp.name}`, form);
  }

  /* ---------- 13. Prompt 模板、按任务偏好、长期规则与高级请求设置 ---------- */
  function renderPrompts(app) {
    const { el, button, makeCard, makeRow, makeTag, sheet, notify } = app;
    const ai = app.state.ai;
    const host = el('div', 'pfSectionGroup');

    // 13.1 模板列表与导入导出
    const tplActs = el('div', 'tideActions');
    const importBtn = button('导入模板 JSON', 'tideMiniBtn', () => openImportTemplateSheet(app));
    importBtn.id = 'pfImportTemplateBtn';
    const exportBtn = button('导出模板 JSON', 'tideMiniBtn', () => {
      const pre = el('pre', 'pfMonoBox', JSON.stringify(ai.templates, null, 2));
      sheet.present('导出全部 Prompt 模板（JSON）', el('div', 'tideForm', '').append ? (() => {
        const d = el('div', 'tideForm');
        d.append(sheet.note('仅包含提示词文本与变量声明，不含个人健康记录或 API 密钥。'), pre);
        return d;
      })() : pre);
    });
    tplActs.append(importBtn, exportBtn);

    const tplList = el('div', 'pfList');
    ai.templates.forEach((tpl) => {
      const isCur = ai.activeTemplateId === tpl.id;
      tplList.append(makeRow({
        id: `pfTplRow_${tpl.id}`,
        icon: 'note',
        tone: isCur ? 'ok' : '',
        title: tpl.name,
        badge: isCur ? '当前模板' : tpl.scenario,
        badgeTone: isCur ? 'accent' : '',
        sub: `${tpl.summary} · 变量：{${(tpl.vars || []).join('}、{')}}`,
        onClick: () => openTemplateEditSheet(app, tpl),
      }));
    });
    host.append(makeCard('Prompt 模板管理', '保留完整 System/User 原文编辑与占位符说明，默认以摘要呈现', [tplList, tplActs]));

    // 13.2 按任务偏好（advice-template-manager.js）
    const prefNodes = [];
    app.F.TASK_PREF_SCHEMAS.forEach((schema) => {
      const cur = ai.promptPrefs[schema.key] || {};
      const fieldNodes = [];
      schema.fields.forEach((f) => {
        if (f.type === 'chips') {
          const row = el('div', 'tideChips');
          f.options.forEach(([val, lbl]) => {
            const c = button(lbl, 'tideChip', () => {
              cur[f.key] = val;
              app.render();
            });
            c.setAttribute('aria-pressed', String(cur[f.key] === val));
            row.append(c);
          });
          const wrap = el('div', 'tideField');
          wrap.append(el('span', '', f.label), row);
          fieldNodes.push(wrap);
        } else if (f.type === 'multi') {
          const row = el('div', 'tideChips');
          const arr = Array.isArray(cur[f.key]) ? cur[f.key] : [];
          f.options.forEach(([val, lbl]) => {
            const c = button(lbl, 'tideChip', () => {
              const next = arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];
              cur[f.key] = next;
              app.render();
            });
            c.setAttribute('aria-pressed', String(arr.includes(val)));
            row.append(c);
          });
          const wrap = el('div', 'tideField');
          wrap.append(el('span', '', f.label), row);
          fieldNodes.push(wrap);
        } else if (f.type === 'textarea') {
          const ta = el('textarea', 'tideTextarea');
          ta.value = cur[f.key] || '';
          ta.placeholder = '补充长期偏好（不可覆盖处方停做限制）';
          ta.addEventListener('change', () => { cur[f.key] = ta.value; });
          const wrap = el('label', 'tideField');
          wrap.append(el('span', '', f.label), ta);
          fieldNodes.push(wrap);
        }
      });
      prefNodes.push(app.makeFold(`${schema.label} — ${schema.desc}`, fieldNodes, schema.key === 'advice_general'));
    });
    host.append(makeCard('按任务长期偏好', '仅影响新发起的请求，绝不改写已经生成的历史回答', prefNodes));

    // 13.3 长期训练规则（[新增设计 · Plan Studio 入口]）
    const addRuleBtn = button('新增长期规则', 'tideMiniBtn accent', () => {
      const box = el('div', 'tideForm');
      const scopeSel = el('select', 'tideSelect');
      [['long_term', '长期有效规则'], ['current_phase', '当前阶段有效'], ['temporary', '本次临时要求']].forEach(([v, l]) => {
        const o = el('option', '', l);
        o.value = v;
        scopeSel.append(o);
      });
      const txtInp = el('textarea', 'tideTextarea');
      txtInp.placeholder = '例如：不要自动删掉我的骨盆内收夹砖臀桥（注：自然语言偏好绝不能解除医生确诊或处方停做禁忌）';
      const btns = el('div', 'tideActions');
      btns.append(
        button('取消', 'tideMiniBtn', () => sheet.dismiss()),
        button('保存规则', 'tideMiniBtn solid', () => {
          if (!txtInp.value.trim()) { notify('请输入规则描述'); return; }
          ai.longTermRules.unshift({
            id: `rule-${Date.now().toString().slice(-4)}`,
            scope: scopeSel.value,
            status: 'active',
            source: '用户新增规则',
            text: txtInp.value.trim(),
            constraintNote: '不解除真实医学禁忌与停做限制',
          });
          sheet.dismiss('已添加规则');
          app.render();
        }),
      );
      box.append(sheet.note('长期规则会在后续训练排程时生效，但不得当作无条件解除医学禁忌或处方停做的授权。'), scopeSel, txtInp, btns);
      sheet.present('新增长期训练规则', box);
    });
    const ruleNodes = [];
    const scopeLabel = { temporary: '本次临时', current_phase: '当前阶段', long_term: '长期有效' };
    ai.longTermRules.forEach((r) => {
      const box = el('div', 'pfDiffItem');
      const head = el('div', 'pfDiffHead');
      head.append(
        el('strong', '', r.source),
        makeTag(r.status === 'expired' ? '已失效' : (scopeLabel[r.scope] || r.scope), r.status === 'expired' ? '' : r.scope === 'long_term' ? 'rehab' : 'accent'),
      );
      box.append(head, el('small', 'secondary', `${r.text}（${r.constraintNote}）`));
      ruleNodes.push(box);
    });
    host.append(makeCard(
      '长期训练规则入口',
      '区分本次临时 / 当前阶段 / 长期有效 / 已失效规则；排程约束由后续周计划统一执行',
      ruleNodes,
      { badge: '新增设计', badgeTone: 'newDesign', headAction: addRuleBtn },
    ));

    // 13.4 高级请求设置（超时、重试、保留多版本 vs 替换当前）
    const rc = ai.requestConfig;
    const advForm = el('div', 'tideForm');
    const toInp = el('input', 'tideInput');
    toInp.type = 'number';
    toInp.min = 10;
    toInp.max = 600;
    toInp.value = String(rc.timeoutSec);
    toInp.addEventListener('change', () => {
      rc.timeoutSec = Math.max(10, Math.min(600, Number(toInp.value) || 300));
      notify(`请求超时已设为 ${rc.timeoutSec} 秒`);
    });
    const fTo = el('label', 'tideField');
    fTo.append(el('span', '', 'AI 请求超时（秒）'), toInp);

    const retrySel = el('select', 'tideSelect');
    [
      ['none', '不自动切换，仅提示错误'],
      ['manual-fallback', '失败后提示「使用备用模型重试」（推荐）'],
      ['auto-fallback', '可重试错误时自动切至备用模型'],
    ].forEach(([v, l]) => {
      const o = el('option', '', l);
      o.value = v;
      if (rc.retryPolicy === v) o.selected = true;
      retrySel.append(o);
    });
    retrySel.addEventListener('change', () => { rc.retryPolicy = retrySel.value; app.render(); });
    const fRetry = el('label', 'tideField');
    fRetry.append(el('span', '', '重试与回退策略'), retrySel);

    const regenSeg = el('div', 'pfSeg');
    [
      ['keep-versions', '重新生成时保留多版本（1/2 切换）'],
      ['replace-current', '重新生成时直接替换当前回复'],
    ].forEach(([v, l]) => {
      const b = button(l, '', () => {
        rc.regenerationPolicy = v;
        app.render();
        notify(`已切换为：${l}`);
      });
      b.setAttribute('aria-pressed', String(rc.regenerationPolicy === v));
      regenSeg.append(b);
    });

    advForm.append(fTo, fRetry, el('strong', '', '重新生成回复处理方式'), regenSeg);
    host.append(makeCard('高级请求设置', '遵守用户的实际重新生成策略，不强假定必须保留多版本', [advForm]));

    return host;
  }

  function openTemplateEditSheet(app, tpl) {
    const { el, button, sheet, notify } = app;
    const form = el('div', 'tideForm');
    const sysInp = el('textarea', 'tideTextarea');
    sysInp.id = 'pfTplSystemInput';
    sysInp.value = tpl.system;
    const usrInp = el('textarea', 'tideTextarea');
    usrInp.id = 'pfTplUserInput';
    usrInp.value = tpl.user;

    const previewPre = el('pre', 'pfMonoBox', '');
    function refreshPreview() {
      previewPre.textContent = `[System]\n${sysInp.value}\n\n[User]\n${usrInp.value}`;
    }
    sysInp.addEventListener('input', refreshPreview);
    usrInp.addEventListener('input', refreshPreview);
    refreshPreview();

    const wrap = (lbl, n) => {
      const f = el('label', 'tideField');
      f.append(el('span', '', lbl), n);
      return f;
    };
    const btns = el('div', 'tideActions');
    btns.append(
      button('设为当前激活模板', 'tideMiniBtn accent', () => {
        app.state.ai.activeTemplateId = tpl.id;
        notify(`已将「${tpl.name}」设为当前对话默认模板`);
      }),
      button('恢复默认内容', 'tideMiniBtn', () => {
        const def = app.F.createInitialState('standard').ai.templates.find((x) => x.id === tpl.id);
        if (def) {
          sysInp.value = def.system;
          usrInp.value = def.user;
          refreshPreview();
          notify('已还原默认模板原文');
        }
      }),
      button('保存模板修改', 'tideMiniBtn solid', () => {
        tpl.system = sysInp.value;
        tpl.user = usrInp.value;
        sheet.dismiss(`已保存模板「${tpl.name}」`);
        app.render();
      }),
    );

    form.append(
      sheet.note(`可用占位符变量：{${(tpl.vars || []).join('}、{')}}`),
      wrap('System Prompt', sysInp),
      wrap('User Prompt', usrInp),
      app.makeFold('实时预览最终模板内容', [previewPre], true),
      btns,
    );
    sheet.present(`编辑 Prompt 模板：${tpl.name}`, form);
  }

  function openImportTemplateSheet(app) {
    const { el, button, sheet, notify } = app;
    const form = el('div', 'tideForm');
    const inp = el('textarea', 'tideTextarea');
    inp.id = 'pfTplImportInput';
    inp.placeholder = '粘贴模板 JSON 数组，每项需包含 id、name、system、user 字段';
    const errEl = el('p', 'note', '');
    const btns = el('div', 'tideActions');
    btns.append(
      button('取消', 'tideMiniBtn', () => sheet.dismiss()),
      button('校验并导入', 'tideMiniBtn solid', () => {
        try {
          const parsed = JSON.parse(inp.value);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          if (!list.length || list.some((t) => !t || typeof t !== 'object' || !t.name || !t.user)) {
            throw new Error('缺少必需的 name 或 user 字段');
          }
          list.forEach((t) => {
            app.state.ai.templates.push({
              id: String(t.id || `tpl-imp-${Date.now()}`),
              name: String(t.name),
              scenario: String(t.scenario || 'custom'),
              summary: String(t.summary || '导入模板'),
              system: String(t.system || ''),
              user: String(t.user),
              vars: Array.isArray(t.vars) ? t.vars : [],
            });
          });
          sheet.dismiss(`成功导入 ${list.length} 套 Prompt 模板`);
          app.render();
        } catch (e) {
          errEl.textContent = `导入校验失败：${e.message}（原有模板保持不变）`;
          errEl.style.color = 'var(--stop)';
          notify('模板格式无效，已阻止导入');
        }
      }),
    );
    form.append(sheet.note('导入前将校验 JSON 结构；格式无效时绝不破坏已有模板列表。'), inp, errEl, btns);
    sheet.present('导入 Prompt 模板', form);
  }

  /* ---------- 14. AI 用量与费用 ---------- */
  function renderUsage(app) {
    const { el, makeCard, makeRow, makeTag } = app;
    const u = app.state.ai.usageStats;
    const host = el('div', 'pfSectionGroup');

    const totalIn = u.rows.reduce((s, r) => s + r.inputTok, 0);
    const totalOut = u.rows.reduce((s, r) => s + r.outputTok, 0);
    const totalReas = u.rows.reduce((s, r) => s + r.reasoningTok, 0);
    const knownCost = u.rows.reduce((s, r) => s + (r.unitKnown && r.estUsd != null ? r.estUsd : 0), 0);
    const hasUnknown = u.rows.some((r) => !r.unitKnown);

    const grid = el('div', 'pfKvGrid');
    [
      ['统计周期', u.period],
      ['今日 / 近期调用', `${u.todayCalls} 次 / ${u.recentCalls} 次`],
      ['输入 / 输出 Token', `${totalIn.toLocaleString()} / ${totalOut.toLocaleString()}`],
      ['推理 / 缓存 Token', `${totalReas.toLocaleString()} / ${u.rows.reduce((s, r) => s + r.cachedTok, 0).toLocaleString()}`],
      ['已配置单价估算费用', `≈ $${knownCost.toFixed(4)} ${u.currency}${hasUnknown ? '（另含未知单价模型）' : ''}`],
    ].forEach(([k, v]) => {
      const c = el('div', 'pfKvCell');
      c.append(el('span', '', k), el('strong', '', v));
      grid.append(c);
    });

    const list = el('div', 'pfList');
    u.rows.forEach((r) => {
      list.append(makeRow({
        id: `pfUsageRow_${r.modelKey}`,
        icon: 'bars',
        title: r.displayName,
        badge: r.profileName,
        extraBadges: r.unitKnown ? [] : [['价格未配置', 'warn']],
        sub: `${r.taskGroup} · 调用 ${r.calls} 次 · 入 ${r.inputTok.toLocaleString()} / 出 ${r.outputTok.toLocaleString()}${r.reasoningTok ? ` / 推 ${r.reasoningTok.toLocaleString()}` : ''}`,
        status: r.unitKnown && r.estUsd != null ? `≈ $${r.estUsd.toFixed(4)}` : '未配置单价 · 无法估算',
      }));
    });

    host.append(makeCard(
      'AI 用量与费用透明面板',
      '用于透明了解调用消耗，不会为省 Token 自动削弱已允许的健康上下文；未知价格不显示为零费用',
      [grid, list],
    ));
    return host;
  }

  window.ProfileAI = {
    resolveTaskEffective,
    renderOverview,
    renderProviders,
    renderTasks,
    renderSearch,
    renderPrompts,
    renderUsage,
  };
})();
