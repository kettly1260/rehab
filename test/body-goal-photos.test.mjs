// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as aiJsonPure from '../ai-json-pure.mjs';
import { syntheticHeicBase64 } from './fixtures/goal-synthetic-heic.mjs';
import { manualFallbackTarget } from '../ai-routing-pure.mjs';

const source = readFileSync(new URL('../ai-api.js', import.meta.url), 'utf8');
const basePlan = { custom: { days:14, dailyCal:1840, feasibility:'feasible' }, tips: ['test'] };
const photoRows = ['正面','侧面','背面'].map((angle,n) => ({angle,file:{ data: 'SYNTHETIC_IMAGE_BINARY_' + n }}));
const params = { goalType: 'loss', currentWeight:70, targetWeight:69.8, cycleMode:'custom',
    desiredDurationDays:14, desiredTargetDate:'2026-12-31', requiredWeeklyChangeKg: -0.1, notes:'private note' };
function harness(provider, response, { vision = true, fail = false } = {}) {
    const calls = [], observed = [];
    const client = { cfg:{profiles:[{id:'p',name:'private'}]}, models:[] };
    const sandbox = { ai:client, window:{aiJsonPure, aiRoutingPure:{manualFallbackTarget},data:{}},
        AbortController, setTimeout, clearTimeout, console,
        fetch: async (url,request) => {
            calls.push({url, request, body:JSON.parse(request.body)});
            return {ok: !fail,status:fail?500:200,text:async()=>JSON.stringify(response)};
        }};
    vm.createContext(sandbox); vm.runInContext(source,sandbox);
    const route = { enabled:true, profileId:'p', modelId:'m', model:'m', provider, baseUrl:'https://mock.invalid/v1',
        apiKey:'synthetic', capabilities:{text:true, vision, webSearch:true}, network:{mode:'required'} };
    Object.assign(client,{
        resolveTaskConfig:()=>route,
        prepareBodyGoalPhoto: async file=>file,
        _blobToDataUrl: async file=>'data:image/jpeg;base64,'+file.data,
        _debugDietPhoto:()=>assert.fail('private image path emitted debug log'),
        rememberModelTransport:(effective,evidence)=>{observed.push({effective,evidence});},
        runJson:()=>assert.fail('private image path used fallback runner')
    });
    return {client,calls,route,observed};
}
for (const provider of ['openai','openai-responses','claude','gemini']) {
    test('private photo request uses '+provider+' transport without search/fallback/redirect',async()=>{
        const text=JSON.stringify(basePlan), payload=provider==='openai'?{choices:[{message:{content:text},finish_reason:'stop'}]}
            :provider==='openai-responses'?{status:'completed',output_text:text}
            :provider==='claude'?{stop_reason:'end_turn',content:[{type:'text',text}]}
            :{candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]};
        const {client,calls,observed}=harness(provider,payload);
        const out=await client.bodyGoalPlan(params,{bodyPhotos:photoRows,photoRoute:client.bodyGoalPhotoRoute(),returnMeta:true});
        assert.equal(out.value.custom.dailyCal,1840);
        assert.equal(calls.length,1);
        assert.equal(calls[0].request.redirect,'error');
        assert.equal(out.meta.modelId,'m');
        assert.equal(observed.length,1);
        assert.equal(observed[0].effective.modelId, 'm');
        assert.equal(observed[0].evidence.vision,true);
        const body=calls[0].body, serialized=JSON.stringify(body);
        for(const item of photoRows) assert.ok(serialized.includes(item.file.data));
        assert.match(serialized,/不得推断精确体脂率/);
        assert.match(serialized,/private note/);
        assert.equal('tools' in body,false); assert.equal('plugins' in body,false);
    });
}
test('private photo model unavailable or changed fails closed; provider failures are sanitized and not retried',async()=>{
    const unavailable=harness('openai',{}, {vision:false});
    await assert.rejects(()=>unavailable.client.bodyGoalPlan(params,{bodyPhotos:photoRows,photoRoute:unavailable.client.bodyGoalPhotoRoute()}), {code:'BODY_PHOTO_VISION_REQUIRED'});
    assert.equal(unavailable.calls.length,0);
    const changed=harness('openai',{});
    const declared=changed.client.bodyGoalPhotoRoute();
    changed.route.baseUrl='https://different.invalid/v1';
    await assert.rejects(()=>changed.client.bodyGoalPlan(params,{bodyPhotos:photoRows,photoRoute:declared}), {code:'BODY_PHOTO_VISION_REQUIRED'});
    assert.equal(changed.calls.length,0);
    const failed=harness('openai',{secret:'RAW_PROVIDER_ECHO'}, {fail:true});
    await assert.rejects(()=>failed.client.bodyGoalPlan(params,{bodyPhotos:photoRows,photoRoute:failed.client.bodyGoalPhotoRoute()}), error=>{
        assert.equal(error.code,'BODY_PHOTO_REQUEST_FAILED');
        assert.ok(!JSON.stringify(error).includes('RAW_PROVIDER_ECHO'));
        assert.equal(error.aiFallback,undefined); return true;
    });
    assert.equal(failed.calls.length,1);
    assert.equal(failed.observed.length,0);
});
test('text goal with notes explicitly disables network, plain legacy text keeps its route policy', async()=>{
    const { client } = harness('openai',{});
    const calls=[];
    client.runJson=async options=>{calls.push(options);return basePlan;};
    await client.bodyGoalPlan(params);
    await client.bodyGoalPlan({...params,notes:''});
    assert.equal(calls[0].networkPolicy.mode,'off');
    assert.equal(calls[0].disableNetworkSearch,true);
    assert.equal(calls[0].disableNativeSearch,true);
    assert.equal(calls[1].networkPolicy,undefined);
    assert.equal(calls[1].disableNetworkSearch,undefined);
});

