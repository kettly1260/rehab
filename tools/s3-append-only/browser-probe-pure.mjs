// Synthetic dual-browser-client integration probe for the experimental core.
// No real S3 credentials or endpoints. The HTTPS origins are intercepted.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import { launchAuditBrowser } from '../../test/helpers/browser-launch.mjs';
const app='https://append-client.invalid', s3='https://append-bucket.invalid';
const {browser}=await launchAuditBrowser(chromium);
const source=await readFile(new URL('../../storage/s3-append-protocol-pure.js',import.meta.url),'utf8');
const cacheSource=await readFile(new URL('../../storage/s3-append-verified-cache-pure.js',import.meta.url),'utf8');
const objects=new Map(), requests=[];
const clients=[];
try {
    for(let i=0;i<2;i++) {
        const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
        const page=await context.newPage(); clients.push({context,page});
        await context.route('**/*',async route=>{
            const req=route.request(),url=new URL(req.url());
            if(url.origin===app) return route.fulfill({status:200,contentType:url.pathname==='/protocol.js'||url.pathname==='/cache.js'?'text/javascript':'text/html',
                body:url.pathname==='/protocol.js'?source:url.pathname==='/cache.js'?cacheSource:'<!doctype html><title>Append Fixture</title><body>synthetic test</body>'});
            if(url.origin!==s3) return route.abort();
            const method=req.method(),headers={'Access-Control-Allow-Origin':app,'Access-Control-Allow-Methods':'GET, PUT, OPTIONS','Access-Control-Allow-Headers':'authorization,x-amz-content-sha256,x-amz-date,content-type'};
            if(method==='OPTIONS') return route.fulfill({status:204,headers});
            requests.push({method,url:req.url(),headers:req.headers()});
            assert.ok(!Object.keys(req.headers()).some(name=>/^if-(none-)?match$/i.test(name)));
            assert.ok(req.headers().authorization?.includes('AWS4-HMAC-SHA256'));
            if(url.searchParams.get('list-type')==='2') {
                const all=[...objects.keys()].sort(),offset=Number(url.searchParams.get('continuation-token')||0);
                const selected=all.slice(offset,offset+1),more=offset+1<all.length;
                return route.fulfill({status:200,headers,body:'<ListBucketResult><IsTruncated>'+String(more)+'</IsTruncated>'+selected.map(key=>'<Contents><Key>'+key+'</Key></Contents>').join('')+(more?'<NextContinuationToken>'+String(offset+1)+'</NextContinuationToken>':'')+'</ListBucketResult>'});
            }
            const key=url.pathname.slice('/bucket/'.length);
            assert.ok(key.startsWith('rehab/sync-v3/commits/'));
            if(method==='PUT') {objects.set(key,req.postData());return route.fulfill({status:200,headers});}
            return route.fulfill(objects.has(key)?{status:200,headers,body:objects.get(key)}:{status:404,headers});
        });
        await page.goto(app);
        await page.evaluate(async initial=>{
            const {executeAppendSync,createAppendOnlyTransport}=await import(location.origin+'/protocol.js');
            const {createAppendVerifiedCache}=await import(location.origin+'/cache.js');
            const verifiedCache=createAppendVerifiedCache('fixture');
            const db=await new Promise((resolve,reject)=>{
                const request=indexedDB.open('append-fixture',1);
                request.onupgradeneeded=()=>request.result.createObjectStore('kv');
                request.onerror=()=>reject(request.error);request.onsuccess=()=>resolve(request.result);
            });
            const read=()=>new Promise((resolve,reject)=>{
                const req=db.transaction('kv','readonly').objectStore('kv').get('snapshot');
                req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
            });
            const replace=state=>new Promise((resolve,reject)=>{
                const tx=db.transaction('kv','readwrite');
                tx.objectStore('kv').put(state,'snapshot');
                tx.oncomplete=()=>resolve(true);tx.onabort=()=>reject(tx.error);
            });
            const cas=(captured,next)=>new Promise((resolve,reject)=>{
                const tx=db.transaction('kv','readwrite'), store=tx.objectStore('kv'),req=store.get('snapshot');
                let result=false;
                req.onsuccess=()=>{if(req.result.revision!==captured.revision)return;
                    store.put({...next,revision:captured.revision+1},'snapshot');result=true;};
                tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error);
            });
            if(!await read()) await replace({entities:initial,receipt:null,revision:0});
            const transport=createAppendOnlyTransport({mode:'s3',solSyncSpace:'append-only-v3',endpoint:'https://append-bucket.invalid',bucket:'bucket',region:'synthetic',key:'fixture',secret:'fixture-secret'});
            window.fixture={
                read,
                async edit(id){const current=await read();await replace({...current,revision:current.revision+1,entities:{...current.entities,weights:[...(current.entities.weights||[]),{id,value:2}]}});},
                sync(mode,seedApproved=false){return executeAppendSync({mode,seedApproved,transport,scope:'fixture',verifiedCache,capture:async()=>({...await read(),complete:true}),assertCurrent:()=>{},commitLocal:cas});}
            };
        },i===0?{weights:[{id:'seed',value:1}]}:{});
    }
    const a=clients[0].page,b=clients[1].page;
    await a.evaluate(()=>window.fixture.sync('push',true));
    await b.evaluate(()=>window.fixture.sync('pull'));
    await a.evaluate(()=>window.fixture.edit('A'));
    await b.evaluate(()=>window.fixture.edit('B'));
    await Promise.all([a.evaluate(()=>window.fixture.sync('push')),b.evaluate(()=>window.fixture.sync('push'))]);
    await Promise.all([a.evaluate(()=>window.fixture.sync('pull')),b.evaluate(()=>window.fixture.sync('pull'))]);
    for(const {page} of clients) {
        const state=await page.evaluate(()=>window.fixture.read());
        assert.deepEqual(state.entities.weights.map(r=>r.id).sort(),['A','B','seed']);
        assert.equal(state.receipt.commits.length,3);
    }
    assert.equal(objects.size,3);
    const beforeRepeat=requests.length;
    await a.evaluate(()=>window.fixture.sync('pull'));
    assert.equal(requests.slice(beforeRepeat).filter(r=>!r.url.includes('list-type=2')).length,0);
    assert.equal(requests.slice(beforeRepeat).filter(r=>r.url.includes('list-type=2')).length,3);
    assert.ok(requests.every(req=>!req.url.includes('manifest')));
    console.log('PASS Chromium two independent contexts, WebCrypto SigV4, real IndexedDB atomic receipt, intercepted HTTPS no ETag/conditions, concurrent writers and all pages verified');
} finally {
    await browser.close();
}
