// Loaded only when boot cannot read the authoritative database. The caller
// establishes failing storage gates before the optional recovery UI imports.
const message = '兼容快照可能不完整。已暂停保存、备份与同步，请恢复数据库访问后刷新。已有数据未删除，请勿清除站点数据。';

/** @param {any} store */
export function showAuthorityUnavailable(store) {
    const fail = () => { throw Object.assign(new Error('本机数据库暂不可用。' + message), { code: 'AUTHORITATIVE_IDB_UNAVAILABLE' }); };
    store._storage = {
        mode: 'unavailable', blocked: true, read: fail,
        async write() { fail(); }, flushSync: fail, async remove() { fail(); }
    };
    if (!document.body || document.getElementById('rehabAuthorityUnavailable')) return;
    const modal = document.createElement('dialog');
    modal.id = 'rehabAuthorityUnavailable';
    modal.className = 'v7-surface';
    modal.setAttribute('role', 'alertdialog');
    modal.setAttribute('aria-labelledby', 'rehabAuthorityUnavailableTitle');
    modal.setAttribute('aria-describedby', 'rehabAuthorityUnavailableDetail');
    modal.style.maxWidth = 'min(32rem, calc(100vw - 32px))';
    const title = document.createElement('h2');
    title.id = 'rehabAuthorityUnavailableTitle';
    title.textContent = '本机数据库暂不可用';
    const detail = document.createElement('p');
    detail.id = 'rehabAuthorityUnavailableDetail';
    detail.textContent = message;
    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.className = 'v7-button v7-button--primary';
    refresh.textContent = '重新加载';
    refresh.onclick = () => window.location.reload();
    modal.append(title, detail, refresh);
    modal.addEventListener('cancel', event => event.preventDefault());
    document.body.append(modal);
    if (typeof modal.showModal === 'function') modal.showModal();
    else {
        modal.setAttribute('open', '');
        modal.setAttribute('aria-modal', 'true');
        modal.style.position = 'fixed'; modal.style.zIndex = '2147483647';
        for (const node of document.body.children) if (node !== modal) node.setAttribute('inert', '');
        refresh.focus();
    }
}
