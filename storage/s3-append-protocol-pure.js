// Opt-in protocol core for S3 servers without conditional writes. Not wired to
// legacy Sol-v2 routes: no shared manifest, no delete/overwrite/compact API.
import {readCoachTitle, withoutCoachTitle, mergeCoachTitle} from './coach-title-metadata.js';
import {safeSyncValue,isAppendSettingId,validateExcludedSettings,validateAppendSettingRow,assertEncryptedSyncState} from './sync-field-policy-pure.js';
export const APPEND_PREFIX = 'rehab/sync-v3/commits/';
export const CHECKPOINT_PREFIX='rehab/sync-v3/checkpoints/';
const epochPrefix=epoch=>epoch==='root'?APPEND_PREFIX:'rehab/sync-v3/epochs/'+epoch+'/commits/';
export const APPEND_SCHEMA = 'rehab-append-v1';
const DIGEST = /^[a-f0-9]{64}$/;
const RANDOM = /^[a-f0-9]{32}$/;
const ENTITY = new Set(['actions','routines','history','dailyPlans','workoutDrafts','progressionChains','prescriptionActions','weights','foodLogs','exerciseLogs','dailyActivity','reports','rehabWeekly','bodyGoalDrafts','healthProfile','aiAdviceChat','aiInsightCache','aiCipher','planAdjustments','foodAliasGroups','settings']);
const MAX_COMMIT_BYTES = 16 * 1024 * 1024;
const MAX_COMMITS = 4096;
const MAX_HISTORY_BYTES=64*1024*1024;
const MAX_RECORDS = 40000;
const str = new TextEncoder();
const hex = buffer => Array.from(new Uint8Array(buffer), v => v.toString(16).padStart(2,'0')).join('');
const fail = message => { throw new Error(message); };
const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
async function digest(value, cryptoApi) {
    return hex(await cryptoApi.subtle.digest('SHA-256', typeof value === 'string' ? str.encode(value) : value));
}
function idKey(id) {
    if (!DIGEST.test(id)) fail('无效的提交标识');
    return APPEND_PREFIX + id + '.json';
}
function keyId(key) {
    const id = String(key).slice(APPEND_PREFIX.length,-5);
    if (key !== idKey(id)) fail('云端路径不在追加同步空间内');
    return id;
}
function validateTx(tx) {
    if (!isObject(tx) || tx.schema !== APPEND_SCHEMA || !RANDOM.test(tx.nonce)
        || !Array.isArray(tx.parents) || tx.parents.length > MAX_COMMITS
        || tx.parents.some(p => !DIGEST.test(p)) || new Set(tx.parents).size !== tx.parents.length
        || !Array.isArray(tx.operations) || !tx.operations.length || tx.operations.length > MAX_RECORDS) fail('追加提交协议无效');
    const seen = new Set();
    for (const op of tx.operations) {
        if (!isObject(op) || !ENTITY.has(op.entity) || !isObject(op.record)
            || typeof op.record.id !== 'string' || !op.record.id || op.record.id.length > 1024
            || !['edit','delete','restore'].includes(op.intent)
            || (op.intent === 'delete' ? op.record.deleted !== true : op.record.deleted === true)
            || (op.intent === 'restore' && (op.record.deleted !== false || !Array.isArray(op.restores)
                || !op.restores.length || op.restores.some(id => !DIGEST.test(id))))
            || (op.intent !== 'restore' && op.restores !== undefined)) fail('追加记录操作格式无效');
        // Validate every historical operation before any cache admission,
        // replay, immutable write, resolution or checkpoint compaction.
        if(op.entity==='settings'){
            if(!isAppendSettingId(op.record.id))fail('云端配置字段未授权');
            if(!op.record.deleted&&!Object.hasOwn(op.record,'value'))fail('云端配置内容缺失');
            try{validateAppendSettingRow(op.record);}
            catch{fail('同步历史包含不安全配置，请保留原始记录并单独检查');}
        }else{
            try{
                safeSyncValue(op.record,op.entity);
                if(op.entity==='aiCipher')assertEncryptedSyncState({aiCipher:op.record});
            }
            catch{fail('同步历史包含不安全记录，请保留原始记录并单独检查');}
        }
        const key = JSON.stringify([op.entity,op.record.id]);
        if (seen.has(key)) fail('同一提交内记录重复');
        seen.add(key);
    }
    return tx;
}
export async function buildAppendCommit(parents, operations, cryptoApi = globalThis.crypto, retryIdentity = '') {
    const tx = validateTx({schema: APPEND_SCHEMA, nonce: retryIdentity ? (await digest(JSON.stringify([retryIdentity,[...parents].sort(),operations]),cryptoApi)).slice(0,32) : hex(cryptoApi.getRandomValues(new Uint8Array(16))),
        parents: [...parents].sort(), operations: structuredClone(operations)});
    const text = JSON.stringify(tx);
    if (str.encode(text).length > MAX_COMMIT_BYTES) fail('追加提交超过安全体积上限');
    const id = await digest(text,cryptoApi);
    return {id,key:idKey(id),text};
}

