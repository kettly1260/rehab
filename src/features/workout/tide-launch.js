const SOURCE_CHANGED = '动作已变更，请返回动作库重新核对。';
const UNAVAILABLE = '这个动作暂不能单独开练，请先核对剂量和处方限制。';

export function canStartWorkoutSolo(choice) {
    return Boolean(choice?.choiceId && ['manual', 'prescription'].includes(choice.kind)
        && !choice.archivedSource && !choice.missingDose && !choice.missingPaths?.length
        && !choice.policy?.blocked && !choice.policy?.riskConfirmRequired);
}

function sourceFingerprint(choice) {
    return JSON.stringify(choice, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
        : value);
}

/** Build one transient item. Preview is pure; never import or patch draft-free. */
export function createSoloWorkoutLaunch(host, choice, current) {
    const catalog = host.trainingCatalogPure;
    const dose = host.trainingDosePure;
    if (!canStartWorkoutSolo(choice) || !catalog?.buildExerciseCatalog || !catalog.previewImport || !dose?.createWorkoutDraft) return null;
    const fingerprint = sourceFingerprint(choice);
    const match = db => {
        const row = catalog.buildExerciseCatalog(db || {}).choices.find(item => item.choiceId === choice.choiceId);
        return canStartWorkoutSolo(row) && sourceFingerprint(row) === fingerprint ? row : null;
    };
    const accepted = match(host.data?.db);
    if (!accepted) return null;
    const preview = catalog.previewImport({}, [accepted], { mode: 'append', duplicatePolicy: 'add-duplicate' });
    const [item] = preview.pendingItems;
    if (preview.pendingItems.length !== 1 || !item || preview.missingItems.length || preview.riskItems.length) return null;
    const draft = dose.createWorkoutDraft({ id: 'draft-ephemeral-' + item.itemId, context: { kind: 'free' }, items: [item] });
    return {
        current,
        select: () => current() && match(host.data?.db) ? draft : null,
        async verify() {
            const data = host.data;
            if (data?._storageMode !== 'idb') return match(data?.db) ? '' : SOURCE_CHANGED;
            const db = await host.storageIdb?.get?.(data.DB_KEY);
            return db && match(db) ? '' : SOURCE_CHANGED;
        }
    };
}

export async function startWorkoutSolo(view, choice) {
    const { host, root } = view;
    const route = host.location?.hash;
    const current = () => root.classList.contains('active') && !view.active && route === host.location?.hash
        && !host.workout?.planContext && !host.data?.activeRun;
    if (!current()) return false;
    const launch = createSoloWorkoutLaunch(host, choice, current);
    if (!launch) {
        host.toast?.show?.(UNAVAILABLE, 'info');
        return false;
    }
    return (await host.workout?.toggle?.({ workoutLaunch: launch })) === true;
}
