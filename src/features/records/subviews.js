import { recordsDate, shiftRecordsDay, shiftRecordsMonth, activeRecordRows, recordAmount } from './snapshot.js';
import { feedbackLog } from './tide-journal.js';
import { rehabSection, createInsightsLoader } from './tide-training-lenses.js';
import { resolveDayKey } from './index.js';

export const calendarKinds = Object.freeze([
    ['training', '训练与运动'], ['diet', '饮食'], ['weight', '体重'], ['rehab', '康复反馈']
]);

function actualValue(value) {
    return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
}

export function recordsCalendarMonth(data, month) {
    const first = recordsDate(month + '-01');
    const next = shiftRecordsMonth(month, 1);
    if (!first || !next) return { leading: 0, days: [] };
    const last = shiftRecordsDay(next + '-01', -1);
    const byDay = new Map();
    const days = Array.from({ length: Number(last.slice(8)) }, (_, i) => {
        const key = shiftRecordsDay(first, i);
        const day = { key, kinds: new Set(), minutes: 0 };
        byDay.set(key, day);
        return day;
    });
    const add = (key, kind, minutes = 0) => {
        const day = byDay.get(key);
        if (!day) return;
        day.kinds.add(kind);
        day.minutes += minutes;
    };
    const health = data.db?.health || {};
    for (const h of activeRecordRows(data, data.db?.history)) {
        const date = recordsDate(data.historyDayKey?.(h) || h.dayKey || resolveDayKey(h.date));
        add(date, 'training', recordAmount(h.duration ?? h.totalSec) / 60 || recordAmount(h.minutes ?? h.durationMin));
        if (actualValue(h.discomfort?.painScore) !== null) add(date, 'rehab');
    }
    for (const row of activeRecordRows(data, health.exerciseLogs)) add(row.date, 'training', recordAmount(row.minutes));
    for (const row of activeRecordRows(data, health.foodLogs)) add(row.date, 'diet');
    for (const row of activeRecordRows(data, health.weights)) if (recordAmount(row.weight)) add(row.date, 'weight');
    for (const plan of activeRecordRows(data, data.db?.dailyPlans)) {
        if (!byDay.has(plan.date) || !Array.isArray(plan.items)) continue;
        if (plan.items.some(item => item && !item.deleted && (item.feedback?.submittedAt ||
            actualValue(item.feedback?.painScore) !== null || actualValue(item.feedback?.rpe) !== null))) add(plan.date, 'rehab');
    }
    const leading = (new Date(first + 'T12:00:00Z').getUTCDay() + 6) % 7;
    return { leading, days };
}

export function recordsHistoryDetails(record) {
    const actions = Array.isArray(record.actions) ? record.actions.filter(Boolean) : [];
    const actual = Array.isArray(record.actualSets) ? record.actualSets.filter(Boolean) : [];
    const sets = actual.map(set => ({
        name: set.action || set.name || '动作实录',
        weight: actualValue(set.weightKg), reps: actualValue(set.reps), seconds: actualValue(set.durationSec),
        rpe: actualValue(set.rpe ?? set.extras?.rpe), rir: actualValue(set.rir ?? set.extras?.rir),
        side: set.side || '', note: set.note || ''
    }));
    const duration = actualValue(record.duration ?? record.totalSec);
    return {
        date: record.dayKey || resolveDayKey(record.date),
        duration: duration === null ? null : Math.max(0, duration),
        state: record.planManualDone ? '手动标记完成' : record.manualStop ? '提前结束' : '',
        reason: record.stopReason || record.discomfort?.note || '',
        pain: actualValue(record.discomfort?.painScore),
        cardio: record.cardio ? {
            distance: actualValue(record.cardio.distanceKm),
            calories: actualValue(record.cardio.calories),
            heartRate: actualValue(record.cardio.avgHr ?? record.avgHr),
            met: actualValue(record.cardio.met)
        } : null,
        actions: actions.map(action => ({
            name: action.name || '',
            count: Array.isArray(action.doseV2?.sets) ? action.doseV2.sets.length : actualValue(action.sets),
            reps: actualValue(action.reps),
            seconds: actualValue(action.holdSec ?? action.setDurationSec),
            side: action.doseV2?.sideMode || action.side || '',
            revision: action.rxVersion || action.prescriptionVersion ||
                (action.sourceRef?.kind === 'prescription' ? action.sourceRef.sourceRevision : '') || ''
        })),
        sets
    };
}

const detailId = 'tide-records-detail';

