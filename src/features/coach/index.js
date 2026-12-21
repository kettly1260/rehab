const COACH_SURFACE_SELECTORS = [
    '.ai-insight',
    '.advice-v6-filter-bar',
    '.advice-v6-chat-list',
    '.advice-bubble',
    '.advice-v6-suggestions-card',
    '.advice-search-panel',
    '.advice-context-popover',
    '.advice-error',
    '.advice-empty'
].join(',');
const tideLayouts = new WeakMap();
const tideReasoning = new WeakMap();

async function openTidePromptProfile(root) {
    const doc = root.ownerDocument;
    const host = doc.defaultView;
    if (!root.classList.contains('active')) return false;
    try {
        for (let wait = 0; host.navStack?._suppress && wait < 12; wait++) {
            await new Promise(resolve => host.setTimeout(resolve, 25));
        }
        if (!root.classList.contains('active') || host.navStack?._suppress) return false;
        if (!(await host.appRoute?.apply?.({ page: 'profile', routineView: 'ai' }))) return false;
        const profile = doc.getElementById('profile');
        const surface = doc.getElementById('profileTideRoot');
        if (!profile?.classList.contains('active') || !surface) return false;
        const handled = !surface.dispatchEvent(new CustomEvent('rehab:profile-open-detail', {
            cancelable: true, detail: { id: 'ai-prompts' }
        }));
        if (handled) return true;
    } catch { /* Provide the normal Profile entry if page navigation fails. */ }
    host.toast?.show?.('暂时无法打开。请从「我的」→「AI 与智能服务」进入 Prompt 设置。', 'info');
    return false;
}

function requestCoachSheet(trigger, data, host, models = false) {
    const root = trigger.closest('#ai-coach');
    const lifecycle = tideReasoning.get(root);
    if (!lifecycle || lifecycle.loading || host.navStack?._suppress) return;
    lifecycle.loading = true;
    const sheetUrl = new URL(models ? './tide-model-picker.js' : './tide-reasoning.js', import.meta.url);
    const version = new URL(import.meta.url).searchParams.get('v') || String(host.rehabReleaseVersion || '');
    if (/^\d+$/.test(version)) sheetUrl.searchParams.set('v', version);
    const lazy = import(sheetUrl.href).then(m => models ? m.openTideModels : m.openTideReasoning);
    Promise.all([host.loadAppCss?.('67-tide-coach-settings'), lazy])
        .then(([, open]) => {
            if (!lifecycle.scope.disposed) lifecycle.close = open(root, data, trigger);
        })
        .catch(() => {
            if (!lifecycle.scope.disposed) host.toast?.show?.('教练设置未能加载，请重试。', 'error');
        })
        .finally(() => { lifecycle.loading = false; });
}

