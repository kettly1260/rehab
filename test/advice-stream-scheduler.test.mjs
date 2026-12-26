// Exercise the exact classic script shipped in the browser, not a second scheduler.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source=readFileSync(new URL('../advice-stream-renderer.js',import.meta.url),'utf8');

function fixture({ segmenter = true, chunkPerFrame = 8 } = {}) {
    const callbacks=[],events=[];
    let now=0;
    function node() {
        let html='';const children=[];
        return {isConnected:true, setAttribute(){},querySelectorAll:()=>[],classList:{add(){}},
            append(...nodes){children.push(...nodes);},appendChild(child){children.push(child);},
            set innerHTML(value){html=value;children.length=0;},get innerHTML(){return html+children.map(child=>child.innerHTML).join('');}};
    }
    const target=node(),window={dispatchEvent:event=>events.push(event.detail)};
    const context=vm.createContext({window,document:{createElement:node},requestAnimationFrame:cb=>callbacks.push(cb),
        CustomEvent:class{constructor(_type,opts){this.detail=opts.detail;}},Intl:segmenter?Intl:{}});
    vm.runInContext(source,context);
    const rendered=[];let renderer;
    renderer=window.adviceStreamRenderer.create(target,{chunkPerFrame,renderMarkdown:text=>text,afterRender:()=>rendered.push(renderer.getState().shown)});
    const step=(elapsed=1000/60)=>{now+=elapsed;const pending=callbacks.splice(0);pending.forEach(cb=>cb(now));};
    const drain=()=>{for(let i=0;callbacks.length&&i<1000;i++)step();assert.equal(callbacks.length,0,'no endless scheduled frames');};
    return {renderer,callbacks,step,drain,rendered,target,events,suffix:window.adviceStreamRenderer.pendingAccumulatedSuffix};
}

