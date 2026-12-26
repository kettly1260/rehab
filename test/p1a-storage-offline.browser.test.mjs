// @ts-nocheck
/* global storageIdb */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
test('offline cold page can load the ordinary transaction writer, save and reload actual IndexedDB',{timeout:65000},async()=>{
    const parent=path.join(root,'.tmp');await mkdir(parent,{recursive:true});
    const stage=await mkdtemp(path.join(parent,'p1a-offline-'));
    let browser,preview,ctx;
    try{
        const staged=path.join(stage,'public');await prepareWebRelease(root,staged);
        const sw=await readFile(path.join(staged,'sw.js'),'utf8'),cacheName=sw.match(/const CACHE = ['"]([^'"]+)['"]/)?.[1];
        assert.ok(cacheName);const version=cacheName.slice('training-assistant-v'.length);
        preview=await startCoachPreview(staged);
        ({browser}=await launchAuditBrowser(chromium));
        ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow'});
        const external=[],errors=[];
        await ctx.route(url=>url.origin!==preview.origin,route=>{if(['fetch','xhr'].includes(route.request().resourceType()))external.push(route.request().url());return route.abort();});
        await ctx.addInitScript(origin=>{
            if(location.origin!==origin||localStorage.getItem('p1a-seeded'))return;
            localStorage.setItem('p1a-seeded','1');localStorage.setItem('storageVersion','4');
            localStorage.setItem('rehab_pro_universal_db',JSON.stringify({schemaVersion:1,lastModified:1,actions:[],routines:[],history:[],health:{aiAdviceChat:[{id:'p1a-old-chat',role:'user',content:'offline fixture',at:new Date(1).toISOString(),updatedAt:1}]}}));
        },preview.origin);
        const initial=await ctx.newPage();
        const revisionResponse=initial.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/storage/working-revision.js'));
        await initial.goto(preview.url('today'));
        await initial.waitForFunction(()=>window.data?._readyState==='ready'&&navigator.serviceWorker.controller,{},{timeout:25000});
        const response=await revisionResponse;assert.equal(response.ok(),true);
        const revisionBytes=(await response.body()).byteLength;
        assert.equal(revisionBytes,(await readFile(path.join(staged,'storage/working-revision.js'))).byteLength);
        const timing=await initial.evaluate(()=>performance.getEntriesByType('resource').filter(row=>new URL(row.name).pathname.endsWith('/storage/working-revision.js')).map(row=>({transferSize:row.transferSize,encodedBodySize:row.encodedBodySize,decodedBodySize:row.decodedBodySize})));
        console.log('working-revision cold boot',JSON.stringify({revisionBytes,timing}));
        await initial.waitForFunction(async ({cacheName,version})=>{
            const cache=await caches.open(cacheName);
            const keys=['__release_ready__?v='+version,'storage/local-restore-generation.js','storage/local-restore-adapter.js','storage/local-backup-ai.js','storage/working-revision.js'];
            return (await Promise.all(keys.map(key=>cache.match(key)))).every(Boolean);
        },{cacheName,version});
        await initial.close();
        preview.disconnect();
        await ctx.setOffline(true);
        const page=await ctx.newPage();page.on('pageerror',error=>errors.push(error.message));
        await page.goto(preview.url('today'));
        await page.waitForFunction(()=>window.data?._readyState==='ready'&&navigator.serviceWorker.controller&&window.data._storageMode==='idb');
        const saved=await page.evaluate(async()=>{
            const d=window.data,key=d.DB_KEY;
            const day=d.logicalDateKey();
            d.db.health.weights.push({id:'p1a-offline-weight',date:day,dayKey:day,weight:77.7,kg:77.7,updatedAt:Date.now(),deleted:false});
            d.save({render:false,sync:false});
            await d.flush();
            const meta=await storageIdb.get(key);
            return{offline:!navigator.onLine,controlled:!!navigator.serviceWorker.controller,found:meta.health.weights.some(row=>row.id==='p1a-offline-weight'),dirty:d._dbDirty};
        });
        assert.deepEqual(saved,{offline:true,controlled:true,found:true,dirty:false});
        await page.reload();
        await page.waitForFunction(()=>window.data?._readyState==='ready');
        assert.equal(await page.evaluate(()=>window.data.db.health.weights.some(row=>row.id==='p1a-offline-weight')),true);
        assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    }finally{await ctx?.close();await browser?.close();await preview?.close();await rm(stage,{recursive:true,force:true});}
});
