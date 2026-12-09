// @ts-nocheck
/**
 * Deterministic idempotent migration to DoseV2 & WorkoutDrafts,
 * setId/itemId-aware conflict-preserving sync merge, legacy write protection,
 * and safe rollback planning.
 */

import * as doseMod from './training-dose-pure.js';

function getDoseApi() {
    if (typeof window !== 'undefined' && window['trainingDosePure']) return window['trainingDosePure'];
    return doseMod;
}

function deepClone(value) {
    if (value == null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v) => deepClone(v));
    const out = {};
    for (const [k, v] of Object.entries(value)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        out[k] = deepClone(v);
    }
    return out;
}

function stableHash(input = '') {
    let hash = 2166136261;
    const text = String(input || '');
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
}

function deterministicSetId(parentId, idx) {
    return `set-${stableHash(`${parentId || 'act'}:${idx}`)}`;
}

export function migrateLegacyActionToDoseV2(action = {}, options = {}) {
    const doseApi = getDoseApi();
    if (!action || typeof action !== 'object') return null;
    if (action.doseV2 && action.doseV2.version === doseApi.DOSE_VERSION) {
        const norm = doseApi.normalizeDose(action.doseV2, { seed: action.id || action.name });
        return {
            ...deepClone(action),
            doseV2: norm.dose,
            legacyWriteProtected: !doseApi.hasLosslessLegacyProjection(norm.dose)
        };
    }

    const parentId = String(action.id || action.sourceActionId || action.prescriptionActionId || action.name || 'legacy');
    const rawSets = Number(action.sets);
    const hasValidSets = Number.isInteger(rawSets) && rawSets >= 1;
    const rawReps = action.reps === undefined ? undefined : Number(action.reps);
    const rawWork = action.work === undefined ? undefined : Number(action.work);
    const rawRepRest = action.repRest === undefined ? null : Number(action.repRest);
    const rawSetRest = action.actionRest === undefined ? null : Number(action.actionRest);
    const rawItemRest = action.groupRest === undefined ? null : Number(action.groupRest);
    const rawSwitchRest = action.switchRest === undefined ? null : Number(action.switchRest);
    const isAlt = Boolean(action.isAlt);

    let mode = null;
    if (action.mode && doseApi.EXECUTION_MODES.includes(action.mode)) {
        mode = action.mode;
    } else if (action.mode === 'hold' || action.mode === 'alt-hold') {
        mode = (rawReps && rawReps > 1) ? 'repeated-hold' : 'timed-set';
    } else if (action.mode === 'reps' || action.mode === 'alt-reps') {
        mode = (rawWork && rawWork > 0) ? 'paced-reps' : 'manual-reps';
    } else if (Number.isFinite(rawWork) && rawWork > 0 && (rawReps === 1 || rawReps === null || rawReps === undefined)) {
        mode = 'timed-set';
    } else if (Number.isFinite(rawReps) && rawReps > 0 && Number.isFinite(rawWork) && rawWork > 0) {
        mode = 'paced-reps';
    } else if (Number.isFinite(rawReps) && rawReps > 0) {
        mode = 'manual-reps';
    }

    const sideMode = isAlt || String(action.mode || '').startsWith('alt-') ? 'both-sequential' : 'none';
    const common = doseApi.createEmptySideDose({
        reps: mode === 'timed-set' ? null : (Number.isFinite(rawReps) && rawReps > 0 ? rawReps : null),
        repDurationSec: mode === 'paced-reps' && Number.isFinite(rawWork) && rawWork > 0 ? rawWork : null,
        holdSec: mode === 'repeated-hold' && Number.isFinite(rawWork) && rawWork > 0 ? rawWork : null,
        setDurationSec: mode === 'timed-set' && Number.isFinite(rawWork) && rawWork > 0 ? rawWork : null,
        restBetweenRepsSec: Number.isFinite(rawRepRest) ? Math.max(0, rawRepRest) : null,
        load: action.weight != null && Number(action.weight) > 0
            ? { value: Number(action.weight), unit: action.weightUnit || 'kg' }
            : null,
        targetEffort: action.targetRpe != null && Number(action.targetRpe) >= 1
            ? { scale: 'RPE', value: Number(action.targetRpe) }
            : null
    });

    const sets = [];
    const setCount = hasValidSets ? rawSets : 0;
    for (let i = 0; i < setCount; i += 1) {
        sets.push(doseApi.createSetSpec({
            setId: deterministicSetId(parentId, i),
            common,
            restBetweenSidesSec: Number.isFinite(rawSwitchRest) ? Math.max(0, rawSwitchRest) : null,
            restAfterSetSec: Number.isFinite(rawSetRest) ? Math.max(0, rawSetRest) : null
        }));
    }

    const doseV2 = {
        version: doseApi.DOSE_VERSION,
        mode: mode || 'manual-reps',
        modeExplicit: Boolean(mode),
        sideMode,
        ...(sideMode === 'both-sequential' ? { firstSide: action.firstSide === 'right' ? 'right' : 'left' } : {}),
        sets,
        restAfterItemSec: Number.isFinite(rawItemRest) ? Math.max(0, rawItemRest) : null
    };

    const missingPaths = mode ? doseApi.computeMissingPaths(doseV2) : ['mode', ...doseApi.computeMissingPaths(doseV2)];
    const cloned = deepClone(action);
    cloned.doseV2 = doseV2;
    cloned.doseMigrationMeta = {
        migratedFromVersion: 1,
        missingPaths,
        // Keep legacy snapshot fields verbatim so unknown/0 values are never destroyed
        legacySnapshot: {
            sets: action.sets,
            reps: action.reps,
            work: action.work,
            repRest: action.repRest,
            actionRest: action.actionRest,
            groupRest: action.groupRest,
            switchRest: action.switchRest,
            isAlt: action.isAlt
        }
    };
    cloned.legacyWriteProtected = !doseApi.hasLosslessLegacyProjection(doseV2);
    return cloned;
}

