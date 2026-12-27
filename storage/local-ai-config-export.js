// Explicit Profile encrypted backup only. The caller captures the payload,
// owns busy/validation/catch/finally and awaits the same durable flush.
/** @param {any} ai @param {string} password @param {string} payload @param {any} data @param {any} db @param {number} profileCount @param {any} host */
export async function commitEncryptedAiExport(ai, password, payload, data, db, profileCount, host = window, summary = {}) {
    const cipher = await ai.encryptData(payload, password);
    if (data._dbWriteBlocked || data.db !== db || (Object.hasOwn(summary,'voiceProof') && summary.voiceProof !== JSON.stringify(db.voice))) return { ok: false, reason: 'stale' };
    if (data._readyState !== 'ready') return { ok: false, reason: 'storage' };
    data.db.encryptedAi = cipher;
    data.db.aiCipher = {
        id: 'ai-cipher',
        payload: cipher,
        updatedAt: Date.now(),
        deleted: false
    };
    data.save();
    try {
        const sync = host.sync;
        const meta = sync?.getSyncMeta?.();
        if (meta) {
            meta.pendingQueue = Array.isArray(meta.pendingQueue) ? meta.pendingQueue : [];
            meta.pendingQueue.push({
                remotePath: `${sync.REMOTE_INCREMENTAL_DIR}/aiCipher/${sync.incrementalWindowTs(Date.now())}.json`,
                payload: { ts: sync.incrementalWindowTs(Date.now()), entity: 'aiCipher', records: [data.db.aiCipher] },
                etagKey: `${sync.REMOTE_INCREMENTAL_DIR}/aiCipher/${sync.incrementalWindowTs(Date.now())}.json`,
                queuedAt: Date.now(),
                reason: 'ai_cipher_local_change',
                attempts: 0
            });
            sync.saveSyncMeta?.();
        }
    } catch {}
    await data.flush();
    return { ok: true, profiles: profileCount, voiceEngines: summary.voiceEngines || 0, searchProviders: summary.searchProviders || 0 };
}

// Shared settings classification is the authority for public voice URLs versus
// protected credentials. Never use an error-message regex or encrypt unknown
// business data returned by a generic sensitivity detector.
import { safeSyncValue, SensitiveSettingError, stableFieldValue, safeSettingsView } from './sync-field-policy-pure.js';
import { normalizeBackupAiCipher } from './local-backup-ai.js';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const defaultVoice = { priority: 'online-first', engines: [], cache: true, timeoutMs: 4000 };
const has = (value, key) => value != null && Object.hasOwn(value, key);
const badId = id => typeof id !== 'string' || !id.trim() || ['__proto__','constructor','prototype'].includes(id);
const voiceKeys = new Set(['priority','engines','cache','timeoutMs']);
const engineKeys = new Set(['id','name','url','header','contentType','timeoutMs']);
function validateVoice(voice) {
    if (!object(voice) || Object.keys(voice).some(k => !voiceKeys.has(k))
        || !Array.isArray(voice.engines)
        || (has(voice,'priority') && !['online-first','local-first','online-only','local-only'].includes(voice.priority))
        || (has(voice,'cache') && typeof voice.cache !== 'boolean')
        || (has(voice,'timeoutMs') && (!Number.isFinite(voice.timeoutMs) || voice.timeoutMs <= 0))) throw Error('voice-invalid');
    const ids = new Set();
    for (const entry of voice.engines) {
        if (!object(entry) || Object.keys(entry).some(k => !engineKeys.has(k)) || badId(entry.id) || ids.has(entry.id)
            || typeof entry.url !== 'string' || !entry.url.trim() || /[\r\n]/.test(entry.url)
            || (has(entry,'name') && typeof entry.name !== 'string') || (has(entry,'contentType') && typeof entry.contentType !== 'string')
            || (entry.timeoutMs !== undefined && (!Number.isFinite(entry.timeoutMs) || entry.timeoutMs <= 0))
            || (has(entry,'header') && (!object(entry.header) || Object.entries(entry.header).some(([k,v]) =>
                ['__proto__','constructor','prototype'].includes(k) || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k)
                || typeof v !== 'string' || /[\r\n]/.test(v))))) throw Error('voice-invalid');
        ids.add(entry.id);
    }
    return voice;
}

