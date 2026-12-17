import { renderCardio } from './tide-cardio.js';
import { filterEquipment, renderHistory } from './tide-context.js';
export { mountWorkoutPlanFeedback } from './tide-plan-feedback.js';

const views = new WeakMap();
const icon = (name) => `<span class="material-symbols-rounded" aria-hidden="true">${name}</span>`;
const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const action = (name, label, glyph = '') =>
    `<button type="button" data-tw="${name}">${glyph ? icon(glyph) : ''}<span>${label}</span></button>`;
const slot = (name) => `<div data-tw-slot="${name}"></div>`;
const labels = { all: '全部', strength: '力量', recovery: '康复', cardio: '有氧', stretch: '拉伸' };
const libraries = { all: '动作库', prescription: '处方动作', routine: '方案库' };
const liveStates = new Set(['running', 'resting', 'paused']);

export { mountTideWave as mountWorkoutWave } from '../../ui/effects/tide-wave.js';

function template() {
    return `
    <div class="tw-ambient" aria-hidden="true"><canvas></canvas></div>
    <div class="tw-hub">
        <div class="tw-hero">
            <header class="tw-top"><span>训练</span><button type="button" data-tw="prepare"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9.5"/><path d="M8 14q4 5 8 0M8 9h2m4 0h2"/></svg><span>训练准备</span>${icon('expand_more')}</button></header>
            <div class="tw-modes" role="group" aria-label="训练模式"></div>
            <div class="tw-planpick">
                <h1 id="workoutPageTitle"><button type="button" data-tw="plans" aria-haspopup="dialog"><span data-tw-text="title">自由训练</span>${icon('expand_more')}</button></h1>
            </div>
            <div class="tw-meta">${icon('schedule')}<span data-tw-text="duration"></span>${action('progress', '训练清单')}${action('rx', '处方')}</div>
            <div class="tw-actions">${action('prepare', '训练准备', 'checklist')}</div>
        </div>
        <div class="tw-content">
            <section class="tw-queue" aria-label="训练清单">
                ${action('resume', '继续训练', 'history')}
                <header class="tw-section-head"><h2 data-tw-text="queueTitle">训练清单</h2><small hidden>保存门槛 ≥ 20 秒</small><button type="button" data-tw="add" data-v7-workout-editor-toggle>${icon('add')}<span>添加</span></button>${action('manage', '管理', 'expand_more')}</header>
                ${slot('queue')}
                <p class="tw-empty" data-tw-text="freeEmpty" role="status" hidden></p>
                <div class="tw-form-storage" hidden></div>
                <div class="tw-config"></div>
            </section>
            <section class="tw-library" aria-label="动作与方案库">
                <header class="tw-section-head"><h2>动作与方案库</h2>${action('new', '新建动作', 'add')}</header>
                <div class="tw-lib-tabs" role="group" aria-label="库分类">${Object.entries(libraries).map(([key, label]) =>
                    `<button type="button" data-tw-library="${key}" aria-pressed="${key === 'all'}">${label}</button>`).join('')}</div>
                <label class="tw-search">${icon('search')}<input type="search" placeholder="搜索动作、部位或器械" aria-label="搜索动作、部位或器械"></label>
                <div class="tw-chips tw-gear" role="group" aria-label="按器械筛选" hidden></div>
                ${slot('library')}
                ${action('more', '查看全部动作', 'chevron_right')}
            </section>
            <section class="tw-history" aria-label="训练节奏与历史">
                <header class="tw-section-head"><h2>训练节奏与历史</h2><div class="tw-log"></div></header>
                ${slot('history')}
                ${action('history', '全部训练历史与趋势', 'chevron_right')}
            </section>
        </div>
    </div>
    <section class="tw-live" aria-label="训练执行" hidden>
        <div class="tw-live-wrap">
            <header class="tw-live-head">${action('min', '返回', 'chevron_left')}<strong data-tw-text="category"></strong><span data-tw-text="step"></span>${action('queue', '训练队列', 'checklist')}</header>
            <div class="tw-rail" aria-hidden="true"><span></span></div>
            <div id="twTransport" class="tw-live-controls" role="group" aria-label="训练控制"></div>
            ${action('complete', '完成本组', 'check')}
            <div class="tw-live-foot">${action('feedback', 'RPE/RIR 反馈')}${action('detail', '动作要点')}</div>
        </div>
    </section>`;
}