export async function verifyAppendCommit(key, text, cryptoApi = globalThis.crypto) {
    const id=keyId(key);
    if (typeof text !== 'string' || str.encode(text).length > MAX_COMMIT_BYTES || await digest(text,cryptoApi)!==id) fail('追加提交校验失败');
    return {id,tx:validateTx(JSON.parse(text))};
}

// Order-independent DAG replay. Delete remains dominant unless a causally
// informed explicit restore names that delete. Ordinary edits never resurrect.
export function replayAppendCommits(commits) {
    if (!Array.isArray(commits) || commits.length > MAX_COMMITS) fail('追加历史超出安全上限');
    const graph=new Map(),ancestry=new Map(),ordered=[],children=new Map(),remaining=new Map();
    for(const entry of commits){
        if(!DIGEST.test(entry.id)||graph.has(entry.id))fail('提交标识重复或无效');
        graph.set(entry.id,validateTx(entry.tx));
    }
    const ids=[...graph.keys()].sort(),positions=new Map(ids.map((id,i)=>[id,i])),width=Math.ceil(ids.length/32);
    for(const id of ids){
        const parents=graph.get(id).parents;
        remaining.set(id,parents.length);
        for(const p of parents){
            if(!graph.has(p))fail('追加历史缺少父提交或包含循环');
            if(!children.has(p))children.set(p,[]);
            children.get(p).push(id);
        }
    }
    // Bounded bitsets replace the quadratic JS Set of strings per node and
    // recursive traversal (long chains cannot exceed the JS call stack).
    const queue=ids.filter(id=>!remaining.get(id));
    for(let cursor=0;cursor<queue.length;cursor++){
        const id=queue[cursor],bits=new Uint32Array(width);
        for(const p of graph.get(id).parents){
            const index=positions.get(p),prior=ancestry.get(p);
            if(index===undefined||!prior)throw Error('追加父提交状态无效');
            bits[index>>>5]|=1<<(index&31);
            for(let i=0;i<width;i++)bits[i]|=prior[i];
        }
        ancestry.set(id,bits);ordered.push(id);
        for(const child of children.get(id)||[]){
            remaining.set(child,remaining.get(child)-1);
            if(!remaining.get(child))queue.push(child);
        }
    }
    if(ordered.length!==ids.length)fail('追加历史缺少父提交或包含循环');
    const hasAncestor=(id,ancestor)=>{
        const index=positions.get(ancestor);
        return index!==undefined&&Boolean(ancestry.get(id)[index>>>5]&(1<<(index&31)));
    };
    const records=new Map(), parentIds=new Set();
    for (const id of ordered) {
        const tx=graph.get(id);
        for (const p of tx.parents) parentIds.add(p);
        for (const op of tx.operations) {
            const key=JSON.stringify([op.entity,op.record.id]);
            const history=records.get(key)||[];
            if (op.intent==='restore') {
                for (const restored of op.restores) {
                    if (!hasAncestor(id,restored) || !history.some(h=>h.id===restored && h.op.intent==='delete')) fail('恢复未引用已观察到的墓碑');
                }
            }
            history.push({id,op}); records.set(key,history);
        }
    }
    const entities=Object.create(null), conflicts=[], tombstones=Object.create(null), conflictVariants=[];
    for (const [key,history] of records) {
        const [entity,recordId]=JSON.parse(key);
        // A title-only edit is proven against every maximal causal body
        // predecessor, not inferred from equal wall clocks. It cannot alter
        // body candidacy, tombstone dominance or unresolved edit alternatives.
        const bodyRecord = row => canonicalRecord(entity==='aiAdviceChat' ? withoutCoachTitle(row) : row);
        const bodyHistory=[];
        for(const h of history){
            let onlyTitle=false;
            if(entity==='aiAdviceChat'&&h.op.intent==='edit'&&readCoachTitle(h.op.record)){
                const covered=new Uint32Array(width);
                const expected=bodyRecord(h.op.record);
                for(let i=bodyHistory.length-1;i>=0;i--){
                    const prior=bodyHistory[i],position=positions.get(prior.id);
                    if(position===undefined)throw Error('追加记录位置无效');
                    if(!hasAncestor(h.id,prior.id)||covered[position>>>5]&(1<<(position&31)))continue;
                    if(prior.op.intent==='delete'||bodyRecord(prior.op.record)!==expected){onlyTitle=false;break;}
                    onlyTitle=true;
                    const bits=ancestry.get(prior.id);
                    for(let j=0;j<width;j++)covered[j]|=bits[j];
                }
            }
            if(!onlyTitle)bodyHistory.push(h);
        }
        const restores=bodyHistory.filter(h=>h.op.intent==='restore');
        const allDeletes=bodyHistory.filter(h=>h.op.intent==='delete');
        // A live version is eligible only after an explicit, observed restore
        // for every known delete; a concurrent edit cannot win merely because
        // someone elsewhere restored a different causal branch.
        const eligible=h=>h.op.intent!=='delete' && allDeletes.every(d=>
            restores.some(r=>r.op.restores.includes(d.id) && (h.id===r.id || hasAncestor(h.id,r.id))));
        const permitted=bodyHistory.filter(eligible);
        const pool=permitted.length ? permitted : allDeletes;
        const dominated=new Uint32Array(width),candidates=[];
        // pool retains topological order. Visiting maximal nodes backwards
        // is sufficient: their ancestor union subsumes all dominated nodes.
        for(let index=pool.length-1;index>=0;index--){
            const h=pool[index],position=positions.get(h.id);
            if(position===undefined)throw Error('追加记录位置无效');
            if(dominated[position>>>5]&(1<<(position&31)))continue;
            candidates.push(h);
            const bits=ancestry.get(h.id);
            for(let i=0;i<width;i++)dominated[i]|=bits[i];
        }
        if (!candidates.length) fail('追加历史无有效记录版本');
        // Deterministic display winner; immutable conflicting alternatives retained.
        const winner=[...candidates].sort((a,b)=>a.id.localeCompare(b.id)).at(-1);
        let record=winner.op.record;
        if(entity==='aiAdviceChat')record=mergeCoachTitle(record,...history.filter(eligible).map(h=>h.op.record));
        (entities[entity] ||= []).push(structuredClone(record));
        if (winner.op.intent==='delete') tombstones[key]=allDeletes.map(h=>h.id).sort();
        const unresolved=bodyHistory.filter(h=>h.op.intent!=='delete' && !permitted.includes(h) &&
            !restores.some(r=>permitted.includes(r)&&hasAncestor(r.id,h.id)) &&
            allDeletes.some(d=>!hasAncestor(d.id,h.id)));
        const sameEdit=h=>h.op.intent==='edit'&&winner.op.intent==='edit'&&bodyRecord(h.op.record)===bodyRecord(winner.op.record);
        const alternativeIds=[...new Set([...candidates.filter(h=>!sameEdit(h)),...unresolved].filter(h=>h.id!==winner.id).map(h=>h.id))].sort();
        if (alternativeIds.length) {
            conflicts.push({entity,recordId,winner:winner.id,alternatives:alternativeIds});
            conflictVariants.push({entity,recordId,versions:history.filter(h=>h.id===winner.id||alternativeIds.includes(h.id))
                .map(h=>({id:h.id,intent:h.op.intent,record:structuredClone(h.op.record)})),deletes:allDeletes.map(h=>h.id).sort()});
        }
    }
    for (const rows of Object.values(entities)) rows.sort((a,b)=>a.id.localeCompare(b.id));
    return {entities,tips:[...graph.keys()].filter(id=>!parentIds.has(id)).sort(),conflicts,tombstones,conflictVariants,commits:[...graph.keys()].sort()};
}

