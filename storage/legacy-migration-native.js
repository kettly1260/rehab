// One-time migration publication. All durable collections, legacy fallback
// copies, cfg and revision commit in one native transaction or not at all.
import { newRevision, revisionKey } from './working-revision.js';

const stores = ['kv', 'history', 'ai_messages'];
const conflict = () => new Error('本机迁移源或已有数据库已变更，未覆盖原数据。');
const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const order = rows => [...rows].sort((a,b) => String(a.id).localeCompare(String(b.id)));
const equal = (a,b) => canonical(a) === canonical(b);
const sameRows = (a,b) => Array.isArray(a) && Array.isArray(b) && equal(order(a),order(b));
export function canonicalMigrationSnapshot(db) {
    if (!db) return canonical(db);
    return canonical({ ...db, ...(Array.isArray(db.history) ? { history: order(db.history) } : {}),
        ...(Array.isArray(db.health?.aiAdviceChat) ? { health: { ...db.health, aiAdviceChat: order(db.health.aiAdviceChat) } } : {}) });
}
function done(tx) {
    return new Promise((resolve,reject) => {
        tx.oncomplete = () => resolve(undefined);
        tx.onabort = () => reject(tx.error || new Error('本机迁移事务已回滚'));
    });
}
function abort(tx) {
    try { tx.abort(); } catch (error) { if (error?.name !== 'InvalidStateError') throw error; }
}
function read(tx,key,cfgKey) {
    const kv=tx.objectStore('kv');
    return { root:kv.get(key), stamp:kv.get(revisionKey(key)), marker:kv.get(key+':backup-recovery-v1'), pointer:kv.get('__rehabLocalRestoreNext'),
        legacyHistory:kv.get(key+':history'),legacyAdvice:kv.get(key+':advice'),rawBackup:kv.get(key+':legacy-full-raw'),cfg:cfgKey?kv.get(cfgKey):null,
        history:tx.objectStore('history').getAll(),advice:tx.objectStore('ai_messages').getAll() };
}
function vals(requests) { return Object.fromEntries(Object.entries(requests).map(([key,req])=>[key,req?.result])); }
function knownPrior(old, split, cfg) {
    if (!split) return old.root == null && !old.history.length && !old.advice.length && !old.legacyHistory?.length && !old.legacyAdvice?.length && (old.cfg==null || equal(old.cfg,cfg));
    // A prior unmarked partial migration is admissible only if every nonempty
    // existing collection is exactly the same source, not a largest-list merge.
    if (old.root != null && !equal(old.root,split.meta)) return false;
    if (old.cfg != null && !equal(old.cfg,cfg)) return false;
    for (const [value,expected] of [[old.history,split.history],[old.advice,split.advice],[old.legacyHistory,split.history],[old.legacyAdvice,split.advice]]) {
        if (value != null && (!Array.isArray(value) || (value.length && !sameRows(value,expected)))) return false;
    }
    return true;
}
function normalizeMissingIds(rows,prefix,fallbackTs) {
    const used=new Set();
    for(const row of rows){
        if(!row||typeof row!=='object'||Array.isArray(row))throw conflict();
        if(!row.id)continue;
        if(!((typeof row.id==='string')||(typeof row.id==='number'&&Number.isFinite(row.id)))||used.has(row.id))throw conflict();
        used.add(row.id);
    }
    return rows.map((row,index)=>{
        if(row.id)return row;
        let id=prefix+'-legacy-'+(index+1),suffix=0;
        while(used.has(id))id=prefix+'-legacy-'+(index+1)+'-'+(++suffix);
        used.add(id);
        const ts=Number(row.updatedAt||0);
        return {...row,id,updatedAt:Number.isFinite(ts)&&ts>0?ts:fallbackTs,deleted:!!row.deleted};
    });
}

export async function commitLegacyMigration(storage,{key,cfgKey,split,cfg,verifySource,rawBackup}) {
    let db;
    try { db=await storage.open(); } catch(error) { throw Object.assign(error,{noCommit:true}); }
    if (db.name!=='rehab_pro_storage') return {authority:true,own:false};
    let tx;
    try { tx=db.transaction(stores,'readwrite'); } catch(error) { throw Object.assign(error,{noCommit:true}); }
    const completed=done(tx), requests=read(tx,key,cfgKey), kv=tx.objectStore('kv');
    /** @type {any} */ let result;
    let failure;
    const check=()=>{
        if(result||failure||Object.values(requests).some(req=>req?.readyState==='pending'))return;
        try{
            const old=vals(requests);
            if(old.stamp!=null||old.pointer!==undefined||old.marker!=null||old.root?.__backupRecoveryRevision!==undefined){result={authority:true,own:false};return;}
            if(!verifySource())throw conflict();
            if(!knownPrior(old,split,cfg)||(rawBackup!=null&&old.rawBackup!=null&&old.rawBackup!==rawBackup))throw Object.assign(conflict(),{unknownAuthority:true});
            if(split){
                const ts=Number(split.meta.lastModified)||Date.now();
                split={...split,history:normalizeMissingIds(split.history,'history',ts),advice:normalizeMissingIds(split.advice,'advice',ts)};
            }
            const stamp=split?newRevision():null;
            if(split){
                kv.put(split.meta,key);kv.put(stamp,revisionKey(key));
                // Keep old readers' fallback arrays; new readers use native.
                kv.put(split.history,key+':history');kv.put(split.advice,key+':advice');
                const history=tx.objectStore('history'),advice=tx.objectStore('ai_messages');
                history.clear();advice.clear();
                for(const row of split.history)history.put(row);
                for(const row of split.advice)advice.put(row);
            }
            if(cfgKey&&cfg!=null)kv.put(cfg,cfgKey);
            if(rawBackup!=null&&old.rawBackup==null)kv.put(rawBackup,key+':legacy-full-raw');
            result={authority:true,own:true,stamp};
        }catch(error){failure=error;abort(tx);}
    };
    for(const req of Object.values(requests))if(req)req.onsuccess=check;
    try{await completed;}catch(error){throw Object.assign(failure||error,{noCommit:true});}
    if(!result)throw Object.assign(failure||conflict(),{noCommit:true});
    if(!result.own)return result;
    // A successful transaction is authoritative even if this subsequent
    // readback fails. Never allow a writable local fallback in that case.
    try{
        const verify=db.transaction(stores,'readonly'),complete=done(verify),requests=read(verify,key,cfgKey);
        await complete;
        const old=vals(requests);
        if(old.pointer!==undefined||old.marker!=null||old.stamp!== (result.stamp??undefined)||
            (split&&(!equal(old.root,split.meta)||!sameRows(old.history,split.history)||!sameRows(old.advice,split.advice)||!sameRows(old.legacyHistory,split.history)||!sameRows(old.legacyAdvice,split.advice)))||
            (cfgKey&&cfg!=null&&!equal(old.cfg,cfg))||(rawBackup!=null&&old.rawBackup!==rawBackup))return {authority:true,own:false,unverified:true};
        return { ...result, proof: split ? canonicalMigrationSnapshot({ ...split.meta, history:split.history, health:{...split.meta.health,aiAdviceChat:split.advice} }) : null };
    }catch{return {authority:true,own:false,unverified:true};}
}
