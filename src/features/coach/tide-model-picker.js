// Frozen Coach model picker; one-turn choices stay with the Advice draft.
const id = 'tideCoachModels';
const type = 'modal';
const capabilityLabels = { text: '文字对话', vision: '图片输入', streaming: '流式输出', json: '原生 JSON' };
const unavailableLabels = {
    connection: '连接已不可用',
    'connection-disabled': '连接已停用或归档',
    credentials: '未配置凭据或连接已不可用',
    'model-unavailable': '模型已不在目录',
    'model-disabled': '模型已停用'
};
const labelCapabilities = values => (values || []).map(value => capabilityLabels[value] || value).join('、');

// Profile IDs identify configured gateway instances, not protocol or model names.
export function coachProviderFilters(profiles = [], rows = []) {
    const options = new Map();
    for (const profile of profiles) {
        if (profile?.id && profile.enabled !== false && !profile.archived) {
            options.set(profile.id, String(profile.name || profile.id));
        }
    }
    for (const row of rows) {
        if (row.profileId && !options.has(row.profileId)) {
            const profile = profiles.find(item => item?.id === row.profileId);
            options.set(row.profileId, String(profile?.name || row.profileName || row.profileId));
        }
    }
    const counts = new Map();
    for (const name of options.values()) counts.set(name, (counts.get(name) || 0) + 1);
    const indexes = new Map();
    return [...options].map(([profileId, name]) => {
        const index = (indexes.get(name) || 0) + 1;
        indexes.set(name, index);
        return { profileId, name, label: counts.get(name) > 1 ? name + '（' + index + '）' : name };
    });
}

export function coachProviderSelection(options, saved, effectiveProfileId) {
    if (saved === null || options.some(option => option.profileId === saved)) return saved;
    return options.some(option => option.profileId === effectiveProfileId) ? effectiveProfileId : null;
}

export function coachModelMatches(row, profileId, onlyStarred, isFavorite, query, profileLabel = '') {
    if (profileId !== null && row.profileId !== profileId) return false;
    if (onlyStarred && !isFavorite(row)) return false;
    return !query || [row.displayName, row.modelId, row.profileName, profileLabel, row.provider,
        row.capabilities?.vision ? 'vision 视觉' : '', row.capabilities?.reasoning ? 'reasoning 推理' : '']
        .join(' ').toLowerCase().includes(query);
}

export function coachModelAvatar(row = {}, visual) {
    return visual?.modelBadge?.(row) || { mark: 'AI' };
}

function attachOneShotDraft(data, ai, host) {
    if (data.adviceModelDraft) return;
    const routes = new Map();
    const unavailable = '仅本次模型已不可用，请重新选择或取消覆盖。';
    const matches = (target, cfg) => cfg?.enabled && cfg.provider !== 'acp'
        && cfg.profileId === target.profileId && cfg.model === target.modelId;
    const get = task => routes.get(task) || null;
    const set = (task, target) => {
        if (task !== 'advice.chat' && task !== 'advice.vision') return false;
        if (target != null) {
            const next = host.aiRoutingPure?.manualFallbackTarget?.(target);
            if (!next || !matches(next, ai.resolveTaskConfig?.(task, next))) return false;
            routes.set(task, next);
        } else if (!routes.delete(task)) return true;
        data.refreshAdviceModelChip?.();
        return true;
    };
    const available = (target, cfg) => {
        if (matches(target, cfg)) return true;
        host.toast?.show?.(unavailable, 'error');
        return false;
    };
    const consume = (task, captured, signal) => {
        if (signal.aborted) throw signal.reason || new DOMException('已停止生成', 'AbortError');
        if (!matches(captured, ai.resolveTaskConfig?.(task, captured))) throw new Error(unavailable);
        if (routes.get(task) === captured) set(task, null);
    };
    const identity = (meta, usage, requestedProvider) => {
        const provider = meta.provider || requestedProvider;
        const cost = usage && host.aiPricing?.estimate?.(usage, provider, meta.modelId);
        return { model: meta.modelId, provider, ...(cost ? { costUsd: cost.costUsd } : {}) };
    };
    data.adviceModelDraft = Object.freeze({ get, set, available, consume, identity });
}

