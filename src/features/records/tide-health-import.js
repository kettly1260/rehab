// Native Tide import & auto-sync sheet for Zepp Life / HeyTap Health bridge.
// Strictly uses DOM APIs (createElement + textContent) with zero innerHTML sinks.
import {
    applyExternalHealthMerge,
    buildPluginPairingConfig,
    countLocalRecordsBySource,
    decodeBridgeHashPayload,
    formatSourceLabel,
    isCloudSyncConfigured,
    normalizeHealthBridgePrefs,
    parseExternalHealthText,
    planExternalHealthMerge,
    repairLegacyImportedExercises,
    summarizeHealthBridgeState
} from './health-import-pure.js';

const SHARE_CACHE_NAME = 'rehab-share-inbox-v1';
const SHARE_CACHE_KEY = './__rehab_share_inbox_latest';
const CSS_NAME = '66-tide-health-import';
const CSS_URL = `css-src/${CSS_NAME}.css`;
const DIALOG_ID = 'tideHealthImportDialog';
const INBOX_SOURCES = ['zepp-life', 'heytap-health'];

let activeDialog = null;
let activeDismiss = null;
let activeNav = null;
let lastTrigger = null;
let inboxCheckInFlight = null;

function ensureSheetCss(host, doc) {
    if (typeof host?.loadAppCss === 'function') {
        host.loadAppCss(CSS_NAME).catch?.(() => {});
        return;
    }
    if (!doc?.head || doc.querySelector('link[data-tide-health-import-css]')) return;
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    const ver = /** @type {any} */ (globalThis).appUpdate?.version || '';
    link.href = ver ? `${CSS_URL}?v=${ver}` : CSS_URL;
    link.dataset.tideHealthImportCss = '1';
    doc.head.append(link);
}

function el(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
}

function glyph(doc, name) {
    const span = el(doc, 'span', 'material-symbols-rounded', name);
    span.setAttribute('aria-hidden', 'true');
    return span;
}

function getPrefs(data) {
    return normalizeHealthBridgePrefs(data?.db?.prefs?.healthBridge);
}

