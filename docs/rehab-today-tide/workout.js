/* Workout 模块（阶段一定向修订版 · 保留 Tide 原生视觉与共享壳层）。
   语义原则：
   1. 当前模式 === 显示清单 === 实际执行范围。
   2. 康复师最新有效处方（R8）优先于 AI 推断与过时 R7 限制；watch（观察中）不阻断整份计划启动。
   3. DoseV2 缺失保留 null 且步进器禁用，绝不虚构默认值；明确区分康复师原始剂量与本次用户调整。
   4. 已有活动会话绝不被新训练静默覆盖；保存方案保留用户修改后的剂量。
   5. 所有计时、语音与画中画均为当前页面内原型演示；生产运行时、真实处方校验、持久化与跨模块保活由 Sol 复用现有生产模块完成。 */
(() => {
  'use strict';

  const T = window.TideShell;
  const { el, button, icon, fmt, notify, sheet, sessionBar } = T;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  /* ================= 1. 领域常量与处方/示例数据 ================= */

  const KIND = {
    rehab: { label: '康复', cls: 'rehab', color: 'teal', icon: 'leg' },
    strength: { label: '力量', cls: 'strength', color: 'blue', icon: 'dumbbell' },
    cardio: { label: '有氧', cls: 'cardio', color: 'cardio', icon: 'run' },
    stretch: { label: '拉伸', cls: 'fatloss', color: 'teal', icon: 'stretch' },
  };

  const MODES = [
    ['manual-reps', '手动计次'],
    ['paced-reps', '节奏计次'],
    ['timed-set', '整组计时'],
    ['repeated-hold', '重复保持'],
  ];
  const SIDES = [
    ['none', '无侧别'],
    ['left-only', '仅左侧'],
    ['right-only', '仅右侧'],
    ['both-sequential', '双侧顺序'],
  ];
  const UNITS = [
    ['kg', 'kg'],
    ['lb', 'lb'],
    ['band', '弹力带'],
    ['bodyweight', '自重'],
  ];

  const STRENGTH_PRESETS = [
    { id: '12x3', label: '12×3 经典', name: '经典肌力组', kind: 'strength', area: '下肢', gear: '自重', mode: 'manual-reps', sets: 3, reps: 12, restSec: 60, restAfterItemSec: 60, load: { v: 0, u: 'bodyweight' }, sideMode: 'none', rpe: 7, minutes: 5, note: '控制离心 2 秒，标准 3 组 12 次。' },
    { id: 'tabata', label: 'Tabata 20/10', name: 'Tabata 间歇循环', kind: 'strength', area: '全身', gear: '瑜伽垫', mode: 'timed-set', sets: 8, setDurationSec: 20, restSec: 10, restAfterItemSec: 60, load: { v: 0, u: 'bodyweight' }, sideMode: 'none', rpe: 8, minutes: 4, note: '20 秒输出，10 秒休息，共 8 组。' },
    { id: '5x5', label: '5×5 力量', name: '5×5 复合力量', kind: 'strength', area: '下肢', gear: '壶铃 8 kg', mode: 'manual-reps', sets: 5, reps: 5, restSec: 120, restAfterItemSec: 90, load: { v: 8, u: 'kg' }, sideMode: 'none', rpe: 8, minutes: 10, note: '大重量低次数，组间恢复 2 分钟。' },
    { id: 'emom', label: '30s×4 EMOM', name: 'EMOM 定时节奏', kind: 'strength', area: '核心', gear: '瑜伽垫', mode: 'paced-reps', sets: 4, reps: 10, repDurationSec: 3, holdSec: 1, repDurationIncludesHold: true, restSec: 30, restAfterItemSec: 45, load: { v: 0, u: 'bodyweight' }, sideMode: 'none', rpe: 7, minutes: 4, note: '每轮控制每次 3 秒节奏完成。' },
  ];

  const CARDIO_TYPES = [
    ['步行', 3.5], ['快走', 4.3], ['慢跑', 7.0], ['跑步', 9.8], ['骑行', 6.8],
    ['游泳', 7.0], ['椭圆机', 5.0], ['划船机', 7.0], ['战绳', 8.0], ['动感单车', 7.5],
  ];

  const LIB = [
    { id: 'warm-knee', name: '关节热身（膝）', kind: 'stretch', area: '膝关节', gear: '瑜伽垫', mode: 'repeated-hold',
      sets: 2, holdSec: 40, restSec: 20, restAfterItemSec: 30, load: { v: 0, u: 'bodyweight' }, sideMode: 'none', rpe: 3, minutes: 3,
      note: '坐姿缓慢屈伸膝，脚跟贴地滑动，全程无痛。', limit: '出现摩擦感伴疼痛时减小幅度或暂停。', source: 'prescription',
      recentLogs: [{ date: '12/12', detail: '2 组 × 40 秒 · RPE 3' }] },
    { id: 'leg-raise', name: '仰卧直腿抬高', kind: 'rehab', area: '股四头肌', gear: '瑜伽垫', mode: 'paced-reps',
      sets: 3, reps: 12, repDurationSec: 5, holdSec: 2, repDurationIncludesHold: true, restSec: 45, restAfterItemSec: 45, load: { v: 0, u: 'bodyweight' }, sideMode: 'right-only', rpe: 5, minutes: 6,
      note: '膝伸直、脚尖回勾，抬 2 秒、停 2 秒、落 1 秒。', limit: '抬起时膝前出现刺痛即停止。', source: 'prescription',
      recentLogs: [{ date: '12/12', detail: '3 组 × 12 次 · 右侧 · RPE 5' }] },
    { id: 'glute-bridge', name: '臀桥', kind: 'rehab', area: '臀肌', gear: '瑜伽垫', mode: 'manual-reps',
      sets: 3, reps: 10, restSec: 60, restAfterItemSec: 45, load: { v: 0, u: 'bodyweight' }, sideMode: 'none', rpe: 6, minutes: 5,
      note: '顶端停 2 秒收紧臀部，膝盖与脚尖同向。', limit: '腰部代偿明显时降低抬髋高度。', source: 'prescription',
      recentLogs: [{ date: '12/12', detail: '3 组 × 10 次 · 自重 · RPE 6' }] },
    { id: 'wall-sit', name: '靠墙静蹲', kind: 'strength', area: '股四头肌', gear: '墙', mode: 'repeated-hold',
      sets: 3, holdSec: 40, restSec: 60, restAfterItemSec: 60, load: { v: 0, u: 'bodyweight' }, sideMode: 'none', rpe: 7, minutes: 4,
      note: '膝屈 45–60 度（处方 R8 已更新，优先于旧版 R7 ≤30° 限制与 AI 推断）。', limit: '第 3 组出现膝前发热时缩短到 25 秒。', source: 'prescription',
      recentLogs: [{ date: '12/12', detail: '3 组 × 40 秒 · RPE 7' }] },
    { id: 'calf-raise', name: '站姿提踵', kind: 'rehab', area: '小腿', gear: '自重', mode: 'manual-reps',
      sets: 2, reps: 12, restSec: 45, restAfterItemSec: 45, load: { v: 0, u: 'bodyweight' }, sideMode: 'both-sequential', rpe: 5, minutes: 3,
      note: '单脚依次提踵，顶端停 1 秒。', limit: '踝关节不稳时扶墙完成。', source: 'prescription',
      recentLogs: [{ date: '12/12', detail: '2 组 × 12 次 · 双侧 · RPE 5' }] },
    { id: 'sl-rdl', name: '单腿硬拉', kind: 'strength', area: '腘绳肌', gear: '壶铃 8 kg', mode: 'manual-reps',
      sets: 3, reps: 8, restSec: 60, restAfterItemSec: 60, load: { v: 8, u: 'kg' }, sideMode: 'both-sequential', rpe: 7, minutes: 5,
      note: '支撑腿微屈，髋向后推，背部保持中立。', limit: '支撑侧膝内扣时退回双腿；负重不超过 10 kg。', source: 'prescription',
      recentLogs: [{ date: '12/11', detail: '3 组 × 8 次 · 8 kg · RPE 7' }] },
    { id: 'side-leg-raise', name: '侧卧抬腿', kind: 'rehab', area: '臀中肌', gear: '瑜伽垫', mode: 'manual-reps',
      sets: 2, reps: 10, restSec: 45, restAfterItemSec: 45, load: { v: 0, u: 'bodyweight' }, sideMode: 'both-sequential', rpe: 5, minutes: 4,
      note: '骨盆垂直垫面，避免身体后仰代偿。', limit: '复诊标为观察中（watch）：出现髂胫束外侧牵拉痛立即停止，但不禁止计划启动。', source: 'prescription',
      watchStatus: 'watch',
      recentLogs: [{ date: '12/06', detail: '2 组 × 10 次 · 右侧微酸' }] },
    { id: 'step-up', name: '台阶上步', kind: 'strength', area: '股四头肌', gear: '20 cm 台阶', mode: 'manual-reps',
      sets: null, reps: null, restSec: null, restAfterItemSec: null, load: { v: 0, u: 'bodyweight' }, sideMode: 'both-sequential', rpe: null, minutes: 5,
      note: '康复师最新处方 R8 仅给出动作名，剂量由本人与康复师当面确认前保持空白。', limit: '未填写剂量前不可直接开练；不虚构默认组数或次数。', source: 'prescription',
      recentLogs: [] },
    { id: 'band-walk', name: '弹力带侧向走', kind: 'rehab', area: '臀中肌', gear: '弹力带', mode: 'manual-reps',
      sets: 3, reps: 12, restSec: 45, restAfterItemSec: 45, load: { v: 1, u: 'band' }, sideMode: 'both-sequential', rpe: 6, minutes: 4,
      note: '半蹲位侧向移动，骨盆保持水平。', limit: '阻力过大导致膝内扣时降低阻力。', source: 'personal',
      recentLogs: [{ date: '12/10', detail: '3 组 × 12 次 · 弹力带 1 级' }] },
    { id: 'kb-deadlift', name: '壶铃直腿硬拉', kind: 'strength', area: '腘绳肌', gear: '壶铃 8 kg', mode: 'manual-reps',
      sets: 3, reps: 10, restSec: 75, restAfterItemSec: 60, load: { v: 8, u: 'kg' }, sideMode: 'none', rpe: 8, minutes: 6,
      note: '以髋为轴，膝微屈，下放到小腿中段。', limit: '腰部酸胀先降低负重。', source: 'personal',
      recentLogs: [{ date: '12/11', detail: '3 组 × 10 次 · 8 kg · RPE 8' }] },
    { id: 'foam-quad', name: '泡沫轴放松（股四头肌）', kind: 'stretch', area: '股四头肌', gear: '泡沫轴', mode: 'repeated-hold',
      sets: 2, holdSec: 60, restSec: 15, restAfterItemSec: 20, load: { v: 0, u: 'bodyweight' }, sideMode: 'none', rpe: 4, minutes: 3,
      note: '俯卧缓慢滚压，避开膝前与髌骨。', limit: '出现锐痛或麻木立即换位置。', source: 'personal',
      recentLogs: [{ date: '12/10', detail: '2 组 × 60 秒' }] },
    { id: 'calf-stretch', name: '小腿拉伸', kind: 'stretch', area: '小腿', gear: '墙', mode: 'repeated-hold',
      sets: 2, holdSec: 30, restSec: 10, restAfterItemSec: 15, load: { v: 0, u: 'bodyweight' }, sideMode: 'both-sequential', rpe: 3, minutes: 2,
      note: '前脚掌抵墙，后腿伸直，脚跟不离地。', limit: '保持时自然呼吸，不做弹振。', source: 'personal',
      recentLogs: [{ date: '12/10', detail: '2 组 × 30 秒 · 双侧' }] },
    { id: 'hamstring-stretch', name: '腘绳肌坐姿拉伸', kind: 'stretch', area: '腘绳肌', gear: '瑜伽垫', mode: 'repeated-hold',
      sets: 2, holdSec: 30, restSec: 15, restAfterItemSec: 15, load: { v: 0, u: 'bodyweight' }, sideMode: 'both-sequential', rpe: 3, minutes: 3,
      note: '坐姿单腿伸直，背部挺直向前微倾。', limit: '不要弓背硬拉脚尖。', source: 'personal',
      recentLogs: [] },
    { id: 'hip-flexor-stretch', name: '髋屈肌舒缓拉伸', kind: 'stretch', area: '髋前侧', gear: '瑜伽垫', mode: 'repeated-hold',
      sets: 2, holdSec: 30, restSec: 0, restAfterItemSec: 0, load: { v: 0, u: 'bodyweight' }, sideMode: 'both-sequential', rpe: 3, minutes: 2,
      note: '垫高后膝，收紧同侧臀部向前推髋。', limit: '跪姿引起膝前不适时改站姿弓步。', source: 'personal',
      recentLogs: [] },
    { id: 'walk', name: '步行（低冲击有氧）', kind: 'cardio', area: '全身', gear: '无', mode: 'timed-set',
      sets: 1, setDurationSec: 1200, restSec: 0, restAfterItemSec: 0, load: { v: 0, u: 'bodyweight' }, sideMode: 'none', rpe: 4, minutes: 20,
      note: '以能完整说话的强度步行，心率 ≤ 120。', limit: '膝部肿胀加重时改为水中步行。', source: 'prescription',
      recentLogs: [{ date: '12/11', detail: '30 分钟 · 158 kcal' }] },
  ];

  const byId = (id) => LIB.find((i) => i.id === id);

  const PLANS = [
    { id: 'knee', name: '膝关节稳定训练', source: '康复师处方', version: 'R8', updated: '08-12', ids: ['warm-knee', 'leg-raise', 'glute-bridge', 'wall-sit', 'calf-raise', 'sl-rdl'] },
    { id: 'strength-a', name: '下肢力量 A', source: '个人方案', version: 'P3', updated: '12-10', ids: ['warm-knee', 'sl-rdl', 'kb-deadlift', 'side-leg-raise', 'step-up', 'calf-raise'] },
    { id: 'recovery', name: '恢复日', source: '个人方案', version: 'P1', updated: '12-08', ids: ['warm-knee', 'glute-bridge', 'foam-quad', 'calf-stretch', 'hamstring-stretch', 'hip-flexor-stretch'] },
  ];

  const ROUTINES = [
    { id: 'r-strength', name: '下肢力量 A', ids: ['warm-knee', 'sl-rdl', 'kb-deadlift', 'side-leg-raise', 'calf-raise'], note: '个人方案 · 每周二' },
    { id: 'r-morning', name: '晨间唤醒', ids: ['warm-knee', 'glute-bridge', 'calf-raise', 'hamstring-stretch'], note: '个人方案 · 12 分钟' },
    { id: 'r-rx8', name: '康复师处方 R8', ids: ['warm-knee', 'leg-raise', 'glute-bridge', 'wall-sit', 'calf-raise', 'sl-rdl'], note: '最新有效处方 · 6 项' },
  ];

  const HISTORY = [
    { when: '今天 09:20', name: '膝关节稳定训练', kind: 'rehab', meta: '26 分钟 · 6 项 · 100%' },
    { when: '昨天 19:40', name: '下肢力量 A', kind: 'strength', meta: '32 分钟 · 5 项 · 92%' },
    { when: '昨天 08:10', name: '低冲击有氧', kind: 'cardio', meta: '30 分钟 · 158 kcal' },
    { when: '周一 18:30', name: '膝关节稳定训练', kind: 'rehab', meta: '24 分钟 · 6 项 · 100%' },
    { when: '周五 20:05', name: '拉伸恢复', kind: 'stretch', meta: '10 分钟 · 4 项' },
  ];

  /* ================= 2. 克隆、来源对照与 DoseV2 校验 ================= */

  let uidSeed = 0;
  const uid = () => `w${++uidSeed}`;

  function pickDoseSnapshot(src) {
    return {
      mode: src.mode,
      sideMode: src.sideMode,
      sets: src.sets ?? null,
      reps: src.reps ?? null,
      repDurationSec: src.repDurationSec ?? null,
      repDurationIncludesHold: typeof src.repDurationIncludesHold === 'boolean' ? src.repDurationIncludesHold : null,
      holdSec: src.holdSec ?? null,
      setDurationSec: src.setDurationSec ?? null,
      restSec: src.restSec ?? null,
      restAfterItemSec: src.restAfterItemSec ?? null,
      load: { ...(src.load || { v: 0, u: 'bodyweight' }) },
      rpe: src.rpe ?? null,
    };
  }

  function cloneItem(src, { keepUid = false } = {}) {
    const rxOriginal = src.rxOriginal
      ? { ...src.rxOriginal, load: { ...(src.rxOriginal.load || { v: 0, u: 'bodyweight' }) } }
      : (src.source === 'prescription' ? { version: src.rxVersion || 'R8', ...pickDoseSnapshot(src) } : null);
    return {
      ...src,
      load: { ...(src.load || { v: 0, u: 'bodyweight' }) },
      recentLogs: src.recentLogs ? src.recentLogs.slice() : [],
      rxOriginal,
      uid: keepUid && src.uid ? src.uid : uid(),
    };
  }

  function missingFields(item) {
    const out = [];
    if (item.sets == null || item.sets === '' || item.sets < 1) out.push('组数');
    if (item.mode === 'manual-reps' || item.mode === 'paced-reps') {
      if (item.reps == null || item.reps === '' || item.reps < 1) out.push('每组次数');
    }
    if (item.mode === 'paced-reps') {
      if (item.repDurationSec == null || item.repDurationSec <= 0) out.push('单次时长');
      if ((item.holdSec || 0) > 0 && typeof item.repDurationIncludesHold !== 'boolean') out.push('是否含保持');
    }
    if (item.mode === 'timed-set' && (item.setDurationSec == null || item.setDurationSec <= 0)) out.push('每组时长');
    if (item.mode === 'repeated-hold' && (item.holdSec == null || item.holdSec <= 0)) out.push('保持秒数');
    return out;
  }

  // watch（观察中）不再升级为整份计划的启动门禁；仅缺失必填剂量或明确停做才拦截
  function blockingReason(item) {
    if (item.status === 'stopped') return '处方已停做';
    const m = missingFields(item);
    return m.length ? `待补参数：${m.join('、')}` : '';
  }

  function parseTriNumber(raw) {
    const str = String(raw ?? '').trim();
    if (!str) return null;
    const n = Number(str);
    return Number.isFinite(n) ? n : NaN;
  }

  function loadText(item) {
    const load = item.load || {};
    if (load.u === 'bodyweight' || (!load.v && load.u !== 'band')) return '自重';
    if (load.u === 'band') return `弹力带 ${load.v || 1} 级`;
    return `${load.v} ${load.u}`;
  }

  function doseText(item) {
    const m = missingFields(item);
    if (m.length) return `待补参数：${m.join('、')}`;
    const parts = [`${item.sets} 组`];
    if (item.mode === 'manual-reps') parts.push(`× ${item.reps} 次`);
    if (item.mode === 'paced-reps') parts.push(`× ${item.reps} 次（${item.repDurationSec}秒/次）`);
    if (item.mode === 'timed-set') {
      const sec = item.setDurationSec || 0;
      parts.push(sec >= 60 ? `× ${Math.round(sec / 60)} 分钟` : `× ${sec} 秒`);
    }
    if (item.mode === 'repeated-hold') parts.push(`× ${item.holdSec} 秒保持`);
    if (item.sideMode === 'both-sequential') parts.push('双侧顺序');
    else if (item.sideMode === 'left-only') parts.push('仅左侧');
    else if (item.sideMode === 'right-only') parts.push('仅右侧');
    if (item.restSec === 0) parts.push('组间 0 秒');
    else if (item.restSec != null) parts.push(`组间 ${item.restSec} 秒`);
    parts.push(loadText(item));
    if (item.rpe != null) parts.push(`RPE ${item.rpe}`);
    return parts.join(' · ');
  }

  function isUserAdjusted(item) {
    if (!item.rxOriginal) return false;
    const keys = ['mode', 'sideMode', 'sets', 'reps', 'repDurationSec', 'repDurationIncludesHold', 'holdSec', 'setDurationSec', 'restSec', 'restAfterItemSec', 'rpe'];
    return keys.some((k) => (item[k] ?? null) !== (item.rxOriginal[k] ?? null))
      || (item.load?.u || 'bodyweight') !== (item.rxOriginal.load?.u || 'bodyweight')
      || Number(item.load?.v || 0) !== Number(item.rxOriginal.load?.v || 0);
  }

  /* ================= 3. 全局状态与作用域一致性 ================= */

  const S = {
    mode: 'all', // all | strength | rehab | cardio | stretch
    plan: PLANS[0],
    draft: PLANS[0].ids.map((id) => cloneItem(byId(id))),
    done: new Set(),
    undo: [],
    libSeg: 'all',
    libGear: 'all',
    libQuery: '',
    feel: { pain: 2, mood: '轻松', tags: new Set(['睡眠正常']) },
    checks: { wakelock: true, pip: true, voice: true, cache: true },
    voice: { enabled: true, rate: 1.1, priority: 'online-first' },
    cardio: { type: '步行', weight: 70, target: 30 },
    journalPending: true,
    pipOpen: false,
    session: null,
    last: null,
  };
  S.done.add(S.draft[0].uid);
  S.done.add(S.draft[1].uid);

  // 支持从 Plan Studio 带真实当日可执行任务与最新处方版本直接移交到训练页（P1-7）
  (function applyPlanStudioHandoffIfPresent() {
    try {
      const q = new URLSearchParams(location.search);
      if (q.get('from') !== 'plan-studio') return;
      const handoff = T.workoutHandoff?.get?.();
      if (!handoff || !Array.isArray(handoff.items)) return;
      const authRx = T.planStudioHandoff?.read?.()?.activePrescription || null;
      const stoppedSet = new Set(
        (authRx?.actions || []).filter((a) => a.status === 'stopped').map((a) => a.actionId),
      );
      const safeItems = handoff.items.filter((it) => !stoppedSet.has(it.id));
      const rxVer = authRx?.version || handoff.rxVersion || 'R8';
      S.plan = {
        id: handoff.planId || 'plan-studio-day',
        name: handoff.planName || 'Plan Studio 日程',
        source: 'Plan Studio · 处方',
        version: rxVer,
        updated: handoff.date || q.get('date') || '',
        ids: safeItems.map((it) => it.id),
        fromPlanStudio: true,
        rxWeekStart: handoff.rxWeekStart || handoff.date || '',
        rxSourceLabel: handoff.rxSourceLabel || '当前有效康复处方',
        stoppedNames: handoff.stoppedNames || [],
        pendingNames: handoff.pendingNames || [],
      };
      S.draft = safeItems.map((it) => cloneItem({ ...it, rxVersion: it.rxVersion || handoff.rxVersion || rxVer }));
      S.done.clear();
      S.journalPending = false;
    } catch {}
  })();

  function stretchItems() {
    return LIB.filter((i) => i.kind === 'stretch' && i.id !== 'warm-knee').map((i) => cloneItem(i));
  }

  function cardioKcal(minsOverride = null) {
    const met = CARDIO_TYPES.find(([n]) => n === S.cardio.type)?.[1] || 3.5;
    const mins = minsOverride != null ? minsOverride : S.cardio.target;
    return Math.round((met * S.cardio.weight * mins) / 60);
  }

  // 模式 === 显示清单 === 执行范围（单一事实来源）
  function getActiveScope() {
    if (S.mode === 'cardio') {
      const cardioItem = {
        uid: 'cardio-active', name: `${S.cardio.type} ${S.cardio.target} 分钟`, kind: 'cardio', area: '全身', gear: '无',
        mode: 'timed-set', sets: 1, setDurationSec: S.cardio.target * 60, restSec: 0, restAfterItemSec: 0,
        load: { v: 0, u: 'bodyweight' }, sideMode: 'none', rpe: 4, minutes: S.cardio.target,
      };
      return { items: [cardioItem], title: '低冲击有氧训练', cta: '开始有氧', kind: 'cardio' };
    }
    if (S.mode === 'stretch') {
      const items = stretchItems();
      return { items, title: '训练后拉伸恢复', cta: '开始拉伸', kind: 'stretch' };
    }
    if (S.mode === 'strength') {
      return { items: S.draft.filter((i) => i.kind === 'strength'), title: `${S.plan.name} · 力量`, cta: '开始力量训练', kind: 'plan' };
    }
    if (S.mode === 'rehab') {
      return { items: S.draft.filter((i) => i.kind === 'rehab'), title: `${S.plan.name} · 康复`, cta: '开始康复训练', kind: 'plan' };
    }
    return { items: S.draft, title: S.plan.name, cta: '开始训练', kind: 'plan' };
  }

  function snapshot() {
    S.undo.push(JSON.stringify(S.draft.map((i) => cloneItem(i, { keepUid: true }))));
    if (S.undo.length > 24) S.undo.shift();
  }

  function restoreUndo() {
    if (!S.undo.length) return;
    S.draft = JSON.parse(S.undo.pop()).map((i) => cloneItem(i, { keepUid: true }));
    S.done = new Set([...S.done].filter((id) => S.draft.some((i) => i.uid === id)));
    renderAll();
    notify('已撤销上一步修改');
  }

  /* ================= 4. 首页渲染（紧凑减法 + 待完成优先 + 折叠已完成） ================= */

  function renderHero() {
    const score = Math.max(48, Math.min(96, 88 - S.feel.pain * 4));
    $('#prepareSummary').textContent = `准备 ${score} · 疼痛 ${S.feel.pain}/10 · ${S.feel.mood}`;
    $('#prepareBtn').classList.toggle('caution', S.feel.pain >= 4);

    $$('#modeSegment button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.mode === S.mode));
    });

    const scope = getActiveScope();
    const pending = scope.items.filter((i) => !S.done.has(i.uid));
    const remainMins = pending.reduce((sum, i) => sum + (i.minutes || 0), 0);
    const blocked = scope.items.find((i) => blockingReason(i));

    $('#planTitle').textContent = scope.title;
    $('#planDuration').textContent = S.mode === 'cardio'
      ? `目标 ${S.cardio.target} 分钟`
      : S.mode === 'stretch'
        ? `约 ${scope.items.reduce((s, i) => s + (i.minutes || 0), 0)} 分钟`
        : (remainMins ? `剩余 ${remainMins} 分钟` : '范围动作已完成');
    $('#planProgressBtn').textContent = S.mode === 'cardio'
      ? `${S.cardio.type} · ${cardioKcal()} kcal`
      : S.mode === 'stretch'
        ? `${scope.items.length} 个保持动作`
        : `待完成 ${pending.length} / ${scope.items.length} 项`;
    $('#planRxBtn').textContent = S.plan.fromPlanStudio && S.plan.updated
      ? `${S.plan.updated} · 处方 ${S.plan.version}`
      : `${S.plan.source} ${S.plan.version}`;

    const startBtn = $('#startWorkoutBtn');
    const secBtn = $('#secondaryHeroBtn');
    if (S.session) {
      startBtn.replaceChildren(icon('play'), el('span', '', '继续当前训练'));
    } else if (blocked) {
      startBtn.replaceChildren(icon('alert'), el('span', '', `补齐「${blocked.name}」`));
    } else if (!scope.items.length) {
      startBtn.replaceChildren(icon('plus'), el('span', '', '添加动作'));
    } else {
      startBtn.replaceChildren(icon('play'), el('span', '', S.mode !== 'cardio' && S.mode !== 'stretch' && !pending.length ? '再练一遍' : scope.cta));
    }

    secBtn.replaceChildren(
      icon(S.mode === 'strength' ? 'plus' : S.mode === 'rehab' ? 'note' : 'list'),
      el('span', '', S.mode === 'strength' ? '补录力量' : S.mode === 'rehab' ? `处方 ${S.plan.version || 'R8'}` : '训练准备'),
    );
  }

  function makeActionRow(item, { scopeItems = S.draft, from = 'plan', isDone = false } = {}) {
    const k = KIND[item.kind] || KIND.rehab;
    const blocked = blockingReason(item);
    const firstPend = scopeItems.find((i) => !S.done.has(i.uid));
    const isFirst = from === 'plan' && !isDone && item === firstPend;

    const row = button('', `row ${isDone ? 'wkDone' : ''} ${isFirst ? 'first' : ''}`.trim(), () => openActionSheet(item, { from, index: S.draft.indexOf(item) }));
    const body = el('span');
    const title = el('strong', 'wkRowTitle', item.name);
    const badges = el('span', 'wkRowBadges');
    badges.append(el('span', `tideBadge ${k.cls}`, k.label));
    if (item.watchStatus === 'watch') badges.append(el('span', 'tideBadge warn', '观察中'));
    if (missingFields(item).length) badges.append(el('span', 'tideBadge warn', '待补参数'));
    if (isUserAdjusted(item)) badges.append(el('span', 'tideBadge', '已调剂量'));
    if (isDone) badges.append(el('span', 'tideBadge ok', '已完成'));
    title.append(badges);
    body.append(title, el('small', '', doseText(item)));

    const trail = el('span', 'trail', isDone ? '已完成' : `${item.minutes || 4} 分钟`);
    const endIcon = isDone ? 'check' : (blocked ? 'alert' : 'play');
    const end = icon(endIcon, `end ${blocked ? 'warn' : ''}`.trim());
    if (from === 'plan') {
      end.title = blocked ? blocked : '从当前范围的这一项开练';
      end.addEventListener('click', (e) => {
        e.stopPropagation();
        if (blocked) {
          openDoseEditor(item, { reason: '必须由本人先填写真实剂量，才能开始训练。' });
          return;
        }
        const idx = scopeItems.indexOf(item);
        startSession(scopeItems, { name: getActiveScope().title, kind: getActiveScope().kind, startIndex: Math.max(0, idx), forceRestart: isDone });
      });
    }
    row.append(icon(k.icon, `emblem ${k.color}`), body, trail, end);
    return row;
  }

  function renderMainColumn() {
    const resume = $('#resumeStrip');
    if (S.journalPending && !S.session && S.mode !== 'cardio' && S.mode !== 'stretch') {
      resume.hidden = false;
      resume.replaceChildren(
        icon('history'),
        el('span', 'wkResumeText', '未完成：下肢力量 A（3 / 5 项）'),
        button('继续', 'tideMiniBtn solid', openRestoreSheet),
        button('详情', 'wkResumeMore', openRestoreSheet),
      );
    } else {
      resume.hidden = true;
    }

    const scope = getActiveScope();
    const guard = $('#guardStrip');
    const blockedItems = (S.mode === 'cardio' || S.mode === 'stretch') ? [] : scope.items.filter((i) => blockingReason(i));
    if (blockedItems.length) {
      guard.hidden = false;
      const body = el('div', 'tideStripBody');
      body.append(
        el('strong', '', `${blockedItems.length} 项待补参数（观察中动作不阻断整份计划）`),
        el('small', '', blockedItems.map((i) => `${i.name}：${blockingReason(i)}`).join('；')),
      );
      guard.replaceChildren(icon('alert'), body, button('补齐', 'tideMiniBtn accent', () => {
        openDoseEditor(blockedItems[0], { reason: '处方缺失的剂量不会自动生成默认值，请填写后保存。' });
      }));
    } else {
      guard.hidden = true;
    }

    const area = $('#modeWorkArea');
    if (S.mode === 'cardio') { renderCardioArea(area); return; }
    if (S.mode === 'stretch') { renderStretchArea(area); return; }

    const pendingItems = scope.items.filter((i) => !S.done.has(i.uid));
    const doneItems = scope.items.filter((i) => S.done.has(i.uid));

    const head = el('div', 'sectionHead');
    head.append(el('h2', '', `待完成 · ${pendingItems.length} 项`));
    const tools = el('div', 'wkHeadTools');
    tools.append(
      button('+ 添加', 'link', openAddSheet),
      button('管理 ⌄', 'link', openManageSheet),
    );
    head.append(tools);

    const nodes = [head];
    if (S.mode === 'strength') {
      const bar = el('div', 'wkContextBar');
      const chips = el('div', 'tideChips scroll');
      STRENGTH_PRESETS.forEach((p) => {
        chips.append(button(p.label, 'tideChip', () => {
          snapshot();
          S.draft.push(cloneItem({ ...p, id: `preset-${p.id}`, limit: '', source: 'personal', recentLogs: [] }));
          renderAll();
          notify(`已追加「${p.label}」`);
        }));
      });
      bar.append(chips);
      nodes.push(bar);
    } else if (S.mode === 'rehab') {
      const bar = el('div', 'wkContextBar');
      bar.append(
        el('small', 'secondary', '最新处方 R8 优先 · 观察中动作按需留意即可开练'),
        button('处方原文', 'tideMiniBtn', openSourceSheet),
      );
      nodes.push(bar);
    }

    const pendWrap = el('div');
    if (!scope.items.length) {
      pendWrap.append(el('p', 'note', '当前筛选范围没有动作，点击「+ 添加」或切换模式。'));
    } else if (!pendingItems.length) {
      pendWrap.append(el('p', 'note', '当前范围内的动作已全部完成，点「再练一遍」可重新开始。'));
    } else {
      pendingItems.forEach((item) => pendWrap.append(makeActionRow(item, { scopeItems: scope.items, from: 'plan', isDone: false })));
    }
    nodes.push(pendWrap);

    // 已完成动作移至独立可展开区域（默认收起，保证首屏优先展示待完成动作）
    if (doneItems.length) {
      const fold = el('details', 'wkDoneFold');
      fold.append(el('summary', '', `已完成 ${doneItems.length} 项（点击展开）`));
      doneItems.forEach((item) => fold.append(makeActionRow(item, { scopeItems: scope.items, from: 'plan', isDone: true })));
      nodes.push(fold);
    }

    area.replaceChildren(...nodes);
  }

  function renderCardioArea(area) {
    const head = el('div', 'sectionHead');
    head.append(el('h2', '', '低冲击有氧 · 10 项 MET'), el('span', 'secondary', '保存门槛 ≥ 20 秒'));
    const box = el('div', 'wkCardioBox');
    const chips = el('div', 'tideChips');
    CARDIO_TYPES.forEach(([name]) => {
      const c = button(name, 'tideChip', () => { S.cardio.type = name; renderAll(); });
      c.setAttribute('aria-pressed', String(S.cardio.type === name));
      chips.append(c);
    });

    const grid = el('div', 'tideGrid2');
    const wInp = el('input', 'tideInput'); wInp.type = 'number'; wInp.min = '30'; wInp.max = '200'; wInp.step = '0.1'; wInp.value = String(S.cardio.weight);
    wInp.oninput = () => { S.cardio.weight = Math.max(30, Number(wInp.value || 70)); renderCardioLiveMetrics(); };
    const wWrap = el('div', 'tideInputSuffix'); wWrap.append(wInp, el('span', 'unit', 'kg'));
    const tInp = el('input', 'tideInput'); tInp.type = 'number'; tInp.min = '1'; tInp.max = '180'; tInp.step = '1'; tInp.value = String(S.cardio.target);
    tInp.oninput = () => { S.cardio.target = Math.max(1, Number(tInp.value || 30)); renderCardioLiveMetrics(); };
    const tWrap = el('div', 'tideInputSuffix'); tWrap.append(tInp, el('span', 'unit', '分钟'));
    const wf = el('label', 'tideField'); wf.append('体重', wWrap);
    const tf = el('label', 'tideField'); tf.append('目标时长', tWrap);
    grid.append(wf, tf);

    const met = CARDIO_TYPES.find(([n]) => n === S.cardio.type)?.[1] || 3.5;
    const metrics = el('div', 'wkCardioMetrics'); metrics.id = 'cardioMetricsBox';
    [['MET 系数', met.toFixed(1)], ['预计消耗', `${cardioKcal()} kcal`], ['保存门槛', '20 秒']].forEach(([k, v]) => {
      const cell = el('div'); cell.append(el('span', '', k), el('strong', '', v)); metrics.append(cell);
    });

    const rxRow = el('div', 'row');
    const rxBody = el('span');
    rxBody.append(el('strong', '', '康复师有氧建议 · 步行或室内单车'), el('small', '', '心率不超过 120 bpm，无肿胀疼痛'));
    rxRow.append(icon('run', 'emblem cardio'), rxBody, el('span', 'trail', '20 分钟'));

    const startBtn = button('', 'primary', () => {
      const scope = getActiveScope();
      startSession(scope.items, { name: scope.title, kind: 'cardio', forceRestart: true });
    });
    startBtn.append(icon('play'), el('span', '', `开始 ${S.cardio.type}`));
    box.append(chips, grid, metrics, rxRow, startBtn);
    area.replaceChildren(head, box);
  }

  function renderCardioLiveMetrics() {
    const met = CARDIO_TYPES.find(([n]) => n === S.cardio.type)?.[1] || 3.5;
    const box = $('#cardioMetricsBox');
    if (box) {
      const s = box.querySelectorAll('strong');
      if (s[0]) s[0].textContent = met.toFixed(1);
      if (s[1]) s[1].textContent = `${cardioKcal()} kcal`;
    }
    renderHero();
  }

  function renderStretchArea(area) {
    const scope = getActiveScope();
    const totalMin = scope.items.reduce((sum, i) => sum + (i.minutes || 0), 0);
    const head = el('div', 'sectionHead');
    head.append(el('h2', '', `拉伸恢复 · ${scope.items.length} 项`), el('span', 'secondary', `约 ${totalMin} 分钟`));
    const list = el('div');
    scope.items.forEach((item) => list.append(makeActionRow(item, { scopeItems: scope.items, from: 'stretch', isDone: false })));
    const startBtn = button('', 'primary', () => startSession(scope.items, { name: scope.title, kind: 'stretch', forceRestart: true }));
    startBtn.style.marginTop = '12px'; startBtn.style.width = '100%';
    startBtn.append(icon('play'), el('span', '', '开始拉伸恢复'));
    area.replaceChildren(head, list, el('p', 'note', '保持时自然呼吸，不做弹振；拉伸感控制在 3–5 分。'), startBtn);
  }

  /* ================= 5. 右栏：动作库与历史 ================= */

  function renderLibrary() {
    $$('#libSegment button').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.libseg === S.libSeg)); });
    const isRoutines = S.libSeg === 'routines';
    $('#libSearchWrap').hidden = isRoutines;
    $('#libFilterChips').hidden = isRoutines;

    const box = $('#libList');
    if (isRoutines) {
      box.replaceChildren(...ROUTINES.map((r) => {
        const count = r.entries ? r.entries.length : r.ids.length;
        const row = button('', 'row', () => openRoutineSheet(r));
        const body = el('span');
        body.append(el('strong', '', r.name), el('small', '', r.note));
        row.append(icon('library', 'emblem teal'), body, el('span', 'trail', `${count} 项`), icon('right', 'end'));
        return row;
      }));
      $('#libAllBtn').hidden = true;
      return;
    }

    $('#libAllBtn').hidden = false;
    const gears = ['all', ...new Set(LIB.map((i) => i.gear))];
    $('#libFilterChips').replaceChildren(...gears.map((g) => {
      const c = button(g === 'all' ? '全部器械' : g, 'tideChip', () => { S.libGear = g; renderLibrary(); });
      c.setAttribute('aria-pressed', String(S.libGear === g));
      return c;
    }));

    const items = filteredLibrary();
    const preview = items.slice(0, 4);
    box.replaceChildren(...(preview.length
      ? preview.map((item) => makeActionRow(item, { from: 'library', isDone: false }))
      : [el('p', 'note', '没有匹配的动作，可清空搜索词或切换器械筛选。')]));
    $('#libAllBtn').replaceChildren(`查看全部动作（${items.length} 项）`, icon('right'));
  }

  function filteredLibrary() {
    const q = S.libQuery.trim();
    return LIB.filter((item) => {
      if (S.libSeg === 'rx' && item.source !== 'prescription') return false;
      if (S.libGear !== 'all' && item.gear !== S.libGear) return false;
      if (!q) return true;
      return [item.name, item.area, item.gear, item.note || ''].some((t) => t.includes(q));
    });
  }

  function renderHistory() {
    const rates = [86, 100, 55, 72, 92, 85, Math.round((S.done.size / Math.max(1, S.draft.length)) * 100)];
    const labels = ['一', '二', '三', '四', '五', '六', '今'];
    $('#wkChart').replaceChildren(...rates.map((r, i) => {
      const col = el('span'); const bar = el('i'); const fill = el('b');
      fill.style.height = `${Math.max(8, r)}%`; bar.append(fill);
      col.append(el('small', '', `${r}%`), bar, labels[i]);
      return col;
    }));
    $('#wkHistoryList').replaceChildren(...HISTORY.slice(0, 4).map((h) => {
      const line = button('', 'line', openHistorySheet);
      line.append(el('time', '', h.when), el('strong', '', h.name), el('span', 'trail', h.meta.split('·')[0].trim()));
      return line;
    }));
  }

  function renderAll() {
    renderHero();
    renderMainColumn();
    renderLibrary();
    renderHistory();
  }

  /* ================= 6. 渐进式 DoseV2 编辑器、详情与管理抽屉 ================= */

  function openManageSheet() {
    sheet.present('管理本次训练清单',
      sheet.option('plus', '添加动作', '从动作库挑选或新建补充到清单', openAddSheet),
      sheet.option('edit', '批量调整参数', '仅修改明确勾选字段，跳过不兼容模式', openBatchSheet),
      sheet.option('refresh', '撤销上一步修改', S.undo.length ? `可撤销最近 ${S.undo.length} 步操作` : '暂无可撤销记录', () => {
        if (!S.undo.length) { notify('当前没有可撤销的操作'); return; }
        sheet.dismiss();
        restoreUndo();
      }),
      sheet.option('bookmark', '存为个人方案', '完整保留当前已经修改过的全部剂量', openSaveRoutineSheet),
      sheet.option('library', '从方案库导入', '共享动作自动去重，只执行一次', openImportSheet),
      sheet.option('calendar', '切换训练计划', `当前：${S.plan.name}`, openPlanSheet),
      sheet.option('shield', '查看最新处方原文（R8）', '最新有效处方优先于 AI 推断与旧版限制', openSourceSheet),
    );
  }

  function openActionSheet(item, { from = 'library', index = 0 } = {}) {
    const k = KIND[item.kind] || KIND.rehab;
    const head = el('div', 'feature');
    head.append(icon(k.icon, `emblem ${k.color}`));
    const headCopy = el('div');
    headCopy.append(el('strong', '', doseText(item)), el('small', 'secondary', `${item.area} · ${item.gear} · ${item.source === 'prescription' ? '康复师处方 R8' : '个人动作'}`));
    head.append(headCopy);

    const nodes = [head];
    if (item.rxOriginal) {
      const prov = el('div', 'wkProvenance');
      const rxLine = missingFields(item.rxOriginal).length ? '处方 R8 未填写具体组次（保留空白）' : doseText(item.rxOriginal);
      const userLine = isUserAdjusted(item) ? doseText(item) : '与处方原值一致';
      const r1 = el('div', 'wkProvRow'); r1.append(el('span', '', '康复师原始剂量（R8）'), el('strong', '', rxLine));
      const r2 = el('div', 'wkProvRow'); r2.append(el('span', '', '本次训练调整'), el('strong', '', userLine));
      prov.append(r1, r2);
      nodes.push(prov);
    }

    if (item.note) nodes.push(sheet.note(item.note));
    if (item.limit) {
      const strip = el('div', `tideStrip ${item.watchStatus === 'watch' ? 'warn' : ''}`.trim());
      const body = el('div', 'tideStripBody');
      body.append(
        el('strong', '', item.watchStatus === 'watch' ? '临床观察中（watch · 不禁止计划启动）' : '最新处方限制'),
        el('small', '', item.limit),
      );
      strip.append(icon('shield'), body);
      nodes.push(strip);
    }

    if (item.recentLogs?.length) {
      item.recentLogs.slice(0, 3).forEach((r) => {
        const line = el('div', 'pair week');
        line.append(el('span', '', `近期 · ${r.date}`), el('span', 'secondary', r.detail));
        nodes.push(line);
      });
    }

    const actions = el('div', 'tideActions');
    if (from === 'library') {
      actions.append(button('加入本次清单', 'primary', () => { sheet.dismiss(); addToDraft(item); }));
      if (!blockingReason(item)) {
        actions.append(button('单独开练此项', 'frost', () => { sheet.dismiss(); startSession([cloneItem(item)], { name: item.name, forceRestart: true }); }));
      }
      nodes.push(actions);
    } else if (from === 'plan') {
      actions.append(button('编辑剂量 (DoseV2)', 'primary', () => openDoseEditor(item)));
      if (!blockingReason(item)) {
        actions.append(button('从这项开练', 'frost', () => {
          const scope = getActiveScope();
          const idx = scope.items.indexOf(item);
          sheet.dismiss();
          startSession(scope.items, { name: scope.title, kind: scope.kind, startIndex: Math.max(0, idx), forceRestart: S.done.has(item.uid) });
        }));
      }
      nodes.push(
        actions,
        sheet.option('refresh', '替换同类动作', '保留当前位序', () => openReplaceSheet(index)),
        sheet.option('arrowUp', '上移一位', index === 0 ? '已在最前' : '调整顺序', () => moveDraft(index, -1)),
        sheet.option('arrowDown', '下移一位', index === S.draft.length - 1 ? '已在最后' : '调整顺序', () => moveDraft(index, 1)),
        sheet.option('trash', '从清单移除', '可通过「撤销」恢复', () => {
          snapshot();
          const [removed] = S.draft.splice(index, 1);
          S.done.delete(removed.uid);
          sheet.dismiss(`已移除「${removed.name}」`);
          renderAll();
        }),
      );
    } else {
      actions.append(button('单独开练', 'primary', () => { sheet.dismiss(); startSession([cloneItem(item)], { name: item.name, forceRestart: true }); }));
      nodes.push(actions);
    }
    sheet.present(item.name, ...nodes);
  }

  function moveDraft(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= S.draft.length) return;
    snapshot();
    [S.draft[index], S.draft[target]] = [S.draft[target], S.draft[index]];
    sheet.dismiss();
    renderAll();
  }

  function addToDraft(libItem) {
    snapshot();
    const copy = cloneItem(libItem);
    S.draft.push(copy);
    renderAll();
    notify(`已加入「${copy.name}」`);
    if (missingFields(copy).length) {
      setTimeout(() => openDoseEditor(copy, { reason: '该动作没有预设剂量，请填写真实值后保存。' }), 240);
    }
  }

  // 渐进式 DoseV2 编辑器：核心字段步进 + 高级默认折叠 + 处方/用户对比
  function openDoseEditor(item, { reason = '' } = {}) {
    const d = pickDoseSnapshot(item);
    const form = el('form', 'tideForm');
    const nodes = [];
    if (reason) nodes.push(sheet.note(reason));

    if (item.rxOriginal) {
      const prov = el('div', 'wkProvenance');
      const rxMissing = missingFields(item.rxOriginal).length > 0;
      const r1 = el('div', 'wkProvRow');
      r1.append(el('span', '', '康复师原始剂量（R8）'), el('strong', '', rxMissing ? '未填写（保留空白）' : doseText(item.rxOriginal)));
      const r2 = el('div', 'wkProvRow');
      r2.append(el('span', '', '本次训练用户调整'), el('strong', '', isUserAdjusted(item) ? '已按本次训练调整' : '与处方一致'));
      prov.append(r1, r2);
      if (isUserAdjusted(item) && !rxMissing) {
        prov.append(button('恢复康复师原值', 'tideMiniBtn', () => {
          snapshot();
          Object.assign(item, pickDoseSnapshot(item.rxOriginal));
          sheet.dismiss('已恢复为处方 R8 原值');
          renderAll();
        }));
      }
      nodes.push(prov);
    }

    const mkStepper = (label, val, { min = 0, max = 600, step = 1, stepBig = 1, unit = '', ph = '处方缺失 · 请手动输入' } = {}) => {
      const wrap = el('label', 'tideField');
      wrap.append(el('span', '', `${label}${unit ? ` (${unit})` : ''}`));
      const box = el('div', 'wkStepper');
      const minus = button('', '', null); minus.append(icon('minus'));
      const plus = button('', '', null); plus.append(icon('plus'));
      const inp = el('input', 'wkStepInp');
      inp.type = 'number'; inp.inputMode = 'decimal';
      inp.min = String(min); inp.max = String(max); inp.step = String(step);
      inp.value = val == null ? '' : String(val);
      inp.placeholder = ph;

      const syncBtns = () => {
        const empty = inp.value.trim() === '';
        minus.disabled = empty || Number(inp.value) <= min;
        plus.disabled = empty || Number(inp.value) >= max;
      };
      minus.onclick = () => {
        const cur = parseTriNumber(inp.value);
        if (cur == null || Number.isNaN(cur)) return;
        inp.value = String(Math.max(min, cur - stepBig));
        syncBtns();
      };
      plus.onclick = () => {
        const cur = parseTriNumber(inp.value);
        if (cur == null || Number.isNaN(cur)) return;
        inp.value = String(Math.min(max, cur + stepBig));
        syncBtns();
      };
      inp.oninput = syncBtns;
      syncBtns();
      box.append(minus, inp, plus);
      wrap.append(box);
      return { wrap, inp };
    };

    const mkChips = (label, opts, current, onChange) => {
      const wrap = el('div', 'tideField');
      wrap.append(el('span', '', label));
      const row = el('div', 'tideChips');
      const paintChips = (val) => {
        row.replaceChildren(...opts.map(([k, txt]) => {
          const b = button(txt, 'tideChip', () => { paintChips(k); onChange(k); });
          b.setAttribute('aria-pressed', String(val === k));
          return b;
        }));
      };
      paintChips(current);
      wrap.append(row);
      return wrap;
    };

    const setsF = mkStepper('组数', d.sets, { min: 1, max: 30, step: 1, stepBig: 1, unit: '组' });
    const repsF = mkStepper('每组次数', d.reps, { min: 1, max: 200, step: 1, stepBig: 1, unit: '次' });
    const repDurF = mkStepper('单次节奏时长', d.repDurationSec, { min: 1, max: 30, step: 0.5, stepBig: 1, unit: '秒' });
    const holdF = mkStepper('保持秒数', d.holdSec, { min: 1, max: 600, step: 1, stepBig: 5, unit: '秒' });
    const durF = mkStepper('每组时长', d.setDurationSec != null ? Math.round(d.setDurationSec / 60) : null, { min: 1, max: 120, step: 1, stepBig: 1, unit: '分钟' });
    const restF = mkStepper('组间休息', d.restSec, { min: 0, max: 600, step: 1, stepBig: 15, unit: '秒', ph: '0 代表无休息' });

    const coreGrid = el('div', 'tideGrid2');
    const syncCore = () => {
      const list = [setsF.wrap];
      if (d.mode === 'manual-reps') list.push(repsF.wrap);
      else if (d.mode === 'paced-reps') list.push(repsF.wrap, repDurF.wrap);
      else if (d.mode === 'timed-set') list.push(durF.wrap);
      else if (d.mode === 'repeated-hold') list.push(holdF.wrap);
      list.push(restF.wrap);
      coreGrid.replaceChildren(...list);
    };

    // 高级参数默认折叠
    const advFold = el('details', 'wkAdvFold');
    const advMissing = d.mode === 'paced-reps' && (d.holdSec || 0) > 0 && typeof d.repDurationIncludesHold !== 'boolean';
    if (advMissing) advFold.open = true;
    advFold.append(el('summary', '', '高级参数（执行模式 / 侧别 / 负重 / RPE）'));
    const advBody = el('div', 'wkAdvBody');

    const loadInp = el('input', 'tideInput'); loadInp.type = 'number'; loadInp.min = '0'; loadInp.step = '0.5'; loadInp.value = String(d.load.v ?? 0);
    const loadField = el('label', 'tideField'); loadField.append('负重数值', loadInp);
    loadField.hidden = d.load.u === 'bodyweight';

    const itemRestInp = el('input', 'tideInput'); itemRestInp.type = 'number'; itemRestInp.min = '0'; itemRestInp.placeholder = '0 代表无休息';
    itemRestInp.value = d.restAfterItemSec == null ? '' : String(d.restAfterItemSec);
    const itemRestField = el('label', 'tideField'); itemRestField.append('动作间休息 (秒)', itemRestInp);

    const rpeInp = el('input', 'tideInput'); rpeInp.type = 'number'; rpeInp.min = '1'; rpeInp.max = '10'; rpeInp.placeholder = '1–10 选填';
    rpeInp.value = d.rpe == null ? '' : String(d.rpe);
    const rpeField = el('label', 'tideField'); rpeField.append('目标 RPE', rpeInp);

    const paceHoldInp = el('input', 'tideInput'); paceHoldInp.type = 'number'; paceHoldInp.min = '0'; paceHoldInp.placeholder = '选填保持秒数';
    paceHoldInp.value = d.holdSec == null ? '' : String(d.holdSec);
    const paceHoldField = el('label', 'tideField'); paceHoldField.append('节奏顶端保持 (秒)', paceHoldInp);
    paceHoldField.hidden = d.mode !== 'paced-reps';

    const incHold = el('label', 'tideCheck');
    const incHoldCb = el('input'); incHoldCb.type = 'checkbox'; incHoldCb.checked = Boolean(d.repDurationIncludesHold);
    incHold.append(incHoldCb, document.createTextNode('单次节奏时长已包含保持时间'));
    incHold.hidden = d.mode !== 'paced-reps';

    const modeWrap = mkChips('执行模式', MODES, d.mode, (v) => {
      d.mode = v;
      paceHoldField.hidden = v !== 'paced-reps';
      incHold.hidden = v !== 'paced-reps';
      syncCore();
    });
    const unitWrap = mkChips('负重单位', UNITS, d.load.u, (v) => {
      d.load.u = v;
      loadField.hidden = v === 'bodyweight';
    });
    const sideWrap = mkChips('侧别模式', SIDES, d.sideMode, (v) => { d.sideMode = v; });

    const advGrid = el('div', 'tideGrid2'); advGrid.append(itemRestField, rpeField);
    advBody.append(modeWrap, sideWrap, unitWrap, loadField, advGrid, paceHoldField, incHold);
    advFold.append(advBody);

    const err = el('p', 'note'); err.style.color = 'var(--error)'; err.hidden = true;
    const saveBtn = el('button', 'primary submit', '保存剂量'); saveBtn.type = 'submit';
    syncCore();
    form.append(...nodes, coreGrid, advFold, err, saveBtn);

    form.onsubmit = (e) => {
      e.preventDefault();
      const restSec = parseTriNumber(restF.inp.value);
      const restAfterItemSec = parseTriNumber(itemRestInp.value);
      const rpeVal = parseTriNumber(rpeInp.value);
      if (restSec != null && restSec < 0) { err.hidden = false; err.textContent = '组间休息不能为负数'; return; }
      if (restAfterItemSec != null && restAfterItemSec < 0) { err.hidden = false; err.textContent = '动作间休息不能为负数'; return; }
      if (rpeVal != null && (rpeVal < 1 || rpeVal > 10)) { err.hidden = false; err.textContent = '目标 RPE 必须在 1–10 之间'; return; }

      const holdVal = d.mode === 'repeated-hold' ? parseTriNumber(holdF.inp.value) : (d.mode === 'paced-reps' ? parseTriNumber(paceHoldInp.value) : null);
      const durMin = parseTriNumber(durF.inp.value);
      const next = {
        mode: d.mode,
        sideMode: d.sideMode,
        sets: parseTriNumber(setsF.inp.value),
        reps: (d.mode === 'manual-reps' || d.mode === 'paced-reps') ? parseTriNumber(repsF.inp.value) : null,
        repDurationSec: d.mode === 'paced-reps' ? parseTriNumber(repDurF.inp.value) : null,
        repDurationIncludesHold: d.mode === 'paced-reps' && (holdVal || 0) > 0 ? incHoldCb.checked : null,
        holdSec: holdVal,
        setDurationSec: d.mode === 'timed-set' && durMin != null ? durMin * 60 : null,
        restSec,
        restAfterItemSec,
        load: { u: d.load.u, v: d.load.u === 'bodyweight' ? 0 : Number(loadInp.value || 0) },
        rpe: rpeVal,
      };
      const miss = missingFields(next);
      if (miss.length) {
        err.hidden = false;
        err.textContent = `还缺少：${miss.join('、')}。处方缺失项保持空值，不自动生成默认值。`;
        return;
      }
      snapshot();
      Object.assign(item, next);
      if (S.plan?.version) {
        item.doseConfirmedRxVersion = S.plan.version;
        item.userOverrideRxVersion = S.plan.version;
      }
      sheet.dismiss('剂量已更新（仅作用于本次训练）');
      renderAll();
    };

    sheet.present(`编辑剂量 · ${item.name}`, form, sheet.note('填 0 为明确 0 秒（跳过休息）；留空保留缺失。修改仅影响本次训练或由你存为方案，不回写处方。'));
  }

  function openReplaceSheet(index) {
    const cur = S.draft[index];
    const opts = LIB.filter((i) => i.kind === cur.kind && i.id !== cur.id);
    sheet.present('替换同类动作',
      ...opts.map((i) => sheet.option(KIND[i.kind].icon, i.name, doseText(i), () => {
        snapshot();
        const rep = cloneItem(i);
        rep.uid = cur.uid;
        S.draft[index] = rep;
        sheet.dismiss(`已替换为「${rep.name}」`);
        renderAll();
      })),
    );
  }

  function openBatchSheet() {
    const form = el('form', 'tideForm');
    const mkCheckInput = (label, defVal, min) => {
      const box = el('div', 'tideField');
      const cbLine = el('label', 'tideCheck');
      const cb = el('input'); cb.type = 'checkbox';
      cbLine.append(cb, document.createTextNode(label));
      const inp = el('input', 'tideInput'); inp.type = 'number'; inp.min = String(min); inp.value = String(defVal); inp.hidden = true;
      cb.onchange = () => { inp.hidden = !cb.checked; updatePreview(); };
      inp.oninput = updatePreview;
      box.append(cbLine, inp);
      return { box, cb, inp };
    };
    const setsF = mkCheckInput('修改组数', 3, 1);
    const restF = mkCheckInput('修改组间休息（0 为有效值）', 45, 0);
    const itemRestF = mkCheckInput('修改动作间休息（0 为有效值）', 60, 0);
    const repsF = mkCheckInput('修改每组次数（仅计次模式）', 12, 1);
    const preview = sheet.note('');

    function updatePreview() {
      const pending = S.draft.filter((i) => !S.done.has(i.uid));
      const nonReps = pending.filter((i) => i.mode !== 'manual-reps' && i.mode !== 'paced-reps').map((i) => i.name);
      if (!(setsF.cb.checked || restF.cb.checked || itemRestF.cb.checked || repsF.cb.checked)) {
        preview.textContent = '请先勾选需要修改的字段；未勾选字段保持原样。';
        return;
      }
      const msg = [`将更新 ${pending.length} 个未完成动作`];
      if (repsF.cb.checked && nonReps.length) msg.push(`以下非计次模式动作将保留原样：${nonReps.join('、')}`);
      preview.textContent = msg.join('；');
    }
    const applyBtn = el('button', 'primary submit', '应用批量修改'); applyBtn.type = 'submit';
    form.append(setsF.box, restF.box, itemRestF.box, repsF.box, preview, applyBtn);
    updatePreview();

    form.onsubmit = (e) => {
      e.preventDefault();
      if (!(setsF.cb.checked || restF.cb.checked || itemRestF.cb.checked || repsF.cb.checked)) {
        notify('请至少勾选一项要修改的参数'); return;
      }
      snapshot();
      let changed = 0; let skipped = 0;
      S.draft.forEach((item) => {
        if (S.done.has(item.uid)) { skipped += 1; return; }
        let touched = false;
        if (setsF.cb.checked) { const v = parseTriNumber(setsF.inp.value); if (v != null && v >= 1) { item.sets = v; touched = true; } }
        if (restF.cb.checked) { const v = parseTriNumber(restF.inp.value); if (v != null && v >= 0) { item.restSec = v; touched = true; } }
        if (itemRestF.cb.checked) { const v = parseTriNumber(itemRestF.inp.value); if (v != null && v >= 0) { item.restAfterItemSec = v; touched = true; } }
        if (repsF.cb.checked) {
          const v = parseTriNumber(repsF.inp.value);
          if ((item.mode === 'manual-reps' || item.mode === 'paced-reps') && v != null && v >= 1) { item.reps = v; touched = true; }
          else skipped += 1;
        }
        if (touched) changed += 1;
      });
      sheet.dismiss(`已更新 ${changed} 项${skipped ? `，${skipped} 项保留原样` : ''}`);
      renderAll();
    };
    sheet.present('批量调整参数', sheet.note('仅修改明确勾选的字段；已完成动作与不兼容模式保持原样。'), form);
  }

  function openAddSheet() {
    const search = el('input', 'tideInput'); search.type = 'search'; search.placeholder = '搜索动作名称、部位或器械';
    const picks = new Map();
    const list = el('div');
    const submit = button('添加 0 项到清单', 'primary submit', () => {
      if (!picks.size) return;
      snapshot();
      picks.forEach((item) => S.draft.push(cloneItem(item)));
      const hasMissing = [...picks.values()].some((i) => missingFields(i).length);
      sheet.dismiss(`已添加 ${picks.size} 个动作`);
      renderAll();
      if (hasMissing) setTimeout(() => openDoseEditor(S.draft.at(-1), { reason: '补充缺失剂量后才能开练' }), 240);
    });
    const paint = () => {
      const q = search.value.trim();
      const avail = LIB.filter((i) => !S.draft.some((d) => d.id === i.id))
        .filter((i) => !q || [i.name, i.area, i.gear].some((t) => t.includes(q)));
      list.replaceChildren(...avail.map((i) => sheet.option(
        KIND[i.kind].icon, i.name, doseText(i),
        () => { if (picks.has(i.id)) picks.delete(i.id); else picks.set(i.id, i); paint(); },
        picks.has(i.id),
      )));
      if (!avail.length) list.append(sheet.note('没有更多可添加的动作。'));
      submit.textContent = `添加 ${picks.size} 项到清单`;
    };
    search.oninput = paint;
    paint();
    sheet.present('添加动作', search, list, submit);
  }

  function openImportSheet() {
    sheet.present('从方案库导入',
      sheet.note('共享动作只执行一次：按动作 ID 去重，不会把相同动作排两次。'),
      ...ROUTINES.map((r) => {
        const items = r.entries ? r.entries : r.ids.map(byId).filter(Boolean);
        const shared = items.filter((it) => S.draft.some((d) => d.id === it.id)).length;
        return sheet.option('library', r.name, `${r.note} · ${items.length} 项 · ${shared} 项重复`, () => {
          snapshot();
          let added = 0;
          items.forEach((src) => {
            if (S.draft.some((d) => d.id === src.id)) return;
            S.draft.push(cloneItem(src));
            added += 1;
          });
          sheet.dismiss(`已导入 ${added} 项${shared ? `，跳过 ${shared} 项共享动作` : ''}`);
          renderAll();
        });
      }),
    );
  }

  function openRoutineSheet(routine) {
    const items = routine.entries ? routine.entries : routine.ids.map(byId).filter(Boolean);
    sheet.present(routine.name,
      sheet.note(routine.note),
      ...items.map((i) => {
        const l = el('div', 'pair week');
        l.append(el('span', '', i.name), el('span', 'secondary', doseText(i)));
        return l;
      }),
      sheet.action('去重追加到本次清单', () => {
        snapshot();
        let added = 0; let skipped = 0;
        items.forEach((i) => {
          if (S.draft.some((d) => d.id === i.id)) skipped += 1;
          else { S.draft.push(cloneItem(i)); added += 1; }
        });
        sheet.dismiss(`已追加 ${added} 项${skipped ? `，跳过 ${skipped} 项重复` : ''}`);
        renderAll();
      }),
      button('设为当前训练计划', 'more', () => {
        snapshot();
        S.plan = { id: routine.id, name: routine.name, source: '方案库', version: '已保存', updated: '刚刚', ids: items.map((i) => i.id) };
        S.draft = items.map((i) => cloneItem(i));
        S.done.clear();
        S.mode = 'all';
        sheet.dismiss(`已切换到「${routine.name}」（保留方案剂量）`);
        renderAll();
      }),
    );
  }

  // 存为方案时完整保留用户已修改的剂量
  function openSaveRoutineSheet() {
    const form = el('form', 'tideForm');
    const inp = el('input', 'tideInput'); inp.required = true; inp.value = `${S.plan.name} · 我的版本`;
    const f = el('label', 'tideField'); f.append('方案名称', inp);
    const save = el('button', 'primary submit', '保存到方案库'); save.type = 'submit';
    form.append(f, sheet.note(`共 ${S.draft.length} 个动作，将完整保留当前已调整的组数、次数、休息和负重。`), save);
    form.onsubmit = (e) => {
      e.preventDefault();
      const title = inp.value.trim();
      if (!title) return;
      ROUTINES.unshift({
        id: `r-${uidSeed++}`,
        name: title,
        ids: S.draft.map((i) => i.id).filter(Boolean),
        entries: S.draft.map((i) => cloneItem(i)),
        note: `个人保存（含自定义剂量）· ${S.draft.length} 项`,
      });
      sheet.dismiss(`已保存方案「${title}」（保留已修改剂量）`);
      renderLibrary();
    };
    sheet.present('存为训练方案', form);
  }

  function openPlanSheet() {
    sheet.present('切换训练计划',
      ...PLANS.map((p) => sheet.option(
        p.source === '康复师处方' ? 'shield' : 'book',
        p.name,
        `${p.source} ${p.version} · ${p.ids.length} 项`,
        () => {
          snapshot();
          S.plan = p;
          S.draft = p.ids.map((id) => cloneItem(byId(id)));
          S.done.clear();
          if (S.mode === 'cardio' || S.mode === 'stretch') S.mode = 'all';
          sheet.dismiss(`已切换到「${p.name}」`);
          renderAll();
        },
        p.id === S.plan.id,
      )),
      sheet.option(
        'calendar',
        '前往 Plan Studio 调整周计划与日程',
        '查看多目标协同、修改动作日期或审阅调整建议',
        () => {
          sheet.dismiss();
          location.href = 'plan-studio.html?from=workout&view=day';
        },
      ),
      sheet.note('提示：「下肢力量 A」含空白缺失剂量的「台阶上步」与观察中状态的「侧卧抬腿」。'),
    );
  }

  function openSourceSheet() {
    if (S.plan?.fromPlanStudio) {
      const authRx = T.planStudioHandoff?.read?.()?.activePrescription || null;
      const ver = authRx?.version || S.plan.version || 'R8';
      const stoppedList = (authRx?.actions || []).filter((a) => a.status === 'stopped').map((a) => a.name);
      sheet.present(`最新有效处方 · ${ver}`,
        sheet.note(`已从 Plan Studio 同步最新有效康复处方（${ver}）；所有停做动作与待确认剂量均已在进入训练前自动隔离。`),
        ...[
          ['版本状态', `${ver} · 生效中（${S.plan.rxWeekStart || S.plan.updated}）`],
          ['处方来源', S.plan.rxSourceLabel || '康复师确认'],
          ['已隔离停做动作', stoppedList.length ? stoppedList.join('、') : '无'],
          ['本次可执行动作', `${S.draft.length} 项`],
        ].map(([k, v]) => {
          const row = el('div', 'pair week');
          row.append(el('span', '', k), el('span', 'secondary', v));
          return row;
        }),
      );
      return;
    }
    sheet.present('最新有效处方 · R8',
      sheet.note('康复师最新有效处方（R8）优先于 AI 推断与过时 R7 限制；个人修改只作用于本次清单，不回写处方。'),
      ...[['版本状态', 'R8 · 生效中（2026-08-12）'], ['已替代旧版', 'R7（原靠墙静蹲 ≤30° 旧限制已失效）'], ['开具人', '周医生 · 运动医学康复'], ['适用周期', '右膝 ACL 重建术后第 8–14 周']].map(([k, v]) => {
        const row = el('div', 'pair week');
        row.append(el('span', '', k), el('span', 'secondary', v));
        return row;
      }),
      el('p', 'excerpt', '医嘱原文：每周 3–4 次膝关节稳定训练；R8 允许靠墙静蹲屈膝 45–60°；单腿硬拉 ≤10 kg；侧卧抬腿标为观察中（watch），出现牵拉痛立即停止；台阶上步待复诊补充剂量。'),
    );
  }

  function openRestoreSheet() {
    sheet.present('恢复未完成的训练',
      el('p', 'excerpt', '本页示例记录：2 天前的「下肢力量 A」在 32 分钟后中断，已完成前 3 个动作，剩余 2 个动作待执行。正式环境中恢复与跨页保活由 Sol 复用 workout-state.js 完成。'),
      sheet.action('继续这次训练', () => {
        const plan = PLANS.find((p) => p.id === 'strength-a');
        const validItems = plan.ids.map((id) => cloneItem(byId(id))).filter((i) => !blockingReason(i));
        S.plan = plan;
        S.draft = validItems.slice();
        S.done.clear();
        validItems.slice(0, 2).forEach((i) => S.done.add(i.uid));
        S.journalPending = false;
        sheet.dismiss();
        renderAll();
        startSession(S.draft, { name: `${plan.name}（已恢复）`, startIndex: 2 });
      }),
      button('丢弃未完成记录', 'more', () => {
        S.journalPending = false;
        sheet.dismiss('已丢弃未完成的训练会话');
        renderMainColumn();
      }),
    );
  }

  function openPrepareSheet() {
    const form = el('div', 'tideForm');
    const painLabel = el('span', '', `疼痛反馈 · ${S.feel.pain} / 10`);
    const range = el('input'); range.type = 'range'; range.min = '0'; range.max = '10'; range.value = String(S.feel.pain);
    const painHint = el('span', 'hint', '');
    const syncPainHint = () => {
      painLabel.textContent = `疼痛反馈 · ${S.feel.pain} / 10`;
      painHint.textContent = S.feel.pain === 0 ? '完全无痛' : S.feel.pain <= 3 ? '轻度 · 无痛范围内训练' : '≥4 分 · 建议降低强度或改做拉伸恢复';
    };
    range.oninput = () => { S.feel.pain = Number(range.value); syncPainHint(); renderHero(); };
    syncPainHint();
    const painBox = el('label', 'tideField'); painBox.append(painLabel, range, painHint);

    const moodChips = el('div', 'tideChips');
    ['轻松', '微疲劳', '有不适'].forEach((m) => {
      const b = button(m, 'tideChip', () => {
        S.feel.mood = m;
        $$('.tideChip', moodChips).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        renderHero();
      });
      b.setAttribute('aria-pressed', String(S.feel.mood === m));
      moodChips.append(b);
    });

    const feelChips = el('div', 'tideChips');
    ['睡眠正常', '晨僵', '轻微肿胀', '心情不错'].forEach((lbl) => {
      const c = button(lbl, 'tideChip', () => {
        if (S.feel.tags.has(lbl)) S.feel.tags.delete(lbl);
        else S.feel.tags.add(lbl);
        c.setAttribute('aria-pressed', String(S.feel.tags.has(lbl)));
      });
      c.setAttribute('aria-pressed', String(S.feel.tags.has(lbl)));
      feelChips.append(c);
    });

    const scope = getActiveScope();
    const gearSet = [...new Set(scope.items.map((i) => i.gear).filter((g) => g && g !== '无'))];
    const gearLine = el('p', 'excerpt', `当前范围所需器械：${gearSet.length ? gearSet.join(' · ') : '自重无需器械'}`);

    const caps = [
      ['wakelock', 'screen', '屏幕常亮（原型模拟）', '正式版由 Sol 接管 WakeLock'],
      ['pip', 'pip', '画中画（原型模拟）', '正式版由 Sol 接管 Document PiP'],
      ['voice', 'volume', '语音播报（原型模拟）', `语速 ${S.voice.rate.toFixed(1)}× · 点击配置`],
      ['cache', 'cloud', '离线资源检查', '处方与动作已本地就绪'],
    ];
    const capNodes = caps.map(([key, ic, title, sub]) => sheet.option(ic, title, `${sub} · ${S.checks[key] ? '已开启' : '已关闭'}`, () => {
      if (key === 'voice') { openVoiceSheet(); return; }
      S.checks[key] = !S.checks[key];
      openPrepareSheet();
    }, S.checks[key]));

    const blocked = scope.items.find((i) => blockingReason(i));
    const startBtn = sheet.action(blocked ? `先补齐「${blocked.name}」` : scope.cta, () => {
      if (blocked) {
        openDoseEditor(blocked, { reason: '请填写缺失的剂量参数后再开始训练。' });
        return;
      }
      sheet.dismiss();
      startSession(scope.items, { name: scope.title, kind: scope.kind, forceRestart: scope.items.every((i) => S.done.has(i.uid)) });
    });

    form.append(painBox, el('span', 'tideField', '今日体感'), moodChips, feelChips, gearLine);
    sheet.present('训练准备与体感', form, ...capNodes, startBtn);
  }

  function openVoiceSheet() {
    const rateField = el('label', 'tideField');
    const rateText = el('span', '', `播报语速 · ${S.voice.rate.toFixed(1)}×`);
    const rate = el('input'); rate.type = 'range'; rate.min = '0.5'; rate.max = '2.5'; rate.step = '0.1'; rate.value = String(S.voice.rate);
    rate.oninput = () => { S.voice.rate = Number(rate.value); rateText.textContent = `播报语速 · ${S.voice.rate.toFixed(1)}×`; };
    rateField.append(rateText, rate);

    const prioWrap = el('div', 'tideField');
    prioWrap.append(el('span', '', '语音源优先级（对齐 Legado TTS）'));
    const prioRow = el('div', 'tideChips');
    [['online-first', '在线优先'], ['local-first', '本地优先'], ['online-only', '仅在线'], ['local-only', '仅本地']].forEach(([k, lbl]) => {
      const b = button(lbl, 'tideChip', () => {
        S.voice.priority = k;
        $$('.tideChip', prioRow).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      });
      b.setAttribute('aria-pressed', String(S.voice.priority === k));
      prioRow.append(b);
    });
    prioWrap.append(prioRow);

    sheet.present('语音与播报设置',
      sheet.option(S.voice.enabled ? 'volume' : 'mute', '语音提示开关', S.voice.enabled ? '已开启（原型模拟）' : '已静音', () => {
        S.voice.enabled = !S.voice.enabled;
        syncLiveVoiceIcon();
        openVoiceSheet();
      }, S.voice.enabled),
      rateField, prioWrap,
      sheet.action('测试播报（模拟）', () => notify('播报模拟：臀桥第 1 组，准备开始')),
    );
  }

  function openNewActionSheet() {
    const form = el('form', 'tideForm');
    const name = el('input', 'tideInput'); name.required = true; name.placeholder = '例如：侧卧蚌式开合';
    const area = el('input', 'tideInput'); area.placeholder = '例如：臀中肌';
    const gear = el('input', 'tideInput'); gear.placeholder = '例如：弹力带 / 自重';
    let kind = 'rehab';
    const kWrap = el('div', 'tideField'); kWrap.append(el('span', '', '训练类型'));
    const kRow = el('div', 'tideChips');
    [['rehab', '康复'], ['strength', '力量'], ['stretch', '拉伸'], ['cardio', '有氧']].forEach(([k, lbl]) => {
      const b = button(lbl, 'tideChip', () => { kind = k; $$('.tideChip', kRow).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); });
      b.setAttribute('aria-pressed', String(k === kind));
      kRow.append(b);
    });
    kWrap.append(kRow);
    const f1 = el('label', 'tideField'); f1.append('动作名称', name);
    const f2 = el('label', 'tideField'); f2.append('目标部位', area);
    const f3 = el('label', 'tideField'); f3.append('器械', gear);
    const g = el('div', 'tideGrid2'); g.append(f2, f3);
    const save = el('button', 'primary submit', '创建个人动作'); save.type = 'submit';
    form.append(f1, kWrap, g, sheet.note('新建动作默认保留空白剂量（null），加入清单后由本人填写。'), save);
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!name.value.trim()) return;
      LIB.unshift({
        id: `new-${uidSeed++}`, name: name.value.trim(), kind, area: area.value.trim() || '未填写', gear: gear.value.trim() || '自重',
        mode: 'manual-reps', sets: null, reps: null, restSec: null, restAfterItemSec: null,
        load: { v: 0, u: 'bodyweight' }, sideMode: 'none', rpe: null, minutes: 4,
        note: '', limit: '', source: 'personal', recentLogs: [], uid: uid(),
      });
      sheet.dismiss('已创建个人动作（剂量待补）');
      renderLibrary();
    };
    sheet.present('新建动作', form);
  }

  function openManualSheet() {
    const form = el('form', 'tideForm');
    const name = el('input', 'tideInput'); name.required = true; name.placeholder = '例如：哑铃卧推 / 靠墙静蹲';
    const sets = el('input', 'tideInput'); sets.type = 'number'; sets.min = '1'; sets.value = '3';
    const reps = el('input', 'tideInput'); reps.type = 'number'; reps.min = '1'; reps.value = '10';
    const load = el('input', 'tideInput'); load.type = 'number'; load.min = '0'; load.step = '0.5'; load.value = '0';
    const mins = el('input', 'tideInput'); mins.type = 'number'; mins.min = '1'; mins.value = '20';
    let kind = 'strength';
    const kWrap = el('div', 'tideField'); kWrap.append(el('span', '', '类型'));
    const kRow = el('div', 'tideChips');
    [['rehab', '康复'], ['strength', '力量'], ['cardio', '有氧'], ['stretch', '拉伸']].forEach(([k, lbl]) => {
      const b = button(lbl, 'tideChip', () => { kind = k; $$('.tideChip', kRow).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); });
      b.setAttribute('aria-pressed', String(k === kind));
      kRow.append(b);
    });
    kWrap.append(kRow);
    const remember = el('label', 'tideCheck');
    const remCb = el('input'); remCb.type = 'checkbox'; remCb.checked = true;
    remember.append(remCb, document.createTextNode('记住到动作库并可复用'));

    const g1 = el('div', 'tideGrid2');
    const fs = el('label', 'tideField'); fs.append('组数', sets);
    const fr = el('label', 'tideField'); fr.append('每组次数', reps);
    g1.append(fs, fr);
    const g2 = el('div', 'tideGrid2');
    const fl = el('label', 'tideField'); fl.append('负重 (kg)', load);
    const fm = el('label', 'tideField'); fm.append('总时长 (分钟)', mins);
    g2.append(fl, fm);
    const fn = el('label', 'tideField'); fn.append('动作名称', name);
    const save = el('button', 'primary submit', '保存到今日记录'); save.type = 'submit';
    form.append(fn, kWrap, g1, g2, remember, save);

    form.onsubmit = (e) => {
      e.preventDefault();
      const title = name.value.trim();
      if (!title) return;
      const loadVal = Number(load.value || 0);
      HISTORY.unshift({
        when: `今天 ${new Date().toTimeString().slice(0, 5)}`,
        name: title, kind,
        meta: `${mins.value || 15} 分钟 · ${sets.value} 组 × ${reps.value} 次 · ${loadVal ? `${loadVal} kg` : '自重'}`,
      });
      if (remCb.checked && !LIB.some((i) => i.name === title)) {
        LIB.unshift({
          id: `manual-${uidSeed++}`, name: title, kind, area: '个人记录', gear: loadVal ? `${loadVal} kg` : '自重',
          mode: 'manual-reps', sets: Number(sets.value), reps: Number(reps.value), restSec: 60, restAfterItemSec: 45,
          load: { v: loadVal, u: loadVal ? 'kg' : 'bodyweight' }, sideMode: 'none', rpe: 7, minutes: Number(mins.value || 15),
          note: '', limit: '', source: 'personal', recentLogs: [], uid: uid(),
        });
      }
      sheet.dismiss('补录已保存至本页历史（演示）');
      renderAll();
    };
    sheet.present('补录一次训练', form);
  }

  function openFullLibrarySheet() {
    const items = filteredLibrary();
    sheet.present(`完整动作库 · ${items.length} 项`,
      ...items.map((i) => sheet.option(KIND[i.kind].icon, i.name, `${i.area} · ${doseText(i)}`, () => openActionSheet(i, { from: 'library' }))),
    );
  }

  function openHistorySheet() {
    sheet.present('训练历史',
      ...HISTORY.map((h) => {
        const line = el('div', 'pair week');
        line.append(el('span', '', `${h.name}（${KIND[h.kind]?.label || '训练'}）`), el('span', 'secondary', `${h.when} · ${h.meta}`));
        return line;
      }),
      sheet.option('bars', '查看全部记录与体重趋势（主题样本）', '将在阶段二补齐独立记录模块', () => {
        sheet.dismiss();
        T.openModulePreview('records');
      }),
    );
  }

  function openFabSheet() {
    sheet.present('训练快捷操作',
      sheet.option('plus', '补录一次训练', '事后记录已完成的训练与负重', openManualSheet),
      sheet.option('dumbbell', '新建个人动作', '空白零预设 DoseV2 结构', openNewActionSheet),
      sheet.option('library', '从方案库导入', '按动作去重，共享动作只执行一次', openImportSheet),
      sheet.option('smile', '训练准备与体感', '疼痛评分、体感与器械汇总', openPrepareSheet),
      sheet.option('volume', '语音与播报设置', 'TTS 语速与语音源优先级', openVoiceSheet),
    );
  }

  /* ================= 7. 全屏专注训练执行（保护已有活动会话 · 快速完成 · 休息预告） ================= */

  const RX_HOLD_MODES = new Set(['hold', 'alt-hold', 'timed-set', 'repeated-hold']);

  function resolveRxDurationSec(dose) {
    if (!dose || typeof dose !== 'object') return null;
    const m = String(dose.mode || '').toLowerCase();
    if (m === 'timed-set') return dose.setDurationSec ?? dose.work ?? dose.holdSec ?? null;
    if (m === 'repeated-hold' || m === 'alt-hold') return dose.holdSec ?? dose.work ?? dose.setDurationSec ?? null;
    if (m === 'hold') return dose.work ?? dose.setDurationSec ?? dose.holdSec ?? null;
    if (m === 'paced-reps') return dose.repDurationSec ?? dose.work ?? null;
    return null;
  }

  function resolveItemDurationSec(item, rxMode) {
    if (!item || typeof item !== 'object') return null;
    const rm = String(rxMode || '').toLowerCase();
    if (rm === 'paced-reps' || item.mode === 'paced-reps') return item.repDurationSec ?? null;
    if (rm === 'repeated-hold' || rm === 'alt-hold' || item.mode === 'repeated-hold') return item.holdSec ?? item.setDurationSec ?? null;
    return item.setDurationSec ?? item.holdSec ?? null;
  }

  function mapRxModeToWorkoutMode(rxMode, fallbackMode = 'manual-reps') {
    const m = String(rxMode || '').toLowerCase();
    if (m === 'timed-set') return 'timed-set';
    if (m === 'repeated-hold' || m === 'alt-hold') return 'repeated-hold';
    if (m === 'hold') return fallbackMode === 'repeated-hold' ? 'repeated-hold' : 'timed-set';
    if (m === 'paced-reps') return 'paced-reps';
    if (m === 'reps' || m === 'manual-reps') return 'manual-reps';
    return fallbackMode;
  }

  function validateItemsAgainstLatestRx(items = []) {
    const authRx = T.planStudioHandoff?.read?.()?.activePrescription || null;
    const rxMap = new Map((authRx?.actions || []).map((a) => [a.actionId, a]));
    const violations = [];
    (items || []).forEach((it) => {
      if (!it) return;
      const rxAct = rxMap.get(it.id);
      if (it.status === 'stopped' || rxAct?.status === 'stopped') {
        violations.push({
          item: it,
          code: 'stopped',
          reason: `「${it.name}」已在最新处方 ${authRx?.version || ''} 中明确停做（0 组），禁止启动训练。`,
        });
        return;
      }
      if (authRx && S.plan?.fromPlanStudio && it.source === 'prescription' && authRx.updateMode === 'replace' && !rxAct) {
        violations.push({
          item: it,
          code: 'removed_by_replace',
          reason: `「${it.name}」已在最新完整替换处方 ${authRx.version} 中移出，不可按旧计划继续启动。`,
        });
        return;
      }
      if (rxAct) {
        const evalRx = T.doseContract?.evaluateDose?.(rxAct.dose, rxAct.status);
        const rxPending = rxAct.doseSource === 'pending' || Boolean(rxAct.doseMissing) || !evalRx?.complete;
        if (rxPending && it.doseConfirmedRxVersion !== authRx?.version) {
          violations.push({
            item: it,
            code: 'pending_dose',
            reason: `「${it.name}」在最新处方 ${authRx.version} 中剂量待确认，确认前禁止沿用旧剂量启动。`,
          });
          return;
        }
        if (S.plan?.fromPlanStudio && it.source === 'prescription' && !rxPending && rxAct.dose
          && !(it.userOverrideRxVersion && authRx?.version && it.userOverrideRxVersion === authRx.version)) {
          const rxMode = String(rxAct.dose.mode || '').toLowerCase();
          const isHoldRx = RX_HOLD_MODES.has(rxMode);
          const isPacedRx = rxMode === 'paced-reps';
          const rxSets = Number(rxAct.dose.sets ?? 0);
          const rxDur = Number(resolveRxDurationSec(rxAct.dose) ?? 0);
          const itDur = Number(resolveItemDurationSec(it, rxMode) ?? 0);
          const setsMismatch = Number(it.sets ?? 0) !== rxSets;
          const durMismatch = (isHoldRx || isPacedRx) && itDur !== rxDur;
          const repsMismatch = rxMode === 'repeated-hold'
            ? (rxAct.dose.reps != null && Number(rxAct.dose.reps) > 0 && it.reps != null && Number(it.reps) !== Number(rxAct.dose.reps))
            : (!isHoldRx && Number(it.reps ?? 0) !== Number(rxAct.dose.reps ?? 0));
          const modeMismatch = isHoldRx && it.mode !== 'timed-set' && it.mode !== 'repeated-hold';
          if (setsMismatch || durMismatch || repsMismatch || modeMismatch) {
            const verLabel = it.rxVersion && authRx?.version && it.rxVersion !== authRx.version
              ? `当前页面仍显示旧版 ${it.rxVersion}`
              : '当前清单剂量与最新处方不一致';
            violations.push({
              item: it,
              code: 'stale_dose',
              reason: `「${it.name}」处方剂量已更新为 ${authRx?.version || '最新版'}，${verLabel}，请先同步最新处方。`,
            });
          }
        }
      }
    });
    return { ok: violations.length === 0, authRx, violations };
  }

  function applyLatestRxToDraft(authRx) {
    if (!authRx) return;
    const rxMap = new Map((authRx.actions || []).map((a) => [a.actionId, a]));
    S.draft = S.draft.filter((it) => {
      const rxAct = rxMap.get(it.id);
      if (it.status === 'stopped' || rxAct?.status === 'stopped') return false;
      if (S.plan?.fromPlanStudio && it.source === 'prescription' && authRx.updateMode === 'replace' && !rxAct) return false;
      return true;
    }).map((it) => {
      const rxAct = rxMap.get(it.id);
      if (!rxAct) return it;
      const evalRx = T.doseContract?.evaluateDose?.(rxAct.dose, rxAct.status);
      const rxPending = rxAct.doseSource === 'pending' || Boolean(rxAct.doseMissing) || !evalRx?.complete;
      const next = { ...it, rxVersion: authRx.version, watchStatus: rxAct.status === 'watch' ? 'watch' : '' };
      if (rxPending) {
        next.sets = null;
        next.reps = null;
        next.holdSec = null;
        next.setDurationSec = null;
        next.repDurationSec = null;
      } else if (rxAct.dose) {
        const rxMode = String(rxAct.dose.mode || '').toLowerCase();
        const isHoldRx = RX_HOLD_MODES.has(rxMode);
        const nextMode = mapRxModeToWorkoutMode(rxMode, it.mode);
        next.mode = nextMode;
        next.sets = rxAct.dose.sets ?? next.sets;
        next.userOverrideRxVersion = '';
        if (isHoldRx) {
          const sec = resolveRxDurationSec(rxAct.dose);
          if (nextMode === 'timed-set') {
            next.setDurationSec = sec ?? next.setDurationSec;
            next.holdSec = null;
            next.reps = null;
          } else {
            next.holdSec = sec ?? next.holdSec;
            next.setDurationSec = null;
            next.reps = rxAct.dose.reps != null && Number(rxAct.dose.reps) > 0 ? rxAct.dose.reps : null;
          }
          next.repDurationSec = null;
        } else if (rxMode === 'paced-reps') {
          next.reps = rxAct.dose.reps ?? next.reps;
          next.repDurationSec = resolveRxDurationSec(rxAct.dose) ?? next.repDurationSec;
          next.holdSec = rxAct.dose.holdSec ?? null;
          next.setDurationSec = null;
        } else {
          next.reps = rxAct.dose.reps ?? next.reps;
          next.holdSec = null;
          next.setDurationSec = null;
          next.repDurationSec = null;
        }
        if (rxAct.dose.rest != null) next.restSec = Number(rxAct.dose.rest);
        if (rxAct.dose.actionRest != null) next.restAfterItemSec = Number(rxAct.dose.actionRest);
      }
      return next;
    });
    if (S.plan) S.plan.version = authRx.version || S.plan.version;
    S.done = new Set([...S.done].filter((id) => S.draft.some((x) => x.uid === id)));
    renderAll();
    if (S.session && document.documentElement.dataset.live !== '1') {
      updateSessionBar();
    }
  }

  function presentRxGuardSheet(rxCheck) {
    const box = el('div', 'tideForm');
    box.id = 'wkRxGuardSheet';
    box.append(sheet.note(`检测到最新有效处方已更新（${rxCheck.authRx?.version || '最新版'}），已拦截按旧清单直接开练：`));
    rxCheck.violations.forEach((v) => {
      box.append(el('p', 'excerpt', `• ${v.reason}`));
    });
    const syncBtn = button('按最新处方同步今日清单', 'primary submit', () => {
      applyLatestRxToDraft(rxCheck.authRx);
      sheet.dismiss(`已按 ${rxCheck.authRx?.version || '最新处方'} 同步清单（停做项已移除）`);
    });
    syncBtn.id = 'wkSyncLatestRxBtn';
    const goPsBtn = button('返回 Plan Studio 重新核对 →', 'more', () => {
      sheet.dismiss();
      location.href = 'plan-studio.html?from=workout&view=day';
    });
    box.append(syncBtn, goPsBtn);
    sheet.present(`处方安全拦截 (${rxCheck.authRx?.version || ''})`, box);
  }

  function startSession(items, { name, kind = 'plan', forceRestart = false, startIndex = null } = {}) {
    if (!items.length) {
      openAddSheet();
      notify('当前范围还没有动作，请先添加');
      return;
    }
    const rxCheck = validateItemsAgainstLatestRx(items);
    if (!rxCheck.ok) {
      presentRxGuardSheet(rxCheck);
      return;
    }
    const blocked = items.find((i) => blockingReason(i));
    if (blocked) {
      openDoseEditor(blocked, { reason: '开始训练前必须由本人补齐缺失剂量。' });
      return;
    }

    // 已有活动会话不能被新会话静默覆盖
    if (S.session) {
      openActiveConflictSheet(items, { name, kind, forceRestart, startIndex });
      return;
    }
    launchFreshSession(items, { name, kind, forceRestart, startIndex });
  }

  function openActiveConflictSheet(items, launchOpts) {
    const active = S.session;
    const replaceBtn = button('放弃当前并开始新训练', 'more', async () => {
      if (replaceBtn.disabled) return;
      replaceBtn.disabled = true;
      await sheet.dismiss();
      launchFreshSession(items, launchOpts);
    });
    replaceBtn.id = 'wkConfirmReplaceSessionBtn';
    sheet.present('已有进行中的训练',
      el('p', 'excerpt', `当前正在进行「${active.name}」（已用时 ${fmt.clock(active.elapsed)} · 已完成 ${active.sets} 组）。新训练不会静默覆盖当前进度。`),
      sheet.action('继续当前训练', () => { sheet.dismiss(); openLiveOverlay(); }),
      button('结束当前并进入结算', 'more', async () => { await sheet.dismiss(); finishSession('结束'); }),
      replaceBtn,
    );
  }

  function launchFreshSession(items, { name, kind, forceRestart, startIndex }) {
    const finalRxCheck = validateItemsAgainstLatestRx(items);
    if (!finalRxCheck.ok) {
      presentRxGuardSheet(finalRxCheck);
      if (S.session && document.documentElement.dataset.live !== '1') updateSessionBar();
      return;
    }
    const blocked = items.find((i) => blockingReason(i));
    if (blocked) {
      openDoseEditor(blocked, { reason: '开始训练前必须由本人补齐缺失剂量。' });
      if (S.session && document.documentElement.dataset.live !== '1') updateSessionBar();
      return;
    }

    // 仅在全部同步门禁通过后，才替换既有会话与隐藏活动浮条
    S.pipOpen = false;
    sessionBar.hide();
    if (forceRestart) items.forEach((i) => S.done.delete(i.uid));
    if (items.every((i) => S.done.has(i.uid))) items.forEach((i) => S.done.delete(i.uid));
    const first = startIndex != null ? startIndex : Math.max(0, items.findIndex((i) => !S.done.has(i.uid)));

    S.session = {
      kind, name: name || S.plan.name,
      items: items.map((i) => cloneItem(i, { keepUid: true })),
      index: first, setIndex: 0, side: 0,
      phase: 'work', paused: false, elapsed: 0, last: performance.now(),
      restLeft: 0, restTotal: 0, countdown: null, countdownTotal: 0,
      sets: 0, entries: [], completedItemUids: new Set(),
      startedAt: new Date(), cardio: kind === 'cardio', sideRest: false,
    };
    initWorkPhase();
    openLiveOverlay();
    notify('本页计时演示已启动（生产由 Sol 接管运行时）');
  }

  function currentItem() { return S.session ? S.session.items[S.session.index] : null; }
  function setsOf(item) { return item?.sets || 1; }
  function sideLabel(item) {
    if (!item || item.sideMode !== 'both-sequential') {
      return item?.sideMode === 'left-only' ? '左侧' : item?.sideMode === 'right-only' ? '右侧' : '';
    }
    return S.session.side === 0 ? '左侧' : '右侧';
  }

  function initWorkPhase() {
    const s = S.session; const item = currentItem();
    if (!s || !item) return;
    s.phase = 'work';
    if (item.mode === 'repeated-hold') { s.countdown = item.holdSec || 30; s.countdownTotal = s.countdown; }
    else if (item.mode === 'timed-set') { s.countdown = item.setDurationSec || 60; s.countdownTotal = s.countdown; }
    else if (item.mode === 'paced-reps') { s.countdown = (item.reps || 10) * (item.repDurationSec || 4); s.countdownTotal = s.countdown; }
    else { s.countdown = null; s.countdownTotal = 0; }
    renderLive();
  }

  function openLiveOverlay() {
    document.documentElement.dataset.live = '1';
    $('#liveOverlay').hidden = false;
    sessionBar.hide();
    renderLive();
  }

  function minimizeLiveOverlay() {
    document.documentElement.dataset.live = '0';
    $('#liveOverlay').hidden = true;
    updateSessionBar();
    notify('已收起执行页 · 可在底部计时条暂停或返回');
  }

  function syncLiveVoiceIcon() {
    const b = $('#liveVoiceBtn');
    if (!b) return;
    b.setAttribute('aria-pressed', String(S.voice.enabled));
    b.replaceChildren(icon(S.voice.enabled ? 'volume' : 'mute'));
  }

  function nextPreviewMeta() {
    const s = S.session; const item = currentItem();
    if (!s || !item) return null;
    if (s.phase === 'item-rest') {
      const nextItem = s.items[s.index + 1];
      return nextItem
        ? { tag: '下一动作预告', text: `${nextItem.name} · ${doseText(nextItem)}` }
        : { tag: '即将完成', text: '准备进入训练结算' };
    }
    if (s.phase === 'rest') {
      if (s.sideRest) {
        return { tag: '换侧预告', text: `${item.name} · ${s.side === 0 ? '左侧' : '右侧'} 第 1 / ${setsOf(item)} 组` };
      }
      return { tag: '下一组预告', text: `${item.name} · 第 ${Math.min(s.setIndex + 1, setsOf(item))} / ${setsOf(item)} 组 · ${loadText(item)}` };
    }
    return null;
  }

  function renderLive() {
    const s = S.session; const item = currentItem();
    if (!s || !item) return;
    const total = setsOf(item);
    const k = KIND[item.kind] || KIND.rehab;
    const isRest = s.phase === 'rest' || s.phase === 'item-rest';

    const cat = $('#liveCatLabel');
    cat.textContent = s.cardio ? '有氧' : k.label;
    cat.className = `wkLiveCat ${s.cardio ? 'cardio' : k.cls}`;
    $('#liveStepText').textContent = s.cardio ? '有氧计时 · ≥20 秒可保存' : `${s.index + 1} / ${s.items.length} 训练进度`;

    const railPct = s.cardio
      ? Math.min(100, Math.round((s.elapsed / Math.max(60, S.cardio.target * 60)) * 100))
      : Math.round(((s.index + (s.setIndex / Math.max(1, total))) / Math.max(1, s.items.length)) * 100);
    $('#liveRailFill').style.width = `${Math.max(8, railPct)}%`;

    const pill = $('#livePhasePill');
    pill.className = `wkPhasePill ${s.paused ? 'is-paused' : isRest ? 'is-rest' : ''}`.trim();
    if (s.paused) pill.textContent = '已暂停';
    else if (s.phase === 'item-rest') pill.textContent = '动作间休息';
    else if (s.phase === 'rest') pill.textContent = s.sideRest ? `换侧休息 · 切换${s.side === 0 ? '左侧' : '右侧'}` : '组间休息';
    else if (s.cardio) pill.textContent = '有氧进行中';
    else if (item.mode === 'repeated-hold') pill.textContent = '工作中 · 保持计时';
    else if (item.mode === 'paced-reps') pill.textContent = '工作中 · 节奏计次';
    else if (item.mode === 'timed-set') pill.textContent = '工作中 · 整组计时';
    else pill.textContent = '工作中 · 手动计次';

    $('#livePlanLine').textContent = `${s.name} · 本页计时演示`;
    $('#liveActionName').textContent = item.name;
    const side = sideLabel(item);
    const watchHint = item.watchStatus === 'watch' ? ' · 观察中' : '';
    $('#liveActionSub').textContent = s.cardio
      ? `${S.cardio.type} · ${S.cardio.weight} kg · 估算 ${cardioKcal(s.elapsed / 60)} kcal`
      : `${side ? `${side} · ` : ''}第 ${Math.min(s.setIndex + 1, total)} / ${total} 组 · ${loadText(item)}${watchHint}`;

    // 休息时展示下一组/下一动作预告卡
    const nextCard = $('#liveNextCard');
    const preview = nextPreviewMeta();
    if (isRest && preview) {
      nextCard.hidden = false;
      const copy = el('div');
      copy.append(el('small', '', preview.tag), el('strong', '', preview.text));
      nextCard.replaceChildren(copy, button('补充 RPE/RIR', 'tideMiniBtn', openSetReviewSheet));
    } else {
      nextCard.hidden = true;
    }

    $('#livePrevBtn').disabled = s.index <= 0;
    $('#liveNextBtn').disabled = s.index >= s.items.length - 1;

    const pp = $('#livePlayPauseBtn');
    pp.setAttribute('aria-label', s.paused ? '继续' : '暂停');
    pp.replaceChildren(icon(s.paused ? 'play' : 'pause'));

    const showTweak = isRest || s.countdown != null || s.cardio;
    $('#liveTweakRow').hidden = !showTweak;
    $('#liveMinus15').hidden = s.cardio && !isRest;
    $('#livePlus15').hidden = s.cardio && !isRest;
    $('#cardioBoostBtn').hidden = !s.cardio;

    $('#liveCompleteBtn').replaceChildren(
      icon(isRest ? 'skip' : 'check'),
      el('span', '', isRest ? '跳过休息' : s.cardio ? '结束并校准有氧' : '快速完成本组'),
    );
    $('#liveRpeBtn').hidden = s.cardio;

    $('#livePipWin').hidden = !S.pipOpen;
    $('#livePipBtn').setAttribute('aria-pressed', String(S.pipOpen));
    syncLiveVoiceIcon();
    renderLiveClock();
  }

  function renderLiveClock() {
    const s = S.session; const item = currentItem();
    if (!s || !item) return;
    const isRest = s.phase === 'rest' || s.phase === 'item-rest';
    const stateEl = $('#liveClockState');
    const readout = $('#liveClockReadout');
    const arc = $('#liveClockArc');

    $('#liveClockElapsed').textContent = `总用时 ${fmt.clock(s.elapsed)}`;

    if (s.paused) stateEl.textContent = '已暂停';
    else if (isRest) stateEl.textContent = s.phase === 'item-rest' ? '动作间休息' : (s.sideRest ? '换侧休息' : '组间休息');
    else if (s.cardio) stateEl.textContent = `目标 ${S.cardio.target} 分钟`;
    else if (s.countdown != null) stateEl.textContent = item.mode === 'paced-reps' ? `目标 ${item.reps} 次` : '保持倒计时';
    else stateEl.textContent = '目标次数';

    if (isRest) {
      readout.classList.add('is-rest');
      readout.textContent = fmt.clock(Math.max(0, Math.ceil(s.restLeft)));
      const pct = s.restTotal > 0 ? Math.max(0, Math.min(100, (s.restLeft / s.restTotal) * 100)) : 0;
      arc.setAttribute('stroke-dashoffset', String(100 - pct));
    } else {
      readout.classList.remove('is-rest');
      if (s.cardio) {
        readout.textContent = fmt.clock(s.elapsed);
        const pct = Math.min(100, (s.elapsed / Math.max(60, S.cardio.target * 60)) * 100);
        arc.setAttribute('stroke-dashoffset', String(100 - pct));
        $('#liveActionSub').textContent = `${S.cardio.type} · ${S.cardio.weight} kg · 估算 ${cardioKcal(s.elapsed / 60)} kcal`;
      } else if (s.countdown != null) {
        readout.textContent = fmt.clock(Math.max(0, Math.ceil(s.countdown)));
        const pct = s.countdownTotal > 0 ? Math.max(0, Math.min(100, (s.countdown / s.countdownTotal) * 100)) : 0;
        arc.setAttribute('stroke-dashoffset', String(100 - pct));
      } else {
        readout.textContent = `${item.reps || '—'} 次`;
        const pct = ((s.setIndex + 1) / Math.max(1, setsOf(item))) * 100;
        arc.setAttribute('stroke-dashoffset', String(100 - pct));
      }
    }

    if (S.pipOpen) {
      $('#livePipTitle').textContent = `${item.name} · 第 ${Math.min(s.setIndex + 1, setsOf(item))}/${setsOf(item)} 组`;
      $('#livePipTime').textContent = isRest ? fmt.clock(s.restLeft) : fmt.clock(s.elapsed);
    }

    const sec = Math.floor(s.elapsed);
    if (s.barSec !== sec) { s.barSec = sec; updateSessionBar(); }
  }

  function toggleSessionPause() {
    const s = S.session;
    if (!s) return;
    s.paused = !s.paused;
    s.last = performance.now();
    if (document.documentElement.dataset.live === '1') {
      renderLive();
    } else {
      updateSessionBar();
      notify(s.paused ? '已暂停计时演示' : '已恢复计时演示');
    }
  }

  function updateSessionBar() {
    const s = S.session;
    if (!s || document.documentElement.dataset.live === '1') {
      sessionBar.hide();
      window.TideShell?.workoutDemoSession?.set(s ? {
        title: s.name,
        sub: `本页计时演示 · ${fmt.clock(s.elapsed)} · ${s.paused ? '已暂停' : '进行中'}`,
        paused: s.paused,
        pct: `${Math.round(((s.index + 1) / Math.max(1, s.items.length)) * 100)}%`,
      } : null);
      return;
    }
    const item = currentItem();
    const info = {
      title: `${s.name} · ${item ? item.name : ''}`,
      sub: `本页计时演示 · ${fmt.clock(s.elapsed)} · ${s.paused ? '已暂停' : '进行中'}`,
      pct: `${Math.round(((s.index + 1) / Math.max(1, s.items.length)) * 100)}%`,
      paused: s.paused,
    };
    window.TideShell?.workoutDemoSession?.set(info);
    sessionBar.show({
      ...info,
      onTogglePause: toggleSessionPause,
      onOpen: openLiveOverlay,
      onStop: openFinishSheet,
    });
  }

  setInterval(() => {
    const s = S.session;
    if (!s || s.paused) return;
    const now = performance.now();
    const dt = Math.min(1, (now - s.last) / 1000);
    s.last = now;
    s.elapsed += dt;
    if (s.phase === 'rest' || s.phase === 'item-rest') {
      s.restLeft -= dt;
      if (s.restLeft <= 0) endRest();
    } else if (s.countdown != null && !s.cardio) {
      s.countdown -= dt;
      if (s.countdown <= 0) {
        recordSet({});
        proceedAfterSet(currentItem());
      }
    }
    if (S.session === s) renderLiveClock();
  }, 200);

  function recordSet(values) {
    const s = S.session; const item = currentItem();
    if (!s || !item) return;
    s.entries.push({
      uid: item.uid, name: item.name, kind: item.kind,
      set: s.setIndex + 1, side: sideLabel(item),
      reps: values.reps ?? item.reps ?? null,
      load: values.load ?? loadText(item),
      rpe: values.rpe ?? item.rpe ?? null,
      rir: values.rir ?? null,
      note: values.note || '',
    });
    s.sets += 1;
  }

  function proceedAfterSet(item) {
    const s = S.session;
    if (!s || !item) return;
    const total = setsOf(item);
    if (s.setIndex + 1 < total) {
      s.setIndex += 1;
      if (item.restSec === 0) initWorkPhase();
      else startRest(item.restSec ?? 45, false, 'rest');
      return;
    }
    if (item.sideMode === 'both-sequential' && s.side === 0) {
      s.side = 1; s.setIndex = 0;
      startRest(25, true, 'rest');
      return;
    }
    s.completedItemUids.add(item.uid);
    if (s.index >= s.items.length - 1) { finishSession('完成'); return; }
    if ((item.restAfterItemSec || 0) > 0) startRest(item.restAfterItemSec, false, 'item-rest');
    else { s.index += 1; s.setIndex = 0; s.side = 0; initWorkPhase(); }
  }

  function startRest(seconds, sideRest, phase = 'rest') {
    const s = S.session;
    s.phase = phase; s.sideRest = sideRest;
    s.restLeft = Math.max(3, seconds); s.restTotal = s.restLeft;
    s.countdown = null;
    renderLive();
  }

  function endRest() {
    const s = S.session;
    if (!s) return;
    const wasItem = s.phase === 'item-rest';
    s.phase = 'work'; s.restLeft = 0; s.sideRest = false;
    if (wasItem) { s.index += 1; s.setIndex = 0; s.side = 0; }
    initWorkPhase();
  }

  function skipSet() {
    const s = S.session; const item = currentItem();
    if (!s || !item) return;
    if (s.phase === 'rest' || s.phase === 'item-rest') { endRest(); return; }
    if (s.setIndex + 1 < setsOf(item)) {
      s.setIndex += 1;
      if (item.restSec === 0) initWorkPhase();
      else startRest(item.restSec ?? 45, false, 'rest');
    } else if (s.index < s.items.length - 1) {
      s.index += 1; s.setIndex = 0; s.side = 0; initWorkPhase();
    } else {
      finishSession('结束');
    }
    notify('已跳过本组（未计入完成）');
  }

  // 按需打开的 RPE/RIR 详细反馈（既可用于记录当前组，也可在休息中补充刚完成的一组）
  function openSetReviewSheet() {
    const s = S.session; const item = currentItem();
    if (!s || !item) return;
    const isRest = s.phase === 'rest' || s.phase === 'item-rest';
    const lastEntry = isRest && s.entries.length ? s.entries.at(-1) : null;

    const unit = item.load?.u || 'bodyweight';
    const form = el('form', 'tideForm');
    const repsInp = el('input', 'tideInput');
    repsInp.type = 'number'; repsInp.min = '0'; repsInp.value = String(lastEntry?.reps ?? item.reps ?? 10);
    const loadInp = el('input', 'tideInput');
    loadInp.type = 'number'; loadInp.min = '0'; loadInp.step = unit === 'band' ? '1' : '0.5';
    loadInp.value = String(item.load?.v ?? 0);

    const g = el('div', 'tideGrid2');
    const fr = el('label', 'tideField'); fr.append('实际次数', repsInp); g.append(fr);
    if (unit !== 'bodyweight') {
      const fl = el('label', 'tideField'); fl.append(`实际负重 (${unit === 'band' ? '级' : unit})`, loadInp);
      g.append(fl);
    }

    let rpeVal = lastEntry?.rpe ?? item.rpe ?? 7;
    let rirVal = lastEntry?.rir ?? 3;
    const mkRow = (title, opts, cur, onSet) => {
      const wrap = el('div', 'tideField'); wrap.append(el('span', '', title));
      const row = el('div', 'tideChips');
      opts.forEach(([v, txt]) => {
        const b = button(txt, 'tideChip', () => {
          onSet(v);
          $$('.tideChip', row).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        });
        b.setAttribute('aria-pressed', String(cur === v));
        row.append(b);
      });
      wrap.append(row);
      return wrap;
    };

    const noteInp = el('input', 'tideInput'); noteInp.placeholder = '本组感受（可选）'; noteInp.value = lastEntry?.note || '';
    const fn = el('label', 'tideField'); fn.append('备注', noteInp);
    const save = el('button', 'primary submit', lastEntry ? '更新上一组反馈' : '记录本组并进入下一阶段'); save.type = 'submit';
    form.append(
      g,
      mkRow('主观强度 RPE', [[6, '6 轻松'], [7, '7 可控'], [8, '8 接近力竭'], [9, '9 剩 1-2'], [10, '10 力竭']], rpeVal, (v) => { rpeVal = v; }),
      mkRow('保留次数 RIR', [[4, 'RIR 4'], [3, 'RIR 3'], [2, 'RIR 2'], [1, 'RIR 1'], [0, 'RIR 0']], rirVal, (v) => { rirVal = v; }),
      fn, save,
    );

    form.onsubmit = (e) => {
      e.preventDefault();
      const loadStr = unit === 'bodyweight' ? '自重' : unit === 'band' ? `弹力带 ${loadInp.value || 1} 级` : `${loadInp.value || 0} ${unit}`;
      if (lastEntry) {
        lastEntry.reps = Number(repsInp.value || 0);
        lastEntry.load = loadStr;
        lastEntry.rpe = rpeVal;
        lastEntry.rir = rirVal;
        lastEntry.note = noteInp.value.trim();
        sheet.dismiss('已更新本组 RPE/RIR 反馈');
        return;
      }
      recordSet({ reps: Number(repsInp.value || 0), load: loadStr, rpe: rpeVal, rir: rirVal, note: noteInp.value.trim() });
      sheet.dismiss();
      proceedAfterSet(item);
      if (S.session) renderLive();
    };
    sheet.present(lastEntry ? `补充反馈 · ${lastEntry.name} 第 ${lastEntry.set} 组` : `详细反馈 · ${item.name} 第 ${s.setIndex + 1} 组`, form);
  }

  function openQueueSheet() {
    const s = S.session;
    if (!s) return;
    sheet.present(`训练队列 · ${s.items.length} 项`,
      sheet.note('点击任意动作可立即切项，总计时连续不断。'),
      ...s.items.map((item, idx) => sheet.option(
        KIND[item.kind].icon,
        `${idx + 1}. ${item.name}`,
        idx === s.index ? '当前执行中' : (s.completedItemUids.has(item.uid) ? '已完成' : doseText(item)),
        () => { s.index = idx; s.setIndex = 0; s.side = 0; sheet.dismiss(); initWorkPhase(); },
        idx === s.index,
      )),
    );
  }

  function openCardioCalibrationSheet() {
    const s = S.session;
    if (!s) return;
    const actualSec = Math.round(s.elapsed);
    const actualMin = Math.max(1, Math.round(s.elapsed / 60));
    const form = el('form', 'tideForm');
    if (actualSec < 20) form.append(sheet.note(`当前仅进行 ${actualSec} 秒，少于 20 秒的有氧记录不会被保存。`));
    const minsInp = el('input', 'tideInput'); minsInp.type = 'number'; minsInp.min = '1'; minsInp.value = String(actualMin);
    const kcalInp = el('input', 'tideInput'); kcalInp.type = 'number'; kcalInp.min = '0'; kcalInp.value = String(cardioKcal(s.elapsed / 60));
    const g = el('div', 'tideGrid2');
    const fm = el('label', 'tideField'); fm.append('校准时长 (分钟)', minsInp);
    const fk = el('label', 'tideField'); fk.append('热量 (kcal，可修正)', kcalInp);
    g.append(fm, fk);
    const save = el('button', 'primary submit', '保存有氧记录'); save.type = 'submit';
    form.append(g, save);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (s.elapsed < 20) { notify('有氧时间低于 20 秒，无法保存记录'); return; }
      await sheet.dismiss();
      finishSession('完成', { minutes: Number(minsInp.value || actualMin), kcal: Number(kcalInp.value || 0) });
    };
    sheet.present('校准有氧记录', form, button('放弃本次有氧', 'more', () => {
      S.session = null; S.pipOpen = false;
      document.documentElement.dataset.live = '0';
      $('#liveOverlay').hidden = true;
      sessionBar.hide();
      sheet.dismiss('已放弃本次有氧');
      renderAll();
    }));
  }

  function openFinishSheet() {
    const s = S.session;
    if (!s) return;
    sheet.present('结束本次训练？',
      sheet.note(`已完成 ${s.sets} 组，用时 ${fmt.clock(s.elapsed)}。仅全部做完组数的动作会被标记为「已完成」。`),
      sheet.action('结束并进入结算', async () => { await sheet.dismiss(); finishSession('结束'); }),
      button('继续训练', 'more', () => sheet.dismiss()),
      button('放弃且不记录', 'more', () => {
        S.session = null; S.pipOpen = false;
        document.documentElement.dataset.live = '0';
        $('#liveOverlay').hidden = true;
        sessionBar.hide();
        sheet.dismiss('已放弃训练，未写入记录');
        renderAll();
      }),
    );
  }

  function finishSession(reason, override = null) {
    const s = S.session;
    if (!s) return;
    s.completedItemUids.forEach((id) => S.done.add(id));
    if (s.cardio && reason === '完成' && s.items[0]) S.done.add(s.items[0].uid);

    const minutes = override?.minutes ?? Math.max(1, Math.round(s.elapsed / 60));
    S.last = {
      name: s.name, minutes, sets: s.sets, entries: s.entries.slice(),
      completedCount: s.cardio ? 1 : s.completedItemUids.size,
      totalCount: s.items.length, kind: s.kind, reason, kcal: override?.kcal ?? null,
    };
    S.session = null; S.pipOpen = false; S.journalPending = false;
    document.documentElement.dataset.live = '0';
    $('#liveOverlay').hidden = true;
    sessionBar.hide();
    window.TideShell?.workoutDemoSession?.set(null);
    renderAll();
    openSummarySheet();
  }

  function openSummarySheet() {
    const last = S.last;
    if (!last) return;
    const form = el('form', 'tideForm');
    const volume = last.entries.reduce((sum, e) => {
      const m = /^(\d+(?:\.\d+)?)\s*kg$/.exec(e.load || '');
      return sum + (m ? Number(m[1]) : 0) * (e.reps || 0);
    }, 0);
    const statLine = last.kcal != null
      ? `${last.minutes} 分钟 · ${last.kcal} kcal · 有氧校准完成`
      : `${last.minutes} 分钟 · 完成 ${last.completedCount}/${last.totalCount} 项 · ${last.sets} 组 · ${(volume / 1000).toFixed(1)} 吨`;
    form.append(el('p', 'excerpt', `${last.name}：${statLine}`));

    let rpeVal = 7; let painVal = S.feel.pain;
    const rpeRow = el('div', 'tideChips');
    [6, 7, 8, 9, 10].forEach((v) => {
      const b = button(`RPE ${v}`, 'tideChip', () => { rpeVal = v; $$('.tideChip', rpeRow).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); });
      b.setAttribute('aria-pressed', String(v === rpeVal));
      rpeRow.append(b);
    });
    const painRow = el('div', 'tideChips');
    [0, 1, 2, 3, 4, 5].forEach((v) => {
      const b = button(`${v} 分`, 'tideChip', () => { painVal = v; $$('.tideChip', painRow).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); });
      b.setAttribute('aria-pressed', String(v === painVal));
      painRow.append(b);
    });
    const fr = el('div', 'tideField'); fr.append(el('span', '', '训练后主观强度'), rpeRow);
    const fp = el('div', 'tideField'); fp.append(el('span', '', '训练后疼痛反馈'), painRow);
    const noteInp = el('textarea', 'tideTextarea'); noteInp.placeholder = '备注（可选）';
    const fn = el('label', 'tideField'); fn.append('备注', noteInp);
    const save = el('button', 'primary submit', '保存至训练历史（演示）'); save.type = 'submit';
    form.append(fr, fp, fn, save);

    form.onsubmit = (e) => {
      e.preventDefault();
      S.feel.pain = painVal;
      HISTORY.unshift({
        when: `今天 ${new Date().toTimeString().slice(0, 5)}`,
        name: last.name,
        kind: last.kind === 'cardio' ? 'cardio' : (S.mode === 'stretch' || S.plan.id === 'recovery' ? 'stretch' : 'rehab'),
        meta: last.kcal != null ? `${last.minutes} 分钟 · ${last.kcal} kcal` : `${last.minutes} 分钟 · ${last.sets} 组 · RPE ${rpeVal}`,
      });
      sheet.dismiss('已保存至本页训练历史（演示）');
      renderAll();
    };
    sheet.present(last.reason === '完成' ? '训练结算 · 已完成' : '训练结算 · 已结束', form,
      button('围绕本次训练问 AI 教练', 'frost', () => {
        window.TideShell?.coachHandoff?.set({
          source: 'workout',
          returnUrl: 'workout.html',
          returnLabel: '返回训练',
          topic: `训练结算 · ${last.name}`,
          dateStart: '2026-12-14',
          dateEnd: '2026-12-14',
          contexts: { diet: false, training: true, weight: false, goal: true },
          summary: `${last.name}（${last.reason}）：${statLine}，RPE ${rpeVal}，疼痛 ${painVal}/10`,
          prompt: `我刚完成「${last.name}」（${statLine}，主观强度 RPE ${rpeVal}，疼痛反馈 ${painVal}/10），请帮我复盘这次训练与后续恢复建议。`,
        });
        location.href = 'coach.html?from=workout&date=2026-12-14';
      }),
      button('再来一组', 'more', () => {
        const scope = getActiveScope();
        sheet.dismiss();
        startSession(scope.items, { name: scope.title, kind: scope.kind, forceRestart: true });
      }),
    );
  }

  /* ================= 8. 事件绑定 ================= */

  function wire() {
    $$('#modeSegment button').forEach((b) => {
      b.onclick = () => { S.mode = b.dataset.mode; renderAll(); };
    });
    $$('#libSegment button').forEach((b) => {
      b.onclick = () => { S.libSeg = b.dataset.libseg; S.libGear = 'all'; renderLibrary(); };
    });
    $('#libSearch').oninput = (e) => { S.libQuery = e.target.value; renderLibrary(); };

    $('#prepareBtn').onclick = openPrepareSheet;
    $('#planSwitchBtn').onclick = openPlanSheet;
    $('#planProgressBtn').onclick = () => $('#modeWorkArea')?.scrollIntoView({ behavior: 'smooth' });
    $('#planRxBtn').onclick = openSourceSheet;
    $('#newActionBtn').onclick = openNewActionSheet;
    $('#libAllBtn').onclick = openFullLibrarySheet;
    $('#manualLogBtn').onclick = openManualSheet;
    $('#historyAllBtn').onclick = openHistorySheet;
    $('#principleBtn').onclick = openSourceSheet;
    $('#workoutFab').onclick = openFabSheet;

    $('#startWorkoutBtn').onclick = () => {
      if (S.session) { openLiveOverlay(); return; }
      const scope = getActiveScope();
      if (!scope.items.length) { openAddSheet(); return; }
      const allDone = scope.items.every((i) => S.done.has(i.uid));
      startSession(scope.items, { name: scope.title, kind: scope.kind, forceRestart: allDone || S.mode === 'cardio' || S.mode === 'stretch' });
    };

    $('#secondaryHeroBtn').onclick = () => {
      if (S.mode === 'strength') openManualSheet();
      else if (S.mode === 'rehab') openSourceSheet();
      else openPrepareSheet();
    };

    $('#liveMinBtn').onclick = minimizeLiveOverlay;
    $('#liveQueueBtn').onclick = openQueueSheet;
    $('#livePipBtn').onclick = () => { S.pipOpen = !S.pipOpen; renderLive(); };
    $('#livePipClose').onclick = () => { S.pipOpen = false; renderLive(); };
    $('#liveVoiceBtn').onclick = openVoiceSheet;
    $('#livePlayPauseBtn').onclick = toggleSessionPause;
    $('#livePrevBtn').onclick = () => {
      if (!S.session || S.session.index <= 0) return;
      S.session.index -= 1; S.session.setIndex = 0; S.session.side = 0;
      initWorkPhase();
    };
    $('#liveNextBtn').onclick = () => {
      if (!S.session || S.session.index >= S.session.items.length - 1) return;
      S.session.index += 1; S.session.setIndex = 0; S.session.side = 0;
      initWorkPhase();
    };
    $('#liveMinus15').onclick = () => adjustClock(-15);
    $('#livePlus15').onclick = () => adjustClock(15);
    $('#cardioBoostBtn').onclick = () => {
      if (!S.session?.cardio) return;
      S.session.elapsed += 30;
      renderLiveClock();
      notify('演示加速 +30 秒');
    };
    $('#liveCompleteBtn').onclick = () => {
      const s = S.session; const item = currentItem();
      if (!s || !item) return;
      if (s.phase === 'rest' || s.phase === 'item-rest') { endRest(); return; }
      if (s.cardio) { openCardioCalibrationSheet(); return; }
      // 快速完成本组：记录目标剂量后直接推进休息/换侧/下一项
      recordSet({});
      proceedAfterSet(item);
      if (S.session) notify(`已快速完成第 ${s.entries.at(-1).set} 组（可点 RPE/RIR 补充）`);
    };
    $('#liveRpeBtn').onclick = openSetReviewSheet;
    $('#liveEndBtn').onclick = openFinishSheet;
    $('#liveSkipBtn').onclick = skipSet;
    $('#liveDetailBtn').onclick = () => { const item = currentItem(); if (item) openActionSheet(item, { from: 'live' }); };
  }

  function adjustClock(delta) {
    const s = S.session;
    if (!s) return;
    if (s.phase === 'rest' || s.phase === 'item-rest') {
      s.restLeft = Math.max(3, s.restLeft + delta);
      s.restTotal = Math.max(s.restTotal, s.restLeft);
    } else if (s.countdown != null) {
      s.countdown = Math.max(3, s.countdown + delta);
      s.countdownTotal = Math.max(s.countdownTotal, s.countdown);
    }
    renderLiveClock();
  }

  wire();
  renderAll();
})();
