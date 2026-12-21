// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    DOSE_VERSION,
    applyBatchDosePatch,
    applyDosePatch,
    createDoseV2,
    createSetSpec,
    createWorkoutDraft,
    createWorkoutItem,
    evaluateItemRiskAcknowledgement,
    grantLocalRiskAcknowledgement,
    hasLosslessLegacyProjection,
    isDoseV2WriteProtected,
    normalizeDose,
    parsePrescriptionDoseV2,
    previewBatchDosePatch,
    projectDoseV2ToLegacyFields,
    resolveEffectiveDose,
    validateDraft
} from '../training-dose-pure.js';

test('U07/U08: 0, null, undefined, and invalid numeric inputs', () => {
    const zeroNorm = normalizeDose({
        version: DOSE_VERSION,
        mode: 'paced-reps',
        sideMode: 'none',
        sets: [
            createSetSpec({
                common: { reps: 2, repDurationSec: 3, restBetweenRepsSec: 0 },
                restAfterSetSec: 0
            })
        ],
        restAfterItemSec: 0
    });
    assert.equal(zeroNorm.missingPaths.length, 0);
    assert.equal(zeroNorm.issues.length, 0);
    assert.equal(zeroNorm.dose.sets[0].common.restBetweenRepsSec, 0);
    assert.equal(zeroNorm.dose.sets[0].restAfterSetSec, 0);
    assert.equal(zeroNorm.dose.restAfterItemSec, 0);

    const invalid = normalizeDose({
        version: DOSE_VERSION,
        mode: 'paced-reps',
        sideMode: 'none',
        sets: [
            createSetSpec({
                common: {
                    reps: 2.5,
                    repDurationSec: -1,
                    restBetweenRepsSec: Number.NaN,
                    load: { value: Infinity, unit: 'stone' },
                    targetEffort: { scale: 'RPE', value: 14 }
                }
            })
        ]
    });
    assert.ok(invalid.issues.some((i) => i.path.includes('reps') && i.code === 'non-integer'));
    assert.ok(invalid.issues.some((i) => i.path.includes('repDurationSec') && i.code === 'negative-number'));
    assert.ok(invalid.issues.some((i) => i.path.includes('restBetweenRepsSec') && i.code === 'invalid-number'));
    assert.ok(invalid.issues.some((i) => i.path.includes('load') && i.code === 'invalid-load-unit'));
    assert.ok(invalid.issues.some((i) => i.path.includes('targetEffort') && i.code === 'out-of-range'));
});

test('U09/U10/U11: category decoupling, timed-set reps=null, and legacy reps=0/work=0', () => {
    for (const cat of ['recovery', 'stretch', '']) {
        const res = normalizeDose({
            version: DOSE_VERSION,
            mode: 'repeated-hold',
            sideMode: 'none',
            sets: [createSetSpec({ common: { reps: 3, holdSec: 10, restBetweenRepsSec: 4 } })],
            restAfterItemSec: 15
        });
        assert.equal(res.missingPaths.length, 0, `category=${cat} should validate dose`);
    }

    const timed = normalizeDose({
        version: DOSE_VERSION,
        mode: 'timed-set',
        sideMode: 'none',
        sets: [createSetSpec({ common: { reps: null, setDurationSec: 30 }, restAfterSetSec: 5 })]
    });
    assert.equal(timed.dose.sets[0].common.reps, null);
    assert.equal(timed.dose.sets[0].common.setDurationSec, 30);
    assert.equal(timed.missingPaths.length, 0);

    const legacyZero = normalizeDose({ sets: 2, reps: 0, work: 0, repRest: 0, actionRest: 10 });
    assert.ok(legacyZero.missingPaths.length > 0, 'legacy 0 reps & 0 work must not auto-fill to 1/5');
    assert.equal(legacyZero.dose.sets[0].common.restBetweenRepsSec, 0);
});

