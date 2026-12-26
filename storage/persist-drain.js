// @ts-nocheck
// Loaded only for a dirty persistence drain. The caller owns the synchronous
// join barrier and recovery mirror; loading this file cannot acknowledge either.
window.dataSyncDebt = {
    current(data, intent) {
        const now = data.captureSyncIntent();
        return !!now && !!intent && now.target === intent.target && now.adapter === intent.adapter && now.generation === intent.generation;
    },
    get(data) {
        const state = data._syncIntentState;
        if (state?.direct) {
            const intent = state.direct;
            state.direct = null;
            this.ack(data, intent, false);
        }
        const debt = state?.debt;
        return this.current(data, debt) ? debt : null;
    },
    cover(data, intent) {
        if (intent && this.get(data)?.seq === intent.seq) data._syncIntentState.debt = null;
    },
    ack(data, intent, arm = true) {
        if (!this.current(data, intent)) return false;
        const current = data._syncIntentState ||= {};
        const old = current.debt;
        if (!old || old.seq <= intent.seq || !this.current(data, old)) {
            current.debt = old?.immediate && this.current(data, old) ? { ...intent, immediate: true } : intent;
        }
        if (arm) {
            if (data._dbDirty || data._persisting) current.armPending = true;
            else this.arm(data);
        }
        return true;
    },
    arm(data) {
        const debt = this.get(data);
        if (!debt) return;
        if (data._dbDirty || data._persisting) { data._syncIntentState.armPending = true; return; }
        try { window.sync?.scheduleAutoPush?.({ intent: debt, ...(debt.immediate ? { debounceMs: 0 } : {}) }); } catch {}
    }
};
window.dataPersistDrain = async function (current, merge) {
    const started = Date.now();
    let completed = false, business = false;
    try {
        do {
            clearTimeout(this._persistTimer);
            this._persistTimer = null;
            if (this._dbDirty) {
                this._dbDirty = false;
                const intent = current.pending, goal = current.goal;
                current.pending = current.goal = null;
                current.fullFlight = !goal;
                current.activeGoal = goal && { ...goal, lastModified: this.db.lastModified };
                try {
                    if (goal) await window.goalDraftScope.write(this, goal);
                    else await this.resolveStorageAdapter().write(this.DB_KEY, this.db);
                } catch (error) {
                    // No automatic full fallback. Only explicit retry may
                    // perform a generic save after an own-root scope mismatch.
                    current.goal = goal && window.goalDraftScope.retry(goal, current.goal, this._dbDirty, error);
                    this._dbDirty = true;
                    current.pending = merge(intent, current.pending);
                    throw error;
                } finally { current.fullFlight = false; current.activeGoal = null; }
                if (window.dataSyncDebt.ack(this, intent, false)) {
                    business = true;
                }
                window.errorBus?.event?.('storage', 'flush:success', { mode: this._storageMode, elapsedMs: Date.now() - started, counts: this.storageDebugCounts?.() });
            }
            await this.advice?.flush?.();
        } while (this._dbDirty);
        completed = true;
        this._bootDirty = false;
        this._resolvePersist?.();
    } catch (e) {
        window.errorBus?.event?.('storage', 'flush:failed', { mode: this._storageMode, elapsedMs: Date.now() - started, error: e });
        this._rejectPersist?.(e);
        throw e;
    } finally {
        this.clearPersistState();
        if (completed && (business || current.armPending)) {
            current.armPending = false;
            if (!current.suppress) window.dataSyncDebt.arm(this);
        }
    }
};
