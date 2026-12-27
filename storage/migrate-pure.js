/**
 * @param {Record<string, unknown>} db
 * @param {number} [fallbackTs]
 */
export function migrateLegacyState(db, fallbackTs = Date.now()) {
    const next = JSON.parse(JSON.stringify(db || {}));
    next.schemaVersion = Number(next.schemaVersion || 0);
    next.actions = Array.isArray(next.actions) ? next.actions : [];
    next.routines = Array.isArray(next.routines) ? next.routines : [];
    next.history = Array.isArray(next.history) ? next.history : [];
    next.health = next.health && typeof next.health === 'object' ? next.health : {};
    next.health.weights = Array.isArray(next.health.weights) ? next.health.weights : [];
    next.health.foodLogs = Array.isArray(next.health.foodLogs) ? next.health.foodLogs : [];
    next.health.dailyActivity = Array.isArray(next.health.dailyActivity) ? next.health.dailyActivity : [];
    next.health.exerciseLogs = Array.isArray(next.health.exerciseLogs) ? next.health.exerciseLogs : [];
    next.health.reports = Array.isArray(next.health.reports) ? next.health.reports : [];
    next.health.aiAdviceChat = Array.isArray(next.health.aiAdviceChat) ? next.health.aiAdviceChat : [];
    next.health.profile = next.health.profile && typeof next.health.profile === 'object' ? next.health.profile : {};
    next.aiTemplates = Array.isArray(next.aiTemplates) ? next.aiTemplates : [];
    next.aiTemplateActiveId = next.aiTemplateActiveId || '';
    next.aiTrash = Array.isArray(next.aiTrash) ? next.aiTrash : [];
    next.aiCipher = next.aiCipher && typeof next.aiCipher === 'object' ? next.aiCipher : null;
    next.cache = next.cache && typeof next.cache === 'object' ? next.cache : {};
    next.cache.prByAction = next.cache.prByAction && typeof next.cache.prByAction === 'object' ? next.cache.prByAction : {};
    next.cache.prUpdatedAt = Number(next.cache.prUpdatedAt || 0);
    next.schemaVersion = Math.max(next.schemaVersion || 0, 3);
    next.syncMeta = next.syncMeta && typeof next.syncMeta === 'object' ? next.syncMeta : {};
    const patch = (item, prefix) => ({
        id: item.id || `${prefix}-${fallbackTs}`,
        updatedAt: Number(item.updatedAt || fallbackTs),
        deleted: !!item.deleted,
        ...item
    });
    next.actions = next.actions.map(item => patch(item, 'action'));
    next.routines = next.routines.map(item => patch(item, 'routine'));
    next.history = next.history.map(item => patch(item, 'history'));
    next.health.weights = next.health.weights.map(item => patch(item, 'weight'));
    next.health.foodLogs = next.health.foodLogs.map(item => patch(item, 'food'));
    next.health.exerciseLogs = next.health.exerciseLogs.map(item => patch(item, 'exercise'));
    next.health.reports = next.health.reports.map(item => patch(item, 'health-report'));
    next.health.aiAdviceChat = next.health.aiAdviceChat.map(item => patch(item, 'advice'));
    next.health.profile = patch(next.health.profile, 'profile');
    return next;
}

export function splitLargeCollections(db) {
    const source = stripInternalStorageFields(db) || {};
    source.health = source.health && typeof source.health === 'object' ? source.health : {};
    const history = Array.isArray(source.history) ? source.history : [];
    const advice = Array.isArray(source.health.aiAdviceChat) ? source.health.aiAdviceChat : [];
    source.history = [];
    source.health.aiAdviceChat = [];
    return { meta: source, history, advice };
}

export function hydrateLargeCollections(meta, large = {}) {
    const next = stripInternalStorageFields(meta) || {};
    next.health = next.health && typeof next.health === 'object' ? next.health : {};
    next.history = Array.isArray(large.history) ? large.history : (Array.isArray(next.history) ? next.history : []);
    next.health.aiAdviceChat = Array.isArray(large.advice)
        ? large.advice
        : (Array.isArray(next.health.aiAdviceChat) ? next.health.aiAdviceChat : []);
    return next;
}

export function pickLargestCollection(...candidates) {
    return candidates
        .filter(Array.isArray)
        .reduce((best, item) => (item.length > best.length ? item : best), []);
}

export function recoverLargeCollections(meta, sources = {}) {
    return hydrateLargeCollections(meta, {
        history: pickLargestCollection(
            meta?.history,
            sources.idbHistory,
            sources.localHistory,
            sources.legacyHistory,
            sources.idbMetaHistory
        ),
        advice: pickLargestCollection(
            meta?.health?.aiAdviceChat,
            sources.idbAdvice,
            sources.localAdvice,
            sources.legacyAdvice,
            sources.idbMetaAdvice
        )
    });
}

function stripInternalStorageFields(value) {
    if (!value || Object.prototype.toString.call(value) !== '[object Object]') return value;
    const next = JSON.parse(JSON.stringify(value));
    delete next.largeCollections;
    return next;
}