function syncCoachModelEntry(modelEntry, doc, data, host) {
    if (!modelEntry || typeof doc?.createElement !== 'function') return;
    const aiInstance = host?.ai;
    const taskId = data?.advicePickerTaskId?.() || 'advice.chat';
    const once = data?.adviceModelDraft?.get(taskId);
    const effective = aiInstance?.resolveTaskConfig?.(taskId, once)
        || aiInstance?.getEffectiveConfig?.()
        || aiInstance?.cfg
        || {};
    const route = aiInstance?.getTaskRoute?.(taskId) || {};
    const selectable = aiInstance?.listSelectableModels?.(taskId) || [];
    const profileId = String(effective.profileId || route?.primary?.profileId || aiInstance?.cfg?.activeProfileId || '');
    const activeProfile = (aiInstance?.cfg?.profiles || []).find((item) => item && item.id === profileId) || null;
    const rawModel = String(
        effective.model
        || route?.primary?.modelId
        || data?.resolveAdviceTaskModel?.({ taskId })
        || activeProfile?.model
        || aiInstance?.cfg?.model
        || selectable.find(row => row.profileId === profileId)?.modelId
        || ''
    ).trim();
    const modelId = rawModel && rawModel !== '__current__' ? rawModel : '';
    const row = selectable.find(item => item.profileId === profileId && item.modelId === modelId) || {
        profileId, modelId, provider: String(effective.provider || activeProfile?.provider || ''),
        endpointFingerprint: host.aiModelCatalogPure?.endpointFingerprint?.(activeProfile?.baseUrl) || ''
    };
    const cached = (aiInstance?.models || []).find(item => item?.profileId === profileId && item.id === modelId);
    const visual = host.aiModelVisual?.modelBadge?.(row) || {mark:'AI'};
    const fullName = String((!once || cached?.profileId === profileId && (cached.id || cached.modelId) === modelId
        ? cached?.displayName : '') || modelId || '').trim();
    const shortName = fullName
        ? (typeof data?.modelShortName === 'function' ? data.modelShortName(fullName) : (fullName.length > 18 ? `${fullName.slice(0, 16)}…` : fullName))
        : '默认模型';
    const ariaLabel = `切换分析模型：${fullName || '默认模型'}${once ? '（仅本次）' : ''}`;
    const isOverride = Boolean(once || aiInstance?.cfg?.taskRoutes?.[taskId]);
    const label = once ? '仅本次 · ' + shortName : shortName;
    const signature = JSON.stringify([profileId, modelId, visual.icon, visual.mark, visual.pads, visual.mono, label, isOverride]);
    const className = 'v7-coach-model-entry' + (isOverride ? ' is-override' : '');
    if (modelEntry.className !== className) modelEntry.className = className;
    if (modelEntry.hasAttribute('style')) modelEntry.removeAttribute('style');
    modelEntry.setAttribute('aria-label', ariaLabel);
    modelEntry.setAttribute('title', ariaLabel);

    if (modelEntry.dataset?.v7ModelSignature === signature) return;
    if (modelEntry.dataset) modelEntry.dataset.v7ModelSignature = signature;

    const markSpan = doc.createElement('span');
    markSpan.className = 'coModelMark v7-coach-model-mark';
    markSpan.setAttribute('aria-hidden','true');
    if (host.aiModelVisual?.mountModelBadge) host.aiModelVisual.mountModelBadge(markSpan, visual);
    else markSpan.textContent = visual.mark;

    const nameSpan = doc.createElement('span');
    nameSpan.className = 'v7-coach-model-name';
    nameSpan.textContent = label;

    const caretSpan = doc.createElement('span');
    caretSpan.className = 'v7-coach-model-caret';
    caretSpan.setAttribute('aria-hidden', 'true');
    caretSpan.textContent = '⌄';

    modelEntry.replaceChildren(markSpan, nameSpan, caretSpan);
}

