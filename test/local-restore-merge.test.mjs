import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalRestoreSnapshot } from '../storage/local-restore-merge.js';

const byId = records => Object.fromEntries(records.map(item => [item.id, item]));
const live = () => ({
    schemaVersion: 3, deviceId: 'current-device', syncMeta: { pendingQueue: ['local-intent'], lastIncrementalTs: 39 },
    aiProfiles: [{ id: 'local-provider' }], aiCipher: { payload: 'live-encrypted' }, encryptedAi: 'also-live-encrypted',
    voice: { priority: 'local-only' }, prefs: { haptics: false }, voiceToken: 'local',
    actions: [{ id: 'live-action', name: 'local' }], history: [{ id: 'first-live' }], health: {
        foodLogs: [{ id: 'local-meal' }], weeklyGoalSessions: 2, dietInputMode: 'manual',
        aiAdviceChat: [{ id: 'local-chat', versions: [{ id: 'version-local' }] }]
    }
});

test('replace restores business data, clears omitted collections, and retains live device and integration configuration', () => {
    const original = live(), archived = {
        schemaVersion: 2, deviceId: 'foreign-device', syncMeta: { pendingQueue: ['foreign'], lastIncrementalTs: 1000 },
        aiProfiles: [{ id: 'foreign-provider', apiKey: 'foreign-secret' }], aiCipher: { payload: 'foreign-encrypted' },
        encryptedAi: 'foreign-copy', prefs: { haptics: true }, voice: { priority: 'online-first' }, voiceToken: 'foreign',
        weeklyPlan: { monday: ['backup-item'] },
        history: [{ id: 'only-archived', dosage: { repetitions: 2, token: 'foreign' }, authorization: 'foreign' }],
        health: { weeklyGoalSessions: 0, dietInputMode: 'ai',
            aiAdviceChat: [{ id: 'old-chat', question: '历史', encryptedCredentials: 'foreign', response: '回答' }],
            profile: JSON.parse('{"allergies":["A"],"clientSecret":"foreign","__proto__":{"hijacked":true}}') }
    };
    const next = buildLocalRestoreSnapshot(original, archived, 'replace');
    assert.deepEqual(next.actions, []);
    assert.deepEqual(next.history, [{ id: 'only-archived', dosage: { repetitions: 2 } }]);
    assert.deepEqual(next.health.aiAdviceChat, [{ id: 'old-chat', question: '历史', response: '回答' }]);
    assert.deepEqual(next.health.foodLogs, []);
    assert.deepEqual(next.health.profile, { allergies: ['A'] });
    assert.deepEqual(next.weeklyPlan, archived.weeklyPlan);
    assert.equal(next.health.weeklyGoalSessions, 0);
    assert.equal(next.health.dietInputMode, 'ai');
    assert.equal(next.prefs.haptics, true);
    for (const key of ['deviceId', 'schemaVersion', 'syncMeta', 'aiProfiles', 'aiCipher', 'encryptedAi', 'voice', 'voiceToken']) {
        assert.deepEqual(next[key], original[key], key);
    }
    assert.equal(next.history[0].id, 'only-archived');
    assert.equal(original.history[0].id, 'first-live');
    assert.equal(archived.history[0].authorization, 'foreign');
});

test('merge preserves local-only IDs and live ties, accepts newer changes and safely compares tombstones', () => {
    const local = { history: [
        { id: 'live-only' }, { id: 0, updatedAt: 1 }, { id: 'tie', updatedAt: 7, note: 'live' },
        { id: 'newer', updatedAt: 2 }, { id: 'deleted', updatedAt: 10, deletedAt: 10 },
        { id: 'archive-deleted', updatedAt: 20, deleted: false }, { id: 'rehydrated', deleted: true, updatedAt: 4 },
        { id: 'stale-tombstone', updatedAt: 40, deleted: false }
    ] };
    const incoming = { history: [
        { id: 'archive-only' }, { id: 0, updatedAt: 2, note: 'legitimate zero ID' },
        { id: 'tie', updatedAt: 7, note: 'archive' }, { id: 'newer', updatedAt: 3, note: 'new archive value' },
        { id: 'deleted', updatedAt: 10, deleted: false }, { id: 'archive-deleted', deleted: true, updatedAt: 20 },
        { id: 'rehydrated', updatedAt: 8, note: 'does not explicitly clear the tombstone' },
        { id: 'stale-tombstone', updatedAt: 16, deleted: true }
    ] };
    const result = byId(buildLocalRestoreSnapshot(local, incoming, 'merge').history);
    assert.equal(Object.keys(result).length, 9);
    assert.equal(result.tie.note, 'live');
    assert.equal(result.newer.note, 'new archive value');
    assert.equal(result.deleted.deletedAt, 10);
    assert.equal(result['archive-deleted'].deleted, true);
    assert.equal(result.rehydrated.deleted, true);
    assert.equal(result['stale-tombstone'].deleted, false);
    assert.equal(result[0].note, 'legitimate zero ID');
});

