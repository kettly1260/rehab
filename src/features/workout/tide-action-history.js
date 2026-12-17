import { createTrainingSheet, nodes, control } from './tide-training-sheet.js';

export async function showWorkoutActionHistory(view, name, goBack) {
    const { host, root } = view;
    const doc = root.ownerDocument;
    const make = nodes(doc);
    const nav = host.navStack;
    const api = host.actionHistory;
    const id = 'tide-workout-action-history';
    const current = () => root.classList.contains('active') && !view.active;
    const allowed = () => current() && nav?.top?.()?.type !== 'modal' && !doc.querySelector('dialog[open]');
    if (!allowed() || !api?.workoutRows) return false;
    await host.loadAppCss('65-tide-training-sheet');
    if (!allowed()) return false;
    let open = true, returning = true, days = 90, metric = 'weight', frame = 0;
    const remove = () => {
        if (!open) return true;
        open = false;
        if (frame) host.cancelAnimationFrame(frame);
        sheet.destroy();
        view.infoOnHub = view.dismissInfo = undefined;
        if (returning && current()) host.setTimeout(() => { if (allowed()) goBack(); }, 140);
        return true;
    };
    const close = () => nav?.requestClose?.('modal', id) || remove();
    const sheet = createTrainingSheet(doc, 'tw-info-sheet tw-stop-sheet', close, root);
    sheet.dialog.id = id;
    sheet.dialog.dataset.testid = id;
    const state = make('p', 'tw-info-note', '只读查看该动作已记录的训练数据。');
    state.id = 'tideTrainingScope';
    const measures = make('div', 'tw-form');
    const chart = make('canvas', 'tw-action-chart');
    chart.height = 160;
    chart.setAttribute('aria-hidden', 'true');
    const stats = make('p', 'tw-info-excerpt');
    const list = make('ul', 'tw-info-list');
    const menu = (label, rows, value) => {
        const group = make('div', 'tw-form-pills');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', label);
        for (const [key, copy] of rows) {
            const button = control(make, copy, '', () => {
                if (typeof key === 'number') days = key;
                else metric = key;
                draw();
            });
            button.dataset.key = String(key);
            button.setAttribute('aria-pressed', String(key === value));
            group.append(button);
        }
        measures.append(group);
        return group;
    };
    const metrics = api.workoutRows(name, days).metrics;
    const rangeRow = menu('时间范围', [30, 90, 365].map(days => [days, days + '天']), days);
    const metricRow = menu('指标', metrics, metric);
    function draw() {
        const { points, summary } = api.workoutRows(name, days);
        stats.textContent = summary || '暂无个人最佳记录';
        chart.hidden = points.length === 0;
        list.replaceChildren(...points.slice(-20).reverse().map(point => {
            const row = make('li', 'tw-action-history-row');
            row.append(make('strong', '', point.date.toLocaleDateString('zh-CN')),
                make('span', '', point.setsText), make('small', '', point.note || ''));
            return row;
        }));
        if (!points.length) list.append(make('li', 'tw-info-note', '这个时间范围内暂无动作历史。'));
        const select = (row, key) => {
            for (const item of row.children) item.setAttribute('aria-pressed', String(item.dataset.key === String(key)));
        };
        select(rangeRow, days);
        select(metricRow, metric);
        if (frame) host.cancelAnimationFrame(frame);
        if (points.length) frame = host.requestAnimationFrame(() => { if (open) api.drawWorkoutChart(chart, points, metric); });
    }
    sheet.show({
        title: '动作历史 · ' + name,
        render(body, footer) { body.append(state, measures, chart, stats, list); footer.append(control(make, '返回补录', '', close)); }
    });
    nav?.open?.('modal', id, remove);
    view.infoOnHub = true;
    view.dismissInfo = () => { returning = false; nav?.popType?.('modal', id); remove(); };
    draw();
    return true;
}
