// @ts-nocheck
// Exercise the actual legacy AI store + task routing + runJson sender and
// food-text entry. Only final provider transports are stubbed; synthetic keys.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import vm from 'node:vm';
import * as searchPolicyPure from '../search-policy-pure.mjs';
import * as aiJsonPure from '../ai-json-pure.mjs';
import * as aiRoutingPure from '../ai-routing-pure.mjs';
import * as aiVisionPure from '../ai-vision-pure.mjs';
import {requestFoodAliasGroups as requestAlias} from '../src/features/records/food-alias-dedupe.js';
import * as candidateCatalog from '../ai-model-catalog-pure.mjs';
const root=new URL('..',import.meta.url);
const main='768b9c5d9136cc46c056e8f937cdce868baf5392';
const source=name=>process.env.REHAB_FOOD_MAIN==='1'
    ?execFileSync('git',['show',main+':'+name],{cwd:root,encoding:'utf8'})
    :readFileSync(new URL(name,root),'utf8');
const aiModelCatalogPure=process.env.REHAB_FOOD_MAIN==='1'
    ?await import('data:text/javascript;base64,'+Buffer.from(source('ai-model-catalog-pure.mjs')).toString('base64')):candidateCatalog;
const code=Object.fromEntries(['ai-store.js','ai-profile.js','ai-model-cache.js','ai-routing.js','ai-api.js','food-log.js','health-diet.js'].map(n=>[n,source(n)]));

function fixture(provider='openai',{selected=true,defaultModel=false,enabled=true,credentials=true,modelEnabled=true, text=true,storedMissing=false}={}){
    const alerts=[],calls=[],errors=[],status={textContent:''},input={value:'合成食物 100g',focus(){}};
    const localStorage={getItem(){return null;},setItem(){}};
    const document={getElementById(id){return id==='foodAiText'?input:id==='foodAiStatus'?status:null;}};
    const window={aiRoutingPure,aiVisionPure,aiJsonPure,searchPolicyPure,aiModelCatalogPure,localStorage,document,
        data:{db:{prefs:{experiments:{acpAgent:true}}}},dispatchEvent(){},
        errorBus:{report(_domain,e){errors.push(e.message);},event(){}},
        toast:{sanitize:e=>String(e?.message||e),show(){}}
    };
    const sandbox={window,document,localStorage,AbortController,CustomEvent:class{},console,setTimeout,clearTimeout,
        alert:message=>alerts.push(String(message)),fetch(){throw Error('unexpected network');},TextDecoder,
        toast:window.toast};
    vm.createContext(sandbox);
    for(const n of ['ai-store.js','ai-profile.js','ai-model-cache.js','ai-routing.js','ai-api.js'])vm.runInContext(code[n],sandbox);
    vm.runInContext(code['food-log.js']+'\nthis.food=foodLog;',sandbox);
    vm.runInContext(code['health-diet.js'],sandbox);
    const ai=window.ai;
    const profileId='synthetic-connection',modelId='exact/Case-Sensitive-model',key='synthetic-key-do-not-display';
    const profile={id:profileId,provider,baseUrl:'https://mock.invalid/v1',enabled,archived:false,model:defaultModel?modelId:''};
    ai.cfg={...ai.cfg,activeProfileId:defaultModel?profileId:'',baseUrl:'',model:'',acpPluginEnabled:true,
        profiles:selected?[profile]:[],taskRoutes:selected&&!defaultModel?{
            'food.text':{primary:storedMissing?{profileId:'missing',modelId:'missing'}:{profileId,modelId}},
            'food.vision':{primary:{profileId,modelId}}
        }:{}};
    ai.models=selected?[{id:modelId,profileId,provider,enabled:modelEnabled,capabilities:{text,vision:true}}]:[];
    ai.keyMap=selected&&credentials&&provider!=='acp'?{[profileId]:key}:{};
    const result='[{"name":"合成食物","grams":100,"cal":120,"pro":4,"carb":20,"fat":2}]';
    const received=(transport,receivedKey,effective)=>{
        calls.push({transport,profileId:effective.profileId,modelId:effective.modelId,provider:effective.provider,validKey:receivedKey===(ai.keyMap[effective.profileId]||''),taskId:effective.taskId});
        return result;
    };
    for(const [name,transport] of [['_callOpenAIChat','openai'],['_callOpenAIResponses','openai-responses'],['_callClaude','claude'],['_callGemini','gemini']]){
        ai[name]=async(_messages,_maxTokens,receivedKey,_stream,_onChunk,effective)=>received(transport,receivedKey,effective);
    }
    ai._acp=async()=>({callFromAi:async({key:receivedKey,effective})=>received('acp',receivedKey,effective)});
    const food={...sandbox.food,...window.dataHealthDiet,ensureAiRuntime:async()=>ai,
        normalizeAiFoodItems:items=>items,formatAiDraft:item=>({...item}),renderAiFoodResults(){}};
    return{ai,food,calls,alerts,errors,status,profileId,modelId,key,window,sandbox,route:{profileId,modelId}};
}