export function openTideModels(root, data, trigger) {
    const doc = root.ownerDocument;
    const host = doc.defaultView;
    const { ai, aiTaskSettings: settings, navStack: nav } = host;
    if (doc.getElementById(id) || !root.classList.contains('active')) return;
    if (data && ai) attachOneShotDraft(data, ai, host);
    const events = new AbortController();
    const on = { signal: events.signal };
    const task = data?.advicePickerTaskId?.() || 'advice.chat';
    const vision = task === 'advice.vision';
    const current = () => ai?.resolveTaskConfig?.(task) || {};
    const sameTask = () => (data?.advicePickerTaskId?.() || 'advice.chat') === task;
    const queued = () => data?.adviceModelDraft?.get(task);
    let once = !!queued();
    let selectedProvider = data?.adviceModelProviderFilter;
    let providerOptions = [];
    let providerSignature = '';
    const providerButtons = new Map();
    let onlyStarred = false;
    let pending = false;
    let maxRows = 60;
    let rows = [];
    let acp, remote, remoteProfile;
    let acpLoad = null;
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
    const providerRail = make('div', 'coProviderRail');
    providerRail.setAttribute('role', 'group');
    providerRail.setAttribute('aria-label', '筛选供应商');
    const starFilter = btn('☆', () => {
        onlyStarred = !onlyStarred;
        maxRows = 60;
        list.scrollTop = 0;
        draw();
    }, 'coTuneChip coPickerFavorite');
    starFilter.setAttribute('aria-label', '仅收藏');
    starFilter.title = '仅收藏';
    tabs.append(providerRail, starFilter);
    const search = make('input', 'coTuneInput coModelSearch');
    Object.assign(search, { type: 'search', placeholder: '搜索模型名称、供应商或能力（如 vision）', autocomplete: 'off', maxLength: 160 });
    search.setAttribute('aria-label', '搜索模型');
    search.addEventListener('input', () => { maxRows = 60; list.scrollTop = 0; draw(); });
    const list = make('div', 'coModelList');
    const notify = make('small', 'coTuneHint');
    notify.setAttribute('role', 'status');
    notify.hidden = true;
    const acpSlot = make('div');
    acpSlot.hidden = true;
    const mode = add(make('div', 'coTuneChips'),
        btn('设为默认', () => { once = false; draw(); }),
        btn('仅本次', () => { once = true; draw(); }));
    mode.setAttribute('role', 'group');
    mode.setAttribute('aria-label', '模型使用范围');
    const pendingLabel = note('');
    const cancelOnce = btn('取消仅本次', () => { data?.adviceModelDraft?.set(task, null); draw(); });
    const banner = add(make('section', 'coModelTask'),
        make('strong', '', '当前选择任务：' + (vision ? '图片问答（advice.vision）' : '日常对话（advice.chat）')),
        note('仅本次用于下一条匹配的提问，不改默认模型，仍按现有设置处理备用模型。'),
        mode, pendingLabel, cancelOnce);
    const restore = btn('恢复继承默认模型', () => perform(async () => {
        const stored = { ...(ai.cfg?.taskRoutes?.[task] || {}) };
        for (const field of ['primary', 'profileId', 'connectionId', 'modelId', 'model']) delete stored[field];
        await ai.setTaskRoute(task, stored);
        data?.adviceModelDraft?.set(task, null);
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
        if (data?._tideRefreshModels === refresh) delete data._tideRefreshModels;
        if (data?._tideDismissModels === closeOpenPicker) delete data._tideDismissModels;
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
    function refresh() {
        if (!dialog.open || !sameTask()) return false;
        collect(); draw();
        return true;
    }
    function closeOpenPicker(restoreFocus = true) {
        if (!dialog.open) return false;
        dismiss(restoreFocus);
        return true;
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
                displayName: effective.model,
                capabilities: effective.capabilities || {},
                visionInputStatus: effective.visionInputStatus,
                capabilityState: effective.capabilityState,
                unavailable: !profile || effective.enabled === false || !ai.hasProfileCredentials?.(profile),
                unavailableReason: effective.unavailableReason });
        }
        rows = [...cached.values()];
        providerOptions = coachProviderFilters(ai?.cfg?.profiles || [], rows);
        selectedProvider = coachProviderSelection(providerOptions, selectedProvider, effective.profileId);
    }
    function drawProviders() {
        const options = [{ profileId: null, label: '全部供应商' }, ...providerOptions];
        const signature = JSON.stringify(options);
        if (signature !== providerSignature) {
            const focused = [...providerButtons].find(([, button]) => button === doc.activeElement);
            const position = providerRail.scrollLeft;
            providerButtons.clear();
            const buttons = options.map(option => {
                const button = btn(option.label, () => {
                    selectedProvider = option.profileId;
                    if (data) data.adviceModelProviderFilter = selectedProvider;
                    maxRows = 60;
                    list.scrollTop = 0;
                    draw();
                }, 'coTuneChip coProviderChip');
                button.title = option.label;
                providerButtons.set(option.profileId, button);
                return button;
            });
            providerRail.replaceChildren(...buttons);
            providerRail.scrollLeft = position;
            if (focused) (providerButtons.get(focused[0]) || providerButtons.get(selectedProvider))?.focus({ preventScroll: true });
            providerSignature = signature;
        }
        for (const [profileId, button] of providerButtons) {
            button.setAttribute('aria-pressed', String(profileId === selectedProvider));
        }
    }
    function draw(focusKey = '') {
        const top = list.scrollTop;
        const temporary = queued();
        mode.firstElementChild.setAttribute('aria-pressed', String(!once));
        mode.lastElementChild.setAttribute('aria-pressed', String(once));
        pendingLabel.textContent = temporary ? '仅本次待用：' + temporary.modelId : '';
        cancelOnce.hidden = !temporary;
        drawProviders();
        if (dialog.open) syncAcpProfile();
        starFilter.textContent = onlyStarred ? '★' : '☆';
        starFilter.setAttribute('aria-pressed', String(onlyStarred));
        const effective = current();
        const favorites = settings?.favoriteKeys?.() || new Set();
        const older = new Set(settings?.favoriteKeys ? [] : data?.adviceStarredModels || []);
        const isFavorite = item => favorites.has(key(item)) || older.has(key(item)) || older.has(item.provider + '::' + item.modelId);
        const recent = new Map((settings?.recentKeysForTask?.(task) || []).map((entry, i) => [entry, i]));
        const query = search.value.trim().toLowerCase();
        const profileLabels = new Map(providerOptions.map(option => [option.profileId, option.label]));
        const hits = rows.filter(row => coachModelMatches(row, selectedProvider, onlyStarred, isFavorite,
            query, profileLabels.get(row.profileId) || ''));
        const rank = item => isFavorite(item) ? -1 : (recent.get(key(item)) ?? 100);
        hits.sort((a, b) => rank(a) - rank(b));
        const painted = hits.slice(0, maxRows).map(row => {
            const name = row.displayName || row.modelId;
            const starred = isFavorite(row);
            const selected = once ? temporary?.profileId === row.profileId && temporary?.modelId === row.modelId
                : effective.profileId === row.profileId && effective.model === row.modelId;
            const impossible = row.capabilityState?.status === 'incompatible';
            const statusLabel = impossible ? '不支持：' + labelCapabilities(row.capabilityState.incompatible)
                : row.unavailable ? unavailableLabels[row.unavailableReason] || '模型暂不可用'
                : once && row.provider === 'acp' ? '仅支持默认设置'
                : row.capabilityState?.status === 'unknown' ? labelCapabilities(row.capabilityState.missing) + '待确认' : '';
            const choose = btn('', () => perform(async () => {
                if (!once) {
                    await data?.chooseAdviceModel?.(row.profileId, row.provider, row.modelId);
                    const primary = ai?.getTaskRoute?.(task)?.primary;
                    if (primary?.profileId === row.profileId && primary.modelId === row.modelId) data?.adviceModelDraft?.set(task, null);
                    return;
                }
                if (data?.adviceModelDraft?.set(task, row)) dismiss();
                else status('该模型无法用于仅本次，请选择其他模型。');
            }), 'coModelPickBtn');
            choose.disabled = !!row.unavailable || impossible || (once && row.provider === 'acp');
            choose.setAttribute('aria-label', '选择 ' + name);
            if (statusLabel) choose.title = statusLabel;
            const avatar = coachModelAvatar(row, host.aiModelVisual);
            const mark = make('span', 'coModelMark', avatar.mark);
            mark.setAttribute('aria-hidden', 'true');
            host.aiModelVisual?.mountModelBadge?.(mark, avatar);
            const labels = add(make('span', 'coModelTitleRow'), make('strong', '', name));
            const visionStatus = row.visionInputStatus;
            const visionLabel = visionStatus?.badge || (row.capabilities?.vision ? '视觉' : '');
            if (visionLabel) {
                const stamp = make('span', 'coModelBadge', visionLabel);
                if (visionStatus?.label) stamp.title = visionStatus.label;
                labels.append(stamp);
            }
            for (const label of [row.capabilities?.reasoning ? '推理' : '', statusLabel].filter(Boolean)) labels.append(make('span', 'coModelBadge', label));
            const metadata = [profileLabels.get(row.profileId) || row.profileName || row.provider, row.modelId].filter(Boolean).join(' · ');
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
    function syncAcpProfile() {
        if (!data?.isAcpPluginEnabled?.() || !dialog.open) return;
        const profiles = (ai?.cfg?.profiles || []).filter(p => p.provider === 'acp' && p.enabled !== false && !p.archived);
        const profile = selectedProvider === null
            ? profiles.find(p => p.id === current().profileId) || profiles[0]
            : profiles.find(p => p.id === selectedProvider);
        if (!profile) {
            remoteProfile = undefined;
            remote = undefined;
            acpSlot.hidden = true;
            return;
        }
        if (remoteProfile?.id === profile.id) return;
        remoteProfile = profile;
        remote = undefined;
        acpSlot.hidden = true;
        if (!acpLoad) acpLoad = Promise.resolve(ai._acp?.());
        const profileId = profile.id;
        acpLoad.then(client => {
            if (!dialog.open || remoteProfile?.id !== profileId) return;
            acp = client;
            remote = acp?.getCachedRemoteState?.(profileId);
            renderAcp();
        }).catch(() => {
            acpLoad = null;
            if (dialog.open && remoteProfile?.id === profileId) {
                remoteProfile = undefined;
                status('ACP 状态控件未能加载。');
            }
        });
    }
    function renderAcp() {
        if (!acp || !remoteProfile || !dialog.open) return;
        const statusRow = note(remote ? '远端当前：' + (remote.currentModelName || remote.currentModelId || '未返回') : '可手动刷新远端能力。');
        const read = btn('刷新', () => perform(async () => {
            const profileId = remoteProfile.id;
            const next = await acp.fetchRemoteState({ profileId, taskId: task, signal: events.signal });
            if (!dialog.open || remoteProfile?.id !== profileId) return;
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
    host.addEventListener('ai:catalog-changed', refresh, on);
    host.addEventListener('acp:remote-state', event => {
        if (!dialog.open || !remoteProfile || event.detail?.profileId !== remoteProfile.id) return;
        remote = event.detail;
        refresh();
        renderAcp();
    }, on);
    collect(); draw();
    doc.body.append(dialog);
    dialog.showModal();
    if (data) {
        data._tideRefreshModels = refresh;
        data._tideDismissModels = closeOpenPicker;
    }
    nav?.open?.(type, id, teardown);
    close.focus({ preventScroll: true });
    const selectedButton = providerButtons.get(selectedProvider);
    if (selectedButton) {
        const bounds = providerRail.getBoundingClientRect();
        const buttonBounds = selectedButton.getBoundingClientRect();
        if (buttonBounds.right > bounds.right) providerRail.scrollLeft += buttonBounds.right - bounds.right + 4;
    }
    syncAcpProfile();
    return () => dismiss(false);
}
