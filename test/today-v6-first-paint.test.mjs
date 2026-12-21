import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { todayFeature } from '../src/features/today/index.js';
import { createScope } from '../src/app/lifecycle.js';

function read(file) {
    return readFileSync(path.join(process.cwd(), file), 'utf8');
}

function loadTodayViewCore(extra = {}) {
    const context = {
        console,
        window: {
            addEventListener() {},
            removeEventListener() {},
            ...extra.window
        },
        document: {
            getElementById() { return null; },
            querySelector() { return null; },
            querySelectorAll() { return []; },
            addEventListener() {},
            removeEventListener() {},
            ...extra.document
        }
    };
    context.globalThis = context;
    context.window.window = context.window;
    context.window.document = context.document;
    context.document.defaultView = context.window;
    if (extra.healthSummaryPure) context.window.healthSummaryPure = extra.healthSummaryPure;
    vm.createContext(context);
    vm.runInContext(read('health-summary-pure.js'), context);
    vm.runInContext(read('today-view-core.js'), context);
    return context;
}

test('today-view-core module exists and is registered as a first-paint today dependency', () => {
    assert.equal(existsSync(path.join(process.cwd(), 'today-view-core.js')), true, 'today-view-core.js must exist');
    const html = read('index.html');
    const todayDeps = html.match(/today:\s*\[([^\]]*)\]/)?.[1] || '';
    assert.match(todayDeps, /'history-view'/);
    assert.match(todayDeps, /'today-view-core'/);
    assert.doesNotMatch(todayDeps, /'plan-ui'/);
});

