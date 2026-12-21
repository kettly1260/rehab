import assert from 'node:assert/strict';
import test from 'node:test';
import {
    adjustActiveRest,
    buildPresetDraft,
    compileWorkout,
    estimateDuration,
    finishActiveRest,
    recompileRemainingSuffix
} from '../training-compiler-pure.js';
import { createDoseV2, createSetSpec, createWorkoutDraft, createWorkoutItem } from '../training-dose-pure.js';

function totalSec(compiled) {
    return compiled.phases.reduce((sum, p) => sum + Number(p.durationSec || 0), 0);
}

test('G-T01 (F01): complete paced-reps chain totals 73s without trailing rest on B', () => {
    const a = createWorkoutItem({
        itemId: 'A',
        name: 'A',
        dose: createDoseV2({
            mode: 'paced-reps',
            restAfterItemSec: 17,
            sets: [
                createSetSpec({ setId: 'a1', common: { reps: 3, repDurationSec: 5, restBetweenRepsSec: 2 }, restAfterSetSec: 11 }),
                createSetSpec({ setId: 'a2', common: { reps: 3, repDurationSec: 5, restBetweenRepsSec: 2 }, restAfterSetSec: 11 })
            ]
        })
    });
    const b = createWorkoutItem({
        itemId: 'B',
        name: 'B',
        dose: createDoseV2({
            mode: 'timed-set',
            restAfterItemSec: 99,
            sets: [createSetSpec({ setId: 'b1', common: { setDurationSec: 7 }, restAfterSetSec: 88 })]
        })
    });
    const draft = createWorkoutDraft({ items: [a, b] });
    const compiled = compileWorkout(draft, { runId: 'run-f01' });
    assert.equal(compiled.ok, true);
    assert.equal(totalSec(compiled), 73);
    assert.deepEqual(
        compiled.phases.map((p) => `${p.kind}:${p.durationSec}`),
        [
            'work:5', 'rep-rest:2', 'work:5', 'rep-rest:2', 'work:5',
            'set-rest:11',
            'work:5', 'rep-rest:2', 'work:5', 'rep-rest:2', 'work:5',
            'item-rest:17',
            'work:7'
        ]
    );
    assert.equal(estimateDuration(compiled).exactSec, 73);
});

test('G-T02 (F02): per-set distinct parameters total 31s without trailing 99s rest', () => {
    const f02 = createWorkoutItem({
        itemId: 'F02',
        name: '逐组动作',
        dose: createDoseV2({
            mode: 'paced-reps',
            restAfterItemSec: 77,
            sets: [
                createSetSpec({ setId: 's1', common: { reps: 2, repDurationSec: 3, restBetweenRepsSec: 1 }, restAfterSetSec: 8 }),
                createSetSpec({ setId: 's2', common: { reps: 3, repDurationSec: 4, restBetweenRepsSec: 2 }, restAfterSetSec: 99 })
            ]
        })
    });
    const compiled = compileWorkout(createWorkoutDraft({ items: [f02] }));
    assert.equal(compiled.ok, true);
    assert.equal(totalSec(compiled), 31);
    assert.deepEqual(
        compiled.phases.map((p) => `${p.setId}:${p.kind}:${p.durationSec}`),
        [
            's1:work:3', 's1:rep-rest:1', 's1:work:3',
            's1:set-rest:8',
            's2:work:4', 's2:rep-rest:2', 's2:work:4', 's2:rep-rest:2', 's2:work:4'
        ]
    );
});

