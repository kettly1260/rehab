// Pure typed goal commands and emergency provenance; no browser storage or network access.
export const goalScopeMismatch = () => Object.assign(new Error('目标草稿与保存范围已变化，请保留草稿后核对重试。'), { code: 'GOAL_SCOPE_MISMATCH' });
export const equalGoalValue = (a, b) => a === b || !!a && !!b && typeof a === 'object' && typeof b === 'object' &&
    Array.isArray(a) === Array.isArray(b) && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => Object.hasOwn(b, key) && equalGoalValue(a[key], b[key]));

export function projectGoal(root) {
    const h = root.health || {}, direction = h.goalType === 'gain' ? 'gain' : 'loss';
    return { direction, draft: h.bodyGoalDrafts?.find(row => row?.id === direction && !row.deleted) || null,
        reeval: h.dietGoal ? [h.dietGoal.needsReeval === true, h.dietGoal.source ?? null] : null };
}

// Mutate only a detached native root after exact committed-revision proof.
// Other metadata is compared as JSON values, independent of object key order.
/** @param {any} root @param {any} meta @param {{before:any,after:any}} command */
export function applyGoalMetadata(root, meta, { before, after }) {
    if (!root?.health || !meta || !before || !after || !['loss','gain'].includes(before.direction) ||
        before.direction !== after.direction || equalGoalValue(before, after) || !equalGoalValue(projectGoal(root), before) ||
        !Array.isArray(root.history) || root.history.length || !Array.isArray(root.health.aiAdviceChat) || root.health.aiAdviceChat.length ||
        !Number.isFinite(meta.lastModified) || meta.lastModified <= Number(root.lastModified || 0) ||
        (root.deviceId && root.deviceId !== meta.deviceId)) throw goalScopeMismatch();
    const health = { ...root.health }, next = { ...root, health, lastModified: meta.lastModified };
    if (Object.hasOwn(meta, 'deviceId')) next.deviceId = meta.deviceId;
    if (!equalGoalValue(before.draft, after.draft)) {
        const rows = health.bodyGoalDrafts ?? [];
        if (!Array.isArray(rows) || rows.some(row => row?.id === before.direction && row.deleted) ||
            rows.filter(row => row?.id === before.direction).length > 1 ||
            !after.draft || after.draft.id !== before.direction || after.draft.deleted || after.draft.deletedAt ||
            !Number.isFinite(after.draft.updatedAt) || after.draft.updatedAt <= Number(before.draft?.updatedAt || 0) ||
            Object.keys(before.draft || {}).some(key => !Object.hasOwn(after.draft, key))) throw goalScopeMismatch();
        health.bodyGoalDrafts = [...rows.filter(row => row?.id !== before.direction), after.draft];
    }
    if (!equalGoalValue(before.reeval, after.reeval)) {
        if (!health.dietGoal || before.reeval?.[0] !== false || after.reeval?.[0] !== true) throw goalScopeMismatch();
        health.dietGoal = { source: 'legacy_recommended', ...health.dietGoal, needsReeval: true };
    }
    if (!equalGoalValue(projectGoal(next), after)) throw goalScopeMismatch();
    return next;
}

/** @param {any} root @param {any} meta @param {{before:any,after:any}} command */
export function buildGoalMetadata(root, meta, command) {
    if (!meta?.health || !equalGoalValue(projectGoal(meta), command?.after)) throw goalScopeMismatch();
    const next = applyGoalMetadata(root, meta, command);
    if (!equalGoalValue(next, meta)) throw goalScopeMismatch();
    return next;
}

// Only ordinary stamped authority is supported by the first compact codec.
// Future named restored authority requires separate ready-marker proof.
export const GOAL_SLOT_KIND = 'goal-v1';
export const GOAL_SLOT_MAX_BYTES = 32768;
const ordinary = 'rehab_pro_storage';
const stamp = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const clock = value => Number.isSafeInteger(value) && value >= 0;
const record = value => !!value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
const exactKeys = (value, keys) => record(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value,key));
const draftFields = new Set(['id','updatedAt','height','activityLevel','dailyTrainMin','weeklyFreq','intensity','sportType','experience','notes',
    'currentWeightOverride','targetWeight','cycleMode','desiredDurationDays','desiredTargetDate','cycleWeeksInput',
    'requiredWeeklyChangeKg','feasibility','alternativeDays','intent']);
const intentFields = new Set(['goalType','currentWeight','targetWeight','cycleMode','desiredTargetDate','desiredDurationDays',
    'requiredWeeklyChangeKg','feasibility','alternativeDays']);
