const RECORD_VIEWS = new Set(['diet', 'weight', 'training', 'calendar']);
function resolveDayKey(value) {
    if (!value) return '';
    const s = String(value).trim();
    const dateOnly = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (dateOnly) return `${dateOnly[1]}-${dateOnly[2].padStart(2, '0')}-${dateOnly[3].padStart(2, '0')}`;
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) {
        if (d.getHours() < 4) d.setDate(d.getDate() - 1);
        return dayKey(d);
    }
    const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return '';
}

function parseDay(value) {
    const k = resolveDayKey(value);
    if (!k) return null;
    const d = new Date(`${k}T12:00:00`);
    return Number.isNaN(d.getTime()) ? null : d;
}

function dayKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function startOfWeek(date) {
    const next = new Date(date);
    const day = next.getDay() || 7;
    next.setDate(next.getDate() - day + 1);
    next.setHours(0, 0, 0, 0);
    return next;
}

function activeHistory(data) {
    const source = Array.isArray(data?.db?.history) ? data.db.history : [];
    const active = typeof data?.activeRecords === 'function' ? data.activeRecords(source) : source.filter((item) => item && !item.deleted);
    return active.filter((item) => parseDay(item?.dayKey || item?.date));
}

function durationSeconds(record) {
    const seconds = Number(record?.duration ?? record?.totalSec ?? 0);
    if (Number.isFinite(seconds) && seconds > 0) return seconds;
    const minutes = Number(record?.minutes ?? record?.durationMin ?? 0);
    return Number.isFinite(minutes) && minutes > 0 ? minutes * 60 : 0;
}

function countSessions(items) {
    const sessionSet = new Set();
    let legacy = 0;
    items.forEach((item) => {
        if (item.sessionId) sessionSet.add(item.sessionId);
        else legacy += 1;
    });
    return sessionSet.size + legacy;
}

function periodStats(history, now, period = 'week') {
    let start;
    let end;
    let previousStart;
    let previousEnd;
    if (period === 'month') {
        start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
        end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
        previousStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0);
        previousEnd = new Date(start.getTime() - 1);
    } else {
        start = startOfWeek(now);
        end = new Date(start);
        end.setDate(end.getDate() + 7);
        end.setTime(end.getTime() - 1);
        previousStart = new Date(start);
        previousStart.setDate(previousStart.getDate() - 7);
        previousEnd = new Date(start.getTime() - 1);
    }
    const recordTime = (item) => {
        if (!item) return 0;
        if (item.dayKey) {
            const pd = parseDay(item.dayKey);
            if (pd) return pd.getTime();
        }
        if (item.date) {
            const pd = parseDay(item.date);
            if (pd) return pd.getTime();
        }
        return 0;
    };
    const nowTime = now.getTime();
    const current = history.filter((item) => {
        const t = recordTime(item);
        return t && t >= start.getTime() && t <= Math.max(end.getTime(), nowTime);
    });
    const previous = history.filter((item) => {
        const t = recordTime(item);
        return t && t >= previousStart.getTime() && t <= previousEnd.getTime();
    });
    const currentSessions = countSessions(current);
    const previousSessions = countSessions(previous);
    const seconds = current.reduce((sum, item) => sum + durationSeconds(item), 0);
    const previousSeconds = previous.reduce((sum, item) => sum + durationSeconds(item), 0);
    return {
        count: currentSessions,
        actionCount: current.length,
        seconds,
        countDelta: currentSessions - previousSessions,
        secondsDelta: seconds - previousSeconds
    };
}

function streakStats(history, now) {
    const days = new Set(history.map((item) => item.dayKey || resolveDayKey(item.date)).filter(Boolean));
    let current = 0;
    let cursor = new Date(now);
    for (let i = 0; i < 366; i++) {
        const key = dayKey(cursor);
        if (!days.has(key)) {
            if (i === 0) {
                cursor.setDate(cursor.getDate() - 1);
                continue;
            }
            break;
        }
        current += 1;
        cursor.setDate(cursor.getDate() - 1);
    }
    const sorted = [...days].sort();
    let longest = 0;
    let run = 0;
    let previous = null;
    sorted.forEach((key) => {
        const date = parseDay(key);
        if (!date) return;
        if (previous && Math.round((date.getTime() - previous.getTime()) / 86400000) === 1) run += 1;
        else run = 1;
        longest = Math.max(longest, run);
        previous = date;
    });
    return { current, longest };
}

export function resolveRecordsView(data) {
    const view = String(data?.healthView || '');
    return RECORD_VIEWS.has(view) ? view : 'diet';
}

function cancelRecordsChartRuntime(data, root, host) {
    const cancel = host.cancelAnimationFrame || host.clearTimeout;
    if (data?._weightChartBindFrame) cancel?.call(host, data._weightChartBindFrame);
    if (data?._weightChartPinch?.frame) cancel?.call(host, data._weightChartPinch.frame);
    if (data) data._weightChartBindFrame = 0;
    host.clearTimeout?.(data?._weightTipTimer);
    if (data) data._weightTipTimer = 0;
    data?.clearWeightChartPinch?.();
    root.querySelectorAll('.weight-chart-wrap[data-pinch-chart]').forEach((wrap) => {
        wrap._p?.forEach?.(([type, handler]) => wrap.removeEventListener(type, handler));
        delete wrap._p;
        delete wrap._b;
    });
}

export { activeHistory, countSessions, periodStats, resolveDayKey, parseDay, streakStats };
export const recordsFeature = Object.freeze({
    id: 'records',
    async mount({ context, scope }) {
        const root = context.document?.getElementById?.('records');
        if (!root) throw new Error('Records route root missing');
        const outlet = context.document.getElementById('recordsTideRoot');
        const host = context.document.defaultView || globalThis;
        const data = context.legacy?.getData?.() || host.data;
        if (!outlet || !data) throw new Error('Records data or outlet missing');
        const { mountRecordsView } = await import('./tide-view.js');
        if (scope.disposed) return;
        root.classList.add('v7-page-shell', 'v7-page-mounted', 'v7-feature-records');
        root.dataset.v7Feature = 'records';
        root.dataset.v7Mounted = 'true';
        scope.add(() => {
            cancelRecordsChartRuntime(data, root, host);
            host.clearTimeout?.(data._healthDeckScrollTimer);
            data._healthDeckScrollTimer = 0;
            outlet.replaceChildren();
            root.classList.remove('v7-page-mounted', 'v7-feature-records');
            root.dataset.v7Mounted = 'false';
            delete root.dataset.tideRecordsReady;
            delete root.dataset.v7RecordsNavReady;
        });
        mountRecordsView({ root, outlet, host, data, scope, cancelRecordsChartRuntime });
        data.renderRecordsPage?.();
    }
});
