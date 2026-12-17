import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import dose from '../training-dose-pure.js';

const scripts = ['training-ui.js', 'strength-form.js', 'routine-plan.js']
    .map((name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8'));

function fixture() {
    const free = dose.createWorkoutDraft({
        items: [{
            itemId: 'draft-prescribed',
            name: '保留的处方动作',
            taskId: 'source-task',
            prescriptionActionId: 'source-rx',
            sourceActionId: 'source-action',
            sourceRef: { kind: 'prescription', sourceId: 'source-rx', sourceRevision: '9' },
            dose: dose.createDoseV2({
                mode: 'timed-set',
                sets: [dose.createSetSpec({ common: { setDurationSec: 4 } }),
                    dose.createSetSpec({ common: { setDurationSec: 9 } })]
            })
        }]
    });
    const daily = dose.createWorkoutDraft({ context: { kind: 'daily-plan', planId: 'daily-test' } });
    const library = { id: 'library-stays', libOnly: true, name: '独立动作库' };
    const tombstone = { id: 'deleted-stays', deleted: true, updatedAt: 400, name: '已删除' };
    /** @type {{actions: Array<{id: string, taskId?: string, prescriptionActionId?: string, sourceActionId?: string, doseV2?: any, work?: number}>, workoutDrafts: Array<ReturnType<typeof dose.createWorkoutDraft>>}} */
    const db = { actions: [library, tombstone], workoutDrafts: [free, daily] };
    const values = { name: '新整组计时', sets: '1', reps: '0', work: '7', repRest: '0', actionRest: '0', groupRest: '0', actionPhase: 'main' };
    const root = { dataset: { v7WorkoutSource: 'plan', v7WorkoutState: 'idle' }, setAttribute(_name, value) { this.dataset.v7WorkoutSource = value; } };
    /** @type {Record<string, any>} */
    const fields = { ...Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { value }])), isAlt: { checked: false }, workout: root };
    const errors = [];
    const state = { saves: 0 };
    const host = vm.createContext({
        document: { getElementById: (id) => fields[id] },
        trainingDosePure: dose,
        data: { db, save() { state.saves += 1; }, generateRecordId() { return 'form-test-action'; } },
        toast: { show: (message) => errors.push(message) }
    });
    host.window = host;
    for (const src of scripts) vm.runInContext(src, host);
    Object.assign(host.data, host.dataRoutinePlan);
    return { host, db, free, daily, library, tombstone, state, errors, fields, root };
}

test('Sol manual add commits once to draft-free without dropping prescription lineage, library or tombstones', () => {
    const { host, db, free, daily, library, tombstone, state, errors, fields, root } = fixture();
    const source = JSON.stringify(free.items[0]);
    host.data.addAction();

    assert.equal(state.saves, 1);
    assert.equal(free.revision, 2);
    assert.equal(JSON.stringify(free.items[0]), source, 'Existing per-set prescription and provenance must not be re-derived');
    assert.equal(free.items.length, 2);
    const item = free.items[1];
    assert.equal(item.itemId, 'form-test-action');
    assert.equal(item.dose.mode, 'timed-set');
    assert.equal(item.dose.sets[0].common.setDurationSec, 7);
    assert.equal(item.dose.restAfterItemSec, 0);
    const rxProjection = db.actions.find((record) => record.id === 'draft-prescribed');
    assert.ok(rxProjection);
    assert.equal(rxProjection.taskId, 'source-task');
    assert.equal(rxProjection.prescriptionActionId, 'source-rx');
    assert.equal(rxProjection.sourceActionId, 'source-action');
    assert.equal(rxProjection.doseV2.sets[1].common.setDurationSec, 9);
    assert.equal(db.actions.find((record) => record.id === 'form-test-action')?.work, 7);
    assert.equal(db.actions.find((record) => record.id === library.id), library);
    assert.equal(db.actions.find((record) => record.id === tombstone.id), tombstone);
    assert.equal(db.workoutDrafts[1], daily);
    assert.equal(daily.items.length, 0);
    assert.equal(root.dataset.v7WorkoutSource, 'free');
    assert.equal(fields.name.value, '');
    assert.deepEqual(errors, []);
});

test('Sol manual add preserves the form and both queues if active, awaiting recovery, oversized, or offline dependencies are unavailable', () => {
    const cases = {
        paused: (f) => { f.host.workout = { isPlaying: true, isPaused: true }; },
        recovering: (f) => { f.root.dataset.v7WorkoutState = 'resume'; },
        oversized: (f) => { f.fields.sets.value = '100000000'; },
        unavailable: (f) => { f.host.trainingUi = undefined; }
    };
    for (const [reason, block] of Object.entries(cases)) {
        const f = fixture();
        block(f);
        const before = JSON.stringify(f.db);
        f.host.data.addAction();
        assert.equal(JSON.stringify(f.db), before, reason);
        assert.equal(f.state.saves, 0);
        assert.equal(f.fields.name.value, '新整组计时');
        assert.equal(f.errors.length, 1);
    }
});
