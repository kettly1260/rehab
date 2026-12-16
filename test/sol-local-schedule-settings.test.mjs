import assert from 'node:assert/strict';
import test from 'node:test';
import {
    readTrainingScheduleSettings, saveTrainingScheduleSettings, TRAINING_SCHEDULE_SETTINGS_KEY
} from '../src/features/profile/training-schedule-settings.js';

function fixture() {
    const values = new Map([['legacy-weekly-kpi', '5']]);
    return {
        values,
        storage: {
            getItem: (key) => values.get(key) ?? null,
            setItem: (key, value) => values.set(key, value)
        }
    };
}

/** @type {Pick<LockManager, 'request'>} */
const lock = { request: (_name, callback) => Promise.resolve().then(() => callback(null)) };
const draft = () => ({
    goals: [{ id: 'strength', state: /** @type {const} */ ('active') }, { id: 'cardio', state: /** @type {const} */ ('paused') }],
    availability: [{ date: '2028-02-29', minutes: 0 }, { date: '2028-03-01', rest: /** @type {const} */ (true) }]
});

test('Sol device settings load as unset without writes, and confirmed values reopen exactly', async () => {
    const { storage, values } = fixture();
    assert.deepEqual(readTrainingScheduleSettings(storage), { state: 'unset', settings: null, revision: 0 });
    assert.equal(values.size, 1);
    const chosen = draft();
    const saved = await saveTrainingScheduleSettings(storage, lock, 0, chosen);
    assert.equal(saved.ok, true);
    const freshReader = { ...storage };
    assert.deepEqual(readTrainingScheduleSettings(freshReader), {
        state: 'ready', settings: { version: 1, revision: 1, ...chosen }, revision: 1
    });
    assert.equal(values.get('legacy-weekly-kpi'), '5');
});

test('Sol device settings reject invalid date, duplicates, surplus fields and invalid minutes', async () => {
    const { storage, values } = fixture();
    for (const invalid of [
        { ...draft(), availability: [{ date: '2027-02-29', minutes: 10 }] },
        { ...draft(), availability: [{ date: '2028-02-29', minutes: -1 }] },
        { ...draft(), availability: [{ date: '2028-02-29', minutes: 1441 }] },
        { ...draft(), availability: [{ date: '2028-02-29' }] },
        { ...draft(), goals: [draft().goals[0], draft().goals[0]] },
        { ...draft(), token: 'synthetic-extra-field' }
    ]) {
        assert.deepEqual(await saveTrainingScheduleSettings(storage, lock, 0, invalid), { ok: false, reason: 'invalid_draft' });
    }
    assert.equal(values.size, 1);
});

test('Sol device settings under the same lock reject stale confirmations and snapshot queued drafts', async () => {
    const { storage } = fixture();
    const a = draft();
    const b = draft();
    b.availability[0].minutes = 10;
    const first = saveTrainingScheduleSettings(storage, lock, 0, a);
    const second = saveTrainingScheduleSettings(storage, lock, 0, b);
    a.availability[0].minutes = 30;
    assert.equal((await first).ok, true);
    assert.deepEqual(await second, { ok: false, reason: 'stale_revision' });
    assert.equal(readTrainingScheduleSettings(storage).settings?.availability[0].minutes, 0);
    assert.deepEqual(await saveTrainingScheduleSettings(storage, null, 1, b), { ok: false, reason: 'lock_unavailable' });
    assert.equal(readTrainingScheduleSettings(storage).revision, 1);
});

test('Sol device settings leave corrupt, newer or unwritable data untouched', async () => {
    const { storage, values } = fixture();
    for (const raw of ['{', JSON.stringify({ ...draft(), version: 2, revision: 1 })]) {
        storage.setItem(TRAINING_SCHEDULE_SETTINGS_KEY, raw);
        assert.equal(readTrainingScheduleSettings(storage).state, 'invalid');
        assert.deepEqual(await saveTrainingScheduleSettings(storage, lock, 0, draft()), { ok: false, reason: 'unreadable_settings' });
        assert.equal(values.get(TRAINING_SCHEDULE_SETTINGS_KEY), raw);
    }
    values.delete(TRAINING_SCHEDULE_SETTINGS_KEY);
    const full = { ...storage, setItem() { throw new Error('quota'); } };
    assert.deepEqual(await saveTrainingScheduleSettings(full, lock, 0, draft()), { ok: false, reason: 'storage_unavailable' });
    assert.equal(readTrainingScheduleSettings(storage).state, 'unset');
});