function move(target, ...elements) {
    for (const node of elements) if (node) target.append(node);
}
function place(target, node, before = null) {
    if (!node || node.parentNode === target) return false;
    target.insertBefore(node, before);
    return true;
}
function write(node, value) {
    if (node && node.textContent !== value) node.textContent = value;
}
function fill(node, html) {
    if (node && node.innerHTML !== html) node.innerHTML = html;
}

function paintClockLabel(clock) {
    const raw = clock.textContent.trim();
    const value = Number(raw);
    const text = /^\d+$/.test(raw)
        ? String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0')
        : /^\d+\/\d+$/.test(raw) ? raw.replace('/', ' / ') + ' 次' : raw;
    if (clock.dataset.twDisplay !== text) {
        clock.dataset.twDisplay = text;
        clock.setAttribute('aria-label', text);
    }
}

export function mountTideWorkout(root, host) {
    const mounted = views.get(root);
    if (mounted) return mounted;
    const select = (s) => root.querySelector(s);
    const old = {
        timer: select('#twTimerSurface'),
        strength: select('#strengthCard'), list: select('#currentActionList'), routine: select('#twSaveRoutine'),
        log: select('#strengthLogCard'),
        strengthBtn: select('#modeStrengthBtn'), cardioBtn: select('#modeCardioBtn'), logBtn: select('#modeStrengthLogBtn'),
        play: select('#playBtn'), stop: select('#stopBtn'), prev: select('#prevBtn'), skip: select('#twSkipStage'),
        pip: select('#pipBtn'), voice: select('#voiceTtsButton'), wake: select('#wakeLockStatusButton')
    };
    if (Object.values(old).some((node) => !node)) throw new Error('训练控件尚未就绪');
    const page = root.ownerDocument.createElement('template');
    page.innerHTML = template();
    const part = (s) => page.content.querySelector(s);
    const ambient = part('.tw-ambient');
    const hub = part('.tw-hub');
    const live = part('.tw-live');
    const liveWrap = part('.tw-live-wrap');
    const modes = part('.tw-modes');
    const heroActions = part('.tw-actions');
    const liveControls = part('.tw-live-controls');
    const liveFoot = part('.tw-live-foot');
    const liveHead = part('.tw-live-head');
    const chips = Object.entries(labels).map(([key, label]) => {
        const node = key === 'strength' ? old.strengthBtn : key === 'cardio' ? old.cardioBtn : root.ownerDocument.createElement('button');
        node.type = 'button';
        node.className = '';
        node.removeAttribute('onclick');
        node.removeAttribute('role');
        node.removeAttribute('aria-selected');
        node.dataset.twMode = key;
        node.textContent = label;
        return node;
    });
    move(modes, ...chips);
    old.logBtn.removeAttribute('onclick');
    old.logBtn.removeAttribute('role');
    old.logBtn.removeAttribute('aria-selected');
    old.logBtn.className = '';
    old.logBtn.dataset.tw = 'log';
    old.logBtn.textContent = '＋ 补录一次';
    move(part('.tw-log'), old.logBtn);
    part('.tw-form-storage').before(old.list);
    move(part('.tw-form-storage'), old.strength, old.routine);
    move(part('.tw-config'), select('#twCardio'), old.log);
    // Tide owns the surface; stable IDs below it are runtime output hooks.
    liveWrap.insertBefore(old.timer, liveControls);
    move(liveControls, old.prev, old.skip);
    liveHead.append(old.pip, old.voice);
    liveFoot.prepend(old.stop);
    liveFoot.append(old.wake);
    liveFoot.after(old.timer.querySelector('#workoutReadiness'));
    heroActions.prepend(old.play);
    root.classList.add('tide-workout');
    root.replaceChildren(ambient, hub, live);

    const bar = root.ownerDocument.createElement('button');
    bar.type = 'button';
    bar.className = 'tw-minibar';
    bar.hidden = true;
    bar.textContent = '训练进行中 · 回到执行';
    root.ownerDocument.body.append(bar);
    const view = { root, host, old, ambient, hub, live, bar, heroActions, liveControls, mode: 'all', library: 'all',
        plans: [], choices: [], active: false, minimized: false, historyStamp: null, catalogStamp: null,
        paintClockLabel,
        text: (key, value) => write(select(`[data-tw-text="${key}"]`), value),
        slot: (key) => select(`[data-tw-slot="${key}"]`),
        onReturn: () => {} };
    bar.onclick = () => view.onReturn();
    views.set(root, view);
    return view;
}

