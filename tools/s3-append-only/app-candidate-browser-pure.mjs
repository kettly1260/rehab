// Actual app-route verification of hidden QA-gated candidate; no real bucket.
import {chromium} from 'playwright';
import {launchAuditBrowser} from '../../test/helpers/browser-launch.mjs';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {buildAppendCommit} from '../../storage/s3-append-protocol-pure.js';
const root=fileURLToPath(new URL('../../',import.meta.url));
const server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    const file=resolve(root,'.'+(path==='/'?'/index.html':path));
    try{
        if(!file.startsWith(root))throw Error('path');
        const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'}[extname(file)]||'application/octet-stream';
        res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-store'});res.end(await readFile(file));
    }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const {browser}=await launchAuditBrowser(chromium);
const objects=new Map(),secondBucket=new Map(),calls=[],pages=[],localLoads=[],draftPrompts=[];
try{
    for(let i=0;i<4;i++){
        const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
        const loads=[];localLoads.push(loads);
        await context.route('**/*',async route=>{
            const request=route.request(),url=new URL(request.url());
            if(url.origin===origin){loads.push(url.pathname);return route.continue();}
            if(url.origin!=='https://append-bucket.invalid')return route.abort();
            const method=request.method(),headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, PUT, OPTIONS','Access-Control-Allow-Headers':'authorization,x-amz-content-sha256,x-amz-date,content-type'};
            if(method==='OPTIONS')return route.fulfill({status:204,headers});
            calls.push({method,url:request.url()});
            if(url.pathname.startsWith('/dav/')){
                assert.ok(request.headers().authorization?.startsWith('Basic '));
                return route.fulfill(url.pathname.endsWith('/sol-v2/inbox/zepp-life.json')&&objects.has('rehab/sol-v2/inbox/zepp-life.json')
                    ? {status:200,headers,body:objects.get('rehab/sol-v2/inbox/zepp-life.json')}:{status:404,headers});
            }
            const bucket=url.pathname.split('/')[1],bucketObjects=bucket==='bucket-two'?secondBucket:objects;
            assert.ok(!Object.keys(request.headers()).some(name=>/^if-(none-)?match$/i.test(name)));
            if(url.searchParams.get('list-type')==='2'){
                const offset=Number(url.searchParams.get('continuation-token')||0),all=[...bucketObjects.keys()].filter(k=>k.startsWith(url.searchParams.get('prefix')||'')).sort(),pageSize=all.length>50?100:1,more=offset+pageSize<all.length;
                const body='<ListBucketResult><IsTruncated>'+String(more)+'</IsTruncated>'+all.slice(offset,offset+pageSize).map(key=>'<Contents><Key>'+key+'</Key></Contents>').join('')+(more?'<NextContinuationToken>'+String(offset+pageSize)+'</NextContinuationToken>':'')+'</ListBucketResult>';
                return route.fulfill({status:200,headers,body});
            }
            const key=url.pathname.slice(bucket.length+2);
            if(method==='PUT'){assert.ok(key.startsWith('rehab/sync-v3/'));bucketObjects.set(key,request.postData());return route.fulfill({status:200,headers});}
            return route.fulfill(bucketObjects.has(key)?{status:200,headers,body:bucketObjects.get(key)}:{status:404,headers});
        });
        const page=await context.newPage();pages.push(page);
        page.on('dialog',async dialog=>{console.log('dialog',dialog.message());if(dialog.message().includes('应急设置草稿'))draftPrompts.push(dialog.message());await (dialog.message().includes('应急设置草稿')?dialog.dismiss():dialog.accept()).catch(()=>{});});
        page.on('pageerror',error=>console.error('pageerror',error.message));
        page.on('console',message=>{if(message.type()==='error'&&message.text().includes('append'))console.error('console',message.text());});
        await page.goto(origin+'/#/profile/sync',{waitUntil:'domcontentloaded'});
        await page.locator('#pfSyncMode_s3').waitFor({timeout:30000});
        await page.waitForFunction(()=>window.data._readyState==='ready'&&window.data._storageMode==='idb'&&!window.data._storageMigrationPromise);
        assert.ok(!loads.some(path=>path.includes('/s3-append-')||path.includes('/tide-append-conflict-review-')));
        assert.equal(await page.evaluate(()=>typeof window.rehabAppendOnlyEnabled),'undefined');
        const targetSpace=i>=2?'isolated-v2':'append-only-v3';
        await page.locator(i===3?'#pfSyncMode_webdav':'#pfSyncMode_s3').click();
        const compat=page.locator('#syncSpace option[value=append-only-v3]');
        assert.equal(await compat.isDisabled(),i===3);
        if(i===3){
            await page.locator('#davUrl').fill('https://append-bucket.invalid/dav');await page.locator('#davUser').fill('fixture');await page.locator('#davPass').fill('fixture-secret');await page.locator('#davPath').fill('training_assistant_data.json');
        }else{
            await page.locator('#s3Endpoint').fill('https://append-bucket.invalid');
            await page.locator('#s3Region').fill('synthetic');
            await page.locator('#s3Bucket').fill('bucket');
            await page.locator('#s3Key').fill('fixture');
            await page.locator('#s3Secret').fill('fixture-secret');
        }
        await page.locator('#syncSpace').selectOption(targetSpace);
        if(i<2)assert.match(await page.locator('#syncSpaceNote').innerText(),/列举/);
        else assert.doesNotMatch(await page.locator('#syncSpaceNote').innerText(),/兼容同步预览/);
        const beforeConfig=calls.length;
        await page.locator('#pfSyncSaveCfgBtn').click();
        await page.waitForFunction(space=>window.data.cfg.solSyncSpace===space,targetSpace,{timeout:7000}).catch(async e=>{console.log(await page.evaluate(()=>({cfg:window.data.cfg.mode,space:window.data.cfg.solSyncSpace,chosen:document.getElementById('syncSpace')?.value,enabled:window.rehabAppendOnlyEnabled})));throw e;});
        assert.equal(objects.size,0,'saving settings must not seed');assert.equal(calls.length,beforeConfig,'saving settings must not contact remote');
    }
    const [a,b,strict,dav]=pages;
    const settle=async page=>{
        await page.evaluate(async()=>{
            await (await import('/src/features/records/tide-health-import.js')).checkHealthBridgeInbox({silent:true});
            await window.data.flush({sync:false});
        });
        await page.waitForFunction(()=>!window.data._dbDirty&&!window.data._persisting&&!window.data._pendingPersistPromise&&!window.sync?._activeTarget);
    };
    const cleanReload=async page=>{
        await settle(page);
        await page.reload();await page.waitForFunction(()=>window.data._readyState==='ready'&&window.data._storageMode==='idb'&&!window.data._storageMigrationPromise);
        await settle(page);
    };
    const record=async(page,id,value)=>{
        await page.evaluate(async({id,value})=>{
            window.data.db.health.weights.push({id,date:'2026-12-27',weight:value,updatedAt:Date.now(),deleted:false});
            await window.data.save({render:false,sync:false});await window.data.flush({sync:false});
        },{id,value});
    };
    await record(a,'first',70);
    const first=await a.evaluate(()=>window.sync.pushChanges({seedApproved:true,rethrow:true}));
    assert.equal(first.ok,true);await settle(a);
    const oldReceipt=await a.evaluate(()=>window.data.db.syncMeta.appendReceipt);
    const switchBucket=async(bucket,key='fixture')=>{
        await settle(a);const pre=calls.length;
        await a.locator('#s3Bucket').fill(bucket);await a.locator('#s3Key').fill(key);await a.locator('#pfSyncSaveCfgBtn').click();
        await a.waitForFunction(({bucket,key})=>window.data.cfg.s3.bucket===bucket&&window.data.cfg.s3.key===key,{bucket,key});
        assert.equal(calls.length,pre,'target settings save must not contact remote');
    };
    await switchBucket('bucket-two');
    assert.equal(await a.evaluate(()=>window.data.db.syncMeta.appendReceipt),undefined);
    assert.equal(await a.evaluate(scope=>window.data.db.syncMeta.appendScopeArchive[scope].receipt.scope,oldReceipt.scope),oldReceipt.scope);
    await a.evaluate(()=>window.sync.autoBackup('fixture'));assert.equal(secondBucket.size,0);
    await switchBucket('bucket','another-account');
    assert.equal(await a.evaluate(()=>window.data.db.syncMeta.appendReceipt),undefined);
    await switchBucket('bucket');
    assert.equal(await a.evaluate(()=>window.data.db.syncMeta.appendReceipt.scope),oldReceipt.scope);
    assert.deepEqual(await a.evaluate(()=>window.data.db.syncMeta.appendReceipt.tips),oldReceipt.tips);
    assert.equal(await a.evaluate(()=>window.data.db.syncMeta.appendNeedsReview),true);
    const callsBeforeResume=calls.length;
    await a.evaluate(()=>window.sync.autoBackup('fixture'));await a.evaluate(()=>window.sync.flushQueue());
    await assert.rejects(a.evaluate(()=>window.sync.pushChanges({rethrow:true})),/手动确认/);
    assert.equal(calls.length,callsBeforeResume);
    await a.evaluate(()=>window.sync.push());
    await a.waitForFunction(()=>!window.data.db.syncMeta.appendNeedsReview);
    assert.equal(objects.size,1,'returning to previously known target should not reseed');await settle(a);
    await b.evaluate(()=>window.sync.pullChanges({rethrow:true}));await settle(b);
    assert.equal(await b.evaluate(()=>window.data.db.health.weights.find(w=>w.id==='first')?.weight),70);
    await record(a,'A',69);await record(b,'B',68);
    await Promise.all([a.evaluate(()=>window.sync.pushChanges({rethrow:true})),b.evaluate(()=>window.sync.pushChanges({rethrow:true}))]);
    for(const page of [a,b]){
        await settle(page);
        await page.evaluate(()=>window.sync.pullChanges({rethrow:true}));
        const state=await page.evaluate(()=>({ids:window.data.db.health.weights.filter(w=>!w.deleted).map(w=>w.id).sort(),commits:window.data.db.syncMeta.appendReceipt.commits.length}));
        assert.deepEqual(state.ids,['A','B','first']);assert.equal(state.commits,3);
    }
    assert.equal(objects.size,3);
    // Two independent devices edit the same observed record; both immutable
    // versions must appear in the real settings route and selected explicitly.
    for(const [page,value] of [[a,66],[b,67]]){
        await settle(page);
        await page.evaluate(async value=>{const row=window.data.db.health.weights.find(w=>w.id==='first');row.weight=value;row.updatedAt=Date.now();await window.data.save({sync:false,render:false});await window.data.flush({sync:false});},value);
    }
    await Promise.allSettled([a.evaluate(()=>window.sync.pushChanges({rethrow:true})),b.evaluate(()=>window.sync.pushChanges({rethrow:true}))]);
    await settle(a);
    await a.locator('#pfAppendConflictReview').click();
    await a.locator('input[name=append-conflict-0]').first().waitFor();
    assert.equal(await a.locator('input[name=append-conflict-0]').count(),2);
    await a.locator('input[name=append-conflict-0]').first().check();
    await a.getByRole('button',{name:'确认全部选择并合并'}).click();
    await a.waitForFunction(()=>window.data.db.syncMeta.appendReceipt.commits.length===6);
    const winning=await a.evaluate(()=>window.data.db.health.weights.find(w=>w.id==='first').weight);
    assert.ok([66,67].includes(winning));
    // Losing client's local edit was already uploaded; pull must not create it
    // again or silently overwrite unsubmitted local changes.
    await settle(b);await b.evaluate(()=>window.sync.pushChanges({rethrow:true}));
    assert.equal(await b.evaluate(()=>window.data.db.health.weights.find(w=>w.id==='first').weight),winning);
    assert.ok(objects.size>=6);
    // Replay a long verified chain from the real native app with paginated LIST.
    // No artificial local receipt or cached cloud authority is installed.
    let parents=await a.evaluate(()=>window.data.db.syncMeta.appendReceipt.tips);
    const row=await a.evaluate(()=>window.data.db.health.weights.find(w=>w.id==='first'));
    for(let i=0;i<600;i++){
        const next=await buildAppendCommit(parents,[{entity:'weights',intent:'edit',record:{...row,weight:64+(i%10)/10,updatedAt:row.updatedAt+i+1}}]);
        objects.set(next.key,next.text);parents=[next.id];
    }
    await settle(a);await a.evaluate(()=>window.sync.pullChanges({rethrow:true}));
    assert.equal(await a.evaluate(()=>window.data.db.health.weights.find(w=>w.id==='first').weight),64.9);
    const historyCount=await a.evaluate(()=>window.data.db.syncMeta.appendReceipt.commits.length);
    assert.ok(historyCount>600);
    await cleanReload(a);
    assert.equal(await a.evaluate(()=>window.data.db.syncMeta.appendReceipt.commits.length),historyCount);
    await settle(a);
    const oldKeys=[...objects.keys()].sort();
    await a.locator('#pfAppendEpochReview').click();
    await a.getByRole('button',{name:'创建新同步分代'}).click({timeout:45000});
    await a.waitForFunction(()=>window.data.db.syncMeta.appendReceipt.epoch!=='root');
    const activeEpoch=await a.evaluate(()=>window.data.db.syncMeta.appendReceipt.epoch);
    assert.equal(await a.evaluate(()=>window.data.db.syncMeta.appendReceipt.commits.length),1);
    assert.ok(oldKeys.every(k=>objects.has(k)));
    await settle(b);
    await assert.rejects(b.evaluate(()=>window.sync.pushChanges({rethrow:true})),/旧分代/);
    await b.locator('#pfAppendEpochReview').click();
    await b.getByRole('button',{name:'加入已核验的新分代'}).click({timeout:45000});
    await b.waitForFunction(epoch=>window.data.db.syncMeta.appendReceipt.epoch===epoch,activeEpoch);
    assert.equal(await b.evaluate(()=>window.data.db.health.weights.find(w=>w.id==='first').weight),64.9);
    // Keep old client simulation until after independent health rechecks.
    const late=await buildAppendCommit(parents,[{entity:'weights',intent:'edit',record:{id:'late',weight:77,date:'2026-12-27'}}]);
    // Existing APK schema, exact deployed legacy inbox path. No HeyTap file or header.
    const inboxKey='rehab/sol-v2/inbox/zepp-life.json';
    const payload={schema:'rehab-health-bridge-v1',sourceApp:'zepp-life',exportedAt:'2026-12-27T10:00:00Z',
        weights:[{sourceId:'zepp:w:fixture',date:'2026-12-26',measuredAt:1798243200000,weightKg:68.2}],workouts:[]};
    objects.set(inboxKey,JSON.stringify(payload));
    for(const page of [a,strict,dav]){
        const check=()=>page.evaluate(async()=>{const m=await import('/src/features/records/tide-health-import.js');return m.checkHealthBridgeInbox({silent:false,force:true});});
        const outcome=await check();assert.equal(outcome.ok,true);
        await page.evaluate(async()=>{window.data.db.health.weights.find(w=>w.sourceId==='zepp:w:fixture').note='手写备注';await window.data.save({sync:false,render:false});await window.data.flush({sync:false});});
        await cleanReload(page);
        const repeated=await check();assert.equal(repeated.ok,true);
        const state=await page.evaluate(()=>window.data.db.health.weights.filter(w=>w.sourceId==='zepp:w:fixture'));
        assert.equal(state.length,1);assert.equal(state[0].note,'手写备注');
    }
    assert.ok(calls.filter(c=>c.method==='GET'&&c.url.endsWith('/'+inboxKey)).length>=2);
    assert.ok([localLoads[2],localLoads[3]].every(loads=>!loads.some(path=>path.includes('/s3-append-')||path.includes('/tide-append-conflict-review-'))));
    assert.ok(calls.filter(c=>c.method==='PUT').every(c=>c.url.includes('/rehab/sync-v3/')));
    objects.set(late.key,late.text);
    await settle(a);
    await assert.rejects(a.evaluate(()=>window.sync.pullChanges({rethrow:true})),/切换后发生变化/);
    assert.equal(await a.evaluate(()=>window.data.db.syncMeta.appendReceipt.epoch),activeEpoch);
    assert.ok(objects.has(late.key));
    assert.deepEqual(draftPrompts,[],'clean reload must not trigger emergency draft recovery');
    console.log('PASS Actual user-selectable preview UI (no injected flag), strict S3/WebDAV, target switch/return receipts, native receipts, conflict selection, >600 causal commits + reload, explicit epoch create/join, stale writer detection, Zepp inbox in strict and QA modes, strict/startup lazy-load, no conditional or legacy writes');
}catch(e){console.error('fixture commit count',objects.size);console.error(await Promise.all(pages.map(page=>page.locator('#profileSettings').innerText().catch(()=>''))).then(s=>s.map(x=>x.slice(-800))));throw e;}finally{
    await browser.close();await new Promise(r=>server.close(r));
}