const awsEncode=value=>encodeURIComponent(value).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
function canonicalQuery(params) {
    return Object.entries(params).map(([key,value])=>[awsEncode(key),awsEncode(value)]).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('&');
}
async function hmac(key, message, cryptoApi) {
    const imported=await cryptoApi.subtle.importKey('raw',typeof key==='string'?str.encode(key):key,{name:'HMAC',hash:'SHA-256'},false,['sign']);
    return cryptoApi.subtle.sign('HMAC',imported,str.encode(message));
}

// Frozen endpoint/credentials per call; caller must additionally enforce
// local target/revision fence before publication and local receipt commit.
export function createAppendOnlyTransport(cfg, {fetchImpl=globalThis.fetch, cryptoApi=globalThis.crypto, assertCurrent=()=>{}, now=()=>new Date()}={}) {
    const { endpoint, region, bucket, key, secret }=cfg;
    const url=new URL(endpoint);
    if (cfg.mode !== 's3' || cfg.solSyncSpace !== 'append-only-v3' || url.protocol!=='https:' || url.pathname!=='/' ||
        url.search || url.hash || url.username || url.password || !/^[a-zA-Z0-9][\w.-]*$/.test(bucket||'') ||
        !region || !key || !secret) fail('追加同步必须明确启用并使用 HTTPS S3');
    async function request(method, objectKey, query={}, text='', allowMissing=false, legacyRead=false) {
        assertCurrent();
        if (legacyRead) {
            if (method!=='GET'||!/^rehab\/sol-v2\/(?:manifest\.json|rehab_pro_data\.json|snapshot-[a-f0-9]{32}\.json|incremental\/[A-Za-z]+\/\d+\.json|inbox\/(?:zepp-life|heytap-health)\.json)$/.test(objectKey))
                fail('旧同步空间仅允许已登记的只读对象');
        } else if (objectKey && !/^rehab\/sync-v3\/(?:commits\/|checkpoints\/|epochs\/[a-f0-9]{64}\/commits\/)[a-f0-9]{64}\.json$/.test(objectKey)) fail('无效的追加对象路径');
        if (method==='PUT' && !objectKey) fail('禁止写入共享目录');
        const canonical=canonicalQuery(query);
        const path='/'+bucket+(objectKey?'/'+objectKey:'');
        const stamp=now().toISOString().replace(/[:\-]|\.\d{3}/g,'');
        const date=stamp.slice(0,8);
        const hash=await digest(text,cryptoApi);
        const signed='host;x-amz-content-sha256;x-amz-date';
        const req=method+'\n'+path+'\n'+canonical+'\nhost:'+url.host+'\nx-amz-content-sha256:'+hash+'\nx-amz-date:'+stamp+'\n\n'+signed+'\n'+hash;
        const scope=date+'/'+region+'/s3/aws4_request';
        const kDate=await hmac('AWS4'+secret,date,cryptoApi);
        const kRegion=await hmac(kDate,region,cryptoApi);
        const kService=await hmac(kRegion,'s3',cryptoApi);
        const kSigning=await hmac(kService,'aws4_request',cryptoApi);
        const sig=hex(await hmac(kSigning,'AWS4-HMAC-SHA256\n'+stamp+'\n'+scope+'\n'+await digest(req,cryptoApi),cryptoApi));
        assertCurrent();
        const res=await fetchImpl(url.origin+path+(canonical?'?'+canonical:''),{method,redirect:'error',cache:'no-store',
            headers:{Authorization:'AWS4-HMAC-SHA256 Credential='+key+'/'+scope+', SignedHeaders='+signed+', Signature='+sig,
                'x-amz-content-sha256':hash,'x-amz-date':stamp,...(method==='PUT'?{'Content-Type':'application/json'}:{})},
            ...(method==='PUT'?{body:text}:{})});
        assertCurrent();
        if (allowMissing && res.status===404) return null;
        if (!res.ok) fail('追加同步请求失败: '+res.status);
        const limit=method==='PUT'?1024*1024:objectKey?MAX_COMMIT_BYTES:1024*1024;
        const reader=res.body?.getReader();
        if (!reader) return '';
        let size=0, result='';
        const decoder=new TextDecoder('utf-8',{fatal:true});
        try {
            while (true) {
                const {done,value}=await reader.read();
                if(done) break;
                size+=value.byteLength;
                if(size>limit) fail('S3 响应超过安全体积上限');
                result+=decoder.decode(value,{stream:true});
            }
            result+=decoder.decode();
        } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
        assertCurrent();
        return result;
    }
    async function immutablePut(path,text){
        const previous=await request('GET',path,{},'',true);
        if(previous!==null){if(previous!==text)fail('已有追加对象内容冲突，禁止覆盖');return previous;}
        await request('PUT',path,{},text);
        const readback=await request('GET',path);
        if(readback!==text)fail('追加提交读回不一致');
        return readback;
    }
    const list=(prefix,token='')=>request('GET','',{'list-type':'2',prefix,'max-keys':'100',...(token?{'continuation-token':token}:{})});
    function forEpoch(epoch='root'){
        if(epoch!=='root'&&!DIGEST.test(epoch))fail('追加分代 ID 无效');
        const prefix=epochPrefix(epoch);
        const actual=key=>prefix+keyId(key)+'.json';
        return {
            async listPage(token=''){
                const page=parseS3ListPage(await list(prefix,token),prefix);
                return {...page,keys:page.keys.map(key=>APPEND_PREFIX+key.slice(prefix.length))};
            },
            get(key){return request('GET',actual(key));},
            async put(commit){
            await verifyAppendCommit(commit.key,commit.text,cryptoApi);
                return verifyAppendCommit(commit.key,await immutablePut(actual(commit.key),commit.text),cryptoApi);
            }
        };
    }
    return {...forEpoch(),forEpoch,
        legacyRead(path,allowMissing=false) { return request('GET','rehab/sol-v2/'+path,{},'',allowMissing,true); },
        async listCheckpoints(token=''){return parseS3ListPage(await list(CHECKPOINT_PREFIX,token),CHECKPOINT_PREFIX);},
        async getCheckpoint(id){if(!DIGEST.test(id))fail('检查点 ID 无效');return request('GET',CHECKPOINT_PREFIX+id+'.json');},
        async putCheckpoint(id,text){
            if(!DIGEST.test(id)||await digest(text,cryptoApi)!==id)fail('检查点摘要无效');
            return immutablePut(CHECKPOINT_PREFIX+id+'.json',text);
        }
    };
}

