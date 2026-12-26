import { serviceKit } from './tide-services.js';

const MODES = [['none', '仅本地'], ['s3', 'S3 对象存储'], ['webdav', 'WebDAV']];
const STATES = {
    cloud: ['云端同步成功', 'ok'], syncing: ['正在同步…', 'accent'],
    error: ['同步失败（本地记录不受影响）', 'danger'],
    isolated: ['已配置独立空间，尚未同步', 'warn'],
    legacy: ['旧空间只读', 'warn'], local: ['本地记录独立保存', '']
};
const drafts = new WeakMap();

export function mountSync({ host, content, jump, retainedForm }) {
    const doc = content.ownerDocument;
    const data = host.data;
    const sync = host.sync;
    const status = host.syncStatus;
    if (retainedForm && drafts.has(retainedForm)) {
        content.replaceChildren(retainedForm);
        return drafts.get(retainedForm)();
    }
    const { box, el, button, tag, note, card, field, input, grid, fold, actions, row } = serviceKit(host);
    const act = (id, label, run, tone = '') => {
        const n = button(id, label, tone);
        n.onclick = run;
        return n;
    };
    const select = (id, choices) => {
        const n = el('select', 'tideSelect', ...choices.map(([value, text]) => {
            const option = el('option', '', text);
            option.value = value;
            return option;
        }));
        n.id = id;
        return n;
    };
    const state = id => {
        const n = note('');
        n.id = id;
        n.setAttribute('role', 'status');
        return n;
    };
    const stats = grid([
        ['当前模式', ''], ['同步健康状态', ''], ['最近尝试 / 成功', ''],
        ['待处理队列 / 冲突', ''], ['最近可用快照', '']
    ]);
    const values = [...stats.querySelectorAll('strong')];
    const statusBadge = tag('');
    const connectionState = tag('');
    const statusLine = state('pfSyncState');
    const liveConnection = row('浏览器连接状态', '设备离线时保留本机记录；这里不主动探测远端。', 'cloud', 'rehab', connectionState);
    const overview = card('数据状态与同步健康（Local-first）', '本地保存成功不等于云端已经同步成功。', stats, statusLine, liveConnection);
    overview.querySelector('.pfRowTitleLine')?.append(statusBadge);
    const choice = select('syncMode', MODES);
    choice.hidden = true; // Compatibility field read only by the existing sync owner.
    const seg = box('pfSeg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '同步方式');
    const local = note('「仅本地」不需要任何云端账号。可以通过备份与导出保存副本。');
    function showMode() {
        for (const n of seg.children) n.setAttribute('aria-pressed', String(n.id === 'pfSyncMode_' + choice.value));
        sync?.toggleFields?.(choice.value);
        local.hidden = choice.value !== 'none';
    }
    for (const [value, label] of MODES) {
        const n = act('pfSyncMode_' + value, label, () => {
            if (choice.value === value) return;
            choice.value = value;
            choice.dispatchEvent(new host.Event('change', { bubbles: true }));
        });
        n.className = '';
        seg.append(n);
    }
    const fields = (id, children, ...extras) => {
        const n = box('tideForm hidden', box('pfGrid2', ...children), ...extras);
        n.id = id;
        return n;
    };
    const s3 = fields('s3Fields', [
        input('s3Endpoint', 'Endpoint URL'), input('s3Region', 'Region（如 us-east-1）'),
        input('s3Bucket', 'Bucket'), input('s3Key', 'Access Key')
    ], input('s3Secret', 'Secret Key（默认遮蔽）', true));
    const dav = fields('webdavFields', [
        input('davUrl', 'WebDAV URL'), input('davUser', '用户名'), input('davPath', '远程目录 / 文件')
    ], input('davPass', '密码 / App Password（默认遮蔽）', true));
    const spaceField = select('syncSpace', [['legacy-readonly', '旧同步空间（只读检查）'], ['isolated-v2', 'Sol 独立同步空间']]);
    spaceField.setAttribute('aria-describedby', 'syncSpaceNote');
    const spaceNote = note('旧空间只检查，不写入或自动恢复。Sol 使用独立目录，服务端必须拒绝冲突写入。');
    spaceNote.id = 'syncSpaceNote';
    const space = box('tideForm hidden', field('同步空间', spaceField), spaceNote);
    space.id = 'syncSpaceFields';
    let dirty = false;
    let editRevision = 0;
    let saving = false;
    const save = act('pfSyncSaveCfgBtn', '保存同步配置', async () => {
        if (saving) return;
        const revision = editRevision;
        saving = true;
        save.disabled = true;
        paint();
        try {
            const result = await sync?.saveConfig?.();
            if (result?.ok && revision === editRevision) {
                dirty = false;
                delete page.dataset.tideDirty;
                page.dispatchEvent(new host.Event('rehab:sync-config-saved', { bubbles: true }));
            }
        } finally {
            saving = false;
            save.disabled = false;
            showMode();
            paint();
        }
    }, 'solid');
    save.dataset.syncSave = '';
    const dirtyStatus = state('pfSyncDraftStatus');
    const cfg = card('同步模式与凭据配置', '其他模式已保存的字段会保留，仅保存本机配置，不会上传或覆盖记录。',
        box('tideForm', choice, seg, local, s3, dav, space, dirtyStatus, actions(save)));
    const retry = act('syncRetryBtn', '重试失败队列', () => { if (!dirty) sync?.flushQueue?.(); });
    const push = act('pfSyncUploadBtn', '备份到云端（本地 → 云端）', () => { if (!dirty) sync?.push?.(); }, 'solid');
    const pull = act('pfSyncDownloadBtn', '从云端下载（云端 → 本地）', () => { if (!dirty) sync?.pull?.(); }, 'accent');
    const rebuild = act('', '重建 Sol 独立快照', () => { if (!dirty) host.syncUi?.rebuildIsolated?.(); });
    const inspect = act('', '检查旧同步空间', () => { if (!dirty) host.syncUi?.inspectLegacy?.(); });
    const isolated = actions(push, pull, retry, rebuild);
    isolated.id = 'syncIsolatedActions';
    const legacy = actions(inspect);
    legacy.id = 'syncLegacyActions';
    const operation = state('pfSyncOperationStatus');
    const diagnostic = el('pre', 'pfMonoBox', '');
    const health = state('syncPwaHealth');
    const queue = state('pfSyncQueueStatus');
    const page = box('pfSectionGroup', overview, cfg,
        card('同步操作', '旧空间仍只读；已保存目标才可执行相应操作。', isolated, legacy, operation),
        card('同步诊断与恢复路径', '技术详情按需展开，不含凭据、服务器地址、文件名或健康正文。', queue,
            fold('展开脱敏技术诊断详情', diagnostic),
            actions(act('', '读取本机运行状态', () => status?.renderHealth?.()), act('', '备份与导出', () => jump('backup'))), health));
    page.id = 'profileSettings';
    Object.assign(page.dataset, { profileService: 'sync', profileSync: '', tidePane: 'sync' });
    const markDraft = () => {
        editRevision++;
        dirty = true;
        page.dataset.tideDirty = 'true';
        showMode();
        paint();
    };
    cfg.addEventListener('input', markDraft);
    cfg.addEventListener('change', markDraft);
    function paint() {
        const meta = status?.meta || {};
        const store = data.db?.syncMeta || {};
        const mode = data.cfg.mode || 'none';
        const configured = mode !== 'none';
        const offline = host.navigator.onLine === false;
        const isIsolated = configured && data.cfg.solSyncSpace === 'isolated-v2';
        const stateValue = offline ? 'offline' : configured ? (meta.state || (isIsolated ? 'isolated' : 'legacy')) : 'local';
        const [label, tone] = offline ? ['当前离线（本地记录独立保存）', 'warn'] : STATES[stateValue] || STATES.local;
        const pending = isIsolated ? (store.pendingQueue?.length || 0) : 0;
        const held = store.heldQueue?.length || 0;
        const conflicts = store.conflictLog?.length || 0;
        const format = value => status?.formatTime?.(value) || '暂无';
        const times = configured ? format(meta.lastAttemptAt) + ' / ' + format(meta.lastSuccessAt) : '暂无 / 暂无';
        const result = [MODES.find(([id]) => id === mode)?.[1] || '仅本地', label, times,
            '待重试 ' + pending + ' 项 · 冲突 ' + conflicts + ' 项', format(store.lastArchiveDate)];
        for (const [index, node] of values.entries()) if (node.textContent !== result[index]) node.textContent = result[index];
        statusBadge.className = 'pfTagBadge ' + tone;
        if (statusBadge.textContent !== label) statusBadge.textContent = label;
        connectionState.textContent = offline ? '离线' : '未检测到离线';
        connectionState.className = 'pfTagBadge ' + (offline ? 'warn' : '');
        statusLine.textContent = configured ? (isIsolated ? 'Sol 独立同步空间' : '旧空间仅供检查，不会自动上传。') :
            '本机可在不配置云端账号的情况下正常记录。';
        operation.textContent = configured ? label : '当前为仅本地模式。';
        queue.textContent = pending || held || conflicts
            ? '待重试 ' + pending + ' 项 · 隔离保留 ' + held + ' 项 · 冲突 ' + conflicts + ' 项'
            : '当前没有待重试或冲突记录。';
        dirtyStatus.textContent = saving ? '正在保存本机设置…' : dirty ? '设置尚未保存；保存之前不能执行云端操作。' : '';
        for (const n of [push, pull, rebuild, inspect]) n.disabled = saving || dirty || offline;
        retry.disabled = saving || dirty || offline || !pending;
        retry.setAttribute('aria-disabled', String(retry.disabled));
        diagnostic.textContent = JSON.stringify({ mode, status: stateValue, isIsolated, offline, pending, held, conflicts,
            lastAttemptAt: configured ? meta.lastAttemptAt || null : null,
            lastSuccessAt: configured ? meta.lastSuccessAt || null : null }, null, 2);
    }
    const reconnect = () => {
        host.syncUi?.renderSpaceControls?.(data.cfg);
        showMode();
        paint();
        const monitor = doc.getElementById('syncStatus');
        const observer = monitor && new host.MutationObserver(paint);
        observer?.observe(monitor, { attributes: true, attributeFilter: ['data-state', 'data-detail'], childList: true });
        const events = serviceKit(host);
        events.bindSecrets(page);
        for (const name of ['online', 'offline']) events.listen(host, name, paint);
        return () => { observer?.disconnect(); events.dispose(); };
    };
    content.replaceChildren(page);
    sync?.initUI?.();
    drafts.set(page, reconnect);
    return reconnect();
}
