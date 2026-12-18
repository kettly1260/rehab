import { shortRecordsDate, shiftRecordsDay } from './snapshot.js';
import { escape, icon, empty, pretty, meals, minutes, choices, section } from './tide-journal.js';

const heading = (kicker, metric, unit, detail, controls = '') =>
    '<div class="tr-hero-head"><div><span class="tr-kicker">' + escape(kicker) + '</span>' +
    '<div class="tr-metric"><strong>' + escape(metric) + '</strong><span>' + escape(unit) + '</span></div>' +
    '<p>' + escape(detail) + '</p></div>' + controls + '</div>';
const actions = (...buttons) => '<div class="tr-actions">' + buttons.join('') + '</div>';

function dietHero(snapshot, today, quick) {
    const { target, goal, date, current: { foods, kcal, pro, carb, fat } } = snapshot;
    const historical = date !== today;
    const label = historical ? shortRecordsDate(date) : '今日';
    const remaining = goal.cal - kcal;
    const text = !foods.length ? '空白日不按 0 kcal 计。' : goal.cal
        ? (remaining < 0 ? '超过' : '距离') + '当日参考预算 ' + pretty(Math.abs(remaining)) + ' kcal'
        : foods.length + ' 条饮食记录 · 尚未设定热量目标';
    const macros = [['protein', '蛋白', pro], ['carb', '碳水', carb], ['fat', '脂肪', fat]];
    const bars = macros.map(([key, name, amount]) => {
        const limit = target[key];
        return '<div><b>' + name + ' ' + (foods.length ? pretty(amount) + 'g' : '—') + '</b>' +
            (limit ? '<small>/ ' + limit + 'g</small>' : '') +
            (limit && foods.length ? '<progress aria-label="' + name + '" max="' + limit + '" value="' +
                Math.min(limit, amount) + '"></progress>' : '') + '</div>';
    }).join('');
    return heading(label + '营养摄入 · ' + goal.label, foods.length ? pretty(kcal) : '未记饮食',
        (goal.cal ? '/ ' + pretty(goal.cal) + ' ' : '') + 'kcal', text,
        '<button type="button" class="tr-manage" data-rc-action="goal">管理</button>') +
        '<div class="tr-macros">' + bars + '</div>' +
        actions(quick('add-diet', historical ? 'AI 记录今日饮食' : 'AI 识别食物', 'photo_camera', true),
            quick('manual-diet', historical ? '手动录入今日' : '手动录入 (kcal/kJ)', 'edit'));
}

function weightHero(snapshot, quick) {
    const { latestWeight: last, previousWeight: prior } = snapshot;
    const delta = last && prior ? last.weight - prior.weight : null;
    const detail = last ? last.date + (delta === null ? '' : ' · 较上次 ' + (delta > 0 ? '+' : '') + pretty(delta, 2) + ' kg') :
        '当天及之前没有测量。';
    return heading('体重与长期趋势', last ? pretty(last.weight, 2) : '暂无体重', last ? 'kg' : '', detail) +
        actions(quick('add-weight', '记录体重', 'monitor_weight', true), quick('report', '体重周期报告', 'assignment'));
}

const trainingLenses = [['history', '训练历史'], ['rehab', '康复追踪'], ['insights', '训练洞察']];
function trainingHero(snapshot, today, quick, state) {
    const { date, summary, current, recent, daySessions } = snapshot;
    const label = date === today ? '今日' : shortRecordsDate(date);
    const period = shiftRecordsDay(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7));
    const weekly = recent.filter(([date]) => date >= period);
    const trainingDays = weekly.filter(([, row]) => row.training.length).length;
    const actualSets = weekly.flatMap(([, row]) => row.training).reduce((sum, row) =>
        sum + (Array.isArray(row.actualSets) ? row.actualSets.filter(Boolean).length : 0), 0);
    const feedback = weekly.flatMap(([, row]) => row.feedback || []);
    const average = key => {
        const values = feedback.map(row => row[key]).filter(n => n !== null);
        return values.length ? pretty(values.reduce((sum, x) => sum + x, 0) / values.length, 1) : '—';
    };
    const cells = [
        ['本周训练 / 天数', summary.count + ' 次 / ' + trainingDays + ' 天'],
        ['已记录实际组数', actualSets ? actualSets + ' 组' : '—'],
        ['本周平均 RPE', average('rpe')], ['本周疼痛均值', average('pain')]
    ].map(([name, value]) => '<div><dt>' + name + '</dt><dd>' + value + '</dd></div>').join('');
    return heading('本周训练汇总（' + shortRecordsDate(period) + ' 至' + label + '）',
        trainingDays ? minutes(summary.seconds) : '暂无训练', trainingDays ? '分钟 / 本周实际时长' : '',
        label + '训练 ' + daySessions + ' 次 · 另补录 ' + current.exercises.length + ' 条运动（' + pretty(current.exerciseMin) + ' 分钟）') +
        '<dl class="tr-training-ledger">' + cells + '</dl>' +
        actions(quick('rehab', '康复反馈', 'favorite', true), quick('add-exercise', date === today ? '补录运动 / 力量' : '补录今日运动', 'fitness_center')) +
        '<div class="tr-lens-select">' + choices('rc-training-lens', trainingLenses, state.trainingLens, '训练记录分类') + '</div>';
}

