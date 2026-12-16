/* Tide Records 统一演示数据集与情景档案（仅前端静态演示，不读写生产 IndexedDB / data.db）。
   覆盖 14 个月跨度（2025-10-01 至 2026-12-14）、缺失日、跨年与闰年日历、同名单动作隔离、R5-R8 处方及多版本报告。 */
(() => {
  'use strict';

  const TODAY = '2026-12-14';
  const KCAL_PER_KJ = 1 / 4.184;

  const MEAL_META = {
    breakfast: '早餐',
    lunch: '午餐',
    dinner: '晚餐',
    snack: '加餐',
  };

  const CARDIO_MET = {
    walk: ['步行', 3.5],
    brisk_walk: ['快走', 4.3],
    run: ['跑步', 9.8],
    cycling: ['室内单车', 6.8],
    swim: ['游泳', 7.0],
    strength: ['力量训练', 5.0],
    stretch: ['拉伸/瑜伽', 2.5],
    custom: ['自定义运动', 4.0],
  };

  const RPE_LEVELS = [
    { rpe: 1, emoji: '😌', label: '太轻' },
    { rpe: 2, emoji: '😊', label: '合适' },
    { rpe: 3, emoji: '🙂', label: '累' },
    { rpe: 4, emoji: '😣', label: '吃力' },
    { rpe: 5, emoji: '😖', label: '不行' },
  ];

  const FOOD_LIBRARY = [
    { name: '香煎鸡胸肉', calPer100g: 165, proPer100g: 31.0, carbPer100g: 0, fatPer100g: 3.6, fiberPer100g: 0, sugarPer100g: 0, sodiumPer100g: 74, satFatPer100g: 1.0, source: '中国食物成分表（演示）', frequent: true },
    { name: '糙米饭', calPer100g: 112, proPer100g: 2.6, carbPer100g: 23.5, fatPer100g: 0.9, fiberPer100g: 1.8, sugarPer100g: 0.4, sodiumPer100g: 5, satFatPer100g: 0.2, source: '食物库', frequent: true },
    { name: '水煮蛋', calPer100g: 143, proPer100g: 12.6, carbPer100g: 1.1, fatPer100g: 9.5, fiberPer100g: 0, sugarPer100g: 0.4, sodiumPer100g: 124, satFatPer100g: 3.1, source: '食物库', frequent: true },
    { name: '无糖豆浆', calPer100g: 33, proPer100g: 3.0, carbPer100g: 1.8, fatPer100g: 1.6, fiberPer100g: 0.5, sugarPer100g: 0.4, sodiumPer100g: 18, satFatPer100g: 0.2, source: '食物库', frequent: true },
    { name: '即食燕麦片', calPer100g: 376, proPer100g: 13.5, carbPer100g: 66.2, fatPer100g: 6.7, fiberPer100g: 10.1, sugarPer100g: 1.1, sodiumPer100g: 4, satFatPer100g: 1.2, source: '食物库', frequent: false },
    { name: '清炒西兰花', calPer100g: 46, proPer100g: 3.4, carbPer100g: 5.5, fatPer100g: 1.4, fiberPer100g: 2.6, sugarPer100g: 1.7, sodiumPer100g: 180, satFatPer100g: 0.2, source: '食物库', frequent: true },
    { name: '香煎三文鱼', calPer100g: 206, proPer100g: 22.1, carbPer100g: 0, fatPer100g: 12.4, fiberPer100g: 0, sugarPer100g: 0, sodiumPer100g: 59, satFatPer100g: 2.8, source: '食物库', frequent: true },
    { name: '希腊酸奶（无糖）', calPer100g: 64, proPer100g: 9.8, carbPer100g: 3.6, fatPer100g: 0.6, fiberPer100g: 0, sugarPer100g: 3.2, sodiumPer100g: 36, satFatPer100g: 0.3, source: '食物库', frequent: true },
    { name: '香蕉', calPer100g: 89, proPer100g: 1.1, carbPer100g: 22.8, fatPer100g: 0.3, fiberPer100g: 2.6, sugarPer100g: 12.2, sodiumPer100g: 1, satFatPer100g: 0.1, source: '食物库', frequent: false },
    { name: '全麦吐司', calPer100g: 247, proPer100g: 9.2, carbPer100g: 44.1, fatPer100g: 3.4, fiberPer100g: 6.0, sugarPer100g: 4.3, sodiumPer100g: 450, satFatPer100g: 0.7, source: '食物库', frequent: true },
    { name: '白米饭', calPer100g: 116, proPer100g: 2.6, carbPer100g: 25.9, fatPer100g: 0.3, fiberPer100g: 0.3, sugarPer100g: 0.1, sodiumPer100g: 2, satFatPer100g: 0.1, source: '食物库', frequent: false },
    { name: '清蒸鳕鱼', calPer100g: 96, proPer100g: 20.4, carbPer100g: 0, fatPer100g: 1.0, fiberPer100g: 0, sugarPer100g: 0, sodiumPer100g: 78, satFatPer100g: 0.2, source: '食物库', frequent: false },
    { name: '牛油果', calPer100g: 160, proPer100g: 2.0, carbPer100g: 8.5, fatPer100g: 14.7, fiberPer100g: 6.7, sugarPer100g: 0.7, sodiumPer100g: 7, satFatPer100g: 2.1, source: '食物库', frequent: false },
    { name: '煮玉米', calPer100g: 106, proPer100g: 4.0, carbPer100g: 22.8, fatPer100g: 1.2, fiberPer100g: 2.9, sugarPer100g: 3.2, sodiumPer100g: 1, satFatPer100g: 0.2, source: '食物库', frequent: false },
    { name: '纯牛奶（低脂）', calPer100g: 43, proPer100g: 3.4, carbPer100g: 5.0, fatPer100g: 1.0, fiberPer100g: 0, sugarPer100g: 5.0, sodiumPer100g: 44, satFatPer100g: 0.6, source: '食物库', frequent: false },
    { name: '原味巴旦木', calPer100g: 579, proPer100g: 21.2, carbPer100g: 21.6, fatPer100g: 49.9, fiberPer100g: 12.5, sugarPer100g: 4.4, sodiumPer100g: 1, satFatPer100g: 3.8, source: '食物库', frequent: false },
    { name: '番茄炒蛋（少油）', calPer100g: 92, proPer100g: 5.8, carbPer100g: 4.2, fatPer100g: 5.9, fiberPer100g: 0.9, sugarPer100g: 2.8, sodiumPer100g: 240, satFatPer100g: 1.4, source: '食物库', frequent: false },
    { name: '紫薯', calPer100g: 106, proPer100g: 1.8, carbPer100g: 24.5, fatPer100g: 0.2, fiberPer100g: 3.0, sugarPer100g: 4.2, sodiumPer100g: 36, satFatPer100g: 0, source: '食物库', frequent: false },
    { name: '豆腐（北豆腐）', calPer100g: 98, proPer100g: 12.2, carbPer100g: 1.5, fatPer100g: 4.8, fiberPer100g: 0.4, sugarPer100g: 0.5, sodiumPer100g: 7, satFatPer100g: 0.7, source: '食物库', frequent: false },
    { name: '蓝莓', calPer100g: 57, proPer100g: 0.7, carbPer100g: 14.5, fatPer100g: 0.3, fiberPer100g: 2.4, sugarPer100g: 10.0, sodiumPer100g: 1, satFatPer100g: 0, source: '食物库', frequent: false },
    { name: '卤牛肉（瘦）', calPer100g: 173, proPer100g: 28.5, carbPer100g: 2.0, fatPer100g: 5.2, fiberPer100g: 0, sugarPer100g: 0.5, sodiumPer100g: 620, satFatPer100g: 2.0, source: '食物库', frequent: false },
    { name: '黑咖啡（美式）', calPer100g: 2, proPer100g: 0.1, carbPer100g: 0.3, fatPer100g: 0, fiberPer100g: 0, sugarPer100g: 0, sodiumPer100g: 2, satFatPer100g: 0, source: '食物库', frequent: true },
    { name: '生菜沙拉（无酱）', calPer100g: 16, proPer100g: 1.3, carbPer100g: 2.9, fatPer100g: 0.2, fiberPer100g: 1.3, sugarPer100g: 1.1, sodiumPer100g: 12, satFatPer100g: 0, source: '食物库', frequent: false },
    { name: '虾仁（白灼）', calPer100g: 99, proPer100g: 21.0, carbPer100g: 0.2, fatPer100g: 1.1, fiberPer100g: 0, sugarPer100g: 0, sodiumPer100g: 111, satFatPer100g: 0.3, source: '食物库', frequent: false },
    { name: '乳清蛋白粉', calPer100g: 390, proPer100g: 78.0, carbPer100g: 8.5, fatPer100g: 4.5, fiberPer100g: 1.0, sugarPer100g: 4.0, sodiumPer100g: 210, satFatPer100g: 2.2, source: '营养标签', frequent: false },
  ];

  // 动作库定义（刻意包含同名但身份完全独立的两个「单腿硬拉」以验证 D07）
  const ACTION_LIBRARY = [
    { actionId: 'act-bridge', prescriptionActionId: 'rx-bridge', name: '臀桥', domain: 'rehab', defaultSide: '双侧', isWeightBearing: false },
    { actionId: 'act-wallsit', prescriptionActionId: 'rx-wallsit', name: '靠墙静蹲', domain: 'rehab', defaultSide: '双侧', isWeightBearing: false },
    { actionId: 'act-legext', prescriptionActionId: 'rx-legext', name: '坐姿伸膝', domain: 'rehab', defaultSide: '右腿主导', isWeightBearing: false },
    { actionId: 'act-clam', prescriptionActionId: 'rx-clam', name: '侧卧抬腿', domain: 'rehab', defaultSide: '右侧', isWeightBearing: false },
    { actionId: 'act-calf', prescriptionActionId: 'rx-calf', name: '站姿提踵', domain: 'rehab', defaultSide: '双侧', isWeightBearing: false },
    { actionId: 'act-stepup', prescriptionActionId: 'rx-stepup', name: '台阶上步', domain: 'rehab', defaultSide: '右腿', isWeightBearing: false },
    { actionId: 'act-rdl-rehab', prescriptionActionId: 'rx-rdl', name: '单腿硬拉', domain: 'rehab', defaultSide: '右腿支撑（平衡控制）', isWeightBearing: false },
    { actionId: 'act-rdl-strength', prescriptionActionId: null, name: '单腿硬拉', domain: 'strength', defaultSide: '双侧交替（哑铃负重）', isWeightBearing: true },
    { actionId: 'act-goblet', prescriptionActionId: null, name: '高脚杯深蹲', domain: 'strength', defaultSide: '双侧', isWeightBearing: true },
    { actionId: 'act-ohp', prescriptionActionId: null, name: '哑铃推举', domain: 'strength', defaultSide: '双侧', isWeightBearing: true },
    { actionId: 'act-row', prescriptionActionId: null, name: '弹力带划船', domain: 'strength', defaultSide: '双侧', isWeightBearing: true },
    { actionId: 'act-calf-stretch', prescriptionActionId: null, name: '小腿后侧拉伸', domain: 'stretch', defaultSide: '双侧', isWeightBearing: false },
  ];

  const PROFILE_PRESETS = {
    multi: {
      id: 'multi',
      label: '多目标（康复 + 减脂 + 力量）',
      goals: ['rehab', 'fatloss', 'strength'],
      dietGoalType: 'loss',
      dietGoalDailyCal: 1800,
      heightCm: 172,
      goalWeightKg: 61.0,
    },
    fatloss: {
      id: 'fatloss',
      label: '减脂优先',
      goals: ['fatloss'],
      dietGoalType: 'loss',
      dietGoalDailyCal: 1750,
      heightCm: 172,
      goalWeightKg: 61.0,
    },
    gain: {
      id: 'gain',
      label: '增肌优先',
      goals: ['gain'],
      dietGoalType: 'gain',
      dietGoalDailyCal: 2350,
      heightCm: 172,
      goalWeightKg: 67.5,
    },
    rehab: {
      id: 'rehab',
      label: '康复优先（含热量记录无减脂目标）',
      goals: ['rehab'],
      dietGoalType: null,
      dietGoalDailyCal: 2000, // 仅有热量预算但未设置减脂目标，不得推断为减脂！
      heightCm: 172,
      goalWeightKg: null,
    },
    unset: {
      id: 'unset',
      label: '未设置目标与身高',
      goals: [],
      dietGoalType: null,
      dietGoalDailyCal: null,
      heightCm: null,
      goalWeightKg: null,
    },
    'single-weight': {
      id: 'single-weight',
      label: '仅单条体重演示',
      goals: ['rehab'],
      dietGoalType: null,
      dietGoalDailyCal: null,
      heightCm: 172,
      goalWeightKg: 61.0,
      singleWeightOnly: true,
    },
    empty: {
      id: 'empty',
      label: '空白零记录档案',
      goals: [],
      dietGoalType: null,
      dietGoalDailyCal: null,
      heightCm: null,
      goalWeightKg: null,
      emptyAll: true,
    },
  };

  function parseDay(key) {
    if (!key) return null;
    const m = String(key).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  }

  function dayKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function addDays(key, delta) {
    const d = parseDay(key) || new Date(2026, 11, 14, 12, 0, 0);
    d.setDate(d.getDate() + delta);
    return dayKey(d);
  }

  function isoWeekKey(dateStr) {
    const d = parseDay(dateStr) || new Date(2026, 11, 14, 12, 0, 0);
    const isoDay = d.getDay() || 7;
    const thu = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 4 - isoDay, 12, 0, 0);
    const isoYear = thu.getFullYear();
    const yearStart = new Date(isoYear, 0, 1, 12, 0, 0);
    const diffDays = Math.round((thu - yearStart) / 86400000);
    const weekNum = Math.floor(diffDays / 7) + 1;
    return `${isoYear}-W${String(weekNum).padStart(2, '0')}`;
  }

  function isoWeekRange(weekKey) {
    const m = String(weekKey || '').match(/^(\d{4})-W(\d{2})$/);
    if (!m) {
      return { weekKey: '2026-W50', year: 2026, weekNum: 50, start: '2026-12-07', end: '2026-12-13' };
    }
    const year = Number(m[1]);
    const weekNum = Number(m[2]);
    const jan4 = new Date(year, 0, 4, 12, 0, 0);
    const jan4IsoDay = jan4.getDay() || 7;
    const w1Mon = new Date(year, 0, 4 - (jan4IsoDay - 1), 12, 0, 0);
    const mon = new Date(w1Mon.getFullYear(), w1Mon.getMonth(), w1Mon.getDate() + (weekNum - 1) * 7, 12, 0, 0);
    const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6, 12, 0, 0);
    return {
      weekKey: `${year}-W${String(weekNum).padStart(2, '0')}`,
      year,
      weekNum,
      start: dayKey(mon),
      end: dayKey(sun),
    };
  }

  function generateWeights() {
    // 跨越 2025-10-05 至 2026-12-14（超过 14 个月），刻意保留非连续测量间隔以验证真实时间轴
    const rows = [];
    let seq = 1;
    let cursor = '2025-10-05';
    let wt = 70.8;
    while (cursor < '2026-12-01') {
      const idx = seq;
      const stepDays = idx < 25 ? (idx % 3 === 0 ? 5 : 4) : (idx % 4 === 0 ? 4 : 3);
      const drift = -0.08 + ((idx % 5) - 2) * 0.06;
      wt = Number(Math.max(65.1, wt + drift).toFixed(2));
      rows.push({
        id: `wt-hist-${String(seq).padStart(3, '0')}`,
        date: cursor,
        time: '07:25',
        weight: wt,
        note: seq === 1 ? '2025 秋季初始基线' : idx % 11 === 0 ? '晨起空腹' : '',
        source: idx % 9 === 0 ? 'mi-scale' : 'manual',
        impedance: idx % 9 === 0 ? 492 - (idx % 7) : undefined,
        deleted: false,
      });
      seq += 1;
      cursor = addDays(cursor, stepDays);
    }
    // 2026 年 12 月精细记录（含故意留白的 12-02, 12-04, 12-06 缺失测量日）
    const dec = [
      ['2026-12-01', 65.2, '晨起空腹', 'manual', null],
      ['2026-12-03', 65.1, '', 'manual', null],
      ['2026-12-05', 64.9, '周六早测', 'manual', null],
      ['2026-12-07', 65.0, '周日晚餐偏咸', 'manual', null],
      ['2026-12-08', 64.9, '', 'manual', null],
      ['2026-12-09', 64.7, '', 'manual', null],
      ['2026-12-10', 64.6, '', 'manual', null],
      ['2026-12-11', 64.7, '力量日次日轻微储水', 'manual', null],
      ['2026-12-12', 64.4, '', 'manual', null],
      ['2026-12-13', 64.4, '睡眠 8 小时', 'manual', null],
      [TODAY, 64.2, '晨起空腹 · 蓝牙同步', 'mi-scale', 486],
    ];
    dec.forEach(([date, weight, note, source, imp], i) => {
      rows.push({
        id: `wt-dec-${i + 1}`,
        date,
        time: '07:20',
        weight,
        note,
        source,
        sourceId: source === 'mi-scale' ? `ms-${date}-0720` : undefined,
        impedance: imp || undefined,
        deleted: false,
      });
    });
    return rows;
  }

  function generateFoods() {
    const base = [
      // 今天 2026-12-14
      {
        id: 'fd-1', date: TODAY, meal: 'breakfast', name: '水煮蛋', grams: 100,
        cal: 143, calUnit: 'kcal', calInputPer100g: 143, calPer100g: 143,
        pro: 12.6, carb: 1.1, fat: 9.5, proPer100g: 12.6, carbPer100g: 1.1, fatPer100g: 9.5,
        fiber: 0, sugar: 0.4, sodium: 124, saturatedFat: 3.1,
        source: 'food-lib', sourceLabel: '食物库', time: '08:15', deleted: false,
      },
      {
        id: 'fd-2', date: TODAY, meal: 'breakfast', name: '全麦吐司', grams: 70,
        cal: 173, calUnit: 'kj', calInputPer100g: 1033.4, calPer100g: 247,
        pro: 6.4, carb: 30.9, fat: 2.4, proPer100g: 9.2, carbPer100g: 44.1, fatPer100g: 3.4,
        fiber: 4.2, sugar: 3.0, sodium: 315, saturatedFat: 0.5,
        source: 'manual', sourceLabel: '手动录入 · kJ 换算', time: '08:18', deleted: false,
      },
      {
        id: 'fd-3', date: TODAY, meal: 'breakfast', name: '无糖豆浆', grams: 250,
        cal: 83, calUnit: 'kcal', calInputPer100g: 33, calPer100g: 33,
        pro: 7.5, carb: 4.5, fat: 4.0, proPer100g: 3.0, carbPer100g: 1.8, fatPer100g: 1.6,
        fiber: 1.3, sugar: 1.0, sodium: 45, saturatedFat: 0.5,
        source: 'food-lib', sourceLabel: '食物库', time: '08:20', deleted: false,
      },
      {
        id: 'fd-4', date: TODAY, meal: 'lunch', name: '香煎鸡胸肉', grams: 160,
        cal: 264, calUnit: 'kcal', calInputPer100g: 165, calPer100g: 165,
        pro: 49.6, carb: 0, fat: 5.8, proPer100g: 31.0, carbPer100g: 0, fatPer100g: 3.6,
        fiber: 0, sugar: 0, sodium: 118, saturatedFat: 1.6,
        ingredients: ['鸡胸肉', '少许橄榄油', '黑胡椒'], cooking: '少油平底锅香煎',
        source: 'ai-food-parse', sourceLabel: 'AI 识别 · 已核实',
        foodEvidence: {
          status: 'verified',
          confidenceTier: 'official-exact',
          query: '香煎鸡胸肉 每100g 热量 蛋白质',
          sources: ['中国食物成分表标准版（演示）', 'USDA FoodData Central（演示）'],
          assumptions: ['按去皮鸡胸肉净重 160g 计，含少量煎制用油'],
        },
        time: '12:25', deleted: false,
      },
      {
        id: 'fd-5', date: TODAY, meal: 'lunch', name: '糙米饭', grams: 180,
        cal: 202, calUnit: 'kcal', calInputPer100g: 112, calPer100g: 112,
        pro: 4.7, carb: 42.3, fat: 1.6, proPer100g: 2.6, carbPer100g: 23.5, fatPer100g: 0.9,
        fiber: 3.2, sugar: 0.7, sodium: 9, saturatedFat: 0.4,
        source: 'food-lib', sourceLabel: '食物库', time: '12:26', deleted: false,
      },
      {
        id: 'fd-6', date: TODAY, meal: 'lunch', name: '清炒西兰花', grams: 150,
        cal: 69, calUnit: 'kcal', calInputPer100g: 46, calPer100g: 46,
        pro: 5.1, carb: 8.3, fat: 2.1, proPer100g: 3.4, carbPer100g: 5.5, fatPer100g: 1.4,
        fiber: 3.9, sugar: 2.6, sodium: 270, saturatedFat: 0.3,
        source: 'food-lib', sourceLabel: '食物库', time: '12:28', deleted: false,
      },
      {
        id: 'fd-7', date: TODAY, meal: 'snack', name: '希腊酸奶（无糖）', grams: 150,
        cal: 96, calUnit: 'kcal', calInputPer100g: 64, calPer100g: 64,
        pro: 14.7, carb: 5.4, fat: 0.9, proPer100g: 9.8, carbPer100g: 3.6, fatPer100g: 0.6,
        fiber: 0, sugar: 4.8, sodium: 54, saturatedFat: 0.5,
        source: 'manual', sourceLabel: '手动录入', time: '15:30', deleted: false,
      },

      // 12-13（含同类别名「煎鸡胸」用于合并演示）
      { id: 'fd-8', date: '2026-12-13', meal: 'breakfast', name: '即食燕麦片', grams: 60, cal: 226, calUnit: 'kcal', calInputPer100g: 376, calPer100g: 376, pro: 8.1, carb: 39.7, fat: 4.0, proPer100g: 13.5, carbPer100g: 66.2, fatPer100g: 6.7, source: 'food-lib', sourceLabel: '食物库', time: '08:10', deleted: false },
      { id: 'fd-9', date: '2026-12-13', meal: 'breakfast', name: '纯牛奶（低脂）', grams: 250, cal: 108, calUnit: 'kcal', calInputPer100g: 43, calPer100g: 43, pro: 8.5, carb: 12.5, fat: 2.5, proPer100g: 3.4, carbPer100g: 5.0, fatPer100g: 1.0, source: 'food-lib', sourceLabel: '食物库', time: '08:12', deleted: false },
      { id: 'fd-10', date: '2026-12-13', meal: 'lunch', name: '煎鸡胸', grams: 150, cal: 248, calUnit: 'kcal', calInputPer100g: 165, calPer100g: 165, pro: 46.5, carb: 0, fat: 5.4, proPer100g: 31.0, carbPer100g: 0, fatPer100g: 3.6, source: 'manual', sourceLabel: '手动录入', time: '12:30', deleted: false },
      { id: 'fd-11', date: '2026-12-13', meal: 'lunch', name: '糙米饭', grams: 200, cal: 224, calUnit: 'kcal', calInputPer100g: 112, calPer100g: 112, pro: 5.2, carb: 47.0, fat: 1.8, proPer100g: 2.6, carbPer100g: 23.5, fatPer100g: 0.9, source: 'food-lib', sourceLabel: '食物库', time: '12:32', deleted: false },
      { id: 'fd-12', date: '2026-12-13', meal: 'dinner', name: '香煎三文鱼', grams: 160, cal: 330, calUnit: 'kcal', calInputPer100g: 206, calPer100g: 206, pro: 35.4, carb: 0, fat: 19.8, proPer100g: 22.1, carbPer100g: 0, fatPer100g: 12.4, source: 'ai-food-parse', sourceLabel: 'AI 估算', foodEvidence: { status: 'estimated', confidenceTier: 'database-estimate' }, time: '18:45', deleted: false },
      { id: 'fd-13', date: '2026-12-13', meal: 'dinner', name: '紫薯', grams: 180, cal: 191, calUnit: 'kcal', calInputPer100g: 106, calPer100g: 106, pro: 3.2, carb: 44.1, fat: 0.4, proPer100g: 1.8, carbPer100g: 24.5, fatPer100g: 0.2, source: 'food-lib', sourceLabel: '食物库', time: '18:48', deleted: false },
      { id: 'fd-14', date: '2026-12-13', meal: 'snack', name: '无糖希腊酸奶', grams: 140, cal: 90, calUnit: 'kcal', calInputPer100g: 64, calPer100g: 64, pro: 13.7, carb: 5.0, fat: 0.8, proPer100g: 9.8, carbPer100g: 3.6, fatPer100g: 0.6, source: 'manual', sourceLabel: '手动录入', time: '21:05', deleted: false },

      // 12-12（含别名「鸡胸肉煎」）
      { id: 'fd-15', date: '2026-12-12', meal: 'breakfast', name: '水煮蛋', grams: 100, cal: 143, calUnit: 'kcal', calInputPer100g: 143, calPer100g: 143, pro: 12.6, carb: 1.1, fat: 9.5, proPer100g: 12.6, carbPer100g: 1.1, fatPer100g: 9.5, source: 'food-lib', sourceLabel: '食物库', time: '08:05', deleted: false },
      { id: 'fd-16', date: '2026-12-12', meal: 'lunch', name: '鸡胸肉煎', grams: 155, cal: 256, calUnit: 'kcal', calInputPer100g: 165, calPer100g: 165, pro: 48.0, carb: 0, fat: 5.6, proPer100g: 31.0, carbPer100g: 0, fatPer100g: 3.6, source: 'manual', sourceLabel: '手动录入', time: '12:20', deleted: false },
      { id: 'fd-17', date: '2026-12-12', meal: 'dinner', name: '清蒸鳕鱼', grams: 220, cal: 211, calUnit: 'kcal', calInputPer100g: 96, calPer100g: 96, pro: 44.9, carb: 0, fat: 2.2, proPer100g: 20.4, carbPer100g: 0, fatPer100g: 1.0, source: 'food-lib', sourceLabel: '食物库', time: '18:50', deleted: false },
      { id: 'fd-18', date: '2026-12-12', meal: 'dinner', name: '白米饭', grams: 220, cal: 255, calUnit: 'kcal', calInputPer100g: 116, calPer100g: 116, pro: 5.7, carb: 57.0, fat: 0.7, proPer100g: 2.6, carbPer100g: 25.9, fatPer100g: 0.3, source: 'food-lib', sourceLabel: '食物库', time: '18:52', deleted: false },

      // 12-11（略高于 1800 kcal 目标以验证中性超标表达）
      { id: 'fd-19', date: '2026-12-11', meal: 'lunch', name: '香煎鸡胸肉', grams: 180, cal: 297, calUnit: 'kcal', calInputPer100g: 165, calPer100g: 165, pro: 55.8, carb: 0, fat: 6.5, proPer100g: 31.0, carbPer100g: 0, fatPer100g: 3.6, source: 'food-lib', sourceLabel: '食物库', time: '12:30', deleted: false },
      { id: 'fd-20', date: '2026-12-11', meal: 'dinner', name: '牛肉能量碗（AI 识别示例）', grams: 520, cal: 1620, calUnit: 'kcal', calInputPer100g: 311.5, calPer100g: 311.5, pro: 62.0, carb: 184.0, fat: 54.0, proPer100g: 11.9, carbPer100g: 35.4, fatPer100g: 10.4, source: 'ai-food-parse', sourceLabel: 'AI 估算', foodEvidence: { status: 'estimated', confidenceTier: 'database-estimate' }, time: '19:15', deleted: false },

      // 12-10, 12-09, 12-08（注意：12-06 和 12-04 故意无饮食记录，用于验证缺失≠0）
      { id: 'fd-21', date: '2026-12-10', meal: 'lunch', name: '虾仁（白灼）', grams: 180, cal: 178, calUnit: 'kcal', calInputPer100g: 99, calPer100g: 99, pro: 37.8, carb: 0.4, fat: 2.0, proPer100g: 21.0, carbPer100g: 0.2, fatPer100g: 1.1, source: 'food-lib', sourceLabel: '食物库', time: '12:15', deleted: false },
      { id: 'fd-22', date: '2026-12-10', meal: 'dinner', name: '糙米饭与炖牛肉（演示）', grams: 760, cal: 1510, calUnit: 'kcal', calInputPer100g: 198.7, calPer100g: 198.7, pro: 70.0, carb: 168.0, fat: 46.0, proPer100g: 9.2, carbPer100g: 22.1, fatPer100g: 6.1, source: 'manual', sourceLabel: '手动录入', time: '19:00', deleted: false },
      { id: 'fd-23', date: '2026-12-09', meal: 'dinner', name: '三文鱼杂粮餐（演示）', grams: 820, cal: 1580, calUnit: 'kcal', calInputPer100g: 192.7, calPer100g: 192.7, pro: 102.0, carb: 160.0, fat: 46.0, proPer100g: 12.4, carbPer100g: 19.5, fatPer100g: 5.6, source: 'manual', sourceLabel: '手动录入', time: '18:40', deleted: false },
      { id: 'fd-24', date: '2026-12-08', meal: 'dinner', name: '全天平衡膳食（演示）', grams: 860, cal: 1740, calUnit: 'kcal', calInputPer100g: 202.3, calPer100g: 202.3, pro: 114.0, carb: 175.0, fat: 52.0, proPer100g: 13.3, carbPer100g: 20.3, fatPer100g: 6.0, source: 'manual', sourceLabel: '手动录入', time: '18:55', deleted: false },
    ];

    // 2026-09 至 2026-12-07 跨多月历史饮食记录（含故意留白日以验证覆盖度统计）
    const extra = [];
    let seq = 100;
    for (let offset = 7; offset <= 95; offset += 1) {
      if (offset % 6 === 0 || offset === 8) continue; // 故意缺失日（包括 2026-12-06）
      const d = addDays(TODAY, -offset);
      const isAlt = offset % 2 === 0;
      extra.push({
        id: `fd-h-${seq++}`,
        date: d,
        meal: 'lunch',
        name: isAlt ? '香煎鸡胸肉' : '卤牛肉（瘦）',
        grams: 150,
        cal: isAlt ? 248 : 260,
        calUnit: 'kcal',
        calInputPer100g: isAlt ? 165 : 173,
        calPer100g: isAlt ? 165 : 173,
        pro: isAlt ? 46.5 : 42.8,
        carb: isAlt ? 0 : 3.0,
        fat: isAlt ? 5.4 : 7.8,
        proPer100g: isAlt ? 31.0 : 28.5,
        carbPer100g: isAlt ? 0 : 2.0,
        fatPer100g: isAlt ? 3.6 : 5.2,
        source: 'food-lib',
        sourceLabel: '食物库',
        time: '12:30',
        deleted: false,
      });
      extra.push({
        id: `fd-h-${seq++}`,
        date: d,
        meal: 'dinner',
        name: isAlt ? '糙米饭配清炒时蔬（演示）' : '全天基础餐食汇总（演示）',
        grams: 680,
        cal: 1320 + ((offset * 47) % 240),
        calUnit: 'kcal',
        calInputPer100g: 205,
        calPer100g: 205,
        pro: 58 + (offset % 14),
        carb: 156 + (offset % 24),
        fat: 42 + (offset % 10),
        proPer100g: 9.0,
        carbPer100g: 23.0,
        fatPer100g: 6.2,
        source: 'manual',
        sourceLabel: '历史汇总',
        time: '19:00',
        deleted: false,
      });
    }
    return [...base, ...extra];
  }

  function generateWorkouts() {
    const recent = [
      {
        id: 'wk-1', sessionId: 'ses-1214a', date: TODAY, time: '09:20', kind: 'rehab',
        name: '膝关节稳定训练', rxVersion: 'R8',
        actions: ['臀桥', '靠墙静蹲', '站姿提踵', '单腿硬拉'],
        duration: 26 * 60, sets: 11, avgRpe: 6.2, calories: 118, planDone: 4, planTotal: 6, skippedCount: 0,
        manualStop: false, bodyFeedback: '右膝 45° 内发力顺畅，无弹响',
        exercises: [
          { actionId: 'act-bridge', prescriptionActionId: 'rx-bridge', name: '臀桥', side: '双侧', targetDose: '3 组 × 10 次', actualDose: '3 组 × 10 次', completed: true, skipped: false, painScore: 1, note: '顶峰停留 2 秒' },
          { actionId: 'act-wallsit', prescriptionActionId: 'rx-wallsit', name: '靠墙静蹲', side: '双侧', targetDose: '3 组 × 40 秒', actualDose: '3 组 × 40 秒', completed: true, skipped: false, painScore: 2, note: '髌周微酸可接受' },
          { actionId: 'act-calf', prescriptionActionId: 'rx-calf', name: '站姿提踵', side: '双侧', targetDose: '3 组 × 12 次', actualDose: '3 组 × 12 次', completed: true, skipped: false, painScore: 0, note: '' },
          { actionId: 'act-rdl-rehab', prescriptionActionId: 'rx-rdl', name: '单腿硬拉', side: '右腿支撑（平衡控制）', targetDose: '2 组 × 8 次', actualDose: '2 组 × 8 次', completed: true, skipped: false, painScore: 2, note: '自重控稳，未加负重' },
        ],
        deleted: false,
      },
      {
        // D14: 多目标共享单次实际执行（同 sessionId 的两条关联目标记录，实际时长 28 分钟只能统计一次）
        id: 'wk-2', sessionId: 'ses-1213-shared', date: '2026-12-13', time: '19:40', kind: 'strength',
        name: '下肢力量与稳定性（多目标共享）',
        sharedGoals: ['力量目标', '康复目标'],
        actions: ['高脚杯深蹲', '单腿硬拉', '侧卧抬腿'],
        duration: 28 * 60, sets: 10, avgRpe: 7.4, calories: 168, planDone: 3, planTotal: 3, skippedCount: 0,
        manualStop: false,
        exercises: [
          { actionId: 'act-goblet', name: '高脚杯深蹲', sets: 4, reps: 10, weightKg: 16, unit: 'kg', rpe: 7.5, rir: 2, volumeKg: 640, completed: true },
          { actionId: 'act-rdl-strength', name: '单腿硬拉', sets: 3, reps: 8, weightKg: 8, unit: 'kg', rpe: 7.0, rir: 3, volumeKg: 192, completed: true },
          { actionId: 'act-clam', prescriptionActionId: 'rx-clam', name: '侧卧抬腿', side: '右侧', targetDose: '2 组 × 12 次', actualDose: '3 组 × 12 次', completed: true, painScore: 2, note: '观察中动作，控制幅度' },
        ],
        deleted: false,
      },
      {
        // 同 sessionId 共享贡献记录（验证跨视角时长去重：不会将 28 分钟重复累加为 56 分钟）
        id: 'wk-2b', sessionId: 'ses-1213-shared', date: '2026-12-13', time: '19:40', kind: 'rehab',
        name: '下肢稳定性关联贡献（共享会话）',
        sharedGoals: ['康复目标'],
        isSharedGoalSlice: true,
        actions: ['侧卧抬腿'],
        duration: 28 * 60, sets: 3, avgRpe: 6.0, calories: 0, planDone: 1, planTotal: 1, skippedCount: 0,
        manualStop: false,
        bodyFeedback: '关联自同次下肢力量训练，共享 28 分钟执行时长（统计时自动去重）',
        exercises: [
          { actionId: 'act-clam', prescriptionActionId: 'rx-clam', name: '侧卧抬腿', side: '右侧', targetDose: '2 组 × 12 次', actualDose: '3 组 × 12 次', completed: true, painScore: 2, note: '共享会话贡献' },
        ],
        deleted: false,
      },
      {
        id: 'wk-3', sessionId: 'ses-1213b', date: '2026-12-13', time: '08:10', kind: 'cardio',
        name: '低冲击有氧 · 室内单车', actions: ['室内单车'],
        duration: 30 * 60, sets: 1, avgRpe: 5.5, calories: 215, planDone: 1, planTotal: 1, skippedCount: 0,
        cardio: { type: '室内单车', met: 6.8, distanceKm: 11.4, calories: 215, calibrationNote: '按 64.4 kg × 6.8 MET 估算，阻尼 4 档' },
        deleted: false,
      },
      {
        // D16: 部分完成 / 跳过动作 / 提前结束会话（绝不可标记为全部完成）
        id: 'wk-4', sessionId: 'ses-1212-part', date: '2026-12-12', time: '18:20', kind: 'rehab',
        name: '膝关节稳定训练（提前收尾）', rxVersion: 'R8',
        actions: ['臀桥', '坐姿伸膝', '靠墙静蹲', '台阶上步'],
        duration: 16 * 60, sets: 6, avgRpe: 6.5, calories: 74, planDone: 2, planTotal: 4, skippedCount: 1,
        manualStop: true, stopReason: '右膝前侧微紧，跳过台阶上步并提前收尾',
        bodyFeedback: '主观偏紧，冰敷 10 分钟后缓解',
        exercises: [
          { actionId: 'act-bridge', prescriptionActionId: 'rx-bridge', name: '臀桥', side: '双侧', targetDose: '3 组 × 10 次', actualDose: '3 组 × 10 次', completed: true, skipped: false, painScore: 2, note: '' },
          { actionId: 'act-legext', prescriptionActionId: 'rx-legext', name: '坐姿伸膝', side: '右腿', targetDose: '3 组 × 12 次', actualDose: '3 组 × 12 次', completed: true, skipped: false, painScore: 2, note: '' },
          { actionId: 'act-wallsit', prescriptionActionId: 'rx-wallsit', name: '靠墙静蹲', side: '双侧', targetDose: '3 组 × 40 秒', actualDose: '1 组 × 30 秒', completed: false, skipped: false, painScore: 3, note: '完成 1 组后主动停止' },
          { actionId: 'act-stepup', prescriptionActionId: 'rx-stepup', name: '台阶上步', side: '右腿', targetDose: '2 组 × 10 次', actualDose: '未做', completed: false, skipped: true, painScore: null, note: '因发紧跳过' },
        ],
        deleted: false,
      },
      {
        id: 'wk-5', sessionId: 'ses-1211', date: '2026-12-11', time: '18:30', kind: 'rehab',
        name: '膝关节稳定与伸膝', rxVersion: 'R8',
        actions: ['坐姿伸膝', '臀桥', '靠墙静蹲'],
        duration: 24 * 60, sets: 9, avgRpe: 6.0, calories: 105, planDone: 3, planTotal: 3, skippedCount: 0,
        exercises: [
          { actionId: 'act-legext', prescriptionActionId: 'rx-legext', name: '坐姿伸膝', side: '右腿', targetDose: '3 组 × 12 次', actualDose: '3 组 × 12 次', completed: true, skipped: false, painScore: 1, note: '终端伸直顺畅' },
          { actionId: 'act-bridge', prescriptionActionId: 'rx-bridge', name: '臀桥', side: '双侧', targetDose: '3 组 × 10 次', actualDose: '3 组 × 10 次', completed: true, skipped: false, painScore: 1, note: '' },
          { actionId: 'act-wallsit', prescriptionActionId: 'rx-wallsit', name: '靠墙静蹲', side: '双侧', targetDose: '3 组 × 40 秒', actualDose: '3 组 × 40 秒', completed: true, skipped: false, painScore: 2, note: '' },
        ],
        deleted: false,
      },
      {
        id: 'wk-6', sessionId: 'ses-1210', date: '2026-12-10', time: '20:05', kind: 'strength',
        name: '上肢力量与核心', actions: ['哑铃推举', '弹力带划船'],
        duration: 22 * 60, sets: 8, avgRpe: 7.0, calories: 122, planDone: 2, planTotal: 2, skippedCount: 0,
        exercises: [
          { actionId: 'act-ohp', name: '哑铃推举', sets: 4, reps: 10, weightKg: 10, unit: 'kg', rpe: 7.0, rir: 2, volumeKg: 400, completed: true },
          { actionId: 'act-row', name: '弹力带划船', sets: 4, reps: 12, weightKg: 15, unit: 'kg', rpe: 6.5, rir: 3, volumeKg: 720, completed: true },
        ],
        deleted: false,
      },
      {
        id: 'wk-7', sessionId: 'ses-1209', date: '2026-12-09', time: '17:50', kind: 'cardio',
        name: '轻快步行', actions: ['步行'],
        duration: 28 * 60, sets: 1, avgRpe: 4.5, calories: 105, planDone: 1, planTotal: 1, skippedCount: 0,
        cardio: { type: '步行', met: 3.5, distanceKm: 2.6, calories: 105, calibrationNote: '步频平稳，次日无肿胀' },
        deleted: false,
      },
      {
        id: 'wk-8', sessionId: 'ses-1208', date: '2026-12-08', time: '19:15', kind: 'stretch',
        name: '下肢柔韧与小腿放松', actions: ['小腿后侧拉伸'],
        duration: 15 * 60, sets: 3, avgRpe: 3.5, calories: 42, planDone: 1, planTotal: 1, skippedCount: 0,
        exercises: [
          { actionId: 'act-calf-stretch', name: '小腿后侧拉伸', side: '双侧', targetDose: '3 组 × 45 秒', actualDose: '3 组 × 45 秒', completed: true, painScore: 0, note: '牵拉感温和' },
        ],
        deleted: false,
      },
      {
        id: 'wk-9', sessionId: 'ses-1205', date: '2026-12-05', time: '10:30', kind: 'rehab',
        name: '膝关节稳定训练', rxVersion: 'R7',
        actions: ['臀桥', '站姿提踵', '单腿硬拉'],
        duration: 21 * 60, sets: 8, avgRpe: 6.0, calories: 96, planDone: 3, planTotal: 3, skippedCount: 0,
        exercises: [
          { actionId: 'act-bridge', prescriptionActionId: 'rx-bridge', name: '臀桥', side: '双侧', targetDose: '3 组 × 8 次', actualDose: '3 组 × 8 次', completed: true, painScore: 2, note: '' },
          { actionId: 'act-calf', prescriptionActionId: 'rx-calf', name: '站姿提踵', side: '双侧', targetDose: '3 组 × 10 次', actualDose: '3 组 × 10 次', completed: true, painScore: 1, note: '' },
          { actionId: 'act-rdl-rehab', prescriptionActionId: 'rx-rdl', name: '单腿硬拉', side: '右腿支撑（平衡控制）', targetDose: '2 组 × 6 次', actualDose: '2 组 × 6 次', completed: true, painScore: 3, note: 'R7 阶段平衡训练' },
        ],
        deleted: false,
      },
      {
        id: 'wk-10', sessionId: 'ses-1203', date: '2026-12-03', time: '19:00', kind: 'strength',
        name: '下肢力量测试', actions: ['高脚杯深蹲', '单腿硬拉'],
        duration: 24 * 60, sets: 6, avgRpe: 7.2, calories: 130, planDone: 2, planTotal: 2, skippedCount: 0,
        exercises: [
          { actionId: 'act-goblet', name: '高脚杯深蹲', sets: 3, reps: 10, weightKg: 14, unit: 'kg', rpe: 7.0, rir: 2, volumeKg: 420, completed: true },
          { actionId: 'act-rdl-strength', name: '单腿硬拉', sets: 3, reps: 8, weightKg: 6, unit: 'kg', rpe: 7.0, rir: 3, volumeKg: 144, completed: true },
        ],
        deleted: false,
      },
      {
        id: 'wk-11', sessionId: 'ses-1202', date: '2026-12-02', time: '18:50', kind: 'cardio',
        name: '低冲击步行', actions: ['步行'], duration: 25 * 60, sets: 1, avgRpe: 4.8, calories: 94,
        cardio: { type: '步行', met: 3.5, distanceKm: 2.3, calories: 94, calibrationNote: '平路慢走' }, deleted: false,
      },
    ];

    // 历史跨月大量训练记录（2026-06 至 2026-11，用于长列表分页、热力图与单动作历史曲线）
    const historical = [];
    let seq = 20;
    for (let offset = 15; offset <= 178; offset += 2) {
      if (offset % 7 === 0) continue; // 休息日
      const d = addDays(TODAY, -offset);
      const mod = offset % 4;
      if (mod === 0) {
        historical.push({
          id: `wk-h-${seq++}`, sessionId: `ses-h-${offset}`, date: d, time: '19:10', kind: 'rehab',
          name: '膝关节基础康复', rxVersion: offset < 35 ? 'R7' : offset < 60 ? 'R6' : 'R5',
          actions: ['臀桥', '坐姿伸膝', '单腿硬拉'],
          duration: (18 + (offset % 9)) * 60, sets: 8, avgRpe: 5.5, calories: 88, planDone: 3, planTotal: 3, skippedCount: 0,
          exercises: [
            { actionId: 'act-bridge', prescriptionActionId: 'rx-bridge', name: '臀桥', side: '双侧', targetDose: '3 组 × 8 次', actualDose: '3 组 × 8 次', completed: true, painScore: 2, note: '' },
            { actionId: 'act-legext', prescriptionActionId: 'rx-legext', name: '坐姿伸膝', side: '右腿', targetDose: '3 组 × 10 次', actualDose: '3 组 × 10 次', completed: true, painScore: 2, note: '' },
            { actionId: 'act-rdl-rehab', prescriptionActionId: 'rx-rdl', name: '单腿硬拉', side: '右腿支撑（平衡控制）', targetDose: '2 组 × 6 次', actualDose: '2 组 × 6 次', completed: true, painScore: 3, note: '' },
          ],
          deleted: false,
        });
      } else if (mod === 1) {
        const wGoblet = offset > 90 ? 10 : offset > 40 ? 12 : 14;
        const wOhp = offset > 80 ? 8 : 10;
        historical.push({
          id: `wk-h-${seq++}`, sessionId: `ses-h-${offset}`, date: d, time: '19:30', kind: 'strength',
          name: '下肢与上肢力量', actions: ['高脚杯深蹲', '哑铃推举'],
          duration: (22 + (offset % 11)) * 60, sets: 7, avgRpe: 6.8, calories: 136, planDone: 2, planTotal: 2, skippedCount: 0,
          exercises: [
            { actionId: 'act-goblet', name: '高脚杯深蹲', sets: 3, reps: 10, weightKg: wGoblet, unit: 'kg', rpe: 6.8, rir: 2, volumeKg: 3 * 10 * wGoblet, completed: true },
            { actionId: 'act-ohp', name: '哑铃推举', sets: 4, reps: 10, weightKg: wOhp, unit: 'kg', rpe: 6.8, rir: 2, volumeKg: 4 * 10 * wOhp, completed: true },
          ],
          deleted: false,
        });
      } else if (mod === 2) {
        historical.push({
          id: `wk-h-${seq++}`, sessionId: `ses-h-${offset}`, date: d, time: '18:15', kind: 'cardio',
          name: '室内单车有氧', actions: ['室内单车'],
          duration: (24 + (offset % 10)) * 60, sets: 1, avgRpe: 5.0, calories: 165, planDone: 1, planTotal: 1, skippedCount: 0,
          cardio: { type: '室内单车', met: 6.8, distanceKm: 9.2, calories: 165, calibrationNote: '低阻力有氧' },
          deleted: false,
        });
      } else {
        historical.push({
          id: `wk-h-${seq++}`, sessionId: `ses-h-${offset}`, date: d, time: '20:40', kind: 'stretch',
          name: '下肢拉伸放松', actions: ['小腿后侧拉伸'],
          duration: 14 * 60, sets: 3, avgRpe: 3.0, calories: 38, planDone: 1, planTotal: 1, skippedCount: 0,
          exercises: [
            { actionId: 'act-calf-stretch', name: '小腿后侧拉伸', side: '双侧', targetDose: '3 组 × 45 秒', actualDose: '3 组 × 45 秒', completed: true, painScore: 0, note: '' },
          ],
          deleted: false,
        });
      }
    }
    return [...recent, ...historical];
  }

  function createInitialState(profileId = 'multi', miScaleEnabled = false) {
    const prof = PROFILE_PRESETS[profileId] || PROFILE_PRESETS.multi;
    const isEmpty = Boolean(prof.emptyAll);
    const singleWt = Boolean(prof.singleWeightOnly);

    const allWeights = isEmpty
      ? []
      : singleWt
        ? [{ id: 'wt-single-1', date: TODAY, time: '07:25', weight: 64.2, note: '单条基线记录', source: 'manual', deleted: false }]
        : generateWeights();

    const foods = isEmpty ? [] : generateFoods();
    const workouts = isEmpty ? [] : generateWorkouts();
    const manualExercises = isEmpty ? [] : [
      { id: 'ex-1', date: '2026-12-10', time: '18:00', type: 'strength', actionId: 'act-rdl-strength', name: '单腿硬拉', weightKg: 6, sets: 3, repsPerSet: 10, rpe: 6.5, rir: 3, minutes: 12, calories: 64, note: '哑铃负重补录', deleted: false },
      { id: 'ex-2', date: '2026-12-06', time: '17:20', type: 'walk', actionId: null, name: '户外步行', weightKg: 0, sets: 0, repsPerSet: 0, minutes: 35, calories: 132, distanceKm: 3.1, note: '公园慢走', deleted: false },
    ];

    const rehabFeedbacks = isEmpty ? [] : [
      { id: 'rf-1', date: '2026-12-08', time: '19:45', actionId: 'act-rdl-rehab', taskName: '单腿硬拉', rpe: 3, painScore: 3, painPart: '右膝髌腱下方', wantsContinue: true, noIncrease: false, keepNextTime: true, unsuitable: false, note: '离心控制时微酸', deleted: false },
      { id: 'rf-2', date: '2026-12-09', time: '18:20', actionId: null, taskName: '轻快步行', rpe: 2, painScore: 2, painPart: '右膝内侧', wantsContinue: true, noIncrease: false, keepNextTime: true, unsuitable: false, note: '步频平稳无肿胀', deleted: false },
      { id: 'rf-3', date: '2026-12-10', time: '20:30', actionId: 'act-wallsit', taskName: '靠墙静蹲', rpe: 3, painScore: 2, painPart: '右膝前侧', wantsContinue: true, noIncrease: true, keepNextTime: true, unsuitable: false, note: '建议先保持 40 秒不加量', deleted: false },
      { id: 'rf-4', date: '2026-12-11', time: '19:00', actionId: 'act-legext', taskName: '坐姿伸膝', rpe: 2, painScore: 1, painPart: '右膝', wantsContinue: true, noIncrease: false, keepNextTime: true, unsuitable: false, note: '终端伸直顺畅', deleted: false },
      { id: 'rf-5', date: '2026-12-12', time: '20:10', actionId: 'act-clam', taskName: '侧卧抬腿', rpe: 3, painScore: null, painPart: '右髋外侧', wantsContinue: true, noIncrease: true, keepNextTime: false, unsuitable: false, note: '未填写疼痛分值（仅记录观察备注）', deleted: false },
      { id: 'rf-6', date: '2026-12-13', time: '20:20', actionId: 'act-goblet', taskName: '高脚杯深蹲', rpe: 3, painScore: 2, painPart: '右膝', wantsContinue: true, noIncrease: false, keepNextTime: true, unsuitable: false, note: '无弹响，动作完整', deleted: false },
      { id: 'rf-7', date: TODAY, time: '09:50', actionId: 'act-bridge', taskName: '臀桥 + 靠墙静蹲', rpe: 2, painScore: 2, painPart: '右膝髌周', wantsContinue: true, noIncrease: false, keepNextTime: true, unsuitable: false, note: '主观感觉轻松，45° 内无痛', deleted: false },
    ];

    const rehabWeeks = [
      {
        version: 'R8',
        weekStart: '2026-12-09',
        visitDate: '2026-12-09',
        isLatestActive: true,
        clinician: '周康复师',
        note: '最新有效处方（优先于 R7 与 AI 建议）；「观察中」可按限痛区间训练，「已停做」需在档案中由康复师/用户复核解锁。',
        actions: [
          { prescriptionActionId: 'rx-bridge', actionId: 'act-bridge', name: '臀桥', status: 'active', uiStatus: 'progressed', label: '生效中（已进阶）', spec: '3 组 × 10 次 · 间歇 60 秒', painLimit: '≤2/10' },
          { prescriptionActionId: 'rx-legext', actionId: 'act-legext', name: '坐姿伸膝', status: 'active', uiStatus: 'continued', label: '生效中', spec: '3 组 × 12 次 · 间歇 45 秒', painLimit: '≤2/10' },
          { prescriptionActionId: 'rx-rdl', actionId: 'act-rdl-rehab', name: '单腿硬拉', status: 'active', uiStatus: 'continued', label: '生效中（平衡控制）', spec: '2 组 × 8 次 · 自重控稳', painLimit: '≤3/10' },
          { prescriptionActionId: 'rx-clam', actionId: 'act-clam', name: '侧卧抬腿', status: 'watch', uiStatus: 'watch', label: '观察中', spec: '2 组 × 12 次 · 疼痛 ≤3 可练，暂不加量', painLimit: '≤3/10' },
          { prescriptionActionId: 'rx-stepup', actionId: 'act-stepup', name: '台阶上步', status: 'unknown', uiStatus: 'new', label: '待补全剂量', spec: '处方未填具体台阶高度，待在档案核定', painLimit: '≤3/10' },
          { prescriptionActionId: 'rx-hop', actionId: null, name: '单脚跳', status: 'stopped', uiStatus: 'dropped', contraindicated: true, label: '已停做', spec: '落地冲击高，当前阶段禁用，需在健康档案复核', painLimit: '停做' },
        ],
      },
      {
        version: 'R7',
        weekStart: '2026-11-25',
        visitDate: '2026-11-25',
        isLatestActive: false,
        clinician: '周康复师',
        note: '历史处方快照（只读保留当时事实；不因 R8 更新而改写）。',
        actions: [
          { prescriptionActionId: 'rx-bridge', actionId: 'act-bridge', name: '臀桥', status: 'active', uiStatus: 'continued', label: '历史生效', spec: '3 组 × 8 次 · 间歇 60 秒', painLimit: '≤2/10' },
          { prescriptionActionId: 'rx-legext', actionId: 'act-legext', name: '坐姿伸膝', status: 'active', uiStatus: 'continued', label: '历史生效', spec: '3 组 × 10 次 · 间歇 45 秒', painLimit: '≤2/10' },
          { prescriptionActionId: 'rx-rdl', actionId: 'act-rdl-rehab', name: '单腿硬拉', status: 'watch', uiStatus: 'watch', label: '当时观察中', spec: '2 组 × 6 次 · 扶墙辅助', painLimit: '≤3/10' },
          { prescriptionActionId: 'rx-clam', actionId: 'act-clam', name: '侧卧抬腿', status: 'active', uiStatus: 'continued', label: '历史生效', spec: '2 组 × 10 次', painLimit: '≤3/10' },
          { prescriptionActionId: 'rx-hop', actionId: null, name: '单脚跳', status: 'stopped', uiStatus: 'dropped', contraindicated: true, label: '已停做', spec: '禁止跳跃冲击', painLimit: '停做' },
        ],
      },
      {
        version: 'R6',
        weekStart: '2026-11-11',
        visitDate: '2026-11-11',
        isLatestActive: false,
        clinician: '周康复师',
        note: '历史处方快照（早期闭链引入阶段）。',
        actions: [
          { prescriptionActionId: 'rx-bridge', actionId: 'act-bridge', name: '臀桥', status: 'active', uiStatus: 'new', label: '历史生效', spec: '2 组 × 10 次', painLimit: '≤2/10' },
          { prescriptionActionId: 'rx-legext', actionId: 'act-legext', name: '坐姿伸膝', status: 'active', uiStatus: 'continued', label: '历史生效', spec: '3 组 × 10 次', painLimit: '≤2/10' },
          { prescriptionActionId: 'rx-rdl', actionId: 'act-rdl-rehab', name: '单腿硬拉', status: 'paused', uiStatus: 'dropped', label: '当时暂停', spec: '重心切换不稳定，暂停 1 周', painLimit: '暂停' },
        ],
      },
    ];

    const dailyPlans = isEmpty ? {} : {
      [TODAY]: { restDay: false, tasks: [{ name: '膝关节稳定训练', status: 'in-progress', done: 4, total: 6 }, { name: '晚餐蛋白补足', status: 'todo' }] },
      '2026-12-13': { restDay: false, tasks: [{ name: '低冲击有氧 · 室内单车', status: 'done' }, { name: '下肢力量与稳定性', status: 'done' }] },
      '2026-12-12': { restDay: false, tasks: [{ name: '膝关节稳定训练', status: 'in-progress', done: 2, total: 4 }] },
      '2026-12-07': { restDay: true, tasks: [] },
      '2026-12-06': { restDay: false, tasks: [{ name: '周末恢复步行', status: 'todo' }] }, // 有计划未完成且仅补录步行，用于 E05/E06 区分
      '2026-12-04': { restDay: true, tasks: [] }, // 显式休息日
    };

    const reports = isEmpty ? [] : [
      {
        id: 'rep-w50',
        kind: 'weekly',
        periodKey: '2026-W50',
        periodStart: '2026-12-07',
        periodEnd: '2026-12-13',
        activeVersionId: 'ver-w50-2',
        deleted: false,
        versions: [
          {
            id: 'ver-w50-1',
            sourceType: 'offline',
            model: 'offline',
            createdAt: '2026-12-13T21:10:00+08:00',
            snapshotFingerprint: '',
            coverage: { weightDays: 6, dietDays: 6, trainingSessions: 7, totalDays: 7, isInsufficient: false },
            metrics: { weightDelta: -0.6, startWeight: 65.0, endWeight: 64.4, trainMinutes: 163, sessionCount: 7, avgKcal: 1621, cardioMinutes: 58, avgPain: 2.2 },
            summary: '第 50 周（ISO 12/07–12/13）共完成 7 次去重训练 163 分钟，体重由 65.0 kg 降至 64.4 kg（-0.60 kg）。周日下肢力量与康复共享会话已按单次 28 分钟计入。',
            highlights: ['完成下肢力量与低冲击室内单车各 1 次', '饮食日均 1621 kcal，蛋白结构稳定'],
            suggestions: ['保持低冲击与稳定训练节奏', '维持 1800 kcal 预算，不额外大幅削减碳水'],
          },
          {
            id: 'ver-w50-2',
            sourceType: 'ai-sim',
            model: 'Gemini 2.5 Pro (本地模拟)',
            createdAt: '2026-12-13T22:05:00+08:00',
            snapshotFingerprint: '',
            coverage: { weightDays: 7, dietDays: 6, trainingSessions: 8, totalDays: 7, isInsufficient: false },
            metrics: { weightDelta: -0.6, startWeight: 65.0, endWeight: 64.4, trainMinutes: 175, sessionCount: 8, avgKcal: 1621, cardioMinutes: 58, avgPain: 2.2 },
            summary: '第 50 周（ISO 12/07–12/13）累计 8 次去重训练共 175 分钟（周日共享会话只计 28 分钟），体重从 65.0 kg 稳步降至 64.4 kg（-0.60 kg）；右膝疼痛均值维持在 2.2/10。',
            highlights: ['体重 7 天内平稳下行且无剧烈波动', '高脚杯深蹲 16 kg × 10 次刷新力量表现', '周二至周日疼痛从 3/10 回落至 2/10'],
            suggestions: ['侧卧抬腿处于 R8「观察中」，下周维持 2 组不主动加量（需在 Plan Studio 审阅）', '12/06 休息日与低负载交替有效控制了髌周紧绷感'],
          },
        ],
      },
      {
        id: 'rep-w49',
        kind: 'weekly',
        periodKey: '2026-W49',
        periodStart: '2026-11-30',
        periodEnd: '2026-12-06',
        activeVersionId: 'ver-w49-1',
        deleted: false,
        versions: [
          {
            id: 'ver-w49-1',
            sourceType: 'offline',
            model: 'offline',
            createdAt: '2026-12-06T21:30:00+08:00',
            snapshotFingerprint: '',
            coverage: { weightDays: 4, dietDays: 5, trainingSessions: 4, totalDays: 7, isInsufficient: false },
            metrics: { weightDelta: -0.2, startWeight: 65.2, endWeight: 65.0, trainMinutes: 105, sessionCount: 4, avgKcal: 1680, cardioMinutes: 60, avgPain: 2.3 },
            summary: '第 49 周（跨月周 ISO 11/30–12/06）完成 4 次训练共 105 分钟，体重从 65.2 kg 降至 65.0 kg（-0.20 kg）。12/06 饮食未记录，均值按实际已录天数计算。',
            highlights: ['完成两次完整膝关节稳定训练', '低冲击步行后次日无肿胀反馈'],
            suggestions: ['下周可将低冲击有氧维持在每周 2 次'],
          },
        ],
      },
      {
        id: 'rep-w48',
        kind: 'weekly',
        periodKey: '2026-W48',
        periodStart: '2026-11-23',
        periodEnd: '2026-11-29',
        activeVersionId: 'ver-w48-1',
        deleted: false,
        versions: [
          {
            id: 'ver-w48-1',
            sourceType: 'offline',
            model: 'offline',
            createdAt: '2026-11-29T21:00:00+08:00',
            snapshotFingerprint: '',
            coverage: { weightDays: 1, dietDays: 2, trainingSessions: 2, totalDays: 7, isInsufficient: true },
            metrics: { weightDelta: null, startWeight: 65.4, endWeight: 65.4, trainMinutes: 46, sessionCount: 2, avgKcal: 1540, cardioMinutes: 24, avgPain: null },
            summary: '第 48 周（ISO 11/23–11/29）有效记录覆盖不足（仅 1 次体重测量、2 天饮食记录，疼痛评分未填写）。不足以判断体重变化趋势，暂不输出改善结论。',
            highlights: ['有记录的 2 次训练均正常完成，无不良反应报告'],
            suggestions: ['后续周期尽量每周保持至少 3 次晨起空腹体重测量，以便形成有效趋势判断'],
          },
        ],
      },
      {
        id: 'rep-m12',
        kind: 'monthly',
        periodKey: '2026-12',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        activeVersionId: 'ver-m12-2',
        deleted: false,
        versions: [
          {
            id: 'ver-m12-1',
            sourceType: 'offline',
            model: 'offline',
            createdAt: '2026-12-12T22:00:00+08:00',
            snapshotFingerprint: 'wt:9|fd:24|wk:9',
            coverage: { weightDays: 9, dietDays: 10, trainingSessions: 9, totalDays: 14, isInsufficient: false },
            metrics: { weightDelta: -0.8, startWeight: 65.2, endWeight: 64.4, trainMinutes: 199, sessionCount: 9, avgKcal: 1660, cardioMinutes: 88, avgPain: 2.2 },
            summary: '2026 年 12 月截至 12/12 累计 9 次训练 199 分钟，体重较月初下降 0.80 kg。',
            highlights: ['处方 R8 切换后疼痛维持平稳'],
            suggestions: ['月底前复核台阶上步剂量参数'],
          },
          {
            id: 'ver-m12-2',
            sourceType: 'ai-sim',
            model: 'Gemini 2.5 Pro (本地模拟)',
            createdAt: '2026-12-14T10:15:00+08:00',
            snapshotFingerprint: 'wt:11|fd:32|wk:11',
            coverage: { weightDays: 11, dietDays: 12, trainingSessions: 11, totalDays: 14, isInsufficient: false },
            metrics: { weightDelta: -1.0, startWeight: 65.2, endWeight: 64.2, trainMinutes: 253, sessionCount: 11, avgKcal: 1640, cardioMinutes: 118, avgPain: 2.1 },
            summary: '2026 年 12 月截至 12/14 共 12 天保持有效记录，累计 11 次训练 253 分钟，体重由 65.2 kg 降至 64.2 kg（-1.00 kg）。',
            highlights: ['R8 处方更新后单次负荷稳定，疼痛均值 2.1/10 无反跳', '12/06 缺失日未计入均值分母，统计口径准确'],
            suggestions: ['进入 Plan Studio 审阅「台阶上步」DoseV2 核定提案后再决定是否加入计划'],
          },
        ],
      },
      {
        id: 'rep-m11',
        kind: 'monthly',
        periodKey: '2026-11',
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        activeVersionId: 'ver-m11-1',
        deleted: false,
        versions: [
          {
            id: 'ver-m11-1',
            sourceType: 'offline',
            model: 'offline',
            createdAt: '2026-11-30T21:45:00+08:00',
            snapshotFingerprint: 'wt:8|fd:24|wk:12',
            coverage: { weightDays: 8, dietDays: 24, trainingSessions: 12, totalDays: 30, isInsufficient: false },
            metrics: { weightDelta: -0.6, startWeight: 66.0, endWeight: 65.4, trainMinutes: 248, sessionCount: 12, avgKcal: 1715, cardioMinutes: 95, avgPain: 2.5 },
            summary: '2026 年 11 月共记录 12 次训练 248 分钟、8 次体重测量，体重从 66.0 kg 降至 65.4 kg（-0.60 kg）。',
            highlights: ['从 R6 平滑过渡到 R7，闭链控制稳定性提高'],
            suggestions: ['12 月可小幅提升下肢力量负荷，维持无痛或低痛窗口'],
          },
        ],
      },
    ];

    return {
      profileId: prof.id,
      goals: [...prof.goals],
      dietGoalType: prof.dietGoalType,
      dietGoalDailyCal: prof.dietGoalDailyCal,
      heightCm: prof.heightCm,
      goalWeightKg: prof.goalWeightKg,
      experiments: { miScaleBle: Boolean(miScaleEnabled) },
      aiConfig: {
        configured: true,
        visionSupported: true,
        simulateError: 'none', // none | no-config | vision-unsupported | network-fail | timeout | empty | partial-unverified | verify-fail
        reportSimulateError: false,
        verifyPolicyMode: 'auto', // auto | required
        verifyFallback: 'block', // block | local-estimate
        taskModels: {
          'food.text': 'Gemini 2.5 Flash (模拟)',
          'food.vision': 'Gemini 2.5 Pro Vision (模拟)',
          'report.weight.weekly': 'Gemini 2.5 Pro (模拟)',
          'report.weight.monthly': 'Gemini 2.5 Pro (模拟)',
          'summary.weekly': 'Claude Sonnet 4 (模拟)',
          'summary.monthly': 'Gemini 2.5 Pro (模拟)',
        },
      },
      lens: 'overview',
      selectedDate: TODAY,
      overviewPeriod: 'week',
      overviewMetric: 'weight',
      timelineFilter: 'all',
      trainingTab: 'history',
      trainingFilter: 'all',
      trainingRange: '90d',
      trainingVisibleLimit: 18,
      weightTrendRange: 'month',
      weightGranularity: 'record',
      weightRecordRange: 'month',
      weightRecordShift: 0,
      weightShowAllOld: false,
      selectedTrendPointIdx: null,
      selectedPainIdx: null,
      selectedHeatCell: null,
      selectedRxWeek: 'R8',
      calMonth: '2026-12',
      selectedCalDate: TODAY,
      calFilter: 'all',
      reportKind: 'weekly',
      reportWeekAnchor: '2026-W50',
      reportMonthAnchor: '2026-12',
      bleSimOutcome: 'success', // success | unsupported | fail
      foods,
      foodAliasGroups: [],
      weights: allWeights,
      workouts,
      manualExercises,
      rehabFeedbacks,
      rehabWeeks,
      dailyPlans,
      reports,
      uidSeq: 500,
    };
  }

  window.RecordsFixtures = {
    TODAY,
    KCAL_PER_KJ,
    MEAL_META,
    CARDIO_MET,
    RPE_LEVELS,
    FOOD_LIBRARY,
    ACTION_LIBRARY,
    PROFILE_PRESETS,
    parseDay,
    dayKey,
    addDays,
    isoWeekKey,
    isoWeekRange,
    createInitialState,
  };
})();
