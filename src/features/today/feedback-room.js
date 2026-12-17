// Today may read feedback, but must never invoke the Workout settlement chain.
export function openFeedback(doc, host, trigger, state, svg, closed, records) {
    const id = 'tideTodayFeedback';
    const nav = host.navStack;
    const el = (tag, name = '', value = '') => {
        const node = doc.createElement(tag);
        if (name) node.className = name;
        if (value) node.textContent = value;
        return node;
    };
    const dialog = el('dialog');
    dialog.id = id;
    dialog.setAttribute('aria-labelledby', id + 'Title');
    const grip = el('div', 'ttr-grip');
    grip.setAttribute('aria-hidden', 'true');
    grip.append(el('span'));
    const head = el('header', 'ttr-head');
    const title = el('h2', '', '不适反馈');
    title.id = id + 'Title';
    const close = el('button', 'ttr-icon ttr-close');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭');
    close.append(svg('close'));
    head.append(title, close);
    const body = el('div', 'ttr-body');
    const field = (label, value) => {
        const row = el('div', 'ttr-feedback-field');
        row.append(el('strong', '', label), el('span', '', value));
        return row;
    };
    const more = el('button', 'ttr-submit', '查看训练记录');
    more.type = 'button';
    body.append(field('部位', String(state?.painPart ?? '').trim() || '未记录'),
        field('疼痛程度', state?.pain == null ? '未记录' : state.pain + ' / 10'),
        el('p', 'ttr-note', '此处仅查看今天已保存的不适反馈，不会改变训练计划。'), more);
    dialog.append(grip, head, body);
    let done = false;
    function finish(restore = true) {
        if (done) return true;
        done = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        closed();
        if (restore && trigger?.isConnected) trigger.focus({ preventScroll: true });
        return true;
    }
    function clear(restore = false) {
        nav?.popType?.('drawer', id);
        return finish(restore);
    }
    close.onclick = () => {
        if (!nav?.requestClose?.('drawer', id)) clear(true);
    };
    dialog.oncancel = event => { event.preventDefault(); close.click(); };
    dialog.onclick = event => { if (event.target === dialog) close.click(); };
    more.onclick = () => {
        if (!nav?.replaceTopOrPushTab?.('records', id)) clear();
        records();
    };
    doc.body.append(dialog);
    dialog.showModal();
    nav?.open?.('drawer', id, finish);
    close.focus({ preventScroll: true });
    return clear;
}
