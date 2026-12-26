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

async function openWorkoutPage(context, baseUrl, onDialog = null) {
    const page = await context.newPage();
    if (onDialog) page.on('dialog', onDialog);
    await page.goto(`${baseUrl}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.data?._readyState === 'ready' && Boolean(window.ui?.tab) && Boolean(window.rehabV7), null, { polling: 100 });
    await page.locator('.nav-item[onclick*="\'workout\'"]').click();
    await page.waitForFunction(() => (
        document.documentElement.dataset.activePage === 'workout'
        && Boolean(window.rehabV7)
        && Boolean(window.trainingDosePure)
        && Boolean(window.trainingRuntime)
        && Boolean(window.workoutTabLock)
        && Boolean(window.workoutState)
    ), null, { polling: 100 });
    return page;
}

async function openTakeoverSheet(page) {
    await page.locator('#playBtn[data-tw-resume="true"]').click();
    const sheet = page.getByRole('dialog', { name: '恢复未完成的训练' });
    await sheet.waitFor();
    return sheet;
}
async function confirmTakeoverSheet(sheet) {
    await sheet.getByRole('button', { name: '查看接管选项', exact: true }).click();
    await sheet.waitFor({ state: 'hidden' });
}
async function requestTakeover(page) {
    await confirmTakeoverSheet(await openTakeoverSheet(page));
}

async function seedManualWorkout(page) {
    await page.evaluate(async () => {
        const d = window.trainingDosePure;
        const item = d.createWorkoutItem({
            itemId: 'mt-item-1',
            name: '双标签互斥深蹲',
            category: 'training',
            phase: 'main',
            sourceRef: { kind: 'personal', actionId: 'mt-a1' },
            dose: d.createDoseV2({
                mode: 'manual-reps',
                sets: [d.createSetSpec({ setId: 'mt-s1', common: { reps: 1 }, restAfterSetSec: 0 })],
                restAfterItemSec: 0
            })
        });
        window.data.db.workoutDrafts = [d.createWorkoutDraft({ id: 'draft-free', context: { kind: 'free' }, items: [item] })];
        window.data.db.actions = [d.projectDoseV2ToLegacyFields(item.dose, { id: 'mt-item-1', name: item.name, libOnly: false, doseV2: item.dose, updatedAt: Date.now() })];
        window.data.save({render:false,sync:false});
        await window.data.flush?.();
        window.data.render('workout');
        window.trainingUi?.renderWorkbench?.();
    });
}

test('Native rejected training settlement stops immediately and recovers exactly one receipt after reload', { timeout: 50_000 }, async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const errors = [];
    await context.route('**/*', route => new URL(route.request().url()).origin === http.base ? route.continue() : route.fulfill({ status: 204 }));
    try {
        const page = await openWorkoutPage(context, http.base, d=>d.accept());
        page.on('pageerror', error => errors.push(error.message));
        await page.waitForFunction(()=>window.data._storageMode==='idb' && Boolean(window.storageCollections));
        await seedManualWorkout(page);
        // A real native transaction abort, not a fake rejected adapter promise.
        await page.evaluate(()=>{
            window.__ackEvents=[];
            window.addEventListener('workout:state', e=>{if(e.detail?.phase==='completed') window.__ackEvents.push(e.detail.runId || 'completed');});
            window.__ackReject=0;
            const proto=IDBObjectStore.prototype;
            for (const method of ['put','add']) {
                const original=proto[method];
                proto[method]=function(value,...args) {
                    if(this.name==='history' && value?.finalizeId===window.__ackRun) {
                        window.__ackReject++;
                        this.transaction.abort();
                        throw new DOMException('injected native settlement transaction abort','QuotaExceededError');
                    }
                    return original.call(this,value,...args);
                };
            }
        });
        await page.locator('#playBtn').click();
        await page.waitForSelector('[data-testid="training-runtime-confirm-step"]');
        const runId=await page.evaluate(()=>window.__ackRun=window.trainingRuntime.getSession().runId);
        await page.locator('[data-testid="training-runtime-confirm-step"]').click({noWaitAfter:true});
        await page.waitForFunction(()=>window.__ackReject>0 && !window.workoutState._settlementSaving);
        const failed=await page.evaluate(async id=>{
            const p=window.workoutState.readPendingSettlement();
            return { playing:window.workout.isPlaying, timer:!!window.workout.sessionInt, pending:p?.runId, record:p?.record?.id,
              journal:!!window.workoutState.readJournal(), finalized:await window.workoutTabLock.isFinalizedAsync(id),
              durable:(await window.storageCollections.getAll()).filter(r=>r.finalizeId===id), events:window.__ackEvents, reject:window.__ackReject };
        },runId);
        assert.deepEqual({ ...failed, record:!!failed.record,reject:failed.reject>0 },{playing:false,timer:false,pending:runId,record:true,journal:true,finalized:false,durable:[],events:[],reject:true});
        // A cold reload may recover a durable emergency snapshot automatically;
        // either way no new timer or run is allowed and an exact pending receipt is retained.
        await page.reload({waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>window.data?._readyState==='ready' && window.rehabV7);
        if (!await page.locator('#workout.active').isVisible()) await page.locator('.nav-item[onclick*="\'workout\'"]').click();
        await page.waitForFunction(()=>window.workoutState?.readPendingSettlement?.()?.record?.id && window.data._storageMode==='idb');
        assert.equal(await page.evaluate(()=>window.workout.isPlaying),false);
        await page.locator('#playBtn[data-tw-resume="true"]').click();
        const sheet=page.getByRole('dialog',{name:'待保存训练结算'});
        await sheet.getByRole('button',{name:'重试保存',exact:true}).click();
        await page.waitForFunction(()=>!window.workoutState.readPendingSettlement() && !window.data._dbDirty);
        const success=await page.evaluate(async id=>({
            playing:window.workout.isPlaying,
            finalized:await window.workoutTabLock.isFinalizedAsync(id),
            journal:!!window.workoutState.readJournal(), rows:(await window.storageCollections.getAll()).filter(r=>r.finalizeId===id).map(r=>[r.id,r.finalizeId])
        }),runId);
        assert.deepEqual(success,{playing:false,finalized:true,journal:false,rows:[[failed.record,runId]]});
        assert.deepEqual(errors,[]);
        await page.reload({waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>window.data?._readyState==='ready' && window.data._storageMode==='idb');
        assert.equal(await page.evaluate(async id=>(await window.storageCollections.getAll()).filter(r=>r.finalizeId===id).length,runId),1);
        console.log(JSON.stringify({ failed: { ...failed, record:!!failed.record }, success: {...success,rows:success.rows.length} }));
    } finally {
        await context.close();
        await browser.close();
        http.server.closeAllConnections();
        await new Promise(resolve=>http.server.close(resolve));
    }
});

test('Native rejected cardio settlement retains calibrated edit and retry; explicit pre-submit discard clears only its journal', { timeout: 50_000 }, async () => {
    const http = await startServer();
    const pw = loadPlaywright();
    const { browser } = await launchAuditBrowser(pw.chromium);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const errors=[];
    await context.route('**/*', route => new URL(route.request().url()).origin === http.base ? route.continue() : route.fulfill({ status: 204 }));
    try {
        const page=await openWorkoutPage(context,http.base,d=>d.accept());
        page.on('pageerror',error=>errors.push(error.message));
        await page.waitForFunction(()=>window.data._storageMode==='idb' && Boolean(window.storageCollections));
        const begin=async ()=>{
            await page.locator('[data-tw-mode="cardio"]').click();
            await page.locator('#playBtn').click();
            await page.waitForFunction(()=>window.cardio.isRunning && window.workoutTabLock.hasOwnership());
            // Synthetic elapsed-time fixture: real timer/control path, not a 30s wait.
            return page.evaluate(()=>{window.cardio.seconds=35;window.workout.totalSec=35;window.workoutState.saveJournal();return window.cardio.runId;});
        };
        const discarded=await begin();
        await page.locator('#stopBtn').click();
        const modal=page.getByRole('dialog',{name:'校准有氧记录'});
        await modal.getByRole('button',{name:'放弃本次有氧'}).click();
        await modal.waitFor({state:'hidden'});
        await page.waitForFunction(()=>!window.workoutState.readPendingSettlement());
        assert.equal(await page.evaluate(()=>window.workoutState.readPendingSettlement()),null);
        assert.equal(await page.evaluate(()=>window.workoutState.readJournal()),null);
        assert.equal(await page.evaluate(async id=>(await window.storageCollections.getAll()).some(r=>r.finalizeId===id),discarded),false);
        const runId=await begin();
        await page.evaluate(id=>{
            window.__ackReject=0;
            for(const method of ['put','add']){
                const original=IDBObjectStore.prototype[method];
                IDBObjectStore.prototype[method]=function(value,...args){
                    if(window.__ackRejectEnabled && this.name==='history' && value?.finalizeId===id){
                        window.__ackReject++;
                        this.transaction.abort();
                        throw new DOMException('native cardio transaction rejection','QuotaExceededError');
                    }
                    return original.call(this,value,...args);
                };
            }
            window.__ackRejectEnabled=true;
        },runId);
        await page.locator('#stopBtn').click();
        await modal.locator('#cardioEditMin').fill('2');
        await modal.locator('#cardioEditSec').fill('10');
        await modal.locator('#cardioEditCal').fill('17');
        await modal.getByRole('button',{name:'保存有氧记录'}).click();
        await page.waitForFunction(()=>window.__ackReject>0&&!window.workoutState._settlementSaving);
        const failed=await page.evaluate(async id=>({
            pending:window.workoutState.readPendingSettlement(),
            running:window.cardio.isRunning,
            finalized:await window.workoutTabLock.isFinalizedAsync(id),
            rows:(await window.storageCollections.getAll()).filter(r=>r.finalizeId===id)
        }),runId);
        assert.equal(failed.pending.runId,runId);
        assert.equal(failed.pending.record.duration,130);
        assert.equal(failed.running,false);
        assert.equal(failed.finalized,false);
        assert.deepEqual(failed.rows,[]);
        await modal.getByRole('button',{name:'暂不保存'}).click();
        await modal.waitFor({state:'hidden'});
        assert.equal(await page.evaluate(()=>window.workoutState.readPendingSettlement().runId),runId);
        await page.evaluate(()=>window.__ackRejectEnabled=false);
        await page.locator('#playBtn[data-tw-resume="true"]').click();
        await page.getByRole('dialog',{name:'待保存训练结算'}).getByRole('button',{name:'重试保存'}).click();
        await page.waitForFunction(()=>!window.workoutState.readPendingSettlement());
        const rows=await page.evaluate(async id=>(await window.storageCollections.getAll()).filter(r=>r.finalizeId===id),runId);
        assert.equal(rows.length,1);
        assert.equal(rows[0].id,failed.pending.record.id);
        assert.equal(rows[0].duration,130);
        assert.equal(await page.evaluate(id=>window.workoutTabLock.isFinalizedAsync(id),runId),true);
        assert.deepEqual(errors,[]);
        console.log('cardio evidence: pre-submit discard, native rejection, calibration exact duration=130, one receipt');
    } finally {
        await context.close();
        await browser.close();
        http.server.closeAllConnections();
        await new Promise(resolve=>http.server.close(resolve));
    }
});

test('A recovered native receipt in another stale tab confirms without ordinary completion, draft overwrite or stamp adoption', {timeout:50000}, async()=>{
    const http=await startServer(),pw=loadPlaywright();
    const {browser}=await launchAuditBrowser(pw.chromium);
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const errors=[];
    await context.route('**/*',route=>new URL(route.request().url()).origin===http.base?route.continue():route.fulfill({status:204}));
    try {
        const a=await openWorkoutPage(context,http.base,d=>d.accept());
        a.on('pageerror',e=>errors.push(e.message));
        await a.waitForFunction(()=>window.data._storageMode==='idb'&&!!window.storageCollections);
        await a.evaluate(()=>window.data.flush({sync:false}));
        const b=await openWorkoutPage(context,http.base,d=>d.accept());
        b.on('pageerror',e=>errors.push(e.message));
        await b.waitForFunction(()=>window.data._storageMode==='idb'&&!!window.storageCollections);
        await b.evaluate(()=>window.data.flush({sync:false}));
        // Fresh winning working revision; B remains intentionally stale.
        await a.reload({waitUntil:'domcontentloaded'});
        await a.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb');
        if(!await a.locator('#workout.active').isVisible())await a.locator('.nav-item[onclick*="\'workout\'"]').click();
        await a.waitForFunction(()=>window.workoutState&&window.trainingRuntime);
        await seedManualWorkout(a);
        await a.evaluate(()=>{
            const state=window.workoutState,prev=state.writePendingSettlement;
            state.writePendingSettlement=function(entry){window.__capturedPending=structuredClone(entry);return prev.call(this,entry);};
            window.__finished=[];
            window.addEventListener('workout:state',e=>{if(e.detail?.phase==='completed')window.__finished.push(e.detail.runId);});
        });
        await a.locator('#playBtn').click();
        await a.waitForSelector('[data-testid="training-runtime-confirm-step"]');
        const runId=await a.evaluate(()=>window.trainingRuntime.getSession().runId);
        await a.locator('[data-testid="training-runtime-confirm-step"]').click({noWaitAfter:true});
        await a.waitForFunction(id=>!window.workoutState.readPendingSettlement()&&!window.workoutState._settlementSaving&&!window.workout.isPlaying&&window.__finished.includes(id),runId,{timeout:15000}).catch(async error=>{console.log('normal ACK diagnostic',await a.evaluate(async id=>({mode:window.data._storageMode,dirty:window.data._dbDirty,blocked:window.data._storage.blocked,finished:window.__finished,pending:window.workoutState.readPendingSettlement()?.runId,live:window.data.db.history.filter(r=>r.finalizeId===id),native:(await window.storageCollections.getAll()).filter(r=>r.finalizeId===id),toast:document.getElementById('appToast')?.textContent}),runId));throw error;});
        const pending=await a.evaluate(()=>window.__capturedPending);
        assert.equal(pending.runId,runId);
        // Drain any post-render save on the actual winner, then close it so
        // the stale-tab operation is the sole possible writer in this assertion.
        const snapshot=async p=>p.evaluate(async id=>{
            const db=await window.storageIdb.open(),key=window.data.DB_KEY;
            const tx=db.transaction(['kv','history'],'readonly');
            const stamp=tx.objectStore('kv').get(key+':working-revision-v1');
            const meta=tx.objectStore('kv').get(key);
            const history=tx.objectStore('history').getAll();
            await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error);});
            return {live:window.data.db.history.filter(r=>r.finalizeId===id).map(r=>r.id),native:history.result.filter(r=>r.finalizeId===id).map(r=>r.id),
                stamp:stamp.result,modified:window.data.db.lastModified,nativeModified:meta.result.lastModified,dirty:window.data._dbDirty};
        },runId);
        const beforeDrain=await snapshot(a),beforeDrainB=await snapshot(b);console.log('before drain',beforeDrain,beforeDrainB);
        assert.deepEqual(beforeDrain.native,[pending.record.id]);assert.deepEqual(beforeDrainB.native,[pending.record.id]);
        await a.evaluate(()=>window.data.flush({sync:false}));
        await a.waitForFunction(()=>!window.data._dbDirty&&!window.data._persisting);
        const afterDrain=await snapshot(a),afterDrainB=await snapshot(b);console.log('after drain',afterDrain,afterDrainB);
        assert.deepEqual(afterDrain.native,[pending.record.id]);assert.deepEqual(afterDrainB.native,[pending.record.id]);
        await a.close();
        const afterClose=await snapshot(b);console.log('after close',afterClose);
        assert.deepEqual(afterClose.native,[pending.record.id]);
        // Crash-window fixture: durable receipt was committed but the shared
        // pending journal is still present when a stale page recovers it.
        const result=await b.evaluate(async entry=>{
            const d=window.data,state=window.workoutState,done=[];
            window.addEventListener('workout:state',e=>{if(e.detail?.phase==='completed')done.push(e.detail.runId);});
            d.db.health.profile.note='unsaved B draft';
            d._dbDirty=true;
            const before=JSON.stringify(d.db),oldLocalHistory=d.db.history.filter(r=>r.finalizeId===entry.runId).length;
            const beforeStamp=(await window.storageIdb.getBackupState(d.DB_KEY)).revision;
            let writes=0;for(const method of ['save','flush']){const original=d[method];d[method]=function(...args){writes++;return original.apply(this,args);};}
            localStorage.setItem(state.PENDING_KEY,JSON.stringify(entry));
            const ok=await state.retryPendingSettlement();
            const afterStamp=(await window.storageIdb.getBackupState(d.DB_KEY)).revision;
            return {ok,oldLocalHistory,unchanged:JSON.stringify(d.db)===before,dirty:d._dbDirty,writes,stampUnchanged:beforeStamp===afterStamp,done,
                pending:state.readPendingSettlement(),lock:!!localStorage.getItem('rehab_training_tab_lock'),
                receipts:(await window.storageCollections.getAll()).filter(r=>r.finalizeId===entry.runId).map(r=>r.id),
                toast:document.getElementById('appToast')?.textContent};
        },pending);
        assert.deepEqual({...result,toast:undefined},{ok:true,oldLocalHistory:0,unchanged:true,dirty:true,writes:0,stampUnchanged:true,done:[],pending:null,lock:false,receipts:[pending.record.id],toast:undefined});
        assert.match(result.toast,/结算已确认.*保留草稿.*刷新/);
        // Reopen separately; B's deliberately unsaved fixture is not made
        // authoritative and the receipt can be viewed normally in a new page.
        const c=await openWorkoutPage(context,http.base,d=>d.accept());
        const receipt=await c.evaluate(async id=>({local:window.data.db.history.filter(r=>r.finalizeId===id&&!r.deleted).map(r=>r.id),native:(await window.storageCollections.getAll()).filter(r=>r.finalizeId===id&&!r.deleted).map(r=>r.id)}),runId);
        assert.deepEqual(receipt,{local:[pending.record.id],native:[pending.record.id]});
        assert.deepEqual(errors,[]);console.log('stale tab durable acknowledgement, retained draft, no write/stamp adoption, fresh reload exactly one receipt PASS');
    }finally{await context.close();await browser.close();http.server.closeAllConnections();await new Promise(resolve=>http.server.close(resolve));}
});
