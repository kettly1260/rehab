import { currentRestoreAiCipher, sameRestoreAiCipher } from './local-backup-ai.js';
import { mergeEncryptedVoice } from './local-ai-config-export.js';

// The opaque token binds one displayed preview to its exact ciphertext and
// in-memory settings proof. The token contains no credentials, values or URLs.
const previews = new WeakMap();
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalidId = id => typeof id !== 'string' || !id || ['__proto__', 'prototype', 'constructor'].includes(id);
const proof = (ai,host) => JSON.stringify([ai._catalogBase,ai.cfg,ai.keyMap || {},ai.modelCandidates || {},host.data.db?.voice,
    host.searchStore?.exportEncryptedPayload?.()]);
function validateSearch(search) {
    if (search === undefined || search === null) return;
    if (!object(search) || !object(search.config) || !object(search.keyMap)
        || (search.config.searchProviders !== undefined && !Array.isArray(search.config.searchProviders))
        || (search.config.networkDefaults !== undefined && !object(search.config.networkDefaults))
        || Object.entries(search.keyMap).some(([id,key]) => invalidId(id) || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)
            || id.startsWith('rehab_builtin_') || typeof key !== 'string' || !key.trim() || key.length > 4096)) throw Error('bad-cipher');
    const ids = new Set();
    for (const item of search.config.searchProviders || []) {
        if (!object(item) || invalidId(item.id) || ids.has(item.id)) throw Error('bad-cipher');
        ids.add(item.id);
    }
}

async function prepare(ai,password,host,expected) {
    const data = host.data;
    if (!password) return { ok: false, reason: 'missing-password' };
    if (!host.crypto?.subtle) return { ok: false, reason: 'insecure' };
    if (data._dbWriteBlocked) return { ok: false, reason: 'stale' };
    const base = proof(ai,host), db = data.db;
    const selected = await currentRestoreAiCipher(host);
    if (expected && !sameRestoreAiCipher(expected, selected)) return { ok: false, reason: 'cipher-changed' };
    if (!selected) return { ok: false, reason: 'missing-cipher' };
    if (data._dbWriteBlocked || db !== data.db || base !== proof(ai,host)) return { ok: false, reason: 'stale' };
    let cfg;
    try {
        cfg = JSON.parse(await ai.decryptData(selected.cipher,password));
        const ids = new Set();
        if (!Array.isArray(cfg?.profiles) || cfg.profiles.some(p => {
            if (invalidId(p?.id) || ids.has(p.id)
                || ['name','provider','baseUrl','model','extraVisionKeywords','apiKey'].some(k=>p[k]!=null&&typeof p[k]!=='string')) return true;
            ids.add(p.id); return false;
        }) || (cfg.models != null && (!Array.isArray(cfg.models)||cfg.models.some(m=>typeof m?.id!=='string')))
            || (cfg.taskRoutes != null && !object(cfg.taskRoutes))
            || (cfg.modelCandidates != null && !object(cfg.modelCandidates))
            || (cfg.discoverySnapshots != null && !object(cfg.discoverySnapshots))) return {ok:false,reason:'bad-cipher'};
        validateSearch(cfg.search);
    } catch { return {ok:false,reason:'bad-cipher'}; }
    const latest = await currentRestoreAiCipher(host);
    if (!sameRestoreAiCipher(selected,latest)) return {ok:false,reason:'cipher-changed'};
    if (data._dbWriteBlocked || db !== data.db || base !== proof(ai,host)) return {ok:false,reason:'stale'};
    let voice;
    try { voice = mergeEncryptedVoice(db?.voice,cfg.voice); }
    catch(error) { return {ok:false,reason:error.message==='voice-conflict'?'voice-conflict':'voice-invalid'}; }
    if (cfg.search && !host.searchStore?.importEncryptedPayload) return {ok:false,reason:'storage'};
    return {ok:true,selected,base,db,cfg,voice};
}

/** @param {any} ai @param {string} password @param {any} host @param {any} expected */
export async function previewEncryptedAi(ai,password,host=window,expected=null) {
    if (ai._encryptedImportBusy) return {ok:false,reason:'busy'};
    ai._encryptedImportBusy=true;
    try {
        const result=await prepare(ai,password,host,expected);
        if (!result.ok) return result;
        const token={};
        previews.set(token,result);
        return {ok:true,token,profiles:result.cfg.profiles.length,
            searchProviders:result.cfg.search?.config?.searchProviders?.length ?? null,
            voiceEngines:result.cfg.voice === undefined ? null : result.voice?.count || 0};
    } catch {return {ok:false,reason:'storage'};}
    finally {ai._encryptedImportBusy=false;}
}

