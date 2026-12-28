import { shortRecordsDate, shiftRecordsDay } from './snapshot.js';
import { escape, icon, empty, pretty, meals, minutes, choices, section, logBadge } from './tide-journal.js';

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
    const extras = [item.fiber > 0 ? '纤维 ' + pretty(item.fiber,1) + 'g':'',
        item.sodium > 0 ? '钠 ' + pretty(item.sodium) + 'mg':'',item.cooking || ''].filter(Boolean);
    const evidence = host.searchEvidenceUi?.savedFood?.(item.foodEvidence, escape) || '';
    const id = escape(item.id);
    const verified = item.foodEvidence?.status === 'verified';
    const aiSource = item.source === 'ai-food-parse' || item.sourceLabel === 'AI 识别结果' || Boolean(item.foodEvidence);
    const provenance = verified ? logBadge('success', '已核实') :
        aiSource ? logBadge('pain', item.foodEvidence?.status === 'invalidated' ? '核实已失效' : 'AI 估算') :
        logBadge('weight', item.calUnit === 'kj' ? 'kJ 换算' : item.source === 'manual' ? '手动录入' :
            item.sourceLabel || (item.source === 'selected-food-source' ? '食物库' : '来源未注明'));
    return '<div class="tr-portion"><div><strong>' + escape(item.name || '未命名食物') +
        (item.grams ? ' ' + escape(item.grams) + 'g' : '') + '</strong>' + provenance + '<small>' + nutrients + '</small></div>' +
        '<b>' + (item.cal == null ? '—' : pretty(item.cal) + ' kcal') + '</b>' +
        '<span class="tr-portion-actions"><button type="button" class="tr-item-btn" data-rc-food-edit="' + id + '" aria-label="编辑">' +
        icon('edit') + '</button><button type="button" class="tr-item-btn" data-rc-food-delete="' + id + '" aria-label="删除">' +
        icon('delete') + '</button></span>' + evidence + '</div>';
}

export function dietRecords(data, host, items, canAddToday = false) {
    const blocks = Object.entries(meals).map(([slot, title]) => {
        const rows = items.filter(item => (Object.hasOwn(meals, item.meal) ? item.meal : 'snack') === slot);
        const collapsed = data.isCollapsed?.('diet_meal_' + slot, !rows.length && slot !== 'dinner');
        const sum = key => pretty(rows.reduce((total, item) => total + (Number(item[key]) || 0), 0));
        return '<section class="tr-meal"><button type="button" class="tr-meal-head" data-rc-meal="' + slot +
            '" aria-expanded="' + !collapsed + '">' + icon('restaurant') + '<strong>' + title + '</strong><small>' +
            (rows.length ? rows.length + ' 项 · ' + sum('cal') + ' kcal · 蛋白 ' + sum('pro') + 'g' : '未记录') + '</small>' + icon(collapsed ? 'expand_more' : 'expand_less') +
            '</button>' + (collapsed ? '' : (rows.map(item => portion(data, host, item)).join('') || empty('暂无这餐记录。')) +
                (canAddToday ? '<div class="tr-meal-add"><button class="tr-text" type="button" data-rc-action="manual-diet" data-rc-slot="' + slot +
                    '">+ 手动添加</button><button class="tr-text" type="button" data-rc-action="add-diet" data-rc-slot="' + slot +
                    '">+ AI 识别添加</button></div>' : '')) + '</section>';
    });
    return section('当天饮食明细', blocks.join('') || empty('当天没有饮食记录。'), '<button class="tr-text" type="button" data-rc-action="diet-dedupe">整理同类食物</button>');
}

export function contextAdvice(data, host, context) {
    if (!host.ai?.cfg?.profiles?.some(p=>p?.id) && !data.db?.aiProfiles?.some(p=>p?.id)) return '';
    const prompts = data.contextAiPrompts?.(context) || [];
    if (!prompts.length) return '';
    return section(escape(data.contextAiTitle?.(context) || 'AI 分析'), '<div class="tr-review" data-ai-card="' + context + '">' +
        prompts.map((p, i) => '<button type="button" class="tr-row context-ai-btn" data-ai-ctx="' + context + '" data-ai-idx="' + i + '">' +
            icon('auto_awesome') + '<span>' + escape(p.label) + '</span>' + icon('chevron_right') + '</button>').join('') + '</div>');
}


