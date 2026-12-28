// @ts-nocheck
// Actual release UI, actual task picker and request sender. Only synthetic local
// gateway responses are mocked; no user data, credentials or external traffic.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';
import { syntheticHeicBase64 } from './fixtures/goal-synthetic-heic.mjs';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const profileId='synthetic-food-profile';
const textId='exact/Case-Text',visionId='exact/Case-Vision';
const fakeKey='synthetic-credential-not-real';
test('actual food picker text request works without a global default, photo independent, invalid route blocked',{timeout:90000},async()=>{
    const parent=path.join(root,'.tmp');await mkdir(parent,{recursive:true});
    const stage=await mkdtemp(path.join(parent,'food-route-'));
    let preview,browser,context;
    try{
        const app=path.join(stage,'app');await prepareWebRelease(root,app);
        preview=await startCoachPreview(app);
        ({browser}=await launchAuditBrowser(chromium));
        context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
        const errors=[],external=[],requests=[],alerts=[],evidenceLoads=[];
        let holdVision = false, releaseVision;
        context.on('request',r=>{ if (/food-evidence(?:-pure)?\.m?js$/.test(new URL(r.url()).pathname)) evidenceLoads.push(new URL(r.url()).pathname); });
        await context.route(url=>url.origin!==preview.origin,route=>{
            if(['fetch','xhr'].includes(route.request().resourceType()))external.push(route.request().url());
            return route.abort();
        });
        await context.route(preview.origin+'/__food_route_seed',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>synthetic fixture</title>'}));
        await context.route(preview.origin+'/synthetic-gateway/v1/chat/completions',async route=>{
            const req=route.request(),body=req.postDataJSON();
            const keyCorrect=req.headers().authorization==='Bearer '+fakeKey;
            requests.push({model:body.model,keyCorrect,hasImage:JSON.stringify(body.messages).includes('image_url')||JSON.stringify(body.messages).includes('data:image/'),textPresent:JSON.stringify(body.messages).includes('合成食物')});
            if (requests.at(-1).hasImage) {
                assert.match(JSON.stringify(body.messages), /data:image\/jpeg;base64,\/9j\//);
                requests.at(-1).supplement=JSON.stringify(body.messages).includes('合成补充：米饭半碗');
                if (holdVision) { holdVision=false; await new Promise(resolve=>releaseVision=resolve); }
            }
            const isAlias=JSON.stringify(body.messages).includes('合并同一种食物');
            if(isAlias){ requests.at(-1).alias=true; requests.at(-1).onlyNames=JSON.stringify(body.messages).includes('合成米饭'); }
            const content=JSON.stringify(isAlias?[{canonical:'合成食物',aliases:['合成食物','合成米饭']}]:[{name:body.model===visionId?'合成照片食物':'合成食物',grams:100,cal:120,pro:4,carb:20,fat:2}]);
            return route.fulfill({contentType:'application/json',body:JSON.stringify({choices:[{message:{content},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:30}})}).catch(()=>{});
        });
        const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',async d=>{alerts.push(d.message());await d.accept();});
        await page.goto(preview.origin+'/__food_route_seed');
        await page.evaluate(async({profileId,textId,visionId,fakeKey,baseUrl})=>{
            // Provider exists but its global default is intentionally not set.
            const cfg={activeProfileId:profileId,profiles:[{id:profileId,name:'合成供应商',provider:'openai',baseUrl,model:'',enabled:true,archived:false}],model:'',provider:'openai',enabled:false,taskRoutes:{},networkDefaults:{mode:'off'},searchProviders:[]};
            const models=[{profileId,id:textId,displayName:'合成文本模型',provider:'openai',enabled:true,capabilities:{text:true,vision:false,json:true}},
                {profileId,id:visionId,displayName:'合成视觉模型',provider:'openai',enabled:true,capabilities:{text:true,vision:true,json:true}}];
            const rows={'rehab_pro_ai_cfg':JSON.stringify(cfg),'rehab_pro_ai_models':JSON.stringify(models),'rehab_pro_ai_keys':JSON.stringify({[profileId]:fakeKey})};
            const d=await new Promise((resolve,reject)=>{const r=indexedDB.open('rehab_ai_store',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
            const tx=d.transaction('kv','readwrite'),done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
            for(const [key,value] of Object.entries(rows)){tx.objectStore('kv').put(value,key);localStorage.setItem(key,value);}
            await done;d.close();
        },{profileId,textId,visionId,fakeKey,baseUrl:preview.origin+'/synthetic-gateway/v1'});
        await page.goto(preview.url('records'));
        await page.waitForFunction(()=>document.getElementById('records')?.dataset.tideRecordsReady==='true');
        assert.deepEqual(evidenceLoads,[],'generic Records should not load verification modules');
        await page.goto(preview.url('today'));
        await page.waitForFunction(()=>window.data?._readyState==='ready',null,{timeout:30000});
        await page.evaluate(async()=>window.quickRecord?.choose?window.quickRecord.choose('diet'):window.data.openDietModal());
        await page.locator('#dietModal:not(.hidden)').waitFor();
        assert.deepEqual(evidenceLoads,[],'opening Today diet form should not load verification modules');
        const picker=task=>page.locator('[data-ai-task-picker="'+task+'"] button.ai-compact-model');
        const choose=async(task,label)=>{
            await picker(task).waitFor();await picker(task).click();
            const sheet=page.locator('#aiModelPickerSheet:not(.hidden)');
            await sheet.waitFor();
            await sheet.locator('button.ai-task-model-main').filter({hasText:label}).click();
            await page.waitForFunction(()=>document.getElementById('aiModelPickerSheet')?.classList.contains('hidden'));
        };
        // Select through actual UI, not directly injected route.
        await choose('food.text','合成文本模型');
        const selected=await page.evaluate(()=>({global:window.ai.getEffectiveConfig().enabled,resolved:window.ai.resolveTaskConfig('food.text').enabled,model:window.ai.resolveTaskConfig('food.text').modelId}));
        assert.deepEqual(selected,{global:false,resolved:true,model:textId});
        await page.locator('#foodAiText').fill('合成食物 100g');
        await page.getByRole('button',{name:'识别',exact:true}).click();
        await page.waitForFunction(()=>document.getElementById('foodAiStatus')?.textContent?.includes('AI 已识别 1 项'));
        assert.equal(requests.length,1);assert.deepEqual(requests[0],{model:textId,keyCorrect:true,hasImage:false,textPresent:true});
        assert.ok((await page.locator('#foodAiResults').innerText()).includes('合成食物'));
        assert.deepEqual(alerts,[]);
        assert.equal(new Set(evidenceLoads).size,2);
        assert.equal(evidenceLoads.length,2);
        console.log('Food evidence lazy actual resources',JSON.stringify(await page.evaluate(()=>performance.getEntriesByType('resource').filter(r=>/food-evidence(?:-pure)?\.m?js$/.test(new URL(r.name).pathname)).map(r=>({name:new URL(r.name).pathname,decoded:r.decodedBodySize})))));
        // Existing real required-policy transition; controlled verification
        // promises only mock the evidence response timing, not the draft owner.
        await page.evaluate(()=>{
            const evidence=window.foodEvidence;
            window.__foodOriginal={policy:evidence.policyFor,verify:evidence.verify};
            evidence.policyFor=()=>({mode:'required',fallback:'fail'});
            window.__foodVerify=[];evidence.verify=(item,options)=>new Promise(resolve=>window.__foodVerify.push({item,options,resolve}));
        });
        const row=page.locator('[data-food-row="0"]');
        const name=row.locator('[data-food-field="name"]'),cal=row.locator('[data-food-field="cal"]');
        assert.equal(await page.evaluate(()=>window.data.aiFoodSaveDecision(0).allowed),false);
        await row.getByRole('button',{name:'联网核实'}).click();
        await page.waitForFunction(()=>window.__foodVerify.length===1);
        await cal.focus();await page.evaluate(()=>{window.__foodInput=document.activeElement;});
        await cal.fill('145');
        assert.equal(await page.evaluate(()=>window.__foodInput===document.activeElement&&window.__foodInput.isConnected),true);
        assert.match(await row.locator('[data-food-summary]').innerText(),/145 kcal/);
        assert.match(await page.locator('[data-food-total]').innerText(),/145 kcal/);
        await page.evaluate(()=>window.__foodVerify[0].resolve({status:'verified',total:{nutrients:{cal:999,pro:9}}}));
        await page.waitForTimeout(150);
        assert.equal(await cal.inputValue(),'145');assert.match(await row.innerText(),/需重新核实/);
        assert.equal(await page.evaluate(()=>window.data.aiFoodSaveDecision(0).allowed),false);
        await row.getByRole('button',{name:'已编辑，需重新核实'}).click();
        await page.waitForFunction(()=>window.__foodVerify.length===2);
        // Real IME composition during deferred verify must not permit a stale
        // success, and must not replace the active input or move its caret.
        await name.focus();await page.keyboard.press('Control+A');
        await page.evaluate(()=>{window.__foodInput=document.activeElement;});
        const cdp=await context.newCDPSession(page);
        await cdp.send('Input.imeSetComposition',{text:'hecheng',selectionStart:7,selectionEnd:7});
        await page.evaluate(()=>window.__foodVerify[1].resolve({status:'verified',total:{nutrients:{cal:888,pro:8}}}));
        await page.waitForTimeout(150);
        assert.equal(await name.inputValue(),'hecheng');assert.equal(await cal.inputValue(),'145');
        assert.equal(await page.evaluate(()=>window.__foodInput===document.activeElement&&window.data._aiFoodDrafts[0].name==='合成食物'),true);
        await cdp.send('Input.insertText',{text:'合成新食物'});
        assert.equal(await page.evaluate(()=>window.data._aiFoodDrafts[0].name),'合成新食物');
        assert.match(await row.locator('[data-food-name]').innerText(),/合成新食物/);
        await row.getByRole('button',{name:'已编辑，需重新核实'}).click();
        await page.waitForFunction(()=>window.__foodVerify.length===3);
        await page.evaluate(()=>window.__foodVerify[2].resolve({status:'verified',total:{nutrients:{cal:156,pro:6,carb:20,fat:2}}}));
        await page.waitForFunction(()=>window.data.aiFoodSaveDecision(0).allowed);
        assert.equal(await cal.inputValue(),'156');
        assert.match(await row.locator('[data-food-summary]').innerText(),/156 kcal/);
        assert.match(await page.locator('[data-food-total]').innerText(),/156 kcal/);
        await page.evaluate(()=>Object.assign(window.foodEvidence,window.__foodOriginal));
        console.log('Actual Food draft DOM/IME/deferred verification and current required save guard PASS');

        const beforeLogs=await page.evaluate(()=>window.data.db.health.foodLogs.length);
        const png={name:'synthetic-preview.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jT1sAAAAASUVORK5CYII=','base64')};
        const heic={name:'synthetic.HEIC',mimeType:'application/octet-stream',buffer:Buffer.from(syntheticHeicBase64,'base64')};
        await page.locator('#dietPhotoInput').setInputFiles(png);
        await page.locator('#dietPhotoChip').waitFor({state:'visible'});
        assert.equal(await page.locator('#dietPhotoName').innerText(),png.name);
        assert.equal(await page.locator('#dietPhotoPreview').isVisible(),true);
        await page.locator('#dietPhotoInput').setInputFiles({name:'not-an-image.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic')});
        assert.equal(await page.locator('#dietPhotoName').innerText(),png.name);
        assert.equal(requests.length,1);
        const previewUrl=await page.locator('#dietPhotoPreview').getAttribute('src');
        assert.match(previewUrl,/^blob:/);
        assert.equal(await page.locator('[data-ai-task-picker="food.text"]').count(),0);
        await page.locator('#dietPhotoInput').setInputFiles(heic);
        assert.equal(await page.locator('#dietPhotoName').innerText(),heic.name);
        assert.equal(await page.locator('#dietPhotoPreview').isVisible(),false);
        assert.equal(await page.evaluate(async url=>{try{await fetch(url);return false;}catch{return true;}},previewUrl),true,'replacement revokes prior local preview');
        await page.getByRole('button',{name:'移除图片'}).click();
        await page.locator('#dietPhotoChip').waitFor({state:'hidden'});
        await picker('food.text').waitFor();
        await page.waitForTimeout(150);
        assert.equal(requests.length,1,'select, replace and remove never send');
        assert.equal(await page.evaluate(()=>window.data.db.health.foodLogs.length),beforeLogs);
        await page.locator('#dietPhotoInput').setInputFiles(heic);
        await choose('food.vision','合成视觉模型');
        const photoState=await page.evaluate(()=>({global:window.ai.getEffectiveConfig().enabled,vision:window.data.getDietPhotoSupportInfo().supported,model:window.ai.resolveTaskConfig('food.vision').modelId}));
        assert.deepEqual(photoState,{global:false,vision:true,model:visionId});
        await page.locator('#foodAiText').fill('合成补充：米饭半碗');
        assert.equal(requests.length,1);
        await page.waitForFunction(()=>{const el=document.getElementById('appToast');return !el||(!el.classList.contains('show')&&Number(getComputedStyle(el).opacity)===0);});
        for(const viewport of [{width:320,height:740},{width:390,height:844},{width:820,height:1180}]){
            await page.setViewportSize(viewport);
            for(const mode of ['light','dark']){
                await page.evaluate(mode=>window.theme.setMode(mode),mode);
                const layout=await page.evaluate(()=>{
                    const model=document.querySelector('#dietModelPicker .ai-compact-model');
                    const reasoning=document.querySelector('#dietModelPicker .ai-reasoning-trigger');
                    const button=document.getElementById('dietRecognizeButton');
                    const b=el=>el.getBoundingClientRect(), y=el=>b(el).top+b(el).height/2;
                    return {model:y(model),reasoning:y(reasoning),reasoningIcon:y(reasoning.querySelector('.material-symbols-rounded')),reasoningWidth:b(reasoning).width,modelIcon:y(model.querySelector('.ai-model-connection-mark')),button:y(button),icon:y(button.querySelector('.material-symbols-rounded')),overflow:document.getElementById('dietModalContent').scrollWidth-document.getElementById('dietModalContent').clientWidth,theme:document.documentElement.dataset.themeMode};
                });
                assert.equal(layout.theme,mode);
                assert.ok(Math.abs(layout.model-layout.reasoning)<=2&&Math.abs(layout.model-layout.reasoningIcon)<=2&&Math.abs(layout.model-layout.modelIcon)<=2&&Math.abs(layout.model-layout.button)<=2&&Math.abs(layout.icon-layout.button)<=2,JSON.stringify(layout));
                assert.ok(layout.overflow<=1&&layout.reasoningWidth>=44,JSON.stringify(layout));
                if(process.env.TIDE_DIET_PROOF_DIR){
                    await mkdir(process.env.TIDE_DIET_PROOF_DIR,{recursive:true});
                    await page.screenshot({path:path.join(process.env.TIDE_DIET_PROOF_DIR,`diet-composer-${viewport.width}-${mode}.png`),animations:'disabled'});
                }
            }
        }
        await page.setViewportSize({width:390,height:844});
        holdVision=true;
        await page.getByRole('button',{name:'识别',exact:true}).click();
        await page.waitForFunction(()=>document.getElementById('foodAiStatus')?.dataset.stage==='request');
        await page.waitForFunction(()=>document.getElementById('foodAiStatus')?.textContent?.includes('取消'));
        for(let i=0;i<200&&!releaseVision;i++) await new Promise(resolve=>setTimeout(resolve,25));
        assert.equal(typeof releaseVision,'function');
        await page.locator('#foodAiStatus').getByRole('button',{name:'取消'}).click();
        releaseVision();
        await page.waitForFunction(()=>document.getElementById('foodAiStatus')?.dataset.stage==='cancelled');
        assert.equal(await page.locator('#dietPhotoName').innerText(),heic.name);
        assert.equal(await page.locator('#foodAiText').inputValue(),'合成补充：米饭半碗');
        assert.equal(await page.evaluate(()=>window.data.db.health.foodLogs.length),beforeLogs);
        assert.equal(await page.locator('[data-food-row]').count(),0);
        await page.getByRole('button',{name:'识别',exact:true}).click();
        await page.waitForFunction(()=>document.getElementById('foodAiStatus')?.textContent?.includes('已识别 1 项')&&document.getElementById('foodAiResults')?.textContent?.includes('合成照片食物'));
        assert.equal(requests.length,3);
        for(const r of requests.slice(1)) assert.deepEqual({model:r.model,hasImage:r.hasImage,keyCorrect:r.keyCorrect,supplement:r.supplement},{model:visionId,hasImage:true,keyCorrect:true,supplement:true});
        assert.equal(await page.evaluate(()=>window.data.db.health.foodLogs.length),beforeLogs,'recognized results wait for explicit save');
        await page.locator('#foodAiText').fill('');
        await page.getByRole('button',{name:'识别',exact:true}).click();
        await page.waitForFunction(()=>document.getElementById('foodAiStatus')?.dataset.stage==='done');
        assert.equal(requests.length,4);
        assert.equal(requests[3].hasImage,true);assert.equal(requests[3].supplement,false);
        assert.equal(requests[3].model,visionId);



        // A previously unvisited explicit historical alias action is deferred.
        assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('food-alias-dedupe.js'))),false);
        const names=['合成食物','合成米饭'];
        await page.evaluate(names=>{const d=window.data;d.db.health.foodLogs=names.map((name,i)=>({id:'alias-synthetic-'+i,name,date:'2026-07-10',grams:100,cal:120,pro:4,carb:20,fat:2,deleted:false}));},names);
        await page.getByRole('button',{name:'手动',exact:true}).click();
        await page.getByText('历史同类项',{exact:true}).click();
        await page.getByRole('button',{name:'AI 合并历史同类项',exact:true}).click();
        await page.waitForFunction(()=>document.getElementById('foodDedupeStatus')?.textContent?.includes('已合并 1 组'));
        assert.equal(requests.length,5);assert.equal(requests[4].model,textId);assert.equal(requests[4].alias,true);assert.equal(requests[4].onlyNames,true);assert.equal(requests[4].hasImage,false);
        assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('food-alias-dedupe.js'))),true);
        assert.deepEqual(await page.evaluate(()=>window.data.db.health.foodAliasGroups.map(g=>[g.canonical,g.aliases])),[['合成食物',names]]);

        await page.getByRole('button',{name:'AI',exact:true}).click();
        await page.getByRole('button',{name:'移除图片'}).click();
        await picker('food.text').waitFor();
        // A removed selected task model must not silently jump to another model.
        await page.evaluate(id=>{window.ai.models=window.ai.models.filter(model=>model.id!==id);},textId);
        await page.locator('#foodAiText').fill('合成食物 100g');
        await page.getByRole('button',{name:'识别',exact:true}).click();
        await page.waitForFunction(()=>document.getElementById('foodAiStatus')?.textContent?.includes('所选模型尚未加入目录或已删除'));
        assert.equal(requests.length,5);
        assert.match(alerts.at(-1),/所选模型尚未加入目录或已删除/);
        assert.doesNotMatch(JSON.stringify([alerts,await page.locator('#dietModal').innerText()]),/synthetic-credential-not-real/);
        await page.locator('#dietPhotoInput').setInputFiles(png);
        const closePreview=await page.locator('#dietPhotoPreview').getAttribute('src');
        await page.evaluate(()=>window.data.closeDietModal());
        await page.locator('#dietModal').waitFor({state:'hidden'});
        assert.equal(await page.evaluate(()=>window.data._dietPhotoDraft===null&&window.data._dietPhotoPreviewUrl===null),true);
        assert.equal(await page.locator('#foodAiText').count(),0);
        assert.equal(await page.evaluate(async url=>{try{await fetch(url);return false;}catch{return true;}},closePreview),true);
        assert.equal(requests.length,5);
        assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
        console.log('actual task picker, text/vision/alias gateway request, invalid route block PASS',JSON.stringify(requests));
        await context.close();
        context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow'});
        const offlinePage=await context.newPage(),offlineErrors=[];
        offlinePage.on('pageerror',error=>offlineErrors.push(error.message));
        await offlinePage.goto(preview.url('today'));
        await offlinePage.waitForFunction(()=>window.data?._readyState==='ready'&&navigator.serviceWorker.controller,null,{timeout:35000});
        const cache=await offlinePage.evaluate(async()=>{
            const matching=[];for(const key of await caches.keys()){const c=await caches.open(key);for(const req of await c.keys())if(req.url.includes('food-alias-dedupe.js'))matching.push(req.url);}
            return matching;
        });
        assert.ok(cache.some(url=>url.endsWith('food-alias-dedupe.js')));
        assert.ok(cache.some(url=>url.includes('food-alias-dedupe.js?v=')));
        await offlinePage.evaluate(async()=>window.quickRecord?.choose?window.quickRecord.choose('diet'):window.data.openDietModal());
        await offlinePage.locator('#dietModal:not(.hidden)').waitFor();
        assert.equal(await offlinePage.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('food-alias-dedupe.js'))),false);
        // The picker begins loading after the modal appears. Wait for all AI
        // runtime scripts before installing test doubles, not just ai-routing.
        await offlinePage.evaluate(()=>window.data.ensureAiRuntime());
        await offlinePage.waitForFunction(()=>window.data._aiRuntimeReady===true && window.data._aiPickerRuntimeGate?.state==='ready' && typeof window.ai?.parseFood==='function');
        await offlinePage.evaluate(()=>{
            window.ai.getTaskReadiness=()=>({ready:true,candidate:{profileId:'synthetic',modelId:'synthetic'}});
            window.ai.getTaskNetworkPolicy=()=>({mode:'required',fallback:'fail'});
            window.__offlineFoodCalls=0;
            window.ai.parseFood=async()=>{window.__offlineFoodCalls++;return [{name:'合成离线食物',grams:100,cal:123}];};
            window.ai.run=async()=>{throw Error('synthetic offline lookup unavailable');};
        });
        assert.equal(await offlinePage.evaluate(()=>!!window.foodEvidence),false);
        preview.disconnect();await context.setOffline(true);
        await offlinePage.locator('#foodAiText').fill('合成离线食物');
        await offlinePage.getByRole('button',{name:'识别',exact:true}).click();
        await offlinePage.waitForFunction(()=>document.getElementById('foodAiStatus')?.textContent?.includes('已识别 1 项'));
        assert.equal(await offlinePage.evaluate(()=>window.__offlineFoodCalls),1);
        assert.equal(await offlinePage.evaluate(()=>!!window.foodEvidence&&!!window.foodEvidencePure),true);
        assert.equal(await offlinePage.evaluate(()=>window.data.aiFoodSaveDecision(0).allowed),false);
        assert.equal(await offlinePage.evaluate(()=>window.data._aiFoodVerification[0].state),'unavailable');
        await offlinePage.evaluate(()=>{window.ai.getTaskNetworkPolicy=()=>({mode:'off',fallback:'local-estimate'});});
        await offlinePage.getByRole('button',{name:'识别',exact:true}).click();
        await offlinePage.waitForFunction(()=>window.data._aiFoodVerification?.[0]?.state==='not-required');
        assert.equal(await offlinePage.evaluate(()=>window.data.aiFoodSaveDecision(0).allowed),true);
        console.log('First offline Food evidence load: required unavailable blocks save; explicit off retry allowed');
        await offlinePage.getByRole('button',{name:'手动',exact:true}).click();
        await offlinePage.getByText('历史同类项',{exact:true}).click();
        await offlinePage.getByRole('button',{name:'AI 合并历史同类项',exact:true}).click();
        await offlinePage.waitForFunction(()=>document.getElementById('foodDedupeStatus')?.textContent?.includes('历史食物名称不足'));
        assert.equal(await offlinePage.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('food-alias-dedupe.js'))),true);
        assert.equal(await offlinePage.evaluate(()=>navigator.onLine),false);
        assert.deepEqual(offlineErrors,[]);
        console.log('deferred alias module actual offline cache load PASS, no network or history edits');
    }finally{await context?.close();await browser?.close();await preview?.close();await rm(stage,{recursive:true,force:true});}
});
