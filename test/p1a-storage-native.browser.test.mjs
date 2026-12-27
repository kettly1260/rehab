// @ts-nocheck
/* global storageIdb, storageCollections, adviceCollections, dataStore, storageMigrate */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const sources=['storage/idb.js','storage/idb-collections.js','storage/idb-advice-collections.js','storage/migrate.js','data-store.js'];
const assets=new Map([...sources,'storage/local-restore-generation.js','storage/local-restore-adapter.js','storage/local-backup-ai.js','storage/working-revision.js','storage/emergency-recovery-selection.js','storage/goal-emergency-codec.js','storage/goal-emergency-journal.js','storage/working-row-commit.js','storage/persist-drain.js','storage/ready-waiter.js'].map(name=>['/'+name,readFileSync(new URL('../'+name,import.meta.url),'utf8')]));
async function fixture(run) {
    const server=createServer((req,res)=>{const asset=assets.get(req.url);if(asset)return res.writeHead(200,{'content-type':'text/javascript; charset=utf-8','cache-control':'no-store'}).end(asset);res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}).end('<!doctype html><title>synthetic storage fixture</title>');});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin='http://127.0.0.1:'+server.address().port;
    let browser,context;
    try{
        ({browser}=await launchAuditBrowser(chromium));
        context=await browser.newContext({serviceWorkers:'block'});
        const requests=[],errors=[];
        await context.route(url=>url.origin!==origin,async route=>{requests.push(route.request().url());await route.abort();});
        const page=await context.newPage();
        page.on('pageerror',error=>errors.push(error.message));
        const load=async()=>{
            await page.goto(origin);for(const name of sources)await page.addScriptTag({url:origin+'/'+name});
            await page.evaluate(()=>{window.loadAppScript=name=>new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/'+name+'.js';script.onload=resolve;script.onerror=reject;document.head.append(script);});});
        };
        await load();
        await run(page,load);
        assert.deepEqual(requests,[]);
        assert.deepEqual(errors,[]);
    }finally{await context?.close();await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
test('native real quota: compatibility mirror fails once; atomic IDB retains full pressure snapshot and 20k cold conversations after reload',{timeout:60000},async()=>{
    await fixture(async(page,load)=>{
        const saved=await page.evaluate(async()=>{
            const key='rehab_pro_universal_db',oldMirror='{"oldMirror":true}';
            localStorage.setItem(key,oldMirror);localStorage.setItem(key+':legacy-full','{"legacy":"retained"}');
            const count=20000,history=Array.from({length:5000},(_,i)=>({id:'h'+i,updatedAt:i+1}));
            const advice=Array.from({length:count},(_,i)=>({id:'chat'+i,role:i%2?'user':'assistant',content:'synthetic '+i,updatedAt:i+1}));
            const meta={lastModified:1,history:[],health:{aiAdviceChat:[],weights:[{id:'baseline-weight',value:88}]}};
            const revisions=await import('/storage/working-revision.js');
            const write=async(split,options={})=>{const state=await storageIdb.getBackupState(key);return storageIdb.writeWorkingSnapshot(key,split,{expectedRevision:revisions.revisionState(state.revision,state.value),nextRevision:revisions.newRevision(),...options});};
            await write({meta,history,advice},{replaceAdvice:true});
            const baseRevision=adviceCollections.sessionIndexRevision;
            // Intentionally exceed browser localStorage quota without modifying
            // its quota setting. Native IndexedDB remains authoritative.
            const foods=Array.from({length:50000},(_,i)=>({id:'food'+i,note:'synthetic-only '.repeat(10)}));
            const notices=[],events=[];
            window.toast={show:(...args)=>notices.push(args),sanitize:error=>error?.message||String(error)};
            window.errorBus={event:(...args)=>events.push(args)};
            const original=Storage.prototype.setItem;
            let attempts=0,quotaFailures=0;
            Storage.prototype.setItem=function(k,v){
                if(!k.startsWith(key+':emergency-v2:'))return original.call(this,k,v);
                attempts++;
                try{return original.call(this,k,v);}catch(e){if(e.name==='QuotaExceededError')quotaFailures++;throw e;}
            };
            try{
                Object.assign(dataStore,{DB_KEY:key,CFG_KEY:'cfg',_readyState:'ready',_storageMode:'idb',_storage:storageMigrate.createIdbAdapter({dbKey:key}),cfg:null,
                    db:{lastModified:2,history,health:{aiAdviceChat:[...advice.slice(-201),{id:'new-user',role:'user',content:'fresh',updatedAt:count+1},{id:'new-assistant',role:'assistant',content:'fresh response',updatedAt:count+2}],weights:meta.health.weights,foodLogs:foods}}});
                await dataStore._storage.read(key);
                dataStore.save({render:false,sync:false});
                await dataStore.flush();
                const root=await storageIdb.get(key);
                const old=await adviceCollections.getById('chat0');
                return{attempts,quotaFailures,dirty:dataStore._dbDirty,notices:JSON.stringify(notices),rootFoods:root.health.foodLogs.length,working:dataStore.db.health.aiAdviceChat.length,history:await storageCollections.count(),advice:await adviceCollections.count(),oldContent:old.content,mirror:localStorage.getItem(key),legacy:localStorage.getItem(key+':legacy-full'),revisionAdvanced:adviceCollections.sessionIndexRevision>baseRevision,committed:events.some(e=>e[1]==='flush:success')};
            }finally{Storage.prototype.setItem=original;}
        });
        assert.equal(saved.attempts,1);
        assert.equal(saved.quotaFailures,1);
        assert.equal(saved.dirty,false);
        assert.equal(saved.rootFoods,50000);
        assert.equal(saved.working,203);
        assert.equal(saved.history,5000);
        assert.equal(saved.advice,20002);
        assert.equal(saved.oldContent,'synthetic 0');
        assert.equal(saved.mirror,'{"oldMirror":true}');
        assert.equal(saved.legacy,'{"legacy":"retained"}');
        assert.equal(saved.revisionAdvanced,true);
        assert.equal(saved.committed,true);
        assert.match(saved.notices,/已保存到 IndexedDB/);
        assert.doesNotMatch(saved.notices,/已自动清理/);
        await load();
        const restored=await page.evaluate(async()=>{
            const key='rehab_pro_universal_db';
            const db=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return{history:db.history.length,advice:db.health.aiAdviceChat.length,food:db.health.foodLogs.length,weight:db.health.weights[0].value,earliest:db.health.aiAdviceChat.find(x=>x.id==='chat0').content,newest:db.health.aiAdviceChat.find(x=>x.id==='new-assistant').content};
        });
        assert.deepEqual(restored,{history:5000,advice:20002,food:50000,weight:88,earliest:'synthetic 0',newest:'fresh response'});
        // A new page must not repeat the already-acknowledged compatibility
        // status during another large native save. The new write is real.
        const repeated=await page.evaluate(async()=>{
            const key='rehab_pro_universal_db', adapter=storageMigrate.createIdbAdapter({dbKey:key});
            const db=await adapter.read(key), notices=[];
            window.toast={show:(...args)=>notices.push(args),sanitize:e=>String(e?.message||e)};
            Object.assign(dataStore,{DB_KEY:key,CFG_KEY:'cfg',_readyState:'ready',_storageMode:'idb',_storage:adapter,cfg:null,db});
            db.health.aiAdviceChat=db.health.aiAdviceChat.slice(-203);
            db.health.weights[0].value=89;
            dataStore.save({render:false,sync:false});await dataStore.flush();
            const root=await storageIdb.get(key);
            return {status:await storageIdb.get(key+':compat-mirror-status-v1'),notices:JSON.stringify(notices),rootFood:root.health.foodLogs.length,weight:root.health.weights[0].value,advice:await adviceCollections.count(),history:await storageCollections.count(),dirty:dataStore._dbDirty};
        });
        assert.equal(repeated.status,'degraded');
        assert.doesNotMatch(repeated.notices,/已保存到 IndexedDB/);
        assert.deepEqual({rootFood:repeated.rootFood,weight:repeated.weight,advice:repeated.advice,history:repeated.history,dirty:repeated.dirty},{rootFood:50000,weight:89,advice:20002,history:5000,dirty:false});
    });
});
test('cold reload with a known degraded compatibility copy does not flash a warning on a prompt native save',{timeout:60000},async()=>{
    await fixture(async(page,load)=>{
        const key='rehab_pro_universal_db';
        await page.evaluate(async key=>{
            const revisions=await import('/storage/working-revision.js');
            await storageIdb.writeWorkingSnapshot(key,{meta:{lastModified:1,history:[],health:{aiAdviceChat:[],weights:[{id:'w',value:61}]}},history:[],advice:[]},{expectedRevision:revisions.revisionState(null,null),nextRevision:revisions.newRevision()});
            await storageIdb.set(key+':compat-mirror-status-v1','degraded');
        },key);
        for(const weight of [62,63]) {
            await load();
            const result=await page.evaluate(async({key,weight})=>{
                const adapter=storageMigrate.createIdbAdapter({dbKey:key}),db=await adapter.read(key),notices=[];
                window.toast={show:(msg)=>notices.push(msg),sanitize:e=>String(e.message||e)};
                const original=Storage.prototype.setItem;
                Storage.prototype.setItem=function(k,v){if(k.startsWith(key+':emergency-v2:'))throw new DOMException('synthetic quota','QuotaExceededError');return original.call(this,k,v);};
                try {
                    Object.assign(dataStore,{DB_KEY:key,CFG_KEY:'cfg',_readyState:'ready',_storageMode:'idb',_storage:adapter,cfg:null,db});
                    db.health.weights[0].value=weight;
                    dataStore.save({render:false,sync:false});await dataStore.flush();
                    return {notices,weight:(await storageIdb.get(key)).health.weights[0].value,dirty:dataStore._dbDirty,status:await storageIdb.get(key+':compat-mirror-status-v1')};
                } finally {Storage.prototype.setItem=original;}
            },{key,weight});
            assert.deepEqual(result,{notices:[],weight,dirty:false,status:'degraded'});
        }
    });
});
test('native transaction faults rollback metadata, history clear and advice upsert; real restore fences and retry preserve authority',{timeout:60000},async()=>{
    await fixture(async page=>{
        const outcome=await page.evaluate(async()=>{
            const key='db';
            const initial={meta:{lastModified:10,health:{aiAdviceChat:[]},history:[]},history:[{id:'old-h',updatedAt:1}],advice:[{id:'old-a',content:'cold',updatedAt:1}]};
            const next={meta:{lastModified:20,health:{aiAdviceChat:[]},history:[]},history:[{id:'new-h',updatedAt:20}],advice:[{id:'new-a',content:'new',updatedAt:20}]};
            const read=async()=>({root:await storageIdb.get(key),history:(await storageCollections.getAll()).map(x=>x.id).sort(),advice:(await adviceCollections.getAll()).map(x=>x.id).sort()});
            const revisions=await import('/storage/working-revision.js');
            const write=async(split,options={})=>{const state=await storageIdb.getBackupState(key);return storageIdb.writeWorkingSnapshot(key,split,{expectedRevision:revisions.revisionState(state.revision,state.value),nextRevision:revisions.newRevision(),...options});};
            await write(initial,{replaceAdvice:true});
            const before=await read(),failures=[];
            const original=IDBObjectStore.prototype.put;
            for(const target of ['kv','history','ai_messages','async-abort','kv-queued-abort','history-queued-abort']){
                let injected=false;
                IDBObjectStore.prototype.put=function(value,...args){
                    if(target!=='async-abort'&&this.name===target&&!injected){injected=true;throw new DOMException('synthetic quota','QuotaExceededError');}
                    const request=original.call(this,value,...args);
                    if(target===this.name+'-queued-abort'&&!injected){
                        injected=true;
                        this.transaction.abort();
                    }
                    if(target==='async-abort'&&this.name==='ai_messages'&&!injected){
                        injected=true;const tx=this.transaction;request.addEventListener('success',()=>tx.abort(),{once:true});
                    }
                    return request;
                };
                let rejected=false;
                try{await write(next);}catch{rejected=true;}
                finally{IDBObjectStore.prototype.put=original;}
                failures.push({target,injected,rejected,readback:await read()});
            }
            let staleReconciliation=false;
            try{await write(next,{replaceAdvice:true,expectedLastModified:9});}catch{staleReconciliation=true;}
            const afterStale=await read();
            await storageIdb.set('__rehabLocalRestoreNext',{databaseName:'fixture-generation'});
            let staleTab=false,staleCoach=false;
            try{await write(next);}catch{staleTab=true;}
            try{await adviceCollections.putCoachTurn(key,next.advice);}catch{staleCoach=true;}
            const afterGeneration=await read();
            await storageIdb.remove('__rehabLocalRestoreNext');
            await storageIdb.set(key+':backup-recovery-v1',{revision:1});
            let sealed=false;
            try{await write(next);}catch{sealed=true;}
            const afterSealed=await read();
            await storageIdb.remove(key+':backup-recovery-v1');
            await write(next);
            const afterOrdinary=await read();
            await write(next,{replaceAdvice:true,expectedLastModified:20});
            const afterReplacement=await read();
            const events=[];
            window.errorBus={event:(...args)=>events.push(args)};
            window.toast={show:()=>{},sanitize:error=>error?.message};
            Object.assign(dataStore,{DB_KEY:key,CFG_KEY:'cfg',cfg:null,_readyState:'ready',_storageMode:'idb',_storage:storageMigrate.createIdbAdapter({dbKey:key}),
                db:{lastModified:21,history:[{id:'retry-h',updatedAt:21}],health:{aiAdviceChat:[{id:'retry-a',content:'retry',updatedAt:21}]}}});
            await dataStore._storage.read(key);
            IDBObjectStore.prototype.put=function(value,...args){
                if(this.name==='ai_messages')throw new DOMException('synthetic quota','QuotaExceededError');
                return original.call(this,value,...args);
            };
            dataStore.save({render:false,sync:false});
            let retryRejected=false;
            try{await dataStore.flush();}catch{retryRejected=true;}finally{IDBObjectStore.prototype.put=original;}
            const dirtyAfterFailure=dataStore._dbDirty,afterRetryFailure=await read();
            const mirrorAfterFailure=JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:')))).meta;
            const falseSuccess=events.some(e=>e[1]==='flush:success');
            await dataStore.flush();
            const afterRetry=await read();
            return{before,failures,staleReconciliation,afterStale,staleTab,staleCoach,afterGeneration,sealed,afterSealed,afterOrdinary,afterReplacement,retryRejected,dirtyAfterFailure,afterRetryFailure,mirrorAfterFailure,falseSuccess,afterRetry,dirtyAfterRetry:dataStore._dbDirty};
        });
        for(const failure of outcome.failures){
            assert.equal(failure.injected,true,failure.target);
            assert.equal(failure.rejected,true,failure.target);
            assert.deepEqual(failure.readback,outcome.before,failure.target);
        }
        assert.equal(outcome.staleReconciliation,true);
        assert.deepEqual(outcome.afterStale,outcome.before);
        assert.equal(outcome.staleTab,true);
        assert.equal(outcome.staleCoach,true);
        assert.deepEqual(outcome.afterGeneration,outcome.before);
        assert.equal(outcome.sealed,true);
        assert.deepEqual(outcome.afterSealed,outcome.before);
        assert.equal(outcome.afterOrdinary.root.lastModified,20);
        assert.deepEqual(outcome.afterOrdinary.history,['new-h']);
        assert.deepEqual(outcome.afterOrdinary.advice,['new-a','old-a']);
        assert.deepEqual(outcome.afterReplacement.advice,['new-a']);
        assert.equal(outcome.retryRejected,true);
        assert.equal(outcome.dirtyAfterFailure,true);
        assert.equal(outcome.falseSuccess,false);
        assert.deepEqual(outcome.afterRetryFailure,outcome.afterReplacement);
        assert.ok(outcome.mirrorAfterFailure.lastModified>outcome.afterRetryFailure.root.lastModified);
        assert.deepEqual(outcome.mirrorAfterFailure.history,[],'mirror is metadata only; not proof of primary completion');
        assert.equal(outcome.dirtyAfterRetry,false);
        assert.deepEqual(outcome.afterRetry.history,['retry-h']);
        assert.deepEqual(outcome.afterRetry.advice,['new-a','retry-a']);
    });
});

test('immediate reload after primary failure warns about metadata-only emergency recovery and never invents unsaved rows',{timeout:60000},async()=>{
    await fixture(async(page,load)=>{
        const failure=await page.evaluate(async()=>{
            const key='db';
            const revisions=await import('/storage/working-revision.js');
            const write=async(split,options={})=>{const state=await storageIdb.getBackupState(key);return storageIdb.writeWorkingSnapshot(key,split,{expectedRevision:revisions.revisionState(state.revision,state.value),nextRevision:revisions.newRevision(),...options});};
            await write({meta:{lastModified:10,history:[],health:{aiAdviceChat:[],profile:{name:'previous'}}},history:[{id:'durable-h'}],advice:[{id:'durable-a'}]},{replaceAdvice:true});
            Object.assign(dataStore,{DB_KEY:key,CFG_KEY:'cfg',cfg:null,_readyState:'ready',_storageMode:'idb',_storage:storageMigrate.createIdbAdapter({dbKey:key}),db:{lastModified:20,history:[{id:'unsaved-h'}],health:{aiAdviceChat:[{id:'unsaved-a'}],profile:{name:'newer setting'}}}});
            await dataStore._storage.read(key);
            const original=IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put=function(value,...args){if(this.name==='ai_messages')throw new DOMException('synthetic failure','QuotaExceededError');return original.call(this,value,...args);};
            dataStore.save({render:false,sync:false});
            let rejected=false;
            try{await dataStore.flush();}catch{rejected=true;}finally{IDBObjectStore.prototype.put=original;}
            return{rejected,dirty:dataStore._dbDirty,mirror:JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:')))).meta,primary:await storageIdb.get(key)};
        });
        assert.equal(failure.rejected,true);assert.equal(failure.dirty,true);
        assert.ok(failure.mirror.lastModified>failure.primary.lastModified);
        assert.deepEqual(failure.mirror.history,[]);assert.deepEqual(failure.mirror.health.aiAdviceChat,[]);
        await load();
        let cancelled=false;page.once('dialog',async dialog=>{cancelled=true;await dialog.dismiss();});
        const unchanged=await page.evaluate(async()=>{const adapter=storageMigrate.createIdbAdapter({dbKey:'db'});const db=await adapter.read('db');return{profile:db.health.profile.name,blocked:adapter.blocked,slots:Object.keys(localStorage).filter(k=>k.startsWith('db:emergency-v2:')).length};});
        assert.equal(cancelled,true);assert.deepEqual(unchanged,{profile:'previous',blocked:false,slots:1});
        await load();
        let confirmed=false;page.once('dialog',async dialog=>{confirmed=true;await dialog.accept();});
        const recovered=await page.evaluate(async()=>{
            const notices=[],events=[];
            window.toast={show:(...args)=>notices.push(args)};
            window.errorBus={event:(...args)=>events.push(args)};
            const adapter=storageMigrate.createIdbAdapter({dbKey:'db'});
            const db=await adapter.read('db');
            return{name:db.health.profile.name,history:db.history.map(x=>x.id),advice:db.health.aiAdviceChat.map(x=>x.id),notices,events};
        });
        assert.equal(confirmed,true);
        assert.equal(recovered.name,'newer setting');
        assert.deepEqual(recovered.history,['durable-h']);
        assert.deepEqual(recovered.advice,['durable-a']);
        assert.equal(recovered.events.filter(e=>e[1]==='emergency-metadata-recovered').length,1);
        assert.match(recovered.notices[0][0],/上次未保存的新增记录无法保证恢复/);
        assert.doesNotMatch(recovered.notices[0][0],/已完整恢复/);
    });
});

test('restored-generation writer also safely rejects queued native aborts and preserves nested callback errors',{timeout:30000},async()=>{
    await fixture(async page=>{
        const outcome=await page.evaluate(async()=>{
            const {writeRestoredWorking}=await import('/storage/local-restore-generation.js');
            const db=await new Promise((resolve,reject)=>{
                const r=indexedDB.open('rehab_pro_restore_'+'a'.repeat(32),4);
                r.onupgradeneeded=()=>{r.result.createObjectStore('kv');r.result.createObjectStore('history',{keyPath:'id'});r.result.createObjectStore('ai_messages',{keyPath:'id'});};
                r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
            });
            const storage={open:async()=>db},key='restored-fixture';
            const read=async()=>{
                const tx=db.transaction(['kv','history','ai_messages'],'readonly');
                const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
                const revision=tx.objectStore('kv').get(key+':working-revision-v1'),root=tx.objectStore('kv').get(key),history=tx.objectStore('history').getAll(),advice=tx.objectStore('ai_messages').getAll();
                await done;
                return [root.result,history.result,advice.result,revision.result];
            };
            const original={meta:{lastModified:1},history:[{id:'old-h'}],advice:[{id:'old-a',updatedAt:1}]};
            const next={meta:{lastModified:2},history:[{id:'new-h'}],advice:[{id:'new-a',updatedAt:2}]};
            const revisions=await import('/storage/working-revision.js');
            const write=async split=>{const [meta,,,stamp]=await read();return writeRestoredWorking(storage,key,split,{expectedRevision:revisions.revisionState(stamp,meta),nextRevision:revisions.newRevision()});};
            await write(original);
            const before=await read(),failures=[];
            for(const target of ['kv','history','nested-advice']){
                let injected=false,error;
                const put=IDBObjectStore.prototype.put,add=IDBObjectStore.prototype.add;
                const intercept=method=>function(value,...args){
                    if(target==='nested-advice'&&this.name==='ai_messages'&&!injected){
                        injected=true;throw new DOMException('synthetic nested write failure','QuotaExceededError');
                    }
                    const request=method.call(this,value,...args);
                    if(target===this.name&&!injected){injected=true;this.transaction.abort();}
                    return request;
                };
                IDBObjectStore.prototype.put=intercept(put);
                IDBObjectStore.prototype.add=intercept(add);
                try{await write(next);}catch(caught){error={name:caught.name,message:caught.message};}
                finally{IDBObjectStore.prototype.put=put;IDBObjectStore.prototype.add=add;}
                failures.push({target,injected,error,readback:await read()});
            }
            db.close();
            return{before,failures};
        });
        for(const failure of outcome.failures){
            assert.equal(failure.injected,true,failure.target);
            assert.ok(failure.error,failure.target);
            assert.deepEqual(failure.readback,outcome.before,failure.target);
        }
        const nested=outcome.failures.find(failure=>failure.target==='nested-advice');
        assert.deepEqual(nested.error,{name:'QuotaExceededError',message:'synthetic nested write failure'});
    });
});

test('native same-origin stale writer CAS preserves history tombstone and rejects stale emergency replay', {timeout:60000}, async()=>{
    await fixture(async(page,load)=>{
        const origin=new URL(page.url()).origin, key='db';
        const seed=await page.evaluate(async()=>{
            const adapter=storageMigrate.createIdbAdapter({dbKey:'db'});
            await adapter.read('db');
            const value={lastModified:1,history:[{id:'deleted-later',duration:60}],health:{aiAdviceChat:[],goal:70}};
            await adapter.write('db',value);
            return await storageIdb.getBackupState('db');
        });
        assert.ok(seed.revision);
        const other=await page.context().newPage();
        const errors=[];other.on('pageerror',e=>errors.push(e.message));
        try{
            await other.goto(origin);for(const name of sources)await other.addScriptTag({url:origin+'/'+name});
            for(const tab of [page,other])await tab.evaluate(async()=>{window.__casAdapter=storageMigrate.createIdbAdapter({dbKey:'db'});window.__casDb=await window.__casAdapter.read('db');});
            const early=await page.evaluate(async()=>{
                const data=window.__casDb;data.lastModified=2;data.history[0].deleted=true;data.history.push({id:'A-new'});
                window.__casAdapter.flushSync('db',data);await window.__casAdapter.write('db',data);
                return await storageIdb.getBackupState('db');
            });
            assert.notEqual(early.revision,seed.revision);
            const failure=await other.evaluate(async()=>{
                const data=window.__casDb;data.lastModified=3;data.health.goal=72;
                Object.assign(dataStore,{db:data,_storage:window.__casAdapter,_storageMode:'idb'});
                dataStore._initHistoryApi();
                dataStore.history.update({...data.history[0],duration:90});
                dataStore.history.append({id:'B-uncommitted',duration:10});
                dataStore.history.deleteById('B-uncommitted');
                const rawBeforeFlush=await storageCollections.getAll();
                window.__casAdapter.flushSync('db',data);
                const pending=Object.keys(localStorage).filter(k=>k.startsWith('db:emergency-v2:'));
                let code;try{await window.__casAdapter.write('db',data);}catch(error){code=error.code;}
                return{code,pending,rawBeforeFlush,localGoal:data.health.goal,localDuration:data.history.find(row=>row.id==='deleted-later').duration,shared:JSON.parse(localStorage.getItem('db')),native:await storageIdb.getBackupState('db')};
            });
            assert.equal(failure.code,'STALE_WORKING_SNAPSHOT');
            assert.equal(failure.pending.length,1);
            assert.equal(failure.localGoal,72);assert.equal(failure.localDuration,90);
            assert.ok(failure.rawBeforeFlush.some(row=>row.id==='A-new'));
            assert.ok(failure.rawBeforeFlush.some(row=>row.id==='deleted-later'&&row.deleted&&row.duration===60));
            assert.ok(!failure.rawBeforeFlush.some(row=>row.id==='B-uncommitted'));
            assert.equal(failure.shared.lastModified,2);assert.equal(failure.native.revision,early.revision);
            // A newer valid commit survives a stale-slot crash/reload, no replay.
            await load();
            const recovered=await page.evaluate(async()=>{
                const adapter=storageMigrate.createIdbAdapter({dbKey:'db'});
                const data=await adapter.read('db');
                const before=JSON.parse(JSON.stringify(data));
                data.lastModified=4;data.health.goal=69;await adapter.write('db',data);
                data.lastModified=5;data.health.goal=68;await adapter.write('db',data);
                return{before,final:await storageIdb.getBackupState('db')};
            });
            assert.equal(recovered.before.health.goal,70);
            assert.ok(recovered.before.history.some(row=>row.id==='A-new'));
            assert.ok(recovered.before.history.some(row=>row.id==='deleted-later'&&row.deleted&&row.duration===60));
            assert.equal(recovered.final.value.health.goal,68);assert.equal(recovered.final.value.lastModified,5);
            assert.deepEqual(errors,[]);
        }finally{await other.close();}
    });
});

test('native compatible multi-draft recovery explicitly uses durable snapshot or remains read-only, retaining both drafts', {timeout:60000}, async()=>{
    await fixture(async page=>{
        await page.evaluate(async()=>{
            const key='db';const seed=storageMigrate.createIdbAdapter({dbKey:key});await seed.read(key);
            const value={lastModified:1,history:[{id:'durable'}],health:{aiAdviceChat:[],goal:70}};await seed.write(key,value);
            const a=storageMigrate.createIdbAdapter({dbKey:key}),b=storageMigrate.createIdbAdapter({dbKey:key});
            const one=await a.read(key),two=await b.read(key);
            one.lastModified=2;one.health.goal=71;a.flushSync(key,one);
            two.lastModified=3;two.health.goal=72;b.flushSync(key,two);
        });
        let dismissed=false;page.once('dialog',async dialog=>{dismissed=true;await dialog.dismiss();});
        const readonly=await page.evaluate(async()=>{const a=storageMigrate.createIdbAdapter({dbKey:'db'}),data=await a.read('db');let code;try{data.lastModified=4;await a.write('db',data);}catch(error){code=error.code;}return{goal:data.health.goal,code,slots:Object.keys(localStorage).filter(k=>k.startsWith('db:emergency-v2:')).length};});
        assert.equal(dismissed,true);assert.deepEqual(readonly,{goal:70,code:'STALE_WORKING_SNAPSHOT',slots:2});
        let accepted=false;page.once('dialog',async dialog=>{accepted=true;await dialog.accept();});
        const continued=await page.evaluate(async()=>{const a=storageMigrate.createIdbAdapter({dbKey:'db'}),data=await a.read('db');const base=data.health.goal;data.health.goal=69;data.lastModified=5;await a.write('db',data);return{base,goal:(await storageIdb.get('db')).health.goal,slots:Object.keys(localStorage).filter(k=>k.startsWith('db:emergency-v2:')).length};});
        assert.equal(accepted,true);assert.deepEqual(continued,{base:70,goal:69,slots:2});
    });
});

test('native read refuses mixed root and history hydration when another committed writer changes revision mid-read', {timeout:60000}, async()=>{
    await fixture(async page=>{
        const outcome=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});
            await a.read(key);await a.write(key,{lastModified:1,history:[{id:'old'}],health:{aiAdviceChat:[],goal:70}});
            const b=storageMigrate.createIdbAdapter({dbKey:key}),next=await b.read(key);
            next.lastModified=2;next.health.goal=71;next.history.push({id:'new'});
            const original=storageCollections.getAll;let interrupted=false;
            storageCollections.getAll=async function(...args){if(!interrupted){interrupted=true;await b.write(key,next);}return original.apply(this,args);};
            let error,code;try{await storageMigrate.createIdbAdapter({dbKey:key}).read(key);}catch(e){error=e.message;code=e.code;}finally{storageCollections.getAll=original;}
            const fresh=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return{interrupted,error,code,fresh};
        });
        assert.equal(outcome.interrupted,true);assert.equal(outcome.code,'STALE_WORKING_SNAPSHOT');assert.match(outcome.error,/其他页面已保存更新.*草稿仍在/);
        assert.equal(outcome.fresh.health.goal,71);assert.deepEqual(outcome.fresh.history.map(x=>x.id).sort(),['new','old']);
    });
});

