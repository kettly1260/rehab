// @ts-nocheck
import assert from 'node:assert/strict';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
import { tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'};
test('actual mixed-directory and supplier batch native ACK, stale reject, canonical favorites, lazy offline model tab', {timeout:180000}, async()=>{
    const temp=await mkdtemp(path.join(root,'.tmp-model-batch-'));
    const release=path.join(temp,'release');
    await prepareWebRelease(root,release);
    const preview=await startCoachPreview(release);
    const origin=preview.origin;
    let browser;
    try{
        ({browser}=await launchAuditBrowser(chromium));
        for(const width of process.env.REHAB_BATCH_WIDTH ? [Number(process.env.REHAB_BATCH_WIDTH)] : [390,1180]){
            const ctx=await browser.newContext({viewport:{width,height:844},serviceWorkers:'allow'});
            const errors=[],outside=[],requests=[];
            await ctx.route(url=>url.origin!==origin,route=>{outside.push(new URL(route.request().url()).origin);return route.abort();});
            const page=await ctx.newPage();page.setDefaultTimeout(12000);
            page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push(r.url()));
            await page.goto(preview.url('profile'));
            await tapProfileEntry(page,'ai-providers','click');
            const room=page.locator('[data-tide-provider-room]');
            await room.locator('#pfAddProviderBtn').waitFor();
            await page.evaluate(async()=>{
                const ai=window.ai;
                ai.cfg.profiles=['a','b'].map(id=>({id,name:'Mock '+id,provider:'openai',baseUrl:'https://mock-'+id+'.invalid/v1',model:'default',enabled:true}));
                ai.cfg.activeProfileId='a';
                ai.cfg.taskRoutes={'advice.chat':{primary:{profileId:'a',modelId:'primary'},fallbacks:[{profileId:'b',modelId:'backup'}]}};
                ai.models=ai.cfg.profiles.flatMap(p=>['same:v1','default','primary','backup','free'].map(id=>({id,profileId:p.id,provider:p.provider,displayName:id})));
                ai.keyMap={a:'synthetic',b:'synthetic'};ai.loadActiveProfileToForm();
                await ai.persist();await ai.persistKeyMap();await ai.persistModelCache();
                window.data.adviceStarredModels=[];localStorage.removeItem('rehab.ai.modelFavorites.v2');
                localStorage.setItem('rehab_advice_settings',JSON.stringify({starredModels:['b::same:v1']}));
                window.dispatchEvent(new CustomEvent('ai:catalog-changed'));
            });
            await page.waitForFunction(()=>navigator.serviceWorker.controller);
            assert.deepEqual(await page.evaluate(()=>[...window.aiTaskSettings.favoriteKeys()]),['b::same:v1']);
            const offlineClosure=await page.evaluate(async()=>{const names=await caches.keys();const name=names.find(n=>n.startsWith('training-assistant-v')),cache=await caches.open(name),version=name.slice('training-assistant-v'.length);return Promise.all(['credential-fields.js','health-profile.js','goal-plan.js','weekly-summary.js'].map(async id=>{const r=await cache.match(id+'?v='+version);return [id,r?(await r.arrayBuffer()).byteLength:0];}));});
            assert(offlineClosure.filter(([id])=>id!=='weekly-summary.js').every(([,size])=>size>0));
            assert.equal(offlineClosure.find(([id])=>id==='weekly-summary.js')[1],0,'model directory must not precache or load heavy summary');
            assert(!requests.some(url=>url.includes('weekly-summary.js')),'Profile model directory must not request weekly-summary');
            console.log({width,offlineClosure});
            await room.locator('#pfProvRow_a').click();
            const editor=page.locator('#aiProviderManager');
            await editor.getByRole('button',{name:'保存并验证'}).waitFor();
            assert(!requests.some(url=>url.includes('provider-model-section.js')||url.includes('model-batch.js')),'detail config must not request either lazy model module');
            await editor.getByRole('button',{name:'模型',exact:true}).click();
            await editor.getByRole('button',{name:'刷新候选'}).waitFor();
            assert(requests.some(url=>url.includes('provider-model-section.js')));
            const bytes=await page.evaluate(()=>performance.getEntriesByType('resource').filter(x=>x.name.includes('provider-model-section.js')).map(x=>x.decodedBodySize));
            assert(bytes.some(x=>x>0));console.log({width,modelTabDecodedBytes:bytes});
            await editor.getByRole('button',{name:'批量管理'}).click();
            const providerBatch=editor.locator('[data-model-batch]');
            await providerBatch.waitFor();assert.equal(await providerBatch.getByRole('checkbox').count(),5);
            await providerBatch.getByRole('searchbox').fill('same:v1');
            await providerBatch.getByRole('button',{name:'全选当前筛选 (1)'}).click();
            await providerBatch.getByRole('button',{name:'收藏',exact:true}).click();
            await providerBatch.getByRole('status').filter({hasText:/已处理 1 项/}).waitFor();
            await providerBatch.getByRole('button',{name:'退出批量管理'}).click();
            await editor.getByRole('button',{name:'刷新候选'}).waitFor();
            await page.goBack();await editor.waitFor({state:'hidden'});
            await page.waitForFunction(()=>!window.navStack._suppress);
            await room.locator('#pfAiTab_models').click();
            await room.locator('#pfModelSearchInp').fill('same:v1');
            await room.getByRole('button',{name:'批量管理'}).click();
            let batch=room.locator('[data-model-batch]');
            await batch.getByRole('button',{name:'全选当前筛选 (2)'}).click();
            await batch.getByRole('button',{name:'取消收藏'}).click();
            await batch.getByRole('status').filter({hasText:/已处理 2 项/}).waitFor();
            assert.equal(await page.evaluate(()=>window.aiTaskSettings.favoriteKeys().size),0);
            await batch.getByRole('button',{name:'退出批量管理'}).click();
            await room.locator('#pfModelSearchInp').fill('');
            await room.getByRole('button',{name:'批量管理'}).click();
            batch=room.locator('[data-model-batch]');
            await batch.getByRole('checkbox',{name:'选择 default · a',exact:true}).check();
            await batch.getByRole('checkbox',{name:'选择 backup · b',exact:true}).check();
            await batch.getByRole('checkbox',{name:'选择 same:v1 · a',exact:true}).check();
            // Inject one real native transaction abort, after read requests but before commit.
            await page.evaluate(()=>{
                const original=IDBObjectStore.prototype.put;let once=true;
                IDBObjectStore.prototype.put=function(value,key){
                    if(once&&key===window.ai.MODELS_KEY){once=false;IDBObjectStore.prototype.put=original;this.transaction.abort();throw new DOMException('injected native failure','AbortError');}
                    return original.call(this,value,key);
                };
            });
            await batch.getByRole('button',{name:'停用',exact:true}).click();
            await batch.getByRole('status').filter({hasText:/未完成|AbortError|injected/}).waitFor();
            assert.equal(await batch.locator('input:checked').count(),3);
            assert.equal(await page.evaluate(()=>window.ai.models.find(m=>m.profileId==='a'&&m.id==='same:v1').enabled),undefined);
            await batch.getByRole('button',{name:'停用',exact:true}).click();
            await batch.getByRole('status').filter({hasText:/已处理 1 项/}).waitFor();
            const state=await page.evaluate(async()=>JSON.parse(await window.ai.idbGet(window.ai.MODELS_KEY)));
            assert.equal(state.find(m=>m.profileId==='a'&&m.id==='same:v1').enabled,false);
            assert.equal(state.find(m=>m.profileId==='b'&&m.id==='same:v1').enabled,undefined);
            assert.equal(state.find(m=>m.profileId==='a'&&m.id==='default').enabled,undefined);
            await batch.getByRole('checkbox',{name:'选择 same:v1 · a',exact:true}).check();
            page.once('dialog',d=>d.accept());
            await batch.getByRole('button',{name:'移除本地目录'}).click();
            await batch.getByRole('status').filter({hasText:/已处理 1 项/}).waitFor();
            assert.equal(await page.evaluate(async()=>JSON.parse(await window.ai.idbGet(window.ai.MODELS_KEY)).some(m=>m.profileId==='a'&&m.id==='same:v1')),false);
            assert.equal(await page.evaluate(async()=>JSON.parse(await window.ai.idbGet(window.ai.MODELS_KEY)).some(m=>m.profileId==='b'&&m.id==='same:v1')),true);
            assert.equal(await batch.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
            // Native put succeeds; a new same-page draft arrives before transaction complete.
            await batch.getByRole('checkbox',{name:'选择 free · a',exact:true}).check();
            const mirror=await page.evaluate(()=>localStorage.getItem(window.ai.MODELS_KEY));
            await page.evaluate(()=>{
                const original=IDBObjectStore.prototype.put;
                IDBObjectStore.prototype.put=function(value,key){
                    const req=original.call(this,value,key);
                    if(key===window.ai.MODELS_KEY) {
                        IDBObjectStore.prototype.put=original;
                        req.addEventListener('success',()=>window.ai.models.push({profileId:'a',id:'pending-ui-draft'}));
                    }
                    return req;
                };
            });
            await batch.getByRole('button',{name:'停用',exact:true}).click();
            await batch.getByRole('status').filter({hasText:/目录已写入.*新修改未合并/}).waitFor();
            assert.equal(await page.evaluate(()=>window.ai.models.some(m=>m.id==='pending-ui-draft')&&window.ai._catalogBatchNeedsRefresh),true);
            assert.equal(await page.evaluate(()=>localStorage.getItem(window.ai.MODELS_KEY)),mirror);
            assert.equal(await page.evaluate(async()=>JSON.parse(await window.ai.idbGet(window.ai.MODELS_KEY)).find(m=>m.profileId==='a'&&m.id==='free').enabled),false);
            if(process.env.REHAB_BATCH_LIVE_ONLY){assert.deepEqual(errors,[]);console.log({width,liveNative:'PASS'});await ctx.close();continue;}
            await page.close();
            await ctx.setOffline(true);
            const offline=await ctx.newPage();
            offline.on('pageerror',e=>errors.push(e.message));
            offline.on('requestfailed',r=>console.log('offline failure',new URL(r.url()).pathname,r.failure()?.errorText));
            await offline.goto(preview.url('profile'));
            await offline.waitForFunction(()=>window.data?._readyState==='ready'&&navigator.serviceWorker.controller).catch(async e=>{console.log('offline diag',await offline.evaluate(()=>({url:location.href,ready:window.data?._readyState,controlled:!!navigator.serviceWorker.controller,text:document.body.innerText.slice(0,500)})).catch(String),errors);throw e;});
            const offlineRoom=offline.locator('[data-tide-provider-room]'), offlineEditor=offline.locator('#aiProviderManager');
            if (!await offlineRoom.isVisible()) await tapProfileEntry(offline,'ai-providers','click');
            await offlineRoom.locator('#pfProvRow_b').click();
            await offlineEditor.getByRole('button',{name:'模型',exact:true}).click();
            await offlineEditor.getByRole('button',{name:'刷新候选'}).waitFor();
            await offlineEditor.getByRole('button',{name:'批量管理'}).click();
            await offlineEditor.locator('[data-model-batch]').waitFor();
            assert.equal(await offlineEditor.locator('[data-model-batch]').getByRole('checkbox').count(),5);
            assert.equal(await offline.evaluate(()=>window.aiTaskSettings.favoriteKeys().size),0);
            assert.deepEqual(errors,[]);
            assert.deepEqual(outside.filter(x=>x.includes('mock-')),[]);
            await ctx.close();
        }
        if(!process.env.REHAB_BATCH_LIVE_ONLY){
            const cold=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow'});
            const requested=[],errs=[];
            await cold.route(url=>url.origin!==origin,route=>route.abort());
            await cold.addInitScript(origin=>{
                if(location.origin!==origin||localStorage.getItem('batch-cold-seeded'))return;
                localStorage.setItem('batch-cold-seeded','1');
                localStorage.setItem('rehab_pro_ai_cfg',JSON.stringify({activeProfileId:'cold',profiles:[{id:'cold',name:'Cold fixture',provider:'openai',baseUrl:'https://cold.invalid',model:'f:v1'}],taskRoutes:{}}));
                localStorage.setItem('rehab_pro_ai_models',JSON.stringify([{profileId:'cold',id:'f:v1',provider:'openai'},{profileId:'cold',id:'spare',provider:'openai'}]));
                localStorage.setItem('rehab_pro_ai_keys',JSON.stringify({cold:'synthetic'}));
            },origin);
            const today=await cold.newPage();
            today.on('request',r=>requested.push(r.url()));
            await today.goto(preview.url('today'));
            await today.waitForFunction(()=>window.data?._readyState==='ready'&&navigator.serviceWorker.controller,undefined,{timeout:25000});
            assert(!requested.some(url=>url.includes('provider-model-section.js')||url.includes('model-batch.js')));
            const closure=await today.evaluate(async()=>{
                const name=(await caches.keys()).find(n=>n.startsWith('training-assistant-v')),cache=await caches.open(name),version=name.slice('training-assistant-v'.length);
                const paths=['__release_ready__?v='+version,'src/features/profile/provider-model-section.js','src/features/profile/model-batch.js','src/features/profile/catalog-mutation.js','src/features/profile/provider-catalog-ops.js'];
                const result=await Promise.all(paths.map(async p=>!!await cache.match(p)));
                return [...result,!await cache.match('weekly-summary.js?v='+version)];
            });
            assert(closure.every(Boolean));
            await today.close();preview.disconnect();await cold.setOffline(true);
            const profilePage=await cold.newPage();profilePage.on('pageerror',e=>errs.push(e.message));profilePage.setDefaultTimeout(15000);
            await profilePage.goto(preview.url('profile'));
            await tapProfileEntry(profilePage,'ai-providers','click');
            await profilePage.locator('#pfProvRow_cold').click();
            const panel=profilePage.locator('#aiProviderManager');
            await panel.getByRole('button',{name:'模型',exact:true}).click();
            await panel.getByRole('button',{name:'刷新候选'}).waitFor();
            await panel.getByRole('button',{name:'批量管理'}).click();
            await panel.locator('[data-model-batch]').getByRole('checkbox',{name:'选择 f:v1 · cold'}).waitFor();
            await panel.locator('[data-model-batch]').getByRole('checkbox',{name:'选择 spare · cold'}).check();
            await panel.locator('[data-model-batch]').getByRole('button',{name:'停用',exact:true}).click();
            await panel.locator('[data-model-batch]').getByRole('status').filter({hasText:/已处理 1 项/}).waitFor();
            assert.equal(await profilePage.evaluate(async()=>JSON.parse(await window.ai.idbGet(window.ai.MODELS_KEY)).find(m=>m.id==='spare').enabled),false);
            assert.equal(await profilePage.evaluate(()=>navigator.onLine),false);
            assert.deepEqual(errs,[]);console.log('FIRST offline Profile model tab + batch: PASS; server disconnected, no earlier model-tab page load');
            await cold.close();
        }
    }finally{await browser?.close();await preview.close();await rm(temp,{recursive:true,force:true});}
});
