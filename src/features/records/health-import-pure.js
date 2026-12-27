// Pure external health data parser, deduplicator & merge planner (zero DOM deps).

export const BRIDGE_SCHEMA = 'rehab-health-bridge-v1';
export const PAIRING_SCHEMA = 'rehab-health-bridge-pairing-v1';
export const CROSS_SOURCE_TIME_WINDOW_MS = 120000;
export const CROSS_SOURCE_WEIGHT_TOLERANCE_KG = 0.05;
const MAX_HASH_LENGTH = 24000;

export const SOURCE_LABELS = {
    'mi-scale': '小米体重秤',
    'zepp-life': 'Zepp Life',
    'heytap-health': '欢太健康'
};

const COMP_KEYS = [
    'bodyFatPct', 'muscleKg', 'skeletalMusclePct', 'subcutaneousFatPct',
    'visceralFat', 'moisturePct', 'boneMassKg', 'bmr', 'heartRate', 'score', 'impedance'
];

export function formatSourceLabel(source) {
    return SOURCE_LABELS[source] || source || '原始测量';
}

export function normalizeHealthBridgePrefs(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const mode = ['auto', 'local-only', 'cloud-inbox'].includes(src.mode) ? src.mode : 'auto';
    const cursors = {};
    if (src.inboxCursors && typeof src.inboxCursors === 'object') {
        for (const [k, v] of Object.entries(src.inboxCursors)) {
            if (!v || typeof v !== 'object') continue;
            const st = String(v.status || '');
            cursors[k] = {
                etag: String(v.etag || ''),
                exportedAt: String(v.exportedAt || ''),
                checkedAt: Number(v.checkedAt || 0),
                lastSyncedAt: Number(v.lastSyncedAt || 0),
                status: ['synced', 'up-to-date', 'empty', 'error'].includes(st) ? st : '',
                remoteWeights: Number(v.remoteWeights || 0),
                remoteWorkouts: Number(v.remoteWorkouts || 0),
                remoteDailyActivity: Number(v.remoteDailyActivity || 0),
                lastAddedWeights: Number(v.lastAddedWeights || 0),
                lastEnrichedWeights: Number(v.lastEnrichedWeights || 0),
                lastAddedWorkouts: Number(v.lastAddedWorkouts || 0),
                latestWeightDate: String(v.latestWeightDate || ''),
                latestWeightKg: Number(v.latestWeightKg || 0),
                lastError: String(v.lastError || '')
            };
        }
    }
    return {
        mode,
        autoPullInbox: src.autoPullInbox !== false,
        includeWorkouts: src.includeWorkouts !== false,
        crossSourceDedup: src.crossSourceDedup !== false,
        directMergeFromHash: src.directMergeFromHash === true,
        inboxCursors: cursors
    };
}

export function isCloudSyncConfigured(cfg) {
    return Boolean(cfg && (cfg.solSyncSpace === 'isolated-v2' && (cfg.mode === 's3' || cfg.mode === 'webdav') || cfg.mode==='s3'&&cfg.solSyncSpace==='append-only-v3'));
}

const BRIDGE_STATUS_META = {
    synced: ['已获取', 'ok'],
    'up-to-date': ['已是最新', 'ok'],
    empty: ['云端暂无文件', 'warn'],
    error: ['拉取失败', 'danger']
};

export function summarizeHealthBridgeState(prefsRaw, cfg) {
    const prefs = normalizeHealthBridgePrefs(prefsRaw);
    const cloudReady = isCloudSyncConfigured(cfg);
    const modeLabel = prefs.mode === 'local-only'
        ? '纯本地 PWA'
        : !cloudReady
            ? '待配置云端'
            : prefs.autoPullInbox
                ? '云端收件箱自动'
                : '云端收件箱（手动）';
    const sources = ['zepp-life', 'heytap-health'].map((key) => {
        const cur = prefs.inboxCursors[key] || {};
        const [statusLabel, tone] = BRIDGE_STATUS_META[cur.status] || ['尚未检查', ''];
        return {
            key,
            label: formatSourceLabel(key),
            path: `inbox/${key}.json`,
            status: cur.status || '',
            statusLabel,
            tone,
            checkedAt: Number(cur.checkedAt || 0),
            lastSyncedAt: Number(cur.lastSyncedAt || 0),
            remoteWeights: Number(cur.remoteWeights || 0),
            remoteWorkouts: Number(cur.remoteWorkouts || 0),
            remoteDailyActivity: Number(cur.remoteDailyActivity || 0),
            latestWeightDate: cur.latestWeightDate || '',
            latestWeightKg: Number(cur.latestWeightKg || 0),
            lastAddedWeights: Number(cur.lastAddedWeights || 0),
            lastError: cur.lastError || ''
        };
    });
    return {
        mode: prefs.mode,
        modeLabel,
        cloudReady,
        autoPullActive: prefs.mode !== 'local-only' && cloudReady && prefs.autoPullInbox,
        sources
    };
}

