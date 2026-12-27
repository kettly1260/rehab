// @ts-nocheck
function backupCounts(dbObj = {}) {
    const health = dbObj.health || {};
    return {
        actions: dbObj.actions?.length || 0,
        routines: dbObj.routines?.length || 0,
        history: dbObj.history?.length || 0,
        dailyPlans: dbObj.dailyPlans?.length || 0,
        workoutDrafts: dbObj.workoutDrafts?.length || 0,
        food: health.foodLogs?.length || 0,
        ...(Array.isArray(health.dailyActivity) ? { dailyActivity: health.dailyActivity.length } : {}),
        exercise: health.exerciseLogs?.length || 0,
        weight: health.weights?.length || 0,
        rehabWeekly: health.rehabWeekly?.length || 0,
        prescriptionActions: health.prescriptionActions?.length || 0,
        advice: health.aiAdviceChat?.length || 0
    };
}

function backupObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readBackupEnvelope(payload) {
    if (!backupObject(payload)) throw new Error('备份必须是 JSON 对象');
    const wrapped = Object.hasOwn(payload, 'db');
    const db = wrapped ? payload.db : payload;
    if (!backupObject(db)) throw new Error('备份数据库格式无效');
    const top = ['actions', 'routines', 'history', 'dailyPlans', 'workoutDrafts'];
    const health = ['foodLogs', 'exerciseLogs', 'dailyActivity', 'weights', 'rehabWeekly', 'prescriptionActions', 'aiAdviceChat'];
    if (![...top, 'health', 'schemaVersion'].some((key) => Object.hasOwn(db, key))) throw new Error('未识别到训练助手数据');
    if (Object.hasOwn(db, 'health') && !backupObject(db.health)) throw new Error('备份健康数据格式无效');
    for (const [parent, keys] of [[db, top], [db.health || {}, health]]) {
        for (const key of keys) {
            if (Object.hasOwn(parent, key) && (!Array.isArray(parent[key]) || !parent[key].every(backupObject))) {
                throw new Error(`备份集合 ${key} 格式无效`);
            }
        }
    }
    const meta = wrapped ? payload : {};
    if (Object.hasOwn(meta, 'checksum') && (typeof meta.checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(meta.checksum))) {
        throw new Error('备份文件校验失败：checksum 格式无效');
    }
    return { db, meta };
}

function buildBackupImportPlan(options = {}) {
    const meta = options.meta || {};
    const nextDb = options.nextDb || {};
    const localDb = options.localDb || {};
    const localSchemaVersion = Number(options.localSchemaVersion || 1);
    const schemaVersion = Number(meta.schemaVersion || nextDb.schemaVersion || 0);
    const remoteCounts = backupCounts(nextDb);
    const localCounts = backupCounts(localDb);
    const countRisks = Object.entries(remoteCounts).flatMap(([key, value]) => {
        const local = Number(localCounts[key] || 0);
        const remote = Number(value || 0);
        if (local > 0 && remote < local * 0.5) {
            return [{
                key,
                local,
                remote,
                message: `远端 ${key} 数量(${remote})远小于本地(${local})，导入后将丢失大量数据，是否继续？`
            }];
        }
        return [];
    });
    const schemaRisk = schemaVersion > localSchemaVersion
        ? {
            remote: schemaVersion,
            local: localSchemaVersion,
            message: `备份文件 schemaVersion(${schemaVersion}) 高于本地(${localSchemaVersion})，导入可能导致兼容问题，是否继续？`
        }
        : null;

    const newerSessionRisk = Array.isArray(localDb.history) && localDb.history.some((h) => {
        if (!h || h.deleted) return false;
        const ts = Number(h.updatedAt || 0);
        const exportedTs = Number(meta.exportedAt ? Date.parse(meta.exportedAt) : 0);
        return exportedTs > 0 && ts > exportedTs;
    });
    return {
        fileName: String(options.fileName || ''),
        checksumStatus: options.checksumStatus || 'missing',
        schemaRisk,
        countRisks,
        newerSessionRisk,
        remoteCounts,
        localCounts,
        needsInitialConfirm: true,
        needsFinalConfirm: true,
        needsSchemaConfirm: !!schemaRisk,
        needsCountConfirm: countRisks.length > 0 || newerSessionRisk
    };
}

const backupImportPure = {
    backupCounts,
    readBackupEnvelope,
    buildBackupImportPlan
};

if (typeof window !== 'undefined') {
    window.backupImportPure = window.backupImportPure || backupImportPure;
}

export {
    backupCounts,
    readBackupEnvelope,
    buildBackupImportPlan,
    backupImportPure
};

export default backupImportPure;
