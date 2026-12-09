// @ts-nocheck
/**
 * Pure deterministic Workout Compiler & Runtime Suffix Recompiler.
 * Produces exact phase sequences consumed identically by UI duration previews and workoutEngine.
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

function makePhaseId({ blockId = 'root', roundIndex = 0, itemId, setId, side = 'none', repIndex = 0, kind }) {
    return `${blockId}:r${roundIndex}:${itemId}:${setId}:${side}:rep${repIndex}:${kind}`;
}

function compileItemRound({
    item,
    dose,
    blockId = 'root',
    roundIndex = 0,
    runId = 'run-1',
    planRevision = 1,
    trailingRestSec = null,
    trailingRestKind = null,
    stepwiseAfterItem = false,
    phases,
    errors
}) {
    const sets = Array.isArray(dose.sets) ? dose.sets : [];
    const mode = dose.mode;
    const sideMode = dose.sideMode || 'none';
    const sides = sideMode === 'both-sequential'
        ? (dose.firstSide === 'right' ? ['right', 'left'] : ['left', 'right'])
        : sideMode === 'left-only'
            ? ['left']
            : sideMode === 'right-only'
                ? ['right']
                : ['none'];

    for (let sIdx = 0; sIdx < sets.length; sIdx += 1) {
        const setObj = sets[sIdx];
        const setId = setObj.setId;

        for (let sdIdx = 0; sdIdx < sides.length; sdIdx += 1) {
            const side = sides[sdIdx];
            const override = side === 'left' ? (setObj.leftOverride || {}) : side === 'right' ? (setObj.rightOverride || {}) : {};
            const sideDose = { ...(setObj.common || {}), ...override };

            if (mode === 'timed-set') {
                const dur = Number(sideDose.setDurationSec);
                if (!(Number.isFinite(dur) && dur > 0)) {
                    errors.push({ code: 'missing-duration', itemId: item.itemId, setId, side, message: `「${item.name}」缺少整组持续时长` });
                    continue;
                }
                phases.push({
                    phaseId: makePhaseId({ blockId, roundIndex, itemId: item.itemId, setId, side, repIndex: 0, kind: 'work' }),
                    runId,
                    planRevision,
                    blockId,
                    roundIndex,
                    itemId: item.itemId,
                    itemName: item.name,
                    setId,
                    setIndex: sIdx,
                    totalSets: sets.length,
                    side,
                    repIndex: 0,
                    totalReps: 1,
                    kind: 'work',
                    mode,
                    completion: 'timer',
                    durationSec: dur,
                    durationMs: Math.round(dur * 1000),
                    load: sideDose.load || null,
                    targetEffort: sideDose.targetEffort || null
                });
            } else {
                const reps = Number(sideDose.reps);
                if (!Number.isInteger(reps) || reps < 1) {
                    errors.push({ code: 'missing-reps', itemId: item.itemId, setId, side, message: `「${item.name}」缺少有效次数` });
                    continue;
                }
                let workSec = null;
                let completion = 'timer';
                if (mode === 'manual-reps') {
                    workSec = null;
                    completion = 'user';
                } else if (mode === 'repeated-hold') {
                    workSec = Number(sideDose.holdSec);
                    if (!(Number.isFinite(workSec) && workSec > 0)) {
                        errors.push({ code: 'missing-hold', itemId: item.itemId, setId, side, message: `「${item.name}」缺少保持时长` });
                        continue;
                    }
                } else if (mode === 'paced-reps') {
                    workSec = Number(sideDose.repDurationSec);
                    if (!(Number.isFinite(workSec) && workSec > 0)) {
                        errors.push({ code: 'missing-rep-duration', itemId: item.itemId, setId, side, message: `「${item.name}」缺少单次总时长` });
                        continue;
                    }
                    if (Number(sideDose.holdSec || 0) > 0 && typeof sideDose.repDurationIncludesHold !== 'boolean') {
                        errors.push({ code: 'ambiguous-hold', itemId: item.itemId, setId, side, message: `「${item.name}」未明确总时长是否包含保持时间` });
                        continue;
                    }
                }

                for (let rIdx = 0; rIdx < reps; rIdx += 1) {
                    phases.push({
                        phaseId: makePhaseId({ blockId, roundIndex, itemId: item.itemId, setId, side, repIndex: rIdx, kind: 'work' }),
                        runId,
                        planRevision,
                        blockId,
                        roundIndex,
                        itemId: item.itemId,
                        itemName: item.name,
                        setId,
                        setIndex: sIdx,
                        totalSets: sets.length,
                        side,
                        repIndex: rIdx,
                        totalReps: reps,
                        kind: 'work',
                        mode,
                        completion,
                        durationSec: workSec,
                        durationMs: workSec == null ? null : Math.round(workSec * 1000),
                        holdHintSec: mode === 'paced-reps' && sideDose.repDurationIncludesHold ? Number(sideDose.holdSec || 0) : null,
                        load: sideDose.load || null,
                        targetEffort: sideDose.targetEffort || null
                    });

                    // Rep boundary: only if another rep remains on THIS side in THIS set
                    const hasNextRep = rIdx + 1 < reps;
                    if (hasNextRep) {
                        const ir = sideDose.intervalRest;
                        const repNumOneBased = rIdx + 1;
                        const hitsInterval = ir && Number.isInteger(ir.everyReps) && ir.everyReps >= 1 && (repNumOneBased % ir.everyReps === 0);
                        if (hitsInterval) {
                            const ivSec = Number(ir.seconds || 0);
                            if (ivSec > 0) {
                                phases.push({
                                    phaseId: makePhaseId({ blockId, roundIndex, itemId: item.itemId, setId, side, repIndex: rIdx, kind: 'interval-rest' }),
                                    runId,
                                    planRevision,
                                    blockId,
                                    roundIndex,
                                    itemId: item.itemId,
                                    itemName: item.name,
                                    setId,
                                    setIndex: sIdx,
                                    totalSets: sets.length,
                                    side,
                                    repIndex: rIdx,
                                    totalReps: reps,
                                    kind: 'interval-rest',
                                    mode,
                                    completion: 'timer',
                                    durationSec: ivSec,
                                    durationMs: Math.round(ivSec * 1000)
                                });
                            }
                        } else {
                            const rrSec = Number(sideDose.restBetweenRepsSec || 0);
                            if (rrSec > 0) {
                                phases.push({
                                    phaseId: makePhaseId({ blockId, roundIndex, itemId: item.itemId, setId, side, repIndex: rIdx, kind: 'rep-rest' }),
                                    runId,
                                    planRevision,
                                    blockId,
                                    roundIndex,
                                    itemId: item.itemId,
                                    itemName: item.name,
                                    setId,
                                    setIndex: sIdx,
                                    totalSets: sets.length,
                                    side,
                                    repIndex: rIdx,
                                    totalReps: reps,
                                    kind: 'rep-rest',
                                    mode,
                                    completion: 'timer',
                                    durationSec: rrSec,
                                    durationMs: Math.round(rrSec * 1000)
                                });
                            }
                        }
                    }
                }
            }

            // Switch-side boundary: only between first and second side inside same set
            const hasNextSide = sdIdx + 1 < sides.length;
            if (hasNextSide) {
                const swSec = Number(setObj.restBetweenSidesSec || 0);
                if (swSec > 0) {
                    phases.push({
                        phaseId: makePhaseId({ blockId, roundIndex, itemId: item.itemId, setId, side, repIndex: 0, kind: 'switch-rest' }),
                        runId,
                        planRevision,
                        blockId,
                        roundIndex,
                        itemId: item.itemId,
                        itemName: item.name,
                        setId,
                        setIndex: sIdx,
                        totalSets: sets.length,
                        side,
                        nextSide: sides[sdIdx + 1],
                        repIndex: 0,
                        kind: 'switch-rest',
                        mode,
                        completion: 'timer',
                        durationSec: swSec,
                        durationMs: Math.round(swSec * 1000)
                    });
                }
            }
        }

        // Set boundary: only if another set remains in THIS item
        const hasNextSet = sIdx + 1 < sets.length;
        if (hasNextSet) {
            const setRestSec = Number(setObj.restAfterSetSec || 0);
            if (setRestSec > 0) {
                phases.push({
                    phaseId: makePhaseId({ blockId, roundIndex, itemId: item.itemId, setId, side: 'none', repIndex: 0, kind: 'set-rest' }),
                    runId,
                    planRevision,
                    blockId,
                    roundIndex,
                    itemId: item.itemId,
                    itemName: item.name,
                    setId,
                    setIndex: sIdx,
                    totalSets: sets.length,
                    side: 'none',
                    kind: 'set-rest',
                    mode,
                    completion: 'timer',
                    durationSec: setRestSec,
                    durationMs: Math.round(setRestSec * 1000)
                });
            }
        }
    }

    // Item / Round / Exit boundary owned cleanly by caller
    if (trailingRestKind && Number(trailingRestSec || 0) > 0) {
        const restVal = Number(trailingRestSec);
        phases.push({
            phaseId: makePhaseId({ blockId, roundIndex, itemId: item.itemId, setId: 'end', side: 'none', repIndex: 0, kind: trailingRestKind }),
            runId,
            planRevision,
            blockId,
            roundIndex,
            itemId: item.itemId,
            itemName: item.name,
            setId: 'end',
            kind: trailingRestKind,
            mode,
            completion: 'timer',
            durationSec: restVal,
            durationMs: Math.round(restVal * 1000)
        });
    }

    if (stepwiseAfterItem) {
        phases.push({
            phaseId: makePhaseId({ blockId, roundIndex, itemId: item.itemId, setId: 'end', side: 'none', repIndex: 0, kind: 'stepwise-wait' }),
            runId,
            planRevision,
            blockId,
            roundIndex,
            itemId: item.itemId,
            itemName: item.name,
            setId: 'end',
            kind: 'stepwise-wait',
            mode,
            completion: 'user',
            durationSec: null,
            durationMs: null
        });
    }
}

export function compileWorkout(draft = {}, options = {}) {
    const doseApi = getDoseApi();
    const runId = String(options.runId || doseApi.createStableId('run'));
    const planRevision = Number(options.planRevision || draft.revision || 1);
    const items = Array.isArray(draft?.items) ? draft.items : [];
    const blocks = Array.isArray(draft?.blocks) ? draft.blocks : [];
    const executionMode = draft?.executionMode === 'stepwise' ? 'stepwise' : 'continuous';

    const validation = doseApi.validateDraft(draft, options.localPolicy || {});
    if (!validation.valid) {
        return {
            ok: false,
            runId,
            planRevision,
            errors: validation.errors,
            phases: [],
            estimate: { lowerBoundSec: 0, exactSec: 0, hasManualPhases: false }
        };
    }

    const resolvedByItem = new Map();
    for (const item of items) {
        resolvedByItem.set(item.itemId, doseApi.resolveEffectiveDose(item).dose);
    }

    const blockByFirstItem = new Map();
    const ownedItemIds = new Set();
    for (const block of blocks) {
        if (block?.kind === 'circuit' && Array.isArray(block.itemIds) && block.itemIds.length) {
            blockByFirstItem.set(block.itemIds[0], block);
            block.itemIds.forEach((id) => ownedItemIds.add(id));
        }
    }

    const phases = [];
    const errors = [];
    let i = 0;

    while (i < items.length) {
        const item = items[i];
        const block = blockByFirstItem.get(item.itemId);
        if (block) {
            const blockItems = block.itemIds.map((id) => items.find((x) => x.itemId === id)).filter(Boolean);
            const hasMoreAfterBlock = (i + blockItems.length) < items.length;
            const rounds = Math.max(1, Number(block.rounds || 1));

            for (let r = 0; r < rounds; r += 1) {
                const isLastRound = r + 1 >= rounds;
                for (let bIdx = 0; bIdx < blockItems.length; bIdx += 1) {
                    const bItem = blockItems[bIdx];
                    const dose = resolvedByItem.get(bItem.itemId);
                    const isLastInRound = bIdx + 1 >= blockItems.length;
                    let trailingRestSec = null;
                    let trailingRestKind = null;
                    let stepwiseWait = false;

                    if (!isLastInRound) {
                        trailingRestSec = dose.restAfterItemSec;
                        trailingRestKind = 'item-rest';
                    } else if (!isLastRound) {
                        // Round boundary replaces last item's item-rest with roundRestSec
                        trailingRestSec = block.roundRestSec;
                        trailingRestKind = 'round-rest';
                    } else if (hasMoreAfterBlock) {
                        trailingRestSec = block.exitRestSec;
                        trailingRestKind = 'exit-rest';
                        stepwiseWait = executionMode === 'stepwise';
                    }

                    compileItemRound({
                        item: bItem,
                        dose,
                        blockId: block.blockId,
                        roundIndex: r,
                        runId,
                        planRevision,
                        trailingRestSec,
                        trailingRestKind,
                        stepwiseAfterItem: stepwiseWait,
                        phases,
                        errors
                    });
                }
            }
            i += blockItems.length;
            continue;
        }

        const dose = resolvedByItem.get(item.itemId);
        const hasNextItem = i + 1 < items.length;
        compileItemRound({
            item,
            dose,
            blockId: 'root',
            roundIndex: 0,
            runId,
            planRevision,
            trailingRestSec: hasNextItem ? dose.restAfterItemSec : null,
            trailingRestKind: hasNextItem ? 'item-rest' : null,
            stepwiseAfterItem: hasNextItem && executionMode === 'stepwise',
            phases,
            errors
        });
        i += 1;
    }

    if (phases.length > doseApi.MAX_COMPILE_PHASES_HARD_CAP) {
        errors.push({ code: 'compile-phase-cap', message: '编译阶段数超过上限' });
    }

    const estimate = estimateDuration({ phases });
    return {
        ok: errors.length === 0,
        runId,
        planRevision,
        executionMode,
        errors,
        phases: errors.length ? [] : phases,
        estimate
    };
}

export function estimateDuration(compiledPlan = {}) {
    const phases = Array.isArray(compiledPlan?.phases) ? compiledPlan.phases : [];
    let workSec = 0;
    let restSec = 0;
    let hasManualPhases = false;

    for (const p of phases) {
        if (p.completion === 'user' || p.durationSec == null) {
            hasManualPhases = true;
            continue;
        }
        const sec = Number(p.durationSec || 0);
        if (p.kind === 'work') workSec += sec;
        else restSec += sec;
    }

    const lowerBoundSec = workSec + restSec;
    return {
        workSec,
        restSec,
        lowerBoundSec,
        exactSec: hasManualPhases ? null : lowerBoundSec,
        hasManualPhases
    };
}

/**
 * Adjust only the currently active rest phase by deltaSec (floor 0).
 * Never touches exercise defaults, sourceSnapshot, or future phases.
 */