function syncCoachReasoningChip(reasoningBtn, doc, data, host) {
    if (!reasoningBtn || typeof doc?.createElement !== 'function') return;
    const aiInstance = host?.ai;
    const taskId = data?.advicePickerTaskId?.() || 'advice.chat';
    const route = aiInstance?.getTaskRoute?.(taskId) || {};
    const temporary = data?.adviceModelDraft?.get?.(taskId) || null;
    const effective = aiInstance?.resolveTaskConfig?.(taskId, temporary) || {};
    const modelId = effective.modelId || effective.model;
    const targetRoute = effective.profileId && modelId
        ? { ...route, primary: { profileId: effective.profileId, modelId } }
        : route;
    const tools = host?.aiTaskSettings;
    const models = aiInstance?.models || [];
    const depth = String(route.reasoningDepth || 'auto');
    const profile = tools?.resolveTargetContext?.(targetRoute, models)?.profile;
    const selected = depth === 'auto' || profile?.options?.some(item => item.value === depth);
    const visual = selected
        ? (host?.aiReasoningPure?.describeReasoningDepth?.(depth, profile) || tools?.reasoningMeta?.(depth, targetRoute, models)
            || { label: '供应商默认', shortLabel: '默认', icon: 'auto_awesome', cssTier: 'auto' })
        : { label: '所选档位未获当前连接确认', shortLabel: '待确认', icon: 'info', cssTier: 'auto' };
    const shortLabel = visual.shortLabel || visual.title || visual.label || '默认';
    const tier = String(visual.cssTier || depth).replace(/[^a-z0-9_-]/gi, '-') || 'auto';
    const nextClass = `v7-coach-reasoning-entry advice-reasoning-chip is-${tier} v7-coach-selected-control`;
    if (reasoningBtn.className !== nextClass) reasoningBtn.className = nextClass;
    reasoningBtn.type = 'button';
    reasoningBtn.removeAttribute('role');
    reasoningBtn.setAttribute('aria-label', `思考强度：${visual.label}`);
    reasoningBtn.setAttribute('title', `思考强度：${visual.label}`);
    reasoningBtn.setAttribute('aria-haspopup', 'dialog');
    reasoningBtn.setAttribute('aria-controls', 'tideCoachReasoning');
    // The composer button can be moved here from the legacy template.
    reasoningBtn.removeAttribute('onclick');

    if (!reasoningBtn.__hasReasoningClick) {
        reasoningBtn.__hasReasoningClick = true;
        reasoningBtn.addEventListener('click', (e) => {
            e.preventDefault();
            requestCoachSheet(reasoningBtn, data, host);
        });
    }

    const sig = `${depth}|${shortLabel}|${visual.icon || 'auto_awesome'}`;
    if (reasoningBtn.dataset?.v7ReasoningSignature === sig) return;
    if (reasoningBtn.dataset) reasoningBtn.dataset.v7ReasoningSignature = sig;
    const iconSpan = doc.createElement('span');
    iconSpan.className = 'material-symbols-rounded';
    iconSpan.textContent = visual.icon || 'auto_awesome';
    const labelSpan = doc.createElement('span');
    labelSpan.className = 'v7-coach-reasoning-label';
    labelSpan.textContent = shortLabel;
    reasoningBtn.replaceChildren(iconSpan, labelSpan);
}

function ensureCoachControls(root, data, tools) {
    const doc = root.ownerDocument;
    const host = doc.defaultView || globalThis;
    let capsule = tools.querySelector('.v7-coach-model-capsule');
    if (!capsule) {
        capsule = doc.createElement('div');
        capsule.className = 'v7-coach-model-capsule';
        tools.append(capsule);
    }

    let modelEntry = capsule.querySelector('.v7-coach-model-entry');
    if (!modelEntry) {
        modelEntry = doc.createElement('button');
        modelEntry.type = 'button';
        modelEntry.className = 'v7-coach-model-entry';
        modelEntry.setAttribute('aria-haspopup', 'dialog');
        modelEntry.setAttribute('aria-controls', 'tideCoachModels');
        modelEntry.addEventListener('click', () => requestCoachSheet(modelEntry, data, host, true));
        capsule.append(modelEntry);
    }
    syncCoachModelEntry(modelEntry, doc, data, host);

    let reasoningBtn = capsule.querySelector('.advice-reasoning-chip');
    if (!reasoningBtn) {
        reasoningBtn = root.querySelector('.advice-composer-stack .advice-reasoning-chip') || doc.createElement('button');
        capsule.append(reasoningBtn);
    }
    syncCoachReasoningChip(reasoningBtn, doc, data, host);
}

