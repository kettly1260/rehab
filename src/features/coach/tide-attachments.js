// Coach's attachment drawer reads the existing local draft; the established
// owner still picks, parses, removes and sends attachments.
const id = 'tideCoachAttachments';
const size = bytes => {
    const n = Number(bytes) || 0;
    return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
};

/** @param {HTMLElement} root @param {any} data @param {HTMLElement} trigger */
export function openTideAttachments(root, data, trigger) {
    const doc = root.ownerDocument;
    const nav = doc.defaultView?.navStack;
    if (doc.getElementById(id) || !root.classList.contains('active')) return;
    /** @template {keyof HTMLElementTagNameMap} T @param {T} tag @param {string} [cls] @param {string} [text] */
    const node = (tag, cls = '', text = '') => {
        const el = doc.createElement(tag);
        if (cls) el.className = cls;
        if (text) el.textContent = text;
        return el;
    };
    const wrap = (tag, cls, ...children) => {
        const el = node(tag, cls);
        el.append(...children);
        return el;
    };
    const button = (label, fn, cls = 'coHistoryChip') => {
        const el = node('button', cls, label);
        el.type = 'button';
        el.addEventListener('click', fn);
        return el;
    };
    const hint = text => node('small', 'coCtxNote', text);
    const dialog = node('dialog', 'tc-context-drawer');
    dialog.id = id;
    const title = node('h2', '', '附件与读取状态');
    title.id = id + 'Title';
    dialog.setAttribute('aria-labelledby', title.id);
    const close = button('×', () => dismiss(), 'tc-pill');
    close.setAttribute('aria-label', '关闭附件');
    close.autofocus = true;
    const handle = wrap('div', 'tc-drawer-handle', node('span'));
    handle.setAttribute('aria-hidden', 'true');
    const imagePicker = button('添加图片', () => pick('image'));
    const filePicker = button('添加文件', () => pick('file'));
    const counts = hint('');
    counts.setAttribute('role', 'status');
    const list = node('div', 'coCtxStack');
    const controls = wrap('section', 'coCtxCard', counts,
        hint('仅在本机准备附件，点击发送后才随提问提交。PDF、Word 等文档目前只读取文件信息。'),
        wrap('div', 'coCtxChips', imagePicker, filePicker));
    dialog.append(handle, wrap('header', 'tc-drawer-head', title, close),
        wrap('div', 'tc-evidence coCtxStack', controls, list));

    let signature = '';
    function refresh() {
        if (!dialog.open) return;
        const rows = Array.isArray(data?._adviceAttachments) ? data._adviceAttachments : [];
        const caps = data?.getAdviceAttachmentLimits?.();
        const stamp = JSON.stringify(rows.map(row => [row.id, row.status, row.size, row.readable, row.truncated, row.omitted, row.text?.length, !!row.thumb]));
        if (signature === stamp) return;
        signature = stamp;
        const keep = doc.activeElement instanceof HTMLElement ? doc.activeElement.dataset.attachmentRemove : '';
        const chars = rows.reduce((sum, row) => sum + (row.status === 'ready' && row.kind === 'text' ? row.text?.length || 0 : 0), 0);
        counts.textContent = caps
            ? '附件 ' + rows.length + '/' + caps.maxAttachments + ' · 已读入 ' + chars.toLocaleString() + ' 字符 · 单份文本上限 '
                + caps.maxTextChars.toLocaleString() + ' · 总预算 ' + caps.maxTotalTextChars.toLocaleString() + ' 字符'
            : '已添加 ' + rows.length + ' 个附件';
        imagePicker.disabled = filePicker.disabled = Boolean(caps && rows.length >= caps.maxAttachments);
        list.replaceChildren(...rows.map(row => {
            const name = String(row.name || '附件');
            const state = row.status === 'failed' ? '读取失败' : row.status === 'processing' ? '处理中'
                : row.kind === 'image' ? '图片已就绪'
                    : !row.readable ? '仅文件信息，未读取正文'
                        : row.truncated ? '正文已截断，省略 ' + (Number(row.omitted) || 0).toLocaleString() + ' 字符'
                            : row.text ? '正文已读取' : '正文为空';
            const remove = button('移除', () => {
                data?.removeAdviceAttachment?.(row.id);
                refresh();
                if (!doc.activeElement || doc.activeElement === doc.body) (filePicker.disabled ? close : filePicker).focus();
            });
            remove.dataset.attachmentRemove = row.id;
            remove.setAttribute('aria-label', '移除附件：' + name);
            const card = wrap('section', 'coCtxCard', node('strong', '', name),
                hint((row.label || '文件') + ' · ' + size(row.size) + ' · ' + state));
            const text = typeof row.text === 'string' ? row.text : '';
            if (row.kind === 'text' && text && row.status === 'ready') {
                const excerpt = node('code', '', text.slice(0, 720) + (text.length > 720 ? '…' : ''));
                card.append(wrap('details', 'coCtxFold', node('summary', '', '查看正文节选（本机）'), excerpt));
            }
            if (row.kind === 'image' && row.status === 'ready' && typeof row.thumb === 'string' && /^data:image\/(?:jpeg|png|webp);base64,/i.test(row.thumb)) {
                const img = node('img');
                img.src = row.thumb;
                img.alt = name;
                img.width = 140;
                card.append(wrap('details', 'coCtxFold', node('summary', '', '查看本机图片预览'), img));
            }
            card.append(wrap('div', 'coCtxChips', remove));
            return card;
        }));
        if (!rows.length) list.append(hint('当前没有附件。'));
        if (keep) [...list.querySelectorAll('button')].find(el => el.dataset.attachmentRemove === keep)?.focus({ preventScroll: true });
    }
    function teardown(restore = true) {
        if (!dialog.isConnected) return true;
        dialog.close();
        dialog.remove();
        if (root.classList.contains('active')) {
            const current = root.querySelector('#adviceAttachButton');
            current?.setAttribute('aria-expanded', 'false');
            if (restore) (trigger.isConnected ? trigger : /** @type {HTMLElement|null} */ (current))?.focus({ preventScroll: true });
        }
        return true;
    }
    function dismiss(restore = true) {
        if (nav?.top?.()?.id !== id) return teardown(restore);
        if (!restore) { nav.popType?.('modal', id); return teardown(false); }
        if (!nav.requestClose?.('modal', id)) return teardown();
    }
    function pick(kind) {
        // Keep the browser's file chooser inside the original trusted click.
        dialog.close();
        if (kind === 'image') data?.openAdviceImagePicker?.();
        else data?.openAdviceFilePicker?.();
        dismiss();
    }
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
    root.append(dialog);
    dialog.showModal();
    trigger.setAttribute('aria-expanded', 'true');
    nav?.open?.('modal', id, teardown);
    refresh();
    return { refresh, close: () => dismiss(false) };
}
