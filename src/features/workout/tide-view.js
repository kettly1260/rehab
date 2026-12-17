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
            <header class="tw-top"><span>训练</span>${action('prepare', '训练准备', 'shield')}</header>
            <div class="tw-modes" role="group" aria-label="训练模式"></div>
            <details class="tw-planpick">
                <summary><h1 id="workoutPageTitle"><span data-tw-text="title">自由训练</span>${icon('expand_more')}</h1></summary>
                ${slot('plans')}
            </details>
            <div class="tw-meta">${icon('schedule')}<span data-tw-text="duration"></span>${action('progress', '训练清单')}${action('rx', '处方')}</div>
            <div class="tw-actions">${action('prepare', '训练准备', 'checklist')}</div>
        </div>
        <div class="tw-content">
            <section class="tw-queue" aria-label="训练清单">
                ${action('resume', '继续训练', 'history')}
                <header class="tw-section-head"><h2 data-tw-text="queueTitle">训练清单</h2><button type="button" data-tw="add" data-v7-workout-editor-toggle>${icon('add')}<span>添加</span></button></header>
                ${slot('queue')}
                <details class="tw-manage"><summary>管理清单与手动设置 ${icon('expand_more')}</summary></details>
                <div class="tw-config"></div>
            </section>
            <section class="tw-library" aria-label="动作与方案库">
                <header class="tw-section-head"><h2>动作与方案库</h2>${action('new', '新建动作', 'add')}</header>
                <div class="tw-lib-tabs" role="group" aria-label="库分类">${Object.entries(libraries).map(([key, label]) =>
                    `<button type="button" data-tw-library="${key}" aria-pressed="${key === 'all'}">${label}</button>`).join('')}</div>
                <label class="tw-search">${icon('search')}<input type="search" placeholder="搜索动作、部位或器械" aria-label="搜索动作、部位或器械"></label>
                ${slot('library')}
                ${action('add', '展开完整动作库', 'chevron_right')}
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
            <div class="tw-live-controls"></div>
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