export function buildPluginPairingConfig(cfg, rehabUrl, includeSecrets = false) {
    const safeCfg = cfg && typeof cfg === 'object' ? cfg : {};
    const mode = safeCfg.mode === 'webdav' || safeCfg.mode === 's3' ? safeCfg.mode : 'none';
    const out = {
        schema: PAIRING_SCHEMA,
        rehabUrl: String(rehabUrl || '').trim().replace(/\/+$/, ''),
        autoSyncMode: mode === 'none' ? 'local-notify' : 'cloud-inbox',
        cloudMode: mode,
        includeWorkouts: true,
        fallbackNotify: true
    };
    if (mode === 'webdav') {
        const d = safeCfg.dav || {};
        out.dav = { url: d.url || '', user: d.user || '', path: d.path || '' };
        if (includeSecrets) out.dav.pass = d.pass || '';
    } else if (mode === 's3') {
        const s = safeCfg.s3 || {};
        out.s3 = { endpoint: s.endpoint || '', region: s.region || '', bucket: s.bucket || '', key: s.key || '' };
        if (includeSecrets) out.s3.secret = s.secret || '';
    }
    return out;
}

function posNum(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
}

function nonNegNum(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
}

function normalizeDate(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
    if (!m) return '';
    return m[1];
}

function normalizeTimestampMs(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 10000000000 ? Math.round(n * 1000) : Math.round(n);
}

function parseDateTimeMs(date, time) {
    if (!date) return 0;
    const t = /^\d{2}:\d{2}(:\d{2})?$/.test(String(time || '').trim()) ? String(time).trim() : '';
    if (!t) return 0;
    const iso = `${date}T${t.length === 5 ? t + ':00' : t}`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
}

function cleanBodyComp(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const out = {};
    for (const k of COMP_KEYS) {
        const n = posNum(raw[k]);
        if (n !== null) out[k] = n;
    }
    return Object.keys(out).length ? out : null;
}

function inferSourceApp(hint, fileName = '') {
    const h = String(hint || '').toLowerCase();
    const f = String(fileName || '').toLowerCase();
    if (h.includes('heytap') || f.includes('heytap') || f.includes('oppo')) return 'heytap-health';
    return 'zepp-life';
}