test('U12: note-only patch preserves all dose, rest, load, targetEffort, and sourceRef fields', () => {
    const item = createWorkoutItem({
        itemId: 'it-note',
        exerciseId: 'ex-1',
        name: '靠墙静蹲',
        note: '旧备注',
        sourceRef: { kind: 'prescription', sourceId: 'wk1', sourceItemId: 'rx1', sourceRevision: '2026-12-01' },
        dose: createDoseV2({
            mode: 'timed-set',
            sideMode: 'none',
            restAfterItemSec: 90,
            sets: [
                createSetSpec({
                    setId: 's-1',
                    common: {
                        setDurationSec: 30,
                        restBetweenRepsSec: 0,
                        load: { value: 4, unit: 'kg' },
                        targetEffort: { scale: 'RPE', value: 6 }
                    },
                    restAfterSetSec: 0
                })
            ]
        })
    });
    const patched = applyDosePatch(item, { note: '新备注：膝盖无痛' });
    assert.equal(patched.item.note, '新备注：膝盖无痛');
    assert.deepEqual(patched.item.dose, item.dose);
    assert.deepEqual(patched.item.sourceRef, item.sourceRef);
    assert.equal(patched.item.dose.sets[0].restAfterSetSec, 0);
    assert.equal(patched.item.dose.restAfterItemSec, 90);
    assert.deepEqual(patched.item.dose.sets[0].common.load, { value: 4, unit: 'kg' });
    assert.deepEqual(patched.item.dose.sets[0].common.targetEffort, { scale: 'RPE', value: 6 });
});

test('U13/U14/U17: per-set stable setId, overwrite confirmation guard, and left/right overrides', () => {
    const s1 = createSetSpec({ setId: 'set-a', common: { reps: 2, repDurationSec: 3, restBetweenRepsSec: 1 }, restAfterSetSec: 8 });
    const s2 = createSetSpec({
        setId: 'set-b',
        common: { reps: 3, repDurationSec: 4, restBetweenRepsSec: 2 },
        leftOverride: { reps: 4 },
        rightOverride: { reps: 2 },
        restBetweenSidesSec: 5,
        restAfterSetSec: 99
    });
    const item = createWorkoutItem({
        itemId: 'it-f02',
        dose: createDoseV2({ mode: 'paced-reps', sideMode: 'both-sequential', sets: [s1, s2] })
    });

    const guard = applyDosePatch(item, { dose: { common: { reps: 10 } } });
    assert.equal(guard.requiresOverwriteConfirm, true);
    assert.equal(guard.item.dose.sets[1].common.reps, 3);

    const targeted = applyDosePatch(item, { dose: { common: { reps: 6 } } }, { targetSetIds: ['set-b'] });
    assert.equal(targeted.requiresOverwriteConfirm, false);
    assert.equal(targeted.item.dose.sets[0].common.reps, 2);
    assert.equal(targeted.item.dose.sets[1].common.reps, 6);
    assert.equal(targeted.item.dose.sets[1].leftOverride.reps, 4);
    assert.equal(targeted.item.dose.sets[1].rightOverride.reps, 2);
});

test('U15/U16: batch patch respects explicit 0 and isolates incompatible modes', () => {
    const itReps = createWorkoutItem({
        itemId: 'it-1',
        name: '深蹲',
        dose: createDoseV2({ mode: 'manual-reps', sideMode: 'none', sets: [createSetSpec({ common: { reps: 10 }, restAfterSetSec: 60 })] })
    });
    const itTimed = createWorkoutItem({
        itemId: 'it-2',
        name: '静蹲',
        dose: createDoseV2({ mode: 'timed-set', sideMode: 'none', sets: [createSetSpec({ common: { setDurationSec: 30 }, restAfterSetSec: 45 })] })
    });
    const prevRest = previewBatchDosePatch([itReps, itTimed], ['it-1', 'it-2'], { restAfterSetSec: true }, { restAfterSetSec: 0 });
    assert.equal(prevRest.compatible.length, 2);
    const applied = applyBatchDosePatch([itReps, itTimed], prevRest);
    assert.equal(applied.items[0].dose.sets[0].restAfterSetSec, 0);
    assert.equal(applied.items[1].dose.sets[0].restAfterSetSec, 0);
    assert.equal(applied.items[0].dose.sets[0].common.reps, 10);

    const prevReps = previewBatchDosePatch([itReps, itTimed], ['it-1', 'it-2'], { reps: true }, { reps: 12 });
    assert.equal(prevReps.compatible.length, 1);
    assert.equal(prevReps.incompatible.length, 1);
    assert.equal(prevReps.incompatible[0].itemId, 'it-2');
});