// A missing optional property is the old AI-only encrypted format. A complete
// protected voice snapshot uses the same authenticated JSON payload and cipher.
export function encryptedVoiceSnapshot(voice) {
    if (voice === undefined || voice === null) return undefined;
    try { safeSyncValue(voice,'top:voice',true,true); }
    catch(error) { if (!(error instanceof SensitiveSettingError)) throw error; }
    // The user explicitly chose encrypted backup: include all known voice
    // engines, including those whose public URLs can separately sync normally.
    validateVoice(voice);
    return structuredClone(voice);
}

export function mergeEncryptedVoice(current, incoming) {
    if (incoming === undefined) return { voice: current, count: 0, changed: false };
    validateVoice(incoming);
    // Do not normalize away malformed legacy local data. Require explicit repair
    // first if identity cannot safely be compared.
    if (current != null) validateVoice(current);
    const base = current || defaultVoice;
    const local = base.engines;
    const byId = new Map(local.map(engine => [engine.id, engine]));
    const added = [];
    for (const engine of incoming.engines) {
        if (byId.has(engine.id)) {
            if (stableFieldValue(byId.get(engine.id)) !== stableFieldValue(engine)) throw Error('voice-conflict');
        } else added.push(structuredClone(engine));
    }
    // Preserve established local voice preferences; only a freshly initialized
    // device with actual default state adopts the archived configuration.
    const fresh = stableFieldValue({...defaultVoice,...base}) === stableFieldValue(defaultVoice);
    const voice = fresh ? {...defaultVoice,...structuredClone(incoming)} : {...base,engines:[...local,...added]};
    return { voice, count: incoming.engines.length, changed: stableFieldValue(voice) !== stableFieldValue(current) };
}

export function archivePublicIntegrationConfig(db) {
    const {view:snapshot,excludedSettings:omitted} = safeSettingsView(db);
    // Do not materialize previously absent preference/health containers merely
    // by exporting a legacy file. Only existing known settings are classified.
    if (!has(db,'health'))delete snapshot.health;
    if (!has(db,'prefs'))delete snapshot.prefs;
    else if (!has(db.prefs,'healthBridge'))delete snapshot.prefs.healthBridge;
    // Model cache is not a portable setting, but legacy files may contain a
    // credential-bearing metadata entry. Reject its plaintext separately.
    if (has(db,'aiModels')) {
        try { snapshot.aiModels=safeSyncValue(db.aiModels,'top:aiModels',true,true); }
        catch { delete snapshot.aiModels; omitted.push('top:aiModels'); }
    }
    // Old raw DBs may include device sync credentials or copies of pending cloud
    // request payloads. Import deliberately retains the receiving device's sync
    // state, never replays an archived queue.
    if (has(snapshot,'cfg')) { delete snapshot.cfg; omitted.push('cfg'); }
    if (object(snapshot.syncMeta)) {
        const meta = {...snapshot.syncMeta};
        for (const key of ['pendingQueue','heldQueue','conflictLog','appendScopeArchive']) {
            if (has(meta,key)) delete meta[key];
        }
        snapshot.syncMeta = meta;
    }
    if (has(snapshot,'aiCipher') && snapshot.aiCipher != null) {
        const row = snapshot.aiCipher;
        const deleted = Boolean(row?.deleted || row?.deletedAt);
        const payload = normalizeBackupAiCipher(row?.payload);
        snapshot.aiCipher = object(row) ? {id:'ai-cipher',
            ...(row.payload != null ? {payload:payload || {}} : {}),
            ...(Number.isFinite(row.updatedAt) ? {updatedAt:row.updatedAt} : {}),
            ...(deleted ? {deleted:true} : {deleted:false})} : {};
    }
    if (has(snapshot,'encryptedAi') && snapshot.encryptedAi != null)
        snapshot.encryptedAi = normalizeBackupAiCipher(snapshot.encryptedAi) || {};
    return {snapshot,omitted};
}
