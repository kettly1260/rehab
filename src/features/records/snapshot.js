import { countSessions, resolveDayKey } from './index.js';

const DAY_MS = 86400000;
const keyPattern = /^\d{4}-\d{2}-\d{2}$/;
export const recordViews = Object.freeze([
    ['overview', '总览'], ['diet', '饮食'], ['weight', '体重'], ['training', '训练'], ['calendar', '日历']
]);

export function recordsDate(value) {
    const key = String(value || '');
    if (!keyPattern.test(key)) return '';
    const time = Date.parse(key + 'T00:00:00Z');
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === key ? key : '';
}

export function shiftRecordsDay(key, days) {
    if (!recordsDate(key) || !Number.isSafeInteger(days)) return '';
    const time = Date.parse(key + 'T00:00:00Z') + days * DAY_MS;
    return Math.abs(time) <= 8640000000000000 ? recordsDate(new Date(time).toISOString().slice(0, 10)) : '';
}

export function shortRecordsDate(key) {
    return key ? `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}` : '—';
}

export function activeRecordRows(data, items) {
    const list = Array.isArray(items) ? items : [];
    return typeof data.activeRecords === 'function' ? data.activeRecords(list) : list.filter(row => row && !row.deleted);
}

export function recordAmount(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function dayBucket() {
    return {
        foods: [], weights: [], training: [], exercises: [],
        kcal: 0, pro: 0, carb: 0, fat: 0, trainingSec: 0, exerciseMin: 0, motionCal: 0
    };
}

export function recordsSnapshot(data, day, period = 'week') {
    const db = data.db || {};
    const health = db.health || {};
    const lastDate = recordsDate(day);
    const days = new Map();
    const startDate = shiftRecordsDay(lastDate, -29);
    const periodDate = period === 'month'
        ? lastDate.slice(0, 7) + '-01'
        : shiftRecordsDay(lastDate, -((new Date(lastDate + 'T00:00:00Z').getUTCDay() + 6) % 7));
    const firstDate = startDate < periodDate ? startDate : periodDate;
    const bucket = key => {
        if (!key || key < firstDate || key > lastDate) return null;
        if (!days.has(key)) days.set(key, dayBucket());
        return days.get(key);
    };

    const weights = activeRecordRows(data, health.weights).filter(item => recordsDate(item.date) && recordAmount(item.weight));
    let latestWeight = null, previousWeight = null;
    const laterWeight = (a, b) => !b || a.date > b.date || (a.date === b.date && recordAmount(a.updatedAt) >= recordAmount(b.updatedAt));
    for (const row of weights) {
        const item = bucket(row.date);
        if (item) item.weights.push(row);
        if (row.date > lastDate) continue;
        if (laterWeight(row, latestWeight)) {
            previousWeight = latestWeight;
            latestWeight = row;
        } else if (laterWeight(row, previousWeight)) previousWeight = row;
    }

    for (const row of activeRecordRows(data, health.foodLogs)) {
        const item = bucket(recordsDate(row.date));
        if (!item) continue;
        item.foods.push(row);
        item.kcal += recordAmount(row.cal);
        item.pro += recordAmount(row.pro);
        item.carb += recordAmount(row.carb);
        item.fat += recordAmount(row.fat);
    }
    for (const row of activeRecordRows(data, db.history)) {
        const key = recordsDate(data.historyDayKey?.(row) || row.dayKey || resolveDayKey(row.date));
        const item = bucket(key);
        if (!item) continue;
        item.training.push(row);
        item.trainingSec += recordAmount(row.duration ?? row.totalSec) || recordAmount(row.minutes ?? row.durationMin) * 60;
        item.motionCal += recordAmount(row.cardio?.calories);
    }
    for (const row of activeRecordRows(data, health.exerciseLogs)) {
        const item = bucket(recordsDate(row.date));
        if (!item) continue;
        item.exercises.push(row);
        item.exerciseMin += recordAmount(row.minutes);
        item.motionCal += recordAmount(row.calories);
    }

    const recent = [...days.entries()].sort(([a], [b]) => b.localeCompare(a));
    const summary = { count: 0, seconds: 0, days: 0 };
    const periodTraining = [];
    for (const [key, item] of recent) {
        if (key < periodDate) break;
        periodTraining.push(...item.training);
        summary.seconds += item.trainingSec;
        summary.days += 1;
    }
    summary.count = countSessions(periodTraining);
    const goal = health.dietGoal || {};
    const reports = activeRecordRows(data, health.reports)
        .filter(item => item.id && ['weekly', 'monthly'].includes(item.kind) && recordsDate(item.periodEnd))
        .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
    const current = days.get(lastDate) || dayBucket();
    return {
        date: lastDate, current, recent, weights, latestWeight, previousWeight, summary, reports,
        daySessions: countSessions(current.training),
        goal: {
            label: goal.goalType === 'gain' ? '增肌目标' : goal.goalType === 'loss' ? '减脂目标' : '目标设置',
            cal: recordAmount(goal.dailyCal)
        }
    };
}

export const trendMetrics = Object.freeze([
    ['weight', '体重轨迹', 'kg'], ['diet', '热量摄入', 'kcal'],
    ['training', '训练时长', '分钟'], ['exercise', '运动时长', '分钟']
]);

export function recordsTrend(snapshot, metric, count) {
    const byDay = new Map(snapshot.recent);
    return Array.from({ length: count }, (_, i) => {
        const day = shiftRecordsDay(snapshot.date, i - count + 1);
        const r = byDay.get(day);
        let value = null;
        if (metric === 'weight' && r?.weights.length) {
            const latest = r.weights.reduce((latest, row) => recordAmount(row.updatedAt) >= recordAmount(latest.updatedAt) ? row : latest);
            value = recordAmount(latest.weight);
        }
        if (metric === 'diet' && r?.foods.length) value = Math.round(r.kcal);
        if (metric === 'training' && r?.training.length) value = +(r.trainingSec / 60).toFixed(1);
        if (metric === 'exercise' && r?.exercises.length) value = +r.exerciseMin.toFixed(1);
        return { day, value };
    });
}

export function shiftRecordsMonth(month, delta) {
    const date = recordsDate(month + '-01');
    if (!date || !Number.isSafeInteger(delta)) return '';
    const next = new Date(date + 'T12:00:00Z');
    next.setUTCMonth(next.getUTCMonth() + delta);
    return Number.isFinite(next.getTime()) ? recordsDate(next.toISOString().slice(0, 10)).slice(0, 7) : '';
}