function fmtShortTime(ts) {
    if (!ts) return '未检查';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '未检查';
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function formatInboxRowMeta(src, data) {
    const local = countLocalRecordsBySource(data?.db, src.key);
    const activities = (data?.db?.health?.dailyActivity || []).filter(row => !row.deleted && row.source === src.key).length;
    const localText = `本机：${local.weights} 体重 / ${local.workouts} 运动 / ${activities} 日活动`;
    if (src.status === 'error') return `${fmtShortTime(src.checkedAt)} · ${src.lastError || '失败'} · ${localText}`;
    if (src.status === 'empty') return `${fmtShortTime(src.checkedAt)} · 暂无文件 · ${localText}`;
    if (!src.checkedAt) return `${src.path} · ${localText}`;
    return `${fmtShortTime(src.checkedAt)} · 云端 ${src.remoteWeights}/${src.remoteWorkouts}/${src.remoteDailyActivity} · ${localText}`;
}

function emitBridgeUpdated(host, detail = {}) {
    try {
        host.dispatchEvent?.(new host.CustomEvent('rehab:health-bridge-updated', { detail }));
    } catch {}
}

function savePrefs(host, data, next) {
    if (!data?.db) return;
    data.db.prefs = data.db.prefs || {};
    data.db.prefs.healthBridge = normalizeHealthBridgePrefs(next);
    data.save?.({ render: false, sync: false });
    emitBridgeUpdated(host, { reason: 'prefs' });
}

function commitAndNotify(host, data, summary, sourceLabel) {
    const updatedEx = summary.updatedWorkouts || 0;
    const total = summary.addedWeights + summary.enrichedWeights + summary.addedWorkouts + updatedEx + (summary.changedDailyActivity || 0);
    if (total > 0) {
        data.saveAndBackup?.();
        data.renderHistory?.();
        host.dispatchEvent?.(new host.CustomEvent('rehab:health-imported', { detail: { summary, sourceLabel } }));
    }
    const parts = [];
    if (summary.addedWeights > 0) parts.push(`新增 ${summary.addedWeights} 条体重`);
    if (summary.enrichedWeights > 0) parts.push(`补全 ${summary.enrichedWeights} 条体成分`);
    if (summary.addedWorkouts > 0) parts.push(`新增 ${summary.addedWorkouts} 条运动`);
    if (updatedEx > 0) parts.push(`修复/更新 ${updatedEx} 条运动`);
    if (summary.changedDailyActivity > 0) parts.push(`每日活动 ${summary.changedDailyActivity} 条`);
    const msg = parts.length
        ? `已同步（${sourceLabel}）：${parts.join('、')}`
        : `${sourceLabel}：没有需要新增的记录（已跳过重复）`;
    host.toast?.show?.(msg, parts.length ? 'success' : 'info');
}

async function consumeSharedInboxFile(host) {
    try {
        if (!host.caches) return null;
        const cache = await host.caches.open(SHARE_CACHE_NAME);
        const res = await cache.match(SHARE_CACHE_KEY);
        if (!res) return null;
        const text = await res.text();
        const fileName = res.headers.get('X-Rehab-File-Name') || 'shared-bridge.json';
        await cache.delete(SHARE_CACHE_KEY);
        return { text, fileName };
    } catch {
        return null;
    }
}

export async function checkHealthBridgeInbox({ host = globalThis, data = host.data, silent = true, force = false } = {}) {
    if (inboxCheckInFlight) return inboxCheckInFlight;
    const prefs = getPrefs(data);
    if (!isCloudSyncConfigured(data?.cfg)) return { skipped: 'no-cloud' };
    if (prefs.mode === 'local-only') return { skipped: 'local-only' };
    if (silent && !prefs.autoPullInbox) return { skipped: 'auto-disabled' };
    if (host.navigator?.onLine === false) return { skipped: 'offline' };

    inboxCheckInFlight = (async () => {
        if (!host.sync?.syncReq && typeof host.loadAppScript === 'function') {
            try { await host.loadAppScript('sync'); } catch {}
        }
        const sync = host.sync;
        if (!sync?.syncReq || (sync.isWritableSpace ? !sync.isWritableSpace() : sync.isIsolatedSpace && !sync.isIsolatedSpace())) {
            return { skipped: 'no-cloud' };
        }
        const nextCursors = { ...prefs.inboxCursors };
        let anyMerged = false;
        let anyFound = false;
        let totalAdded = 0;
        let lastError = '';
        for (const sourceApp of INBOX_SOURCES) {
            const prev = nextCursors[sourceApp] || {};
            const now = Date.now();
            try {
                const res = await sync.syncReq('GET', `inbox/${sourceApp}.json`);
                if (res.status === 404) {
                    nextCursors[sourceApp] = { ...prev, checkedAt: now, status: 'empty', lastError: '' };
                    continue;
                }
                if (!res.ok) {
                    lastError = `HTTP ${res.status}`;
                    nextCursors[sourceApp] = { ...prev, checkedAt: now, status: 'error', lastError };
                    continue;
                }
                anyFound = true;
                const etag = res.headers.get('ETag') || '';
                if (!force && etag && prev.etag && prev.etag === etag) {
                    nextCursors[sourceApp] = { ...prev, checkedAt: now, status: prev.lastSyncedAt ? 'up-to-date' : 'synced', lastError: '' };
                    continue;
                }
                const text = await res.text();
                const parsed = parseExternalHealthText(text, `${sourceApp}.json`);
                if (!force && parsed.exportedAt && prev.exportedAt && prev.exportedAt === parsed.exportedAt) {
                    nextCursors[sourceApp] = { ...prev, etag, exportedAt: parsed.exportedAt, checkedAt: now, status: prev.lastSyncedAt ? 'up-to-date' : 'synced', lastError: '' };
                    continue;
                }
                const plan = planExternalHealthMerge(data.db, parsed, {
                    includeWorkouts: prefs.includeWorkouts,
                    crossSourceDedup: prefs.crossSourceDedup
                });
                const summary = applyExternalHealthMerge(data.db, plan);
                const latest = [...(parsed.weights || [])].sort((a, b) => (Number(b.measuredAt || 0) - Number(a.measuredAt || 0)) || String(b.date || '').localeCompare(String(a.date || '')))[0];
                nextCursors[sourceApp] = {
                    ...prev,
                    etag,
                    exportedAt: parsed.exportedAt || '',
                    checkedAt: now,
                    lastSyncedAt: now,
                    status: 'synced',
                    remoteWeights: parsed.weights?.length || 0,
                    remoteWorkouts: parsed.workouts?.length || 0,
                    remoteDailyActivity: parsed.dailyActivity?.length || 0,
                    lastAddedWeights: summary.addedWeights,
                    lastEnrichedWeights: summary.enrichedWeights,
                    lastAddedWorkouts: summary.addedWorkouts,
                    latestWeightDate: latest?.date || '',
                    latestWeightKg: Number(latest?.weight || 0),
                    lastError: ''
                };
                if (summary.addedWeights + summary.enrichedWeights + summary.addedWorkouts + (summary.updatedWorkouts || 0) + (summary.changedDailyActivity || 0) > 0) {
                    anyMerged = true;
                    totalAdded += summary.addedWeights + summary.addedWorkouts + (summary.updatedWorkouts || 0) + (summary.changedDailyActivity || 0);
                    commitAndNotify(host, data, summary, parsed.sourceLabel || formatSourceLabel(sourceApp));
                }
            } catch (err) {
                lastError = err?.message || String(err);
                nextCursors[sourceApp] = { ...prev, checkedAt: now, status: 'error', lastError };
            }
        }
        savePrefs(host, data, { ...prefs, inboxCursors: nextCursors });
        emitBridgeUpdated(host, { ok: !lastError, anyMerged, totalAdded, error: lastError });
        if (!silent && !anyMerged) {
            const msg = lastError
                ? `收件箱检查失败：${lastError}`
                : !anyFound
                    ? '已检查：云端收件箱暂无文件（请先在插件中上传）'
                    : '已检查：云端收件箱已是最新，无新增记录';
            host.toast?.show?.(msg, lastError ? 'error' : 'info');
        }
        return { ok: !lastError, anyMerged, totalAdded, error: lastError };
    })().finally(() => { inboxCheckInFlight = null; });

    return inboxCheckInFlight;
}

export function closeHealthImportSheet() {
    if (!activeDialog) return;
    const nav = activeNav;
    const dismiss = activeDismiss;
    if (nav?.top?.()?.id === DIALOG_ID) {
        nav.requestClose?.('modal', DIALOG_ID);
    } else if (dismiss) {
        dismiss();
    }
}

/** @param {{ host?: any, data?: any, trigger?: any, initialParsed?: any }} [opts] */
export function openHealthImportSheet({ host = globalThis, data = host.data, trigger = null, initialParsed = null } = {}) {
    const doc = host.document;
    if (!doc || !data?.db) return null;
    ensureSheetCss(host, doc);
    closeHealthImportSheet();
    lastTrigger = trigger;
    activeNav = host.navStack || null;

    let prefs = getPrefs(data);
    /** @type {any} */
    let parsed = initialParsed;
    let selectedUserId = parsed?.users?.length === 1 ? parsed.users[0].userId : '';
    let includeWorkouts = prefs.includeWorkouts;
    let crossSourceDedup = prefs.crossSourceDedup;

    const dialog = el(doc, 'dialog', 'tide-weight-sheet tide-health-sheet');
    dialog.id = DIALOG_ID;
    dialog.setAttribute('aria-labelledby', 'tideHealthSheetTitle');

    const dismiss = () => {
        if (activeDialog !== dialog) return true;
        activeDialog = null;
        activeDismiss = null;
        activeNav = null;
        if (dialog.open) dialog.close();
        dialog.remove();
        if (lastTrigger?.isConnected) lastTrigger.focus({ preventScroll: true });
        lastTrigger = null;
        return true;
    };
    const requestClose = () => {
        if (activeNav?.top?.()?.id === DIALOG_ID) {
            activeNav.requestClose?.('modal', DIALOG_ID);
        } else {
            dismiss();
        }
    };

    const handle = el(doc, 'div', 'tide-weight-handle');
    handle.setAttribute('aria-hidden', 'true');

    const head = el(doc, 'header', 'tide-weight-head');
    const titleBox = el(doc, 'div', 'th-head-copy');
    const title = el(doc, 'h2', '', '健康数据导入与同步');
    title.id = 'tideHealthSheetTitle';
    titleBox.append(title, el(doc, 'p', 'tide-weight-note', 'Zepp Life · 欢太健康 · 本地与云端收件箱'));
    const closeBtn = el(doc, 'button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.append(glyph(doc, 'close'));
    closeBtn.addEventListener('click', requestClose);
    head.append(titleBox, closeBtn);

    const body = el(doc, 'div', 'th-body');
    const previewBox = el(doc, 'section', 'th-section');
    const fileInput = el(doc, 'input', 'th-file-input');
    fileInput.type = 'file';
    fileInput.accept = '.json,.csv,application/json,text/csv';
    fileInput.id = 'thHealthFileInput';

    const dropCard = el(doc, 'label', 'th-drop');
    dropCard.htmlFor = 'thHealthFileInput';
    const dropIcon = el(doc, 'span', 'th-drop-icon');
    dropIcon.append(glyph(doc, 'upload_file'));
    const dropText = el(doc, 'div');
    dropText.append(
        el(doc, 'strong', '', '选择桥接 JSON / 体重 CSV 文件'),
        el(doc, 'small', '', '支持 rehab-health-bridge-v1、Zepp Life 与欢太健康导出')
    );
    dropCard.append(dropIcon, dropText);

    const statusLine = el(doc, 'p', 'th-status', '');
    statusLine.setAttribute('role', 'status');

    const settingsBox = el(doc, 'section', 'th-section');

    const mkToggle = (label, checked, onChange) => {
        const row = el(doc, 'label', 'th-toggle');
        const box = el(doc, 'input', 'th-switch');
        box.type = 'checkbox';
        box.checked = checked;
        box.addEventListener('change', () => onChange(box.checked));
        row.append(el(doc, 'span', '', label), box);
        return row;
    };

    function renderPreview() {
        previewBox.replaceChildren();
        if (!parsed) {
            previewBox.append(dropCard);
            return;
        }
        const plan = planExternalHealthMerge(data.db, parsed, {
            selectedUserId,
            includeWorkouts,
            crossSourceDedup
        });
        const card = el(doc, 'div', 'th-card');
        const badgeRow = el(doc, 'div', 'th-badge-row');
        badgeRow.append(
            el(doc, 'span', 'th-badge', plan.sourceLabel),
            el(doc, 'span', 'th-meta', `${parsed.weights.length} 条体重 · ${parsed.workouts.length} 条运动 · ${parsed.dailyActivity?.length || 0} 日活动`)
        );
        card.append(badgeRow);

        if (plan.users.length > 1) {
            const chipRow = el(doc, 'div', 'th-chips');
            const makeChip = (id, label) => {
                const btn = el(doc, 'button', 'th-chip', label);
                btn.type = 'button';
                btn.setAttribute('aria-pressed', String(selectedUserId === id));
                btn.addEventListener('click', () => { selectedUserId = id; renderPreview(); });
                return btn;
            };
            chipRow.append(makeChip('', '全部成员'));
            for (const u of plan.users) chipRow.append(makeChip(u.userId, u.name || u.userId));
            card.append(chipRow);
        }

        const stats = el(doc, 'div', 'th-stats');
        const stat = (num, label, accent = false) => {
            const s = el(doc, 'div', 'th-stat' + (accent ? ' is-accent' : ''));
            s.append(el(doc, 'strong', '', String(num)), el(doc, 'small', '', label));
            return s;
        };
        const updatedExCount = (plan.updatedWorkouts || []).length;
        stats.append(
            stat(plan.newWeights.length, '新增体重', plan.newWeights.length > 0),
            stat(plan.enrichedWeights.length, '补全体成分'),
            stat(plan.skippedWeights, '跳过重复'),
            stat(plan.newWorkouts.length + updatedExCount, updatedExCount > 0 ? '新增/修复' : '新增运动', plan.newWorkouts.length + updatedExCount > 0)
        );
        const dailyChanges = plan.dailyActivityChanges?.length || 0;
        if (dailyChanges) stats.append(stat(dailyChanges, '新增/更新每日活动', true));
        card.append(stats);

        card.append(
            mkToggle('跨源智能去重并补全体成分（≤2分钟且≤0.05kg）', crossSourceDedup, v => { crossSourceDedup = v; renderPreview(); }),
            mkToggle('同时导入运动与每日活动', includeWorkouts, v => { includeWorkouts = v; renderPreview(); })
        );

        const actions = el(doc, 'div', 'th-actions');
        const resetBtn = el(doc, 'button', 'th-btn', '重新选文件');
        resetBtn.type = 'button';
        resetBtn.addEventListener('click', () => { parsed = null; renderPreview(); });
        const confirmBtn = el(doc, 'button', 'th-btn th-btn-primary', '确认合并入库');
        confirmBtn.type = 'button';
        const totalChanges = plan.newWeights.length + plan.enrichedWeights.length + plan.newWorkouts.length + updatedExCount + dailyChanges;
        confirmBtn.disabled = totalChanges === 0;
        confirmBtn.addEventListener('click', () => {
            const summary = applyExternalHealthMerge(data.db, plan);
            savePrefs(host, data, { ...prefs, includeWorkouts, crossSourceDedup });
            commitAndNotify(host, data, summary, plan.sourceLabel);
            closeHealthImportSheet();
        });
        actions.append(resetBtn, confirmBtn);
        card.append(actions);
        previewBox.append(card);
    }

    function renderSettings() {
        settingsBox.replaceChildren();
        const heading = el(doc, 'div', 'th-sec-head');
        heading.append(glyph(doc, 'tune'), el(doc, 'span', '', '自动同步模式设置'));
        settingsBox.append(heading);

        const seg = el(doc, 'div', 'th-seg');
        seg.setAttribute('role', 'group');
        seg.setAttribute('aria-label', '自动同步模式');
        const modes = [
            ['local-only', '纯本地 PWA'],
            ['auto', '自动'],
            ['cloud-inbox', '云端收件箱']
        ];
        for (const [value, label] of modes) {
            const btn = el(doc, 'button', 'th-seg-btn', label);
            btn.type = 'button';
            btn.setAttribute('aria-pressed', String(prefs.mode === value));
            btn.addEventListener('click', () => {
                prefs = { ...prefs, mode: value };
                savePrefs(host, data, prefs);
                renderSettings();
            });
            seg.append(btn);
        }
        settingsBox.append(seg);

        const panel = el(doc, 'div', 'th-card');
        const summaryState = summarizeHealthBridgeState(prefs, data?.cfg);
        const cloudReady = summaryState.cloudReady;

        if (prefs.mode === 'local-only') {
            panel.append(el(doc, 'p', 'th-hint', '纯本地模式：完全不访问 WebDAV / S3。配合插件「纯本地通知直达」模式，数据仅通过浏览器 #bridge= 锚点传入。'));
            panel.append(mkToggle('点通知打开后自动静默合并（免确认）', prefs.directMergeFromHash, v => {
                prefs = { ...prefs, directMergeFromHash: v };
                savePrefs(host, data, prefs);
            }));
            const copyUrlBtn = el(doc, 'button', 'th-btn th-btn-block');
            copyUrlBtn.type = 'button';
            copyUrlBtn.append(glyph(doc, 'content_copy'), el(doc, 'span', '', '复制当前 PWA 地址（填入插件）'));
            copyUrlBtn.addEventListener('click', async () => {
                const url = `${host.location.origin}${host.location.pathname.replace(/index\.html$/i, '')}`.replace(/\/+$/, '');
                try {
                    await host.navigator.clipboard.writeText(url);
                    host.toast?.show?.(`已复制：${url}`, 'success');
                } catch {
                    statusLine.textContent = `PWA 地址：${url}`;
                }
            });
            panel.append(copyUrlBtn);
        } else if (!cloudReady) {
            panel.append(el(doc, 'p', 'th-hint', '当前尚未配置独立云同步空间（S3 / WebDAV）。纯本地使用时可切换至「纯本地 PWA」，或先配置云端同步启用无感收件箱。'));
            const goSync = el(doc, 'button', 'th-btn th-btn-block');
            goSync.type = 'button';
            goSync.append(glyph(doc, 'settings'), el(doc, 'span', '', '前往配置云同步（可选）'));
            goSync.addEventListener('click', () => {
                closeHealthImportSheet();
                host.appRoute?.apply?.({ page: 'profile', routineView: 'sync' });
            });
            panel.append(goSync);
        } else {
            panel.append(mkToggle('启动及切回前台时自动检查云端收件箱', prefs.autoPullInbox, v => {
                prefs = { ...prefs, autoPullInbox: v };
                savePrefs(host, data, prefs);
            }));

            const inboxList = el(doc, 'div', 'th-inbox-list');
            for (const src of summaryState.sources) {
                const row = el(doc, 'div', 'th-inbox-row');
                const left = el(doc, 'div');
                left.append(el(doc, 'strong', '', src.label), el(doc, 'small', '', formatInboxRowMeta(src, data)));
                const pill = el(doc, 'span', 'th-pill' + (src.tone ? ` is-${src.tone}` : ''), src.statusLabel);
                row.append(left, pill);
                inboxList.append(row);
            }
            panel.append(inboxList);

            const btns = el(doc, 'div', 'th-actions');
            const checkBtn = el(doc, 'button', 'th-btn th-btn-primary');
            checkBtn.type = 'button';
            checkBtn.append(glyph(doc, 'cloud_sync'), el(doc, 'span', '', '立即检查收件箱'));
            checkBtn.addEventListener('click', async () => {
                checkBtn.disabled = true;
                statusLine.textContent = '正在检查云端收件箱...';
                const res = await checkHealthBridgeInbox({ host, data, silent: false, force: true });
                prefs = getPrefs(data);
                renderSettings();
                statusLine.textContent = res.error ? `检查失败：${res.error}` : (res.anyMerged ? '已合并最新数据。' : '已完成检查。');
            });
            const pairBtn = el(doc, 'button', 'th-btn');
            pairBtn.type = 'button';
            pairBtn.append(glyph(doc, 'content_copy'), el(doc, 'span', '', '复制配置给插件'));
            pairBtn.addEventListener('click', async () => {
                const includeSecrets = host.confirm('是否一并复制云端密码 / Secret Key 到剪贴板，方便在插件中一键导入？\n（确定：含凭据；取消：仅复制地址与目录）');
                const rehabUrl = `${host.location.origin}${host.location.pathname.replace(/index\.html$/i, '')}`.replace(/\/+$/, '');
                const payload = buildPluginPairingConfig(data.cfg, rehabUrl, includeSecrets);
                try {
                    await host.navigator.clipboard.writeText(JSON.stringify(payload));
                    host.toast?.show?.('已复制配对配置，请到插件内点击「从剪贴板导入」', 'success');
                } catch {
                    statusLine.textContent = '浏览器拒绝写入剪贴板，请手动填写插件参数。';
                }
            });
            btns.append(pairBtn, checkBtn);
            panel.append(btns);
        }
        settingsBox.append(panel);
    }

    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        try {
            const text = await file.text();
            parsed = parseExternalHealthText(text, file.name);
            selectedUserId = parsed.users.length === 1 ? parsed.users[0].userId : '';
            statusLine.textContent = `已加载：${file.name}`;
            renderPreview();
        } catch (err) {
            statusLine.textContent = err?.message || '文件解析失败';
        }
        fileInput.value = '';
    });

    body.append(fileInput, previewBox, statusLine, settingsBox);
    dialog.append(handle, head, body);
    dialog.addEventListener('cancel', e => { e.preventDefault(); requestClose(); });
    dialog.addEventListener('click', e => { if (e.target === dialog) requestClose(); });
    doc.body.append(dialog);
    activeDialog = dialog;
    activeDismiss = dismiss;
    renderPreview();
    renderSettings();
    dialog.showModal();
    activeNav?.open?.('modal', DIALOG_ID, dismiss);
    return dialog;
}