export function adjustActiveRest(session, deltaSec, nowTs = Date.now()) {
    const cur = session?.phases?.[session.cursor];
    if (!cur || cur.kind === 'work' || cur.completion === 'user') {
        return { adjusted: false, reason: 'not-a-timed-rest-phase' };
    }
    const beforeLeft = Number(session.phaseLeftSec ?? cur.durationSec ?? 0);
    const nextLeft = Math.max(0, beforeLeft + Number(deltaSec || 0));
    session.phaseLeftSec = nextLeft;
    session.events = Array.isArray(session.events) ? session.events : [];
    session.events.push({
        eventId: `rest-adj-${cur.phaseId}-${session.events.length}`,
        type: 'rest-adjusted',
        phaseId: cur.phaseId,
        plannedDurationSec: cur.durationSec,
        beforeSec: beforeLeft,
        afterSec: nextLeft,
        deltaSec: Number(deltaSec || 0),
        at: nowTs
    });

    if (nextLeft === 0) {
        return finishActiveRest(session, nowTs, 'adjusted-to-zero');
    }
    return { adjusted: true, advanced: false, phaseLeftSec: nextLeft };
}

export function finishActiveRest(session, nowTs = Date.now(), reason = 'ended-early') {
    const cur = session?.phases?.[session.cursor];
    if (!cur || cur.kind === 'work') return { adjusted: false, advanced: false };
    session.completedPhaseIds = session.completedPhaseIds || new Set();
    if (session.completedPhaseIds.has(cur.phaseId)) {
        // Idempotent guard: never advance or record twice for the same phaseId
        return { adjusted: false, advanced: false, deduplicated: true };
    }
    session.completedPhaseIds.add(cur.phaseId);
    session.events = Array.isArray(session.events) ? session.events : [];
    session.events.push({
        eventId: `done-${cur.phaseId}`,
        type: 'phase-completed',
        phaseId: cur.phaseId,
        kind: cur.kind,
        reason,
        plannedDurationSec: cur.durationSec,
        at: nowTs
    });
    session.cursor += 1;
    const next = session.phases[session.cursor] || null;
    session.phaseLeftSec = next ? next.durationSec : null;
    return { adjusted: true, advanced: true, nextPhase: next };
}

