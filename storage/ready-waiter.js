// @ts-nocheck
// Only an early user action pending hydration needs this path.
window.dataReadyWaiter = async function (action, options, routeAtClick, navAtClick) {
    const active = this._activePageId
        || document.querySelector?.('.page.active')?.id
        || '';
    const stillSameRoute = !routeAtClick || !active || active === routeAtClick;
    const gen = Number.isFinite(window.ui?._navigationToken) ? window.ui._navigationToken : 0;
    const generationOk = !navAtClick || navAtClick === 0 || gen === 0 || gen === navAtClick;
    if (options.requireRoute !== false && (!stillSameRoute || !generationOk)) {
        return undefined;
    }
    return await action.call(this);
};
