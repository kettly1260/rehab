// @ts-nocheck
// The body goal is a working draft until the existing storage owner acknowledges it.
(function () {
    const receipts = new WeakMap();
    const field = id => document.getElementById('plan' + id);
    const generation = () => { try { return window.localStorage?.getItem('rehab:local-restore-generation') || ''; } catch { return null; } };
    const projection = window.goalDraftScope.projection;
    function current(data) {
        const goal = projection(data.db);
        return { db: data.db, adapter: data._storage, generation: generation(), direction: goal.direction, value: JSON.stringify(goal) };
    }
    const same = (data, capture) => {
        const next = current(data);
        return next.db === capture.db && next.adapter === capture.adapter && next.generation === capture.generation && next.value === capture.value;
    };
    const ready = data => generation() !== null && data._readyState === 'ready' && data._storage && !data._storage.blocked && !data._dbWriteBlocked;
    const saved = data => ready(data) && !data._dbDirty && !data._persisting;
    function get(data) {
        const receipt = receipts.get(data.db)?.get(projection(data.db).direction);
        return receipt && same(data, receipt.capture) ? receipt : null;
    }
    function set(data, receipt) {
        const byDirection = receipts.get(data.db) || new Map();
        byDirection.set(receipt.capture.direction, receipt);
        receipts.set(data.db, byDirection);
    }
    function label(data) {
        const receipt = get(data);
        if (!ready(data) || receipt?.state === 'failed') return '本机保存未确认，请保留草稿后重试。';
        if (receipt?.state === 'pending' || data._dbDirty || data._persisting) return '等待本机保存…';
        return receipt?.state === 'confirmed' ? '输入已保存。' : '';
    }
    function status(data) {
        const review = data.db.health.dietGoal?.needsReeval ? '原饮食目标待重估，确认前仍有效。' : '';
        return [label(data), review].filter(Boolean).join(' ');
    }
    function intentLabel(data) {
        const text = label(data);
        return text === '输入已保存。' ? '已保存期望目标' : text ? '当前期望目标（待核对）' : '期望目标';
    }
    function paint(data) {
        if (field('Status')) field('Status').textContent = status(data);
        const output = field('IntentSummary'), intent = projection(data.db).draft?.intent;
        if (output) {
            output.hidden = !intent;
            output.textContent = intent ? intentLabel(data) + '：' + intent.targetWeight + ' kg' +
                (intent.desiredTargetDate ? ' · ' + intent.desiredTargetDate : ' · AI 推荐周期') : '';
        }
    }
    function stage(data, patch, reeval = false) {
        const before = projection(data.db), { direction: id, draft: previous } = before, health = data.db.health;
        const merged = { ...previous, ...patch, id };
        const changed = !previous || JSON.stringify(merged) !== JSON.stringify(previous);
        const goal = health.dietGoal;
        const review = reeval && goal && !goal.needsReeval;
        if (!changed && !review) return previous;
        if (changed) {
            merged.updatedAt = Math.max(Date.now(), Number(previous?.updatedAt || 0) + 1);
            health.bodyGoalDrafts = [...(Array.isArray(health.bodyGoalDrafts) ? health.bodyGoalDrafts : [])
                .filter(record => record?.id !== id), merged];
        }
        if (review) health.dietGoal = { source: 'legacy_recommended', ...goal, needsReeval: true };
        const receipt = { capture: current(data), state: 'pending' };
        set(data, receipt);
        paint(data);
        const finish = ok => {
            receipt.state = ok && saved(data) && same(data, receipt.capture) ? 'confirmed' : 'failed';
            if (get(data) === receipt) paint(data);
        };
        try {
            if (!ready(data)) throw Error('本机数据库未就绪');
            data.save({ render: false, goalScope: window.goalDraftScope.command(data, before, projection(data.db)) });
            const pending = data._pendingPersistPromise;
            if (!pending) throw Error('本机保存未确认');
            receipt.promise = Promise.resolve(pending).then(() => finish(true), () => finish(false));
        } catch { finish(false); }
        return changed ? merged : previous;
    }
    async function confirm(data) {
        const capture = current(data);
        const receipt = { capture, state: 'pending' };
        set(data, receipt);
        paint(data);
        try {
            if (!ready(data)) throw Error('本机数据库未就绪');
            await data.flush();
            if (!saved(data) || !same(data, capture)) throw Error('本页输入已变化');
            const local = data._storageMode === 'localStorage';
            // Existing CAS reader validates this adapter's pinned revision in its serialized queue.
            // The native goal operation reads only kv; no cold history/advice or token adoption.
            const proof = await capture.adapter.staged(local ? 'read' : 'goal', data.DB_KEY, local ? '' : undefined);
            if (local ? !proof?.revision?.localOnly : !proof?.revision?.generation) throw Error('本机保存未确认');
            const actual = local ? projection(proof.snapshot) : proof.goal;
            if (!saved(data) || !same(data, capture) || JSON.stringify(actual) !== capture.value) throw Error('本机保存未确认');
            receipt.state = 'confirmed';
            if (get(data) === receipt) paint(data);
            return true;
        } catch {
            receipt.state = 'failed';
            if (get(data) === receipt) paint(data);
            return false;
        }
    }
    window.goalDraftReceipt = { stage, confirm, paint, status, intentLabel, routeFence: window.goalDraftScope.routeFence };
})();
