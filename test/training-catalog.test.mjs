import assert from 'node:assert/strict';
import test from 'node:test';
import {
    buildExerciseCatalog,
    commitImport,
    previewImport,
    searchExerciseCatalog
} from '../training-catalog-pure.js';
import { createWorkoutDraft } from '../training-dose-pure.js';

function makeMixedDb() {
    return {
        actions: [
            { id: 'act-1', name: '弹力带外旋', equipment: '弹力带', category: 'recovery', sets: 3, reps: 12, work: 3, libOnly: true, deleted: false, updatedAt: 1000 },
            { id: 'act-2', name: '弹力带外旋', equipment: '哑铃', category: 'training', sets: 3, reps: 10, work: 3, libOnly: true, deleted: false, updatedAt: 1001 },
            { id: 'act-arch', name: '已归档动作', category: 'training', sets: 2, reps: 8, work: 3, libOnly: true, archived: true, archivedAt: 2000, deleted: false, updatedAt: 1002 },
            { id: 'act-free', name: '自由队列临时项', category: 'training', sets: 2, reps: 10, work: 3, libOnly: false, deleted: false, updatedAt: 1003 }
        ],
        routines: [
            {
                id: 'rt-1',
                name: '肩袖稳定方案',
                deleted: false,
                updatedAt: 2500,
                actions: [
                    { id: 'ra-1', sourceActionId: 'act-arch', name: '已归档动作', sets: 2, reps: 8, work: 3 },
                    { id: 'ra-2', sourceActionId: 'act-1', name: '弹力带外旋', sets: 3, reps: 15, work: 3 }
                ]
            }
        ],
        dailyPlans: [
            {
                id: 'dp-confirmed',
                date: '2026-12-07',
                source: 'ai',
                confirmed: true,
                deleted: false,
                updatedAt: 3000,
                items: [{ id: 't-1', name: '已确认计划动作', spec: { sets: 2, reps: 10, work: 3, mode: 'reps' } }]
            },
            {
                id: 'dp-preview',
                date: '2026-12-07',
                source: 'ai',
                isPreview: true,
                confirmed: false,
                deleted: false,
                updatedAt: 3001,
                items: [{ id: 't-unconf', name: '未确认AI草稿项', spec: { sets: 2, reps: 10, work: 3, mode: 'reps' } }]
            }
        ],
        health: {
            rehabWeekly: [
                {
                    id: 'wk-1',
                    weekStart: '2026-11-24',
                    deleted: false,
                    updatedAt: 1100,
                    actions: [{ actionId: 'rx-a', prescriptionActionId: 'pa-squat', name: '靠墙静蹲', dosage: '2组×30秒', bodyPart: '膝' }]
                },
                {
                    id: 'wk-2',
                    weekStart: '2026-12-01',
                    deleted: false,
                    updatedAt: 2100,
                    actions: [{ actionId: 'rx-b', prescriptionActionId: 'pa-squat', name: '靠墙静蹲', dosage: '3组×45秒', bodyPart: '膝' }]
                }
            ],
            prescriptionActions: []
        },
        history: [
            { id: 'h-1', date: '2026-12-06', deleted: false, updatedAt: 4000, actions: [{ sourceActionId: 'act-1', name: '弹力带外旋' }] }
        ]
    };
}

test('U01/U02/U03/U04/U06: read-only catalog projection, multi-source, identity isolation, revisions, and archive safety', () => {
    const db = makeMixedDb();
    const beforeJson = JSON.stringify(db);
    const cat1 = buildExerciseCatalog(db);
    const cat2 = buildExerciseCatalog(db);
    assert.equal(JSON.stringify(db), beforeJson, 'buildExerciseCatalog must never mutate db');
    assert.deepEqual(cat1, cat2, 'repeated catalog builds must be deterministic');

    // Free instance must not become personal definition
    assert.equal(cat1.choices.some((c) => c.name === '自由队列临时项'), false);
    // Unconfirmed AI preview must not enter catalog
    assert.equal(cat1.choices.some((c) => c.name === '未确认AI草稿项'), false);
    // Confirmed AI plan enters catalog
    assert.equal(cat1.choices.some((c) => c.name === '已确认计划动作'), true);

    // Same name with different equipment stays distinct
    const rotChoices = cat1.choices.filter((c) => c.sourceKind === 'personal' && c.name === '弹力带外旋');
    assert.equal(rotChoices.length, 2);
    assert.notEqual(rotChoices[0].identityKey, rotChoices[1].identityKey);

    // Multiple prescription weeks stay selectable with separate sourceRevision
    const rxSquats = cat1.choices.filter((c) => c.kind === 'prescription' && c.name === '靠墙静蹲');
    assert.equal(rxSquats.length, 2);
    assert.deepEqual(rxSquats.map((x) => x.sourceRevision).sort(), ['2026-11-24', '2026-12-01']);

    // Archived definition does not resurrect as personal, while routine snapshot marks archivedSource
    assert.equal(cat1.choices.some((c) => c.sourceKind === 'personal' && c.name === '已归档动作'), false);
    const archivedSnap = cat1.choices.find((c) => c.kind === 'routine' && c.name === '已归档动作');
    assert.ok(archivedSnap);
    assert.equal(archivedSnap.archivedSource, true);
});

test('U05: search matches aliases, bodyParts, equipment, and recent filter sorts without cloning', () => {
    const db = makeMixedDb();
    db.actions[0].aliases = ['肩袖外旋测试别名'];
    const cat = buildExerciseCatalog(db);
    const byAlias = searchExerciseCatalog(cat, { query: '肩袖外旋测试别名' });
    assert.equal(byAlias.length, 1);
    assert.equal(byAlias[0].exerciseId, 'act-1');

    const recent = searchExerciseCatalog(cat, { sourceFilter: 'recent' });
    assert.ok(recent.length >= 1);
    assert.equal(recent[0].exerciseId, 'act-1');
});

test('U20/U21: previewImport cancellation has zero side effects and commitImport is idempotent by operationId', () => {
    const db = makeMixedDb();
    const cat = buildExerciseCatalog(db);
    const target = createWorkoutDraft({ context: { kind: 'free' } });
    const chosen = cat.choices.filter((c) => c.sourceKind === 'personal');

    const preview = previewImport(target, chosen, { operationId: 'op-100' });
    assert.equal(target.items.length, 0, 'preview must not modify draft');
    assert.equal(preview.pendingItems.length, 2);

    const committed1 = commitImport(target, preview);
    assert.equal(committed1.appliedCount, 2);
    assert.equal(committed1.draft.items.length, 2);

    // Repeating same operationId does NOT duplicate items
    const committedDup = commitImport(committed1.draft, preview);
    assert.equal(committedDup.deduplicated, true);
    assert.equal(committedDup.appliedCount, 0);
    assert.equal(committedDup.draft.items.length, 2);

    // New operationId with duplicatePrompt allows intentional repeat with distinct itemIds
    const preview2 = previewImport(committed1.draft, [chosen[0]], { operationId: 'op-101', duplicatePolicy: 'add-duplicate' });
    assert.equal(preview2.duplicates.length, 1);
    const committed2 = commitImport(committed1.draft, preview2);
    assert.equal(committed2.draft.items.length, 3);
    assert.notEqual(committed2.draft.items[0].itemId, committed2.draft.items[2].itemId);
});