function normalizeWeightItem(item, sourceApp, fallbackPrefix) {
    if (!item || typeof item !== 'object') return null;
    const date = normalizeDate(item.date || item.datetime);
    let weightKg = posNum(item.weightKg ?? item.weight_kg ?? item.weight);
    if (weightKg !== null && weightKg > 300 && weightKg < 300000) weightKg = weightKg / 1000;
    if (!date || weightKg === null) return null;
    const timeMatch = String(item.time || item.datetime || '').match(/(\d{2}:\d{2}(?::\d{2})?)/);
    const time = timeMatch ? timeMatch[1] : '';
    const measuredAt = normalizeTimestampMs(item.measuredAt ?? item.timestamp_ms ?? item.timestamp_raw) || parseDateTimeMs(date, time);
    const userId = String(item.userId ?? item.user_id ?? '');
    const userName = String(item.userName ?? item.user_name ?? '');
    const extId = item.sourceId || item.weight_id || '';
    const sourceId = extId
        ? String(extId).startsWith('zepp:') || String(extId).startsWith('heytap:') || String(extId).startsWith('mi-scale:')
            ? String(extId)
            : `${fallbackPrefix}:w:${extId}`
        : `${fallbackPrefix}:w:${userId ? userId + ':' : ''}${measuredAt || date}:${weightKg.toFixed(2)}`;
    const bodyComposition = cleanBodyComp(item.bodyComposition || {
        bodyFatPct: item.body_fat_pct ?? item.bodyFatPct,
        muscleKg: item.muscle_kg ?? item.muscleKg,
        skeletalMusclePct: item.skeletal_muscle_pct ?? item.skeletalMusclePct,
        subcutaneousFatPct: item.subcutaneous_fat_pct ?? item.subcutaneousFatPct,
        visceralFat: item.visceral_fat ?? item.visceralFat,
        moisturePct: item.moisture_pct ?? item.moisturePct,
        boneMassKg: item.bone_mass_kg ?? item.boneMassKg,
        bmr: item.basal_metabolism_kcal ?? item.bmr,
        heartRate: item.heart_rate_bpm ?? item.heartRate,
        score: item.body_score ?? item.score,
        impedance: item.impedance
    });
    const out = {
        source: sourceApp,
        sourceId,
        date,
        weight: Math.round(weightKg * 100) / 100,
        userId,
        userName
    };
    if (time) out.time = time;
    if (measuredAt > 0) out.measuredAt = measuredAt;
    const bmi = posNum(item.bmi);
    if (bmi !== null) out.bmi = Math.round(bmi * 100) / 100;
    const heightCm = posNum(item.heightCm ?? item.height_cm);
    if (heightCm !== null) out.heightCm = Math.round(heightCm);
    if (bodyComposition) out.bodyComposition = bodyComposition;
    return out;
}

function normalizeWorkoutItem(item, sourceApp, fallbackPrefix) {
    if (!item || typeof item !== 'object') return null;
    const date = normalizeDate(item.date || item.startDate);
    if (!date) return null;
    const startTimeMs = normalizeTimestampMs(item.startTimeMs ?? item.start_time_ms);
    const sportType = String(item.sportType || item.sport_type || 'other');
    const sportName = String(item.sportName || item.sport_name || '运动');
    const sourceId = item.sourceId
        ? String(item.sourceId)
        : `${fallbackPrefix}:e:${startTimeMs || date}:${sportType}`;
    const durationMin = nonNegNum(item.durationMin ?? item.duration_min);
    const caloriesKcal = nonNegNum(item.caloriesKcal ?? item.calories_kcal);
    const distanceMeters = nonNegNum(item.distanceMeters ?? item.distance_meters);
    const avgHeartRate = posNum(item.avgHeartRate ?? item.avg_hr);
    const maxHeartRate = posNum(item.maxHeartRate ?? item.max_hr);
    const vo2Max = posNum(item.vo2Max ?? item.max_vo2);
    const strengthSetsCount = posNum(item.strengthSetsCount ?? item.strength_sets_count);
    return {
        source: sourceApp,
        sourceId,
        date,
        startTimeMs,
        durationMin: durationMin !== null ? Math.round(durationMin * 10) / 10 : 0,
        caloriesKcal: caloriesKcal !== null ? Math.round(caloriesKcal) : 0,
        distanceMeters: distanceMeters !== null ? Math.round(distanceMeters) : 0,
        sportType,
        sportName,
        avgHeartRate: avgHeartRate !== null ? Math.round(avgHeartRate) : 0,
        maxHeartRate: maxHeartRate !== null ? Math.round(maxHeartRate) : 0,
        vo2Max: vo2Max !== null ? Math.round(vo2Max * 10) / 10 : 0,
        strengthSetsCount: strengthSetsCount !== null ? Math.round(strengthSetsCount) : 0
    };
}

