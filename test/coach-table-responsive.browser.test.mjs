// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const origin = 'http://127.0.0.1:38519';
const wide = ['| 日期 | 体重（公斤） | 训练时长 | 蛋白质（克） | 碳水（克） | 热量（千卡） | 心率（次/分钟） | 运动消耗（千卡） | 运动类型 | 详细备注 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...Array.from({length: 8}, (_, i) => '| 12月'+(i+1)+'日 | 75.1 | 42分钟 | 110 | 180 | 1950 | 110 | 350 | 自行车 | '+ (i===0?'连续标记'.repeat(30):'训练完成，正常记录')+' |')].join('\n');
const compact = '| 项目 | 数值 |\n| --- | --- |\n| 体重 | 75.1 |\n| 备注 | '+ 'A'.repeat(150)+' |';
const cards = '| 动作 | 时间 | 要点 |\n| --- | --- | --- |\n| '+ '很长的训练项目'.repeat(20)+' | 40秒 | '+ 'B'.repeat(150)+' |';
const comparison = '| 项目 | 方案甲 | 方案乙 | 推荐 |\n| --- | --- | --- | --- |\n| 恢复 | 轻松 | 中等 | 方案甲更优 |\n| 负荷 | '+ 'C'.repeat(150)+' | 合适 | 方案乙更优 |';
const answer = [wide,compact,cards,comparison].join('\n\n段落间隔\n\n');
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.woff2':'font/woff2'};
test('Coach confines all Markdown table modes and raw preview to the message, while native touch scrolls wide tables', {timeout:90000}, async () => {
    const {browser} = await launchAuditBrowser(chromium);
    try {
        for (const [width,height,mobile,dark] of [[320,800,true,false],[390,844,true,true],[820,1180,true,false],[1180,820,false,true]]) {
            const context = await browser.newContext({viewport:{width,height},hasTouch:mobile,isMobile:mobile,serviceWorkers:'block',colorScheme:dark?'dark':'light'});
            const errors=[];
            try {
                await context.route('**/*',async route=>{
                    const url=new URL(route.request().url()),filename=path.resolve(root,'.'+url.pathname);
                    if(url.origin!==origin || path.relative(root,filename).startsWith('..')) return route.abort();
                    try {return route.fulfill({body:await readFile(filename),contentType:mime[path.extname(filename)]||'application/octet-stream'});}
                    catch{return route.fulfill({status:404});}
                });
                await context.addInitScript(({answer,dark})=>{
                    localStorage.setItem('storageVersion','4');
                    localStorage.setItem('rehab_pro_theme_cfg',JSON.stringify({mode:'tide',seed:'#43674d',colorMode:dark?'dark':'light'}));
                    const at=Date.now()-86400000;
                    const rows=[{id:'table-user',role:'user',content:'合成表格测试',at:new Date(at).toISOString(),updatedAt:at},{id:'table-answer',role:'assistant',content:answer,at:new Date(at+1000).toISOString(),updatedAt:at+1000}];
                    localStorage.setItem('rehab_pro_universal_db',JSON.stringify({schemaVersion:1,lastModified:at,actions:[],routines:[],history:[],health:{aiAdviceChat:rows}}));
                },{answer,dark});
                const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
                await page.goto(origin+'/index.html#/ai-coach');
                const bubble=page.locator('[data-advice-id="table-answer"]');
                await bubble.waitFor();
                await page.waitForFunction(dark=>document.documentElement.dataset.themeMode===(dark?'dark':'light'),dark);
                for(const s of ['.ai-table-wrap','.ai-kv-grid','.ai-cmp-cards','.ai-cmp-winner']) assert.ok(await bubble.locator(s).count(),s);
                const wrap=bubble.locator('.ai-table-wrap').first();
                const check=async()=>bubble.evaluate(el=>{
                    const prose=el.querySelector('.advice-bubble-content'),pr=prose.getBoundingClientRect(),br=el.getBoundingClientRect();
                    const boxes=[...prose.querySelectorAll('.ai-table-wrap,.ai-kv-grid,.ai-cmp-cards,.ai-cmp-body,.ai-kv-item,.ai-cc,.ai-cmp-winner,.ai-sc-grid,.ai-raw-table-preview,pre')].filter(n=>n.getClientRects().length).map(n=>({class:n.className,right:n.getBoundingClientRect().right,left:n.getBoundingClientRect().left,width:n.clientWidth,scroll:n.scrollWidth}));
                    const w=prose.querySelector('.ai-table-wrap');
                    return {proseRight:pr.right,proseLeft:pr.left,bubbleRight:br.right,bubbleLeft:br.left,view:innerWidth,doc:document.documentElement.scrollWidth,wrapWidth:w.clientWidth,scrollWidth:w.scrollWidth,boxes};
                });
                let g=await check();
                assert.ok(g.proseRight<=g.bubbleRight+1 && g.proseLeft>=g.bubbleLeft-1 && g.bubbleRight<=width+1 && g.doc<=width+1,JSON.stringify(g));
                assert.ok(g.boxes.every(b=>b.right<=g.proseRight+1&&b.left>=g.proseLeft-1),JSON.stringify(g));
                assert.ok(g.scrollWidth>g.wrapWidth+10,JSON.stringify(g));
                await wrap.scrollIntoViewIfNeeded();
                if (mobile) {
                    const b=await wrap.boundingBox(),x=Math.min(width-20,b.x+b.width-20),y=Math.min(height-140,Math.max(100,b.y+50));
                    const client=await context.newCDPSession(page);
                    await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
                    for(let i=1;i<=8;i++){await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-i*15,y}]});await page.waitForTimeout(25);}
                    await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await client.detach();
                } else {
                    await wrap.focus();await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');
                }
                await page.waitForTimeout(400);
                assert.ok(await wrap.evaluate(el=>el.scrollLeft)>0,'real horizontal scroll at '+width);
                const raw=bubble.locator('.ai-raw-table-preview').first();
                await raw.locator('summary').click();
                g=await check();
                assert.ok(g.proseRight<=g.bubbleRight+1&&g.boxes.every(b=>b.right<=g.proseRight+1&&b.left>=g.proseLeft-1),JSON.stringify(g));
                assert.ok(await raw.locator('pre').evaluate(n=>n.scrollWidth>n.clientWidth),'raw scrollable');
                assert.deepEqual(errors,[]);
                console.log('table geometry',width, {tableViewport:g.wrapWidth,tableContent:g.scrollWidth});
                if(width===390 && process.env.COACH_TABLE_SCREENSHOT) {await raw.locator('summary').click();await wrap.evaluate(el=>{el.scrollLeft=0;el.scrollIntoView({block:'start'});});await page.evaluate(()=>{const s=window.data._adviceScrollContainer();s.scrollTop-=80;});await page.waitForTimeout(200);await page.screenshot({path:process.env.COACH_TABLE_SCREENSHOT});}
            } finally {await context.close();}
        }
    } finally {await browser.close();}
});
