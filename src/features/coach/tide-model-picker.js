// Frozen Coach model picker. Only the existing persisted task route is exposed.
const id = 'tideCoachModels';
const type = 'modal';
const scopes = [['current', '当前连接'], ['others', '其他连接'], ['cached', '全部缓存']];
export function openTideModels(root, data, trigger) {
    const doc = root.ownerDocument;
    const host = doc.defaultView;
    const { ai, aiTaskSettings: settings, navStack: nav } = host;
    if (doc.getElementById(id) || !root.classList.contains('active')) return;
    const events = new AbortController();
    const on = { signal: events.signal };
    const task = data?.advicePickerTaskId?.() || 'advice.chat';
    const vision = task === 'advice.vision';
    const current = () => ai?.resolveTaskConfig?.(task) || {};
    const sameTask = () => (data?.advicePickerTaskId?.() || 'advice.chat') === task;
    let pane = scopes.some(([value]) => value === data?.adviceModelPickerScope) ? data.adviceModelPickerScope : 'current';
    let onlyStarred = false;
    let pending = false;
    let maxRows = 60;
    let rows = [];
    let acp, remote, remoteProfile;
    /** @template {keyof HTMLElementTagNameMap} T @param {T} tag @param {string} [cls] @param {string} [text] */
    const make = (tag, cls = '', text = '') => {
        const el = doc.createElement(tag);
        if (cls) el.className = cls;
        if (text) el.textContent = text;
        return el;
    };
    const add = (el, ...children) => { el.append(...children); return el; };
    const btn = (label, click, cls = 'coTuneChip') => {
        const el = make('button', cls, label);
        el.type = 'button';
        el.addEventListener('click', click);
        return el;
    };
    const note = text => make('small', 'coTuneHint', text);
    const dialog = make('dialog', 'coTuneDialog coModelDialog');
    dialog.id = id;
    dialog.setAttribute('aria-labelledby', id + 'Title');
    const title = make('h2', '', '选择模型与任务路由');
    title.id = id + 'Title';
    const close = btn('×', () => dismiss(), 'coTuneClose');
    close.setAttribute('aria-label', '关闭');
    const tabs = make('div', 'coPickerTabs');
    const filters = scopes.map(([value, text]) => btn(text, () => {
        pane = value;
        data.adviceModelPickerScope = value;
        maxRows = 60;
        draw();
    }));
    const starFilter = btn('仅收藏', () => {
        onlyStarred = !onlyStarred;
        maxRows = 60;
        draw();
    });
    tabs.append(...filters, starFilter);
    const search = make('input', 'coTuneInput coModelSearch');
    Object.assign(search, { type: 'search', placeholder: '搜索模型名称、供应商或能力（如 vision）', autocomplete: 'off', maxLength: 160 });
    search.setAttribute('aria-label', '搜索模型');
    search.addEventListener('input', () => { maxRows = 60; draw(); });
    const list = make('div', 'coModelList');
    const notify = make('small', 'coTuneHint');
    notify.setAttribute('role', 'status');
    notify.hidden = true;
    const acpSlot = make('div');
    acpSlot.hidden = true;
    const banner = add(make('section', 'coModelTask'),
        make('strong', '', '当前选择任务：' + (vision ? '图片问答（advice.vision）' : '日常对话（advice.chat）')),
        note(vision ? '选择后只更新图片问答路由，不改写文本模型。' : '选择后设为该任务默认路由，不改写图片问答模型。'));
    const restore = btn('恢复该任务默认路由', () => perform(async () => {
        await ai.resetTaskRoute(task);
        data?.rerenderAdvicePanel?.();
        dismiss();
    }));
    const providers = btn('管理供应商配置（Profile）', () => {
        if (pending) return;
        dismiss();
        host.setTimeout(() => {
            if (root.classList.contains('active') && !doc.getElementById(id)) host.appRoute?.openProviderSettings?.();
        }, 140);
    });
    dialog.append(add(make('div', 'coTuneHandle'), make('span')),
        add(make('header', 'coTuneHead'), title, close), add(make('div', 'coTuneBody'),
            banner, tabs, search, acpSlot, list, notify, add(make('div', 'coTuneChips'), restore, providers)));

    function teardown(restoreFocus = true) {
        if (!dialog.isConnected) return true;
        events.abort();
        dialog.close();
        dialog.remove();
        if (restoreFocus && root.classList.contains('active')) {
            const target = trigger?.isConnected ? trigger : root.querySelector('.v7-coach-model-entry');
            target?.focus({ preventScroll: true });
        }
        return true;
    }
    function dismiss(restoreFocus = true) {
        if (nav?.top?.()?.id === id) {
            if (restoreFocus && nav.requestClose?.(type, id)) return;
            nav.popType?.(type, id);
        }
        teardown(restoreFocus);
    }
    function status(text) { notify.textContent = text; notify.hidden = !text; }
    async function perform(action) {
        if (pending || !dialog.open || !sameTask()) return;
        pending = true;
        status('');
        try { return await action(); }
        catch { if (dialog.open) status('操作未完成，请重试。'); }
        finally { pending = false; }
    }
    const key = row => row.profileId + '::' + row.modelId;
    function collect() {
        const effective = current();
        const visible = ai?.listSelectableModels?.(task) || [];
        const cached = new Map(visible.filter(row => row.profileId && row.modelId).map(row => [key(row), row]));
        if (effective.profileId && effective.model && !cached.has(key({ ...effective, modelId: effective.model }))) {
            const profile = ai.findProfile?.(effective.profileId);
            cached.set(effective.profileId + '::' + effective.model, { profileId: effective.profileId,
                profileName: profile?.name, provider: effective.provider, modelId: effective.model,
                displayName: effective.model, unavailable: !profile || !ai.hasProfileCredentials?.(profile) });
        }
        rows = [...cached.values()];
    }
    function draw(focusKey = '') {
        const top = list.scrollTop;
        filters.forEach((b, i) => b.setAttribute('aria-pressed', String(pane === scopes[i][0])));
        starFilter.setAttribute('aria-pressed', String(onlyStarred));
        const effective = current();
        const favorites = settings?.favoriteKeys?.() || new Set();
        const older = new Set(data?.adviceStarredModels || []);
        const isFavorite = item => favorites.has(key(item)) || older.has(key(item)) || older.has(item.provider + '::' + item.modelId);
        const recent = new Map((settings?.recentKeysForTask?.(task) || []).map((entry, i) => [entry, i]));
        const query = search.value.trim().toLowerCase();
        const hits = rows.filter(row => {
            if (pane === 'current' && row.profileId !== effective.profileId) return false;
            if (pane === 'others' && row.profileId === effective.profileId) return false;
            if (onlyStarred && !isFavorite(row)) return false;
            return !query || [row.displayName, row.modelId, row.profileName, row.provider,
                row.capabilities?.vision ? 'vision 视觉' : '', row.capabilities?.reasoning ? 'reasoning 推理' : '']
                .join(' ').toLowerCase().includes(query);
        });
        const rank = item => isFavorite(item) ? -1 : (recent.get(key(item)) ?? 100);
        hits.sort((a, b) => rank(a) - rank(b));
        const painted = hits.slice(0, maxRows).map(row => {
            const name = row.displayName || row.modelId;
            const starred = isFavorite(row);
            const selected = effective.profileId === row.profileId && effective.model === row.modelId;
            const impossible = row.capabilityState?.status === 'incompatible';
            const choose = btn('', () => perform(() => data?.chooseAdviceModel?.(row.profileId, row.provider, row.modelId)), 'coModelPickBtn');
            choose.disabled = !!row.unavailable || impossible;
            choose.setAttribute('aria-label', '选择 ' + name);
            const mark = make('span', 'coModelMark', String(row.provider || 'AI').slice(0, 2).toUpperCase());
            const labels = add(make('span', 'coModelTitleRow'), make('strong', '', name));
            const badges = [
                row.capabilities?.vision ? '视觉' : '',
                row.capabilities?.reasoning ? '推理' : '',
                row.sizeTier === 'small' ? '小通道' : '',
                row.unavailable ? '未配置凭据' : impossible ? '能力不匹配' : (row.capabilityState?.status === 'unknown' ? '能力待确认' : '')
            ];
            for (const label of badges.filter(Boolean)) labels.append(make('span', 'coModelBadge', label));
            const metadata = [row.profileName || row.provider, row.modelId].filter(Boolean).join(' · ');
            choose.append(mark, add(make('span', 'coModelMain'), labels, note(metadata)));
            if (selected) {
                choose.append(make('span', 'coModelCheck', '✓'));
                choose.setAttribute('aria-current', 'true');
            }
            const star = btn(starred ? '★' : '☆', () => {
                if (!starred || favorites.has(key(row))) settings?.toggleFavorite?.(row);
                const legacy = row.provider + '::' + row.modelId;
                if (older.delete(key(row)) || older.has(legacy)) {
                    older.delete(legacy);
                    data.adviceStarredModels = [...older];
                    data.saveAdviceSettings?.();
                }
                draw(key(row));
            }, 'coStarBtn');
            star.setAttribute('aria-label', (starred ? '取消收藏 ' : '收藏 ') + name);
            star.dataset.favoriteKey = key(row);
            star.setAttribute('aria-pressed', String(starred));
            return add(make('div', 'coModelRow' + (selected ? ' is-selected' : '')), choose, star);
        });
        if (!painted.length) painted.push(note(onlyStarred ? '当前筛选下暂无收藏模型。' : '没有匹配的可用模型。'));
        if (hits.length > maxRows) painted.push(btn('继续显示 ' + (hits.length - maxRows) + ' 项', () => { maxRows += 60; draw(); }));
        list.replaceChildren(...painted);
        list.scrollTop = top;
        if (focusKey) list.querySelector('[data-favorite-key="' + host.CSS.escape(focusKey) + '"]')?.focus({ preventScroll: true });
    }
    function renderAcp() {
        if (!acp || !remoteProfile || !dialog.open) return;
        const statusRow = note(remote ? '远端当前：' + (remote.currentModelName || remote.currentModelId || '未返回') : '可手动刷新远端能力。');
        const read = btn('刷新', () => perform(async () => {
            const next = await acp.fetchRemoteState({ profileId: remoteProfile.id, taskId: task, signal: events.signal });
            if (!dialog.open) return;
            remote = next;
            collect(); draw(); renderAcp();
            status('已实时同步远端状态');
        }));
        const apply = btn('同步为当前', () => perform(async () => {
            await acp.applyRemoteStateToRoute(remote, task);
            dismiss();
        }));
        apply.disabled = !(remote?.currentModelId || remote?.mappedReasoningDepth);
        acpSlot.dataset.acpLiveBar = '1';
        acpSlot.className = 'coSheetCard';
        acpSlot.hidden = false;
        acpSlot.replaceChildren(make('strong', '', '远端 ACP · 实时状态'), statusRow, add(make('div', 'coTuneChips'), read, apply));
    }
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); }, on);
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dismiss();
    }, on);
    host.addEventListener('ai:catalog-changed', () => { collect(); draw(); }, on);
    collect(); draw();
    doc.body.append(dialog);
    dialog.showModal();
    nav?.open?.(type, id, teardown);
    close.focus({ preventScroll: true });
    if (data?.isAcpPluginEnabled?.()) {
        const profiles = (ai?.cfg?.profiles || []).filter(p => p.provider === 'acp' && p.enabled !== false && !p.archived);
        remoteProfile = profiles.find(p => p.id === current().profileId) || profiles[0];
        if (remoteProfile) Promise.resolve(ai._acp?.()).then(client => {
            if (!dialog.open) return;
            acp = client;
            remote = acp?.getCachedRemoteState?.(remoteProfile.id);
            renderAcp();
        }).catch(() => { if (dialog.open) status('ACP 状态控件未能加载。'); });
    }
    return () => dismiss(false);
}
