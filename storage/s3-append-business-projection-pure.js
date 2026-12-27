// Candidate projection boundary. Deliberately not used by production until
// migration, native CAS receipt/UI conflict review and full tests pass.
import { normalizeNetworkDefaults } from '../search-policy-pure.mjs';
import { buildLocalRestoreSnapshot } from './local-restore-merge.js';
import { normalizeBackupAiCipher, inspectBackupAiCipher } from './local-backup-ai.js';
import { hasMeaningfulHealthProfile, mergeAdviceRecord, mergeDailyActivityRecord } from '../sync-pure.js';
import { mergeDoseV2Records, mergeWorkoutDraftRecord } from '../training-migration-pure.js';

import { TOP_COLLECTIONS as topCollections, HEALTH_COLLECTIONS as healthCollections,
    APPEND_TOP_SETTINGS as topSettings, PORTABLE_HEALTH as healthSettings,
    PORTABLE_PREFS as prefSettings, PORTABLE_BRIDGE as bridgeSettings,
    LOCAL_ONLY_TOP as localOnlyTop, LOCAL_ONLY_HEALTH as localOnlyHealth,
    safeSyncValue as safeValue, stableFieldValue as stable, auditPreferenceFields, auditSyncRootFields,
    isPortableSettingDefault, SensitiveSettingError, validateExcludedSettings, validateAppendSettingRow, classifySensitiveSettings } from './sync-field-policy-pure.js';
const isObj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const fail=message=>{throw new Error(message);};
const APPEND_DEFAULTS={
    'top:voice':{priority:'online-first',engines:[],cache:true,timeoutMs:4000},
    'top:aiProfiles':[],'top:aiActiveId':'','top:aiRequestTimeoutMs':300000,'top:aiTaskRoutes':{},'top:aiTrash':[],
    'top:aiSearchConfig':{searchSchemaVersion:1,searchProviders:[],networkDefaults:normalizeNetworkDefaults({})}
};
function defaultValue(id,value) {
    return isPortableSettingDefault(id,value)||(Object.hasOwn(APPEND_DEFAULTS,id)&&stable(APPEND_DEFAULTS[id])===stable(value));
}
function collection(db,entity) {
    return topCollections.includes(entity)?db[entity]:db.health?.[entity];
}
function nativeRow(entity,row) {
    if(!isObj(row))fail('本机记录无效: '+entity);
    const value=safeValue(row,entity);
    if(entity==='foodAliasGroups'&&!value.deleted) {
        const name=String(value.canonical||'').normalize('NFKC').trim().toLowerCase();
        if(!name)fail('食物别名缺少唯一名称');
        value.id='food-alias:'+encodeURIComponent(name);
    }
    if(typeof value.id!=='string'||!value.id)fail('本机记录缺少稳定 ID: '+entity);
    return value;
}
function settingsRows(db,excluded) {
    const rows=[];
    for(const [prefix,owner,names] of [['top',db,topSettings],['health',db.health||{},healthSettings],
        ['pref',db.prefs||{},prefSettings],['bridge',db.prefs?.healthBridge||{},bridgeSettings]]) {
        for(const name of names) {
            const raw=Object.hasOwn(owner,name)?owner[name]:prefix==='pref'&&name==='plan'&&Object.hasOwn(owner,'rehab')?owner.rehab:undefined;
            if(raw===undefined)continue;
            const id=prefix+':'+name;
            // Even a previously isolated setting is checked for noncredential
            // schema violations; never turn structural errors into omissions.
            let value;
            try { value=safeValue(raw,id,true,true); }
            catch(error){if(!(error instanceof SensitiveSettingError))throw error;excluded.add(id);continue;}
            if(excluded.has(id))continue;
            if(prefix==='top'&&name==='aiSearchConfig'&&isObj(value))
                value.networkDefaults={...value.networkDefaults,...normalizeNetworkDefaults(value.networkDefaults)};
            rows.push({id:prefix+':'+name,value});
        }
    }
    return rows;
}

