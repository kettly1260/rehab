import test from 'node:test';
import assert from 'node:assert/strict';
import {
    mergeIncremental,
    computeRetryDelay,
    isRetryableError,
    buildS3ObjectKey,
    hasMeaningfulHealthProfile,
    mergeHealthProfileRecord,
    prepareRemoteSnapshotDb,
    backupCounts,
    countSnapshotItems,
    compareSnapshotCountDrop,
    hasRemoteSourceData,
    shouldSkipRemoteReadSource
} from '../sync-pure.js';

test('mergeIncremental applies LWW by updatedAt', () => {
    const local = [{ id: 'a', value: 1, updatedAt: 10 }, { id: 'b', value: 2, updatedAt: 20 }];
    const remote = [{ id: 'a', value: 3, updatedAt: 30 }, { id: 'c', value: 4, updatedAt: 5 }];
    const merged = mergeIncremental(local, remote);
    assert.deepEqual(merged.find(x => x.id === 'a')?.value, 3);
    assert.deepEqual(merged.find(x => x.id === 'b')?.value, 2);
    assert.deepEqual(merged.find(x => x.id === 'c')?.value, 4);
});

test('mergeIncremental keeps tombstones by LWW', () => {
    const merged = mergeIncremental([{ id: 'a', updatedAt: 10, deleted: false }], [{ id: 'a', updatedAt: 20, deletedAt: 20, deleted: true }]);
    assert.equal(merged[0].deleted, true);
    assert.equal(merged[0].deletedAt, 20);
});

test('retry helpers classify delays and errors', () => {
    assert.ok(computeRetryDelay(1) >= 800);
    assert.equal(isRetryableError({ status: 429 }), true);
    assert.equal(isRetryableError({ status: 503 }), true);
    assert.equal(isRetryableError({ status: 404 }), false);
    assert.equal(isRetryableError(new Error('Failed to fetch')), true);
});

test('buildS3ObjectKey scopes sync and backup files under rehab prefix', () => {
    assert.equal(buildS3ObjectKey('rehab_pro_data.json'), 'rehab/rehab_pro_data.json');
    assert.equal(buildS3ObjectKey('manifest.json'), 'rehab/manifest.json');
    assert.equal(buildS3ObjectKey('incremental/actions/1.json'), 'rehab/incremental/actions/1.json');
    assert.equal(buildS3ObjectKey('backup/2026/05/25/a.json.gz'), 'rehab/backup/2026/05/25/a.json.gz');
});

test('buildS3ObjectKey does not duplicate existing rehab prefix', () => {
    assert.equal(buildS3ObjectKey('/rehab/manifest.json'), 'rehab/manifest.json');
    assert.equal(buildS3ObjectKey('manifest.json', '/rehab/'), 'rehab/manifest.json');
});

test('S3 source policy treats prefixed data as primary over legacy root', () => {
    assert.equal(hasRemoteSourceData({}, { entities: {} }), false);
    assert.equal(hasRemoteSourceData({ schemaVersion: 3 }, { entities: {} }), true);
    assert.equal(hasRemoteSourceData(null, { lastIncrementalTs: 1000, entities: {} }), true);
    assert.equal(shouldSkipRemoteReadSource('s3', 's3:root', true), true);
    assert.equal(shouldSkipRemoteReadSource('s3', 's3:root', false), false);
    assert.equal(shouldSkipRemoteReadSource('webdav', 's3:root', true), false);
});

test('snapshot count safety detects local snapshots much smaller than remote', () => {
    const localCounts = countSnapshotItems({
        actions: [{ id: 'new-action' }],
        routines: [],
        history: [],
        health: { weights: [], foodLogs: [], exerciseLogs: [], aiAdviceChat: [] }
    });
    const remoteCounts = countSnapshotItems({
        itemCounts: {
            actions: 10,
            routines: 3,
            history: 20,
            food: 0,
            exercise: 0,
            weight: 2,
            advice: 0
        }
    });
    const warns = compareSnapshotCountDrop(localCounts, remoteCounts, 0.5);

    assert.deepEqual(warns.map(item => item.entity).sort(), ['actions', 'history', 'routines', 'weight']);
});

test('health profile merge keeps meaningful profile over newer empty default', () => {
    const realProfile = {
        id: 'profile',
        updatedAt: 100,
        gender: 'male',
        age: 38,
        conditions: [{ label: '膝伤' }],
        allergies: [],
        preferences: { equipment: ['弹力带'], sports: [] },
        vitals: { restingHR: 62 }
    };
    const emptyDefault = {
        id: 'profile',
        updatedAt: 200,
        gender: 'male',
        age: null,
        conditions: [],
        allergies: [],
        preferences: { equipment: [], sports: [] },
        vitals: { restingHR: null }
    };

    assert.equal(hasMeaningfulHealthProfile(realProfile), true);
    assert.equal(hasMeaningfulHealthProfile(emptyDefault), false);
    assert.equal(mergeHealthProfileRecord(realProfile, emptyDefault), realProfile);
});