// Used only after explicit confirmation in Profile. Existing AI stores
// remain the durable owners of profiles, keys, routes and derived caches.
/** @param {any} ai @param {string} password @param {any} host @param {any} expected @param {object|null} previewToken */
export async function restoreEncryptedAi(ai,password,host=window,expected=null,previewToken=null) {
    if (ai._encryptedImportBusy) return {ok:false,reason:'busy'};
    ai._encryptedImportBusy=true;
    const data=host.data;
    let catalogCommitted=false, searchStarted=false;
    try {
        const preview=previewToken && previews.get(previewToken);
        if (previewToken) previews.delete(previewToken); // single use
        if (previewToken && !preview) return {ok:false,reason:'stale'};
        if (preview && (preview.db!==data.db || preview.base!==proof(ai,host))) return {ok:false,reason:'stale'};
        const result=preview || await prepare(ai,password,host,expected);
        if (!result.ok) return result;
        if (preview) {
            const latest=await currentRestoreAiCipher(host);
            if (!sameRestoreAiCipher(preview.selected,latest) || (expected&&!sameRestoreAiCipher(expected,latest))) return {ok:false,reason:'cipher-changed'};
            if (data._dbWriteBlocked || preview.db!==data.db || preview.base!==proof(ai,host)) return {ok:false,reason:'stale'};
        }
        const {cfg,voice,base,db}=result;
        const profiles=cfg.profiles.map((p,index)=>({
            id:p.id,name:p.name,provider:p.provider,baseUrl:p.baseUrl,model:p.model,
            extraVisionKeywords:p.extraVisionKeywords||'',enabled:p.enabled!==false,
            archived:p.archived===true,sortOrder:p.sortOrder??p.order??index
        }));
        const next={...ai.cfg,profiles,activeProfileId:profiles.find(p=>p.id===cfg.activeProfileId)?.id||profiles[0]?.id||'',
            taskRoutes:cfg.taskRoutes||ai.cfg.taskRoutes||{},requestTimeoutMs:ai.normalizeRequestTimeoutMs(cfg.requestTimeoutMs||ai.cfg.requestTimeoutMs)};
        const keys=Object.fromEntries(cfg.profiles.filter(p=>p.apiKey).map(p=>[p.id,p.apiKey]));
        const candidates=cfg.modelCandidates||cfg.discoverySnapshots||ai.modelCandidates||{};
        const voiceBefore=db?.voice,voiceProof=JSON.stringify(voiceBefore);
        await ai.commitModelCatalog(cfg.models||ai.models,{strict:true,aux:{cfg:next,keys,candidates},validate(){
            if(data._dbWriteBlocked||data.db!==db||base!==proof(ai,host))throw Error('stale');
        }});
        catalogCommitted=true;
        if (data._dbWriteBlocked||data.db!==db||JSON.stringify(db.voice)!==voiceProof) return {ok:false,reason:'partial-storage'};
        if(cfg.search) { searchStarted=true; await host.searchStore.importEncryptedPayload(cfg.search,false); }
        // Keep the non-secret mirror current without scheduling cloud writes.
        ai.syncToDataDb();
        if(voice.changed){
            if(data._dbWriteBlocked||db!==data.db||JSON.stringify(db.voice)!==voiceProof)return {ok:false,reason:'partial-storage'};
            db.voice=voice.voice;
            const voiceAfterProof=JSON.stringify(voice.voice);
            try {
                data.save({render:false,sync:false});
                await data.flush({sync:false});
            } catch {
                // Roll back only our own undrifted assignment; a later user
                // edit must not be overwritten by recovery from a failed write.
                if(!data._dbWriteBlocked&&data.db===db&&db.voice===voice.voice&&JSON.stringify(db.voice)===voiceAfterProof){
                    try { if(voiceBefore===undefined)delete db.voice;else db.voice=voiceBefore;
                        data.save({render:false,sync:false});await data.flush({sync:false}); } catch {}
                }
                return {ok:false,reason:'partial-storage'};
            }
        }
        ai.syncUI();
        return {ok:true,profiles:profiles.length,voiceEngines:cfg.voice===undefined?null:voice.count,
            searchProviders:cfg.search?.config?.searchProviders?.length??null};
    } catch {return {ok:false,reason:catalogCommitted||searchStarted?'partial-storage':'storage'};}
    finally {ai._encryptedImportBusy=false;}
}