export function mountTideWorkout(root, host) {
    const mounted = views.get(root);
    if (mounted) return mounted;
    const select = (s) => root.querySelector(s);
    const old = {
        timer: select('.timer-panel'), controls: select('.workout-controls'),
        strength: select('#strengthCard'), list: select('#currentActionList'), routine: select('.routine-tool'),
        cardio: select('.cardio-card'), log: select('#strengthLogCard'),
        strengthBtn: select('#modeStrengthBtn'), cardioBtn: select('#modeCardioBtn'), logBtn: select('#modeStrengthLogBtn'),
        play: select('#playBtn'), stop: select('#stopBtn'), prev: select('#prevBtn'), skip: select('.timer-panel .skip-btn'),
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
    const stopIcon = old.stop.querySelector('.material-symbols-rounded');
    if (stopIcon) stopIcon.classList.add('tw-stop-icon');
    old.stop.append(root.ownerDocument.createTextNode('结束训练'));
    old.controls.querySelector('.fab-play-aura')?.remove();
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
    part('.tw-manage').before(old.list);
    move(part('.tw-manage'), old.strength, old.routine);
    move(part('.tw-config'), old.cardio, old.log);
    // Move the real legacy references, do not clone timer, state or form controls.
    const ring = root.ownerDocument.createElement('div');
    ring.className = 'tw-ring';
    const clock = old.timer.querySelector('#mainTime');
    const elapsed = old.timer.querySelector('.timer-stats');
    clock.setAttribute('role', 'timer');
    old.timer.insertBefore(ring, clock);
    move(ring, clock, elapsed);
    liveWrap.insertBefore(old.timer, liveControls);
    liveControls.classList.add('workout-controls');
    move(liveControls, old.prev, old.skip);
    old.voice.innerHTML = icon('volume_up');
    liveHead.append(old.pip, old.voice);
    liveFoot.prepend(old.stop);
    liveFoot.append(old.wake);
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
    if (view.library === 'routine') {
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
    view.choices = choices.filter((it) => view.library !== 'all' || !['daily-plan', 'confirmed-ai', 'routine'].includes(it.kind)).slice(0, 4);
    fill(view.slot('library'), view.choices.map((item, index) => rowMarkup({
        name: item.name, desc: item.dosage || item.routineName || item.sourceLabel,
        kind: kindOf(item), attributes: item.policy?.blocked ? '' : `data-tw-choice="${index}"`, suffix: '查看并导入 ' + item.name
    })).join('') || '<p class="tw-empty">暂无匹配动作</p>');
}
function renderHistory(view) {
    const d = view.host.data;
    const history = d?.db?.history || [];
    const stamp = `${d?.db?.lastModified || 0}:${history.length}`;
    if (view.historyStamp === stamp) return;
    view.historyStamp = stamp;
    const active = history.filter((record) => record && !record.deleted && !record.deletedAt);
    const today = d?.logicalDateKey?.();
    const counts = new Map();
    for (const record of active) {
        const key = d?.historyDayKey?.(record) || record.dayKey;
        if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    const start = new Date(today + 'T00:00:00Z').getTime();
    const bars = Number.isFinite(start) ? Array.from({ length: 7 }, (_, i) => {
        const key = new Date(start - (6 - i) * 86400000).toISOString().slice(0, 10);
        const count = counts.get(key) || 0;
        return `<span class="${count ? 'is-used' : ''}" role="listitem" aria-label="${key}：${count} 次"><i></i><small>${key.slice(-2)}</small></span>`;
    }).join('') : '';
    const recent = active.slice(0, 3);
    fill(view.slot('history'), (bars ? `<div class="tw-days" role="list" aria-label="近七天训练记录">${bars}</div>` : '') + (recent.map((record) => rowMarkup({
        name: record.actions?.[0]?.name || '训练记录',
        kind: record.mode === 'cardio' ? 'cardio' : 'strength',
        desc: `${d.historyDayKey?.(record) || record.dayKey || ''} · ${Math.round((record.duration || 0) / 60)} 分钟`
    })).join('') || '<p class="tw-empty">完成训练后，这里会显示最近记录。</p>'));
}

export function renderHub(view, state, model, kindOf) {
    const { root, host, old } = view;
    const by = (s) => root.querySelector(s);
    const plan = model.source === 'plan' ? model.selectedPlan : null;
    const cardio = state.mode === 'cardio';
    const logging = state.mode === 'strengthLog';
    const mode = cardio ? 'cardio' : view.mode;
    const rows = activeRows(model, mode, kindOf);
    const pending = rows.filter((item) => !plan || !['done', 'skipped'].includes(item.status));
    const done = plan ? rows.filter((item) => ['done', 'skipped'].includes(item.status)) : [];
    const title = cardio ? by('#cardioType')?.selectedOptions?.[0]?.textContent?.replace(/\s*\d+(?:\.\d+)?\s*MET.*/, '') || '有氧训练'
        : logging ? '补录力量训练' : plan ? model.selectedPlanTitle : '自由训练';
    view.text('title', title);
    const minutes = cardio ? Number(by('#cardioTarget')?.value || 0)
        : (plan ? model.planMetrics : model.freeMetrics)?.minutes || 0;
    view.text('duration', minutes ? `${cardio ? '目标' : '预计'} ${minutes} 分钟` : '时长待定');
    view.text('queueTitle', cardio ? '有氧配置' : logging ? '力量训练补录' : `待完成 · ${pending.length} 项`);
    const progress = by('[data-tw="progress"] span');
    write(progress, cardio ? '有氧训练' : plan ? `待完成 ${pending.length} / ${rows.length} 项` : `${pending.length} 项`);
    const rx = by('[data-tw="rx"]');
    rx.hidden = !plan && !host.data?.db?.health?.rehabWeekly?.length;
    write(rx.querySelector('span'), plan?.rxVersion || plan?.prescriptionVersion ? `处方 ${plan.rxVersion || plan.prescriptionVersion}` : '处方');
    let score = Number.NaN;
    try {
        const value = host.data?.recoveryIndex?.(host.data.db);
        if (typeof value === 'number') score = value;
    } catch {}
    write(by('.tw-top [data-tw="prepare"] span:last-child'), Number.isFinite(score)
        ? `准备 ${Math.round(score)}${Number.isFinite(model.pain) ? ' · 疼痛 ' + model.pain + '/10' : ''}`
        : '训练准备 · 数据不足');
    for (const button of root.querySelectorAll('[data-tw-mode]')) button.setAttribute('aria-pressed', String(button.dataset.twMode === mode));
    view.plans = model.todayPlans || [];
    fill(view.slot('plans'), `${view.plans.map((item, index) => `<button type="button" data-tw-plan="${index}" aria-pressed="${item.id === plan?.id}">${esc(item.title || '今日计划')}</button>`).join('')}
        <button type="button" data-tw="free" aria-pressed="${!plan}">自由训练</button>`);
    const render = (item) => rowMarkup({
        name: item.name, kind: kindOf(item), desc: doseLine(item),
        attributes: plan && !['done', 'skipped'].includes(item.status)
            ? `data-tw-task="${esc(item.id)}"` : '',
        suffix: '开始 ' + item.name
    });
    fill(view.slot('queue'), !plan ? ''
        : (pending.map(render).join('') || '<p class="tw-empty">暂无待完成动作</p>')
        + (done.length ? `<details class="tw-done"><summary>已完成 / 跳过 · ${done.length} 项</summary>${done.map(render).join('')}</details>` : ''));
    by('.tw-manage').hidden = cardio || logging;
    by('.tw-queue [data-tw="add"]').hidden = cardio || logging || Boolean(plan);
    by('.tw-queue [data-tw="resume"]').hidden = !view.active && state.status !== 'resume';
    old.play.hidden = logging || view.active;
    let scopeReady = true;
    old.list.hidden = Boolean(plan) || cardio || logging;
    if (old.list.hidden) {
        if (old.list.firstChild) old.list.replaceChildren();
    } else {
        host.trainingUi?.renderWorkbench?.();
        const cards = old.list.querySelectorAll('.tu-item-card[data-item-id]');
        if (mode === 'all') {
            for (const card of cards) card.hidden = false;
        } else {
            const draft = host.data?.db?.workoutDrafts?.find((item) => item?.id === 'draft-free' && !item.deleted);
            const scope = freeScopeIds(pending, draft?.items);
            scopeReady = scope.complete && host.workoutEngine?.supportsCanonicalIntent === true;
            for (const card of cards) card.hidden = !scope.selected.has(card.dataset.itemId);
        }
    }
    renderLibrary(view, kindOf);
    renderHistory(view);
    return { plan, next: pending[0], count: pending.length, cardio, logging, scopeReady };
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
    view.live.querySelector('[data-tw="feedback"]').hidden = state.mode === 'cardio';
    old.skip.disabled = state.mode === 'cardio';
    return visible;
}
