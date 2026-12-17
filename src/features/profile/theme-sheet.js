// One editor, presented inline in Profile or moved into a native Today dialog.
import * as palette from './tide-palette.js';
import { createAppearance } from './tide-appearance.js';

await /** @type {any} */ (window).loadAppCss('68-tide-appearance');

export function mountAppearance(content, theme) {
    theme.themeSheet?.dispose();
    const owner = theme.themeSheet = createThemeSheet(theme, content);
    return owner.dispose;
}

/** @param {HTMLElement|null} host */
export function createThemeSheet(theme, host = null) {
    const root = document.documentElement;
    const owner = root.dataset.activePage;
    const system = matchMedia('(prefers-color-scheme: dark)');
    let sheet, trigger, disposed = false;
    theme.palette = palette;
    const editor = createAppearance(theme, () => !!sheet, () => close());
    const closeInternal = () => {
        if (!sheet) return true;
        editor.cancel();
        sheet.close();
        sheet.remove();
        sheet = null;
        if (host && !disposed) {
            host.replaceChildren(editor.body);
            editor.refresh();
        } else dispose();
        trigger?.focus?.({ preventScroll: true });
        trigger = null;
        return true;
    };
    const close = () => window.navStack?.requestClose?.('modal', 'tideAppearanceDialog') || closeInternal();
    const open = from => {
        if (sheet || disposed) return;
        trigger = from;
        sheet = document.createElement('dialog');
        sheet.id = 'tideAppearanceDialog';
        sheet.setAttribute('aria-label', '主题与材质');
        const head = document.createElement('header');
        const exit = document.createElement('button');
        exit.type = 'button';
        exit.dataset.modalClose = '';
        exit.textContent = '关闭';
        exit.onclick = close;
        head.append('主题与材质', exit);
        if (host) {
            const slot = document.createElement('span');
            slot.hidden = true;
            slot.dataset.tidePaneOwner = 'appearance';
            host.replaceChildren(slot);
        }
        sheet.append(head, editor.body);
        document.body.append(sheet);
        sheet.oncancel = e => { e.preventDefault(); close(); };
        sheet.showModal();
        window.navStack?.open?.('modal', 'tideAppearanceDialog', closeInternal);
        editor.refresh();
    };
    const outside = () => root.dataset.activePage !== owner || (host && (!host.isConnected || (!sheet && !host.contains(editor.body))));
    const observer = new MutationObserver(() => { if (outside()) dispose(); });
    const refresh = () => editor.refresh();
    function dispose() {
        if (disposed) return;
        disposed = true;
        observer.disconnect();
        window.removeEventListener('pagehide', dispose);
        system.removeEventListener('change', refresh);
        if (sheet) {
            trigger = null;
            closeInternal();
            window.navStack?.popType?.('modal', 'tideAppearanceDialog');
        }
        if (theme.themeSheet === api) theme.themeSheet = null;
        editor.dispose();
    }
    const api = {
        get draft() { return editor.draft; },
        open, close, dispose, sync: editor.sync, preview: editor.preview, save: editor.save
    };
    if (host) {
        host.replaceChildren(editor.body);
        observer.observe(host, { childList: true });
    }
    observer.observe(root, { attributeFilter: ['data-active-page'] });
    window.addEventListener('pagehide', dispose);
    system.addEventListener('change', refresh);
    editor.refresh();
    return api;
}
