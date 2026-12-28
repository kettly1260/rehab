import { createCoachIndexReader, waitForCoachRead } from '../../../storage/coach-index-read.js';
import {coachPromptProof, readCoachTitle, mergeCoachTitle} from '../../../storage/coach-title-metadata.js';
// A local, derived view over the existing aiAdviceChat entity. No row migration.
/**
 * @typedef {string|number} CoachId
 * @typedef {{id: CoachId, [field: string]: any}} CoachRow
 * @typedef {{sessionIndexRevision?: number, getSessionIndexRows?: (database?: IDBDatabase) => Promise<CoachRow[]>,
 *   getAll?: () => Promise<CoachRow[]>, getByIds?: (ids: CoachId[]) => Promise<(CoachRow|undefined|null)[]>,
 *   searchSessionRows?: (term: string, limit: number) => Promise<CoachRow[]>,
 *   searchContextSessionRows?: (sessionId: string, terms: string[], limit: number, excludeIds: CoachId[]) => Promise<CoachRow[]>}} CoachSessionStore
 * @typedef {{getStore?: () => CoachSessionStore|null|undefined,
 *   getWorkingSet?: () => CoachRow[]|null|undefined, getStorage?: (store: CoachSessionStore) => any, key?: string, cacheMs?: number}} CoachSessionRepositoryOptions
 * @typedef {{beforeId?: CoachId, afterId?: CoachId, aroundId?: CoachId, edge?: 'oldest'|'latest', limit?: number, signal?: AbortSignal}} CoachPageOptions
 */
export const LEGACY_COACH_SESSION_ID = 'legacy';
export const COACH_SESSION_PAGE_SIZE = 30;

export function getCoachSessionId(record) {
    const id = typeof record?.coachSessionId === 'string' ? record.coachSessionId.trim() : '';
    return id || LEGACY_COACH_SESSION_ID;
}

