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

function requestCoachSheet(trigger, data, host, models = false) {
    const root = trigger.closest('#ai-coach');
    const lifecycle = tideReasoning.get(root);
    if (!lifecycle || lifecycle.loading || host.navStack?._suppress) return;
    lifecycle.loading = true;
    const lazy = models ? import('./tide-model-picker.js').then(m => m.openTideModels)
        : import('./tide-reasoning.js').then(m => m.openTideReasoning);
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
    const effective = aiInstance?.resolveTaskConfig?.(taskId)
        || aiInstance?.getEffectiveConfig?.()
        || aiInstance?.cfg
        || {};
    const route = aiInstance?.getTaskRoute?.(taskId) || {};
    const selectable = typeof aiInstance?.listSelectableModels === 'function'
        ? aiInstance.listSelectableModels(taskId)?.[0] || null
        : null;
    const profileId = String(effective.profileId || route?.primary?.profileId || aiInstance?.cfg?.activeProfileId || selectable?.profileId || '');
    const activeProfile = (aiInstance?.cfg?.profiles || []).find((item) => item && item.id === profileId) || null;
    const rawModel = String(
        effective.model
        || route?.primary?.modelId
        || data?.resolveAdviceTaskModel?.({ taskId })
        || activeProfile?.model
        || aiInstance?.cfg?.model
        || selectable?.modelId
        || selectable?.id
        || ''
    ).trim();
    const modelId = rawModel && rawModel !== '__current__' ? rawModel : '';
    const provider = String(effective.provider || activeProfile?.provider || aiInstance?.cfg?.provider || selectable?.provider || 'openai');
    const models = Array.isArray(aiInstance?.models) ? aiInstance.models : [];
    const cached = models.find((item) => item && item.id === modelId && (!profileId || item.profileId === profileId))
        || models.find((item) => item && item.id === modelId)
        || selectable
        || null;
    const visual = data?.adviceModelVisual?.(modelId || cached?.displayName || provider || 'AI', provider, cached?.iconKey || cached?.vendor || '')
        || host?.aiModelVisual?.resolve?.({ modelId: modelId || cached?.displayName || provider || 'AI', provider, iconKey: cached?.iconKey || cached?.vendor || '' })
        || { key: 'ai', label: 'AI', mark: 'AI', iconSrcs: ['assets/model-icons/generic.svg'] };
    const fullName = String(cached?.displayName || modelId || '').trim();
    const shortName = fullName
        ? (typeof data?.modelShortName === 'function' ? data.modelShortName(fullName) : (fullName.length > 18 ? `${fullName.slice(0, 16)}…` : fullName))
        : '默认模型';
    const ariaLabel = `切换分析模型：${fullName || '默认模型'}`;
    const isOverride = Boolean(aiInstance?.cfg?.taskRoutes?.[taskId]);
    const srcs = Array.isArray(visual.iconSrcs) ? visual.iconSrcs.filter(Boolean) : [];
    const signature = `${visual.key || 'ai'}|${srcs.join(',')}|${visual.mark || 'AI'}|${shortName}|${isOverride ? '1' : '0'}`;

    const className = `v7-coach-model-entry advice-model-${visual.key || 'ai'}${isOverride ? ' is-override' : ''}`;
    if (modelEntry.className !== className) modelEntry.className = className;
    const style = data?.adviceModelThemeStyle?.(visual) || '';
    if (style && modelEntry.getAttribute('style') !== style) modelEntry.setAttribute('style', style);
    if (!style && modelEntry.hasAttribute('style')) modelEntry.removeAttribute('style');
    modelEntry.setAttribute('aria-label', ariaLabel);
    modelEntry.setAttribute('title', ariaLabel);

    if (modelEntry.dataset?.v7ModelSignature === signature) return;
    if (modelEntry.dataset) modelEntry.dataset.v7ModelSignature = signature;

    const markSpan = doc.createElement('span');
    markSpan.className = 'advice-model-mark v7-coach-model-mark';
    if (srcs.length) {
        const img = doc.createElement('img');
        img.className = 'advice-model-icon';
        img.alt = '';
        img.src = srcs[0];
        let fallbackIdx = 1;
        img.addEventListener('error', () => {
            if (fallbackIdx < srcs.length) img.src = srcs[fallbackIdx++];
            else markSpan.textContent = visual.mark || 'AI';
        });
        markSpan.append(img);
    } else {
        markSpan.textContent = visual.mark || 'AI';
    }

    const nameSpan = doc.createElement('span');
    nameSpan.className = 'v7-coach-model-name';
    nameSpan.textContent = shortName;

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
    const depth = String(route.reasoningDepth || 'auto');
    const visual = host?.aiTaskSettings?.reasoningMeta?.(depth, route)
        || { value: depth, label: depth === 'off' ? '直接回答' : '自动', shortLabel: depth === 'off' ? '直答' : '自动', icon: depth === 'off' ? 'block' : 'auto_awesome', cssTier: depth === 'off' ? 'off' : 'auto' };
    const shortLabel = depth === 'off' ? '直答' : (visual.shortLabel || visual.title || visual.label || '自动');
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

function ensureCoachPlusMenu(root, data) {
    if (typeof root.querySelector !== 'function') return;
    const composer = root.querySelector('.advice-composer-stack');
    const attachBtn = composer?.querySelector('#adviceAttachButton');
    if (!composer || !attachBtn) return;
    const doc = root.ownerDocument;

    let menu = composer.querySelector('.v7-coach-plus-menu');
    if (!menu) {
        menu = doc.createElement('div');
        menu.className = 'v7-coach-plus-menu hidden';
        menu.setAttribute('role', 'group');
        menu.setAttribute('aria-label', '添加附件');
        menu.id = 'tc-attachments';
        menu.innerHTML = `
            <button type="button" class="v7-coach-menu-item" data-action="image">
                <span class="material-symbols-rounded">photo_camera</span>
                <span>添加图片</span>
            </button>
            <button type="button" class="v7-coach-menu-item" data-action="file">
                <span class="material-symbols-rounded">upload_file</span>
                <span>添加文件</span>
            </button>
        `;
        composer.prepend(menu);
        attachBtn.setAttribute('aria-controls', menu.id);
        attachBtn.setAttribute('aria-expanded', 'false');

        menu.addEventListener('click', (e) => {
            const item = e.target?.closest?.('.v7-coach-menu-item');
            if (!item) return;
            const action = item.dataset.action;
            menu.classList.add('hidden');
            attachBtn.classList.remove('is-open');
            attachBtn.setAttribute('aria-expanded', 'false');
            if (action === 'image') {
                data?.openAdviceImagePicker?.();
            } else if (action === 'file') {
                data?.openAdviceFilePicker?.();
            }
        });
    }

    if (!attachBtn.__hasV7PlusMenuClick) {
        attachBtn.__hasV7PlusMenuClick = true;
        const toggle = (e) => {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            const isOpen = !menu.classList.contains('hidden');
            menu.classList.toggle('hidden', isOpen);
            attachBtn.classList.toggle('is-open', !isOpen);
            attachBtn.setAttribute('aria-expanded', String(!isOpen));
        };
        attachBtn.addEventListener('click', toggle, true);
        attachBtn.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            e.stopImmediatePropagation();
        }, true);
        attachBtn.addEventListener('pointerup', (e) => {
            e.stopPropagation();
            e.stopImmediatePropagation();
        }, true);
    }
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
    ensureCoachPlusMenu(root, data);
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
        const reasoning = { scope, close: () => {}, loading: false };
        tideReasoning.set(root, reasoning);
        scope.add(() => { reasoning.close?.(); tideReasoning.delete(root); });
        const openModel = () => {
            const active = root.ownerDocument.activeElement;
            const target = root.contains(active) ? active : root.querySelector('.v7-coach-model-entry');
            if (!root.classList.contains('active') || !target) return false;
            requestCoachSheet(target, data, host, true);
            return true;
        };
        if (data) {
            data._tideShowModels = openModel;
            scope.add(() => {
                if (data._tideShowModels === openModel) delete data._tideShowModels;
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
        scope.listen(context.document || root.ownerDocument, 'click', (event) => {
            const menu = root.querySelector('.v7-coach-plus-menu:not(.hidden)');
            if (menu) {
                const attachBtn = root.querySelector('#adviceAttachButton');
                if (!menu.contains(event.target) && !attachBtn?.contains(event.target)) {
                    menu.classList.add('hidden');
                    attachBtn?.classList.remove('is-open');
                    attachBtn?.setAttribute('aria-expanded', 'false');
                }
            }
        });
        scope.listen(root, 'keydown', (event) => {
            if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
            const menu = root.querySelector('.v7-coach-plus-menu:not(.hidden)');
            if (!menu) return;
            event.preventDefault();
            menu.classList.add('hidden');
            const attach = root.querySelector('#adviceAttachButton');
            attach?.classList.remove('is-open');
            attach?.setAttribute('aria-expanded', 'false');
            attach?.focus({ preventScroll: true });
        });
        scope.listen(root, 'click', scheduleEnhance);
        scope.listen(root, 'input', scheduleEnhance);
        scope.listen(host, 'advice:render-state', scheduleEnhance);
        scope.listen(host, 'ai:ready', scheduleEnhance);
        scope.listen(host, 'ai:override-change', scheduleEnhance);
        scope.listen(host, 'ai:task-route-change', scheduleEnhance);
        scope.listen(host, 'ai:task-routes-changed', scheduleEnhance);
        scope.listen(host, 'ai:catalog-changed', scheduleEnhance);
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
