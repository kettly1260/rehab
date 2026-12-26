// @ts-nocheck
// Actual staged local IDB transactions on the release artifact. Cloud transport is
// isolated deterministic in-memory server only; no real credentials/data/service.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const open=async(context,url,errors)=>{
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    await page.goto(url);
    await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb',null,{timeout:30000});
    await page.evaluate(async()=>{await window.loadAppScript('sync');await window.data.flush({sync:false});});
    return page;
};
const seed=async page=>page.evaluate(async()=>{
    const d=window.data;
    const now=Date.now();
    d.db.history.push({id:'sync-local-history',updatedAt:now,actions:[],duration:120});
    const all=Array.from({length:67},(_,i)=>({id:'sync-cold-'+i,role:'user',at:new Date(now-i*1000).toISOString(),createdAt:now-i*1000,updatedAt:now-i*1000,content:'synthetic '+i,deleted:i===0}));
    d.db.health.aiAdviceChat=all;
    d.advice.workingSet=all;
    d.save({sync:false,render:false});
    await d.flush({sync:false});
    const state=await window.storageIdb.getBackupState(d.DB_KEY);
    if(!state.revision)throw Error('fixture missing durable stamp');
    // Match production recent display: intentionally not all cold rows held live.
    d.db.health.aiAdviceChat=all.slice(-50);
    d.advice.workingSet=d.db.health.aiAdviceChat;
    return state.revision;
});
const mock=async(page,mode='webdav',fault='')=>page.evaluate(({mode,fault})=>{
    const d=window.data,s=window.sync;
    d.cfg={mode,solSyncSpace:'isolated-v2',dav:{url:'https://sync.invalid/',path:'synthetic'},s3:{endpoint:'https://sync.invalid',bucket:'test',region:'mock',key:'fake',secret:'fake'}};
    const ts=Date.now()+1000,objects=new Map(),log=[],status=[];
    let seq=0,schedules=0;
    const put=(key,value)=>objects.set(key,{value:JSON.parse(JSON.stringify(value)),etag:'"'+(++seq)+'"'});
    put('manifest.json',{snapshotTs:ts,lastIncrementalTs:ts+1,entities:{aiAdviceChat:{windows:[ts+1]}}});
    put('rehab_pro_data.json',{schemaVersion:d.SCHEMA_VERSION,history:[{id:'sync-remote-history',updatedAt:ts,actions:[],duration:60}],health:{aiAdviceChat:[]}});
    put('incremental/aiAdviceChat/'+(ts+1)+'.json',{entity:'aiAdviceChat',ts:ts+1,records:[{id:'sync-remote-chat',role:'assistant',content:'synthetic remote',updatedAt:ts+1,createdAt:ts+1}]});
    const request=async(method,key,body,headers={})=>{
        log.push({method,key});
        if(fault==='mutate'&&method==='GET'&&key.startsWith('incremental/')){
            d.db.health.weights.push({id:'same-tab-draft',kg:71,updatedAt:ts});
        }
        if(method==='GET'){
            const item=objects.get(key);
            return item?Response.json(item.value,{headers:{ETag:item.etag}}):new Response(null,{status:404});
        }
        const existing=objects.get(key);
        if(headers['If-None-Match']==='*'&&existing||headers['If-Match']&&headers['If-Match']!==existing?.etag)return new Response(null,{status:412});
        put(key,JSON.parse(body));return new Response(null,{status:201});
    };
    window.syncAdapters.davReq=request;
    window.syncAdapters.s3Req=(_sync,...args)=>request(...args);
    s.setStatus=(...args)=>status.push(args);
    s.scheduleAutoPush=()=>{schedules++;};
    s.delay=async()=>{};
    window.__p1aSyncMock={log,status,get schedules(){return schedules;},ts,objects};
},{mode,fault});
const read=page=>page.evaluate(async()=>{
    const d=window.data,state=await window.storageIdb.getBackupState(d.DB_KEY);
    const rows=await window.adviceCollections.getAll(),history=await window.storageCollections.getAll();
    return {revision:state.revision,meta:state.value,rows,history,liveDraft:d.db.health.weights.some(r=>r.id==='same-tab-draft'),liveCursor:d.db.syncMeta?.appliedManifest,dirty:d._dbDirty,log:window.__p1aSyncMock?.log,status:window.__p1aSyncMock?.status,schedules:window.__p1aSyncMock?.schedules};
});
const pull=page=>page.evaluate(async()=>{
    try{return await window.sync.pullChanges({quiet:true,rethrow:true});}
    catch(error){return{ok:false,error:error.message};}
});