// The reference compares seven days of intake with a logged-day average.
// Each bar is a real date control and the dashed missing state is not a zero.
export function dietWeek(snapshot) {
    const lookup = new Map(snapshot.recent);
    const days = Array.from({length: 7}, (_, i) => {
        const date = shiftRecordsDay(snapshot.date, i - 6);
        const row = lookup.get(date);
        return { date, row, logged: Boolean(row?.foods.length) };
    });
    const max = Math.max(snapshot.goal.cal ? snapshot.goal.cal * 1.15 : 1800, 500,
        ...days.map(day => day.logged ? day.row.kcal : 0));
    const logged = days.filter(day => day.logged);
    const avg = key => logged.length ? pretty(logged.reduce((sum, day) => sum + day.row[key], 0) / logged.length) : '—';
    const bars = days.map(({date,row,logged}) => {
        const h = logged ? Math.max(2, Math.round(row.kcal / max * 100)) : 0;
        const limit = snapshot.goal.cal;
        const marker = logged ? '<rect class="tr-diet-bar-fill" x="4" y="' + (100-h) + '" width="20" height="' + h + '" rx="5"/>' :
            '<path class="tr-diet-bar-missing" d="M8 50 H20"/>';
        return '<button type="button" class="tr-diet-bar" data-rc-diet-day="' + date + '" aria-pressed="' +
            (date === snapshot.date) + '" aria-label="' + date + ' ' + (logged ? pretty(row.kcal) + ' kcal' : '无饮食记录') + '">' +
            '<small>' + (logged ? pretty(row.kcal) : '未记') + '</small><svg viewBox="0 0 28 100" aria-hidden="true">' +
            '<rect class="tr-diet-bar-track" x="4" width="20" y="0" height="100" rx="5"/>' + (logged && limit && row.kcal > limit ? marker.replace('tr-diet-bar-fill','tr-diet-bar-fill is-over') : marker) +
            '</svg><span>' + ['日','一','二','三','四','五','六'][new Date(date + 'T12:00:00Z').getUTCDay()] + '</span></button>';
    }).join('');
    return section('近 7 天热量与营养', '<div class="tr-chart"><div class="tr-card-head"><h3>近 7 天热量摄入对比</h3><small>' +
        (snapshot.goal.cal ? '参考目标 ' + pretty(snapshot.goal.cal) + ' kcal' : '未设热量目标') +
        '</small></div><div class="tr-diet-bars">' + bars + '</div><small>已记录 · 当前选中日 · 无记录（非 0 kcal）</small></div>' +
        '<dl class="tr-ledger"><div><dt>7天有效记录</dt><dd>' + logged.length + ' / 7 天</dd><small>缺失日不计均值</small></div>' +
        '<div><dt>日均热量</dt><dd>' + avg('kcal') + (logged.length ? ' kcal' : '') + '</dd><small>' +
        (logged.length ? '蛋白 ' + avg('pro') + ' g/天' : '暂无统计') + '</small></div></dl>' +
        '<div class="tr-diet-week-macros"><h3>有记录日的平均营养结构</h3>' +
        [['pro','蛋白质','protein'],['carb','碳水','carb'],['fat','脂肪','fat']].map(([key,label,goalKey])=>{
            const value=logged.length?Number(avg(key)):null, target=Number(snapshot.target?.[goalKey] || 0);
            return '<div><span>' + label + '</span><b>' + (value===null?'未记录':value+'g') + '</b>' +
                (target>0 && value!==null ? '<progress data-macro="' + key + '" aria-label="' + label + '平均摄入' + '" max="' +
                    target + '" value="' + Math.min(target,value) + '"></progress><small>参考目标 ' + target + 'g</small>' :
                    '<small>' + (target>0?'参考目标 '+target+'g':'未设目标') + '</small>') + '</div>';
        }).join('') + '</div>', '<small>点按柱形切换当日</small>');
}