for(const provider of ['openai','openai-responses','claude','gemini','acp']){
    test('text uses selected '+provider+' task route even with no global default',async()=>{
        const c=fixture(provider);
        assert.equal(c.ai.getEffectiveConfig().enabled,false);
        assert.equal(c.ai.resolveTaskConfig('food.text').enabled,true);
        await c.food.aiParseFood();
        assert.deepEqual(c.calls,[{transport:provider,profileId:c.profileId,modelId:c.modelId,provider,validKey:true,taskId:'food.text'}]);
        assert.deepEqual(c.alerts,[]);assert.match(c.status.textContent,/已识别 1 项/);
        assert.doesNotMatch(JSON.stringify([c.alerts,c.status,c.errors]),/synthetic-key-do-not-display/);
    });
}
test('text uses a selected global default when no task override exists',async()=>{
    const c=fixture('openai',{defaultModel:true});await c.food.aiParseFood();
    assert.equal(c.calls.length,1);assert.equal(c.calls[0].modelId,c.modelId);assert.deepEqual(c.alerts,[]);
});
test('missing provider, disabled provider/model, missing key and incompatible task never send',async()=>{
    for(const opts of [{selected:false},{enabled:false},{modelEnabled:false},{credentials:false},{text:false}]){
        const c=fixture('openai',opts);await c.food.aiParseFood();assert.equal(c.calls.length,0);
        assert.equal(c.alerts.length,1);
        assert.doesNotMatch(JSON.stringify([c.alerts,c.status,c.errors]),/synthetic-key-do-not-display/);
    }
});
test('one-shot override checks and uses same chosen route, without rewriting stored route',async()=>{
    const c=fixture('claude',{storedMissing:true});
    const before=JSON.stringify(c.ai.cfg.taskRoutes);
    await c.food.aiParseFood({routeOverride:c.route});
    assert.equal(c.calls.length,1);assert.equal(c.calls[0].modelId,c.modelId);
    assert.equal(JSON.stringify(c.ai.cfg.taskRoutes),before);assert.deepEqual(c.alerts,[]);
});
test('photo support already resolves its own task, independent of global default',()=>{
    for(const provider of ['openai','openai-responses','claude','gemini','acp']){
        const c=fixture(provider);
        assert.equal(c.ai.getEffectiveConfig().enabled,false);
        assert.equal(c.food.getDietPhotoSupportInfo().supported,true);
    }
});

test('valid global default cannot mask an explicitly removed task model',async()=>{
    const c=fixture('openai');
    c.ai.cfg.activeProfileId=c.profileId;c.ai.cfg.profiles[0].model=c.modelId;
    c.ai.cfg.taskRoutes['food.text']={primary:{profileId:c.profileId,modelId:'missing-explicit-model'}};
    assert.equal(c.ai.getEffectiveConfig().enabled,true);
    assert.equal(c.ai.resolveTaskConfig('food.text').unavailableReason,'model-unavailable');
    await c.food.aiParseFood();
    assert.equal(c.calls.length,0);
    assert.match(c.alerts[0],/所选模型尚未加入目录或已删除/);
});

