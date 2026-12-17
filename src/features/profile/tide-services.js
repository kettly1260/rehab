// Common vocabulary of the three frozen Profile Data panels.
const paths = {
    cloud: 'M7 18H6a4.6 4.6 0 0 1-.7-9.2A7 7 0 0 1 19 10a4.3 4.3 0 0 1-1 8h-1m-8-5 2.2 2.2 4-4.3',
    wifiOff: 'M2 2l20 20M8.5 16.5a5 5 0 0 1 6.3-.6M5 13a10 10 0 0 1 5.2-2.6m4.5.3a10 10 0 0 1 4.3 2.3M12 20h.1',
    eye: 'M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Zm10-2.8a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z',
    history: 'M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 7.5V12l3 1.8',
    bluetooth: 'm7 7.5 10 9-5 4.5V3l5 4.5-10 9',
    right: 'm9 5 7 7-7 7', down: 'M5 9l7 7 7-7', close: 'M5 5l14 14M5 19 19 5'
};
export function serviceKit(host) {
    const doc = host.document;
    const controller = new AbortController();
    const listen = (target, type, run) => target.addEventListener(type, run, { signal: controller.signal });
    const el = (tag, cls, ...children) => {
        const n = doc.createElement(tag);
        if (cls) n.className = cls;
        n.append(...children);
        return n;
    };
    const box = (cls, ...nodes) => el('div', cls, ...nodes);
    const strong = text => el('strong', '', text);
    const hint = text => el('small', 'secondary', text);
    const note = text => el('p', 'note', text);
    const actions = (...nodes) => box('tideActions', ...nodes);
    const button = (id, label, tone = '') => {
        const btn = el('button', ('tideMiniBtn ' + tone).trim(), label);
        btn.type = 'button';
        if (id) btn.id = id;
        return btn;
    };
    function svgIcon(key) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = doc.createElementNS(ns, 'svg');
        const path = doc.createElementNS(ns, 'path');
        svg.setAttribute('viewBox', '0 0 24 24');
        path.setAttribute('d', paths[key]);
        svg.append(path);
        const i = el('i', '', svg);
        i.dataset.icon = key;
        i.setAttribute('aria-hidden', 'true');
        return i;
    }
    const tag = (label, tone = '') => el('span', 'pfTagBadge ' + tone, label);
    const title = (label, description, ...badges) => box('pfCardTitle',
        box('pfRowTitleLine', strong(label), ...badges), hint(description));
    const card = (label, description, ...nodes) => el('section', 'pfCard',
        box('pfCardHead', title(label, description)), ...nodes);
    const grid = pairs => box('pfKvGrid', ...pairs.map(([key, value]) =>
        box('pfKvCell', el('span', '', key), strong(value))));
    const fold = (label, ...nodes) => el('details', 'pfFold',
        el('summary', '', el('span', '', label), svgIcon('down')), box('pfFoldBody', ...nodes));
    function row(label, description, symbol, tone, end, id = '') {
        const item = el(id ? 'button' : 'div', 'pfListRow', el('span', 'pfRowIcon ' + tone, svgIcon(symbol)),
            box('pfRowBody', box('pfRowTitleLine', strong(label)), hint(description)), box('pfRowEnd', end));
        if (id) { item.id = id; item.type = 'button'; }
        return item;
    }
    const field = (label, control) => el('label', 'tideField', el('span', '', label), control);
    function input(id, label, masked = false) {
        const control = el('input', 'tideInput');
        Object.assign(control, { id, autocomplete: 'off', spellcheck: false, autocapitalize: 'off' });
        if (!masked) return field(label, control);
        control.type = 'password';
        control.autocomplete = 'one-time-code';
        Object.assign(control.dataset, { visibilityBound: 'true', lpignore: 'true', formType: 'other' });
        control.setAttribute('data-1p-ignore', 'true');
        const reveal = button('', svgIcon('eye'));
        reveal.className = 'pfSecretEye';
        reveal.setAttribute('aria-controls', id);
        reveal.setAttribute('aria-label', '短暂显示或遮蔽：' + label);
        reveal.setAttribute('aria-pressed', 'false');
        const text = el('label', '', label);
        text.htmlFor = id;
        return box('tideField', text, box('pfSecret', control, reveal));
    }
    function bindSecrets(root) {
        for (const eye of root.querySelectorAll('.pfSecretEye')) {
            const value = eye.previousElementSibling;
            let timer;
            const mask = () => {
                host.clearTimeout(timer);
                value.type = 'password';
                eye.setAttribute('aria-pressed', 'false');
            };
            listen(eye, 'click', () => {
                if (value.type !== 'password') return mask();
                value.type = 'text';
                eye.setAttribute('aria-pressed', 'true');
                timer = host.setTimeout(mask, 3000);
            });
            listen(doc, 'visibilitychange', mask);
            controller.signal.addEventListener('abort', mask);
        }
    }
    function sheet(trigger, label, ...nodes) {
        const modal = el('dialog', 'pfServiceSheet');
        modal.id = 'pfServiceSheet';
        modal.setAttribute('aria-label', label);
        const done = button('', svgIcon('close'));
        done.className = 'pfServiceClose';
        done.setAttribute('aria-label', '关闭');
        modal.append(box('pfServiceGrip', el('span', '')), box('pfServiceHead', el('h2', '', label), done),
            box('pfServiceBody', box('tideForm', ...nodes)));
        const nav = host.navStack;
        const dismiss = () => {
            controller.signal.removeEventListener('abort', clear);
            modal.close();
            modal.remove();
            if (trigger.isConnected) trigger.focus({ preventScroll: true });
            return true;
        };
        const clear = () => {
            if (nav?.top()?.id === modal.id) nav.popType('modal', modal.id);
            dismiss();
        };
        const close = () => nav ? nav.requestClose('modal', modal.id) : dismiss();
        done.onclick = close;
        modal.oncancel = event => { event.preventDefault(); close(); };
        controller.signal.addEventListener('abort', clear, { once: true });
        trigger.closest('[data-profile-service]').append(modal);
        modal.showModal();
        nav?.open('modal', modal.id, dismiss);
        return close;
    }
    return { el, box, button, strong, hint, note, actions, icon: svgIcon, tag, title, card, grid, fold, row, field, input,
        bindSecrets, listen, sheet, dispose: () => controller.abort() };
}