export function tideView(root) {
    return views.get(root);
}

const kindLabel = { strength: '力量', recovery: '康复', stretch: '拉伸', cardio: '有氧' };
const kindIcon = { strength: 'fitness_center', recovery: 'shield', stretch: 'self_improvement', cardio: 'directions_run' };
function rowMarkup({ name, desc, kind = '', attributes = '', suffix = '' }) {
    return `<div class="tw-row v7-workout-plan-row">
        <span class="tw-row-icon">${icon(kindIcon[kind] || 'fitness_center')}</span>
        <span class="tw-row-main"><b>${esc(name || '训练动作')}</b>${kindLabel[kind] ? `<em>${kindLabel[kind]}</em>` : ''}
            <small>${esc(desc)}</small></span>
        ${attributes ? `<button type="button" ${attributes} aria-label="${esc(suffix || '打开 ' + name)}">${icon('play_arrow')}</button>` : ''}
    </div>`;
}
function doseLine(row) {
    const dose = row.spec || row;
    if (row.invalidSpec || (!dose.reps && !dose.work)) return '待补剂量';
    const reps = Number(dose.reps || 0);
    const sec = Number(dose.work || 0);
    return `${Math.max(1, Number(dose.sets || 1))} 组 × ${sec && reps <= 1 ? sec + ' 秒' : reps + ' 次'}${dose.actionRest ? ' · 组间 ' + dose.actionRest + ' 秒' : ''}`;
}
export function activeRows(model, mode, kindOf) {
    const plan = model.source === 'plan';
    const scope = plan ? model.planItems : model.freeActions;
    return (scope || []).filter((item) => mode === 'all' || kindOf(item) === mode);
}
export function freeScopeIds(rows, items) {
    const ids = new Set((items || []).map((item) => String(item.itemId)));
    const selected = new Set();
    let complete = true;
    for (const row of rows) {
        const id = String(row.itemId || row.id || '');
        if (id && ids.has(id)) {
            selected.add(id);
        } else {
            const aliases = id ? (items || []).filter((item) => item.sourceRef?.sourceItemId === id) : [];
            if (aliases.length !== 1) {
                complete = false;
                continue;
            }
            selected.add(String(aliases[0].itemId));
        }
    }
    return { selected, complete: complete && selected.size === rows.length };
}

function catalogStamp(data) {
    return `${data?.db?.lastModified || 0}:${data?.db?.actions?.length || 0}:${data?.db?.routines?.length || 0}`;
}
export function renderLibrary(view, kindOf) {
    const { host, root } = view;
    const api = host.trainingCatalogPure;
    if (!api?.buildExerciseCatalog) return;
    const stamp = catalogStamp(host.data);
    if (view.catalogStamp !== stamp) {
        view.catalogStamp = stamp;
        view.catalog = api.buildExerciseCatalog(host.data?.db || {});
    }
    const query = root.querySelector('.tw-search input')?.value || '';
    const routine = view.library === 'routine';
    root.querySelector('.tw-gear').hidden = routine;
    root.querySelector('.tw-library > button').hidden = routine;
    if (routine) {
        const needle = query.trim().toLowerCase();
        view.routines = (host.data?.db?.routines || []).filter((record) => record && !record.deleted
            && [record.name, ...(record.tags || [])].join(' ').toLowerCase().includes(needle)).slice(0, 4);
        fill(view.slot('library'), view.routines.map((record, index) => rowMarkup({
            name: record.name, desc: `${record.actions?.length || 0} 个动作`,
            attributes: `data-tw-routine="${index}"`, suffix: '查看并导入 ' + record.name
        })).join('') || '<p class="tw-empty">暂无匹配方案</p>');
        return;
    }
    const choices = api.searchExerciseCatalog(view.catalog, { sourceFilter: view.library, query });
    view.choices = filterEquipment(view, choices.filter(it => !['daily-plan', 'confirmed-ai', 'routine'].includes(it.kind)));
    fill(view.slot('library'), view.choices.map((item, index) => rowMarkup({
        name: item.name, desc: item.dosage || item.routineName || item.sourceLabel,
        kind: kindOf(item), attributes: item.policy?.blocked ? '' : `data-tw-choice="${index}"`, suffix: '查看并导入 ' + item.name
    })).join('') || '<p class="tw-empty">暂无匹配动作</p>');
}

