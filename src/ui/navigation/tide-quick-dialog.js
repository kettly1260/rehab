// Loaded only for the native Tide quick-record menu, not on shell boot.
export function bindDialog(sheet, close) {
    const grip = sheet.querySelector('.tide-quick-grip');
    const ask = sheet.querySelector('[data-q="ask"]');
    const controller = new AbortController();
    const signal = controller.signal;
    sheet.addEventListener('cancel', event => { event.preventDefault(); close(); }, { signal });
    sheet.addEventListener('click', event => {
        if (event.target !== sheet) return;
        const { left, right, top, bottom } = sheet.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close();
    }, { signal });
    grip?.addEventListener('pointerdown', event => {
        grip.setPointerCapture(event.pointerId);
        const start = event.clientY;
        const move = current => {
            if (sheet.open) sheet.style.translate = '0 ' + Math.max(0, current.clientY - start) + 'px';
        };
        grip.addEventListener('pointermove', move, { signal });
        grip.addEventListener('lostpointercapture', end => {
            grip.removeEventListener('pointermove', move);
            sheet.style.removeProperty('translate');
            if (sheet.open && end.clientY - start > 72) close();
        }, { once: true, signal });
    }, { signal });
    return {
        show(page) {
            ask?.toggleAttribute('hidden', page !== 'today');
            sheet.showModal();
        },
        hide() {
            sheet.close();
            sheet.style.removeProperty('translate');
        },
        dispose() { controller.abort(); },
        ask(host, doc) {
            if (host.appRoute?.apply) return host.appRoute.apply({ page: 'ai-coach', adviceRange: 'today' });
            return host.ui?.tab?.('ai-coach', doc.querySelector('[data-v7-page="ai-coach"]'));
        }
    };
}
