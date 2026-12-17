import { paneKit } from './tide-pane-editors.js';

const actionKinds = [
    ['', '全部'], ['rehab', '康复处方动作'], ['strength', '普通力量'], ['cardio', '有氧体能'],
    ['stretch', '放松拉伸'], ['archived', '已归档']
];
const includesText = (value, term) => String(value ?? '').toLowerCase().includes(term);
const list = value => Array.isArray(value) ? value : [];
/** @type {[string, string, [string, string][]][]} */
const prefsFields = [
    ['stage', '训练阶段偏好', [['unset', '未设置'], ['post_op', '术后 / 康复'], ['cutting', '减脂期'], ['bulking', '增肌期'], ['maintenance', '维持期'], ['custom', '自定义']]],
    ['cooldownMode', '放松默认模式', [['attached', '挂载式提示'], ['paired', '主项后直接接放松'], ['centralized', '全部暂存集中拉伸']]],
    ['askOnEdit', '编辑计划时行为', [['always', '每次都问'], ['lock_default', '默认锁定'], ['pass_default', '默认直接通过']]]
];
const switches = [
    ['askBeforeProgression', '进阶前询问确认', '剂量或难度跨阶推进前弹出提醒'],
    ['showCooldownDock', '显示待拉伸入口', '训练结束后保留未完成的放松动作提示'],
    ['showWeeklyDock', '显示本周处方入口', '在计划与训练视图展示本周处方入口']
];

