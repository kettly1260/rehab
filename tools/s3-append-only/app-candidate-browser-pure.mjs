// Actual app-route verification of hidden QA-gated candidate; no real bucket.
import {chromium} from 'playwright';
import {launchAuditBrowser} from '../../test/helpers/browser-launch.mjs';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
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
const objects=new Map(),calls=[],pages=[];
try{
    for(let i=0;i<3;i++){
        const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
        await context.addInitScript(()=>{window.rehabAppendOnlyEnabled=true;});
        await context.route('**/*',async route=>{
            const request=route.request(),url=new URL(request.url());
            if(url.origin===origin)return route.continue();
            if(url.origin!=='https://append-bucket.invalid')return route.abort();
            const method=request.method(),headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, PUT, OPTIONS','Access-Control-Allow-Headers':'authorization,x-amz-content-sha256,x-amz-date,content-type'};
            if(method==='OPTIONS')return route.fulfill({status:204,headers});
            calls.push({method,url:request.url()});
            assert.ok(!Object.keys(request.headers()).some(name=>/^if-(none-)?match$/i.test(name)));
            if(url.searchParams.get('list-type')==='2'){
                const offset=Number(url.searchParams.get('continuation-token')||0),all=[...objects.keys()].filter(k=>k.startsWith(url.searchParams.get('prefix')||'')).sort(),more=offset+1<all.length;
                const body='<ListBucketResult><IsTruncated>'+String(more)+'</IsTruncated>'+all.slice(offset,offset+1).map(key=>'<Contents><Key>'+key+'</Key></Contents>').join('')+(more?'<NextContinuationToken>'+String(offset+1)+'</NextContinuationToken>':'')+'</ListBucketResult>';
                return route.fulfill({status:200,headers,body});
            }
            const key=url.pathname.slice('/bucket/'.length);
            if(method==='PUT'){assert.ok(key.startsWith('rehab/sync-v3/commits/'));objects.set(key,request.postData());return route.fulfill({status:200,headers});}
            return route.fulfill(objects.has(key)?{status:200,headers,body:objects.get(key)}:{status:404,headers});
        });
        const page=await context.newPage();pages.push(page);
        page.on('dialog',async dialog=>{console.log('dialog',dialog.message());await dialog.accept().catch(()=>{});});
        page.on('pageerror',error=>console.error('pageerror',error.message));
        page.on('console',message=>{if(message.type()==='error'&&message.text().includes('append'))console.error('console',message.text());});
        await page.goto(origin+'/#/profile/sync',{waitUntil:'domcontentloaded'});
        await page.locator('#pfSyncMode_s3').waitFor({timeout:30000});
        await page.waitForFunction(()=>window.data._readyState==='ready'&&window.data._storageMode==='idb'&&!window.data._storageMigrationPromise);
        await page.locator('#pfSyncMode_s3').click();
        await page.locator('#syncSpace').selectOption(i===2?'isolated-v2':'append-only-v3');
        await page.locator('#s3Endpoint').fill('https://append-bucket.invalid');
        await page.locator('#s3Region').fill('synthetic');
        await page.locator('#s3Bucket').fill('bucket');
        await page.locator('#s3Key').fill('fixture');
        await page.locator('#s3Secret').fill('fixture-secret');
        await page.locator('#pfSyncSaveCfgBtn').click();
        await page.waitForFunction(space=>window.data.cfg.solSyncSpace===space,i===2?'isolated-v2':'append-only-v3',{timeout:7000}).catch(async e=>{console.log(await page.evaluate(()=>({cfg:window.data.cfg.mode,space:window.data.cfg.solSyncSpace,chosen:document.getElementById('syncSpace')?.value,enabled:window.rehabAppendOnlyEnabled})));throw e;});
        assert.equal(objects.size,0,'saving settings must not seed');
    }
    const [a,b,strict]=pages;
    const settle=page=>page.evaluate(async()=>{
        await (await import('/src/features/records/tide-health-import.js')).checkHealthBridgeInbox({silent:true});
        await window.data.flush({sync:false});
    });
    const record=async(page,id,value)=>{
        await page.evaluate(async({id,value})=>{
            window.data.db.health.weights.push({id,date:'2026-12-27',weight:value,updatedAt:Date.now(),deleted:false});
            await window.data.save({render:false,sync:false});await window.data.flush({sync:false});
        },{id,value});
    };
    await record(a,'first',70);
    const first=await a.evaluate(()=>window.sync.pushChanges({seedApproved:true,rethrow:true}));
    assert.equal(first.ok,true);await settle(a);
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
    // Existing APK schema, exact deployed legacy inbox path. No HeyTap file or header.
    const inboxKey='rehab/sol-v2/inbox/zepp-life.json';
    const payload={schema:'rehab-health-bridge-v1',sourceApp:'zepp-life',exportedAt:'2026-12-27T10:00:00Z',
        weights:[{sourceId:'zepp:w:fixture',date:'2026-12-26',measuredAt:1798243200000,weightKg:68.2}],workouts:[]};
    objects.set(inboxKey,JSON.stringify(payload));
    for(const page of [a,strict]){
        const check=()=>page.evaluate(async()=>{const m=await import('/src/features/records/tide-health-import.js');return m.checkHealthBridgeInbox({silent:false,force:true});});
        const outcome=await check();assert.equal(outcome.ok,true);
        await page.evaluate(async()=>{window.data.db.health.weights.find(w=>w.sourceId==='zepp:w:fixture').note='手写备注';await window.data.save({sync:false,render:false});await window.data.flush({sync:false});});
        await page.reload();await page.waitForFunction(()=>window.data._readyState==='ready'&&window.data._storageMode==='idb'&&!window.data._storageMigrationPromise);
        const repeated=await check();assert.equal(repeated.ok,true);
        const state=await page.evaluate(()=>window.data.db.health.weights.filter(w=>w.sourceId==='zepp:w:fixture'));
        assert.equal(state.length,1);assert.equal(state[0].note,'手写备注');
    }
    assert.ok(calls.filter(c=>c.method==='GET'&&c.url.endsWith('/'+inboxKey)).length>=2);
    assert.ok(calls.filter(c=>c.method==='PUT').every(c=>c.url.includes('/rehab/sync-v3/commits/')));
    console.log('PASS Actual app UI opt-in, explicit seed, native two-client snapshot receipt, offline independent records, mock no-ETag S3, no legacy writes');
}catch(e){console.error('fixture commits',JSON.stringify([...objects.values()].map(v=>{try{const c=JSON.parse(v);return c.operations?.map(o=>[o.entity,o.record.id,o.intent,o.entity==='settings'?JSON.stringify(o.record.value).slice(0,150):''])||Object.keys(c)}catch{return []}})));throw e;}finally{
    await browser.close();await new Promise(r=>server.close(r));
}
