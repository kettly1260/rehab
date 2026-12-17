const WEEKDAYS = '日一二三四五六';
export const ORDERS = { 'in-progress': 0, todo: 1, done: 2, skipped: 3 };
const MEALS = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' };

export function live(data, list) {
    const values = Array.isArray(list) ? list : [];
    return data?.activeRecords ? data.activeRecords(values) : values.filter(item => item && !item.deleted);
}

function positive(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function nullableScore(value, max) {
    if (value == null || value === '' || !Number.isFinite(Number(value))) return null;
    return Math.round(Math.max(0, Math.min(max, Number(value))));
}

function dayDate(key, fallback) {
    const parts = /^(\d{4})-(\d\d)-(\d\d)$/.exec(key || '');
    return parts ? new Date(+parts[1], +parts[2] - 1, +parts[3], 12) : new Date(fallback);
}

export function dayKey(date) {
    return [date.getFullYear(), ...[date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0'))].join('-');
}

function historyKey(data, entry) {
    return data.historyDayKey?.(entry) || entry.dayKey || String(entry.date || '').slice(0, 10).replaceAll('/', '-');
}

function timeValue(value) {
    if (Number.isFinite(Number(value)) && Number(value) > 0) return Number(value);
    if (typeof value === 'string' && value.includes(':')) return Date.parse(value) || 0;
    return 0;
}

function clock(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isFinite(date.getTime())
        ? [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, '0')).join(':')
        : '—';
}

export function taskDuration(task) {
    if (task.invalidSpec) return 0;
    const seconds = positive(task.estimatedDurationSec ?? task.durationSec);
    if (seconds) return seconds;
    // A display hint is never used to populate runtime dose or claim an exact time.
    const minutes = /^\s*(?:约\s*)?(\d+(?:\.\d+)?)\s*(?:分钟|min)\s*$/i.exec(task.durationEstHint || '');
    return minutes ? positive(minutes[1]) * 60 : 0;
}

function taskDose(task) {
    const spec = task.spec || {};
    const dose = task.doseV2 || spec.doseV2;
    if (task.invalidSpec) return '待补充剂量';
    const sets = Array.isArray(dose?.sets) && dose.sets.length ? dose.sets : null;
    const count = sets?.length || positive(spec.sets);
    const common = sets?.[0]?.common || {};
    const mode = dose?.mode || spec.mode;
    const parts = count ? [count + ' 组'] : [];
    const work = positive(common.setDurationSec || common.holdSec || common.repDurationSec || spec.work);
    const reps = positive(common.reps ?? spec.reps);
    if (sets?.some((set) => JSON.stringify(set.common) !== JSON.stringify(common)) ||
        sets?.some((set) => set.left || set.right)) parts.push('分组剂量');
    else if (mode === 'timed-set' || ((mode === 'hold' || mode === 'alt-hold') && reps <= 1) || (!reps && work)) {
        if (work) parts.push(work + ' 秒');
    } else if (reps) {
        const repeated = ['hold', 'alt-hold', 'repeated-hold'].includes(mode);
        parts.push(reps + (repeated && work ? ' 次 × ' + work + ' 秒' :
            mode === 'paced-reps' && work ? ' 次 · 每次 ' + work + ' 秒' : ' 次'));
    }
    if (String(mode || '').startsWith('alt-') || spec.isAlt || String(dose?.sideMode || '').startsWith('both')) parts.push('双侧');
    return parts.length > 1 ? parts.join(' × ').replace(' × 双侧', ' · 双侧') : '待补充剂量';
}

function taskEmblem(task) {
    const name = String(task.name || '');
    if (/臀桥/.test(name)) return ['bridge', 'blue'];
    if (/蹲/.test(name)) return ['squat', 'blue'];
    if (/股四头.*等长/.test(name)) return ['leg', 'blue'];
    if (/抬高|抬腿|股四头/.test(name)) return ['leg', 'teal'];
    if (/走|跑|有氧|单车/.test(name)) return ['run', 'cardio'];
    if (task.category === 'warmup') return ['run', 'teal'];
    if (/提踵/.test(name)) return ['stretch', 'teal'];
    return ['stretch', task.category === 'main' ? 'blue' : 'teal'];
}

export function summarizeTask(task, pending) {
    const [symbol, shade] = taskEmblem(task);
    return {
        id: task.id, name: task.name || '训练动作', dose: taskDose(task), status: task.status,
        current: task === pending, symbol, shade, minutes: Math.ceil(taskDuration(task) / 60)
    };
}

function rate(data, plans) {
    if (typeof data.aggregateCompletionRate === 'function') return data.aggregateCompletionRate(plans);
    const tasks = plans.flatMap(plan => live(data, plan.items)).filter(task => task.category !== 'cooldown');
    const done = tasks.filter(task => task.status === 'done').length;
    return { done, total: tasks.length, rate: tasks.length ? done / tasks.length : 0 };
}

function activeLossGoal(goal) {
    if (!goal || goal.deleted || goal.paused || goal.status === 'paused' || goal.status === 'completed') return false;
    return goal.goalType === 'loss' || (!goal.goalType && positive(goal.targetWeight) &&
        positive(goal.currentWeight) > positive(goal.targetWeight));
}

function buildTimeline(data, { key, foods, exercises, histories, weight, plans }) {
    const logs = [];
    const mealGroups = new Map();
    for (const food of foods) {
        const meal = Object.hasOwn(MEALS, food.meal) ? food.meal : 'snack';
        const group = mealGroups.get(meal) || { time: 0, kcal: 0 };
        group.time = Math.max(group.time, timeValue(food.createdAt ?? food.updatedAt));
        group.kcal += positive(food.cal);
        mealGroups.set(meal, group);
    }
    for (const [meal, group] of mealGroups) logs.push({
        id: 'food-' + meal, time: group.time, title: MEALS[meal], value: Math.round(group.kcal) + ' kcal', route: 'diet'
    });
    for (const entry of histories) {
        const names = data.historyNames?.(entry) || [];
        logs.push({
            id: 'history-' + entry.id, time: timeValue(entry.endedAt || entry.ts || entry.date),
            title: names.join('、') || entry.cardio?.name || '训练记录',
            value: positive(entry.duration) ? Math.round(positive(entry.duration) / 60) + ' 分钟' : '', route: 'training'
        });
    }
    for (const entry of exercises) logs.push({
        id: 'exercise-' + entry.id, time: timeValue(entry.createdAt ?? entry.updatedAt),
        title: data.exerciseLabel?.(entry.type, entry) || entry.customName || entry.name || '运动记录',
        value: positive(entry.minutes) ? positive(entry.minutes) + ' 分钟' : '', route: 'training'
    });
    for (const plan of plans) for (const item of live(data, plan.items)) {
        if (item.status !== 'done' || item.category === 'cooldown') continue;
        logs.push({
            id: 'task-' + plan.id + '-' + item.id,
            time: timeValue(item.feedback?.doneAt || item.updatedAt),
            title: item.name || '计划任务', value: '已完成', route: 'training'
        });
    }
    if (weight?.date === key && positive(weight.weight)) logs.push({
        id: 'weight-' + weight.id, time: timeValue(weight.createdAt ?? weight.updatedAt),
        title: '体重', value: Number(weight.weight).toFixed(1) + ' kg', route: 'weight'
    });
    return logs.sort((a, b) => b.time - a.time).slice(0, 5).map(row => ({ ...row, clock: clock(row.time) }));
}

/** Read-only projection of the production state. No storage changes or AI calls. */
export function todaySnapshot(data, services, now = new Date()) {
    const db = data?.db || {};
    const health = db.health || {};
    const key = data.logicalDateKey?.() || data.dateKey?.(now) || dayKey(now);
    const date = dayDate(key, now);
    const allPlans = live(data, db.dailyPlans);
    const plansByDay = new Map();
    for (const plan of allPlans) {
        const list = plansByDay.get(plan.date);
        if (list) list.push(plan);
        else plansByDay.set(plan.date, [plan]);
    }
    const plans = plansByDay.get(key) || [];
    const selected = plans.find(plan => plan.id === data.selectedPlanId) || plans[0] || null;
    const items = live(data, selected?.items).slice().sort((a, b) => (ORDERS[a.status] ?? 4) - (ORDERS[b.status] ?? 4));
    const remaining = items.filter(task => task.status === 'todo' || task.status === 'in-progress');
    const pending = remaining[0] || null;
    const rawDuration = remaining.map(taskDuration);
    const duration = rawDuration.every(Boolean) ? rawDuration.reduce((n, seconds) => n + seconds, 0) : 0;
    const workouts = live(data, db.history);
    const histories = workouts.filter(entry => historyKey(data, entry) === key);
    const food = live(data, health.foodLogs).filter(row => row.date === key);
    const exercises = live(data, health.exerciseLogs).filter(row => row.date === key);
    const weights = live(data, health.weights).filter(row => positive(row.weight)).slice().sort((a, b) =>
        String(b.date || '').localeCompare(String(a.date || '')) || timeValue(b.createdAt) - timeValue(a.createdAt));
    const weight = weights.find(row => row.date === key) || weights[0] || null;
    const intake = Math.round(food.reduce((sum, row) => sum + positive(row.cal), 0));
    const protein = Math.round(food.reduce((sum, row) => sum + positive(row.pro), 0));
    const budget = Math.round(positive(health.dietGoal?.dailyCal));
    const recovery = nullableScore(data.recoveryIndex?.(db) ?? services.planAnalytics?.recoveryIndex?.(db), 100);
    let lastPain = null, lastPainTime = -1, painPart;
    const recordPain = (feedback, stamp) => {
        const pain = nullableScore(feedback?.painScore, 10);
        if (pain != null && stamp >= lastPainTime) {
            lastPain = pain;
            lastPainTime = stamp;
            painPart = feedback.painPart;
        }
    };
    for (const plan of plans) for (const item of live(data, plan.items)) {
        if (item.status === 'done') recordPain(item.feedback, timeValue(item.feedback?.doneAt ?? item.updatedAt));
    }
    for (const entry of histories) recordPain(entry.discomfort, timeValue(entry.endedAt || entry.ts || entry.date));
    const hours = now.getHours();
    const greeting = hours < 6 ? '凌晨好' : hours < 12 ? '早上好' : hours < 18 ? '下午好' : '晚上好';
    const days = Array.from({ length: 7 }, (_, i) => {
        const day = new Date(date);
        day.setDate(day.getDate() - (6 - i));
        const value = rate(data, plansByDay.get(dayKey(day)) || []);
        return { label: i === 6 ? '今' : WEEKDAYS[day.getDay()], rate: value.total ? Math.round(value.rate * 100) : null };
    });
    return {
        greeting: db.profile?.name ? greeting + '，' + db.profile.name : greeting,
        date: (date.getMonth() + 1) + '月' + date.getDate() + '日 周' + WEEKDAYS[date.getDay()],
        defaultOverview: activeLossGoal(health.dietGoal) ? 'status' : 'recovery',
        intake, protein, budget, hasFood: food.length > 0, weight: weight?.weight ?? null, recovery,
        streak: Number(data.computeStreakDays?.() || 0), pain: lastPain, painPart,
        allProgress: rate(data, plans),
        plans: plans.map(plan => ({ id: plan.id, title: plan.title || data.planTypeMeta?.(plan.type)?.label || '训练计划' })),
        selectedId: selected?.id ?? null,
        title: selected?.title || (selected && data.planTypeMeta?.(selected.type)?.label) || '今天还没有训练计划',
        selectedProgress: rate(data, selected ? [selected] : []),
        taskCount: items.length,
        remaining: remaining.length,
        minutes: duration ? Math.ceil(duration / 60) : 0,
        nextId: pending?.id ?? null,
        rows: items.slice(0, 3).map(task => summarizeTask(task, pending)),
        days,
        logs: buildTimeline(data, { key, foods: food, exercises, histories, weight, plans }),
        active: Boolean(services.workout?.isPlaying || services.cardio?.isRunning || services.trainingRuntime?.hasActiveSession?.())
    };
}
