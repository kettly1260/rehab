import { PROFILE_ENTRIES, PROFILE_GROUPS, profileIdentity, searchProfileSettings, sectionForLegacy } from './tide-catalog.js';
import { profilePanels } from './tide-panels.js';
import { resolveProfileView } from './tide-route.js';

const LIBRARY = {
    actions: ['actions', '动作库'],
    'prescription-actions': ['prescriptionActions', '康复处方动作'],
    routines: ['routines', '训练方案'],
    equipment: ['', '器材']
};
const CONTENT = { 'prescription-actions': { title: '康复处方动作库', caption: '处方剂量、训练记录与真实动作关联', route: 'library' } };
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
    const call = (name, ...args) => data()?.[name]?.(...args);

    const shell = node('div', 'shell');
    const pane = labelled(node('section', 'pane'), '个人档案与设置');
    const rail = labelled(node('aside', 'rail'), '档案和设置');
    const contextRail = labelled(node('aside', 'context'), '当前环境');
    const head = node('header', 'header');
    const headRow = node('div', 'head-row');
    const title = node('h1', 'title', '我的');
    title.tabIndex = -1;
    const subtitle = node('p', 'subtitle', '个人健康档案与设置中心');
    const headCopy = node('div', 'head-copy');
    headCopy.append(title, subtitle);
    const back = labelled(button('icon-button', goHome, icon('arrow_back')), '返回我的');
    const searchToggle = labelled(button('icon-button', () => setSearch(!searchOpen, true), icon('search')), '搜索设置');
    searchToggle.setAttribute('aria-expanded', 'false');
    headRow.append(back, headCopy, searchToggle);
    const searchSlot = node('div', 'search-slot');
    head.append(headRow, searchSlot);
    const form = labelled(node('form', 'search'), '搜索设置');
    const input = labelled(node('input'), '搜索设置');
    input.type = 'search';
    input.maxLength = 100;
    input.placeholder = '搜索设置或关键词';
    input.autocomplete = 'off';
    form.append(icon('search'), input);
    const suggestions = labelled(node('section', 'results'), '设置搜索结果');
    const libraryTabs = labelled(node('nav', 'library-tabs'), '训练资源分类');
    const body = node('div', 'content');
    const isCurrent = () => !scope.disposed && page.classList.contains('active');
    const panels = profilePanels({ data, host, doc, content: body, elements: { node, icon, button }, jump, isCurrent });
    const medium = host.matchMedia('(min-width: 861px)');
    const wide = host.matchMedia('(min-width: 1121px)');
    let section = '';
    let target = '';
    let previousRouteKey = '';
    let selectionTrigger = '';
    let previousHomeScroll = 0;
    let searchOpen = false;
    let syncDirty = false;
    let syncSaveMarker;
    let leaveApproved = false;
    const guardedBack = new WeakSet();
    let savedSignature = '';
    let lastContextSignature = '';
    let painting = false;
    let scheduled = false;

    function jump(id) {
        const item = PROFILE_ENTRIES.get(id) || CONTENT[id];
        if (!item) return;
        if (id === section) {
            if (input.value || searchOpen) {
                setSearch(false);
                focus(title);
            }
            return;
        }
        if (!allowNavigation()) return;
        const current = data();
        if (!current) return;
        if (section === 'home') {
            previousHomeScroll = page.scrollTop;
            selectionTrigger = id;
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
        } else if (library && current.db?.libraryView !== library) {
            current.setLibraryView?.(library);
        } else if (route !== item.route) {
            current.setRoutineView?.(item.route);
        }
        render();
        focus(title);
    }

    function allowNavigation() {
        return !syncDirty || host.confirm('同步设置尚未保存。放弃更改并离开？');
    }

    function guardSyncBack() {
        if (section !== 'sync') return;
        const active = nav?.top?.();
        if (active?.type !== 'subtab' || active.id !== NATIVE_SETTINGS || guardedBack.has(active.close)) return;
        const original = active.close;
        const guarded = () => {
            if (section === 'sync' && !leaveApproved && !allowNavigation()) return false;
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
            if (resolveProfileView(data()) !== 'home') call('backToProfileHome');
            else if (!nav?.requestClose?.('subtab', NATIVE_SETTINGS)) closeHomeLocal();
        } finally { leaveApproved = false; }
    }

    function setSearch(open, restoreFocus = false) {
        searchOpen = open;
        searchSlot.hidden = medium.matches || !open;
        searchToggle.setAttribute('aria-expanded', String(open));
        if (open) return focus(input);
        input.value = '';
        paintSearch();
        if (restoreFocus) focus(searchToggle);
    }

    function paintSearch() {
        const query = input.value.trim();
        suggestions.hidden = !query;
        body.hidden = Boolean(query);
        libraryTabs.hidden = body.hidden || resolveProfileView(data()) !== 'library';
        if (!query) return suggestions.replaceChildren();
        const matches = searchProfileSettings(query);
        const summary = node('p', 'result-caption', matches.length ? '找到 ' + matches.length + ' 项设置' : '没有匹配的设置，试试「动作」「备份」或「WebDAV」。');
        summary.setAttribute('role', 'status');
        suggestions.replaceChildren(summary, ...matches.map(item =>
            panels.menu(item.title, item.icon, () => jump(item.id), item.group + ' · ' + item.caption)));
    }

    function identity(model) {
        const card = node('section', 'identity');
        const row = node('div', 'identity-row');
        const avatar = node('span', 'avatar', model.initial);
        avatar.setAttribute('aria-hidden', 'true');
        const copy = node('div', 'identity-copy');
        copy.append(node('h2', '', model.name), node('p', '', model.goalLabel));
        const edit = button('action', () => call('openProfileModal'), icon('edit'), '编辑');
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
            'health-profile': count(model.conditions.length, ' 条身体状况', '档案'),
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
        const block = node('section', 'group');
        const top = node('div', 'group-title');
        top.append(node('h2', '', group.key + '. ' + group.title), node('small', '', group.hint));
        const list = node('div', 'group-list');
        for (const item of group.items) {
            const row = panels.menu(item.title, item.icon, () => jump(item.id), item.caption);
            row.dataset.profileEntry = item.id;
            if (item.tone) row.dataset.tone = item.tone;
            const value = statuses[item.id];
            if (value) row.lastElementChild.before(node('span', 'status', value));
            list.append(row);
        }
        if (group.key === 'A') {
            let enabled = false;
            try { enabled = host.sessionStorage.getItem('rehab_sol_local_schedule_pilot') === 'enabled'; } catch {}
            if (enabled) list.append(panels.menu('训练目标与可用时间', 'event_note', panels.openSchedule, '仅此设备'));
        }
        block.append(top, list);
        return block;
    }

    function paintContext(model, changed) {
        const signature = JSON.stringify([medium.matches, wide.matches, model.name, model.weight, model.goalCount,
            model.week, model.rxVersion, model.syncLabel, model.offline, model.activePeers, section]);
        if (!changed && signature === lastContextSignature) return;
        lastContextSignature = signature;
        const tiles = wide.matches ? [
            ['prescriptions', '当前康复处方', model.rxVersion || model.week || '尚未录入', '按周查看处方与剂量'],
            ['ai-overview', 'AI 连接', model.activePeers ? model.activePeers + ' 个已启用' : '未配置', '不会发送请求'],
            ['sync', '设备与数据', model.syncLabel, model.offline ? '网络离线' : '打开设置不自动同步']
        ].map(([id, title, value, tip]) => panels.menu(title, PROFILE_ENTRIES.get(id)?.icon, () => jump(id), value + ' · ' + tip)) : [];
        contextRail.replaceChildren(...tiles);
        if (medium.matches) {
            const railNav = labelled(node('nav', 'rail-nav'), '设置目录');
            const home = button('rail-link', goHome, icon('today'), '我的总览');
            if (section === 'home') home.setAttribute('aria-current', 'location');
            railNav.append(home);
            for (const group of PROFILE_GROUPS) {
                railNav.append(node('h2', 'rail-group', group.key + '. ' + group.title));
                for (const item of group.items) {
                    const go = button('rail-link', () => jump(item.id), icon(item.icon), node('span', '', item.title));
                    if (item.id === section) go.setAttribute('aria-current', 'location');
                    railNav.append(go);
                }
            }
            // Retain the active search field during status updates.
            if (form.parentElement !== rail) rail.prepend(form);
            Array.from(rail.children).filter(child => child !== form).forEach(child => child.remove());
            const summary = node('div', 'rail-summary');
            summary.append(node('strong', '', model.name), node('span', 'status', model.rxVersion || (model.rx ? '有处方' : '无处方')),
                node('small', '', (model.weightLabel || '未测体重') + ' · 目标 ' + model.goalCount + ' 项'));
            rail.append(summary, railNav);
        } else if (form.parentElement !== searchSlot) {
            searchSlot.append(form);
            rail.replaceChildren();
        }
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
        const routeKey = route === 'library' ? route + '/' + (current.db.libraryView || 'actions') : route;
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
                syncDirty = false;
                const item = PROFILE_ENTRIES.get(next) || CONTENT[next];
                title.textContent = item?.title || '我的';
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
                    model.conditions.length, model.week, model.rxVersion, model.goalCount, model.actions, model.routines,
                    model.peers, model.activePeers, model.overrides, model.themeMode, model.syncMode]);
                if (changed || signature !== savedSignature) {
                    savedSignature = signature;
                    panels.clear();
                    const statuses = statusLabels(model);
                    body.replaceChildren(identity(model), ...PROFILE_GROUPS.map(group => groupCard(group, statuses)));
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
            paintSearch();
            if (changed) page.scrollTop = homeReturn ? previousHomeScroll : 0;
            if (homeReturn) focus(body.querySelector('[data-profile-entry="' + selectionTrigger + '"]') || title);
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

    pane.append(head, suggestions, libraryTabs, body);
    shell.append(rail, pane, contextRail);
    surface.replaceChildren(shell);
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
    const isSave = event => section === 'sync' && event.target?.closest?.('[onclick="sync.saveConfig()"]');
    scope.listen(body, 'click', event => {
        if (isSave(event)) syncSaveMarker = data()?.cfg?.s3;
    }, true);
    scope.listen(body, 'click', event => {
        // A blocked save leaves the config object intact.
        if (isSave(event) && data()?.cfg?.s3 !== syncSaveMarker) syncDirty = false;
    });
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
        if (section !== 'sync' || !syncDirty) return;
        const form = body.querySelector('#profileSettings');
        if (form) drafts.put({ form, target: syncTarget(data()?.cfg) });
    } };
}
