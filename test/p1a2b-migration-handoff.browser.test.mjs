// @ts-nocheck
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {chromium} from 'playwright';
import {launchAuditBrowser} from './helpers/browser-launch.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),origin='http://rehab-migrate.test';
const scripts=['storage/idb.js','storage/idb-collections.js','storage/idb-advice-collections.js','storage/migrate.js','storage/legacy-local-migration.js','data-store.js','data-store-deferred.js'];
async function fixture(run){
    const {browser}=await launchAuditBrowser(chromium),ctx=await browser.newContext({serviceWorkers:'block'});
    const errors=[];
    try{
        await ctx.route(origin+'/**',async route=>{
            const url=new URL(route.request().url());if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>migration fixture</title>'});
            try{return route.fulfill({contentType:'text/javascript',body:await readFile(path.join(root,url.pathname))});}catch{return route.fulfill({status:404});}
        });
        const load=async page=>{await page.goto(origin);for(const src of scripts)await page.addScriptTag({url:origin+'/'+src});await page.evaluate(()=>Object.defineProperty(navigator,'locks',{value:undefined,configurable:true}));};
        const page=async()=>{const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await load(p);return p;};
        await run(page,load);assert.deepEqual(errors,[]);
    }finally{await ctx.close();await browser.close();}
}
const options={dbKey:'db',cfgKey:'cfg',storageVersionKey:'storageVersion',migrationFailedKey:'migration.failed',targetVersion:4,deferMigration:true};
test('plain HTTP simultaneous legacy migration atomically preserves no-ID rows and raw backup, exactly one publication',{timeout:60000},async()=>{
    await fixture(async page=>{
        const a=await page(),b=await page(),source={lastModified:11,history:[{name:'old action'}],health:{aiAdviceChat:[{role:'user',content:'old question'},{role:'assistant',content:'old answer'}]}};
        await a.evaluate(source=>{localStorage.setItem('db',JSON.stringify(source));localStorage.setItem('cfg','{"theme":"dark"}');},source);
        // Both pages must hold their own real intent before either native
        // transaction begins. This forces a simultaneous migration race.
        for(const tab of [a,b])await tab.evaluate(()=>{
            window.storageIdb.commitLegacyMigration=async payload=>{
                window.__migrationReady=true;await new Promise(resolve=>window.__releaseMigration=resolve);
                return (await import('/storage/legacy-migration-native.js')).commitLegacyMigration(window.storageIdb,payload);
            };
        });
        const migrate=p=>p.evaluate(async opts=>window.storageMigrate.migrateLocalToIdb(opts,window.storageMigrate.createLocalAdapter(opts)),options);
        const pending=[migrate(a),migrate(b)];await Promise.all([a,b].map(tab=>tab.waitForFunction(()=>window.__migrationReady)));
        await Promise.all([a,b].map(tab=>tab.evaluate(()=>window.__releaseMigration())));
        const results=await Promise.all(pending);
        const final=await a.evaluate(async opts=>{const {storageIdb,storageMigrate,storageCollections,adviceCollections}=window;const adapter=storageMigrate.createIdbAdapter(opts);return{snapshot:await adapter.read('db',{nativeOnly:true}),history:await storageCollections.getAll(),advice:await adviceCollections.getAll(),legacy:JSON.parse(localStorage.getItem('db:legacy-full')),marker:localStorage.getItem('storageVersion'),stamp:await storageIdb.get('db:working-revision-v1'),cfg:await storageIdb.get('cfg'),nativeRaw:await storageIdb.get('db:legacy-full-raw'),secure:isSecureContext,locks:!!navigator.locks};},options);
        assert.equal(results.filter(r=>r.proof).length,1);assert.ok(results.every(r=>r.ok&&r.authority));
        assert.equal(final.secure,false);assert.equal(final.locks,false);assert.equal(final.marker,'4');assert.ok(final.stamp);
        assert.deepEqual(final.legacy,source);assert.equal(final.nativeRaw,null);assert.deepEqual(final.cfg,{theme:'dark'});
        assert.deepEqual(final.history.map(r=>r.id),['history-legacy-1']);assert.deepEqual(final.advice.map(r=>r.id),['advice-legacy-1','advice-legacy-2']);
        assert.deepEqual(final.snapshot.health.aiAdviceChat.map(r=>r.content),['old question','old answer']);assert.equal(final.history[0].name,'old action');
    });
});
test('native migration abort rolls back every store and clears only own intent; retry persists local draft', {timeout:60000},async()=>{
    await fixture(async page=>{
        const a=await page();
        const outcome=await a.evaluate(async opts=>{
            const {storageIdb,storageMigrate,storageCollections,adviceCollections}=window;
            const source={lastModified:1,history:[{id:'h'}],health:{aiAdviceChat:[{id:'a'}]}};
            localStorage.setItem('db',JSON.stringify(source));await storageIdb.set('unrelated',{keep:true});
            const original=IDBObjectStore.prototype.put;let faulted=false;
            IDBObjectStore.prototype.put=function(row,...args){const req=original.call(this,row,...args);if(this.name==='ai_messages'&&!faulted){faulted=true;this.transaction.abort();}return req;};
            let failed;try{failed=await storageMigrate.migrateLocalToIdb(opts,storageMigrate.createLocalAdapter(opts));}finally{IDBObjectStore.prototype.put=original;}
            const rollback={root:await storageIdb.get('db'),history:await storageCollections.getAll(),advice:await adviceCollections.getAll(),fallback:await storageIdb.get('db:history'),stamp:await storageIdb.get('db:working-revision-v1'),marker:localStorage.getItem('storageVersion'),pending:Object.keys(localStorage).filter(k=>k.startsWith('storageVersion:migration-pending:')),raw:JSON.parse(localStorage.getItem('db'))};
            const local=storageMigrate.createLocalAdapter(opts);source.history.push({id:'new'});source.lastModified=2;await local.write('db',source);
            const retry=await storageMigrate.migrateLocalToIdb(opts,local),fresh=await storageMigrate.createIdbAdapter(opts).read('db',{nativeOnly:true});
            return{faulted,failed,rollback,retry,fresh,unrelated:await storageIdb.get('unrelated')};
        },options);
        assert.equal(outcome.faulted,true);assert.equal(outcome.failed.ok,false);assert.equal(outcome.failed.authority,false);
        assert.deepEqual(outcome.rollback.history,[]);assert.deepEqual(outcome.rollback.advice,[]);assert.equal(outcome.rollback.root,null);assert.equal(outcome.rollback.fallback,null);assert.equal(outcome.rollback.stamp,null);assert.equal(outcome.rollback.marker,null);assert.deepEqual(outcome.rollback.pending,[]);
        assert.equal(outcome.rollback.raw.history[0].id,'h');assert.equal(outcome.retry.ok,true);assert.deepEqual(outcome.fresh.history.map(r=>r.id),['h','new']);assert.deepEqual(outcome.unrelated,{keep:true});
    });
});
test('failed final marker leaves authoritative native commit and intent; reboot bypasses writable stale local copy',{timeout:60000},async()=>{
    await fixture(async(page,load)=>{
        const a=await page();
        const first=await a.evaluate(async opts=>{
            const {storageIdb,storageMigrate}=window,source={lastModified:1,history:[{id:'committed'}],health:{aiAdviceChat:[]}};
            localStorage.setItem('db',JSON.stringify(source));const adapter=storageMigrate.createLocalAdapter(opts);
            const old=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='storageVersion')throw new DOMException('marker quota','QuotaExceededError');return old.call(this,k,v);};
            let result;try{result=await storageMigrate.migrateLocalToIdb(opts,adapter);}finally{Storage.prototype.setItem=old;}
            let blocked=false;try{await adapter.write('db',{...source,lastModified:2});}catch{blocked=true;}
            const pending=Object.keys(localStorage).filter(k=>k.startsWith('storageVersion:migration-pending:'));
            // Simulate an uncooperative older tab changing the raw mirror.
            localStorage.setItem('db',JSON.stringify({...source,lastModified:99,history:[{id:'stale-legacy'}]}));
            return{result,blocked,pending,marker:localStorage.getItem('storageVersion'),stamp:await storageIdb.get('db:working-revision-v1')};
        },options);
        assert.equal(first.result.ok,false);assert.equal(first.result.authority,true);assert.equal(first.blocked,true);assert.equal(first.pending.length,1);assert.equal(first.marker,null);assert.ok(first.stamp);
        await load(a);
        const second=await a.evaluate(async opts=>{const adapter=await window.storageMigrate.createAdapter(opts);return {mode:adapter.mode,marker:localStorage.getItem('storageVersion'),raw:JSON.parse(localStorage.getItem('db')),fresh:await adapter.adapter.read('db'),stamp:await window.storageIdb.get('db:working-revision-v1')};},options);
        assert.equal(second.mode,'idb');assert.equal(second.marker,'4');assert.equal(second.raw.history[0].id,'stale-legacy');assert.equal(second.fresh.history[0].id,'committed');assert.equal(second.stamp,first.stamp);
    });
});
test('unknown existing native legacy rows are never erased or treated as writable local fallback',{timeout:60000},async()=>{
    await fixture(async(page,load)=>{
        const a=await page();
        const result=await a.evaluate(async opts=>{
            const {storageIdb,storageMigrate,storageCollections}=window;
            localStorage.setItem('db',JSON.stringify({lastModified:1,history:[{id:'local'}],health:{aiAdviceChat:[]}}));
            await storageIdb.set('db',{lastModified:8,history:[],health:{aiAdviceChat:[]}});await storageCollections.putMany([{id:'foreign'}]);
            const first=await storageMigrate.migrateLocalToIdb(opts,storageMigrate.createLocalAdapter(opts));
            let fallbackBlocked=false;try{await storageMigrate.createAdapter(opts);}catch(e){fallbackBlocked=e.code==='AUTHORITATIVE_IDB_UNAVAILABLE';}
            return{first,fallbackBlocked,native:await storageCollections.getAll(),root:await storageIdb.get('db'),pending:Object.keys(localStorage).filter(k=>k.startsWith('storageVersion:migration-pending:')).length};
        },options);
        assert.equal(result.first.ok,false);assert.equal(result.fallbackBlocked,true);assert.equal(result.native[0].id,'foreign');assert.equal(result.root.lastModified,8);assert.equal(result.pending,1);
        await load(a);const reboot=await a.evaluate(async opts=>{let blocked=false;try{await window.storageMigrate.createAdapter(opts);}catch(e){blocked=e.code==='AUTHORITATIVE_IDB_UNAVAILABLE';}return{blocked,keys:Object.keys(localStorage).filter(k=>k.startsWith('storageVersion:migration-pending:')),rows:await window.storageCollections.getAll()};},options);
        assert.equal(reboot.blocked,true);assert.deepEqual(reboot.keys,['storageVersion:migration-pending:blocked']);assert.equal(reboot.rows[0].id,'foreign');
    });
});

