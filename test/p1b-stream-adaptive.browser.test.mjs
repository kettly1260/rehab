// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

test('actual Chromium renderer keeps ordinary 8-unit animation and Unicode-safe bounded live frames', {timeout:30000}, async()=>{
    const {browser}=await launchAuditBrowser(chromium);
    try {
        const page=await browser.newPage();await page.setContent('<div id="target"></div>');
        await page.addScriptTag({content:await readFile(new URL('../advice-stream-renderer.js',import.meta.url),'utf8')});
        const result=await page.evaluate(async()=>{
            const target=document.getElementById('target'),api=window.adviceStreamRenderer;
            const wait=async renderer=>{const start=performance.now();while(renderer.getState().buffer.length&&performance.now()-start<10000)await new Promise(r=>requestAnimationFrame(r));};
            const small=[];let renderer=api.create(target,{chunkPerFrame:8,afterRender:()=>small.push(renderer.getState().shown.length)});
            renderer.enqueue('123456789012345678901234');await wait(renderer);renderer.destroy();
            const text='1234567🙂e\u0301👨‍👩‍👧‍👦测试',boundaries=new Set([...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(text)].map(x=>x.index+x.segment.length));
            const frames=[];renderer=api.create(target,{chunkPerFrame:8,afterRender:()=>{const s=renderer.getState().shown;frames.push({length:s.length,boundary:boundaries.has(s.length),dangling:/[\uD800-\uDBFF]$/.test(s),exact:target.textContent===s});}});
            renderer.enqueue(text);await wait(renderer);const full=renderer.getState().shown;renderer.destroy();
            renderer=api.create(target,{chunkPerFrame:8});renderer.seed('初\uD83D');const seed=renderer.getState();const suffix=api.pendingAccumulatedSuffix(seed,'初🙂后');renderer.enqueue(suffix);await wait(renderer);const completed=renderer.getState().shown;renderer.destroy();
            renderer=api.create(target,{chunkPerFrame:8});renderer.enqueue('字'.repeat(4096));renderer.pause();await new Promise(r=>requestAnimationFrame(r));const paused=renderer.getState().shown.length;renderer.resume();await new Promise(r=>requestAnimationFrame(r));const first=renderer.getState().shown.length;renderer.flushAll();await wait(renderer);const terminal=renderer.getState();renderer.destroy();
            return {small,frames,text,full,seed:{shown:seed.shown,buffer:seed.buffer,suffix},completed,paused,first,terminal:{shown:terminal.shown.length,buffer:terminal.buffer.length,mode:terminal.mode}};
        });
        assert.deepEqual(result.small,[8,16,24]);assert.equal(result.full,result.text);assert.ok(result.frames.length>1&&result.frames.every(f=>f.boundary&&!f.dangling&&f.exact));
        assert.deepEqual(result.seed,{shown:'初',buffer:'\uD83D',suffix:'\uDE42后'});assert.equal(result.completed,'初🙂后');assert.equal(result.paused,0);assert.ok(result.first>8&&result.first<=96);assert.deepEqual(result.terminal,{shown:4096,buffer:0,mode:'live'});
    }finally{await browser.close();}
});
