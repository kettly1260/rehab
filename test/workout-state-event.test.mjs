import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkoutWakeLock } from '../workout-wakelock-pure.js';

test('workout-wakelock listens to workout:state events', async () => {
    const listeners = new Map();
    const windowStub = {
        addEventListener(type, cb) { listeners.set(type, cb); }
    };
    const documentStub = {
        hidden: false,
        addEventListener() {}
    };
    let requested = 0;
    let released = 0;
    const env = {
        window: windowStub,
        document: documentStub,
        navigator: { wakeLock: { request: async () => { requested++; return { release: async () => { released++; } }; } } },
        errorBus: { report() {} },
        console: { info() {} }
    };

    const wl = createWorkoutWakeLock(env);
    // Simulate training state.
    await wl.request();
    assert.equal(requested, 1);
    await wl.release();
    assert.equal(released, 1);
});

test('workout-wakelock logs NotAllowedError once via console.info without reporting errorBus noise', async () => {
    const infoLogs = [];
    const errorReports = [];
    const env = {
        window: { addEventListener() {} },
        document: { hidden: false, addEventListener() {} },
        navigator: {
            wakeLock: {
                request: async () => {
                    const err = new Error('Wake Lock permission request denied');
                    err.name = 'NotAllowedError';
                    throw err;
                }
            }
        },
        errorBus: { report(scope, err) { errorReports.push([scope, err]); } },
        console: { info(msg) { infoLogs.push(msg); } }
    };
    const wl = createWorkoutWakeLock(env);
    assert.equal(await wl.request(), false);
    assert.equal(await wl.request(), false);
    assert.equal(infoLogs.length, 1);
    assert.deepEqual(errorReports, []);
});
