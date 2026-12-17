// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyLocalBackup } from '../storage/local-backup-restore.js';

const file = { name: 'synthetic.json' };

function idleHost() {
    return {
        data: { _readyState: 'ready', _storageMode: 'idb', _dbWriteBlocked: false },
        storageIdb: { open: () => assert.fail('Restore unexpectedly reached storage') }
    };
}

const cannotRead = { readBackupFileText: () => assert.fail('Blocked restore read the backup') };
const run = { runId: 'synthetic-run' };
const lease = { ...run, tabId: 'self', epoch: 42 };

function runtimeHost({ session = run, owned = true, shared = lease, expired = false, persistedEpoch = 42, finalized = false } = {}) {
    return {
        ...idleHost(),
        trainingRuntime: { getSession: () => session, isFinalized: () => finalized },
        workoutTabLock: {
            hasOwnership: () => owned,
            getState: () => ({ lock: lease, persistedEpoch }),
            readTabLock: () => shared,
            isLockExpired: () => expired
        }
    };
}

async function reachesBackupRead(host) {
    const sentinel = new Error('Backup read reached');
    await assert.rejects(
        applyLocalBackup({ readBackupFileText: () => { throw sentinel; } }, file, 'merge', host),
        error => error === sentinel
    );
}

test('stale IDs, plan context, and detached, expired, superseded or finalized sessions do not block reading the backup', async () => {
    for (const options of [
        { owned: false }, { shared: null }, { shared: { ...lease, runId: 'other' } },
        { shared: { ...lease, epoch: 43 } }, { expired: true }, { persistedEpoch: 43 },
        { session: { ...run, finalized: true } }, { finalized: true }
    ]) {
        const host = runtimeHost(options);
        const planContext = { kind: 'old-plan' };
        host.workout = { _legacyRunId: 'old-legacy-run' };
        host.data.activeRun = planContext;
        await reachesBackupRead(host);
        assert.equal(host.workout._legacyRunId, 'old-legacy-run');
        assert.equal(host.data.activeRun, planContext);
        assert.equal(host.data._dbWriteBlocked, false);
    }
});

test('live or paused, starting or saving workouts and fresh same/foreign-tab leases block restore', async () => {
    for (const host of [
        runtimeHost(),
        { ...idleHost(), workout: { isPlaying: true, isPaused: true } },
        { ...idleHost(), workout: { _isStarting: true } },
        { ...idleHost(), workout: { _isFinishing: true } },
        { ...idleHost(), cardio: { isRunning: true, isPaused: true } },
        { ...idleHost(), cardio: { _isStarting: true } },
        { ...idleHost(), cardio: { _isSavingEdit: true } },
        { ...idleHost(), workoutTabLock: { getActiveForeignLock: () => ({ ...lease, tabId: 'other' }) } }
    ]) await assert.rejects(applyLocalBackup(cannotRead, file, 'merge', host), { code: 'RESTORE_TRAINING_ACTIVE' });
});

test('sync and condition probes block restoration with a sync-specific error', async () => {
    for (const sync of [{ _activeTarget: 'test-target' }, { _probePath: 'sol-probe-test.json' }]) {
        const host = { ...idleHost(), sync };
        await assert.rejects(applyLocalBackup(cannotRead, file, 'merge', host), { code: 'RESTORE_SYNC_ACTIVE' });
    }
});

test('cold Profile loads only the lease dependency and detects an already active foreign tab', async () => {
    const host = idleHost();
    host.loadAppScript = async name => {
        assert.equal(name, 'workout-tab-lock');
        host.workoutTabLock = { getActiveForeignLock: () => ({ ...lease, tabId: 'other' }) };
    };
    await assert.rejects(applyLocalBackup(cannotRead, file, 'merge', host), { code: 'RESTORE_TRAINING_ACTIVE' });
});

test('an existing or newly raised write fence is distinguished from training or syncing and left intact', async () => {
    const host = idleHost();
    host.data._dbWriteBlocked = true;
    await assert.rejects(applyLocalBackup(cannotRead, file, 'merge', host), { code: 'RESTORE_STALE_TAB' });
    assert.equal(host.data._dbWriteBlocked, true);

    host.data._dbWriteBlocked = false;
    const owner = {
        readBackupFileText: async () => '{}',
        validateBackupText: async () => ({ db: {}, plan: {} })
    };
    host.data.flush = async () => { host.data._dbWriteBlocked = true; };
    await assert.rejects(applyLocalBackup(owner, file, 'merge', host), { code: 'RESTORE_STALE_TAB' });
    assert.equal(host.data._dbWriteBlocked, true);

    host.data._dbWriteBlocked = false;
    host.data.flush = async () => { host.sync = { _activeTarget: 'test-target' }; };
    await assert.rejects(applyLocalBackup(owner, file, 'merge', host), { code: 'RESTORE_SYNC_ACTIVE' });
    assert.equal(host.data._dbWriteBlocked, false);
});
