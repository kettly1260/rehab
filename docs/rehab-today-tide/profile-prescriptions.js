/* Rehab Tide — 康复处方管理（当前处方、局部/替换录入、差异审阅、正式处方权威保护与历史审计） */
(() => {
  'use strict';

  const STATUS_META = {
    new: { label: '本周新增', tone: 'accent' },
    continued: { label: '继续执行', tone: 'ok' },
    progressed: { label: '进阶 / 调剂', tone: 'rehab' },
    watch: { label: '观察中（不阻断）', tone: 'warn' },
    stopped: { label: '明确停做', tone: 'danger' },
    needs_review: { label: '待人工核对', tone: 'warn' },
  };

  const DOSE_SOURCE_LABEL = {
    clinician: '康复师原始处方',
    inherited: '继承自上一版本',
    ai_draft: 'AI 解析草稿',
    user_confirmed: '用户核对确认',
    user_corrected: '录入纠错修正',
    pending: '缺失待确认',
  };

  const SOURCE_KIND_LABEL = {
    clinician: '康复师复诊处方',
    self_note: '个人复诊记录',
    manual: '手工录入（来源待补充）',
  };

  const PENDING_DOSE_RE = /待确认|待定|未提供|下周微调|评估后确定|暂未确定|具体.*待|待评估|未给出/;
  const CONFLICT_RE = /肿胀|静息痛\s*(?:[4-9]|10)|剧痛|积液加重|症状冲突/;
  const CONDITIONAL_STOP_STRIP_RE = /(?:如果|若|一旦|倘若|出现)[^。；;\n]*(?:停做|暂停|不要做|停止|先别做|禁止|避免)/g;
  const UNCONDITIONAL_STOP_RE = /明确停做|停做|禁用|禁止|禁忌|不要做|停止训练|停练|先别做/;
  const RESTORE_INTENT_RE = /恢复|重新开始|解禁|低阶缓冲/;
  const KEEP_STOP_RE = /继续.*停做|仍停做|维持停做|保持停做/;

  const KNOWN_ACTION_RULES = [
    {
      pattern: /坐姿.*伸膝|末端伸膝/,
      actionId: 'act-leg-ext',
      prescriptionActionId: 'rx-leg-ext',
      name: '坐姿末端伸膝',
      bodyPart: '右膝',
      defaultMode: 'reps',
      defaultSide: '右侧主导',
      painRule: '≤ 3/10',
    },
    {
      pattern: /臀桥|夹砖/,
      actionId: 'act-bridge-brick',
      prescriptionActionId: 'rx-bridge-brick',
      name: '骨盆内收夹砖臀桥',
      bodyPart: '髋/臀',
      defaultMode: 'hold',
      defaultSide: '双侧',
      painRule: '≤ 2/10',
    },
    {
      pattern: /侧卧.*抬腿|髋外展/,
      actionId: 'act-side-abduction',
      prescriptionActionId: 'rx-side-abduction',
      name: '侧卧髋外展抬腿',
      bodyPart: '右髋',
      defaultMode: 'reps',
      defaultSide: '双侧',
      painRule: '≤ 3/10',
    },
    {
      pattern: /台阶.*上步|控制上步/,
      actionId: 'act-step-up',
      prescriptionActionId: 'rx-step-up',
      name: '台阶控制上步',
      bodyPart: '右膝',
      defaultMode: 'reps',
      defaultSide: '右腿主导',
      painRule: '≤ 2/10',
    },
    {
      pattern: /单脚落地跳|落地跳/,
      actionId: 'act-single-hop',
      prescriptionActionId: 'rx-single-hop',
      name: '单脚落地跳',
      bodyPart: '右膝 / 右踝',
      defaultMode: 'reps',
      defaultSide: '右侧',
      painRule: '≤ 2/10',
    },
    {
      pattern: /蚌式/,
      actionId: 'act-clamshell',
      prescriptionActionId: 'rx-clamshell',
      name: '弹力带蚌式开合',
      bodyPart: '右髋',
      defaultMode: 'reps',
      defaultSide: '双侧',
      painRule: '≤ 2/10',
      forceNew: true,
    },
  ];

  // 草稿与页签状态仅存于模块内（取消草稿绝不改动正式处方）
  let rxDraft = null;
  let rxTab = 'current'; // 'current' | 'nl' | 'history'

  function appNextVersionNumber(currentWeek) {
    const m = String(currentWeek?.version || 'R8').match(/R(\d+)/i);
    return m ? Number(m[1]) + 1 : 9;
  }

  function cloneEmptyDose(mode = 'reps', side = '双侧') {
    return { mode, sets: null, reps: null, work: null, side, loadKg: null };
  }

  function isDoseComplete(dose, status = '') {
    if (window.TideShell?.doseContract?.evaluateDose) {
      return window.TideShell.doseContract.evaluateDose(dose, status).complete;
    }
    if (!dose) return false;
    const mode = String(dose.mode || 'reps');
    if (mode === 'hold' || mode === 'alt-hold') {
      return Number.isInteger(Number(dose.sets)) && Number(dose.sets) >= 1 && Number(dose.work) > 0;
    }
    return Number.isInteger(Number(dose.sets)) && Number(dose.sets) >= 1 && Number.isInteger(Number(dose.reps)) && Number(dose.reps) >= 1;
  }

  function hasNumericDose(dose, status = '') {
    return isDoseComplete(dose, status);
  }

  function parseExplicitClauseDose(clause, defaultMode, defaultSide) {
    const repMatch = clause.match(/(\d+)\s*组(?:\s*[×xX*]\s*|\s+)(\d+)\s*次/);
    if (repMatch) {
      return {
        dose: { mode: defaultMode === 'hold' ? 'reps' : defaultMode, sets: Number(repMatch[1]), reps: Number(repMatch[2]), work: 0, side: defaultSide, loadKg: null },
        unit: 'reps',
      };
    }
    const holdMatch = clause.match(/(\d+)\s*组(?:\s*[×xX*]\s*|\s+)(\d+)\s*秒/);
    if (holdMatch) {
      return {
        dose: { mode: 'hold', sets: Number(holdMatch[1]), reps: 0, work: Number(holdMatch[2]), side: defaultSide, loadKg: null },
        unit: 'hold',
      };
    }
    return null;
  }

  function isPositiveNum(v) {
    return v != null && !Number.isNaN(Number(v)) && Number(v) >= 0;
  }

  const PAST_STOP_REF_RE = /(?:之前|此前|先前|原|原来|上次|旧版|原本)(?:已)?停做(?:的)?/g;

  function hasUnconditionalStopClause(clause) {
    const stripped = String(clause || '')
      .replace(CONDITIONAL_STOP_STRIP_RE, '')
      .replace(PAST_STOP_REF_RE, '');
    return UNCONDITIONAL_STOP_RE.test(stripped);
  }

  function findRuleOrExistingAction(clause, currentWeek) {
    const matchedRule = KNOWN_ACTION_RULES.find((r) => r.pattern.test(clause));
    if (matchedRule) return matchedRule;
    const prevList = currentWeek?.actions || [];
    const hit = prevList.find((a) => a.name && clause.includes(a.name));
    if (!hit) return null;
    return {
      actionId: hit.actionId,
      prescriptionActionId: hit.prescriptionActionId || `rx-${hit.actionId}`,
      name: hit.name,
      bodyPart: hit.bodyPart || '',
      defaultMode: hit.dose?.mode || 'reps',
      defaultSide: hit.dose?.side || '双侧',
      painRule: hit.painRule && hit.painRule !== '禁止' ? hit.painRule : '≤ 2/10',
    };
  }

  function buildUnifiedParsedAction(rule, clause, currentWeek, hasConflict, opts, DEEP_CLONE) {
    const prev = currentWeek?.actions?.find((a) => a.actionId === rule.actionId);
    const wasStoppedBefore = prev?.status === 'stopped';
    const explicitStop = hasUnconditionalStopClause(clause);
    const continueOrProgressInClause = /(?:继续|维持|沿用|进阶|加量|调整至|加到)/.test(clause) && !KEEP_STOP_RE.test(clause);
    const restoreIntent = RESTORE_INTENT_RE.test(clause) && !KEEP_STOP_RE.test(clause);

    // 0. 单句内部自相矛盾（如同时出现停做与继续/进阶指令）直接拦截并进入人工核对
    if (explicitStop && (continueOrProgressInClause || restoreIntent)) {
      return {
        actionId: rule.actionId,
        prescriptionActionId: rule.prescriptionActionId,
        name: rule.name,
        bodyPart: rule.bodyPart || prev?.bodyPart || '',
        status: 'needs_review',
        wasStoppedBefore,
        hasIntraActionConflict: true,
        containsExplicitStop: true,
        naturalDiff: `${rule.name}：同一条款内同时存在停做与继续/恢复描述，核对确认前禁止执行。`,
        dose: cloneEmptyDose(prev?.dose?.mode || rule.defaultMode, prev?.dose?.side || rule.defaultSide),
        doseSource: 'pending',
        inheritedFromVersion: '',
        painRule: '禁止',
        needsConfirm: true,
        needsManualReview: true,
        conflictReason: '同一动作同时包含停做与继续/恢复矛盾指令，核对确认前禁止继续执行。',
        rawQuote: clause,
        _prevSnapshot: prev ? DEEP_CLONE(prev) : null,
      };
    }

    // 1. 统一停做保护：任意动作在无条件句下出现停做/禁止指令，均立即锁定为 stopped
    if (explicitStop && !restoreIntent) {
      return {
        actionId: rule.actionId,
        prescriptionActionId: rule.prescriptionActionId,
        name: rule.name,
        bodyPart: rule.bodyPart || prev?.bodyPart || '',
        status: 'stopped',
        wasStoppedBefore,
        naturalDiff: `${rule.name}：识别到明确停做/禁止指令，已设为「明确停做」保护状态（0 组）。`,
        dose: { mode: prev?.dose?.mode || rule.defaultMode, sets: 0, reps: 0, work: 0, side: prev?.dose?.side || rule.defaultSide, loadKg: null },
        doseSource: opts.sourceKind === 'clinician' ? 'clinician' : 'user_confirmed',
        inheritedFromVersion: '',
        painRule: '禁止',
        needsConfirm: false,
        needsManualReview: false,
        conflictReason: '',
        rawQuote: clause,
        _prevSnapshot: prev ? DEEP_CLONE(prev) : null,
      };
    }

    // 2. 曾被停做动作的保护与受控恢复（适用于任意动作）
    if (wasStoppedBefore) {
      if (!restoreIntent) {
        return {
          actionId: rule.actionId,
          prescriptionActionId: rule.prescriptionActionId,
          name: prev?.name || rule.name,
          bodyPart: prev?.bodyPart || rule.bodyPart,
          status: 'stopped',
          wasStoppedBefore: true,
          naturalDiff: `${rule.name}：维持明确停做限制（未提供明确恢复指令）。`,
          dose: { mode: prev?.dose?.mode || rule.defaultMode, sets: 0, reps: 0, work: 0, side: prev?.dose?.side || rule.defaultSide, loadKg: null },
          doseSource: 'clinician',
          inheritedFromVersion: currentWeek?.version || '',
          painRule: '禁止',
          needsConfirm: false,
          needsManualReview: false,
          conflictReason: '',
          rawQuote: clause,
          _prevSnapshot: prev ? DEEP_CLONE(prev) : null,
        };
      }
      const explicitRec = PENDING_DOSE_RE.test(clause)
        ? null
        : parseExplicitClauseDose(clause, rule.defaultMode, rule.defaultSide);
      const recDose = explicitRec ? explicitRec.dose : cloneEmptyDose(rule.defaultMode, rule.defaultSide);
      const recSource = explicitRec ? 'ai_draft' : 'pending';
      const displayName = rule.actionId === 'act-single-hop' && /低阶缓冲/.test(clause)
        ? '单脚落地跳（低阶缓冲）'
        : (prev?.name || rule.name);
      return {
        actionId: rule.actionId,
        prescriptionActionId: rule.prescriptionActionId,
        name: displayName,
        bodyPart: rule.bodyPart || prev?.bodyPart || '',
        status: hasConflict ? 'watch' : 'progressed',
        wasStoppedBefore: true,
        naturalDiff: hasConflict
          ? `${displayName}：原文提及恢复，但检测到“新发肿胀 / 静息痛 5/10”，已阻断自动恢复，需临床核实。`
          : explicitRec
            ? `${displayName}：拟按新处方恢复（${recDose.sets} 组×${recDose.mode === 'hold' ? `${recDose.work} 秒` : `${recDose.reps} 次`}），待核对康复师来源后取代旧停做限制。`
            : `${displayName}：原文提及恢复但未提供明确剂量，缺失参数保持待确认。`,
        dose: recDose,
        doseSource: recSource,
        inheritedFromVersion: '',
        painRule: hasConflict ? (prev?.painRule || '禁止') : '≤ 2/10',
        needsConfirm: true,
        needsManualReview: false,
        conflictReason: hasConflict ? '存在新发症状与高痛感冲突，必须核实康复师/医生意见或维持停做。' : '',
        rawQuote: clause,
        _prevSnapshot: prev ? DEEP_CLONE(prev) : null,
      };
    }

    // 3. 非停做常规与观察动作解析（按模式检查完整剂量，禁止单字段命中即认为完整）
    const pendingMentioned = PENDING_DOSE_RE.test(clause);
    const explicit = pendingMentioned ? null : parseExplicitClauseDose(clause, rule.defaultMode, rule.defaultSide);

    let dose = cloneEmptyDose(rule.defaultMode, rule.defaultSide);
    let doseSource = 'pending';
    let inheritedFromVersion = '';
    let status = rule.forceNew || /新增/.test(clause) ? 'new' : (prev?.status || 'continued');
    let painRule = prev?.painRule && prev.painRule !== '禁止' ? prev.painRule : rule.painRule;
    let naturalDiff = '';
    let needsConfirm = false;

    if (rule.actionId === 'act-side-abduction' || /观察/.test(clause)) {
      status = 'watch';
    } else if (/进阶|加量|调整至|加到/.test(clause)) {
      status = 'progressed';
    } else if (/继续|维持|沿用/.test(clause) && status !== 'watch') {
      status = 'continued';
    }

    if (explicit) {
      dose = explicit.dose;
      doseSource = 'ai_draft';
      naturalDiff = `${rule.name}：本次原文写明 ${dose.sets} 组×${dose.mode === 'hold' ? `${dose.work} 秒` : `${dose.reps} 次`}（等待您核对确认）。`;
    } else if (pendingMentioned) {
      dose = cloneEmptyDose(prev?.dose?.mode || rule.defaultMode, prev?.dose?.side || rule.defaultSide);
      doseSource = 'pending';
      needsConfirm = true;
      naturalDiff = `${rule.name}：原文说明具体剂量待确认，缺失参数保持未知（未自动填充默认值）。`;
    } else if (prev && prev.status !== 'stopped' && prev.doseSource !== 'pending' && isDoseComplete(prev.dose, prev.status)) {
      dose = DEEP_CLONE(prev.dose);
      doseSource = 'inherited';
      inheritedFromVersion = currentWeek.version;
      naturalDiff = `${rule.name}：延续执行，沿用${currentWeek.version}已确认剂量（继承自上一版本，非本次新提供）。`;
    } else {
      dose = cloneEmptyDose(rule.defaultMode, rule.defaultSide);
      doseSource = 'pending';
      needsConfirm = true;
      naturalDiff = `${rule.name}：原文未给出完整有效剂量，保持缺失待确认。`;
    }

    return {
      actionId: rule.actionId,
      prescriptionActionId: rule.prescriptionActionId,
      name: rule.name,
      bodyPart: rule.bodyPart,
      status,
      wasStoppedBefore: false,
      naturalDiff,
      dose,
      doseSource,
      inheritedFromVersion,
      painRule,
      needsConfirm,
      needsManualReview: false,
      conflictReason: '',
      rawQuote: clause,
    };
  }

  function parseNaturalPrescription(rawText, currentWeek, opts = {}, DEEP_CLONE = (v) => JSON.parse(JSON.stringify(v))) {
    const text = String(rawText || '').trim();
    const hasConflict = CONFLICT_RE.test(text);
    const updateMode = opts.updateMode === 'replace' ? 'replace' : 'partial';
    const sourceKind = opts.sourceKind || 'manual';
    const sourceLabel = String(opts.sourceLabel || '').trim();

    const clauses = text.split(/[；;。\n]+/).map((s) => s.trim()).filter(Boolean);
    const items = [];
    const itemByActionId = new Map();

    clauses.forEach((clause, idx) => {
      const matchedRule = findRuleOrExistingAction(clause, currentWeek);
      if (matchedRule) {
        const parsed = buildUnifiedParsedAction(matchedRule, clause, currentWeek, hasConflict, opts, DEEP_CLONE);
        const existing = itemByActionId.get(matchedRule.actionId);
        if (!existing) {
          itemByActionId.set(matchedRule.actionId, parsed);
          items.push(parsed);
        } else {
          // 同一动作多次出现时不得直接忽略后续句：检测冲突并进入待核对门禁
          const prevQuote = existing.rawQuote || '';
          const nextQuote = parsed.rawQuote || clause;
          const existingStopped = existing.status === 'stopped' || Boolean(existing.containsExplicitStop);
          const nextStopped = parsed.status === 'stopped' || Boolean(parsed.containsExplicitStop);
          const bothExplicit = existing.doseSource === 'ai_draft' && parsed.doseSource === 'ai_draft';
          const doseContradiction = bothExplicit && (
            existing.dose?.sets !== parsed.dose?.sets
            || existing.dose?.reps !== parsed.dose?.reps
            || existing.dose?.work !== parsed.dose?.work
          );
          const statusContradiction = (
            existingStopped !== nextStopped
            || Boolean(existing.hasIntraActionConflict)
            || Boolean(parsed.hasIntraActionConflict)
            || (existing.status !== parsed.status && !(parsed.doseSource === 'pending' && parsed.status === 'continued'))
          );
          existing.rawQuote = prevQuote ? `${prevQuote}；${nextQuote}` : nextQuote;
          if (statusContradiction || doseContradiction) {
            existing.status = 'needs_review';
            existing.hasIntraActionConflict = true;
            existing.containsExplicitStop = existingStopped || nextStopped;
            existing.needsManualReview = true;
            existing.needsConfirm = true;
            existing.dose = cloneEmptyDose(existing.dose?.mode || matchedRule.defaultMode, existing.dose?.side || matchedRule.defaultSide);
            existing.doseSource = 'pending';
            existing.inheritedFromVersion = '';
            existing.painRule = '禁止';
            existing.conflictReason = '同一动作在处方文本中出现相互冲突的描述（如先继续又明确停做），核对确认前禁止继续执行。';
            existing.naturalDiff = `${existing.name || matchedRule.name}：原文存在前后冲突（${existing.rawQuote}），已阻断继续执行，请人工核对或按最安全原则设为明确停做。`;
          } else if (parsed.doseSource === 'ai_draft' && existing.doseSource !== 'ai_draft') {
            existing.dose = parsed.dose;
            existing.doseSource = parsed.doseSource;
            existing.needsConfirm = parsed.needsConfirm;
            existing.naturalDiff = parsed.naturalDiff;
          }
        }
        return;
      }

      // 纯复诊抬头或纯症状冲突描述句不单列为未知动作（当存在已知动作或冲突描述时）
      const pureIntroOrSymptom = clauses.length > 1 && (/^(?:复诊|本周|患者自述)/.test(clause) || CONFLICT_RE.test(clause));
      if (pureIntroOrSymptom) return;

      // 无法可靠识别的自然语言直接进入人工核对项，绝不扩充关键词冒充临床规则引擎，不虚构任何字段
      items.push({
        actionId: `act-review-${Date.now().toString().slice(-4)}-${idx}`,
        prescriptionActionId: `rx-review-${Date.now().toString().slice(-4)}-${idx}`,
        name: '',
        bodyPart: '',
        status: 'needs_review',
        wasStoppedBefore: false,
        naturalDiff: '原文未能可靠识别为标准动作，已进入人工核对（未虚构名称、部位、来源、痛感或剂量）。',
        dose: cloneEmptyDose('reps', '双侧'),
        doseSource: 'pending',
        inheritedFromVersion: '',
        painRule: '',
        needsConfirm: true,
        needsManualReview: true,
        conflictReason: hasConflict ? '存在潜在症状冲突，请先向康复师核实。' : '',
        rawQuote: clause,
      });
    });

    if (!items.length) {
      items.push({
        actionId: `act-review-${Date.now().toString().slice(-4)}`,
        prescriptionActionId: `rx-review-${Date.now().toString().slice(-4)}`,
        name: '',
        bodyPart: '',
        status: 'needs_review',
        wasStoppedBefore: false,
        naturalDiff: '未能从输入文本可靠识别具体动作，请人工核对补充（不虚构任何参数）。',
        dose: cloneEmptyDose('reps', '双侧'),
        doseSource: 'pending',
        inheritedFromVersion: '',
        painRule: '',
        needsConfirm: true,
        needsManualReview: true,
        conflictReason: hasConflict ? '存在潜在症状冲突，请先人工核实。' : '',
        rawQuote: text.slice(0, 80),
      });
    }

    // 局部更新 vs 完整替换：保护未提及的明确停做禁忌（完整替换也不允许无依据删除当前有效禁忌）
    const mentionedIds = new Set(items.filter((x) => !x.needsManualReview).map((x) => x.actionId));
    const prevActions = currentWeek?.actions || [];
    const unmentioned = prevActions.filter((a) => !mentionedIds.has(a.actionId));
    const unmentionedStopped = unmentioned.filter((a) => a.status === 'stopped');
    const unmentionedNonStopped = unmentioned.filter((a) => a.status !== 'stopped');

    const inheritedActions = unmentioned.map((a) => {
      const cloned = DEEP_CLONE(a);
      const isPending = cloned.doseSource === 'pending' || (!isDoseComplete(cloned.dose, cloned.status) && cloned.status !== 'stopped');
      return {
        ...cloned,
        isInherited: true,
        inheritedFromVersion: currentWeek.version,
        doseSource: cloned.status === 'stopped' ? 'inherited' : (isPending ? 'pending' : 'inherited'),
        changeNote: cloned.status === 'stopped'
          ? `未提及 · 继承自 ${currentWeek.version}（保持停做限制）`
          : isPending
            ? `未提及 · 继承自 ${currentWeek.version}（缺失剂量保持待确认）`
            : `未提及 · 继续沿用（剂量继承自 ${currentWeek.version}）`,
      };
    });

    const protectedStoppedActions = unmentionedStopped.map((a) => ({
      ...DEEP_CLONE(a),
      isInherited: true,
      carriedContraindication: true,
      inheritedFromVersion: currentWeek.version,
      doseSource: 'inherited',
      changeNote: `禁忌继承 · 完整替换不得无依据删除 ${currentWeek.version} 明确停做限制`,
    }));

    const hasIntraConflict = items.some((x) => x.hasIntraActionConflict);
    return {
      version: `R${appNextVersionNumber(currentWeek)}`,
      parentVersion: currentWeek?.version || '',
      weekStart: opts.weekStart || '2026-12-16',
      followUpDate: opts.followUpDate || '2026-12-23',
      updateMode,
      replaceConfirmed: updateMode !== 'replace',
      sourceKind,
      sourceLabel,
      rawText: text,
      hasSymptomConflict: hasConflict,
      hasConflict: hasConflict || hasIntraConflict,
      conflictResolved: !(hasConflict || hasIntraConflict),
      parseModelId: opts.parseModelId || 'claude-3-7-sonnet',
      actions: items,
      inheritedActions,
      protectedStoppedActions,
      removedActions: DEEP_CLONE(unmentionedNonStopped),
    };
  }

  function render(app) {
    const { el, button, makeCard, makeTag, makeFold, sheet } = app;
    const rxState = app.state.prescriptions;
    const weeks = rxState.weeks;
    const currentWeek = weeks.find((w) => w.isCurrent) || weeks[0];
    const host = el('div', 'pfSectionGroup');

    // 三级页签：当前有效 | 原文录入与差异审阅 | 历史版本与审计
    const seg = el('div', 'pfSeg');
    [
      ['current', `当前有效 (${currentWeek ? currentWeek.version : '无'})`],
      ['nl', rxDraft ? '差异审阅草稿 (待确认)' : '自然语言录入'],
      ['history', `历史与审计 (${weeks.filter((w) => !w.isCurrent).length})`],
    ].forEach(([key, label]) => {
      const b = button(label, '', () => {
        rxTab = key;
        app.render();
      });
      b.id = `pfRxTab_${key}`;
      b.setAttribute('aria-pressed', String(rxTab === key));
      seg.append(b);
    });
    host.append(seg);

    if (rxTab === 'current') {
      if (!currentWeek) {
        host.append(makeCard('当前尚未录入有效处方', '请切换至「自然语言录入」或手动创建本周康复处方。', [
          button('前往录入处方', 'tideMiniBtn solid', () => { rxTab = 'nl'; app.render(); }),
        ]));
        return host;
      }

      const metaGrid = el('div', 'pfKvGrid');
      const modeTxt = currentWeek.updateMode === 'replace' ? '完整替换确认' : `局部更新（继承 ${currentWeek.parentVersion || '基线'}）`;
      [
        ['当前生效版本', `${currentWeek.version}（最新确认处方优先于旧限与 AI 推断）`],
        ['处方来源', currentWeek.sourceLabel || SOURCE_KIND_LABEL[currentWeek.sourceKind] || '待补充来源'],
        ['生效周期 / 复诊日', `${currentWeek.weekStart} · 复诊 ${currentWeek.followUpDate || '待定'}`],
        ['更新模式与动作数', `${modeTxt} · 共 ${currentWeek.actions.length} 项`],
      ].forEach(([k, v]) => {
        const c = el('div', 'pfKvCell');
        c.append(el('span', '', k), el('strong', '', v));
        metaGrid.append(c);
      });

      const actBtns = el('div', 'tideActions');
      const nlBtn = button('录入新处方 / 复诊更新', 'tideMiniBtn solid', () => { rxTab = 'nl'; app.render(); });
      nlBtn.id = 'pfRxGoNlBtn';
      const tryAiUnlockBtn = button('模拟：AI 建议解除“单脚落地跳”停做', 'tideMiniBtn', () => {
        const box = el('div', 'tideForm');
        const c = el('div', 'pfCard danger');
        c.append(
          el('strong', '', '拦截：普通 AI 建议无权解除明确停做限制'),
          el('p', 'note', `「单脚落地跳」在当前有效处方 ${currentWeek.version} 中标记为“明确停做”。仅最新确认的康复师复诊处方可在核对后替代旧停做限制。`),
        );
        box.append(
          c,
          button('使用“复诊原文录入”核对恢复', 'tideMiniBtn accent', () => {
            sheet.dismiss();
            rxTab = 'nl';
            app.render();
          }),
        );
        sheet.present('康复安全门禁拦截', box);
      });
      tryAiUnlockBtn.id = 'pfRxTestAiBlockBtn';
      actBtns.append(nlBtn, tryAiUnlockBtn);

      host.append(makeCard(
        `当前有效康复处方 · ${currentWeek.version}`,
        currentWeek.summary,
        [
          metaGrid,
          makeFold('查看原始处方文本（只读保存，不被 AI 改写）', [el('pre', 'pfMonoBox', currentWeek.rawText)], false),
          actBtns,
        ],
        { badge: '当前生效', badgeTone: 'rehab' },
      ));

      // 当前动作明细
      const sessionAdjMap = rxState.sessionAdjustments || {};
      const listCardNodes = currentWeek.actions.map((a) => {
        const st = STATUS_META[a.status] || { label: a.status, tone: '' };
        const box = el('div', `pfDiffItem${a.status === 'stopped' ? ' conflict' : ''}`);
        box.dataset.rxActionId = a.actionId;
        const sesAdj = sessionAdjMap[a.actionId];

        const head = el('div', 'pfDiffHead');
        const left = el('div', 'pfRowTitleLine');
        left.append(
          el('strong', '', `${a.name}${a.bodyPart ? `（${a.bodyPart}）` : ''}`),
          makeTag(st.label, st.tone),
          makeTag(
            a.doseSource === 'inherited' && a.inheritedFromVersion
              ? `继承自 ${a.inheritedFromVersion}`
              : (DOSE_SOURCE_LABEL[a.doseSource] || a.doseSource),
            a.doseSource === 'pending' ? 'warn' : a.doseSource === 'inherited' ? '' : 'accent',
          ),
        );
        if (sesAdj) {
          const isStaleAdj = Boolean(sesAdj.needsRecheck || (sesAdj.rxVersionAtTime && sesAdj.rxVersionAtTime !== currentWeek.version));
          left.append(makeTag(isStaleAdj ? '单次调整需重核' : '含本次训练调整', isStaleAdj ? 'warn' : 'accent'));
        }
        head.append(left, el('span', 'pfStatusText', app.formatDoseSummary(a.dose)));

        const noteText = a.status === 'watch'
          ? `观察要求：${a.changeNote} · 痛感上限 ${a.painRule}（可按条件执行，不自动加量）`
          : a.status === 'stopped'
            ? `停做限制：${a.changeNote} · 普通编辑与 AI 均不可直接解除`
            : `${a.changeNote || '处方执行项'} · 痛感规则 ${a.painRule || '未指定'}`;
        const sub = el('small', 'secondary', noteText);

        const rowActs = el('div', 'tideActions');
        const editBtn = button('纠错 / 本次调整', 'tideMiniBtn', () => openRxActionEditSheet(app, currentWeek, a));
        editBtn.id = `pfRxEditAct_${a.actionId}`;
        rowActs.append(editBtn, button('查看动作历史', 'tideMiniBtn', () => openActionHistoryFactsSheet(app, a)));

        box.append(head, sub);
        if (sesAdj) {
          const isStaleAdj = Boolean(sesAdj.needsRecheck || (sesAdj.rxVersionAtTime && sesAdj.rxVersionAtTime !== currentWeek.version));
          const adjNote = el(
            'small',
            'secondary',
            isStaleAdj
              ? `旧版单次调整（基于 ${sesAdj.rxVersionAtTime}，当前已升至 ${currentWeek.version}）：请重新核对或清除，未覆盖当前长期处方`
              : `本次训练临时调整（关联会话 ${sesAdj.sessionId || 'next'} · 基于 ${sesAdj.rxVersionAtTime || currentWeek.version}）：${sesAdj.sets ?? '—'} 组 × ${sesAdj.work ? `${sesAdj.work} 秒` : `${sesAdj.reps ?? '—'} 次`}${sesAdj.note ? `（${sesAdj.note}）` : ''} — 仅本次有效，未改写正式处方`,
          );
          box.append(adjNote);
        }
        box.append(rowActs);
        return box;
      });

      host.append(makeCard(
        '处方动作与安全边界明细',
        '观察中 ≠ 禁止训练；缺失剂量保持待确认；正式处方原件与普通纠错/本次调整分层独立',
        listCardNodes,
      ));

      // 纠错与版本审计记录折叠区
      if ((rxState.auditLog || []).length) {
        const auditNodes = rxState.auditLog.slice(0, 8).map((entry) =>
          el('small', 'secondary', `• [${entry.at}] ${entry.kindLabel} · ${entry.summary}`),
        );
        host.append(makeFold(`处方变更与纠错审计记录 (${rxState.auditLog.length})`, auditNodes, false));
      }

      // 跨周回溯关联待确认横幅
      const pendingLinks = rxState.retroactiveCandidates.filter((c) => c.status === 'pending');
      if (pendingLinks.length) {
        const strip = el('div', 'tideStrip warn');
        const sb = el('div', 'tideStripBody');
        sb.append(
          el('strong', '', `发现 ${pendingLinks.length} 项历史动作可能存在跨周关联`),
          el('small', '', '近似匹配需由您人工确认，不单凭名称自动合并。'),
        );
        const sa = el('div', 'tideStripActions');
        sa.append(button('核对历史关联', 'tideMiniBtn accent', () => openRetroLinkSheet(app)));
        strip.append(app.icon('alert'), sb, sa);
        host.append(strip);
      }
    }

    if (rxTab === 'nl') {
      host.append(renderNlWorkflow(app, currentWeek));
    }

    if (rxTab === 'history') {
      host.append(renderHistoryView(app));
    }

    return host;
  }

  function renderNlWorkflow(app, currentWeek) {
    const { el, button, makeCard, makeTag, makeFold, notify } = app;
    const host = el('div', 'pfSectionGroup');

    // 三步引导栏
    const steps = el('div', 'pfSteps');
    const step1 = el('div', `pfStep${rxDraft ? ' done' : ' active'}`);
    step1.append(el('strong', '', '1. 原文与更新方式'), el('small', '', `基线：${currentWeek?.version || '无'}`));
    const step2 = el('div', `pfStep${rxDraft ? ' active' : ''}`);
    step2.append(el('strong', '', '2. 差异审阅与核对'), el('small', '', rxDraft ? (rxDraft.updateMode === 'partial' ? '局部更新' : '完整替换') : '等待解析'));
    const step3 = el('div', 'pfStep');
    step3.append(el('strong', '', '3. 核对确认生效'), el('small', '', '未确认前绝不改动原处方'));
    steps.append(step1, step2, step3);
    host.append(steps);

    if (!rxDraft) {
      const form = el('div', 'tideForm');
      const grid = el('div', 'pfGrid2');

      const wsInp = el('input', 'tideInput');
      wsInp.type = 'date';
      wsInp.id = 'pfRxWeekStart';
      wsInp.value = '2026-12-16';
      const fuInp = el('input', 'tideInput');
      fuInp.type = 'date';
      fuInp.id = 'pfRxFollowUp';
      fuInp.value = '2026-12-23';

      const wrap = (lbl, n) => {
        const f = el('label', 'tideField');
        f.append(el('span', '', lbl), n);
        return f;
      };
      grid.append(wrap('本周处方起始日期', wsInp), wrap('下次复诊日期', fuInp));

      // 更新模式选择：局部处方更新（默认） vs 完整处方替换
      let updateMode = 'partial';
      const modeSeg = el('div', 'pfSeg');
      const mPartialBtn = button('局部处方更新（保留未提及动作）', '', () => {
        updateMode = 'partial';
        mPartialBtn.setAttribute('aria-pressed', 'true');
        mReplaceBtn.setAttribute('aria-pressed', 'false');
      });
      mPartialBtn.id = 'pfRxModePartial';
      mPartialBtn.setAttribute('aria-pressed', 'true');

      const mReplaceBtn = button('完整处方替换（审阅移除项）', '', () => {
        updateMode = 'replace';
        mPartialBtn.setAttribute('aria-pressed', 'false');
        mReplaceBtn.setAttribute('aria-pressed', 'true');
      });
      mReplaceBtn.id = 'pfRxModeReplace';
      mReplaceBtn.setAttribute('aria-pressed', 'false');
      modeSeg.append(mPartialBtn, mReplaceBtn);

      // 处方来源类型与说明（仅在点击预置康复师示例时预填陈理疗师，手工任意输入绝不自动冒充康复师正式处方）
      const sourceKindSel = el('select', 'tideSelect');
      sourceKindSel.id = 'pfRxSourceKind';
      [
        ['clinician', '康复师 / 医生复诊处方'],
        ['self_note', '个人复诊记录'],
        ['manual', '手工记录（来源待补充）'],
      ].forEach(([v, l]) => {
        const o = el('option', '', l);
        o.value = v;
        sourceKindSel.append(o);
      });
      const sourceLabelInp = el('input', 'tideInput');
      sourceLabelInp.id = 'pfRxSourceLabel';
      sourceLabelInp.placeholder = '填写复诊医院/康复师姓名或记录来源（不自动编造）';

      // 默认填好演示原文及对应复诊来源，但一旦用户手工改写文本即清除预设康复师署名
      const recoveryText = app.state.prescriptions.nlSamples.recovery;
      const conflictText = app.state.prescriptions.nlSamples.conflict;
      let userTouchedSource = false;

      sourceKindSel.value = 'clinician';
      sourceLabelInp.value = '陈理疗师 · 运动康复门诊复诊确认';
      sourceLabelInp.addEventListener('input', () => { userTouchedSource = true; });
      sourceKindSel.addEventListener('change', () => { userTouchedSource = true; });

      const modelSel = el('select', 'tideSelect');
      modelSel.id = 'pfRxParseModel';
      app.state.ai.models.filter((m) => m.capabilities?.text).slice(0, 6).forEach((m) => {
        const o = el('option', '', `${m.displayName}`);
        o.value = `${m.profileId}::${m.modelId}`;
        modelSel.append(o);
      });

      const rawArea = el('textarea', 'tideTextarea');
      rawArea.id = 'pfRxRawInput';
      rawArea.rows = 4;
      rawArea.placeholder = '输入或粘贴复诊处方原文，例如：坐姿末端伸膝继续，具体剂量待确认…';
      rawArea.value = recoveryText;
      rawArea.addEventListener('input', () => {
        const cur = rawArea.value.trim();
        const isDemoSample = cur === recoveryText.trim() || cur === conflictText.trim();
        if (!isDemoSample && !userTouchedSource) {
          sourceKindSel.value = 'manual';
          sourceLabelInp.value = '';
        }
      });

      const sampleRow = el('div', 'tideActions');
      const sampleRecoverBtn = button('填入示例：复诊恢复停做动作', 'tideMiniBtn', () => {
        rawArea.value = recoveryText;
        sourceKindSel.value = 'clinician';
        sourceLabelInp.value = '陈理疗师 · 运动康复门诊复诊确认';
        userTouchedSource = false;
        notify('已填入复诊恢复示例原文');
      });
      sampleRecoverBtn.id = 'pfRxFillRecoverySampleBtn';
      const sampleConflictBtn = button('填入示例：含新发肿胀冲突', 'tideMiniBtn warn', () => {
        rawArea.value = conflictText;
        sourceKindSel.value = 'manual';
        sourceLabelInp.value = '';
        userTouchedSource = false;
        notify('已填入冲突检测示例原文');
      });
      sampleConflictBtn.id = 'pfRxFillConflictSampleBtn';
      sampleRow.append(sampleRecoverBtn, sampleConflictBtn);

      const actionRow = el('div', 'tideActions');
      const parseBtn = button('模拟 AI 解析生成审阅草稿', 'tideMiniBtn solid', () => {
        if (!rawArea.value.trim()) {
          notify('请先输入或粘贴处方原文');
          return;
        }
        rxDraft = parseNaturalPrescription(rawArea.value, currentWeek, {
          weekStart: wsInp.value,
          followUpDate: fuInp.value,
          updateMode,
          sourceKind: sourceKindSel.value,
          sourceLabel: sourceLabelInp.value,
          parseModelId: modelSel.value,
        }, app.F.DEEP_CLONE);
        app.markDirty(
          'rx-draft',
          `有未确认的处方解析草稿（${rxDraft.version}）`,
          () => confirmDraft(app),
          () => { rxDraft = null; app.render(); },
          { silentBar: true }, // 差异审阅页自带操作按钮，不叠加底部浮条遮挡参数
        );
        app.render();
        notify('已生成解析审阅草稿（尚未生效）');
      });
      parseBtn.id = 'pfRxParseBtn';

      const manualBtn = button('无 AI 路径：直接手工创建处方草稿', 'tideMiniBtn', () => {
        rxDraft = {
          version: `R${appNextVersionNumber(currentWeek)}`,
          parentVersion: currentWeek?.version || '',
          weekStart: wsInp.value,
          followUpDate: fuInp.value,
          updateMode,
          replaceConfirmed: updateMode !== 'replace',
          sourceKind: sourceKindSel.value === 'clinician' && sourceLabelInp.value.trim() ? 'clinician' : 'manual',
          sourceLabel: sourceLabelInp.value.trim(),
          rawText: rawArea.value.trim() || '手工录入空白草稿',
          hasConflict: false,
          conflictResolved: true,
          parseModelId: 'manual',
          actions: [
            {
              actionId: `act-manual-${Date.now().toString().slice(-3)}`,
              prescriptionActionId: `rx-manual-${Date.now().toString().slice(-3)}`,
              name: '',
              bodyPart: '',
              status: 'needs_review',
              naturalDiff: '手工空白项：请人工填写动作名称与 DoseV2 参数（缺失保持待确认）。',
              dose: cloneEmptyDose('reps', '双侧'),
              doseSource: 'pending',
              inheritedFromVersion: '',
              painRule: '',
              needsConfirm: true,
              needsManualReview: true,
              conflictReason: '',
              rawQuote: '',
            },
          ],
          inheritedActions: updateMode === 'partial'
            ? app.F.DEEP_CLONE(currentWeek?.actions || []).map((a) => ({
              ...a,
              isInherited: true,
              inheritedFromVersion: currentWeek.version,
              doseSource: a.status === 'stopped' ? 'inherited' : (a.doseSource === 'pending' ? 'pending' : 'inherited'),
            }))
            : [],
          removedActions: app.F.DEEP_CLONE(currentWeek?.actions || []),
        };
        app.markDirty(
          'rx-draft',
          `有未确认的手工处方草稿（${rxDraft.version}）`,
          () => confirmDraft(app),
          () => { rxDraft = null; app.render(); },
          { silentBar: true },
        );
        app.render();
      });
      manualBtn.id = 'pfRxManualBtn';

      actionRow.append(parseBtn, manualBtn);
      const srcGrid = el('div', 'pfGrid2');
      srcGrid.append(wrap('处方来源类型', sourceKindSel), wrap('来源说明（康复师/记录说明）', sourceLabelInp));

      form.append(
        el('p', 'note', `上次基线：${currentWeek ? `${currentWeek.version}（${currentWeek.weekStart}）` : '暂无'} · 默认采用「局部更新」，未提及的动作及停做限制会自动继承。`),
        grid,
        wrap('更新模式', modeSeg),
        srcGrid,
        wrap('处方解析模型', modelSel),
        sampleRow,
        wrap('处方原文 / 复诊口语记录', rawArea),
        actionRow,
      );
      host.append(makeCard('自然语言录入康复处方', '支持局部更新、完整替换与无 AI 替代录入路径', [form]));
      return host;
    }

    // 第 2 步：草稿差异审阅
    const reviewNodes = [];
    const intraConflicts = rxDraft.actions.filter((a) => a.hasIntraActionConflict);
    if (rxDraft.hasConflict && !rxDraft.conflictResolved) {
      const warnBox = el('div', 'pfCard danger');
      warnBox.id = 'pfRxConflictBanner';
      if (intraConflicts.length) {
        warnBox.append(
          el('strong', '', `检测到同一动作冲突描述（${intraConflicts.map((a) => a.name).join('、')}）· 核对前禁止执行`),
          el('p', 'note', '原文对同一动作同时给出停做与继续/恢复矛盾指令，系统已阻断继续执行，请按最安全原则设为停做或手动逐项核对确认。'),
          button('按最安全原则设为明确停做（解决全部同动作冲突）', 'tideMiniBtn accent', () => {
            intraConflicts.forEach((cItem) => {
              cItem.status = 'stopped';
              cItem.painRule = '禁止';
              cItem.dose = { mode: cItem.dose?.mode || 'reps', sets: 0, reps: 0, work: 0, side: cItem.dose?.side || '双侧', loadKg: null };
              cItem.doseSource = 'user_confirmed';
              cItem.hasIntraActionConflict = false;
              cItem.needsManualReview = false;
              cItem.needsConfirm = false;
              cItem.conflictReason = '';
              cItem.naturalDiff = `${cItem.name}：因原文存在冲突且包含明确停做，经核对按最安全原则设为「明确停做（0 组）」。`;
            });
            if (!rxDraft.hasSymptomConflict) rxDraft.conflictResolved = true;
            app.render();
            notify('已按最安全原则将冲突动作设为明确停做');
          }),
        );
      }
      if (rxDraft.hasSymptomConflict || !intraConflicts.length) {
        warnBox.append(
          el('strong', '', '检测到禁忌 / 新症状冲突 · 已进入核对流程'),
          el('p', 'note', '原文同时出现“右膝突发肿胀 / 静息痛 5/10”与“恢复单脚落地跳”。系统禁止自动恢复执行，请先核实或保留停做。'),
          button('人工核对完成：保持单脚落地跳为“停做”并解决冲突', 'tideMiniBtn accent', () => {
            const hop = rxDraft.actions.find((a) => a.actionId === 'act-single-hop');
            if (hop) {
              hop.status = 'stopped';
              hop.painRule = '禁止';
              hop.dose = { mode: 'reps', sets: 0, reps: 0, work: 0, side: '右侧', loadKg: null };
              hop.doseSource = 'user_confirmed';
              hop.conflictReason = '';
              hop.naturalDiff = '单脚落地跳：经核对新症状冲突，维持明确停做。';
            }
            rxDraft.hasSymptomConflict = false;
            if (!rxDraft.actions.some((a) => a.hasIntraActionConflict)) rxDraft.conflictResolved = true;
            app.render();
            notify('已处理冲突并保持停做限制');
          }),
        );
      }
      reviewNodes.push(warnBox);
    }

    // 审阅头部核对更新模式与来源（不偷换成康复师）
    const metaBox = el('div', 'pfCard inset');
    const modeRow = el('div', 'pfSeg');
    [['partial', '局部更新（继承未提及项）'], ['replace', '完整替换（审阅移除项）']].forEach(([mVal, mLbl]) => {
      const b = button(mLbl, '', () => {
        rxDraft.updateMode = mVal;
        rxDraft.replaceConfirmed = mVal !== 'replace';
        app.render();
      });
      b.id = `pfRxDraftMode_${mVal}`;
      b.setAttribute('aria-pressed', String(rxDraft.updateMode === mVal));
      modeRow.append(b);
    });
    const srcStatus = rxDraft.sourceLabel
      ? `${SOURCE_KIND_LABEL[rxDraft.sourceKind] || rxDraft.sourceKind}：${rxDraft.sourceLabel}`
      : `${SOURCE_KIND_LABEL[rxDraft.sourceKind] || '手工录入'}（未填具体康复师署名）`;
    metaBox.append(el('small', 'secondary', `当前来源：${srcStatus}`), modeRow);
    reviewNodes.push(metaBox);

    reviewNodes.push(makeFold('对照查看原始输入文本', [el('pre', 'pfMonoBox', rxDraft.rawText)], false));

    // 本次原文涉及动作卡片
    rxDraft.actions.forEach((item, idx) => {
      const st = STATUS_META[item.status] || { label: item.status, tone: '' };
      const card = el('div', `pfDiffItem${item.conflictReason || item.needsManualReview ? ' conflict' : ''}`);
      card.dataset.draftIndex = String(idx);

      const head = el('div', 'pfDiffHead');
      const left = el('div', 'pfRowTitleLine');
      const srcTagLabel = item.doseSource === 'inherited' && item.inheritedFromVersion
        ? `继承自 ${item.inheritedFromVersion}`
        : (DOSE_SOURCE_LABEL[item.doseSource] || item.doseSource);
      left.append(
        el('strong', '', item.name || '待核对未知动作'),
        makeTag(st.label, st.tone),
        makeTag(srcTagLabel, item.doseSource === 'pending' ? 'warn' : item.doseSource === 'inherited' ? '' : 'accent'),
      );
      if (item.needsConfirm) left.append(makeTag('需核对确认', 'warn'));
      head.append(left, el('span', 'pfStatusText', app.formatDoseSummary(item.dose)));

      const diffP = el('small', 'secondary', item.naturalDiff);
      if (item.hasIntraActionConflict) {
        const resolveBtn = button('按最安全原则设为明确停做', 'tideMiniBtn danger', () => {
          item.status = 'stopped';
          item.painRule = '禁止';
          item.dose = { mode: item.dose?.mode || 'reps', sets: 0, reps: 0, work: 0, side: item.dose?.side || '双侧', loadKg: null };
          item.doseSource = 'user_confirmed';
          item.hasIntraActionConflict = false;
          item.needsManualReview = false;
          item.needsConfirm = false;
          item.conflictReason = '';
          item.naturalDiff = `${item.name}：已按最安全原则设为明确停做（0 组）。`;
          if (!rxDraft.actions.some((a) => a.hasIntraActionConflict) && !rxDraft.hasSymptomConflict) {
            rxDraft.conflictResolved = true;
          }
          app.render();
        });
        resolveBtn.id = `pfRxResolveStop_${item.actionId}`;
        card.append(head, diffP, resolveBtn);
      } else {
        card.append(head);
      }
      const editRow = el('div', 'tideActions');

      if (item.needsManualReview && !item.name) {
        const nameInp = el('input', 'tideInput');
        nameInp.style.minWidth = '150px';
        nameInp.placeholder = '请手填核对后的动作名称';
        nameInp.value = item.name;
        nameInp.setAttribute('aria-label', '未知动作名称');
        nameInp.addEventListener('change', () => {
          item.name = nameInp.value.trim();
          if (item.name && item.status === 'needs_review') item.status = 'new';
          app.render();
        });
        const partInp = el('input', 'tideInput');
        partInp.style.width = '110px';
        partInp.placeholder = '部位（可选）';
        partInp.value = item.bodyPart;
        partInp.addEventListener('change', () => {
          item.bodyPart = partInp.value.trim();
          app.render();
        });
        editRow.append(nameInp, partInp);
      }

      const setsInp = el('input', 'tideInput');
      setsInp.type = 'number';
      setsInp.style.width = '88px';
      setsInp.placeholder = '组数';
      setsInp.value = item.dose.sets ?? '';
      setsInp.setAttribute('aria-label', `${item.name || '未知动作'} 组数`);
      setsInp.addEventListener('change', () => {
        item.dose.sets = setsInp.value === '' ? null : Math.max(0, Number(setsInp.value));
        item.doseSource = isDoseComplete(item.dose, item.status) ? 'user_confirmed' : 'pending';
        item.needsConfirm = !isDoseComplete(item.dose, item.status);
        app.render();
      });

      const isHoldItem = item.dose?.mode === 'hold' || item.dose?.mode === 'alt-hold';
      const repsOrWorkInp = el('input', 'tideInput');
      repsOrWorkInp.type = 'number';
      repsOrWorkInp.style.width = '88px';
      repsOrWorkInp.placeholder = isHoldItem ? '秒数' : '次数';
      repsOrWorkInp.value = (isHoldItem ? item.dose.work : item.dose.reps) ?? '';
      repsOrWorkInp.setAttribute('aria-label', `${item.name || '未知动作'} ${isHoldItem ? '保持秒数' : '次数'}`);
      repsOrWorkInp.addEventListener('change', () => {
        const val = repsOrWorkInp.value === '' ? null : Math.max(0, Number(repsOrWorkInp.value));
        if (isHoldItem) item.dose.work = val;
        else item.dose.reps = val;
        item.doseSource = isDoseComplete(item.dose, item.status) ? 'user_confirmed' : 'pending';
        item.needsConfirm = !isDoseComplete(item.dose, item.status);
        app.render();
      });

      const stSel = el('select', 'tideSelect');
      stSel.style.width = 'auto';
      const statusOptions = [['new', '新增'], ['continued', '继续'], ['progressed', '进阶/调剂'], ['watch', '观察'], ['stopped', '停做']];
      if (item.status === 'needs_review') statusOptions.unshift(['needs_review', '待核对']);
      statusOptions.forEach(([v, l]) => {
        const o = el('option', '', l);
        o.value = v;
        if (item.status === v) o.selected = true;
        stSel.append(o);
      });
      stSel.addEventListener('change', () => {
        item.status = stSel.value;
        if (item.status !== 'needs_review') {
          item.hasIntraActionConflict = false;
          item.needsManualReview = !String(item.name || '').trim();
          item.conflictReason = '';
          if (!rxDraft.actions.some((a) => a.hasIntraActionConflict) && !rxDraft.hasSymptomConflict) {
            rxDraft.conflictResolved = true;
          }
        }
        if (item.status === 'stopped') {
          item.dose = { ...item.dose, sets: 0, reps: 0, work: 0 };
          item.painRule = '禁止';
        } else if (item.painRule === '禁止') {
          item.painRule = '≤ 2/10';
        }
        item.doseSource = item.status === 'stopped' ? 'user_confirmed' : (isDoseComplete(item.dose, item.status) ? 'user_confirmed' : 'pending');
        item.needsConfirm = false;
        app.render();
      });

      editRow.append(setsInp, repsOrWorkInp, stSel);
      if (item.hasIntraActionConflict) {
        card.append(editRow);
      } else {
        card.append(head, diffP, editRow);
      }
      reviewNodes.push(card);
    });

    // 局部更新 inherited 清单 vs 完整替换 removed 清单（均保留当前停做禁忌）
    if (rxDraft.updateMode === 'partial' && rxDraft.inheritedActions.length) {
      const inhCard = el('div', 'pfCard inset');
      inhCard.id = 'pfRxInheritedBox';
      inhCard.append(
        el('strong', '', `未提及动作（局部更新将继承以下 ${rxDraft.inheritedActions.length} 项）`),
        ...rxDraft.inheritedActions.map((a) =>
          el('small', 'secondary', `• ${a.name}（${STATUS_META[a.status]?.label || a.status}） · ${app.formatDoseSummary(a.dose)} · 继承自 ${a.inheritedFromVersion}`),
        ),
      );
      reviewNodes.push(inhCard);
    } else if (rxDraft.updateMode === 'replace') {
      if (rxDraft.protectedStoppedActions?.length) {
        const protCard = el('div', 'pfCard warn');
        protCard.id = 'pfRxProtectedStoppedBox';
        protCard.append(
          el('strong', '', `禁忌继承保护（${rxDraft.protectedStoppedActions.length} 项停做限制不会因完整替换被静默移除）`),
          ...rxDraft.protectedStoppedActions.map((a) =>
            el('small', 'secondary', `• ${a.name} · 维持明确停做（若需恢复，请填写康复师最新复诊恢复依据）`),
          ),
        );
        reviewNodes.push(protCard);
      }
      if (rxDraft.removedActions.length) {
        const remCard = el('div', 'pfCard danger');
        remCard.id = 'pfRxReplaceWarnBox';
        const ackLabel = el('label', 'tideCheck');
        const ackChk = el('input');
        ackChk.type = 'checkbox';
        ackChk.id = 'pfRxAckReplaceCheck';
        ackChk.checked = Boolean(rxDraft.replaceConfirmed);
        ackChk.addEventListener('change', () => {
          rxDraft.replaceConfirmed = ackChk.checked;
          app.render();
        });
        ackLabel.append(ackChk, el('span', '', `我已核对并确认从本版处方移除上述 ${rxDraft.removedActions.length} 项非禁忌动作`));
        remCard.append(
          el('strong', '', `完整替换模式：以下 ${rxDraft.removedActions.length} 项将被移出当前处方`),
          ...rxDraft.removedActions.map((a) =>
            el('small', 'secondary', `• ${a.name}（原状态：${STATUS_META[a.status]?.label || a.status}）`),
          ),
          ackLabel,
        );
        reviewNodes.push(remCard);
      }
    }

    const hasUnfilledReview = rxDraft.actions.some((a) => a.needsManualReview && !String(a.name || '').trim());
    const hasUnresolvedItemConflict = rxDraft.actions.some((a) => a.hasIntraActionConflict || a.status === 'needs_review');
    const hasUnresolvedRecovery = rxDraft.actions.some((a) => a.wasStoppedBefore && a.status !== 'stopped' && (rxDraft.sourceKind !== 'clinician' || !String(rxDraft.sourceLabel || '').trim()));
    if (hasUnresolvedRecovery) {
      const errCard = el('div', 'pfCard danger');
      errCard.append(el('small', '', '包含曾被停做动作的恢复草稿：须选择「康复师复诊处方」并填写明确复诊来源后方可确认生效。'));
      reviewNodes.push(errCard);
    }

    const footerBtns = el('div', 'tideActions');
    const cancelBtn = button('取消草稿（不改变当前处方）', 'tideMiniBtn', () => {
      rxDraft = null;
      app.clearDirty();
      rxTab = 'current';
      app.render();
      notify('已取消解析草稿，当前有效处方与历史记录未变动');
    });
    cancelBtn.id = 'pfRxCancelDraftBtn';

    const confirmBtn = button(`确认并设为当前有效处方 (${rxDraft.version})`, 'tideMiniBtn solid', () => {
      if (!confirmDraft(app)) return;
      rxTab = 'current';
      app.clearDirty();
      app.render();
      notify(`已确认并启用 ${app.state.prescriptions.currentVersion}，历史处方与训练事实完整保留`);
    });
    confirmBtn.id = 'pfRxConfirmDraftBtn';
    if ((rxDraft.hasConflict && !rxDraft.conflictResolved) || hasUnresolvedItemConflict || (rxDraft.updateMode === 'replace' && !rxDraft.replaceConfirmed) || hasUnfilledReview || hasUnresolvedRecovery) {
      confirmBtn.disabled = true;
    }

    footerBtns.append(cancelBtn, confirmBtn);
    reviewNodes.push(footerBtns);

    host.append(makeCard(
      `处方差异审阅 · ${rxDraft.version} 草稿`,
      rxDraft.updateMode === 'partial'
        ? '局部更新默认继承未提及动作与限制；待确认剂量保持未知，继承剂量已明确标明来源。'
        : '完整替换需逐一核对将被移除的原有动作；取消不会改动当前有效处方。',
      reviewNodes,
      { badge: '审阅草稿', badgeTone: 'warn' },
    ));
    return host;
  }

  function confirmDraft(app) {
    if (!rxDraft) return false;
    if (rxDraft.hasConflict && !rxDraft.conflictResolved) {
      app.notify('存在未处理的症状禁忌或同动作冲突，请先完成核对');
      return false;
    }
    if (rxDraft.actions.some((a) => a.hasIntraActionConflict || a.status === 'needs_review')) {
      app.notify('存在待人工核对的冲突动作，请先设为停做或明确确认状态');
      return false;
    }
    if (rxDraft.updateMode === 'replace' && !rxDraft.replaceConfirmed) {
      app.notify('请先勾选确认完整替换将移除的动作清单');
      return false;
    }
    if (rxDraft.actions.some((a) => a.needsManualReview && !String(a.name || '').trim())) {
      app.notify('存在未填写名称的人工核对项，请补齐后确认');
      return false;
    }
    if (rxDraft.actions.some((a) => a.wasStoppedBefore && a.status !== 'stopped' && (rxDraft.sourceKind !== 'clinician' || !String(rxDraft.sourceLabel || '').trim()))) {
      app.notify('恢复停做动作必须具备康复师复诊来源与确认');
      return false;
    }

    const normalizeAction = (a) => {
      const nextStatus = a.status === 'needs_review' ? 'new' : a.status;
      const isStopped = nextStatus === 'stopped';
      const dose = isStopped
        ? { mode: a.dose?.mode || 'reps', sets: 0, reps: 0, work: 0, side: a.dose?.side || '双侧', loadKg: null }
        : app.F.DEEP_CLONE(a.dose);
      const doseMissing = !isStopped && !isDoseComplete(dose, nextStatus);
      const painRule = isStopped ? '禁止' : (a.painRule === '禁止' || !a.painRule ? '≤ 2/10' : a.painRule);
      let doseSource = a.doseSource;
      if (doseMissing) doseSource = 'pending';
      else if (doseSource === 'ai_draft') doseSource = 'user_confirmed';

      return {
        actionId: a.actionId,
        prescriptionActionId: a.prescriptionActionId,
        name: a.name,
        bodyPart: a.bodyPart || '未指定',
        status: nextStatus,
        changeNote: a.naturalDiff || a.changeNote || '',
        dose,
        doseSource,
        inheritedFromVersion: a.inheritedFromVersion || '',
        painRule,
        rawQuote: a.rawQuote || '',
      };
    };

    const draftActions = rxDraft.actions.map(normalizeAction);
    const inherited = rxDraft.updateMode === 'partial'
      ? (rxDraft.inheritedActions || []).map((a) => ({
        ...app.F.DEEP_CLONE(a),
        isInherited: true,
      }))
      : (rxDraft.protectedStoppedActions || []).map((a) => ({
        ...app.F.DEEP_CLONE(a),
        isInherited: true,
        carriedContraindication: true,
      }));
    const finalActions = [...draftActions, ...inherited];

    const rxState = app.state.prescriptions;
    rxState.weeks.forEach((w) => { w.isCurrent = false; });
    const newWeek = {
      id: `rx-week-${rxDraft.version.toLowerCase()}`,
      version: rxDraft.version,
      isCurrent: true,
      sourceKind: rxDraft.sourceKind,
      updateMode: rxDraft.updateMode,
      parentVersion: rxDraft.parentVersion || '',
      weekStart: rxDraft.weekStart,
      followUpDate: rxDraft.followUpDate,
      sourceLabel: rxDraft.sourceLabel || (rxDraft.sourceKind === 'clinician' ? '康复师复诊处方（用户确认）' : SOURCE_KIND_LABEL[rxDraft.sourceKind] || '手工录入处方'),
      rawText: rxDraft.rawText,
      summary: `${rxDraft.updateMode === 'partial' ? '局部更新' : '完整替换'}生效：${finalActions.map((a) => `${a.name}(${STATUS_META[a.status]?.label || a.status})`).join('、')}`,
      originalActions: app.F.DEEP_CLONE(finalActions),
      actions: finalActions,
    };
    rxState.weeks.unshift(newWeek);
    rxState.currentVersion = newWeek.version;
    // 当前处方更新后，旧版本的单次调整必须标记为需要重新核对
    Object.values(rxState.sessionAdjustments || {}).forEach((adj) => {
      if (adj && adj.rxVersionAtTime && adj.rxVersionAtTime !== newWeek.version) {
        adj.needsRecheck = true;
        adj.staleReason = `处方已更新至 ${newWeek.version}，原基于 ${adj.rxVersionAtTime} 的单次调整需重新核对`;
      }
    });
    rxState.auditLog = rxState.auditLog || [];
    rxState.auditLog.unshift({
      id: `audit-${Date.now().toString(36)}`,
      at: `${app.F.TODAY}`,
      kind: 'formal_rx_update',
      kindLabel: '正式处方确认生效',
      version: newWeek.version,
      summary: `${newWeek.version}（${newWeek.updateMode === 'partial' ? '局部更新' : '完整替换'} · 来源：${newWeek.sourceLabel || '待补充'}）`,
    });
    rxDraft = null;
    return true;
  }

  function renderHistoryView(app) {
    const { el, makeCard, makeTag, makeFold } = app;
    const rxState = app.state.prescriptions;
    const host = el('div', 'pfSectionGroup');

    const weeksNodes = [
      el('p', 'note', '不可变版本档案与纠错审计已列入后续生产集成需求；当前演示确保每次确认更新生成新版本，绝不改写历史处方与历史训练事实。'),
    ];

    rxState.weeks.forEach((w) => {
      const card = el('div', 'pfCard inset');
      const head = el('div', 'pfCardHead');
      const t = el('div', 'pfCardTitle');
      const line = el('div', 'pfRowTitleLine');
      line.append(
        el('strong', '', `${w.version} · ${w.weekStart}`),
        makeTag(w.isCurrent ? '当前生效' : '历史归档版本', w.isCurrent ? 'rehab' : ''),
      );
      t.append(line, el('small', '', w.sourceLabel || '来源待补充'));
      head.append(t);
      const body = [
        el('p', 'note', w.summary),
        makeFold('查看原始处方文本与动作清单', [
          el('pre', 'pfMonoBox', w.rawText),
          ...w.actions.map((a) => el('small', 'secondary', `• ${a.name} · ${STATUS_META[a.status]?.label || a.status} · ${app.formatDoseSummary(a.dose)}`)),
        ], false),
      ];
      card.append(head, ...body);
      weeksNodes.push(card);
    });

    host.append(makeCard('处方版本历史与对比', '历史版本明确标记，绝不误标为当前有效版本', weeksNodes));

    const factsList = el('div', 'pfList');
    rxState.historyFacts.forEach((hf) => {
      factsList.append(app.makeRow({
        icon: 'history',
        title: `${hf.date} · ${hf.actionName}`,
        badge: `当时处方 ${hf.rxVersionAtTime}`,
        sub: hf.completedText,
        status: '不可变事实',
      }));
    });
    host.append(makeCard('历史训练事实（受保护，不随当前处方变更被改写）', 'Records 保留执行当时对应的处方版本快照', [factsList]));

    return host;
  }

  /* ---------- 正式处方与普通编辑严格分离（录入纠错 vs 本次训练调整） ---------- */
  function openRxActionEditSheet(app, week, action) {
    const { el, button, sheet, notify } = app;
    const rxState = app.state.prescriptions;
    rxState.sessionAdjustments = rxState.sessionAdjustments || {};
    rxState.auditLog = rxState.auditLog || [];

    const isStopped = action.status === 'stopped';
    const isWatch = action.status === 'watch';
    let editMode = 'correction'; // 'correction' | 'session'

    const form = el('div', 'tideForm');

    if (isStopped) {
      const lockBox = el('div', 'pfCard danger');
      lockBox.id = 'pfRxStoppedLockBox';
      lockBox.append(
        el('strong', '', `当前处方 ${week.version} 已明确停做「${action.name}」`),
        el('p', 'note', '普通录入纠错和单次训练调整均无权解除停做限制。如需恢复执行，必须录入带有最新康复师确认来源的复诊处方。'),
      );
      const goBtn = button('前往录入康复师最新复诊处方', 'tideMiniBtn accent', () => {
        sheet.dismiss();
        rxTab = 'nl';
        app.render();
      });
      goBtn.id = 'pfRxGoRecoveryFlowBtn';

      const statusSel = el('select', 'tideSelect');
      statusSel.id = 'pfRxEditStatusSel';
      statusSel.disabled = true;
      const opt = el('option', '', '明确停做（锁定不可改）');
      opt.value = 'stopped';
      opt.selected = true;
      statusSel.append(opt);

      const btns = el('div', 'tideActions');
      btns.append(button('关闭', 'tideMiniBtn', () => sheet.dismiss()), goBtn);
      form.append(lockBox, statusSel, btns);
      sheet.present(`安全限制保护：${action.name}`, form);
      return;
    }

    const modeSeg = el('div', 'pfSeg');
    const modeContent = el('div', 'tideForm');

    function paintBody() {
      modeContent.replaceChildren();
      const origAction = (week.originalActions || []).find((a) => a.actionId === action.actionId) || action;

      if (editMode === 'session') {
        const curAdj = rxState.sessionAdjustments[action.actionId] || {};
        modeContent.append(app.makeCard(
          '本次训练临时调整',
          '仅作用于下一次训练执行，不修改当前有效处方及原始处方原件',
          [],
          { badge: '单次有效', badgeTone: 'accent' },
        ));

        const setsInp = el('input', 'tideInput');
        setsInp.id = 'pfRxSessionSets';
        setsInp.type = 'number';
        setsInp.value = curAdj.sets ?? action.dose.sets ?? '';

        const repsInp = el('input', 'tideInput');
        repsInp.id = 'pfRxSessionReps';
        repsInp.type = 'number';
        repsInp.value = curAdj.reps ?? action.dose.reps ?? '';

        const workInp = el('input', 'tideInput');
        workInp.id = 'pfRxSessionWork';
        workInp.type = 'number';
        workInp.value = curAdj.work ?? action.dose.work ?? '';

        const noteInp = el('input', 'tideInput');
        noteInp.id = 'pfRxSessionNote';
        noteInp.placeholder = '如：今日右膝微累，仅减组减量一次';
        noteInp.value = curAdj.note || '';

        const wrap = (lbl, n) => {
          const f = el('label', 'tideField');
          f.append(el('span', '', lbl), n);
          return f;
        };
        const grid = el('div', 'pfGrid2');
        grid.append(wrap('本次组数', setsInp), wrap('本次次数', repsInp), wrap('本次保持秒数', workInp), wrap('临时原因说明', noteInp));
        modeContent.append(grid);
        if (isWatch) {
          modeContent.append(el('small', 'secondary', '当前动作为「观察中」：本次仅允许维持或减量，不可超过原处方剂量自动加量。'));
        }

        const btns = el('div', 'tideActions');
        if (rxState.sessionAdjustments[action.actionId]) {
          const clrBtn = button('清除本次调整', 'tideMiniBtn', () => {
            delete rxState.sessionAdjustments[action.actionId];
            sheet.dismiss('已清除单次训练调整，恢复按当前处方执行');
            app.render();
          });
          clrBtn.id = 'pfRxClearSessionAdjBtn';
          btns.append(clrBtn);
        }
        const saveSesBtn = button('保存本次训练调整', 'tideMiniBtn solid', () => {
          const nextSets = setsInp.value === '' ? null : Math.max(0, Number(setsInp.value));
          const nextReps = repsInp.value === '' ? null : Math.max(0, Number(repsInp.value));
          const nextWork = workInp.value === '' ? null : Math.max(0, Number(workInp.value));

          if (isWatch && (
            (isPositiveNum(nextSets) && isPositiveNum(action.dose.sets) && nextSets > action.dose.sets)
            || (isPositiveNum(nextReps) && isPositiveNum(action.dose.reps) && nextReps > action.dose.reps)
            || (isPositiveNum(nextWork) && isPositiveNum(action.dose.work) && nextWork > action.dose.work)
          )) {
            notify('观察中动作保留原执行条件，本次调整不可超过处方剂量自动加量');
            return;
          }

          rxState.sessionAdjustments[action.actionId] = {
            actionId: action.actionId,
            sessionId: curAdj.sessionId || `ses-${app.F.TODAY}`,
            sessionDate: curAdj.sessionDate || app.F.TODAY,
            rxVersionAtTime: week.version,
            versionAtTime: week.version,
            scope: 'session_only',
            sets: nextSets,
            reps: nextReps,
            work: nextWork,
            note: noteInp.value.trim(),
            needsRecheck: false,
            staleReason: '',
            updatedAt: app.F.TODAY,
          };
          sheet.dismiss(`已保存「${action.name}」的本次训练调整（原处方保持不变）`);
          app.render();
        });
        saveSesBtn.id = 'pfRxSaveSessionAdjBtn';
        btns.append(button('取消', 'tideMiniBtn', () => sheet.dismiss()), saveSesBtn);
        modeContent.append(btns);
        return;
      }

      // 录入纠错模式：修改当前有效字段但保留 originalActions 原件，并强制写纠错审计日志
      modeContent.append(sheet.note(`原始记录：${app.formatDoseSummary(origAction.dose)} · 修改将记入纠错审计日志，不会改写历史执行事实。`));

      const setsInp = el('input', 'tideInput');
      setsInp.id = 'pfRxCorrSets';
      setsInp.type = 'number';
      setsInp.value = action.dose.sets ?? '';
      setsInp.placeholder = '留空=缺失待确认';

      const repsInp = el('input', 'tideInput');
      repsInp.id = 'pfRxCorrReps';
      repsInp.type = 'number';
      repsInp.value = action.dose.reps ?? '';
      repsInp.placeholder = '留空=缺失待确认';

      const workInp = el('input', 'tideInput');
      workInp.id = 'pfRxCorrWork';
      workInp.type = 'number';
      workInp.value = action.dose.work ?? '';
      workInp.placeholder = '秒（保持类填）';

      const statusSel = el('select', 'tideSelect');
      statusSel.id = 'pfRxEditStatusSel';
      const optsList = isWatch
        ? [['watch', '观察中（保留执行条件）'], ['stopped', '改为明确停做']]
        : [['continued', '继续执行'], ['progressed', '进阶 / 调剂'], ['new', '本周新增'], ['watch', '改为观察中'], ['stopped', '改为明确停做']];
      optsList.forEach(([v, l]) => {
        const o = el('option', '', l);
        o.value = v;
        if (action.status === v) o.selected = true;
        statusSel.append(o);
      });

      const reasonInp = el('input', 'tideInput');
      reasonInp.id = 'pfRxEditReason';
      reasonInp.placeholder = '必填：例如补录门诊核对后的台阶组数 / 修正输入笔误';

      const wrap = (lbl, n) => {
        const f = el('label', 'tideField');
        f.append(el('span', '', lbl), n);
        return f;
      };
      const grid = el('div', 'pfGrid2');
      grid.append(wrap('组数（留空=缺失，0=零）', setsInp), wrap('次数（留空=缺失）', repsInp), wrap('保持秒数', workInp), wrap('状态调整', statusSel));
      modeContent.append(grid, wrap('纠错原因（记入审计记录）', reasonInp));

      const btns = el('div', 'tideActions');
      const saveCorrBtn = button('保存录入纠错', 'tideMiniBtn solid', () => {
        const reason = reasonInp.value.trim();
        if (!reason) {
          notify('请填写纠错原因后再保存');
          return;
        }
        const nextStatus = statusSel.value;
        let nextSets = setsInp.value === '' ? null : Math.max(0, Number(setsInp.value));
        let nextReps = repsInp.value === '' ? null : Math.max(0, Number(repsInp.value));
        let nextWork = workInp.value === '' ? null : Math.max(0, Number(workInp.value));

        if (isWatch && nextStatus === 'watch' && (
          (isPositiveNum(nextSets) && isPositiveNum(origAction.dose?.sets) && nextSets > origAction.dose.sets)
          || (isPositiveNum(nextReps) && isPositiveNum(origAction.dose?.reps) && nextReps > origAction.dose.reps)
          || (isPositiveNum(nextWork) && isPositiveNum(origAction.dose?.work) && nextWork > origAction.dose.work)
        )) {
          notify('观察动作保留原有条件，普通纠错不可自动加量');
          return;
        }

        const beforeTxt = `${STATUS_META[action.status]?.label || action.status} · ${app.formatDoseSummary(action.dose)}`;
        if (nextStatus === 'stopped') {
          nextSets = 0;
          nextReps = 0;
          nextWork = 0;
          action.painRule = '禁止';
        } else if (action.painRule === '禁止') {
          action.painRule = '≤ 2/10';
        }

        action.status = nextStatus;
        action.dose.sets = nextSets;
        action.dose.reps = nextReps;
        action.dose.work = nextWork;
        action.doseSource = nextStatus === 'stopped'
          ? 'user_corrected'
          : (isDoseComplete(action.dose, nextStatus) ? 'user_corrected' : 'pending');

        const afterTxt = `${STATUS_META[action.status]?.label || action.status} · ${app.formatDoseSummary(action.dose)}`;
        rxState.auditLog.unshift({
          id: `audit-${Date.now().toString(36)}`,
          at: app.F.TODAY,
          kind: 'entry_correction',
          kindLabel: '录入纠错',
          version: week.version,
          actionId: action.actionId,
          summary: `${week.version} ${action.name}：${beforeTxt} -> ${afterTxt}（原因：${reason}）`,
        });
        sheet.dismiss(`已保存「${action.name}」纠错并写入审计记录`);
        app.render();
      });
      saveCorrBtn.id = 'pfRxSaveCorrBtn';
      btns.append(button('取消', 'tideMiniBtn', () => sheet.dismiss()), saveCorrBtn);
      modeContent.append(btns);
    }

    const corrBtn = button('录入纠错（补全/改错）', '', () => {
      editMode = 'correction';
      corrBtn.setAttribute('aria-pressed', 'true');
      sesBtn.setAttribute('aria-pressed', 'false');
      paintBody();
    });
    corrBtn.id = 'pfRxEditMode_correction';
    corrBtn.setAttribute('aria-pressed', 'true');

    const sesBtn = button('本次训练调整（仅单次）', '', () => {
      editMode = 'session';
      corrBtn.setAttribute('aria-pressed', 'false');
      sesBtn.setAttribute('aria-pressed', 'true');
      paintBody();
    });
    sesBtn.id = 'pfRxEditMode_session';
    sesBtn.setAttribute('aria-pressed', 'false');

    modeSeg.append(corrBtn, sesBtn);
    form.append(modeSeg, modeContent);
    paintBody();
    sheet.present(`核对与调整：${action.name}`, form);
  }

  function openActionHistoryFactsSheet(app, action) {
    const { el, sheet } = app;
    const facts = app.state.prescriptions.historyFacts.filter((h) => h.actionId === action.actionId);
    const box = el('div', 'tideForm');
    box.append(sheet.note(`稳定动作身份 ID：${action.actionId}（不单凭名称匹配历史）`));
    if (!facts.length) {
      box.append(el('p', 'note', '该动作暂无匹配的历史执行记录。'));
    } else {
      facts.forEach((f) => {
        const c = el('div', 'pfCard inset');
        c.append(el('strong', '', `${f.date} · 当时处方 ${f.rxVersionAtTime}`), el('small', 'secondary', f.completedText));
        box.append(c);
      });
    }
    sheet.present(`动作历史：${action.name}`, box);
  }

  function openRetroLinkSheet(app) {
    const { el, button, sheet } = app;
    const box = el('div', 'tideForm');
    box.append(sheet.note('以下跨周关联为中等置信度近似匹配，需由用户核对确认后建立关联链路。'));
    app.state.prescriptions.retroactiveCandidates.forEach((c) => {
      const row = el('div', 'pfDiffItem');
      row.append(
        el('strong', '', `${c.fromName}  →  ${c.toName}`),
        el('small', 'secondary', `周期：${c.weekStart} · 部位：${c.bodyPart} · 状态：${c.status === 'linked' ? '已建立关联' : '待确认'}`),
      );
      if (c.status === 'pending') {
        const acts = el('div', 'tideActions');
        acts.append(
          button('确认关联同一动作', 'tideMiniBtn solid', () => {
            c.status = 'linked';
            sheet.dismiss('已确认跨周动作历史关联');
            app.render();
          }),
          button('忽略（不关联）', 'tideMiniBtn', () => {
            c.status = 'dismissed';
            sheet.dismiss('已忽略该候选');
            app.render();
          }),
        );
        row.append(acts);
      }
      box.append(row);
    });
    sheet.present('跨周动作历史关联核对', box);
  }

  window.ProfilePrescriptions = { render };
})();
