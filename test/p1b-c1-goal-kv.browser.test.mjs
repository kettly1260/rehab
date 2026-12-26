// @ts-nocheck
/* global storageIdb, storageCollections, adviceCollections, dataStore, storageMigrate */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const sources=['storage/idb.js','storage/idb-collections.js','storage/idb-advice-collections.js','storage/migrate.js','data-store.js'];
const assets=new Map([...sources,'storage/local-restore-generation.js','storage/local-restore-adapter.js','storage/local-backup-ai.js','storage/working-revision.js','storage/emergency-recovery-selection.js','storage/goal-emergency-codec.js','storage/goal-emergency-journal.js','storage/working-row-commit.js','storage/staged-snapshot.js','storage/staged-facade.js','storage/goal-kv-write.js'].map(name=>['/'+name,readFileSync(new URL('../'+name,import.meta.url),'utf8')]));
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
        const load=async()=>{await page.goto(origin);for(const name of sources)await page.addScriptTag({url:origin+'/'+name});};
        await load();
        await run(page,load);
        assert.deepEqual(requests,[]);
        assert.deepEqual(errors,[]);
    }finally{await context?.close();await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
test('C1 ordinary adapter commits only kv; scope rejection, abort/retry and stale writer preserve rows and tokens', {timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const key='db', rev=key+':working-revision-v1';
            const a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const beforeCap=a.goalCas;
            const db={lastModified:1,deviceId:'synthetic',history:[{id:'old-h',deleted:true,updatedAt:1},{id:'h',updatedAt:1}],
                health:{goalType:'loss',bodyGoalDrafts:[{id:'gain',notes:'other',updatedAt:1}],dietGoal:{dailyCal:1700},foodLogs:[{id:'food'}],
                    aiAdviceChat:[{id:'cold-a',deleted:true,updatedAt:1},{id:'recent-a',updatedAt:1}]}};
            await a.write(key,db);
            const b=storageMigrate.createIdbAdapter({dbKey:key}),stale=await b.read(key,{nativeOnly:true});
            const project=d=>({direction:'loss',draft:d.health.bodyGoalDrafts.find(row=>row.id==='loss')||null,
                reeval:[d.health.dietGoal.needsReeval===true,d.health.dietGoal.source??null]});
            const change=(d,n)=>{const before=project(d);d.lastModified++;d.health.bodyGoalDrafts=[...d.health.bodyGoalDrafts.filter(r=>r.id!=='loss'),{id:'loss',notes:n,updatedAt:d.lastModified}];
                d.health.dietGoal={source:'legacy_recommended',...d.health.dietGoal,needsReeval:true};return {before,after:project(d)};};
            const counts=[],native=IDBDatabase.prototype.transaction,originalPut=IDBObjectStore.prototype.put;
            IDBDatabase.prototype.transaction=function(stores,mode,...args){counts.push({stores:[...(typeof stores==='string'?[stores]:stores)],mode:mode||'readonly'});return native.call(this,stores,mode,...args);};
            const mark=()=>counts.splice(0);
            const first=change(db,'first');
            a.flushSync(key,db);await a.writeGoal(key,db,first);
            const firstTx=mark(),firstStamp=await storageIdb.get(rev),firstRoot=await storageIdb.get(key);mark();
            const bad=change(db,'bad');db.health.foodLogs.push({id:'untracked'});
            let mismatch;try{await a.writeGoal(key,db,bad);}catch(e){mismatch=e.code;}
            const mismatchStamp=await storageIdb.get(rev);db.health.foodLogs.pop();
            // Abort exact native root write, then explicit retry same prior.
            let hit=false,failed=false;
            IDBObjectStore.prototype.put=function(value,k,...args){const req=originalPut.call(this,value,k,...args);if(this.name==='kv'&&k===key&&!hit){hit=true;this.transaction.abort();}return req;};
            try{await a.writeGoal(key,db,bad);}catch{failed=true;}finally{IDBObjectStore.prototype.put=originalPut;}
            const rollbackRoot=await storageIdb.get(key),rollbackStamp=await storageIdb.get(rev);
            await a.writeGoal(key,db,bad);
            const retryStamp=await storageIdb.get(rev),retryRoot=await storageIdb.get(key);
            let staleCode;try{await b.writeGoal(key,stale,change(stale,'foreign'));}catch(e){staleCode=e.code;}
            IDBDatabase.prototype.transaction=native;
            const fresh=await storageMigrate.createIdbAdapter({dbKey:key}).read(key,{nativeOnly:true});
            return {beforeCap,cap:a.goalCas,firstTx,firstStamp,firstRoot,mismatch,mismatchStamp,hit,failed,rollbackRoot,rollbackStamp,retryRoot,retryStamp,staleCode,staleBlocked:b.blocked,fresh};
        });
        assert.equal(result.beforeCap,false);assert.equal(result.cap,true);
        assert.deepEqual(result.firstTx,[{stores:['kv'],mode:'readwrite'}]);
        assert.equal(result.firstRoot.health.bodyGoalDrafts[1].notes,'first');assert.equal(result.firstRoot.health.dietGoal.dailyCal,1700);
        assert.equal(result.mismatch,'GOAL_SCOPE_MISMATCH');assert.equal(result.mismatchStamp,result.firstStamp);
        assert.equal(result.hit,true);assert.equal(result.failed,true);assert.deepEqual(result.rollbackRoot,result.firstRoot);assert.equal(result.rollbackStamp,result.firstStamp);
        assert.notEqual(result.retryStamp,result.firstStamp);assert.equal(result.retryRoot.health.bodyGoalDrafts[1].notes,'bad');
        assert.equal(result.staleCode,'STALE_WORKING_SNAPSHOT');assert.equal(result.staleBlocked,true);
        assert.deepEqual(result.fresh.history.map(r=>[r.id,!!r.deleted]).sort(),[['h',false],['old-h',true]]);
        assert.deepEqual(result.fresh.health.aiAdviceChat.map(r=>[r.id,!!r.deleted]).sort(),[['cold-a',true],['recent-a',false]]);
        assert.deepEqual(result.fresh.health.foodLogs,[{id:'food'}]);
        assert.equal(result.fresh.health.bodyGoalDrafts[1].notes,'bad');
    });
});
test('C1 serial direct-row writer and queued newer goal mirror are never overwritten by superseded pass', {timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const db={lastModified:1,deviceId:'synthetic',history:[{id:'h',updatedAt:1}],health:{goalType:'loss',bodyGoalDrafts:[],aiAdviceChat:[{id:'a',updatedAt:1}]}};
            await a.write(key,db);
            const project=()=>({direction:'loss',draft:db.health.bodyGoalDrafts[0]||null,reeval:null});
            const change=n=>{const before=project();db.lastModified++;db.health.bodyGoalDrafts=[{id:'loss',notes:n,updatedAt:db.lastModified}];return {before,after:project()};};
            const first=change('first');
            // Hold a native direct-row transaction before it opens while the
            // goal pass waits behind its manager queue. Actual row ACK advances token.
            const open=storageIdb.open.bind(storageIdb);let unblock,entered;
            const gate=new Promise(r=>unblock=r),started=new Promise(r=>entered=r);
            let held=false;storageIdb.open=async function(){if(!held){held=true;entered();await gate;}return open();};
            const direct=a.commitRows(key,'history',['h'],rows=>[{...rows[0],updatedAt:2,feedback:'receipt'}],rows=>{db.history=rows;return true;});
            await started;
            a.flushSync(key,db);const superseded=a.writeGoal(key,db,first).catch(e=>e.code);
            const newer=change('newer');a.flushSync(key,db);
            const slot=Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:')),raw=localStorage.getItem(slot);
            unblock();const ack=await direct;const code=await superseded;storageIdb.open=open;
            const untouched=localStorage.getItem(slot)===raw;
            const firstBefore=first.before;await a.writeGoal(key,db,{before:firstBefore,after:newer.after});
            const rows=await storageCollections.getAll(),root=await storageIdb.get(key);
            return {code,untouched,ack,rows,root,blocked:a.blocked,slotRemoved:localStorage.getItem(slot)===null};
        });
        assert.equal(result.code,'GOAL_SCOPE_SUPERSEDED');assert.equal(result.untouched,true);
        assert.equal(result.ack.reconciled,true);assert.equal(result.rows[0].feedback,'receipt');assert.equal(result.root.health.bodyGoalDrafts[0].notes,'newer');
        assert.equal(result.blocked,false);assert.equal(result.slotRemoved,true);
    });
});
test('C1 in-flight newer emergency mirror is retained with exact parent commit; follow-up only commits newest goal', {timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const db={lastModified:1,deviceId:'synthetic',history:[{id:'h',updatedAt:1}],health:{goalType:'loss',bodyGoalDrafts:[],aiAdviceChat:[{id:'a',updatedAt:1}]}};
            await a.write(key,db);
            const revKey=key+':working-revision-v1',baseStamp=await storageIdb.get(revKey);
            const project=()=>({direction:'loss',draft:db.health.bodyGoalDrafts[0]||null,reeval:null});
            const change=n=>{const before=project();db.lastModified++;db.health.bodyGoalDrafts=[{id:'loss',notes:n,updatedAt:db.lastModified}];return {before,after:project()};};
            const first=change('first'),original=IDBObjectStore.prototype.put;
            let newer,raw,slot;
            a.flushSync(key,db);
            IDBObjectStore.prototype.put=function(value,k,...args){
                const req=original.call(this,value,k,...args);
                if(this.name==='kv'&&k===key&&!newer){
                    newer=change('latest');a.flushSync(key,db);
                    slot=Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:'));raw=localStorage.getItem(slot);
                }
                return req;
            };
            try{await a.writeGoal(key,db,first);}finally{IDBObjectStore.prototype.put=original;}
            const firstStamp=await storageIdb.get(revKey),firstRoot=await storageIdb.get(key),retained=localStorage.getItem(slot)===raw;
            const pending=JSON.parse(raw);await a.writeGoal(key,db,newer);
            const final=await storageIdb.get(key),finalStamp=await storageIdb.get(revKey);
            return {baseStamp,firstStamp,firstRoot,retained,pending,final,finalStamp,removed:localStorage.getItem(slot)===null};
        });
        assert.equal(result.retained,true);assert.equal(result.pending.baseStamp,result.baseStamp);
        assert.equal(result.pending.parentCommit,result.firstStamp);
        assert.equal(result.pending.meta.health.bodyGoalDrafts[0].notes,'latest');
        assert.equal(result.firstRoot.health.bodyGoalDrafts[0].notes,'first');
        assert.equal(result.final.health.bodyGoalDrafts[0].notes,'latest');
        assert.notEqual(result.finalStamp,result.firstStamp);assert.equal(result.removed,true);
    });
});
