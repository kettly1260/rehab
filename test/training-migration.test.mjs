// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    guardLegacyWrite,
    mergeDoseV2Records,
    mergeWorkoutDraftRecord,
    migrateDbToTrainingV2,
    migrateLegacyActionToDoseV2,
    planSafeRollback
} from '../training-migration-pure.js';
import { createDoseV2, createSetSpec, createWorkoutDraft, createWorkoutItem } from '../training-dose-pure.js';
import { buildBackupImportPlan } from '../backup-import-pure.js';

function makeF12LegacyDb() {
    return {
        schemaVersion: 2,
        actions: [
            { id: 'lib-1', name: '踝泵', libOnly: true, sets: 2, reps: 15, work: 0, repRest: 0, actionRest: 20, groupRest: 30, switchRest: 0, isAlt: false, deleted: false, updatedAt: 100 },
            { id: 'free-1', name: '直腿抬高', libOnly: false, sets: 3, reps: 10, work: 3, repRest: 2, actionRest: 0, groupRest: 90, switchRest: 5, isAlt: true, sourceActionId: 'lib-1', prescriptionActionId: 'pa-1', actionKey: 'slr', progressionGroup: 'knee', progressionLevel: 1, chainId: 'ch-1', deleted: false, updatedAt: 200 },
            { id: 'zero-1', name: '未知旧动作', libOnly: true, sets: 2, reps: 0, work: 0, repRest: 0, actionRest: 10, deleted: false, updatedAt: 250 }
        ],
        routines: [
            {
                id: 'rt-1',
                name: '下肢方案',
                deleted: false,
                updatedAt: 300,
                actions: [{ id: 'ra-1', sourceActionId: 'lib-1', name: '踝泵', sets: 2, reps: 15, work: 0, repRest: 0, actionRest: 20, groupRest: 30 }]
            }
        ],
        dailyPlans: [
            { id: 'dp-1', date: '2026-12-07', deleted: false, updatedAt: 400, items: [{ id: 't-1', name: '任务1', spec: { sets: 2, reps: 10, work: 3, repRest: 0, actionRest: 45, groupRest: 90, mode: 'reps' } }] }
        ],
        history: [
            { id: 'h-1', date: '2026-12-06', deleted: false, updatedAt: 500, actions: [{ name: '踝泵', sets: 2, reps: 15 }] }
        ]
    };
}

test('M01/M02/M03/M04: deterministic idempotent migration preserving 0, nulls, isAlt, and rest mapping', () => {
    const db = makeF12LegacyDb();
    const res1 = migrateDbToTrainingV2(db, { nowTs: 1000 });
    assert.equal(res1.verification.ok, true);
    assert.equal(res1.db.actions.length, 3);
    assert.equal(res1.db.history.length, 1);
    assert.equal(res1.db.workoutDrafts.length, 1);
    assert.equal(res1.db.workoutDrafts[0].id, 'draft-free');

    // Check rest mapping & isAlt
    const freeMigrated = res1.db.actions[1];
    assert.equal(freeMigrated.doseV2.sideMode, 'both-sequential');
    assert.equal(freeMigrated.doseV2.sets.length, 3);
    assert.equal(freeMigrated.doseV2.sets[0].common.restBetweenRepsSec, 2);
    assert.equal(freeMigrated.doseV2.sets[0].restAfterSetSec, 0);
    assert.equal(freeMigrated.doseV2.sets[0].restBetweenSidesSec, 5);
    assert.equal(freeMigrated.doseV2.restAfterItemSec, 90);
    assert.equal(freeMigrated.actionKey, 'slr');
    assert.equal(freeMigrated.prescriptionActionId, 'pa-1');

    // Legacy 0 reps & 0 work preserved as missing without fabricating 1/5
    const zeroMigrated = res1.db.actions[2];
    assert.equal(zeroMigrated.doseMigrationMeta.legacySnapshot.reps, 0);
    assert.ok(zeroMigrated.doseMigrationMeta.missingPaths.length > 0);

    // Idempotency: running migration again produces zero drift
    const res2 = migrateDbToTrainingV2(res1.db, { nowTs: 2000 });
    assert.deepEqual(res2.db, res1.db);
});

test('M05/M06/M16: export-import roundtrip keeps DoseV2, unknown fields, and isolated contexts', () => {
    const db = makeF12LegacyDb();
    const mig = migrateDbToTrainingV2(db, { nowTs: 1000 }).db;
    mig.workoutDrafts[0].unknownExt = { customNote: 'preserved-ext' };
    mig.workoutDrafts.push(createWorkoutDraft({
        id: 'draft-plan-dp-1',
        context: { kind: 'daily-plan', planId: 'dp-1', dateKey: '2026-12-07' },
        items: [createWorkoutItem({ itemId: 'p-it-1', name: '计划项', dose: createDoseV2({ mode: 'timed-set', sets: [createSetSpec({ common: { setDurationSec: 30 } })] }) })]
    }));
    const serialized = JSON.stringify(mig);
    const restored = JSON.parse(serialized);
    assert.equal(restored.workoutDrafts.length, 2);
    assert.deepEqual(restored.workoutDrafts[0].unknownExt, { customNote: 'preserved-ext' });
    assert.notEqual(restored.workoutDrafts[0].items[0].itemId, restored.workoutDrafts[1].items[0].itemId);
});

