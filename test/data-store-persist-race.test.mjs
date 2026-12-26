// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../data-store.js', import.meta.url), 'utf8');
function gate() {
    let resolve, reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    return { promise, resolve, reject };
}

function harness() {
    const ticks = new Map(), delays = new Map(), handlers = new Map(), notices = [];
    const addEventListener = (key, handler) => handlers.set(key, handler);
    let generation = '';
    const window = { localStorage:{ getItem(){return generation;} }, addEventListener, errorBus: { event: (...args) => notices.push(args[1]) } };
    let id = 0;
    const doc = { addEventListener, visibilityState: 'visible' };
    const context = vm.createContext({
        window, document: doc, console,
        setTimeout(fn, ms) { ticks.set(++id, fn); delays.set(id,ms); return id; },
        clearTimeout(id) { ticks.delete(id); }
    });
    vm.runInContext(source, context);
    const loadDrain = () => vm.runInContext(readFileSync(new URL('../storage/persist-drain.js', import.meta.url), 'utf8'), context);
    loadDrain();
    const store = Object.assign({},window.dataStore);
    const samples = [];
    Object.assign(store, {
        _readyState: 'ready', _storageMode: 'idb', DB_KEY: 'test', db: { note: '' },
        cfg: { mode:'webdav', solSyncSpace:'isolated-v2', dav:{url:'https://synthetic.invalid',path:'a',user:'x'} },
        _storage: { snapshotCas:true, flushSync(key, value) { if(key==='test') samples.push(value.note); }, async write() {} }
    });
    const refresh = () => { context.data=store; const source=readFileSync(new URL('../data.js',import.meta.url),'utf8'); vm.runInContext(source.slice(source.indexOf('function dataModules()'),source.indexOf('mergeDataModules();')+'mergeDataModules();'.length),context); };
    const loadSync = () => { context.data=store; vm.runInContext(readFileSync(new URL('../sync.js',import.meta.url),'utf8'), context); return window.sync; };
    const save = (note, options = { sync:false }) => { store.db.note = note; store.save({ render: false, ...options }); };
    return { store, save, samples, ticks, handlers, notices, window, loadDrain, loadSync, refresh, delays, setGeneration:v=>generation=v };
}

test('save during an asynchronous write is drained in order; concurrent flush callers share completion', async () => {
    const { store, save, samples, ticks, handlers } = harness();
    const entries = [], write = gate();
    store._storage.write = (_key, db) => {
        entries.push(db.note);
        if (entries.length === 1) return write.promise;
    };
    store.bindFlushHooks();
    save('first');
    const first = store.flush();
    const joined = store.flush();
    handlers.get('pagehide')();
    assert.deepEqual(samples, ['first', 'first'], 'existing synchronous exit snapshot remains available');
    save('second');
    save('last');
    assert.deepEqual(entries, ['first']);
    assert.equal(store._dbDirty, true);
    assert.ok(store._pendingPersistPromise);
    write.resolve();
    await Promise.all([first, joined]);
    assert.deepEqual(entries, ['first', 'last']);
    assert.equal(store._dbDirty, false);
    assert.equal(store._pendingPersistPromise, null);
    assert.equal(ticks.size, 0);
});

test('save during advice flush shares the same drain and only queues a completed snapshot', async () => {
    const { store, save, window } = harness();
    const writes = [], entered = gate(), tail = gate();
    const pushes = [];
    window.sync = { scheduleAutoPush: () => pushes.push(writes.slice()) };
    store._storage.write = (_key, db) => writes.push(db.note);
    let tails = 0;
    store.advice = { flush() {
        if (++tails === 1) { entered.resolve(); return tail.promise; }
    } };
    save('initial');
    const first = store.flush();
    await entered.promise;
    const pending = store._pendingPersistPromise;
    save('while the advice collection writes');
    assert.equal(store._pendingPersistPromise, pending);
    assert.deepEqual(pushes, []);
    tail.resolve();
    await Promise.all([first, pending]);
    assert.deepEqual(writes, ['initial', 'while the advice collection writes']);
    assert.deepEqual(pushes, [], 'explicit local-only save must never queue cloud sync');
    assert.equal(tails, 2);
    assert.equal(store._dbDirty, false);
});

