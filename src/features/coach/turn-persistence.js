// Local turn durability is separate from provider requests. This helper never
// calls a model; a failed initial acknowledgement leaves the composer intact.
export function createCoachTurnPersistence(data, host, { pendingId, userMessageId, priorRows, coachSessionId, options, trashEntry, prompt, checkTurnPrescription, isStale }) {
    const initialRows = () => data.db.health.aiAdviceChat.filter(row => row.id === pendingId || row.id === userMessageId ||
            priorRows.some(old => old.id === row.id && JSON.stringify(old) !== JSON.stringify(row)));
    let pendingProof = null, initialAck = false, turnTail = Promise.resolve(false);
    async function verifiedSnapshot(rows) {
        data.save({ sync: false });
        await data.flush({ sync: false });
        const actual = await host.adviceCollections.getByIds(rows.map(row => row.id));
        if (!rows.every(row => actual.some(saved => saved.id === row.id && JSON.stringify(saved) === JSON.stringify(row)))) throw new Error('本机对话未确认保存');
        return { rows };
    }
    const saveTurn = (final = true) => {
        const saving = turnTail.then(async () => {
            if (final && !initialAck) return false;
            try {
                if (final) await checkTurnPrescription();
                if (data._storageMode === 'idb' && (final || !options?.forceSnapshot)) {
                    const rows = final ? data.db.health.aiAdviceChat.filter(row => row.id === pendingId) : initialRows();
                    const before = rows.map(row => final ? pendingProof : priorRows.find(old => old.id === row.id) || null);
                    const intent = final ? data.captureSyncIntent?.() : null;
                    let result;
                    try { result = await host.adviceCollections.putCoachTurn(data.DB_KEY, rows, before); }
                    catch (error) {
                        if (final || error?.code !== 'MISSING_WORKING_ROOT') throw error;
                        // First-run root has not been initialized. One CAS snapshot commits
                        // metadata plus this pending turn before any external model call.
                        result = await verifiedSnapshot(rows);
                    }
                    if (result?.reconciled === false) {
                        throw Object.assign(new Error('本机记录已提交，但当前页面状态已变更，请刷新核对。'), { durable: true });
                    }
                    pendingProof = JSON.parse(JSON.stringify((result?.rows || rows).find(row => row.id === pendingId)));
                    if (final && !isStale() && result?.changed && result.reconciled && !result.foreign) data.acknowledgeSyncIntent?.(intent);
                } else if (!isStale()) {
                    if (data._storageMode === 'idb') await verifiedSnapshot(initialRows());
                    else { data.save({ sync: false }); await data.flush?.({ sync: false }); }
                    pendingProof = JSON.parse(JSON.stringify(data.db.health.aiAdviceChat.find(row => row.id === pendingId)));
                } else return false;
                initialAck = true;
                data._adviceUnsavedReplies?.delete(pendingId);
                if (data._activeAdvicePendingId === pendingId) data.rerenderAdvicePanel?.();
                if (final) void data._coachSessions?.updateSessions?.();
                return true;
            } catch (error) {
                if (final) {
                    data._adviceUnsavedReplies ||= new Map();
                    data._adviceUnsavedReplies.set(pendingId, { sessionId: coachSessionId, before: pendingProof });
                    host.toast?.show?.('回答尚未保存，内容仍在本页。可复制或点击重新保存（不会重新请求 AI）。', 'error');
                } else {
                    if (!error?.durable) {
                        const list = data.db.health.aiAdviceChat;
                        for (let i = list.length - 1; i >= 0; i--) {
                            if (list[i].id === pendingId || list[i].id === userMessageId) list.splice(i, 1);
                            else {
                                const old = priorRows.find(row => row.id === list[i].id);
                                if (old) list[i] = old;
                            }
                        }
                        if (trashEntry) data.db.aiTrash = data.db.aiTrash.filter(row => row !== trashEntry);
                    }
                    if (options?.editedUserId) {
                        data._adviceUnsavedEdits ||= new Map();
                        data._adviceUnsavedEdits.set(options.editedUserId, { sessionId: coachSessionId, text: prompt });
                    }
                    host.toast?.show?.('问题尚未发送：本机保存未确认。草稿和附件仍在，请核对后重试。', 'error');
                }
                data.rerenderAdvicePanel?.();
                return false;
            }
        });
        turnTail = saving.catch(() => false);
        return saving;
    };
    return { saveTurn, acknowledged: () => initialAck };
}

export function retryUnsavedAdvice(data, host, id, unsaved) {
    const row = data.db.health.aiAdviceChat.find(item => item.id === id);
    if (!row || row.deleted) return;
    const intent = data.captureSyncIntent?.();
    return host.adviceCollections.putCoachTurn(data.DB_KEY, [row], [unsaved.before]).then(result => {
        if (result?.reconciled === false) throw new Error('页面记录已变更');
        data._adviceUnsavedReplies.delete(id);
        if (!row.prescriptionStale && result?.changed && result.reconciled && !result.foreign) data.acknowledgeSyncIntent?.(intent);
        data.rerenderAdvicePanel?.();
        void data._coachSessions?.updateSessions?.();
        host.toast?.show?.('回答已保存到本机，未重新请求 AI。', 'success');
    }).catch(() => host.toast?.show?.('回答仍未保存，请复制后刷新核对。未重新请求 AI。', 'error'));
}