function enhanceCoach(root, data) {
    root.classList.add('v7-feature-coach');
    root.dataset.v7Feature = 'ai-coach';
    const tools = tideLayouts.get(root)?.refresh();
    if (!tools) return;
    ensureCoachControls(root, data, tools);
    root.querySelectorAll(COACH_SURFACE_SELECTORS).forEach((element) => element.classList.add('v7-coach-surface'));
    root.querySelectorAll('.advice-bubble.user').forEach((element) => element.classList.add('v7-coach-user-bubble'));
    root.querySelectorAll('.advice-bubble.assistant').forEach((element) => element.classList.add('v7-coach-assistant-bubble'));
    root.querySelectorAll('.advice-composer-stack').forEach((element) => element.classList.add('v7-coach-composer'));
    root.querySelectorAll('.advice-model-chip, .advice-reasoning-chip').forEach((element) => element.classList.add('v7-coach-selected-control'));
    root.querySelectorAll('.advice-quick-prompts, .advice-v6-suggestions').forEach((element) => element.classList.add('v7-coach-suggestion-controls'));
    root.querySelectorAll('.advice-attachment-preview, .advice-model-picker').forEach((element) => element.classList.add('v7-coach-secondary-surface'));
    root.querySelectorAll('.advice-bubble').forEach((bubble) => {
        const actions = bubble.querySelector('.advice-bubble-actions');
        const head = bubble.querySelector('.advice-bubble-head');
        if (!actions || !head || head.querySelector('.v7-coach-action-toggle')) return;
        const toggle = root.ownerDocument.createElement('button');
        toggle.type = 'button';
        toggle.className = 'v7-coach-action-toggle';
        toggle.setAttribute('aria-label', '消息操作');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.textContent = '⋯';
        head.append(toggle);
        if (bubble.matches('.assistant[data-advice-id]')) {
            const evidence = root.ownerDocument.createElement('button');
            evidence.type = 'button';
            evidence.className = 'coHistoryChip';
            evidence.dataset.tcAction = 'message-evidence';
            evidence.textContent = '查看回答详情与快照依据';
            actions.prepend(evidence);
        }
    });
    const attach = root.querySelector('#adviceAttachButton');
    attach?.setAttribute('aria-haspopup', 'dialog');
    attach?.setAttribute('aria-controls', 'tideCoachAttachments');
    attach?.setAttribute('aria-expanded', String(Boolean(root.querySelector('#tideCoachAttachments[open]'))));
    tideReasoning.get(root)?.attachments?.refresh();
}

function unbindCoachScrollRuntime(data, host) {
    const scroll = data?._adviceScrollEl;
    scroll?.removeEventListener?.('scroll', data._adviceOnScroll);
    scroll?.removeEventListener?.('wheel', data._adviceOnUserIntent);
    scroll?.removeEventListener?.('keydown', data._adviceOnUserIntent);
    scroll?.removeEventListener?.('touchstart', data._adviceOnTouchIntent);
    scroll?.removeEventListener?.('touchmove', data._adviceOnTouchIntent);
    scroll?.removeEventListener?.('touchmove', data._adviceOnTopChromeTouchMove);
    data?._adviceGestureEl?.removeEventListener?.('touchstart', data._adviceOnTopChromeTouchStart, true);
    data?._adviceGestureEl?.removeEventListener?.('touchmove', data._adviceOnTopChromeTouchMove, true);
    data?._adviceTopChromeEl?.removeEventListener?.('pointerdown', data._adviceOnTopChromePointerDown);
    data?._adviceTopChromeEl?.removeEventListener?.('click', data._adviceOnTopChromePointerDown);
    data?._adviceTopChromeEl?.removeEventListener?.('wheel', data._adviceOnTopChromeIntent);
    data?._adviceTopChromeEl?.removeEventListener?.('touchstart', data._adviceOnTopChromeIntent);
    data?._adviceTopChromeEl?.removeEventListener?.('touchmove', data._adviceOnTopChromeIntent);
    host.clearTimeout?.(data?._adviceUserScrollIntentTimer);
    if (data?._adviceScrollRaf) (host.cancelAnimationFrame || host.clearTimeout)?.call(host, data._adviceScrollRaf);
    if (!data) return;
    data._adviceScrollEl = null;
    data._adviceGestureEl = null;
    data._adviceTopChromeEl = null;
    data._adviceUserScrollIntentTimer = 0;
    data._adviceScrollRaf = 0;
}