test('a failed adapter write keeps dirty and settles callers without retrying forever', async () => {
    const { store, save, ticks, notices, window } = harness();
    let pushes = 0;
    window.sync = { scheduleAutoPush() { pushes++; } };
    store._storage.isolated = true;
    const failure = new Error('atomic write failed');
    const rejected = gate(), writes = [];
    store._storage.write = (_key, db) => {
        writes.push(db.note);
        if (writes.length === 1) return rejected.promise;
    };
    save('not yet saved');
    const first = store.flush(), joined = store.flush();
    rejected.reject(failure);
    const outs = await Promise.allSettled([first, joined]);
    assert.ok(outs.every(result => result.status === 'rejected' && result.reason === failure));
    assert.equal(store._dbDirty, true);
    assert.equal(store._pendingPersistPromise, null);
    assert.deepEqual(notices, ['flush:failed']);
    assert.equal(ticks.size, 0);
    assert.deepEqual(writes, ['not yet saved']);
    await store.flush(); // An explicit retry uses the current unsaved state.
    assert.deepEqual(writes, ['not yet saved', 'not yet saved']);
    assert.equal(store._dbDirty, false);
    assert.equal(pushes, 0, 'isolated writes never queue live sync');
});

test('business, local and immediate intent coalesce; only actual final native ACK arms one debt', async () => {
    const {store,save,window}=harness(), writes=[], pushes=[], first=gate();
    window.sync={scheduleAutoPush:opts=>pushes.push(opts)};
    store._storage.write=(_key,db)=>{writes.push(db.note);if(writes.length===1)return first.promise;};
    save('business',{});
    const done=store.flush();
    save('local');
    save('immediate',{immediateSync:true});
    assert.equal(pushes.length,0);
    first.resolve();
    await done;
    assert.deepEqual(writes,['business','immediate']);
    assert.equal(pushes.length,1);
    assert.equal(pushes[0].debounceMs,0);
    assert.equal(window.dataSyncDebt.get(store).seq,pushes[0].intent.seq);
    await store.flush();
    assert.equal(pushes.length,1,'clean read must not arm');
});

test('sync:false joiner suppresses entire drain without erasing actual business debt', async()=>{
    const {store,save,window}=harness(), entered=gate(), pushes=[];
    window.sync={scheduleAutoPush:opts=>pushes.push(opts)};
    store._storage.write=()=>entered.promise;
    save('business',{});
    const a=store.flush(), b=store.flush({sync:false});
    entered.resolve();await Promise.all([a,b]);
    assert.equal(pushes.length,0);
    const first=window.dataSyncDebt.get(store);
    assert.ok(first);
    save('local');await store.flush();
    assert.equal(pushes.length,0);
    assert.equal(window.dataSyncDebt.get(store).seq,first.seq);
    save('new business',{});await store.flush();
    assert.equal(pushes.length,1);
    window.dataSyncDebt.cover(store,first);
    assert.ok(window.dataSyncDebt.get(store),'older upload must not consume newer debt');
    window.dataSyncDebt.cover(store,pushes[0].intent);
    assert.equal(window.dataSyncDebt.get(store),null);
});

test('partial ACK then failed newer pass never arms; retry preserves dirty intent and debt',async()=>{
    const {store,save,window}=harness(), first=gate(), writes=[], pushes=[];
    store._storage.write=(_key,db)=>{writes.push(db.note);if(writes.length===1)return first.promise;if(writes.length===2)throw Error('native abort');};
    window.sync={scheduleAutoPush:opts=>pushes.push(opts)};
    save('first',{});const run=store.flush();
    save('second',{immediateSync:true});
    first.resolve();
    await assert.rejects(run,/native abort/);
    assert.equal(pushes.length,0);
    assert.equal(store._dbDirty,true);
    assert.ok(window.dataSyncDebt.get(store),'earlier native ACK debt retained');
    await store.flush();
    assert.equal(pushes.length,1);
    assert.equal(pushes[0].debounceMs,0);
    assert.deepEqual(writes,['first','second','second']);
});

test('target, restore generation and authority changes never reroute old captured intent',async()=>{
    const {store,save,window,setGeneration}=harness(), pushes=[];
    window.sync={scheduleAutoPush:opts=>pushes.push(opts)};
    const old=store.captureSyncIntent();
    save('old',{});
    store.cfg.dav.path='b';
    await store.flush();
    assert.equal(pushes.length,0);
    await store.acknowledgeSyncIntent(old);
    assert.equal(window.dataSyncDebt.get(store),null);
    save('new',{});await store.flush();
    assert.equal(pushes.length,1);
    assert.equal(pushes[0].intent.target.includes('"b"'),true);
    const targetB=store.captureSyncIntent();
    setGeneration('restored');
    await store.acknowledgeSyncIntent(targetB);
    assert.equal(window.dataSyncDebt.get(store),null);
    const next=store.captureSyncIntent();
    store._storage={...store._storage};
    await store.acknowledgeSyncIntent(next);
    assert.equal(pushes.length,1);
});

