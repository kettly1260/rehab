// @ts-nocheck
// Explicit goal-owner intent. Never serialize the authority references.
(function () {
    const issued = new WeakSet();
    const generation = () => { try { return window.localStorage?.getItem('rehab:local-restore-generation') || ''; } catch { return null; } };
    const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
    const clone = value => JSON.parse(JSON.stringify(value));
    function projection(db) {
        const health = db.health || {}, direction = health.goalType === 'gain' ? 'gain' : 'loss';
        return { direction, draft: health.bodyGoalDrafts?.find(row => row?.id === direction && !row.deleted) || null,
            reeval: health.dietGoal ? [health.dietGoal.needsReeval === true, health.dietGoal.source ?? null] : null };
    }
    const current = (data, scope) => !!scope && data.db === scope.db && data._storage === scope.adapter
        && data._storage?.goalCas && scope.generation !== null && generation() === scope.generation;
    function command(data, before, after) {
        if (!data._storage?.goalCas) return null;
        const scope = { db: data.db, adapter: data._storage, generation: generation(),
            before: clone(before), after: clone(after) };
        if (!current(data, scope) || scope.before.direction !== scope.after.direction) return null;
        issued.add(scope);
        return scope;
    }
    function combine(first, last) {
        if (!first || !last || first.db !== last.db || first.adapter !== last.adapter
            || first.generation !== last.generation || !equal(first.after, last.before)) return null;
        return { ...last, before: first.before };
    }
    function queue(data, state, scope) {
        if (!issued.has(scope) || !current(data, scope) || state.fullFlight) return null;
        if (!data._dbDirty) return scope;
        return combine(state.goal, scope);
    }
    function write(data, scope) {
        if (!current(data, scope)) throw Object.assign(Error('目标草稿范围已切换，请刷新核对'), { code: 'GOAL_SCOPE_SUPERSEDED' });
        return scope.adapter.writeGoal(data.DB_KEY, data.db, { before: scope.before, after: scope.after });
    }
    function retry(first, later, newerDirty, error) {
        if (error?.code === 'GOAL_SCOPE_MISMATCH') return null;
        return newerDirty ? combine(first, later) : first;
    }
    const mirror = (data, state, event) => window.goalDraftMirror?.handle(data, state, event, current, issued, projection, equal);
    // Pin configured attempts; sensitive credentials remain transient and
    // are compared only in memory, never serialized or logged.
    function routeFence(ai, override) {
        return (ai.getTaskRequestSequence?.('goal.body', override) || [ai.resolveTaskConfig?.('goal.body', override)])
            .map(r => r && [r.profileId,r.modelId,r.provider,r.baseUrl,r.apiKey,r.acpCwd,r.enabled,r.reasoningDepth,
                JSON.stringify([r.route,r.network,r.customReasoningOverride,r.capabilities])]);
    }
    window.goalDraftScope = { projection, command, queue, write, retry, routeFence, mirror };
})();
