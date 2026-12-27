import * as fieldPolicy from '../storage/sync-field-policy-pure.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { bindSyncAuthority } from './fixtures/sync-authority.mjs';

const code = readFileSync(new URL('../sync.js', import.meta.url), 'utf8');
const rx = (status, updatedAt) => ({
    id: 'weekly', updatedAt, actions: [{ prescriptionActionId: 'a', status }]
});

function remote(behavior = 'strict') {
    const objects = new Map(), calls = [];
    let seq = 0;
    function put(path, value) {
        objects.set(path, { value: structuredClone(value), etag: '"' + ++seq + '"' });
    }
    function get(path) {
        return structuredClone(objects.get(path)?.value);
    }
    const server = { put, get, calls, objects };
    server.request = async (method, path, body, headers = {}) => {
        calls.push({ method, path, headers });
        const value = body ? JSON.parse(body) : null;
        const before = server.before?.(method, path, value);
        if (before) return before;
        const current = objects.get(path);
        if (method === 'GET') {
            if (!current) return new Response(null, { status: 404 });
            return Response.json(current.value, { headers: { ETag: behavior === 'weak' ? 'W/' + current.etag : current.etag } });
        }
        assert.equal(method, 'PUT');
        const conflict = (headers['If-None-Match'] === '*' && current)
            || (headers['If-Match'] && headers['If-Match'] !== current?.etag);
        if (conflict && behavior !== 'ignores') {
            if (behavior === 'lying') put(path, value);
            return new Response(null, { status: 412 });
        }
        if (behavior !== 'read-only') put(path, value);
        return new Response(null, { status: 201 });
    };
    return server;
}

function client(server, { mode = 's3', legacy = false, now = 900010, secure = true, runtimeCode = code } = {}) {
    const cfg = {
        mode, s3: { endpoint: 'http://localhost', bucket: 'fixture', region: 'mock', key: 'fake', secret: 'fake' },
        dav: { url: 'http://localhost', path: 'fixture' }
    };
    if (!legacy) cfg.solSyncSpace = 'isolated-v2';
    let saves = 0, schedules = 0;
    const window = {
        syncUi: { setStatus() {}, toggleFields() {} },
        syncPure: { ...fieldPolicy },
        syncAdapters: {
            s3Req: (sync, method, path, body, headers, options) =>
                server.request(method, options.s3Root ? path : sync.s3ObjectKey(path), body, headers),
            davReq: (method, path, body, headers) =>
                server.request(method, (data.cfg.solSyncSpace === 'isolated-v2' ? 'sol-v2/' : '') + path, body, headers),
            s3PutBlob() { throw new Error('unexpected archive'); },
            webdavPutBlob() { throw new Error('unexpected archive'); }
        }
    };
    const data = {
        cfg, SCHEMA_VERSION: 3,
        db: {
            schemaVersion: 3, syncMeta: {}, actions: [], health: {},
            history: /** @type {Array<{id: string, updatedAt?: number, deleted?: boolean, deletedAt?: number}>} */ ([])
        },
        normalizeDb() {}, render() {}, touchRecord() {},
        save(opts) { saves++; assert.equal(opts.sync, false); },
        async flush(options = {}) { if (options.sync !== false) window.sync.scheduleAutoPush(); }
    };
    bindSyncAuthority(data, { onCommit: () => { saves++; } });
    const context = {
        window, data, TextEncoder, crypto: secure ? webcrypto : {}, console,
        Date: class extends Date { static now() { return now; } },
        alert() {}, confirm: () => true, clearTimeout() {}, setTimeout() { schedules++; },
        localStorage: { getItem: () => 'legacy-copy', removeItem() { throw new Error('must not delete'); } }
    };
    vm.runInNewContext(runtimeCode, context);
    window.sync.delay = async () => {};
    return {
        data, sync: window.sync, window,
        get saves() { return saves; }, get schedules() { return schedules; }
    };
}

