import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coachProviderFilters, coachProviderSelection, coachModelMatches } from '../src/features/coach/tide-model-picker.js';

const profiles = [
    { id: 'gateway-a', name: '同名供应商', provider: 'openai' },
    { id: 'gateway-b', name: '同名供应商', provider: 'openai' },
    { id: 'empty', name: '尚未缓存' },
    { id: 'disabled', name: '停用', enabled: false },
    { id: 'archived', name: '归档', archived: true }
];
const rows = [
    { profileId: 'gateway-a', modelId: 'gemini-3', displayName: 'Gemini', capabilities: { vision: true }, provider: 'openai' },
    { profileId: 'gateway-b', modelId: 'gemini-3', displayName: 'Gemini', provider: 'openai' },
    { profileId: 'missing', modelId: 'unknown', unavailable: true, profileName: '失效连接' }
];
const options = coachProviderFilters(profiles, rows);
const labels = new Map(options.map(item => [item.profileId, item.label]));

test('provider chips use configured instances, not protocol or shared model name; unavailable current fallback remains discoverable', () => {
    assert.deepEqual([...labels], [
        ['gateway-a', '同名供应商（1）'], ['gateway-b', '同名供应商（2）'],
        ['empty', '尚未缓存'], ['missing', '失效连接']
    ]);
    assert.equal(coachProviderFilters(profiles, [...rows, { profileId: 'disabled' }]).at(-1)?.label, '停用');
});

test('selection preserves stable gateway identity and falls back safely when a provider disappears', () => {
    assert.equal(coachProviderSelection(options, undefined, 'gateway-b'), 'gateway-b');
    assert.equal(coachProviderSelection(options, 'gateway-a', 'gateway-b'), 'gateway-a');
    assert.equal(coachProviderSelection(options, 'deleted', 'gateway-b'), 'gateway-b');
    assert.equal(coachProviderSelection(options, 'deleted', 'also-deleted'), null);
    assert.equal(coachProviderSelection(options, null, 'gateway-b'), null);
    assert.equal(coachProviderSelection(options, undefined, 'missing'), 'missing');
});

test('provider, favorites, and text/capability query intersect without changing route identity', () => {
    const favorites = new Set(['gateway-a::gemini-3']);
    const isFavorite = row => favorites.has(row.profileId + '::' + row.modelId);
    const matches = (profileId, favoriteOnly, query) => rows.filter(row =>
        coachModelMatches(row, profileId, favoriteOnly, isFavorite, query, labels.get(row.profileId))).map(row => row.profileId);
    assert.deepEqual(matches(null, false, 'gemini'), ['gateway-a', 'gateway-b']);
    assert.deepEqual(matches('gateway-b', false, 'gemini'), ['gateway-b']);
    assert.deepEqual(matches('gateway-b', true, 'gemini'), []);
    assert.deepEqual(matches(null, true, 'gemini'), ['gateway-a']);
    assert.deepEqual(matches(null, false, 'vision'), ['gateway-a']);
    assert.deepEqual(matches(null, false, '同名供应商（2）'), ['gateway-b']);
});
