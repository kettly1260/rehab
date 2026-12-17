const renders = new WeakMap();

export const todayFeature = Object.freeze({
    id: 'today',
    async mount({ context, scope }) {
        const page = context.document?.getElementById?.('today');
        const surface = context.document?.getElementById?.('todayTideRoot');
        if (!page || !surface) return;
        const { createTodayView } = await import('./view.js');
        if (scope.disposed) return;
        page.classList.add('v7-page-shell', 'v7-page-mounted', 'tide-today-page');
        page.dataset.v7Feature = 'today';
        const render = createTodayView(page, surface, context, scope);
        // The original Tide brand row scrolls with Today, not with the app frame.
        const chrome = page.closest?.('#appShell')?.querySelector(':scope > .tide-chrome');
        const chromeNext = chrome?.nextSibling;
        const chromeParent = chrome?.parentNode;
        if (chrome) page.prepend(chrome);
        surface.dataset.tideTodayReady = 'true';
        renders.set(surface, render);
        scope.listen(surface, 'rehab:today-render', render);
        return () => {
            if (chrome && chromeParent && chrome.parentNode === page) {
                chromeParent.insertBefore(chrome, chromeNext?.parentNode === chromeParent ? chromeNext : null);
            }
            renders.delete(surface);
            delete surface.dataset.tideTodayReady;
            page.classList.remove('v7-page-mounted', 'tide-today-page');
            surface.replaceChildren();
        };
    },
    update({ context }) {
        const surface = context.document?.getElementById?.('todayTideRoot');
        if (surface) renders.get(surface)?.();
    }
});