// Explicitly enumerate omissions. Unknown fields block migration rather than
// quietly advertising complete equivalence of the two protocols.
export function auditBusinessSnapshot(db) {
    return {...auditSyncRootFields(db),localOnlyTop:localOnlyTop.filter(k=>Object.hasOwn(db,k)),...auditPreferenceFields(db)};
}
export function projectBusinessSnapshot(db,{seed=false,joinClean=false,localDefaults={},priorRevisions={},excludedSettings=/** @type {string[]} */([])}={}) {
    if(!isObj(db)||!isObj(db.health))fail('完整业务数据库尚未就绪');
    const audit=auditBusinessSnapshot(db);
    if(audit.unknownTop.length||audit.unknownHealth.length||audit.unknownPrefs.length||audit.unknownBridge.length) {
        // The review UI can explain this local schema gate without exposing any
        // values, record IDs, credentials or arbitrary user-defined key text.
        const describe = keys => ({count:keys.length,names:keys.filter(k=>
            /^[A-Za-z_$][A-Za-z0-9_$]{0,47}$/.test(k)&&
            !/(?:key|secret|token|pass|auth|cookie|credential|session|bearer)/i.test(k)).sort().slice(0,20)});
        throw Object.assign(new Error('本机存在未纳入新增协议的字段，同步已暂停。此问题不是云端冲突；请打开审阅查看字段清单，保留本机备份，等待兼容修复。'),{
            name:'AppendSchemaUnsupportedError',schemaAudit:{top:describe(audit.unknownTop),health:describe(audit.unknownHealth),prefs:describe(audit.unknownPrefs),bridge:describe(audit.unknownBridge)}
        });
    }
    const entities={};
    for(const entity of [...topCollections,...healthCollections]) {
        const input=collection(db,entity);
        if(input!==undefined&&!Array.isArray(input))fail('本机记录集合无效: '+entity);
        entities[entity]=(input||[]).map(row=>nativeRow(entity,row));
    }
    const profile=db.health.profile;
    const defaultProfile={gender:'male',age:null,conditions:[],examResults:[],allergies:[],preferences:{equipment:[],sports:[]},vitals:{restingHR:null}};
    const profileFields=Object.entries(profile||{}).filter(([key,value])=>!['id','updatedAt','createdAt','deleted','deletedAt'].includes(key)
        && value!==null&&value!==''&&stable(value)!==stable(defaultProfile[key]));
    entities.healthProfile=hasMeaningfulHealthProfile(profile)||profileFields.length||profile?.deleted?[{...safeValue(profile,'healthProfile'),id:'health-profile'}]:[];
    entities.aiInsightCache=db.health.aiInsightCache?[{...nativeRow('aiInsightCache',db.health.aiInsightCache),id:'ai-insight-cache'}]:[];
    const cipher=inspectBackupAiCipher(db);
    if(cipher.status==='invalid'||cipher.status==='conflict')fail('AI 加密配置须先修复或明确处理冲突');
    entities.aiCipher=cipher.status==='present'?[{id:'ai-cipher',payload:normalizeBackupAiCipher(cipher.cipher),updatedAt:db.aiCipher?.updatedAt||0,deleted:false}]
        :cipher.status==='deleted'?[{id:'ai-cipher',deleted:true,updatedAt:db.aiCipher?.updatedAt||0}]:[];
    const excluded=new Set(classifySensitiveSettings(db,excludedSettings));
    const rows=settingsRows(db,excluded), suppressed={...localDefaults};
    const settings=rows.filter(row=>!excluded.has(row.id));
    for(const id of excluded)delete suppressed[id];
    entities.settings=settings.filter(row=>{
        const value=stable(row.value);
        if(joinClean&&defaultValue(row.id,row.value)){suppressed[row.id]=value;return false;}
        if(!seed&&!joinClean&&suppressed[row.id]===value)return false;
        // Reading the optional health inbox materializes its defaults on both
        // clients. It isn't a deliberate settings change and must not invent an
        // edit for a setting that never existed in the acknowledged cloud scope.
        if(!seed&&!joinClean&&!Object.hasOwn(priorRevisions,JSON.stringify(['settings',row.id]))&&defaultValue(row.id,row.value)){
            suppressed[row.id]=value;return false;
        }
        return true;
    });
    if(joinClean&&Object.values(entities).some(rows=>rows.length))fail('本机并非空白设备，请明确迁移已有业务记录');
    return {entities,localDefaults:suppressed,excludedSettings:[...excluded].sort(),audit};
}

