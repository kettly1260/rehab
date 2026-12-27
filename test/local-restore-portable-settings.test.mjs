import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalRestoreSnapshot } from '../storage/local-restore-merge.js';

function fixture(side = 'local') {
    const local = side === 'local';
    return {
        schemaVersion: 3, deviceId: side + '-device',
        cfg: { s3: { secret: side + '-secret' } },
        syncMeta: { pendingQueue: [side] },
        libraryView: local ? 'routines' : 'actions',
        libraryFilterTag: side + '-tag', prescriptionActionSearch: side + '-search',
        voice: { priority: local ? 'local-only' : 'online-first', engines: [{ url: side + '-voice' }] },
        aiProfiles: [{ id: side + '-provider', apiKey: side + '-apiKey' }],
        aiCipher: { payload: side + '-cipher' }, encryptedAi: side + '-encrypted',
        aiActiveId: side + '-provider', aiTaskRoutes: { task: side + '-provider' },
        aiSearchConfig: { searchProviders: [{ id: side + '-search-provider' }] },
        aiTrash: [{ id: side + '-discarded' }],
        aiTemplates: [{ id: side + '-tmpl', name: side, scenario: 'custom', system: 'synthetic', user: side + '-prompt', vars: [] }],
        aiTemplateActiveId: side + '-tmpl', aiPromptPrefs: { coach: { style: side } },
        aiRetryMode: local ? 'versioned' : 'replace',
        planPrefs: { stage: local ? 'unset' : 'maintenance' }, rehabPolicy: { maxPhases: local ? 4 : 3 },
        rate: local ? 1.1 : 1.4,
        cardio: { weight: local ? 70 : 75, target: local ? 30 : 45, type: local ? 'walk' : 'cycling' },
        weeklyPlan: { monday: [side + '-item'] },
        planAdjustmentPrefs: { shortTermRejects: [], longTermPrefs: [side] },
        prefs: {
            haptics: !local, experiments: { miScaleBle: local }, futurePreference: side,
            plan: { stage: local ? 'unset' : 'maintenance', equipment: local ? [] : ['barbell'] },
            healthBridge: {
                mode: local ? 'local-only' : 'cloud-inbox', includeWorkouts: !local,
                autoPullInbox: !local, crossSourceDedup: local,
                directMergeFromHash: !local, inboxCursors: { zepp: { etag: side + '-etag' } },
                futureBridgePreference: side
            }
        },
        health: {
            goalType: local ? 'loss' : 'gain', weeklyGoalSessions: local ? 2 : 5,
            dayCutoffHour: local ? 4 : 6, dietInputMode: local ? 'manual' : 'ai',
            height: local ? 170 : 180, primaryMuscleGroup: local ? '背' : '胸', profile: { id: side + '-profile', age: local ? 32 : 35, updatedAt: local ? 10 : 11 },
            bodyPlan: { id: side + '-plan', updatedAt: local ? 10 : 11 },
            weights: [{ id: side + '-weight', weight: local ? 70 : 75, note: side + '-note' }]
        }
    };
}

test('replace restores only permitted portable settings and preserves receiving device/credential/consent state', () => {
    const before = fixture(), incoming = fixture('archive');
    const beforeCopy = structuredClone(before), incomingCopy = structuredClone(incoming);
    const next = buildLocalRestoreSnapshot(before, incoming, 'replace');
    for (const key of ['deviceId', 'cfg', 'syncMeta', 'libraryView', 'libraryFilterTag', 'prescriptionActionSearch',
        'voice', 'aiProfiles', 'aiActiveId', 'aiTaskRoutes', 'aiSearchConfig', 'aiTrash', 'aiCipher', 'encryptedAi'])
        assert.deepEqual(next[key], before[key], key);
    for (const key of ['rate', 'cardio', 'weeklyPlan', 'planAdjustmentPrefs', 'planPrefs', 'rehabPolicy', 'aiTemplates', 'aiTemplateActiveId', 'aiPromptPrefs', 'aiRetryMode'])
        assert.deepEqual(next[key], incoming[key], key);
    for (const key of ['goalType', 'weeklyGoalSessions', 'dayCutoffHour', 'dietInputMode', 'height', 'primaryMuscleGroup', 'profile', 'bodyPlan'])
        assert.deepEqual(next.health[key], incoming.health[key], key);
    for (const key of ['haptics', 'plan']) assert.deepEqual(next.prefs[key], incoming.prefs[key], key);
    for (const key of ['experiments', 'futurePreference']) assert.deepEqual(next.prefs[key], before.prefs[key], key);
    for (const key of ['mode', 'includeWorkouts', 'autoPullInbox', 'crossSourceDedup'])
        assert.deepEqual(next.prefs.healthBridge[key], incoming.prefs.healthBridge[key], key);
    for (const key of ['directMergeFromHash', 'inboxCursors', 'futureBridgePreference'])
        assert.deepEqual(next.prefs.healthBridge[key], before.prefs.healthBridge[key], key);
    assert.deepEqual(next.health.weights, incoming.health.weights);
    assert.deepEqual(before, beforeCopy); assert.deepEqual(incoming, incomingCopy);
});

