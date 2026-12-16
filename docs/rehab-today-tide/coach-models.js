/* Tide AI Coach 模型路由、多供应商选择器、动态推理档位与联网策略 */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;
  const F = window.CoachFixtures;

  const DEPTH_META = {
    auto: { label: '自动', shortLabel: '自动', hint: '跟随模型与任务默认策略' },
    off: { label: '直接回答', shortLabel: '直答', hint: '不传推理参数，直接快速输出' },
    none: { label: '无推理 (none)', shortLabel: '无推理', hint: 'thinkingBudget: 0' },
    on: { label: '开启思考', shortLabel: '思考', hint: 'enable_thinking: true' },
    minimal: { label: '极简思考', shortLabel: '极简', hint: 'thinkingLevel: minimal' },
    low: { label: '轻量思考', shortLabel: '轻量', hint: '轻量推理预算' },
    medium: { label: '标准思考', shortLabel: '标准', hint: '平衡推理深度与速度' },
    high: { label: '深入思考', shortLabel: '深入', hint: '高预算逐步验证' },
    xhigh: { label: '超深思考', shortLabel: '超深', hint: '最高推荐档位' },
    max: { label: '最大思考', shortLabel: '最大', hint: '最大思维预算上限' },
  };

  function modelKey(profileId, modelId) {
    return `${profileId || ''}::${modelId || ''}`;
  }

  const SHORT_NAMES = {
    'claude-3-7-sonnet': 'Claude 3.7',
    'claude-3-5-haiku': 'Haiku 3.5',
    'gpt-4o': 'GPT-4o',
    'gpt-4.1-mini': 'GPT-4.1 Mini',
    'o3-mini': 'o3-mini',
    'gemini-3-pro': 'Gemini 3 Pro',
    'gemini-2.5-flash': 'Gemini Flash',
    'qwen2.5-14b-local': 'Qwen 14B',
  };

  function shortDisplayName(model) {
    if (!model) return '未选模型';
    return SHORT_NAMES[model.modelId] || model.displayName || model.modelId;
  }

  function findModel(profileId, modelId) {
    return F.MODELS.find((m) => m.profileId === profileId && m.modelId === modelId)
      || F.MODELS.find((m) => m.modelId === modelId)
      || F.MODELS[0];
  }

  function taskIdForAttachments(attachments) {
    const hasReadyImage = (attachments || []).some(
      (att) => att && att.kind === 'image' && att.status !== 'failed',
    );
    return hasReadyImage ? 'advice.vision' : 'advice.chat';
  }

  function activeTaskId(state) {
    return taskIdForAttachments(state.draftAttachments);
  }

  function resolveEffectiveTarget(state, taskOverride = null) {
    const taskId = taskOverride || activeTaskId(state);
    const once = state.tempOverrides?.[taskId];
    const route = state.taskRoutes?.[taskId] || F.DEFAULT_TASK_ROUTES[taskId];
    const picked = once || route.primary;
    const model = findModel(picked.profileId, picked.modelId);
    const reasoningDepth = (once && once.reasoningDepth) || route.reasoningDepth || 'auto';
    return {
      taskId,
      isTempOverride: Boolean(once),
      route,
      model,
      reasoningDepth,
      fallbackTarget: route.fallbacks?.[0] ? findModel(route.fallbacks[0].profileId, route.fallbacks[0].modelId) : null,
    };
  }

  function buildRequestSnapshot(state, opts = {}) {
    const attachments = opts.attachments !== undefined ? opts.attachments : (state.draftAttachments || []);
    const taskId = opts.taskOverride || taskIdForAttachments(attachments);
    const baseEff = resolveEffectiveTarget(state, taskId);
    const useForced = Boolean(opts.forceTarget);
    const model = useForced ? opts.forceTarget : baseEff.model;
    const isTempOverride = useForced ? false : baseEff.isTempOverride;
    const reasoningDepth = useForced
      ? (model.capabilities?.reasoning ? 'auto' : 'off')
      : baseEff.reasoningDepth;

    if (opts.consumeTempOverride && !useForced && state.tempOverrides?.[taskId]) {
      delete state.tempOverrides[taskId];
    }

    return {
      taskId,
      profileId: model.profileId,
      modelId: model.modelId,
      displayName: model.displayName,
      shortName: shortDisplayName(model),
      model,
      reasoningDepth,
      isTempOverride,
      fallbackFrom: opts.fallbackFrom || null,
      contextMode: opts.contextModeOverride || state.contextMode || 'auto',
      enabledContexts: { ...(state.enabledContexts || {}) },
      networkMode: state.networkMode || 'auto',
      activeTemplateId: state.activeTemplateId,
      handoff: state.handoff ? { ...state.handoff } : null,
      handoffRangeMode: state.handoffRangeMode || 'auto',
      attachments: attachments.map((a) => ({ ...a })),
    };
  }

  function describeDepth(token, model) {
    const t = String(token || 'auto');
    if (t.startsWith('budget:')) {
      const n = Number(t.slice(7)) || 4096;
      const k = n >= 1024 ? `${(n / 1024).toFixed(1).replace(/\.0$/, '')}k` : `${n}`;
      return { value: t, label: `思考预算 ${n} tokens`, shortLabel: `${k} tok`, hint: `budget_tokens: ${n}` };
    }
    const base = DEPTH_META[t] || { label: t, shortLabel: t, hint: '' };
    let hint = base.hint;
    if (t !== 'auto' && t !== 'off') {
      if (model?.paramStyle === 'claude-budget') hint = `claude budget_tokens (${t})`;
      else if (model?.paramStyle === 'gemini-level') hint = `thinkingLevel: ${t}`;
      else if (model?.paramStyle === 'gemini-budget') hint = `thinkingBudget (${t})`;
      else if (model?.paramStyle === 'effort') hint = `reasoning_effort: ${t}`;
      else if (model?.paramStyle === 'enable-thinking') hint = `enable_thinking: true`;
    }
    return { value: t, ...base, hint };
  }

  function reasoningOptionsForModel(model) {
    if (!model || !model.capabilities?.reasoning || model.paramStyle === 'none') {
      return [];
    }
    const tokens = ['auto', 'off', ...(model.levels || [])];
    const seen = new Set();
    return tokens.filter((tk) => {
      if (seen.has(tk)) return false;
      seen.add(tk);
      return true;
    }).map((tk) => describeDepth(tk, model));
  }

  function openModelPicker(app, forceTaskId = null) {
    const state = app.state;
    const taskId = forceTaskId || activeTaskId(state);
    const taskLabel = taskId === 'advice.vision' ? '图片问答（advice.vision）' : '日常对话（advice.chat）';
    let scope = state.pickerScope || 'current';
    let onlyStarred = false;
    let query = '';
    let applyMode = 'route'; // 'route' = 修改任务默认路由 | 'once' = 仅本次提问临时覆盖

    const eff = resolveEffectiveTarget(state, taskId);
    const activeProfileId = eff.model.profileId;

    const root = el('div', 'tideForm');

    const taskBanner = el('div', 'tideStrip');
    taskBanner.append(icon(taskId === 'advice.vision' ? 'image' : 'cpu'));
    const tb = el('div', 'tideStripBody');
    tb.append(
      el('strong', '', `当前选择任务：${taskLabel}`),
      el('small', '', taskId === 'advice.vision'
        ? '已检测到图片附件，仅调整视觉任务模型，不会静默改写你的文本模型配置。'
        : '修改日常对话路由不会影响视觉任务模型；完整供应商与密钥配置归属 Phase 04 Profile。'),
    );
    taskBanner.append(tb);

    // 切换作用域：改任务默认路由 vs 本次临时覆盖
    const applyRow = el('div', 'tideChips');
    const mkApplyChip = (mode, text) => {
      const b = button(text, 'tideChip', () => {
        applyMode = mode;
        [...applyRow.children].forEach((c, idx) => c.setAttribute('aria-pressed', String((idx === 0 ? 'route' : 'once') === applyMode)));
      });
      b.setAttribute('aria-pressed', String(applyMode === mode));
      return b;
    };
    applyRow.append(mkApplyChip('route', '设为该任务默认路由'), mkApplyChip('once', '仅本次请求临时覆盖'));

    // 范围页签：当前连接 / 其他连接 / 全部缓存 + 收藏过滤
    const tabRow = el('div', 'coPickerTabs');
    const scopes = [
      ['current', '当前连接'],
      ['others', '其他连接'],
      ['cached', '全部缓存'],
    ];
    const starFilterBtn = button('仅收藏', 'tideChip', () => {
      onlyStarred = !onlyStarred;
      starFilterBtn.setAttribute('aria-pressed', String(onlyStarred));
      renderList();
    });
    starFilterBtn.setAttribute('aria-pressed', 'false');

    const searchInp = el('input', 'tideInput');
    searchInp.type = 'search';
    searchInp.placeholder = '搜索模型名称、供应商或能力（如 vision）';
    searchInp.setAttribute('aria-label', '搜索模型');
    searchInp.oninput = () => {
      query = searchInp.value.trim().toLowerCase();
      renderList();
    };

    const listHost = el('div', 'coModelList');

    function renderTabs() {
      tabRow.replaceChildren(
        ...scopes.map(([k, lbl]) => {
          const b = button(lbl, 'tideChip', () => {
            scope = k;
            state.pickerScope = k;
            renderTabs();
            renderList();
          });
          b.setAttribute('aria-pressed', String(scope === k));
          return b;
        }),
        starFilterBtn,
      );
    }

    function renderList() {
      const favSet = new Set(state.favoriteModels || []);
      const recents = state.recentModels?.[taskId] || [];
      const recentRank = new Map(recents.map((k, idx) => [k, idx]));

      let rows = F.MODELS.filter((m) => {
        if (scope === 'current' && m.profileId !== activeProfileId) return false;
        if (scope === 'others' && m.profileId === activeProfileId) return false;
        if (onlyStarred && !favSet.has(modelKey(m.profileId, m.modelId))) return false;
        if (query) {
          const hay = `${m.displayName} ${m.modelId} ${m.profileName} ${m.provider} ${m.capabilities.vision ? 'vision 视觉' : ''} ${m.capabilities.reasoning ? 'reasoning 推理' : ''}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      rows = rows.slice().sort((a, b) => {
        const ka = modelKey(a.profileId, a.modelId);
        const kb = modelKey(b.profileId, b.modelId);
        const fa = favSet.has(ka) ? 0 : 1;
        const fb = favSet.has(kb) ? 0 : 1;
        if (fa !== fb) return fa - fb;
        const ra = recentRank.has(ka) ? recentRank.get(ka) : 999;
        const rb = recentRank.has(kb) ? recentRank.get(kb) : 999;
        if (ra !== rb) return ra - rb;
        return 0;
      });

      if (!rows.length) {
        listHost.replaceChildren(el('p', 'note', onlyStarred ? '当前筛选下暂无收藏模型。' : '没有匹配的可用模型。'));
        return;
      }

      listHost.replaceChildren(...rows.map((m) => {
        const key = modelKey(m.profileId, m.modelId);
        const isSelected = eff.model.profileId === m.profileId && eff.model.modelId === m.modelId;
        const isStarred = favSet.has(key);
        const isRecent = recentRank.has(key);

        const row = el('div', `coModelRow${isSelected ? ' is-selected' : ''}${m.disabled ? ' is-disabled' : ''}`);
        const pickBtn = button('', 'coModelPickBtn', () => {
          if (m.disabled || !m.configured) {
            notify(`${m.profileName}：${m.missingReason || '未配置 API Key'}，不可用`);
            return;
          }
          if (applyMode === 'once') {
            state.tempOverrides[taskId] = {
              profileId: m.profileId,
              modelId: m.modelId,
              reasoningDepth: m.capabilities?.reasoning ? 'auto' : 'off',
            };
          } else {
            delete state.tempOverrides[taskId];
            state.taskRoutes[taskId].primary = { profileId: m.profileId, modelId: m.modelId };
            const allowedDepths = ['auto', 'off', ...(m.levels || [])];
            if (!allowedDepths.includes(state.taskRoutes[taskId].reasoningDepth)) {
              state.taskRoutes[taskId].reasoningDepth = m.capabilities?.reasoning ? 'auto' : 'off';
            }
          }
          const rec = (state.recentModels[taskId] ||= []).filter((k) => k !== key);
          rec.unshift(key);
          state.recentModels[taskId] = rec.slice(0, 6);
          sheet.dismiss(`${applyMode === 'once' ? '本次临时切换为' : '已设为默认'} ${m.displayName}`);
          app.onModelOrContextChanged();
        });
        pickBtn.setAttribute('aria-disabled', String(Boolean(m.disabled)));

        const markEl = el('span', 'coModelMark', m.mark || 'AI');
        const main = el('div', 'coModelMain');
        const titleRow = el('div', 'coModelTitleRow');
        titleRow.append(el('strong', '', m.displayName));
        if (m.capabilities.vision) titleRow.append(el('span', 'tideBadge ok', '视觉'));
        if (m.capabilities.reasoning) titleRow.append(el('span', 'tideBadge strength', '推理'));
        if (m.contextBudget <= F.BUDGET_SMALL) titleRow.append(el('span', 'tideBadge warn', '8k 通道'));
        if (isRecent && !isStarred) titleRow.append(el('span', 'tideBadge', '最近使用'));
        if (!m.configured) titleRow.append(el('span', 'tideBadge err', m.missingReason || '未配置凭据'));

        const sub = el('small', '', `${m.profileName} · ${m.modelId}`);
        main.append(titleRow, sub);
        pickBtn.append(markEl, main);
        if (isSelected) {
          const chk = icon('check', 'coModelCheck');
          pickBtn.append(chk);
        }

        const starBtn = button('', `coStarBtn${isStarred ? ' is-starred' : ''}`, () => {
          const idx = state.favoriteModels.indexOf(key);
          if (idx >= 0) state.favoriteModels.splice(idx, 1);
          else state.favoriteModels.push(key);
          renderList();
        });
        starBtn.setAttribute('aria-label', `${isStarred ? '取消收藏' : '收藏'} ${m.displayName}`);
        starBtn.setAttribute('aria-pressed', String(isStarred));
        starBtn.append(icon(isStarred ? 'starFilled' : 'star'));

        row.append(pickBtn, starBtn);
        return row;
      }));
    }

    renderTabs();
    renderList();

    const footerActions = el('div', 'tideActions');
    footerActions.append(
      button('恢复该任务默认路由', 'tideMiniBtn', () => {
        delete state.tempOverrides[taskId];
        state.taskRoutes[taskId] = JSON.parse(JSON.stringify(F.DEFAULT_TASK_ROUTES[taskId]));
        sheet.dismiss(`已恢复 ${taskLabel} 默认路由`);
        app.onModelOrContextChanged();
      }),
      button('管理供应商配置（Profile）', 'tideMiniBtn', () => {
        window.TideShell?.coachHandoff?.set({
          source: 'ai-coach',
          returnUrl: 'coach.html',
          returnLabel: '返回 AI 教练',
          topic: 'AI 供应商与路由配置',
        });
        location.href = 'profile.html?from=ai-coach&section=ai-providers';
      }),
    );

    root.append(taskBanner, applyRow, tabRow, searchInp, listHost, footerActions);
    sheet.present('选择模型与任务路由', root);
  }

  function openReasoningAndSearchSheet(app, initialTab = 'tune') {
    const state = app.state;
    const eff = resolveEffectiveTarget(state);
    const model = eff.model;
    const opts = reasoningOptionsForModel(model);
    let activeTab = initialTab;
    const root = el('div', 'tideForm');

    const tabs = el('div', 'tideChips');
    const tuneBtn = button('推理与联网', 'tideChip', () => {
      activeTab = 'tune';
      renderSheetBody();
    });
    const ctxBtn = button('依据与模板', 'tideChip', () => {
      activeTab = 'context';
      renderSheetBody();
    });
    tabs.append(tuneBtn, ctxBtn);

    const panel = el('div', 'tideForm');

    function renderSheetBody() {
      tuneBtn.setAttribute('aria-pressed', String(activeTab === 'tune'));
      ctxBtn.setAttribute('aria-pressed', String(activeTab === 'context'));
      panel.replaceChildren();

      if (activeTab === 'context') {
        if (window.CoachContext?.renderContextInspectorBody) {
          panel.append(window.CoachContext.renderContextInspectorBody(app, true));
        }
        const tplSec = el('div', 'coSheetCard');
        const tplChips = el('div', 'tideChips');
        F.PROMPT_TEMPLATES.forEach((tpl) => {
          const tb = button(tpl.name, 'tideChip', () => {
            state.activeTemplateId = tpl.id;
            app.onModelOrContextChanged();
            renderSheetBody();
          });
          tb.setAttribute('aria-pressed', String(state.activeTemplateId === tpl.id));
          tplChips.append(tb);
        });
        tplSec.append(
          el('strong', '', '提示词模板与长期偏好'),
          tplChips,
          button('管理模板与长期规则', 'tideMiniBtn', () => window.CoachContext?.openTemplateManagerSheet(app)),
        );
        panel.append(tplSec);
        return;
      }

      // 1. 推理深度（严格按当前模型真实能力动态生成，主 UI 使用自然语言）
      const rSec = el('div', 'coSheetCard');
      rSec.append(
        el('strong', '', `思考深度 · ${model.displayName}`),
        el('small', 'secondary', opts.length ? '决定回答前的推理深入程度（按当前模型实际能力生成）。' : '当前模型不支持调节思考深度。'),
      );
      if (!opts.length) {
        rSec.append(el('p', 'note', '可切换 Claude 3.7 Sonnet、o3-mini 或 Gemini 3 Pro 以启用思考深度调节。'));
      } else {
        const chipWrap = el('div', 'tideChips');
        opts.forEach((opt) => {
          const b = button(opt.label, 'tideChip', () => {
            if (eff.isTempOverride) state.tempOverrides[eff.taskId].reasoningDepth = opt.value;
            else state.taskRoutes[eff.taskId].reasoningDepth = opt.value;
            renderSheetBody();
            app.onModelOrContextChanged();
          });
          b.title = opt.hint;
          b.setAttribute('aria-pressed', String(eff.reasoningDepth === opt.value));
          chipWrap.append(b);
        });
        rSec.append(chipWrap);
        const activeDesc = describeDepth(eff.reasoningDepth, model);
        rSec.append(el('small', 'secondary', `当前策略：${activeDesc.label}（${activeDesc.hint}）`));

        if (model.supportsCustomBudget) {
          const budgetRow = el('div', 'coInlineRow');
          const bInp = el('input', 'tideInput');
          bInp.type = 'number';
          bInp.min = '128';
          bInp.max = '131072';
          bInp.step = '512';
          bInp.placeholder = '自定义思考长度 (128–131072)';
          if (String(eff.reasoningDepth).startsWith('budget:')) {
            bInp.value = String(eff.reasoningDepth).slice(7);
          }
          const applyBudget = button('应用', 'tideMiniBtn accent', () => {
            const val = Math.max(128, Math.min(131072, Math.floor(Number(bInp.value || 4096))));
            const token = `budget:${val}`;
            if (eff.isTempOverride) state.tempOverrides[eff.taskId].reasoningDepth = token;
            else state.taskRoutes[eff.taskId].reasoningDepth = token;
            notify(`已设自定义思考预算：${val}`);
            renderSheetBody();
            app.onModelOrContextChanged();
          });
          budgetRow.append(bInp, applyBudget);
          rSec.append(budgetRow);
        }
      }

      // 2. AI 联网检索策略（与本地聊天搜索严格隔离）
      const sSec = el('div', 'coSheetCard');
      const searchBlocked = state.simSearchMode === 'unconfigured' || eff.taskId === 'advice.vision';
      const statusText = state.simSearchMode === 'unconfigured'
        ? '搜索服务未配置（可在演示设置切换或前往 Profile 配置）'
        : eff.taskId === 'advice.vision'
          ? '图片问答默认关闭外部联网检索'
          : state.networkMode === 'off'
            ? '仅基于本地记录与模型知识回答'
            : state.networkMode === 'required'
              ? '优先核实外部医学与指南资料（模拟检索）'
              : '需要外部依据时自动按需检索';

      sSec.append(
        el('strong', '', 'AI 联网查找资料（与搜聊天记录独立）'),
        el('small', 'secondary', statusText),
      );
      const netRow = el('div', 'tideChips');
      [['off', '关闭联网'], ['auto', '自动按需'], ['required', '必须联网']].forEach(([m, lbl]) => {
        const b = button(lbl, 'tideChip', () => {
          state.networkMode = m;
          renderSheetBody();
          app.onModelOrContextChanged();
        });
        b.disabled = searchBlocked && m !== 'off';
        b.setAttribute('aria-pressed', String(state.networkMode === m));
        netRow.append(b);
      });
      sSec.append(
        netRow,
        el('small', 'secondary', '隐私边界：个人健康记录不会直接发往外部搜索引擎。'),
      );

      // 3. 备用路线与高级协议详情（折叠收纳）
      const fbSec = el('div', 'coSheetCard');
      const fbLabel = eff.fallbackTarget ? `${eff.fallbackTarget.displayName}（${eff.fallbackTarget.profileName}）` : '未设置备用模型';
      const rawDet = el('details', 'coRawFold');
      const rawSum = el('summary', '', '查看高级参数与协议详情');
      const rawNote = el('small', 'secondary',
        `任务标识：${eff.taskId} · 供应商：${model.profileId} · 模型ID：${model.modelId} · 协议类型：${model.paramStyle} · ACP 增强：${state.acpEnabled ? '已启用（thought_level）' : '未启用'}`,
      );
      rawDet.append(rawSum, rawNote);
      fbSec.append(
        el('strong', '', '失败备用路线'),
        el('small', 'secondary', `主模型失败时提供确认切换入口：${fbLabel}`),
        rawDet,
      );

      panel.append(rSec, sSec, fbSec);
    }

    renderSheetBody();
    root.append(tabs, panel);
    sheet.present('综合设置 · 推理、联网与依据', root);
  }

  window.CoachModels = {
    modelKey,
    shortDisplayName,
    findModel,
    taskIdForAttachments,
    activeTaskId,
    resolveEffectiveTarget,
    buildRequestSnapshot,
    describeDepth,
    reasoningOptionsForModel,
    openModelPicker,
    openReasoningAndSearchSheet,
  };
})();
