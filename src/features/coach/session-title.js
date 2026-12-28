// Background title metadata is stored on the first user record, so the
// existing history/backup/sync path is unchanged. Never send health context,
// assistant responses, attachments or a whole transcript for this tiny task.
import {coachPromptProof, makeCoachTitle, readCoachTitle} from '../../../storage/coach-title-metadata.js';
const taskId = 'advice.title';
const flights = new WeakMap();
const attempted = new WeakMap();
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const clean = text => typeof text === 'string' ? text.replace(/[\r\n\t]+/g,' ').replace(/^[\s"'“‘`]+|[\s"'”’`]+$/g,'').trim().slice(0,40) : '';
const lowRoute = (primary, reasoningDepth) => ({primary, reasoningDepth, fallbackMode:'manual', fallbacks:[]});

async function titleRoute(ai, source) {
    const configured = ai.cfg?.taskRoutes?.[taskId]?.primary;
    if (!configured && !source?.profileId) return null;
    // Only a dedicated user-configured route may cross provider boundaries.
    const candidates = [configured || {profileId:source.profileId, modelId:source.modelId || source.model}];
    for (const primary of candidates) {
        if (!primary.modelId) continue;
        for (const depth of ['low','minimal','none','off']) {
            const route = lowRoute(primary,depth);
            const effective = ai.resolveTaskConfig?.(taskId,route);
            if (!effective?.enabled || effective.provider === 'acp') continue;
            try {
                const options = await ai._prepareReasoningRequestOptions?.(effective,128,{});
                if (options?.effectiveDepth === depth) return route;
            } catch { /* Not a supported low-compute setting. No request sent. */ }
        }
        // Explicitly non-thinking models need no vendor reasoning parameter.
        const route = lowRoute(primary,'auto');
        const effective = ai.resolveTaskConfig?.(taskId,route);
        if (effective?.enabled && effective.provider !== 'acp' && effective.capabilities?.reasoning === false) return route;
    }
    return null;
}

/** @param {any} data @param {any} host @param {string} sid @param {any} source */
export async function nameCoachSession(data, host, sid, source) {
    if (!sid || sid === 'legacy' || !host.ai?.run) return false;
    const db = data.db;
    const list = db.health.aiAdviceChat;
    const scoped = list.filter(row => row.coachSessionId === sid && !row.deleted);
    if (!scoped.some(row => row.role === 'assistant' && !row.pending && !row.error && !row.stopped)) return false;
    let busy = flights.get(data), seen = attempted.get(db);
    if (!busy) flights.set(data,busy = new Set());
    if (!seen) attempted.set(db,seen = new Map());
    if (busy.has(sid)) return false;
    busy.add(sid);
    try {
        // The working set may not contain the first question of a cold
        // conversation. Use the verified oldest page, never a later prompt.
        const repo = data._coachSessions?.repo;
        const page = repo ? await repo.getPage(sid,{edge:'oldest',limit:30}) : null;
        if (data.db !== db) return false;
        const first = (page?.records || scoped).find(row => row.role === 'user');
        if (!first || readCoachTitle(first)) return false;
        const rows = db.health.aiAdviceChat;
        if (page && !rows.some(row => row.id === first.id)) rows.push(first);
        const before = JSON.parse(JSON.stringify(first));
        const current = () => data.db === db && db.health.aiAdviceChat.find(row => row.id === before.id);
        const unchanged = () => same(current(),before) && !data._dbWriteBlocked && !data._storage?.blocked;
        const proof = coachPromptProof(before);
        if (!proof) return false;
        let cached = seen.get(sid);
        if (cached && cached.proof !== proof) cached = null;
        if (cached && !same(cached.before,before)) return false;
        if (!cached) {
            cached = {before,proof,title:''};
            seen.set(sid,cached);
            const prompt = String(before.content || '').trim().slice(0,300);
            cached.title = await (async () => {
                if (!prompt || !unchanged()) return '';
                const route = await titleRoute(host.ai,source);
                if (!route || !unchanged()) return '';
                const result = await host.ai.run({
                    taskId, routeOverride:route, maxTokens:128, timeoutMs:12000, stream:false,
                    disableNetworkSearch:true, disableNativeSearch:true, networkPolicy:{mode:'off'},
                    messages:[{role:'system',content:'仅根据此对话首条用户问题，输出一个不超过20字的简短中文标题。不要回答问题、不要复述指令，不加标点，不加引号。'},
                        {role:'user',content:prompt}]
                });
                return clean(result);
            })();
        }
        // Retain the generated text for the next completed turn if the chat
        // became busy. No second model request, and a changed first row never
        // inherits titles generated from an older version.
        if (!cached.title || !unchanged()) { seen.set(sid,{before:null,proof,title:''}); return false; }
        if (data._adviceSending) return false;
        const row = {...before, ...makeCoachTitle(before,cached.title)};
        const intent = data.captureSyncIntent?.();
        if (data._storageMode === 'idb') {
            if (!data._storage?.commitRows) return false;
            // Compare exact row proof in the native transaction; a conflicting
            // user edit/title/restore is a harmless no-op, never overwritten.
            const result = await data._storage.commitRows(data.DB_KEY,'ai_messages',[row.id],
                records => unchanged() && !data._adviceSending && same(records[0],before) ? [row] : [],
                () => { if (!unchanged()) return false; const rows = db.health.aiAdviceChat; rows[rows.findIndex(item=>item.id===row.id)] = row; return true; });
            if (!result?.changed || !result.reconciled || result.foreign) return false;
            host.adviceCollections?.notifySnapshotCommitted?.();
            data.acknowledgeSyncIntent?.(intent);
        } else {
            const rows = db.health.aiAdviceChat;
            rows[rows.findIndex(item=>item.id===row.id)] = row;
            data.save?.({sync:false});
            await data.flush?.({sync:false});
        }
        seen.delete(sid);
        data._coachSessions?.repo.invalidate?.();
        void data._coachSessions?.updateSessions?.();
        return true;
    } catch { if (seen.get(sid)?.title === '') seen.get(sid).before = null; return false; }
    finally { busy.delete(sid); }
}
