import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPartialRxReview, rxHistoryForDate } from '../src/features/profile/tide-rx-review.js';

const base = [
    { actionId: 'bridge', prescriptionActionId: 'pres-bridge', name: '合成臀桥', status: 'continued', spec: { sets: 3, work: 30, mode: 'hold' } },
    { actionId: 'jump', name: '合成单脚跳', status: 'dropped', reason: '明确暂停', spec: null },
    { actionId: 'walk', name: '合成步行', status: 'watch', spec: { sets: 1, work: 45, mode: 'hold' } }
];
const weeks = [{ weekStart: '2026-12-14', rxVersion: 'R8', actions: base }];

test('dated baseline does not mutate, migrate IDs, or borrow newer/deleted prescriptions', () => {
    const records = [{ weekStart: '2026-12-21' }, { weekStart: '2026-12-14', deletedAt: 1 }, weeks[0], {}];
    const before = structuredClone(records);
    assert.deepEqual(rxHistoryForDate(records, '2026-12-14'), weeks);
    assert.deepEqual(records, before);
});

test('partial review keeps omitted observation and stop; duration is read from original text', () => {
    const before = structuredClone(base);
    const reviewed = buildPartialRxReview({ actions: [{
        actionId: 'invented', name: '合成臀桥', status: 'progressed', spec: { sets: 3, work: 59 },
        rawDescription: '合成臀桥调整到 1 组 × 10 秒'
    }] }, { history: weeks, rawText: '合成臀桥调整到 1 组 × 10 秒' });
    assert.equal(reviewed.updateMode, 'partial');
    assert.deepEqual(reviewed.actions[0].spec, { sets: 1, reps: 0, work: 10, mode: 'hold' });
    assert.equal(reviewed.actions[0].actionId, 'bridge');
    assert.equal(reviewed.actions[0].prescriptionActionId, 'pres-bridge');
    assert.equal(reviewed.actions.find(a => a.actionId === 'jump').status, 'dropped');
    assert.equal(reviewed.actions.find(a => a.actionId === 'walk').status, 'watch');
    assert.ok(reviewed.actions.slice(1).every(a => a.tideInherited && a.inheritedFromVersion === 'R8'));
    assert.deepEqual(base, before);
});

test('AI guesses cannot invent stops, restore a stop, or create a working dose', () => {
    const rawText = '若合成步行出现不适则停做；合成单脚跳继续；新增合成伸展，剂量还未给出。';
    const reviewed = buildPartialRxReview({ actions: [
        { actionId: 'walk', name: '合成步行', status: 'dropped', rawDescription: '合成步行出现不适则停做' },
        { actionId: 'other-jump', name: '合成单脚跳', status: 'progressed', spec: { sets: 3, reps: 10, mode: 'reps' } },
        { actionId: 'stretch', name: '合成伸展', status: 'new', spec: { sets: 1, reps: 10, mode: 'reps' } },
        { actionId: 'bridge', name: '合成臀桥', status: 'dropped', rawDescription: '捏造原文' },
        { actionId: 'alias', name: '另一个名字', progressesFrom: 'jump', status: 'new' }
    ] }, { history: weeks, rawText });
    const byId = new Map(reviewed.actions.map(a => [a.actionId, a]));
    assert.equal(byId.get('bridge').status, 'continued');
    assert.equal(byId.get('jump').status, 'dropped');
    assert.equal(byId.get('walk').status, 'watch');
    assert.equal(byId.get('stretch').spec, null);
    assert.equal(byId.get('stretch').needsReview, true);
    assert.equal(byId.has('alias'), false);
});

test('an unambiguous explicit stop is honored even when AI chose active', () => {
    const reviewed = buildPartialRxReview({ actions: [{ name: '合成臀桥', status: 'continued' }] },
        { history: weeks, rawText: '合成臀桥明确停做。' });
    assert.equal(reviewed.actions[0].status, 'dropped');
    assert.equal(reviewed.actions[0].spec, null);
    const omitted = buildPartialRxReview({ actions: [{ name: '合成新动作', status: 'new' }] },
        { history: weeks, rawText: '合成臀桥明确停做。合成新动作，剂量待补。' });
    assert.equal(omitted.actions.find(a => a.actionId === 'bridge')?.status, 'dropped');
});
