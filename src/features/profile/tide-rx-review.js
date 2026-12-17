// Convert the AI extraction into a partial-update review. The saved prescription
// and the entered text are authoritative, never the model's status/dose guesses.
const STOP = /停做|暂停|不要做|禁止|先别做|停止|禁忌|停练/;
const CONDITIONAL = /如果|若|一旦|倘若|出现|当.{0,15}时/;
const PAST = /(?:之前|此前|先前|原来|上次|旧版|原本)(?:已)?停做/;
const live = items => (Array.isArray(items) ? items : []).filter(item => item && !item.deleted && !item.deletedAt);
const word = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');
const names = item => [item.name, item.displayName, item.canonicalName].map(word).filter(Boolean);
const hardStop = item => ['dropped', 'stopped', 'paused'].includes(item.status) || item.contraindicated === true;

export function rxHistoryForDate(weeks, date) {
    return live(weeks).filter(week => /^\d{4}-\d{2}-\d{2}$/.test(week.weekStart) && week.weekStart <= date)
        .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
}

/** @param {{history?: any[], rawText?: string, classify?: (item: any) => {executionPolicy?: string}}} [options] */
export function buildPartialRxReview(draft, options = {}) {
    const { history = [], rawText = '', classify } = options;
    const prior = live(history[0]?.actions);
    const baseVersion = history[0]?.rxVersion || history[0]?.prescriptionVersion || history[0]?.weekStart || '';
    const priorUsed = new Set();
    const candidateUsed = new Set();
    const patches = [];
    const clauses = String(rawText).normalize('NFKC').split(/[。；;\n]+/).map(text => text.trim()).filter(Boolean);
    const blocked = item => hardStop(item) || classify?.(item)?.executionPolicy === 'hard_block';
    const extracted = live(draft.actions);
    const explicitStop = clause => Boolean(clause && STOP.test(clause) && !CONDITIONAL.test(clause) && !PAST.test(clause));
    const missedStops = prior.filter(item => !extracted.some(candidate => names(item).includes(word(candidate.name))) &&
        clauses.some(clause => names(item).some(name => word(clause).includes(name)) && explicitStop(clause)));
    for (const candidate of [...extracted, ...missedStops]) {
        const key = word(candidate.name);
        if (!key || candidateUsed.has(key)) continue;
        const direct = prior.filter(action => names(action).includes(key));
        if (direct.length > 1) continue; // Do not resolve duplicate names by guessing.
        const old = direct[0];
        const links = new Set([candidate.progressesFrom, candidate.actionId].filter(Boolean));
        const protectedMatch = live(history.flatMap(week => live(week.actions))).find(item =>
            (names(item).includes(key) || (item.actionId && links.has(item.actionId))) && blocked(item));
        if (protectedMatch && !old) continue;
        const mentions = clauses.filter(clause => word(clause).includes(key));
        const quote = String(candidate.rawDescription || '').normalize('NFKC').trim();
        const matched = mentions.find(clause => quote && clause.includes(quote)) || (mentions.length === 1 ? mentions[0] : '');
        const isStop = Boolean(old && blocked(old)) || Boolean(protectedMatch) || mentions.some(explicitStop);
        if (old && priorUsed.has(old)) continue;
        if (old && !matched && !isStop) continue; // Omitted active/observed actions are copied unchanged.
        const doseMatch = matched.match(/(\d+)\s*组(?:\s*[×xX*]\s*|\s+)(\d+)\s*(次|秒)/);
        const explicitSpec = doseMatch && Number(doseMatch[1]) > 0 && Number(doseMatch[2]) > 0
            ? { ...(old?.spec || {}), sets: Number(doseMatch[1]), reps: doseMatch[3] === '次' ? Number(doseMatch[2]) : 0,
                work: doseMatch[3] === '秒' ? Number(doseMatch[2]) : 0,
                mode: (String(old?.spec?.mode || '').startsWith('alt-') ? 'alt-' : '') + (doseMatch[3] === '秒' ? 'hold' : 'reps') }
            : null;
        candidateUsed.add(key);
        if (old) priorUsed.add(old);
        const updated = {
            ...candidate,
            ...(old ? { actionId: old.actionId, prescriptionActionId: old.prescriptionActionId,
                canonicalPrescriptionActionId: old.canonicalPrescriptionActionId,
                progressesFrom: old.progressesFrom } : { progressesFrom: undefined }),
            // Leave unsourced phrases in the original text only. The runtime can
            // itself infer a stop or dose from rawDescription and coachNote.
            rawDescription: isStop || explicitSpec ? matched : (old?.rawDescription || ''),
            coachNote: old?.coachNote || '',
            status: isStop ? 'dropped' : candidate.status === 'watch' || old?.status === 'watch' || candidate.status === 'dropped' ? 'watch'
                : old ? (explicitSpec ? 'progressed' : (old.status || 'continued')) : 'new',
            spec: isStop ? null : explicitSpec || (old?.spec ? structuredClone(old.spec) : null),
            needsReview: Boolean(candidate.needsReview || old?.needsReview || (!isStop && !explicitSpec))
        };
        if (isStop && protectedMatch && old !== protectedMatch) updated.needsReview = true;
        patches.push(updated);
    }
    // Model-only inferred actions may be inspected but never become executable
    // unless given a valid source dose. Existing records retain all metadata.
    const inherited = prior.filter(action => !priorUsed.has(action)).map(action => ({
        ...structuredClone(action), inheritedFromVersion: baseVersion, tideInherited: true
    }));
    return { ...draft, updateMode: 'partial', actions: [...patches, ...inherited] };
}
