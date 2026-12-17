import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import path from 'node:path';

function read(file) {
    return readFileSync(path.join(process.cwd(), file), 'utf8');
}

test('today shell seeds only visible static skeletons', () => {
    const source = read('data-views.js');
    assert.match(source, /ensureTodayShellSkeleton/);
    assert.match(source, /today-shell-skeleton/);
    assert.doesNotMatch(source, /todayQuickActions|todayDietStatus|today-quick-skeleton/);
    assert.doesNotMatch(source, /shimmer|skeleton-shimmer|setInterval\(/);
});

test('history and today-view-core quick actions share weight-diet-cardio-ai order', () => {
    const history = read('history-view.js');
    const core = read('today-view-core.js');
    const historyDock = history.slice(history.indexOf('renderRecordQuickActions'), history.indexOf('renderTodayTimeline'));
    const coreDock = core.slice(core.indexOf('renderTodayActionDock'), core.indexOf('updateTodayV6Greet'));
    // plan-ui must not re-own the first-paint dock (sole owner is today-view-core)
    assert.doesNotMatch(read('plan-ui.js'), /^\s*renderTodayActionDock\s*\(/m);
    for (const chunk of [historyDock, coreDock]) {
        const weight = chunk.indexOf('记体重');
        const diet = chunk.indexOf('记饮食');
        const cardio = chunk.indexOf('记运动');
        const ai = chunk.indexOf('问 AI');
        assert.ok(weight >= 0 && diet > weight && cardio > diet && ai > cardio);
    }
});

test('V7 fills the visible Today slots and only mounts legacy panels on fallback', () => {
    const mounts = [];
    const mountAfter = (anchor) => (element) => { mounts.push([anchor, element.id]); elements[element.id] = element; };
    const elements = {
        todayOverview: { innerHTML: '', dataset: {}, removeAttribute() {}, after: mountAfter('todayOverview') },
        todayPlanStatus: { innerHTML: '', dataset: {}, removeAttribute() {}, after: mountAfter('todayPlanStatus') },
        todayTimeline: { innerHTML: '', dataset: {}, removeAttribute() {} },
        todayActivityLog: { innerHTML: '' },
        todayAiCard: { innerHTML: '', dataset: {}, removeAttribute() {} }
    };
    const context = {
        console,
        document: {
            readyState: 'complete',
            documentElement: { classList: { contains: (name) => name === 'rehab-v7-shell' }, dataset: {} },
            createElement: () => ({ innerHTML: '', dataset: {} }),
            getElementById(id) {
                return elements[id] || null;
            },
            querySelector() { return { id: 'today' }; },
            querySelectorAll() { return []; },
            addEventListener() {},
            removeEventListener() {}
        },
        window: {
            addEventListener() {},
            removeEventListener() {}
        },
        elements
    };
    context.globalThis = context;
    context.window.document = context.document;
    context.window.window = context.window;
    context.document.defaultView = context.window;
    vm.createContext(context);
    vm.runInContext(read('data-views.js'), context);
    vm.runInContext(read('today-view-core.js'), context);

    context.window.dataViews.ensureTodayShellSkeleton();
    assert.match(elements.todayOverview.innerHTML, /今日恢复/);
    assert.deepEqual(mounts, []);

    let record = false;
    let logRenders = 0;
    let hiddenRenders = 0;
    const core = context.window.dataTodayViewCore;
    const host = {
        ...core,
        renderPlanTodaySection() { return '<div class="hero" id="hero-ready">ready</div>'; },
        renderTodayActionDock() {
            hiddenRenders += 1;
            return core.renderTodayActionDock();
        },
        renderTodayV6PlanCard() { return '<div class="plan-card">plan</div>'; },
        renderTodayV6DietCard() { hiddenRenders += 1; return '<div class="diet-card">diet</div>'; },
        renderTodayCompletionTrend() { return '<div>trend</div>'; },
        renderTodayTimeline({ omitEmpty }) {
            assert.equal(omitEmpty, true);
            logRenders += 1;
            return record ? '<div class="timeline">timeline</div>' : '';
        },
        renderTodayAiReminder() { return '<div class="ai">ai</div>'; },
        bindPlanQuickRepeat() {},
        updateTodayV6Greet() {}
    };
    context.window.data = host;
    context.window.dataViews.renderTodayPage.call(host);

    assert.match(elements.todayOverview.innerHTML, /hero-ready/);
    assert.equal(elements.todayOverview.dataset.todayShell, 'ready');
    assert.equal(elements.todayActivityLog.innerHTML, '');
    assert.match(elements.todayAiCard.innerHTML, /class="ai"/);
    assert.equal(logRenders, 1);
    assert.equal(hiddenRenders, 0);

    record = true;
    context.window.dataViews.renderTodayPage.call(host);
    assert.equal(logRenders, 2);
    assert.match(elements.todayActivityLog.innerHTML, /class="timeline"/);
    assert.doesNotMatch(elements.todayAiCard.innerHTML, /class="timeline"/);
    assert.doesNotMatch(elements.todayTimeline.innerHTML, /class="timeline"/);
    assert.equal(hiddenRenders, 0);
    assert.deepEqual(mounts, []);

    record = false;
    context.window.dataViews.renderTodayPage.call(host);
    assert.equal(elements.todayActivityLog.innerHTML, '', 'Clearing the last record removes the old log node');
    assert.equal(logRenders, 3);

    context.window.dataViews.enableTodayLegacyFallback();
    assert.equal(context.document.documentElement.dataset.todayLegacyFallback, 'true');
    assert.deepEqual(mounts, [
        ['todayOverview', 'todayQuickActions'],
        ['todayPlanStatus', 'todayDietStatus']
    ]);
    assert.match(elements['todayQuickActions'].innerHTML, /data-q="weight"[\s\S]*data-q="diet"[\s\S]*data-q="cardio"[\s\S]*data-q="ai"/);
    assert.match(elements['todayDietStatus'].innerHTML, /class="diet-card"/);
    assert.equal(hiddenRenders, 2);
});


test('legacy Today fallback preserves focused and busy quick-action nodes', () => {
    const buttons = ['weight', 'diet', 'cardio', 'ai'].map((key) => ({
        dataset: { q: key },
        disabled: key === 'weight',
        textContent: key === 'weight' ? '加载中' : key
    }));
    const focused = buttons[0];
    let quickWrites = 0;
    const quickActions = {
        dataset: { todayShell: 'ready' },
        querySelectorAll(selector) { return selector === '[data-q]' ? buttons : []; },
        removeAttribute() {}
    };
    Object.defineProperty(quickActions, 'innerHTML', {
        get() { return '<div class="quick-dock">ready</div>'; },
        set() { quickWrites += 1; }
    });
    const elements = {
        todayOverview: { innerHTML: '', dataset: {}, removeAttribute() {} },
        todayQuickActions: quickActions,
        todayPlanStatus: { innerHTML: '', dataset: {}, removeAttribute() {} },
        todayDietStatus: { innerHTML: '', dataset: {}, removeAttribute() {} },
        todayTimeline: { innerHTML: '', dataset: {}, removeAttribute() {} },
        todayAiCard: { innerHTML: '', dataset: {}, removeAttribute() {} }
    };
    const context = {
        console,
        document: {
            readyState: 'complete',
            activeElement: focused,
            getElementById(id) { return elements[id] || null; },
            querySelector() { return { id: 'today' }; },
            querySelectorAll() { return []; },
            addEventListener() {},
            removeEventListener() {}
        },
        window: { addEventListener() {}, removeEventListener() {} }
    };
    context.globalThis = context;
    context.window.window = context.window;
    context.window.document = context.document;
    vm.createContext(context);
    vm.runInContext(read('data-views.js'), context);
    vm.runInContext(read('today-view-core.js'), context);
    context.window.data = {
        ...context.window.dataTodayViewCore,
        renderPlanTodaySection() { return '<div>overview</div>'; },
        renderTodayActionDock() {
            return '<div class="quick-dock"><button data-q="weight">记体重</button><button data-q="diet">记饮食</button><button data-q="cardio">记运动</button><button data-q="ai">问 AI</button></div>';
        },
        renderTodayV6PlanCard() { return '<div>plan</div>'; },
        renderTodayV6DietCard() { return '<div>diet</div>'; },
        renderTodayTimeline() { return '<div>timeline</div>'; },
        renderTodayAiReminder() { return '<div>ai</div>'; },
        bindPlanQuickRepeat() {},
        updateTodayV6Greet() {}
    };
    context.window.dataViews.renderTodayPage();
    assert.equal(quickWrites, 0);
    assert.equal(context.document.activeElement, focused);
    assert.equal(buttons[0].disabled, true);
    assert.equal(buttons[0].textContent, '加载中');
});
