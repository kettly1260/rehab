// Local cache is an optimization, never cloud authority. Scope is a digest
// supplied by the native adapter, not a URL or credential. Every byte read
// must still pass content-address verification and LIST presence checks.
export function createAppendVerifiedCache(scope,{idb=globalThis.indexedDB,maxBytes=64*1024*1024,maxEntries=4096}={}){
    if(!scope||typeof scope!=='string'||scope.length>128)throw Error('追加缓存范围无效');
    let connection;
    function db(){
        if(!connection)connection=new Promise((resolve,reject)=>{
            const open=idb.open('rehab-append-verified-cache',1);
            open.onupgradeneeded=()=>{
                open.result.createObjectStore('bytes',{keyPath:'id'});
                open.result.createObjectStore('meta',{keyPath:'id'});
            };
            open.onsuccess=()=>resolve(open.result);
            open.onerror=()=>reject(open.error);
            open.onblocked=()=>reject(Error('缓存数据库被阻塞'));
        });
        return connection;
    }
    const identity=key=>scope+':'+key;
    async function get(key){
        try{
            const handle=await db();
            return await new Promise((resolve,reject)=>{
                const tx=handle.transaction(['bytes'],'readonly'),req=tx.objectStore('bytes').get(identity(key));
                req.onsuccess=()=>resolve(req.result?.text);
                req.onerror=()=>reject(req.error);
            });
        }catch{return undefined;}
    }
    async function put(key,text){
        const size=new TextEncoder().encode(text).length;
        if(size>maxBytes||size<1)return;
        try{
            const handle=await db();
            await new Promise((resolve,reject)=>{
                // Single transaction updates payload+metadata and bounds ALL
                // scopes together; never materialize old record bodies here.
                const tx=handle.transaction(['bytes','meta'],'readwrite');
                const bytes=tx.objectStore('bytes'),meta=tx.objectStore('meta');
                const req=meta.getAll(),id=identity(key);
                req.onsuccess=()=>{
                    const entries=req.result.filter(row=>row.id!==id).sort((a,b)=>a.savedAt-b.savedAt);
                    let total=entries.reduce((sum,row)=>sum+Number(row.size||0),size);
                    while(entries.length+1>maxEntries||total>maxBytes){
                        const victim=entries.shift();
                        total-=Number(victim.size||0);bytes.delete(victim.id);meta.delete(victim.id);
                    }
                    bytes.put({id,text});
                    meta.put({id,size,savedAt:Date.now()});
                };
                tx.oncomplete=()=>resolve(undefined);
                tx.onabort=()=>reject(tx.error);
                tx.onerror=()=>reject(tx.error);
            });
        }catch{} // Cache failure cannot turn a verified cloud operation into failure.
    }
    async function close(){try{(await db()).close();}catch{}connection=undefined;}
    return {get,put,close};
}