/**
 * Recompile only the unstarted suffix after a safe boundary (pause-and-edit).
 * Completed phases and their events remain untouched; planRevision increments.
 */
export function recompileRemainingSuffix(runtimeSession, updatedDraft, options = {}) {
    const safeBoundaryCursor = Number(options.afterCursor ?? runtimeSession.cursor ?? 0);
    const prefixPhases = (runtimeSession.phases || []).slice(0, safeBoundaryCursor);
    const completedSetIds = new Set(prefixPhases.filter((p) => p.kind === 'work').map((p) => `${p.itemId}:${p.setId}`));

    // Determine which phases from updatedDraft are NOT yet started
    const nextRevision = Number(runtimeSession.planRevision || 1) + 1;
    const compiledFull = compileWorkout(updatedDraft, {
        runId: runtimeSession.runId,
        planRevision: nextRevision,
        localPolicy: options.localPolicy || {}
    });
    if (!compiledFull.ok) return compiledFull;

    // Filter out work/rest phases belonging to sets already completed before boundary
    const consumedCounts = new Map();
    for (const p of prefixPhases) {
        const key = `${p.blockId}:${p.roundIndex}:${p.itemId}:${p.setId}:${p.side}:${p.repIndex}:${p.kind}`;
        consumedCounts.set(key, (consumedCounts.get(key) || 0) + 1);
    }

    const suffixPhases = compiledFull.phases.filter((p) => {
        if (completedSetIds.has(`${p.itemId}:${p.setId}`) && p.kind !== 'set-rest' && p.kind !== 'item-rest') {
            return false;
        }
        const key = `${p.blockId}:${p.roundIndex}:${p.itemId}:${p.setId}:${p.side}:${p.repIndex}:${p.kind}`;
        const used = consumedCounts.get(key) || 0;
        if (used > 0) {
            consumedCounts.set(key, used - 1);
            return false;
        }
        return true;
    });

    // Preserve consumed rest boundary if paused mid-rest
    const currentPhase = runtimeSession.phases?.[safeBoundaryCursor];
    const remainingPrefix = [];
    if (currentPhase && currentPhase.kind !== 'work' && runtimeSession.phaseLeftSec != null && runtimeSession.phaseLeftSec < currentPhase.durationSec) {
        remainingPrefix.push({
            ...deepClone(currentPhase),
            planRevision: nextRevision,
            durationSec: runtimeSession.phaseLeftSec,
            durationMs: Math.round(runtimeSession.phaseLeftSec * 1000)
        });
        // Drop duplicated boundary rest at head of suffix if same item/set
        if (suffixPhases[0] && suffixPhases[0].itemId === currentPhase.itemId && suffixPhases[0].setId === currentPhase.setId && suffixPhases[0].kind === currentPhase.kind) {
            suffixPhases.shift();
        }
    }

    const combined = [...prefixPhases, ...remainingPrefix, ...suffixPhases];
    return {
        ok: true,
        runId: runtimeSession.runId,
        planRevision: nextRevision,
        phases: combined,
        cursor: safeBoundaryCursor,
        estimate: estimateDuration({ phases: combined })
    };
}

