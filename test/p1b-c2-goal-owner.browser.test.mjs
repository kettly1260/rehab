// @ts-nocheck
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { launchAuditBrowser } from './helpers/browser-launch.mjs';
import { tapProfileEntry } from './helpers/tide-profile-nav.mjs';
import { prepareWebRelease } from '../scripts/prepare-web-release.mjs';
import { startCoachPreview } from '../scripts/serve-coach-preview.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));

test('actual goal pane compact producer, abrupt close before ACK, cancel then explicit cold recovery preserves other data', {timeout:90000},async()=>{
    const temp=await mkdtemp(path.join(root,'.tmp-c2-goal-owner-'));
    let browser,preview,context;
    const errors=[],network=[],prompts=[];
    try{
        const release=path.join(temp,'release');
        await prepareWebRelease(root,release);preview=await startCoachPreview(release);
        ({browser}=await launchAuditBrowser(chromium));
        context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
        await context.route(url=>url.origin!==preview.origin,r=>{if(['xhr','fetch'].includes(r.request().resourceType()))network.push(r.request().url());return r.abort();});
        const open=async(accept)=>{
            const page=await context.newPage();
            page.on('pageerror',e=>errors.push(e.message));
            page.on('dialog',d=>{prompts.push(d.message());return accept?d.accept():d.dismiss();});
            await page.goto(preview.url('profile'));
            await page.waitForFunction(()=>window.data?._readyState==='ready'&&window.data._storageMode==='idb');
            await tapProfileEntry(page,'goals','click');
            await page.locator('#planNotes').waitFor();
            return page;
        };
        const seed=await open(false);
        const seeded=await seed.evaluate(async()=>{
            const data=window.data;
            data.db.history.push({id:'c2-owner-history',duration:120,updatedAt:1,actions:[]});
            data.db.health.aiAdviceChat.push({id:'c2-owner-chat',role:'user',content:'synthetic preserved chat',updatedAt:1});
            data.save({render:false,sync:false});await data.flush({sync:false});
            return {prepared:typeof data._storage.flushGoalSync==='function',goalCas:data._storage.goalCas};
        });
        assert.deepEqual(seeded,{prepared:true,goalCas:true});
        await seed.locator('#planNotes').fill('原始合成目标说明');
        await seed.waitForFunction(()=>document.getElementById('planStatus')?.textContent.includes('输入已保存。'));
        const old=await seed.evaluate(async()=>{
            const d=window.data,a=d._storage;
            const original=a.writeGoal;
            a.writeGoal=async function(...args){await new Promise(()=>{});return original.apply(this,args);};
            return await window.storageIdb.getBackupState(d.DB_KEY);
        });
        await seed.locator('#planNotes').fill('尚未确认的合成新说明');
        const slot=await seed.evaluate(async()=>{
            const d=window.data,key=d.DB_KEY,prefix=key+':emergency-v2:';
            const keys=Object.keys(localStorage).filter(name=>name.startsWith(prefix));
            const row=keys.map(name=>({key:name,raw:localStorage.getItem(name)})).find(v=>JSON.parse(v.raw)?.kind==='goal-v1');
            return {keys,slot:row,bytes:row&&new TextEncoder().encode(row.raw).length,root:await window.storageIdb.getBackupState(key),
                status:document.getElementById('planStatus').textContent};
        });
        assert.ok(slot.slot,'actual editable scope emitted compact journal');
        assert.ok(slot.bytes<=32768);
        const envelope=JSON.parse(slot.slot.raw);
        assert.equal(envelope.kind,'goal-v1');assert.equal(envelope.baseStamp,old.revision);
        assert.equal(envelope.before.draft.notes,'原始合成目标说明');
        assert.equal(envelope.after.draft.notes,'尚未确认的合成新说明');
        assert.ok(!slot.slot.raw.includes('synthetic preserved chat')&&!slot.slot.raw.includes('c2-owner-history'));
        assert.equal(slot.root.revision,old.revision);assert.doesNotMatch(slot.status,/输入已保存/);
        await seed.close(); // pagehide keeps exact compact own slot, never claims native ACK
        await context.addInitScript(()=>{
            const original=IDBObjectStore.prototype.put;
            window.__c2ColdPuts=[];
            IDBObjectStore.prototype.put=function(value,key,...rest){
                if(this.name==='kv'&&(key==='rehab_pro_universal_db'||key==='rehab_pro_universal_db:working-revision-v1'))
                    window.__c2ColdPuts.push({key,bootDirty:window.data?._bootDirty,ready:window.data?._readyState,stack:new Error().stack});
                return original.call(this,value,key,...rest);
            };
        });
        const canceled=await open(false);
        assert.equal(await canceled.locator('#planNotes').inputValue(),'原始合成目标说明');
        const retained=await canceled.evaluate(async({name,raw})=>{
            const key=window.data.DB_KEY;
            return {same:localStorage.getItem(name)===raw,root:await window.storageIdb.getBackupState(key),coldPuts:window.__c2ColdPuts,bootDirty:window.data._bootDirty,ready:window.data._readyState,blocked:window.data._dbWriteBlocked};
        },{name:slot.slot.key,raw:slot.slot.raw});
        const changed=[];
        const compare=(a,b,path='')=>{if(JSON.stringify(a)===JSON.stringify(b))return;if(a&&b&&typeof a==='object'&&typeof b==='object'){for(const key of new Set([...Object.keys(a),...Object.keys(b)]))compare(a[key],b[key],path+'/'+key);}else changed.push({path,old:a,next:b});};
        compare(old.value,retained.root.value);
        console.log('C2 cancel diagnostic',JSON.stringify({prompts,changed,coldPuts:retained.coldPuts,bootDirty:retained.bootDirty,ready:retained.ready,oldStamp:old.revision,newStamp:retained.root.revision}));
        assert.equal(retained.same,true);assert.deepEqual(retained.root,old);
        assert.equal(retained.blocked,true);assert.deepEqual(retained.coldPuts,[]);
        const blockedWrite=await canceled.evaluate(async({name,raw})=>{
            const d=window.data;
            d.db.health.goalType='gain'; // synthetic attempted edit cannot invalidate retained slot
            d.save({render:false});
            let rejected=false;try{await d.flush();}catch{rejected=true;}
            return {rejected,root:await window.storageIdb.getBackupState(d.DB_KEY),same:localStorage.getItem(name)===raw};
        },{name:slot.slot.key,raw:slot.slot.raw});
        assert.equal(blockedWrite.rejected,true);assert.equal(blockedWrite.same,true);assert.deepEqual(blockedWrite.root,old);
        await canceled.close();
        const recovered=await open(true);
        assert.equal(await recovered.locator('#planNotes').inputValue(),'尚未确认的合成新说明');
        const proven=await recovered.evaluate(async({name,raw})=>{
            const d=window.data;
            return {root:await window.storageIdb.getBackupState(d.DB_KEY),
                history:await window.storageCollections.getAll(),
                chat:await window.adviceCollections.getByIds(['c2-owner-chat']),
                retained:localStorage.getItem(name)===raw};
        },{name:slot.slot.key,raw:slot.slot.raw});
        assert.notEqual(proven.root.revision,old.revision);
        assert.equal(proven.root.value.health.bodyGoalDrafts.find(r=>r.id==='loss').notes,'尚未确认的合成新说明');
        assert.ok(proven.history.some(r=>r.id==='c2-owner-history'&&r.duration===120));
        assert.equal(proven.chat[0]?.content,'synthetic preserved chat');
        assert.equal(proven.retained,true);
        assert.ok(prompts.filter(p=>p.includes('未确认的目标输入草稿')).length>=2);
        assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
    }finally{await context?.close();await browser?.close();await preview?.close();await rm(temp,{recursive:true,force:true});}
});
