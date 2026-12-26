// @ts-nocheck
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {chromium} from 'playwright';
import {launchAuditBrowser} from './helpers/browser-launch.mjs';
import {tapProfileEntry} from './helpers/tide-profile-nav.mjs';
import {prepareWebRelease} from '../scripts/prepare-web-release.mjs';
import {startCoachPreview} from '../scripts/serve-coach-preview.mjs';
const root=fileURLToPath(new URL('../', import.meta.url));
test('same-origin stale catalog: batch and single mutation reject stale; no resurrection', {timeout:120000}, async()=>{
    const temp=await mkdtemp(path.join(root,'.tmp-catalog-stale-')),release=path.join(temp,'release');
    let browser,preview;
    try{
        await prepareWebRelease(root,release);
        preview=await startCoachPreview(release);
        ({browser}=await launchAuditBrowser(chromium));
        const ctx=await browser.newContext({viewport:{width:1180,height:844},serviceWorkers:'block'});
        const errors=[],outside=[];
        await ctx.route(url=>url.origin!==preview.origin,route=>{if(['fetch','xhr'].includes(route.request().resourceType()))outside.push(new URL(route.request().url()).origin);return route.abort();});
        const a=await ctx.newPage(), b=await ctx.newPage();
        for(const page of [a,b])page.on('pageerror',e=>errors.push(e.message));
        const open=async page=>{await page.goto(preview.url('profile'));await tapProfileEntry(page,'ai-providers','click');await page.locator('#pfAddProviderBtn').waitFor();};
        await open(a);
        await a.evaluate(async()=>{
            const ai=window.ai;
            ai.cfg.profiles=[{id:'a',name:'Gateway A',provider:'openai',baseUrl:'https://a.invalid/v1',model:'default',enabled:true},{id:'b',name:'Gateway B',provider:'openai',baseUrl:'https://b.invalid/v1',model:'',enabled:true}];
            ai.models=ai.cfg.profiles.flatMap(p=>['default','same:v1','pick:v2'].map(id=>({profileId:p.id,id,provider:p.provider})));
            ai.keyMap={a:'synthetic-a',b:'synthetic-b'};ai.cfg.activeProfileId='a';ai.cfg.taskRoutes={'advice.chat':{primary:{profileId:'a',modelId:'default'}}};ai.loadActiveProfileToForm();
            await ai.persist();await ai.persistKeyMap();await ai.persistModelCache();
        });
        const selected=await a.evaluate(async()=>{
            const ai=window.ai, before=JSON.stringify(ai.cfg.taskRoutes);
            await ai.selectModel('pick:v2','openai'); // ambiguous legacy protocol only, must not change
            const ambiguous=ai.cfg.activeProfileId;
            await ai.selectModel('pick:v2','claude','b'); // stale caller protocol
            const mismatch=ai.cfg.activeProfileId;
            await ai.selectModel('pick:v2','openai','b');
            return {ambiguous,mismatch,active:ai.cfg.activeProfileId,enabled:ai.cfg.enabled,model:ai.cfg.model,provider:ai.findProfile('b').provider,routesUntouched:before===JSON.stringify(ai.cfg.taskRoutes)};
        });
        assert.deepEqual(selected,{ambiguous:'a',mismatch:'a',active:'b',enabled:true,model:'pick:v2',provider:'openai',routesUntouched:true});
        console.log('REAL browser model selection',selected);
        await open(b);
        const initial=await b.evaluate(()=>window.ai.models.map(m=>[m.profileId,m.id]));
        assert(initial.some(x=>x[0]==='a'&&x[1]==='same:v1'));
        const choose=async(page,owner,id)=>{const room=page.locator('[data-tide-provider-room]');await room.locator('#pfAiTab_models').click();await room.getByRole('button',{name:'批量管理'}).click();const batch=room.locator('[data-model-batch]');await batch.getByRole('checkbox',{name:'选择 '+id+' · '+owner,exact:true}).check();return batch;};
        const batchA=await choose(a,'a','same:v1');
        const batchB=await choose(b,'b','same:v1');
        a.once('dialog',d=>d.accept());await batchA.getByRole('button',{name:'移除本地目录'}).click();await batchA.getByRole('status').filter({hasText:/已处理 1 项/}).waitFor();
        const afterA=await a.evaluate(async()=>JSON.parse(await window.ai.idbGet(window.ai.MODELS_KEY)));
        assert(!afterA.some(m=>m.profileId==='a'&&m.id==='same:v1'));
        assert(afterA.some(m=>m.profileId==='b'&&m.id==='same:v1'));
        await batchB.getByRole('button',{name:'停用',exact:true}).click();await batchB.getByRole('status').filter({hasText:/另一页面已修改目录或模型引用/}).waitFor();
        assert.equal(await batchB.locator('input:checked').count(),1);
        const afterB=await a.evaluate(async()=>JSON.parse(await window.ai.idbGet(window.ai.MODELS_KEY)));
        assert.deepEqual(afterB,afterA);console.log('ACTUAL stale batch rejects, durable array unchanged, selection retained');
        // No application patch: directly invoke the existing single-model mutation path on B's stale snapshot.
        const beforeLegacy=await b.evaluate(()=>window.ai.models.some(m=>m.profileId==='a'&&m.id==='same:v1'));
        assert.equal(beforeLegacy,true);
        assert.equal(await b.evaluate(()=>window.ai.toggleModelEnabled('same:v1','openai','b')),false);
        const afterLegacy=await a.evaluate(async()=>JSON.parse(await window.ai.idbGet(window.ai.MODELS_KEY)));
        const resurrected=afterLegacy.some(m=>m.profileId==='a'&&m.id==='same:v1');
        const bDisabled=afterLegacy.find(m=>m.profileId==='b'&&m.id==='same:v1')?.enabled===false;
        console.log('ACTUAL inverse legacy writer',JSON.stringify({resurrected,bDisabled,afterA:afterA.length,afterLegacy:afterLegacy.length}));
        assert.equal(resurrected,false);
        assert.equal(bDisabled,false);
        assert.deepEqual(afterLegacy,afterA);
        // A fresh third tab sees the durable catalog and can perform legitimate ordinary writes.
        const c=await ctx.newPage();c.on('pageerror',e=>errors.push(e.message));await open(c);
        let requested=0, hold=null;
        await c.route('https://b.invalid/v1/models',async r=>{
            requested++;
            if(hold) await hold;
            await r.fulfill({contentType:'application/json',body:JSON.stringify({data:[{id:'same:v1'},{id:'new:v3'}]})});
        });
        await c.evaluate(async()=>{
            const ai=window.ai,manager=window.aiProviderManager;
            const candidates=await manager.discover('b');
            await manager.addCandidates('b',candidates,document.createElement('div'));
        });
        assert.equal(requested,1);
        const state=async()=>c.evaluate(async()=>JSON.parse(await window.ai.idbGet(window.ai.MODELS_KEY)));
        assert((await state()).some(m=>m.profileId==='b'&&m.id==='new:v3'));
        assert(!(await state()).some(m=>m.profileId==='a'&&m.id==='same:v1'));
        c.once('dialog',d=>d.accept('Renamed test model'));
        await c.evaluate(()=>window.aiProviderManager.renameModel('b','new:v3',document.createElement('div')));
        assert.equal((await state()).find(m=>m.profileId==='b'&&m.id==='new:v3').displayName,'Renamed test model');
        assert.equal(await c.evaluate(()=>window.ai.toggleModelEnabled('new:v3','openai','b')),true);
        assert.equal((await state()).find(m=>m.profileId==='b'&&m.id==='new:v3').enabled,false);
        assert.equal(await c.evaluate(()=>window.ai.toggleModelEnabled('new:v3','openai','b')),true);
        // Actual capability editor persists a manual vision choice through the shared native authority.
        const croom=c.locator('[data-tide-provider-room]');await croom.locator('#pfAiTab_models').click();
        await croom.locator('[id="pfModelRow_b__new:v3"]').click();
        const ce=c.locator('#aiProviderManager');
        await ce.getByRole('button',{name:'能力与实测 new:v3',exact:true}).click();
        const cap=ce.locator('[data-capability-editor="new:v3"]');
        await cap.waitFor();
        await cap.locator('select').filter({has: c.locator('option[value=yes]')}).selectOption('yes');
        await cap.getByRole('button',{name:'保存能力设置',exact:true}).click();
        await c.waitForFunction(()=>window.ai.models.find(m=>m.profileId==='b'&&m.id==='new:v3')?.manualCapabilities?.vision===true);
        assert.equal((await state()).find(m=>m.profileId==='b'&&m.id==='new:v3').manualCapabilities.vision,true);
        c.once('dialog',d=>d.accept());
        await c.evaluate(()=>window.aiProviderManager.removeModel('b','new:v3',document.createElement('div')));
        assert(!(await state()).some(m=>m.profileId==='b'&&m.id==='new:v3'));

        // A delayed synthetic response from the old key must not be written after a compound key change.
        let releaseMock;hold=new Promise(r=>{releaseMock=r;});
        await c.evaluate(()=>{window.__pendingDiscover=window.aiProviderManager.discover('b').then(()=>({ok:true}),e=>({ok:false,message:e.message}));});
        for(let i=0;i<100&&requested<2;i++) await new Promise(r=>setTimeout(r,20));
        assert.equal(requested,2);
        await c.evaluate(()=>{const ai=window.ai;return ai.commitModelCatalog(ai.models,{strict:true,aux:{keys:{...ai.keyMap,b:'synthetic-replacement'}}});});
        const afterKey=await state();releaseMock();hold=null;
        const result=await c.evaluate(()=>window.__pendingDiscover);
        assert.equal(result.ok,false);assert.match(result.message,/连接已变更|目录已变更/);
        assert.deepEqual(await state(),afterKey);

        // Abort native compound provider cfg/key/catalog write after the first put; none of the keys may change.
        const durableBefore=await c.evaluate(async()=>{const ai=window.ai;return Promise.all([ai.KEY,ai.KEYS_KEY,ai.MODELS_KEY,ai.CANDIDATES_KEY].map(k=>ai.idbGet(k)));});
        const fault=await c.evaluate(async()=>{
            const ai=window.ai, original=IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put=function(value,key){if(key===ai.KEY){IDBObjectStore.prototype.put=original;this.transaction.abort();throw new DOMException('test abort','AbortError');}return original.call(this,value,key);};
            try {await ai.commitModelCatalog([],{strict:true,aux:{cfg:{...ai.cfg,profiles:[]},keys:{},candidates:{}}});return false;}catch{return true;}
        });
        assert.equal(fault,true);
        assert.deepEqual(await c.evaluate(async()=>{const ai=window.ai;return Promise.all([ai.KEY,ai.KEYS_KEY,ai.MODELS_KEY,ai.CANDIDATES_KEY].map(k=>ai.idbGet(k)));}),durableBefore);
        assert.equal(await c.evaluate(()=>window.ai.cfg.profiles.length),2);
        console.log('REAL ordinary discover/add/rename/enable/disable/capability/remove, stale delayed key response and native compound abort PASS');
        assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
        await ctx.close();
    }finally{await browser?.close();await preview?.close();await rm(temp,{recursive:true,force:true});}
});
