import { mergeAdviceRecord, mergeDailyActivityRecord, mergeCoachTitle } from '../sync-pure.js';
import { portableSettingsProjection, applyPortableSettingsProjection, TOP_COLLECTIONS, HEALTH_COLLECTIONS } from './sync-field-policy-pure.js';

// A local data restore does not change the device, cloud target, credentials,
// provider configuration, active runtime session, or local sync cursors.
const topCollections = TOP_COLLECTIONS;
const healthCollections = HEALTH_COLLECTIONS.filter(name=>name!=='dailyActivity'&&name!=='bodyGoalDrafts');
// Keep the pre-existing timestamp comparison for established health settings.
// Newer unversioned preferences never overwrite an existing local choice in merge.
const datedHealthSettings = new Set(['goalType', 'bodyPlan', 'weightPlan', 'dietGoal', 'weeklyGoalSessions', 'trainingLabelClassifications']);
const unsafeKeys = new Set([
    'proto', 'constructor', 'prototype', 'authorization', 'cookie', 'apikey', 'apikeys',
    'password', 'passwords', 'passphrase', 'secret', 'secrets', 'secretkey', 'token',
    'tokens', 'apitoken', 'accesstoken', 'refreshtoken', 'accesskey', 'accesskeyid',
    'secretaccesskey', 'privatekey', 'clientsecret', 'credentials', 'credential', 'bearertoken',
    'cipher', 'aicipher', 'encryptedai', 'encryptedcredentials', 'syncmeta',
    'syncconfig', 'pendingqueue', 'deviceid', 'cfg', 'backuprestorelegacykey'
]);
const legacyMarker = '__backupRestoreLegacyKey';
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasId = id => (typeof id === 'string' && id.trim().length > 0) || (typeof id === 'number' && Number.isFinite(id));
const keyFor = value => typeof value + ':' + value;
const deleted = record => Boolean(record?.deleted || record?.deletedAt);

function cleanArchive(value) {
    if (Array.isArray(value)) return value.map(cleanArchive);
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value)
        .filter(([key]) => !unsafeKeys.has(key.toLowerCase().replace(/[^a-z0-9]/g, '')))
        .map(([key, child]) => [key, cleanArchive(child)]));
}

function stamp(...values) {
    return Math.max(0, ...values.map(value => {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (typeof value !== 'string' || !value) return 0;
        const number = Number(value);
        const time = Number.isFinite(number) ? number : Date.parse(value);
        return Number.isFinite(time) ? time : 0;
    }));
}

function latestTime(record) {
    return stamp(record?.updatedAt, record?.deletedAt, record?.createdAt, record?.doneAt, record?.feedback?.doneAt);
}

function chooseRecord(local, incoming) {
    const localTime = latestTime(local), incomingTime = latestTime(incoming);
    if (deleted(local) !== deleted(incoming)) {
        const tombstone = deleted(local) ? local : incoming;
        const live = deleted(local) ? incoming : local;
        // An old archive without an explicit, newer restore must not revive a deleted record.
        return live.deleted === false && latestTime(live) > latestTime(tombstone) ? live : tombstone;
    }
    return incomingTime > localTime ? incoming : local;
}

function stableContent(record) {
    if (Array.isArray(record)) return '[' + record.map(stableContent).join(',') + ']';
    if (!isObject(record)) return JSON.stringify(record);
    return '{' + Object.keys(record).filter(key => key !== legacyMarker).sort()
        .map(key => JSON.stringify(key) + ':' + stableContent(record[key])).join(',') + '}';
}