function actionToDraftItem(action, doseApi) {
    const migrated = migrateLegacyActionToDoseV2(action);
    const itemId = `item-${stableHash(`free:${action.id || action.name}`)}`;
    return doseApi.createWorkoutItem({
        itemId,
        exerciseId: String(action.sourceActionId || action.prescriptionActionId || action.id || ''),
        name: String(action.name || '未命名动作'),
        category: String(action.category || ''),
        phase: String(action.phase || 'main'),
        bodyPart: String(action.bodyPart || ''),
        bodyParts: Array.isArray(action.bodyParts) ? [...action.bodyParts] : [],
        note: String(action.note || ''),
        sourceRef: {
            kind: action.prescriptionActionId ? 'prescription' : (action.sourceActionId ? 'routine' : 'manual'),
            sourceId: String(action.sourceActionId || action.prescriptionActionId || action.id || itemId),
            sourceItemId: String(action.id || itemId),
            sourceRevision: String(action.updatedAt || '1'),
            ...(action.prescriptionActionId ? { prescriptionActionId: String(action.prescriptionActionId) } : {}),
            ...(action.sourceActionId ? { sourceActionId: String(action.sourceActionId) } : {})
        },
        sourceSnapshot: migrated.doseMigrationMeta?.legacySnapshot || {},
        dose: migrated.doseV2,
        actionKey: action.actionKey || '',
        canonicalName: action.canonicalName || '',
        prescriptionActionId: action.prescriptionActionId || '',
        sourceActionId: action.sourceActionId || '',
        progressionGroup: action.progressionGroup || '',
        progressionLevel: action.progressionLevel || 0,
        chainId: action.chainId || ''
    });
}

/**
 * Deterministic, idempotent full-db migration to Training V2.
 * Preserves history verbatim, preserves tombstones, builds/updates draft-free only if absent.
 */
export function migrateDbToTrainingV2(db = {}, options = {}) {
    const doseApi = getDoseApi();
    const out = deepClone(db || {});
    const nowTs = Number(options.nowTs || Date.now());
    const beforeCounts = {
        actions: Array.isArray(out.actions) ? out.actions.length : 0,
        routines: Array.isArray(out.routines) ? out.routines.length : 0,
        dailyPlans: Array.isArray(out.dailyPlans) ? out.dailyPlans.length : 0,
        history: Array.isArray(out.history) ? out.history.length : 0
    };

    out.actions = (Array.isArray(out.actions) ? out.actions : []).map((a) => migrateLegacyActionToDoseV2(a, options));
    out.routines = (Array.isArray(out.routines) ? out.routines : []).map((r) => ({
        ...r,
        actions: (Array.isArray(r?.actions) ? r.actions : []).map((a) => migrateLegacyActionToDoseV2(a, options))
    }));
    out.dailyPlans = (Array.isArray(out.dailyPlans) ? out.dailyPlans : []).map((p) => ({
        ...p,
        items: (Array.isArray(p?.items) ? p.items : []).map((it) => {
            if (!it || typeof it !== 'object') return it;
            if (it.doseV2 && it.doseV2.version === doseApi.DOSE_VERSION) return it;
            const srcObj = it.spec && typeof it.spec === 'object' ? { ...it.spec, id: it.id, name: it.name } : it;
            const mig = migrateLegacyActionToDoseV2(srcObj, options);
            return {
                ...it,
                doseV2: mig.doseV2,
                legacyWriteProtected: mig.legacyWriteProtected
            };
        })
    }));

    out.workoutDrafts = Array.isArray(out.workoutDrafts) ? out.workoutDrafts : [];
    const hasFreeDraft = out.workoutDrafts.some((d) => d && d.id === 'draft-free' && !d.deleted);
    if (!hasFreeDraft) {
        const freeActions = out.actions.filter((a) => a && !a.deleted && !a.libOnly && !a.plan && !String(a.id || '').startsWith('plan-run-'));
        const maxUpdatedAt = freeActions.reduce((m, a) => Math.max(m, Number(a.updatedAt || 0)), 0) || nowTs;
        const draftFree = doseApi.createWorkoutDraft({
            id: 'draft-free',
            draftId: 'draft-free',
            context: { kind: 'free' },
            items: freeActions.map((a) => actionToDraftItem(a, doseApi)),
            updatedAt: maxUpdatedAt
        });
        out.workoutDrafts.push(draftFree);
    }

    out.trainingSchemaVersion = 2;
    const verification = {
        ok: out.actions.length === beforeCounts.actions
            && out.routines.length === beforeCounts.routines
            && out.dailyPlans.length === beforeCounts.dailyPlans
            && out.history.length === beforeCounts.history,
        beforeCounts,
        afterCounts: {
            actions: out.actions.length,
            routines: out.routines.length,
            dailyPlans: out.dailyPlans.length,
            history: out.history.length,
            workoutDrafts: out.workoutDrafts.length
        }
    };
    return { db: out, verification };
}

