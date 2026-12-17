// One set of DOM primitives shared by the health editors. These are the
// Profile studio surfaces; no template HTML is copied from older modals.
export function paneKit({ host }) {
    const doc = host.document;
    const el = (type, cls = '', text = '') => {
        const n = doc.createElement(type);
        if (cls) n.className = cls;
        if (text !== '') n.textContent = text;
        return n;
    };
    const wrap = (name, ...children) => {
        const n = el('div', name);
        n.append(...children.filter(Boolean));
        return n;
    };
    const btn = (text, click, tone = '', id = '') => {
        const n = el('button', ('tideMiniBtn ' + tone).trim(), text);
        n.type = 'button';
        if (id) n.id = id;
        n.addEventListener('click', click);
        return n;
    };
    const badge = (text, tone = '') => el('span', ('pfTagBadge ' + tone).trim(), text);
    const note = text => el('p', 'note', text);
    const icon = glyph => {
        const n = el('span', 'material-symbols-rounded', glyph);
        n.setAttribute('aria-hidden', 'true');
        return n;
    };
    const card = (title, sub, content, action = null, label = null) => {
        const block = el('section', 'pfCard');
        const name = el('strong', '', title);
        name.setAttribute('role', 'heading');
        name.setAttribute('aria-level', '2');
        block.append(wrap('pfCardHead', wrap('pfCardTitle', wrap('pfRowTitleLine', name, label),
            sub && el('small', '', sub)), action), ...content.filter(Boolean));
        return block;
    };
    const field = (title, input) => {
        const n = el('label', 'tideField');
        n.append(el('span', '', title), input);
        return n;
    };
    const input = (id, value, type = 'text', attrs = {}) => {
        const area = type === 'textarea';
        const n = el(area ? 'textarea' : 'input', area ? 'tideTextarea' : 'tideInput');
        if (!area) n.type = type;
        if (id) n.id = id;
        Object.assign(n, attrs);
        n.value = value ?? '';
        return n;
    };
    const select = (id, value, options) => {
        const n = el('select', 'tideSelect');
        if (id) n.id = id;
        for (const [key, title] of options) {
            const option = el('option', '', title);
            option.value = key;
            option.selected = key === value;
            n.append(option);
        }
        return n;
    };
    const kv = pairs => wrap('pfKvGrid', ...pairs.map(([key, value]) =>
        wrap('pfKvCell', el('span', '', key + ' '), el('strong', '', value))));
    const fold = (title, children) => {
        const n = el('details', 'pfFold');
        const name = el('summary');
        name.append(el('span', '', title), icon('expand_more'));
        n.append(name, wrap('pfFoldBody', ...children));
        return n;
    };
    const row = (glyph, title, sub, mark, click) => {
        const n = btn('', click);
        n.className = 'pfListRow';
        n.append(wrap('pfRowIcon', icon(glyph)), wrap('pfRowBody',
            wrap('pfRowTitleLine', el('strong', '', title), mark), el('small', '', sub)),
        wrap('pfRowEnd', icon('chevron_right')));
        return n;
    };
    return { el, wrap, btn, badge, note, icon, card, field, input, select, kv, fold, row };
}
