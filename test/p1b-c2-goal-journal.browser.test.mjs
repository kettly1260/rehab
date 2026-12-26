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
        const requests=[],errors=[],paths=[];
        await context.route(url=>url.origin!==origin,async route=>{requests.push(route.request().url());await route.abort();});
        const load=async()=>{const p=await context.newPage();p.on('pageerror',error=>errors.push(error.message));p.on('request',r=>paths.push(new URL(r.url()).pathname));await p.goto(origin);for(const name of sources)await p.addScriptTag({url:origin+'/'+name});return p;};
        await run(await load(),load,paths);
        assert.deepEqual(requests,[]);
        assert.deepEqual(errors,[]);
    }finally{await context?.close();await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
test('C2 abrupt close before debounce: clean boot no codec, compact exact latest slot, cancel then explicit KV-only recovery', {timeout:60000},async()=>{
    await fixture(async(page,load,paths)=>{
        const initial=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const db={lastModified:1,deviceId:'synthetic',history:[{id:'h',updatedAt:1},{id:'old-h',updatedAt:1,deleted:true}],
                health:{goalType:'loss',bodyGoalDrafts:[],foodLogs:[{id:'food',note:'x'.repeat(90000)}],
                    aiAdviceChat:[{id:'a',updatedAt:1},{id:'old-a',updatedAt:1,deleted:true}]}};
            await a.write(key,db);return {stamp:await storageIdb.get(key+':working-revision-v1')};
        });
        assert.equal(paths.includes('/storage/emergency-recovery-selection.js'),false);
        assert.equal(paths.includes('/storage/goal-emergency-codec.js'),false);
        const pending=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key}),db=await a.read(key,{nativeOnly:true});
            const prepared=await a.prepareGoalMirror(),project=()=>({direction:'loss',draft:db.health.bodyGoalDrafts[0]||null,reeval:null});
            const edit=n=>{const before=project();db.lastModified++;db.health.bodyGoalDrafts=[{id:'loss',updatedAt:db.lastModified,notes:n}];return {before,after:project()};};
            const first=edit('first'),one=a.flushGoalSync(key,db,first),second=edit('最终草稿'),two=a.flushGoalSync(key,db,second);
            const slot=Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:')),raw=localStorage.getItem(slot),dedup=a.flushGoalSync(key,db,second);
            return {prepared,one,two,dedup,slot,raw,same:localStorage.getItem(slot)===raw,root:await storageIdb.get(key),stamp:await storageIdb.get(key+':working-revision-v1')};
        });
        assert.equal(pending.prepared,true);assert.equal(pending.one,true);assert.equal(pending.two,true);assert.equal(pending.dedup,true);assert.equal(pending.same,true);
        assert.ok(pending.raw.length<2000);assert.equal(JSON.parse(pending.raw).kind,'goal-v1');
        assert.equal(JSON.parse(pending.raw).after.draft.notes,'最终草稿');
        assert.equal(pending.stamp,initial.stamp);assert.deepEqual(pending.root.health.bodyGoalDrafts,[]);
        await page.close(); // no native drain ran; simulation of a closed writer
        const cancelled=await load();
        const kept=await cancelled.evaluate(async({slot,raw})=>{
            const prompts=[];window.confirm=x=>{prompts.push(x);return false;};
            const a=storageMigrate.createIdbAdapter({dbKey:'db'}),db=await a.read('db');
            return {prompts,goal:db.health.bodyGoalDrafts,retained:localStorage.getItem(slot)===raw,blocked:a.blocked};
        },pending);
        assert.equal(kept.prompts.length,1);assert.match(kept.prompts[0],/目标输入草稿/);assert.deepEqual(kept.goal,[]);assert.equal(kept.retained,true);assert.equal(kept.blocked,true);assert.match(kept.prompts[0],/本页暂不保存/);
        await cancelled.close();
        const recovered=await load();
        const result=await recovered.evaluate(async({slot,raw})=>{
            const prompts=[];window.confirm=x=>{prompts.push(x);return true;};const transactions=[],orig=IDBDatabase.prototype.transaction;
            IDBDatabase.prototype.transaction=function(stores,mode,...rest){if(mode==='readwrite')transactions.push(typeof stores==='string'?[stores]:[...stores]);return orig.call(this,stores,mode,...rest);};
            const a=storageMigrate.createIdbAdapter({dbKey:'db'});let db;try{db=await a.read('db');}finally{IDBDatabase.prototype.transaction=orig;}
            return {prompts,transactions,goal:db.health.bodyGoalDrafts,food:db.health.foodLogs[0].note.length,history:db.history.map(r=>[r.id,!!r.deleted]),advice:db.health.aiAdviceChat.map(r=>[r.id,!!r.deleted]),retained:localStorage.getItem(slot)===raw,stamp:await storageIdb.get('db:working-revision-v1')};
        },pending);
        assert.equal(result.prompts.length,1);assert.deepEqual(result.transactions,[['kv']]);
        assert.equal(result.goal[0].notes,'最终草稿');assert.equal(result.food,90000);assert.equal(result.retained,true);assert.notEqual(result.stamp,initial.stamp);
        assert.deepEqual(result.history.sort(),[['h',false],['old-h',true]]);assert.deepEqual(result.advice.sort(),[['a',false],['old-a',true]]);
        assert.equal(paths.includes('/storage/emergency-recovery-selection.js'),true);
    });
});
test('C2 actual goal parent proof retained across ACK and abort, explicit cold recovery latest', {timeout:60000},async()=>{
    await fixture(async(page,load)=>{
        const parent=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const db={lastModified:1,deviceId:'synthetic',history:[{id:'h'}],health:{goalType:'loss',bodyGoalDrafts:[],aiAdviceChat:[{id:'a'}]}};
            await a.write(key,db);await a.prepareGoalMirror();
            const project=()=>({direction:'loss',draft:db.health.bodyGoalDrafts[0]||null,reeval:null});
            const edit=n=>{const before=project();db.lastModified++;db.health.bodyGoalDrafts=[{id:'loss',updatedAt:db.lastModified,notes:n}];return {before,after:project()};};
            const first=edit('first');a.flushGoalSync(key,db,first);
            const original=IDBObjectStore.prototype.put;let handled,raw,slot,newer;
            IDBObjectStore.prototype.put=function(value,k,...rest){const req=original.call(this,value,k,...rest);if(this.name==='kv'&&k===key&&!newer){
                newer=edit('latest');handled=a.flushGoalSync(key,db,newer);slot=Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:'));raw=localStorage.getItem(slot);
            }return req;};
            try{await a.writeGoal(key,db,first);}finally{IDBObjectStore.prototype.put=original;}
            return {handled,raw,slot,retained:localStorage.getItem(slot)===raw,stamp:await storageIdb.get(key+':working-revision-v1'),root:await storageIdb.get(key)};
        });
        assert.equal(parent.handled,true);assert.equal(parent.retained,true);assert.equal(parent.root.health.bodyGoalDrafts[0].notes,'first');
        const envelope=JSON.parse(parent.raw);assert.equal(envelope.kind,'goal-v1');assert.equal(envelope.parentCommit,parent.stamp);assert.equal(envelope.parentLastModified,parent.root.lastModified);
        assert.equal(envelope.parentGoal.draft.notes,'first');assert.equal(envelope.after.draft.notes,'latest');
        await page.close();const second=await load();
        const result=await second.evaluate(async({slot,raw})=>{
            window.confirm=()=>true;const a=storageMigrate.createIdbAdapter({dbKey:'db'});const db=await a.read('db');return {goal:db.health.bodyGoalDrafts[0],retained:localStorage.getItem(slot)===raw,history:db.history,advice:db.health.aiAdviceChat};
        },parent);
        assert.equal(result.goal.notes,'latest');assert.equal(result.retained,true);assert.deepEqual(result.history,[{id:'h'}]);assert.deepEqual(result.advice,[{id:'a'}]);
        const fault=await second.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key}),db=await a.read(key,{nativeOnly:true});await a.prepareGoalMirror();
            const project=()=>({direction:'loss',draft:db.health.bodyGoalDrafts[0],reeval:null});
            const edit=n=>{const before=project();db.lastModified++;db.health.bodyGoalDrafts=[{id:'loss',updatedAt:db.lastModified,notes:n}];return {before,after:project()};};
            const stamp=await storageIdb.get(key+':working-revision-v1'),one=edit('aborted');a.flushGoalSync(key,db,one);
            const original=IDBObjectStore.prototype.put;let hit=false;
            IDBObjectStore.prototype.put=function(value,k,...rest){const req=original.call(this,value,k,...rest);if(this.name==='kv'&&k===key&&!hit){hit=true;a.flushGoalSync(key,db,edit('after-abort'));this.transaction.abort();}return req;};
            let failed=false;try{await a.writeGoal(key,db,one);}catch{failed=true;}finally{IDBObjectStore.prototype.put=original;}
            const root=await storageIdb.get(key),afterStamp=await storageIdb.get(key+':working-revision-v1');
            return {failed,hit,stamp,afterStamp,root};
        });
        assert.equal(fault.failed,true);assert.equal(fault.hit,true);assert.equal(fault.afterStamp,fault.stamp);assert.equal(fault.root.health.bodyGoalDrafts[0].notes,'latest');
        await second.close();const third=await load();
        const after=await third.evaluate(async()=>{window.confirm=()=>true;const a=storageMigrate.createIdbAdapter({dbKey:'db'});return (await a.read('db')).health.bodyGoalDrafts[0].notes;});
        assert.equal(after,'after-abort');
    });
});
test('C2 mixed full and compact slots retain all, stale rejection and quota never fake native ACK', {timeout:60000},async()=>{
    await fixture(async page=>{
        const output=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const db={lastModified:1,deviceId:'synthetic',history:[{id:'h'}],health:{goalType:'loss',bodyGoalDrafts:[],aiAdviceChat:[{id:'a'}]}};
            await a.write(key,db);const b=storageMigrate.createIdbAdapter({dbKey:key}),other=await b.read(key,{nativeOnly:true});
            await a.prepareGoalMirror();await b.prepareGoalMirror();
            const edit=(d,n)=>{const before={direction:'loss',draft:d.health.bodyGoalDrafts[0]||null,reeval:null};d.lastModified++;d.health.bodyGoalDrafts=[{id:'loss',updatedAt:d.lastModified,notes:n}];return {before,after:{...before,draft:d.health.bodyGoalDrafts[0]}};};
            const one=edit(db,'compact');a.flushGoalSync(key,db,one);
            other.lastModified++;other.other='full';b.flushSync(key,other);
            const slots=()=>Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith(key+':emergency-v2:')).map(k=>[k,localStorage.getItem(k)])),before=slots();
            const prompts=[];window.confirm=x=>{prompts.push(x);return false;};
            const readOnly=storageMigrate.createIdbAdapter({dbKey:key});await readOnly.read(key);
            window.confirm=x=>{prompts.push(x);return true;};const keep=storageMigrate.createIdbAdapter({dbKey:key});await keep.read(key);
            const unchanged=JSON.stringify(slots())===JSON.stringify(before);
            // Compact quota attempt must be handled (no huge fallback), prior
            // actual bytes preserved; ordinary native commit can still ACK.
            const nativeSet=Storage.prototype.setItem;let faults=0;
            Storage.prototype.setItem=function(k,v){if(k.startsWith(key+':emergency-v2:')){faults++;throw new DOMException('synthetic','QuotaExceededError');}return nativeSet.call(this,k,v);};
            const two=edit(db,'quota-latest'),handled=a.flushGoalSync(key,db,two),sameBytes=JSON.stringify(slots())===JSON.stringify(before);
            const aggregate={before:one.before,after:two.after};let committed=false;
            try{await a.writeGoal(key,db,aggregate);committed=true;}finally{Storage.prototype.setItem=nativeSet;}
            let stale;try{await b.write(key,other);}catch(e){stale=e.code;}
            const after=slots(),post=storageMigrate.createIdbAdapter({dbKey:key});let latePrompts=0;window.confirm=()=>{latePrompts++;return true;};
            const final=await post.read(key);
            return {prompts,blocked:readOnly.blocked,keepBlocked:keep.blocked,unchanged,handled,sameBytes,faults,committed,stale,staleBlocked:b.blocked,latePrompts,final,retained:Object.keys(after).length};
        });
        assert.equal(output.prompts.length,2);assert.match(output.prompts[0],/多个/);assert.equal(output.blocked,true);assert.equal(output.keepBlocked,true);assert.match(output.prompts[1],/本页暂不保存/);assert.equal(output.unchanged,true);
        assert.equal(output.handled,true);assert.equal(output.sameBytes,true);assert.equal(output.faults,1);assert.equal(output.committed,true);
        assert.equal(output.stale,'STALE_WORKING_SNAPSHOT');assert.equal(output.staleBlocked,true);assert.equal(output.latePrompts,0);
        assert.equal(output.final.health.bodyGoalDrafts[0].notes,'quota-latest');assert.equal(output.final.other,undefined);assert.equal(output.retained,2);
    });
});
test('C2 pending compact blocks direct row before native; after goal ACK row succeeds, goal during known row uses full parent fallback', {timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const db={lastModified:1,deviceId:'synthetic',history:[{id:'h',updatedAt:1}],health:{goalType:'loss',bodyGoalDrafts:[],aiAdviceChat:[{id:'a'}]}};
            await a.write(key,db);await a.prepareGoalMirror();
            const project=()=>({direction:'loss',draft:db.health.bodyGoalDrafts[0]||null,reeval:null});
            const edit=n=>{const before=project();db.lastModified++;db.health.bodyGoalDrafts=[{id:'loss',updatedAt:db.lastModified,notes:n}];return {before,after:project()};};
            const one=edit('pending');a.flushGoalSync(key,db,one);
            const slot=Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:')),raw=localStorage.getItem(slot),stamp=await storageIdb.get(key+':working-revision-v1');
            const nativeSet=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.startsWith(key+':emergency-v2:'))throw new DOMException('synthetic','QuotaExceededError');return nativeSet.call(this,k,v);};
            const rejected=[];
            try{
                for(const foreign of [false,true])try{await a.commitRows(key,'history',['h'],r=>[{...r[0],updatedAt:2}],()=>true,foreign);}catch(e){rejected.push(e.code);}
            }finally{Storage.prototype.setItem=nativeSet;}
            const intact=localStorage.getItem(slot)===raw,priorStamp=await storageIdb.get(key+':working-revision-v1'),priorRows=await storageCollections.getAll();
            await a.writeGoal(key,db,one);
            const normal=await a.commitRows(key,'history',['h'],r=>[{...r[0],updatedAt:2,receipt:'one'}],rows=>{db.history=rows;return true;});
            const open=storageIdb.open.bind(storageIdb);let release,enter;const gate=new Promise(r=>release=r),started=new Promise(r=>enter=r);
            let held=false;storageIdb.open=async()=>{if(!held){held=true;enter();await gate;}return open();};
            const row=a.commitRows(key,'history',['h'],r=>[{...r[0],updatedAt:3,receipt:'two'}],rows=>{db.history=rows;return true;});
            await started;const two=edit('during-row'),compact=a.flushGoalSync(key,db,two),fallback=a.flushSync(key,db);
            const fallbackRaw=localStorage.getItem(slot);release();const ack=await row;storageIdb.open=open;
            const actualStamp=await storageIdb.get(key+':working-revision-v1');
            // Existing full legacy recovery includes actual native row ACK,
            // uses private parent token and does not replay stale history.
            window.confirm=()=>true;const recovered=storageMigrate.createIdbAdapter({dbKey:key}),final=await recovered.read(key);
            return {rejected,intact,stamp,priorStamp,priorRows,normal,compact,fallback,fallbackRaw,ack,actualStamp,final};
        });
        assert.deepEqual(result.rejected,['GOAL_DRAFT_PENDING','GOAL_DRAFT_PENDING']);assert.equal(result.intact,true);assert.equal(result.priorStamp,result.stamp);assert.deepEqual(result.priorRows,[{id:'h',updatedAt:1}]);
        assert.equal(result.normal.reconciled,true);assert.equal(result.compact,false);assert.equal(result.fallback,true);
        const fallback=JSON.parse(result.fallbackRaw);assert.equal(fallback.kind,undefined);assert.equal(fallback.parentCommit,result.actualStamp);assert.equal(fallback.meta.health.bodyGoalDrafts[0].notes,'during-row');
        assert.equal(result.ack.reconciled,true);assert.equal(result.final.health.bodyGoalDrafts[0].notes,'during-row');assert.equal(result.final.history[0].receipt,'two');
    });
});
test('C2 explicit compact recovery native fault rejects, leaves raw and native root intact; later explicit retry works', {timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const db={lastModified:1,deviceId:'synthetic',history:[{id:'h'}],health:{goalType:'loss',bodyGoalDrafts:[],aiAdviceChat:[{id:'a'}]}};
            await a.write(key,db);const prior=await storageIdb.get(key),stamp=await storageIdb.get(key+':working-revision-v1');
            await a.prepareGoalMirror();
            const before={direction:'loss',draft:null,reeval:null};db.lastModified++;db.health.bodyGoalDrafts=[{id:'loss',updatedAt:2,notes:'recover'}];a.flushGoalSync(key,db,{before,after:{...before,draft:db.health.bodyGoalDrafts[0]}});
            const slot=Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:')),raw=localStorage.getItem(slot);
            const orig=IDBObjectStore.prototype.put;let faulted=false;
            IDBObjectStore.prototype.put=function(value,k,...rest){const req=orig.call(this,value,k,...rest);if(this.name==='kv'&&k===key&&!faulted){faulted=true;this.transaction.abort();}return req;};
            window.confirm=()=>true;let rejected=false;
            try{await storageMigrate.createIdbAdapter({dbKey:key}).read(key);}catch{rejected=true;}finally{IDBObjectStore.prototype.put=orig;}
            const root=await storageIdb.get(key),afterStamp=await storageIdb.get(key+':working-revision-v1'),retained=localStorage.getItem(slot)===raw;
            const final=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return {faulted,rejected,prior,root,stamp,afterStamp,retained,final,slotStill:localStorage.getItem(slot)===raw};
        });
        assert.equal(result.faulted,true);assert.equal(result.rejected,true);assert.deepEqual(result.root,result.prior);assert.equal(result.afterStamp,result.stamp);assert.equal(result.retained,true);assert.equal(result.slotStill,true);
        assert.equal(result.final.health.bodyGoalDrafts[0].notes,'recover');assert.deepEqual(result.final.history,[{id:'h'}]);assert.deepEqual(result.final.health.aiAdviceChat,[{id:'a'}]);
    });
});
test('C2 edit during foreign-permitted row is explicit full fallback, never replays stale goal or adopts foreign revision', {timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const original={lastModified:1,deviceId:'synthetic',history:[{id:'h1',updatedAt:1},{id:'h2',updatedAt:1}],health:{goalType:'loss',bodyGoalDrafts:[],aiAdviceChat:[{id:'a'}]}};
            await a.write(key,original);
            const b=storageMigrate.createIdbAdapter({dbKey:key}),db=await b.read(key,{nativeOnly:true});await b.prepareGoalMirror();
            await a.commitRows(key,'history',['h1'],r=>[{...r[0],updatedAt:2,receipt:'A'}],()=>true);
            const notices=[];window.toast={show:(m)=>notices.push(m)};
            const open=storageIdb.open.bind(storageIdb);let release,enter;const gate=new Promise(r=>release=r),started=new Promise(r=>enter=r);
            let held=false;storageIdb.open=async()=>{if(!held){held=true;enter();await gate;}return open();};
            const row=b.commitRows(key,'history',['h2'],r=>[{...r[0],updatedAt:2,receipt:'B-exact-row'}],rows=>{db.history[1]=rows[0];return true;},true);
            await started;
            const before={direction:'loss',draft:null,reeval:null};db.lastModified++;db.health.bodyGoalDrafts=[{id:'loss',updatedAt:2,notes:'unsaved-foreign'}];
            const command={before,after:{...before,draft:db.health.bodyGoalDrafts[0]}};
            const compact=b.flushGoalSync(key,db,command);const fallback=b.flushSync(key,db);
            const slot=Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:')),raw=localStorage.getItem(slot);
            release();const ack=await row;storageIdb.open=open;
            let rejected;try{await b.writeGoal(key,db,command);}catch(e){rejected=e.code;}
            let prompts=0;window.confirm=()=>{prompts++;return true;};const fresh=await storageMigrate.createIdbAdapter({dbKey:key}).read(key);
            return {compact,fallback,ack,rejected,notices,raw,retained:localStorage.getItem(slot)===raw,blocked:b.blocked,memory:db.health.bodyGoalDrafts[0],prompts,fresh};
        });
        assert.equal(result.compact,false);assert.equal(result.fallback,true);assert.equal(result.ack.foreign,true);assert.equal(result.blocked,true);
        assert.equal(result.rejected,'STALE_WORKING_SNAPSHOT');assert.ok(result.notices.some(m=>m.includes('期间退出不保证恢复')));
        assert.equal(result.retained,true);assert.equal(JSON.parse(result.raw).parentCommit,null);
        assert.equal(result.memory.notes,'unsaved-foreign');assert.equal(result.prompts,0);assert.deepEqual(result.fresh.health.bodyGoalDrafts,[]);
        assert.deepEqual(result.fresh.history.map(r=>[r.id,r.receipt]).sort(),[['h1','A'],['h2','B-exact-row']]);
    });
});
test('C2 same-writer compact to full quota transition never replaces full scope; latest complete native retry preserves domains', {timeout:60000},async()=>{
    await fixture(async page=>{
        const result=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const db={lastModified:1,deviceId:'synthetic',history:[{id:'h'}],health:{goalType:'loss',bodyGoalDrafts:[],foodLogs:[],aiAdviceChat:[{id:'a'}]}};
            await a.write(key,db);await a.prepareGoalMirror();
            const project=()=>({direction:'loss',draft:db.health.bodyGoalDrafts[0]||null,reeval:null});
            const edit=n=>{const before=project();db.lastModified++;db.health.bodyGoalDrafts=[{id:'loss',updatedAt:db.lastModified,notes:n}];return {before,after:project()};};
            a.flushGoalSync(key,db,edit('compact'));
            const slot=Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:')),raw=localStorage.getItem(slot),stamp=await storageIdb.get(key+':working-revision-v1');
            const origSet=Storage.prototype.setItem;let quota=0;Storage.prototype.setItem=function(k,v){if(k===slot){quota++;throw new DOMException('synthetic','QuotaExceededError');}return origSet.call(this,k,v);};
            db.lastModified++;db.health.foodLogs.push({id:'unrelated'});const fullFailed=a.flushSync(key,db);
            const next=edit('latest');const compactRejected=a.flushGoalSync(key,db,next);a.flushSync(key,db);
            const bytesRetained=localStorage.getItem(slot)===raw;
            const put=IDBObjectStore.prototype.put;let faulted=false;IDBObjectStore.prototype.put=function(v,...args){const request=put.call(this,v,...args);if(this.name==='history'&&!faulted){faulted=true;this.transaction.abort();}return request;};
            let failed=false;try{await a.write(key,db);}catch{failed=true;}finally{IDBObjectStore.prototype.put=put;}
            const rollbackStamp=await storageIdb.get(key+':working-revision-v1'),afterFailure=localStorage.getItem(slot)===raw;
            Storage.prototype.setItem=origSet;await a.write(key,db);
            const final=await storageMigrate.createIdbAdapter({dbKey:key}).read(key,{nativeOnly:true});
            return {quota,fullFailed,compactRejected,bytesRetained,faulted,failed,stamp,rollbackStamp,afterFailure,final,removed:localStorage.getItem(slot)===null};
        });
        assert.equal(result.fullFailed,false);assert.equal(result.compactRejected,false);assert.equal(result.bytesRetained,true);assert.equal(result.afterFailure,true);assert.equal(result.quota,2);
        assert.equal(result.faulted,true);assert.equal(result.failed,true);assert.equal(result.rollbackStamp,result.stamp);
        assert.deepEqual(result.final.health.foodLogs,[{id:'unrelated'}]);assert.equal(result.final.health.bodyGoalDrafts[0].notes,'latest');assert.equal(result.removed,true);
        assert.deepEqual(result.final.history,[{id:'h'}]);assert.deepEqual(result.final.health.aiAdviceChat,[{id:'a'}]);
    });
});
test('C2 actual missing exceptional recovery module with known slot fails closed; original bytes and native records retained', {timeout:60000},async()=>{
    await fixture(async(page,load)=>{
        const original=await page.evaluate(async()=>{
            const key='db',a=storageMigrate.createIdbAdapter({dbKey:key});await a.read(key);
            const db={lastModified:1,deviceId:'synthetic',history:[{id:'h'}],health:{goalType:'loss',bodyGoalDrafts:[],aiAdviceChat:[{id:'a'}]}};
            await a.write(key,db);await a.prepareGoalMirror();
            const before={direction:'loss',draft:null,reeval:null};db.lastModified++;db.health.bodyGoalDrafts=[{id:'loss',updatedAt:2,notes:'retained'}];
            a.flushGoalSync(key,db,{before,after:{...before,draft:db.health.bodyGoalDrafts[0]}});
            const slot=Object.keys(localStorage).find(k=>k.startsWith(key+':emergency-v2:')),raw=localStorage.getItem(slot);
            return {slot,raw,root:await storageIdb.get(key),stamp:await storageIdb.get(key+':working-revision-v1')};
        });
        await page.close();const next=await load();let unavailable=0;
        await next.route('**/storage/emergency-recovery-selection.js',route=>{unavailable++;return route.abort();});
        const result=await next.evaluate(async({slot,raw})=>{
            const notices=[];window.toast={show:m=>notices.push(m)};
            const a=storageMigrate.createIdbAdapter({dbKey:'db'}),db=await a.read('db');
            db.lastModified++;db.health.other='must not write';let code;try{await a.write('db',db);}catch(e){code=e.code;}
            return {blocked:a.blocked,code,retained:localStorage.getItem(slot)===raw,root:await storageIdb.get('db'),stamp:await storageIdb.get('db:working-revision-v1'),notices,history:await storageCollections.getAll(),advice:await adviceCollections.getAll()};
        },original);
        assert.equal(unavailable,1);assert.equal(result.blocked,true);assert.equal(result.code,'STALE_WORKING_SNAPSHOT');assert.equal(result.retained,true);
        assert.deepEqual(result.root,original.root);assert.equal(result.stamp,original.stamp);assert.ok(result.notices.some(m=>m.includes('本页暂不保存')));
        assert.deepEqual(result.history,[{id:'h'}]);assert.deepEqual(result.advice,[{id:'a'}]);
    });
});
