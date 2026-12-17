export { resolveProfileView } from './tide-route.js';

const views = new WeakMap();
// Only a dirty Sync form can survive a tab switch, as the original detached
// element in this document. Never persist, clone or separately read its values.
const syncDrafts = new WeakMap();

export const profileFeature = Object.freeze({
    id: 'profile',
    async mount({ context, scope }) {
        const page = context.document?.getElementById?.('profile');
        const surface = context.document?.getElementById?.('profileTideRoot');
        if (!page || !surface) return;
        try {
            const { createTideProfile } = await import('./tide-view.js');
            if (scope.disposed) return;
            page.classList.add('v7-page-shell', 'v7-page-mounted', 'tide-profile-page');
            page.dataset.v7Feature = 'profile';
            const view = createTideProfile(page, surface, context, scope, {
                take() {
                    const draft = syncDrafts.get(surface);
                    syncDrafts.delete(surface);
                    return draft;
                },
                put(draft) { if (draft) syncDrafts.set(surface, draft); }
            });
            surface.dataset.tideProfileReady = 'true';
            views.set(surface, view);
            scope.listen(surface, 'rehab:profile-render', view.render);
            return () => {
                view.suspend();
                views.delete(surface);
                delete surface.dataset.tideProfileReady;
                delete page.dataset.v7ProfileView;
                page.classList.remove('v7-page-mounted', 'tide-profile-page');
                surface.replaceChildren();
            };
        } catch (error) {
            if (!scope.disposed) {
                const message = page.ownerDocument.createElement('p');
                message.setAttribute('role', 'status');
                message.textContent = '档案和设置暂未加载。保存的数据未改动。';
                const retry = page.ownerDocument.createElement('button');
                retry.type = 'button';
                retry.textContent = '重新加载';
                retry.addEventListener('click', () => page.ownerDocument.defaultView.location.reload(), { once: true });
                surface.replaceChildren(message, retry);
            }
            throw error;
        }
    },
    update({ context }) {
        const surface = context.document?.getElementById?.('profileTideRoot');
        if (surface) views.get(surface)?.render();
    }
});