export function newCoachSessionId() {
    if (typeof globalThis.crypto?.randomUUID === 'function') return 'coach-' + globalThis.crypto.randomUUID();
    // Only a local grouping ID, not a token or an access boundary.
    return 'coach-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function text(value) { return typeof value === 'string' ? value : ''; }
function fold(value) { return text(value).normalize('NFKC').toLowerCase(); }
function timestamp(value) {
    if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
    if (!value || typeof value !== 'string') return 0;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}
function created(row) { return timestamp(row.createdAt) || timestamp(row.at) || timestamp(row.date) || timestamp(row.updatedAt); }
function modified(row) { return timestamp(row.updatedAt) || created(row); }
function cap(value, fallback) { return Math.min(100, Math.max(1, Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback)); }
/** @param {any} row @returns {row is CoachRow} */
function validRow(row) { return (typeof row?.id === 'string' && !!row.id) || Number.isFinite(row?.id); }
function visible(row) { return validRow(row) && !row.deleted && !(row.role === 'assistant' && row.versionActive === false); }
function idOrder(a, b) {
    if (typeof a.id !== typeof b.id) return typeof a.id === 'number' ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
function match(row, term) {
    return [row.content, row.model, row.provider, row.role, String(row.id), row.at, row.date]
        .some(value => fold(value).includes(term));
}
function shortTitle(row) {
    return text(row.titleSnippet || row.content).replace(/\s+/g, ' ').trim().slice(0, 80);
}
function winner(stored, local) {
    if (!stored) return local;
    if (!local) return stored;
    // Do not resurrect a deleted message from a stale in-memory working set.
    if (!!stored.deleted !== !!local.deleted) return stored.deleted ? stored : local;
    const body = modified(local) >= modified(stored) ? local : stored;
    if (typeof stored.content !== 'string' && stored.titleSnippet !== undefined) {
        const title = stored.coachTitleProjection;
        return body === local && title?.coachSessionTitleSource === coachPromptProof(local)
            ? mergeCoachTitle(local,{...local,...title}) : body;
    }
    return mergeCoachTitle(body, stored, local);
}

function replyReference(row) {
    const value = row?.replyToId;
    if (typeof value === 'string') return value.trim() || null;
    return Number.isFinite(value) ? value : null;
}
// Empty replyToId means the row is its own turn, not a common version root.
function versionRoot(row) { return String(replyReference(row) ?? row.id); }
function lookup(byId, key) {
    if (key == null) return null;
    if (byId.has(key)) return byId.get(key);
    if (typeof key === 'number') return byId.get(String(key)) || null;
    const numberKey = Number(key);
    return Number.isFinite(numberKey) && String(numberKey) === key ? byId.get(numberKey) || null : null;
}
function findTurnPrompt(row, byId, sessionId) {
    if (row.role !== 'assistant') return row;
    const visited = new Set([row.id]);
    let parent = lookup(byId, replyReference(row));
    for (let depth = 0; parent && depth < 8 && !visited.has(parent.id); depth++) {
        if (getCoachSessionId(parent) !== sessionId || parent.deleted) break;
        if (parent.role === 'user') return parent;
        visited.add(parent.id);
        parent = lookup(byId, replyReference(parent));
    }
    return row;
}
function versionOrder(a, b) { return Number(a.versionIdx || 0) - Number(b.versionIdx || 0) || created(a) - created(b) || idOrder(a,b); }
function versionMetadata(row) {
    return {
        id: row.id, replyToId: row.replyToId, role: row.role, versionIdx: row.versionIdx,
        versionActive: row.versionActive, versionPinned: row.versionPinned
    };
}

function makeIndex(stored, working) {
    const byId = new Map();
    for (const row of stored) if (validRow(row)) byId.set(row.id, row);
    for (const row of working) if (validRow(row)) byId.set(row.id, winner(byId.get(row.id), row));
    const groups = new Map();
    const versionGroups = new Map();
    for (const row of byId.values()) {
        if (!row.deleted && row.role === 'assistant') {
            const sid = getCoachSessionId(row), root = versionRoot(row);
            if (!versionGroups.has(sid)) versionGroups.set(sid,new Map());
            const byRoot = versionGroups.get(sid);
            if (!byRoot.has(root)) byRoot.set(root,[]);
            byRoot.get(root).push(row);
        }
        if (!visible(row)) continue;
        const sessionId = getCoachSessionId(row);
        if (!groups.has(sessionId)) groups.set(sessionId, []);
        groups.get(sessionId).push(row);
    }
    const descriptors = [];
    for (const [sessionId, rows] of groups) {
        const chronology = (a,b) => created(a) - created(b);
        const roleOrder = row => row.role === 'user' ? 0 : row.role === 'assistant' ? 1 : 2;
        const turns = new Map(rows.map(row => [row.id, findTurnPrompt(row, byId, sessionId)]));
        rows.sort((a, b) => {
            const left = turns.get(a.id) || a, right = turns.get(b.id) || b;
            return chronology(left, right) || roleOrder(left) - roleOrder(right) || idOrder(left, right) ||
                Number(a !== left) - Number(b !== right) || chronology(a, b) || idOrder(a, b);
        });
        const firstPrompt = rows.find(row => row.role === 'user' && shortTitle(row));
        descriptors.push({
            id: sessionId, sessionId, title: firstPrompt ? (readCoachTitle(firstPrompt) || (typeof firstPrompt.content !== 'string' && firstPrompt.coachTitleProjection))?.coachSessionTitle || shortTitle(firstPrompt) : '',
            messageCount: rows.length, lastRecordId: rows.at(-1).id,
            updatedAt: rows.reduce((max,row) => Math.max(max,modified(row)),0)
        });
    }
    descriptors.sort((a,b) => b.updatedAt - a.updatedAt || idOrder(a,b));
    return {byId, groups, descriptors, versionGroups};
}

/** @param {CoachSessionRepositoryOptions} [options] getStore is the current local collection, or null for localStorage. */
export function createCoachSessionRepository({getStore = () => null, getWorkingSet = () => [], getStorage, key, cacheMs = 4000} = {}) {
    const reader = createCoachIndexReader({getStore, getStorage, key, cacheMs});
    const invalidate = reader.invalidate;
    function localRows() {
        const rows = getWorkingSet();
        return Array.isArray(rows) ? rows : [];
    }
    async function loadIndex(signal) {
        const {store, rows, fence} = await reader.load(signal);
        return {store, index: makeIndex(rows,localRows()), fence};
    }
    /** @param {{signal?: AbortSignal}} [options] */
    async function listSessions({signal} = {}) { return (await loadIndex(signal)).index.descriptors; }
    /** @param {string} sessionId @param {CoachPageOptions} [options] */
    function getPage(sessionId, options) { return readPage(sessionId, options, true); }
    /** @param {string} sessionId @param {CoachPageOptions} [options] @param {boolean} [retry] */
    async function readPage(sessionId, {beforeId, afterId, aroundId, edge = 'latest', limit = COACH_SESSION_PAGE_SIZE, signal} = {}, retry = false) {
        const pageSize = cap(limit,COACH_SESSION_PAGE_SIZE);
        const {store,index,fence} = await loadIndex(signal);
        const sid = sessionId || LEGACY_COACH_SESSION_ID;
        const rows = index.groups.get(sid) || [];
        let end = rows.length, start = Math.max(0,end-pageSize), targetFound = true;
        const anchor = beforeId ?? afterId ?? aroundId;
        if (anchor != null) {
            const exact = rows.findIndex(row => row.id === anchor);
            const at = exact < 0 ? rows.findIndex(row => String(row.id) === String(anchor)) : exact;
            targetFound = at >= 0;
            if (at < 0) start = end = 0;
            else if (beforeId != null) { end = at; start = Math.max(0, end-pageSize); }
            else if (afterId != null) { start = at+1; end = Math.min(rows.length,start+pageSize); }
            else { start = Math.max(0, Math.min(at - Math.floor(pageSize/2), rows.length-pageSize)); end = Math.min(rows.length,start+pageSize); }
        }
        if (anchor == null && edge === 'oldest') { start = 0; end = Math.min(rows.length, pageSize); }
        const selected = rows.slice(start,end);
        const working = new Map(localRows().filter(validRow).map(row=>[row.id,row]));
        // Fetch only the selected records (including peers of local rows so an
        // IDB tombstone can still beat a stale in-memory row).
        const byId = store?.getByIds && selected.length
            ? new Map((await waitForCoachRead(store.getByIds(selected.map(row=>row.id)),signal)).filter(validRow).map(row=>[row.id,row]))
            : new Map(selected.map(row=>[row.id,row]));
        const records = selected.map(meta => winner(byId.get(meta.id), working.get(meta.id)))
            .filter(row => visible(row) && getCoachSessionId(row) === sid)
            .map(row => {
                if (row.role !== 'assistant') return row;
                const group = index.versionGroups.get(sid)?.get(versionRoot(row));
                if (!group || group.length < 2) {
                    // Ignore stale derived groups restored from older snapshots.
                    if (!Object.prototype.hasOwnProperty.call(row, 'versionGroup')) return row;
                    const { versionGroup: _stale, ...record } = row;
                    return record;
                }
                // Metadata is a view property, not part of serialized/synced rows.
                return Object.defineProperty({...row},'versionGroup',{
                    value: group.slice().sort(versionOrder).map(versionMetadata), enumerable: false
                });
            });
        try { await reader.validate(fence,signal); }
        catch (error) {
            // A boot or another document can publish after the index read but
            // before the selected bodies. Retry this page once, never publish it stale.
            if (retry && !signal?.aborted && error?.code === 'STALE_COACH_INDEX') {
                return readPage(sessionId, {beforeId, afterId, aroundId, edge, limit, signal}, false);
            }
            throw error;
        }
        return {
            records, hasOlder: targetFound && start > 0, hasNewer: targetFound && end < rows.length,
            oldestId: records[0]?.id ?? null, newestId: records.at(-1)?.id ?? null,
            total: rows.length, targetFound: targetFound && (aroundId == null || records.some(row=>String(row.id)===String(aroundId)))
        };
    }
    async function getVersionRecords(sessionId, messageId) {
        const {store,index} = await loadIndex();
        const sid = sessionId || LEGACY_COACH_SESSION_ID;
        const existing = index.byId.get(messageId)
            || [...index.byId.values()].find(row => String(row.id) === String(messageId));
        if (!existing || existing.deleted || existing.role !== 'assistant' || getCoachSessionId(existing) !== sid) return [];
        const group = index.versionGroups.get(sid)?.get(versionRoot(existing)) || [];
        const working = new Map(localRows().filter(validRow).map(row=>[row.id,row]));
        const full = store?.getByIds
            ? new Map((await store.getByIds(group.map(row=>row.id))).filter(validRow).map(row=>[row.id,row]))
            : new Map(group.map(row=>[row.id,row]));
        return group.map(meta => winner(full.get(meta.id),working.get(meta.id)))
            .filter(row => validRow(row) && !row.deleted && row.role === 'assistant' &&
                getCoachSessionId(row) === sid && versionRoot(row) === versionRoot(existing))
            .sort(versionOrder);
    }
    async function search(query, {limit = COACH_SESSION_PAGE_SIZE} = {}) {
        const term = fold(query).trim();
        if (!term) return [];
        const max = cap(limit,COACH_SESSION_PAGE_SIZE);
        const store = getStore();
        const local = localRows();
        const remote = store?.searchSessionRows ? await store.searchSessionRows(term,max+local.length)
            : store?.getAll ? await store.getAll() : [];
        const byId = new Map(remote.filter(validRow).map(row=>[row.id,row]));
        for (const row of local) if (validRow(row)) byId.set(row.id,winner(byId.get(row.id),row));
        // A local-only match may have a newer tombstone/hidden version on disk
        // that was not returned by the matching cursor.
        const localMatches = local.filter(row=>visible(row)&&match(row,term)).map(row=>row.id);
        if (store?.getByIds && localMatches.length) {
            for (const row of await store.getByIds(localMatches)) if (validRow(row)) byId.set(row.id,winner(row,byId.get(row.id)));
        }
        return [...byId.values()].filter(row => visible(row) && match(row,term))
            .sort((a,b)=>modified(b)-modified(a)||idOrder(a,b)).slice(0,max)
            .map(record=>({sessionId:getCoachSessionId(record),messageId:record.id,record}));
    }
    /** Match locally only within the active conversation. Domain words and
     * longer literal tokens are scored without extra network/model calls. */
    async function getContextMatches(sessionId, prompt, {excludeIds = /** @type {string[]} */ ([]), limit = 3} = {}) {
        const sid = sessionId || LEGACY_COACH_SESSION_ID;
        const text = fold(prompt);
        const domains = ['康复','处方','体重','体脂','疼痛','疼','关节','肩袖','肩','髋','膝','腰','踝','训练','减脂','减重','增肌','饮食','早餐','蛋白质','热量','有氧','力量','跑步','骑行','平台期'];
        // Avoid generic stopwords. Add longer literal identifiers, and quoted
        // terms/action names which the user explicitly mentions.
        const terms = [...new Set([...text.matchAll(/[「『“"']([^」』”"']{2,32})[」』”"']/g)].map(m => m[1])
            .concat(text.match(/[a-z0-9_-]{3,24}/g) || [], domains.filter(word => text.includes(word))))].slice(0,16);
        if (!terms.length) return [];
        const matches = row => {
            if (!visible(row) || getCoachSessionId(row) !== sid || !row.content || row.pending || row.error || row.prescriptionStale) return 0;
            const body = fold(row.content);
            return terms.reduce((score,term)=>score+(body.includes(term)?Math.min(8,term.length):0),0);
        };
        const excluded = new Set(excludeIds.map(String));
        const store = getStore(), local = localRows().filter(r => getCoachSessionId(r) === sid);
        const remote = store?.searchContextSessionRows ? await store.searchContextSessionRows(sid, terms, 24, excludeIds) : [];
        const byId = new Map(remote.filter(validRow).map(r=>[r.id,r]));
        for (const row of local) if (validRow(row)) byId.set(row.id,winner(byId.get(row.id),row));
        const candidates = [...byId.values()].filter(row=>matches(row)>=2&&!excluded.has(String(row.id)))
            .sort((a,b)=>matches(b)-matches(a)||modified(b)-modified(a)).slice(0,24);
        const ids = candidates.map(r=>r.id);
        if (store?.getByIds && ids.length) {
            for (const row of await store.getByIds(ids)) if (validRow(row)) byId.set(row.id,winner(row,byId.get(row.id)));
        }
        return ids.flatMap(id=>{ const row=byId.get(id); return row ? [row] : []; }).filter(row=>matches(row)>=2&&!excluded.has(String(row.id)))
            .sort((a,b)=>matches(b)-matches(a)||modified(b)-modified(a)||idOrder(a,b)).slice(0,Math.min(6,Math.max(1,limit)))
            .map(row=>({id:row.id, role:row.role, at:row.at || row.date || '', content:row.content}));
    }
    return {listSessions,getPage,getVersionRecords,search,getContextMatches,invalidate};
}