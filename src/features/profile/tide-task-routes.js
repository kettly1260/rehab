// Profile task routes, matching profile-ai.js:renderTasks and openTaskDetailSheet.
// The router and policy owners remain the only source of task IDs and saved settings.
export function mountTaskRoutes({ host, content, jump }) {
    const { ai, aiTaskSettings: tools, aiReasoningPure: pure, navStack: nav, document: doc } = host;
    const policy = host.searchSettings.taskPolicy;
    const definitions = ai.getTaskDefinitions();
    const signal = new AbortController();
    /** @type {any[]} */
    const layers = [];
    let group = '', saving = false;
    const node = (tag, cls, ...children) => {
        const item = doc.createElement(tag);
        if (cls) item.className = cls;
        item.append(...children);
        return item;
    };
    const div = (cls, ...children) => node('div', cls, ...children);
    const strong = value => node('strong', '', value);
    const hint = value => node('small', 'secondary', value);
    const actions = (...children) => div('tideActions', ...children);
    const btn = (label, run, cls = 'tideMiniBtn', id = '') => {
        const button = node('button', cls, label);
        button.type = 'button';
        if (id) button.id = id;
        button.onclick = run;
        return button;
    };
    const paths = {
        cpu: 'M7 7h10v10H7ZM9.5 10.5h5v3h-5ZM9 3v4m6-4v4m-6 10v4m6-4v4M3 9h4m-4 6h4m10-6h4m-4 6h4',
        image: 'M4 6q0-2 2-2h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2Zm4.5 3.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3ZM4 17l4.5-4.5 3.5 3.5 3-3 5 5',
        right: 'm9 5 7 7-7 7', down: 'M5 9l7 7 7-7', close: 'M5 5l14 14M5 19 19 5',
        check: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8.5 12.2l2.3 2.3 4.7-4.8'
    };
    function svgIcon(name) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = doc.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        const path = doc.createElementNS(ns, 'path');
        path.setAttribute('d', paths[name]);
        svg.append(path);
        const box = node('i', '', svg);
        box.dataset.icon = name;
        box.setAttribute('aria-hidden', 'true');
        return box;
    }
    const card = (title, sub, ...body) => node('section', 'pfCard',
        div('pfCardHead', div('pfCardTitle', div('pfRowTitleLine', strong(title)), hint(sub))), ...body);
    const tag = (text, tone = '') => node('span', 'pfTagBadge ' + tone, text);
    const fold = (title, ...nodes) => node('details', 'pfFold',
        node('summary', '', node('span', '', title), svgIcon('down')), div('pfFoldBody', ...nodes));
    const field = (name, input) => node('label', 'tideField', node('span', '', name), input);
    /** @param {any} [change] */
    function select(choices, value, change = null) {
        const input = node('select', 'tideSelect');
        for (const [val, label] of choices) {
            const option = node('option', '', label);
            option.value = val;
            input.append(option);
        }
        input.value = value;
        if (change) input.onchange = () => change(input.value);
        return input;
    }
    function options(cls, entries, current, choose) {
        return div(cls, ...entries.map(([key, name]) => {
            const b = btn(name, () => choose(key), cls === 'pfSeg' ? '' : 'tideChip');
            b.setAttribute('aria-pressed', String(current === key));
            return b;
        }));
    }
    function row(title, badges, sub, iconId, tone, status, press, id = '') {
        const b = btn('', press, 'pfListRow', id);
        b.append(node('span', 'pfRowIcon ' + tone, svgIcon(iconId)),
            div('pfRowBody', div('pfRowTitleLine', strong(title), ...badges), node('small', '', sub)),
            div('pfRowEnd', node('span', 'pfStatusText', status), svgIcon('right')));
        return b;
    }

    function sheet(id, title, trigger) {
        const pop = node('dialog', 'pfTaskSheet');
        pop.id = id;
        const label = node('h2', '', title);
        label.id = id + 'Title';
        pop.setAttribute('aria-labelledby', label.id);
        const body = div('pfTaskBody');
        const form = div('tideForm');
        const status = hint('');
        status.setAttribute('role', 'status');
        body.append(status, form);
        const dismiss = () => {
            if (layers.at(-1)?.pop !== pop) return false;
            pop.close();
            pop.remove();
            layers.pop();
            const focus = trigger?.isConnected ? trigger : doc.getElementById(trigger?.id);
            focus?.focus({ preventScroll: true });
            return true;
        };
        const close = () => nav ? nav.requestClose('modal', id) : dismiss();
        const done = btn(svgIcon('close'), close, 'pfTaskClose');
        done.setAttribute('aria-label', '关闭');
        pop.append(div('pfTaskGrip', node('span', '')), div('pfTaskHead', label, done), body);
        pop.oncancel = event => { event.preventDefault(); close(); };
        pop.onclick = event => {
            if (event.target !== pop) return;
            const r = pop.getBoundingClientRect();
            if (event.clientY < r.top || event.clientY > r.bottom || event.clientX < r.left || event.clientX > r.right) close();
        };
        root.append(pop);
        const layer = { pop, form, status, body, close, paint: () => {} };
        layers.push(layer);
        pop.showModal();
        nav?.open('modal', id, dismiss);
        return layer;
    }

    const same = (a, b) => Boolean(a && b && a.profileId === b.profileId && a.modelId === b.modelId);
    const owner = ref => ai.cfg.profiles.find(p => p.id === ref?.profileId);
    const catalog = ref => ai.models.find(m => m.profileId === ref?.profileId && m.id === ref?.modelId);
    const name = ref => catalog(ref)?.displayName || ref?.modelId || '缺失';
    const provider = ref => owner(ref)?.name || ref?.profileId || '无连接';
    const depthName = (route, models) => tools.reasoningMeta(route.reasoningDepth, route, models).label;
    const groupName = def => def.group === '建议' ? 'AI 建议' : def.group;
    function choicesFor(id) {
        const disabled = new Set(ai.models.filter(m => m.enabled === false).map(m => m.profileId + '::' + m.id));
        return ai.listSelectableModels(id).filter(m => owner(m)?.baseUrl && !disabled.has(m.key));
    }
    const explicit = id => Boolean(ai.cfg.taskRoutes?.[id]?.primary);
    const net = id => ai.getTaskNetworkPolicy(id);
    const storedNetwork = id => {
        const routes = ai.cfg.taskRoutes || {};
        return routes[id]?.network || (id === 'food.verify' ? routes['food.text']?.network : null);
    };
    const selectedNetwork = id => host.searchPolicyPure.normalizeNetworkPolicy(storedNetwork(id), ai.cfg.networkDefaults);
    function state(def, models) {
        const route = ai.getTaskRoute(def.id);
        const primary = route.primary;
        const model = models.find(m => same(primary, m));
        const cap = model && host.aiRoutingPure?.requiredCapabilityState(def.requiredCapabilities, model.capabilities);
        const [badge, tone, reason] = !model ? ['模型不可用', 'danger',
            !primary ? '尚未选择模型' : !owner(primary) ? '供应商已删除'
                : owner(primary).archived ? '供应商已归档' : owner(primary).enabled === false ? '供应商已禁用'
                    : !catalog(primary) ? '模型已删除或尚未添加' : '模型已禁用或连接未就绪']
            : cap?.status === 'incompatible' ? ['能力不兼容', 'danger', '缺少所需能力：' + cap.incompatible.join('、')]
                : cap?.status !== 'compatible' ? ['能力待确认', 'warn', '模型尚未声明全部所需能力']
                    : [explicit(def.id) ? '独立配置' : '继承默认', explicit(def.id) ? 'accent' : '', '能力完全匹配'];
        return { route, primary, badge, tone, reason };
    }
    const root = div('pfSectionGroup');
    root.dataset.profileTaskRoutes = '';
    const activeName = strong('');
    const count = hint('');
    const change = btn('更改全局默认模型', e => picker(e.currentTarget, null, false), 'tideMiniBtn solid', 'pfChangeGlobalDefaultBtn');
    const overview = card('全局默认模型',
        '所有“继承全局默认”的功能任务会自动使用此模型；已独立配置的任务保持独立', activeName, count, change);
    const list = div('pfList');
    list.id = 'pfTaskList';
    const filters = ['', ...new Set(definitions.map(groupName))];
    const chips = options('tideChips scroll', filters.map(key => [key, key || '全部 ' + definitions.length + ' 项']), group, selected => {
        group = selected;
        [...chips.children].forEach((item, i) => item.setAttribute('aria-pressed', String(filters[i] === group)));
        refresh();
    });
    const timeout = node('input', 'tideInput');
    Object.assign(timeout, { type: 'number', id: 'aiRequestTimeoutSeconds', min: '30', max: '900', step: '30' });
    const status = hint('');
    status.setAttribute('role', 'status');
    timeout.onchange = () => save(() => ai.setRequestTimeoutSeconds(timeout.value));
    root.append(overview, chips, card('功能模型与 ' + definitions.length + ' 项任务路由',
        '点击任意任务配置主模型、备用模型、回退策略、动态推理深度与联网策略', list),
    fold('AI 请求超时与路由说明', field('AI 请求超时（秒）', timeout),
        hint('默认 300 秒。流式回复有新内容时会重置计时。更改路由不会改写历史回答的模型身份。'),
        btn('刷新功能模型列表', () => refresh()), status));
    content.replaceChildren(root);

    function defaultRef() {
        const p = ai.findProfile(ai.cfg.activeProfileId) || ai.cfg.profiles.find(item =>
            item.enabled !== false && !item.archived && ai.isProviderPluginEnabled(item.provider));
        const modelId = p?.model || ai.cfg.model;
        return p && modelId ? { profileId: p.id, modelId } : null;
    }
    function refresh() {
        if (!root.isConnected || signal.signal.aborted) return;
        const ref = defaultRef();
        activeName.textContent = ref ? name(ref) + ' · ' + provider(ref) : '未配置默认模型';
        count.textContent = '当前共有 ' + definitions.filter(d => explicit(d.id)).length + ' / ' + definitions.length + ' 项任务独立覆盖，其余均继承全局默认';
        if (doc.activeElement !== timeout) timeout.value = String(Math.round(ai.normalizeRequestTimeoutMs(ai.cfg.requestTimeoutMs) / 1000));
        const focus = list.contains(doc.activeElement) && doc.activeElement.id;
        const models = choicesFor('');
        list.replaceChildren(...definitions.filter(d => !group || groupName(d) === group).map(def => {
            const { route, primary, badge, tone } = state(def, models);
            const badges = [tag(badge, tone)];
            if (route.fallbacks.length) badges.push(tag('备用 ' + route.fallbacks.length, 'ok'));
            const mode = net(def.id).mode;
            return row(def.label, badges, groupName(def) + ' · ' + name(primary) + '（' + provider(primary) +
                '） · 推理：' + depthName(route, models), def.requiredCapabilities.includes('vision') ? 'image' : 'cpu',
            tone, mode === 'off' ? '不联网' : mode === 'required' ? '必核实' : '按需联网',
            event => openDetail(event.currentTarget, def), 'pfTaskRow_' + def.id);
        }));
        if (focus) doc.getElementById(focus)?.focus({ preventScroll: true });
    }

    async function save(run, after = () => {}) {
        if (saving || !root.isConnected) return;
        const current = layers.at(-1);
        const target = current?.status || status;
        target.textContent = '';
        saving = true;
        root.setAttribute('aria-busy', 'true');
        try {
            await run();
            if (!root.isConnected || signal.signal.aborted) return;
            refresh();
            if (current === layers.at(-1)) after();
        } catch {
            target.textContent = '未能保存设置，请重试。';
        } finally {
            saving = false;
            root.removeAttribute('aria-busy');
        }
    }
    function write(def, patch, next) {
        const id = def.id;
        const network = selectedNetwork(id);
        return save(async () => {
            // A resolved route includes the current global model. Only copy stored
            // overrides so adjusting another control cannot turn that into a fixed model.
            const update = { ...ai.cfg.taskRoutes?.[id], ...patch };
            const saved = await ai.setTaskRoute(id, update);
            host.dispatchEvent(new host.CustomEvent('ai:task-route-changed', { detail: { taskId: id, route: saved } }));
            if (patch.network && policy.shouldShowOnboarding(network.mode, patch.network.mode, policy.onboardingSeen(id))) {
                policy.markOnboardingSeen(id);
            }
        }, next);
    }

    function picker(trigger, def, fallback, repaint = () => {}) {
        const id = def?.id || '';
        const layer = sheet('pfTaskPicker', def ? '为 ' + def.label + ' 选择' + (fallback ? '备用模型' : '主模型') : '选择全局默认模型', trigger);
        const { form, status, close } = layer;
        const route = def && ai.getTaskRoute(id);
        const current = def ? (fallback ? route.fallbacks[0] : route.primary) : defaultRef();
        const finish = () => { close(); repaint(); };
        const choices = choicesFor(id);
        if (fallback && current) form.append(btn('移除备用模型', () =>
            write(def, { fallbacks: [], fallbackMode: 'manual' }, finish)));
        if (!choices.length) {
            form.append(hint('暂无可用模型，请先添加供应商并启用模型。'),
                btn('管理供应商', () => navigate('ai-providers'), 'tideMiniBtn solid'));
            return;
        }
        const items = div('pfList');
        const filter = node('input', 'tideInput');
        filter.type = 'search';
        filter.placeholder = '搜索模型或供应商';
        filter.setAttribute('aria-label', filter.placeholder);
        if (choices.length > 8) form.append(filter);
        if (def?.requiredCapabilities.includes('vision')) form.append(hint('图片任务不能选择明确不支持视觉能力的模型。'));
        form.append(items);
        const favorites = tools.favoriteKeys();
        const recent = tools.recentKeysForTask(id);
        const rank = m => favorites.has(m.key) ? 0 : recent.includes(m.key) ? 1 + recent.indexOf(m.key) : 5;
        for (const model of choices.sort((a, b) => rank(a) - rank(b))) {
            const chosen = same(model, current);
            const vision = model.capabilities?.vision;
            const badges = [tag(model.profileName), tag(vision === true ? '支持视觉' : vision === false ? '仅文本' : '视觉待确认')];
            const pick = row(model.displayName, badges, model.modelId, chosen ? 'check' : 'cpu',
                chosen ? 'ok' : '', chosen ? '当前' : '', () => {
                    const live = choicesFor(id).find(m => same(m, model));
                    if (!live) { status.textContent = '模型已不可用，请重新选择。'; return; }
                    if (def?.requiredCapabilities.includes('vision') && live.capabilities?.vision === false) {
                        status.textContent = '图片任务不能使用此纯文本模型。'; return;
                    }
                    if (live.capabilityState.status === 'incompatible') {
                        status.textContent = '此模型不支持：' + live.capabilityState.incompatible.join('、') + '。';
                        return;
                    }
                    const { profileId, modelId } = live;
                    const ref = { profileId, modelId };
                    if (!def) {
                        save(() => ai.selectModel(modelId, live.provider, profileId), finish);
                        return;
                    }
                    const latest = ai.getTaskRoute(id);
                    if (same(fallback ? latest.primary : latest.fallbacks[0], ref)) {
                        status.textContent = '主模型和备用模型不能相同。'; return;
                    }
                    write(def, fallback ? { fallbacks: [ref, ...latest.fallbacks.slice(1)] } : { primary: ref },
                        () => { tools.rememberRecent(id, ref); finish(); });
                });
            const star = btn('', () => { tools.toggleFavorite(model); updateStar(tools.favoriteKeys().has(model.key)); }, 'pfTaskStar');
            const updateStar = on => {
                star.textContent = on ? '★' : '☆';
                star.setAttribute('aria-pressed', String(on));
                star.setAttribute('aria-label', (on ? '取消收藏' : '收藏') + '：' + model.displayName);
            };
            updateStar(favorites.has(model.key));
            items.append(div('pfTaskChoice', pick, star));
        }
        filter.oninput = () => {
            for (const item of items.children) item.hidden = !item.textContent.toLowerCase().includes(filter.value.trim().toLowerCase());
            status.textContent = items.querySelector(':not([hidden]).pfTaskChoice') ? '' : '没有匹配的模型。';
        };
    }

    function navigate(id) {
        if (saving) return;
        const first = layers[0];
        if (!first) return;
        const done = () => {
            if (root.isConnected && !signal.signal.aborted) jump(id);
        };
        const index = nav?.find('modal', first.pop.id);
        if (index > 0 && nav.top()?.id === layers.at(-1).pop.id) {
            host.addEventListener('popstate', done, { once: true, signal: signal.signal });
            nav.close('modal', first.pop.id, () => {
                while (layers.length) {
                    const pop = layers.pop().pop;
                    pop.close();
                    pop.remove();
                }
                return true;
            });
        } else if (!nav) {
            while (layers.length) layers.at(-1).close();
            done();
        }
    }

    function openDetail(trigger, def) {
        const layer = sheet('pfTaskDetail', '任务路由详情：' + def.label, trigger);
        const { form, body } = layer;
        const id = def.id;
        const update = patch => write(def, patch, paint);
        function paint() {
            if (!form.isConnected) return;
            const y = body.scrollTop;
            const open = [...form.querySelectorAll('details')].map(el => el.open);
            const active = doc.activeElement;
            const controls = 'button,input,select,textarea,summary';
            const focused = Array.from(form.querySelectorAll(controls)).indexOf(active);
            const models = choicesFor(id);
            const { route, primary, tone, reason } = state(def, models);
            const backup = route.fallbacks[0];
            const source = '来源：' + (explicit(id) ? '独立覆盖配置' : '继承全局默认');
            const top = div('pfCard ' + (tone === 'danger' ? tone : 'inset'), strong(def.label),
                hint(source + ' · 主模型：' + name(primary) + '（' + provider(primary) + '）'), hint(reason),
                fold('查看技术标识（任务 ID 与模型联合身份）',
                    hint('任务 ID：' + id + ' · 所需能力：' + def.requiredCapabilities.join(', ')),
                    hint('联合身份：' + (primary ? primary.profileId + '::' + primary.modelId : '无'))));
            const main = actions(btn('更换主模型（独立覆盖）', e => picker(e.currentTarget, def, false, paint),
                'tideMiniBtn accent', 'pfTaskPickPrimaryBtn'));
            if (explicit(id)) main.append(btn('恢复继承全局默认', () =>
                update({ primary: null }), 'tideMiniBtn', 'pfTaskResetInheritBtn'));
            const mode = options('pfSeg', [['manual', '手动确认重试'], ['automatic', '自动回退']],
                route.fallbackMode, fallbackMode => update({ fallbackMode }));
            mode.lastElementChild.disabled = !backup;
            const second = div('pfCard inset', strong('备用模型与回退策略'), mode,
                btn(backup ? '更换备用：' + name(backup) + ' (' + provider(backup) + ')' : '设置备用模型',
                    e => picker(e.currentTarget, def, true, paint), 'tideMiniBtn', 'pfTaskPickFallbackBtn'));
            if (route.fallbacks.length > 1) second.append(hint('后续备用：' + route.fallbacks.slice(1).map(name).join(' → ')));
            form.replaceChildren(top, main, second, reasoning(route, models, update, paint),
                network(def, primary, update, paint));
            form.querySelectorAll('details').forEach((el, i) => { el.open = !!open[i]; });
            if (focused >= 0) form.querySelectorAll(controls)[focused]?.focus({ preventScroll: true });
            body.scrollTop = y;
        }
        layer.paint = paint;
        paint();
    }
    function reasoning(route, models, update, paint) {
        const { profileId, modelId, profile, customOverride } = tools.resolveTargetContext(route, models);
        const depths = profile.options.map(o => [o.value, o.label]);
        const chips = options('tideChips', depths, route.reasoningDepth, reasoningDepth => update({ reasoningDepth }));
        const box = div('pfCard inset', strong('推理档位设置'), chips);
        if (!depths.some(([key]) => key === route.reasoningDepth)) {
            box.append(hint('旧档位「' + depthName(route, models) + '」在此连接未确认，请改用供应商默认。'));
        } else if (depths.length <= 1) {
            box.append(hint('此连接只开放供应商默认设置。'));
        }
        const details = fold('高级协议诊断（正常使用无需配置）',
            hint(profile.sourceLabel + ' · ' + profile.paramStyle));
        if (modelId && profileId) {
            const styles = select([...tools.PARAM_STYLE_OPTIONS, ['acp', 'ACP']], customOverride?.paramStyle || 'auto');
            const levels = node('input', 'tideInput');
            levels.placeholder = 'minimal, low, medium, high';
            levels.value = pure.formatCustomLevelsInput(customOverride?.levels);
            const override = value => {
                pure.writeModelReasoningOverride(null, profileId, modelId, value);
                refresh();
                paint();
            };
            details.lastElementChild.append(field('参数协议', styles), field('此模型可用档位（逗号分隔）', levels),
                actions(btn('恢复默认', () => override(null)), btn('保存覆盖', () =>
                    override({ paramStyle: styles.value, levels: levels.value }), 'tideMiniBtn accent')));
        }
        box.append(details);
        return box;
    }
    function network(def, primary, update, paint) {
        const id = def.id;
        const current = selectedNetwork(id);
        // Keep task-local preferences, not the effective whitelist inherited from global rules.
        const saveNet = patch => update({ network: { ...storedNetwork(id), ...patch } });
        const control = (key, label, entries) => field(label, select(entries, current[key], value => saveNet({ [key]: value })));
        const box = div('pfCard inset', strong('任务联网策略'), div('pfGrid2',
            control('mode', '任务联网开关', [['off', '不联网'], ['auto', '需要时联网'], ['required', '必须先联网核实']]),
            control('execution', '执行顺序', [['native-first', '模型原生优先'], ['native-only', '仅模型原生'],
                ['external-first', '外部搜索服务优先'], ['external-only', '仅外部搜索服务']])));
        const p = owner(primary);
        const capabilities = host.aiModelCatalogPure?.capabilitiesForEndpoint?.(catalog(primary), p) || {};
        const native = host.searchRegistry?.nativeCapabilityState({
            provider: p?.provider, baseUrl: p?.baseUrl, capabilities, network: net(id)
        });
        box.append(hint(native?.reason || '尚未确认原生联网能力。'), hint(policy.privacyCopy(id)));
        const tips = actions();
        for (const title of native?.actions || []) {
            const run = title.includes('外部服务优先') ? () => saveNet({ execution: 'external-first' })
                : title.includes('移除') ? () => saveNet({ allowedDomains: [] })
                    : title.includes('配置外部') ? () => navigate('ai-search')
                        : e => picker(e.currentTarget, def, false, paint);
            tips.append(btn(title, run));
        }
        const fallback = current.mode === 'required' ? hint('必须联网时，没有可核验来源就停止并提示失败。')
            : control('fallback', '不可用时', [['local-estimate', '保留本地估算'], ['ask-user', '要求补充信息'], ['fail', '停止并提示失败']]);
        const more = fold('高级选项', control('sourcePolicy', '来源策略', policy.sourcePolicyChoices(id)), fallback, strong('外部服务顺序'));
        const providers = host.searchStore?.getProviderChoices?.() || host.searchStore?.getProviders?.() || [];
        const ids = current.providerIds;
        const all = new Set([...ids, ...providers.map(p => p.id)]);
        const body = more.lastElementChild;
        if (!all.size) body.append(hint('尚未配置外部搜索服务'));
        for (const key of all) {
            const item = providers.find(p => p.id === key);
            const i = ids.indexOf(key);
            const check = node('input', '');
            check.type = 'checkbox';
            check.checked = i >= 0;
            const unavailable = !item ? '已删除' : item.archived ? '已归档' : item.enabled === false ? '已禁用'
                : item.available === false ? item.unavailableReason || '不可用' : '';
            check.disabled = i < 0 && !!unavailable;
            check.onchange = () => saveNet({ providerIds: policy.updateProviderSelection(ids, key, check.checked) });
            const line = actions(node('label', 'tideCheck', check,
                (i >= 0 ? i + 1 + '. ' : '') + (item?.name || key) + (unavailable ? ' · ' + unavailable : '')));
            if (i >= 0) for (const step of [-1, 1]) {
                const b = btn(step < 0 ? '上移' : '下移', () =>
                    saveNet({ providerIds: policy.moveProviderSelection(ids, key, step) }));
                b.disabled = i + step < 0 || i + step === ids.length;
                line.append(b);
            }
            body.append(line);
        }
        const domains = node('textarea', 'tideTextarea');
        domains.rows = 3;
        domains.placeholder = 'example.com，一行一个；最多 20 项';
        domains.value = current.allowedDomains.join('\n');
        domains.onchange = () => saveNet({ allowedDomains: domains.value.split(/[,，\s]+/).filter(Boolean) });
        body.append(field('任务域名白名单（只会收紧全局规则）', domains), btn('配置外部搜索服务', () => navigate('ai-search')));
        if (tips.childElementCount) box.append(tips);
        box.append(more);
        return box;
    }

    for (const event of ['ai:catalog-changed', 'ai:task-routes-changed', 'ai:ready', 'acp:remote-state', 'rehab:local-search-changed']) {
        host.addEventListener(event, () => {
            if (!saving) {
                refresh();
                layers[0]?.paint?.();
            }
        }, { signal: signal.signal });
    }
    refresh();
    return () => {
        signal.abort();
        for (const { pop } of layers.reverse()) {
            const active = nav?.top?.();
            if (active?.type === 'modal' && active?.id === pop.id) nav.popType('modal', pop.id);
            pop.close();
            pop.remove();
        }
        layers.length = 0;
    };
}
