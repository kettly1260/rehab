export function createTrainingSheet(doc, className, close) {
    const make = nodes(doc);
    const dialog = make('dialog', 'tide-training-sheet ' + className);
    dialog.dataset.testid = 'training-task-shell';
    dialog.setAttribute('aria-labelledby', 'tideTrainingTitle');
    dialog.setAttribute('aria-describedby', 'tideTrainingScope');
    const head = make('header');
    const title = make('h2');
    title.id = 'tideTrainingTitle';
    const x = control(make, '×', 'td-close', () => close(true));
    x.setAttribute('aria-label', '关闭');
    x.dataset.tuAction = 'close-all';
    head.append(title, x);
    const grip = make('div', 'td-grip');
    grip.append(make('span'));
    const body = make('div', 'td-content');
    const footer = make('footer');
    dialog.append(grip, head, body, footer);
    dialog.oncancel = e => { e.preventDefault(); close(false); };
    dialog.onclick = e => {
        if (e.target !== dialog) return;
        const box = dialog.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) close(true);
    };
    return {
        dialog,
        show(view) {
            title.textContent = view.title;
            if (!dialog.open) {
                doc.body.append(dialog);
                dialog.showModal();
            }
            view.render(body, footer);
            x.focus({ preventScroll: true });
        },
        destroy() { dialog.close(); dialog.remove(); }
    };
}

export const nodes = doc => (tag, cls = '', text = '') => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (text !== '') el.textContent = String(text);
    return el;
};
/** @param {(() => unknown) | null} [action] */
export function control(make, text, cls = '', action = null) {
    const button = make('button', cls, text);
    button.type = 'button';
    if (action) button.onclick = action;
    return button;
}