export function renderHub(view, state, model, kindOf) {
    const { root, host, old } = view;
    const by = (s) => root.querySelector(s);
    const plan = model.source === 'plan' ? model.selectedPlan : null;
    const cardio = state.mode === 'cardio';
    const logging = state.mode === 'strengthLog';
    const mode = cardio ? 'cardio' : view.mode;
    const category = !cardio && !logging && mode !== 'all' ? labels[mode] : '';
    const rows = activeRows(model, mode, kindOf);
    const pending = rows.filter((item) => !plan || !['done', 'skipped'].includes(item.status));
    const done = plan ? rows.filter((item) => ['done', 'skipped'].includes(item.status)) : [];
    const sourceTitle = plan ? model.selectedPlanTitle : '自由训练';
    const title = cardio ? '低冲击有氧训练'
        : logging ? '补录力量训练' : category ? `${sourceTitle} · ${category}` : sourceTitle;
    view.text('title', title);
    const secondary = by('.tw-actions button[data-tw]');
    if (secondary) {
        secondary.dataset.tw = mode === 'strength' ? 'log' : mode === 'recovery' ? 'rx' : 'prepare';
        write(secondary.querySelector('.material-symbols-rounded'), mode === 'strength' ? 'edit_note' : mode === 'recovery' ? 'health_and_safety' : 'checklist');
        write(secondary.querySelector('span:last-child'), mode === 'strength' ? '补录力量' : mode === 'recovery' ? '查看处方' : '训练准备');
    }
    by('.tw-queue .tw-section-head small').hidden = !cardio;
    if (cardio) renderCardio(view);
    else {
        const minutes = (plan ? model.planMetrics : model.freeMetrics)?.minutes || 0;
        view.text('duration', minutes ? `预计 ${minutes} 分钟` : '时长待定');
        view.text('queueTitle', logging ? '力量训练补录' : `${category}待完成 · ${pending.length} 项`);
        write(by('[data-tw="progress"] span'), plan ? `待完成 ${pending.length} / ${rows.length} 项` : `${pending.length} 项`);
        const rx = by('[data-tw="rx"]');
        rx.hidden = !plan && !host.data?.db?.health?.rehabWeekly?.length;
        write(rx.querySelector('span'), plan?.rxVersion || plan?.prescriptionVersion ? `处方 ${plan.rxVersion || plan.prescriptionVersion}` : '处方');
    }
    let score = Number.NaN;
    try {
        const value = host.data?.recoveryIndex?.(host.data.db);
        if (typeof value === 'number') score = value;
    } catch {}
    write(by('.tw-top [data-tw="prepare"] span'), Number.isFinite(score)
        ? `准备 ${Math.round(score)}${Number.isFinite(model.pain) ? ' · 疼痛 ' + model.pain + '/10' : ''}`
        : '训练准备 · 数据不足');
    for (const button of root.querySelectorAll('[data-tw-mode]')) button.setAttribute('aria-pressed', String(button.dataset.twMode === mode));
    view.plans = model.todayPlans || [];
    const render = (item) => rowMarkup({
        name: item.name, kind: kindOf(item), desc: doseLine(item),
        attributes: plan && !['done', 'skipped'].includes(item.status)
            ? `data-tw-task="${esc(item.id)}"` : '',
        suffix: '开始 ' + item.name
    });
    const emptyPlanText = category
        ? (done.length ? `${category}没有待完成动作，已处理的动作见下方。` : `当前计划没有${category}动作。可切回「全部」查看其他动作。`)
        : '暂无待完成动作';
    fill(view.slot('queue'), !plan ? ''
        : (pending.map(render).join('') || `<p class="tw-empty">${esc(emptyPlanText)}</p>`)
        + (done.length ? `<details class="tw-done"><summary>已完成 / 跳过 · ${done.length} 项</summary>${done.map(render).join('')}</details>` : ''));
    by('[data-tw="manage"]').hidden = cardio || logging;
    by('.tw-queue [data-tw="add"]').hidden = cardio || logging || Boolean(plan);
    by('.tw-queue [data-tw="resume"]').hidden = !view.active && state.status !== 'resume';
    old.play.hidden = logging || view.active;
    let scopeReady = true;
    old.list.hidden = Boolean(plan) || cardio || logging;
    if (old.list.hidden) {
        if (old.list.firstChild) old.list.replaceChildren();
    } else {
        host.trainingUi?.renderWorkbench?.();
        const cards = old.list.querySelectorAll('.tw-draft-entry[data-item-id]');
        if (mode === 'all') {
            for (const card of cards) card.hidden = false;
        } else {
            const draft = host.data?.db?.workoutDrafts?.find((item) => item?.id === 'draft-free' && !item.deleted);
            const scope = freeScopeIds(pending, draft?.items);
            scopeReady = scope.complete && host.workoutEngine?.supportsCanonicalIntent === true;
            for (const card of cards) card.hidden = !scope.selected.has(card.dataset.itemId);
        }
    }
    const emptyFree = by('[data-tw-text="freeEmpty"]');
    emptyFree.hidden = Boolean(!category || plan || pending.length);
    if (!emptyFree.hidden) {
        view.text('freeEmpty', `自由清单里还没有${category}动作。可添加动作，或切回「全部」。`);
        old.list.hidden = true;
    }
    renderLibrary(view, kindOf);
    renderHistory(view);
    return { plan, next: pending[0], count: pending.length, cardio, logging, scopeReady, category };
}