test('merge protects unrelated plan items and keeps complete tasks on timestamp ties', () => {
    const local = { dailyPlans: [{ id: 'day', updatedAt: 20, title: 'local title', items: [
        { id: 'local-only', status: 'todo' }, { id: 'completed', updatedAt: 30, status: 'done', feedback: { painScore: 0 } },
        { id: 'new-dose', updatedAt: 2, spec: { sets: 1 } }
    ] }] };
    const archive = { dailyPlans: [{ id: 'day', updatedAt: 7, title: 'archive title', items: [
        { id: 'incoming-only', status: 'todo' }, { id: 'completed', updatedAt: 30, status: 'todo' },
        { id: 'new-dose', updatedAt: 4, spec: { sets: 2 } }
    ] }] };
    const [plan] = buildLocalRestoreSnapshot(local, archive, 'merge').dailyPlans;
    const items = byId(plan.items);
    assert.equal(plan.title, 'local title');
    assert.deepEqual(Object.keys(items), ['local-only', 'completed', 'new-dose', 'incoming-only']);
    assert.equal(items.completed.status, 'done');
    assert.equal(items.completed.feedback.painScore, 0);
    assert.equal(items['new-dose'].spec.sets, 2);
});

test('same-week prescription lineage keeps explicit stops even across archive IDs without blocking a different week', () => {
    const local = { health: { rehabWeekly: [
        { id: 'local-week', weekStart: '2026-12-14', updatedAt: 30, actions: [
            { prescriptionActionId: 'rx-A', name: '动作A', status: 'stopped' },
            { name: '动作B', status: 'paused' }
        ] }
    ] } };
    const archive = { health: { rehabWeekly: [
        { id: 'different-week-id', weekStart: '2026-12-14', updatedAt: 40, actions: [
            { prescriptionActionId: 'rx-A', name: '旧名称', status: 'continued' },
            { prescriptionActionId: 'rx-B', name: '动作B', status: 'continued' },
            { prescriptionActionId: 'rx-unrelated', name: '旧名称', status: 'continued' }
        ] },
        { id: 'later-week', weekStart: '2026-12-21', updatedAt: 50, actions: [
            { prescriptionActionId: 'rx-A', name: '动作A', status: 'resumed' }
        ] }
    ] } };
    const result = byId(buildLocalRestoreSnapshot(local, archive, 'merge').health.rehabWeekly);
    assert.equal(result['different-week-id'].actions[0].status, 'stopped');
    assert.equal(result['different-week-id'].actions[1].status, 'paused');
    assert.equal(result['different-week-id'].actions[2].status, 'continued');
    assert.equal(result['later-week'].actions[0].status, 'resumed');
    assert.equal(byId(buildLocalRestoreSnapshot(local, archive, 'replace').health.rehabWeekly)['different-week-id'].actions[0].status, 'continued');
});

test('id-less legacy rows get stable IDs, retain equal-content multiplicity and merge repeatedly without duplicates', () => {
    const backup = { history: [{ name: 'A', metrics: { y: 3, x: 2 } }, { name: 'A', metrics: { x: 2, y: 3 } }, { name: 'B' }] };
    const before = { history: [{ id: 'stable-A', name: 'A', metrics: { x: 2, y: 3 } }, { id: 'known', name: 'Existing' }] };
    const merged = buildLocalRestoreSnapshot(before, backup, 'merge');
    assert.equal(merged.history.length, 4);
    assert.equal(merged.history.filter(x => x.name === 'A').length, 2);
    const second = buildLocalRestoreSnapshot(merged, backup, 'merge');
    assert.deepEqual(second, merged);
    const legacyB = merged.history.find(x => x.name === 'B');
    const collision = { history: [{ id: legacyB.id, name: 'unrelated' }] };
    const afterCollision = buildLocalRestoreSnapshot(collision, { history: [{ name: 'B' }] }, 'merge');
    assert.equal(afterCollision.history.length, 2);
    assert.equal(new Set(afterCollision.history.map(x => x.id)).size, 2);
});

