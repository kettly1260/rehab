import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {launchAuditBrowser} from './helpers/browser-launch.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const origin='http://127.0.0.1:38593';
const evidence=path.join(root,'.tmp','tide-rehab-weeks');
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'};

test('real Records rehabilitation date pills stay styled, keyboard accessible and visible on historical selection and return',{timeout:75000},async()=>{
    const {browser}=await launchAuditBrowser(chromium);
    await mkdir(evidence,{recursive:true});
    try {
        for(const width of [390,820]){
            const context=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,serviceWorkers:'block'});
            const outside=[];
            await context.route('**/*',async route=>{
                const req=route.request(),url=new URL(req.url());
                if(url.origin!==origin||req.method()!=='GET'){outside.push(req.method()+' '+url.origin);return route.abort();}
                const file=path.resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
                if(path.relative(root,file).startsWith('..'))return route.abort();
                try{return route.fulfill({body:await readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}
                catch{return route.fulfill({status:404});}
            });
            try{
                const page=await context.newPage(),errors=[];
                page.setDefaultTimeout(9000);
                page.on('pageerror',error=>errors.push(error.message));
                await page.goto(origin+'/index.html#/records');
                await page.waitForFunction(()=>(/** @type {any} */(window)).rehabV7?.lifecycle?.activeId==='records'&&document.querySelector('#records')?.getAttribute('data-tide-records-ready')==='true');
                const seeded=await page.evaluate(()=>{
                    const d=/** @type {any} */(window).data, today=d.logicalDateKey();
                    const dates=Array.from({length:8},(_,i)=>{
                        const day=d.dateFromKey(today);day.setDate(day.getDate()-i*7);return d.dateKey(day);
                    });
                    d.db.health.rehabWeekly=dates.map((date,i)=>({id:'wk-'+i,weekStart:date,
                        rxVersion:i===1?'V2 真实处方':date,actions:[{id:'a-'+i,name:'康复动作 '+i,status:'continued',spec:'2组 × 8次'}]}));
                    d.renderRecordsPage();
                    return {today,dates,before:JSON.stringify(d.db.health.rehabWeekly)};
                });
                await page.locator('[data-rc-view="training"]').tap();
                await page.locator('[data-rc-training-lens="rehab"]').tap();
                const group=page.locator('.tr-rx-weeks');
                await group.waitFor();
                const pills=group.locator('[data-rc-rehab-week]'),latest=pills.first(),historical=pills.last();
                assert.equal(await pills.count(),8);
                assert.equal(await latest.getAttribute('aria-pressed'),'true');
                assert.equal(await latest.getAttribute('aria-label'),seeded.today);
                assert.equal(await latest.getAttribute('title'),seeded.today);
                assert.equal(await latest.locator('.tr-rx-week-version').count(),0);
                assert.equal(await pills.nth(1).locator('.tr-rx-week-version').innerText(),'V2 真实处方');
                assert.equal(await page.locator('[data-rc-action="rx-import-week"]').count(),1);
                const geometry=await pills.evaluateAll(nodes=>nodes.map(node=>{
                    const c=getComputedStyle(node),r=node.getBoundingClientRect();
                    return {width:r.width,height:r.height,selected:node.getAttribute('aria-pressed')==='true',shadow:c.boxShadow,outline:c.outlineStyle,clip:c.backgroundClip};
                }));
                assert.ok(geometry.every(rect=>rect.width>=44&&rect.height>=44));
                assert.equal(geometry[0].clip,'padding-box');
                assert.match(geometry[0].shadow,/inset/);
                assert.equal(geometry[0].outline,'none');
                const groupSize=await group.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth}));
                assert.ok(groupSize.overflow<=1);
                if(width===390)assert.ok(groupSize.scroll>groupSize.width);
                await group.screenshot({path:path.join(evidence,'latest-'+width+'.png')});
                await historical.scrollIntoViewIfNeeded();
                await historical.tap();
                await page.waitForFunction(()=>document.querySelector('[data-rc-rehab-week="wk-7"]')?.getAttribute('aria-pressed')==='true');
                const selectedVisible=()=>group.evaluate(el=>{
                    const b=el.querySelector('[aria-pressed="true"]'),g=el.getBoundingClientRect(),r=b?.getBoundingClientRect();
                    return {visible:!!r&&r.left>=g.left-1&&r.right<=g.right+1,scroll:el.scrollLeft};
                });
                const first=await selectedVisible();
                assert.ok(first.visible,'historical selected item remains within row');
                if(width===390)assert.ok(first.scroll>0);
                await page.getByText('康复动作 7',{exact:true}).waitFor();
                assert.equal(await page.locator('[data-rc-action="rx-import-week"]').count(),0);
                await group.screenshot({path:path.join(evidence,'historical-'+width+'.png')});
                // Returning to the same lens has no old DOM scroll position.
                await page.locator('[data-rc-training-lens="history"]').tap();
                await group.waitFor({state:'detached'});
                await page.locator('[data-rc-training-lens="rehab"]').tap();
                await historical.waitFor();
                assert.equal(await historical.getAttribute('aria-pressed'),'true');
                assert.ok((await selectedVisible()).visible,'historical selection visible on return');
                await group.screenshot({path:path.join(evidence,'return-'+width+'.png')});
                await latest.focus();await page.keyboard.press('Tab');
                const focus=await pills.nth(1).evaluate(node=>{
                    const c=getComputedStyle(node);
                    return [document.activeElement===node,node.matches(':focus-visible'),c.outlineStyle,c.outlineWidth];
                });
                assert.deepEqual(focus,[true,true,'solid','2px']);
                if(width===390){
                    await page.emulateMedia({forcedColors:'active'});
                    const colors=await pills.evaluateAll(nodes=>[nodes[0],nodes[7]].map(node=>{
                        const c=getComputedStyle(node);return [c.backgroundColor,c.color];
                    }));
                    assert.notEqual(colors[0][0],colors[1][0]);
                    assert.notEqual(colors[1][0],colors[1][1]);
                }
                assert.equal(await page.evaluate(()=>JSON.stringify(window['data'].db.health.rehabWeekly)),seeded.before);
                assert.deepEqual(errors,[]);
                assert.deepEqual(outside,[]);
            }finally{await context.close();}
        }
    }finally{await browser.close();}
});
