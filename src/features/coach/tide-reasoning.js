// Coach's frozen two-tab settings sheet. Domain writes stay with existing owners.
const ID = 'tideCoachReasoning';
const type = 'modal';
const modes = [['off', '关闭联网'], ['auto', '自动按需'], ['required', '必须联网']];
const contextModes = [['auto', '自动'], ['light', '轻量'], ['none', '仅提问']];
const dimensions = [['diet', '饮食'], ['training', '训练与康复'], ['weight', '体重'], ['goal', '目标']];

export function openTideReasoning(root, data, trigger) {
    const doc = root.ownerDocument;
    const host = doc.defaultView;
    const { ai, aiTaskSettings: tools, aiReasoningPure: pure, searchSettings, navStack: nav } = host;
    if (doc.getElementById(ID) || !root.classList.contains('active')) return;
    const taskId = data?.advicePickerTaskId?.() || 'advice.chat';
    const policy = searchSettings?.taskPolicy;
    const scope = new AbortController();
    const on = { signal: scope.signal };
    let active = 'tune';
    let pending = false;
    let editingProtocol = false;
    let remoteClient;
    let remoteState;
    let remoteBusy = false;
    const activeRoute = () => ai?.getTaskRoute?.(taskId) || {};
    const network = () => ai?.getTaskNetworkPolicy?.(taskId) || { mode: 'off' };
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
            await ai.setTaskRoute(taskId, { ...activeRoute(), ...patch });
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
            && ai?.resolveTaskConfig?.(taskId)?.profileId === profileId;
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
        const effective = ai?.resolveTaskConfig?.(taskId) || {};
        const models = ai?.listSelectableModels?.(taskId) || ai?.models || [];
        const target = tools?.resolveTargetContext?.(route, models);
        const profile = target?.profile;
        const selected = route.reasoningDepth || 'auto';
        const metadata = tools?.reasoningMeta?.(selected, route, models);
        const name = target?.model?.displayName || target?.modelId || effective.model || '默认模型';
        const options = (profile?.options || [])
            .filter(item => profile.supported !== false || ['auto', 'off'].includes(item.value))
            .map(item => [item.value, item.label]);
        const reason = card('思考深度 · ' + name,
            hint(profile?.supported === false ? '当前模型不声明可调思考深度。' : (profile?.sourceLabel || '尚未加载模型能力。')));
        if (options.length) {
            reason.append(opts(options, selected, value => save({ reasoningDepth: value }, value)),
                hint('当前策略：' + (metadata?.label || selected)));
        }
        const remote = remoteCard(effective);
        if (remote) reason.append(remote);
        if (profile?.supported && ['claude-budget', 'gemini-budget'].includes(profile.paramStyle)) {
            const budget = node('input', 'coTuneInput');
            Object.assign(budget, { type: 'number', min: '128', max: '131072', step: '1', value: selected.startsWith('budget:') ? selected.slice(7) : '' });
            const apply = button('应用', () => {
                const n = Number(budget.value);
                if (!budget.value || !Number.isInteger(n) || !budget.checkValidity()) return budget.reportValidity();
                save({ reasoningDepth: 'budget:' + n });
            });
            reason.append(withChildren('div', 'coTuneInline', field('自定义思考预算', budget), apply));
        }

        const net = network();
        const capability = host.searchRegistry?.nativeCapabilityState?.({ ...effective, network: net });
        const native = net.execution !== 'external-only' && capability?.usable;
        const external = net.execution !== 'native-only' && Boolean(host.searchRegistry?.list?.(net)?.length);
        const unavailable = !native && !external;
        const netCard = card('AI 联网查找资料（与搜聊天记录独立）',
            hint(unavailable ? '当前任务未配置可用检索渠道。' : (external ? '可使用当前任务选定的搜索服务。' : capability?.reason || '')),
            opts(modes, net.mode, async mode => {
                if (mode === net.mode || pending) return;
                const before = network();
                const saved = await save({ network: { ...before, mode } }, mode);
                if (saved && policy?.shouldShowOnboarding?.(before.mode, mode, policy.onboardingSeen?.(taskId))) {
                    host.toast?.show?.(policy.privacyCopy(taskId), 'info', 8000);
                    policy.markOnboardingSeen?.(taskId);
                }
            }, candidate => unavailable && candidate !== 'off'),
            hint(policy?.privacyCopy?.(taskId) || '发送前请核对本次问题和数据范围。'));

        const fallback = route.fallbacks?.[0];
        const fallbackLabel = models.find(item => item.profileId === fallback?.profileId && item.modelId === fallback?.modelId)?.label
            || fallback?.modelId || '未设置备用模型';
        const advanced = details('查看高级参数与协议详情',
            hint([taskId, target?.provider, profile?.paramStyle].filter(Boolean).join(' · ')));
        if (editingProtocol) advanced.open = true;
        advanced.addEventListener('toggle', () => {
            if (advanced.isConnected) editingProtocol = advanced.open;
        });
        if (pure && target?.modelId && target?.profileId && Array.isArray(tools?.PARAM_STYLE_OPTIONS)) {
            const protocol = node('select', 'coTuneInput');
            for (const [key, label] of tools.PARAM_STYLE_OPTIONS) {
                const option = node('option', '', label); option.value = key; protocol.append(option);
            }
            protocol.value = target.customOverride?.paramStyle || 'auto';
            const levels = node('input', 'coTuneInput');
            levels.value = pure.formatCustomLevelsInput?.(target.customOverride?.levels) || '';
            levels.placeholder = 'minimal, low, medium, high';
            const persist = value => {
                if (pending || !dialog.open) return;
                pure.writeModelReasoningOverride(null, target.profileId, target.modelId, value);
                editingProtocol = true;
                paint();
                data?.refreshAdviceModelChip?.();
                panel.querySelector('summary')?.focus({ preventScroll: true });
            };
            advanced.append(field('参数协议', protocol), field('可用档位（以逗号分隔）', levels),
                withChildren('div', 'coTuneChips', button('恢复默认', () => persist(null)),
                    button('保存覆盖', () => persist({ paramStyle: protocol.value, levels: levels.value }))));
        }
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
            model: ai?.resolveTaskConfig?.(taskId)?.model
        });
        const counts = evidence?.counts;
        context.append(hint(counts ? ['范围：' + (evidence.rangeLabel || '当前选择'), '计划 ' + (counts.dailyPlans ?? counts.pastAndTodayPlans ?? 0),
            '训练 ' + (counts.history ?? counts.targetHistory ?? 0), '饮食 ' + (counts.foods ?? counts.targetFoods ?? 0),
            '体重 ' + (counts.weights ?? counts.targetWeights ?? 0)].join(' · ')
            : (current === 'none' ? '本次不附带个人记录。' : '暂无可预览依据。')));
        const templates = data?.getAdviceTemplates?.() || [];
        const currentTemplate = data?.getActiveAdviceTemplate?.();
        const templateCard = card('提示词模板与长期偏好');
        if (templates.length) {
            templateCard.append(opts(templates.map(item => [item.id, item.name]), currentTemplate?.id, value => {
                data?.selectAdviceTemplate?.(value);
                paint(value);
            }));
        } else templateCard.append(hint('未配置模板。'));
        if (typeof data?.toggleTemplateManager === 'function') {
            templateCard.append(button('管理模板与长期规则', () => {
                dismiss();
                host.setTimeout(() => {
                    if (root.classList.contains('active') && !doc.getElementById(ID)) data.toggleTemplateManager();
                }, 130);
            }));
        }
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
    host.addEventListener('acp:remote-state', event => {
        const fresh = event.detail;
        if (!fresh || fresh.profileId !== ai?.resolveTaskConfig?.(taskId)?.profileId) return;
        remoteState = fresh;
        if (!pending && !remoteBusy && active === 'tune' && !editingProtocol) paint();
    }, on);
    paint();
    doc.body.append(dialog);
    dialog.showModal();
    nav?.open?.(type, ID, teardown);
    close.focus({ preventScroll: true });
    if (data?.isAcpPluginEnabled?.() && ai?.resolveTaskConfig?.(taskId)?.provider === 'acp') {
        Promise.resolve(ai._acp?.()).then(client => {
            if (!scope.signal.aborted) { remoteClient = client; if (active === 'tune') paint(); }
        }).catch(() => { if (!scope.signal.aborted) showError('ACP 状态控件未能加载。'); });
    }
    return () => dismiss(false);
}
