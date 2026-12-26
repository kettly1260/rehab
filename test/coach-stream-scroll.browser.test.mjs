// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const paragraphs = Array.from({length:40},(_,i)=>`第${i}段：这是模拟的长篇流式回答，用于验证持续更新时的阅读位置。逐行增加内容，不包含真实健康数据。`).join('\n\n');
const chunk = n => `\n\n## 增量 ${n}\n\n`+Array.from({length:10},(_,i)=>`附加${n}-${i}：新文本不应抢走用户当前阅读位置。`).join('\n\n')+'\n\n';
async function status(page) {
    return page.evaluate(()=>{
        const data=window.data, s=data._adviceScrollContainer();
        const y=data._adviceCurrentScrollY(s), max=data._adviceMaxScrollY(s);
        const r=s.getBoundingClientRect();
        return {y,max,distance:max-y,id:s.id||s.tagName,bound:data._adviceScrollEl===s,paused:!!data._adviceUserScrollPaused,follow:!!data._adviceFollowStream,
            sending:!!data._adviceSending,top:r.top,bottom:r.bottom,clientHeight:s.clientHeight,windowY:window.scrollY,
            rendered:document.querySelector('.is-streaming .advice-bubble-content')?.textContent?.length||0,
            buffered:data._activeStreamRenderer?.getState?.().buffer?.length||0};
    });
}
const atBottom = async page=>{try{await page.waitForFunction(()=>{ const d=window.data,s=d._adviceScrollContainer();return d._adviceMaxScrollY(s)-d._adviceCurrentScrollY(s)<36; });}catch(e){throw Error('Not at bottom '+JSON.stringify(await status(page)),{cause:e});}};
async function settle(page){ await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))); }
async function moveUp(page,mobile){
    const state=await status(page);
    if (mobile) {
        const client=await page.context().newCDPSession(page);
        const x=180,y0=235,y1=620;
        await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:y0}]});
        for(let i=1;i<=9;i++){await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y0+(y1-y0)*i/9}]});await page.waitForTimeout(22);}
        await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await client.detach();
    } else {await page.mouse.move(650,380);await page.mouse.wheel(0,-510);}
    await settle(page);
    return state;
}
for(const [width,height,mobile] of [[390,844,true],[1180,820,false]]) {
    test(`actual streaming manual reading pauses follow and only latest resumes at ${width}px`,{timeout:65000},async()=>{
        const parent=path.join(root,'.tmp');await mkdir(parent,{recursive:true});const stage=await mkdtemp(path.join(parent,'coach-stream-scroll-'));
        let browser,preview,context;
        try {
            const pack=path.join(stage,'app');await prepareWebRelease(root,pack);preview=await startCoachPreview(pack);
            // Playwright defaults hide native scrollbars; use the real track in
            // the desktop case rather than synthesising a scrollTop change.
            if (!mobile && process.env.PLAYWRIGHT_EXECUTABLE_PATH) browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,ignoreDefaultArgs:['--hide-scrollbars']});
            else ({browser}=await launchAuditBrowser(chromium));
            context=await browser.newContext({viewport:{width,height},hasTouch:mobile,isMobile:mobile,serviceWorkers:'block',reducedMotion:'reduce'});
            const requests=[];await context.route(url=>url.origin!==preview.origin,async route=>{requests.push(route.request().url());await route.abort();});
            await context.addInitScript(()=>{localStorage.setItem('storageVersion','4');const at0=Date.now()-86400000;const rows=Array.from({length:8},(_,i)=>({id:'old-'+i,role:i%2?'assistant':'user',content:i%2?'早期历史测试内容 '.repeat(80):'早期问题 '+i,at:new Date(at0+i*1000).toISOString(),updatedAt:at0+i*1000}));localStorage.setItem('rehab_pro_universal_db',JSON.stringify({schemaVersion:1,lastModified:at0,actions:[],routines:[],history:[],health:{aiAdviceChat:rows}}));});
            const page=await context.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
            await page.goto(preview.url('ai-coach'));await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data?._coachSessions);
            await page.locator('.tc-session-timeline').getByText('早期问题 6',{exact:true}).waitFor({state:'attached'});
            assert.equal(await page.evaluate(()=>window.data._coachSessions.currentSessionId()),'legacy');
            await page.waitForFunction(()=>!window.data._bootDirty&&!window.data._dbDirty&&!window.data._persisting&&!window.data._pendingPersistPromise);
            const oldProof=await page.evaluate(()=>window.adviceCollections.getByIds(['old-6']));
            assert.equal(oldProof[0]?.id,'old-6');assert.equal(oldProof[0]?.content,'早期问题 6');assert.ok(!oldProof[0]?.deleted);
            await page.evaluate(async()=>{await window.data.ensureAiRuntime();const profileId='fixture',provider='openai-responses';window.ai.cfg.enabled=true;window.ai.cfg.profiles=[{id:profileId,name:'Fixture',provider,baseUrl:'https://mock.invalid/v1',model:'gemma-fixture'}];window.ai.cfg.activeProfileId=profileId;window.ai.keyMap={[profileId]:'fake-test-only'};window.ai.models=[{id:'gemma-fixture',profileId,provider,capabilities:{text:true}}];window.ai.cfg.taskRoutes={'advice.chat':{primary:{profileId,modelId:'gemma-fixture'},fallbackMode:'manual'}};window.data.adviceContextMode='none';window.ai.runStream=(_task,_messages,_max,onToken)=>new Promise(resolve=>{window.streamText='';window.emitStream=text=>{window.streamText+=text;onToken(text,window.streamText);};window.finishStream=()=>resolve({text:window.streamText,meta:{finishReason:'stop'}});});});
            await page.evaluate(()=>window.data._coachSessions.toLatest());await atBottom(page);
            await page.locator('#advicePrompt').fill('模拟流式阅读问题');await page.getByRole('button',{name:'发送问题',exact:true}).click();
            await page.waitForFunction(()=>!!window.emitStream);await page.evaluate(text=>window.emitStream(text),paragraphs);
            await page.waitForFunction(()=>document.querySelector('.is-streaming .advice-bubble-content')?.textContent?.includes('第39段'));await atBottom(page);
            const before=await moveUp(page,mobile);
            try{await page.waitForFunction(b=>{const d=window.data,s=d._adviceScrollContainer();return d._adviceCurrentScrollY(s)<b.y-100&&d._adviceUserScrollPaused&&!d._adviceFollowStream;},before,{timeout:3000});}catch(e){throw Error('Manual scroll failed '+JSON.stringify({before,after:await status(page)}),{cause:e});}
            // Let touch momentum settle; tokens grow after the reader stops.
            await page.waitForTimeout(650);const reading=await status(page);
            for(let n=1;n<=3;n++){await page.evaluate(text=>window.emitStream(text),chunk(n));await page.waitForFunction(n=>document.querySelector('.is-streaming .advice-bubble-content')?.textContent?.includes('附加'+n+'-9'),n);await settle(page);const after=await status(page);assert.ok(Math.abs(after.y-reading.y)<=8,JSON.stringify({reading,after}));assert.ok(after.paused&&!after.follow&&after.sending);}
            assert.ok(await page.locator('#adviceNewMessageBtn').isVisible());
            await page.locator('#adviceNewMessageBtn').click();await atBottom(page);await page.waitForFunction(()=>!window.data._adviceUserScrollPaused&&window.data._adviceFollowStream);
            await page.evaluate(text=>window.emitStream(text),chunk(4));await page.waitForFunction(()=>document.querySelector('.is-streaming .advice-bubble-content')?.textContent?.includes('附加4-9'));await atBottom(page);
            if (!mobile) {
                const readingRegion = page.getByRole('region',{name:'对话时间线'});
                const prior=await status(page);
                await readingRegion.evaluate(el=>el.focus({preventScroll:true}));
                await page.keyboard.press('PageUp');
                await page.waitForFunction(b=>{ const d=window.data,s=d._adviceScrollContainer(); return d._adviceUserScrollPaused&&!d._adviceFollowStream&&d._adviceCurrentScrollY(s)<b.y-100; },prior);
                await page.keyboard.press('End'); await atBottom(page);
                await page.waitForFunction(()=>!window.data._adviceUserScrollPaused&&window.data._adviceFollowStream);
                const native=await page.evaluate(()=>{const d=window.data,s=d._adviceScrollContainer(),r=s.getBoundingClientRect();const gutter=s.offsetWidth-s.clientWidth;return {gutter,x:r.right-gutter/2,y:r.bottom-Math.max(14,s.clientHeight*s.clientHeight/s.scrollHeight/2),before:d._adviceCurrentScrollY(s)};});
                assert.ok(native.gutter>0,'desktop native scrollbar should have a real draggable track '+JSON.stringify(native));
                await page.mouse.move(native.x,native.y);await page.mouse.down();await page.mouse.move(native.x,native.y-100,{steps:9});await page.mouse.up();
                await page.waitForFunction(b=>{const d=window.data,s=d._adviceScrollContainer();return d._adviceUserScrollPaused&&!d._adviceFollowStream&&d._adviceCurrentScrollY(s)<b.before-100;},native);
                await page.getByRole('button',{name:'回到最新',exact:true}).click();await atBottom(page);await page.waitForFunction(()=>!window.data._adviceUserScrollPaused&&window.data._adviceFollowStream);
            }
            await moveUp(page,mobile);await page.waitForFunction(()=>window.data._adviceUserScrollPaused&&!window.data._adviceFollowStream);await page.waitForTimeout(650);const pausedFinal=await status(page);
            const readingAnchor=await page.evaluate(()=>{const d=window.data,el=document.querySelector('.is-streaming .advice-bubble-content'),a=d._captureAdviceStreamAnchor(el);return a&&{id:el.closest('[data-advice-id]').dataset.adviceId,prefix:a.prefix,top:a.top};});
            assert.ok(readingAnchor?.prefix.length>=8,'actual paragraph visible before finalization');
            await page.evaluate(()=>window.finishStream());await page.waitForFunction(()=>!window.data._adviceSending);await settle(page);
            await page.waitForFunction(a=>!document.querySelector('[data-advice-id="'+a.id+'"]')?.closest('.is-streaming'),readingAnchor);
            const final=await status(page);
            // The final answer can acquire header/action controls, so an equal
            // scrollTop is not equivalent to reading the same paragraph.
            const finalAnchor=await page.evaluate(a=>{const content=document.querySelector('[data-advice-id="'+a.id+'"] .advice-bubble-content');const el=[...content.querySelectorAll('p,li,h1,h2,h3,h4,pre,blockquote,tr')].find(n=>n.textContent.trim().startsWith(a.prefix));return el?.getBoundingClientRect().top;},readingAnchor);
            assert.ok(Number.isFinite(finalAnchor)&&Math.abs(finalAnchor-readingAnchor.top)<=8,JSON.stringify({pausedFinal,final,readingAnchor,finalAnchor}));
            assert.ok(final.paused&&!final.follow);
            assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
        }finally{await context?.close();await browser?.close();await preview?.close();await rm(stage,{recursive:true,force:true});}
    });
}
