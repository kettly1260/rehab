// @ts-nocheck
/**
 * Shared read-only ExerciseCatalog projection & unified source import pipeline.
 * Consumes existing db snapshots without mutating records or inflating updatedAt.
 * Zero DOM, zero network, zero AI provider dependencies.
 */

import * as doseMod from './training-dose-pure.js';

function getDoseApi() {
    if (typeof window !== 'undefined' && window['trainingDosePure']) return window['trainingDosePure'];
    return doseMod;
}

function activeRecords(list) {
    return Array.isArray(list)
        ? list.filter((item) => item && !item.deleted && !item.deletedAt)
        : [];
}

function normText(value = '') {
    return String(value || '')
        .trim()
        .replace(/[\s·•、，。；;:：()（）【】\[\]{}"'_-]+/g, '')
        .toLowerCase();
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

function resolveIdentityKey(raw = {}) {
    const equipment = String(raw.equipment || (Array.isArray(raw.equipmentList) ? raw.equipmentList.join(',') : '') || '').trim().toLowerCase();
    const sideHint = String(raw.sideMode || (raw.isAlt ? 'both-sequential' : '') || '').trim().toLowerCase();
    const progGroup = String(raw.progressionGroup || '').trim().toLowerCase();
    const progLevel = Number(raw.progressionLevel || 0);
    const explicitExerciseId = String(raw.exerciseId || raw.linkedActionId || '').trim();
    if (explicitExerciseId) return `ex:${explicitExerciseId}`;
    const paId = String(raw.prescriptionActionId || '').trim();
    if (paId && !equipment && !progLevel) return `pa:${paId}`;
    const nameKey = normText(raw.canonicalName || raw.displayName || raw.name || '');
    // Preserve separate identities when equipment, progression, or explicit side differ.
    return `name:${nameKey}|eq:${equipment}|pg:${progGroup}:${progLevel}|sd:${sideHint}`;
}

function collectRecentTimestamps(db = {}) {
    const byId = new Map();
    const byName = new Map();
    for (const h of activeRecords(db.history)) {
        const ts = Date.parse(h.date || '') || Number(h.updatedAt || 0);
        for (const a of h.actions || []) {
            if (!a) continue;
            if (a.sourceActionId && ts > (byId.get(a.sourceActionId) || 0)) byId.set(a.sourceActionId, ts);
            if (a.prescriptionActionId && ts > (byId.get(a.prescriptionActionId) || 0)) byId.set(a.prescriptionActionId, ts);
            const nk = normText(a.name || '');
            if (nk && ts > (byName.get(nk) || 0)) byName.set(nk, ts);
        }
    }
    return { byId, byName };
}

function buildSearchText(entry) {
    return [
        entry.name,
        entry.canonicalName,
        ...(entry.aliases || []),
        entry.bodyPart,
        ...(entry.bodyParts || []),
        entry.equipment,
        entry.routineName,
        entry.sourceLabel,
        entry.dosage,
        entry.rawDescription,
        entry.note,
        ...(entry.tags || [])
    ].filter(Boolean).join(' ').toLowerCase();
}

/**
 * Pure read-only catalog projection from a db snapshot.
 * Never mutates dbSnapshot, never creates new IDs or bumps updatedAt,
 * never resurrects archived personal definitions, never includes unconfirmed AI drafts.
 */
export function buildExerciseCatalog(dbSnapshot = {}) {
    const doseApi = getDoseApi();
    const db = dbSnapshot || {};
    const recentMap = collectRecentTimestamps(db);
    const personalDefs = activeRecords(db.actions).filter((a) => a.libOnly === true);
    const archivedIds = new Set(personalDefs.filter((a) => a.archived === true).map((a) => String(a.id)));
    const livePersonal = personalDefs.filter((a) => a.archived !== true);

    const choices = [];
    const seenChoiceIds = new Set();

    const pushChoice = (candidate) => {
        if (!candidate || !candidate.name) return;
        const choiceId = candidate.choiceId;
        if (seenChoiceIds.has(choiceId)) return;
        seenChoiceIds.add(choiceId);
        const recTs = recentMap.byId.get(candidate.exerciseId)
            || recentMap.byId.get(candidate.prescriptionActionId)
            || recentMap.byName.get(normText(candidate.name))
            || 0;
        const entry = {
            ...candidate,
            lastUsedAt: Math.max(Number(candidate.lastUsedAt || 0), recTs),
            searchText: buildSearchText(candidate)
        };
        choices.push(entry);
    };

    // 1. Prescription weekly records (keep every revision/week selectable)
    for (const week of activeRecords(db.health?.rehabWeekly)) {
        const rev = String(week.weekStart || week.visitDate || week.date || week.id || '1');
        const weekActions = Array.isArray(week.actions) ? week.actions : [];
        weekActions.forEach((raw, idx) => {
            const name = String(raw?.standardName || raw?.name || '').trim();
            if (!name) return;
            const parsed = doseApi.parsePrescriptionDoseV2(raw);
            const paId = String(raw.prescriptionActionId || raw.actionId || `wk-${rev}-${idx}`);
            const choiceId = `prescription:${week.id || rev}:${paId}:${rev}`;
            pushChoice({
                choiceId,
                kind: 'prescription',
                sourceLabel: '康复处方',
                sourceId: String(week.id || rev),
                sourceItemId: paId,
                sourceRevision: rev,
                exerciseId: String(raw.linkedActionId || paId),
                identityKey: resolveIdentityKey({ ...raw, name, prescriptionActionId: paId }),
                prescriptionActionId: paId,
                sourceActionId: String(raw.linkedActionId || ''),
                name,
                canonicalName: String(raw.canonicalName || name),
                aliases: Array.isArray(raw.aliases) ? [...raw.aliases] : [],
                category: String(raw.category || ''),
                phase: String(raw.phase || 'main'),
                bodyPart: String(raw.bodyPart || ''),
                bodyParts: Array.isArray(raw.bodyParts) ? [...raw.bodyParts] : [],
                equipment: String(raw.equipment || ''),
                progressionGroup: String(raw.progressionGroup || ''),
                progressionLevel: Number(raw.progressionLevel || 0),
                dosage: String(raw.dosage || ''),
                rawDescription: String(raw.rawDescription || raw.coachNote || ''),
                note: String(raw.note || ''),
                dose: parsed.dose,
                missingDose: !parsed.complete,
                missingPaths: parsed.missingPaths,
                policy: {
                    source: 'prescription',
                    cautious: parsed.cautionDetected,
                    blocked: parsed.hardBlocked,
                    mustKeep: Boolean(raw.mustKeep),
                    riskConfirmRequired: parsed.cautionDetected || parsed.hardBlocked
                },
                sourceSnapshot: deepClone(raw),
                archivedSource: false
            });
        });
    }

    // 2. Prescription catalog entries (standalone entries not already covered by a weekly revision)
    for (const pa of activeRecords(db.health?.prescriptionActions)) {
        const name = String(pa.displayName || pa.name || '').trim();
        if (!name) continue;
        const rev = String(pa.updatedAt || 'catalog');
        const choiceId = `prescription:catalog:${pa.id}:${rev}`;
        const parsed = doseApi.parsePrescriptionDoseV2(pa);
        pushChoice({
            choiceId,
            kind: 'prescription',
            sourceLabel: '康复处方',
            sourceId: 'catalog',
            sourceItemId: String(pa.id),
            sourceRevision: rev,
            exerciseId: String(pa.linkedActionId || pa.id),
            identityKey: resolveIdentityKey({ ...pa, name, prescriptionActionId: pa.id }),
            prescriptionActionId: String(pa.id),
            sourceActionId: String(pa.linkedActionId || ''),
            name,
            canonicalName: name,
            aliases: Array.isArray(pa.aliases) ? [...pa.aliases] : [],
            category: String(pa.category || ''),
            phase: 'main',
            bodyPart: String(pa.bodyPart || ''),
            bodyParts: Array.isArray(pa.bodyParts) ? [...pa.bodyParts] : [],
            equipment: '',
            progressionGroup: String(pa.progressionGroup || ''),
            progressionLevel: Number(pa.progressionLevel || 0),
            dosage: String(pa.dosage || ''),
            rawDescription: String(pa.notes || ''),
            note: String(pa.notes || ''),
            dose: parsed.dose,
            missingDose: !parsed.complete,
            missingPaths: parsed.missingPaths,
            policy: {
                source: 'prescription',
                cautious: parsed.cautionDetected,
                blocked: parsed.hardBlocked,
                riskConfirmRequired: parsed.cautionDetected || parsed.hardBlocked
            },
            sourceSnapshot: deepClone(pa),
            archivedSource: false
        });
    }

    // 3. Personal exercise definitions (libOnly === true && !archived && !deleted)
    for (const act of livePersonal) {
        const name = String(act.name || '').trim();
        if (!name) continue;
        const rev = String(act.updatedAt || '1');
        const norm = act.doseV2 ? doseApi.normalizeDose(act.doseV2, { seed: act.id }) : doseApi.normalizeDose(act, { seed: act.id });
        const choiceId = `personal:${act.id}:${act.id}:${rev}`;
        pushChoice({
            choiceId,
            kind: 'manual',
            sourceKind: 'personal',
            sourceLabel: '个人动作',
            sourceId: String(act.id),
            sourceItemId: String(act.id),
            sourceRevision: rev,
            exerciseId: String(act.id),
            identityKey: resolveIdentityKey({ ...act, exerciseId: act.id }),
            sourceActionId: String(act.id),
            prescriptionActionId: String(act.prescriptionActionId || ''),
            name,
            canonicalName: String(act.canonicalName || name),
            aliases: Array.isArray(act.aliases) ? [...act.aliases] : [],
            category: String(act.category || ''),
            phase: String(act.phase || 'main'),
            bodyPart: String(act.bodyPart || ''),
            bodyParts: Array.isArray(act.bodyParts) ? [...act.bodyParts] : [],
            equipment: String(act.equipment || ''),
            tags: Array.isArray(act.tags) ? [...act.tags] : [],
            progressionGroup: String(act.progressionGroup || ''),
            progressionLevel: Number(act.progressionLevel || 0),
            met: act.met != null ? Number(act.met) : null,
            exerciseLogEnabled: Boolean(act.exerciseLogEnabled),
            note: String(act.note || ''),
            dose: norm.dose,
            missingDose: norm.missingPaths.length > 0,
            missingPaths: norm.missingPaths,
            policy: { source: 'action-library', riskConfirmRequired: false },
            sourceSnapshot: deepClone(act),
            exerciseSnapshot: { dose: deepClone(norm.dose) },
            archivedSource: false
        });
    }

    // 4. Personal routines (preserve snapshots even if referenced exercise was archived, never resurrect archived def)
    for (const routine of activeRecords(db.routines)) {
        const routineName = String(routine.name || routine.title || '个人方案').trim();
        const rev = String(routine.updatedAt || '1');
        (routine.actions || []).forEach((act, idx) => {
            const name = String(act?.name || '').trim();
            if (!name) return;
            const itemKey = String(act.id || act.sourceActionId || idx);
            const norm = act.doseV2 ? doseApi.normalizeDose(act.doseV2, { seed: itemKey }) : doseApi.normalizeDose(act, { seed: itemKey });
            const refId = String(act.sourceActionId || act.id || '');
            const isArchivedDef = archivedIds.has(refId);
            const choiceId = `routine:${routine.id}:${itemKey}:${rev}`;
            pushChoice({
                choiceId,
                kind: 'routine',
                sourceLabel: '个人方案',
                sourceId: String(routine.id),
                sourceItemId: itemKey,
                sourceRevision: rev,
                routineName,
                exerciseId: refId || itemKey,
                identityKey: resolveIdentityKey({ ...act, exerciseId: refId }),
                sourceActionId: refId,
                prescriptionActionId: String(act.prescriptionActionId || ''),
                name,
                canonicalName: String(act.canonicalName || name),
                aliases: Array.isArray(act.aliases) ? [...act.aliases] : [],
                category: String(act.category || ''),
                phase: String(act.phase || 'main'),
                bodyPart: String(act.bodyPart || ''),
                bodyParts: Array.isArray(act.bodyParts) ? [...act.bodyParts] : [],
                equipment: String(act.equipment || ''),
                tags: Array.isArray(routine.tags) ? [...routine.tags] : [],
                note: String(act.note || ''),
                dose: norm.dose,
                missingDose: norm.missingPaths.length > 0,
                missingPaths: norm.missingPaths,
                policy: { source: 'routine-library', riskConfirmRequired: false },
                sourceSnapshot: deepClone(act),
                archivedSource: isArchivedDef
            });
        });
    }

    // 5. Confirmed daily plans (exclude any unconfirmed preview drafts)
    for (const plan of activeRecords(db.dailyPlans)) {
        if (plan.isPreview === true || plan.confirmed === false) continue;
        const rev = String(plan.updatedAt || plan.date || '1');
        const kind = plan.source === 'ai' ? 'confirmed-ai' : 'daily-plan';
        const label = plan.source === 'ai' ? '已确认计划' : '今日计划';
        (plan.items || []).filter((it) => it && !it.deleted).forEach((it, idx) => {
            const name = String(it.name || '').trim();
            if (!name) return;
            const itemKey = String(it.id || idx);
            const norm = it.doseV2
                ? doseApi.normalizeDose(it.doseV2, { seed: itemKey })
                : it.spec
                    ? doseApi.normalizeDose({ ...it.spec, mode: it.spec.mode || undefined }, { seed: itemKey })
                    : doseApi.parsePrescriptionDoseV2(it);
            const choiceId = `${kind}:${plan.id}:${itemKey}:${rev}`;
            pushChoice({
                choiceId,
                kind,
                sourceLabel: label,
                sourceId: String(plan.id),
                sourceItemId: itemKey,
                sourceRevision: rev,
                planId: String(plan.id),
                taskId: String(it.id || ''),
                routineName: String(plan.title || plan.date || ''),
                exerciseId: String(it.sourceActionId || it.prescriptionActionId || itemKey),
                identityKey: resolveIdentityKey({ ...it, exerciseId: it.sourceActionId || it.prescriptionActionId || '' }),
                sourceActionId: String(it.sourceActionId || ''),
                prescriptionActionId: String(it.prescriptionActionId || ''),
                name,
                canonicalName: String(it.canonicalName || name),
                category: String(it.category || ''),
                phase: String(it.phase || it.category || 'main'),
                bodyPart: String(it.bodyPart || ''),
                note: String(it.note || ''),
                dose: norm.dose,
                missingDose: it.invalidSpec === true || (norm.missingPaths?.length > 0),
                missingPaths: norm.missingPaths || [],
                policy: deepClone(it.policy || { source: kind }),
                sourceSnapshot: deepClone(it),
                archivedSource: false
            });
        });
    }

    // Group versions by identityKey so UI can display version badges/pickers without merging distinct revisions
    const groupsByIdentity = new Map();
    for (const choice of choices) {
        if (!groupsByIdentity.has(choice.identityKey)) groupsByIdentity.set(choice.identityKey, []);
        groupsByIdentity.get(choice.identityKey).push(choice.choiceId);
    }

    return {
        choices,
        groupsByIdentity: Object.fromEntries(groupsByIdentity.entries()),
        archivedDefinitionCount: archivedIds.size
    };
}

export function searchExerciseCatalog(catalog, options = {}) {
    const list = Array.isArray(catalog?.choices) ? catalog.choices : [];
    const sourceFilter = String(options.sourceFilter || 'all');
    const query = String(options.query || '').trim().toLowerCase();
    const cardioOnly = Boolean(options.cardioOnly);

    let filtered = list.filter((entry) => {
        if (cardioOnly && entry.category !== 'cardio' && !entry.exerciseLogEnabled) return false;
        if (sourceFilter === 'prescription' && entry.kind !== 'prescription') return false;
        if (sourceFilter === 'personal' && entry.sourceKind !== 'personal') return false;
        if (sourceFilter === 'routine' && entry.kind !== 'routine') return false;
        if (sourceFilter === 'confirmed-plan' && entry.kind !== 'daily-plan' && entry.kind !== 'confirmed-ai') return false;
        if (sourceFilter === 'recent' && !entry.lastUsedAt) return false;
        if (!query) return true;
        return entry.searchText.includes(query);
    });

    if (sourceFilter === 'recent') {
        filtered = filtered.slice().sort((a, b) => Number(b.lastUsedAt || 0) - Number(a.lastUsedAt || 0));
    }
    return filtered;
}

// Unified Import Pipeline:
// normalizeSource -> resolveIdentity -> parseDose -> validatePolicy -> buildPreview -> commitImport

export function normalizeSourceItem(rawSource = {}) {
    return {
        choiceId: String(rawSource.choiceId || ''),
        kind: String(rawSource.kind || 'manual'),
        sourceId: String(rawSource.sourceId || rawSource.id || ''),
        sourceItemId: String(rawSource.sourceItemId || rawSource.id || ''),
        sourceRevision: String(rawSource.sourceRevision || '1'),
        name: String(rawSource.name || rawSource.displayName || '未命名动作').trim(),
        canonicalName: String(rawSource.canonicalName || rawSource.name || '').trim(),
        category: String(rawSource.category || ''),
        phase: String(rawSource.phase || 'main'),
        bodyPart: String(rawSource.bodyPart || ''),
        bodyParts: Array.isArray(rawSource.bodyParts) ? [...rawSource.bodyParts] : [],
        note: String(rawSource.note || ''),
        raw: deepClone(rawSource)
    };
}

export function previewImport(targetDraft = {}, sourceChoices = [], options = {}) {
    const doseApi = getDoseApi();
    const mode = options.mode === 'replace' ? 'replace' : 'append';
    const duplicatePolicy = options.duplicatePolicy || 'prompt'; // 'prompt' | 'skip' | 'add-duplicate'
    const existingItems = Array.isArray(targetDraft?.items) ? targetDraft.items : [];
    const existingKeys = new Set(existingItems.map((it) => `${it.sourceRef?.kind || ''}:${it.sourceRef?.sourceId || ''}:${it.sourceRef?.sourceItemId || ''}:${it.sourceRef?.sourceRevision || ''}`));

    const pendingItems = [];
    const duplicates = [];

    sourceChoices.forEach((choice, idx) => {
        const normSrc = normalizeSourceItem(choice);
        const identity = {
            exerciseId: String(choice.exerciseId || choice.sourceActionId || choice.prescriptionActionId || ''),
            prescriptionActionId: String(choice.prescriptionActionId || ''),
            sourceActionId: String(choice.sourceActionId || ''),
            actionKey: String(choice.actionKey || ''),
            progressionGroup: String(choice.progressionGroup || ''),
            progressionLevel: Number(choice.progressionLevel || 0),
            chainId: String(choice.chainId || ''),
            taskId: String(choice.taskId || '')
        };

        let doseResult;
        if (choice.dose && choice.dose.version === doseApi.DOSE_VERSION) {
            const norm = doseApi.normalizeDose(choice.dose, { seed: `${normSrc.choiceId}:${idx}` });
            doseResult = {
                dose: norm.dose,
                missingPaths: norm.missingPaths,
                issues: norm.issues,
                cautionDetected: Boolean(choice.policy?.cautious),
                hardBlocked: Boolean(choice.policy?.blocked)
            };
        } else if (normSrc.kind === 'prescription') {
            doseResult = doseApi.parsePrescriptionDoseV2(choice.sourceSnapshot || choice);
        } else {
            const norm = doseApi.normalizeDose(choice.sourceSnapshot || choice, { seed: `${normSrc.choiceId}:${idx}` });
            doseResult = {
                dose: norm.dose,
                missingPaths: norm.missingPaths,
                issues: norm.issues,
                cautionDetected: false,
                hardBlocked: false
            };
        }

        const sourceRef = {
            kind: normSrc.kind,
            sourceId: normSrc.sourceId,
            sourceItemId: normSrc.sourceItemId,
            sourceRevision: normSrc.sourceRevision,
            ...(identity.prescriptionActionId ? { prescriptionActionId: identity.prescriptionActionId } : {}),
            ...(identity.sourceActionId ? { sourceActionId: identity.sourceActionId } : {}),
            ...(choice.planId ? { planId: choice.planId } : {}),
            ...(identity.taskId ? { taskId: identity.taskId } : {})
        };
        const dupKey = `${sourceRef.kind}:${sourceRef.sourceId}:${sourceRef.sourceItemId}:${sourceRef.sourceRevision}`;
        const isDuplicate = mode === 'append' && existingKeys.has(dupKey);

        const item = doseApi.createWorkoutItem({
            itemId: doseApi.createStableId('item'),
            exerciseId: identity.exerciseId,
            name: normSrc.name,
            canonicalName: normSrc.canonicalName,
            category: normSrc.category,
            phase: normSrc.phase,
            bodyPart: normSrc.bodyPart,
            bodyParts: normSrc.bodyParts,
            note: normSrc.note,
            sourceRef,
            sourceSnapshot: deepClone(choice.sourceSnapshot || choice),
            exerciseSnapshot: deepClone(choice.exerciseSnapshot || {}),
            dose: doseResult.dose,
            policy: {
                ...(choice.policy || {}),
                cautious: Boolean(choice.policy?.cautious || doseResult.cautionDetected),
                blocked: Boolean(choice.policy?.blocked || doseResult.hardBlocked),
                riskConfirmRequired: Boolean(choice.policy?.riskConfirmRequired || doseResult.cautionDetected || doseResult.hardBlocked)
            },
            prescriptionActionId: identity.prescriptionActionId,
            sourceActionId: identity.sourceActionId,
            actionKey: identity.actionKey,
            progressionGroup: identity.progressionGroup,
            progressionLevel: identity.progressionLevel,
            chainId: identity.chainId,
            taskId: identity.taskId
        });

        item.validation = { missingPaths: doseResult.missingPaths || [], issues: doseResult.issues || [] };

        if (isDuplicate) {
            duplicates.push({ choiceId: normSrc.choiceId, name: normSrc.name, item });
            if (duplicatePolicy === 'add-duplicate') pendingItems.push(item);
        } else {
            pendingItems.push(item);
        }
    });

    return {
        mode,
        operationId: String(options.operationId || doseApi.createStableId('op')),
        pendingItems,
        duplicates,
        missingItems: pendingItems.filter((it) => it.validation.missingPaths.length > 0).map((it) => it.itemId),
        riskItems: pendingItems.filter((it) => it.policy?.riskConfirmRequired).map((it) => it.itemId),
        willReplaceExistingCount: mode === 'replace' ? existingItems.length : 0,
        committed: false
    };
}

export function commitImport(targetDraft = {}, preview = {}, options = {}) {
    const doseApi = getDoseApi();
    const draft = deepClone(targetDraft || doseApi.createWorkoutDraft());
    const opId = String(preview?.operationId || options.operationId || '');
    const committedOps = Array.isArray(draft.committedOperationIds) ? [...draft.committedOperationIds] : [];
    if (opId && committedOps.includes(opId)) {
        return { draft, appliedCount: 0, deduplicated: true, previousItemsBackup: null };
    }
    const previousItemsBackup = deepClone(draft.items || []);
    const toAdd = (preview?.pendingItems || []).map((it) => ({
        ...deepClone(it),
        itemId: doseApi.createStableId('item')
    }));

    if (preview?.mode === 'replace') {
        if (!options.confirmReplace) {
            return { draft, appliedCount: 0, deduplicated: false, requiresReplaceConfirm: true, previousItemsBackup };
        }
        draft.items = toAdd;
        draft.blocks = [];
    } else {
        draft.items = [...(draft.items || []), ...toAdd];
    }

    if (opId) committedOps.push(opId);
    draft.committedOperationIds = committedOps.slice(-30);
    draft.revision = Number(draft.revision || 1) + 1;
    draft.updatedAt = Number(options.nowTs || Date.now());

    return {
        draft,
        appliedCount: toAdd.length,
        deduplicated: false,
        previousItemsBackup
    };
}

const api = {
    buildExerciseCatalog,
    searchExerciseCatalog,
    normalizeSourceItem,
    previewImport,
    commitImport
};

if (typeof window !== 'undefined') {
    window['trainingCatalogPure'] = api;
}

export default api;
