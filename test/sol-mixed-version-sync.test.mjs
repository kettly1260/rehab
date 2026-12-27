import * as fieldPolicy from '../storage/sync-field-policy-pure.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { TextEncoder } from 'node:util';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';

// Use the actual pre-Sol writer, so the simulated old client does not gain
// any knowledge of the proposed namespace. Only remote I/O is substituted.
const OLD_SYNC = execFileSync('git', ['show', '15fb6dc:sync.js'], { cwd: new URL('../', import.meta.url), encoding: 'utf8' });
const SETTINGS = 'settings-v1/events/';
const copy = value => structuredClone(value);
const NOW = Date.UTC(2026, 11, 16, 13);
class FixtureDate extends Date {
    constructor(...args) { super(NOW); if (args.length) return Reflect.construct(Date, args, new.target); }
    static now() { return NOW; }
}

function oldClient(remote, actions, mode = 's3') {
    const data = {
        SCHEMA_VERSION: 3,
        cfg: { mode },
        db: {
            syncMeta: { lastArchiveDate: '2026-12-16' }, actions, routines: [], history: [],
            health: { weeklyGoalSessions: 2 }
        },
        async flush() {}, save() {}, touchRecord() {}
    };
    const sandbox = {
        data,
        window: { syncPure: { ...fieldPolicy }, syncUi: { setStatus() {} } },
        crypto: webcrypto,
        Date: FixtureDate,
        TextEncoder,
        console,
        confirm: () => false
    };
    vm.runInNewContext(OLD_SYNC + '\nthis.syncClient = sync;', sandbox, { filename: 'pre-sol:sync.js' });
    const client = sandbox.syncClient;
    const writes = [];
    Object.assign(client, {
        setStatus() {},
        debugEvent() {},
        cleanupLegacyFull() {}, // Device-local cleanup is outside this remote model.
        withRetry: async fn => fn(),
        fetchJson: async key => ({ data: copy(remote.get(key) ?? null), etag: '' }),
        writeJson: async (key, value) => { writes.push(key); remote.set(key, copy(value)); }
    });
    return { client, writes };
}

// Deliberately fake enumeration and atomic creation. These tests do not
// establish that a particular S3 or WebDAV endpoint offers those capabilities.
function putEvent(remote, event) {
    const key = SETTINGS + event.device + '/' + event.id + '.json';
    if (remote.has(key)) {
        assert.deepEqual(remote.get(key), event, 'retry with the same ID must not change the operation');
    } else {
        remote.set(key, copy(event));
    }
    return key;
}

function fieldHeads(events, entity, field) {
    const records = events.filter(event => event.entity === entity && event.field === field);
    const known = new Set(records.map(event => event.id));
    assert.equal(known.size, records.length, 'operation IDs must be globally unique');
    const parents = new Set(records.flatMap(event => event.parents));
    assert.ok([...parents].every(id => known.has(id)), 'missing parent: cannot safely project this field');
    return records.filter(event => !parents.has(event.id)).sort((a, b) => a.id.localeCompare(b.id));
}

function readEvents(remote) {
    return [...remote.entries()].filter(([key]) => key.startsWith(SETTINGS)).map(([, value]) => copy(value));
}

function projectGoal(events, entity) {
    const fields = new Set(events.filter(event => event.entity === entity).map(event => event.field));
    const heads = new Map([...fields].map(field => [field, fieldHeads(events, entity, field)]));
    if (heads.get('$deleted')?.some(record => record.value === true)) return { executable: false, status: 'deleted' };
    if ([...heads.values()].some(list => list.length !== 1)) return { executable: false, status: 'conflict' };
    return { executable: true, values: Object.fromEntries([...heads].map(([field, list]) => [field, list[0].value])) };
}

const event = (device, id, field, value, parents = []) => ({
    device, id, entity: 'goal-rehab', field, value, parents, timestamp: 10000
});

