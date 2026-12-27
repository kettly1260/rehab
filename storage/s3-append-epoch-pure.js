// Explicit immutable epoch cutover. No old objects are removed or overwritten.
// Stale writers are detected; prior epoch changes block new epoch publication
// rather than being silently imported or acknowledged.
import {APPEND_PREFIX,CHECKPOINT_PREFIX,APPEND_SCHEMA,buildAppendCommit,readAppendHistory,listAppendKeys,revisionMap,captureOperations,executeAppendSync} from './s3-append-protocol-pure.js';
const DIGEST=/^[a-f0-9]{64}$/;
const fail=message=>{throw Error(message);};
const hash=async(text,crypto)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ids=rows=>rows.map(key=>key.slice(APPEND_PREFIX.length,-5));
const keyList=rows=>Array.isArray(rows)&&rows.length>0&&rows.length<=4096&&rows.every(id=>typeof id==='string'&&DIGEST.test(id))&&same(rows,[...new Set(rows)].sort());
const tokenFor=(scope,epoch,commits,crypto)=>hash(JSON.stringify([scope,epoch,commits]),crypto);
const epochOf=receipt=>receipt?.epoch||'root';
const schema='rehab-append-checkpoint-v1';
const MAX_EPOCHS=64;
async function registryIds(transport){
    const keys=new Set(),tokens=new Set();let token='';
    do{
        const page=await transport.listCheckpoints(token);
        for(const key of page.keys){
            const id=key.slice(CHECKPOINT_PREFIX.length,-5);
            if(!DIGEST.test(id)||key!==CHECKPOINT_PREFIX+id+'.json'||keys.has(id))fail('检查点列表无效或分页重复');
            keys.add(id);
        }
        token=page.nextToken;
        if(keys.size>MAX_EPOCHS||tokens.size>MAX_EPOCHS||tokens.has(token))fail('检查点列表超过安全上限');
        if(token)tokens.add(token);
    }while(token);
    return [...keys].sort();
}
async function descriptor(transport,id,crypto){
    const text=await transport.getCheckpoint(id);
    if(await hash(text,crypto)!==id)fail('检查点摘要不一致');
    const value=JSON.parse(text);
    if(value.schema!==schema||!(value.parent==='root'||DIGEST.test(value.parent))||!keyList(value.covered)||
        !keyList(value.tips)||value.tips.some(t=>!value.covered.includes(t))||!DIGEST.test(value.genesis))
        fail('检查点描述无效');
    return {...value,id};
}
/** @param {any} transport */
export async function discoverEpochs(transport,crypto=globalThis.crypto){
    const all=await registryIds(transport),entries=await Promise.all(all.map(id=>descriptor(transport,id,crypto)));
    const chain=[];let current='root';
    while(true){
        const children=entries.filter(e=>e.parent===current);
        if(children.length>1)fail('检测到并发分代，请保留全部记录并人工审阅');
        if(!children.length)break;
        if(chain.some(e=>e.id===children[0].id))fail('检查点循环');
        chain.push(children[0]);current=children[0].id;
    }
    if(chain.length!==entries.length)fail('检查点历史缺少父分代');
    // Full list of every sealed prefix. A late old writer or missing object
    // never masquerades as a successful new-epoch sync.
    for(const entry of chain){
        const old=ids(await listAppendKeys(transport.forEpoch(entry.parent)));
        if(!same(old,entry.covered))fail('历史分代在切换后发生变化或缺件；已停止同步，原始记录保留');
    }
    return {chain,current,ids:all};
}
async function genesis(snapshot,scope,parent,crypto){
    const ops=Object.keys(snapshot.entities).sort().flatMap(entity=>snapshot.entities[entity].map(record=>({
        entity,intent:record.deleted?'delete':'edit',record
    })));
    if(!ops.length)fail('空白空间不需要分代');
    return buildAppendCommit([],ops,crypto,await tokenFor(schema,parent,snapshot.commits,crypto));
}
async function verifyChain(transport,state,scope,knownEpoch,crypto,cacheFor){
    // Known epoch comes only from the native CAS receipt. New joiners replay
    // the sealed history once; thereafter only exact object presence checks.
    const start=knownEpoch==='root'?0:state.chain.findIndex(e=>e.id===knownEpoch)+1;
    if(knownEpoch!=='root'&&start===0)fail('本机确认的分代不存在');
    for(const entry of state.chain.slice(start)){
        const old=await readAppendHistory(transport.forEpoch(entry.parent),crypto,cacheFor(entry.parent));
        if(entry.parent!=='root'&&!same(old.roots,[state.chain.find(row=>row.id===entry.parent)?.genesis]))fail('封存分代存在未知根');
        if(old.conflicts.length||!same(old.commits,entry.covered)||!same(old.tips,entry.tips))
            fail('检查点未覆盖完整、无冲突的历史');
        const expected=await genesis(old,scope,entry.parent,crypto);
        if(expected.id!==entry.genesis)fail('检查点投影与已验证历史不符');
        const actual=await transport.forEpoch(entry.id).get(expected.key);
        if(actual!==expected.text)fail('检查点基线内容不一致');
    }
}
function checkRoots(state,snapshot){
    if(state.current==='root')return;
    const entry=state.chain.at(-1);
    if(!same(snapshot.roots,[entry.genesis]))fail('当前分代含未知根提交或缺少检查点');
}
async function receiptFor(remote,scope,epoch,crypto){
    return {schema:APPEND_SCHEMA,scope,epoch,tips:remote.tips,commits:remote.commits,tombstones:remote.tombstones,
        revisions:await revisionMap(remote.entities,crypto),usage:{commits:remote.commits.length,bytes:remote.totalBytes,maxCommits:4096,maxBytes:64*1024*1024}};
}
/** @param {any} options */
export async function executeAppendEpoch({mode,capture,commitLocal,assertCurrent,transport,scope,seedApproved=false,review,cryptoApi=globalThis.crypto,cacheFor=()=>undefined}){
    const captured=await capture();
    if(!captured?.complete)fail('本机完整数据库未就绪');
    const known=epochOf(captured.receipt),state=await discoverEpochs(transport,cryptoApi);
    const changes=await captureOperations(captured,scope,cryptoApi);
    const currentTransport=transport.forEpoch(state.current),cache=cacheFor(state.current);
    const assertUnchanged=async()=>{
        const next=await discoverEpochs(transport,cryptoApi);
        if(!same(next.ids,state.ids))fail('同步期间分代发生变化，请重新审阅');
        assertCurrent(captured);
    };
    const checkedRemote=async()=>{
        const remote=await readAppendHistory(currentTransport,cryptoApi,cache);checkRoots(state,remote);return remote;
    };
    const oldCoverage=known==='root'?state.chain.find(e=>e.parent==='root')?.covered:state.chain.find(e=>e.parent===known)?.covered;
    if(known!==state.current&&captured.receipt&&(!oldCoverage||captured.receipt.commits.some(id=>!oldCoverage.includes(id))))
        fail('本机先前确认的历史不在检查点覆盖范围，必须人工核对');
    const isJoin=mode==='checkpoint-join',isInspect=mode==='checkpoint-inspect',isCreate=mode==='checkpoint-create';
    if(!isJoin&&!isInspect&&known!==state.current)fail('已有新的同步分代，请先审阅并加入检查点；旧分代禁止写入');
    if(isJoin||isInspect||isCreate){
        if(changes.length)fail('本机有未上传修改，不能迁移或加入检查点');
        await verifyChain(transport,state,scope,captured.receipt?known:'root',cryptoApi,cacheFor);
        const remote=await checkedRemote();
        if(remote.conflicts.length)fail('云端仍有未审阅冲突，不能迁移检查点');
        const token=await tokenFor(scope,state.current,remote.commits,cryptoApi);
        if(isInspect)return {ok:true,token,epoch:state.current,knownEpoch:known,commits:remote.commits.length,canCreate:known===state.current&&Boolean(captured.receipt)&&same(captured.receipt.commits,remote.commits),canJoin:known!==state.current||!captured.receipt};
        if(review?.token!==token||review?.approved!==true)fail('必须明确确认当前检查点审阅结果');
        if(isJoin){
            if(known===state.current&&captured.receipt)fail('本机已加入当前分代');
            await assertUnchanged();
            return apply(remote,state.current);
        }
        if(!captured.receipt||known!==state.current||!same(captured.receipt.commits,remote.commits))fail('请先拉取完整当前历史再创建检查点');
        if(state.chain.length>=MAX_EPOCHS)fail('分代数已达安全上限');
        const base=await genesis(remote,scope,state.current,cryptoApi);
        const body=JSON.stringify({schema,parent:state.current,covered:remote.commits,tips:remote.tips,genesis:base.id});
        const id=await hash(body,cryptoApi);
        await assertUnchanged();
        // Write private immutable genesis first; unpublished orphan is inert.
        await transport.forEpoch(id).put(base);
        if(!same(ids(await listAppendKeys(currentTransport)),remote.commits))fail('云端历史变化，请重新审阅检查点');
        await assertUnchanged();
        await transport.putCheckpoint(id,body);
        const after=await discoverEpochs(transport,cryptoApi);
        if(after.current!==id)fail('检查点发布竞争，原始提交保留');
        assertCurrent(captured);
        const next=await readAppendHistory(transport.forEpoch(id),cryptoApi,cacheFor(id));checkRoots(after,next);
        return apply(next,id);
    }
    // Before the first operation in an epoch, trust only an exact native
    // receipt, or the unsealed root. A new device must explicitly join.
    await assertUnchanged();
    const guarded={
        listPage:token=>currentTransport.listPage(token),
        get:key=>currentTransport.get(key),
        put:async(commit)=>{await assertUnchanged();await currentTransport.put(commit);await assertUnchanged();}
    };
    const guardedCommit=async(c,result)=>{
        await assertUnchanged();
        if(state.current!=='root'){
            const checked=await checkedRemote();
            if(!same(checked.commits,result.receipt.commits))fail('分代数据已变化，请重新同步');
        }
        return commitLocal(c,result);
    };
    return executeAppendSync({mode,scope,seedApproved,review,cryptoApi,verifiedCache:cache,epoch:state.current,
        capture:async()=>captured,assertCurrent,commitLocal:guardedCommit,transport:guarded,validateRemote:remote=>checkRoots(state,remote)});
    async function apply(remote,epoch){
        const receipt=await receiptFor(remote,scope,epoch,cryptoApi);
        assertCurrent(captured);
        if(await commitLocal(captured,{entities:remote.entities,receipt})!==true)fail('本机分代回执未确认');
        return {ok:true,receipt};
    }
}
