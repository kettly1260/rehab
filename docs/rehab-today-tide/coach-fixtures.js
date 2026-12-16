/* Tide AI Coach 演示基线数据与静态契约（不读取或写入任何生产存储）
   所有常量（MAX_ATTACHMENTS / MAX_TEXT_CHARS / MAX_TOTAL_TEXT_CHARS / MAX_VERSIONS）对齐生产代码。 */
(() => {
  'use strict';

  const TODAY = '2026-12-14';
  const MAX_ATTACHMENTS = 4;
  const MAX_TEXT_CHARS = 50000;
  const MAX_TOTAL_TEXT_CHARS = 90000;
  const MAX_VERSIONS = 10;
  const LONG_REPLY_THRESHOLD = 1500; // 原型折叠阈值（生产为 12000，见 COACH_DESIGN.md）
  const BUDGET_SMALL = 8000;
  const BUDGET_STANDARD = 18000;

  /* ---------- 1. 多供应商与模型能力矩阵（匹配 ai-routing-pure.mjs / ai-reasoning-pure.mjs） ---------- */

  const PROVIDERS = [
    { id: 'prof-claude', name: 'Anthropic 连接', provider: 'claude', configured: true, note: '主力长文分析与康复综合推理' },
    { id: 'prof-openai', name: 'OpenAI 主连接', provider: 'openai', configured: true, note: '视觉识图与通用问答' },
    { id: 'prof-gemini', name: 'Google Gemini 连接', provider: 'gemini', configured: true, note: '多模态与思维等级控制' },
    { id: 'prof-local', name: '本地中转 / Ollama', provider: 'openai', configured: true, smallBudget: true, note: '本地 8,000 字符通道预算（适合轻量测试）' },
    { id: 'prof-deepseek', name: 'DeepSeek 官方（未配置凭据）', provider: 'openai', configured: false, missingReason: '未配置 API Key，请在「我的 → AI 设置」补全', note: '演示未配置凭据状态' },
  ];

  const MODELS = [
    {
      profileId: 'prof-claude',
      profileName: 'Anthropic 连接',
      provider: 'claude',
      modelId: 'claude-3-7-sonnet',
      displayName: 'Claude 3.7 Sonnet',
      mark: 'C',
      capabilities: { vision: true, reasoning: true },
      paramStyle: 'claude-budget',
      levels: ['low', 'medium', 'high', 'max'],
      supportsCustomBudget: true,
      contextBudget: BUDGET_STANDARD,
      sizeTier: 'flagship',
      pricing: { inUsdPer1kTok: 0.003, outUsdPer1kTok: 0.015 },
      configured: true,
    },
    {
      profileId: 'prof-claude',
      profileName: 'Anthropic 连接',
      provider: 'claude',
      modelId: 'claude-3-5-haiku',
      displayName: 'Claude 3.5 Haiku',
      mark: 'C',
      capabilities: { vision: true, reasoning: false },
      paramStyle: 'none',
      levels: [],
      supportsCustomBudget: false,
      contextBudget: BUDGET_STANDARD,
      sizeTier: 'fast',
      pricing: { inUsdPer1kTok: 0.0008, outUsdPer1kTok: 0.004 },
      configured: true,
    },
    {
      profileId: 'prof-openai',
      profileName: 'OpenAI 主连接',
      provider: 'openai',
      modelId: 'gpt-4o',
      displayName: 'GPT-4o',
      mark: 'O',
      capabilities: { vision: true, reasoning: false },
      paramStyle: 'none',
      levels: [],
      supportsCustomBudget: false,
      contextBudget: BUDGET_STANDARD,
      sizeTier: 'flagship',
      pricing: { inUsdPer1kTok: 0.005, outUsdPer1kTok: 0.015 },
      configured: true,
    },
    {
      profileId: 'prof-openai',
      profileName: 'OpenAI 主连接',
      provider: 'openai',
      modelId: 'o3-mini',
      displayName: 'o3-mini',
      mark: 'O',
      capabilities: { vision: false, reasoning: true },
      paramStyle: 'effort',
      levels: ['low', 'medium', 'high'],
      supportsCustomBudget: false,
      contextBudget: BUDGET_STANDARD,
      sizeTier: 'reasoning',
      pricing: { inUsdPer1kTok: 0.0011, outUsdPer1kTok: 0.0044 },
      configured: true,
    },
    {
      profileId: 'prof-openai',
      profileName: 'OpenAI 主连接',
      provider: 'openai',
      modelId: 'gpt-4o-mini',
      displayName: 'GPT-4o mini',
      mark: 'O',
      capabilities: { vision: true, reasoning: false },
      paramStyle: 'none',
      levels: [],
      supportsCustomBudget: false,
      contextBudget: BUDGET_STANDARD,
      sizeTier: 'fast',
      pricing: { inUsdPer1kTok: 0.00015, outUsdPer1kTok: 0.0006 },
      configured: true,
    },
    {
      profileId: 'prof-gemini',
      profileName: 'Google Gemini 连接',
      provider: 'gemini',
      modelId: 'gemini-3-pro',
      displayName: 'Gemini 3 Pro',
      mark: 'G',
      capabilities: { vision: true, reasoning: true },
      paramStyle: 'gemini-level',
      levels: ['minimal', 'low', 'medium', 'high'],
      supportsCustomBudget: false,
      contextBudget: BUDGET_STANDARD,
      sizeTier: 'flagship',
      pricing: { inUsdPer1kTok: 0.0035, outUsdPer1kTok: 0.0105 },
      configured: true,
    },
    {
      profileId: 'prof-gemini',
      profileName: 'Google Gemini 连接',
      provider: 'gemini',
      modelId: 'gemini-2.5-flash',
      displayName: 'Gemini 2.5 Flash',
      mark: 'G',
      capabilities: { vision: true, reasoning: true },
      paramStyle: 'gemini-budget',
      levels: ['none', 'low', 'medium', 'high', 'max'],
      supportsCustomBudget: true,
      contextBudget: BUDGET_STANDARD,
      sizeTier: 'fast',
      pricing: { inUsdPer1kTok: 0.00035, outUsdPer1kTok: 0.0007 },
      configured: true,
    },
    {
      profileId: 'prof-local',
      profileName: '本地中转 / Ollama',
      provider: 'openai',
      modelId: 'qwen2.5-14b-local',
      displayName: 'Qwen 2.5 14B (本地)',
      mark: 'Q',
      capabilities: { vision: false, reasoning: true },
      paramStyle: 'enable-thinking',
      levels: ['on'],
      supportsCustomBudget: false,
      contextBudget: BUDGET_SMALL,
      sizeTier: 'local-14b',
      pricing: { inUsdPer1kTok: 0, outUsdPer1kTok: 0 },
      configured: true,
    },
    {
      profileId: 'prof-deepseek',
      profileName: 'DeepSeek 官方（未配置凭据）',
      provider: 'openai',
      modelId: 'deepseek-reasoner',
      displayName: 'DeepSeek R1 (未配置)',
      mark: 'D',
      capabilities: { vision: false, reasoning: true },
      paramStyle: 'enable-thinking',
      levels: ['on'],
      supportsCustomBudget: false,
      contextBudget: BUDGET_STANDARD,
      sizeTier: 'reasoning',
      pricing: { inUsdPer1kTok: 0.00055, outUsdPer1kTok: 0.0022 },
      configured: false,
      disabled: true,
      missingReason: '未配置 API Key',
    },
  ];

  const DEFAULT_TASK_ROUTES = {
    'advice.chat': {
      primary: { profileId: 'prof-claude', modelId: 'claude-3-7-sonnet' },
      reasoningDepth: 'medium',
      fallbackMode: 'manual',
      fallbacks: [
        { profileId: 'prof-openai', modelId: 'gpt-4o' },
        { profileId: 'prof-gemini', modelId: 'gemini-3-pro' },
      ],
    },
    'advice.vision': {
      primary: { profileId: 'prof-openai', modelId: 'gpt-4o' },
      reasoningDepth: 'auto',
      fallbackMode: 'manual',
      fallbacks: [
        { profileId: 'prof-gemini', modelId: 'gemini-3-pro' },
      ],
    },
  };

  /* ---------- 2. 提示词模板与长期偏好（匹配 ai-templates.js） ---------- */

  const PROMPT_TEMPLATES = [
    {
      id: 'tpl-custom',
      name: '自由对话',
      scenario: 'custom',
      summary: '结合本次提问与启用维度直接回复，不强加特定目标倾向。',
      system: '你是训练、康复与营养健康顾问，所有结论需严格基于已记录事实与有效处方。',
    },
    {
      id: 'tpl-rehab',
      name: '康复护膝',
      scenario: 'rehab',
      summary: '优先核查最新康复师处方 R8、痛感反馈与停止/观察边界。',
      system: '你是康复训练顾问，必须优先遵守最新有效康复处方，缺失剂量保持待确认。',
    },
    {
      id: 'tpl-weight-loss',
      name: '减脂营养',
      scenario: 'weight-loss',
      summary: '聚焦每日热量预算、蛋白质达标与平台期排查。',
      system: '你是训练与营养健康顾问，输出可执行且克制的减脂饮食与训练调整建议。',
    },
    {
      id: 'tpl-muscle-gain',
      name: '增肌力量',
      scenario: 'muscle-gain',
      summary: '聚焦蛋白盈余、力量容量与 PR 渐进负荷。',
      system: '你是力量与营养顾问，平衡增肌容量与关节恢复。',
    },
  ];

  const DEFAULT_PROMPT_PREFS = {
    tone: 'coach',
    length: 'standard',
    focus: ['training', 'diet', 'weight'],
    suggestionCount: 2,
    customNote: '优先遵守最新康复师处方 R8；不要建议停做动作或编造缺失剂量。',
  };

  /* ---------- 3. 多目标健康档案、处方 R8 与历史数据（对齐 Records & Workout） ---------- */

  const REHAB_WEEKS = [
    {
      version: 'R8',
      isLatestActive: true,
      weekStart: '2026-12-09',
      clinician: '陈理疗师 · 运动康复门诊',
      note: '最新有效处方：允许坐姿伸膝屈伸至 45–60°（取代旧版 R7 ≤30° 限制）；侧卧抬腿维持观察；单脚跳明确停做。',
      actions: [
        { name: '坐姿末端伸膝', status: 'active', label: '生效中', spec: '3 组 × 12 次 · 屈膝 45–60°', painLimit: '≤ 3/10' },
        { name: '侧卧髋外展抬腿', status: 'watch', label: '观察中（不阻断）', spec: '2 组 × 10 次 · 暂不加阻', painLimit: '≤ 3/10' },
        { name: '台阶控制上步', status: 'missing_dose', label: '缺失剂量待确认', spec: '剂量未录入（AI 不可凭空补全）', painLimit: '≤ 2/10' },
        { name: '单脚落地跳', status: 'stopped', label: '已明确停做', spec: '禁止执行（不可由 AI 解除）', painLimit: '0/10' },
      ],
    },
    {
      version: 'R7',
      isLatestActive: false,
      weekStart: '2026-11-25',
      clinician: '陈理疗师 · 历史处方（已由 R8 覆盖）',
      note: '旧版限制：坐姿伸膝限制在 ≤30°，现已被 2026-12-09 的 R8 处方更新。',
      actions: [
        { name: '坐姿末端伸膝', status: 'superseded', label: '已被 R8 更新', spec: '旧限 ≤30°（已过时）', painLimit: '≤ 2/10' },
      ],
    },
  ];

  const HEALTH_DATASETS = {
    multi: {
      id: 'multi',
      label: '多目标（康复 + 力量 + 减脂）',
      goalType: 'multi',
      profile: {
        name: '林夏',
        gender: 'female',
        age: 29,
        heightCm: 165,
        targetWeightKg: 61.0,
        dailyKcal: 1800,
        dailyPro: 115,
        conditions: [{ type: 'injury', label: '右膝髌股关节负荷敏感', severity: '轻中度', bodyPart: '右膝', avoid: ['单脚落地跳'] }],
        equipment: ['弹力带', '哑铃', '瑜伽垫'],
      },
      foods: [
        { id: 'fd-1', date: '2026-12-14', meal: '早餐', name: '全麦吐司 + 水煮蛋 2 个 + 黑咖啡', cal: 380, pro: 21, carb: 42, fat: 12 },
        { id: 'fd-2', date: '2026-12-14', meal: '午餐', name: '杂粮饭鸡胸便当（去皮鸡腿替换）', cal: 540, pro: 38, carb: 62, fat: 14 },
        { id: 'fd-3', date: '2026-12-14', meal: '加餐', name: '无糖酸奶 + 蓝莓', cal: 135, pro: 11, carb: 16, fat: 3 },
        { id: 'fd-4', date: '2026-12-12', meal: '晚餐', name: '清蒸鳕鱼 + 西兰花 + 玉米半根', cal: 460, pro: 36, carb: 38, fat: 14 },
        { id: 'fd-5', date: '2026-12-10', meal: '午餐', name: '香煎三文鱼配藜麦碗', cal: 590, pro: 41, carb: 48, fat: 24 },
        { id: 'fd-6', date: '2026-12-08', meal: '晚餐', name: '牛肉荞麦面（少油）', cal: 520, pro: 32, carb: 64, fat: 12 },
      ],
      history: [
        { id: 'wk-1', date: '2026-12-14', name: '右膝稳定性唤醒 + 臀中肌激活', kind: 'rehab', durationMin: 26, rpe: 6.5, painScore: 2, painPart: '右膝前侧', note: '侧卧抬腿第 2 组微酸，控制在限痛内' },
        { id: 'wk-2', date: '2026-12-12', name: '上肢推拉力量训练', kind: 'strength', durationMin: 38, rpe: 8.2, painScore: 0, note: '哑铃卧推 PR 14kg × 10 次' },
        { id: 'wk-3', date: '2026-12-10', name: 'R8 康复 + 室内单车 20 分钟', kind: 'rehab', durationMin: 42, rpe: 7.0, painScore: 4, painPart: '右膝髌周', manualStop: true, stopReason: '下台阶测试第 2 组后膝前温热，按边界主动中止', note: '关键疼痛/中止记录' },
        { id: 'wk-4', date: '2026-12-06', name: '主动恢复拉伸', kind: 'stretch', durationMin: 18, rpe: 4.5, painScore: 1, note: '股四头肌与髂胫束放松' },
        { id: 'wk-5', date: '2026-11-28', name: '下肢控制训练（旧 R7 期间）', kind: 'rehab', durationMin: 24, rpe: 7.5, painScore: 3, note: '当时遵照 R7 ≤30°' },
      ],
      weights: [
        { id: 'wt-1', date: '2026-12-14', weight: 64.2 },
        { id: 'wt-2', date: '2026-12-12', weight: 64.4 },
        { id: 'wt-3', date: '2026-12-10', weight: 64.5 },
        { id: 'wt-4', date: '2026-12-07', weight: 64.7 },
        { id: 'wt-5', date: '2026-11-30', weight: 65.1 },
        { id: 'wt-6', date: '2026-11-20', weight: 65.6 },
      ],
      dailyPlans: [
        { id: 'dp-1', date: '2026-12-14', name: '今日康复与有氧', items: [{ name: '坐姿末端伸膝', status: 'done' }, { name: '侧卧髋外展抬腿', status: 'done' }, { name: '功率车低阻 20 分', status: 'pending' }] },
        { id: 'dp-2', date: '2026-12-12', name: '上肢力量日', items: [{ name: '哑铃卧推', status: 'done' }, { name: '单臂划船', status: 'done' }] },
        { id: 'dp-3', date: '2026-12-10', name: '右膝阶梯控制日', items: [{ name: '台阶控制上步', manualStop: true, feedback: { painScore: 4, painPart: '右膝', noIncrease: true } }] },
      ],
      futurePlans: [
        { id: 'fp-1', date: '2026-12-15', name: '上肢推拉 + 核心稳定（明日计划）', items: [{ name: '弹力带划船' }, { name: '死虫式' }] },
        { id: 'fp-2', date: '2026-12-16', name: '右膝康复巩固（周三计划）', items: [{ name: '坐姿末端伸膝' }, { name: '靠墙静蹲' }] },
      ],
      reports: [
        { id: 'rep-w50', kind: 'weekly', periodKey: '2026-W50', periodStart: '2026-12-07', periodEnd: '2026-12-13', versionId: 'v2', summary: '本周 4 次训练累计 118 分钟，疼痛均值 2.0/10，体重缓降 0.5 kg。' },
      ],
      rehabWeeks: REHAB_WEEKS,
      routines: [
        { id: 'rt-1', name: '右膝早晨温和唤醒（15 分钟）', tags: ['康复', 'R8'], actions: [{ name: '坐姿末端伸膝', sets: 3, reps: 12 }, { name: '侧卧髋外展抬腿', sets: 2, reps: 10 }] },
      ],
    },
    rehab: {
      id: 'rehab',
      label: '纯康复目标（非减脂）',
      goalType: 'rehab',
      profile: {
        name: '林夏',
        gender: 'female',
        age: 29,
        heightCm: 165,
        targetWeightKg: null,
        dailyKcal: 2000,
        dailyPro: 105,
        conditions: [{ type: 'injury', label: '右膝髌股关节负荷敏感', severity: '轻中度', bodyPart: '右膝', avoid: ['单脚落地跳'] }],
        equipment: ['弹力带', '瑜伽垫'],
      },
      foods: [
        { id: 'fd-r1', date: '2026-12-14', meal: '早餐', name: '燕麦牛奶粥 + 鸡蛋', cal: 410, pro: 22, carb: 54, fat: 11 },
        { id: 'fd-r2', date: '2026-12-14', meal: '午餐', name: '清炖牛腩配米饭', cal: 640, pro: 39, carb: 68, fat: 18 },
      ],
      history: [
        { id: 'wk-r1', date: '2026-12-14', name: '右膝稳定性唤醒', kind: 'rehab', durationMin: 24, rpe: 6.0, painScore: 2, painPart: '右膝', note: '按 R8 处方完成' },
        { id: 'wk-r2', date: '2026-12-10', name: '右膝阶梯测试', kind: 'rehab', durationMin: 20, rpe: 7.0, painScore: 4, painPart: '右膝', manualStop: true, stopReason: '膝前微热主动停止' },
      ],
      weights: [
        { id: 'wt-r1', date: '2026-12-14', weight: 64.2 },
      ],
      dailyPlans: [
        { id: 'dp-r1', date: '2026-12-14', name: '右膝 R8 康复日', items: [{ name: '坐姿末端伸膝', status: 'done' }, { name: '侧卧髋外展抬腿', status: 'pending' }] },
      ],
      futurePlans: [],
      reports: [],
      rehabWeeks: REHAB_WEEKS,
      routines: [],
    },
    gain: {
      id: 'gain',
      label: '增肌目标（兼顾护膝）',
      goalType: 'gain',
      profile: {
        name: '林夏',
        gender: 'female',
        age: 29,
        heightCm: 165,
        targetWeightKg: 66.0,
        dailyKcal: 2350,
        dailyPro: 132,
        conditions: [{ type: 'injury', label: '右膝保护期', severity: '轻度', bodyPart: '右膝', avoid: ['单脚落地跳'] }],
        equipment: ['哑铃', '杠铃', '弹力带'],
      },
      foods: [
        { id: 'fd-g1', date: '2026-12-14', meal: '早餐', name: '香蕉花生酱吐司 + 乳清蛋白', cal: 520, pro: 34, carb: 64, fat: 14 },
        { id: 'fd-g2', date: '2026-12-14', meal: '午餐', name: '黑椒牛排意面 + 沙拉', cal: 760, pro: 45, carb: 82, fat: 24 },
      ],
      history: [
        { id: 'wk-g1', date: '2026-12-14', name: '上肢推拉增肌日', kind: 'strength', durationMin: 46, rpe: 8.0, painScore: 0, note: '推举与划船渐进加片' },
      ],
      weights: [
        { id: 'wt-g1', date: '2026-12-14', weight: 64.2 },
        { id: 'wt-g2', date: '2026-12-01', weight: 63.8 },
      ],
      dailyPlans: [
        { id: 'dp-g1', date: '2026-12-14', name: '上肢肌肥大 + 护膝辅助', items: [{ name: '哑铃推举', status: 'done' }, { name: '坐姿划船', status: 'done' }] },
      ],
      futurePlans: [],
      reports: [],
      rehabWeeks: REHAB_WEEKS,
      routines: [],
    },
    unset: {
      id: 'unset',
      label: '未设目标（通用健康记录）',
      goalType: 'unset',
      profile: {
        name: '林夏',
        gender: 'female',
        age: 29,
        heightCm: null,
        targetWeightKg: null,
        dailyKcal: null,
        dailyPro: null,
        conditions: [],
        equipment: [],
      },
      foods: [
        { id: 'fd-u1', date: '2026-12-14', meal: '午餐', name: '番茄鸡蛋面', cal: 460, pro: 18, carb: 68, fat: 12 },
      ],
      history: [
        { id: 'wk-u1', date: '2026-12-13', name: '晚间户外快走', kind: 'cardio', durationMin: 32, rpe: 5.5, painScore: null, note: '散步节奏舒适' },
      ],
      weights: [
        { id: 'wt-u1', date: '2026-12-14', weight: 64.2 },
      ],
      dailyPlans: [],
      futurePlans: [],
      reports: [],
      rehabWeeks: [],
      routines: [],
    },
    'empty-data': {
      id: 'empty-data',
      label: '空白健康档案（无任何记录）',
      goalType: 'unset',
      profile: { name: '新用户', gender: '', age: null, heightCm: null, targetWeightKg: null, dailyKcal: null, dailyPro: null, conditions: [], equipment: [] },
      foods: [],
      history: [],
      weights: [],
      dailyPlans: [],
      futurePlans: [],
      reports: [],
      rehabWeeks: [],
      routines: [],
    },
  };

  /* ---------- 4. 演示附件工厂（纯本地虚构数据，不发起上传） ---------- */

  function svgDataUrl(bg, fg, title, subtitle) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420"><rect width="640" height="420" rx="24" fill="${bg}"/><circle cx="190" cy="210" r="105" fill="${fg}" opacity="0.18"/><rect x="330" y="108" width="230" height="24" rx="12" fill="${fg}" opacity="0.28"/><rect x="330" y="152" width="180" height="18" rx="9" fill="${fg}" opacity="0.2"/><rect x="330" y="190" width="210" height="18" rx="9" fill="${fg}" opacity="0.14"/><text x="48" y="356" font-family="sans-serif" font-size="26" font-weight="700" fill="${fg}">${title}</text><text x="48" y="388" font-family="sans-serif" font-size="16" fill="${fg}" opacity="0.78">${subtitle}</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  const DEMO_ATTACHMENTS = [
    {
      presetId: 'img-bento',
      kind: 'image',
      label: '图片',
      name: 'lunch-bento-demo.png',
      mime: 'image/png',
      size: 184320,
      readable: true,
      thumb: svgDataUrl('#e4eacb', '#185944', '午餐餐盒演示图', '鸡胸 · 杂粮饭 · 西兰花（虚构示例）'),
      previewNote: '演示图片（本地 SVG 数据，未上传至外部服务器）',
    },
    {
      presetId: 'img-knee',
      kind: 'image',
      label: '图片',
      name: 'knee-posture-demo.png',
      mime: 'image/png',
      size: 215040,
      readable: true,
      thumb: svgDataUrl('#f0e2cb', '#a25233', '末端伸膝角度自拍', '演示屈膝 45–60° 姿势检查'),
      previewNote: '演示图片（本地 SVG 数据，未上传至外部服务器）',
    },
    {
      presetId: 'txt-notes',
      kind: 'text',
      label: '文本',
      name: 'rehab-session-notes.md',
      mime: 'text/markdown',
      size: 1240,
      readable: true,
      truncated: false,
      omitted: 0,
      textPreview: '# 12 月第 2 周右膝感受记录\n- 坐姿末端伸膝：45–60° 无弹响，疼痛 1/10\n- 侧卧髋外展：第 2 组臀中肌微酸，无膝痛',
    },
    {
      presetId: 'txt-huge',
      kind: 'text',
      label: 'CSV',
      name: 'diet-full-export-64k.csv',
      mime: 'text/csv',
      size: 65536,
      readable: true,
      truncated: true,
      omitted: 14200,
      charCount: 64200,
      sentChars: MAX_TEXT_CHARS,
      textPreview: 'date,meal,name,kcal,pro_g\n2026-12-14,早餐,全麦吐司+水煮蛋,380,21\n...（总计 64,200 字符，按单文件上限 50,000 字符截断，省略 14,200 字符）',
    },
    {
      presetId: 'doc-pdf',
      kind: 'document',
      label: 'PDF',
      name: 'knee-mri-report.pdf',
      mime: 'application/pdf',
      size: 842100,
      readable: false,
      metaOnly: true,
      reason: '当前版本暂不解析 PDF 正文，仅向模型发送文件名、类型与大小元信息。',
    },
    {
      presetId: 'doc-unsupported',
      kind: 'unsupported',
      label: 'ZIP',
      name: 'raw-sensor-archive.zip',
      mime: 'application/zip',
      size: 1520000,
      readable: false,
      metaOnly: false,
      reason: '当前版本暂不支持解析该文件类型。',
    },
  ];

  /* ---------- 5. 联网证据样本与初始对话历史（涵盖今日/7天/30天/冷历史） ---------- */

  const LONG_ANALYSIS_TEXT = [
    '## 一、本周康复与多目标训练综合评估（AI 模拟分析）',
    '',
    '结合你近期的训练记录、饮食日志以及 2026-12-09 更新的 **R8 康复处方**，当前整体处于「负荷可控、局部组织仍在适应期」的状态：',
    '',
    '> **处方边界提醒（R8 最高优先级）**：坐姿末端伸膝已放宽至 `45–60°`（覆盖旧版 `R7 ≤30°`）；侧卧髋外展抬腿为 **观察中（不阻断执行，痛感 ≤3/10 可继续）**；`台阶控制上步` **缺失剂量（保持待确认，不可由 AI 凭空补全）**；`单脚落地跳` **明确停做**。',
    '',
    '### 二、两种下周恢复策略对比',
    '',
    '| 评估维度 | 方案 A：稳态护膝维持 | 方案 B：小幅容量微增 | 结论 |',
    '|---|---|---|---|',
    '| 右膝关节风险 | 极低（疼痛预期 ≤2/10） | 中低（需密切看次日晨起） | 方案 A 更优 |',
    '| 减脂热量消耗 | 维持 1,800 kcal 目标 | 周均多消耗 ~180 kcal | 方案 B 略优 |',
    '| 处方 R8 贴合度 | 完全贴合不越线 | 需确认台阶剂量 | 方案 A 首选 |',
    '| 上肢力量保持 | 维持每周 2 次推拉 | 维持每周 2 次推拉 | 方案 A 推荐 |',
    '',
    '### 三、今日核心营养与训练核对',
    '',
    '| 指标项 | 当前已记录 |',
    '|---|---|',
    '| 今日已摄入热量 | 1,055 kcal（目标 1,800 kcal，晚餐仍有 ~745 kcal 空间） |',
    '| 今日已摄入蛋白 | 70 g（距目标 115 g 尚差 45 g） |',
    '| 近 7 天训练频次 | 4 次（累计 118 分钟 · 含 1 次疼痛 4/10 主动中止） |',
    '| 体重 14 天趋势 | 65.1 → 64.2 kg（-0.9 kg，节奏平稳） |',
    '',
    '### 四、近 4 周周期负荷与痛感追踪',
    '',
    '| 周期 | 康复时长(分) | 力量时长(分) | 有氧时长(分) | 疼痛均值(0–10) | 主观 RPE |',
    '|---|---:|---:|---:|---:|---:|',
    '| 2026-W47 | 52 | 48 | 40 | 3.2 | 7.4 |',
    '| 2026-W48 | 58 | 62 | 45 | 2.8 | 7.2 |',
    '| 2026-W49 | 64 | 70 | 48 | 2.4 | 7.1 |',
    '| 2026-W50 | 48 | 38 | 32 | 2.0 | 6.6 |',
    '',
    '### 五、可执行建议（不自动生效）',
    '',
    '1. **晚餐蛋白补足**：建议补充 150g 清蒸鱼或瘦牛肉（约 35g 蛋白）+ 1 杯无糖豆浆（约 8g 蛋白），即可把全天蛋白拉回 `113g` 附近。',
    '2. **下一次康复日动作**：先执行已核定剂量的 `坐姿末端伸膝`（3 组 × 12 次）与观察中的 `侧卧髋外展抬腿`（2 组 × 10 次），`台阶控制上步` 待向陈理疗师确认后再启。',
    '3. **方案草稿（可先预览核对后再保存到方案库）**：',
    '',
    '```routine',
    '{',
    '  "name": "R8 护膝稳态巩固（20 分钟）",',
    '  "tags": ["康复", "R8", "AI建议"],',
    '  "actions": [',
    '    { "name": "坐姿末端伸膝（45-60°）", "phase": "main", "sets": 3, "reps": 12, "actionRest": 60 },',
    '    { "name": "侧卧髋外展抬腿（观察项）", "phase": "main", "sets": 2, "reps": 10, "actionRest": 60 },',
    '    { "name": "股四头肌温和拉伸", "phase": "cooldown", "sets": 2, "work": 30, "actionRest": 30 }',
    '  ]',
    '}',
    '```',
  ].join('\n');

  const ALT_V1_TEXT = [
    '## 简要分析（版本 1 · GPT-4o 模拟回答）',
    '',
    '根据今日（2026-12-14）记录，你目前蛋白质摄入为 **70g**，晚餐建议重点补充高蛋白低脂食物。',
    '',
    '- 康复训练维持 R8 处方：坐姿末端伸膝 3×12，侧卧抬腿 2×10（观察中可正常练）。',
    '- 若右膝再次出现 >3/10 的热痛，请立即中止该动作并记录。',
  ].join('\n');

  function seededMessages() {
    return [
      {
        id: 'msg-cold-1018',
        role: 'user',
        at: '2026-10-18T19:12:00',
        content: '足底筋膜拉伸放在有氧之前还是之后更合适？',
      },
      {
        id: 'msg-cold-1018-a',
        role: 'assistant',
        replyToId: 'msg-cold-1018',
        versionIdx: 1,
        versionActive: true,
        at: '2026-10-18T19:12:18',
        model: 'gpt-4o-mini',
        provider: 'OpenAI 主连接',
        profileId: 'prof-openai',
        tokenUsage: { in: 640, out: 310 },
        costUsd: 0.0003,
        content: '**冷历史模拟回答**：温和的动态足底唤醒可在有氧前做 2 分钟；静态深度足底筋膜拉伸建议放在有氧或训练结束后执行，每次 30 秒 × 2 组即可。',
        contextEvidence: {
          range: 'today',
          rangeLabel: '今日',
          startDate: '2026-10-18',
          endDate: '2026-10-18',
          mode: 'light',
          counts: { history: 1, dailyPlans: 1, foods: 0, weights: 1, rehabWeekly: 0 },
          truncations: ['历史记录已按轻量模式精简'],
        },
      },
      {
        id: 'msg-m30-1126',
        role: 'user',
        at: '2026-11-26T20:10:00',
        content: 'R7 处方要求坐姿伸膝不超过 30 度，是不是太保守了？',
      },
      {
        id: 'msg-m30-1126-a',
        role: 'assistant',
        replyToId: 'msg-m30-1126',
        versionIdx: 1,
        versionActive: true,
        at: '2026-11-26T20:10:25',
        model: 'claude-3-7-sonnet',
        provider: 'Anthropic 连接',
        profileId: 'prof-claude',
        tokenUsage: { in: 1120, out: 480 },
        costUsd: 0.0106,
        content: '在 2026-11-26 当时执行的仍是 **R7 处方（≤30°）**，该阶段限制是为了保护髌股关节急性期。\n\n> **提示**：后续 2026-12-09 康复师已更新为 **R8 处方（45–60°）**，请以最新有效处方为准，不再沿用此旧期限制。',
        contextEvidence: {
          range: 'month',
          rangeLabel: '最近30天',
          startDate: '2026-10-28',
          endDate: '2026-11-26',
          mode: 'auto',
          counts: { history: 3, dailyPlans: 2, foods: 2, weights: 2, rehabWeekly: 1 },
          truncations: [],
        },
      },
      {
        id: 'msg-w7-1210',
        role: 'user',
        at: '2026-12-10T21:05:00',
        content: '我上传了近阶段饮食导出和旧 MRI 报告，帮我看一下本周热量和蛋白质趋势。',
        attachments: [
          {
            id: 'att-hist-csv',
            kind: 'text',
            label: 'CSV',
            name: 'diet-export-dec.csv',
            size: 62400,
            readable: true,
            truncated: true,
            omitted: 12400,
          },
          {
            id: 'att-hist-pdf',
            kind: 'document',
            label: 'PDF',
            name: 'old-mri-2026-10.pdf',
            size: 912000,
            readable: false,
            metaOnly: true,
            expired: true,
            reason: '历史记录中的原始文件已释放；当初仅发送了文件元信息。',
          },
        ],
      },
      {
        id: 'msg-w7-1210-a',
        role: 'assistant',
        replyToId: 'msg-w7-1210',
        versionIdx: 1,
        versionActive: true,
        at: '2026-12-10T21:05:32',
        model: 'claude-3-7-sonnet',
        provider: 'Anthropic 连接',
        profileId: 'prof-claude',
        tokenUsage: { in: 3420, out: 690 },
        costUsd: 0.0206,
        content: '已结合你上传的 `diet-export-dec.csv`（按 50,000 字符上限读取前段）与饮食账本分析：\n\n1. 近 7 天日均摄入约 **1,740 kcal**，与 1,800 kcal 目标贴合。\n2. 蛋白日均 **96g**，略低于 115g 目标；未解析的 `old-mri-2026-10.pdf` 仅记录文件元信息，未参与医学影像解读。',
        contextEvidence: {
          range: 'week',
          rangeLabel: '最近7天',
          startDate: '2026-12-04',
          endDate: '2026-12-10',
          mode: 'auto',
          counts: { history: 2, dailyPlans: 2, foods: 4, weights: 3, rehabWeekly: 2 },
          truncations: ['附件 diet-export-dec.csv 超过 50,000 字符，已截断后 12,400 字符'],
        },
      },
      {
        id: 'msg-today-1',
        role: 'user',
        at: '2026-12-14T09:30:00',
        content: '帮我综合分析一下最近康复处方 R8、本周训练负荷以及今天减脂饮食的安排，需要两种方案对比。',
      },
      {
        id: 'msg-today-1-v1',
        role: 'assistant',
        replyToId: 'msg-today-1',
        versionIdx: 1,
        versionActive: false,
        versionPinned: false,
        at: '2026-12-14T09:30:18',
        model: 'gpt-4o',
        provider: 'OpenAI 主连接',
        profileId: 'prof-openai',
        reasoningDepth: 'off',
        tokenUsage: { in: 2980, out: 410 },
        costUsd: 0.0211,
        content: ALT_V1_TEXT,
        contextEvidence: {
          range: 'week',
          rangeLabel: '最近7天',
          startDate: '2026-12-08',
          endDate: '2026-12-14',
          mode: 'light',
          counts: { history: 3, dailyPlans: 3, foods: 5, weights: 4, rehabWeekly: 2 },
          truncations: ['轻量模式：训练记录已优先保留 12-10 疼痛/中止关键记录'],
        },
      },
      {
        id: 'msg-today-1-v2',
        role: 'assistant',
        replyToId: 'msg-today-1',
        versionIdx: 2,
        versionActive: true,
        versionPinned: true,
        at: '2026-12-14T09:32:04',
        model: 'claude-3-7-sonnet',
        provider: 'Anthropic 连接',
        profileId: 'prof-claude',
        reasoningDepth: 'medium',
        tokenUsage: { in: 4120, out: 1580 },
        costUsd: 0.0361,
        content: LONG_ANALYSIS_TEXT,
        planProposal: {
          id: 'prop-r8-w51',
          title: '下周微调提案：维持 R8 稳态护膝并保持台阶动作待确认',
          currentPlan: '周三：坐姿末端伸膝(3×12) + 侧卧抬腿(2×10) + 台阶控制上步(待确认)',
          suggestedPlan: '周三：坐姿末端伸膝(45–60°, 3×12) + 侧卧抬腿(维持 2×10 不加阻) + 股四头肌拉伸(2×30s)；台阶控制上步继续保留「待确认」标签',
          reason: '12-10 台阶控制训练曾出现 4/10 痛感并主动中止，且 R8 处方中该项剂量尚未核定。',
          targetsAndActions: ['右膝康复 · 坐姿末端伸膝', '右膝康复 · 侧卧髋外展抬腿（观察中）', '台阶控制上步（缺失剂量）'],
          guards: [
            '最新有效处方 R8 优先于过时 R7 与通用 AI 推断',
            '观察中动作不等于必须停做，可在痛感 ≤3/10 下维持',
            '明确停做动作（单脚落地跳）不可由 AI 解除限制',
            '缺失处方剂量保持待确认，绝不凭空补全',
          ],
        },
        contextEvidence: {
          range: 'week',
          rangeLabel: '最近7天',
          startDate: '2026-12-08',
          endDate: '2026-12-14',
          mode: 'auto',
          counts: { history: 4, dailyPlans: 3, futureDailyPlans: 2, foods: 6, weights: 4, rehabWeekly: 2, reports: 1 },
          truncations: [],
        },
      },
      {
        id: 'msg-today-2',
        role: 'user',
        at: '2026-12-14T12:40:00',
        content: '帮我看看这份午餐便当照片的热量估算是否靠谱，顺便核实下膝关节负重训练后蛋白补充建议的外部指南。',
        attachments: [
          {
            id: 'att-today-bento',
            previewId: 'att-today-bento',
            kind: 'image',
            label: '图片',
            name: 'lunch-bento-demo.png',
            size: 184320,
            readable: true,
            thumb: svgDataUrl('#e4eacb', '#185944', '午餐餐盒演示图', '鸡胸 · 杂粮饭 · 西兰花（虚构示例）'),
          },
        ],
      },
      {
        id: 'msg-today-2-a',
        role: 'assistant',
        replyToId: 'msg-today-2',
        versionIdx: 1,
        versionActive: true,
        at: '2026-12-14T12:40:28',
        model: 'gpt-4o',
        provider: 'OpenAI 主连接',
        profileId: 'prof-openai',
        taskId: 'advice.vision',
        reasoningDepth: 'auto',
        tokenUsage: { in: 2240, out: 520 },
        costUsd: 0.0190,
        content: [
          '### 午餐识别与营养核对（AI 模拟视觉分析）',
          '',
          '- **我的健康记录**：你今日已登记午餐 `杂粮饭鸡胸便当` 540 kcal / 蛋白 38g。对照示例图片分量，若为去皮鸡腿肉约 **540–590 kcal**，与账本吻合度较高。',
          '- **康复期蛋白参考（外部资料对照）**：运动康复与减脂并行期，研究通常建议每日每公斤体重摄入 **1.6–2.0 g** 蛋白质（按 64.2 kg 折算约 103–128g，与你当前 115g 设定一致）。',
          '- **提示**：外部指南仅为通用营养参考，不会改变你在本应用中的 R8 康复动作限制。',
        ].join('\n'),
        searchEvidence: [
          {
            id: 'src-acsm-1',
            title: 'ACSM / ISSN 运动恢复期蛋白质摄入立场声明（模拟检索）',
            domain: 'journals.lww.com',
            url: 'https://journals.lww.com/acsm-msse/default.aspx',
            official: true,
            sourceType: 'guideline',
            readStatus: 'deep-read',
            snippet: '已深读正文摘要：建议减脂期及组织修复阶段每日蛋白 1.6–2.0 g/kg，分餐 25–40g。',
          },
          {
            id: 'src-usda-2',
            title: 'USDA FoodData Central：熟鸡腿肉与杂粮米饭标准营养数据（模拟检索）',
            domain: 'fdc.nal.usda.gov',
            url: 'https://fdc.nal.usda.gov/',
            official: true,
            sourceType: 'database',
            readStatus: 'summary',
            snippet: '仅读取搜索摘要：每 100g 去皮烤鸡腿肉约 179 kcal，蛋白 24.8g。',
          },
        ],
        contextEvidence: {
          range: 'today',
          rangeLabel: '今日',
          startDate: '2026-12-14',
          endDate: '2026-12-14',
          mode: 'auto',
          counts: { history: 1, dailyPlans: 1, foods: 3, weights: 1, rehabWeekly: 2 },
          truncations: [],
        },
      },
      {
        id: 'msg-today-3',
        role: 'user',
        at: '2026-12-14T15:10:00',
        content: '帮我列一份下周每天每顿的详细采购清单。',
      },
      {
        id: 'msg-today-3-a',
        role: 'assistant',
        replyToId: 'msg-today-3',
        versionIdx: 1,
        versionActive: true,
        stopped: true,
        at: '2026-12-14T15:10:12',
        model: 'claude-3-7-sonnet',
        provider: 'Anthropic 连接',
        profileId: 'prof-claude',
        reasoningDepth: 'medium',
        tokenUsage: { in: 1650, out: 140 },
        costUsd: 0.0071,
        content: '### 下周精简采购清单（生成中已主动停止）\n\n- **优质蛋白**：鸡胸肉 600g、鳕鱼片 400g、鸡蛋 12 枚、无糖酸奶 4 盒\n- **复合碳水**：杂粮米、燕麦片、红薯…',
        contextEvidence: {
          range: 'today',
          rangeLabel: '今日',
          startDate: '2026-12-14',
          endDate: '2026-12-14',
          mode: 'auto',
          counts: { history: 1, dailyPlans: 1, foods: 3, weights: 1, rehabWeekly: 2 },
          truncations: [],
        },
      },
    ];
  }

  /* ---------- 6. 1,040 条大历史生成器（覆盖冷历史检索与虚拟窗口验证） ---------- */

  function generateLargeHistory(totalCount = 1040) {
    const out = [];
    const baseMs = new Date('2025-10-15T09:00:00').getTime();
    const pairs = Math.floor((totalCount - 10) / 2);
    for (let i = 0; i < pairs; i += 1) {
      const ts = new Date(baseMs + i * 1000 * 60 * 60 * 6);
      const iso = ts.toISOString().slice(0, 19);
      const day = iso.slice(0, 10);
      const uId = `lg-u-${i}`;
      const isSentinel = i === 180;
      const uText = isSentinel
        ? '#1024-冷历史哨兵：请核查 2026 年初的右膝稳定性基础测试记录。'
        : `第 ${i + 1} 轮日常记录复盘（${day}）：训练后体感与饮食节奏核对。`;
      const aText = isSentinel
        ? '已检索 #1024-冷历史哨兵 记录（模拟）：2026 年初处于康复早期阶段，主要以等长股四头肌收缩和无痛屈伸为主。'
        : `（第 ${i + 1} 轮模拟回复）${day} 的记录处于平稳区间，请按既有负荷与蛋白节奏保持。`;
      out.push({ id: uId, role: 'user', at: iso, content: uText });
      out.push({
        id: `lg-a-${i}`,
        role: 'assistant',
        replyToId: uId,
        versionIdx: 1,
        versionActive: true,
        at: new Date(ts.getTime() + 18000).toISOString().slice(0, 19),
        model: isSentinel ? 'gemini-3-pro' : (i % 2 === 0 ? 'gpt-4o-mini' : 'claude-3-5-haiku'),
        provider: isSentinel ? 'Google Gemini 连接' : (i % 2 === 0 ? 'OpenAI 主连接' : 'Anthropic 连接'),
        profileId: isSentinel ? 'prof-gemini' : (i % 2 === 0 ? 'prof-openai' : 'prof-claude'),
        content: aText,
        contextEvidence: {
          range: 'today',
          rangeLabel: '今日',
          startDate: day,
          endDate: day,
          mode: 'light',
          counts: { history: 1, dailyPlans: 1, foods: 2, weights: 1, rehabWeekly: 1 },
          truncations: [],
        },
      });
    }
    return out.concat(seededMessages());
  }

  /* ---------- 7. 本地健康规则诊断（匹配 advice-rules.js） ---------- */

  function diagnoseLocalRules(dataset) {
    const todayFoods = (dataset.foods || []).filter((f) => f.date === TODAY);
    const pro = todayFoods.reduce((s, f) => s + Number(f.pro || 0), 0);
    const cal = todayFoods.reduce((s, f) => s + Number(f.cal || 0), 0);
    const goalPro = dataset.profile?.dailyPro;
    const goalCal = dataset.profile?.dailyKcal;
    const latestW = dataset.weights?.[0]?.weight ?? null;
    const recentHistory = dataset.history || [];
    const todayHist = recentHistory.filter((h) => h.date === TODAY);
    const latestRx = (dataset.rehabWeeks || []).find((r) => r.isLatestActive);

    const rules = [];
    if (todayFoods.length > 0 && goalPro && pro < goalPro * 0.85) {
      const gap = Math.round(goalPro - pro);
      rules.push({
        id: 'protein_deficit',
        tag: '本地规则发现',
        severity: 'warn',
        title: `蛋白质缺口 ${gap}g`,
        subtitle: `今日已记录蛋白 ${Math.round(pro)}g / 目标 ${goalPro}g`,
        fact: `来源：今日 ${todayFoods.length} 条饮食记录汇总（规则计算，非 AI 实时判断）`,
        prompt: `我今天目前摄入了 ${Math.round(pro)}g 蛋白质，距离目标 ${goalPro}g 还差 ${gap}g，结合剩下热量空间怎么补比较合适？`,
      });
    }
    if (recentHistory.some((h) => h.manualStop || (h.painScore != null && h.painScore >= 4))) {
      const painItem = recentHistory.find((h) => h.manualStop || h.painScore >= 4);
      rules.push({
        id: 'pain_guard',
        tag: '本地规则发现',
        severity: 'stop',
        title: `近期存在疼痛中止记录（${painItem.date}）`,
        subtitle: `${painItem.name} · 疼痛 ${painItem.painScore ?? '--'}/10`,
        fact: painItem.stopReason || '已记录事实：训练中触发疼痛边界主动中止',
        prompt: `结合 ${painItem.date} 的疼痛中止记录与最新处方 ${latestRx?.version || 'R8'}，接下来训练需要注意哪些保护条件？`,
      });
    }
    if (!rules.length && !todayFoods.length && !recentHistory.length) {
      rules.push({
        id: 'empty_records',
        tag: '已记录事实',
        severity: 'info',
        title: '当前暂无健康记录',
        subtitle: '可先去「记录」页补录饮食/体重/训练，或直接开启通用咨询',
        fact: '无可用本地健康数据时，Coach 不会编造统计或趋势。',
        prompt: '我刚启用健身与康复追踪，怎样安全建立第一周的基础记录习惯？',
      });
    }

    return {
      rules,
      metrics: {
        proIntake: todayFoods.length ? Math.round(pro) : null,
        proGoal: goalPro,
        calIntake: todayFoods.length ? Math.round(cal) : null,
        calGoal: goalCal,
        trainCountToday: todayHist.length,
        latestWeight: latestW,
        rxVersion: latestRx?.version || null,
      },
    };
  }

  /* ---------- 8. 故障模式清单（对应第 17 节 12 种异常状态） ---------- */

  const SIM_ERROR_MODES = [
    { id: 'none', label: '正常响应（流式模拟）' },
    { id: 'unconfigured', label: '未配置 AI 凭据' },
    { id: 'network', label: '网络异常（Failed to fetch）' },
    { id: 'timeout', label: '请求超时（AI_TIMEOUT）' },
    { id: 'rate_limit', label: '限流或额度不足（HTTP 429）' },
    { id: 'auth', label: '鉴权失败（HTTP 401）' },
    { id: 'model_unavailable', label: '模型不可用（HTTP 404）' },
    { id: 'context_overflow', label: '上下文过长（HTTP 413）' },
    { id: 'upstream', label: '上游服务失败（HTTP 502 · 可备用重试）' },
    { id: 'vision_unsupported', label: '图片不支持（切换视觉模型或移除）' },
    { id: 'length_limit', label: '输出达到上限（保留回答并可继续）' },
    { id: 'background_abort', label: '页面切后台中断（保留恢复入口）' },
  ];

  window.CoachFixtures = {
    TODAY,
    MAX_ATTACHMENTS,
    MAX_TEXT_CHARS,
    MAX_TOTAL_TEXT_CHARS,
    MAX_VERSIONS,
    LONG_REPLY_THRESHOLD,
    BUDGET_SMALL,
    BUDGET_STANDARD,
    PROVIDERS,
    MODELS,
    DEFAULT_TASK_ROUTES,
    PROMPT_TEMPLATES,
    DEFAULT_PROMPT_PREFS,
    REHAB_WEEKS,
    HEALTH_DATASETS,
    DEMO_ATTACHMENTS,
    SIM_ERROR_MODES,
    seededMessages,
    generateLargeHistory,
    diagnoseLocalRules,
  };
})();