const scalar = value => value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
function boundedJson(value, depth = 0, path = new Set(), budget = {nodes:2048,chars:GOAL_SLOT_MAX_BYTES}) {
    if (--budget.nodes < 0 || depth > 16) return false;
    if (scalar(value)) return typeof value!=='string' || (budget.chars-=value.length)>=0;
    if (!(record(value) || Array.isArray(value)) || path.has(value) || Object.getOwnPropertySymbols(value).length) return false;
    const keys=Object.keys(value);
    if ((budget.chars-=keys.reduce((sum,key)=>sum+key.length,0))<0) return false;
    if (Array.isArray(value) ? keys.length!==value.length || keys.some((key,i)=>key!==String(i)) :
        Object.getOwnPropertyNames(value).length!==keys.length) return false;
    if (keys.some(key=>!Object.hasOwn(Object.getOwnPropertyDescriptor(value,key)||{},'value'))) return false;
    path.add(value);
    const ok = Object.values(value).every(child=>boundedJson(child,depth+1,path,budget));
    path.delete(value);
    return ok;
}
function validProjection(goal) {
    if (!exactKeys(goal,['direction','draft','reeval']) || !['loss','gain'].includes(goal.direction)) return false;
    const row = goal.draft, flags = goal.reeval;
    if (flags !== null && (!Array.isArray(flags) || flags.length!==2 || typeof flags[0]!=='boolean' ||
        flags[1]!==null && typeof flags[1]!=='string')) return false;
    if (row===null) return true;
    if (!record(row) || row.id!==goal.direction || !clock(row.updatedAt) || row.deleted || row.deletedAt ||
        row.notes!==undefined && (typeof row.notes!=='string' || row.notes.length>2000)) return false;
    return Object.entries(row).every(([key,value])=>{
        if (!draftFields.has(key)) return true;
        if (key==='intent') return value===null || record(value) && Object.entries(value).every(([k,v])=>!intentFields.has(k)||scalar(v));
        return scalar(value);
    });
}
// Known goal form fields may change. Unknown extension values are retained
// byte-for-byte as JSON data or the entire compact operation is unsupported.
function extensionsUnchanged(before, after, known, preserveAll = false) {
    return Object.keys(before || {}).every(key=>!preserveAll && known.has(key) || Object.hasOwn(after || {},key)) &&
        Object.keys(after || {}).every(key=>known.has(key) || Object.hasOwn(before || {},key) && equalGoalValue(before[key],after[key]));
}
function validTransition(before, after) {
    if (!validProjection(before) || !validProjection(after) || before.direction!==after.direction || equalGoalValue(before,after)) return false;
    if (!equalGoalValue(before.draft,after.draft)) {
        if (!after.draft || after.draft.updatedAt<=Number(before.draft?.updatedAt||0) ||
            !extensionsUnchanged(before.draft,after.draft,draftFields,true) ||
            !extensionsUnchanged(record(before.draft?.intent)?before.draft.intent:null,record(after.draft.intent)?after.draft.intent:null,intentFields)) return false;
    }
    const a=before.reeval,b=after.reeval;
    // Null source may represent absent or explicit null; actual native root
    // transformation below distinguishes the two and requires exact result.
    if (!equalGoalValue(a,b) && (!a || !b || a[0]!==false || b[0]!==true ||
        (a[1]===null ? b[1]!==null && b[1]!=='legacy_recommended' : a[1]!==b[1]))) return false;
    return true;
}
/** Return a detached contiguous command, or null => full/unknown scope. */
export function composeGoalCommands(first, next) {
    if (!exactKeys(first,['before','after']) || !exactKeys(next,['before','after']) || !boundedJson(first) || !boundedJson(next) ||
        !validTransition(first.before,first.after) || !validTransition(next.before,next.after) ||
        !equalGoalValue(first.after,next.before) || !validTransition(first.before,next.after)) return null;
    return JSON.parse(JSON.stringify({before:first.before,after:next.after}));
}
const slotKeys=['kind','generation','baseStamp','baseLastModified','parentCommit','parentLastModified','parentGoal','before','after','lastModified','deviceId'];
function validSlot(slot) {
    return exactKeys(slot,slotKeys) && boundedJson(slot) && slot.kind===GOAL_SLOT_KIND && slot.generation===ordinary &&
        stamp(slot.baseStamp) && clock(slot.baseLastModified) && clock(slot.lastModified) && slot.lastModified>slot.baseLastModified &&
        typeof slot.deviceId==='string' && !!slot.deviceId && validTransition(slot.before,slot.after) &&
        (slot.parentCommit===null ? slot.parentLastModified===null && slot.parentGoal===null :
            stamp(slot.parentCommit) && slot.parentCommit!==slot.baseStamp && clock(slot.parentLastModified) &&
            slot.parentLastModified>=slot.baseLastModified && slot.lastModified>slot.parentLastModified &&
            validTransition(slot.parentGoal,slot.after) && (equalGoalValue(slot.before,slot.parentGoal) || validTransition(slot.before,slot.parentGoal)));
}
function withinBound(raw) {
    return typeof raw==='string' && raw.length <= GOAL_SLOT_MAX_BYTES && new TextEncoder().encode(raw).byteLength<=GOAL_SLOT_MAX_BYTES;
}
/** @param {any} input Exact trusted provenance and detached current draft. */
export function encodeGoalSlot(input) {
    if (!record(input) || Object.keys(input).some(key=>!slotKeys.includes(key)) ||
        input.kind!==undefined && input.kind!==GOAL_SLOT_KIND) return null;
    const slot={kind:GOAL_SLOT_KIND,generation:input.generation,baseStamp:input.baseStamp,baseLastModified:input.baseLastModified,
        parentCommit:input.parentCommit??null,parentLastModified:input.parentLastModified??null,parentGoal:input.parentGoal??null,
        before:input.before,after:input.after,lastModified:input.lastModified,deviceId:input.deviceId};
    if (!validSlot(slot)) return null;
    const raw=JSON.stringify(slot);
    return withinBound(raw)?raw:null;
}
export function decodeGoalSlot(raw) {
    if (!withinBound(raw)) return null;
    try {const slot=JSON.parse(raw);return validSlot(slot)?slot:null;} catch {return null;}
}
/**
 * Read-only eligibility from actual trusted native root and stamp. Does not
 * perform CAS, update revision, replay, or remove anything. Native recovery
 * MUST rerun against same transaction's root after explicit choice.
 * @param {string} raw @param {{generation:string,stamp:string,lastModified:number,root:any}} native
 */
