import assert from 'node:assert/strict';
import test from 'node:test';
import { searchExerciseCatalog } from '../training-catalog-pure.js';
import { openWorkoutLibrarySheet, selectWorkoutLibraryRows, workoutLibraryOptions } from '../src/features/workout/tide-library-sheet.js';

function fixture() {
    const choices = Array.from({ length: 7 }, (_, i) => ({
        choiceId: `action-${i}`, kind: i % 2 ? 'prescription' : 'manual', name: `髋部动作 ${i}`, searchText: '髋部 动作',
        equipment: i === 2 ? '哑铃' : '  弹力带  ', policy: { blocked: i === 5 }
    }));
    choices.push({ ...choices[0], choiceId: 'daily', kind: 'daily-plan' }, { ...choices[0], choiceId: 'ai', kind: 'confirmed-ai' });
    /** @type {Array<{id:string,name:string,tags?:string[],actions?:object[],deleted?:boolean,deletedAt?:number}>} */
    const routines = Array.from({ length: 6 }, (_, i) => ({ id: `routine-${i}`, name: `训练 ${i}`, tags: ['髋部'], actions: [{}] }));
    routines.push({ id: 'deleted', name: '髋部', deleted: true }, { id: 'deletedAt', name: '髋部', deletedAt: 1 });
    return {
        library: 'all', gear: '弹力带', root: { querySelector: () => ({ value: '髋部' }) },
        catalog: { choices }, host: { trainingCatalogPure: { searchExerciseCatalog }, data: { db: { routines } } }
    };
}

test('preview and full sheet can use identical results under category, search and equipment filters', () => {
    const view = fixture();
    const rows = selectWorkoutLibraryRows(view);
    assert.deepEqual(rows.map(it => it.choiceId), [0, 1, 3, 4, 5, 6].map(i => `action-${i}`));
    const rx = selectWorkoutLibraryRows(view, { library: 'prescription' });
    assert.deepEqual(rx.map(it => it.choiceId), ['action-1', 'action-3', 'action-5']);
    assert.deepEqual(selectWorkoutLibraryRows(view, { query: 'not found' }), []);
});

test('all six matching routines remain reachable; deleted routines are never offered', () => {
    const rows = selectWorkoutLibraryRows(fixture(), { library: 'routine' });
    assert.equal(rows.length, 6);
    const selected = [];
    const options = workoutLibraryOptions(rows, { library: 'routine', onChoice: assert.fail, onRoutine: row => selected.push(row) });
    options.at(-1).run();
    assert.deepEqual(selected, [rows[5]]);
});

test('blocked choices cannot be handed to the real import flow', () => {
    const selected = [];
    const rows = selectWorkoutLibraryRows(fixture());
    const options = workoutLibraryOptions(rows, { library: 'all', onChoice: row => selected.push(row), onRoutine: assert.fail });
    const denied = options.find(o => o.disabled);
    assert.equal(denied.title, '髋部动作 5');
    denied.run();
    options.at(-1).run();
    assert.deepEqual(selected, [rows.at(-1)]);
});

test('leaving the Workout page during lazy loading prevents opening a stale sheet', async () => {
    const view = fixture();
    let active = true;
    view.host.loadAppCss = async name => {
        assert.equal(name, '65-tide-training-sheet');
        active = false;
    };
    await openWorkoutLibrarySheet({ view, button: null, onChoice: assert.fail, onRoutine: assert.fail, allowed: () => active });
    assert.equal(active, false);
});