// Daily source snapshots use calendar dates, not workout sums. Preserve real zero.
const DAILY_LIMITS = { steps: 200000, walkingAvgHeartRate: 250, floors: 2000, distanceMeters: 300000, exerciseMinutes: 1440, activeCaloriesKcal: 20000 };
function normalizeDailyActivity(item, source, exportedAt) {
    if (!item || typeof item !== 'object') return null;
    const date = item.date;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const day = Date.parse(date);
    if (!Number.isFinite(day) || day < 0 || new Date(day).toISOString().slice(0, 10) !== date) return null;
    const userId = String(item.userId ?? '');
    if (userId.length > 256) return null;
    const sourceId = String(item.sourceId || source + ':' + date + ':' + userId);
    if (sourceId.length > 512) return null;
    let memberKey;
    try { memberKey = encodeURIComponent(userId); } catch { return null; }
    const id = 'activity:' + source + ':' + date + ':' + memberKey;
    let stamp = typeof exportedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(exportedAt) ? Date.parse(exportedAt) : 0;
    if (stamp > 0 && new Date(Date.parse(exportedAt.slice(0, 10))).toISOString().slice(0, 10) !== exportedAt.slice(0, 10)) stamp = 0;
    const row = { id, source, sourceId, date, userId, observedAt: Math.max(0, stamp || 0) };
    let found = false;
    for (const [key, limit] of Object.entries(DAILY_LIMITS)) {
        const value = item[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > limit
            || (key === 'walkingAvgHeartRate' && value === 0)) continue;
        row[key] = value;
        found = true;
    }
    return found ? row : null;
}

function activityPatch(existing, incoming) {
    const patch = {};
    const previous = Number.isFinite(existing.observedAt) && existing.observedAt > 0 ? existing.observedAt : 0;
    const observed = Number.isFinite(incoming.observedAt) && incoming.observedAt > 0 ? incoming.observedAt : 0;
    const ordered = observed > previous;
    for (const key of Object.keys(DAILY_LIMITS)) {
        if (typeof incoming[key] !== 'number' || (!ordered && typeof existing[key] === 'number')) continue;
        if (existing[key] !== incoming[key]) patch[key] = incoming[key];
    }
    if (!Object.keys(patch).length) return null;
    patch.observedAt = Math.max(previous, observed);
    return patch;
}

function splitCsvLine(line) {
    const out = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (quoted) {
            if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
            else if (ch === '"') quoted = false;
            else cur += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') { out.push(cur); cur = ''; }
        else cur += ch;
    }
    out.push(cur);
    return out;
}

function parseCsvWeights(text, fileName) {
    const clean = text.replace(/^\uFEFF/, '');
    const lines = clean.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) return null;
    const headers = splitCsvLine(lines[0]).map(h => h.trim());
    const sourceApp = inferSourceApp('', fileName);
    const prefix = sourceApp === 'heytap-health' ? 'heytap' : 'zepp';
    const userMap = new Map();
    const weights = [];
    for (let i = 1; i < lines.length; i += 1) {
        const cols = splitCsvLine(lines[i]);
        const row = {};
        for (let j = 0; j < headers.length; j += 1) row[headers[j]] = cols[j] ?? '';
        const w = normalizeWeightItem(row, sourceApp, prefix);
        if (!w) continue;
        weights.push(w);
        if (w.userId && !userMap.has(w.userId)) {
            userMap.set(w.userId, { userId: w.userId, name: w.userName || w.userId, heightCm: w.heightCm || null });
        }
    }
    if (!weights.length) return null;
    return {
        schema: BRIDGE_SCHEMA,
        sourceApp,
        sourceLabel: formatSourceLabel(sourceApp),
        exportedAt: '',
        users: [...userMap.values()],
        weights,
        workouts: []
    };
}