export function secondaryHero(view, snapshot, today, quick, state, subviews) {
    if (view === 'diet') return dietHero(snapshot, today, quick);
    if (view === 'weight') return weightHero(snapshot, quick);
    if (view === 'training') return trainingHero(snapshot, today, quick, state);
    const month = state.month || snapshot.date.slice(0, 7);
    const days = subviews?.calendarModel(month)?.days;
    const count = days?.filter(day => day.kinds.size).length;
    return '<div class="tr-metric"><strong>' + Number(month.slice(0, 4)) + '年' + Number(month.slice(5)) + '月</strong><span>' +
        (count == null ? '' : count + ' 天有记录 · ') + '选中 ' + snapshot.date.slice(5) + '</span></div>' +
        '<div class="tr-month-controls tr-actions"><button class="tr-quick" type="button" data-rc-month-shift="-1" aria-label="上个月">上月</button>' +
        '<button class="tr-quick" type="button" data-rc-action="today">今天</button>' +
        '<button class="tr-quick" type="button" data-rc-month-shift="1" aria-label="下个月">下月</button></div>' +
        '<label class="tr-month"><input type="month" data-rc-month-input value="' + month + '" aria-label="选择记录月份"></label>' +
        choices('rc-kind', [['all', '全部标记'], ['training', '训练 ■'], ['diet', '饮食 ●'], ['weight', '体重 ◆'], ['rehab', '康复 □']], state.kind, '日历标记');
}

function portion(data, host, item) {
    if (item.id === data._editingFoodLogId) return data.renderDietLogEditor(item);
    const nutrients = [['pro', 'P'], ['carb', 'C'], ['fat', 'F']].map(([key, label]) =>
        label + (item[key] == null ? '—' : pretty(item[key], 1) + 'g')).join(' · ');
    const evidence = host.searchEvidenceUi?.savedFood?.(item.foodEvidence, escape) || '';
    const id = escape(item.id);
    return '<div class="tr-portion"><div><strong>' + escape(item.name || '未命名食物') +
        (item.grams ? ' ' + escape(item.grams) + 'g' : '') + '</strong><small>' + nutrients + '</small></div>' +
        '<b>' + (item.cal == null ? '—' : pretty(item.cal) + ' kcal') + '</b>' +
        '<span class="tr-portion-actions"><button type="button" class="tr-item-btn" data-rc-food-edit="' + id + '" aria-label="编辑">' +
        icon('edit') + '</button><button type="button" class="tr-item-btn" data-rc-food-delete="' + id + '" aria-label="删除">' +
        icon('delete') + '</button></span>' + evidence + '</div>';
}

export function dietRecords(data, host, items) {
    const blocks = Object.entries(meals).map(([slot, title]) => {
        const rows = items.filter(item => (Object.hasOwn(meals, item.meal) ? item.meal : 'snack') === slot);
        if (!rows.length) return '';
        const collapsed = data.isCollapsed?.('diet_meal_' + slot, rows.length > 3);
        const sum = key => pretty(rows.reduce((total, item) => total + (Number(item[key]) || 0), 0));
        return '<section class="tr-meal"><button type="button" class="tr-meal-head" data-rc-meal="' + slot +
            '" aria-expanded="' + !collapsed + '">' + icon('restaurant') + '<strong>' + title + '</strong><small>' +
            rows.length + ' 项 · ' + sum('cal') + ' kcal · 蛋白 ' + sum('pro') + 'g</small>' + icon(collapsed ? 'expand_more' : 'expand_less') +
            '</button>' + (collapsed ? '' : rows.map(item => portion(data, host, item)).join('')) + '</section>';
    });
    return section('当天饮食明细', blocks.join('') || empty('当天没有饮食记录。'), '<small>按餐次归档</small>');
}

export function contextAdvice(data, host, context) {
    if (!host.ai?.cfg?.enabled && !(data.db?.aiProfiles?.length && (data.db.aiActiveId || data.db.aiProfiles[0]?.id))) return '';
    const prompts = data.contextAiPrompts?.(context) || [];
    if (!prompts.length) return '';
    return section(escape(data.contextAiTitle?.(context) || 'AI 分析'), '<div class="tr-review" data-ai-card="' + context + '">' +
        prompts.map((p, i) => '<button type="button" class="tr-row context-ai-btn" data-ai-ctx="' + context + '" data-ai-idx="' + i + '">' +
            icon('auto_awesome') + '<span>' + escape(p.label) + '</span>' + icon('chevron_right') + '</button>').join('') + '</div>');
}
