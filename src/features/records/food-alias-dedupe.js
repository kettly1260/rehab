// @ts-nocheck
// Deferred, explicit historical food alias action. No execution on Records boot.
export async function aiDedupeFoodHistory(owner) {
    const statusEl = document.getElementById('foodDedupeStatus');
    const setStatus = (text) => { if (statusEl) statusEl.textContent = text; };
    const logs = owner.activeRecords(owner.db.health?.foodLogs || []);
    const names = [...new Set(logs.map(log => String(log?.name || '').trim()).filter(Boolean))];
    if (names.length < 2) {
        setStatus('历史食物名称不足，暂不需要合并');
        return;
    }
    let aiClient = null;
    try {
        aiClient = await owner.ensureAiRuntime?.() || window.ai;
    } catch (e) {
        window.errorBus?.report?.('food.aiDedupe.load', e);
        setStatus('AI 模块加载失败，请稍后重试');
        return;
    }
    const ready = aiClient?.getTaskReadiness?.('food.text');
    if (!ready?.ready || typeof aiClient?.run !== 'function') {
        const message = !ready || typeof aiClient?.run !== 'function' ? 'AI 模块尚未加载完成，请重试'
            : aiClient.taskUnavailableMessage?.(ready.primary) || '请先为文字识别选择可用的供应商和模型';
        setStatus(message);
        window.toast?.show?.(message, 'info');
        return;
    }
    setStatus('AI 正在分析历史食物名称...');
    try {
        const groups = await owner.requestFoodAliasGroups(names);
        const existing = Array.isArray(owner.db.health.foodAliasGroups) ? owner.db.health.foodAliasGroups : [];
        const byCanonical = new Map(existing.map(group => [owner.normalizeFoodAlias(group.canonical), { ...group, aliases: [...(group.aliases || [])] }]));
        groups.forEach(group => {
            const aliases = [...new Set((group.aliases || []).map(name => String(name || '').trim()).filter(Boolean))];
            if (aliases.length < 2) return;
            const canonical = String(group.canonical || aliases[0]).trim();
            const key = owner.normalizeFoodAlias(canonical);
            const prev = byCanonical.get(key) || { canonical, aliases: [] };
            prev.aliases = [...new Set([...(prev.aliases || []), canonical, ...aliases])];
            prev.canonical = canonical;
            prev.updatedAt = Date.now();
            byCanonical.set(key, prev);
        });
        owner.db.health.foodAliasGroups = [...byCanonical.values()].filter(group => group.aliases?.length >= 2);
        owner.onFoodSearchInput();
        owner.saveAndBackup();
        setStatus(groups.length ? `已合并 ${groups.length} 组历史同类项` : 'AI 未发现可确定合并的同类项');
        window.toast?.show?.(groups.length ? `已合并 ${groups.length} 组历史同类项` : '未发现可合并项', groups.length ? 'success' : 'info');
    } catch (e) {
        const message = window.toast ? toast.sanitize(e) : String(e?.message || e);
        setStatus(`AI 合并失败：${message}`);
        window.toast?.show?.(`AI 合并失败：${message}`, 'error');
    }
}

export async function requestFoodAliasGroups(owner, names = [], host = window) {
    const input = [...new Set((names || []).map(name => String(name || '').trim()).filter(Boolean))].slice(0, 120);
    if (input.length < 2) return [];
    const aiClient = await owner.ensureAiRuntime?.() || host.ai;
    const ready = aiClient?.getTaskReadiness?.('food.text');
    if (!ready || typeof aiClient?.run !== 'function') throw new Error('AI 模块尚未加载完成，请重试');
    if (!ready.ready) throw new Error(aiClient.taskUnavailableMessage?.(ready.primary) || '请先为文字识别选择可用的供应商和模型');
    const tpl = host.dataAiTemplates;
    const prefResult = tpl?.buildPromptMessages('food_alias_merge', {}, host.data?.db) || {};
    const sysMsg = prefResult.messages?.find(m => m.role === 'system')?.content || '只返回纯 JSON 数组，不要 markdown，不要解释。';
    const prompt = `合并同一种食物的历史名称。canonical 用简洁中文名，aliases 只能来自输入。只返回 JSON 数组：[{"canonical":"标准名","aliases":["原名1","原名2"]}]\n输入：${JSON.stringify(input)}`;
    const raw = await aiClient.run({
        taskId: 'food.text', networkPolicy: { mode: 'off' }, disableNetworkSearch: true, maxTokens: 900,
        messages: [{ role: 'system', content: sysMsg }, { role: 'user', content: prompt }]
    });
    return owner.parseFoodAliasGroups(raw, input);
}