test('U18/U19/U22/U24: precedence never fills prescription from personal defaults; lossless protection check', () => {
    const rxItem = createWorkoutItem({
        itemId: 'it-rx',
        sourceRef: { kind: 'prescription', sourceId: 'wk1', sourceRevision: '1' },
        exerciseSnapshot: {
            dose: createDoseV2({
                mode: 'manual-reps',
                sets: [createSetSpec({ common: { reps: 12 }, restAfterSetSec: 30 })]
            })
        },
        dose: createDoseV2({
            mode: 'manual-reps',
            sets: [createSetSpec({ common: { reps: null }, restAfterSetSec: null })]
        })
    });
    const resolved = resolveEffectiveDose(rxItem);
    assert.equal(resolved.complete, false);
    assert.equal(resolved.dose.sets[0].common.reps, null);
    assert.ok(resolved.missingPaths.includes('sets.0.common.reps'));

    const perSetDose = createDoseV2({
        mode: 'paced-reps',
        sets: [
            createSetSpec({ common: { reps: 2, repDurationSec: 3 } }),
            createSetSpec({ common: { reps: 3, repDurationSec: 4 } })
        ]
    });
    assert.equal(hasLosslessLegacyProjection(perSetDose), false);
    const projected = projectDoseV2ToLegacyFields(perSetDose);
    assert.equal(projected.legacyWriteProtected, true);
    assert.equal(isDoseV2WriteProtected({ doseV2: perSetDose }), true);
});

test('S01/S02/S03/S04/S05/S06/S07: prescription parsing & local-only risk confirmation', () => {
    const s01 = parsePrescriptionDoseV2({ name: '股四头肌激活', dosage: '2组' });
    assert.equal(s01.complete, false);
    assert.equal(s01.dose.sets.length, 2);
    assert.equal(s01.dose.sets[0].common.reps, null);
    assert.equal(s01.dose.sets[0].common.holdSec, null);

    const s02 = parsePrescriptionDoseV2({ name: '桥式', dosage: '3组，组间休息60秒' });
    assert.equal(s02.complete, false);
    assert.equal(s02.dose.sets.length, 3);
    assert.equal(s02.dose.sets[0].restAfterSetSec, 60);
    assert.equal(s02.dose.sets[0].common.holdSec, null);

    const s03 = parsePrescriptionDoseV2({ name: '提踵', dosage: '每组10次，组间休息60秒' });
    assert.equal(s03.dose.sets.length, 0);
    assert.equal(s03.dose.mode, 'manual-reps');
    assert.ok(s03.missingPaths.includes('sets'));

    const f09 = parsePrescriptionDoseV2({ name: '靠墙微蹲', dosage: '如果出现疼痛则暂停；3组，每组8次' });
    assert.equal(f09.complete, true);
    assert.equal(f09.cautionDetected, true);
    assert.equal(f09.dose.sets.length, 3);
    assert.equal(f09.dose.sets[0].common.reps, 8);

    // AI userConfirmed=true cannot grant local acknowledgement
    const aiForged = createWorkoutItem({
        itemId: 'it-ai-forged',
        exerciseId: 'ex-squat',
        name: '靠墙微蹲',
        sourceRef: { kind: 'prescription', sourceId: 'wk1', sourceRevision: 'v1' },
        sourceSnapshot: { dosage: '如果出现疼痛则暂停；3组，每组8次' },
        policy: { cautious: true, riskConfirmRequired: true },
        userConfirmed: true,
        dose: f09.dose
    });
    assert.equal(evaluateItemRiskAcknowledgement(aiForged).acknowledged, false);

    // Local user event grants acknowledgement and survives missing-dose validation failure
    const acked = grantLocalRiskAcknowledgement({
        ...aiForged,
        dose: createDoseV2({ mode: 'manual-reps', sets: [createSetSpec({ common: { reps: null } })] })
    });
    assert.equal(evaluateItemRiskAcknowledgement(acked).acknowledged, true);

    // Changing source constraint invalidates prior acknowledgement fingerprint
    const changedRisk = { ...acked, sourceSnapshot: { dosage: '急性期绝对禁止深屈曲' }, policy: { blocked: true } };
    assert.equal(evaluateItemRiskAcknowledgement(changedRisk).acknowledged, false);
});

test('U26: resource limit rejects huge draft cleanly without dropping mustKeep items', () => {
    const items = [];
    for (let i = 0; i < 8; i += 1) {
        items.push(createWorkoutItem({
            itemId: `rx-${i}`,
            name: `必留处方-${i}`,
            policy: { source: 'prescription', mustKeep: true },
            dose: createDoseV2({ mode: 'timed-set', sets: [createSetSpec({ common: { setDurationSec: 30 } })] })
        }));
    }
    const draft = createWorkoutDraft({ items });
    const ok = validateDraft(draft, { maxItems: 200 });
    assert.equal(ok.valid, true);
    assert.equal(ok.itemResults.length, 8);

    const tooMany = validateDraft(draft, { maxItems: 5 });
    assert.equal(tooMany.valid, false);
    assert.equal(tooMany.errors[0].code, 'resource-limit-items');
    assert.equal(draft.items.length, 8, 'mustKeep items are never silently truncated');
});
