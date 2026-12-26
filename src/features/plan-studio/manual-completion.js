// @ts-nocheck
// Manual plan completion has no active timer or physical-session credit.
(() => {
    const prefix = 'rehab:manual-plan-pending:v1:';
    const busy = new Set();
    const generation = () => window.localStorage.getItem('rehab:local-restore-generation') || '';
    const proof = (plan, task) => JSON.stringify([
        plan.id, plan.date, task.id, task.updatedAt, task.status, task.doneSets, task.name,
        task.spec, task.prescriptionActionId, task.prescriptionDose, task.policy, task.userConfirmed, task.requiresUserConfirm
    ]);
    function appliedMatches(plan, task, entry) {
        if (task.manualCompletionId !== entry.record.id || task.status !== 'done') return false;
        const previous = JSON.parse(entry.taskProof), current = JSON.parse(proof(plan, task));
        const expected = previous.slice();
        expected[3] = current[3]; // updateItemStatus timestamps the successful working mutation
        expected[4] = 'done';
        expected[5] = Math.max(Number(previous[5] || 0), Number(previous[7]?.sets || 1));
        if (previous[12] && !previous[11] && entry.confirmed) {
            expected[10] = { ...(previous[10] || {}), userConfirmedAt: entry.record.updatedAt };
            expected[11] = true;
        }
        return JSON.stringify(current) === JSON.stringify(expected);
    }
    const locate = (db, entry) => db?.dailyPlans?.find(p => p.id === entry.planId && !p.deleted)
        ?.items?.find(t => t.id === entry.taskId && !t.deleted);
    function matchesRecord(row, entry) {
        return row?.id === entry.record.id && row.planManualDone === true
            && row.planId === entry.planId && row.planTaskId === entry.taskId && row.duration === 0;
    }
    async function readDurable(data, entry) {
        let meta, row;
        if (data._storageMode === 'idb') {
            const db = await window.storageIdb.open();
            const tx = db.transaction(['kv', 'history'], 'readonly');
            const root = tx.objectStore('kv').get(data.DB_KEY);
            const next = tx.objectStore('kv').get('__rehabLocalRestoreNext');
            const receipt = tx.objectStore('history').get(entry.record.id);
            await new Promise((resolve, reject) => {
                tx.oncomplete = resolve;
                tx.onabort = tx.onerror = () => reject(tx.error || Error('核验失败'));
            });
            if (next.result !== undefined) throw Error('本机数据已恢复，请重新打开应用核对');
            meta = root.result; row = receipt.result;
        } else if (data._storageMode === 'localStorage') {
            meta = JSON.parse(window.localStorage.getItem(data.DB_KEY) || 'null');
            row = meta?.history?.find(r => r.id === entry.record.id);
        } else throw Error('存储尚未就绪');
        const task = locate(meta, entry);
        if (row && !matchesRecord(row, entry)) throw Error('训练记录已发生冲突，请核对');
        const taskSaved = task?.manualCompletionId === entry.record.id;
        return { row, taskSaved, complete: taskSaved && !!row, task };
    }
    function notice(data, entry, message) {
        window.toast?.show?.(message, 'warn', {
            action: '重试保存', onAction: () => data.markPlanTaskDone(entry.planId, entry.taskId)
        });
        data.refreshPlanTaskDrawer?.(entry.planId);
    }

    function makeReceipt(data, plan, task) {
        if (!plan || !task) return false;
        const action = data.buildWorkoutActionFromPlanTask(task, { asCooldown: task.category === 'cooldown' });
        const record = {
            id: data.generateRecordId?.('history') || `history-${Date.now()}`,
            date: new Date().toLocaleString(),
            dayKey: data.logicalDateKey?.() || data.dateKey?.(new Date()) || '',
            duration: 0,
            actions: [action],
            actualSets: [],
            plan: true,
            planType: plan.type || task.planType || 'rehab',
            planId: plan.id,
            planTaskId: task.id,
            planManualDone: true,
            updatedAt: Date.now(),
            deleted: false
        };
        return record;
    }

    async function submit(data, planId, taskId, options = {}) {
        const key = JSON.stringify([planId, taskId]);
        if (busy.has(key)) return false;
        busy.add(key);
        let entry = options.entry, saved = false;
        try {
            const found = data.findTask?.(planId, taskId);
            const plan = found?.plan, task = found?.task;
            if (!plan || !task) return false;
            if (!entry) {
                const error = options.validate?.(task);
                if (error) throw Error(error);
                if (task.status === 'done') return false;
                if (task.requiresUserConfirm && !task.userConfirmed && !options.confirmed) return false;
                const record = makeReceipt(data, plan, task);
                entry = { version: 1, planId, taskId, generation: generation(),
                    taskProof: proof(plan, task), confirmed: options.confirmed === true, record };
                const encoded = JSON.stringify(entry);
                const storageKey = prefix + record.id;
                window.localStorage.setItem(storageKey, encoded);
                if (window.localStorage.getItem(storageKey) !== encoded) throw Error('待保存草稿写入失败');
            }
            if (entry.generation !== generation()) throw Error('本机数据已恢复，待保存记录仍保留，请核对');
            const storageKey = prefix + entry.record.id;
            if (window.localStorage.getItem(storageKey) !== JSON.stringify(entry)) throw Error('待保存草稿已变化，请重新打开任务核对');
            let durable = await readDurable(data, entry);
            if (!durable.complete) {
                if (data._readyState !== 'ready' || data._dbWriteBlocked || data._storage?.blocked) throw Error('本页数据已变化，请刷新后核对待保存记录');
                const current = data.findTask?.(planId, taskId);
                const p = current?.plan, t = current?.task;
                if (!p || !t) throw Error('任务已变化，待保存记录仍保留');
                if (!durable.taskSaved) {
                    const alreadyApplied = appliedMatches(p, t, entry);
                    if (!alreadyApplied) {
                        if (proof(p, t) !== entry.taskProof) throw Error('任务参数或状态已变化，待保存记录仍保留，请核对');
                        const error = options.validate?.(t);
                        if (error) throw Error(error);
                        if (t.requiresUserConfirm && !t.userConfirmed && !entry.confirmed) throw Error('请先确认风险条件');
                        const extra = { manualCompletionId: entry.record.id };
                        if (t.requiresUserConfirm && !t.userConfirmed) {
                            extra.userConfirmed = true;
                            extra.policy = { ...(t.policy || {}), userConfirmedAt: entry.record.updatedAt };
                        }
                        data.updateItemStatus(planId, taskId, 'done', extra, { save: false });
                    }
                } else if (!appliedMatches(p, t, entry)) {
                    throw Error('任务状态已变化，请刷新后核对待保存记录');
                }
                const existing = data.db.history.find(row => row.id === entry.record.id);
                if (existing && (!matchesRecord(existing, entry) || existing.deleted)) throw Error('记录已变化，请核对');
                if (!existing) data.db.history.unshift(structuredClone(entry.record));
                const intent = data.captureSyncIntent?.();
                data.save({ render: false, sync: false });
                await data.flush({ sync: false });
                durable = await readDurable(data, entry);
                if (!durable.complete) throw Error('结算事务尚未确认');
                if (!durable.row.deleted) data.acknowledgeSyncIntent?.(intent);
            }
            // Raw IDB proof is the only success gate; a deleted receipt is not recreated.
            saved = true;
            window.localStorage.removeItem(storageKey);
            options.onDurable?.();
            data.refreshPlanTaskDrawer?.(planId);
            data.render?.();
            if (!durable.row.deleted && durable.task?.status === 'done') data.openPlanFeedback?.(planId, taskId);
            return true;
        } catch (error) {
            if (saved) {
                window.errorBus?.report?.('plan.manual-completion-ui', error);
                window.toast?.show?.('手动完成已保存，请重新打开任务查看。', 'info');
                return true;
            }
            let retained = false;
            try { retained = !!(entry && window.localStorage.getItem(prefix + entry.record.id)); } catch {}
            if (retained) {
                notice(data, entry, /核对|刷新|变化|确认/.test(error?.message) ? error.message : '手动完成尚未确认保存，待保存草稿仍保留，请重试。');
            } else window.toast?.show?.('无法保存完成草稿，任务未修改，请重试。', 'warn');
            return false;
        } finally {
            busy.delete(key);
        }
    }
    window.manualPlanCompletion = { submit };
})();