export async function handleHealthBridgeBoot({ host = globalThis, data = host.data } = {}) {
    if (!data?.db) return;
    const repaired = repairLegacyImportedExercises(data.db);
    if (repaired > 0) {
        data.saveAndBackup?.();
        data.renderHistory?.();
        host.dispatchEvent?.(new host.CustomEvent('rehab:health-imported', { detail: { repaired } }));
    }
    const prefs = getPrefs(data);
    const params = new URLSearchParams(host.location?.search || '');
    const hash = host.location?.hash || '';

    // 1. Incoming pure-local #bridge= payload from notification tap
    if (hash.includes('bridge=')) {
        try {
            const parsed = decodeBridgeHashPayload(hash);
            if (host.history?.replaceState) {
                host.history.replaceState(null, '', `${host.location.pathname}${host.location.search}`);
            }
            if (parsed) {
                if (prefs.directMergeFromHash) {
                    const plan = planExternalHealthMerge(data.db, parsed, {
                        includeWorkouts: prefs.includeWorkouts,
                        crossSourceDedup: prefs.crossSourceDedup
                    });
                    commitAndNotify(host, data, applyExternalHealthMerge(data.db, plan), parsed.sourceLabel);
                } else {
                    openHealthImportSheet({ host, data, initialParsed: parsed });
                }
                return;
            }
        } catch (err) {
            host.toast?.show?.(err?.message || '解析通知数据失败', 'error');
        }
    }

    // 2. Incoming Android share_target payload cached by sw.js
    if (params.get('shareImport') === '1') {
        const shared = await consumeSharedInboxFile(host);
        if (host.history?.replaceState) {
            params.delete('shareImport');
            const qs = params.toString();
            host.history.replaceState(null, '', `${host.location.pathname}${qs ? '?' + qs : ''}${host.location.hash}`);
        }
        if (shared) {
            try {
                const parsed = parseExternalHealthText(shared.text, shared.fileName);
                openHealthImportSheet({ host, data, initialParsed: parsed });
                return;
            } catch (err) {
                host.toast?.show?.(err?.message || '分享文件解析失败', 'error');
            }
        }
    }

    // 3. Background cloud inbox auto-pull (no-op in local-only mode)
    await checkHealthBridgeInbox({ host, data, silent: true });
}