test('native Coach touched-row ACK advances own coherent stamp, blocks old whole snapshot and rolls back a queued native abort', {timeout:60000}, async()=>{
    await fixture(async page=>{
        const outcome=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const source={lastModified:1,history:[{id:'receipt',duration:60}],health:{aiAdviceChat:[]}};await a.write(key,source);
            const b=storageMigrate.createIdbAdapter({dbKey:key}),stale=await b.read(key);
            const data=window.data={DB_KEY:key,_storage:a,db:source};
            const user={id:'u',role:'user',content:'question',updatedAt:2};const pending={id:'p',role:'assistant',pending:true,content:'',updatedAt:2};
            data.db.health.aiAdviceChat.push(user,pending);
            const initial=await adviceCollections.putCoachTurn(key,[user,pending],[null,null]);
            const state1=await storageIdb.getBackupState(key);
            stale.lastModified=3;stale.history.push({id:'stale-add'});let staleRejected=false;
            try{await b.write(key,stale);}catch(error){staleRejected=error.code==='STALE_WORKING_SNAPSHOT';}
            const final={...pending,content:'reply',pending:false,updatedAt:4};data.db.health.aiAdviceChat[1]=final;
            const original=IDBObjectStore.prototype.put;let injected=false,failed=false;
            IDBObjectStore.prototype.put=function(value,...args){const request=original.call(this,value,...args);if(this.name==='ai_messages'&&!injected){injected=true;this.transaction.abort();}return request;};
            try{await adviceCollections.putCoachTurn(key,[final],[pending]);}catch{failed=true;}finally{IDBObjectStore.prototype.put=original;}
            const afterFault=await storageIdb.getBackupState(key),stillPending=await adviceCollections.getById('p');
            const ack=await adviceCollections.putCoachTurn(key,[final],[pending]);
            const state2=await storageIdb.getBackupState(key);source.lastModified=5;await a.write(key,source);
            const fresh=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return{initial,staleRejected,injected,failed,unchanged:state1.revision===afterFault.revision,stillPending,ack,advanced:state1.revision!==state2.revision,fresh};
        });
        assert.equal(outcome.initial.reconciled,true);assert.equal(outcome.staleRejected,true);
        assert.equal(outcome.injected,true);assert.equal(outcome.failed,true);assert.equal(outcome.unchanged,true);assert.equal(outcome.stillPending.pending,true);
        assert.equal(outcome.ack.reconciled,true);assert.equal(outcome.advanced,true);
        assert.deepEqual(outcome.fresh.history.map(row=>row.id),['receipt']);assert.equal(outcome.fresh.health.aiAdviceChat.find(row=>row.id==='p').content,'reply');
    });
});