test('pre-Sol full backup drops pointer to a new shared-manifest entity but leaves isolated objects untouched', async () => {
    /** @type {Map<string, any>} */
    const remote = new Map([['manifest.json', {
        schemaVersion: 4, entities: { trainingGoals: { lastTs: 10000, count: 1, windows: [10000] } }
    }]]);
    const sidecar = putEvent(remote, event('new-device', 'y1', 'targetSessions', 3));
    const setup = oldClient(remote, [{ id: 'legacy-action', updatedAt: 10010 }]);
    await setup.client.fullBackup({ quiet: true, baseManifest: copy(remote.get('manifest.json')) });
    assert.deepEqual(setup.writes.sort(), ['manifest.json', setup.client.REMOTE_SNAPSHOT].sort());
    assert.equal(remote.get('manifest.json').schemaVersion, 3);
    assert.equal(remote.get('manifest.json').entities.trainingGoals, undefined);
    assert.equal(remote.get(setup.client.REMOTE_SNAPSHOT).health.weeklyGoalSessions, 2);
    assert.equal(remote.get(sidecar).value, 3);
});

test('two old S3 clients in the same time window write the same incremental key', async () => {
    const remote = new Map();
    const first = oldClient(remote, [{ id: 'action-a', updatedAt: 10010 }]);
    const second = oldClient(remote, [{ id: 'action-b', updatedAt: 10020 }]);
    first.client.incrementalWindowTs = second.client.incrementalWindowTs = () => 10000;
    await first.client.pushChanges({ quiet: true, rethrow: true });
    await second.client.pushChanges({ quiet: true, rethrow: true });
    const key = 'incremental/actions/10000.json';
    assert.equal(first.writes[0], key);
    assert.equal(second.writes[0], key);
    assert.deepEqual(remote.get(key).records.map(record => record.id), ['action-b']);
});

test('isolated events survive an old incremental writer and preserve same-window independent edits', async () => {
    const remote = new Map();
    const a = event('a', 'a1', 'targetSessions', 3);
    const b = event('b', 'b1', 'availableMinutes', 60);
    assert.notEqual(putEvent(remote, a), putEvent(remote, b));
    putEvent(remote, a);
    assert.throws(() => putEvent(remote, { ...a, value: 8 }), /same ID/);
    const { client } = oldClient(remote, [{ id: 'legacy-action', updatedAt: 10010 }]);
    client.incrementalWindowTs = () => 10000;
    await client.pushChanges({ quiet: true, rethrow: true });
    const events = readEvents(remote);
    assert.equal(events.length, 2);
    assert.deepEqual(projectGoal(events, 'goal-rehab'), { executable: true, values: { targetSessions: 3, availableMinutes: 60 } });
});

test('concurrent same-field changes are not silently chosen and a stale field edit never resurrects a deleted goal', () => {
    const remote = new Map();
    putEvent(remote, event('a', 'a0', 'targetSessions', 2));
    putEvent(remote, event('a', 'a1', 'targetSessions', 3, ['a0']));
    putEvent(remote, event('b', 'b1', 'targetSessions', 4, ['a0']));
    assert.deepEqual(projectGoal(readEvents(remote), 'goal-rehab'), { executable: false, status: 'conflict' });
    putEvent(remote, event('a', 'd1', '$deleted', true));
    putEvent(remote, event('b', 'b2', 'availableMinutes', 50));
    const events = readEvents(remote);
    assert.deepEqual(fieldHeads(events, 'goal-rehab', 'targetSessions').map(entry => entry.value), [3, 4]);
    assert.deepEqual(projectGoal(events, 'goal-rehab'), { executable: false, status: 'deleted' });
    assert.throws(() => fieldHeads(events.filter(entry => entry.id !== 'a0'), 'goal-rehab', 'targetSessions'), /missing parent/);
    putEvent(remote, event('a', 'a2', 'targetSessions', 3, ['a1', 'b1']));
    assert.deepEqual(fieldHeads(readEvents(remote), 'goal-rehab', 'targetSessions').map(entry => entry.value), [3]);
    assert.deepEqual(projectGoal(readEvents(remote), 'goal-rehab'), { executable: false, status: 'deleted' });
});