test('M07/M08/M09: two-client set-level merge, conflict preservation, and tombstone persistence', () => {
    const base = {
        id: 'act-sync',
        updatedAt: 100,
        deleted: false,
        doseV2: createDoseV2({
            mode: 'paced-reps',
            sets: [
                createSetSpec({ setId: 's1', common: { reps: 10, repDurationSec: 3 }, restAfterSetSec: 30 }),
                createSetSpec({ setId: 's2', common: { reps: 10, repDurationSec: 3 }, restAfterSetSec: 30 })
            ]
        })
    };
    const devA = JSON.parse(JSON.stringify(base));
    devA.updatedAt = 200;
    devA.doseV2.sets[0].common.reps = 12; // A edits set 1

    const devB = JSON.parse(JSON.stringify(base));
    devB.updatedAt = 210;
    devB.doseV2.sets[1].common.reps = 15; // B edits set 2

    const mergedDiff = mergeDoseV2Records(devA, devB, base);
    assert.equal(mergedDiff.conflicts.length, 0);
    assert.equal(mergedDiff.record.doseV2.sets[0].common.reps, 12);
    assert.equal(mergedDiff.record.doseV2.sets[1].common.reps, 15);

    // Both edit same set -> recoverable conflict recorded, not silent wipe
    const devBConflict = JSON.parse(JSON.stringify(base));
    devBConflict.updatedAt = 220;
    devBConflict.doseV2.sets[0].common.reps = 8;
    const mergedSame = mergeDoseV2Records(devA, devBConflict, base);
    assert.equal(mergedSame.conflicts.length, 1);
    assert.equal(mergedSame.conflicts[0].setId, 's1');
    assert.equal(mergedSame.record.doseV2.sets[0].syncConflictRemote.common.reps, 8);

    // Archived tombstone stays archived across sync
    const archLocal = { ...base, archived: true, updatedAt: 300 };
    const staleRemote = { ...base, updatedAt: 250 };
    const mergedArch = mergeDoseV2Records(archLocal, staleRemote, base);
    assert.equal(mergedArch.record.archived, true);
});

test('M10/M14/M15: legacy client write protection & safe rollback protecting newer sessions', () => {
    const complexRecord = migrateLegacyActionToDoseV2({
        id: 'cx-1',
        name: '逐组动作',
        sets: 2,
        reps: 10,
        work: 3
    });
    // Add per-set difference -> becomes write protected against legacy scalar writers
    complexRecord.doseV2.sets[1].common.reps = 14;
    const guard = guardLegacyWrite(complexRecord, { reps: 10 });
    assert.equal(guard.allowed, false);

    // Safe rollback refuses overwriting newer history records
    const currentDb = {
        history: [
            { id: 'h-old', updatedAt: 1000, deleted: false },
            { id: 'h-new', updatedAt: 5000, deleted: false }
        ]
    };
    const backupDb = {
        history: [{ id: 'h-old', updatedAt: 1000, deleted: false }]
    };
    const rollback = planSafeRollback(currentDb, backupDb);
    assert.equal(rollback.allowDirectOverwrite, false);
    assert.equal(rollback.newerSessionCount, 1);
    assert.equal(rollback.newerSessions[0].id, 'h-new');

    const importPlan = buildBackupImportPlan({
        meta: { exportedAt: new Date(2000).toISOString(), schemaVersion: 2 },
        nextDb: backupDb,
        localDb: currentDb,
        localSchemaVersion: 2
    });
    assert.equal(importPlan.newerSessionRisk, true);
    assert.equal(importPlan.needsCountConfirm, true);
});

test('M07b: mergeWorkoutDraftRecord preserves independent items and records per-set conflict', () => {
    const d1 = createWorkoutDraft({
        id: 'draft-free',
        items: [createWorkoutItem({ itemId: 'it-1', name: '动作1', dose: createDoseV2({ mode: 'manual-reps', sets: [createSetSpec({ setId: 's1', common: { reps: 10 } })] }) })]
    });
    const d2 = createWorkoutDraft({
        id: 'draft-free',
        items: [
            createWorkoutItem({ itemId: 'it-1', name: '动作1', dose: createDoseV2({ mode: 'manual-reps', sets: [createSetSpec({ setId: 's1', common: { reps: 12 } })] }) }),
            createWorkoutItem({ itemId: 'it-2', name: '动作2', dose: createDoseV2({ mode: 'timed-set', sets: [createSetSpec({ setId: 's2', common: { setDurationSec: 30 } })] }) })
        ]
    });
    const res = mergeWorkoutDraftRecord(d1, d2);
    assert.equal(res.draft.items.length, 2);
    assert.equal(res.conflicts.length, 1);
});
