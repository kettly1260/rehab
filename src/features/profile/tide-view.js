import { PROFILE_ENTRIES, PROFILE_GROUPS, profileIdentity, searchProfileSettings, sectionForLegacy } from './tide-catalog.js';
import { profilePanels } from './tide-panels.js';
import { resolveProfileView } from './tide-route.js';

const LIBRARY = {
    actions: ['actions', '动作库'],
    'prescription-actions': ['prescriptionActions', '康复处方动作'],
    routines: ['routines', '训练方案'],
    equipment: ['', '器材']
};
const CONTENT = { 'prescription-actions': { title: '康复处方动作库', caption: '处方剂量、训练记录与真实动作关联',
    route: 'library', groupKey: 'B', group: PROFILE_ENTRIES.get('actions')?.group } };
const NATIVE_SETTINGS = 'routine';

export function createTideProfile(page, surface, context, scope, drafts) {
    const doc = page.ownerDocument;
    const host = doc.defaultView;
    const data = () => context.legacy?.getData?.() || context.data;
    const nav = host.navStack;
    /** @template {keyof HTMLElementTagNameMap} Tag @param {Tag} tag */
    const node = (tag, key = '', value = '') => {
        const el = doc.createElement(tag);
        if (key) el.className = 'tide-profile-' + key;
        if (value !== '') el.textContent = String(value);
        return el;
    };
    const icon = (glyph, role = 'glyph') => {
        const strokes = {
            layers: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5',
            info: 'M12 7.8h.01M12 11v5m0 5a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z'
        };
        if (strokes[glyph]) {
            const ns = 'http://www.w3.org/2000/svg';
            const svg = doc.createElementNS(ns, 'svg');
            const path = doc.createElementNS(ns, 'path');
            for (const [attr, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
                'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(attr, value);
            path.setAttribute('d', strokes[glyph]);
            svg.append(path);
            return svg;
        }
        const el = node('span', role, glyph);
        el.classList.add('material-symbols-rounded');
        el.setAttribute('aria-hidden', 'true');
        return el;
    };
    const button = (key, click, ...items) => {
        const el = node('button', key);
        el.type = 'button';
        el.append(...items);
        el.addEventListener('click', click);
        return el;
    };
    const labelled = (el, text) => { el.setAttribute('aria-label', text); return el; };
    const focus = el => el?.focus?.({ preventScroll: true });

    const shell = node('div', 'shell');
    const pane = labelled(node('section', 'pane'), '个人档案与设置');
    const rail = labelled(node('aside', 'rail'), '档案和设置');
    const contextRail = labelled(node('aside', 'context'), '当前语境');
    const head = node('header', 'header');
    const headRow = node('div', 'head-row');
    const title = node('h1', 'title', '我的');
    title.tabIndex = -1;
    title.id = 'profileTideTitle';
    const subtitle = node('p', 'subtitle', '个人健康档案与设置中心');
    const headCopy = node('div', 'head-copy');
    headCopy.append(title, subtitle);
    const back = labelled(button('icon-button', goHome, icon('arrow_back')), '返回我的');
    const searchToggle = labelled(button('icon-button', () => setSearch(!searchOpen, true), icon('search'), node('span', 'button-text', '搜设置')), '搜索设置');
    searchToggle.dataset.profileSearch = 'true';
    searchToggle.setAttribute('aria-expanded', 'false');
    const headActions = node('div', 'head-actions');
    const contextCard = labelled(node('section', 'context-popover'), '当前语境与边界');
    contextCard.hidden = true;
    const peek = (label, glyph, facts) => {
        const trigger = labelled(button('icon-button', () => {
            const open = trigger.getAttribute('aria-expanded') !== 'true';
            hidePeek();
            if (!open) return;
            const model = profileIdentity(data(), host);
            contextCard.replaceChildren(node('h2', '', label), panels.chips(facts(model)));
            trigger.setAttribute('aria-expanded', 'true');
            contextCard.hidden = false;
        }, icon(glyph), ...(glyph === 'layers' ? [node('span', 'button-text', '配置快照')] : [])), label);
        trigger.setAttribute('aria-expanded', 'false');
        return trigger;
    };
    const snapshot = peek('训练计划配置快照', 'layers', model => [
        ['训练目标', model.goalLabel], ['康复处方', model.rxVersion || '尚未录入'], ['启用目标', model.goalCount]
    ]);
    const info = peek('当前语境与边界', 'info', model => [
        ['当前位置', title.textContent], ['外观', model.themeMode], ['数据归属', model.syncLabel]
    ]);
    function hidePeek() {
        contextCard.hidden = true;
        snapshot.setAttribute('aria-expanded', 'false');
        info.setAttribute('aria-expanded', 'false');
    }
    headActions.append(searchToggle, snapshot, info);
    headRow.append(back, headCopy, headActions);
    const searchSlot = node('div', 'search-slot');
    const form = labelled(node('form', 'search'), '搜索设置');
    const input = labelled(node('input'), '搜索设置');
    input.type = 'search';
    input.maxLength = 100;
    input.placeholder = '搜索设置或关键词';
    input.autocomplete = 'off';
    form.append(icon('search'), input);
    const suggestions = labelled(node('section', 'results'), '设置搜索结果');
    const libraryTabs = labelled(node('nav', 'library-tabs'), '训练资源分类');
    const body = node('section', 'content');
    body.setAttribute('aria-labelledby', title.id);
    const isCurrent = () => !scope.disposed && page.classList.contains('active');
    const panels = profilePanels({ data, host, doc, content: body, elements: { node, icon, button }, jump, isCurrent });
    const medium = host.matchMedia('(min-width: 861px)');
    const wide = host.matchMedia('(min-width: 1121px)');
    const categoryKey = 'rehab.profile.category';
    let category = 'A';
    try {
        const last = host.sessionStorage.getItem(categoryKey);
        // An empty stored value means all categories were explicitly collapsed.
        if (last === '' || PROFILE_GROUPS.some(group => group.key === last)) category = last;
    } catch {}
    let homeStatuses = {};
    const railNav = labelled(node('nav', 'rail-nav'), '设置目录');
    const railHome = button('rail-link', goHome, icon('today'), '我的总览');
    const railSummary = node('div', 'rail-summary');
    railNav.append(railHome);
    const categories = labelled(node('section', 'categories'), '我的设置分类');
    const categoryPanes = PROFILE_GROUPS.map(group => {
        const heading = node('h2', 'category-heading');
        const trigger = button('category-trigger', () => selectCategory(group.key), group.title, icon('expand_more', 'category-chevron'));
        trigger.id = 'profileCategory' + group.key;
        trigger.dataset.profileCategory = group.key;
        const panel = node('div', 'category-content');
        panel.id = 'profileCategoryPanel' + group.key;
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-labelledby', trigger.id);
        trigger.setAttribute('aria-controls', panel.id);
        heading.append(trigger);
        categories.append(heading, panel);
        return { group, trigger, panel };
    });
    let section = '';
    let target = '';
    let previousRouteKey = '';
    let selectionTrigger = '';
    let previousHomeScroll = 0;
    let homeQuery = null;
    let shownQuery = null;
    let searchOpen = false;
    let syncDirty = false;
    let leaveApproved = false;
    const guardedBack = new WeakSet();
    let savedSignature = '';
    let lastContextSignature = '';
    let painting = false;
    let scheduled = false;

    function jump(id, from = 'entry') {
        const item = PROFILE_ENTRIES.get(id) || CONTENT[id];
        if (!item) return false;
        if (id === section) {
            if (input.value || searchOpen) {
                setSearch(false);
                focus(title);
            }
            return true;
        }
        if (!allowNavigation()) return false;
        const current = data();
        if (!current) return false;
        if (section === 'home') {
            previousHomeScroll = page.scrollTop;
            selectionTrigger = '[data-profile-' + from + '="' + id + '"]';
            homeQuery = searchOpen || input.value ? input.value : null;
        }
        setSearch(false);
        const route = resolveProfileView(current);
        const library = LIBRARY[id]?.[0];
        target = id;
        if (item.route === 'home') {
            if (route !== 'home') {
                // Keep the legacy URL in step with local Profile panels.
                current.setRoutineView?.('home');
            }
            nav?.open?.('subtab', NATIVE_SETTINGS, closeHomeLocal);
        } else if (library && (current.getLibraryPreference?.('libraryView') ?? current.db?.libraryView) !== library) {
            current.setLibraryView?.(library);
        } else if (route !== item.route) {
            current.setRoutineView?.(item.route);
        }
        render();
        focus(title);
        return section === id;
    }

    function allowNavigation() {
        if (syncDirty) return host.confirm('同步设置尚未保存。放弃更改并离开？');
        return !body.querySelector('[data-tide-dirty="true"]') || host.confirm('此页有未保存更改。放弃并离开？');
    }

    function guardSyncBack() {
        const active = nav?.top?.();
        if (active?.type !== 'subtab' || active.id !== NATIVE_SETTINGS || guardedBack.has(active.close)) return;
        const original = active.close;
        const guarded = () => {
            if (!leaveApproved && !allowNavigation()) return false;
            return original();
        };
        guardedBack.add(guarded);
        nav?.open?.('subtab', NATIVE_SETTINGS, guarded);
    }

    function closeHomeLocal() {
        target = 'home';
        render();
        return true;
    }

    function goHome() {
        if (!allowNavigation()) return;
        if (input.value || searchOpen) setSearch(false);
        leaveApproved = true;
        try {
            if (resolveProfileView(data()) !== 'home') data()?.backToProfileHome?.();
            else if (!nav?.requestClose?.('subtab', NATIVE_SETTINGS)) closeHomeLocal();
        } finally { leaveApproved = false; }
    }

    function setSearch(open, triggered = false) {
        if (open) hidePeek();
        searchOpen = open;
        searchSlot.hidden = medium.matches || !open;
        searchToggle.setAttribute('aria-expanded', String(open));
        if (!open) {
            input.value = '';
            paintSearch();
        }
        if (triggered) focus(open ? input : searchToggle);
    }

    function paintSearch() {
        const query = input.value.trim();
        suggestions.hidden = !query;
        body.hidden = Boolean(query);
        libraryTabs.hidden = body.hidden || !libraryTabs.childElementCount;
        if (query === shownQuery) return;
        shownQuery = query;
        if (!query) return suggestions.replaceChildren();
        const matches = searchProfileSettings(query);
        const summary = node('p', 'result-caption', matches.length ? '找到 ' + matches.length + ' 项设置' : '没有匹配的设置，试试「动作」「备份」或「WebDAV」。');
        summary.setAttribute('role', 'status');
        suggestions.replaceChildren(summary, ...matches.map(item => {
            const result = panels.menu(item.title, item.icon,
                () => jump(item.id, 'result'), item.group + ' · ' + item.caption);
            result.dataset.profileResult = item.id;
            return result;
        }));
    }

    function identity(model) {
        const card = node('section', 'identity');
        const row = node('div', 'identity-row');
        const avatar = node('span', 'avatar', model.initial);
        avatar.setAttribute('aria-hidden', 'true');
        const copy = node('div', 'identity-copy');
        copy.append(node('h2', '', model.name), node('p', '', model.goalLabel));
        const edit = button('action', () => jump('health-profile', 'edit'), icon('edit'), '编辑档案');
        edit.dataset.profileEdit = 'health-profile';
        edit.setAttribute('aria-label', '编辑健康档案');
        row.append(avatar, copy, edit);
        const vitals = [];
        if (model.weightLabel) vitals.push(['最近体重', model.weightLabel, model.weightDate]);
        if (model.heightLabel) vitals.push(['身高', model.heightLabel]);
        if (model.bmi) vitals.push(['BMI', model.bmi]);
        if (!vitals.length) vitals.push(['身体指标', '暂无测量']);
        if (model.rx) vitals.push(['处方', model.rxVersion || model.week]);
        card.append(row, panels.chips(vitals));
        return card;
    }

    function statusLabels(model) {
        const count = (value, suffix, empty = '') => value ? value + suffix : empty;
        return {
            'health-profile': [count(model.conditions.length, ' 状况'), count(model.exams.length, ' 检查')].filter(Boolean).join(' · ') || '档案',
            goals: count(model.goalCount, ' 项启用'),
            prescriptions: model.rx ? (model.rxVersion || '已录入') : '未录入',
            actions: count(model.actions, ' 项'),
            routines: count(model.routines, ' 套'),
            'ai-overview': count(model.activePeers, ' 已启用', '未配置'),
            'ai-providers': count(model.peers, ' 个'),
            'ai-tasks': count(model.overrides, ' 项覆盖'),
            appearance: model.themeMode,
            sync: model.syncMode
        };
    }

    function groupCard(group, statuses) {
        const block = node('div', 'group');
        block.dataset.group = group.key;
        const list = node('div', 'group-list');
        for (const item of group.items) {
            const row = panels.menu(item.title, item.icon, () => jump(item.id), item.caption);
            row.dataset.profileEntry = item.id;
            if (item.tone) row.dataset.tone = item.tone;
            if (item.id === section || (section === 'prescription-actions' && item.id === 'actions')) row.setAttribute('aria-current', 'location');
            const value = statuses[item.id];
            if (value) row.lastElementChild.before(node('span', 'status', value));
            list.append(row);
        }
        if (group.key === 'A') {
            let enabled = false;
            try { enabled = host.sessionStorage.getItem('rehab_sol_local_schedule_pilot') === 'enabled'; } catch {}
            if (enabled) list.append(panels.menu('训练目标与可用时间', 'event_note', panels.openSchedule, '仅此设备'));
        }
        block.append(list);
        return block;
    }

    function rememberCategory(key) {
        if (key == null || key === category) return;
        category = key;
        try { host.sessionStorage.setItem(categoryKey, key); } catch {}
    }

    function paintCategory(refresh = false) {
        for (const { group, trigger, panel } of categoryPanes) {
            const active = category === group.key;
            trigger.setAttribute('aria-expanded', String(active));
            panel.hidden = !active;
            if (active && (refresh || !panel.firstChild)) panel.replaceChildren(groupCard(group, homeStatuses));
            else if (!active && panel.firstChild) panel.replaceChildren();
        }
    }

    function selectCategory(key) {
        rememberCategory(key === category ? '' : key);
        paintCategory();
    }

    function paintContext(model, changed) {
        const statuses = statusLabels(model);
        const signature = JSON.stringify([medium.matches, wide.matches, model.name, model.weight, model.goalCount,
            model.week, model.rxVersion, model.syncLabel, model.offline, model.themeMode, section, statuses]);
        if (!changed && signature === lastContextSignature) return;
        lastContextSignature = signature;
        const tiles = wide.matches ? [
            ['当前位置', title.textContent],
            ['康复处方', model.rxVersion || model.week || '尚未录入'],
            ['外观', model.themeMode],
            ['数据归属', model.offline ? '网络离线 · ' + model.syncLabel : model.syncLabel]
        ].map(([label, value]) => {
            const tile = node('section', 'context-fact');
            tile.append(node('h2', '', label), node('p', '', value));
            return tile;
        }) : [];
        contextRail.replaceChildren(...tiles);
        if (medium.matches) {
            // One directory and one accordion state, moved between layout owners.
            if (form.parentElement !== rail) rail.prepend(form);
            railSummary.replaceChildren(node('strong', '', model.name),
                node('span', 'status', model.rxVersion || (model.rx ? '有处方' : '无处方')),
                node('small', '', (model.weightLabel || '未测体重') + ' · 目标 ' + model.goalCount + ' 项'));
            if (railNav.parentElement !== rail) rail.append(railSummary, railNav);
            if (categories.parentElement !== railNav) railNav.append(categories);
            if (section === 'home') railHome.setAttribute('aria-current', 'location');
            else railHome.removeAttribute('aria-current');
        } else {
            if (form.parentElement !== searchSlot) searchSlot.append(form);
            if (section === 'home' && categories.parentElement !== body) body.append(categories);
            else if (section !== 'home') categories.remove();
            rail.replaceChildren();
        }
        const changedStatus = JSON.stringify(statuses) !== JSON.stringify(homeStatuses);
        homeStatuses = statuses;
        paintCategory(changedStatus || changed);
        searchSlot.hidden = medium.matches || !searchOpen;
    }

    function syncTarget(cfg) {
        return [cfg?.s3, cfg?.dav, cfg?.mode, cfg?.solSyncSpace];
    }

    function render() {
        if (scope.disposed || painting) return;
        const current = data();
        if (!current?.db) return;
        const route = resolveProfileView(current);
        const routeKey = route === 'library' ? route + '/' + (current.getLibraryPreference?.('libraryView') ?? current.db.libraryView ?? 'actions') : route;
        const next = target || (routeKey !== previousRouteKey ? sectionForLegacy(current) : section) || 'home';
        target = '';
        previousRouteKey = routeKey;
        const changed = next !== section;
        const homeReturn = changed && section && next === 'home';
        section = next;
        pane.dataset.profileSection = next;
        page.dataset.v7ProfileView = route;
        painting = true;
        try {
            const model = profileIdentity(current, host);
            if (changed) {
                hidePeek();
                syncDirty = false;
                const item = PROFILE_ENTRIES.get(next) || CONTENT[next];
                rememberCategory(item?.groupKey);
                headCopy.setAttribute('aria-description', item?.group || '');
                title.textContent = next === 'ai-tasks' ? '功能模型与 15 项路由'
                    : next === 'ai-providers' ? 'AI 供应商与模型' : (item?.title || '我的');
                subtitle.textContent = item?.caption || '个人健康档案与设置中心';
                back.hidden = next === 'home';
                libraryTabs.replaceChildren(...(route === 'library' ? Object.entries(LIBRARY).map(([id, [, text]]) => {
                    const tab = button('library-tab', () => jump(id), text);
                    if (id === next) tab.setAttribute('aria-current', 'true');
                    return tab;
                }) : []));
            }
            if (next === 'home') {
                const signature = JSON.stringify([model.name, model.goalLabel, model.weightDate, model.weight, model.height, model.bmi,
                    model.conditions.length, model.exams.length, model.week, model.rxVersion, model.goalCount, model.actions, model.routines,
                    model.peers, model.activePeers, model.overrides, model.themeMode, model.syncMode]);
                if (changed || signature !== savedSignature) {
                    savedSignature = signature;
                    panels.clear();
                    if (!changed && body.firstElementChild) body.firstElementChild.replaceWith(identity(model));
                    else body.replaceChildren(identity(model));
                    if (!medium.matches && categories.parentElement !== body) body.append(categories);
                }
            } else {
                const draft = next === 'sync' && changed ? drafts.take() : null;
                const cfg = draft && syncTarget(current.cfg);
                const form = draft?.target.every((part, i) => part === cfg[i]) ? draft.form : null;
                if (form) syncDirty = true;
                panels.paint(next, model, changed, form);
            }
            guardSyncBack();
            paintContext(model, changed);
            if (homeReturn && homeQuery != null) {
                setSearch(true);
                input.value = homeQuery;
            }
            paintSearch();
            if (changed) page.scrollTop = homeReturn ? previousHomeScroll : 0;
            if (homeReturn) focus((selectionTrigger && surface.querySelector(selectionTrigger)) || title);
        } finally { painting = false; }
    }

    function scheduleRender() {
        if (scheduled || painting) return;
        scheduled = true;
        queueMicrotask(() => {
            scheduled = false;
            if (isCurrent()) render();
        });
    }

    head.append(headRow, contextCard, searchSlot);
    pane.append(head, suggestions, body, libraryTabs);
    shell.append(rail, pane, contextRail);
    surface.replaceChildren(shell);
    scope.listen(surface, 'rehab:profile-open-detail', event => {
        const id = event.detail?.id;
        if (event.cancelable && ['ai-providers', 'ai-prompts', 'health-profile', 'prescriptions'].includes(id) && isCurrent() && jump(id)) {
            event.preventDefault();
        }
    });
    scope.listen(categories, 'keydown', event => {
        const at = categoryPanes.findIndex(item => item.trigger === event.target);
        if (at < 0) return;
        const count = categoryPanes.length;
        const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : step ? (at + count + step) % count : -1;
        if (next < 0) return;
        event.preventDefault();
        categoryPanes[next].trigger.focus();
    });
    scope.listen(form, 'submit', event => event.preventDefault());
    scope.listen(input, 'input', paintSearch);
    scope.listen(input, 'keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setSearch(false, !medium.matches);
        }
    });
    const markSyncDirty = () => { if (section === 'sync') syncDirty = true; };
    for (const type of ['input', 'change']) scope.listen(body, type, markSyncDirty);
    scope.listen(body, 'rehab:sync-config-saved', () => { if (section === 'sync') syncDirty = false; });
    for (const size of [medium, wide]) scope.listen(size, 'change', scheduleRender);
    for (const type of ['rehab:subroute', 'ai:ready', 'profile:updated', 'online', 'offline']) {
        scope.listen(host, type, scheduleRender);
    }
    if (host.MutationObserver) {
        // Listen to shared theme roles without observing the Profile tree.
        scope.observe(new host.MutationObserver(scheduleRender), doc.documentElement, {
            attributes: true,
            attributeFilter: ['data-theme-mode', 'data-tide-preset', 'data-theme']
        });
    }
    render();
    return { render, suspend() {
        if (section === 'sync' && syncDirty) {
            const form = body.querySelector('#profileSettings');
            if (form) drafts.put({ form, target: syncTarget(data()?.cfg) });
        }
        panels.clear();
    } };
}
