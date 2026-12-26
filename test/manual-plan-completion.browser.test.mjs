// @ts-nocheck
import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(root, '../../..');

async function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            server.close(() => resolve(addr.port));
        });
    });
}

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2'
};

async function startServer() {
    const port = await freePort();
    const server = createServer(async (req, res) => {
        try {
            const cleanUrl = (req.url || '/').split('?')[0];
            const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
            const fullPath = path.resolve(root, rel);
            if (!fullPath.startsWith(root) || !existsSync(fullPath)) {
                res.statusCode = 404;
                res.end('Not Found');
                return;
            }
            const info = await stat(fullPath);
            if (info.isDirectory()) {
                res.statusCode = 404;
                res.end('Not Found');
                return;
            }
            res.setHeader('Content-Type', MIME[path.extname(fullPath).toLowerCase()] || 'application/octet-stream');
            createReadStream(fullPath).pipe(res);
        } catch {
            res.statusCode = 500;
            res.end('Error');
        }
    });
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
    return { server, base: `http://127.0.0.1:${port}` };
}

function loadPlaywright() {
    for (const pkg of [path.join(root, 'node_modules', 'playwright', 'package.json'), path.join(repoRoot, 'node_modules', 'playwright', 'package.json')]) {
        if (existsSync(pkg)) return createRequire(pkg)('playwright');
    }
    return createRequire(path.join(root, 'package.json'))('playwright');
}


async function openDrawer(page) {
    await page.waitForFunction(()=>window.data?._readyState==='ready' && window.rehabV7?.lifecycle?.activeId==='today');
    await page.waitForFunction(()=>window.data._storageMode==='idb' && window.data.openPlanTaskDrawer);
    await page.locator('#today .tide-today-more').filter({hasText:/查看全部.*项/}).click();
    await page.locator('#tideTodayTaskRoom .ttr-option').filter({hasText:'管理计划'}).click();
    await page.getByRole('dialog',{name:'切换今日计划'}).getByRole('button',{name:'任务管理：编辑与批量',exact:true}).click();
    await page.locator('#planTaskDrawer [data-plan-task-action="done"][data-task-id="manual-one"]').waitFor();
}