test('native exact receipt feedback allows unrelated foreign commit without adopting its stamp; stale whole save cannot overwrite either', {timeout:60000}, async()=>{
    await fixture(async page=>{
        const outcome=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const source={lastModified:1,history:[{id:'receipt',updatedAt:1,duration:60}],health:{aiAdviceChat:[]}};await a.write(key,source);
            const b=storageMigrate.createIdbAdapter({dbKey:key}),stale=await b.read(key);
            source.lastModified=2;source.history.push({id:'foreign-new',updatedAt:2});await a.write(key,source);
            window.data={DB_KEY:key,_storage:b,db:stale};
            const feedback=await storageCollections.updateExistingHistory('receipt',row=>({...row,settlementFeedback:{rpe:8},updatedAt:3}));
            stale.lastModified=4;let blocked=false;try{await b.write(key,stale);}catch(error){blocked=error.code==='STALE_WORKING_SNAPSHOT';}
            const fresh=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return{feedback,blocked,fresh};
        });
        assert.equal(outcome.feedback.settlementFeedback.rpe,8);assert.equal(outcome.blocked,true);
        assert.ok(outcome.fresh.history.some(row=>row.id==='foreign-new'));
        assert.ok(outcome.fresh.history.some(row=>row.id==='receipt'&&row.settlementFeedback.rpe===8));
    });
});