test('merge retains populated local settings without timestamps; pre-existing dated health object still chooses newer', () => {
    const before = fixture(), incoming = fixture('archive');
    const result = buildLocalRestoreSnapshot(before, incoming, 'merge');
    for (const key of ['rate', 'cardio', 'weeklyPlan', 'planAdjustmentPrefs', 'planPrefs', 'rehabPolicy', 'aiTemplates', 'aiTemplateActiveId', 'aiPromptPrefs', 'aiRetryMode']) assert.deepEqual(result[key], before[key], key);
    for (const key of ['goalType', 'weeklyGoalSessions', 'dayCutoffHour', 'dietInputMode', 'height', 'primaryMuscleGroup'])
        assert.deepEqual(result.health[key], before.health[key], key);
    assert.deepEqual(result.prefs, before.prefs);
    assert.deepEqual(result.health.profile, incoming.health.profile);
    assert.deepEqual(result.health.bodyPlan, incoming.health.bodyPlan);
    assert.deepEqual(result.health.weights.map(x => x.id), ['local-weight', 'archive-weight']);
});

test('merge fills absent portable settings and replace of old archive does not clear absent settings', () => {
    const before = fixture(), incoming = fixture('archive');
    const empty = { prefs: { healthBridge: { inboxCursors: { local: {} }, directMergeFromHash: true } }, health: {} };
    const merged = buildLocalRestoreSnapshot(empty, incoming, 'merge');
    assert.equal(merged.rate, incoming.rate); assert.equal(merged.health.height, incoming.health.height);
    assert.equal(merged.prefs.haptics, incoming.prefs.haptics);
    assert.equal(merged.prefs.healthBridge.includeWorkouts, incoming.prefs.healthBridge.includeWorkouts);
    assert.equal(merged.prefs.healthBridge.directMergeFromHash, true);
    assert.deepEqual(merged.prefs.healthBridge.inboxCursors, empty.prefs.healthBridge.inboxCursors);
    const old = { health: { weights: [] }, history: [] };
    const replaced = buildLocalRestoreSnapshot(before, old, 'replace');
    for (const key of ['rate', 'cardio', 'weeklyPlan', 'planAdjustmentPrefs', 'planPrefs', 'rehabPolicy', 'aiTemplates', 'aiTemplateActiveId', 'aiPromptPrefs', 'aiRetryMode', 'prefs']) assert.deepEqual(replaced[key], before[key], key);
    for (const key of ['goalType', 'weeklyGoalSessions', 'dayCutoffHour', 'dietInputMode', 'height', 'primaryMuscleGroup', 'profile', 'bodyPlan'])
        assert.deepEqual(replaced.health[key], before.health[key], key);
});


test('raw incoming portable settings are validated before secret stripping or local mutation', () => {
    for (const edit of [
        db => { db.prefs.plan.apiKey = 'SYNTHETIC-CREDENTIAL'; },
        db => { db.aiTemplates[0].user = 'https://fixture.invalid/?token=SYNTHETIC-CREDENTIAL'; },
        db => { db.health.bodyPlan.credentials = { secret: 'SYNTHETIC-CREDENTIAL' }; }
    ]) {
        const local = fixture(), incoming = fixture('archive'), original = structuredClone(local);
        edit(incoming);
        for (const mode of ['merge', 'replace']) {
            assert.throws(() => buildLocalRestoreSnapshot(local, incoming, mode), error => {
                assert.doesNotMatch(String(error), /SYNTHETIC-CREDENTIAL/);
                return true;
            });
            assert.deepEqual(local, original);
        }
    }
});


test('legacy plan alias remains a local choice in merge, but a replacement archive can restore its plan', () => {
    const local = { prefs: { rehab: { stage: 'post_op' }, haptics: false }, health: {} };
    const archive = { prefs: { plan: { stage: 'maintenance' } }, health: {} };
    const merged = buildLocalRestoreSnapshot(local, archive, 'merge');
    assert.deepEqual(merged.prefs.rehab, local.prefs.rehab);
    assert.equal(merged.prefs.plan, undefined);
    const replaced = buildLocalRestoreSnapshot(local, archive, 'replace');
    assert.deepEqual(replaced.prefs.plan, archive.prefs.plan);
    const legacyArchive = { prefs: { rehab: { stage: 'chronic' } }, health: {} };
    assert.deepEqual(buildLocalRestoreSnapshot({}, legacyArchive, 'replace').prefs.plan, legacyArchive.prefs.rehab);
});
