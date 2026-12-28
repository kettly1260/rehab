import { renderCardio } from './tide-cardio.js';
import { emptyPlanScope, paintPreparationSummary, renderHistory, renderModeAction, syncEquipment } from './tide-context.js';
import { selectWorkoutLibraryRows } from './tide-library-sheet.js';
export { mountWorkoutPlanFeedback } from './tide-plan-feedback.js';

const views = new WeakMap();
// Paths from the frozen Tide shell. Workout controls do not need an icon font.
const paths = {
    chevron_left: 'm15 5-7 7 7 7',
    chevron_right: 'm9 5 7 7-7 7',
    expand_more: 'M5 9l7 7 7-7',
    play_arrow: 'M6 5q0-3 2.6-1.6l11 7q2.4 1.6 0 3.2l-11 7Q6 22 6 19Z',
    pause: 'M9 5v14M15 5v14',
    stop: 'M6.5 6.5h11v11h-11z',
    skip_next: 'M6 5v14M9.5 6.5 18 12l-8.5 5.5z',
    skip_previous: 'M18 5v14M14.5 6.5 6 12l8.5 5.5z',
    check: 'm4.5 12 5 5 10-10',
    add: 'M12 3v18M3 12h18',
    schedule: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM12 6.5V12l3.7 2.4',
    checklist: 'M4 6h16M4 12h16M4 18h11',
    picture_in_picture_alt: 'M3 6h18v12H3zM13 12h6v4h-6z',
    volume_up: 'M4 10v4h3l4 3V7L7 10H4Zm11-1a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11',
    volume_off: 'M4 10v4h3l4 3V7L7 10H4Zm11 0 4 4m0-4-4 4',
    screen: 'M3 5h18v11H3zM6 4v2m12-2v2M9 20h6',
    wave: 'M3 14c2.6 0 2.6-3.4 5.2-3.4S10.8 14 13.4 14s2.6-3.4 5.2-3.4S21.2 14 24 14',
    search: 'M20 20l-3.6-3.6M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
    history: 'M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 7.5V12l3 1.8',
    fitness_center: 'm6 18 12-12M3 14l7 7M14 3l7 7M2 17l5 5M17 2l5 5M5 12l7 7M12 5l7 7',
    directions_run: 'M17 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 17 4ZM5 11l2-3 5-1 4 4h4m-8-4-2 6 5 2 1.5 6M3 18h4l2-3',
    shield: 'M12 3 20 6v6c0 5-3.4 7.6-8 9-4.6-1.4-8-4-8-9V6Zm-3 9 2.2 2.2L15.5 10',
    leg: 'M7 15a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 7 15ZM4 19h17M8 17h5l5-12M13 17l7-4',
    self_improvement: 'M13 4a1.7 1.7 0 1 1-3.4 0A1.7 1.7 0 1 1 13 4ZM11 8l-1 6-5 6m5-6 6 1 2 5M5 12l6-4 4 3 4-4',
    library_books: 'M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM17 4h2v16h-2'
};
const solid = new Set(['play_arrow', 'stop', 'skip_next', 'skip_previous']);
const icon = (name) => `<svg class="tw-symbol" data-glyph="${name}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${paths[name]}" fill="${solid.has(name) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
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
            <header class="tw-top"><span>训练</span><i aria-hidden="true"></i><button type="button" data-tw="prepare" aria-haspopup="dialog"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9.5"/><path d="M8 14q4 5 8 0M8 9h2m4 0h2"/></svg><span>训练准备</span>${icon('expand_more')}</button></header>
            <div class="tw-modes" role="tablist" aria-label="训练模式"></div>
            <section class="tw-project" aria-labelledby="workoutPageTitle">
                <div class="tw-planpick">
                    <h1 id="workoutPageTitle"><button type="button" data-tw="plans" aria-haspopup="dialog"><span data-tw-text="title">自由训练</span>${icon('expand_more')}</button></h1>
                </div>
                <div class="tw-meta"><span class="tw-duration">${icon('schedule')}<span data-tw-text="duration"></span></span>${action('progress', '训练清单')}${action('rx', '处方')}</div>
                <div class="tw-actions">${action('prepare', '训练准备', 'checklist')}</div>
            </section>
        </div>
        <div class="tw-content">
            <section class="tw-queue" id="twModePanel" role="tabpanel" aria-labelledby="twMode-all">
                ${action('resume', '继续训练', 'history')}
                <header class="tw-section-head"><h2 data-tw-text="queueTitle">训练清单</h2><small hidden>保存门槛 ≥ 20 秒</small><button type="button" data-tw="add" data-v7-workout-editor-toggle>${icon('add')}<span>添加</span></button>${action('manage', '管理', 'expand_more')}</header>
                ${slot('queue')}
                <p class="tw-empty" data-tw-text="freeEmpty" role="status" hidden></p>
                <div class="tw-form-storage" hidden></div>
                <div class="tw-config"></div>
            </section>
            <section class="tw-library" aria-label="动作与方案库">
                <header class="tw-section-head"><h2>动作与方案库</h2>${action('new', '新建动作', 'add')}</header>
                <div class="tw-lib-tabs" role="tablist" aria-label="库分类">${Object.entries(libraries).map(([key, label]) =>
                    `<button type="button" id="twLibrary-${key}" role="tab" data-tw-library="${key}" aria-controls="twLibraryPanel" aria-selected="${key === 'all'}" tabindex="${key === 'all' ? 0 : -1}">${label}</button>`).join('')}</div>
                <label class="tw-search">${icon('search')}<input type="search" placeholder="搜索动作、部位或器械" aria-label="搜索动作、部位或器械"></label>
                <div class="tw-chips tw-gear" role="group" aria-label="按器械筛选" hidden></div>
                <div id="twLibraryPanel" data-tw-slot="library" role="tabpanel" aria-labelledby="twLibrary-all"></div>
                ${action('more', '查看全部动作', 'chevron_right')}
            </section>
            <section class="tw-history" aria-label="训练节奏与历史">
                <header class="tw-section-head"><h2>训练节奏与历史</h2><div class="tw-log"></div></header>
                ${slot('history')}
                ${action('history', '全部训练历史与趋势', 'chevron_right')}
            </section>
            <button type="button" class="tw-principle" data-tw="rx" aria-haspopup="dialog">
                <span class="tw-principle-head">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s7-3.6 7-10V5l-7-3-7 3v7c0 6.4 7 10 7 10Z"/><path d="m9 12 2 2 4-4"/></svg>
                    <strong>处方原则</strong>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18 18 6M8 6h10v10"/></svg>
                </span>
                <span>训练以最新有效处方为准。自由训练和本次调整不会改写处方；开始训练前仍会校验当前动作。</span>
            </button>
        </div>
    </div>
`;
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
        : /^\d+\/\d+$/.test(raw) ? raw.split('/')[1] + ' 次' : raw;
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
    const live = select('[data-tw-owner="tide-live"]');
    if (!live) throw new Error('训练执行视图尚未就绪');
    const modes = part('.tw-modes');
    const heroActions = part('.tw-actions');
    const liveControls = live.querySelector('.tw-live-controls');
    const chips = Object.entries(labels).map(([key, label]) => {
        const node = key === 'strength' ? old.strengthBtn : key === 'cardio' ? old.cardioBtn : root.ownerDocument.createElement('button');
        node.type = 'button';
        node.className = '';
        node.removeAttribute('onclick');
        node.id ||= 'twMode-' + key;
        node.setAttribute('role', 'tab');
        node.setAttribute('aria-controls', 'twModePanel');
        node.removeAttribute('aria-pressed');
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
    // The native Tide execution owner already holds all runtime outputs and controls.
    // Keep the original runtime hooks, but display Tide's own vector controls.
    for (const [button, glyphs] of [
        [old.prev, ['skip_previous']], [old.skip, ['skip_next']],
        [old.play, ['play_arrow', 'pause']], [old.pip, ['picture_in_picture_alt']],
        [old.voice, ['volume_up', 'volume_off']], [old.wake, ['screen']]
    ]) button.insertAdjacentHTML('afterbegin', glyphs.map(icon).join(''));
    heroActions.prepend(old.play);
    root.classList.add('tide-workout');
    // Remove only obsolete staging siblings, preserving the live owner in place.
    for (const node of Array.from(root.childNodes)) if (node !== live) node.remove();
    root.insertBefore(ambient, live);
    root.insertBefore(hub, live);

    const bar = root.ownerDocument.createElement('aside');
    bar.className = 'tw-minibar';
    bar.hidden = true;
    bar.setAttribute('aria-label', '正在进行的训练');
    bar.innerHTML = `${icon('wave')}<div class="tw-minibar-copy"><strong></strong><small></small></div>
        <div class="tw-minibar-actions">
            <button type="button" data-tray="return" aria-label="回到训练">回到执行</button>
            <button type="button" data-tray="pause" aria-label="暂停" title="暂停">${icon('pause')}${icon('play_arrow')}</button>
            <button type="button" data-tray="pip" aria-label="小窗" title="小窗" aria-pressed="false">${icon('picture_in_picture_alt')}</button>
            <button type="button" data-tray="stop" aria-label="结束" title="结束训练">${icon('stop')}</button>
        </div><div class="tw-minibar-rail" aria-hidden="true"><i></i></div>`;
    root.ownerDocument.body.append(bar);
    const view = { root, host, old, ambient, hub, live, bar, heroActions, liveControls, mode: 'all', library: 'all',
        plans: [], choices: [], active: false, minimized: false, historyStamp: null, catalogStamp: null,
        paintClockLabel,
        text: (key, value) => write(select(`[data-tw-text="${key}"]`), value),
        slot: (key) => select(`[data-tw-slot="${key}"]`),
        onReturn: () => {} };
    const returnButton = bar.querySelector('[data-tray="return"]');
    const pauseButton = bar.querySelector('[data-tray="pause"]');
    const pipButton = bar.querySelector('[data-tray="pip"]');
    const stopButton = bar.querySelector('[data-tray="stop"]');
    const barTitle = bar.querySelector('.tw-minibar-copy strong');
    const barState = bar.querySelector('.tw-minibar-copy small');
    const barRail = bar.querySelector('.tw-minibar-rail');
    const time = old.timer.querySelector('#sessionTime');
    view.syncBar = (away = false) => {
        const workout = host.workout;
        const cardio = host.cardio;
        const running = Boolean(workout?.isPlaying || cardio?.isRunning);
        const owned = !host.workoutTabLock || host.workoutTabLock.hasOwnership?.();
        const hidden = !running || !owned || (!away && root.classList.contains('active') && !view.minimized);
        if (bar.hidden !== hidden) bar.hidden = hidden;
        if (bar.hidden) return;
        const isCardio = Boolean(cardio?.isRunning);
        const paused = isCardio ? cardio.isPaused : workout?.isPaused;
        const run = isCardio ? null : host.trainingRuntime?.getSession?.();
        const phase = run?.phases?.[run.cursor];
        const items = run?.draftSnapshot?.items || [];
        const name = phase?.itemName || host.workoutEngine?.state?.activeAction?.name;
        const title = isCardio ? '有氧训练'
            : run?.draftSnapshot?.title || run?.draftSnapshot?.name
                || (view.model?.source === 'plan' && view.model.selectedPlanTitle) || '自由训练';
        const summary = name && name !== title ? title + ' · ' + name : title;
        const elapsed = isCardio ? host.cardioPure.formatDurationParts(cardio.seconds).label : time?.textContent?.trim() || '00:00';
        const status = paused ? '已暂停' : phase && phase.kind !== 'work' && phase.completion === 'timer' ? '休息中' : '进行中';
        write(barTitle, summary);
        write(barState, '总用时 ' + elapsed + ' · ' + status);
        const label = paused ? '继续' : '暂停';
        if (pauseButton.getAttribute('aria-label') !== label) {
            pauseButton.setAttribute('aria-label', label);
            pauseButton.title = label;
        }
        if (pauseButton.getAttribute('aria-pressed') !== String(Boolean(paused))) pauseButton.setAttribute('aria-pressed', String(Boolean(paused)));
        const position = items.findIndex(item => item.itemId === phase?.itemId);
        const target = 60 * Number(host.data?.db?.cardio?.target || 0);
        const fraction = isCardio && target > 0 ? Number(cardio.seconds || 0) / target : position >= 0 ? (position + 1) / items.length : 0;
        const percent = Math.round(Math.max(0, Math.min(1, fraction)) * 100) + '%';
        if (barRail.style.getPropertyValue('--tw-tray-progress') !== percent) barRail.style.setProperty('--tw-tray-progress', percent);
        const pipActive = String(Boolean(workout?.isPipActive?.()));
        if (pipButton.getAttribute('aria-pressed') !== pipActive) pipButton.setAttribute('aria-pressed', pipActive);
    };
    returnButton.onclick = () => view.onReturn();
    bar.addEventListener('click', event => {
        if (!bar.hidden && !event.target.closest?.('button')) view.onReturn();
    });
    pauseButton.onclick = () => {
        if (bar.hidden || !host.workout?.isPlaying) return;
        host.workout.setTrainingPaused?.(!(host.cardio?.isRunning ? host.cardio.isPaused : host.workout.isPaused));
        view.syncBar();
    };
    pipButton.onclick = () => {
        if (bar.hidden || !host.workout?.isPlaying) return;
        Promise.resolve(host.workout.togglePip?.()).then(() => view.syncBar(),
            e => host.errorBus?.report?.('workout.tide.tray-pip', e));
    };
    stopButton.onclick = () => { if (!bar.hidden) view.onBarStop?.(stopButton); };
    // The tray outlives the Workout route, so workout state and elapsed time
    // must not rely on that route's disposed listeners.
    host.addEventListener('workout:state', () => view.syncBar());
    if (host.MutationObserver) {
        let frame = null;
        const observer = new host.MutationObserver(() => {
            if (frame !== null) return;
            frame = host.requestAnimationFrame(() => { frame = null; view.syncBar(); });
        });
        observer.observe(root, { attributes: true, attributeFilter: ['class'] });
        if (time) observer.observe(time, { childList: true, characterData: true, subtree: true });
        observer.observe(old.pip, { attributes: true, attributeFilter: ['class','aria-pressed'] });
    }
    views.set(root, view);
    return view;
}

export function tideView(root) {
    return views.get(root);
}

export function setWorkoutTabs(root, selector, dataset, key) {
    for (const tab of root.querySelectorAll(selector)) {
        const selected = tab.dataset[dataset] === key;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        if (selected) root.querySelector('#' + tab.getAttribute('aria-controls'))?.setAttribute('aria-labelledby', tab.id);
    }
}

const kindIcon = { strength: 'fitness_center', recovery: 'leg', stretch: 'self_improvement', cardio: 'directions_run' };
function rowMarkup({ name, desc, kind = '', attributes = '', suffix = '', first = false, status = '', duration = '' }) {
    return `<div class="tw-row tw-plan-row" data-tw-kind="${kindIcon[kind] ? kind : 'strength'}"${first ? ' data-tw-first="true"' : ''}>
        <span class="tw-row-icon">${icon(kindIcon[kind] || 'fitness_center')}</span>
        <span class="tw-row-main"><span class="tw-plan-title"><b>${esc(name || '训练动作')}</b>${kindIcon[kind] ? `<em>${labels[kind]}</em>` : ''}
            ${status ? `<small class="tw-plan-status">${status}</small>` : ''}</span>
            <small>${esc(desc)}</small></span>
        ${duration ? `<span class="tw-plan-duration" title="计时动作及组间休息，不含下一动作前休息">${esc(duration)}</span>` : ''}
        ${attributes ? `<button type="button" ${attributes} aria-label="${esc(suffix || '打开 ' + name)}"><span class="tw-plan-play">${icon('play_arrow')}</span></button>` : ''}
    </div>`;
}
// Only show a duration where the authoritative dose gives a finite,
// timed single hold with known inter-set rest. Never invent manual tempo.
function timedPlanDuration(row) {
    const spec = row.spec;
    if (row.invalidSpec || !spec || spec.mode !== 'hold' || spec.isAlt || Number(spec.reps) !== 1) return '';
    const sets = Number(spec.sets), work = Number(spec.work), rest = Number(spec.actionRest);
    if (!Number.isInteger(sets) || sets < 1 || !Number.isFinite(work) || work <= 0 ||
        spec.actionRest == null || !Number.isFinite(rest) || rest < 0) return '';
    const seconds = sets * work + (sets - 1) * rest;
    if (!Number.isFinite(seconds)) return '';
    return seconds >= 60 ? '约 ' + Math.round(seconds / 60) + ' 分钟' : Math.round(seconds) + ' 秒';
}
function libraryRow({ name, desc, glyph, kind = '', trail = '', trigger = '' }) {
    const el = trigger ? 'button' : 'div';
    return `<${el} class="tw-library-row"${kindIcon[kind] ? ' data-tw-kind="' + kind + '"' : ''}${trigger ? ' type="button" aria-haspopup="dialog" ' + trigger : ''}>
        <span class="tw-row-icon">${icon(glyph)}</span>
        <span class="tw-row-main"><b>${esc(name)}</b>${desc ? `<small>${esc(desc)}</small>` : ''}</span>
        ${trail ? `<span class="tw-row-trail">${esc(trail)}</span>` : ''}
        ${trigger ? `<span class="tw-row-end">${icon('chevron_right')}</span>` : ''}
    </${el}>`;
}
function doseLine(row) {
    const dose = row.spec || row;
    if (row.invalidSpec || (!dose.reps && !dose.work)) return '待补剂量';
    const reps = Number(dose.reps || 0);
    const sec = Number(dose.work || 0);
    const mode = String(dose.mode || '');
    const hold = mode ? mode === 'hold' || mode === 'alt-hold' : sec > 0 && reps <= 1;
    const summary = `${Math.max(1, Number(dose.sets || 1))} 组 × ${hold ? (reps > 1 ? reps + ' × ' : '') + sec + ' 秒' : reps + ' 次'}`;
    const weight = Number(dose.weight);
    const rpe = Number(dose.targetRpe);
    const unit = dose.weightUnit === 'lb' ? 'lb' : dose.weightUnit === 'band' ? '档' : 'kg';
    return [summary, dose.actionRest ? '组间 ' + dose.actionRest + ' 秒' : '',
        Number.isFinite(weight) && weight > 0 ? '负荷' + weight + unit : '',
        Number.isFinite(rpe) && rpe >= 1 && rpe <= 10 ? '目标RPE ' + rpe : '',
        dose.isAlt || mode.startsWith('alt-') ? '双侧' : ''
    ].filter(Boolean).join(' · ');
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
    const routine = view.library === 'routine';
    root.querySelector('.tw-search').hidden = routine;
    syncEquipment(view);
    const rows = selectWorkoutLibraryRows(view);
    const more = root.querySelector('[data-tw="more"]');
    more.hidden = routine && rows.length <= 4;
    more.setAttribute('aria-haspopup', 'dialog');
    write(more.querySelector('span:last-child'), (routine ? '查看全部方案' : '查看全部动作') + '（' + rows.length + ' 项）');
    if (routine) {
        view.routines = rows.slice(0, 4);
        fill(view.slot('library'), view.routines.map((record, index) => libraryRow({
            name: record.name, desc: record.note || record.description || '', glyph: 'library_books',
            trail: `${record.actions?.length || 0} 项`, trigger: `data-tw-routine="${index}"`
        })).join('') || '<p class="tw-empty">暂无匹配方案</p>');
        return;
    }
    view.choices = rows.slice(0, 4);
    fill(view.slot('library'), view.choices.map((item, index) => libraryRow({
        name: item.name, desc: item.dosage || item.routineName || item.sourceLabel,
        glyph: kindIcon[kindOf(item)] || 'fitness_center', kind: kindOf(item),
        trigger: item.policy?.blocked ? '' : `data-tw-choice="${index}"`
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
    renderModeAction(root, mode);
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
    paintPreparationSummary(view, model);
    setWorkoutTabs(root, '[data-tw-mode]', 'twMode', mode);
    view.plans = model.todayPlans || [];
    const render = (item) => rowMarkup({
        name: item.name, kind: kindOf(item), desc: doseLine(item),
        attributes: plan && !['done', 'skipped'].includes(item.status)
            ? `data-tw-task="${esc(item.id)}"` : '',
        suffix: '开始 ' + item.name, first: item === pending[0],
        status: item.status === 'done' ? '已完成' : item.status === 'skipped' ? '已跳过' : '',
        duration: timedPlanDuration(item)
    });
    fill(view.slot('queue'), !plan ? ''
        : (pending.map(render).join('') || `<p class="tw-empty">${esc(emptyPlanScope(category, done.length))}</p>`)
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
    renderLibrary(view, kindOf);
    renderHistory(view);
    return { plan, next: pending[0], count: pending.length, cardio, logging, scopeReady, category };
}

export function renderLive(view, state, stepLabel) {
    const { host, root, old, heroActions, liveControls } = view;
    const playing = liveStates.has(state.status);
    view.active = playing;
    // The hub remains mounted while an active session is minimized. Do not
    // re-render drafts (that regressed the running timer); lock only the
    // existing cardio controls before revealing the idle-looking hub.
    if (playing && state.mode === 'cardio') {
        const card = root.querySelector('#twCardio');
        for (const field of card?.querySelectorAll('input,[data-tw-cardio]') || []) {
            if (!field.disabled) field.disabled = true;
        }
        const start = card?.querySelector('.tw-start-cardio');
        if (start) start.hidden = true;
    }

    if (!playing) view.minimized = false;
    const visible = playing && !view.minimized;
    if (view.ambient.hidden !== visible) view.ambient.hidden = visible;
    if (view.hub.hidden !== visible) view.hub.hidden = visible;
    if (view.live.hidden === visible) view.live.hidden = !visible;
    view.syncBar();
    const focus = root.ownerDocument.activeElement;
    const moved = place(visible ? liveControls : heroActions, old.play,
        visible ? old.skip : heroActions.firstChild);
    if (moved && focus === old.play && !old.play.hidden) old.play.focus({ preventScroll: true });
    old.play.hidden = playing && !visible;
    view.dialWanted = visible && root.classList.contains('active');
    if (!view.dialWanted) view.dialStop?.();
    else if (view.progress) view.progress.syncDial(view);
    else if (!view.progressPending) {
        view.progressPending = import('./tide-progress.js').then(m => {
            view.progress = m;
            m.syncDial(view);
        }, e => host.errorBus?.report?.('workout.tide.progress', e)).finally(() => { view.progressPending = null; });
    }
    if (view.dismissInfo && visible === Boolean(view.infoOnHub)) view.dismissInfo();
    if (!visible) return visible;
    const session = host.trainingRuntime?.getSession?.();
    const phase = session?.phases?.[session.cursor];
    view.text('category', labels[state.focus] || '训练');
    const items = session?.draftSnapshot?.items || [];
    const itemIndex = items.findIndex(item => item.itemId === phase?.itemId);
    view.text('step', itemIndex >= 0 ? `${itemIndex + 1} / ${items.length} 训练进度` : '训练进行中');
    root.querySelector('.tw-rail span').style.setProperty('--tw-progress', itemIndex >= 0
        ? (itemIndex + 1) * 100 / items.length + '%' : '0%');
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
    status.dataset.twPhase = state.status;
    status.setAttribute('aria-label', clockLabel);
    view.text('clockKind', state.mode === 'cardio' ? '有氧用时' : rest ? '剩余休息' : phase?.completion === 'user' ? '目标次数' : '剩余时间');
    const equipment = items[itemIndex]?.equipment || host.workoutEngine?.state?.activeAction?.equipment;
    const set = phase?.totalSets ? '第 ' + (Number(phase.setIndex || 0) + 1) + ' / ' + phase.totalSets + ' 组' : '';
    view.text('liveSubtitle', [set, typeof equipment === 'string' ? equipment : ''].filter(Boolean).join(' · '));
    const realPlan = session?.draftSnapshot?.title || session?.draftSnapshot?.name || view.model?.selectedPlanTitle;
    view.text('livePlan', realPlan && view.model?.source === 'plan' ? realPlan : '');
    const nextCard = old.timer.querySelector('[data-tw-next-card]');
    const next = rest && session?.phases?.[session.cursor + 1];
    nextCard.hidden = !next?.itemName;
    if (next?.itemName) {
        write(nextCard.querySelector('small'), phase?.itemId === next.itemId ? '下一组预告' : '下一动作预告');
        write(nextCard.querySelector('strong'), next.itemName);
    }
    view.live.querySelector('[data-tw="feedback"]').hidden = state.mode === 'cardio';
    const skipSet = view.live.querySelector('[data-tw="skip"]');
    skipSet.hidden = state.mode === 'cardio' || rest || phase?.kind !== 'work';
    skipSet.disabled = state.mode === 'cardio';
    old.skip.disabled = state.mode === 'cardio';
    return visible;
}