test('lazy drain loader unavailable rejects all joiners, preserves emergency draft and retry intent; no clean import',async()=>{
    const {store,save,window,loadDrain,ticks,samples}=harness(), loading=gate(), pushes=[];
    delete window.dataPersistDrain;delete window.dataSyncDebt;
    let loads=0,writes=0;
    store._storage.write=()=>writes++;
    window.loadAppScript=()=>{loads++;return loading.promise;};
    window.sync={scheduleAutoPush:opts=>pushes.push(opts)};
    await store.flush();assert.equal(loads,0);
    save('body',{});
    const a=store.flush(),b=store.flush({sync:false});
    assert.equal(loads,1);
    assert.equal(writes,0);
    assert.deepEqual(samples,['body']);
    loading.reject(Error('offline unavailable'));
    const all=await Promise.allSettled([a,b]);
    assert.ok(all.every(r=>r.status==='rejected'&&r.reason.message==='offline unavailable'));
    assert.equal(ticks.size,0);
    assert.equal(store._dbDirty,true);
    assert.equal(pushes.length,0);
    loadDrain();await store.flush();
    assert.equal(writes,1);
    assert.equal(pushes.length,1);
});

test('actual sync timer requires debt, honors zero delay, cannot reroute after config or authority changes',async()=>{
    const {store,window,save,loadSync,ticks,delays}=harness(), calls=[];
    const sync=loadSync();
    sync.autoBackup=async(reason,intent)=>{sync.__attemptedIntent=intent.seq;calls.push([reason,intent.seq]);};
    sync.scheduleAutoPush();
    assert.equal(ticks.size,0);
    save('business',{immediateSync:true});await store.flush();
    assert.equal(ticks.size,1);
    const [id,fn]=[...ticks][0];
    assert.equal(delays.get(id),0);
    sync.scheduleAutoPush();
    assert.equal(ticks.size,1,'same debt only one timer');
    store.cfg.dav.path='new';ticks.delete(id);fn();
    assert.equal(calls.length,0);
    save('new',{});await store.flush();
    const [next,run]=[...ticks][0];ticks.delete(next);run();
    assert.equal(calls.length,1);
    sync.scheduleAutoPush();
    assert.equal(ticks.size,0,'attempted debt does not loop after failure');
    assert.ok(window.dataSyncDebt.get(store),'attempt does not consume debt');
});

test('direct durable ACK retains debt when lazy module temporarily unavailable and arms only on later explicit clean path',async()=>{
    const {store,window,loadDrain}=harness(), pushes=[];
    delete window.dataPersistDrain;delete window.dataSyncDebt;
    const intent=store.captureSyncIntent();
    window.loadAppScript=async()=>{throw Error('offline helper missing');};
    await store.acknowledgeSyncIntent(intent);
    assert.equal(store._syncIntentState.direct.seq,intent.seq);
    loadDrain();
    window.sync={scheduleAutoPush:opts=>pushes.push(opts)};
    window.dataSyncDebt.arm(store);
    assert.equal(pushes[0].intent.seq,intent.seq);
});

test('boot dirty and isolated/local-only writes create no business debt',async()=>{
    const {store,window,save}=harness(),pushes=[];
    window.sync={scheduleAutoPush:opts=>pushes.push(opts)};
    store._dbDirty=true;await store.flush();
    assert.equal(pushes.length,0);
    store._storage.snapshotCas=false;
    save('local no cloud',{});await store.flush();
    assert.equal(pushes.length,0);
    assert.equal(window.dataSyncDebt.get(store),null);
});

test('armed real debt firing during later local-only native write defers and re-arms once on clean drain',async()=>{
    const {store,window,save,loadSync,ticks}=harness(), pushes=[];
    const sync=loadSync();
    sync.autoBackup=async(reason,intent)=>{sync.__attemptedIntent=intent.seq;pushes.push(intent.seq);};
    save('business',{});await store.flush();
    const debt=window.dataSyncDebt.get(store);
    const [timer,fire]=[...ticks][0];
    const held=gate();store._storage.write=()=>held.promise;
    save('local-only');
    const done=store.flush();
    ticks.delete(timer);fire();
    assert.equal(pushes.length,0);
    assert.equal(store._syncIntentState.armPending,true);
    held.resolve();await done;
    assert.equal(ticks.size,1);
    const [next,run]=[...ticks][0];ticks.delete(next);run();
    assert.deepEqual(pushes,[debt.seq]);
});

