// Optional startup publication only. Never acquire or alter the training lease.
export async function foreignWorkoutHint(host) {
    const lock = host.workoutTabLock;
    try {
        const lease = JSON.parse(host.localStorage.getItem('rehab_training_tab_lock') || 'null');
        const ttl = Number(host.__TRAINING_LOCK_TTL_MS__);
        const expires = Number(lease?.expiresAt || (Number(lease?.updatedAt || 0) + (Number.isFinite(ttl) && ttl >= 200 ? ttl : 12000)));
        if (lease?.tabId && lease.tabId !== lock?.getTabId?.() && Number.isFinite(expires) && expires > Date.now()) return true;
    } catch {}
    try {
        const held = await host.navigator?.locks?.query?.();
        return !lock?.hasOwnership?.() && Boolean(held?.held?.some(item => item.name === 'rehab_training_active_owner'));
    } catch { return false; }
}

export async function publishBootMirror(data, ai, render, host) {
    const publish = async () => {
        if (data._bootHadRoot && await foreignWorkoutHint(host)) return;
        ai.persistDataDb(render);
    };
    // Do not consume the user's queued save or await readiness from inside
    // data.init. A deferred optional mirror is never replayed on lock release.
    if (data._readyState === 'pending') {
        void data.ensureDataReady().then(ready => ready && publish()).catch(error => host.errorBus?.report?.('ai.boot-mirror', error));
    } else if (data._readyState !== 'failed') await publish();
}