for (const mode of ['s3', 'webdav']) {
    test(mode + ': legacy space is inspect-only, including old queues and low-level calls', async () => {
        const server = remote();
        const c = client(server, { mode, legacy: true });
        const { sync, data } = c;
        const path = (mode === 's3' ? 'rehab/' : '') + 'rehab_pro_data.json';
        server.put(path, { actions: [{ id: 'old' }] });
        data.db.syncMeta = { etags: { stale: 'tag' }, pendingQueue: [{ remotePath: 'manifest.json', payload: { bad: true } }] };
        const original = structuredClone(data.db);
        assert.equal((await sync.verifyRemote()).ok, true);
        await assert.rejects(sync.pullChanges({ quiet: true, rethrow: true }), /旧空间只读/);
        await assert.rejects(sync.pushChanges({ quiet: true, rethrow: true }), /旧空间只读/);
        await assert.rejects(sync.fullBackup(), /旧空间只读/);
        await assert.rejects(sync.writeRawBlob('x', 'x'), /旧空间只读/);
        await assert.rejects(sync.syncReq('PUT', 'manifest.json'), /旧空间只读/);
        await assert.rejects(sync.s3Req('PUT', 'manifest.json'), /旧空间只读/);
        await assert.rejects(sync.davReq('PUT', 'manifest.json'), /旧空间只读/);
        await sync.processRetryQueue();
        await sync.autoBackup();
        sync.scheduleAutoPush();
        assert.equal(c.saves + c.schedules, 0);
        assert.deepEqual(data.db, original);
        assert.deepEqual(server.calls.map(x => x.method), ['GET']);
    });

    test(mode + ': fixed legacy keys are never fallback sources for an empty v2 space', async () => {
        const server = remote();
        const { sync } = client(server, { mode });
        server.put('rehab_pro_data.json', { history: [{ id: 'old' }] });
        assert.equal((await sync.pullChanges({ rethrow: true })).reason, 'empty');
        assert.equal((await sync.verifyRemote()).ok, false);
        await assert.rejects(sync.syncReq('GET', 'manifest.json', null, {}, { s3Root: true }));
        await assert.rejects(sync.syncReq('PUT', '../manifest.json'));
        assert.ok(server.calls.every(c => c.method === 'GET' && c.path.includes('sol-v2/')));
    });

    test(mode + ': old same-window entries replay before and after the snapshot watermark; pulls never publish', async () => {
        const server = remote();
        const prefix = (mode === 's3' ? 'rehab/' : '') + 'sol-v2/';
        const c = client(server, { mode });
        server.put(prefix + 'rehab_pro_data.json', {
            history: [{ id: 'h', updatedAt: 300001 }], health: { rehabWeekly: [rx('continued', 300001)] },
            syncMeta: { etags: { bad: 'remote' }, pendingQueue: [{ remotePath: 'manifest.json' }] }
        });
        server.put(prefix + 'manifest.json', {
            snapshotTs: 300010, lastIncrementalTs: 300010, entities: {
                history: { windows: [300000] }, rehabWeekly: { windows: [300000] }
            }
        });
        const key = prefix + 'incremental/history/300000.json';
        server.put(key, { entity: 'history', ts: 300000, records: [{ id: 'h', updatedAt: 300040, deleted: true }] });
        server.put(prefix + 'incremental/rehabWeekly/300000.json', {
            entity: 'rehabWeekly', ts: 300000, records: [rx('dropped', 300041)]
        });
        await c.sync.pullChanges({ rethrow: true });
        assert.equal(c.data.db.history[0].deleted, true);
        assert.equal(c.data.db.health.rehabWeekly[0].actions[0].status, 'dropped');
        assert.equal(c.data.db.syncMeta.pendingQueue.length, 0);
        assert.equal(c.data.db.syncMeta.etags.bad, undefined);
        server.put(key, { entity: 'history', ts: 300000, records: [{ id: 'h2', updatedAt: 300080 }] });
        await c.sync.pullChanges({ rethrow: true });
        assert.ok(c.data.db.history.some(item => item.id === 'h2'));
        assert.equal(c.schedules, 0);
        assert.ok(server.calls.every(x => x.method === 'GET'));
    });
}

