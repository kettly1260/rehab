// Present only real rehabilitation records; the Profile owns all prescription writes.
import { activeRecordRows, recordsDate, shiftRecordsDay, shortRecordsDate } from './snapshot.js';
import { escape, empty, section, icon, logBadge, minutes, pretty } from './tide-journal.js';

const follow = (id, label) => '<button type="button" class="tr-text" data-rc-action="' + id + '">' + label + '</button>';
const status = action => {
    if (action.contraindicated === true || ['dropped', 'stopped', 'paused'].includes(action.status)) return '明确停做';
    return ({ watch: '观察中', new: '新增', continued: '继续执行', progressed: '进阶 / 调剂', active: '有效' })[action.status] || '待核对';
};

function doseLabel(data, item) {
    if (status(item) === '明确停做') return '停做/不进入本周';
    if (typeof item.spec === 'string' && item.spec.trim()) return item.spec;
    if (item.spec && typeof item.spec === 'object' && typeof data.rehabSpecLabel === 'function') {
        return data.rehabSpecLabel(item.spec, item.status);
    }
    return typeof item.doseText === 'string' && item.doseText.trim() ? item.doseText : '剂量待补充';
}

export function rehabSection(data, snapshot, selected) {
    const weeks = activeRecordRows(data, data.db?.health?.rehabWeekly)
        .filter(week => recordsDate(week.weekStart || week.date) && (week.weekStart || week.date) <= snapshot.date)
        .sort((a, b) => String(b.weekStart || b.date).localeCompare(String(a.weekStart || a.date)));
    const label = week => week.rxVersion || week.prescriptionVersion || week.weekStart || week.date;
    const wk = weeks.find(row => (row.id || row.weekStart || row.date) === selected) || weeks[0];
    const visibleWeeks = weeks.slice(0, 12);
    if (wk && !visibleWeeks.includes(wk)) visibleWeeks.splice(-1, 1, wk);
    const tabs = visibleWeeks.map(row => {
        const date = String(row.weekStart || row.date);
        const short = shortRecordsDate(date);
        const display = date.slice(0, 4) === snapshot.date.slice(0, 4) ? short : date.slice(0, 4) + '/' + short;
        const version = String(label(row)).trim();
        const distinct = version !== date && version !== short && version !== display;
        const accessible = date + (distinct ? ' · ' + version : '');
        return '<button type="button" data-rc-rehab-week="' + escape(row.id || date) +
            '" aria-pressed="' + (wk === row) + '" aria-label="' + escape(accessible) + '" title="' + escape(accessible) +
            '"><span class="tr-rx-week-date">' + escape(display) + '</span>' +
            (distinct ? '<span class="tr-rx-week-version">' + escape(version) + '</span>' : '') + '</button>';
    }).join('');
    const actions = wk ? activeRecordRows(data, wk.actions || wk.items) : [];
    const rows = actions.map(item => '<div class="tr-row">' + icon('shield') + '<span><strong>' + escape(item.name || item.actionName || '未命名动作') +
        '</strong><small>' + escape(doseLabel(data, item)) + '</small></span>' +
        logBadge(status(item) === '明确停做' ? 'pain' : status(item) === '观察项' ? 'stretch' : 'rehab', status(item)) + '</div>').join('');
    const weekKey = String(wk?.weekStart || wk?.date || '');
    const weekId = String(wk?.id || weekKey);
    // Copy the current effective prescription through V04. Historical views stay read-only.
    const canImport = wk === weeks[0] && snapshot.date === recordsDate(data.logicalDateKey?.())
        && weekKey && weekId && actions.length;
    const importButton = canImport ? '<button type="button" class="tr-text" data-rc-action="rx-import-week" data-rc-week="' +
        escape(weekKey) + '" data-rc-week-id="' + escape(weekId) + '">导入至自由训练</button>' : '';
    const controls = '<div class="tr-actions">' + importButton + follow('rx-profile', '管理处方') + follow('health-profile', '健康档案') + '</div>';
    const info = wk ? '<div class="tr-review"><strong>' + (wk === weeks[0] ? '所选日期最新处方 ' : '历史处方 ') +
        escape(label(wk)) + '</strong><p>此处只读；请在「我的」核对或修改处方。</p></div>' : empty('所选日期尚无处方记录。');
    return section('康复周记录与处方', (tabs ? '<div class="tr-choices tr-rx-weeks" role="group" aria-label="处方周次">' + tabs + '</div>' : '') + info + rows + controls);
}

export function insightsSection(host, data) {
    const leads = host.prTracker?.topEntries?.(data.db, 8, true) || [];
    const records = leads.map(row => '<details class="tr-pr-row"><summary><b>' + escape(row.action) +
        '</b><span>1RM ' + pretty(row.oneRm, 1) + ' · ' + pretty(row.maxWeight, 1) + ' kg</span></summary>' +
        (row.history || []).slice(-6).reverse().map(item => '<div class="tr-row"><span>' + escape(item.date) +
            '</span><small>' + pretty(item.weightKg, 1) + ' kg × ' + pretty(item.repsPerSet) + '</small></div>').join('') + '</details>').join('');
    const heat = host.volumeHeatmap?.aggregate?.(data, 26);
    let map = '';
    if (heat?.start && heat.values) {
        const base = data.dateKey(heat.start);
        const max = Math.max(0, ...Object.values(heat.values).map(Number).filter(Number.isFinite));
        for (let w = 0; w < 26; w++) for (let d = 0; d < 7; d++) {
            const day = shiftRecordsDay(base, w * 7 + d);
            const seconds = Number(heat.values[day]) || 0;
            const level = max && seconds > 0 ? Math.min(4, Math.ceil(4 * seconds / max)) : 0;
            map += '<button type="button" data-rc-day="' + day + '" data-tr-volume="' + level + '" aria-label="' + day + ' · ' +
                minutes(seconds) + ' 分钟" title="' + day + ' · ' + minutes(seconds) + ' 分钟"></button>';
        }
    }
    return section('训练洞察', '<h3>PR 排行</h3>' + (records || empty('暂无足够的力量记录。')) +
        '<h3>训练量热力图 · 最近 26 周</h3>' + (map ? '<div class="tr-volume-map" aria-label="按日训练量">' + map + '</div>' :
            empty('暂无可显示的训练量。')), '<small>' + icon('show_chart') + '</small>');
}


// A failed runtime is not an empty training history. Only the actual insights
// lens requests the heatmap; view lifecycle still owns whether to repaint.
export function createInsightsLoader(host, data, scope, onChange) {
    let pending = false, failed = false;
    const ready = () => typeof host.volumeHeatmap?.aggregate === 'function';
    const load = () => {
        if (scope.disposed || pending || ready()) return;
        pending = true;
        failed = false;
        Promise.resolve().then(() => host.loadAppScript('volume-heatmap')).then(() => {
            if (!ready()) throw new Error('Training volume runtime missing');
        }).catch(error => {
            failed = true;
            host.errorBus?.report?.('records.tide.insights', error);
        }).finally(() => {
            pending = false;
            if (!scope.disposed) onChange();
        });
    };
    return {
        render() {
            if (ready()) return { main: insightsSection(host, data), extra: '', loading: false };
            if (!failed) load();
            return { main: section('训练洞察', failed
                ? empty('暂时无法载入训练量，记录未改动。') + follow('retry-insights', '重试')
                : empty('正在加载训练洞察…')), extra: '', loading: !failed };
        },
        retry() { load(); onChange(); }
    };
}
