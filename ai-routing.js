// @ts-nocheck
(function () {
    // Stream transport and provider-native JSON are optional. Structured
    // task callers continue validating the response against their own schema.
    const TASK_DEFINITIONS = Object.freeze([
        { id: 'advice.chat', label: 'AI 日常建议', group: '建议', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'], localPicker: true },
        { id: 'advice.title', label: '会话自动命名', group: '建议', defaultReasoningDepth: 'low', requiredCapabilities: ['text'] },
        { id: 'advice.vision', label: 'AI 图片问答', group: '建议', defaultReasoningDepth: 'auto', requiredCapabilities: ['vision', 'text'], localPicker: true },
        { id: 'food.text', label: '文字食物解析', group: '饮食', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'] },
        { id: 'food.vision', label: '食物照片识别', group: '饮食', defaultReasoningDepth: 'auto', requiredCapabilities: ['vision', 'text'], localPicker: true },
        { id: 'food.verify', label: '食物营养核实', group: '饮食', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'] },
        { id: 'rehab.weekly', label: '康复周处方解析', group: '康复', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'], localPicker: true },
        { id: 'plan.today', label: '今日训练计划', group: '训练计划', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'], localPicker: true },
        { id: 'plan.week', label: '一周训练计划', group: '训练计划', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'], localPicker: true },
        { id: 'plan.adjust', label: '明日自动调整', group: '训练计划', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'] },
        { id: 'goal.body', label: '减重与增肌方案', group: '健康目标', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'], localPicker: true },
        { id: 'summary.weekly', label: '训练周总结', group: '周期总结', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'] },
        { id: 'summary.monthly', label: '训练月总结', group: '周期总结', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'] },
        { id: 'report.weight.weekly', label: '周体重复盘', group: '周期总结', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'] },
        { id: 'report.weight.monthly', label: '月体重复盘', group: '周期总结', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'] },
        { id: 'insight.quick', label: '今日快速洞察', group: '后台分析', defaultReasoningDepth: 'auto', requiredCapabilities: ['text'] }
    ]);

    function pure() {
        return window.aiRoutingPure || null;
    }

    function normalizeProvider(value = '') {
        return ai.normalizeProvider ? ai.normalizeProvider(value) : (String(value || '').trim() || 'openai');
    }

    function profileForId(profileId = '') {
        return (ai.cfg.profiles || []).find(profile => profile.id === profileId) || null;
    }

    function modelForTarget(profileId = '', modelId = '') {
        return (ai.models || []).find(model =>
            String(model.profileId || '') === String(profileId || '') &&
            String(model.id || '') === String(modelId || '')
        ) || null;
    }

    const supportedProviders = new Set(['openai', 'openai-chat', 'openai-compatible', 'openai-responses', 'claude', 'gemini', 'acp']);
    function protocolSupported(provider) { return supportedProviders.has(normalizeProvider(provider)); }

    function pluginEnabled(provider = '') {
        return ai.isProviderPluginEnabled ? ai.isProviderPluginEnabled(provider) : true;
    }

    function profileUsable(profile) {
        return !!profile && pluginEnabled(profile.provider) && (ai.hasProfileCredentials ? ai.hasProfileCredentials(profile) : !!ai.apiKeyFor?.(profile.id));
    }

    function capabilitiesFor(model, profile) {
        return window.aiModelCatalogPure?.capabilitiesForEndpoint?.(model, profile)
            || model?.capabilities || {};
    }

    function capabilityStateFor(definition, capabilities) {
        const required = Array.isArray(definition?.requiredCapabilities) ? definition.requiredCapabilities : [];
        const reported = pure()?.requiredCapabilityState?.(required, capabilities);
        const status = reported?.status;
        if (status === 'compatible' || status === 'unknown' || status === 'incompatible') {
            return {
                status,
                missing: Array.isArray(reported.missing) ? [...reported.missing] : [],
                incompatible: Array.isArray(reported.incompatible) ? [...reported.incompatible] : []
            };
        }
        const incompatible = required.filter(name => capabilities?.[name] === false);
        const missing = required.filter(name => capabilities?.[name] !== true && capabilities?.[name] !== false);
        return { status: incompatible.length ? 'incompatible' : missing.length ? 'unknown' : 'compatible', missing, incompatible };
    }

    function defaultPrimary() {
        // Default means the explicitly selected profile/model. Never borrow a
        // stale global model ID or another profile's model/capabilities.
        const profile = profileForId(ai.cfg.activeProfileId);
        const modelId = String(profile?.model || '').trim();
        return profile?.id && modelId ? { profileId: profile.id, modelId } : null;
    }

    Object.assign(ai, {
        TASK_DEFINITIONS,

        getTaskDefinitions() {
            return TASK_DEFINITIONS.map(definition => ({ ...definition, requiredCapabilities: [...definition.requiredCapabilities] }));
        },

        getTaskDefinition(taskId = '') {
            return TASK_DEFINITIONS.find(definition => definition.id === taskId) || null;
        },

        getTaskRoute(taskId = '') {
            const helper = pure();
            const definition = this.getTaskDefinition(taskId);
            const fallback = {
                taskId,
                primary: defaultPrimary(),
                reasoningDepth: definition?.defaultReasoningDepth || 'auto',
                fallbackMode: 'manual',
                fallbacks: []
            };
            const storedNetwork = this.cfg.taskRoutes?.[taskId]?.network;
            const resolved = !helper?.resolveTaskRoute ? fallback : helper.resolveTaskRoute({
                taskRegistry: TASK_DEFINITIONS,
                defaultRoute: { primary: defaultPrimary(), reasoningDepth: 'auto', fallbackMode: 'manual', fallbacks: [] },
                taskRoutes: this.cfg.taskRoutes || {}
            }, taskId);
            return storedNetwork != null ? { ...resolved, network: storedNetwork } : resolved;
        },

        async setTaskRoute(taskId = '', route = {}) {
            const definition = this.getTaskDefinition(taskId);
            if (!definition) throw new Error(`未知 AI 功能：${taskId}`);
            const helper = pure();
            const normalized = helper?.normalizeTaskRoute
                ? helper.normalizeTaskRoute(route, { reasoningDepth: definition.defaultReasoningDepth })
                : route;
            // Network is a separate, security-sensitive contract. Keep the legacy
            // route normalizer stable and let the dedicated policy module discard
            // unknown or unsafe fields.
            const sourceNetwork = Object.hasOwn(route, 'network')
                ? route.network : this.cfg.taskRoutes?.[taskId]?.network;
            const network = sourceNetwork != null
                ? window.searchPolicyPure?.normalizeNetworkPolicy?.(sourceNetwork, this.cfg?.networkDefaults || {}) : null;
            if (network) normalized.network = network;
            this.cfg.taskRoutes = { ...(this.cfg.taskRoutes || {}), [taskId]: normalized };
            await this.persist?.();
            this.persistDataDb?.(false);
            try { window.dispatchEvent(new CustomEvent('ai:task-route-change', { detail: { taskId, route: normalized } })); } catch {}
            try { window.dispatchEvent(new CustomEvent('ai:task-routes-changed', { detail: { taskId, route: normalized } })); } catch {}
            return normalized;
        },

        async resetTaskRoute(taskId = '') {
            const routes = { ...(this.cfg.taskRoutes || {}) };
            delete routes[taskId];
            this.cfg.taskRoutes = routes;
            await this.persist?.();
            this.persistDataDb?.(false);
            try { window.dispatchEvent(new CustomEvent('ai:task-route-change', { detail: { taskId, route: null } })); } catch {}
            try { window.dispatchEvent(new CustomEvent('ai:task-routes-changed', { detail: { taskId, route: null } })); } catch {}
            return this.getTaskRoute(taskId);
        },

        listSelectableModels(taskId = '') {
            const definition = this.getTaskDefinition(taskId);
            const rows = [];
            const seen = new Set();
            const add = (profile, modelId, model = null) => {
                if (!profile?.id || !profile.baseUrl || profile.enabled === false || profile.archived === true
                    || !modelId || model?.enabled === false || !protocolSupported(profile.provider) || !profileUsable(profile)) return;
                const capabilities = capabilitiesFor(model, profile);
                const key = `${profile.id}::${modelId}`;
                if (seen.has(key)) return;
                seen.add(key);
                rows.push({
                    key,
                    value: key,
                    profileId: profile.id,
                    profileName: profile.name || profile.id,
                    provider: normalizeProvider(profile.provider),
                    modelId,
                    model: modelId,
                    displayName: model?.displayName || modelId,
                    label: `${profile.name || profile.id} · ${model?.displayName || modelId}`,
                    family: typeof model?.family === 'string' && model.family.trim() ? model.family.trim() : '其他',
                    capabilities,
                    visionInputStatus: window.aiModelCatalogPure?.visionInputStatusForEndpoint?.(model, profile),
                    capabilityState: capabilityStateFor(definition, capabilities),
                    sizeTier: model?.sizeTier || 'unknown',
                    iconKey: model?.iconKey || model?.vendor || '',
                    endpointFingerprint: window.aiModelCatalogPure?.endpointFingerprint?.(profile.baseUrl) || '',
                    canonicalId: window.aiModelCatalogPure?.modelMatchesEndpoint?.(model, profile)
                        ? model?.referenceModel?.canonicalId || '' : ''
                });
            };
            (this.cfg.profiles || []).forEach(profile => {
                (this.models || [])
                    .filter(model => String(model.profileId || '') === String(profile.id))
                    .forEach(model => add(profile, model.id, model));
            });
            return rows;
        },

        resolveTaskConfig(taskId = '', override = null) {
            const definition = this.getTaskDefinition(taskId);
            const helper = pure();
            const route = helper?.resolveTaskRoute
                ? helper.resolveTaskRoute({
                    taskRegistry: TASK_DEFINITIONS,
                    defaultRoute: { primary: defaultPrimary(), reasoningDepth: 'auto', fallbackMode: 'manual', fallbacks: [] },
                    taskRoutes: this.cfg.taskRoutes || {}
                }, taskId, override)
                : { ...this.getTaskRoute(taskId), ...(override || {}) };
            const target = route.primary || defaultPrimary();
            const profile = profileForId(target?.profileId);
            const modelId = target?.modelId || profile?.model || '';
            const model = modelForTarget(profile?.id, modelId);
            const network = this.getTaskNetworkPolicy?.(taskId, route);
            const capabilities = capabilitiesFor(model, profile);
            const capabilityState = capabilityStateFor(definition, capabilities);
            const metadataMatches = window.aiModelCatalogPure?.modelMatchesEndpoint?.(model, profile) !== false;
            const customReasoningOverride = metadataMatches && typeof localStorage !== 'undefined'
                ? (window.aiReasoningPure?.readModelReasoningOverride?.(localStorage, profile?.id, modelId) || null)
                : null;
            const unavailableReason = !profile || !profile.baseUrl ? 'connection'
                : profile.archived === true || profile.enabled === false ? 'connection-disabled'
                : !protocolSupported(profile.provider) ? 'unsupported-provider'
                : !pluginEnabled(profile.provider) ? 'plugin-disabled'
                : !profileUsable(profile) ? 'credentials'
                : !model ? 'model-unavailable' : model.enabled === false ? 'model-disabled'
                : capabilityState.status === 'incompatible' ? 'incompatible' : '';
            return {
                taskId,
                route,
                profileId: profile?.id || '',
                provider: normalizeProvider(profile?.provider || this.cfg.provider || 'openai'),
                model: modelId,
                modelId,
                baseUrl: profile?.baseUrl || '',
                acpCwd: profile?.acpCwd || '',
                extraVisionKeywords: profile?.extraVisionKeywords || this.cfg.extraVisionKeywords || '',
                reasoningDepth: route.reasoningDepth || 'auto',
                capabilities,
                visionInputStatus: window.aiModelCatalogPure?.visionInputStatusForEndpoint?.(model, profile),
                capabilityState,
                unavailableReason,
                customReasoningOverride,
                network,
                enabled: !unavailableReason,
                apiKey: profile?.id ? this.apiKeyFor(profile.id) : ''
            };
        },

        getTaskNetworkPolicy(taskId = '', route = null) {
            const policy = window.searchPolicyPure;
            if (!policy?.normalizeNetworkPolicy) return { mode: 'off', execution: 'native-first', providerIds: [], sourcePolicy: 'official-preferred', fallback: 'local-estimate', allowedDomains: [] };
            // food.verify is an internal second step. It inherits the source task's
            // policy unless an advanced user has explicitly stored an override.
            const sourceId = taskId === 'food.verify' ? 'food.text' : taskId;
            const routes = this.cfg.taskRoutes || {};
            const stored = route?.network ? route : routes[taskId]?.network ? routes[taskId] : routes[sourceId] || {};
            return policy.resolveNetworkPolicy?.(stored || {}, {
                searchProviders: this.cfg?.searchProviders || [],
                networkDefaults: this.cfg?.networkDefaults || {}
            }) || policy.normalizeNetworkPolicy(stored?.network, this.cfg?.networkDefaults || {});
            // food.verify is now a registered internal task; user overrides in taskRoutes['food.verify'] are respected.
        },

        async rememberModelTransport(effective = {}, evidence = {}) {
            if (evidence.text !== true && evidence.streaming !== true && evidence.vision !== true) return false;
            const helper = window.aiModelCatalogPure;
            if (!helper?.withObservedModelTransport || !helper?.endpointFingerprint || !this.commitModelCatalog) return false;
            const profile = profileForId(effective.profileId);
            const modelId = effective.modelId || effective.model;
            const model = profile && modelForTarget(profile.id, modelId);
            if (!model || model.enabled === false || profile.enabled === false || profile.archived === true
                || normalizeProvider(profile.provider) !== effective.provider
                || helper.endpointFingerprint(profile.baseUrl) !== helper.endpointFingerprint(effective.baseUrl)
                || (effective.apiKey !== undefined && this.apiKeyFor?.(profile.id) !== effective.apiKey)) return false;
            const saved = helper.withObservedModelTransport(model, profile, {
                text: evidence.text === true, streaming: evidence.streaming === true, vision: evidence.vision === true
            });
            if (saved === model) return false;
            try { await this.commitModelCatalog(this.models.map(item => item === model ? saved : item), { strict: true }); }
            catch (_) { return false; }
            return true;
        },

        taskUnavailableMessage(effective = {}) {
            return ({
                'runtime-unready': 'AI 模块尚未加载完成，请重试',
                connection: '请先为此功能选择可用的供应商和模型',
                'connection-disabled': '此功能的供应商已停用或归档，请切换连接',
                'plugin-disabled': '所选供应商插件未启用，请检查对应设置',
                'unsupported-provider': '所选供应商接口协议不受支持，请检查连接设置',
                credentials: '所选供应商缺少凭据，请检查对应连接',
                'model-unavailable': '所选模型尚未加入目录或已删除，请刷新模型目录或重新选择',
                'model-disabled': '所选模型已停用，请重新选择',
                incompatible: '所选模型不支持此功能所需的能力'
            })[effective?.unavailableReason] || '此功能尚未配置可用模型，请检查任务模型设置';
        },

        getTaskRequestSequence(taskId = '', override = null) {
            const helper = pure();
            const effective = this.resolveTaskConfig(taskId, override);
            const route = effective.route || {};
            const targets = helper?.buildFallbackSequence ? helper.buildFallbackSequence(route) : [];
            // Capture the route once, including an explicit empty fallback
            // list on retries. Re-resolving candidates must not resurrect
            // stored fallbacks, mode, or the default profile.
            const alternatives = route.primary ? targets.slice(1) : targets;
            return [effective, ...alternatives.map(target => ({
                ...this.resolveTaskConfig(taskId, { ...target, fallbackMode: route.fallbackMode, fallbacks: route.fallbacks || [] }),
                route
            }))];
        },

        getTaskReadiness(taskId = '', override = null) {
            const sequence = this.getTaskRequestSequence(taskId, override);
            const primary = sequence[0] || null;
            const candidate = primary?.enabled === true ? primary
                : primary?.route?.fallbackMode === 'automatic'
                    ? sequence.slice(1).find(item => item.enabled === true) || null : null;
            return {
                ready: !!candidate, primary, candidate,
                reason: candidate ? '' : primary?.unavailableReason || 'connection',
                automaticFallback: !!candidate && candidate !== primary
            };
        }
    });
})();
