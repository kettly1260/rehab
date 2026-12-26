// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { normalizeFoodEvidence } from '../food-evidence-pure.mjs';
import { safeFetchUrl, shouldVerifyFoodEvidence } from '../search-policy-pure.mjs';
import { manualFallbackTarget } from '../ai-routing-pure.mjs';

const source = readFileSync(new URL('../food-evidence.js', import.meta.url), 'utf8');

function load({ policy, evidence = [] } = {}) {
  const calls = [];
  const ai = {
    cfg: { taskRoutes: {} },
    getTaskNetworkPolicy: taskId => ({ ...(policy || { mode: 'auto', execution: 'native-first', fallback: 'local-estimate' }), taskId }),
    getTaskRoute: () => ({ primary: { profileId: 'p1', modelId: 'm1' } }),
    async run(options) { calls.push(['run', options]); return { text: 'sources', meta: { searchEvidence: evidence } }; },
    async runJson(options) {
      calls.push(['runJson', options]);
      return {
        status: 'verified', confidenceTier: evidence.some(item => item.official) ? 'official-composed' : 'database-estimate',
        base: { name: '汉堡', grams: 200, nutrients: { cal: 500, pro: 20 } },
        modifications: [{ kind: 'remove', label: '酱', nutrients: { cal: 80, pro: 1 } }],
        total: { nutrients: { cal: 420 } }
      };
    }
  };
  const window = {
    ai,
    aiRoutingPure: { manualFallbackTarget },
    searchPolicyPure: { shouldVerifyFoodEvidence },
    searchToolLoop: {
      urlsFromText(value) {
        const urls = (String(value || '').match(/https:\/\/[^\s<>"']+/g) || []).map(value => safeFetchUrl(value)).filter(Boolean);
        return Object.freeze([...new Set(urls)]);
      }
    },
    foodEvidencePure: { normalizeFoodEvidence }
  };
  vm.runInNewContext(source, { window, console, JSON, String, Number, Object, Array });
  return { api: window.foodEvidence, ai, calls };
}

test('native-only food verification performs lookup instead of immediate downgrade', async () => {
  const official = { id: 'ev', url: 'https://mcdonalds.com/item', official: true, sourceType: 'official-nutrition' };
  const { api, calls } = load({ policy: { mode: 'required', execution: 'native-only', fallback: 'fail' }, evidence: [official] });
  const result = await api.verify({ name: '汉堡', grams: 200, cal: 500, confidence: 90 }, { input: '麦当劳汉堡不要酱', sourceTask: 'food.text' });
  assert.equal(calls[0][0], 'run');
  assert.equal(calls[0][1].networkPolicy.execution, 'native-only');
  assert.equal(calls[1][0], 'runJson');
  assert.equal(calls[1][1].disableNetworkSearch, true);
  assert.equal(result.total.nutrients.cal, 420);
});

test('required food verification remains unavailable when lookup yields no evidence', async () => {
  const { api, calls } = load({ policy: { mode: 'required', execution: 'external-only', providerIds: [], fallback: 'fail' }, evidence: [] });
  const result = await api.verify({ name: '包装食品', cal: 100 }, { input: '核实包装来源', sourceTask: 'food.vision' });
  assert.equal(result.status, 'unavailable');
  assert.equal(calls[0][1].networkPolicy.taskId, 'food.vision');
  assert.equal(calls.some(([name]) => name === 'runJson'), false);
});


test('food verification authorizes only URLs in the current raw input and reuses the proof', async () => {
  const evidence = [{ id: 'ev', url: 'https://mcdonalds.com/menu', official: true, sourceType: 'official-nutrition' }];
  const { api, calls } = load({ policy: { mode: 'required', execution: 'external-only', fallback: 'fail' }, evidence });
  await api.verify({ name: '汉堡', grams: 200 }, { input: '按官方菜单 https://mcdonalds.com/menu 核实', sourceTask: 'food.text' });
  const lookup = calls.find(([name]) => name === 'run')?.[1];
  const jsonCall = calls.find(([name]) => name === 'runJson')?.[1];
  assert.deepEqual(Array.from(lookup.userProvidedUrls), ['https://mcdonalds.com/menu']);
  assert.equal(Object.isFrozen(lookup.userProvidedUrls), true);
  assert.equal(jsonCall.userProvidedUrls, lookup.userProvidedUrls);
  assert.equal(jsonCall.searchBudget, lookup.searchBudget);
});

test('food verification never authorizes URLs found only in candidate or imported context', async () => {
  const { api, calls } = load({ policy: { mode: 'required', execution: 'external-only', fallback: 'fail' }, evidence: [] });
  await api.verify({ name: '包装食品', ingredients: ['导入来源 https://history.example/imported'] }, { input: '核实这个包装食品', sourceTask: 'food.text' });
  const lookup = calls.find(([name]) => name === 'run')?.[1];
  assert.deepEqual(Array.from(lookup.userProvidedUrls), []);
  assert.match(lookup.messages[1].content, /history\.example\/imported/);
  assert.doesNotMatch(JSON.stringify(lookup.userProvidedUrls), /history\.example/);
});

test('policy-only verify route inherits successful source profile exactly, not same-ID default or secrets', async () => {
  const evidence = [{ id: 'ev', url: 'https://example.test/menu', official: true, sourceType: 'official-nutrition' }];
  for (const sourceTask of ['food.text','food.vision']) {
    const { api, ai, calls } = load({ policy: { mode: 'required', fallback: 'fail', execution: 'native-only' }, evidence });
    ai.cfg.taskRoutes['food.verify'] = { network: { mode: 'required', fallback: 'fail' } };
    ai.getTaskRoute = () => ({ primary: { profileId: 'different-default', modelId: 'same-id' } });
    const result = await api.verify({ name: '合成食物', grams: 100 }, {
      input: '核实合成食物', sourceTask, sourceRoute: { profileId: 'actual-source-'+sourceTask, modelId: 'same-id', apiKey: 'secret', baseUrl: 'https://private.test' }
    });
    assert.equal(result.total.nutrients.cal, 420);// unlinked synthetic evidence is still normalized by existing policy
    assert.equal(calls.length, 2);
    for (const [, options] of calls) {
      assert.deepEqual(JSON.parse(JSON.stringify(options.routeOverride)), { profileId: 'actual-source-'+sourceTask, modelId: 'same-id' });
      assert.equal(options.taskId,'food.verify');assert.doesNotMatch(JSON.stringify(options.routeOverride),/secret|private/);
      assert.equal(options.imageFile,undefined);assert.equal(options.attachments,undefined);
    }
    assert.equal(calls[0][1].networkPolicy.taskId, 'food.verify');
  }
});
test('explicit verify primary preserves independently configured fallback rather than overriding with source', async () => {
  const evidence = [{ id:'ev',url:'https://example.test/menu',official:true,sourceType:'official-nutrition' }];
  const { api, ai, calls } = load({ policy:{mode:'required',fallback:'fail'},evidence });
  const separate = { primary:{profileId:'verify-primary',modelId:'same-id'},fallbackMode:'automatic',fallbacks:[{profileId:'verify-fallback',modelId:'same-id'}] };
  ai.cfg.taskRoutes['food.verify']=separate;
  await api.verifyWithAi({candidate:{name:'合成食物'},sourceRoute:{profileId:'food-source',modelId:'same-id'}});
  assert.equal(calls.length,2);assert.equal(calls[0][1].routeOverride,null);assert.equal(calls[1][1].routeOverride,null);
  assert.equal(ai.cfg.taskRoutes['food.verify'],separate);
});
test('deleted explicit verify primary cannot silently inherit successful source or global model', async () => {
  const { api, ai, calls } = load({policy:{mode:'required',fallback:'fail'}});
  ai.cfg.taskRoutes['food.verify']={primary:{profileId:'deleted-profile',modelId:'same-id'},fallbackMode:'manual'};
  ai.run=async options=>{calls.push(['run',options]);throw Object.assign(Error('selected route unavailable'),{code:'AI_ROUTE_UNAVAILABLE'});};
  const result=await api.verifyWithAi({candidate:{name:'合成食物'},sourceRoute:{profileId:'source',modelId:'same-id'}});
  assert.equal(result.status,'unavailable');assert.equal(calls.length,1);assert.equal(calls[0][1].routeOverride,null);
});
test('no usable source identity and policy-only verify does not fall through to default',async()=>{
  const { api, ai, calls }=load({policy:{mode:'required',fallback:'fail'}});
  ai.cfg.taskRoutes['food.verify']={network:{mode:'required'}};ai.getTaskRoute=()=>({primary:null});
  const result=await api.verifyWithAi({candidate:{name:'合成食物'},sourceTask:'food.vision'});
  assert.equal(result.status,'unavailable');assert.equal(calls.length,0);
});

test('cancelled verification does not start second AI synthesis after lookup returns', async()=>{
    const {api,ai,calls}=load({policy:{mode:'required',fallback:'fail'}});
    let finish,current=true;
    ai.run=options=>{calls.push(['run',options]);return new Promise(resolve=>{finish=resolve;});};
    const pending=api.verify({name:'合成食物'},{sourceTask:'food.text',isCurrent:()=>current});
    current=false;
    finish({meta:{searchEvidence:[{id:'e',url:'https://example.test/menu'}]}});
    assert.equal(await pending,null);
    assert.deepEqual(calls.map(([name])=>name),['run']);
});