/**
 * Explicit preset contracts (documented in ADR, never faking EMOM as plain set-rest without marking).
 */
export function buildPresetDraft(presetName = 'classic') {
    const doseApi = getDoseApi();
    if (presetName === 'Tabata') {
        return doseApi.createWorkoutDraft({
            items: [doseApi.createWorkoutItem({
                name: 'Tabata 间歇',
                dose: doseApi.createDoseV2({
                    mode: 'timed-set',
                    sets: Array.from({ length: 8 }, (_, i) => doseApi.createSetSpec({
                        setId: `tabata-${i}`,
                        common: { setDurationSec: 20 },
                        restAfterSetSec: 10
                    }))
                })
            })]
        });
    }
    if (presetName === '5x5') {
        return doseApi.createWorkoutDraft({
            items: [doseApi.createWorkoutItem({
                name: '5×5 力量训练',
                dose: doseApi.createDoseV2({
                    mode: 'manual-reps',
                    sets: Array.from({ length: 5 }, (_, i) => doseApi.createSetSpec({
                        setId: `5x5-${i}`,
                        common: { reps: 5 },
                        restAfterSetSec: 180
                    }))
                })
            })]
        });
    }
    if (presetName === 'EMOM') {
        return doseApi.createWorkoutDraft({
            presetContract: { kind: 'emom-window', windowSec: 60 },
            items: [doseApi.createWorkoutItem({
                name: 'EMOM 每分钟启动',
                note: '每分钟时间窗 60 秒（含工作与剩余休息）',
                dose: doseApi.createDoseV2({
                    mode: 'timed-set',
                    sets: Array.from({ length: 5 }, (_, i) => doseApi.createSetSpec({
                        setId: `emom-${i}`,
                        common: { setDurationSec: 40 },
                        restAfterSetSec: 20
                    }))
                })
            })]
        });
    }
    return doseApi.createWorkoutDraft({
        items: [doseApi.createWorkoutItem({
            name: '经典训练',
            dose: doseApi.createDoseV2({
                mode: 'paced-reps',
                sets: Array.from({ length: 3 }, (_, i) => doseApi.createSetSpec({
                    setId: `classic-${i}`,
                    common: { reps: 10, repDurationSec: 3, restBetweenRepsSec: 2 },
                    restAfterSetSec: 60
                }))
            })
        })]
    });
}

const api = {
    compileWorkout,
    estimateDuration,
    adjustActiveRest,
    finishActiveRest,
    recompileRemainingSuffix,
    buildPresetDraft
};

if (typeof window !== 'undefined') {
    window['trainingCompilerPure'] = api;
}

export default api;