function xmlText(value) {
    // A single XML decode. Numeric entities are allowed in opaque pagination
    // tokens, but never markup, control characters or unrecognized entities.
    if (/&(?!amp;|lt;|gt;|quot;|apos;|#(?:x[0-9a-fA-F]+|[0-9]+);)/.test(value)) fail('S3 列表实体无效');
    return value.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#[0-9]+);/g,(_,e)=>{
        if(e[0] !== '#') return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[e];
        const n=e.startsWith('#x')?parseInt(e.slice(2),16):Number(e.slice(1));
        if(!Number.isSafeInteger(n)||n<32||n>0x10ffff||(n>=0xd800&&n<=0xdfff)) fail('S3 列表实体无效');
        return String.fromCodePoint(n);
    });
}
export function parseS3ListPage(xml,prefix=APPEND_PREFIX) {
    if (typeof xml!=='string' || xml.length>1024*1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)) fail('S3 列表格式无效');
    // Strict bounded XML subset; disallow malformed tails, unmatched tags,
    // duplicate roots, processing instructions except XML declaration/DTD.
    const clean=xml.replace(/^\s*<\?xml[^?]*\?>/,'').trim();
    const parts=clean.match(/<[^>]*>|[^<]+/g)||[];
    if(parts.join('')!==clean) fail('S3 列表格式无效');
    /** @typedef {{name:string,children:XmlNode[],text:string}} XmlNode */
    /** @type {XmlNode[]} */ const stack=[];
    /** @type {XmlNode[]} */ const roots=[];
    for(const part of parts) {
        const close=part.match(/^<\/([A-Za-z][\w.-]*)>$/);
        const open=part.match(/^<([A-Za-z][\w.-]*)(?:\s+xmlns="[^"<>]*")?(\/)?>$/);
        if(close) {
            if(stack.pop()?.name!==close[1]) fail('S3 列表标签未闭合');
        } else if(open) {
            /** @type {XmlNode} */ const node={name:open[1],children:[],text:''};
            if(stack.length) stack[stack.length-1].children.push(node);
            else roots.push(node);
            if(!open[2]) stack.push(node);
            if(stack.length>8) fail('S3 列表结构过深');
        } else if(part.startsWith('<')||!stack.length) fail('S3 列表格式无效');
        else stack[stack.length-1].text+=xmlText(part);
    }
    if(stack.length||roots.length!==1||roots[0].name!=='ListBucketResult') fail('S3 列表格式无效');
    const children=(node,name)=>node.children.filter(c=>c.name===name);
    const one=(node,name,required=true)=>{
        const found=children(node,name);
        if(found.length!==1) {if(!required&&!found.length)return ''; fail('S3 列表字段无效');}
        if(found[0].children.length) fail('S3 列表字段无效');
        return found[0].text;
    };
    const root=roots[0];
    if(children(root,'CommonPrefixes').length) fail('S3 列表不应分组');
    const keys=children(root,'Contents').map(node=>{const key=one(node,'Key');if(!key.startsWith(prefix)||!DIGEST.test(key.slice(prefix.length,-5))||!key.endsWith('.json'))fail('S3 列表对象路径无效');return key;});
    const count=one(root,'KeyCount',false);
    if(count && (!/^\d+$/.test(count)||Number(count)!==keys.length)) fail('S3 列表数量不一致');
    const trunc=one(root,'IsTruncated'), token=one(root,'NextContinuationToken',false);
    if(!['true','false'].includes(trunc)||(trunc==='true'&&(!token||token.length>4096))||(trunc==='false'&&token)) fail('S3 列表分页无效');
    return {keys,nextToken:token};
}
/** @param {any} transport */
export async function listAppendKeys(transport) {
    const keys=new Set(), tokens=new Set();
    let token='';
    do {
        const page=await transport.listPage(token);
        for (const key of page.keys) {
            keyId(key);
            if (keys.has(key)) fail('S3 分页重复或发生并发偏移，请重试');
            keys.add(key);
        }
        token=page.nextToken;
        if (keys.size>MAX_COMMITS || tokens.has(token) || tokens.size>MAX_COMMITS) fail('S3 列表不完整或历史超过上限');
        if (token) tokens.add(token);
    } while(token);
    return [...keys].sort();
}
/** @param {any} transport @param {Crypto} [cryptoApi] @param {{get:(key:string)=>any,put:(key:string,text:string)=>any}} [verifiedCache] */
export async function readAppendHistory(transport,cryptoApi=globalThis.crypto,verifiedCache=undefined) {
    const keys=await listAppendKeys(transport);
    const commits=[];
    let totalBytes=0;
    for (const key of keys) {
        let text;
        try{text=await verifiedCache?.get(key);}catch{}
        let entry=null;
        if(typeof text==='string'){
            try { entry=await verifyAppendCommit(key,text,cryptoApi); } catch {}
        }
        if(!entry){
            text=await transport.get(key);
            entry=await verifyAppendCommit(key,text,cryptoApi);
            try{await verifiedCache?.put(key,text);}catch{}
        }
        totalBytes+=str.encode(text).length;
        if (totalBytes>MAX_HISTORY_BYTES) fail('追加历史超过读取资源上限');
        commits.push(entry);
    }
    return {...replayAppendCommits(commits),totalBytes,roots:commits.filter(c=>!c.tx.parents.length).map(c=>c.id).sort()};
}

