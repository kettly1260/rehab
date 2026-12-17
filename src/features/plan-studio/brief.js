import { shiftPlanDate } from './model.js';

// In production only today's and the seven-day generation routes are available.
export function renderStudioBrief(el, button, today, goals, actions, facts) {
    const card = (id, title, description) => {
        const section = el('section', 'brief-card');
        section.id = id;
        section.append(el('h2', '', title), el('p', 'hint', description));
        return section;
    };
    const cell = (label, value, note = '') => {
        const node = el('div', 'inset');
        node.append(el('small', '', label), el('strong', '', value));
        if (note) node.append(el('p', 'hint', note));
        return node;
    };
    const period = card('psPeriodConfigCard', '训练计划覆盖周期（与体型目标周期相互独立）',
        '可生成今天或从今天起 7 天的训练建议；不改变已保存的体型目标。');
    if (goals.days !== null) period.append(el('p', 'brief-badge', '已保存的体型周期：' + goals.days + ' 天（独立）'));
    const scopes = el('div', 'brief-grid');
    scopes.append(cell('今日计划', today), cell('1 周', today + ' 至 ' + shiftPlanDate(today, 6)));
    period.append(scopes, el('p', 'hint', '暂不支持从任意日期起生成、自定义训练周期或延续下一阶段。'));

    const brief = card('psPlanBriefCard', 'AI 生成前计划简报',
        '直接核对本机保存的目标与当前有效处方，不用重新填写已有信息。');
    const grid = el('div', 'brief-grid');
    grid.append(cell('本次计划目标与独立预算',
        goals.sessions === null ? '未设置每周训练目标' : '每周训练目标 ' + goals.sessions + ' 次',
        '这是已保存的训练频次，不是本次时间预算。'));
    for (const fact of facts) {
        const colon = fact.indexOf('：');
        if (colon < 0) grid.append(cell('本机可用时间与核对状态', fact));
        else grid.append(cell(fact.slice(0, colon + 1), fact.slice(colon + 1)));
    }
    if (goals.confirmed) grid.append(cell('已确认体型目标', [
        goals.direction, goals.targetWeight === null ? '' : '目标 ' + goals.targetWeight + ' kg',
        goals.days === null ? '' : goals.days + ' 天'
    ].filter(Boolean).join(' · ') || '已保存目标', '体型周期不用于生成训练日程。'));
    brief.append(grid);
    const controls = el('div', 'actions');
    if (actions.generateToday) controls.append(button('生成今日计划', 'generateToday', {}, 'tonal'));
    if (actions.generateWeek) controls.append(button('从今天起生成 7 天', 'generateWeek', {}, 'filled'));
    if (controls.childElementCount) brief.append(controls);
    else brief.append(el('p', 'hint', '当前不能从这里打开计划生成。'));
    brief.append(el('p', 'hint', '先选目标再预览，确认后才保存。'));
    return [period, brief];
}