test('G-T03 (F03): sequential bilateral & per-side overrides total 45s with exact labels', () => {
    const f03 = createWorkoutItem({
        itemId: 'F03',
        name: '双侧动作',
        dose: createDoseV2({
            mode: 'paced-reps',
            sideMode: 'both-sequential',
            firstSide: 'left',
            sets: [
                createSetSpec({ setId: 's1', common: { reps: 2, repDurationSec: 3, restBetweenRepsSec: 1 }, restBetweenSidesSec: 5, restAfterSetSec: 7 }),
                createSetSpec({ setId: 's2', common: { reps: 2, repDurationSec: 3, restBetweenRepsSec: 1 }, restBetweenSidesSec: 5, restAfterSetSec: 7 })
            ]
        })
    });
    const compiled = compileWorkout(createWorkoutDraft({ items: [f03] }));
    assert.equal(totalSec(compiled), 45);
    assert.equal(compiled.phases.filter((p) => p.kind === 'work').length, 8);
    assert.equal(compiled.phases.filter((p) => p.kind === 'rep-rest').length, 4);
    assert.equal(compiled.phases.filter((p) => p.kind === 'switch-rest').length, 2);
    assert.equal(compiled.phases.filter((p) => p.kind === 'set-rest').length, 1);

    // T21: per-side distinct parameters do NOT average into common
    const asym = createWorkoutItem({
        itemId: 'T21',
        name: '左右差异',
        dose: createDoseV2({
            mode: 'paced-reps',
            sideMode: 'both-sequential',
            firstSide: 'right',
            sets: [
                createSetSpec({
                    setId: 's1',
                    common: { reps: 2, repDurationSec: 3, restBetweenRepsSec: 1 },
                    rightOverride: { reps: 3, repDurationSec: 4 },
                    leftOverride: { reps: 1, repDurationSec: 5 },
                    restBetweenSidesSec: 6
                })
            ]
        })
    });
    const asymComp = compileWorkout(createWorkoutDraft({ items: [asym] }));
    const workPhases = asymComp.phases.filter((p) => p.kind === 'work');
    assert.equal(workPhases[0].side, 'right');
    assert.equal(workPhases[0].durationSec, 4);
    assert.equal(workPhases[3].side, 'left');
    assert.equal(workPhases[3].durationSec, 5);
});

test('G-T04 (F04): intervalRest replaces ordinary rep-rest and resets per set/side', () => {
    const makeF04 = (reps) => createWorkoutItem({
        itemId: 'F04',
        name: '间隔休息',
        dose: createDoseV2({
            mode: 'paced-reps',
            sets: [createSetSpec({ setId: 's1', common: { reps, repDurationSec: 2, restBetweenRepsSec: 1, intervalRest: { everyReps: 2, seconds: 6 } } })]
        })
    });
    const c5 = compileWorkout(createWorkoutDraft({ items: [makeF04(5)] }));
    assert.equal(totalSec(c5), 24);
    assert.deepEqual(
        c5.phases.map((p) => `${p.kind}:${p.durationSec}`),
        ['work:2', 'rep-rest:1', 'work:2', 'interval-rest:6', 'work:2', 'rep-rest:1', 'work:2', 'interval-rest:6', 'work:2']
    );

    const c4 = compileWorkout(createWorkoutDraft({ items: [makeF04(4)] }));
    assert.equal(totalSec(c4), 16);
    assert.deepEqual(
        c4.phases.map((p) => `${p.kind}:${p.durationSec}`),
        ['work:2', 'rep-rest:1', 'work:2', 'interval-rest:6', 'work:2', 'rep-rest:1', 'work:2']
    );
});

test('G-T05 (F05): all zero rests emit zero rest phases and total 16s', () => {
    const f05a = createWorkoutItem({
        itemId: 'F05A',
        name: '零休A',
        dose: createDoseV2({
            mode: 'paced-reps',
            restAfterItemSec: 0,
            sets: [
                createSetSpec({ common: { reps: 2, repDurationSec: 3, restBetweenRepsSec: 0 }, restAfterSetSec: 0 }),
                createSetSpec({ common: { reps: 2, repDurationSec: 3, restBetweenRepsSec: 0 }, restAfterSetSec: 0 })
            ]
        })
    });
    const f05b = createWorkoutItem({
        itemId: 'F05B',
        name: '计时B',
        dose: createDoseV2({ mode: 'timed-set', sets: [createSetSpec({ common: { setDurationSec: 4 } })] })
    });
    const compiled = compileWorkout(createWorkoutDraft({ items: [f05a, f05b] }));
    assert.equal(totalSec(compiled), 16);
    assert.equal(compiled.phases.every((p) => p.kind === 'work'), true);
});