export function parseExternalHealthText(text, fileName = '') {
    const raw = String(text || '').trim();
    if (!raw) throw new Error('文件内容为空');
    if (raw.startsWith('{') || raw.startsWith('\uFEFF{')) {
        const obj = JSON.parse(raw.replace(/^\uFEFF/, ''));
        const sourceApp = inferSourceApp(obj.sourceApp || obj.app_package, fileName);
        const prefix = sourceApp === 'heytap-health' ? 'heytap' : 'zepp';
        const users = Array.isArray(obj.users)
            ? obj.users.map(u => ({
                userId: String(u.userId ?? u.user_id ?? ''),
                name: String(u.name || u.userId || u.user_id || '默认成员'),
                heightCm: posNum(u.heightCm ?? u.height_cm)
            })).filter(u => u.userId || u.name)
            : [];
        const rawWeights = Array.isArray(obj.weights) ? obj.weights : [];
        const weights = rawWeights.map(w => normalizeWeightItem(w, sourceApp, prefix)).filter(Boolean);
        const rawWorkouts = Array.isArray(obj.workouts) ? obj.workouts : [];
        const workouts = rawWorkouts.map(wk => normalizeWorkoutItem(wk, sourceApp, prefix)).filter(Boolean);
        if (!users.length) {
            const seen = new Map();
            for (const w of weights) {
                if (w.userId && !seen.has(w.userId)) {
                    seen.set(w.userId, { userId: w.userId, name: w.userName || w.userId, heightCm: w.heightCm || null });
                }
            }
            users.push(...seen.values());
        }
        return {
            schema: obj.schema || BRIDGE_SCHEMA,
            sourceApp,
            sourceLabel: formatSourceLabel(sourceApp),
            exportedAt: String(obj.exportedAt || obj.exported_at || ''),
            users,
            weights,
            workouts,
            dailyActivity: (Array.isArray(obj.dailyActivity) ? obj.dailyActivity : [])
                .map(item => normalizeDailyActivity(item, sourceApp, obj.exportedAt || obj.exported_at)).filter(Boolean)
        };
    }
    const csv = parseCsvWeights(raw, fileName);
    if (!csv) throw new Error('无法识别该文件格式（请使用桥接 JSON 或导出的体重 CSV）');
    return csv;
}

