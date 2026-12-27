// Canonical schema for portable business settings and explicit device-local
// preferences. Keep legacy snapshot shape compatible: this is not a new
// WebDAV/S3 v2 wire entity. Keys outside the registry must be reviewed.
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
const unsafeKey=/^(?:proto|constructor|prototype|authorization|cookie|setcookie|apikeys?|passwords?|passphrases?|secrets?|secretkey|tokens?|apitoken|accesstoken|refreshtoken|accesskeyid|accesskey|secretaccesskey|privatekey|clientsecret|credentials?|bearertoken|syncmeta|syncconfig|pendingqueue|deviceid|cfg|keymap)$/i;
const isObj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keyName=k=>k.toLowerCase().replace(/[^a-z0-9]/g,'');
function secretString(s) {
    return /^https?:\/\/[^/\s]*@/i.test(s)||/[?&](?:api[_-]?key|token|access[_-]?token|secret|password|signature|x-amz-signature)=/i.test(s);
}
export function safeSyncValue(value,path,settings=false) {
    if(Array.isArray(value))return value.map(child=>safeSyncValue(child,path,settings));
    if(isObj(value)) {
        const result={};
        for(const [key,child] of Object.entries(value)) {
            if(unsafeKey.test(keyName(key))) {
                if(child!==undefined&&child!==null&&child!=='') throw Error('不允许同步含凭据字段的配置或记录: '+path);
                continue;
            }
            if(settings&&/^headers?$/i.test(key)&&isObj(child)&&Object.keys(child).some(h=>!['accept','content-type'].includes(h.toLowerCase())))
                throw Error('含自定义认证请求头的配置需单独加密迁移: '+path);
            if(settings&&/^headers?$/i.test(key)&&typeof child==='string'&&child.trim()) throw Error('含未解析请求头的设置需单独加密迁移: '+path);
            result[key]=safeSyncValue(child,path,settings);
        }
        return result;
    }
    if(settings&&typeof value==='string'&&secretString(value))throw Error('含认证地址的配置需单独加密迁移: '+path);
    return value;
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

// Older strict readers do not understand new incremental entities. These two
// collections keep their original full DB paths and causal review as whole
// values instead of inventing new manifest entity names.
const strictFullOnly=Object.freeze({'top:planAdjustments':['top','planAdjustments'],'health:foodAliasGroups':['health','foodAliasGroups']});
export function strictPortableProjection(db){
    const rows=portableSettingsProjection(db);
    for(const [id,[prefix,name]] of Object.entries(strictFullOnly)){
        const source=owner(db,prefix);
        if(!Object.hasOwn(source,name))continue;
        if(!Array.isArray(source[name]))throw Error('本机业务集合无效: '+id);
        rows[id]=safeSyncValue(source[name],id);
    }
    return rows;
}
export function applyStrictPortableProjection(db,rows){
    if(!isObj(rows))throw Error('同步设置格式无效');
    const settings=Object.create(null),collections=Object.create(null);
    for(const [id,value] of Object.entries(rows)){
        if(Object.hasOwn(strictFullOnly,id)){
            if(!Array.isArray(value))throw Error('同步业务集合无效: '+id);
            collections[id]=safeSyncValue(value,id);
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
    return Object.hasOwn(strictFullOnly,id)?Array.isArray(value)&&value.length===0:isPortableSettingDefault(id,value);
}
