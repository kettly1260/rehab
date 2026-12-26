import assert from 'node:assert/strict';
import test from 'node:test';
import {
    applyExternalHealthMerge,
    buildPluginPairingConfig,
    countLocalRecordsBySource,
    decodeBridgeHashPayload,
    encodeBridgeHashPayload,
    isCloudSyncConfigured,
    normalizeHealthBridgePrefs,
    parseExternalHealthText,
    planExternalHealthMerge,
    repairLegacyImportedExercises,
    summarizeHealthBridgeState
} from '../src/features/records/health-import-pure.js';

test('parses unified rehab-health-bridge-v1 JSON for both Zepp Life and HeyTap', () => {
    const raw = JSON.stringify({
        schema: 'rehab-health-bridge-v1',
        sourceApp: 'heytap-health',
        exportedAt: '2026-12-26T22:00:00+08:00',
        users: [{ userId: 'u1', name: '小明', heightCm: 176 }],
        weights: [{
            sourceId: 'heytap:w:101',
            date: '2026-12-26',
            time: '08:00:00',
            measuredAt: 1798243200000,
            weightKg: 68.4,
            bodyComposition: { bodyFatPct: 17.5, impedance: 500 }
        }],
        workouts: [{
            sourceId: 'heytap:e:1798246800000:1',
            date: '2026-12-26',
            startTimeMs: 1798246800000,
            durationMin: 30,
            caloriesKcal: 260,
            distanceMeters: 5000,
            sportType: 'run',
            sportName: '跑步',
            avgHeartRate: 148
        }]
    });
    const parsed = parseExternalHealthText(raw, 'heytap_rehab_bridge.json');
    assert.equal(parsed.sourceApp, 'heytap-health');
    assert.equal(parsed.sourceLabel, '欢太健康');
    assert.equal(parsed.weights.length, 1);
    assert.equal(parsed.weights[0].weight, 68.4);
    assert.equal(parsed.weights[0].bodyComposition.bodyFatPct, 17.5);
    assert.equal(parsed.workouts.length, 1);
});

test('parses Zepp Life CSV export with BOM', () => {
    const csv = '\uFEFFdatetime,date,time,timestamp_raw,weight_kg,body_fat_pct,impedance,user_id,user_name\n' +
        '2026-12-25 07:30:00,2026-12-25,07:30:00,1798155000,68.8,18.1,510,u1,测试用户\n';
    const parsed = parseExternalHealthText(csv, 'zepp_weight_20261225.csv');
    assert.equal(parsed.sourceApp, 'zepp-life');
    assert.equal(parsed.weights.length, 1);
    assert.equal(parsed.weights[0].weight, 68.8);
    assert.equal(parsed.weights[0].bodyComposition.impedance, 510);
});

test('encodes and decodes #bridge= base64url hash payloads with UTF-8', () => {
    const encoded = encodeBridgeHashPayload({
        schema: 'rehab-health-bridge-v1',
        sourceApp: 'zepp-life',
        weights: [{ sourceId: 'zepp:w:1', date: '2026-12-26', measuredAt: 1798243200000, weightKg: 68.2, userName: '中文名' }],
        workouts: []
    });
    const parsed = decodeBridgeHashPayload(`#bridge=${encoded}`);
    assert.ok(parsed);
    assert.equal(parsed.weights[0].userName, '中文名');
    assert.equal(parsed.weights[0].weight, 68.2);
});

