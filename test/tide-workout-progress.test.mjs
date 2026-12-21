import assert from 'node:assert/strict';
import test from 'node:test';
import { dialOffset } from '../src/features/workout/tide-progress.js';

test('Tide dial reads the real timer, rolls the arc to the next phase and honours amended rest', () => {
    const session = {
        cursor: 0,
        phases: [
            { phaseId: 'hold-a', kind: 'work', completion: 'timer', durationSec: 7 },
            { phaseId: 'rest-a', kind: 'set-rest', completion: 'timer', durationSec: 4 },
            { phaseId: 'hold-b', kind: 'work', completion: 'timer', durationSec: 9 },
            { phaseId: 'manual', kind: 'work', completion: 'user', durationSec: 0 }
        ],
        events: [
            { phaseId: 'old-rest', type: 'rest-adjusted', beforeSec: 4, afterSec: 14 },
            { phaseId: 'hold-a', type: 'phase-completed', beforeSec: 7, afterSec: 0 }
        ]
    };
    const host = { trainingRuntime: { getSession: () => session } };
    assert.equal(dialOffset(host, '7'), '0');
    assert.equal(dialOffset(host, '5'), '29');
    session.cursor = 1;
    assert.equal(dialOffset(host, '4'), '0');
    session.events.push({ phaseId: 'rest-a', type: 'rest-adjusted', beforeSec: 3, afterSec: 8 });
    assert.equal(dialOffset(host, '8'), '11', 'Rest extends only by the actual 5-second edit');
    session.cursor = 2;
    assert.equal(dialOffset(host, '9'), '0');
    session.cursor = 3;
    assert.equal(dialOffset(host, '2/10'), '100');
});

test('Tide cardio ring has no false fraction without an explicit real target', () => {
    const cardio = { isRunning: true, seconds: 9 };
    assert.equal(dialOffset({ cardio }, '00:09'), '100');
    assert.equal(dialOffset({ cardio, data: { db: { cardio: { target: 1 } } } }, '00:09'), '85');
});
