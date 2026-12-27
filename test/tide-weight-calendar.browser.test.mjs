// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {stat,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {launchAuditBrowser} from './helpers/browser-launch.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const origin='http://127.0.0.1:18068';
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'};
test('exact weight calendar is responsive, typed and keyboard accessible', {timeout:180000}, async()=>{
    const {browser}=await launchAuditBrowser(chromium);
    const evidence=path.join(root,'.tmp','tide-weight-calendar');
    await mkdir(evidence,{recursive:true});
    try {
        for(const width of [280,360,390]) for(const mode of ['light','dark']){
            const context=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,serviceWorkers:'block'});
            try {
                await context.route('**/*',async route=>{
                    const request=route.request(), url=new URL(request.url());
                    if(url.origin!==origin||request.method()!=='GET')return route.abort();
                    const file=path.resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
                    if(!file.startsWith(path.resolve(root)+path.sep))return route.abort();
                    try {
                        if(!(await stat(file)).isFile())throw Error('missing');
                        return route.fulfill({path:file,contentType:types[path.extname(file)]||'application/octet-stream'});
                    }catch{return route.fulfill({status:404,body:'Not found'});}
                });
                const page=await context.newPage(), errors=[];
                page.on('pageerror',error=>errors.push(error.message));
                await page.goto(origin+'/index.html#/records/weight',{waitUntil:'domcontentloaded'});
                await page.waitForFunction(()=>window.rehabV7?.lifecycle?.activeId==='records'&&document.querySelector('#records')?.dataset.tideRecordsReady==='true');
                await page.evaluate(mode=>{document.documentElement.dataset.themeMode=mode;},mode);
                const custom=page.locator('[data-rc-weight-custom]');
                await custom.click();
                const start=page.locator('[data-rc-weight-date="start"]'), end=page.locator('[data-rc-weight-date="end"]'), days=page.locator('[data-rc-weight-date="days"]');
                const picker=page.locator('#tr-weight-calendar'), toggle=page.locator('[data-weight-calendar="start"]');
                const initial=await start.inputValue();
                await start.fill('2024-02-');
                assert.equal(await start.inputValue(),'2024-02-','partial manual input is not rewritten');
                await start.fill(initial);
                await toggle.click();
                const year=picker.locator('[data-calendar-year]'), month=picker.locator('[data-calendar-month]');
                await year.fill('2024');
                await year.press('Enter');
                await month.selectOption('2');
                assert.equal(await start.inputValue(),initial,'month navigation does not select a date');
                assert.equal(await picker.locator('[data-calendar-day="2024-02-29"]').count(),1);
                await picker.locator('[data-calendar-cancel]').click();
                assert.equal(await start.inputValue(),initial);
                assert.equal(await picker.isVisible(),false);
                assert.equal(await toggle.evaluate(e=>document.activeElement===e),true);
                await toggle.click();
                await year.fill('2024');
                await year.press('Enter');
                await month.selectOption('2');
                await picker.locator('[data-calendar-day="2024-02-28"]').focus();
                assert.equal(await page.evaluate(()=>document.activeElement.dataset.calendarDay),'2024-02-28');
                await page.keyboard.press('ArrowRight');
                assert.equal(await page.evaluate(()=>document.activeElement.dataset.calendarDay),'2024-02-29');
                await page.keyboard.press('Enter');
                assert.equal(await start.inputValue(),'2024-02-29');
                assert.equal(await picker.isVisible(),false);
                await end.fill('2024-03-01');
                assert.equal(await days.inputValue(),'2');
                await toggle.click();
                const metrics=await page.locator('[data-rc-weight-interval]').evaluate(form=>{
                    const w=form.querySelector('#tr-weight-calendar').getBoundingClientRect().width;
                    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
                    return {picker:w,formOverflow:form.scrollWidth-form.clientWidth,inputFit:[...form.querySelectorAll('.tr-weight-date-field input')].map(input=>{
                        const style=getComputedStyle(input);
                        ctx.font=style.font;
                        return input.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)>=ctx.measureText(input.value).width;
                    })};
                });
                assert.ok(metrics.picker<=280&&metrics.formOverflow<=1&&metrics.inputFit.every(Boolean),JSON.stringify({width,mode,metrics}));
                await picker.screenshot({path:path.join(evidence,'calendar-'+width+'-'+mode+'.png')});
                await page.keyboard.press('Escape');
                assert.equal(await picker.isVisible(),false);
                assert.equal(await start.inputValue(),'2024-02-29');
                await page.locator('.tr-weight-interval-apply').click();
                assert.match(await page.locator('.tr-weight-interval-summary').innerText(),/2024-02-29 至 2024-03-01 · 2 天/);
                assert.deepEqual(errors,[]);
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});
