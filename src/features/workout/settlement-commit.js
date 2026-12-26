// @ts-nocheck
// Only requested after the synchronous pending journal has been confirmed.
Object.assign(window.workoutState, {
    clearPendingSettlement(runId) {
        if (this.readPendingSettlement()?.runId !== runId) return;
        try {
            const raw = JSON.parse(localStorage.getItem(this.PENDING_KEY) || 'null');
            if (!raw || raw.runId === runId) localStorage.removeItem(this.PENDING_KEY);
        } catch {}
        this._pendingSettlement = null;
    },

    clearSettledJournal(runId) {
        const snapshot = this.readJournal();
        if (!snapshot || !this.isRecoverableJournal(snapshot) || this.recoveryRunId(snapshot) === runId) this.clear();
    },


    async retryPendingSettlementImpl() {
        const entry = this.readPendingSettlement();
        if (!entry || this._settlementSaving) return false;
        if (entry.kind === 'cardio' && !entry.record) {
            if (window.cardio) window.cardio._pendingFinalizeRunId = entry.runId;
            window.cardio?.showEditModal?.(entry.editor.plan, entry.editor.duration, entry.editor.calories);
            return false;
        }
        return this.commitPendingSettlement(entry);
    },

    discardCardioEditImpl() {
        const cardio = window.cardio;
        if (cardio._isSavingEdit) return;
        const pending = window.workoutState?.readPendingSettlement?.();
        if (pending?.kind === 'cardio' && pending.runId === cardio._pendingFinalizeRunId && !pending.record) {
            window.workoutState.clearPendingSettlement(pending.runId);
            window.workoutState.clearSettledJournal(pending.runId);
            cardio._pendingFinalizeRunId = '';
            cardio._lastRunId = '';
        }
        cardio.closeEditModal();
        try { window.dispatchEvent(new CustomEvent('workout:state', { detail: { status: 'idle' } })); } catch {}
    },


    matchesSettlementPlan(entry, plan) {
        const ctx = entry.record?.__planCtx;
        if (!ctx || plan.id !== ctx.planId) return false;
        return JSON.stringify(this.settlementPlanProof(ctx)) === JSON.stringify(entry.planProof);
    },

    // Actual durable evidence, not a record present only in the working DB.
    async durableSettlement(entry) {
        let meta, rows;
        const data = window.data;
        if (data?._storageMode === 'idb' && window.storageIdb) {
            const db = await window.storageIdb.open();
            const tx = db.transaction(['kv', 'history'], 'readonly');
            const root = tx.objectStore('kv').get(data.DB_KEY);
            const next = tx.objectStore('kv').get('__rehabLocalRestoreNext');
            const history = tx.objectStore('history').getAll();
            await new Promise((resolve, reject) => {
                tx.oncomplete = resolve;
                tx.onerror = tx.onabort = () => reject(tx.error || new Error('结算核验失败'));
            });
            if (next.result !== undefined) throw new Error('本机数据已恢复，请重新打开应用核对结算');
            meta = root.result;
            rows = history.result;
        } else if (data?._storageMode === 'localStorage') {
            meta = JSON.parse(localStorage.getItem(data.DB_KEY) || 'null');
            rows = meta?.history;
        } else {
            throw new Error('当前存储无法核实结算');
        }
        const matches = (rows || []).filter(row => row?.finalizeId === entry.runId);
        const planId = entry.record?.__planCtx?.planId;
        const plan = (meta?.dailyPlans || []).find(row => row?.id === planId && !row.deleted);
        const planSaved = !planId || plan?.lastSettlementRunId === entry.runId;
        // Never resurrect a receipt that was already durably deleted.
        if (matches.length > 1) throw new Error('检测到重复结算，请先核对训练记录');
        if (matches[0]?.deleted) return { receipt: matches[0], discarded: true, planSaved };
        return { receipt: matches[0] || null, planSaved, complete: planSaved && (entry.shortPlan || !!matches[0]) };
    },

    async commitPendingSettlementImpl(entry) {
        if (this._settlementSaving || !entry?.record || this.readPendingSettlement()?.runId !== entry.runId) return false;
        if (entry.generation !== this.settlementGeneration()) {
            this.pendingSettlementNotice('本机数据已恢复，旧训练结算仍保留，请核对后处理。');
            return false;
        }
        this._settlementSaving = true;
        const data = window.data, lock = window.workoutTabLock;
        let afterCommit, saved = false, acquired = false, intent;
        try {
            let durable = await this.durableSettlement(entry);
            if (!durable.complete && !durable.discarded) {
                if (data?._readyState !== 'ready' || data._dbWriteBlocked || data._storage?.blocked) throw new Error('本页数据已变化，请刷新后重试保存');
                if (lock && (!lock.hasOwnership?.() || lock.readTabLock?.()?.runId !== entry.runId)) {
                    const result = await lock.acquire(entry.runId, { force: false });
                    if (!result?.ok || !lock.hasOwnership?.()) throw new Error('另一标签页正在训练或结算，请稍后重试');
                }
                acquired = true;
                // Recheck after ownership: another tab may have committed.
                const current = this.readPendingSettlement();
                if (JSON.stringify(current) !== JSON.stringify(entry) || entry.generation !== this.settlementGeneration()) return false;
                durable = await this.durableSettlement(entry);
                if (!durable.complete && !durable.discarded) {
                    if (!this.writePendingSettlement(entry)) throw new Error('无法写入结算草稿，记录仍在当前页面');
                    const record = structuredClone(entry.record);
                    const ctx = record.__planCtx;
                    if (ctx && !durable.planSaved) {
                        const plan = data.findTask?.(ctx.planId, ctx.taskId)?.plan;
                        const alreadyApplied = plan?.lastSettlementRunId === entry.runId;
                        if (!plan || (!alreadyApplied && !this.matchesSettlementPlan(entry, plan))) {
                            throw new Error('训练计划已修改，结算草稿仍保留，请核对计划后处理');
                        }
                        if (!alreadyApplied) {
                            const projection = JSON.stringify(data._planActions?.() || []);
                            const restored = ctx.previousPlan && projection === JSON.stringify(ctx.previousPlan);
                            if (ctx.previousPlan && !restored && projection !== entry.projectionProof) throw new Error('训练清单已变化，请核对结算草稿');
                            afterCommit = data.handlePlanWorkoutFinished?.(record, entry.settlement, { deferCommit: true, restorePlan: !restored });
                            plan.lastSettlementRunId = entry.runId;
                            data.touchRecord?.(plan, ['lastSettlementRunId']);
                        }
                    }
                    if (ctx) {
                        const plan = data.findTask?.(ctx.planId, ctx.taskId)?.plan;
                        Object.assign(record, { plan: true, planType: plan?.type || 'rehab', planId: ctx.planId,
                            planTaskId: ctx.taskId, planCooldown: !!ctx.asCooldown });
                    }
                    if (!entry.shortPlan) {
                        const existing = (data.db.history || []).find(row => row?.finalizeId === entry.runId);
                        if (existing?.deleted) throw new Error('训练记录已删除，未重新创建');
                        if (!existing) {
                            // Only the managed snapshot owns this insert.
                            data.db.history.unshift(record);
                        } else if (existing.id === record.id) {
                            data.db.history[data.db.history.indexOf(existing)] = record;
                        } else {
                            throw new Error('训练结算记录已变化，请核对后再保存');
                        }
                    }
                    if (entry.kind === 'strength' && JSON.stringify(data.db.actualSetsBuffer || []) === JSON.stringify(entry.record.actualSets || [])) data.db.actualSetsBuffer = [];
                    intent = data.captureSyncIntent?.();
                    await data.save({ render: false, sync: false });
                    await data.flush({ sync: false });
                    durable = await this.durableSettlement(entry);
                    if (!durable.complete) throw new Error('结算事务尚未确认');
                }
            }
            saved = true;
            // Never merge foreign receipts into stale state.
            const live = data.db.history?.find(row => row?.finalizeId === entry.runId);
            const planId = entry.record.__planCtx?.planId;
            const planSaved = !planId || data.db.dailyPlans?.some(plan => plan.id === planId && !plan.deleted && plan.lastSettlementRunId === entry.runId);
            const stale = JSON.stringify(live || null) !== JSON.stringify(durable.receipt || null) || !!planSaved !== durable.planSaved;
            const completed = !durable.discarded && !stale;
            if (completed) data.acknowledgeSyncIntent?.(intent);
            const finalizer = entry.kind === 'strength' && window.trainingRuntime?.markFinalized ? window.trainingRuntime : lock;
            finalizer?.markFinalized?.(entry.runId);
            this.clearPendingSettlement(entry.runId);
            this.clearSettledJournal(entry.runId);
            if (entry.kind === 'cardio') {
                window.cardio._pendingFinalizeRunId = '';
                window.cardio.closeEditModal?.();
                if (completed) window.cardio.speak?.('有氧训练完成');
            } else {
                if (completed) {
                    if (entry.shortPlan) window.toast?.show?.(entry.record.manualStop ? '训练已停止并更新计划状态' : '计划动作已完成，未保存过短训练记录', entry.record.manualStop ? 'info' : 'success');
                    if (!entry.shortPlan) {
                        window.workout.speak?.('训练完成');
                        window.haptics?.success?.();
                    }
                    // Preserve Tide run identity after cold recovery.
                    try { window.dispatchEvent(new CustomEvent('workout:state', { detail: {
                        status: 'stopped', phase: 'completed', runId: entry.runId,
                        planSettlement: !!entry.record.__planCtx, action: null, set: 0, rep: 0
                    } })); } catch {}
                }
            }
            if (entry.kind === 'strength') {
                window.workout.cleanupSettlement?.();
                // Keep the plan callback after durability and before the next session.
                const callback = afterCommit || (this._settlementAfterCommit?.runId === entry.runId && this._settlementAfterCommit.fn);
                this._settlementAfterCommit = null;
                // Release ownership before the callback may queue cooldown.
                if (window.trainingRuntime?.getSession?.()?.runId === entry.runId) window.trainingRuntime.clearSession?.({ finalized: true });
                if (completed && typeof callback === 'function') callback();
            }
            if (stale) window.toast?.show?.('结算已确认。保留草稿，刷新查看。', 'warn', 15000);
            data.render?.();
            return true;
        } catch (error) {
            if (saved) {
                window.errorBus?.report?.('workout.settlement-ui', error);
                return true;
            }
            if (afterCommit) this._settlementAfterCommit = { runId: entry.runId, fn: afterCommit };
            this.pendingSettlementNotice(error?.message && /刷新|核对|另一标签|草稿/.test(error.message)
                ? error.message : '训练已停止，记录尚未保存。请重试保存。');
            return false;
        } finally {
            this._settlementSaving = false;
            if (saved || acquired) {
                const runtime = window.trainingRuntime?.getSession?.();
                if (entry.kind === 'strength' && runtime?.runId === entry.runId) window.trainingRuntime?.clearSession?.({ finalized: saved });
                if (lock?.hasOwnership?.() && lock.readTabLock?.()?.runId === entry.runId) lock.release?.({ reason: saved ? 'finalized' : 'settlement-pending' });
            }
        }
    },

});