function clearCoachRuntime(data, root, host) {
    data?.captureAdviceDraft?.();
    data?.captureAdviceScroll?.();
    const previews = data?._adviceAttachmentPreviewUrls || {};
    Object.keys(previews).forEach((key) => {
        try { host.URL?.revokeObjectURL?.(previews[key]); } catch {}
    });
    if (data) data._adviceAttachmentPreviewUrls = {};
    unbindCoachScrollRuntime(data, host);
    if (data?._adviceSearchTimer) host.clearTimeout?.(data._adviceSearchTimer);
    if (data) {
        data._adviceSearchTimer = 0;
        data._adviceSearchRequestId = Number(data._adviceSearchRequestId || 0) + 1;
    }
    if (data?._adviceScrollRaf) {
        (host.cancelAnimationFrame || host.clearTimeout)?.call(host, data._adviceScrollRaf);
        data._adviceScrollRaf = 0;
    }
    const renderers = new Set(Object.values(data?._streamRenderers || {}));
    if (data?._activeStreamRenderer) renderers.add(data._activeStreamRenderer);
    renderers.forEach((renderer) => {
        try { renderer?.destroy?.(); } catch {}
    });
    if (data) {
        data._streamRenderers = {};
        data._activeStreamRenderer = null;
    }
    try { data?._adviceVirtualController?.destroy?.(); } catch {}
    if (data) data._adviceVirtualController = null;
    root.querySelectorAll('[data-advice-virtual-list]').forEach((list) => {
        try { list._adviceVirtualController?.destroy?.(); } catch {}
    });
}