test('restored named generation direct row ACK advances own stamp and exposes stale outer block', {timeout:60000}, async()=>{
    await fixture(async(page,load)=>{
        await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            await a.write(key,{lastModified:1,history:[{id:'h'}],health:{aiAdviceChat:[]}});
            const {captureLocalRestoreFence,publishLocalRestore}=await import('/storage/local-restore-generation.js');
            const fence=await captureLocalRestoreFence(storageIdb,key);
            const result=await publishLocalRestore(storageIdb,{dbKey:key,fence,snapshot:{lastModified:2,history:[{id:'restored'}],health:{aiAdviceChat:[]}}});
            if(!result.ok)throw new Error('restore publish failed');
        });
        await load();
        const result=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key}),b=storageMigrate.createIdbAdapter({dbKey:key});
            const own=await a.read(key),stale=await b.read(key);
            window.data={DB_KEY:key,_storage:a,db:own};
            const row={id:'restored-turn',role:'user',content:'native',updatedAt:3};own.health.aiAdviceChat.push(row);
            const ack=await adviceCollections.putCoachTurn(key,[row],[null]);
            stale.lastModified=4;let rejected=false;
            window.data={DB_KEY:key,_storage:b,db:stale};
            try{await b.write(key,stale);}catch(e){rejected=e.code==='STALE_WORKING_SNAPSHOT';}
            const durable=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return{named:storageIdb.isLocalRestoreGeneration,ack,rejected,blocked:b.blocked,durable};
        });
        assert.equal(result.named,true);assert.equal(result.ack.reconciled,true);assert.equal(result.rejected,true);assert.equal(result.blocked,true);
        assert.deepEqual(result.durable.history.map(row=>row.id),['restored']);
        assert.equal(result.durable.health.aiAdviceChat[0].id,'restored-turn');
    });
});

test('native exact receipt proof detects nested legacy identity changes even when parent timestamp stays the same',{timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const source={lastModified:1,history:[{id:'receipt',updatedAt:1,actions:[{name:'action'}]}],health:{aiAdviceChat:[]}};await a.write(key,source);
            const b=storageMigrate.createIdbAdapter({dbKey:key}),stale=await b.read(key);
            source.lastModified=2;source.history[0].actions[0]={name:'action',id:'stable-action',updatedAt:1,deleted:false};
            await a.write(key,source);
            window.data={DB_KEY:key,_storage:b,db:stale};
            let called=false;const feedback=await storageCollections.updateExistingHistory('receipt',row=>{called=true;return {...row,settlementFeedback:{rpe:8}};});
            const fresh=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return {called,feedback,blocked:b.blocked,fresh};
        });
        assert.equal(result.called,false);assert.equal(result.feedback,null);assert.equal(result.blocked,true);
        assert.equal(result.fresh.history[0].actions[0].id,'stable-action');assert.equal(result.fresh.history[0].settlementFeedback,undefined);
    });
});
