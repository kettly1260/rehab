// @ts-nocheck
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as sp from '../search-policy-pure.mjs';
const source = readFileSync(new URL('../food-log.js',import.meta.url),'utf8');
const ev = cal => ({status:'verified',total:{nutrients:{cal,pro:1,carb:2,fat:3}}});
function fixture(){
    let policy={mode:'required',fallback:'fail'},pending=[];
    const data={};
    const window={data,searchPolicyPure:sp,foodEvidence:{policyFor:()=>policy,verify:(item,options)=>new Promise(resolve=>pending.push({resolve,item,options}))}};
    vm.runInNewContext(source,{window,document:{getElementById:()=>null},console,alert(){}});
    function seed(name='A',count=1){
        data._aiFoodResults=Array.from({length:count},()=>({name,cal:100,ingredients:['synthetic']}));
        data._aiFoodDrafts=data._aiFoodResults.map(item=>JSON.parse(JSON.stringify(item)));
        data._aiFoodEvidence=Array(count).fill(null);
        data._aiFoodVerification=sp.createFoodVerificationStates(count,[0],policy);
        data._aiFoodAdded=new Set();data._aiFoodSourceTask='food.text';
    }
    seed(); return {data,pending,seed,window,change:(next={mode:'off',fallback:'local-estimate'})=>{policy=next;}};
}
for(const scenario of ['edit','replace','clear','out-of-order','added','policy','edit-revert','nested']){
    test('deferred verification rejects '+scenario,async()=>{
        const f=fixture(),d=f.data,p=d.verifyAiFood(0,{silent:true});
        if(scenario==='edit')d.updateAiFoodDraft(0,'cal','123');
        if(scenario==='replace')f.seed('B');
        if(scenario==='clear')d.clearAiResults();
        if(scenario==='out-of-order'){const q=d.verifyAiFood(0,{silent:true});f.pending[1].resolve(ev(222));await q;}
        if(scenario==='added')d._aiFoodAdded.add(0);
        if(scenario==='policy')f.change();
        if(scenario==='edit-revert'){d.updateAiFoodDraft(0,'cal','123');d.updateAiFoodDraft(0,'cal',100);}
        if(scenario==='nested'){d._aiFoodDrafts[0].ingredients.push('changed');assert.deepEqual(Array.from(f.pending[0].item.ingredients),['synthetic']);}
        f.pending[0].resolve(ev(999));await p;
        assert.equal(d._aiFoodDrafts[0]?.cal,scenario==='clear'?undefined:scenario==='edit'?'123':scenario==='out-of-order'?222:100);
        if(scenario==='out-of-order'){assert.equal(d._aiFoodVerification[0].state,'verified');assert.equal(d._aiFoodEvidence[0].total.nutrients.cal,222);}
        else {assert.equal(d._aiFoodEvidence[0]??null,null);assert.notEqual(d._aiFoodVerification[0]?.state,'verified');}
        if(scenario==='replace')assert.equal(d._aiFoodDrafts[0].name,'B');
        if(scenario==='edit'||scenario==='edit-revert')assert.equal(d._aiFoodVerification[0].state,'invalidated');
    });
}
test('factory-frozen row states accept independently verified rows; edit only invalidates current row',async()=>{
    const f=fixture(),d=f.data;f.seed('A',2);
    assert(Object.isFrozen(d._aiFoodVerification));
    const p=d.verifyAiFood(0,{silent:true}),q=d.verifyAiFood(1,{silent:true});
    f.pending[1].resolve(ev(222));await q;f.pending[0].resolve(ev(333));await p;
    assert.equal(d._aiFoodVerification[0].state,'verified');assert.equal(d._aiFoodVerification[1].state,'verified');
    d.updateAiFoodDraft(0,'cal','123');assert.equal(d._aiFoodVerification[0].state,'invalidated');assert.equal(d._aiFoodVerification[1].state,'verified');
    assert.equal(d._aiFoodDrafts[1].cal,222);
});

test('current required policy blocks actual single and bulk save of formerly optional rows',()=>{
    const f=fixture(),d=f.data;
    d.db={health:{foodLogs:[]}};d.saveAndBackup=()=>{};d.logicalDateKey=()=>'';d.generateRecordId=()=> 'synthetic';
    f.change();f.seed('optional',2);
    // Simulate prior parser policy while the actual current policy is required in a separate fixture.
    const r=fixture(),a=r.data;
    a.db=d.db;a.saveAndBackup=d.saveAndBackup;a.logicalDateKey=d.logicalDateKey;a.generateRecordId=d.generateRecordId;
    a._aiFoodResults=d._aiFoodResults;a._aiFoodDrafts=d._aiFoodDrafts;
    a._aiFoodVerification=d._aiFoodVerification; // actual frozen factory output under off policy
    // verifyIndexes=[0] in seed; row 1 is genuinely not-required.
    assert.equal(a.aiFoodSaveDecision(1,'food.text').allowed,false);
    a.addSingleAiFood(1);a.addAllAiFoods();
    assert.equal(a.db.health.foodLogs.length,0);
});

