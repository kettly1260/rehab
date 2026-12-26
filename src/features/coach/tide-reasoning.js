// Coach's frozen two-tab settings sheet. Domain writes stay with existing owners.
const ID = 'tideCoachReasoning';
const type = 'modal';
const modes = [['off', '关闭联网'], ['auto', '自动按需'], ['required', '必须联网']];
const executions = [
    ['native-first', '模型原生优先'], ['native-only', '仅模型原生'],
    ['external-first', '外部搜索优先'], ['external-only', '仅外部搜索']
];
const contextModes = [['auto', '自动'], ['light', '轻量'], ['none', '仅提问']];
const dimensions = [['diet', '饮食'], ['training', '训练与康复'], ['weight', '体重'], ['goal', '目标']];

export function openTideReasoning(root, data, trigger) {
    const doc = root.ownerDocument;
    const host = doc.defaultView;
    const { ai, aiTaskSettings: tools, searchSettings, navStack: nav } = host;
    if (doc.getElementById(ID) || !root.classList.contains('active')) return;
    const taskId = data?.advicePickerTaskId?.() || 'advice.chat';
    const policy = searchSettings?.taskPolicy;
    const scope = new AbortController();
    const on = { signal: scope.signal };
    let active = 'tune';
    let pending = false;
    let remoteClient;
    let remoteState;
    let remoteBusy = false;
    const activeRoute = () => ai?.getTaskRoute?.(taskId) || {};
    const network = () => ai?.getTaskNetworkPolicy?.(taskId) || { mode: 'off' };
    const effectiveTarget = () => {
        const once = data?.adviceModelDraft?.get?.(taskId) || null;
        const effective = ai?.resolveTaskConfig?.(taskId, once) || {};
        return { effective, temporary: Boolean(once) };
    };
    const node = (tag, cls = '', text = '') => {
        const el = doc.createElement(tag);
        if (cls) el.className = cls;
        if (text) el.textContent = text;
        return el;
    };
    const withChildren = (tag, cls, ...children) => {
        const el = node(tag, cls);
        el.append(...children);
        return el;
    };
    const button = (text, action, cls = 'coTuneChip') => {
        const el = node('button', cls, text);
        el.type = 'button';
        el.addEventListener('click', action);
        return el;
    };
    const hint = text => node('small', 'coTuneHint', text);
    const card = (title, ...children) => withChildren('section', 'coSheetCard', node('strong', '', title), ...children);
    const field = (label, control) => withChildren('label', 'coTuneField', node('span', '', label), control);
    /** @param {string[][]} items @param {string} selected @param {(key: string) => void} change @param {(key: string) => boolean} [disabled] */
    const opts = (items, selected, change, disabled) => {
        const row = node('div', 'coTuneChips');
        for (const [key, label] of items) {
            const b = button(label, () => change(key));
            b.dataset.tuneValue = key;
            b.setAttribute('aria-pressed', String(selected === key));
            b.disabled = disabled?.(key) || false;
            row.append(b);
        }
        return row;
    };
    const dialog = /** @type {HTMLDialogElement} */ (node('dialog', 'coTuneDialog'));
    dialog.id = ID;
    dialog.setAttribute('aria-labelledby', ID + 'Title');
    const title = node('h2', '', '综合设置 · 推理、联网与依据');
    title.id = ID + 'Title';
    const close = button('×', () => dismiss(), 'coTuneClose');
    close.setAttribute('aria-label', '关闭');
    const handle = withChildren('div', 'coTuneHandle', node('span'));
    handle.setAttribute('aria-hidden', 'true');
    const tabs = opts([['tune', '推理与联网'], ['context', '依据与模板']], active, value => {
        active = value;
        for (const child of tabs.children) child.setAttribute('aria-pressed', String(child.getAttribute('data-tune-value') === active));
        paint();
    });
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', '综合设置分区');
    const panel = node('div', 'coTunePanel');
    const error = node('p', 'coTuneError');
    error.setAttribute('role', 'status');
    error.hidden = true;
    const body = withChildren('div', 'coTuneBody', tabs, panel, error);
    dialog.append(handle, withChildren('header', 'coTuneHead', title, close), body);

    function teardown(restore = true) {
        if (!dialog.isConnected) return true;
        scope.abort();
        dialog.close();
        dialog.remove();
        if (restore && root.classList.contains('active')) {
            const focus = trigger?.isConnected ? trigger : root.querySelector('.v7-coach-reasoning-entry');
            focus?.focus({ preventScroll: true });
        }
        return true;
    }
    function dismiss(restore = true) {
        if (nav?.top?.()?.id === ID) {
            if (!restore) { nav.popType?.(type, ID); teardown(false); }
            else if (!nav.requestClose?.(type, ID)) teardown();
        } else teardown(restore);
    }
    function showError(message) {
        error.hidden = !message;
        error.textContent = message;
    }
    async function save(patch, focusKey = '') {
        if (pending || !ai?.setTaskRoute || !dialog.open || taskId !== (data?.advicePickerTaskId?.() || 'advice.chat')) return;
        pending = true;
        panel.setAttribute('aria-busy', 'true');
        showError('');
        try {
            // A reasoning/search change must not copy the resolved default model
            // into the stored task route and accidentally stop model inheritance.
            await ai.setTaskRoute(taskId, { ...(ai.cfg?.taskRoutes?.[taskId] || {}), ...patch });
            if (dialog.open) {
                paint(focusKey);
                data?.refreshAdviceModelChip?.();
            }
            return true;
        } catch {
            if (dialog.open) showError('设置未能保存，请重试。');
        } finally {
            pending = false;
            panel.removeAttribute('aria-busy');
        }
    }
    const saveNetwork = (patch, focusKey) => save({
        network: { ...(ai?.cfg?.taskRoutes?.[taskId]?.network || {}), ...patch }
    }, focusKey);
    function details(text, ...children) {
        const group = withChildren('details', 'coRawFold', node('summary', '', text), ...children);
        return group;
    }
    function remoteCard(effective) {
        if (effective.provider !== 'acp' || !effective.profileId || !remoteClient) return null;
        const profileId = effective.profileId;
        const snapshot = remoteState?.profileId === profileId ? remoteState : remoteClient.getCachedRemoteState?.(profileId);
        const stillCurrent = () => dialog.open && !scope.signal.aborted
            && (data?.advicePickerTaskId?.() || 'advice.chat') === taskId
            && effectiveTarget().effective.profileId === profileId;
        const act = async apply => {
            if (remoteBusy || pending || !stillCurrent()) return;
            remoteBusy = true;
            paint();
            showError('');
            try {
                if (apply && snapshot) await remoteClient.applyRemoteStateToRoute(snapshot, taskId);
                else if (!apply) {
                    const fresh = await remoteClient.fetchRemoteState({ profileId, taskId, signal: scope.signal });
                    if (stillCurrent()) remoteState = { ...fresh, profileId };
                }
            } catch {
                if (stillCurrent()) showError(apply ? '未能同步远端设置。' : '未能读取远端状态，请重试。');
            } finally {
                remoteBusy = false;
                if (stillCurrent()) paint(apply ? 'acp-apply' : 'acp-refresh');
            }
        };
        const refresh = button(remoteBusy ? '处理中…' : '刷新', () => act(false));
        refresh.dataset.tuneValue = 'acp-refresh';
        const apply = button('同步为当前', () => act(true));
        apply.dataset.tuneValue = 'acp-apply';
        refresh.disabled = remoteBusy;
        apply.disabled = remoteBusy || !(snapshot?.currentModelId || snapshot?.mappedReasoningDepth || snapshot?.currentThoughtLevel);
        const result = card('远端 ACP · 实时状态', hint(snapshot
            ? '远端当前：模型 ' + (snapshot.currentModelName || snapshot.currentModelId || '未返回') +
              ' · 思考 ' + (snapshot.currentThoughtLabel || snapshot.currentThoughtLevel || snapshot.mappedReasoningDepth || '未返回')
            : '点击「刷新」读取远端模型与思考等级。'),
        withChildren('div', 'coTuneChips', refresh, apply));
        result.dataset.acpLiveBar = '1';
        return result;
    }
    function renderTune() {
        const route = activeRoute();
        const { effective, temporary } = effectiveTarget();
        const models = ai?.listSelectableModels?.(taskId) || ai?.models || [];
        const targetRoute = effective.profileId && (effective.modelId || effective.model)
            ? { ...route, primary: { profileId: effective.profileId, modelId: effective.modelId || effective.model } }
            : route;
        const target = tools?.resolveTargetContext?.(targetRoute, models);
        const profile = target?.profile;
        const selected = route.reasoningDepth || 'auto';
        const metadata = tools?.reasoningMeta?.(selected, targetRoute, models);
        const name = target?.model?.displayName || target?.modelId || effective.model || '默认模型';
        const options = (profile?.options || []).map(item => [item.value, item.label]);
        const available = options.some(([key]) => key === selected);
        const reason = card('思考深度 · ' + name,
            hint(profile?.sourceLabel || '尚未确认当前连接可用的思考设置。'));
        if (temporary) reason.append(hint('档位按本次选择的模型显示；保存会更新此任务的思考策略，不会把本次模型设为默认。'));
        if (options.length) {
            reason.append(opts(options, selected, value => save({ reasoningDepth: value }, value)),
                hint(available
                    ? '已选择：' + (metadata?.label || selected) + (selected === 'auto' ? '。发送时不附加思考档位。' : '。发送时才会附加档位。')
                    : '以前保存的档位未获当前连接确认。发送前请改用「供应商默认」或选择有效档位。'));
        }
        const remote = remoteCard(effective);
        if (remote) reason.append(remote);

        const net = network();
        const execution = net.execution || 'native-first';
        const capability = host.searchRegistry?.nativeCapabilityState?.({ ...effective, network: net });
        const providers = host.searchStore?.getProviderChoices?.() || host.searchStore?.getProviders?.() || [];
        const byId = new Map(providers.map(provider => [provider.id, provider]));
        const selectedIds = Array.isArray(net.providerIds) ? net.providerIds : [];
        const providerIds = [...new Set([...selectedIds, ...providers
            .filter(item => item.enabled !== false && item.archived !== true).map(item => item.id)])];
        const selectedAvailable = selectedIds.filter(id => {
            const provider = byId.get(id);
            return provider && provider.enabled !== false && provider.archived !== true && provider.available !== false;
        });
        const grouped = (label, group) => {
            group.setAttribute('role', 'group');
            group.setAttribute('aria-label', label);
            return group;
        };
        const modesRow = grouped('联网模式', opts(modes, net.mode, async mode => {
            const before = network();
            if (mode === before.mode || pending) return;
            const saved = await saveNetwork({ mode }, 'network-mode:' + mode);
            if (saved && policy?.shouldShowOnboarding?.(before.mode, mode, policy.onboardingSeen?.(taskId))) {
                host.toast?.show?.(policy.privacyCopy(taskId), 'info', 8000);
                policy.markOnboardingSeen?.(taskId);
            }
        }));
        for (const item of modesRow.children) item.dataset.tuneValue = 'network-mode:' + item.dataset.tuneValue;
        const executionsRow = grouped('检索执行顺序', opts(executions, execution, value => {
            const before = network();
            if (value !== (before.execution || 'native-first')) {
                void saveNetwork({ execution: value }, value);
            }
        }));
        const externalChoices = grouped('选择任务的外部搜索服务', node('div', 'coTuneChips'));
        for (const id of providerIds) {
            const provider = byId.get(id);
            const selectedProvider = selectedIds.includes(id);
            const ready = provider && provider.enabled !== false && provider.archived !== true && provider.available !== false;
            const name = provider?.name || '已移除服务（' + id + '）';
            const prefix = selectedProvider && ready ? (selectedAvailable.indexOf(id) + 1) + '. ' : '';
            const badge = [provider?.builtin ? '免 Key' : '', ready ? '' : provider?.unavailableReason || '不可用'].filter(Boolean).join(' · ');
            const choice = button(prefix + name + (badge ? '（' + badge + '）' : ''), () => {
                const before = network();
                const ids = Array.isArray(before.providerIds) ? before.providerIds : [];
                const next = ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];
                void saveNetwork({ providerIds: next }, 'search-provider:' + id);
            });
            choice.dataset.tuneValue = 'search-provider:' + id;
            choice.setAttribute('aria-pressed', String(selectedProvider));
            choice.disabled = !ready && !selectedProvider;
            externalChoices.append(choice);
        }
        const nativeText = capability?.reason || '当前连接的原生联网能力尚未确认。';
        const status = net.mode === 'off'
            ? '当前关闭联网：Rehab 不请求模型原生联网，也不调用外部搜索。'
            : execution === 'native-only' && !capability?.usable
                ? '已选择仅模型原生，但当前连接没有确认可用的原生联网能力。'
                : (!selectedAvailable.length && (execution === 'external-only' || !capability?.usable)
                    ? '设置可以保存，但目前没有可用的检索渠道。请先选择外部搜索服务或更换模型连接。'
                    : '按下方顺序使用已选检索渠道，具体是否可用以实际检索结果为准。');
        const netCard = card('AI 联网查找资料（与搜聊天记录独立）',
            hint(status), modesRow,
            hint('模型原生：' + nativeText + (execution === 'external-only' ? '（当前顺序不调用原生）' : '')),
            hint('执行顺序'), executionsRow,
            hint('外部搜索：' + (selectedAvailable.length ? '本任务已选 ' + selectedAvailable.length + ' 个服务。' : '本任务尚未选择搜索服务。')
                + (execution === 'native-only' ? '（当前顺序不调用外部）' : '')),
            externalChoices,
            hint('免 Key 来源需手动选择，仍可能限流或无结果。外部搜索仅发送明确提供的公开关键词或链接，例如「联网搜索：公开关键词」。'));
        if (host.searchStore?.isLocalBridgeOrigin?.()
            && providers.some(provider => provider.localBridge && provider.available === false)) {
            const retry = button('重试检测本机搜索桥', async () => {
                retry.disabled = true;
                showError('');
                try {
                    const ready = await host.searchStore?.checkLocalBridge?.({ force: true });
                    if (!ready && dialog.open) showError('本机搜索桥未就绪。请确认当前预览是通过本机搜索启动器打开的。');
                } finally {
                    if (retry.isConnected) retry.disabled = false;
                }
            });
            netCard.append(retry);
        }

        const fallback = route.fallbacks?.[0];
        const fallbackLabel = models.find(item => item.profileId === fallback?.profileId && item.modelId === fallback?.modelId)?.label
            || fallback?.modelId || '未设置备用模型';
        const advanced = details('查看高级参数与协议详情',
            hint([taskId, target?.provider, profile?.paramStyle].filter(Boolean).join(' · ')));

        return [reason, netCard, card('失败备用路线', hint(fallbackLabel), advanced)];
    }
    function renderContext() {
        const current = data?.adviceContextMode || 'auto';
        const context = card('发送前依据',
            opts(contextModes, current, value => {
                data?.setAdviceContextMode?.(value);
                paint(value);
            }));
        const row = node('div', 'coTuneChips');
        for (const [id, label] of dimensions) {
            const choice = button(label, () => {
                data?.toggleAdviceContext?.(id);
                paint(id);
            });
            choice.dataset.tuneValue = id;
            choice.setAttribute('aria-pressed', String(current !== 'none' && data?.adviceContexts?.[id] !== false));
            choice.disabled = current === 'none';
            row.append(choice);
        }
        context.append(row);
        const evidence = current === 'none' ? null : data?.getAdviceContextEvidence?.({
            prompt: doc.getElementById('advicePrompt')?.value || '',
            model: effectiveTarget().effective.model
        });
        const counts = evidence?.counts;
        const countText = (key, fallback) => { const c = evidence?.coverage?.[key]; return c ? `${c.total}（明细${c.detailed}，摘要${c.summarized}）` : (counts?.[key] ?? counts?.[fallback] ?? 0); };
        context.append(hint(counts ? ['范围：' + (evidence.rangeLabel || '当前选择'), '计划 ' + countText('dailyPlans', 'pastAndTodayPlans'),
            '训练 ' + countText('history', 'targetHistory'), '饮食 ' + countText('foods', 'targetFoods'),
            '体重 ' + countText('weights', 'targetWeights')].join(' · ')
            : (current === 'none' ? '本次不附带个人记录。' : '暂无可预览依据。')));
        const templates = data?.getAdviceTemplates?.() || [];
        const currentTemplate = data?.getActiveAdviceTemplate?.();
        const templateCard = card('选择提示词模板');
        if (templates.length) {
            templateCard.append(opts(templates.map(item => [item.id, item.name]), currentTemplate?.id, value => {
                data?.selectAdviceTemplate?.(value);
                paint(value);
            }));
        } else templateCard.append(hint('未配置模板。'));
        templateCard.append(button('在「我的」编辑模板与长期偏好', () => {
            dialog.addEventListener('close', () => { void data?._tideOpenPromptProfile?.(); }, { once: true });
            dismiss();
        }));
        return [context, templateCard];
    }
    function paint(focusKey = '') {
        const y = body.scrollTop;
        panel.replaceChildren(...(active === 'tune' ? renderTune() : renderContext()));
        body.scrollTop = y;
        if (focusKey) Array.from(panel.querySelectorAll('button')).find(el => el.dataset.tuneValue === focusKey)?.focus({ preventScroll: true });
    }
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); }, on);
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dismiss();
    }, on);
    host.addEventListener('rehab:local-search-changed', () => {
        if (dialog.open && !pending && active === 'tune') paint(doc.activeElement?.dataset?.tuneValue || '');
    }, on);
    void host.searchStore?.checkLocalBridge?.();
    host.addEventListener('acp:remote-state', event => {
        const fresh = event.detail;
        if (!fresh || fresh.profileId !== effectiveTarget().effective.profileId) return;
        remoteState = fresh;
        if (!pending && !remoteBusy && active === 'tune') paint();
    }, on);
    paint();
    doc.body.append(dialog);
    dialog.showModal();
    nav?.open?.(type, ID, teardown);
    close.focus({ preventScroll: true });
    // Old model caches may predate the bundled catalog. Resolve lazily, offline-safe.
    if (ai?.loadReasoningReferences && !ai._reasoningReferences) {
        void ai.loadReasoningReferences().then(ready => {
            if (ready && dialog.open && !pending && active === 'tune') {
                const focused = doc.activeElement?.dataset?.tuneValue || '';
                paint(focused);
                data?.refreshAdviceModelChip?.();
            }
        });
    }
    if (data?.isAcpPluginEnabled?.() && effectiveTarget().effective.provider === 'acp') {
        Promise.resolve(ai._acp?.()).then(client => {
            if (!scope.signal.aborted) { remoteClient = client; if (active === 'tune') paint(); }
        }).catch(() => { if (!scope.signal.aborted) showError('ACP 状态控件未能加载。'); });
    }
    return () => dismiss(false);
}
