import assert from 'node:assert/strict';
import test from 'node:test';
import { freeScopeIds, activeRows } from '../src/features/workout/tide-view.js';
import { actionKind } from '../src/features/workout/index.js';

test('Tide free queue uses exact new IDs and unique legacy source IDs, without matching names', () => {
    const items = [
        { itemId: 'new-a', sourceRef: { sourceItemId: 'old-a' } },
        { itemId: 'new-b', sourceRef: { sourceItemId: 'old-b' } },
        { itemId: 'new-c', sourceRef: { sourceItemId: 'new-b' } }
    ];
    const exact = freeScopeIds([{ id: 'new-b' }], items);
    assert.deepEqual([...exact.selected], ['new-b'], 'The current item ID takes priority over someone else’s source alias');
    assert.equal(exact.complete, true);
    const legacy = freeScopeIds([{ id: 'old-a' }, { id: 'old-b' }], items);
    assert.deepEqual([...legacy.selected], ['new-a', 'new-b']);
    assert.equal(legacy.complete, true);
});

test('Tide free scope rejects unknown, duplicate and ambiguous source matching', () => {
    const items = [
        { itemId: 'a', sourceRef: { sourceItemId: 'shared' } },
        { itemId: 'b', sourceRef: { sourceItemId: 'shared' } }
    ];
    for (const rows of [[{ id: 'unknown' }, { id: 'other' }], [{ id: 'shared' }], [{ id: 'a' }, { id: 'a' }]]) {
        assert.equal(freeScopeIds(rows, items).complete, false);
    }
});

test('Tide scope separates true free and plan rows and keeps prescription identity', () => {
    const free = [{ id: 'free', name: '下蹲', category: 'strength' }];
    const plan = [
        { id: 'rx', name: '屈伸', prescriptionActionId: 'rx-source' },
        { id: 'stretch', name: '髋部拉伸' },
        { id: 'strength', name: '下蹲' }
    ];
    assert.deepEqual(activeRows({ source: 'plan', planItems: plan, freeActions: free }, 'recovery', actionKind).map((row) => row.id), ['rx']);
    assert.deepEqual(activeRows({ source: 'plan', planItems: plan, freeActions: free }, 'stretch', actionKind).map((row) => row.id), ['stretch']);
    assert.deepEqual(activeRows({ source: 'free', planItems: plan, freeActions: free }, 'strength', actionKind).map((row) => row.id), ['free']);
});