/**
 * Set-level / Item-level merge by stable setId & itemId (never by array index).
 * Two devices editing DIFFERENT sets merge cleanly; editing the SAME set records an explicit conflict.
 */
export function mergeDoseV2Sets(localSets = [], remoteSets = [], baseSets = []) {
    const localMap = new Map((localSets || []).map((s) => [s.setId, s]));
    const remoteMap = new Map((remoteSets || []).map((s) => [s.setId, s]));
    const baseMap = new Map((baseSets || []).map((s) => [s.setId, s]));
    const orderedIds = [];
    const pushId = (id) => { if (id && !orderedIds.includes(id)) orderedIds.push(id); };
    localSets.forEach((s) => pushId(s?.setId));
    remoteSets.forEach((s) => pushId(s?.setId));

    const mergedSets = [];
    const conflicts = [];

    for (const setId of orderedIds) {
        const l = localMap.get(setId);
        const r = remoteMap.get(setId);
        const b = baseMap.get(setId);
        if (l && !r) {
            mergedSets.push(deepClone(l));
            continue;
        }
        if (r && !l) {
            mergedSets.push(deepClone(r));
            continue;
        }
        const lJson = JSON.stringify(l);
        const rJson = JSON.stringify(r);
        if (lJson === rJson) {
            mergedSets.push(deepClone(l));
            continue;
        }
        const bJson = b ? JSON.stringify(b) : null;
        if (bJson && lJson === bJson) {
            mergedSets.push(deepClone(r));
            continue;
        }
        if (bJson && rJson === bJson) {
            mergedSets.push(deepClone(l));
            continue;
        }
        // Same set edited independently by both devices: preserve conflict snapshot instead of silent wipe
        conflicts.push({
            setId,
            reason: 'concurrent-same-set-edit',
            localSet: deepClone(l),
            remoteSet: deepClone(r),
            resolvedTo: 'local-with-remote-conflict-branch'
        });
        mergedSets.push({
            ...deepClone(l),
            syncConflictRemote: deepClone(r)
        });
    }

    return { sets: mergedSets, conflicts };
}

export function mergeDoseV2Records(localRecord, remoteRecord, baseRecord = null) {
    if (!localRecord) return { record: deepClone(remoteRecord), conflicts: [] };
    if (!remoteRecord) return { record: deepClone(localRecord), conflicts: [] };

    const lTs = Number(localRecord.updatedAt || 0);
    const rTs = Number(remoteRecord.updatedAt || 0);
    const newer = rTs > lTs ? remoteRecord : localRecord;
    const merged = {
        ...deepClone(localRecord),
        ...deepClone(remoteRecord),
        // Preserve tombstones & archive markers once set unless explicitly restored later
        archived: (localRecord.archived || remoteRecord.archived)
            ? (rTs > lTs && remoteRecord.archived === false ? false : (lTs > rTs && localRecord.archived === false ? false : true))
            : undefined,
        deleted: (localRecord.deleted || remoteRecord.deleted)
            ? (rTs > lTs && remoteRecord.deleted === false ? false : (lTs > rTs && localRecord.deleted === false ? false : true))
            : false,
        updatedAt: Math.max(lTs, rTs)
    };
    if (merged.archived === undefined) delete merged.archived;

    const lDose = localRecord.doseV2 || localRecord.dose;
    const rDose = remoteRecord.doseV2 || remoteRecord.dose;
    const bDose = baseRecord?.doseV2 || baseRecord?.dose || null;
    const allConflicts = [];

    if (lDose?.sets && rDose?.sets) {
        const res = mergeDoseV2Sets(lDose.sets, rDose.sets, bDose?.sets || []);
        const targetDose = {
            ...deepClone(newer.doseV2 || newer.dose),
            sets: res.sets
        };
        if (localRecord.doseV2 || remoteRecord.doseV2) merged.doseV2 = targetDose;
        if (localRecord.dose || remoteRecord.dose) merged.dose = targetDose;
        allConflicts.push(...res.conflicts);
    }

    if (allConflicts.length) {
        merged.syncConflicts = [...(Array.isArray(merged.syncConflicts) ? merged.syncConflicts : []), ...allConflicts];
    }
    return { record: merged, conflicts: allConflicts };
}

