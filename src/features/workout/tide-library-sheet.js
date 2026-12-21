const titles = { all: '完整动作库', prescription: '处方动作', routine: '方案库' };
const icons = { strength: 'fitness_center', recovery: 'health_and_safety', rehab: 'health_and_safety', cardio: 'directions_run', stretch: 'self_improvement' };
const hiddenKinds = new Set(['daily-plan', 'confirmed-ai', 'routine']);

/** Return the same eligible rows for the four-item preview and full sheet. */
export function selectWorkoutLibraryRows(view, {
    library = view.library || 'all',
    query = library === 'routine' ? '' : view.root.querySelector('.tw-search input')?.value || '',
    gear = view.gear || ''
} = {}) {
    const { host } = view;
    if (library === 'routine') {
        const needle = query.trim().toLowerCase();
        return (host.data?.db?.routines || []).filter(record => record?.id && !record.deleted && !record.deletedAt
            && [record.name, ...(Array.isArray(record.tags) ? record.tags : [])].join(' ').toLowerCase().includes(needle));
    }
    const api = host.trainingCatalogPure;
    if (!api?.searchExerciseCatalog) return [];
    const catalog = view.catalog || api.buildExerciseCatalog?.(host.data?.db || {});
    return api.searchExerciseCatalog(catalog, { sourceFilter: library, query })
        .filter(item => !hiddenKinds.has(item.kind) && (!gear || item.equipment?.trim() === gear));
}

export function workoutLibraryOptions(rows, { library, onChoice, onRoutine }) {
    const routines = library === 'routine';
    return rows.map(row => routines ? {
        title: row.name || '个人方案',
        caption: `${row.actions?.length || 0} 个动作`,
        glyph: 'library_books',
        run: () => onRoutine(row)
    } : {
        title: row.name || '训练动作',
        caption: [row.bodyPart || row.bodyParts?.join('、'), row.dosage || row.sourceLabel].filter(Boolean).join(' · '),
        glyph: icons[row.category] || 'fitness_center',
        disabled: Boolean(row.policy?.blocked),
        run: () => { if (!row.policy?.blocked) onChoice(row); }
    });
}

/** @param {{view:any, button:HTMLElement|null, allowed:()=>boolean, onChoice:(row:any)=>void, onRoutine:(row:any)=>void, library?:string}} options */
export async function openWorkoutLibrarySheet({ view, button, allowed, onChoice, onRoutine, library: targetLibrary }) {
    if (!allowed()) return;
    const [, { openWorkoutInfo }] = await Promise.all([view.host.loadAppCss('65-tide-training-sheet'), import('./tide-live-info.js')]);
    if (!allowed()) return;
    // A direct shortcut into the routine library should not inherit an exercise search.
    const library = targetLibrary || view.library || 'all';
    const rows = selectWorkoutLibraryRows(view, { library, ...(targetLibrary ? { query: '' } : {}) });
    openWorkoutInfo({ view, button, type: 'options', allowed, content: {
        title: `${titles[library] || titles.all} · ${rows.length} 项`,
        note: rows.length ? '' : library === 'routine' ? '暂无匹配方案。' : '暂无匹配动作。',
        options: workoutLibraryOptions(rows, { library, onChoice, onRoutine })
    } });
}