test('accepted verification is no longer authoritative after policy change',async()=>{
    const f=fixture(),d=f.data,p=d.verifyAiFood(0,{silent:true});
    f.pending[0].resolve(ev(222));await p;
    assert(d.aiFoodSaveDecision(0,'food.text').allowed);
    f.change();assert.equal(d.aiFoodSaveDecision(0,'food.text').allowed,false);
    assert.equal(d._aiFoodEvidence[0],null);
    assert.equal(d._aiFoodVerification[0].state,'invalidated');
});

const healthSource=readFileSync(new URL('../health-diet.js',import.meta.url),'utf8');
function parsingFixture(){
    const pending=[],statuses=[];
    const ai={
        getTaskReadiness:()=>({ready:true,candidate:{profileId:'p',modelId:'m'}}),
        parseFood:(text)=>new Promise(resolve=>pending.push({kind:'text',text,resolve})),
        parseFoodFromImage:(file,options)=>new Promise(resolve=>pending.push({kind:'vision',file,options,resolve}))
    };
    const status={textContent:''};
    const data={
        ensureAiRuntime:async()=>ai,
        getDietPhotoSupportInfo:()=>({supported:true}),
        setDietPhotoStatus:(stage,text)=>{statuses.push(stage);status.textContent=text;},
        normalizeAiFoodItems:items=>items,
        dietPhotoTitle:()=> '合成',
    };
    const window={data,ai,searchPolicyPure:sp,foodEvidence:{policyFor:()=>({mode:'off'}),verificationIndexes:()=>[]},aiRoutingPure:{manualFallbackTarget:v=>v}};
    vm.runInNewContext(source+'\n'+healthSource,{window,document:{getElementById:id=>id==='foodAiStatus'?status:null},AbortController,console,setTimeout,clearTimeout,alert(){}});
    Object.assign(data,window.dataHealthDiet,{normalizeAiFoodItems:items=>items,getDietPhotoSupportInfo:()=>({supported:true}),setDietPhotoStatus:(stage,text)=>{statuses.push(stage);status.textContent=text;}});
    return {data,pending,status,statuses,window};
}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const parsed=name=>[{name,cal:100,grams:80}];
for(const scenario of ['text-text','text-vision','vision-text','clear-vision','clear-text']){
    test('latest parse generation controls '+scenario,async()=>{
        const f=parsingFixture(),d=f.data;
        const vision=()=>d.handleDietPhoto({name:'synthetic.png',type:'image/png'});
        const text=(value='synthetic')=>d.aiParseFood({text:value});
        const old=scenario.startsWith('vision')||scenario==='clear-vision'?vision():text();
        await turn();assert.equal(f.pending.length,1);
        if(scenario.startsWith('clear'))d.clearAiResults();
        else {
            const fresh=scenario.endsWith('vision')?vision():text('new synthetic');
            await turn();assert.equal(f.pending.length,2);
            f.pending[1].resolve(parsed('NEW'));await fresh;
        }
        f.pending[0].resolve(parsed('OLD'));await old;
        assert.equal(d._aiFoodResults[0]?.name,scenario.startsWith('clear')?undefined:'NEW');
        if(scenario.startsWith('clear'))assert.equal(f.status.textContent,'');
        else assert.match(f.status.textContent,/已识别 1 项/);
        if(scenario==='vision-text'||scenario==='clear-vision')assert.equal(f.pending[0].options.signal.aborted,true);
    });
}

