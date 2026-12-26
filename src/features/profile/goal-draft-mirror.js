// @ts-nocheck
// Goal-only compact mirror preparation and dispatch, no storage authority.
(function () {
    const attempted = new WeakSet(), preparing = new WeakMap();
    // The adapter loads its own codec, never a caller-chosen module.
    function prepared(data) {
        const adapter = data?._storage;
        return !adapter?.prepareGoalMirror || !!adapter.flushGoalSync || attempted.has(adapter);
    }
    function prepare(data) {
        const adapter = data?._storage;
        if (!adapter?.prepareGoalMirror || adapter.flushGoalSync) return Promise.resolve();
        if (preparing.has(adapter)) return preparing.get(adapter);
        const task = Promise.resolve().then(() => adapter.prepareGoalMirror()).then(ok => {
            if (ok || !adapter.goalCas) return;
            throw Error('Goal mirror unavailable');
        }).catch(() => {
            if (data._storage === adapter && !attempted.has(adapter))
                window.toast?.show?.('目标草稿轻量恢复暂不可用，仍按原方式保存。', 'warn');
        }).finally(() => { attempted.add(adapter); preparing.delete(adapter); });
        preparing.set(adapter, task);
        return task;
    }
    // The manager owns provenance and quota failure handling. Never pass live
    // authority references or the full projected database as command payload.
    function handle(data, state, event, current, issued, projection, equal) {
        const pending = state?.goal;
        const active = !data._dbDirty && state?.activeGoal;
        const scope = pending || active;
        if (state?.fullFlight || !current(data, scope) ||
            (scope === active && active.lastModified !== data.db.lastModified) ||
            !equal(scope.after, projection(data.db))) return false;
        const adapter = scope.adapter;
        if (!adapter.flushGoalSync) return false;
        const latest = issued.has(event) && current(data, event) && equal(event.after, scope.after) ? event : scope;
        return adapter.flushGoalSync(data.DB_KEY, data.db, { before: latest.before, after: latest.after }) === true;
    }
    window.goalDraftMirror = { prepare, prepared, handle };
})();
