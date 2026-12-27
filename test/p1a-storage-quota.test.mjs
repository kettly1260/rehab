// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createWorkingRevision } from '../storage/working-revision.js';

const read = name => readFileSync(new URL('../'+name, import.meta.url), 'utf8');
function harness() {
    const local = new Map(), calls = [], events = [], toasts = [], kv = new Map();
    let failLocal = false, failIdb = false, failMarker = false;
    const localStorage = {
        get length(){return local.size;},
        key:i=>[...local.keys()][i]??null,
        getItem: key => local.get(key) ?? null,
        setItem(key, value) {
            calls.push({key, length:String(value).length});
            if ((failLocal && (key === 'db' || key.startsWith('db:emergency-v2:'))) || (failMarker && key === 'storageVersion')) throw Object.assign(new Error('quota test'), {name:'QuotaExceededError'});
            local.set(key,String(value));
        },
        removeItem: key => local.delete(key)
    };
    const window = {
        toast: {show:(...args)=>toasts.push(args),sanitize:x=>x.message},
        errorBus:{event:(...args)=>events.push(args)},
        storageIdb: {
            async open() {},
            async getBackupState(key) {return {value:kv.get(key)??null,marker:kv.get(key+':backup-recovery-v1')??null,revision:kv.get(key+':working-revision-v1')??null};},
            async commitLegacyMigration({key,cfgKey,split,cfg,verifySource}) {
                if(failIdb||!verifySource())throw Object.assign(Error('native migration failed'),{noCommit:true});
                if(split){kv.set(key,structuredClone(split.meta));kv.set(key+':history',structuredClone(split.history));kv.set(key+':advice',structuredClone(split.advice));kv.set(key+':working-revision-v1','migration-stamp');}
                if(cfg!=null)kv.set(cfgKey,structuredClone(cfg));
                return {authority:true,own:true};
            },
            async get(key) { return kv.get(key) ?? null; },
            async set(key,value) { kv.set(key,structuredClone(value)); },
            async writeWorkingSnapshot(key,split,{expectedRevision,nextRevision}) {
                assert.equal(expectedRevision.stamp,kv.get(key+':working-revision-v1')??null);
                if(failIdb) throw Error('primary failed');
                kv.set(key,structuredClone(split));
                kv.set(key+':working-revision-v1',nextRevision);
            }
        }
    };
    const ticks = new Map();
    let tick = 0;
    const context=vm.createContext({window, localStorage, console, toast:window.toast,
        setTimeout:(fn)=>{ticks.set(++tick,fn);return tick;},clearTimeout:id=>ticks.delete(id)});
    vm.runInContext(read('storage/migrate.js'),context,{filename:new URL('../storage/migrate.js',import.meta.url).pathname,importModuleDynamically:vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER});vm.runInContext(read('storage/legacy-local-migration.js'),context);vm.runInContext(read('data-store.js'),context);vm.runInContext(read('storage/persist-drain.js'),context);
    const store=window.dataStore;
    function use(adapter) {
        Object.assign(store,{DB_KEY:'db',CFG_KEY:'cfg',_readyState:'ready',_storage:adapter,_storageMode:adapter.mode,
            db:{lastModified:1,history:[{id:'h'}],health:{aiAdviceChat:Array.from({length:201},(_,i)=>({id:'msg'+i}))}},
            cfg:null});
        return store;
    }
    local.set('db','{"old":"untouched"}');
    return {window,store,use,local,calls,events,toasts,kv,ticks,localStorage,
        setFailLocal:value=>{failLocal=value;},setFailIdb:value=>{failIdb=value;},setFailMarker:value=>{failMarker=value;}};
}
for(const name of ['migration-local','bootstrap-local']) {
    test(name+': quota is a genuine rejected save; no pruning, no duplicate failed write, explicit retry persists all rows',async()=>{
        const h=harness();
        const adapter=name==='migration-local'?h.window.storageMigrate.createLocalAdapter({dbKey:'db'}):h.store.createLocalStorageAdapter();
        const store=h.use(adapter);
        h.setFailLocal(true);
        store.save({render:false,sync:false});
        const first=await Promise.allSettled([store.flush(),store.flush()]);
        assert.ok(first.every(r=>r.status==='rejected'&&r.reason.name==='QuotaExceededError'));
        assert.equal(h.calls.filter(x=>x.key==='db').length,1);
        assert.equal(store._dbDirty,true);
        assert.equal(store.db.health.aiAdviceChat.length,201);
        assert.equal(h.local.get('db'),'{"old":"untouched"}');
        assert.ok(h.events.some(args=>args[1]==='flush:failed'));
        assert.equal(h.events.some(args=>args[1]==='flush:success'),false);
        h.setFailLocal(false);
        await store.flush();
        assert.equal(store._dbDirty,false);
        assert.equal(JSON.parse(h.local.get('db')).health.aiAdviceChat.length,201);
        assert.equal(h.calls.filter(x=>x.key==='db').length,2);
    });
}
test('IDB compatibility mirror quota does not mask primary failure or delete chat; retry commits actual rows',async()=>{
    const h=harness(),store=h.use(h.window.storageMigrate.createIdbAdapter({dbKey:'db'}));
    h.kv.set('db',{lastModified:1,health:{},history:[]});
    await store._storage.read('db');
    h.setFailLocal(true);h.setFailIdb(true);
    store.save({render:false,sync:false});
    await assert.rejects(store.flush(),/primary failed/);
    assert.equal(h.calls.filter(x=>x.key.startsWith('db:emergency-v2:')).length,1);
    assert.equal(store._dbDirty,true);
    assert.equal(h.toasts.length,1,'a rejected primary write exposes the emergency mirror failure immediately');
    assert.doesNotMatch(h.toasts[0][0],/已保存到 IndexedDB/);
    assert.equal(store.db.health.aiAdviceChat.length,201);
    assert.equal(h.local.get('db'),'{"old":"untouched"}');
    h.setFailIdb(false);
    await store.flush();
    assert.equal(store._dbDirty,false);
    assert.equal(h.kv.get('db').advice.length,201);
    assert.deepEqual(h.kv.get('db').history,[{id:'h'}]);
    assert.equal(h.toasts.length,2);
    assert.match(h.toasts[1][0],/已保存到 IndexedDB/);
    assert.doesNotMatch(h.toasts[1][0],/已自动清理/);
    assert.equal(h.local.get('db'),'{"old":"untouched"}');
});
test('compatibility mirror warning appears only on degraded transition after native ACK, retains pending failure and re-arms on recovery',async()=>{
    const h=harness(), key='db', status=key+':compat-mirror-status-v1';
    h.kv.set(key,{lastModified:1,health:{},history:[]});
    async function save(failLocal,failIdb=false) {
        const adapter=h.window.storageMigrate.createIdbAdapter({dbKey:key});
        const store=h.use(adapter);
        await adapter.read(key);
        h.setFailLocal(failLocal);h.setFailIdb(failIdb);
        h.toasts.length=0;
        store.save({render:false,sync:false});
        if(failIdb) await assert.rejects(store.flush(),/primary failed/);
        else await store.flush();
        return h.toasts.map(t=>t[0]);
    }
    assert.match((await save(true)).join(' '),/已保存到 IndexedDB/);
    assert.equal(h.kv.get(status),'degraded');
    const repeated=await save(true);
    assert.deepEqual(repeated,[],'a promptly acknowledged save after reload does not flash a pending warning');
    assert.doesNotMatch(repeated.join(' '),/已保存到 IndexedDB/);
    const primaryFail=await save(true,true);
    assert.match(primaryFail.join(' '),/等待数据库保存/);
    assert.doesNotMatch(primaryFail.join(' '),/已保存到 IndexedDB/);
    assert.equal(h.kv.get(status),'degraded');
    await save(false);
    assert.equal(h.kv.get(status),'ok');
    assert.match((await save(true)).join(' '),/已保存到 IndexedDB/);
});
test('a genuinely slow pending save warns, and only its own resolved warning disappears after primary ACK',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const h=harness(), key='db', status=key+':compat-mirror-status-v1';
    h.kv.set(status,'degraded');
    let visible='', dismissals=0, release;
    h.window.toast.show=(msg)=>{visible=msg;h.toasts.push(msg);};
    h.window.document={getElementById:()=>({querySelector:()=>({textContent:visible}),classList:{remove:()=>{dismissals++;visible='';}}})};
    const manager=createWorkingRevision(key,h.window,h.localStorage,()=>false);
    manager.setTrusted(null,{lastModified:1});
    const next={lastModified:2,health:{}};
    manager.writePending(next,'test');
    const writing=manager.commit(next,'test',()=>new Promise(resolve=>{release=resolve;}));
    t.mock.timers.tick(1999);
    assert.deepEqual(h.toasts,[]);
    t.mock.timers.tick(1);
    assert.match(visible,/等待数据库保存/);
    release();await writing;
    assert.equal(dismissals,1);
    const latest={lastModified:3,health:{}};
    manager.writePending(latest,'test');
    const finishing=manager.commit(latest,'test',()=>new Promise(resolve=>{release=resolve;}));
    t.mock.timers.tick(2000);
    visible='其他保存错误';
    release();await finishing;
    assert.equal(dismissals,1);
    assert.equal(visible,'其他保存错误');
});
test('IDB synchronous emergency metadata projection does not serialize/history-chat bodies',async()=>{
    const h=harness(),store=h.use(h.window.storageMigrate.createIdbAdapter({dbKey:'db'}));
    h.kv.set('db',{lastModified:0,history:[],health:{}});
    await store._storage.read('db');
    const circular={id:'history'};
    circular.circular=circular;
    store.db.history=[circular]; // primary must reject non-JSON input, mirror omits collection
    assert.equal(store._storage.flushSync('db',store.db),true);
    const pending=[...h.local.entries()].find(([key])=>key.startsWith('db:emergency-v2:'));
    const parsed=JSON.parse(pending[1]).meta;
    assert.deepEqual(parsed.history,[]);
    assert.deepEqual(parsed.health.aiAdviceChat,[]);
    assert.equal(store.db.history[0],circular);
});
test('direct native-read failure is not silently treated as empty history/advice',async()=>{
    const h=harness(),adapter=h.window.storageMigrate.createIdbAdapter({dbKey:'db'});
    h.kv.set('db',{history:[],health:{aiAdviceChat:[]},lastModified:10});
    h.window.storageCollections={getAll:async()=>{throw Error('read failed');}};
    await assert.rejects(adapter.read('db'),/read failed/);
});