export function encodeBridgeHashPayload(obj) {
    const json = typeof obj === 'string' ? obj : JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBridgeHashPayload(hash) {
    const rawHash = String(hash || '');
    const m = rawHash.match(/(?:^|[#&])bridge=([A-Za-z0-9\-_]+)/);
    if (!m) return null;
    const token = m[1];
    if (token.length > MAX_HASH_LENGTH) throw new Error('通知数据超出安全长度限制，请改用分享文件导入');
    let b64 = token.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const text = new TextDecoder('utf-8').decode(bytes);
    return parseExternalHealthText(text, 'hash-bridge.json');
}

function recordTimeMs(row) {
    const direct = normalizeTimestampMs(row?.measuredAt);
    if (direct > 0) return direct;
    const fromCreated = Date.parse(row?.createdAt || '');
    if (Number.isFinite(fromCreated) && fromCreated > 0) return fromCreated;
    return 0;
}

function mergeBodyComposition(existing, incoming) {
    if (!incoming) return null;
    const base = existing && typeof existing === 'object' ? { ...existing } : {};
    let changed = false;
    for (const k of COMP_KEYS) {
        if (incoming[k] !== undefined && incoming[k] !== null && !(base[k] > 0)) {
            base[k] = incoming[k];
            changed = true;
        }
    }
    return changed ? base : null;
}

export function planExternalHealthMerge(db, parsed, options = {}) {
    const selectedUserId = String(options.selectedUserId || '');
    const includeWorkouts = options.includeWorkouts !== false;
    const crossSourceDedup = options.crossSourceDedup !== false;

    const existingWeights = Array.isArray(db?.health?.weights) ? db.health.weights : [];
    const existingExercises = Array.isArray(db?.health?.exerciseLogs) ? db.health.exerciseLogs : [];

    const activeWeightBySourceId = new Map();
    const tombWeightIds = new Set();
    const activeWeights = [];
    for (const row of existingWeights) {
        if (!row) continue;
        if (row.deleted) {
            if (row.sourceId) tombWeightIds.add(String(row.sourceId));
            continue;
        }
        activeWeights.push(row);
        if (row.sourceId) activeWeightBySourceId.set(String(row.sourceId), row);
    }

    const activeExBySourceId = new Map();
    const tombExIds = new Set();
    for (const row of existingExercises) {
        if (!row || !row.sourceId) continue;
        if (row.deleted) tombExIds.add(String(row.sourceId));
        else activeExBySourceId.set(String(row.sourceId), row);
    }

    const filteredWeights = selectedUserId
        ? parsed.weights.filter(w => w.userId === selectedUserId)
        : parsed.weights;

    const newWeights = [];
    const enrichedWeights = [];
    let skippedWeights = 0;
    let tombstoneWeights = 0;
    const batchSeenIds = new Set();

    for (const w of filteredWeights) {
        if (batchSeenIds.has(w.sourceId)) { skippedWeights += 1; continue; }
        batchSeenIds.add(w.sourceId);
        if (tombWeightIds.has(w.sourceId)) { tombstoneWeights += 1; continue; }
        if (activeWeightBySourceId.has(w.sourceId)) {
            const existing = activeWeightBySourceId.get(w.sourceId);
            const patch = mergeBodyComposition(existing.bodyComposition, w.bodyComposition);
            if (patch) enrichedWeights.push({ targetId: existing.id, bodyComposition: patch });
            else skippedWeights += 1;
            continue;
        }
        if (crossSourceDedup && w.measuredAt > 0) {
            const match = activeWeights.find(ex => {
                const exMs = recordTimeMs(ex);
                return exMs > 0
                    && Math.abs(exMs - w.measuredAt) <= CROSS_SOURCE_TIME_WINDOW_MS
                    && Math.abs(Number(ex.weight) - w.weight) <= CROSS_SOURCE_WEIGHT_TOLERANCE_KG;
            });
            if (match) {
                const patch = mergeBodyComposition(match.bodyComposition, w.bodyComposition);
                if (patch) enrichedWeights.push({ targetId: match.id, bodyComposition: patch });
                else skippedWeights += 1;
                continue;
            }
        }
        newWeights.push(w);
    }

    const newWorkouts = [];
    const updatedWorkouts = [];
    let skippedWorkouts = 0;
    if (includeWorkouts) {
        const batchExIds = new Set();
        for (const wk of parsed.workouts || []) {
            if (batchExIds.has(wk.sourceId) || tombExIds.has(wk.sourceId)) {
                skippedWorkouts += 1;
                continue;
            }
            batchExIds.add(wk.sourceId);
            const existing = activeExBySourceId.get(wk.sourceId);
            if (existing) {
                if (Object.keys(workoutRepairPatch(existing, wk, parsed.sourceLabel)).length) {
                    updatedWorkouts.push({ targetId: existing.id, workout: wk });
                } else {
                    skippedWorkouts += 1;
                }
                continue;
            }
            newWorkouts.push(wk);
        }
    }

    const activity = new Map();
    for (const row of includeWorkouts ? parsed.dailyActivity || [] : []) {
        if (selectedUserId && row.userId && row.userId !== selectedUserId) continue;
        activity.set(row.id, { ...activity.get(row.id), ...row });
    }
    const existingActivity = new Map((db?.health?.dailyActivity || []).map(row => [row.id, row]));
    const dailyActivityChanges = [...activity.values()].filter(row => {
        const old = existingActivity.get(row.id);
        return !old || (!old.deleted && activityPatch(old, row));
    });

    const userHeight = selectedUserId
        ? parsed.users.find(u => u.userId === selectedUserId)?.heightCm
        : parsed.users.find(u => u.heightCm)?.heightCm;
    const heightCm = userHeight || filteredWeights.find(w => w.heightCm)?.heightCm || null;

    return {
        sourceApp: parsed.sourceApp,
        sourceLabel: parsed.sourceLabel,
        exportedAt: parsed.exportedAt || '',
        users: parsed.users || [],
        newWeights,
        enrichedWeights,
        skippedWeights,
        tombstoneWeights,
        newWorkouts,
        updatedWorkouts,
        skippedWorkouts,
        dailyActivityChanges,
        heightCm
    };
}

const VALID_REHAB_EXERCISE_TYPES = new Set([
    'run', 'walk', 'cycling', 'swim', 'strength', 'stretch', 'elliptical', 'rowing', 'spin_bike'
]);

function mapRehabExerciseType(sportType, sportName = '') {
    const t = String(sportType || '').toLowerCase();
    if (VALID_REHAB_EXERCISE_TYPES.has(t)) return t;
    if (t === 'cycle' || t === 'bike') return 'cycling';
    if (t === 'yoga') return 'stretch';
    const name = String(sportName || '');
    const lower = name.toLowerCase();
    if (/跑|run/.test(name) || lower.includes('run')) return 'run';
    if (/走|步/.test(name) || lower.includes('walk')) return 'walk';
    if (/动感单车/.test(name)) return 'spin_bike';
    if (/骑|单车/.test(name) || lower.includes('cycl') || lower.includes('bike')) return 'cycling';
    if (/泳/.test(name) || lower.includes('swim')) return 'swim';
    if (/椭圆/.test(name) || lower.includes('elliptical')) return 'elliptical';
    if (/划船/.test(name) || lower.includes('row')) return 'rowing';
    if (/力量|器械|举重|哑铃|健身/.test(name) || lower.includes('strength') || lower.includes('weight')) return 'strength';
    if (/瑜伽|拉伸|普拉提/.test(name) || lower.includes('yoga') || lower.includes('stretch')) return 'stretch';
    return 'custom';
}

// Imported device metrics and user-authored notes have independent ownership.
function importedWorkoutMetrics(existing, wk, sourceLabel) {
    const previous = existing?.importedMetrics || {};
    const next = { ...previous, sourceLabel };
    for (const key of ['avgHeartRate', 'maxHeartRate', 'vo2Max', 'strengthSetsCount']) {
        if (wk[key] > 0) next[key] = wk[key];
    }
    return Object.keys(next).some(key => next[key] !== previous[key]) ? next : null;
}

function workoutRepairPatch(existing, wk, sourceLabel) {
    const patch = {};
    const mappedType = mapRehabExerciseType(wk.sportType, wk.sportName);
    const existingType = String(existing.type || '');
    if ((!VALID_REHAB_EXERCISE_TYPES.has(existingType) && existingType !== 'custom')
        || (existingType === 'custom' && mappedType !== 'custom')) {
        patch.type = mappedType;
    }
    if (!existing.customName && wk.sportName) patch.customName = wk.sportName;
    if (!existing.name && wk.sportName) patch.name = wk.sportName;
    if (!(Number(existing.minutes) > 0) && wk.durationMin > 0) {
        patch.minutes = Math.max(1, Math.round(wk.durationMin));
        patch.duration = Math.round(wk.durationMin);
    }
    const distKm = Math.round((wk.distanceMeters || 0) / 10) / 100;
    if (!existing.distance && distKm > 0) patch.distance = distKm;
    if (!existing.calories && wk.caloriesKcal > 0) patch.calories = wk.caloriesKcal;
    const metrics = importedWorkoutMetrics(existing, wk, sourceLabel);
    if (metrics) patch.importedMetrics = metrics;
    return patch;
}

export function repairLegacyImportedExercises(db, nowTs = Date.now()) {
    const list = db?.health?.exerciseLogs;
    if (!Array.isArray(list)) return 0;
    let repaired = 0;
    for (const row of list) {
        if (!row || row.deleted) continue;
        if (row.source !== 'zepp-life' && row.source !== 'heytap-health') continue;
        let changed = false;
        const mins = Number(row.minutes);
        const dur = Number(row.duration);
        if (!(mins > 0) && dur > 0) {
            row.minutes = Math.max(1, Math.round(dur));
            changed = true;
        }
        const label = row.customName || row.name || '';
        const existingType = String(row.type || '');
        if (!VALID_REHAB_EXERCISE_TYPES.has(existingType) && existingType !== 'custom') {
            row.type = mapRehabExerciseType(existingType, label);
            changed = true;
        } else if (existingType === 'custom' && label) {
            const inferred = mapRehabExerciseType('custom', label);
            if (inferred !== 'custom') {
                row.type = inferred;
                changed = true;
            }
        }
        if (!row.customName && (row.name || '外部运动')) {
            row.customName = row.name || '外部运动';
            changed = true;
        }
        if (changed) {
            row.updatedAt = nowTs;
            repaired += 1;
        }
    }
    return repaired;
}

export function countLocalRecordsBySource(db, sourceApp) {
    const weights = Array.isArray(db?.health?.weights) ? db.health.weights : [];
    const exercises = Array.isArray(db?.health?.exerciseLogs) ? db.health.exerciseLogs : [];
    return {
        weights: weights.filter(w => w && !w.deleted && w.source === sourceApp).length,
        workouts: exercises.filter(e => e && !e.deleted && e.source === sourceApp).length
    };
}

let seq = 0;
function makeId(prefix, nowTs) {
    seq = (seq + 1) % 100000;
    return `${prefix}_${nowTs}_${seq}`;
}

export function applyExternalHealthMerge(db, plan, nowTs = Date.now()) {
    db.health = db.health || {};
    db.health.weights = Array.isArray(db.health.weights) ? db.health.weights : [];
    db.health.exerciseLogs = Array.isArray(db.health.exerciseLogs) ? db.health.exerciseLogs : [];

    if (!posNum(db.health.height) && posNum(plan.heightCm)) {
        db.health.height = Math.round(Number(plan.heightCm));
    }

    const enrichMap = new Map(plan.enrichedWeights.map(item => [item.targetId, item.bodyComposition]));
    for (const row of db.health.weights) {
        if (row && enrichMap.has(row.id)) {
            row.bodyComposition = enrichMap.get(row.id);
            row.updatedAt = nowTs;
        }
    }

    let addedWeights = 0;
    for (const w of plan.newWeights) {
        const rec = {
            id: makeId('weight', nowTs),
            date: w.date,
            weight: w.weight,
            note: '',
            source: w.source,
            sourceId: w.sourceId,
            createdAt: w.measuredAt ? new Date(w.measuredAt).toISOString() : new Date(nowTs).toISOString(),
            updatedAt: nowTs,
            deleted: false
        };
        if (w.measuredAt) rec.measuredAt = w.measuredAt;
        if (w.bodyComposition) rec.bodyComposition = w.bodyComposition;
        db.health.weights.push(rec);
        addedWeights += 1;
    }

    if (addedWeights > 0) {
        db.health.weights.sort((a, b) => String(b?.date || '').localeCompare(String(a?.date || '')) || (Number(b?.measuredAt || 0) - Number(a?.measuredAt || 0)));
    }

    let updatedWorkouts = 0;
    const updateExMap = new Map((plan.updatedWorkouts || []).map(item => [item.targetId, item.workout]));
    for (const row of db.health.exerciseLogs) {
        if (!row || row.deleted || !updateExMap.has(row.id)) continue;
        const wk = updateExMap.get(row.id);
        const patch = workoutRepairPatch(row, wk, plan.sourceLabel);
        if (!Object.keys(patch).length) continue;
        Object.assign(row, patch, { updatedAt: nowTs });
        updatedWorkouts += 1;
    }

    let addedWorkouts = 0;
    for (const wk of plan.newWorkouts) {
        const distKm = wk.distanceMeters > 0 ? Math.round(wk.distanceMeters / 10) / 100 : 0;
        const mins = Math.max(1, Math.round(wk.durationMin || 0));
        const sportName = wk.sportName || '运动';
        db.health.exerciseLogs.push({
            id: makeId('exercise', nowTs),
            date: wk.date,
            type: mapRehabExerciseType(wk.sportType, sportName),
            customName: sportName,
            name: sportName,
            minutes: mins,
            duration: Math.round(wk.durationMin || 0),
            distance: distKm,
            calories: wk.caloriesKcal || 0,
            sets: wk.strengthSetsCount || 0,
            repsPerSet: 0,
            source: wk.source,
            sourceId: wk.sourceId,
            note: '',
            importedMetrics: importedWorkoutMetrics(null, wk, plan.sourceLabel),
            createdAt: wk.startTimeMs ? new Date(wk.startTimeMs).toISOString() : new Date(nowTs).toISOString(),
            updatedAt: nowTs,
            deleted: false
        });
        addedWorkouts += 1;
    }

    let changedDailyActivity = 0;
    if (plan.dailyActivityChanges?.length) {
        const activity = new Map((db.health.dailyActivity || []).map(row => [row.id, row]));
        for (const row of plan.dailyActivityChanges) {
            const existing = activity.get(row.id);
            if (existing?.deleted) continue;
            const patch = existing ? activityPatch(existing, row) : row;
            if (!patch) continue;
            activity.set(row.id, { ...existing, ...patch, updatedAt: nowTs, deleted: false });
            changedDailyActivity += 1;
        }
        db.health.dailyActivity = [...activity.values()];
    }
    const healedCount = repairLegacyImportedExercises(db, nowTs);

    return {
        addedWeights,
        enrichedWeights: plan.enrichedWeights.length,
        addedWorkouts,
        updatedWorkouts: updatedWorkouts + healedCount,
        changedDailyActivity,
        skippedWeights: plan.skippedWeights,
        tombstoneWeights: plan.tombstoneWeights
    };
}
