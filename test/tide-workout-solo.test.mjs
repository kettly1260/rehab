import assert from 'node:assert/strict';
import test from 'node:test';
import * as catalog from '../training-catalog-pure.js';
import * as dose from '../training-dose-pure.js';
import { canStartWorkoutSolo, createSoloWorkoutLaunch } from '../src/features/workout/tide-launch.js';

function fixture() {
    const actions = ['a', 'b', 'c'].map(id => ({
        id, name: '动作 ' + id, libOnly: true, archived: false, updatedAt: 100,
        mode: 'hold', sets: 1, reps: 1, work: 8, repRest: 0, actionRest: 0, groupRest: 0
    }));
    const db = { actions, workoutDrafts: [{ id: 'draft-free', items: [{ itemId: 'existing' }] }] };
    const data = { db, DB_KEY: 'test-db', _storageMode: 'idb' };
    const persisted = structuredClone(db);
    const host = { trainingCatalogPure: catalog, trainingDosePure: dose, data, storageIdb: { get: async () => persisted } };
    return { db, persisted, host, choice: catalog.buildExerciseCatalog(db).choices.find(item => item.sourceItemId === 'b') };
}

test('Solo launch projects only the selected item without importing, changing its base draft, or creating a plan', async () => {
    const { db, host, choice } = fixture();
    const snapshot = JSON.stringify(db);
    const launch = createSoloWorkoutLaunch(host, choice, () => true);
    assert.ok(launch);
    const drafted = launch.select();
    assert.ok(drafted);
    assert.equal(drafted.context.kind, 'free');
    assert.deepEqual(drafted.items.map(item => item.sourceRef.sourceItemId), ['b']);
    assert.equal(drafted.id.startsWith('draft-ephemeral-'), true);
    assert.equal(launch.select(), drafted);
    assert.equal(await launch.verify(), '');
    assert.equal(JSON.stringify(db), snapshot);
});

test('Solo launch rejects missing dose, restricted choices, stale route and edited persisted source', async () => {
    const { db, persisted, host, choice } = fixture();
    assert.equal(canStartWorkoutSolo({ ...choice, missingDose: true }), false);
    assert.equal(canStartWorkoutSolo({ ...choice, policy: { blocked: true } }), false);
    assert.equal(canStartWorkoutSolo({ ...choice, policy: { riskConfirmRequired: true } }), false);
    let active = true;
    const launch = createSoloWorkoutLaunch(host, choice, () => active);
    assert.ok(launch);
    assert.ok(launch.select());
    persisted.actions[1].work = 10;
    assert.match(await launch.verify(), /动作已变更/);
    active = false;
    assert.equal(launch.select(), null);
    active = true;
    db.actions[1].archived = true;
    assert.equal(launch.select(), null);
});