test('passive image evidence excludes prep failure, empty/refused/blocked/truncated output, probes and aborts',()=>{
    const {client,observed,route}=harness('openai',{});
    const img={dataUrl:'data:image/jpeg;base64,synthetic',base64:'synthetic',mimeType:'image/jpeg',transportReady:true};
    const stop={choices:[{finish_reason:'stop'}]};
    const run=(image,payload,text,signal=null,opts={})=>client._rememberVisionResponse(route,image,'openai',payload,text,signal,opts);
    run({...img,transportReady:false},stop,'ok');
    run(img,stop,'');
    run(img,stop,'我无法查看图片，请提供文字。');
    run(img,stop,"I cannot view the attached image.");
    run(img,{choices:[{finish_reason:'stop',message:{refusal:'refused'}}]},'sorry');
    run(img,{choices:[{finish_reason:'length'}]},'partial result');
    run(img,{error:{message:'image rejected'}},'error');
    run(img,stop,'ok',null,{capabilityProbe:true});
    run(img,stop,'ok',{aborted:true});
    assert.equal(observed.length,0);
    run(img,stop,'普通合成回复');
    assert.equal(observed.length,1);
    assert.equal(observed[0].evidence.vision,true);
});
test('food vision and Coach attachment both observe image transport, text-only fallback never creates image evidence',async()=>{
    const raw={choices:[{message:{content:'合成内容'},finish_reason:'stop'}]};
    const {client,calls,observed,route}=harness('openai',raw);
    route.network={mode:'off'};
    client._debugDietPhoto=()=>{};
    client.prepareVisionImage=async()=>({dataUrl:'data:image/jpeg;base64,synthetic',base64:'synthetic',mimeType:'image/jpeg',transportReady:true});
    await client.run({taskId:'food.vision',imageFile:{type:'image/png'},promptText:'food',disableNetworkSearch:true});
    await client.run({taskId:'advice.vision',attachments:[{kind:'image',file:{type:'image/png'}}],messages:[{role:'user',content:'image'}],disableNetworkSearch:true});
    await client.run({taskId:'advice.vision',attachments:[{kind:'image'}],messages:[{role:'user',content:'text fallback'}],disableNetworkSearch:true});
    assert.equal(calls.length,3);
    assert.equal(observed.filter(event=>event.evidence.vision===true).length,2);
    assert.ok(JSON.stringify(calls[0].body.messages).includes('image_url'));
    assert.ok(JSON.stringify(calls[1].body.messages).includes('image_url'));
    assert.ok(!JSON.stringify(calls[2].body.messages).includes('image_url'));
});

test('HEIF metadata guard accepts real rotated image, rejects corrupt and overlarge extents before decoding',async()=>{
    const {client}=harness('openai',{});
    const original=Buffer.from(syntheticHeicBase64,'base64');
    const blobLike=bytes=>({size:bytes.length,arrayBuffer:async()=>Uint8Array.from(bytes).buffer});
    await client._validateHeicPhoto(blobLike(original));
    const oversized=Buffer.from(original);
    const extent=oversized.indexOf(Buffer.from('ispe'));
    assert.ok(extent>0);
    oversized.writeUInt32BE(90000,extent+8);
    oversized.writeUInt32BE(90000,extent+12);
    await assert.rejects(client._validateHeicPhoto(blobLike(oversized)),/dimensions exceed/);
    await assert.rejects(client._validateHeicPhoto(blobLike(Buffer.from('corrupt'))),/invalid HEIF/);
    await assert.rejects(client._validateHeicPhoto({size:33*1024*1024,arrayBuffer:()=>assert.fail('read oversized file')}),/invalid HEIF size/);
});