test('real same-page save waits migration barrier and commits through native CAS after own source publication/reload',{timeout:60000},async()=>{
    await fixture(async(page,load)=>{
        const a=await page();
        await a.evaluate(opts=>{
            const {storageMigrate,dataStore}=window,source={lastModified:1,history:[{id:'original'}],health:{aiAdviceChat:[]}};
            localStorage.setItem('db',JSON.stringify(source));localStorage.setItem('cfg','{"theme":"light"}');
            const adapter=storageMigrate.createLocalAdapter(opts);
            Object.assign(dataStore,{DB_KEY:'db',CFG_KEY:'cfg',_readyState:'ready',_storage:adapter,_storageMode:'localStorage',db:adapter.read('db'),cfg:adapter.read('cfg')});
            window.data=dataStore;
            window.storageIdb.commitLegacyMigration=async payload=>{
                window.__migrationReady=true;await new Promise(resolve=>window.__releaseMigration=resolve);
                return (await import('/storage/legacy-migration-native.js')).commitLegacyMigration(window.storageIdb,payload);
            };
            window.__migrationPromise=dataStore.runDeferredStoreTask('runStorageMigration',opts);
        },options);
        await a.waitForFunction(()=>window.__migrationReady&&!!window.data._storageMigrationPromise);
        const waiting=await a.evaluate(()=>{
            window.data.db.history.push({id:'same-page'});window.data.save({render:false,sync:false});
            window.__flushDone=false;window.__flush=window.data.flush({sync:false}).then(()=>window.__flushDone=true);
            return{raw:JSON.parse(localStorage.getItem('db')),dirty:window.data._dbDirty,pending:Object.keys(localStorage).filter(k=>k.startsWith('storageVersion:migration-pending:')).length};
        });
        assert.deepEqual(waiting.raw.history,[{id:'original'}]);assert.equal(waiting.dirty,true);assert.equal(waiting.pending,1);
        assert.equal(await a.evaluate(()=>window.__flushDone),false);
        const outcome=await a.evaluate(async()=>{window.__releaseMigration();const migration=await window.__migrationPromise;await window.__flush;return{migration,done:window.__flushDone,mode:window.data._storageMode,dirty:window.data._dbDirty,rows:await window.storageCollections.getAll()};});
        assert.equal(outcome.migration.ok,true);assert.equal(outcome.done,true);assert.equal(outcome.mode,'idb');assert.equal(outcome.dirty,false);assert.deepEqual(outcome.rows.map(r=>r.id),['original','same-page']);
        await load(a);
        const fresh=await a.evaluate(async opts=>(await window.storageMigrate.createAdapter(opts)).adapter.read('db'),options);
        assert.deepEqual(fresh.history.map(r=>r.id),['original','same-page']);
    });
});