test('identical pending text taps deduplicate while a changed explicit text still supersedes',async()=>{
    const f=parsingFixture(),d=f.data;
    const first=d.aiParseFood({text:'same'});await turn();
    await d.aiParseFood({text:'same'});assert.equal(f.pending.length,1);
    const second=d.aiParseFood({text:'changed'});await turn();
    assert.equal(f.pending.length,2);
    f.pending[1].resolve(parsed('NEW'));await second;
    f.pending[0].resolve(parsed('OLD'));await first;
    assert.equal(d._aiFoodDrafts[0].name,'NEW');
    const third=d.aiParseFood({text:'changed'});await turn();
    assert.equal(f.pending.length,3);f.pending[2].resolve(parsed('RETRY'));await third;
    assert.equal(d._aiFoodDrafts[0].name,'RETRY');
});
for(const change of ['endpoint','key','protocol','fallback','searchKey']){
    test('same model identity cannot authorize stale verification after '+change,async()=>{
        const f=fixture(),d=f.data;
        const candidate={profileId:'p',modelId:'m',baseUrl:'https://fixture.invalid',apiKey:'synthetic',provider:'openai',enabled:true,route:{fallbackMode:'manual'}};
        let key='search-synthetic';
        f.window.ai={cfg:{taskRoutes:{}},getTaskRequestSequence:()=>[candidate],getTaskRoute:()=>({primary:{profileId:'p',modelId:'m'}})};
        f.window.searchStore={getProviders:()=>[{id:'s',enabled:true}],apiKeyFor:()=>key};
        const p=d.verifyAiFood(0,{silent:true});
        if(change==='endpoint')candidate.baseUrl='https://other.invalid';
        if(change==='key')candidate.apiKey='different-synthetic';
        if(change==='protocol')candidate.provider='anthropic';
        if(change==='fallback')candidate.route.fallbackMode='automatic';
        if(change==='searchKey')key='different-search-synthetic';
        f.pending[0].resolve(ev(999));await p;
        assert.equal(d._aiFoodDrafts[0].cal,100);
        assert.equal(d._aiFoodEvidence[0],null);
    });
}
for (const mode of ['required','off','auto']) {
    test('unavailable optional evidence module preserves local estimate; required fails closed: '+mode,async()=>{
        const f=parsingFixture(),d=f.data;
        f.window.foodEvidence=undefined;
        f.window.ai.getTaskNetworkPolicy=()=>({mode,fallback:mode==='required'?'fail':'local-estimate'});
        let loads=0;f.window.loadAppScript=async()=>{loads++;throw Error('synthetic unavailable');};
        const p=d.aiParseFood({text:'synthetic'});await turn();
        if(mode==='required'){
            assert.equal(f.pending.length,0);await p;assert.match(f.status.textContent,/营养核实模块未就绪/);
        }else{
            assert.equal(f.pending.length,1);f.pending[0].resolve(parsed('LOCAL'));await p;
            assert.equal(d._aiFoodDrafts[0].name,'LOCAL');assert.equal(d.aiFoodSaveDecision(0,'food.text').allowed,true);
            await d.verifyAiFood(0);assert.equal(loads,2);assert.match(f.status.textContent,/营养核实模块未就绪/);
        }
    });
}

test('same text with deliberately different exact gateway/model override is a new request',async()=>{
    const f=parsingFixture(),d=f.data,one={profileId:'p1',modelId:'same:id'},two={profileId:'p2',modelId:'same:id'};
    const old=d.aiParseFood({text:'same',routeOverride:one});await turn();
    await d.aiParseFood({text:'same',routeOverride:one});assert.equal(f.pending.length,1);
    const fresh=d.aiParseFood({text:'same',routeOverride:two});await turn();assert.equal(f.pending.length,2);
    f.pending[1].resolve(parsed('NEW'));await fresh;
    f.pending[0].resolve(parsed('OLD'));await old;
    assert.equal(d._aiFoodResults[0].name,'NEW');
});

for(const [status,policy,allowed,amount] of [
    ['verified',{mode:'required',fallback:'fail'},true,222],
    ['estimated',{mode:'auto',fallback:'local-estimate'},true,222],
    ['estimated',{mode:'required',fallback:'fail'},false,100],
    ['needs-confirmation',{mode:'auto',fallback:'local-estimate'},false,100],
    ['unavailable',{mode:'required',fallback:'fail'},false,100]
]){
    test('only save-allowed current evidence updates nutrition: '+status+'/'+policy.fallback,async()=>{
        const f=fixture(),d=f.data;f.change(policy);f.seed();
        const p=d.verifyAiFood(0,{silent:true});
        f.pending[0].resolve({...ev(222),status});await p;
        assert.equal(d._aiFoodVerification[0].state,status);
        assert.equal(d.aiFoodSaveDecision(0,'food.text').allowed,allowed);
        assert.equal(d._aiFoodDrafts[0].cal,amount);
    });
}
test('stale estimate may not overwrite edited nutrition even when policy permits estimates',async()=>{
    const f=fixture(),d=f.data;f.change({mode:'auto',fallback:'local-estimate'});f.seed();
    const p=d.verifyAiFood(0,{silent:true});d.updateAiFoodDraft(0,'cal','123');
    f.pending[0].resolve({...ev(222),status:'estimated'});await p;
    assert.equal(d._aiFoodDrafts[0].cal,'123');assert.equal(d._aiFoodEvidence[0],null);
});
