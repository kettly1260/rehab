// Canonical schema for portable business settings and explicit device-local
// preferences. Keep legacy snapshot shape compatible: this is not a new
// WebDAV/S3 v2 wire entity. Keys outside the registry must be reviewed.
import { normalizeBackupAiCipher } from './local-backup-ai.js';
import { PLAN_PREF_DEFAULTS } from '../plan-store-pure.js';

export const TOP_COLLECTIONS=Object.freeze(['actions','routines','history','dailyPlans','workoutDrafts','progressionChains','planAdjustments']);
export const HEALTH_COLLECTIONS=Object.freeze(['prescriptionActions','weights','foodLogs','exerciseLogs','dailyActivity','reports','rehabWeekly','bodyGoalDrafts','aiAdviceChat','foodAliasGroups']);
export const PORTABLE_TOP=Object.freeze(['rate','cardio','weeklyPlan','planAdjustmentPrefs','planPrefs','rehabPolicy','aiTemplates','aiTemplateActiveId','aiPromptPrefs','aiRetryMode']);
export const PORTABLE_HEALTH=Object.freeze(['goalType','bodyPlan','weightPlan','dietGoal','weeklyGoalSessions','dayCutoffHour','dietInputMode','height','trainingLabelClassifications','primaryMuscleGroup']);
export const PORTABLE_PREFS=Object.freeze(['haptics','plan']);
export const PORTABLE_BRIDGE=Object.freeze(['mode','includeWorkouts','autoPullInbox','crossSourceDedup']);
// These existing append settings have a separate integration/credential or
// deletion lifecycle; don't silently add them to legacy settings-only restore.
export const APPEND_TOP_SETTINGS=Object.freeze(['rate','voice','cardio','weeklyPlan','planAdjustmentPrefs','planPrefs','rehabPolicy','aiProfiles','aiActiveId','aiRequestTimeoutMs','aiTaskRoutes','aiSearchConfig','aiTemplates','aiTemplateActiveId','aiPromptPrefs','aiRetryMode','aiTrash']);
export const LOCAL_ONLY_TOP=Object.freeze(['schemaVersion','syncMeta','deviceId','lastModified','cfg','cache','aiModels','libraryView','libraryFilterTag','prescriptionActionSearch','lastActionDraft','actualSetsBuffer','lastPlanAutoAdjust','planDraft','onboarded','encryptedAi','aiCipher']);
export const LOCAL_ONLY_HEALTH=Object.freeze(['profile','aiInsightCache','_rehabMigrationV']); // first two are special append entities
export const LOCAL_ONLY_PREFS=Object.freeze(['experiments','rehab']); // rehab is a normalized legacy plan alias
export const LOCAL_ONLY_BRIDGE=Object.freeze(['inboxCursors','directMergeFromHash']); // local import cursors/consent
const portable={top:PORTABLE_TOP,health:PORTABLE_HEALTH,pref:PORTABLE_PREFS,bridge:PORTABLE_BRIDGE};
const knownSettings={...portable,top:APPEND_TOP_SETTINGS};
const unsafeKey=/^(?:proto|constructor|prototype|authorization|cookie|setcookie|apikeys?|passwords?|passphrases?|secrets?|secretkey|tokens?|apitoken|accesstoken|refreshtoken|accesskeyid|accesskey|secretaccesskey|privatekey|clientsecret|credentials?|bearertoken|syncmeta|syncconfig|pendingqueue|deviceid|cfg|keymap)$/i;
// Typed quarantine is limited to credentials in known settings; structural
// forbidden keys and records retain the original fail-closed behavior.
const credentialKey=/^(?:authorization|cookie|setcookie|apikeys?|passwords?|passphrases?|secrets?|secretkey|tokens?|apitoken|accesstoken|refreshtoken|accesskeyid|accesskey|secretaccesskey|privatekey|clientsecret|credentials?|bearertoken)$/i;
export class SensitiveSettingError extends Error {}
export function isAppendSettingId(id){
    if(typeof id!=='string')return false;
    const [prefix,name,...rest]=id.split(':');
    return !rest.length&&Object.hasOwn(knownSettings,prefix)&&knownSettings[prefix].includes(name);
}
export function validateExcludedSettings(value=[]){
    if(!Array.isArray(value)||value.some(id=>!isAppendSettingId(id)))throw Error('本机配置隔离状态无效');
    return [...new Set(value)].sort();
}
const isObj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keyName=k=>k.toLowerCase().replace(/[^a-z0-9]/g,'');
function secretString(s) {
    if(/^https?:\/\/[^/\s]*@/i.test(s)||/[?&](?:api[_-]?key|key|auth(?:orization)?|token|access[_-]?token|secret|password|signature|x-amz-signature)=/i.test(s))return true;
    if(!/^https?:\/\//i.test(s))return false;
    try{return new URL(s).username!==''||[...new URL(s).searchParams.keys()].some(k=>credentialKey.test(keyName(k))||/^(?:key|auth|signature|sig|xamzsignature|xgoogsignature)$/.test(keyName(k)));}
    catch{return false;}
}
function validVoiceUrl(input){
    if(typeof input!=='string'||!/^https?:\/\//i.test(input)||input.includes('\\')||[...input].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))return false;
    // No dynamic authority, credentials in authority, or scheme rewriting.
    const authority=input.match(/^https?:\/\/([^/?#]+)/i)?.[1]||'';
    if(!authority||/[@{}\s]/.test(authority))return false;
    try{const url=new URL(input);return ['https:','http:'].includes(url.protocol)&&!!url.hostname&&!url.username&&!url.password;}
    catch{return false;}
}
export function safeSyncValue(value,path,settings=false,allowAppendVoiceUrl=false) {
    let sensitive;
    const mark=message=>{sensitive ||= new SensitiveSettingError(message+': '+path);};
    function visit(item,segments=[]){
        // Narrow wire-compatible exception for the explicitly approved
        // voice-engine URL only. All other fields retain ordinary checks.
        if(allowAppendVoiceUrl&&path==='top:voice'&&segments.length===3&&segments[0]==='engines'&&typeof segments[1]==='number'&&segments[2]==='url'){
            if(validVoiceUrl(item))return item;
            mark('音源地址需保留本机');
        }
        if(Array.isArray(item))return item.map((child,index)=>visit(child,[...segments,index]));
        if(isObj(item)) {
            const result={};
            for(const [key,child] of Object.entries(item)) {
                if(unsafeKey.test(keyName(key))) {
                    if(child!==undefined&&child!==null&&child!==''){
                        if(settings&&credentialKey.test(keyName(key)))mark('不允许同步含凭据字段的配置或记录');
                        else throw Error('不允许同步含凭据字段的配置或记录: '+path);
                    }
                    continue;
                }
                if(settings&&/^headers?$/i.test(key)&&isObj(child)&&Object.keys(child).some(h=>!['accept','content-type'].includes(h.toLowerCase())))
                    mark('含自定义认证请求头的配置需单独加密迁移');
                if(settings&&/^headers?$/i.test(key)&&child!=null&&child!==''&&!isObj(child))mark('含未解析请求头的设置需单独加密迁移');
                result[key]=visit(child,[...segments,key]);
            }
            return result;
        }
        if(settings&&typeof item==='string'&&secretString(item))mark('含认证地址的配置需单独加密迁移');
        return item;
    }
    const result=visit(value);
    if(sensitive)throw sensitive;
    return result;
}
// A transport settings row has only known metadata and a value. Do not allow
// arbitrary fields to bypass credential checks through the URL exception.
export function validateAppendSettingRow(row){
    if(!isObj(row)||!isAppendSettingId(row.id))throw Error('云端配置字段未授权');
    const {value,...metadata}=row;
    safeSyncValue(metadata,row.id,true);
    if(!row.deleted&&!Object.hasOwn(row,'value'))throw Error('云端配置内容缺失');
    if(Object.hasOwn(row,'value'))return safeSyncValue(value,row.id,true,true);
}
// The legacy encrypted entity and its mirrored payload retain the existing
// AES envelope. Reject plaintext or an invalid envelope before any sync PUT.
export function assertEncryptedSyncState(db){
    const row=db?.aiCipher,legacy=db?.encryptedAi;
    const valid=payload=>!!normalizeBackupAiCipher(payload)&&Object.keys(payload).every(k=>['s','i','d'].includes(k));
    if(row!=null&&(!isObj(row)||row.id!=='ai-cipher'||Object.keys(row).some(k=>!['id','payload','updatedAt','deleted','deletedAt'].includes(k))||
        (row.deleted||row.deletedAt?Object.hasOwn(row,'payload')&&row.payload!=null:!valid(row.payload))))throw Error('AI 加密配置格式无效，已停止上传，请先核对加密备份');
    if(legacy!=null&&!valid(legacy))throw Error('AI 加密配置格式无效，已停止上传，请先核对加密备份');
}
export function stableFieldValue(value) {
    if(Array.isArray(value))return '['+value.map(stableFieldValue).join(',')+']';
    if(isObj(value))return '{'+Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>JSON.stringify(k)+':'+stableFieldValue(value[k])).join(',')+'}';
    return JSON.stringify(value);
}
function owner(db,prefix,create=false){
    if(prefix==='top')return db;
    if(prefix==='health')return create?(db.health ||= {}):db.health||{};
    if(prefix==='pref')return create?(db.prefs ||= {}):db.prefs||{};
    return create?((db.prefs ||= {}).healthBridge ||= {}):db.prefs?.healthBridge||{};
}
// The same credential classification is shared by all sync modes and file
// exports. Only known settings are eligible for quarantine; records/unknown
// fields never become a new silently omitted business domain.
export function classifySensitiveSettings(db,prior=[]){
    const excluded=new Set(validateExcludedSettings(prior));
    for(const [prefix,names] of Object.entries(knownSettings))for(const name of names){
        const source=owner(db||{},prefix),id=prefix+':'+name;
        const value=Object.hasOwn(source,name)?source[name]:prefix==='pref'&&name==='plan'?source.rehab:undefined;
        if(value===undefined)continue;
        try{safeSyncValue(value,id,true,true);}
        catch(error){if(!(error instanceof SensitiveSettingError))throw error;excluded.add(id);}
    }
    if(excluded.has('top:aiProfiles'))for(const id of ['top:aiActiveId','top:aiTaskRoutes'])excluded.add(id);
    if(excluded.has('top:aiTemplates'))excluded.add('top:aiTemplateActiveId');
    return [...excluded].sort();
}
export function omitSensitiveSettings(db,ids){
    for(const id of validateExcludedSettings(ids)){
        const [prefix,name]=id.split(':'),source=owner(db,prefix);
        delete source[name];
        if(id==='pref:plan')delete source.rehab;
    }
    return db;
}
export function safeSettingsView(db,prior=[]){
    const ids=classifySensitiveSettings(db,prior),source=db||{};
    // Copy only containers that will be modified. Do not duplicate thousands
    // of records when calculating a settings receipt.
    const view={...source,health:{...source.health},prefs:{...source.prefs,healthBridge:{...source.prefs?.healthBridge}}};
    return {view:omitSensitiveSettings(view,ids),excludedSettings:ids};
}
// A local-only integration setting is not a remote deletion. A legacy
// full snapshot can carry the verified old safe value unchanged; old remote
// credentials must never be copied into a new file.
export function preserveExcludedRemoteSafeSettings(remote,next,ids){
    if(!remote)return next;
    const unsafe=new Set(classifySensitiveSettings(remote));
    for(const id of validateExcludedSettings(ids)){
        if(unsafe.has(id))continue;
        const [prefix,name]=id.split(':'),source=owner(remote,prefix);
        if(Object.hasOwn(source,name))owner(next,prefix,true)[name]=structuredClone(source[name]);
        else if(id==='pref:plan'&&Object.hasOwn(source,'rehab'))owner(next,prefix,true).rehab=structuredClone(source.rehab);
    }
    return next;
}
export function preserveSensitiveSettingsOnPull(local,next,ids){
    const excluded=new Set(validateExcludedSettings(ids));
    for(const [prefix,names] of Object.entries(knownSettings))for(const name of names){
        const source=owner(local,prefix),dest=owner(next,prefix),id=prefix+':'+name;
        const alias=id==='pref:plan';
        if(!excluded.has(id)&&(Object.hasOwn(dest,name)||alias&&Object.hasOwn(dest,'rehab')))continue;
        if(Object.hasOwn(source,name))owner(next,prefix,true)[name]=structuredClone(source[name]);
        else delete dest[name];
        if(alias){
            if(Object.hasOwn(source,'rehab'))owner(next,prefix,true).rehab=structuredClone(source.rehab);
            else delete dest.rehab;
        }
    }
    return next;
}
export function portableSettingsProjection(db) {
    const result={};
    for(const [prefix,names] of Object.entries(portable))for(const name of names){
        const source=owner(db,prefix),id=prefix+':'+name;
        // Existing legacy plan normalizer prefers canonical prefs.plan.
        const value=Object.hasOwn(source,name)?source[name]:prefix==='pref'&&name==='plan'&&Object.hasOwn(source,'rehab')?source.rehab:undefined;
        if(value!==undefined)result[id]=safeSyncValue(value,id,true);
    }
    return result;
}
export function applyPortableSettingsProjection(db,rows) {
    if(!isObj(rows))throw Error('同步设置格式无效');
    // Validate all rows before mutating the detached receiver.
    const prepared=Object.entries(rows).map(([id,value])=>{
        const [prefix,name,...rest]=id.split(':');
        if(rest.length||!Object.hasOwn(portable,prefix)||!portable[prefix].includes(name)||value===undefined)throw Error('未授权的同步设置字段');
        return [prefix,name,safeSyncValue(value,id,true)];
    });
    for(const [prefix,name,value] of prepared) owner(db,prefix,true)[name]=structuredClone(value);
    return db;
}

export function omitPortableSettingProjection(db,ids){
    if(!Array.isArray(ids))throw Error('同步设置字段格式无效');
    const checked=ids.map(id=>{
        const [prefix,name,...rest]=id.split(':');
        if(rest.length||!Object.hasOwn(portable,prefix)||!portable[prefix].includes(name))throw Error('未授权的同步设置字段');
        return [prefix,name];
    });
    for(const [prefix,name] of checked){
        const source=owner(db,prefix);
        delete source[name];
        if(prefix==='pref'&&name==='plan')delete source.rehab;
    }
    return db;
}

const defaults={
    'top:rate':1.1,'top:cardio':{weight:70,target:30,type:'walk'},'top:weeklyPlan':{},
    'top:planAdjustmentPrefs':{shortTermRejects:[],longTermPrefs:[]},
    'top:aiTemplates':[],'top:aiTemplateActiveId':'','top:aiPromptPrefs':{},'top:aiRetryMode':'versioned',
    'health:goalType':'loss','health:bodyPlan':null,'health:weightPlan':null,'health:dietGoal':null,'health:weeklyGoalSessions':5,
    'health:dayCutoffHour':4,'health:dietInputMode':'ai','health:trainingLabelClassifications':{},
    'pref:haptics':true,'pref:plan':PLAN_PREF_DEFAULTS,
    'bridge:mode':'auto','bridge:includeWorkouts':true,'bridge:autoPullInbox':true,'bridge:crossSourceDedup':true
};
export function isPortableSettingDefault(id,value){
    // A clean device may already have lazily materialized its built-in
    // templates. Recognize the complete current built-in payload, not IDs or
    // names alone; edited/custom templates remain explicit data.
    const builtins=typeof window!=='undefined'?/** @type {any} */(window).dataAiTemplates?.DEFAULT_TEMPLATES:null;
    if(Array.isArray(builtins)&&builtins.length){
        if(id==='top:aiTemplates'&&stableFieldValue(builtins)===stableFieldValue(value))return true;
        if(id==='top:aiTemplateActiveId'&&builtins[0]?.id===value)return true;
    }
    return Object.hasOwn(defaults,id)&&stableFieldValue(defaults[id])===stableFieldValue(value);
}
export function auditSyncRootFields(db){
    const top=new Set([...TOP_COLLECTIONS,...APPEND_TOP_SETTINGS,...LOCAL_ONLY_TOP,'health','prefs']);
    const health=new Set([...HEALTH_COLLECTIONS,...PORTABLE_HEALTH,...LOCAL_ONLY_HEALTH]);
    return {unknownTop:Object.keys(db||{}).filter(k=>!top.has(k)),unknownHealth:Object.keys(db?.health||{}).filter(k=>!health.has(k))};
}
export function auditPreferenceFields(db) {
    const prefs=Object.keys(db?.prefs||{}),bridge=Object.keys(db?.prefs?.healthBridge||{});
    return {unknownPrefs:prefs.filter(k=>k!=='healthBridge'&&!PORTABLE_PREFS.includes(k)&&!LOCAL_ONLY_PREFS.includes(k)),
        unknownBridge:bridge.filter(k=>!PORTABLE_BRIDGE.includes(k)&&!LOCAL_ONLY_BRIDGE.includes(k)),
        localOnlyPrefs:prefs.filter(k=>LOCAL_ONLY_PREFS.includes(k)),localOnlyBridge:bridge.filter(k=>LOCAL_ONLY_BRIDGE.includes(k))};
}
function preserveKeys(source,target,keys){
    for(const k of keys){
        if(Object.hasOwn(source,k))target[k]=structuredClone(source[k]);
        else delete target[k];
    }
}
export function preserveLocalSyncPreferences(local,next){
    // Preserve known device state only. No importing remote auto-merge consent,
    // cursor, or browser preferences. Unknown legacy fields are not classified
    // here; do not strip them from old snapshots by guessing.
    preserveKeys(local,next,['deviceId','cfg','cache','aiModels','libraryView','libraryFilterTag','prescriptionActionSearch','lastActionDraft','actualSetsBuffer','lastPlanAutoAdjust','planDraft','onboarded']);
    if(local.prefs||next.prefs)preserveKeys(local.prefs||{},next.prefs ||= {},['experiments']);
    if(local.prefs?.healthBridge||next.prefs?.healthBridge)
        preserveKeys(local.prefs?.healthBridge||{},(next.prefs ||= {}).healthBridge ||= {},LOCAL_ONLY_BRIDGE);
    return next;
}

// Full-snapshot-only lanes retain the legacy paths, not new wire entities.
// Voice participates in causal review after credential quarantine, but not
// generic portable file restore (which uses PORTABLE_TOP).
const strictFullOnly=Object.freeze({'top:planAdjustments':['top','planAdjustments'],'health:foodAliasGroups':['health','foodAliasGroups'],'top:voice':['top','voice']});
function strictFullValue(id,value){
    if(id==='top:voice'){
        if(!isObj(value))throw Error('语音配置格式无效');
        return safeSyncValue(value,id,true,true);
    }
    if(!Array.isArray(value))throw Error('同步业务集合无效: '+id);
    return safeSyncValue(value,id);
}
export function strictPortableProjection(db){
    const rows=portableSettingsProjection(db);
    for(const [id,[prefix,name]] of Object.entries(strictFullOnly)){
        const source=owner(db,prefix);
        if(!Object.hasOwn(source,name))continue;
        rows[id]=strictFullValue(id,source[name]);
    }
    return rows;
}
export function applyStrictPortableProjection(db,rows){
    if(!isObj(rows))throw Error('同步设置格式无效');
    const settings=Object.create(null),collections=Object.create(null);
    for(const [id,value] of Object.entries(rows)){
        if(Object.hasOwn(strictFullOnly,id)){
            collections[id]=strictFullValue(id,value);
        }else settings[id]=value;
    }
    applyPortableSettingsProjection(db,settings);
    for(const [id,value] of Object.entries(collections)){
        const [prefix,name]=strictFullOnly[id];
        owner(db,prefix,true)[name]=structuredClone(value);
    }
    return db;
}
export function omitStrictPortableProjection(db,ids){
    if(!Array.isArray(ids))throw Error('同步设置字段格式无效');
    const other=ids.filter(id=>!Object.hasOwn(strictFullOnly,id));
    omitPortableSettingProjection(db,other);
    for(const id of ids.filter(id=>Object.hasOwn(strictFullOnly,id))){
        const [prefix,name]=strictFullOnly[id];delete owner(db,prefix)[name];
    }
    return db;
}
export function isStrictPortableDefault(id,value){
    if(id==='top:voice')return stableFieldValue(value)===stableFieldValue({priority:'online-first',engines:[],cache:true,timeoutMs:4000});
    return Object.hasOwn(strictFullOnly,id)?Array.isArray(value)&&value.length===0:isPortableSettingDefault(id,value);
}