test('Manual plan completion confirmation and native IDB abort retain exact zero-duration pending receipt until durable cold retry', {timeout:50_000}, async()=>{
    const http=await startServer(), pw=loadPlaywright(), {browser}=await launchAuditBrowser(pw.chromium);
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const errors=[];
    await context.route('**/*',route=>new URL(route.request().url()).origin===http.base?route.continue():route.fulfill({status:204}));
    try{
        const page=await context.newPage();
        page.on('pageerror',e=>errors.push(e.message));
        await page.goto(http.base+'/index.html',{waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb'&&window.data.openPlanTaskDrawer);
        await page.evaluate(async()=>{
            const d=window.data,spec={mode:'reps',sets:2,reps:8,work:0,repRest:0,actionRest:0};
            d.db.dailyPlans=[{id:'manual-plan',type:'custom',title:'手动结算验收',date:d.logicalDateKey(),source:'manual',items:[
                {id:'manual-one',name:'已做计划动作',status:'todo',category:'main',requiresUserConfirm:true,userConfirmed:false,spec},
                {id:'manual-two',name:'尚未做动作',status:'todo',category:'main',userConfirmed:true,spec}
            ]}];
            d.selectedPlanId='manual-plan';
            d.save({render:false,sync:false});await d.flush();d.renderTodayPage();
            window.__manualNativeReject=0;window.__manualFeedback=0;
            const originalFeedback=d.openPlanFeedback;
            d.openPlanFeedback=function(...args){window.__manualFeedback++;return originalFeedback.apply(this,args);};
            for(const method of ['put','add']){
                const original=IDBObjectStore.prototype[method];
                IDBObjectStore.prototype[method]=function(value,...args){
                    if(this.name==='history'&&value?.planManualDone===true&&value.planTaskId==='manual-one'){
                        window.__manualNativeReject++;this.transaction.abort();
                        throw new DOMException('injected actual plan transaction abort','QuotaExceededError');
                    }
                    return original.call(this,value,...args);
                };
            }
        });
        await openDrawer(page);
        await page.locator('#planTaskDrawer [data-plan-task-action="done"][data-task-id="manual-one"]').click();
        const yes=page.locator('[data-confirm-mark-done]');
        await yes.waitFor();
        // Cancel confirmation without touching the task or history.
        await page.locator('.md-modal[data-rl-modal="1"]').getByRole('button',{name:'取消',exact:true}).click();
        await yes.waitFor({state:'hidden'});
        assert.equal(await page.evaluate(()=>window.data.findTask('manual-plan','manual-one').task.userConfirmed),false);
        await page.locator('#planTaskDrawer [data-plan-task-action="done"][data-task-id="manual-one"]').click();
        await yes.click();
        await page.waitForFunction(()=>window.__manualNativeReject>0&&!window.data._persisting);
        const failed=await page.evaluate(async()=>{
            if (!window.appUpdate) await window.loadAppScript('app-update');
            const d=window.data,meta=await window.storageIdb.get(d.DB_KEY);
            const key=Object.keys(localStorage).find(k=>k.startsWith('rehab:manual-plan-pending:v1:'));
            const pending=JSON.parse(localStorage.getItem(key));
            return {id:pending.record.id,status:meta.dailyPlans[0].items[0].status,confirmed:meta.dailyPlans[0].items[0].userConfirmed,
                feedback:window.__manualFeedback,rows:(await window.storageCollections.getAll()).filter(r=>r.planTaskId==='manual-one'),
                blocker:window.appUpdate.getUpdateBlockReason(),playing:!!window.workout?.isPlaying};
        });
        assert.deepEqual({...failed,id:!!failed.id},{id:true,status:'todo',confirmed:false,feedback:0,rows:[],blocker:'pending-write',playing:false});
        await page.reload({waitUntil:'domcontentloaded'});
        await openDrawer(page);
        await page.locator('#planTaskDrawer [data-plan-task-action="done"][data-task-id="manual-one"][aria-label="重试保存"]').click();
        await page.waitForFunction(()=>!Object.keys(localStorage).some(k=>k.startsWith('rehab:manual-plan-pending:v1:')));
        const saved=await page.evaluate(async()=>{
            if (!window.appUpdate) await window.loadAppScript('app-update');
            const d=window.data,meta=await window.storageIdb.get(d.DB_KEY);
            return {task:meta.dailyPlans[0].items[0],other:meta.dailyPlans[0].items[1],
                rows:(await window.storageCollections.getAll()).filter(r=>r.planTaskId==='manual-one'),
                playing:!!window.workout?.isPlaying,blocker:window.appUpdate.getUpdateBlockReason()};
        });
        assert.equal(saved.task.status,'done');assert.equal(saved.task.userConfirmed,true);
        assert.equal(saved.task.manualCompletionId,failed.id);assert.equal(saved.task.doneSets,2);
        assert.equal(saved.other.status,'todo');assert.equal(saved.rows.length,1);
        assert.equal(saved.rows[0].id,failed.id);assert.equal(saved.rows[0].duration,0);
        assert.deepEqual(saved.rows[0].actualSets,[]);assert.equal(saved.rows[0].planManualDone,true);
        assert.equal(saved.playing,false);
        await page.reload({waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb');
        assert.equal(await page.evaluate(async()=>(await window.storageCollections.getAll()).filter(r=>r.planTaskId==='manual-one').length),1);
        assert.deepEqual(errors,[]);
        console.log('manual native proof: task+policy unchanged on abort, no receipt/feedback, exact pending ID saved once after cold visible retry');
    }finally{
        await context.close();await browser.close();http.server.closeAllConnections();
        await new Promise(resolve=>http.server.close(resolve));
    }
});