export function renderLive(view, state, stepLabel) {
    const { host, root, old, heroActions, liveControls } = view;
    const playing = liveStates.has(state.status);
    view.active = playing;
    if (!playing) view.minimized = false;
    const visible = playing && !view.minimized;
    view.ambient.hidden = visible;
    view.hub.hidden = visible;
    view.live.hidden = !visible;
    view.bar.hidden = !playing || (visible && root.classList.contains('active'));
    const focus = root.ownerDocument.activeElement;
    const moved = place(visible ? liveControls : heroActions, old.play,
        visible ? old.skip : heroActions.firstChild);
    if (moved && focus === old.play && !old.play.hidden) old.play.focus({ preventScroll: true });
    old.play.hidden = playing && !visible;
    view.dialWanted = visible && root.classList.contains('active');
    if (!view.dialWanted) view.dialStop?.();
    else import('./tide-progress.js').then(m => m.syncDial(view), e => host.errorBus?.report?.('workout.tide.progress', e));
    if (view.dismissInfo && visible === Boolean(view.infoOnHub)) view.dismissInfo();
    if (!visible) return visible;
    const session = host.trainingRuntime?.getSession?.();
    const phase = session?.phases?.[session.cursor];
    view.text('category', kindLabel[state.focus] || (state.mode === 'cardio' ? '有氧' : '训练'));
    view.text('step', session?.phases?.length ? `${session.cursor + 1} / ${session.phases.length} 阶段` : '训练进行中');
    root.querySelector('.tw-rail span').style.setProperty('--tw-progress', session?.phases?.length
        ? Math.min(100, session.cursor * 100 / session.phases.length) + '%' : '0%');
    const complete = view.live.querySelector('[data-tw="complete"]');
    const rest = state.status === 'resting';
    complete.hidden = !rest && phase?.completion !== 'user';
    write(complete.querySelector('span:last-child'), rest ? '跳过休息' : stepLabel);
    const clockLabel = state.status === 'paused' ? '已暂停'
        : state.mode === 'cardio' ? '有氧计时'
        : rest ? '休息倒计时'
        : phase?.completion === 'user' ? '工作中 · 手动计次' : '工作中 · 计时';
    const status = old.timer.querySelector('#statusText');
    status.dataset.twLabel = clockLabel;
    status.setAttribute('aria-label', clockLabel);
    view.text('clockKind', state.mode === 'cardio' ? '有氧用时' : rest ? '剩余休息' : phase?.completion === 'user' ? '当前计次' : '剩余时间');
    const realPlan = session?.draftSnapshot?.title || session?.draftSnapshot?.name || view.model?.selectedPlanTitle;
    view.text('livePlan', realPlan && view.model?.source === 'plan' ? realPlan : '');
    const nextCard = old.timer.querySelector('[data-tw-next-card]');
    const next = rest && session?.phases?.[session.cursor + 1];
    nextCard.hidden = !next?.itemName;
    if (next?.itemName) write(nextCard, '接下来 · ' + next.itemName);
    view.live.querySelector('[data-tw="feedback"]').hidden = state.mode === 'cardio';
    old.skip.disabled = state.mode === 'cardio';
    return visible;
}