test('actual autoBackup deterministic mock: only exact consented debt sends; active/failed scopes and pending replies remain private',async()=>{
    const {store,window,save,loadSync,ticks}=harness(),requests=[];
    const sync=loadSync();
    sync.sha256=async()=> 'synthetic-scope';
    sync.pushChanges=async()=>{requests.push('push');throw Error('synthetic transport failed');};
    store.db.syncMeta={solScope:'synthetic-scope',appliedManifest:'confirmed'};
    save('business',{});await store.flush();
    const debt=window.dataSyncDebt.get(store);
    store._adviceSending=true;
    await sync.autoBackup('auto-save',debt);
    store._adviceSending=false;store._adviceUnsavedReplies=new Map([['pending',{}]]);
    await sync.autoBackup('auto-save',debt);
    assert.deepEqual(requests,[]);
    store._adviceUnsavedReplies.clear();
    sync._activeTarget=sync.targetIdentity();
    await sync.autoBackup('auto-save',debt);
    assert.deepEqual(requests,[]);
    sync._activeTarget='';
    await sync.autoBackup('auto-save',debt);
    assert.deepEqual(requests,['push']);
    assert.equal(sync.__attemptedIntent,debt.seq);
    assert.ok(window.dataSyncDebt.get(store));
    const before=ticks.size;
    sync.scheduleAutoPush();
    assert.equal(ticks.size,before,'transport failure does not implicitly re-arm');
    store.db.syncMeta.appliedManifest='';
    await sync.autoBackup('auto-save',debt);
    assert.deepEqual(requests,['push'],'no implicit seed consent');
});

test('actual data.js mergeDataModules preserves pending and durable intent state across lazy owner refresh',async()=>{
    const {store,window,save,refresh,loadSync,setGeneration}=harness();
    const sync=loadSync();
    const mode=store.cfg.mode;
    assert.equal(store.captureSyncIntent().target,sync.targetIdentity());
    store.cfg.mode='s3';store.cfg.s3={endpoint:'https://synthetic.invalid',region:'x',bucket:'y',key:'z',secret:'SYNTHETIC_PRIVATE'};
    const s3=store.captureSyncIntent();
    assert.equal(s3.target,sync.targetIdentity());assert.ok(!s3.target.includes('SYNTHETIC_PRIVATE'));
    store.cfg.mode=mode;
    save('pending',{});const pending=store._syncIntentState.pending;
    window.dataHealthDiet={freshModule(){return true;}};
    refresh();
    assert.equal(store._syncIntentState.pending,pending);assert.equal(store._dbDirty,true);assert.equal(store.freshModule(),true);
    await store.flush({sync:false});
    const debt=window.dataSyncDebt.get(store);
    window.dataGoalPlan={goalModule(){return true;}};
    refresh();
    assert.equal(window.dataSyncDebt.get(store),debt);assert.equal(store.goalModule(),true);
    setGeneration('new-restore');assert.equal(window.dataSyncDebt.get(store),null);
    store._storage={...store._storage,snapshotCas:false};
    assert.equal(store.captureSyncIntent(),null);
});

test('successful pull-like scope releases only existing matching debt; failed/empty scopes never re-arm',async()=>{
    const {store,window,save,loadSync,ticks}=harness(),sync=loadSync();
    sync.sha256=async()=> 'synthetic-scope';
    await sync.runScoped(async()=>({ok:true}),true);
    assert.equal(ticks.size,0,'no business debt from pull');
    save('local-business',{});await store.flush({sync:false});
    const debt=window.dataSyncDebt.get(store);
    assert.ok(debt);assert.equal(ticks.size,0);
    await assert.rejects(sync.runScoped(async()=>{throw Error('pull aborted');},true),/pull aborted/);
    assert.equal(ticks.size,0);
    await sync.runScoped(async()=>({ok:false,reason:'empty'}),true);
    assert.equal(ticks.size,0);
    await sync.runScoped(async()=>({ok:true}),true);
    assert.equal(ticks.size,1);
    assert.equal(window.dataSyncDebt.get(store).seq,debt.seq);
    window.dataSyncDebt.cover(store,debt);
    assert.equal(window.dataSyncDebt.get(store),null);
});