function hashContent(value) {
    let a = 2166136261, b = 2654435761;
    for (let i = 0; i < value.length; i++) {
        const byte = value.charCodeAt(i);
        a = Math.imul(a ^ byte, 16777619);
        b = Math.imul(b ^ byte, 2246822519);
    }
    return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

function identityContent(row, idField) {
    return stableContent(Object.fromEntries(Object.entries(row).filter(([key]) => key !== idField)));
}

function normalizeRows(records, label, idField, usedIds, generatedIds, exactIds) {
    const rows = new Map();
    const repeats = new Map();
    for (const row of records) {
        if (!isObject(row)) throw new Error('备份集合 ' + label + ' 中有无效记录');
        let record = row;
        let id = row[idField];
        if (!hasId(id)) {
            const stable = identityContent(row, idField);
            const occurrence = (repeats.get(stable) || 0) + 1;
            repeats.set(stable, occurrence);
            const marker = 'restore-legacy-' + label + '-' + hashContent(stable) + '-' + occurrence;
            // Within this call, compare full content before reusing a generated ID.
            const match = marker + ':' + stable;
            id = exactIds.get(stable)?.[occurrence - 1] ?? generatedIds.get(match);
            if (!id) {
                id = marker;
                let suffix = 0;
                while (usedIds.has(keyFor(id)) && usedIds.get(keyFor(id)) !== match) {
                    const prior = usedIds.get(keyFor(id));
                    if (prior?.[legacyMarker] === marker) break;
                    id = marker + '-' + ++suffix;
                }
                generatedIds.set(match, id);
                usedIds.set(keyFor(id), match);
            }
            record = { ...row, [idField]: id, [legacyMarker]: marker };
        }
        const key = keyFor(id);
        if (rows.has(key) && stableContent(rows.get(key)) !== stableContent(record)) {
            throw new Error('备份集合 ' + label + ' 含冲突的重复记录 ID');
        }
        rows.set(key, record);
    }
    return rows;
}

function arrayAt(container, name) {
    const value = container?.[name];
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error('备份集合 ' + name + ' 格式无效');
    return value;
}

function mergeRows(local, incoming, label, chooser = chooseRecord, idField = 'id') {
    const usedIds = new Map();
    for (const record of incoming) if (hasId(record?.[idField])) usedIds.set(keyFor(record[idField]), record);
    for (const record of local) if (hasId(record?.[idField])) usedIds.set(keyFor(record[idField]), record);
    const exact = (records, used) => {
        const map = new Map();
        const excluded = new Set(used.filter(row => hasId(row?.[idField])).map(row => keyFor(row[idField])));
        for (const row of records) {
            if (!hasId(row?.[idField]) || excluded.has(keyFor(row[idField]))) continue;
            const stable = identityContent(row, idField);
            if (!map.has(stable)) map.set(stable, []);
            const ids = map.get(stable);
            if (!ids.includes(row[idField])) ids.push(row[idField]);
        }
        return map;
    };
    const generatedIds = new Map();
    const rows = normalizeRows(local, label, idField, usedIds, generatedIds, exact(incoming, local));
    for (const [key, record] of normalizeRows(incoming, label, idField, usedIds, generatedIds, exact(local, incoming))) {
        rows.set(key, rows.has(key) ? chooser(rows.get(key), record) : record);
    }
    return [...rows.values()];
}

function chooseTask(local, incoming) {
    const winner = chooseRecord(local, incoming);
    if (deleted(winner)) return winner;
    // Old plan snapshots may lack a timestamp on the individual task. Do not
    // turn an already completed task back to todo when its reset cannot be dated.
    const isDone = item => item.status === 'done' || item.done === true || stamp(item.feedback?.doneAt, item.doneAt) > 0;
    if (isDone(local) !== isDone(incoming) && latestTime(local) === latestTime(incoming)) {
        return isDone(local) ? local : incoming;
    }
    return winner;
}

function chooseWithItems(label, itemKey, chooser = chooseRecord) {
    return (local, incoming) => {
        const record = chooseRecord(local, incoming);
        if (deleted(record) || (!Array.isArray(local.items) && !Array.isArray(incoming.items))) return record;
        return { ...record, items: mergeRows(arrayAt(local, 'items'), arrayAt(incoming, 'items'), label, chooser, itemKey) };
    };
}

function rxId(action) {
    const id = action?.prescriptionActionId || action?.canonicalPrescriptionActionId;
    return hasId(id) ? keyFor(id) : '';
}

function rxName(action) {
    return String(action?.name || action?.displayName || '').normalize('NFKC').trim().replace(/\s+/g, '').toLowerCase();
}

function sameRx(left, right) {
    const leftId = rxId(left), rightId = rxId(right);
    return leftId && rightId ? leftId === rightId : rxName(left) !== '' && rxName(left) === rxName(right);
}

function isStop(action) {
    const blocked = /^(paused|stopped|dropped|stop|avoid|contraindicated|暂停|停做|停止|禁止|禁忌)$/i;
    return action?.executionPolicy === 'hard_block' ||
        [action?.status, action?.latestStatus].some(status => blocked.test(String(status || '').trim()));
}

const rxWeek = record => String(record?.weekStart || record?.date || record?.visitDate || '').slice(0, 10);
const applyStop = (action, stop) => !stop || deleted(action) || isStop(action) ? action :
    { ...action, status: stop.status || 'stopped', ...(stop.executionPolicy ? { executionPolicy: stop.executionPolicy } : {}) };

function chooseWeek(local, incoming) {
    const winner = chooseRecord(local, incoming);
    if (deleted(winner) || rxWeek(local) !== rxWeek(incoming)) return winner;
    const actions = Array.isArray(winner.actions) ? winner.actions : [];
    const stops = [...arrayAt(local, 'actions'), ...arrayAt(incoming, 'actions')].filter(action => !deleted(action) && isStop(action));
    if (!stops.length) return winner;
    const kept = actions.map(action => applyStop(action, stops.find(stop => sameRx(action, stop))));
    for (const stop of stops) if (!kept.some(action => sameRx(action, stop))) kept.push(stop);
    return { ...winner, actions: kept };
}

function preserveSameWeekStops(weeks) {
    const stopsByDay = new Map();
    for (const week of weeks) {
        const date = rxWeek(week);
        if (!date || deleted(week)) continue;
        for (const action of arrayAt(week, 'actions')) {
            if (!deleted(action) && isStop(action)) {
                if (!stopsByDay.has(date)) stopsByDay.set(date, []);
                stopsByDay.get(date).push(action);
            }
        }
    }
    return weeks.map(week => {
        const stops = stopsByDay.get(rxWeek(week));
        if (deleted(week) || !stops?.length || !Array.isArray(week.actions)) return week;
        return { ...week, actions: week.actions.map(action => applyStop(action, stops.find(stop => sameRx(action, stop)))) };
    });
}

function chooseCatalog(local, incoming) {
    const winner = chooseRecord(local, incoming);
    if (deleted(winner) || isStop(winner) || latestTime(local) !== latestTime(incoming)) return winner;
    return isStop(local) ? local : isStop(incoming) ? incoming : winner;
}

function chooseAdvice(local, incoming) {
    const winner = chooseRecord(local, incoming);
    if (deleted(local) || deleted(incoming) || (!Array.isArray(local.versions) && !Array.isArray(incoming.versions))) return mergeCoachTitle(winner,local,incoming);
    // The helper chooses its second argument on a clock tie. Put the local
    // record there so active/pinned choices and version ties stay local.
    const merged = mergeAdviceRecord(incoming, local);
    merged.versions = mergeRows(arrayAt(local, 'versions'), arrayAt(incoming, 'versions'), 'advice-version')
        .sort((a, b) => stamp(a.createdAt) - stamp(b.createdAt));
    for (const key of ['activeVersionId', 'pinnedVersionId']) {
        if (Object.hasOwn(winner, key)) merged[key] = winner[key];
    }
    return mergeCoachTitle(merged,local,incoming);
}

const rules = {
    dailyActivity: mergeDailyActivityRecord,
    dailyPlans: chooseWithItems('daily-task', 'id', chooseTask),
    workoutDrafts: chooseWithItems('draft-item', 'itemId'),
    rehabWeekly: chooseWeek,
    prescriptionActions: chooseCatalog,
    aiAdviceChat: chooseAdvice
};

/** Plan a local-only data operation. Callers handle validation, confirmation,
 * transaction isolation, rollback snapshots, and publication to the current tab. */
export function buildLocalRestoreSnapshot(local, incoming, mode) {
    if (!isObject(local) || !isObject(incoming)) throw new Error('备份数据库格式无效');
    if (mode !== 'merge' && mode !== 'replace') throw new Error('请选择合并或覆盖');
    const live = structuredClone(local);
    const archive = cleanArchive(incoming);
    if (archive.health !== undefined && !isObject(archive.health)) throw new Error('备份健康数据格式无效');
    const liveHealth = isObject(live.health) ? live.health : {};
    const archiveHealth = archive.health || {};
    const reconcile = (target, source, names) => {
        for (const name of names) {
            if (mode === 'merge' && !Object.hasOwn(source, name)) continue;
            target[name] = mergeRows(mode === 'merge' ? arrayAt(target, name) : [],
                arrayAt(source, name), name, rules[name] || chooseRecord);
        }
    };
    reconcile(live, archive, topCollections);
    reconcile(liveHealth, archiveHealth, healthCollections);
    if (Object.hasOwn(archiveHealth, 'dailyActivity')) {
        reconcile(liveHealth, archiveHealth, ['dailyActivity']);
    }
    // An old archive does not know goal drafts. An explicit archive array
    // can restore/merge each direction independently without losing the other.
    if (Object.hasOwn(archiveHealth, 'bodyGoalDrafts')) {
        reconcile(liveHealth, archiveHealth, ['bodyGoalDrafts']);
        liveHealth.bodyGoalDrafts = liveHealth.bodyGoalDrafts.filter(row => ['loss', 'gain'].includes(row.id));
    }
    if (mode === 'merge' && Object.hasOwn(archiveHealth, 'rehabWeekly')) {
        liveHealth.rehabWeekly = preserveSameWeekStops(liveHealth.rehabWeekly);
    }
    // Health profile is a singleton business record, not a portable setting.
    // Its established restore/sanitization behavior remains intact.
    if (Object.hasOwn(archiveHealth, 'profile') && (mode === 'replace' || !Object.hasOwn(liveHealth, 'profile') ||
            (isObject(archiveHealth.profile) && latestTime(archiveHealth.profile) > latestTime(liveHealth.profile)))) {
        liveHealth.profile = archiveHealth.profile;
    }
    live.health = liveHealth;

    // Validate the original explicitly present values rather than the stripped
    // archive: removing a credential key before validation could mask an unsafe
    // setting. The policy limits paths and never returns provider/device state.
    const portable = portableSettingsProjection(incoming);
    const chosen = Object.fromEntries(Object.entries(portable).filter(([id, value]) => {
        if (mode === 'replace') return true;
        const [domain, key] = id.split(':');
        const owner = domain === 'top' ? live : domain === 'health' ? live.health
            : domain === 'pref' ? live.prefs : live.prefs?.healthBridge;
        // The pre-canonical prefs.rehab alias is still a local user choice.
        // An incoming canonical plan must not override that choice on merge.
        if (domain === 'pref' && key === 'plan' && isObject(owner) &&
            !Object.hasOwn(owner, key) && Object.hasOwn(owner, 'rehab')) return false;
        if (!isObject(owner) || !Object.hasOwn(owner, key)) return true;
        return domain === 'health' && datedHealthSettings.has(key) &&
            isObject(value) && latestTime(value) > latestTime(owner[key]);
    }));
    applyPortableSettingsProjection(live, chosen);
    return live;
}
