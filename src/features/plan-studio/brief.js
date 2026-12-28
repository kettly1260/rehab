import { shiftPlanDate, studioGenerationDates } from './model.js';

// Custom scope is one bounded AI generation batch, not a multiweek scheduler.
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
        '可生成今天、从今天起 7 天或指定未来日期的 1–7 天训练建议；体型目标保持独立。');
    if (goals.days !== null) period.append(el('p', 'brief-badge', '已保存的体型周期：' + goals.days + ' 天（独立）'));
    const scopes = el('div', 'brief-grid');
    scopes.append(cell('今日计划', today), cell('1 周', today + ' 至 ' + shiftPlanDate(today, 6)));
    period.append(scopes);
    if (actions.generateCustom) {
        const form = el('div', 'brief-grid');
        const createDate = (key, label, initial) => {
            const wrap = el('label', 'inset');
            const input = el('input', 'period-date');
            input.type = 'date';
            input.dataset.studioPeriod = key;
            input.min = today;
            input.value = initial;
            wrap.append(el('small', '', label), input);
            form.append(wrap);
            return input;
        };
        const start = createDate('start', '自定义开始日期', today);
        const end = createDate('end', '自定义结束日期', shiftPlanDate(today, 6));
        const note = el('p', 'hint');
        note.setAttribute('aria-live', 'polite');
        const go = button('按所选日期生成 AI 草稿', 'generateCustom', {}, 'tonal');
        const update = () => {
            end.min = start.value >= today ? start.value : today;
            const dates = studioGenerationDates(start.value, end.value, today);
            go.disabled = !dates.length;
            note.textContent = dates.length
                ? '当前覆盖：' + dates[0] + ' 至 ' + dates.at(-1) + '（共 ' + dates.length + ' 天）'
                : '请选择今天或未来的连续 1–7 天。';
        };
        start.addEventListener('change', () => {
            // Start changes do not silently change the requested end.
            update();
        });
        end.addEventListener('change', update);
        update();
        period.append(form, note, go);
    }
    period.append(el('p', 'hint', '暂不支持跨 7 天批量生成或延续下一阶段。手动创建仍仅用于今日。'));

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