function byId(rows,id){return (rows||[]).find(row=>row.id===id);}
function nestedProjection(entity,old,row) {
    if(!old||old.deleted||row.deleted)return row;
    if(entity==='dailyActivity')return mergeDailyActivityRecord(old,row);
    if(entity==='aiAdviceChat'&&Array.isArray(old.versions)&&Array.isArray(row.versions)){
        const merged=mergeAdviceRecord(old,row);
        return {...row,versions:merged.versions};
    }
    if(entity==='workoutDrafts'){
        const merged=mergeWorkoutDraftRecord(old,row);
        if(merged.conflicts?.length)fail('训练草稿存在需要人工审阅的合并冲突');
        return merged.draft;
    }
    if(['actions','routines','dailyPlans'].includes(entity)&&(old.doseV2||row.doseV2)) {
        const merged=mergeDoseV2Records(old,row);
        if(merged.conflicts?.length)fail('训练处方存在需要人工审阅的合并冲突');
        return merged.record;
    }
    if(['dailyPlans','rehabWeekly','prescriptionActions'].includes(entity)) {
        const top=entity==='dailyPlans';
        const packet=records=>top?{health:{},[entity]:records}:{health:{[entity]:records}};
        const merged=buildLocalRestoreSnapshot(packet([old]),packet([row]),'merge');
        const entry=collection(merged,entity)[0];
        if(entity==='dailyPlans') return {...row,items:entry.items};
        if(entity==='rehabWeekly')return {...row,actions:entry.actions};
        // Restrictive catalog status is preserved by the existing restore rule.
        if(entry.status!==row.status) return {...row,status:entry.status};
    }
    return row;
}
function applySettings(next,rows,suppressed,excluded) {
    for(const row of rows||[]) {
        const [prefix,name,...rest]=row.id.split(':');
        const names={top:topSettings,health:healthSettings,pref:prefSettings,bridge:bridgeSettings}[prefix];
        if(rest.length||!names?.includes(name))fail('云端配置字段未授权');
        // Validate remote contents even when an isolated local value wins.
        const value=validateAppendSettingRow(row);
        if(excluded.has(row.id))continue;
        if(row.deleted)fail('配置删除需要明确重置值，不能应用无值墓碑');

        const owner=prefix==='top'?next:prefix==='health'?next.health:prefix==='pref'?(next.prefs ||= {}):((next.prefs ||= {}).healthBridge ||= {});
        owner[name]=structuredClone(value);
        delete suppressed[row.id];
    }
}
// The caller passes only verified conflict-free causal projection. All entities
// and scoped receipt commit together via native local CAS; local-only domains
// never come from remote data.
export function applyBusinessProjection(local,remote,receipt,{localDefaults={},excludedSettings=/** @type {string[]} */([])}={}) {
    if(!isObj(local)||!isObj(local.health)||!isObj(remote)||!isObj(receipt))fail('业务投影参数无效');
    const next=structuredClone(local), suppressed={...localDefaults}, excluded=new Set(validateExcludedSettings(excludedSettings));
    for(const id of excluded)delete suppressed[id];
    const supported=new Set([...topCollections,...healthCollections,'healthProfile','aiInsightCache','aiCipher','settings']);
    for(const [entity,rows] of Object.entries(remote)){
        if(!supported.has(entity)||!Array.isArray(rows))fail('未知云端业务集合');
        if(entity==='settings')continue;
        if(['healthProfile','aiInsightCache','aiCipher'].includes(entity)){
            if(rows.length>1)fail('单例业务数据存在冲突');
            const row=rows[0];
            if(!row)continue;
            if(entity==='aiCipher'){
                const existing=inspectBackupAiCipher(local);
                if(existing.status==='conflict'||existing.status==='invalid')fail('本机 AI 密文未完成审阅');
                if(!row.deleted){
                    const cipher=normalizeBackupAiCipher(row.payload);
                    if(!cipher)fail('云端 AI 密文格式无效');
                    if(existing.cipher&&stable(existing.cipher)!==stable(cipher))fail('AI 密文不同，请使用现有冲突选择流程');
                    next.aiCipher={id:'ai-cipher',payload:cipher,updatedAt:row.updatedAt||0,deleted:false};
                    next.encryptedAi=cipher;
                }else{next.aiCipher={id:'ai-cipher',deleted:true,updatedAt:row.updatedAt||0};next.encryptedAi=null;}
            }else{
                const existing=next.health[entity==='healthProfile'?'profile':'aiInsightCache'];
                const safe=safeValue(row,entity);
                if(entity==='healthProfile'){if(row.id!=='health-profile')fail('健康档案 ID 无效');next.health.profile={...safe,id:existing?.id||safe.id};}
                else next.health.aiInsightCache=row.deleted?null:safe;
            }
            continue;
        }
        const original=(collection(local,entity)||[]).map(row=>nativeRow(entity,row));
        const result=rows.map(row=>{
            const safe=nativeRow(entity,row);
            if(safe.id!==row.id)fail('记录 ID 与业务身份不一致');
            return nestedProjection(entity,byId(original,row.id),safe);
        });
        if(topCollections.includes(entity))next[entity]=result;
        else next.health[entity]=result;
    }
    applySettings(next,remote.settings,suppressed,excluded);
    next.syncMeta={...(local.syncMeta||{}),appendCredentialQuarantine:[...excluded].sort(),appendReceipt:{...receipt,localDefaults:suppressed,excludedSettings:[...excluded].sort()}};
    return next;
}
