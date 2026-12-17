import { validDateKey } from './model.js';

const text = (value) => typeof value === 'string' ? value.trim() : '';
const changeLabel = new Map([
    ['pending', '待确认'], ['accepted', '已接受'], ['auto-applied', '已记录为应用'], ['applied', '已记录为应用'],
    ['rejected', '未采用'], ['blocked', '已拦截'], ['expired', '已过期']
]);
const riskLabel = new Map([['low', '低风险'], ['medium', '中风险'], ['high', '高风险']]);

function renderDiff(el, change, accepted, rejected) {
    const row = el('div', 'review-diff');
    const status = rejected.has(change.id) ? 'rejected' : text(change.status) || (accepted.has(change.id) ? 'accepted' : '');
    if (changeLabel.has(status)) row.dataset.planStudioChangeState = status;
    const label = el('div', 'plan-head');
    const before = text(change.sourceTask?.name);
    const after = text(change.targetTask?.name);
    const date = validDateKey(change.targetTask?.date) || validDateKey(change.sourceTask?.date);
    label.append(el('strong', '', [date, after || before].filter(Boolean).join(' · ')));
    if (changeLabel.has(status)) label.append(el('span', 'tag', changeLabel.get(status)));
    if (riskLabel.has(change.risk)) label.append(el('small', 'hint', riskLabel.get(change.risk)));
    const pair = el('div', 'review-compare');
    const sides = [
        ['原有安排', before || '没有对应动作', validDateKey(change.sourceTask?.date)],
        ['记录中的调整', after || (change.type === 'remove' ? '移出本次计划' : '未记录调整后动作'), validDateKey(change.targetTask?.date)]
    ];
    for (const [title, value, day] of sides) {
        const cell = el('div', 'inset');
        cell.append(el('small', '', title), el('strong', '', value));
        if (day && day !== date) cell.append(el('small', '', day));
        pair.append(cell);
    }
    row.append(label, pair);
    const delta = [['sets', '组数'], ['reps', '次数']].flatMap(([key, name]) => {
        const n = change.loadDelta?.[key];
        return Number.isSafeInteger(n) && n !== 0 ? [name + ' ' + (n > 0 ? '+' : '') + n] : [];
    });
    if (delta.length) row.append(el('small', 'hint', '已记录参数变化：' + delta.join(' · ')));
    const reason = text(change.reason);
    if (reason) row.append(el('small', 'hint', '理由：' + reason));
    return row;
}

function batchCard(el, button, batch, pendingUndo, allowUndo) {
    const article = el('article', 'review-diff');
    article.dataset.planStudioBatch = batch.id;
    article.tabIndex = -1;
    const title = el('div', 'plan-head');
    title.append(el('h3', '', batch.title), el('span', 'tag', batch.state));
    article.append(title);
    const meta = [batch.source, batch.dates.join('、')].filter(Boolean).join(' · ');
    if (meta) article.append(el('small', 'hint', meta));
    if (batch.changes.length) {
        const details = el('details', 'review-details');
        const summary = el('summary', '', '查看 ' + batch.changes.length + ' 项变更');
        details.append(summary);
        details.addEventListener('toggle', () => {
            if (!details.open || details.childElementCount > 1) return;
            const accepted = new Set(batch.accepted);
            const rejected = new Set(batch.rejected);
            const list = el('div', 'review-list');
            for (const change of batch.changes) list.append(renderDiff(el, change, accepted, rejected));
            details.append(list);
        });
        article.append(details);
    } else article.append(el('p', 'hint', '这条调整记录未保存逐项差异。'));
    if (allowUndo && batch.undo) {
        if (pendingUndo === batch.id) {
            const prompt = el('div', 'undo');
            prompt.append(el('p', '', '撤销将恢复整批保存前的安排。若这些计划后来有更新，系统会保留现在的训练进度。'),
                button('取消', 'cancelUndo', { batchId: batch.id }),
                button('确认撤销整批', 'undoBatch', { batchId: batch.id }, 'tonal'));
            article.append(prompt);
        } else article.append(button('撤销这批调整', 'promptUndo', { batchId: batch.id }));
    }
    return article;
}

export function renderStudioReview(el, button, history, actions, pendingUndo) {
    const section = (id, title, note) => {
        const card = el('section', 'brief-card');
        card.id = id;
        card.append(el('h2', '', title), el('p', 'hint', note));
        return card;
    };
    const adjust = section('psNlAdjustCard', '自然语言计划调整', '已有的今日计划编辑器会先预览与核对，不从工作台直接保存变更。');
    if (actions.adjustToday) adjust.append(button('打开今日计划 AI 调整', 'adjustToday', {}, 'tonal'));
    else adjust.append(el('p', 'hint', '当前无法从这里进入今日计划调整。'));
    const previews = history.filter((batch) => ['previewed', 'pending', 'accepted', 'rejected', 'blocked', 'expired'].includes(batch.status));
    const archived = history.filter((batch) => !previews.includes(batch));
    const review = section('psReviewListCard', '计划调整建议审阅', '只列已经保存在本机的待确认或未采用记录；没有记录不生成示例。本页不能批量接受或应用。');
    const saved = section('psAppliedHistoryCard', '调整历史', '这是保存时记录的差异，不代表当前计划或现行处方。');
    for (const [card, rows, empty] of [
        [review, previews, '暂无已保存的待审阅建议。'],
        [saved, archived, '还没有已保存的计划调整。']
    ]) {
        if (!rows.length) card.append(el('p', 'empty', empty));
        else {
            const list = el('div', 'review-list');
            for (const batch of rows) list.append(batchCard(el, button, batch, pendingUndo, Boolean(actions.undoBatch)));
            card.append(list);
        }
    }
    return [adjust, review, saved];
}