for (const behavior of ['ignores', 'lying', 'weak', 'read-only']) {
    test('negotiation fails closed before user payload: ' + behavior, async () => {
        const server = remote(behavior);
        const { sync, data } = client(server);
        data.db.history.push({ id: 'secret-history', updatedAt: 1000 });
        await assert.rejects(sync.pushChanges({ quiet: true, rethrow: true }), /条件写/);
        assert.ok(server.calls.filter(x => x.method === 'PUT').every(c => c.path.includes('/sol-probe-')));
        assert.equal(data.db.syncMeta.lastSyncAt || 0, 0);
        assert.equal(data.db.syncMeta.pendingQueue?.length || 0, 0);
    });
}

test('no partly applied snapshots when a manifest references a missing or mismatched chunk', async () => {
    const server = remote();
    const { sync, data } = client(server);
    const original = structuredClone(data.db);
    server.put('rehab/sol-v2/rehab_pro_data.json', { history: [{ id: 'remote' }] });
    server.put('rehab/sol-v2/manifest.json', {
        snapshotTs: 900000, entities: { history: { windows: [600000, 900001] } }
    });
    server.put('rehab/sol-v2/incremental/history/600000.json', {
        ts: 600000, entity: 'history', records: [{ id: 'new', updatedAt: 900002 }]
    });
    await assert.rejects(sync.pullChanges({ quiet: true, rethrow: true }), /404/);
    assert.deepEqual(data.db, original);
    server.put('rehab/sol-v2/incremental/history/900001.json', { ts: 1, entity: 'history', records: [] });
    await assert.rejects(sync.pullChanges({ quiet: true, rethrow: true }), /增量/);
    assert.deepEqual(data.db, original);
});

test('two clients publish distinct deltas at one millisecond; older local edits are not filtered by a remote clock', async () => {
    const server = remote(), a = client(server), b = client(server);
    const prefix = 'rehab/sol-v2/';
    a.data.db.history.push({ id: 'a', updatedAt: 999000 });
    await a.sync.pushChanges({ rethrow: true });
    const snapshot = server.get(prefix + 'manifest.json').snapshotPath;
    assert.equal(server.get(prefix + snapshot).syncMeta, undefined);
    await b.sync.pullChanges({ rethrow: true });
    a.data.db.history.push({ id: 'a2', updatedAt: 999100 });
    await a.sync.pushChanges({ rethrow: true });
    b.data.db.history.push({ id: 'b2', updatedAt: 700000 });
    await b.sync.pushChanges({ rethrow: true });
    const manifest = server.get(prefix + 'manifest.json');
    assert.equal(manifest.entities.history.windows.length, 2);
    assert.equal(new Set(manifest.entities.history.windows).size, 2);
    assert.equal(manifest.snapshotPath, snapshot);
    await assert.rejects(b.sync.fullBackup(), /完整拉取/);
    await b.sync.pullChanges({ rethrow: true });
    assert.deepEqual(Array.from(b.data.db.history.map(x => x.id)).sort(), ['a', 'a2', 'b2']);
    const before = server.calls.length;
    assert.equal((await b.sync.pullChanges({ rethrow: true })).unchanged, true);
    assert.equal(server.calls.length - before, 1);
    await b.sync.fullBackup();
    const latest = server.get(prefix + 'manifest.json');
    assert.notEqual(latest.snapshotPath, snapshot);
    assert.ok(server.get(prefix + snapshot));
    assert.equal(server.get(prefix + latest.snapshotPath).history.length, 3);
});

