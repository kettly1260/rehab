import test from 'node:test';
import assert from 'node:assert/strict';
import {
    findWorkoutReceipt, feedbackFromWorkoutReceipt, workoutReceiptWithFeedback,
    saveWorkoutSettlementFeedback, workoutSettlementCoachDraft
} from '../src/features/workout/tide-settlement.js';

const receipt = { id: 'h1', finalizeId: 'run1', sessionId: 's1', updatedAt: 10,
    actualSets: [{ index: 1 }], actions: [{ name: '训练甲' }], deleted: false };
const other = { ...receipt, id: 'h2', finalizeId: 'run2', sessionId: 's2' };
const feedback = { rpe: 8, pain: 0, note: '第一行\n第二行' };

test('settlement feedback preserves receipt identity, real sets, zero and multiline text', () => {
    const changed = workoutReceiptWithFeedback(receipt, receipt, feedback, 8);
    assert.deepEqual(changed?.settlementFeedback, feedback);
    assert.equal(changed?.updatedAt, 11);
    assert.equal(changed?.actualSets, receipt.actualSets);
    assert.equal(changed?.id, receipt.id);
    assert.equal(changed?.finalizeId, receipt.finalizeId);
    assert.equal(changed?.sessionId, receipt.sessionId);
    assert.deepEqual(feedbackFromWorkoutReceipt(changed), feedback);
    assert.equal(workoutReceiptWithFeedback(receipt, receipt, { ...feedback, pain: -1 }), null);
    assert.equal(workoutReceiptWithFeedback(changed, changed, feedback), null);
});

test('receipt selection rejects deleted, ambiguous and wrong-kind history', () => {
    const find = history => findWorkoutReceipt({ db: { history } }, 'run1');
    assert.equal(find([other, receipt]), receipt);
    assert.equal(find([receipt, { ...other, finalizeId: 'run1' }]), null);
    assert.equal(find([receipt, { ...other, id: receipt.id }]), null);
    for (const flags of [{ deleted: true }, { deletedAt: 100 }, { planId: 'p' }, { __planCtx: {} }, { cardio: true }]) {
        assert.equal(find([{ ...receipt, ...flags }]), null);
    }
});

test('edits one durable receipt and never falls back to a full snapshot or insertion', async () => {
    let persisted = receipt;
    const unrelated = { ...other, updatedAt: 20 };
    let calls = 0;
    const data = {
        _readyState: 'ready', db: { history: [receipt, unrelated] },
        history: { store: { async updateExistingHistory(id, apply) {
            assert.equal(id, receipt.id);
            ++calls;
            return persisted = apply(persisted) || persisted;
        } } },
        save() { assert.fail('must not overwrite another record'); }
    };
    assert.equal(await saveWorkoutSettlementFeedback(data, receipt, feedback, () => false), null);
    const changed = await saveWorkoutSettlementFeedback(data, receipt, feedback, () => true);
    assert.equal(changed, persisted);
    assert.deepEqual(data.db.history, [changed, unrelated]);
    assert.equal(calls, 1);
    assert.equal(await saveWorkoutSettlementFeedback(data, receipt, feedback, () => true), null);
    assert.equal(calls, 1, 'old receipt identity cannot be reused');
});

test('a durable same-ID concurrent edit is not overwritten by stale memory', async () => {
    const savedElsewhere = { ...receipt, updatedAt: 99, settlementFeedback: { rpe: 10, pain: 1, note: '' } };
    const data = {
        _readyState: 'ready', db: { history: [receipt] },
        history: { store: { async updateExistingHistory(id, apply) { return apply(savedElsewhere); } } }
    };
    assert.equal(await saveWorkoutSettlementFeedback(data, receipt, feedback, () => true), null);
    assert.deepEqual(data.db.history, [receipt]);
    assert.equal(savedElsewhere.settlementFeedback.rpe, 10);
});

test('Coach draft uses real date and zero pain without copying private notes', () => {
    const draft = workoutSettlementCoachDraft(receipt, '2024-02-11', '已记 1 组', feedback);
    assert.match(draft, /2024-02-11.*训练甲.*RPE 8.*疼痛 0/);
    assert.doesNotMatch(draft, /第一行/);
    assert.equal(workoutSettlementCoachDraft(receipt, '', '', feedback), '');
});

test('absence of a per-receipt transaction cannot fall back to legacy snapshot saving', async () => {
    const data = { _readyState: 'ready', db: { history: [receipt] }, history: {},
        saveAndBackup() { assert.fail('whole-history write must not be used'); } };
    await assert.rejects(saveWorkoutSettlementFeedback(data, receipt, feedback, () => true), /无法安全更新/);
    assert.deepEqual(data.db.history, [receipt]);
});