test('today-view-core never populates dataPlanUi or attaches global listeners', () => {
    const source = read('today-view-core.js');
    assert.doesNotMatch(source, /window\.dataPlanUi|dataPlanUi\s*=/);
    assert.doesNotMatch(source, /addEventListener\s*\(/);
    assert.doesNotMatch(source, /ensureTodayPlan/);
    assert.doesNotMatch(source, /createDailyPlan|saveData\s*\(|db\.dailyPlans\s*=/);
    assert.match(source, /window\.dataTodayViewCore/);
    const context = loadTodayViewCore();
    assert.equal(context.window.dataPlanUi, undefined);
});

test('retained Today compatibility renderers still produce useful data without plan-ui or plan creation', () => {
    const context = loadTodayViewCore();
    assert.equal(context.window.dataPlanUi, undefined);
    assert.ok(context.window.dataTodayViewCore);
    assert.equal(typeof context.window.dataTodayViewCore.renderPlanTodaySection, 'function');

    const host = {
        ...context.window.dataTodayViewCore,
        db: {
            dailyPlans: [],
            prefs: {},
            history: [],
            health: {
                weights: [{ id: 'w1', date: '2026-07-11', weight: 78.5 }],
                foodLogs: [
                    { id: 'f1', date: '2026-07-11', cal: 450, pro: 35, carb: 50, fat: 12 },
                    { id: 'f2', date: '2026-07-11', cal: 200, pro: 10, carb: 25, fat: 6 }
                ],
                exerciseLogs: [],
                dietGoal: { dailyCal: 1800, proteinGoal: 100, carbGoal: 190, fatGoal: 60 }
            },
            profile: { name: 'Tester' }
        },
        selectedPlanId: '',
        logicalDateKey: () => '2026-07-11',
        dateKey: () => '2026-07-11',
        historyDayKey: (r) => r?.dayKey || r?.date || '',
        activeRecords: (list) => (Array.isArray(list) ? list : []).filter((item) => item && !item.deleted),
        sortedWeights() { return this.activeRecords(this.db.health.weights || []); },
        todayTrainingCalories: () => 0,
        computeStreakDays: () => 0,
        escapeHtml: (v) => String(v ?? ''),
        ratio: (value, total) => (total ? Math.max(0, Math.min(100, Math.round((Number(value) / Number(total)) * 100))) : 0)
    };

    const overview = host.renderPlanTodaySection();
    const dock = host.renderTodayActionDock();
    const plan = host.renderTodayV6PlanCard();
    const diet = host.renderTodayV6DietCard();

    assert.match(overview, /class="hero\b/);
    assert.doesNotMatch(overview, /record-overview-card/);
    assert.doesNotMatch(overview, /md-card hero-card/);
    assert.match(overview, /今日恢复/);
    assert.match(dock, /记体重[\s\S]*记饮食[\s\S]*记运动[\s\S]*问 AI/);
    assert.match(plan, /今日计划|今天还没有训练计划/);
    assert.match(diet, /今日状态/);
    assert.equal(host.db.dailyPlans.length, 0, 'core must not create plans on first paint');
});

test('data-views routes Today updates only to the single Tide mount', () => {
    const source = read('data-views.js');
    const renderToday = source.slice(
        source.indexOf('renderTodayPage()'),
        source.indexOf('renderDietPage()')
    );
    assert.doesNotMatch(renderToday, /renderRecordOverview/);
    assert.doesNotMatch(renderToday, /renderRecordQuickActions/);
    assert.match(renderToday, /getElementById\('todayTideRoot'\)\?\.dispatchEvent\(new Event\('rehab:today-render'\)\)/);
    assert.doesNotMatch(renderToday, /renderPlanTodaySection|renderTodayLegacyPanels|todayOverview/);
});

test('today enhancement loads plan-ui without a full data.render(today) generation switch', () => {
    const html = read('index.html');
    const block = html.slice(
        html.indexOf('function scheduleTodayEnhancementLoad'),
        html.indexOf('function bootPerfDebugEnabled')
    );
    assert.match(block, /loadScript\('plan-ui'\)/);
    assert.match(block, /refreshModules/);
    assert.match(block, /enhanceTodayPage|data\.enhanceTodayPage/);
    assert.doesNotMatch(block, /data\.render\?\.\('today'\)|data\.render\(['"]today['"]\)/);
});

test('data.js merges dataTodayViewCore before dataPlanUi', () => {
    const source = read('data.js');
    const modules = source.slice(source.indexOf('function dataModules'), source.indexOf('function mergeDataModules'));
    const coreIdx = modules.indexOf('dataTodayViewCore');
    const planIdx = modules.indexOf('dataPlanUi');
    assert.ok(coreIdx >= 0, 'dataTodayViewCore must be in dataModules()');
    assert.ok(planIdx > coreIdx, 'dataTodayViewCore must merge before dataPlanUi');
});

const FIRST_PAINT_RENDERERS = [
    'renderPlanTodaySection',
    'renderTodayV6PlanCard',
    'renderTodayV6DietCard',
    'renderTodayActionDock',
    'renderPlanIntakeRing',
    'updateTodayV6Greet'
];

test('plan-ui does not define first-paint V6 renderers (core is sole owner)', () => {
    const source = read('plan-ui.js');
    for (const name of FIRST_PAINT_RENDERERS) {
        assert.doesNotMatch(
            source,
            new RegExp(`^\\s*${name}\\s*\\(`, 'm'),
            `plan-ui must not define ${name}`
        );
    }
    assert.match(source, /enhanceTodayPage\s*\(/);
    assert.match(source, /selectTodayPlan\s*\(/);
    assert.match(source, /renderTodayAiReminder\s*\(/);
    assert.doesNotMatch(source, /ensureTodayPlan/);
});

test('first-paint renderer identity stays on core after plan-ui loads and refreshModules', () => {
    const context = loadTodayViewCore();
    const core = context.window.dataTodayViewCore;
    assert.ok(core);

    // Simulate data bag after first paint (core merged in).
    const data = {
        ...core,
        db: { dailyPlans: [], prefs: {}, history: [], health: { weights: [], foodLogs: [], exerciseLogs: [], dietGoal: {} }, profile: {} },
        selectedPlanId: '',
        logicalDateKey: () => '2026-07-11',
        dateKey: () => '2026-07-11',
        activeRecords: (list) => (Array.isArray(list) ? list : []).filter((item) => item && !item.deleted),
        escapeHtml: (v) => String(v ?? ''),
        ratio: () => 0,
        refreshModules() {
            Object.assign(this, context.window.dataTodayViewCore || {}, context.window.dataPlanUi || {});
        }
    };
    context.window.data = data;

    const before = Object.fromEntries(FIRST_PAINT_RENDERERS.map((name) => [name, data[name]]));
    for (const name of FIRST_PAINT_RENDERERS) {
        assert.equal(typeof before[name], 'function', `${name} must exist from core before plan-ui`);
        assert.equal(before[name], core[name], `${name} must be the core function`);
    }

    // Load plan-ui into the same sandbox (defines dataPlanUi without first-paint renderers).
    vm.runInContext(read('plan-ui.js'), context);
    assert.ok(context.window.dataPlanUi);
    assert.equal(typeof context.window.dataPlanUi.enhanceTodayPage, 'function');
    for (const name of FIRST_PAINT_RENDERERS) {
        assert.equal(context.window.dataPlanUi[name], undefined, `dataPlanUi must not export ${name}`);
    }

    data.refreshModules();

    for (const name of FIRST_PAINT_RENDERERS) {
        assert.equal(data[name], before[name], `${name} identity must survive plan-ui + refreshModules`);
        assert.equal(data[name], core[name], `${name} must remain the core implementation`);
    }
    // enhanceTodayPage is intentionally replaced by plan-ui's local enhance.
    assert.equal(data.enhanceTodayPage, context.window.dataPlanUi.enhanceTodayPage);
});

// A small event-backed DOM adapter; the tree, projection and lifecycle are
// created by the real Tide feature, never by fixture markup or legacy renderers.
class TestElement extends EventTarget {
    constructor(tag, document) {
        super();
        this.tag = tag;
        this.ownerDocument = document;
        /** @type {TestElement[]} */
        this.children = [];
        /** @type {TestElement|null} */
        this.parent = null;
        this.dataset = /** @type {Record<string, string>} */ ({});
        this.attributes = new Map();
        this.style = { setProperty() {} };
        this.className = '';
        this.classList = {
            add: (...names) => this.setClasses(names, true),
            remove: (...names) => this.setClasses(names, false),
            toggle: (name, on) => this.setClasses([name], on),
            contains: (name) => this.className.split(' ').includes(name)
        };
        this.content = '';
        this.writes = 0;
        this.disabled = false;
        this.scrollTop = 0;
    }
    setClasses(names, add) {
        const classes = new Set(this.className.split(' ').filter(Boolean));
        for (const name of names) {
            if (add) classes.add(name);
            else classes.delete(name);
        }
        this.className = [...classes].join(' ');
    }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    removeAttribute(name) { this.attributes.delete(name); }
    get firstChild() { return this.children[0] || null; }
    get textContent() { return this.content + this.children.map((node) => node.textContent).join(''); }
    set textContent(value) {
        this.content = String(value ?? '');
        for (const child of this.children) child.parent = null;
        this.children = [];
    }
    append(...nodes) {
        for (let node of nodes) {
            if (typeof node === 'string') {
                const text = new TestElement('#text', this.ownerDocument);
                text.textContent = node;
                node = text;
            }
            node.remove();
            node.parent = this;
            this.children.push(node);
        }
    }
    replaceChildren(...nodes) {
        this.textContent = '';
        this.writes++;
        this.append(...nodes);
    }
    remove() {
        if (!this.parent) return;
        const index = this.parent.children.indexOf(this);
        this.parent.children.splice(index, 1);
        this.parent = null;
    }
    replaceWith(node) {
        if (!this.parent) return;
        const parent = this.parent;
        const index = parent.children.indexOf(this);
        node.remove();
        node.parent = parent;
        parent.children.splice(index, 1, node);
        this.parent = null;
    }
    /** @returns {TestElement[]} */
    walk() { return [this, ...this.children.flatMap((node) => node.walk())]; }
    querySelectorAll(tag) { return this.walk().filter((node) => node.tag === tag); }
    focus() { this.ownerDocument.activeElement = this; }
    getContext() { return null; }
}

test('real Tide first paint, lazy plan enhancement and re-render keep one active tree and one read per render', async () => {
    let frameCount = 0;
    const host = Object.assign(new EventTarget(), {
        matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
        requestAnimationFrame: () => ++frameCount,
        cancelAnimationFrame() {},
        scrollY: 0
    });
    const nodes = new Map();
    const document = {
        defaultView: host,
        documentElement: { dataset: {} },
        activeElement: /** @type {TestElement|null} */ (null),
        getElementById: (id) => nodes.get(id) || null,
        createElement: (tag) => new TestElement(tag, document),
        createElementNS: (_namespace, tag) => new TestElement(tag, document)
    };
    const page = document.createElement('section');
    const surface = document.createElement('div');
    page.append(surface);
    nodes.set('today', page);
    nodes.set('todayTideRoot', surface);

    const sandbox = loadTodayViewCore({ document });
    Object.assign(sandbox, { Event });
    vm.runInContext(read('data-views.js'), sandbox);
    const legacy = () => assert.fail('first paint must not call legacy renderers, plan creation or a model');
    let foodReads = 0;
    let recoveryReads = 0;
    let foodLogs = [
        { id: 'f1', date: '2026-07-11', meal: 'lunch', cal: 450, pro: 25 },
        { id: 'f2', date: '2026-07-11', meal: 'lunch', cal: 200, pro: 20 },
        { id: 'gone', date: '2026-07-11', meal: 'lunch', cal: 999, deleted: true }
    ];
    const data = {
        db: {
            dailyPlans: [], history: [],
            health: {
                dietGoal: { goalType: 'loss', dailyCal: 1800 },
                get foodLogs() { foodReads++; return foodLogs; }
            }
        },
        logicalDateKey: () => '2026-07-11',
        recoveryIndex() { recoveryReads++; return 81; },
        ensureTodayPlan: legacy,
        renderRecordOverview: legacy,
        renderTodayLegacyPanels: legacy,
        openPlanTodayAiSheet: legacy,
        askContextAi: legacy,
        renderTodayPage: sandbox.window.dataViews.renderTodayPage
    };
    sandbox.window.data = data;
    const featureContext = { document, data, legacy: {} };
    const scope = createScope('today', /** @type {Parameters<typeof createScope>[1]} */ (/** @type {unknown} */ (host)));
    scope.add(await todayFeature.mount({ context: featureContext, scope }));
    const select = (className) => surface.walk().filter((node) => node.classList.contains(className));
    const primary = select('tide-today-primary')[0];
    const hero = select('tide-today-intro')[0];
    const modelCard = select('tide-today-insight');
    assert.ok(primary && hero);
    assert.equal(surface.dataset.tideTodayReady, 'true');
    assert.equal(surface.writes, 1, 'only one first-paint tree replacement');
    assert.equal(surface.walk().filter((node) => node.getAttribute('data-v7-liquid') !== null).length, 1);
    assert.equal(primary.getAttribute('data-v7-liquid'), 'primary');
    assert.match(primary.textContent, /手动创建计划/);
    assert.match(select('tide-today-overview')[0].textContent, /650 kcal[\s\S]*1,800 kcal[\s\S]*45 g/);
    assert.equal(modelCard.length, 1);
    assert.match(modelCard[0].textContent, /AI 今日洞察[\s\S]*650 kcal/);
    assert.equal(select('tide-today-log-row').length, 1);
    assert.deepEqual([foodReads, recoveryReads], [1, 1]);
    const disposers = scope.disposerCount;

    primary.disabled = true;
    primary.setAttribute('aria-busy', 'true');
    primary.focus();
    vm.runInContext(read('plan-ui.js'), sandbox);
    const enhance = sandbox.window.dataPlanUi.enhanceTodayPage;
    enhance.call(data);
    enhance.call(data);
    assert.equal(select('tide-today-intro')[0], hero);
    assert.equal(select('tide-today-primary')[0], primary);
    assert.equal(primary.getAttribute('aria-busy'), 'true');
    assert.equal(primary.disabled, true);
    assert.equal(document.activeElement, primary, 'enhancement preserves focused and busy controls');
    assert.equal(surface.writes, 1);
    assert.deepEqual([foodReads, recoveryReads], [3, 3]);
    assert.equal(scope.disposerCount, disposers, 'enhancement reuses the mount listeners');
    assert.equal(frameCount, 1, 'unchanged rerenders do not schedule new wave work');

    foodLogs = [];
    todayFeature.update({ context: featureContext });
    assert.equal(select('tide-today-log-row').length, 0, 'clearing the last record removes the real timeline row');
    assert.match(select('tide-today-overview')[0].textContent, /暂无饮食记录/);
    assert.deepEqual([foodReads, recoveryReads], [4, 4]);
    assert.equal(data.db.dailyPlans.length, 0);
    assert.equal(select('record-overview-card').length, 0);

    scope.dispose();
    assert.deepEqual(surface.children, []);
    assert.equal(surface.dataset.tideTodayReady, undefined);
    data.renderTodayPage();
    assert.deepEqual([foodReads, recoveryReads], [4, 4], 'removed Today never rerenders a hidden tree');
});