test('manifest conflict queues only recomputation and cannot erase an intervening writer', async () => {
    const server = remote(), a = client(server);
    const key = 'rehab/sol-v2/manifest.json';
    await a.sync.fullBackup();
    a.data.db.history.push({ id: 'mine', updatedAt: 2 });
    server.before = (method, path) => {
        if (method !== 'PUT' || path !== key) return;
        server.before = null;
        const current = server.get(path);
        current.entities.rehabWeekly = { windows: [900020], count: 1, lastTs: 900020 };
        current.lastIncrementalTs = 900020;
        server.put('rehab/sol-v2/incremental/rehabWeekly/900020.json', {
            entity: 'rehabWeekly', ts: 900020, records: [rx('dropped', 30)]
        });
        server.put(path, current);
    };
    await assert.rejects(a.sync.pushChanges({ quiet: true, rethrow: true }), /写入冲突/);
    assert.equal(a.data.db.syncMeta.pendingQueue.length, 1);
    assert.equal(a.data.db.syncMeta.pendingQueue[0].payload, undefined);
    assert.equal(server.get(key).entities.history, undefined);
    assert.equal((await a.sync.processRetryQueue()).remaining, 0);
    assert.deepEqual(server.get(key).entities.rehabWeekly.windows, [900020]);
    const b = client(server);
    await b.sync.pullChanges({ rethrow: true });
    assert.equal(b.data.db.health.rehabWeekly[0].actions[0].status, 'dropped');
    assert.equal(b.data.db.history[0].id, 'mine');
});

test('unreferenced same-millisecond object is never overwritten; a fresh retry finds a new key', async () => {
    const server = remote(), a = client(server);
    await a.sync.fullBackup();
    a.data.db.history.push({ id: 'mine', updatedAt: 2 });
    const key = 'rehab/sol-v2/incremental/history/900011.json';
    server.put(key, { id: 'other' });
    await assert.rejects(a.sync.pushChanges({ quiet: true, rethrow: true }), /冲突/);
    assert.equal(a.data.db.syncMeta.pendingQueue[0].reason, 'incremental_upload_failed');
    assert.equal((await a.sync.processRetryQueue()).remaining, 0);
    assert.equal(server.get(key).id, 'other');
    assert.deepEqual(server.get('rehab/sol-v2/manifest.json').entities.history.windows, [900012]);
});

test('legacy payloads cannot migrate via a changed destination or an imported snapshot', async () => {
    const server = remote(), c = client(server, { legacy: true });
    c.data.db.syncMeta.pendingQueue = [{ remotePath: 'manifest.json', payload: { bad: true } }];
    c.window.syncUi.readConfigForm = cfg => ({ ...cfg, solSyncSpace: 'isolated-v2' });
    assert.equal((await c.sync.saveConfig()).ok,true);
    assert.equal(c.data.db.syncMeta.pendingQueue.length, 0);
    assert.equal(c.data.db.syncMeta.heldQueue.length, 1);
    await c.sync.processRetryQueue();
    assert.equal(server.calls.length, 0);
    await c.sync.fullBackup();
    assert.equal(c.data.db.syncMeta.heldQueue.length, 1);
    const previous = structuredClone(c.data.db.syncMeta);
    c.data.db = await c.sync.applySnapshot({ syncMeta: { pendingQueue: [{ remotePath: 'manifest.json' }] } }, structuredClone(c.data.db));
    assert.deepEqual(JSON.parse(JSON.stringify(c.data.db.syncMeta)), previous);
    assert.ok(!JSON.stringify(c.sync.remoteSnapshotDb()).includes('heldQueue'));
});

test('a changed target fences in-flight reads and writes before applying the result', async () => {
    const server = remote(), c = client(server);
    server.put('rehab/sol-v2/manifest.json', { entities: {}, snapshotTs: 30 });
    server.before = () => { c.data.cfg.s3.bucket = 'changed'; };
    await assert.rejects(c.sync.pullChanges({ quiet: true, rethrow: true }), /目标已改变/);
    assert.equal(server.calls.length, 1);
    assert.equal(c.saves, 0);
});

