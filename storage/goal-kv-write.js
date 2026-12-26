// Explicit ordinary goal draft command. Never treat empty split rows as a write.
import { assertWorkingRevision, revisionKey, staleWorkingSnapshot } from './working-revision.js';

import { applyGoalMetadata, buildGoalMetadata, goalScopeMismatch } from './goal-emergency-codec.js';
export { buildGoalMetadata, goalScopeMismatch } from './goal-emergency-codec.js';
export const goalScopeSuperseded = () => Object.assign(new Error('本页目标草稿已更新，请保留最新草稿后重试。'), { code: 'GOAL_SCOPE_SUPERSEDED' });

/** @param {any} storage @param {string} key @param {any} meta @param {any} command @param {{expectedRevision:any,nextRevision:string}} options */
export async function writeOrdinaryGoal(storage, key, meta, command, { expectedRevision, nextRevision }) {
    if (!expectedRevision?.stamp || !nextRevision) throw goalScopeMismatch();
    const db = await storage.open();
    if (db.name !== 'rehab_pro_storage' || storage.isLocalRestoreGeneration) throw staleWorkingSnapshot();
    const tx = db.transaction('kv', 'readwrite'), kv = tx.objectStore('kv');
    const completed = new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve(undefined);
        tx.onabort = () => reject(tx.error || new Error('目标草稿事务已回滚'));
    });
    const root = kv.get(key), stamp = kv.get(revisionKey(key)), next = kv.get('__rehabLocalRestoreNext'),
        marker = kv.get(key + ':backup-recovery-v1'), ready = kv.get('__rehabLocalRestoreReady');
    const requests = [root, stamp, next, marker, ready];
    let handled = false, failure;
    const check = () => {
        if (handled || requests.some(req => req.readyState !== 'done')) return;
        handled = true;
        try {
            if (!root.result || next.result !== undefined || marker.result != null || ready.result !== undefined ||
                root.result.__backupRecoveryRevision !== undefined) throw staleWorkingSnapshot();
            assertWorkingRevision(expectedRevision, stamp.result, root.result);
            const updated = buildGoalMetadata(root.result, meta, command);
            kv.put(updated, key);
            kv.put(nextRevision, revisionKey(key));
        } catch (error) {
            failure = error;
            try { tx.abort(); } catch (abortError) { if (abortError?.name !== 'InvalidStateError') throw abortError; }
        }
    };
    for (const request of requests) request.onsuccess = check;
    try { await completed; } catch (error) { throw failure || error; }
    if (failure || !handled) throw failure || goalScopeMismatch();
}


// Invoked inside the existing adapter queue after lazy import. A newer
// synchronous emergency slot must never be replaced with this older pass.
/** @param {any} manager @param {any} adapter @param {string} key @param {string} dbKey @param {any} value @param {any} meta @param {any} intent @param {string} generation @param {any} host */
export function commitGoal(manager, adapter, key, dbKey, value, meta, intent, generation, host) {
    if (key !== dbKey || !manager.expected().stamp) throw goalScopeMismatch();
    if (value.lastModified !== meta.lastModified || host.data &&
        (host.data._storage !== adapter || host.data.db !== value)) throw goalScopeSuperseded();
    return manager.commit(meta, generation, options => writeOrdinaryGoal(host.storageIdb, key, meta, intent, options), true, intent);
}


// Explicitly selected emergency slot. Never write/remove the other writer's
// slot or replace any native collection; recover against actual KV CAS.
/** @param {any} manager @param {any} host @param {string} key @param {string} generation @param {any} root @param {any} selected */
export function recoverGoal(manager,host,key,generation,root,selected){
    return manager.serialize(()=>{
        if(host.localStorage.getItem(selected.slotKey)!==selected.raw)throw goalScopeSuperseded();
        const meta=applyGoalMetadata(root,selected,selected.command);
        return manager.commit(meta,generation,options=>writeOrdinaryGoal(host.storageIdb,key,meta,selected.command,options),false);
    });
}