test('local legacy-full quota falls back to exact private native raw backup; fault rolls back raw and all migration stores',{timeout:60000},async()=>{
    await fixture(async page=>{
        const a=await page();
        const result=await a.evaluate(async opts=>{
            const {storageIdb,storageMigrate}=window;
            const raw=' { "lastModified": 1, "history": [{"id":"h"}], "health":{"aiAdviceChat":[{"id":"a"}]} } ';
            localStorage.setItem('db',raw);
            const localPut=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='db:legacy-full')throw new DOMException('legacy quota','QuotaExceededError');return localPut.call(this,k,v);};
            const nativePut=IDBObjectStore.prototype.put;let injected=false;
            IDBObjectStore.prototype.put=function(value,...args){const req=nativePut.call(this,value,...args);if(this.name==='kv'&&args[0]==='db:legacy-full-raw'&&!injected){injected=true;this.transaction.abort();}return req;};
            let failed;try{failed=await storageMigrate.migrateLocalToIdb(opts,storageMigrate.createLocalAdapter(opts));}finally{IDBObjectStore.prototype.put=nativePut;}
            const rollback={root:await storageIdb.get('db'),backup:await storageIdb.get('db:legacy-full-raw'),raw:localStorage.getItem('db')};
            let retry;try{retry=await storageMigrate.migrateLocalToIdb(opts,storageMigrate.createLocalAdapter(opts));}finally{Storage.prototype.setItem=localPut;}
            const a=storageMigrate.createIdbAdapter(opts),current=await a.read('db');current.lastModified=2;await a.write('db',current);
            const {prepareSyncStorage}=await import('/storage/staged-snapshot.js');
            const data=window.data={DB_KEY:'db',_storage:a,_readyState:'ready',db:current,cfg:{}};prepareSyncStorage(data);
            const archive=await a.readTrustedSnapshot('db');
            return{raw,injected,failed,rollback,retry,nativeRaw:await storageIdb.get('db:legacy-full-raw'),localRaw:localStorage.getItem('db:legacy-full'),archive};
        },options);
        assert.equal(result.injected,true);assert.equal(result.failed.ok,false);assert.equal(result.failed.authority,false);
        assert.equal(result.rollback.root,null);assert.equal(result.rollback.backup,null);assert.equal(result.rollback.raw,result.raw);
        assert.equal(result.retry.ok,true);assert.equal(result.nativeRaw,result.raw);assert.equal(result.localRaw,null);
        assert.equal(result.archive.snapshot.lastModified,2);assert.equal('legacy-full-raw' in result.archive.snapshot,false);assert.deepEqual(result.archive.snapshot.history,[{id:'h'}]);
    });
});