export function mountLibrary(section, { host, data, content }) {
    const { el, wrap, btn, badge, note, icon, card, field, input, select, row } = paneKit({ host });
    const surface = wrap('pfSectionGroup');
    surface.dataset.tideLibrary = section;
    let query = '', kind = '', part = '', tag = '', limit = 30;
    let signature = '', disconnected = false;
    const expanded = new Set();
    const selected = new Set();
    const call = (name, ...args) => data()?.[name]?.(...args);
    const active = records => data()?.activeRecords?.(list(records)) ?? list(records).filter(r => r && !r.deleted);
    const actions = () => active(data()?.db?.actions).filter(action => action.libOnly === true);
    const routines = () => active(data()?.db?.routines);
    // Reading a library does not backfill prescription identities in storage.
    const rxActions = () => host.actionIdentity?.getPrescriptionActionCatalog?.(data()?.db)
        ?? active(data()?.db?.health?.prescriptionActions);
    const doseSummary = (action, index = 0) => {
        const dose = host.trainingDosePure?.normalizeDose?.(action?.doseV2 || action, {
            seed: String(action?.id || action?.sourceActionId || index)
        })?.dose;
        return dose && host.trainingUi?.formatDoseSummary?.({ dose }) || '剂量暂未加载';
    };
    const keyBtn = (key, label, click, tone = '') => {
        const node = btn(label, click, tone);
        node.dataset.libFocus = key;
        return node;
    };
    const renderRegion = wrap('pfSectionGroup');
    function show(tagName, entries, change) {
        const box = wrap('tideChips scroll');
        for (const [value, label] of entries) {
            const chip = keyBtn(tagName + ':' + value, label, () => change(value));
            chip.className = 'tideChip';
            chip.setAttribute('aria-pressed', String((tagName === 'kind' ? kind : tag) === value));
            box.append(chip);
        }
        return box;
    }
    const setSearch = source => {
        query = source.value;
        limit = 30;
        refresh(true);
    };
    const tools = wrap('tideForm');
    const filterRow = wrap('pfGrid2');
    const search = input(section === 'actions' ? 'pfActionSearchInp' : 'pfPrescriptionActionSearchInp', '', 'search', {
        placeholder: section === 'actions' ? '搜索动作名称、部位、标签或 ID' : '搜索处方动作'
    });
    search.setAttribute('aria-label', search.placeholder);
    search.oninput = () => setSearch(search);
    const searchRow = wrap('pfLibrarySearch', icon('search'), search);
    const typeFilters = wrap('pfLibraryFilters');
    const bodyFilter = select('pfActionBodyFilter', '', [['', '全部身体部位']]);
    bodyFilter.setAttribute('aria-label', '身体部位');
    bodyFilter.onchange = () => { part = bodyFilter.value; limit = 30; refresh(true); };
    let partSignature = '';
    const create = keyBtn('create-action', '新增动作', () => call('createActionInLibrary'), 'solid');
    create.id = 'pfActionAddBtn';
    const rxCreate = keyBtn('create-rx', '添加合并动作', () => call('openAddPrescriptionActionModal'));
    const merge = keyBtn('merge-rx', '合并', () => call('openPrescriptionMergeModal'));
    const appendMore = (nodes, total, visible) => {
        if (visible < total) {
            const button = keyBtn('more', '继续加载更多（剩余 ' + (total - visible) + ' 条）', () => {
                limit += 50;
                refresh(true);
            });
            button.id = 'pfActionLoadMoreBtn';
            nodes.push(button);
        }
        return nodes;
    };
    function itemCard(item, rx) {
        const id = String(item.id);
        const category = call('actionCategoryLabel', item.category) || item.category;
        const body = list(item.bodyParts).length ? item.bodyParts.join('/') : item.bodyPart;
        const linked = rx && item.linkedActionId ? call('findActionById', item.linkedActionId) : null;
        const mark = rx ? '处方动作' : item.archived ? '已归档' : category || '个人动作';
        const actionTitle = (rx ? item.displayName || item.name : item.name) || (rx ? '未命名处方动作' : '未命名动作');
        const status = rx ? call('rehabStatusLabel', item.latestStatus) || item.latestStatus : '';
        const source = rx ? '周处方关联' : item.source || '个人动作库';
        const sub = [body, source, 'ID: ' + id, status, linked?.name ? '关联：' + linked.name : '', ...list(item.tags)].filter(Boolean).join(' · ');
        const action = row(rx ? 'clinical_notes' : 'fitness_center', actionTitle, sub, badge(mark, rx ? 'rehab' : ''),
            () => {
                if (rx) return call('openPrescriptionActionDetail', id);
                const opening = !expanded.has(id);
                if (opening) expanded.add(id); else expanded.delete(id);
                action.setAttribute('aria-expanded', String(opening));
                detail.hidden = !opening;
            });
        action.dataset.libFocus = 'action:' + id;
        action.id = 'pfActRow_' + id;
        if (rx) {
            const check = input('', '', 'checkbox');
            check.checked = selected.has(id);
            check.dataset.prescriptionMergeId = id;
            check.dataset.libFocus = 'select:' + id;
            check.setAttribute('aria-label', '选择 ' + actionTitle);
            check.onchange = () => { if (check.checked) selected.add(id); else selected.delete(id); };
            return wrap('pfLibraryRxItem', check, action);
        }
        const dose = el('small', 'pfStatusText', doseSummary(item));
        action.lastElementChild?.prepend(dose);
        const itemOps = [
            ['编辑剂量', 'editActionFromLibrary'], ['改名', 'renameActionFromLibrary'], ['标签', 'editActionTags'],
            ['复制', 'duplicateActionFromLibrary'], item.archived
                ? ['撤销归档', 'unarchiveActionFromLibrary'] : ['归档动作', 'archiveActionFromLibrary']
        ];
        const ops = wrap('tideActions', ...itemOps.map(([label, method]) =>
            keyBtn(method + ':' + id, label, () => call(method, id))));
        const detail = wrap('pfLibraryActionOptions', ops);
        detail.hidden = !expanded.has(id);
        action.setAttribute('aria-expanded', String(!detail.hidden));
        return wrap('pfLibraryActionItem', action, detail);
    }
    function paintActions(rx, records) {
        const term = query.trim().toLowerCase();
        const parts = [...new Set(records.flatMap(item => [item.bodyPart, ...list(item.bodyParts)].filter(Boolean)))];
        if (!rx && JSON.stringify(parts) !== partSignature) {
            bodyFilter.replaceChildren(...Array.from(select('', part, [['', '全部身体部位'], ...parts.map(v => [v, v])]).children));
            bodyFilter.value = part;
            partSignature = JSON.stringify(parts);
        }
        const tagList = [...new Set(records.flatMap(item => list(item.tags)))];
        const filters = rx ? [] : [show('kind', actionKinds, next => { kind = next; limit = 30; refresh(true); })];
        if (tagList.length) filters.push(show('tag', [['', '全部标签'], ...tagList.map(t => [t, t])],
            next => { tag = next; refresh(true); }));
        typeFilters.replaceChildren(...filters);
        const shown = records.filter(item => {
            const category = call('normalizeActionCategory', item.category);
            const mapped = item.prescriptionActionId ? 'rehab' : category === 'training' ? 'strength' : category;
            if (!rx && (kind === 'archived' ? !item.archived : item.archived || kind && mapped !== kind)) return false;
            if (part && item.bodyPart !== part && !list(item.bodyParts).includes(part)) return false;
            if (tag && !list(item.tags).includes(tag)) return false;
            return !term || [item.name, item.displayName, item.id, item.bodyPart, ...list(item.bodyParts), ...list(item.tags),
                ...list(item.aliases), item.source, item.category, rx && call('prescriptionActionSearchText', item)]
                .some(value => includesText(value, term));
        });
        const rows = shown.slice(0, limit).map(item => itemCard(item, rx));
        const banner = note('共匹配 ' + shown.length + ' 个动作（当前渐进渲染 ' + rows.length + ' 个 · 按稳定 ID 区分同名动作）');
        renderRegion.replaceChildren(...appendMore([banner, rows.length ? wrap('pfList', ...rows)
            : note(rx ? '暂无处方动作。录入康复处方后在此核对关联。' : '未找到匹配动作。')], shown.length, rows.length));
        // Existing merge dialog collects selected IDs even after filtering/pagination.
        if (rx) {
            const hidden = [...selected].filter(id => !shown.slice(0, limit).some(item => item.id === id))
                .filter(id => records.some(item => item.id === id)).map(id => {
                    const check = input('', '', 'checkbox');
                    check.dataset.prescriptionMergeId = id;
                    check.checked = check.hidden = true;
                    return check;
                });
            renderRegion.append(...hidden);
        }
    }

    function paintRoutines(records) {
        const tags = [...new Set(records.flatMap(r => list(r.tags)))];
        const nodes = tags.length ? [show('tag', [['', '全部标签'], ...tags.map(t => [t, t])],
            next => { tag = next; refresh(true); })] : [];
        for (const routine of records.filter(r => !tag || list(r.tags).includes(tag))) {
            const id = String(routine.id);
            const items = list(routine.actions);
            const ops = [
                ['加载为训练草稿', 'loadRoutineById'], ['复制方案', 'duplicateRoutineById'], ['改名', 'renameRoutineFromLibrary'],
                ['标签', 'editRoutineTags'], ['派生', 'deriveRoutineFromLibrary'], ['删除', 'deleteRoutineById']
            ];
            const rows = items.map((item, i) => wrap('pfLibraryRoutineItem',
                el('small', 'secondary', '• ' + (item.name || '未命名动作') + (item.sourceActionId || item.id
                    ? '（ID:' + (item.sourceActionId || item.id) + '）' : '') + ' · ' + doseSummary(item, i)),
                wrap('tideActions', ...[
                    ['上移', 'moveRoutineAction', -1], ['下移', 'moveRoutineAction', 1],
                    ['保存到动作库', 'saveActionFromRoutine'], ['删除动作', 'removeRoutineAction']
                ].filter(([, method, delta]) => method !== 'moveRoutineAction' || i + Number(delta) >= 0 && i + Number(delta) < items.length)
                    .map(([label, method, delta]) => keyBtn(id + ':' + i + ':' + label, label,
                        () => call(method, id, i, delta))))));
            const management = wrap('pfFold pfLibraryRoutineOptions', ...rows,
                wrap('tideActions', ...ops.slice(2, -1).map(([label, method]) => keyBtn(method + ':' + id, label,
                    () => call(method, id)))));
            const open = keyBtn('routine-manage:' + id, '编辑方案', () => {
                if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
                management.hidden = !expanded.has(id);
                open.setAttribute('aria-expanded', String(!management.hidden));
            });
            management.hidden = !expanded.has(id);
            open.setAttribute('aria-expanded', String(!management.hidden));
            const tile = card(routine.name || '未命名方案', ['更新于 ' + (routine.created || '未记录'), '共 ' + items.length + ' 项动作'].join(' · '),
                [wrap('tideForm', ...items.map((item, i) => {
                    const entry = el('small', 'secondary pfLibraryRoutinePreview');
                    entry.append('• ', el('span', 'pfLibraryPreviewName', item.name || '未命名动作'), ' · ',
                        el('span', 'pfLibraryPreviewDose', doseSummary(item, i)));
                    return entry;
                })),
                    wrap('tideActions', ...ops.slice(0, 2).map(([label, method], i) => keyBtn(method + ':' + id, label,
                        () => call(method, id), i === 0 ? 'accent' : '')), open,
                        keyBtn('delete-routine:' + id, '删除', () => call('deleteRoutineById', id), 'danger')), management], null,
                routine.source ? badge(String(routine.source)) : null);
            tile.classList.add('inset');
            tile.dataset.routineId = id;
            nodes.push(tile);
        }
        renderRegion.replaceChildren(...(nodes.length ? nodes : [note('暂无方案。可在训练页将实际训练清单保存为方案。')]));
    }

    function paintEquipment(prefs, options) {
        const chosen = new Set(prefs.equipment || []);
        const name = input('pfCustomEquipInp', '', 'text', { placeholder: '新增自定义器材（如：壶铃 12kg、弹力圈）', maxLength: 24 });
        const add = () => {
            if (call('addCustomPlanEquipment', name.value)) {
                refresh(true);
                surface.querySelector('#pfCustomEquipInp')?.focus?.();
            }
        };
        name.setAttribute('aria-label', '新增自定义器材');
        name.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); add(); } };
        const addBtn = keyBtn('add-gear', '添加器材', add, 'solid');
        addBtn.id = 'pfCustomEquipAddBtn';
        const chips = wrap('tideChips');
        for (const eq of options) {
            const choose = keyBtn('gear:' + eq.id, eq.label + (eq.builtin ? '' : '（自定义）'),
                () => call('togglePlanEquipment', eq.id));
            choose.className = 'tideChip';
            choose.dataset.equipId = eq.id;
            choose.setAttribute('aria-pressed', String(chosen.has(eq.id)));
            chips.append(wrap('tideActions', choose, eq.builtin ? null : keyBtn('gear-remove:' + eq.id, '删除', () => {
                if (host.confirm('删除器材「' + eq.label + '」？历史动作与处方不会改变。')) call('deleteCustomPlanEquipment', eq.id);
            }, 'danger')));
        }
        const filters = [];
        for (const [pref, title, options] of prefsFields) {
            const entry = select('pfPlanPref_' + pref, prefs[pref], options);
            entry.onchange = () => call('updatePlanPref', pref, entry.value);
            filters.push(field(title, entry));
        }
        if (prefs.stage === 'custom') {
            const label = input('pfPlanPref_customStageLabel', prefs.customStageLabel);
            label.onchange = () => call('updatePlanPref', 'customStageLabel', label.value.trim());
            filters.push(field('自定义阶段名称', label));
        }
        const toggles = switches.map(([key, title, sub]) => {
            const toggle = keyBtn('pref:' + key, '', () => call('updatePlanPref', key, !prefs[key]));
            toggle.className = 'pfSwitch';
            toggle.setAttribute('role', 'switch');
            toggle.setAttribute('aria-label', title);
            toggle.setAttribute('aria-checked', String(!!prefs[key]));
            toggle.append(el('i'));
            return wrap('pfListRow noIcon', wrap('pfRowBody', el('strong', '', title), el('small', '', sub)), toggle);
        });
        renderRegion.replaceChildren(card('可用器材管理', '增删或停用器材不会自动删除已有动作、处方或历史记录',
            [wrap('tideActions pfLibraryEquipmentAdd', name, addBtn), chips, note('当前已启用 ' + chosen.size + ' 件可用器材。')]),
        card('训练阶段与放松偏好', '修改后长期生效，不直接改写已经排好的训练日程',
            [wrap('pfGrid2', ...filters), wrap('pfList', ...toggles)]));
    }
    function refresh(force = false) {
        if (disconnected) return;
        const current = host.document.activeElement;
        const focusKey = surface.contains(current) && current?.dataset.libFocus;
        const focusId = surface.contains(current) && current?.id;
        let rows;
        if (section === 'equipment') rows = [call('ensurePlanPrefs') || {}, call('planEquipmentOptions') || []];
        else if (section === 'routines') rows = routines();
        else rows = section === 'prescription-actions' ? rxActions() : actions();
        const currentSignature = JSON.stringify([rows, Boolean(host.trainingUi?.formatDoseSummary)]);
        if (!force && signature === currentSignature) return;
        signature = currentSignature;
        if (section === 'equipment') paintEquipment(rows[0], rows[1]);
        else if (section === 'routines') paintRoutines(rows);
        else paintActions(section === 'prescription-actions', rows);
        if (current?.isConnected) return;
        for (const target of surface.querySelectorAll('[data-lib-focus], [id]')) {
            if (focusKey && target.dataset.libFocus === focusKey || focusId && target.id === focusId) {
                target.focus({ preventScroll: true });
                break;
            }
        }
    }
    if (section === 'actions') {
        filterRow.append(bodyFilter, create);
        tools.append(searchRow, typeFilters, filterRow);
        surface.append(card('动作库与稳定身份', '重命名保留 actionId；同名普通动作与处方动作绝不混淆', [tools]), renderRegion);
    } else if (section === 'prescription-actions') {
        tools.append(searchRow, wrap('tideActions', rxCreate, merge));
        surface.append(card('康复处方动作库', '处方动作与普通动作分别核对。', [tools]), renderRegion);
    } else if (section === 'routines') {
        const make = keyBtn('routine-new', '前往训练页新建方案',
            () => host.ui?.tab?.('workout', host.document.querySelector('.nav-item[data-v7-page="workout"]')), 'solid');
        make.id = 'pfNewRoutineBtn';
        surface.append(card('训练方案库', '保存与加载均保留动作剂量快照，不直接覆盖正在执行的训练', [renderRegion], make));
    } else surface.append(renderRegion);
    content.replaceChildren(surface);
    refresh();
    return { refresh, dispose: () => { disconnected = true; } };
}