test('deduplicates same source, enriches cross-source within 2min/0.05kg, and respects tombstones', () => {
    const db = {
        health: {
            weights: [
                {
                    id: 'w_existing',
                    date: '2026-12-26',
                    weight: 68.4,
                    measuredAt: 1798243200000,
                    source: 'mi-scale',
                    sourceId: 'mi-scale:1',
                    bodyComposition: { impedance: 500 },
                    deleted: false
                },
                {
                    id: 'w_deleted',
                    date: '2026-12-25',
                    weight: 69.0,
                    source: 'zepp-life',
                    sourceId: 'zepp:w:deleted',
                    deleted: true
                }
            ],
            exerciseLogs: /** @type {any[]} */ ([])
        }
    };
    const parsed = {
        sourceApp: 'heytap-health',
        sourceLabel: '欢太健康',
        users: [{ userId: 'u1', name: 'A' }, { userId: 'u2', name: 'B' }],
        weights: [
            {
                source: 'heytap-health',
                sourceId: 'heytap:w:near',
                date: '2026-12-26',
                measuredAt: 1798243260000,
                weight: 68.43,
                userId: 'u1',
                bodyComposition: { bodyFatPct: 17.6, muscleKg: 54.0 }
            },
            {
                source: 'zepp-life',
                sourceId: 'zepp:w:deleted',
                date: '2026-12-25',
                measuredAt: 1798156800000,
                weight: 69.0,
                userId: 'u1'
            },
            {
                source: 'heytap-health',
                sourceId: 'heytap:w:new',
                date: '2026-12-24',
                measuredAt: 1798070400000,
                weight: 68.9,
                userId: 'u1',
                heightCm: 175
            },
            {
                source: 'heytap-health',
                sourceId: 'heytap:w:other_user',
                date: '2026-12-24',
                measuredAt: 1798070400000,
                weight: 52.0,
                userId: 'u2'
            }
        ],
        workouts: [{
            source: 'heytap-health',
            sourceId: 'heytap:e:1',
            date: '2026-12-26',
            startTimeMs: 1798246800000,
            durationMin: 25,
            caloriesKcal: 210,
            distanceMeters: 4200,
            sportType: 'run',
            sportName: '跑步',
            avgHeartRate: 145
        }]
    };
    const plan = planExternalHealthMerge(db, parsed, { selectedUserId: 'u1', includeWorkouts: true, crossSourceDedup: true });
    assert.equal(plan.newWeights.length, 1);
    assert.equal(plan.enrichedWeights.length, 1);
    assert.equal(plan.tombstoneWeights, 1);
    assert.equal(plan.newWorkouts.length, 1);

    const summary = applyExternalHealthMerge(db, plan, 1798250000000);
    assert.equal(summary.addedWeights, 1);
    assert.equal(summary.enrichedWeights, 1);
    assert.equal(summary.addedWorkouts, 1);
    assert.equal(db.health.height, 175);
    assert.equal(db.health.exerciseLogs[0].type, 'run');
    assert.equal(db.health.exerciseLogs[0].customName, '跑步');
    assert.equal(db.health.exerciseLogs[0].minutes, 25);
    assert.equal(db.health.exerciseLogs[0].calories, 210);
    assert.deepEqual(countLocalRecordsBySource(db, 'heytap-health'), { weights: 1, workouts: 1 });
    assert.equal(db.health.weights.find(w => w.id === 'w_existing')?.bodyComposition?.bodyFatPct, 17.6);
    assert.equal(db.health.weights.find(w => w.id === 'w_existing')?.bodyComposition?.impedance, 500);

    // Second merge is idempotent
    const plan2 = planExternalHealthMerge(db, parsed, { selectedUserId: 'u1', includeWorkouts: true, crossSourceDedup: true });
    assert.equal(plan2.newWeights.length, 0);
    assert.equal(plan2.enrichedWeights.length, 0);
    assert.equal(plan2.newWorkouts.length, 0);
});

test('normalizes pure-local prefs and builds safe pairing config', () => {
    const prefs = normalizeHealthBridgePrefs({ mode: 'local-only', directMergeFromHash: true });
    assert.equal(prefs.mode, 'local-only');
    assert.equal(prefs.directMergeFromHash, true);

    const localPairing = buildPluginPairingConfig({ mode: 'none' }, 'https://kettly1260.github.io/rehab/');
    assert.equal(localPairing.autoSyncMode, 'local-notify');
    assert.equal(localPairing.cloudMode, 'none');

    const davNoSecret = buildPluginPairingConfig(
        { mode: 'webdav', dav: { url: 'https://dav.example.com', user: 'u', pass: 'secret', path: 'rehab' } },
        'https://kettly1260.github.io/rehab',
        false
    );
    assert.equal(davNoSecret.autoSyncMode, 'cloud-inbox');
    assert.equal(davNoSecret.dav.pass, undefined);
});

test('summarizes cloud inbox status accurately for empty, synced, error, and local-only modes', () => {
    assert.equal(isCloudSyncConfigured({ mode: 'webdav', solSyncSpace: 'isolated-v2' }), true);
    assert.equal(isCloudSyncConfigured({ mode: 'webdav', solSyncSpace: 'legacy-readonly' }), false);
    assert.equal(isCloudSyncConfigured({ mode: 'none', solSyncSpace: 'isolated-v2' }), false);

    const state = summarizeHealthBridgeState(
        {
            mode: 'auto',
            inboxCursors: {
                'zepp-life': { status: 'synced', checkedAt: 1798243200000, lastSyncedAt: 1798243200000, remoteWeights: 12, latestWeightKg: 68.4 },
                'heytap-health': { status: 'error', checkedAt: 1798243200000, lastError: 'HTTP 403' }
            }
        },
        { mode: 'webdav', solSyncSpace: 'isolated-v2' }
    );
    assert.equal(state.cloudReady, true);
    assert.equal(state.autoPullActive, true);
    assert.equal(state.sources[0].statusLabel, '已获取');
    assert.equal(state.sources[0].remoteWeights, 12);
    assert.equal(state.sources[1].statusLabel, '拉取失败');
    assert.equal(state.sources[1].lastError, 'HTTP 403');

    const localOnly = summarizeHealthBridgeState({ mode: 'local-only' }, { mode: 's3', solSyncSpace: 'isolated-v2' });
    assert.equal(localOnly.autoPullActive, false);
    assert.equal(localOnly.modeLabel, '纯本地 PWA');
});