test('equal revisions retain dropped prescriptions and tombstones in either merge direction', () => {
    const { sync } = client(remote());
    for (const reversed of [true, false]) {
        const history = [{ id: 'h', updatedAt: 1, deleted: true }, { id: 'h', updatedAt: 1 }];
        const weekly = [rx('dropped', 1), rx('continued', 1)];
        if (reversed) { history.reverse(); weekly.reverse(); }
        assert.equal(sync.mergeRecordLists([history[0]], [history[1]])[0].deleted, true);
        assert.equal(sync.mergeRecordLists([weekly[0]], [weekly[1]])[0].actions[0].status, 'dropped');
    }
});

test('mobile HTTP without WebCrypto stops before making any request and explains HTTPS', async () => {
    const server = remote(), c = client(server, { secure: false });
    await assert.rejects(c.sync.pushChanges({ quiet: true, rethrow: true }), /HTTPS/);
    await assert.rejects(c.sync.pullChanges({ quiet: true, rethrow: true }), /HTTPS/);
    assert.equal(server.calls.length, 0);
});

test('saving settings cannot implicitly seed an empty remote, including on a later target switch', async () => {
    const server = remote(), c = client(server);
    await c.sync.autoBackup();
    assert.equal(server.calls.length, 0);
    await c.sync.fullBackup();
    c.data.db.history.push({ id: 'auto', updatedAt: 1 });
    await c.sync.autoBackup();
    assert.equal(server.get('rehab/sol-v2/manifest.json').entities.history.windows.length, 1);
    const before = server.calls.length;
    c.window.syncUi.readConfigForm = cfg => ({ ...cfg, s3: { ...cfg.s3, bucket: 'another' } });
    assert.equal((await c.sync.saveConfig()).ok,true);
    await c.sync.autoBackup();
    assert.equal(server.calls.length, before);
});

test('a temporary outage has a bounded retry budget, then one fresh intent', async () => {
    const server = remote(), c = client(server);
    await c.sync.fullBackup();
    c.data.db.history.push({ id: 'outage', updatedAt: 1 });
    let attempts = 0;
    server.before = (method, path) => {
        if (method === 'PUT' && path.includes('/incremental/')) {
            attempts++;
            return new Response(null, { status: 503 });
        }
    };
    await assert.rejects(c.sync.pushChanges({ quiet: true, rethrow: true }), /503/);
    assert.equal(attempts, 3);
    assert.equal(c.data.db.syncMeta.pendingQueue.length, 1);
    server.before = null;
    await c.sync.processRetryQueue();
    assert.equal(c.data.db.syncMeta.pendingQueue.length, 0);
    assert.equal(server.get('rehab/sol-v2/manifest.json').entities.history.windows.length, 1);
});

test('a probe cannot be mistaken for real authorization; duplicate concurrent pushes are rejected', async () => {
    const server = remote(), c = client(server);
    const first = c.sync.pushChanges({ rethrow: true });
    await assert.rejects(c.sync.pushChanges({ quiet: true, rethrow: true }), /正在进行/);
    await first;
    const writes = server.calls.filter(x => x.method === 'PUT' && x.path.endsWith('/manifest.json'));
    assert.equal(writes.length, 1);
    assert.equal(writes[0].headers['If-None-Match'], '*');
});

test('a malicious snapshot reference or oversized index fails before any secondary reads', async () => {
    const server = remote(), c = client(server);
    const key = 'rehab/sol-v2/manifest.json';
    server.put(key, { entities: {}, snapshotPath: '../snapshot.json' });
    await assert.rejects(c.sync.pullChanges({ quiet: true, rethrow: true }), /快照路径/);
    server.put(key, { entities: { history: { windows: Array.from({ length: 513 }, (_, i) => i + 1) } } });
    await assert.rejects(c.sync.pullChanges({ quiet: true, rethrow: true }), /增量过多/);
    assert.equal(server.calls.length, 2);
    assert.equal(c.saves, 0);
});