test('health profile with only exam results is meaningful', () => {
    const profile = {
        id: 'profile',
        gender: 'male',
        age: null,
        conditions: [],
        examResults: [{ item: 'MRI', result: '左膝半月板后角损伤', bodyPart: '膝' }],
        allergies: [],
        preferences: { equipment: [], sports: [] },
        vitals: { restingHR: null }
    };

    assert.equal(hasMeaningfulHealthProfile(profile), true);
});

test('health profile merge uses LWW when both profiles have content', () => {
    const oldProfile = { id: 'profile', updatedAt: 100, age: 30 };
    const newProfile = { id: 'profile', updatedAt: 200, age: 31 };
    assert.equal(mergeHealthProfileRecord(oldProfile, newProfile), newProfile);
});

test('prepareRemoteSnapshotDb omits auth headers but preserves ordinary voice engine configuration', () => {
    const db = {
        voice: {
            priority: 'online-first',
            cache: true,
            timeoutMs: 4000,
            engines: [{
                id: 'legado-1',
                name: 'Private TTS',
                url: 'https://tts.example/speak?text={{javaEncode(speakText)}}',
                header: { Authorization: 'Bearer token' }
            }]
        }
    };
    const snapshot = prepareRemoteSnapshotDb(db);
    assert.equal(snapshot.voice,undefined);
    assert.equal(db.voice.engines[0].header.Authorization, 'Bearer token');
    const {header,...safeEngine}=structuredClone(db.voice.engines[0]);
    const safe={...db,voice:{...db.voice,engines:[safeEngine]}};
    safe.voice.engines[0].url+='&token=AUTHORIZED_URL';
    assert.deepEqual(prepareRemoteSnapshotDb(safe).voice,safe.voice);
});

test('publishing a snapshot never copies a device’s sync queue and cursors', () => {
    const db = { history: [{ id: 'kept' }], syncMeta: { etags: { manifest: '"old"' }, pendingQueue: [{}] } };
    assert.deepEqual(prepareRemoteSnapshotDb(db), { history: [{ id: 'kept' }] });
    assert.equal(db.syncMeta.pendingQueue.length, 1);
});

test('backupCounts summarizes core restore preview entities', () => {
    const counts = backupCounts({
        actions: [{ id: 'a' }],
        routines: [{ id: 'r' }],
        history: [{ id: 'h' }, { id: 'h2' }],
        dailyPlans: [{ id: 'p' }],
        health: {
            foodLogs: [{ id: 'f' }],
            exerciseLogs: [{ id: 'e' }],
            weights: [{ id: 'w' }],
            rehabWeekly: [{ id: 'rw' }],
            prescriptionActions: [{ id: 'pa' }],
            aiAdviceChat: [{ id: 'm' }]
        }
    });
    assert.deepEqual(counts, {
        actions: 1,
        routines: 1,
        history: 2,
        dailyPlans: 1,
        workoutDrafts: 0,
        food: 1,
        exercise: 1,
        weight: 1,
        rehabWeekly: 1,
        prescriptionActions: 1,
        advice: 1,
        aiInsightCache: 0
    });
    assert.equal(backupCounts({ workoutDrafts: [{ id: 'draft-free' }] }).workoutDrafts, 1);
});

test('daily entity merges source-specific rows without adding totals, preserving missing fields from older observations', async () => {
    const { mergeDailyActivityLists } = await import('../sync-pure.js');
    const old = { id:'activity:heytap-health:2026-12-26:', steps: 100, floors: 0, updatedAt: 30, observedAt: 10 };
    const newer = { id:old.id, steps: 20, updatedAt: 20, observedAt: 20 };
    const other = { id:'activity:zepp-life:2026-12-26:', steps: 22, updatedAt: 15 };
    const merged = mergeDailyActivityLists([old], [newer,other]);
    assert.equal(merged.length,2);
    assert.equal(merged[0].steps,20);
    assert.equal(merged[0].floors,0);
    assert.equal(mergeDailyActivityLists([newer],[old])[0].steps,20);
});

test('daily sync never uses ingestion time to let undated snapshot overwrite dated source totals', async () => {
    const {mergeDailyActivityLists}=await import('../sync-pure.js');
    const dated={id:'heytap',steps:100,observedAt:20,updatedAt:30};
    const undated={id:'heytap',steps:10,floors:0,observedAt:0,updatedAt:100};
    for (const [a,b] of [[dated,undated],[undated,dated]]) {
        const merged = mergeDailyActivityLists([a],[b])[0];
        assert.equal(merged.steps,100);
        assert.equal(merged.floors,0);
    }
});

test('daily sync never resurrects a tombstone, and selects between tombstones deterministically', async () => {
    const {mergeDailyActivityLists}=await import('../sync-pure.js');
    const t1={id:'same',deleted:true,updatedAt:1}, t2={id:'same',deleted:true,updatedAt:2};
    const live={id:'same',steps:40,observedAt:2000,updatedAt:3000};
    assert.deepEqual(mergeDailyActivityLists([live],[t1]),[t1]);
    assert.deepEqual(mergeDailyActivityLists([t1],[live]),[t1]);
    assert.deepEqual(mergeDailyActivityLists([t1],[t2]),[t2]);
    assert.deepEqual(mergeDailyActivityLists([t2],[t1]),[t2]);
});