test('legacy migration cannot report success when its authority version marker cannot be persisted', async()=>{
    const h=harness();
    const db={lastModified:1,history:[{id:'old-h'}],health:{aiAdviceChat:[{id:'old-a'}]}};
    h.local.set('db',JSON.stringify(db));h.setFailMarker(true);
    const options={dbKey:'db',cfgKey:'cfg',storageVersionKey:'storageVersion',migrationFailedKey:'migration.failed',targetVersion:4};
    const result=await h.window.storageMigrate.migrateLocalToIdb(options,h.window.storageMigrate.createLocalAdapter({dbKey:'db'}));
    assert.equal(result.ok,false);
    assert.equal(result.authority,true);
    assert.ok([...h.local.keys()].some(key=>key.startsWith('storageVersion:migration-pending:')));
    assert.match(result.reason,/版本标记未保存/);
    assert.equal(h.local.get('db'),JSON.stringify(db));
    assert.equal(h.local.has('storageVersion'),false);
    assert.deepEqual(h.kv.get('db:history'),db.history);
    assert.deepEqual(h.kv.get('db:advice'),db.health.aiAdviceChat);
});


test('explicit local-only sync:false is retained by both explicit and ordinary flush; local-only adapter cannot arm cloud sync',async()=>{
    const h=harness(),store=h.use(h.window.storageMigrate.createLocalAdapter({dbKey:'db'}));
    let scheduled=0;h.window.sync={scheduleAutoPush:()=>scheduled++};
    store.save({render:false,sync:false});
    await store.flush({sync:false});
    assert.equal(scheduled,0);assert.equal(store._dbDirty,false);
    store.save({render:false,sync:false});
    await store.flush();
    assert.equal(scheduled,0);assert.equal(store._dbDirty,false);
    assert.equal(JSON.parse(h.local.get('db')).health.aiAdviceChat.length,201);
});