test('repairs legacy cardio/0-min workouts on boot and on re-import idempotently', () => {
    const db = {
        health: {
            weights: [],
            exerciseLogs: /** @type {any[]} */ ([
                {
                    id: 'ex_legacy_1',
                    date: '2026-12-26',
                    type: 'cardio',
                    name: '室内跑步',
                    duration: 32,
                    distance: 0,
                    calories: 0,
                    source: 'heytap-health',
                    sourceId: 'heytap:e:old1',
                    note: '欢太健康',
                    deleted: false
                }
            ])
        }
    };
    const healed = repairLegacyImportedExercises(db, 1798300000000);
    assert.equal(healed, 1);
    assert.equal(db.health.exerciseLogs[0].type, 'run');
    assert.equal(db.health.exerciseLogs[0].customName, '室内跑步');
    assert.equal(db.health.exerciseLogs[0].minutes, 32);

    const parsed = {
        sourceApp: 'heytap-health',
        sourceLabel: '欢太健康',
        users: [],
        weights: [],
        workouts: [{
            source: 'heytap-health',
            sourceId: 'heytap:e:old1',
            date: '2026-12-26',
            startTimeMs: 1798246800000,
            durationMin: 32,
            caloriesKcal: 310,
            distanceMeters: 5100,
            sportType: 'run',
            sportName: '室内跑步',
            avgHeartRate: 152,
            maxHeartRate: 171
        }]
    };
    const plan = planExternalHealthMerge(db, parsed, { includeWorkouts: true });
    assert.equal(plan.newWorkouts.length, 0);
    assert.equal(plan.updatedWorkouts.length, 1);
    const summary = applyExternalHealthMerge(db, plan, 1798300100000);
    assert.equal(summary.updatedWorkouts, 1);
    assert.equal(db.health.exerciseLogs[0].calories, 310);
    assert.equal(db.health.exerciseLogs[0].distance, 5.1);
    assert.equal(db.health.exerciseLogs[0].note, '欢太健康');
    assert.equal(db.health.exerciseLogs[0].importedMetrics.avgHeartRate, 152);

    const plan2 = planExternalHealthMerge(db, parsed, { includeWorkouts: true });
    assert.equal(plan2.newWorkouts.length, 0);
    assert.equal(plan2.updatedWorkouts.length, 0);
});

test('same-source workout refresh preserves user notes, repairs missing fields and never resurrects tombstones', () => {
    const source = 'heytap-health';
    const note = '  用户手写备注：髋部感受，心率仅作参考\n下一行  ';
    const workout = { source, sourceId: 'heytap:e:walk', date: '2026-12-26',
        sportType: 'walk', sportName: '步行', durationMin: 30, distanceMeters: 5100,
        caloriesKcal: 140, avgHeartRate: 103, maxHeartRate: 120 };
    const legacy = { ...workout, sourceId: 'heytap:e:legacy' };
    const deleted = { ...workout, sourceId: 'heytap:e:deleted' };
    const db = { health: { weights: [], exerciseLogs: /** @type {any[]} */ ([
        { id: 'walk', source, sourceId: workout.sourceId, type: 'walk', customName: '用户名称', name: '用户名称',
            minutes: 15, duration: 15, distance: 2, calories: 100, note, updatedAt: 1 },
        { id: 'legacy', source, sourceId: legacy.sourceId, type: 'cardio', duration: 25, note: '旧记录手写', updatedAt: 1 },
        { id: 'deleted', source, sourceId: deleted.sourceId, type: 'walk', deleted: true, note: '删除记录', updatedAt: 1 }
    ]) } };
    const parsed = { sourceApp: source, sourceLabel: '欢太健康', users: [], weights: [], workouts: [workout, legacy, deleted] };
    const plan = planExternalHealthMerge(db, parsed);
    assert.equal(plan.newWorkouts.length, 0);
    assert.equal(plan.updatedWorkouts.length, 2);
    applyExternalHealthMerge(db, plan, 2);
    const [row, old, tomb] = db.health.exerciseLogs;
    assert.equal(row.note, note);
    assert.equal(row.customName, '用户名称');
    assert.equal(row.minutes, 15);
    assert.equal(row.distance, 2);
    assert.equal(row.calories, 100);
    assert.deepEqual(row.importedMetrics, { sourceLabel: '欢太健康', avgHeartRate: 103, maxHeartRate: 120 });
    assert.equal(old.note, '旧记录手写');
    assert.equal(old.type, 'walk');
    assert.equal(old.importedMetrics.avgHeartRate, 103);
    assert.equal(tomb.deleted, true);
    assert.equal(tomb.note, '删除记录');
    assert.equal(tomb.updatedAt, 1);
    const before = JSON.stringify(db);
    const repeat = planExternalHealthMerge(db, parsed);
    assert.equal(repeat.updatedWorkouts.length, 0);
    applyExternalHealthMerge(db, repeat, 3);
    assert.equal(JSON.stringify(db), before);
    const refreshed = { ...parsed, workouts: [{ ...workout, avgHeartRate: 111, maxHeartRate: 0 }] };
    applyExternalHealthMerge(db, planExternalHealthMerge(db, refreshed), 4);
    assert.equal(row.note, note);
    assert.equal(row.importedMetrics.avgHeartRate, 111);
    assert.equal(row.importedMetrics.maxHeartRate, 120);
    assert.equal(db.health.exerciseLogs.length, 3);
});
