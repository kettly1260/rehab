// An explicit, device-only settings record. Never place it in the legacy sync snapshot.
export const TRAINING_SCHEDULE_SETTINGS_KEY = 'rehab_sol_local_schedule_v1';
export const TRAINING_SCHEDULE_LOCK = TRAINING_SCHEDULE_SETTINGS_KEY;
export const LOCAL_SCHEDULE_GOALS = Object.freeze([
    { id: 'strength', label: '力量训练' }, { id: 'cardio', label: '有氧训练' }
]);

/** @typedef {{ id: string, state: 'active' | 'paused' }} LocalGoal */
/** @typedef {{ date: string, minutes?: number, rest?: true }} LocalAvailability */
/** @typedef {{ version: 1, revision: number, goals: LocalGoal[], availability: LocalAvailability[] }} LocalScheduleSettings */
/** @typedef {Pick<Storage, 'getItem' | 'setItem'>} ScheduleStorage */

function only(value, keys) {
    return value && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).every((key) => keys.includes(key));
}

function validDate(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

/** @returns {LocalScheduleSettings | null} */
function normalize(record) {
    if (!only(record, ['version', 'revision', 'goals', 'availability']) ||
        record.version !== 1 || !Number.isSafeInteger(record.revision) || record.revision < 1 ||
        !Array.isArray(record.goals) || record.goals.length > 32 ||
        !Array.isArray(record.availability) || record.availability.length > 366) return null;
    const goalIds = new Set();
    for (const goal of record.goals) {
        if (!only(goal, ['id', 'state']) || typeof goal.id !== 'string' ||
            !/^[a-z][a-z0-9-]{0,47}$/.test(goal.id) || goalIds.has(goal.id) ||
            !['active', 'paused'].includes(goal.state)) return null;
        goalIds.add(goal.id);
    }
    const days = new Set();
    for (const day of record.availability) {
        if (!only(day, ['date', 'minutes', 'rest']) || !validDate(day.date) || days.has(day.date) ||
            (Object.hasOwn(day, 'minutes') && (!Number.isInteger(day.minutes) || day.minutes < 0 || day.minutes > 1440)) ||
            (Object.hasOwn(day, 'rest') && day.rest !== true) ||
            (!Object.hasOwn(day, 'minutes') && day.rest !== true)) return null;
        days.add(day.date);
    }
    return {
        version: 1,
        revision: record.revision,
        goals: record.goals.map(({ id, state }) => ({ id, state })),
        availability: record.availability.map(({ date, minutes, rest }) => ({
            date, ...(minutes === undefined ? {} : { minutes }), ...(rest ? { rest: true } : {})
        }))
    };
}

/** @param {ScheduleStorage} storage */
export function readTrainingScheduleSettings(storage) {
    try {
        const raw = storage.getItem(TRAINING_SCHEDULE_SETTINGS_KEY);
        if (raw === null) return { state: 'unset', revision: 0, settings: null };
        const settings = normalize(JSON.parse(raw));
        return settings
            ? { state: 'ready', revision: settings.revision, settings }
            : { state: 'invalid', revision: null, settings: null };
    } catch {
        return { state: 'invalid', revision: null, settings: null };
    }
}

/**
 * Explicit confirmation supplies a whole validated draft. Snapshot it before waiting
 * so an edit made while the lock is queued cannot enter a previous confirmation.
 * @param {ScheduleStorage} storage
 * @param {Pick<LockManager, 'request'> | null | undefined} locks
 * @param {number} baseRevision
 * @param {Pick<LocalScheduleSettings, 'goals' | 'availability'>} draft
 */
export async function saveTrainingScheduleSettings(storage, locks, baseRevision, draft) {
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 0 || !only(draft, ['goals', 'availability'])) {
        return { ok: false, reason: 'invalid_draft' };
    }
    const next = normalize({ ...draft, version: 1, revision: baseRevision + 1 });
    if (!next) return { ok: false, reason: 'invalid_draft' };
    if (typeof locks?.request !== 'function') return { ok: false, reason: 'lock_unavailable' };
    try {
        return await locks.request(TRAINING_SCHEDULE_LOCK, () => {
            const current = readTrainingScheduleSettings(storage);
            if (current.state === 'invalid') return { ok: false, reason: 'unreadable_settings' };
            if (current.revision !== baseRevision) return { ok: false, reason: 'stale_revision' };
            storage.setItem(TRAINING_SCHEDULE_SETTINGS_KEY, JSON.stringify(next));
            return { ok: true, settings: next };
        });
    } catch {
        return { ok: false, reason: 'storage_unavailable' };
    }
}