export function goalSlotCandidate(raw,native) {
    const slot=decodeGoalSlot(raw);
    if (!slot || !native?.root || native.root.__backupRecoveryRevision!==undefined || native.generation!==slot.generation || !stamp(native.stamp) ||
        Number(native.root.lastModified||0)!==native.lastModified || slot.lastModified<=native.lastModified) return null;
    const before=native.stamp===slot.baseStamp && native.lastModified===slot.baseLastModified ? slot.before :
        native.stamp===slot.parentCommit && native.lastModified===slot.parentLastModified ? slot.parentGoal : null;
    if (!before) return null;
    const command={before,after:slot.after};
    try {
        // Re-use exact C1 root transformation; rejects actual duplicate or
        // tombstoned row, wrong prior flags/source, device mismatch and scope.
        applyGoalMetadata(native.root,{lastModified:slot.lastModified,deviceId:slot.deviceId},command);
        return {kind:GOAL_SLOT_KIND,command,lastModified:slot.lastModified,deviceId:slot.deviceId};
    } catch{return null;}
}
/** Preserve existing full v2 compatibility candidate semantics; no compact parsing fallback. */
export function emergencyCandidate(raw,native) {
    let slot;
    try {slot=JSON.parse(raw);} catch{return null;}
    if (slot?.kind===GOAL_SLOT_KIND) return goalSlotCandidate(raw,native);
    if (slot?.kind!==undefined || !slot || slot.generation!==native?.generation || !slot.meta || typeof slot.meta!=='object') return null;
    const same=slot.baseStamp===native.stamp && slot.baseLastModified===native.lastModified;
    const parent=native.stamp!==null && slot.parentCommit===native.stamp;
    return (same||parent) && Number(slot.meta.lastModified||0)>native.lastModified ? {kind:'full',meta:slot.meta}:null;
}
/**
 * Explicit recovery choice over all compatible candidates. No prompts, writes
 * or slot deletion here; caller retains every slot. Unknown/malformed slots
 * are never returned as eligible.
 */
export function decideEmergency(candidates, choice) {
    if (!candidates.length) return {action:'durable'};
    const includesGoal=candidates.some(candidate=>candidate.kind===GOAL_SLOT_KIND);
    if (candidates.length>1) return {action:choice==='keep'?(includesGoal?'read-only':'durable'):choice==='cancel'?'read-only':'choose'};
    if (choice==='recover') return {action:'recover',candidate:candidates[0]};
    return {action:choice==='keep'||choice==='cancel'?(includesGoal?'read-only':'durable'):'choose'};
}
