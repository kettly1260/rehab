import { canonicalMigrationSnapshot } from './legacy-migration-native.js';

const message = '本机存储已迁移或被其他页面更新。未提交草稿仍在，请保留草稿，刷新核对后重新操作。';
function knownAuthority(ls,options) {
    if(Number(ls.getItem(options.storageVersionKey)||0)>=Number(options.targetVersion||2)||ls.getItem('rehab:local-restore-generation'))return true;
    const prefix=options.storageVersionKey+':migration-pending:';
    for(let i=0;i<ls.length;i++)if(ls.key(i)?.startsWith(prefix))return true;
    return false;
}
function block(store,previous,host) {
    if(store._storage===previous){
        store._dbDirty=true;
        store._storage={...previous,snapshotCas:true,blocked:true,flushSync(){},async write(){throw new Error(message);}};
    }
    host.toast?.show?.(message,'warn');
    return {ok:false,reason:message};
}

export async function runStorageMigration(store,options,host,ls) {
    if(store._storageMigrationPromise)return store._storageMigrationPromise;
    if(store._dbDirty||store._persisting){
        store._storageMigrationScheduled=false;
        store.scheduleDeferredStorageMigration?.(options);
        return {ok:true,deferred:true,reason:''};
    }
    const previous=store._storage;
    const ownMirror=()=>previous?.localProof===ls.getItem(options.dbKey);
    const perform=async()=>{
        if(host.loadAppScript)await Promise.all(['storage/idb-collections','storage/idb-advice-collections'].map(name=>host.loadAppScript(name)));
        if(store._storage!==previous)return block(store,previous,host);
        // Before authority changes, persist only this page's normalized working
        // snapshot (including a genuine first-run default), never an unrelated
        // localStorage value written since this adapter's trusted boot/read.
        if(!knownAuthority(ls,options)){
            if(!ownMirror())return block(store,previous,host);
            const local=previous.read(options.dbKey);
            if(canonicalMigrationSnapshot(local)!==canonicalMigrationSnapshot(store.db)){
                if(!previous.flushSync(options.dbKey,store.db))return {ok:false,reason:'本机初始数据尚未保存，未迁移'};
            }
        }
        const migrationAdapter=host.storageMigrate.createLocalAdapter(options);
        const run=()=>host.storageMigrate.migrateLocalToIdb({...options,verifyLocalSource:raw=>previous.localProof===raw},migrationAdapter);
        host.errorBus?.event?.('storage.migration','start:deferred',{targetVersion:Number(options.targetVersion||2)});
        const migration=host.navigator?.locks?.request?await host.navigator.locks.request('rehab:storage-migrate:'+options.dbKey,run):await run();
        host.errorBus?.event?.('storage.migration',migration.ok?'success:deferred':'failed:deferred',{targetVersion:Number(options.targetVersion||2),reason:migration.reason||''});
        if(!migration.ok&&!migration.authority){
            if(knownAuthority(ls,options))return block(store,previous,host);
            return migration; // confirmed no native authority: local flush may resume
        }
        const next=host.storageMigrate.createIdbAdapter(options);
        let durable;
        try{durable=await next.read(store.DB_KEY,{nativeOnly:true});}
        catch{return block(store,previous,host);}
        const actual=canonicalMigrationSnapshot(durable), working=canonicalMigrationSnapshot(store.db);
        const ownStage=migration.proof!=null&&migration.proof===actual&&ownMirror();
        if(store._storage!==previous||(!ownStage&&actual!==working))return block(store,previous,host);
        // Only the verified own migration may carry same-page edits made while
        // the native commit was pending. Waiting flushes now use exact CAS;
        // a foreign publication can only adopt a byte-equivalent working set.
        store._storage=next;store._storageMode='idb';
        if(actual!==working||store._dbDirty){
            store._dbDirty=true;
            store.schedulePersist?.();
        }
        if(!migration.ok)host.toast?.show?.('数据库已迁移，版本标记待修复；请保留本地备份。','warn');
        return migration;
    };
    // A flush waiting on this promise must recheck locks/authority afterwards,
    // before acknowledging any local or native save.
    const pending=perform().catch(error=>{
        if(knownAuthority(ls,options))return block(store,previous,host);
        return {ok:false,reason:error?.message||'本机迁移失败'};
    });
    store._storageMigrationPromise=pending;
    try{return await pending;}
    finally{if(store._storageMigrationPromise===pending)store._storageMigrationPromise=null;}
}