test('G-T06 (F06): timed-set (65s), repeated-hold (38s), and ambiguous hold rejection', () => {
    const timed = createWorkoutItem({
        itemId: 'F06-T',
        name: '中性动作',
        dose: createDoseV2({
            mode: 'timed-set',
            sets: [
                createSetSpec({ common: { setDurationSec: 30 }, restAfterSetSec: 5 }),
                createSetSpec({ common: { setDurationSec: 30 }, restAfterSetSec: 5 })
            ]
        })
    });
    assert.equal(totalSec(compileWorkout(createWorkoutDraft({ items: [timed] }))), 65);

    const hold = createWorkoutItem({
        itemId: 'F06-H',
        name: '中性动作',
        dose: createDoseV2({
            mode: 'repeated-hold',
            sets: [createSetSpec({ common: { reps: 3, holdSec: 10, restBetweenRepsSec: 4 } })]
        })
    });
    assert.equal(totalSec(compileWorkout(createWorkoutDraft({ items: [hold] }))), 38);

    const included = createWorkoutItem({
        itemId: 'inc',
        name: '包含保持',
        dose: createDoseV2({
            mode: 'paced-reps',
            sets: [createSetSpec({ common: { reps: 1, repDurationSec: 8, holdSec: 3, repDurationIncludesHold: true } })]
        })
    });
    assert.equal(totalSec(compileWorkout(createWorkoutDraft({ items: [included] }))), 8);

    const ambiguous = createWorkoutItem({
        itemId: 'amb',
        name: '含混保持',
        dose: createDoseV2({
            mode: 'paced-reps',
            sets: [createSetSpec({ common: { reps: 1, repDurationSec: 8, holdSec: 3 } })]
        })
    });
    assert.equal(compileWorkout(createWorkoutDraft({ items: [ambiguous] })).ok, false);
});

test('G-T07 (F07): circuit block rounds, roundRest replacement, exitRest, and unique round phaseIds', () => {
    const a = createWorkoutItem({ itemId: 'A', name: 'A', dose: createDoseV2({ mode: 'timed-set', restAfterItemSec: 2, sets: [createSetSpec({ common: { setDurationSec: 10 } })] }) });
    const b = createWorkoutItem({ itemId: 'B', name: 'B', dose: createDoseV2({ mode: 'timed-set', restAfterItemSec: 99, sets: [createSetSpec({ common: { setDurationSec: 5 } })] }) });
    const c = createWorkoutItem({ itemId: 'C', name: 'C', dose: createDoseV2({ mode: 'timed-set', restAfterItemSec: 50, sets: [createSetSpec({ common: { setDurationSec: 4 } })] }) });
    const block = { blockId: 'blk-1', kind: 'circuit', itemIds: ['A', 'B'], rounds: 3, roundRestSec: 7, exitRestSec: 11 };

    const withC = compileWorkout(createWorkoutDraft({ items: [a, b, c], blocks: [block] }));
    assert.equal(withC.ok, true);
    assert.equal(totalSec(withC), 80);
    const phaseIds = withC.phases.map((p) => p.phaseId);
    assert.equal(new Set(phaseIds).size, phaseIds.length, 'every round phaseId must be unique');

    const withoutC = compileWorkout(createWorkoutDraft({ items: [a, b], blocks: [block] }));
    assert.equal(withoutC.ok, true);
    assert.equal(totalSec(withoutC), 65);
});

