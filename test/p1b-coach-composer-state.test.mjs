// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { mountComposerViewport } from '../src/features/coach/composer-viewport.js';

function fixture() {
    const store=new Map(),writes=[],frames=[],failures=[];
    const input={value:'',style:{},isConnected:true,classList:{toggle(){}}};
    let iconText='send',mutations=0;
    const icon={get textContent(){return iconText;},set textContent(v){iconText=v;mutations++;}};
    const attrs=new Map([['aria-label','发送问题'],['title','发送问题'],['onclick','data.sendAiAdvice()']]);
    const button={disabled:true,title:'发送问题',classList:{toggle(){}},getAttribute:k=>attrs.get(k),setAttribute(k,v){attrs.set(k,v);mutations++;},querySelector:()=>icon};
    const document={documentElement:{classList:{contains:()=>true}},getElementById:id=>id==='advicePrompt'?input:id==='adviceSendBtn'?button:null};
    const sessionStorage={getItem:k=>store.get(k)??null,setItem(k,v){if(failures.shift())throw Error('quota');store.set(k,v);writes.push([k,v]);},removeItem:k=>store.delete(k)};
    const ctx={window:{},document,sessionStorage,requestAnimationFrame:cb=>frames.push(cb)};vm.createContext(ctx);
    vm.runInContext(readFileSync(new URL('../advice-panel.js',import.meta.url),'utf8'),ctx);
    const owner=Object.create(ctx.window.advicePanel);let resized=0;owner.autoResizeAdvicePrompt=()=>resized++;
    return {owner,store,writes,input,button,attrs,frames,failures,mutations:()=>mutations,resizes:()=>resized};
}
test('selected draft restores exact key before session controller mounts; empty B never leaks A; failed writes retry and duplicate writes skip',()=>{
    const {owner,store,writes,input,failures}=fixture();const key=owner.DRAFT_KEY;
    store.set(key,'legacy A');store.set('rehab-coach-active-session-v1','B');store.set(key+':B','B\n exact');
    assert.equal(owner.restoreAdviceDraft(),'B\n exact');
    owner._coachSessions={currentSessionId:()=> 'C'};assert.equal(owner.restoreAdviceDraft(),'');
    input.value='next C';failures.push(true);owner.onAdvicePromptInput(input);assert.equal(store.has(key+':C'),false);
    owner.onAdvicePromptInput(input);assert.equal(store.get(key+':C'),'next C');const proof=owner._adviceDraftProof;
    owner.captureAdviceDraft();owner.onAdvicePromptInput(input);assert.equal(writes.length,1);assert.equal(owner._adviceDraftProof,proof);
    owner._coachSessions={currentSessionId:()=> 'B'};assert.equal(owner.restoreAdviceDraft(),'B\n exact');assert.equal(store.get(key),'legacy A');
});
test('composition never stores interim text or captures it on route; committed final once; button stays immediate and duplicate icon writes cease',()=>{
    const {owner,store,writes,input,button,attrs,mutations}=fixture();const key=owner.DRAFT_KEY;
    input.value='已提交';owner.onAdvicePromptInput(input);owner.onAdvicePromptInput(input,{type:'compositionstart'});
    input.value='已提交nihao';owner.onAdvicePromptInput(input,{type:'input',isComposing:true});owner.captureAdviceDraft();assert.equal(store.get(key),'已提交');assert.equal(button.disabled,true);
    input.value='已提交';owner.onAdvicePromptInput(input,{type:'compositionend'});assert.equal(store.get(key),'已提交');assert.equal(button.disabled,false);
    owner.onAdvicePromptInput(input,{type:'compositionstart'});input.value='已提交你好';owner.onAdvicePromptInput(input,{type:'compositionend'});owner.onAdvicePromptInput(input,{type:'input'});
    assert.equal(store.get(key),'已提交你好');assert.deepEqual(writes.map(x=>x[1]),['已提交','已提交你好']);assert.equal(mutations(),0);
    owner._adviceSending=true;owner.updateAdviceSendState();assert.equal(attrs.get('onclick'),'data.cancelAiAdvice()');const before=mutations();owner.updateAdviceSendState();assert.equal(mutations(),before);assert.equal(button.disabled,false);
    owner._adviceSending=false;input.value='';owner._adviceAttachments=[{kind:'text',readable:true}];owner.updateAdviceSendState();assert.equal(button.disabled,false);owner._adviceAttachments=[];owner.updateAdviceSendState();assert.equal(button.disabled,true);
});
test('route-owned composer frame coalesces latest live input, ignores detached nodes and cancels on disposal, no disposer per key',()=>{
    const a={isConnected:true},b={isConnected:true};let current=a,serial=0,disposed=false;const frames=new Map(),disposers=[],seen=[];const root={contains:node=>node===current,querySelector:()=>current};
    const data={autoResizeAdvicePrompt:node=>seen.push(node)};const scope={get disposed(){return disposed;},add:fn=>disposers.push(fn)};
    const host={requestAnimationFrame:fn=>{frames.set(++serial,fn);return serial;},cancelAnimationFrame:id=>frames.delete(id)};
    const fire=()=>{const copy=[...frames.values()];frames.clear();copy.forEach(fn=>fn());};mountComposerViewport(root,data,scope,host);
    data._coachResizePrompt(a);data._coachResizePrompt(a);assert.equal(frames.size,1);current=b;data._coachResizePrompt(b);fire();assert.deepEqual(seen,[b]);
    data._coachResizePrompt(b);b.isConnected=false;fire();assert.deepEqual(seen,[b]);data._coachResizePrompt(a);assert.equal(disposers.length,1);disposed=true;disposers[0]();assert.equal(frames.size,0);assert.equal(data._coachResizePrompt,undefined);
});

test('same textarea switches session during composition without exposing or consuming the old draft',()=>{
    const {owner,store,input,button}=fixture();const key=owner.DRAFT_KEY;
    owner._coachSessions={currentSessionId:()=> 'A'};input.value='旧会话';owner.onAdvicePromptInput(input);owner.onAdvicePromptInput(input,{type:'compositionstart'});input.value='旧会话pinyin';owner.onAdvicePromptInput(input,{type:'input',isComposing:true});
    store.set(key+':B','新会话');owner._coachSessions={currentSessionId:()=> 'B'};input.value=owner.restoreAdviceDraft();owner.onAdvicePromptInput(input);assert.equal(button.disabled,false);assert.equal(store.get(key+':A'),'旧会话');
    input.value='旧会话的迟到提交';owner.onAdvicePromptInput(input,{type:'compositionend'});assert.equal(input.value,'新会话');assert.equal(store.get(key+':B'),'新会话');
});