test('detached Coach history retains union of version IDs and respects explicit unpin', () => {
    const a = { health: { aiAdviceChat: [{ id: 'chat1', updatedAt: 40, pinnedVersionId: '', activeVersionId: '2',
        versions: [{ id: '2', createdAt: 4 }, { body: 'local legacy version' }] }] } };
    const b = { health: { aiAdviceChat: [{ id: 'chat1', updatedAt: 30, pinnedVersionId: '1', activeVersionId: '1',
        versions: [{ id: '1', createdAt: 2 }] }] } };
    const [chat] = buildLocalRestoreSnapshot(a, b, 'merge').health.aiAdviceChat;
    assert.equal(chat.pinnedVersionId, '');
    assert.equal(chat.activeVersionId, '2');
    assert.deepEqual(chat.versions.slice(1).map(x => x.id), ['1', '2']);
    assert.equal(chat.versions[0].body, 'local legacy version');
});

test('invalid data and conflicting duplicate IDs are rejected rather than half-applied', () => {
    assert.throws(() => buildLocalRestoreSnapshot({}, {}, 'wrong'), /合并或覆盖/);
    assert.throws(() => buildLocalRestoreSnapshot({}, { history: { id: 'x' } }, 'merge'), /格式无效/);
    assert.throws(() => buildLocalRestoreSnapshot({}, { history: [{ id: 'x', a: 1 }, { id: 'x', a: 2 }] }, 'replace'), /重复记录/);
});

test('goal draft restore is per direction, old backups cannot erase new drafts, and replace uses explicit incoming array', () => {
    const a = { id: 'loss', updatedAt: 100, notes: 'local loss', intent: { desiredTargetDate: '2027-01-04' } };
    const b = { id: 'gain', updatedAt: 200, notes: 'local gain' };
    const db = { health: { bodyGoalDrafts: [a,b], dietGoal: { dailyCal: 1800 } } };
    const old = buildLocalRestoreSnapshot(db, { health: {} }, 'replace');
    assert.deepEqual(old.health.bodyGoalDrafts, [a,b]);
    const newA = { ...a, updatedAt: 300, notes: 'new loss' };
    const newDb = { health: { bodyGoalDrafts: [newA] } };
    const merged = buildLocalRestoreSnapshot(db, JSON.parse(JSON.stringify(newDb)), 'merge');
    assert.equal(byId(merged.health.bodyGoalDrafts).loss.notes, 'new loss');
    assert.equal(byId(merged.health.bodyGoalDrafts).gain.notes, 'local gain');
    assert.equal(merged.health.dietGoal.dailyCal, 1800);
    const replaced = buildLocalRestoreSnapshot(db, newDb, 'replace');
    assert.deepEqual(replaced.health.bodyGoalDrafts, [newA]);
});

test('restores a device workout with its separate user note and imported metrics intact', () => {
    const workout = { id: 'synthetic-watch-record', source: 'heytap-health', sourceId: 'heytap:e:fixture',
        note: '用户备注', type: 'walk', minutes: 15, updatedAt: 20,
        importedMetrics: { sourceLabel: '欢太健康', avgHeartRate: 103, maxHeartRate: 120 } };
    for (const mode of ['replace', 'merge']) {
        const restored = buildLocalRestoreSnapshot({health: {exerciseLogs: []}}, {health: {exerciseLogs: [workout]}}, mode);
        assert.deepEqual(restored.health.exerciseLogs, [workout]);
    }
});

test('old archives omit daily summaries without erasing them; new archives can restore them', () => {
    const row = { id: 'activity:heytap-health:2026-12-26:', date: '2026-12-26', source: 'heytap-health', steps: 0, updatedAt: 1 };
    const local = { health: { dailyActivity: [row] } };
    for (const mode of ['merge','replace']) {
        assert.deepEqual(buildLocalRestoreSnapshot(local, {health: {}}, mode).health.dailyActivity, [row]);
        assert.deepEqual(buildLocalRestoreSnapshot({health:{}}, local, mode).health.dailyActivity, [row]);
    }
    const newer = { ...row, updatedAt: 2, steps: 100 };
    assert.deepEqual(buildLocalRestoreSnapshot(local, {health:{dailyActivity:[newer]}},'merge').health.dailyActivity, [newer]);
});
