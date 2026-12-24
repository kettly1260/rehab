const svg = '<svg class="tw-arc" viewBox="0 0 240 240" aria-hidden="true"><defs><linearGradient id="twWorkoutClockGradient" x2=".8" y2="1"><stop stop-color="var(--tide-chart-1)"/><stop offset=".48" stop-color="var(--tide-chart-3)"/><stop offset="1" stop-color="var(--tide-chart-4)"/></linearGradient></defs><circle cx="120" cy="120" r="110" pathLength="100" stroke="url(#twWorkoutClockGradient)" stroke-dashoffset="100"/></svg>';

export function dialOffset(host, clockText) {
    const cardio = host.cardio;
    let total = 0, value = Number.NaN;
    if (cardio?.isRunning) {
        total = 60 * Number(host.data?.db?.cardio?.target);
        value = cardio.seconds;
    } else {
        const session = host.trainingRuntime?.getSession?.();
        const phase = session?.phases?.[session.cursor];
        if (phase?.kind === 'work' && phase.completion === 'user' && phase.totalSets > 0) {
            total = Number(phase.totalSets);
            value = Number(phase.setIndex || 0) + 1;
        } else if (phase?.completion === 'timer') {
            total = Number(phase.durationSec);
            value = Number(clockText);
            if (phase.kind !== 'work') {
                // Current authoritative edits, not work/rest defaults or old phases.
                const events = session.events || [];
                for (let i = events.length - 1; i >= 0 && events[i].type !== 'phase-completed'; i -= 1) {
                    const e = events[i];
                    if (e.type === 'rest-adjusted' && e.phaseId === phase.phaseId) total += e.afterSec - e.beforeSec;
                }
            }
        }
    }
    const portion = total > 0 && Number.isFinite(value) ? Math.min(1, Math.max(0, value / total)) : 0;
    return String(100 - Math.round(100 * portion));
}

export function syncDial(view) {
    if (!view.dialWanted) return;
    if (!view.dialPaint) {
        const clock = view.old.timer.querySelector('#mainTime');
        const ring = clock.parentElement;
        if (!ring.querySelector('.tw-arc')) ring.insertAdjacentHTML('afterbegin', svg);
        const arc = ring.querySelector('.tw-arc circle');
        const paint = () => {
            if (!view.dialWanted) return;
            view.paintClockLabel(clock);
            const offset = dialOffset(view.host, clock.textContent);
            if (arc.getAttribute('stroke-dashoffset') !== offset) arc.setAttribute('stroke-dashoffset', offset);
        };
        const Watch = view.host.MutationObserver;
        const watcher = Watch ? new Watch(paint) : null;
        watcher?.observe(clock, { childList: true, characterData: true, subtree: true });
        view.dialPaint = paint;
        view.dialStop = () => {
            watcher?.disconnect();
            view.dialPaint = view.dialStop = null;
        };
    }
    view.dialPaint();
}