test('G-T08: active rest +15s / -15s / -15s floor 0 advances once and preserves defaults', () => {
    const item = createWorkoutItem({
        itemId: 'R1',
        name: '休息测试',
        dose: createDoseV2({
            mode: 'timed-set',
            sets: [
                createSetSpec({ setId: 's1', common: { setDurationSec: 5 }, restAfterSetSec: 10 }),
                createSetSpec({ setId: 's2', common: { setDurationSec: 5 }, restAfterSetSec: 10 }),
                createSetSpec({ setId: 's3', common: { setDurationSec: 5 }, restAfterSetSec: 10 })
            ]
        })
    });
    const compiled = compileWorkout(createWorkoutDraft({ items: [item] }));
    const session = { ...compiled, cursor: 1, phaseLeftSec: 6, events: [], completedPhaseIds: new Set() };

    const r1 = adjustActiveRest(session, 15, 1000);
    assert.equal(r1.phaseLeftSec, 21);
    const r2 = adjustActiveRest(session, -15, 2000);
    assert.equal(r2.phaseLeftSec, 6);
    const r3 = adjustActiveRest(session, -15, 3000);
    assert.equal(r3.advanced, true);
    assert.equal(session.cursor, 2);
    // Repeated finish on same phaseId is idempotent
    assert.equal(finishActiveRest({ ...session, cursor: 1 }).deduplicated, true);
    // Next set rest remains untouched at 10s
    assert.equal(compiled.phases[3].durationSec, 10);
});

test('G-T09: pause after set 1 and edit set 2 updates suffix without replaying set 1', () => {
    const draft = createWorkoutDraft({
        items: [createWorkoutItem({
            itemId: 'F02',
            name: '逐组修改',
            dose: createDoseV2({
                mode: 'paced-reps',
                sets: [
                    createSetSpec({ setId: 's1', common: { reps: 2, repDurationSec: 3, restBetweenRepsSec: 1 }, restAfterSetSec: 8 }),
                    createSetSpec({ setId: 's2', common: { reps: 3, repDurationSec: 4, restBetweenRepsSec: 2 }, restAfterSetSec: 0 })
                ]
            })
        })]
    });
    const compiled = compileWorkout(draft, { runId: 'run-gt09', planRevision: 1 });
    // Cursor 3 is set-rest:8 (before set-rest consumed)
    const runtimeSession = { ...compiled, cursor: 3, phaseLeftSec: 8 };
    const updatedDraft = JSON.parse(JSON.stringify(draft));
    updatedDraft.items[0].dose.sets[1].common = {
        ...updatedDraft.items[0].dose.sets[1].common,
        reps: 2,
        repDurationSec: 6,
        restBetweenRepsSec: 3
    };
    const recompiled = recompileRemainingSuffix(runtimeSession, updatedDraft, { afterCursor: 3 });
    assert.equal(recompiled.ok, true);
    assert.equal(recompiled.planRevision, 2);
    assert.equal(totalSec(recompiled), 30); // 7 (s1) + 8 (set-rest) + 15 (new s2) = 30s
    assert.equal(recompiled.phases.filter((p) => p.setId === 's1' && p.kind === 'work').length, 2);
});

test('T18/T22: manual-reps user completion & preset contracts (classic/Tabata/5x5/EMOM)', () => {
    const manualDraft = createWorkoutDraft({
        items: [createWorkoutItem({
            name: '手动动作',
            dose: createDoseV2({ mode: 'manual-reps', sets: [createSetSpec({ common: { reps: 10 }, restAfterSetSec: 30 })] })
        })]
    });
    const manualComp = compileWorkout(manualDraft);
    assert.equal(manualComp.phases[0].completion, 'user');
    assert.equal(manualComp.phases[0].durationSec, null);
    assert.equal(manualComp.estimate.exactSec, null);
    assert.equal(manualComp.estimate.hasManualPhases, true);

    assert.equal(compileWorkout(buildPresetDraft('Tabata')).estimate.exactSec, 230);
    assert.equal(compileWorkout(buildPresetDraft('5x5')).estimate.hasManualPhases, true);
    assert.equal(compileWorkout(buildPresetDraft('EMOM')).estimate.exactSec, 280);
    assert.equal(compileWorkout(buildPresetDraft('classic')).ok, true);
});
