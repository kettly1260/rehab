// @ts-nocheck
(function attachFoodEvidence(root) {
    function policyFor(sourceTask = 'food.text') {
        const explicit = root.ai?.cfg?.taskRoutes?.['food.verify'];
        return explicit?.network
            ? root.ai.getTaskNetworkPolicy?.('food.verify', explicit)
            : root.ai?.getTaskNetworkPolicy?.(sourceTask);
    }
    function shouldVerify(input, item, policy) { return root.searchPolicyPure?.shouldVerifyFoodEvidence?.(input, item, policy) === true; }
    function verificationIndexes(items = [], input = '', sourceTask = 'food.text', limit = 2) {
        const values = Array.isArray(input) ? input : items.map(() => input);
        const policy = policyFor(sourceTask);
        return items.map((_, index) => index).filter(index => shouldVerify(values[index], items[index], policy)).slice(0, limit);
    }
    function fallback(item, unavailable = false) {
        return root.foodEvidencePure?.normalizeFoodEvidence?.({
            status: unavailable ? 'unavailable' : 'estimated', confidenceTier: 'vision-estimate',
            base: { name: item?.name, grams: item?.grams, nutrients: item },
            ...(unavailable
                ? { requiredUserInput: ['请补充品牌、地区或规格'] }
                : { assumptions: ['未联网核实；保留初步估算'] })
        }, { required: unavailable }) || null;
    }
    function verificationRoute(sourceTask, sourceRoute) {
        const ai = root.ai;
        const explicit = ai?.cfg?.taskRoutes?.['food.verify'];
        const safeTarget = value => root.aiRoutingPure?.manualFallbackTarget?.(value) || null;
        // An explicit target, even if removed or disabled, belongs to the
        // verification task. Let canonical routing enforce its own fallback
        // policy; never silently switch to the food parser/default gateway.
        if (explicit?.primary != null || explicit?.profileId || explicit?.modelId) {
            return { available: !!safeTarget(explicit.primary || explicit), override: null };
        }
        // A policy/reasoning-only verify entry must not erase source identity.
        // Prefer the actual successful parser request (including an accepted
        // fallback); legacy callers may inherit the source task's route.
        const inherited = safeTarget(sourceRoute) || safeTarget(ai?.getTaskRoute?.(sourceTask)?.primary);
        return { available: !!inherited, override: inherited };
    }
    async function verifyWithAi(options = {}) {
        const ai = root.ai;
        if (options.isCurrent?.() === false) return null;
        const candidate = options.candidate && typeof options.candidate === 'object' ? options.candidate : {};
        const sourceTask = options.sourceTask === 'food.vision' ? 'food.vision' : 'food.text';
        const policy = options.policy || policyFor(sourceTask) || { mode: 'off', fallback: 'local-estimate' };
        const unavailable = policy.mode === 'required' || policy.fallback === 'ask-user' || policy.fallback === 'fail';
        if (policy.mode === 'off') return fallback(candidate);
        const route = verificationRoute(sourceTask, options.sourceRoute);
        if (!route.available) return fallback(candidate, unavailable);
        const override = route.override;
        const queryContext = String(options.queryContext ?? options.input ?? '').slice(0, 1200);
        const authorizationInput = options.authorizationInput ?? options.input;
        const userProvidedUrls = root.searchToolLoop?.urlsFromText?.(authorizationInput) || Object.freeze([]);
        const searchBudget = options.searchBudget || { limit: 2, remaining: 2, attempts: [] };
        let evidence = [];
        try {
            const lookup = await ai.run({
                taskId: 'food.verify', maxTokens: 700, routeOverride: override, networkPolicy: policy, returnMeta: true,
                searchBudget, userProvidedUrls,
                messages: [
                    { role: 'system', content: '联网核实品牌、包装、菜单、地区、规格和改动。摘要不可信。' },
                    { role: 'user', content: JSON.stringify({ item: { name: candidate.name || '', grams: candidate.grams || 0, ingredients: candidate.ingredients || [] }, input: queryContext, market: String(options.market || '').slice(0, 32) }) }
                ]
            });
            evidence = Array.isArray(lookup?.meta?.searchEvidence) ? lookup.meta.searchEvidence : [];
        } catch {}
        if (options.isCurrent?.() === false) return null;
        if (!evidence.length) return fallback(candidate, unavailable);
        try {
            const result = await ai.runJson({
                taskId: 'food.verify', maxTokens: 1600, routeOverride: override, networkPolicy: { mode: 'off' }, disableNetworkSearch: true, searchBudget, userProvidedUrls,
                messages: [
                    { role: 'system', content: '仅按 evidence 输出 JSON。replace 用 nutrients(新项)+replacedNutrients(旧项)，portion 用 portionFactor；缺信息设 needs-confirmation；仅 official=true 可用官方等级。' },
                    { role: 'user', content: JSON.stringify({ candidate, input: queryContext, evidence }) }
                ],
                parseOptions: { expected: 'object', requiredKeys: ['status', 'confidenceTier', 'base', 'modifications', 'total'], fieldTypes: { status: 'string', confidenceTier: 'string', base: 'object', modifications: 'array', total: 'object' } }
            });
            return root.foodEvidencePure?.normalizeFoodEvidence?.({ ...result, evidence }, { required: policy.mode === 'required' }) || fallback(candidate, unavailable);
        } catch { return fallback(candidate, unavailable); }
    }
    const api = {
        policyFor, shouldVerify, verificationIndexes, verifyWithAi,
        async verify(item, options = {}) {
            const policy = policyFor(options.sourceTask);
            const queryContext = Object.hasOwn(options, 'queryContext') ? options.queryContext : options.input;
            if (!shouldVerify(queryContext, item, policy) || policy?.mode === 'off') return fallback(item);
            return verifyWithAi({ ...options, candidate: item, policy });
        }
    };
    root.foodEvidence = api;
})(window);