test('actual release staged sync and complete backup, mocked S3/WebDAV only',{timeout:210000},async()=>{
    const parent=path.join(root,'.tmp');await mkdir(parent,{recursive:true});
    const stage=await mkdtemp(path.join(parent,'p1a2-sync-'));
    let preview,browser;
    try{
        const app=path.join(stage,'app');await prepareWebRelease(root,app);
        preview=await startCoachPreview(app);
        ({browser}=await launchAuditBrowser(chromium));
        const errors=[],external=[];
        const scenario=async(name,run)=>{
            const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
            await context.route(url=>url.origin!==preview.origin,r=>{if(['fetch','xhr'].includes(r.request().resourceType()))external.push(r.request().url());return r.abort();});
            try{await run(context);console.log('native sync scenario PASS '+name);}
            finally{await context.close();}
        };
        // Preserve pre-migration initialization behavior; a stamped seed is
        // written through the actual data.save + data.flush path, not raw put.
        for(const mode of ['webdav','s3'])await scenario(mode+' pull and backup',async context=>{
            const p=await open(context,preview.url('today'),errors);await seed(p);await mock(p,mode);
            const before=await read(p);
            const out=await pull(p);assert.equal(out.ok,true,JSON.stringify(out));
            const after=await read(p);
            assert.notEqual(after.revision,before.revision);
            assert.equal(after.rows.length,68);assert.ok(after.rows.some(r=>r.id==='sync-cold-0'&&r.deleted));
            assert.ok(after.rows.some(r=>r.id==='sync-remote-chat'));
            assert.ok(after.history.some(r=>r.id==='sync-local-history'));assert.ok(after.history.some(r=>r.id==='sync-remote-history'));
            assert.ok(after.meta.syncMeta.appliedManifest);assert.equal(after.meta.syncMeta.sourceLastIncrementalTs['isolated-v2'],await p.evaluate(()=>window.__p1aSyncMock.ts+1));
            assert.equal(after.liveCursor,after.meta.syncMeta.appliedManifest);
            assert.equal(after.log.some(r=>r.method==='PUT'),false);assert.equal(after.schedules,0);
            const archive=await p.evaluate(async()=>{
                const a=await window.backup.buildArchive();
                return JSON.parse(await window.backup.readBackupFileText(new File([a.blob],a.filename)));
            });
            assert.equal(archive.itemCounts.advice,68);assert.equal(archive.db.health.aiAdviceChat.length,68);
            await p.reload();await p.waitForFunction(()=>window.data?._readyState==='ready');
            const reopened=await read(p);
            assert.equal(reopened.rows.length,68);assert.equal(reopened.meta.syncMeta.appliedManifest,after.meta.syncMeta.appliedManifest);
        });
        await scenario('native transaction abort',async context=>{
            const p=await open(context,preview.url('today'),errors);await seed(p);await mock(p);
            const before=await read(p);
            await p.evaluate(()=>{
                const original=IDBObjectStore.prototype.put;
                window.__abortSyncCount=0;
                IDBObjectStore.prototype.put=function(value,...args){
                    if(this.name==='ai_messages'&&value?.id==='sync-remote-chat'){window.__abortSyncCount++;throw new DOMException('synthetic row transaction failure','AbortError');}
                    return original.call(this,value,...args);
                };
            });
            const out=await pull(p);assert.equal(out.ok,false,JSON.stringify(out));
            const after=await read(p);
            assert.equal(await p.evaluate(()=>window.__abortSyncCount),1);
            assert.equal(after.revision,before.revision);assert.deepEqual(after.rows,before.rows);assert.deepEqual(after.history,before.history);
            assert.deepEqual(after.meta,before.meta);assert.equal(after.liveCursor,before.liveCursor);
            assert.equal(after.status.some(([s])=>s==='cloud'),false);assert.equal(after.log.some(r=>r.method==='PUT'),false);
        });
        await scenario('same-tab draft during download',async context=>{
            const p=await open(context,preview.url('today'),errors);await seed(p);await mock(p,'webdav','mutate');
            const before=await read(p);
            const out=await pull(p);assert.equal(out.ok,false,JSON.stringify(out));
            const after=await read(p);assert.equal(after.revision,before.revision);assert.deepEqual(after.meta,before.meta);
            assert.deepEqual(after.rows,before.rows);assert.equal(after.liveDraft,true);
            assert.equal(after.status.some(([s])=>s==='cloud'),false);assert.equal(after.log.some(r=>r.method==='PUT'),false);
        });
        await scenario('clean stale tab push and archive rejected',async context=>{
            const old=await open(context,preview.url('today'),errors);await seed(old);
            const writer=await open(context,preview.url('today'),errors);
            // Latest page writes first so older clean tab cannot have adopted its stamp.
            await writer.evaluate(async()=>{
                const d=window.data;
                d.db.health.weights.push({id:'sync-newer-weight',kg:72,updatedAt:Date.now()});
                d.save({sync:false,render:false});await d.flush({sync:false});
            });
            await mock(old);
            const result=await old.evaluate(async()=>{
                const errors=[];
                try{await window.sync.pushChanges({quiet:true,rethrow:true});}catch(e){errors.push(e.message);}
                try{await window.backup.buildArchive();}catch(e){errors.push(e.message);}
                return{errors,log:window.__p1aSyncMock.log,clean:!window.data._dbDirty};
            });
            assert.equal(result.errors.length,2);
            assert.equal(result.log.length,0);assert.equal(result.clean,true);
            const durable=await read(writer);assert.ok(durable.meta.health.weights.some(r=>r.id==='sync-newer-weight'));
        });
        await scenario('native config + held queue abort then ACK',async context=>{
            const p=await open(context,preview.url('today'),errors);await seed(p);await mock(p);
            const outcome=await p.evaluate(async()=>{
                const d=window.data,s=window.sync,ui=window.syncUi;
                const old={...d.cfg,dav:{url:'https://sync.invalid/',path:'old'}};
                const next={...old,dav:{url:'https://sync.invalid/',path:'new'}};
                const alerts=[],originalAlert=window.alert;
                const originalPut=IDBObjectStore.prototype.put;
                window.alert=message=>alerts.push(message);
                try{
                    ui.readConfigForm=()=>old;
                    const first=await s.saveConfig();
                    if(!first.ok)throw Error('fixture old config save failed: '+first.reason);
                    d.db.syncMeta.pendingQueue=[{kind:'fresh-push',scope:'old',reason:'fixture'}];
                    d.save({sync:false,render:false});await d.flush({sync:false});
                    const beforeMeta=await window.storageIdb.get(d.DB_KEY);
                    const beforeCfg=await window.storageIdb.get(d.CFG_KEY);
                    ui.readConfigForm=()=>next;
                    let aborts=0;
                    IDBObjectStore.prototype.put=function(value,key,...args){
                        if(this.name==='kv'&&key===d.CFG_KEY&&value?.dav?.path==='new'){aborts++;throw new DOMException('synthetic config transaction abort','AbortError');}
                        return originalPut.call(this,value,...(key===undefined?[]:[key]),...args);
                    };
                    const failure=await s.saveConfig();
                    const afterFailureMeta=await window.storageIdb.get(d.DB_KEY),afterFailureCfg=await window.storageIdb.get(d.CFG_KEY);
                    const livePathAfterFailure=d.cfg.dav.path,liveQueueAfterFailure=structuredClone(d.db.syncMeta.pendingQueue);
                    IDBObjectStore.prototype.put=originalPut;
                    const success=await s.saveConfig();
                    const afterSuccessMeta=await window.storageIdb.get(d.DB_KEY),afterSuccessCfg=await window.storageIdb.get(d.CFG_KEY);
                    return{first,failure,success,aborts,beforeMeta,beforeCfg,afterFailureMeta,afterFailureCfg,livePathAfterFailure,liveQueueAfterFailure,afterSuccessMeta,afterSuccessCfg,livePath:d.cfg.dav.path,alerts,log:window.__p1aSyncMock.log,schedules:window.__p1aSyncMock.schedules};
                }finally{window.alert=originalAlert;IDBObjectStore.prototype.put=originalPut;}
            });
            assert.equal(outcome.first.ok,true);assert.equal(outcome.failure.ok,false);assert.equal(outcome.aborts,1);
            assert.deepEqual(outcome.afterFailureMeta,outcome.beforeMeta);assert.deepEqual(outcome.afterFailureCfg,outcome.beforeCfg);
            assert.equal(outcome.livePathAfterFailure,'old');assert.deepEqual(outcome.liveQueueAfterFailure,outcome.beforeMeta.syncMeta.pendingQueue);
            assert.equal(outcome.success.ok,true);assert.equal(outcome.afterSuccessCfg.dav.path,'new');assert.equal(outcome.livePath,'new');
            assert.deepEqual(outcome.afterSuccessMeta.syncMeta.heldQueue,outcome.beforeMeta.syncMeta.pendingQueue);
            assert.deepEqual(outcome.afterSuccessMeta.syncMeta.pendingQueue,[]);
            assert.equal(outcome.alerts.filter(x=>x==='配置已本地保存').length,2);
            assert.equal(outcome.log.length,0);assert.equal(outcome.schedules,0);
        });
        await scenario('native local-only pending cipher archive domain',async context=>{
            const p=await open(context,preview.url('today'),errors);await seed(p);
            const out=await p.evaluate(async()=>{
                const cipher={s:btoa(String.fromCharCode(...new Uint8Array(16).fill(1))),i:btoa(String.fromCharCode(...new Uint8Array(12).fill(2))),d:btoa(String.fromCharCode(...new Uint8Array(48).fill(3)))};
                // Synthetic protected package intentionally lives outside main DB.
                await window.storageIdb.set('__rehabLocalBackupAi',cipher);
                const original=window.storageIdb.get;
                let rawReads=0;
                window.storageIdb.get=function(key,...args){if(key==='__rehabLocalBackupAi'){rawReads++;throw Error('separate pending read forbidden');}return original.call(this,key,...args);};
                try{
                    const archive=async opts=>{const a=await window.backup.buildArchive(opts);return JSON.parse(await window.backup.readBackupFileText(new File([a.blob],a.filename))).db;};
                    const local=await archive({includeLocalBackupAi:true});
                    const cloud=await archive({omitSyncMeta:true,includeLocalBackupAi:true});
                    return{local:local.encryptedAi,cloud:cloud.encryptedAi,rawReads,cipher,count:local.health.aiAdviceChat.length};
                }finally{window.storageIdb.get=original;}
            });
            assert.deepEqual(out.local,out.cipher);assert.equal(out.cloud,undefined);assert.equal(out.rawReads,0);assert.equal(out.count,67);
        });
        assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    }finally{await browser?.close();await preview?.close();await rm(stage,{recursive:true,force:true});}
});