export function createRecordSubviews({ outlet, host, data, scope, icon, empty, escape, meals, minutes, pretty, section, onInsightsChange }) {
    let openDetail = /** @type {{element: HTMLDialogElement, dismiss: (restore?:boolean) => boolean}|null} */ (null);

    let monthCache = /** @type {{key: string, db: any, value: ReturnType<typeof recordsCalendarMonth>}|null} */ (null);

    function recordActions(record, type = 'history') {
        const manual = type === 'exercise';
        const id = escape(record.id);
        return '<button type="button" class="tr-item-btn" aria-label="' + (manual ? '编辑运动记录' : '查看训练详情') +
            '" data-rc-' + (manual ? 'edit' : 'detail') + '="' + id + '">' + icon(manual ? 'edit' : 'description') +
            '</button><button type="button" class="tr-item-btn" aria-label="' + (manual ? '删除运动记录' : '删除训练记录') +
            '" data-rc-delete="' + id + '" data-rc-delete-kind="' + type + '">' + icon('delete') + '</button>';
    }

    function trainingRecords(data, items, type) {
        const isManual = type === 'exercise';
        const rows = items.map(record => {
            if (isManual && record.id === data._editingExerciseId) return data.renderManualExerciseEditor(record);
            const label = isManual ? data.exerciseLabel(record.type, record) : (data.historyNames?.(record) || []).join('、') || '训练记录';
            const time = isManual ? record.minutes : minutes(Number(record.duration || record.totalSec) || 0);
            const load = isManual && record.type === 'strength' ? ' · ' + (data.strengthLoadLabel?.(record) || '') + ' × ' + (record.sets ?? 0) + ' × ' + (record.repsPerSet ?? 0) : '';
            const imported = isManual ? record.importedMetrics : null;
            const note = String(record.note || '');
            const metrics = imported ? [imported.sourceLabel,
                imported.avgHeartRate > 0 ? '均心率 ' + imported.avgHeartRate : '',
                imported.maxHeartRate > 0 ? '最大心率 ' + imported.maxHeartRate : '',
                imported.vo2Max > 0 ? 'VO2max ' + imported.vo2Max : '',
                imported.strengthSetsCount > 0 ? imported.strengthSetsCount + ' 组' : ''
            ].filter(part => part && !note.split(' · ').includes(part)) : [];
            const metadata = [note, ...metrics].filter(Boolean).join(' · ');
            return '<div class="tr-row">' + icon(isManual ? 'directions_walk' : 'fitness_center') + '<span><strong>' +
                escape(label) + '</strong><small>' + escape(time + ' 分钟' + load + (metadata ? ' · ' + metadata : '')) +
                '</small></span>' + recordActions(record, type) + '</div>';
        }).join('');
        const historyLink = isManual ? '' : '<button type="button" class="tr-text" data-rc-go="calendar">查看全部记录</button>';
        return section(isManual ? '当天手动运动' : '当天训练记录', rows || empty(isManual ? '当天没有补录运动。' : '当天没有训练记录。'), historyLink);
    }

    let activitySource = '';
    let activityExpanded = false;
    const activityLabels = { 'zepp-life': 'Zepp Life', 'heytap-health': '欢太健康', 'mi-scale': '小米' };
    const activityFields = [
        ['steps', '步数', '步'], ['walkingAvgHeartRate', '步行平均心率', 'bpm'], ['floors', '爬楼', '层'],
        ['distanceMeters', '步行距离', 'km'], ['exerciseMinutes', '锻炼时长', '分钟'], ['activeCaloriesKcal', '活动消耗（设备估算）', 'kcal']
    ];
    function dailyActivity(date) {
        const history = activeRecordRows(data, data.db?.health?.dailyActivity);
        if (!history.length && !activeRecordRows(data, data.db?.health?.exerciseLogs)
            .some(row => row.source === 'zepp-life' || row.source === 'heytap-health')) return '';
        const rows = history
            .filter(row => row.date === date && activityFields.some(([key]) => typeof row[key] === 'number' && Number.isFinite(row[key]) && row[key] >= 0))
            .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
        const keyFor = row => row.source + '|' + row.sourceId;
        const choices = [...new Map(rows.map(row => [keyFor(row), row]).reverse()).values()]
            .sort((a, b) => keyFor(a).localeCompare(keyFor(b)));
        const row = choices.find(item => keyFor(item) === activitySource) || choices[0];
        const sourceLabel = item => activityLabels[item.source] || item.source || '设备';
        const field = ([key, label, unit]) => {
            const value = row?.[key];
            const known = typeof value === 'number' && Number.isFinite(value) && value >= 0;
            return '<div><dt>' + label + '</dt><dd>' + (known ? escape(pretty(key === 'distanceMeters' ? value / 1000 : value, key === 'distanceMeters' ? 2 : 0)) : '—') + '</dd><small>' + (known ? unit : '未记录') + '</small></div>';
        };
        const select = choices.length > 1 ? '<div class="tr-choices" role="group" aria-label="活动数据来源">' +
            choices.map((item, n) => '<button type="button" data-rc-activity-source="' + escape(keyFor(item)) + '" aria-pressed="' + (item === row) + '">' + escape(sourceLabel(item)) + (choices.filter(other => other.source === item.source).length > 1 ? ' · ' + (n + 1) : '') + '</button>').join('') + '</div>' : '';
        const extra = activityFields.slice(3).filter(([key]) => typeof row?.[key] === 'number' && Number.isFinite(row[key]) && row[key] >= 0);
        const toggle = extra.length ? '<button type="button" class="tr-text" data-rc-activity-fold="details" aria-expanded="' + activityExpanded + '">' + (activityExpanded ? '收起' : '更多数据') + '</button>' : '';
        return section('每日活动', select + '<dl class="tr-ledger" aria-label="每日设备活动">' + activityFields.slice(0, 3).map(field).join('') + '</dl>' +
            (activityExpanded && extra.length ? '<dl class="tr-ledger">' + extra.map(field).join('') + '</dl><small>设备估算不叠加到训练或饮食预算。</small>' : '') +
            (row ? '<small>来源：' + escape(sourceLabel(row)) + '</small>' : '<small>当天暂无同步数据，不代表活动量为零。</small>'), toggle);
    }
    function activityControl(key) {
        if (key.rcActivitySource) activitySource = key.rcActivitySource;
        if (key.rcActivityFold) activityExpanded = !activityExpanded;
    }

    const insights = createInsightsLoader(host, data, scope, onInsightsChange);

    function trainingParts(snapshot, lens, selectedWeek = '') {
        if (lens === 'insights') return insights.render();
        const body = lens === 'rehab' ? rehabSection(data, snapshot, selectedWeek) :
            trainingRecords(data, snapshot.current.training, 'history');
        const extra = lens === 'history' ? dailyActivity(snapshot.date) + trainingRecords(data, snapshot.current.exercises, 'exercise') :
            lens === 'rehab' ? feedbackLog(snapshot) : '';
        return { main: body, extra, loading: false };
    }

    function calendarModel(month) {
        const db = data.db;
        const h = db?.health;
        const key = [month, db?.lastModified, db?.history?.length, db?.dailyPlans?.length, h?.weights?.length,
            h?.foodLogs?.length, h?.exerciseLogs?.length].join('|');
        if (!monthCache || monthCache.db !== db || monthCache.key !== key) {
            monthCache = { key, db, value: recordsCalendarMonth(data, month) };
        }
        return monthCache.value;
    }

    function dateInMonth(month, day) {
        const after = shiftRecordsMonth(month, 1);
        if (!after) return '';
        const end = shiftRecordsDay(after + '-01', -1);
        const dayOfMonth = Math.min(Number(end.slice(8)), Number(day.slice(8)));
        return month + '-' + String(dayOfMonth).padStart(2, '0');
    }

    const sides = { left: '左侧', right: '右侧', both: '双侧', bilateral: '双侧', 'both-sequential': '双侧依次', 'alternating': '两侧交替' };

    function fields(parts) {
        return parts.filter(Boolean).map(escape).join(' · ');
    }

    function detailsBody(record, title) {
        const { date, duration, state, reason, pain, cardio, actions, sets } = recordsHistoryDetails(record);
        const signed = (value, label) => value === null ? '' : value + label;
        const facts = fields([date, duration === null ? '未记录时长' : Math.floor(duration / 60) + ' 分 ' + (duration % 60) + ' 秒', state]);
        const notes = fields([pain === null ? '' : '疼痛 ' + pain + '/10', reason]);
        const detailRow = (name, body) => '<div class="tr-row tr-detail-row"><span><strong>' + escape(name) + '</strong><small>' + body + '</small></span></div>';
        return '<p class="tr-detail-meta">' + escape(title) + ' · ' + facts + '</p>' + (notes ? '<p>' + notes + '</p>' : '') +
            (cardio ? '<h3>有氧记录</h3>' + detailRow('实际数据', fields([
                signed(cardio.distance, ' km'), signed(cardio.calories, ' kcal（记录估算）'), signed(cardio.heartRate, ' bpm'), signed(cardio.met, ' MET')
            ]) || '未记录距离、热量或心率。') : '') +
            (actions.length ? '<h3>动作剂量快照</h3>' + actions.map(row => detailRow(row.name || '未命名动作', fields([
                signed(row.count, ' 组'), signed(row.reps, ' 次'), signed(row.seconds, ' 秒'), sides[row.side] || '',
                row.revision ? '历史处方 ' + row.revision : ''
            ]) || '未保存剂量参数')).join('') : '') +
            '<h3>实际组记录</h3>' + (sets.length ? sets.map(row => detailRow(row.name, fields([
                signed(row.weight, ' kg'), signed(row.reps, ' 次'), signed(row.seconds, ' 秒'), sides[row.side] || '',
                row.rpe === null ? '' : 'RPE ' + row.rpe, row.rir === null ? '' : 'RIR ' + row.rir, row.note
            ]) || '未保存单组参数')).join('') : empty('这条历史没有保存实际组数据。计划剂量不等于本次完成剂量。'));
    }

    function calendarGrid(month, date, today, kind = 'all') {
        const { leading, days } = calendarModel(month);
        const selected = date.slice(0, 7) === month ? date : days[0]?.key;
        const marks = calendarKinds.map(([key, name]) => '<span><i data-kind="' + key + '" aria-hidden="true"></i>' + name + '</span>').join('');
        const grid = Array.from({ length: leading }, () => '<span aria-hidden="true"></span>').join('') + days.map(day => {
            const names = calendarKinds.filter(([type]) => (kind === 'all' || kind === type) && day.kinds.has(type));
            const label = day.key + (day.key === today ? '，今天' : '') + (names.length ? '，' + names.map(([, name]) => name).join('、') : '，无记录');
            return '<button type="button" data-rc-calendar-day="' + day.key + '" tabindex="' + (day.key === selected ? '0' : '-1') +
                '" aria-pressed="' + (day.key === date) + '" aria-label="' + label + '"' + (day.key === today ? ' aria-current="date"' : '') +
                '><strong>' + Number(day.key.slice(8)) + '</strong><span class="tr-calendar-marks" aria-hidden="true">' +
                names.map(([kind]) => '<i data-kind="' + kind + '"></i>').join('') + '</span>' +
                (day.minutes > 0 && (kind === 'all' || kind === 'training') ? '<small aria-hidden="true">' + Math.round(day.minutes) + '分</small>' : '') + '</button>';
        }).join('');
        const week = ['一', '二', '三', '四', '五', '六', '日'].map(text => '<span>' + text + '</span>').join('');
        return '<section class="tr-section tr-calendar" aria-label="记录日历">' +
            '<div class="tr-calendar-week" aria-hidden="true">' + week + '</div><div class="tr-calendar-days" role="group" aria-label="日历日期">' +
            grid + '</div><div class="tr-calendar-marks tr-calendar-legend" aria-label="记录类型图例">' + marks + '</div></section>';
    }

    function calendarArchive(data, snapshot) {
        const { current, date } = snapshot;
        const dayPlans = Array.isArray(data.db?.dailyPlans) ? data.db.dailyPlans.filter(plan => plan && !plan.deleted && plan.date === date) : [];
        const tasks = dayPlans.flatMap(plan => Array.isArray(plan.items) ? plan.items.filter(task => task && !task.deleted && task.category !== 'cooldown') : []);
        const planInfo = tasks.length ? '<p class="tr-detail-meta">计划完成 ' + tasks.filter(task => task.status === 'done').length + ' / ' + tasks.length + ' 项</p>' : '';
        const section = (name, type, contents) => '<section class="tr-calendar-domain"><header><h3>' + name + '</h3>' +
            '<button type="button" class="tr-text" data-rc-drill="' + type + '">查看' + name + '</button></header>' + contents + '</section>';
        const row = (name, value, actions = '') => '<div class="tr-row"><span><strong>' + escape(name) + '</strong><small>' +
            escape(value) + '</small></span>' + actions + '</div>';
        const food = current.foods.length ? section('饮食', 'diet', current.foods.slice(0, 10).map(item =>
            row(item.name || '饮食记录', (meals[item.meal] || '饮食') + ' · ' + (item.cal == null ? '未记录热量' : item.cal + ' kcal'))).join('')) : '';
        const weight = current.weights.length ? section('体重', 'weight', current.weights.slice(0, 8).map(item =>
            row(pretty(item.weight, 2) + ' kg', item.note || '测量记录')).join('')) : '';
        const training = current.training.length || current.exercises.length ? section('训练与运动', 'training',
            current.training.slice(0, 8).map(h => row((data.historyNames?.(h) || []).join('、') || '训练记录',
                minutes(Number(h.duration || h.totalSec) || 0) + ' 分钟', recordActions(h))).join('') +
            current.exercises.slice(0, 8).map(e => row(data.exerciseLabel?.(e.type, e) || '手动运动',
                (e.minutes ?? '未记录') + ' 分钟')).join('')) : '';
        const rehab = current.feedback?.length ? section('康复反馈', 'training',
            current.feedback.slice(0, 8).map(item => row(item.name || '康复反馈',
                '疼痛 ' + (item.pain === null ? '未填写' : item.pain + '/10') + ' · RPE ' +
                (item.rpe === null ? '未填写' : item.rpe + '/5'))).join('')) : '';
        const archive = training + food + weight + rehab;
        return '<section class="tr-section tr-day-archive"><div class="tr-card-head"><h2>当日档案</h2><time datetime="' + date + '">' +
            date + '</time></div>' + planInfo + (archive || empty('当天暂无记录。空白不代表训练失败。')) + '</section>';
    }

    function showRecordDialog(trigger, id, kind) {
        if (openDetail) return;
        const records = kind === 'exercise' ? data.db?.health?.exerciseLogs : data.db?.history;
        const record = (Array.isArray(records) ? records : []).find(row => row?.id === id && !row.deleted);
        if (!record) {
            host.toast?.show?.('记录已不存在，请刷新后重试。', 'warn');
            return;
        }
        const deleting = kind !== 'detail';
        const nav = host.navStack;
        const dialog = outlet.ownerDocument.createElement('dialog');
        if (typeof dialog.showModal !== 'function') {
            host.toast?.show?.('当前浏览器无法打开这个记录浮层。', 'warn');
            return;
        }
        dialog.id = detailId;
        dialog.className = 'tr-record-detail';
        dialog.setAttribute('aria-labelledby', 'tr-detail-title');
        const heading = deleting ? '删除这条记录？' : '训练详情';
        const caption = deleting ? '' : (data.historyNames?.(record) || []).join('、') || '训练记录';
        dialog.innerHTML = '<div class="tr-detail-panel"><header><h2 id="tr-detail-title">' + heading + '</h2>' +
            '<button type="button" class="tr-item-btn" data-rc-dismiss aria-label="关闭">' + icon('close') + '</button></header>' +
            '<div class="tr-detail-body">' + (deleting ? '<p>只删除这一条记录，不会修改训练计划或处方。删除后可以撤销。</p>' :
                detailsBody(record, caption)) + '</div>' +
            (deleting ? '<footer><button type="button" class="tr-text" data-rc-dismiss>取消</button>' +
                '<button type="button" class="tr-confirm-delete" data-rc-confirm>确认删除</button></footer>' : '') + '</div>';
        const detach = (restore = true) => {
            if (openDetail?.element !== dialog) return true;
            openDetail = null;
            dialog.remove();
            if (restore && !scope.disposed && trigger.isConnected) trigger.focus({ preventScroll: true });
            return true;
        };
        const dismiss = () => {
            if (!nav?.requestClose?.('sheet', detailId)) detach();
        };
        outlet.append(dialog);
        dialog.showModal();
        openDetail = { element: dialog, dismiss: detach };
        nav?.open?.('sheet', detailId, detach);
        dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
        dialog.addEventListener('click', event => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            if (target === dialog || target.closest('[data-rc-dismiss]')) dismiss();
            else if (target.closest('[data-rc-confirm]')) {
                dismiss();
                if (kind === 'exercise') data.deleteManualExercise?.(id);
                else data.deleteHistory?.(id);
            }
        });
        dialog.querySelector('[data-rc-dismiss]')?.focus();
    }

    scope.add(() => {
        if (openDetail) {
            host.navStack?.popType?.('sheet', detailId);
            openDetail.dismiss(false);
        }
    });
    return { calendarModel, calendarGrid, calendarArchive, dateInMonth, trainingParts, activityControl, retryInsights: insights.retry, recordActions, showRecordDialog };
}