export const coachFeature = Object.freeze({
    id: 'ai-coach',
    async mount({ context, scope }) {
        const root = context.document?.getElementById?.('ai-coach');
        if (!root) throw new Error('V7 Coach root missing');
        const host = context.document?.defaultView || globalThis;
        const data = context.legacy?.getData?.() || host.data;
        const reasoning = { scope, close: () => {}, loading: false, attachments: /** @type {{refresh(): void, close(): void}|null|undefined} */ (null), attachLoading: false };
        tideReasoning.set(root, reasoning);
        scope.add(() => { reasoning.close?.(); reasoning.attachments?.close(); tideReasoning.delete(root); });
        const openModel = () => {
            const active = root.ownerDocument.activeElement;
            const target = root.contains(active) ? active : root.querySelector('.v7-coach-model-entry');
            if (!root.classList.contains('active') || !target) return false;
            requestCoachSheet(target, data, host, true);
            return true;
        };
        if (data) {
            const openPromptProfile = () => openTidePromptProfile(root);
            data._tideShowModels = openModel;
            data._tideOpenPromptProfile = openPromptProfile;
            scope.add(() => {
                if (data._tideShowModels === openModel) delete data._tideShowModels;
                if (data._tideOpenPromptProfile === openPromptProfile) delete data._tideOpenPromptProfile;
            });
        }

        root.classList.add('v7-page-shell', 'v7-page-mounted');
        root.dataset.v7Feature = 'ai-coach';
        root.dataset.v7Mounted = 'true';
        if (root.ownerDocument?.createElement) {
            try {
                if (host.getComputedStyle(root).getPropertyValue('--tide-coach-ready').trim() !== '1') {
                    throw new Error('Tide Coach stylesheet missing');
                }
                const { createTideCoachLayout } = await import('./tide-layout.js');
                if (scope.disposed) return;
                const tide = createTideCoachLayout(root, data, scope, host);
                tideLayouts.set(root, tide);
                scope.add(() => { tide.dispose(); tideLayouts.delete(root); });
            } catch (error) {
                if (scope.disposed) return;
                host.errorBus?.report?.('coach.layout', error);
                const status = root.ownerDocument.createElement('p');
                status.setAttribute('role', 'status');
                status.textContent = 'AI 教练界面暂未加载，请刷新后重试。';
                root.querySelector('#aiCoachContent')?.replaceChildren(status);
                return;
            }
        }
        host.advicePanel?.attach?.(data);
        data?.renderAiCoachPage?.();

        let enhanceFrame = 0;
        const requestFrame = host.requestAnimationFrame || ((callback) => host.setTimeout?.(callback, 16));
        const cancelFrame = host.cancelAnimationFrame || host.clearTimeout;
        const scheduleEnhance = () => {
            if (enhanceFrame || scope.disposed) return;
            enhanceFrame = requestFrame.call(host, () => {
                enhanceFrame = 0;
                if (!scope.disposed) enhanceCoach(root, data);
            });
        };

        enhanceCoach(root, data);
        scope.listen(root, 'click', (event) => {
            const toggle = event.target?.closest?.('.v7-coach-action-toggle');
            if (!toggle || !root.contains(toggle)) return;
            const bubble = toggle.closest('.advice-bubble');
            if (!bubble) return;
            const open = !bubble.classList.contains('v7-actions-open');
            root.querySelectorAll('.advice-bubble.v7-actions-open').forEach((item) => {
                if (item === bubble) return;
                item.classList.remove('v7-actions-open');
                item.querySelector('.v7-coach-action-toggle')?.setAttribute('aria-expanded', 'false');
            });
            bubble.classList.toggle('v7-actions-open', open);
            toggle.setAttribute('aria-expanded', String(open));
        });
        const attachTrigger = event => event.target?.closest?.('#adviceAttachButton');
        const stopLegacyAttachment = event => {
            if (attachTrigger(event)) event.stopImmediatePropagation();
        };
        scope.listen(root, 'pointerdown', stopLegacyAttachment, true);
        scope.listen(root, 'pointerup', stopLegacyAttachment, true);
        scope.listen(root, 'click', event => {
            const trigger = attachTrigger(event);
            if (!trigger) return;
            event.stopImmediatePropagation();
            if (reasoning.attachLoading || host.navStack?._suppress) return;
            reasoning.attachLoading = true;
            import('./tide-attachments.js').then(({ openTideAttachments }) => {
                if (!scope.disposed && trigger.isConnected) reasoning.attachments = openTideAttachments(root, data, trigger);
            }).catch(() => {
                if (!scope.disposed) host.toast?.show?.('附件界面未能加载，请重试。', 'error');
            }).finally(() => { reasoning.attachLoading = false; });
        }, true);
        scope.listen(root, 'click', scheduleEnhance);
        scope.listen(root, 'input', scheduleEnhance);
        scope.listen(host, 'advice:render-state', scheduleEnhance);
        scope.listen(host, 'ai:ready', scheduleEnhance);
        scope.listen(host, 'ai:override-change', scheduleEnhance);
        scope.listen(host, 'ai:task-route-change', scheduleEnhance);
        scope.listen(host, 'ai:task-routes-changed', scheduleEnhance);
        scope.listen(host, 'ai:catalog-changed', scheduleEnhance);
        scope.listen(host, 'rehab:model-icon-change', scheduleEnhance);
        const Observer = host.MutationObserver;
        if (Observer) {
            const observer = new Observer(scheduleEnhance);
            scope.observe(observer, root, { childList: true, subtree: true });
        }
        scope.raf(() => {
            if (scope.disposed) return;
            data?.autoResizeAdvicePrompt?.();
            data?.bindAdviceAttachmentControls?.();
            data?.updateAdviceSendState?.();
            data?.refreshAdviceSearchResults?.();
            data?.bindAdviceScrollListener?.();
            data?.restoreAdviceScroll?.();
            enhanceCoach(root, data);
        });
        scope.add(() => {
            if (enhanceFrame) cancelFrame?.call(host, enhanceFrame);
            enhanceFrame = 0;
        });

        return () => {
            clearCoachRuntime(data, root, host);
            root.classList.remove('v7-page-mounted', 'v7-feature-coach');
            root.querySelectorAll('.v7-coach-action-toggle').forEach((element) => element.remove());
            root.querySelectorAll('.advice-bubble.v7-actions-open').forEach((element) => element.classList.remove('v7-actions-open'));
            root.querySelectorAll('.v7-coach-surface, .v7-coach-user-bubble, .v7-coach-assistant-bubble, .v7-coach-composer, .v7-coach-selected-control, .v7-coach-suggestion-controls, .v7-coach-secondary-surface').forEach((element) => {
                element.classList.remove('v7-coach-surface', 'v7-coach-user-bubble', 'v7-coach-assistant-bubble', 'v7-coach-composer', 'v7-coach-selected-control', 'v7-coach-suggestion-controls', 'v7-coach-secondary-surface');
            });
            root.dataset.v7Mounted = 'false';
        };
    },
    update({ context }) {
        const root = context.document?.getElementById?.('ai-coach');
        if (!root) return;
        const host = context.document?.defaultView || globalThis;
        enhanceCoach(root, context.legacy?.getData?.() || host.data);
    }
});
