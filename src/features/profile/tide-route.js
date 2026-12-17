/** @param {{routineView?: unknown}|null} [data] */
export function resolveProfileView(data = {}) {
    const raw = String(data?.routineView || 'home');
    return ['home', 'library', 'weightloss', 'ai', 'sync', 'experiments'].includes(raw) ? raw : 'home';
}