function secondProvider(c, provider='claude') {
    const id='synthetic-other-profile';
    c.ai.cfg.profiles.push({id,provider,enabled:true,baseUrl:'https://second.invalid/v1',model:''});
    c.ai.models.push({id:c.modelId,profileId:id,provider,enabled:true,capabilities:{text:true,vision:true}});
    c.ai.keyMap[id]='second-synthetic-key';
    return {profileId:id,modelId:c.modelId};
}
test('explicit automatic fallback can skip locally unavailable primary, retaining actual same-ID other profile',async()=>{
    const c=fixture('openai');
    const other=secondProvider(c);
    c.ai.models[0].enabled=false;
    c.ai.cfg.taskRoutes['food.text']={primary:c.route,fallbackMode:'automatic',fallbacks:[other]};
    const ready=c.ai.getTaskReadiness('food.text');
    assert.equal(ready.primary.enabled,false);assert.equal(ready.ready,true);assert.equal(ready.automaticFallback,true);
    assert.equal(ready.candidate.profileId,other.profileId);
    await c.food.aiParseFood();
    assert.deepEqual(c.calls.map(x=>[x.profileId,x.modelId,x.provider,x.validKey]),[[other.profileId,c.modelId,'claude',true]]);
    assert.deepEqual(JSON.parse(JSON.stringify(c.food._aiFoodSourceRoute)),other);
    assert.doesNotMatch(JSON.stringify(c.food._aiFoodSourceRoute),/key|invalid/);
});
test('manual unavailable primary must not dispatch declared alternative or start search',async()=>{
    const c=fixture();
    const other=secondProvider(c);
    c.ai.models[0].enabled=false;
    c.ai.cfg.taskRoutes['food.text']={primary:c.route,fallbackMode:'manual',fallbacks:[other]};
    let search=0;c.window.searchToolLoop={executeTask(){search++;throw Error('not allowed');}};
    assert.equal(c.ai.getTaskReadiness('food.text').ready,false);
    await c.food.aiParseFood();assert.equal(c.calls.length,0);assert.equal(search,0);
    await assert.rejects(c.ai.run({taskId:'food.text',messages:[]}),/停用/);
    assert.equal(c.calls.length,0);assert.equal(search,0);
});
test('pinned manual override with empty alternatives does not resurrect original fallback on 503',async()=>{
    const c=fixture(),other=secondProvider(c);
    c.ai.cfg.taskRoutes['food.text']={primary:c.route,fallbackMode:'manual',fallbacks:[other]};
    c.ai._callClaude=async()=>{throw Object.assign(Error('synthetic unavailable'),{status:503});};
    const override={primary:other,fallbackMode:'manual',fallbacks:[]};
    const captured=c.ai.getTaskRequestSequence('food.text',override);
    assert.equal(captured.length,1);assert.equal(captured[0].route.fallbacks.length,0);
    await assert.rejects(c.ai.run({taskId:'food.text',routeOverride:override,messages:[]}),err=>{
        assert.equal(err.status,503);assert.equal(err.aiFallback,undefined);return true;
    });
});
test('automatic fallback does not retry authentication or bad request errors',async()=>{
    for(const status of [400,401,403]){
        const c=fixture(),other=secondProvider(c);
        c.ai.cfg.taskRoutes['food.text']={primary:c.route,fallbackMode:'automatic',fallbacks:[other]};
        let requests=0;c.ai._callOpenAIChat=async()=>{requests++;throw Object.assign(Error('synthetic auth'),{status});};
        await assert.rejects(c.ai.run({taskId:'food.text',messages:[]}),err=>err.status===status);
        assert.equal(requests,1);assert.equal(c.calls.length,0);
    }
});
test('unsupported imported provider is a precise local rejection, no hidden OpenAI transport',async()=>{
    const c=fixture('unsupported-import');
    assert.equal(c.ai.resolveTaskConfig('food.text').unavailableReason,'unsupported-provider');
    await c.food.aiParseFood();
    assert.equal(c.calls.length,0);assert.match(c.alerts[0],/接口协议不受支持/);
});
test('missing readiness runtime fails closed even when a global model is configured',async()=>{
    const c=fixture('openai',{defaultModel:true});
    delete c.ai.getTaskReadiness;delete c.ai.resolveTaskConfig;
    await c.food.aiParseFood();assert.equal(c.calls.length,0);assert.match(c.alerts[0],/AI 模块尚未加载完成/);
});
test('historical food aliases use existing food.text route, exact same ID other gateway and no web search',async()=>{
    const c=fixture(),other=secondProvider(c);
    c.ai.cfg.taskRoutes['food.text']={primary:other};
    assert.equal(c.ai.getEffectiveConfig().enabled,false);
    let captured;
    c.ai._callClaude=async(messages,_tokens,key,_stream,_onChunk,effective,_signal,opts)=>{
        captured={messages,keyCorrect:key===c.ai.keyMap[other.profileId],effective,opts};
        return '[{"canonical":"合成饭","aliases":["合成饭","合成米饭"]}]';
    };
    const groups=await requestAlias(c.food,['合成饭','合成米饭'],c.window);
    assert.deepEqual(JSON.parse(JSON.stringify(groups)),[{canonical:'合成饭',aliases:['合成饭','合成米饭']}]);
    assert.equal(captured.effective.profileId,other.profileId);assert.equal(captured.effective.modelId,c.modelId);
    assert.equal(captured.effective.baseUrl,'https://second.invalid/v1');
    assert.equal(captured.keyCorrect,true);assert.equal(captured.opts.taskId,'food.text');
    assert.equal(captured.opts.disableNetworkSearch,true);
    assert.match(captured.messages[1].content,/合成饭.*合成米饭/);
    c.ai.models.find(m=>m.profileId===other.profileId).enabled=false;
    captured=null;
    await assert.rejects(requestAlias(c.food,['合成饭','合成米饭'],c.window),/停用/);
    assert.equal(captured,null);
});