test('daily activity independent entity survives old snapshots, offline changes and remote updates; unsupported client fails before publication', async () => {
    const pure = await import('../sync-pure.js');
    const server = remote();
    const prefix='rehab/sol-v2/';
    const a = client(server,{now:900010});
    const b = client(server,{now:900020});
    a.window.syncPure = { ...fieldPolicy, ...pure }; b.window.syncPure = { ...fieldPolicy, ...pure };
    await a.sync.pushChanges({rethrow:true});
    const first = {id:'activity:heytap-health:2026-12-26:',date:'2026-12-26',source:'heytap-health',steps:20,updatedAt:900011,observedAt:900011};
    a.data.db.health.dailyActivity=[first];
    await a.sync.pushChanges({rethrow:true});
    await b.sync.pullChanges({rethrow:true});
    assert.equal(b.data.db.health.dailyActivity[0].steps,20);
    // Independently record offline floors; newer step count must not erase floors.
    b.data.db.health.dailyActivity[0] = {...first,floors:0,updatedAt:900021,observedAt:900015};
    a.data.db.health.dailyActivity[0] = {...first,steps:30,updatedAt:900022,observedAt:900022};
    await a.sync.pushChanges({rethrow:true});
    await b.sync.pullChanges({rethrow:true});
    assert.equal(b.data.db.health.dailyActivity[0].steps,30);
    assert.equal(b.data.db.health.dailyActivity[0].floors,0);
    await b.sync.pushChanges({rethrow:true});
    await a.sync.pullChanges({rethrow:true});
    assert.equal(a.data.db.health.dailyActivity[0].floors,0);
    assert.equal(a.data.db.health.dailyActivity[0].steps,30);
    const oldRuntime = process.env.REHAB_OLD_SYNC_FIXTURE;
    const old = client(server,{now:900030, runtimeCode: oldRuntime ? readFileSync(oldRuntime,'utf8') : code});
    const original = structuredClone(old.data.db);
    const oldRef=old.sync.getEntityRef.bind(old.sync);
    if (!oldRuntime) old.sync.getEntityRef=(db,entity)=>entity==='dailyActivity'?null:oldRef(db,entity);
    const manifestBefore=server.get(prefix+'manifest.json');
    const offset=server.calls.length;
    await assert.rejects(old.sync.pullChanges({quiet:true,rethrow:true}),/未知实体/);
    assert.deepEqual(old.data.db,original);
    await assert.rejects(old.sync.pushChanges({quiet:true,rethrow:true}),/未知实体/);
    assert.deepEqual(server.get(prefix+'manifest.json'),manifestBefore);
    assert.ok(server.calls.slice(offset).filter(call=>call.method==='PUT').every(call=>call.path.includes('/sol-probe-')));
});

test('unused daily activity collection generates no unknown incremental entity for legacy clients', async () => {
    const server=remote(), prefix='rehab/sol-v2/';
    const a=client(server,{now:900010});
    a.data.db.health.dailyActivity=[];
    await a.sync.pushChanges({rethrow:true});
    a.data.db.history.push({id:'workout',updatedAt:900011});
    await a.sync.pushChanges({rethrow:true});
    const manifest=server.get(prefix+'manifest.json');
    assert.equal(manifest.entities.dailyActivity,undefined);
    assert.equal(manifest.entities.history.windows.length,1);
    const oldRuntime=process.env.REHAB_OLD_SYNC_FIXTURE;
    const old=client(server,{now:900030,runtimeCode:oldRuntime?readFileSync(oldRuntime,'utf8'):code});
    const oldRef=old.sync.getEntityRef.bind(old.sync);
    if (!oldRuntime) old.sync.getEntityRef=(db,entity)=>entity==='dailyActivity'?null:oldRef(db,entity);
    await old.sync.pullChanges({rethrow:true});
    assert.equal(old.data.db.history[0].id,'workout');
});