export function mergeWorkoutDraftRecord(localDraft, remoteDraft, baseDraft = null) {
    if (!localDraft) return { draft: deepClone(remoteDraft), conflicts: [] };
    if (!remoteDraft) return { draft: deepClone(localDraft), conflicts: [] };

    const localItems = new Map((localDraft.items || []).map((it) => [it.itemId, it]));
    const remoteItems = new Map((remoteDraft.items || []).map((it) => [it.itemId, it]));
    const baseItems = new Map((baseDraft?.items || []).map((it) => [it.itemId, it]));
    const itemOrder = [];
    const pushItemId = (id) => { if (id && !itemOrder.includes(id)) itemOrder.push(id); };
    (localDraft.items || []).forEach((it) => pushItemId(it.itemId));
    (remoteDraft.items || []).forEach((it) => pushItemId(it.itemId));

    const mergedItems = [];
    const conflicts = [];
    for (const itemId of itemOrder) {
        const l = localItems.get(itemId);
        const r = remoteItems.get(itemId);
        const b = baseItems.get(itemId) || null;
        if (l && !r) {
            mergedItems.push(deepClone(l));
            continue;
        }
        if (r && !l) {
            mergedItems.push(deepClone(r));
            continue;
        }
        const res = mergeDoseV2Records(l, r, b);
        mergedItems.push(res.record);
        conflicts.push(...res.conflicts.map((c) => ({ ...c, itemId })));
    }

    const lTs = Number(localDraft.updatedAt || 0);
    const rTs = Number(remoteDraft.updatedAt || 0);
    const newer = rTs >= lTs ? remoteDraft : localDraft;
    return {
        draft: {
            ...deepClone(localDraft),
            ...deepClone(remoteDraft),
            items: mergedItems,
            blocks: deepClone(newer.blocks || []),
            revision: Math.max(Number(localDraft.revision || 1), Number(remoteDraft.revision || 1)) + 1,
            updatedAt: Math.max(lTs, rTs)
        },
        conflicts
    };
}

export function guardLegacyWrite(existingRecord = {}, incomingLegacyPatch = {}) {
    const doseApi = getDoseApi();
    if (doseApi.isDoseV2WriteProtected(existingRecord)) {
        return {
            allowed: false,
            reason: '此条目包含逐组/双侧/间隔等新版剂量设置，旧版简易表单不可覆写，请使用统一剂量编辑器。',
            record: existingRecord
        };
    }
    return {
        allowed: true,
        record: { ...deepClone(existingRecord), ...deepClone(incomingLegacyPatch) }
    };
}

export function planSafeRollback(currentDb = {}, backupDb = {}) {
    const backupHistoryIds = new Set((backupDb.history || []).map((h) => String(h?.id || '')).filter(Boolean));
    const backupMaxAt = (backupDb.history || []).reduce((m, h) => Math.max(m, Number(h?.updatedAt || 0)), 0);
    const newerSessions = (currentDb.history || []).filter((h) => h && !h.deleted && !backupHistoryIds.has(String(h.id || '')) && Number(h.updatedAt || 0) > backupMaxAt);
    if (newerSessions.length > 0) {
        return {
            allowDirectOverwrite: false,
            newerSessionCount: newerSessions.length,
            newerSessions: deepClone(newerSessions),
            strategy: 'preserve-newer-sessions-before-restore',
            message: `当前库存在 ${newerSessions.length} 条比备份更新的训练记录，禁止直接全库覆盖；请先保留新记录再合并恢复。`
        };
    }
    return {
        allowDirectOverwrite: true,
        newerSessionCount: 0,
        newerSessions: [],
        strategy: 'direct-restore-safe'
    };
}

const api = {
    migrateLegacyActionToDoseV2,
    migrateDbToTrainingV2,
    mergeDoseV2Sets,
    mergeDoseV2Records,
    mergeWorkoutDraftRecord,
    guardLegacyWrite,
    planSafeRollback
};

if (typeof window !== 'undefined') {
    window['trainingMigrationPure'] = api;
}

export default api;