test('actual entry methods route summary, report, insight and history draft via distinct explicit binding',async()=>{
    const c=fixture(),other=secondProvider(c);
    assert.equal(c.ai.getEffectiveConfig().enabled,false);
    const tasks=['summary.weekly','summary.monthly','report.weight.weekly','report.weight.monthly','insight.quick','advice.chat'];
    for (const task of tasks)c.ai.cfg.taskRoutes[task]={primary:other};
    const view={innerHTML:'',scrollIntoView(){}},prompt={value:'',focus(){}},block={innerHTML:''};
    c.sandbox.document.getElementById=id=>({summarySheetBody:{appendChild(){}},summaryAiResponse:view,aiInsightLlmBlock:block,advicePrompt:prompt})[id]||null;
    c.sandbox.document.querySelectorAll=()=>[];
    c.sandbox.requestAnimationFrame=fn=>fn();
    const navs=[];c.sandbox.ui={tab:async route=>navs.push(route)};
    const toast=[];c.window.toast.show=(...args)=>toast.push(args);
    c.window.reportMetricsPure={
      buildWeeklyMetrics:()=>({periodStart:'2026-07-01',periodEnd:'2026-07-07',metrics:{weight:78}}),
      buildMonthlyMetrics:()=>({periodStart:'2026-07-01',periodEnd:'2026-07-31',metrics:{weight:78}}),
      summarizeReportPlain:()=>({summary:'synthetic local',highlights:[],suggestions:[]})
    };
    for (const name of ['weekly-summary.js','report-panel.js','report-version-pure.js','history-view.js','advice-panel.js'])vm.runInContext(source(name)+(name==='advice-panel.js'?'\nthis.__panel=advicePanel;':''),c.sandbox);
    const requests=[];
    c.ai._callClaude=async(messages,_tokens,key,_stream,_onChunk,eff,_signal,opts)=>{
      requests.push({taskId:opts.taskId,profileId:eff.profileId,modelId:eff.modelId,endpoint:eff.baseUrl,keyMatches:key===c.ai.keyMap[other.profileId],prompt:messages.at(-1).content});
      return opts.taskId.startsWith('report.')?JSON.stringify({summary:'synthetic report',highlights:[],suggestions:[]}):'synthetic advice';
    };
    const records=[],summaries=[],data={
      ...c.window.dataWeeklySummary,...c.window.dataReport,...c.window.dataHistoryView,...c.sandbox.__panel,
      db:{health:{reports:[]},aiProfiles:[]},ensureAiRuntime:async()=>c.ai,
      escapeHtml:String,renderAdviceMarkdown:String,activeRecords:rows=>rows||[],generateRecordId:p=>p+records.length,
      _saveSummaryReport:(...args)=>summaries.push(args),findWeightReport:()=>null,renderWeightReportSheet(){},
      buildPeriodReportContext:()=> 'synthetic report input',saveAndBackup(){},renderHistory(){},
      _lastInsightCtx:{planTitle:'synthetic insight'},updateInsightAiBlock:html=>{block.innerHTML=html;},
      logicalDateKey:()=> '2026-07-10',getInsightCache:()=>null,setInsightCache(){},onAdvicePromptInput(){}
    };
    await data._inlineSummaryAi('weekly','2026-W28','synthetic weekly','week');
    await data._inlineSummaryAi('monthly','2026-07','synthetic monthly','month');
    await data.generateReport('weekly','2026-07-07',{useAi:true});
    await data.generateReport('monthly','2026-07-31',{useAi:true});
    await data.requestInsightAiAdvice({force:true});
    assert.equal(summaries.length,2);assert.equal(data.db.health.reports.length,2);assert.match(block.innerHTML,/synthetic advice/);
    assert.deepEqual(requests.map(r=>r.taskId),tasks.slice(0,5));
    for(const r of requests){assert.equal(r.profileId,other.profileId);assert.equal(r.modelId,other.modelId);assert.equal(r.endpoint,'https://second.invalid/v1');assert.equal(r.keyMatches,true);}
    await data.askContextAi('weight','synthetic question');assert.deepEqual(navs,['ai-coach']);assert.equal(prompt.value,'synthetic question');assert.equal(requests.length,5);
    c.ai.models.find(m=>m.profileId===other.profileId).enabled=false;
    await data._inlineSummaryAi('weekly','2026-W28','synthetic weekly','week');await data.generateReport('weekly','2026-07-07',{useAi:true});await data.requestInsightAiAdvice({force:true});
    assert.equal(requests.length,5);assert.match(view.innerHTML,/停用/);assert.match(block.innerHTML,/停用/);assert.match(toast.at(-1)[0],/停用/);
});
