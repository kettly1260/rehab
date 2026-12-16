export const LOCAL_GOAL_COMPLETIONS_KEY = 'rehab_sol_goal_completion_receipts_v1';
const stableId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 160;
const goalId = (value) => typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function completionIdentity(record) {
    const ctx = record?.__planCtx;
    if (!record || record.deleted || record.manualStop !== false || record.stopReason || record.discomfort ||
        record.planShortRun || record.planCooldown || ctx?.asCooldown ||
        !stableId(record.id) || !stableId(record.finalizeId) || !stableId(record.sessionId) ||
        !stableId(ctx?.planId) || ctx.sessionId !== record.sessionId ||
        (record.planId && record.planId !== ctx.planId) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(record.dayKey) ||
        !Number.isFinite(record.duration) || record.duration <= 0) return null;
    const taskIds = ctx.executionMode === 'continuous' ? ctx.taskIds : [ctx.taskId];
    if (!Array.isArray(taskIds) || !taskIds.length || !taskIds.every(stableId) ||
        new Set(taskIds).size !== taskIds.length || (record.planTaskId && record.planTaskId !== ctx.taskId)) return null;
    const actionIds = new Set((Array.isArray(record.actions) ? record.actions : []).map((action) => action?.taskId));
    if (!taskIds.every((id) => actionIds.has(id))) return null;
    return {
        historyId: record.id, runId: record.finalizeId, sessionId: record.sessionId,
        planId: ctx.planId, taskIds: [...taskIds].sort(), date: record.dayKey, seconds: record.duration
    };
}

/**
 * A local receipt needs explicit trusted completion evidence and launch-time goals.
 * No inference from current task status, matching names, or imported history.
 */
export function makeGoalCompletionReceipt(history, proof) {
    const identity = completionIdentity(history);
    if (!identity || proof?.completedWork !== true || proof.runId !== identity.runId ||
        proof.sessionId !== identity.sessionId || proof.planId !== identity.planId ||
        !Array.isArray(proof.taskIds) || !same([...proof.taskIds].sort(), identity.taskIds)) return null;
    const goals = [...new Set(identity.taskIds.flatMap((id) => (
        Object.hasOwn(proof.goalIdsByTask || {}, id) && Array.isArray(proof.goalIdsByTask[id]) ? proof.goalIdsByTask[id] : []
    )))].sort();
    if (!goals.length || !goals.every(goalId)) return null;
    return { version: 1, ...identity, goalIds: goals };
}

function readReceipts(storage) {
    const raw = storage.getItem(LOCAL_GOAL_COMPLETIONS_KEY);
    if (raw === null) return [];
    const value = JSON.parse(raw);
    if (value?.version !== 1 || !Array.isArray(value.receipts) || value.receipts.length > 2000) {
        throw new Error('Invalid local receipt ledger');
    }
    return value.receipts;
}

/** @param {Pick<Storage, 'getItem' | 'setItem'>} storage @param {Pick<LockManager, 'request'> | null} locks */
export async function saveGoalCompletionReceipt(storage, locks, persistedHistory, proof) {
    const receipt = makeGoalCompletionReceipt(persistedHistory, proof);
    if (!receipt) return { ok: false, reason: 'no_completion_proof' };
    if (typeof locks?.request !== 'function') return { ok: false, reason: 'lock_unavailable' };
    try {
        return await locks.request(LOCAL_GOAL_COMPLETIONS_KEY, () => {
            const receipts = readReceipts(storage);
            const previous = receipts.find((entry) => entry?.runId === receipt.runId);
            if (previous) return same(previous, receipt) ? { ok: true, duplicate: true } : { ok: false, reason: 'conflicting_receipt' };
            if (receipts.length >= 2000) return { ok: false, reason: 'receipt_limit' };
            storage.setItem(LOCAL_GOAL_COMPLETIONS_KEY, JSON.stringify({ version: 1, receipts: [...receipts, receipt] }));
            return { ok: true, duplicate: false };
        });
    } catch {
        return { ok: false, reason: 'storage_unavailable' };
    }
}

/** Read-only projection: the original Records history remains the single source for physical duration. */
export function projectLocalGoalCompletions(storage, persistedHistory) {
    let receipts;
    try { receipts = readReceipts(storage); } catch { receipts = []; }
    const byRun = new Map();
    const deleted = new Set();
    for (const row of persistedHistory ?? []) {
        if (row?.deleted && stableId(row.id)) deleted.add(row.id);
        if (!stableId(row?.finalizeId)) continue;
        if (!byRun.has(row.finalizeId)) byRun.set(row.finalizeId, []);
        byRun.get(row.finalizeId).push(row);
    }
    const sessions = new Set();
    const byGoal = new Map();
    const receiptByRun = new Map();
    const conflicted = new Set();
    for (const receipt of receipts) {
        if (!stableId(receipt?.runId)) continue;
        if (receiptByRun.has(receipt.runId) && !same(receiptByRun.get(receipt.runId), receipt)) conflicted.add(receipt.runId);
        else receiptByRun.set(receipt.runId, receipt);
    }
    let seconds = 0;
    for (const receipt of receiptByRun.values()) {
        const { version, goalIds, ...identity } = receipt || {};
        if (version !== 1 || !Array.isArray(goalIds) || !goalIds.length || !goalIds.every(goalId) ||
            conflicted.has(identity.runId) || deleted.has(identity.historyId)) continue;
        const rows = byRun.get(identity.runId) || [];
        if (!rows.length || rows.some((row) => !same(completionIdentity(row), identity))) continue;
        seconds += identity.seconds;
        const sessionKey = identity.sessionId;
        sessions.add(sessionKey);
        for (const id of goalIds) {
            if (!byGoal.has(id)) byGoal.set(id, new Set());
            byGoal.get(id).add(sessionKey);
        }
    }
    return { sessions: sessions.size, seconds, goalSessions: Object.fromEntries([...byGoal].map(([id, rows]) => [id, rows.size])) };
}