test('actual live scheduler retains existing 8-unit pace for small and moderate first backlog',()=>{
    const {renderer,step,drain}=fixture();renderer.enqueue('a'.repeat(100));step();assert.equal(renderer.getState().shown.length,8);drain();assert.equal(renderer.getState().shown.length,100);
    const small=fixture();small.renderer.enqueue('b'.repeat(24));small.step();assert.equal(small.renderer.getState().shown.length,8);small.step();assert.equal(small.renderer.getState().shown.length,16);small.step();assert.equal(small.renderer.getState().shown.length,24);
});
test('actual paused mode reveals zero and explicit resume is bounded after a background gap',()=>{
    const {renderer,step,drain}=fixture();renderer.enqueue('a'.repeat(4096));renderer.pause();step();assert.equal(renderer.getState().shown,'');assert.equal(renderer.getState().buffer.length,4096);
    renderer.resume();step(10000);assert.ok(renderer.getState().shown.length>8&&renderer.getState().shown.length<=96);drain();assert.equal(renderer.getState().shown.length,4096);
});
test('actual explicit fast mode flushes every buffered unit exactly and returns to live even with a previously queued frame',()=>{
    const {renderer,step,callbacks}=fixture();renderer.enqueue('a'.repeat(4096));renderer.flushAll();assert.equal(callbacks.length,1);step();assert.equal(renderer.getState().shown.length,4096);assert.equal(renderer.getState().mode,'live');renderer.enqueue('123456789');step();assert.equal(renderer.getState().shown.length,4104);
});
test('actual scheduler coalesces multiple enqueue calls into one pending frame',()=>{
    const {renderer,step,callbacks,rendered}=fixture();renderer.enqueue('1234');renderer.enqueue('5678');assert.equal(callbacks.length,1);step();assert.equal(renderer.getState().shown,'12345678');assert.equal(rendered.length,1);renderer.enqueue('9');step();assert.equal(rendered.length,2);
});
test('pendingAccumulatedSuffix actual shipping helper does not duplicate current delta, includes buffer, reports divergence',()=>{
    const {suffix}=fixture();assert.equal(suffix({shown:'你好',buffer:''},'你好'),'');assert.equal(suffix({shown:'你',buffer:'好'},'你好，继续'),'，继续');assert.equal(suffix({shown:'旧内容',buffer:''},'新内容'),null);
});
test('large live backlog catches up with a bounded elapsed-time budget rather than an instantaneous dump',()=>{
    const {renderer,step,drain}=fixture();renderer.enqueue('a'.repeat(4096));step();let n=renderer.getState().shown.length;assert.ok(n>8&&n<=96);step(1000);let next=renderer.getState().shown.length;assert.ok(next-n>8&&next-n<=96);assert.ok(next<4096);drain();assert.equal(renderer.getState().shown.length,4096);
    const regular=fixture(),slow=fixture();for(const f of [regular,slow]){f.renderer.enqueue('b'.repeat(600));f.step();}const shown=regular.renderer.getState().shown.length;regular.step(16);slow.step(45);assert.ok(slow.renderer.getState().shown.length>regular.renderer.getState().shown.length);assert.ok(slow.renderer.getState().shown.length-shown<=96);
});
test('actual known grapheme boundaries preserve pairs and ZWJ clusters when budget lands inside them',()=>{
    const {renderer,drain,rendered}=fixture();const value='1234567🙂e\u0301👨‍👩‍👧‍👦测试';const boundaries=new Set([...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(value)].map(x=>x.index+x.segment.length));renderer.enqueue(value);drain();assert.equal(renderer.getState().shown,value);assert.ok(rendered.every(s=>boundaries.has(s.length)&&!/[\uD800-\uDBFF]$/.test(s)));assert.ok(rendered.length>1,'animation remains progressive');
});
test('fallback without Intl.Segmenter never splits a known UTF-16 pair',()=>{
    const {renderer,drain,rendered}=fixture({segmenter:false});const text='1234567🙂abc🙂';renderer.enqueue(text);drain();assert.equal(renderer.getState().shown,text);assert.ok(rendered.every(s=>!/[\uD800-\uDBFF]$/.test(s)));
});
test('a not-yet-complete trailing high surrogate stays in buffer until next chunk; seed preserves received prefix',()=>{
    const {renderer,step,drain,callbacks,suffix,rendered}=fixture();renderer.seed('初\uD83D');assert.equal(renderer.getState().shown,'初');assert.equal(renderer.getState().buffer,'\uD83D');assert.equal(suffix(renderer.getState(),'初🙂后'),'\uDE42后');renderer.enqueue('\uDE42后');drain();assert.equal(renderer.getState().shown,'初🙂后');renderer.enqueue('\uD83D');step();assert.equal(callbacks.length,0,'waiting for data does not spin RAF');assert.equal(renderer.getState().shown,'初🙂后');renderer.enqueue('\uDE42');drain();assert.equal(renderer.getState().shown,'初🙂后🙂');assert.ok(rendered.every(s=>!/[\uD800-\uDBFF]$/.test(s)));
});
test('explicit terminal flush preserves exact received raw content even for an incomplete upstream code unit',()=>{
    const {renderer,step}=fixture();renderer.enqueue('text\uD83D');step();assert.equal(renderer.getState().shown,'text');renderer.flushAll();step();assert.equal(renderer.getState().shown,'text\uD83D');assert.equal(renderer.getState().buffer,'');
});
test('exceptionally long known grapheme cannot exceed the per-frame cap or stall indefinitely',()=>{
    const {renderer,step,drain}=fixture();const text='a'+'\u0301'.repeat(300);renderer.enqueue(text);step();assert.ok(renderer.getState().shown.length>0&&renderer.getState().shown.length<=96);drain();assert.equal(renderer.getState().shown,text);
});
test('destroy after an early live frame keeps the exact shown prefix, not buffered unseen content',()=>{
    const {renderer,step,drain}=fixture();const text='🙂'.repeat(2048);renderer.enqueue(text);step();const shown=renderer.getState().shown;assert.ok(shown.length>0&&shown.length<text.length&&!/[\uD800-\uDBFF]$/.test(shown));renderer.destroy();drain();assert.equal(renderer.getState().shown,shown);assert.equal(shown+renderer.getState().buffer,text);
});