// Pure adapter contract for a later production integration. The caller must
// supply complete trusted records, never a recent working set. Receipt and
// the returned records must be committed together using native local CAS.
function identifyRecords(entities) {
    const map=new Map();
    for(const [entity,rows] of Object.entries(entities||{})) {
        if(!ENTITY.has(entity)||!Array.isArray(rows)) fail('本机记录集合无效');
        for(const record of rows) {
            if(!isObject(record)||typeof record.id!=='string'||!record.id) fail('本机记录标识缺失');
            const key=JSON.stringify([entity,record.id]);
            if(map.has(key)) fail('本机记录标识重复');
            map.set(key,{entity,record});
        }
    }
    return map;
}
function canonicalRecord(value) {
    if(Array.isArray(value))return '['+value.map(canonicalRecord).join(',')+']';
    if(isObject(value))return '{'+Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonicalRecord(value[k])).join(',')+'}';
    return JSON.stringify(value);
}
export async function revisionMap(entities,cryptoApi) {
    const revisions=Object.create(null);
    for(const [key,{record}] of identifyRecords(entities)) revisions[key]=await digest(canonicalRecord(record),cryptoApi);
    return revisions;
}
function validateReceipt(receipt,scope) {
    if (!receipt) return;
    if (receipt.schema!==APPEND_SCHEMA||receipt.scope!==scope||!Array.isArray(receipt.tips)||!Array.isArray(receipt.commits)
        ||receipt.tips.some(id=>!receipt.commits.includes(id))||receipt.commits.some(id=>!DIGEST.test(id))
        ||!isObject(receipt.revisions)||!isObject(receipt.tombstones)) fail('本机追加同步回执无效或目标已改变');
}
function assertAppendCapacity(before,commit){
    if(before.commits.includes(commit.id))return;
    if(before.commits.length>=MAX_COMMITS||before.totalBytes+str.encode(commit.text).length>MAX_HISTORY_BYTES)
        fail('追加历史已达到安全容量上限；保留所有原始记录，请先备份并审阅迁移到新空间');
}
export async function captureOperations(captured,scope,cryptoApi) {
    const {receipt,entities,explicitRestores=[]}=captured;
    const excluded=new Set(validateExcludedSettings(captured.excludedSettings));
    validateReceipt(receipt,scope);
    const local=identifyRecords(entities), versions=await revisionMap(entities,cryptoApi);
    const changes=[];
    for(const [key,current] of local) {
        if(current.entity==='settings'&&excluded.has(current.record.id)) fail('隔离配置不应出现在同步投影');
        if(versions[key]===receipt?.revisions[key]) continue;
        const tombstones=receipt?.tombstones[key]||[];
        if(tombstones.length && current.record.deleted!==true && !explicitRestores.includes(key)) fail('本机存在未明确确认的已删除记录恢复');
        changes.push({...current,intent:current.record.deleted?'delete':tombstones.length?'restore':'edit',
            ...(tombstones.length&&current.record.deleted!==true?{restores:tombstones}:{})});
    }
    // Only synthesize deletion from a previously acknowledged complete native
    // collection; missing/truncated inputs are a caller contract violation.
    for(const key of Object.keys(receipt?.revisions||{})) {
        if(local.has(key)||receipt.tombstones[key]?.length) continue;
        const [entity,id]=JSON.parse(key);
        if(entity==='settings'&&excluded.has(id))continue;
        changes.push({entity,intent:'delete',record:{id,deleted:true}});
    }
    return changes;
}
export function ensureNoRemoteRegression(receipt,remote) {
    if(receipt?.commits.some(id=>!remote.commits.includes(id))) fail('云端历史缺少已确认提交，暂不应用同步结果');
}
/** @param {any} options */
export async function executeAppendSync({mode,capture,commitLocal,assertCurrent,transport,scope,seedApproved=false,cryptoApi=globalThis.crypto,verifiedCache=undefined,review=undefined,epoch='root',validateRemote=()=>{}}) {
    if(!['pull','push','inspect','resolve'].includes(mode)||!scope||typeof assertCurrent!=='function') fail('追加同步操作无效');
    const captured=await capture();
    if(!captured?.complete) fail('本机完整数据库未就绪');
    validateReceipt(captured.receipt,scope);
    const changes=await captureOperations(captured,scope,cryptoApi);
    const before=await readAppendHistory(transport,cryptoApi,verifiedCache);
    validateRemote(before);ensureNoRemoteRegression(captured.receipt,before);
    assertCurrent(captured);
    if(mode==='inspect'||mode==='resolve') {
        const token=await digest(JSON.stringify([scope,before.commits]),cryptoApi);
        const pending=changes.length ? await buildAppendCommit(captured.receipt?.tips||[],changes,cryptoApi,scope):null;
        // A matching historical value is not proof of upload (a user may have
        // explicitly reverted to it). Verify exact immutable local batch ID.
        const unsent=Boolean(pending&&!before.commits.includes(pending.id));
        if(mode==='inspect')return {ok:true,token,conflicts:before.conflictVariants,unsent};
        if(!captured.receipt||!review||review.token!==token||unsent)fail('审阅已过期或本机存在未上传修改，请先重新上传和审阅');
        if(!before.conflicts.length||!Array.isArray(review.choices)||review.choices.length!==before.conflicts.length)fail('必须逐项选择当前冲突版本');
        const operations=before.conflictVariants.map(conflict=>{
            const choices=review.choices.filter(c=>c.entity===conflict.entity&&c.recordId===conflict.recordId);
            const selected=choices.length===1&&conflict.versions.find(v=>v.id===choices[0].commitId);
            if(!selected)fail('冲突选择不完整或版本无效');
            if(selected.record.deleted)return {entity:conflict.entity,intent:'delete',record:selected.record};
            if(conflict.deletes.length){
                if(choices[0].confirmRestore!==true)fail('恢复已删除记录需要再次确认');
                return {entity:conflict.entity,intent:'restore',record:{...selected.record,deleted:false},restores:conflict.deletes};
            }
            return {entity:conflict.entity,intent:'edit',record:selected.record};
        });
        const resolution=await buildAppendCommit(before.tips,operations,cryptoApi,scope);
        assertAppendCapacity(before,resolution);assertCurrent(captured);await transport.put(resolution);assertCurrent(captured);
        const after=await readAppendHistory(transport,cryptoApi,verifiedCache);
        validateRemote(after);ensureNoRemoteRegression({commits:[...before.commits,resolution.id]},after);
        if(after.conflicts.length)fail('其他设备新增冲突；本次独立审阅提交已保留，请重新检查');
        return apply(after);
    }
    if(mode==='pull'&&changes.length) fail('本机存在待上传修改，请先上传再下载，避免覆盖');
    if(mode==='push'&&changes.length) {
        if(!captured.receipt&&!seedApproved) fail('首次追加同步需要明确确认迁移');
        if(!captured.receipt&&before.commits.length)fail('此云端同步空间已有历史，请先下载或审阅加入；本机已有记录请先备份');
        // Use only previously applied parents. Newly found remote commits are
        // not causal ancestors of offline changes which did not observe them.
        const pending=await buildAppendCommit(captured.receipt?.tips||[],changes,cryptoApi,scope);
        assertAppendCapacity(before,pending);assertCurrent(captured);
        await transport.put(pending);
        assertCurrent(captured);
        const after=await readAppendHistory(transport,cryptoApi,verifiedCache);
        validateRemote(after);ensureNoRemoteRegression({commits:[...before.commits,pending.id]},after);
        if(after.conflicts.length) fail('云端存在需人工审阅的并发记录；已保存独立提交，本机未覆盖');
        return apply(after);
    }
    if(before.conflicts.length) fail('云端存在需人工审阅的并发记录，本机未覆盖');
    return apply(before);
    async function apply(remote) {
        const receipt={schema:APPEND_SCHEMA,scope,epoch,tips:remote.tips,commits:remote.commits,tombstones:remote.tombstones,
            revisions:await revisionMap(remote.entities,cryptoApi),usage:{commits:remote.commits.length,bytes:remote.totalBytes,maxCommits:MAX_COMMITS,maxBytes:MAX_HISTORY_BYTES}};
        assertCurrent(captured);
        // Atomic CAS takes BOTH payload and frontier; no split success.
        const applied=await commitLocal(captured,{entities:remote.entities,receipt});
        if(applied!==true) fail('本机事务未确认，请重新同步');
        return {ok:true,receipt};
    }
}
