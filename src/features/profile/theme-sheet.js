// The global palette still uses the existing configuration. Only this dialog
// keeps a transient draft, and only its Save invokes the existing persist.
export function createThemeSheet(theme) {
    const { document } = window;
    const root = document.documentElement;
    const sheet = document.getElementById('themeSheet');
    const status = document.getElementById('themePreviewStatus');
    const saveButton = /** @type {HTMLButtonElement|null} */ (document.getElementById('themeSheetSave'));
    if (!sheet) throw new Error('Theme sheet missing');
    const focus = node => node?.focus?.({ preventScroll: true });
    let draft, trigger, observer;
    const dirty = () => draft && ['mode', 'seed', 'colorMode'].some(key => draft[key] !== theme.cfg[key]);
    const notify = (state) => {
        const message = status?.dataset[state];
        if (status && status.textContent !== message) status.textContent = message || '';
        if (saveButton) saveButton.disabled = !dirty();
    };
    const closeInternal = () => {
        if (!draft) return true;
        const restore = dirty();
        draft = null;
        observer?.disconnect();
        sheet.classList.add('hidden');
        sheet.setAttribute('aria-hidden', 'true');
        window.focusTrap?.release?.();
        sheet.removeEventListener('keydown', escape);
        window.removeEventListener('pagehide', closeInternal);
        if (restore) theme.paint(theme.cfg, true);
        focus(trigger);
        trigger = null;
        return true;
    };
    const close = () => window.navStack?.requestClose?.('modal', 'themeSheet') || closeInternal();
    const escape = event => {
        if (event.key === 'Escape' && !event.isComposing) close();
    };
    return {
        get draft() { return draft; },
        open(from, language) {
            if (!sheet?.classList.contains('hidden')) return;
            trigger = from;
            draft = theme.cfg;
            theme.syncUI(draft);
            notify('clean');
            const locale = /** @type {HTMLSelectElement|null} */ (document.getElementById('localeSelectSheet'));
            if (locale) locale.value = language;
            const owner = root.dataset.activePage;
            observer = new MutationObserver(() => {
                if (root.dataset.activePage === owner) return;
                trigger = null;
                closeInternal();
                window.navStack?.popType?.('modal', 'themeSheet');
            });
            observer.observe(root, { attributeFilter: ['data-active-page'] });
            sheet.classList.remove('hidden');
            sheet.setAttribute('aria-hidden', 'false');
            window.navStack?.open?.('modal', 'themeSheet', closeInternal);
            window.addEventListener('pagehide', closeInternal);
            if (window.focusTrap?.trap) window.focusTrap.trap(sheet);
            else {
                focus(sheet.querySelector('[data-modal-close]'));
                sheet.addEventListener('keydown', escape);
            }
        },
        preview(patch) {
            if (!draft) return;
            draft = { ...draft, ...patch };
            theme.paint(draft, true);
            notify(dirty() ? 'dirty' : 'clean');
        },
        close,
        save() {
            if (!dirty()) return;
            const saved = theme.cfg;
            theme.cfg = draft;
            try { theme.persist(); } catch {
                theme.cfg = saved;
                notify('failed');
                return;
            }
            close();
        }
    };
}
