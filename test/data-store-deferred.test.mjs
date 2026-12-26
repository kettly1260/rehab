// @ts-nocheck
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { canonicalMigrationSnapshot } from '../storage/legacy-migration-native.js';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'data-store-deferred.js'), 'utf8');

function loadDeferred() {
    const events = [];
    const loaded = [];
    const writes = [], messages = [];
    let durable = null, migrationHook;
    const values = new Map();
    const ls={get length(){return values.size;},key:i=>[...values.keys()][i]??null,getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
    function localAdapter() {
        let proof=ls.getItem('db');
        return {mode:'localStorage',get localProof(){return proof;},read:key=>JSON.parse(ls.getItem(key)||'null'),flushSync(key,value){proof=JSON.stringify(value);ls.setItem(key,proof);return true;}};
    }
    const context = {
        Promise,
        console, localStorage:ls,
        window: {
            errorBus: { event(...args) { events.push(args); } },
            toast: { show(message) { messages.push(message); } },
            async loadAppScript(name) { loaded.push(name); },
            storageMigrate: {
                createLocalAdapter: localAdapter,
                async migrateLocalToIdb(options) { if(migrationHook)return migrationHook(options);return { ok: true,authority:true }; },
                createIdbAdapter() {
                    return { mode: 'idb', async read() { return durable; }, async write(key, value) { writes.push([key, value]); } };
                }
            }
        }
    };
    context.window.window = context.window;
    vm.createContext(context);
    vm.runInContext(source, context, { filename:path.join(root,'data-store-deferred.js'),importModuleDynamically:vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
    return { api: context.window.dataStoreDeferred, context, events, loaded,writes,messages,ls,localAdapter,setDurable:value=>{durable=value;},setMigration:fn=>{migrationHook=fn;} };
}

test('deferred migration loads collection adapters and promotes storage after success', async () => {
    const harness = loadDeferred();
    const host = {
        DB_KEY: 'db',
        CFG_KEY: 'cfg',
        db: { actions: [] },
        cfg: { mode: 'none' },
        createLocalStorageAdapter() { return { mode: 'fallback' }; }
    };
    harness.ls.setItem('db',JSON.stringify(host.db));host._storage=harness.localAdapter();harness.setDurable(structuredClone(host.db));
    const result = await harness.api.runStorageMigration.call(host, { dbKey: 'db',storageVersionKey:'version', targetVersion: 2 });
    assert.equal(result.ok, true);
    assert.deepEqual(harness.loaded, ['storage/idb-collections', 'storage/idb-advice-collections']);
    assert.equal(host._storageMode, 'idb');
    assert.equal(harness.writes.length, 0, 'A clean tab must not replay its database or configuration after migration');
});

test('deferred migration preserves dirty draft by deferring before IDB authority changes', async () => {
    const harness = loadDeferred();
    let scheduled = 0;
    const previous = { mode: 'localStorage' };
    const host = { DB_KEY: 'db', _dbDirty: true, _storage: previous, _storageMode: 'localStorage', db: { lastModified: 12 }, scheduleDeferredStorageMigration() { scheduled++; } };
    const result = await harness.api.runStorageMigration.call(host, { dbKey: 'db', targetVersion: 4 });
    assert.equal(result.deferred, true);
    assert.equal(host._storage, previous);
    assert.equal(host._dbDirty, true);
    assert.equal(scheduled, 1);
    assert.deepEqual(host.db, { lastModified: 12 });
    assert.equal(harness.writes.length, 0);
});

test('deferred migration rejects mismatched authority even if local timestamp is newer, retaining draft and blocking save', async () => {
    const harness = loadDeferred();
    const durable = { lastModified: 10, history: [{ id: 'newer-durable-content' }] };
    harness.setDurable(durable);
    const working={lastModified:12,history:[{id:'draft'}]};harness.ls.setItem('db',JSON.stringify(working));
    const host = { DB_KEY: 'db', _storage: harness.localAdapter(), _storageMode: 'localStorage', db: working };
    const result = await harness.api.runStorageMigration.call(host, { dbKey: 'db', targetVersion: 4 });
    assert.equal(result.ok, false);
    assert.equal(host._storageMode, 'localStorage');
    assert.equal(host._dbDirty, true);
    assert.deepEqual(host.db.history, [{ id: 'draft' }]);
    assert.deepEqual(durable.history, [{ id: 'newer-durable-content' }]);
    host._storage.flushSync('db', host.db);
    await assert.rejects(host._storage.write('db', host.db), /刷新核对/);
    assert.equal(harness.writes.length, 0);
    assert.match(harness.messages[0], /草稿仍在/);
});

test('deferred migration adopts clean equivalent durable data without replay and enables subsequent writes', async () => {
    const harness = loadDeferred();
    const data = { lastModified: 10, history: [{ id: 'same' }] };
    harness.setDurable(structuredClone(data));
    harness.ls.setItem('db',JSON.stringify(data));
    const host = { DB_KEY: 'db', db: data, _storage:harness.localAdapter(), _storageMode: 'localStorage' };
    const result = await harness.api.runStorageMigration.call(host, { dbKey: 'db', targetVersion: 4 });
    assert.equal(result.ok, true);
    assert.equal(host._storageMode, 'idb');
    assert.equal(harness.writes.length, 0);
    await host._storage.write('db', data);
    assert.deepEqual(harness.writes, [['db', data]]);
});

test('advice cold start merges recent records and initializes search lazily', async () => {
    const harness = loadDeferred();
    let searchStarts = 0;
    let activeRecords = [];
    const local = [{ id: 'local', updatedAt: 1 }];
    const coldNewestFirst = [{ id: 'cold-2', updatedAt: 3 }, { id: 'cold-1', updatedAt: 2 }];
    const host = {
        db: { health: { aiAdviceChat: local } },
        activeRecords(records) { return records; },
        advice: {
            workingSet: local,
            async getRecent() { return coldNewestFirst; },
            _mergeChronological(...groups) { return groups.flat().sort((a, b) => a.updatedAt - b.updatedAt); },
            setActiveRecords(records) { activeRecords = records; },
            initSearchWorker() { searchStarts++; }
        }
    };
    await harness.api.loadRecentAdviceColdStart.call(host);
    assert.deepEqual(host.db.health.aiAdviceChat.map((item) => item.id), ['local', 'cold-1', 'cold-2']);
    assert.deepEqual(activeRecords, host.db.health.aiAdviceChat);
    assert.equal(searchStarts, 1);
});


test('own verified migration barrier adopts native CAS while retaining same-page edits made during publication',async()=>{
    const h=loadDeferred(),old={lastModified:1,history:[],health:{aiAdviceChat:[]}};
    h.ls.setItem('db',JSON.stringify(old));h.setDurable(structuredClone(old));
    const previous=h.localAdapter(),host={DB_KEY:'db',_storage:previous,_storageMode:'localStorage',db:structuredClone(old),schedulePersist(){this.scheduled=true;}};
    let release,start;const started=new Promise(resolve=>start=resolve);
    h.setMigration(async options=>{assert.equal(options.verifyLocalSource(h.ls.getItem('db')),true);start();await new Promise(resolve=>release=resolve);return {ok:true,authority:true,proof:canonicalMigrationSnapshot(old)};});
    const pending=h.api.runStorageMigration.call(host,{dbKey:'db',storageVersionKey:'version',targetVersion:4});await started;
    assert.ok(host._storageMigrationPromise);host.db.history.push({id:'same-page'});host.db.lastModified=2;host._dbDirty=true;
    release();const result=await pending;
    assert.equal(result.ok,true);assert.equal(host._storageMode,'idb');assert.equal(host._dbDirty,true);assert.equal(host.scheduled,true);
    assert.deepEqual(host.db.history,[{id:'same-page'}]);assert.equal(h.writes.length,0);
    await host._storage.write('db',host.db);assert.deepEqual(h.writes,[['db',host.db]]);
});


test('lazy old-key scan retains exact priority and only writes first discovered legacy database',async()=>{
    const h=loadDeferred(),old={history:[{id:'old'}]},reads=[],writes=[];
    const host={DB_KEY:'db',resolveStorageAdapter(){return{async read(key){reads.push(key);return key==='rp_v28_db'?old:null;},async write(key,value){writes.push([key,value]);}};},storageDebugCounts(){return{};}};
    await h.api.migrateLegacy.call(host);
    assert.deepEqual(reads,['rp_v31_db','rp_v28_db']);assert.equal(host.db,old);assert.deepEqual(writes,[['db',old]]);
});
