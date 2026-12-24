// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import {
    buildAdaptiveReasoningOptions,
    describeReasoningDepth,
    extractUpstreamReasoningMeta,
    normalizeReasoningToken,
    readModelReasoningOverride,
    resolveModelReasoningProfile,
    toRouteDepthToken,
    writeModelReasoningOverride
} from '../ai-reasoning-pure.mjs';
import { buildReasoningOptions, normalizeTaskRoute } from '../ai-routing-pure.mjs';
import { normalizeReferenceCatalog, findModelReference } from '../ai-reference-catalog-pure.mjs';
import { normalizeCatalogModel } from '../ai-model-catalog-pure.mjs';
import { extractAcpRemoteState, extractDiscoveredAcpModels, resolveAcpModelSwitchCalls } from '../acp-protocol-pure.mjs';

function memoryStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(k, String(v)); }
    };
}

test('Layer 1: extracts OpenRouter supported_parameters, Gemini thinking, and explicit thinking_levels without polluting sparse gpt-4o-mini', () => {
    const orReasoner = normalizeCatalogModel({
        id: 'x-ai/grok-4',
        supported_parameters: ['temperature', 'max_tokens', 'reasoning']
    }, { provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1' });
    assert.equal(orReasoner.capabilities.reasoning, true);
    assert.equal(orReasoner.capabilities.reasoningParam, 'openrouter-reasoning');
    assert.equal(orReasoner.capabilities.reasoningSource, 'upstream');

    const orNonReasoner = normalizeCatalogModel({
        id: 'openai/custom-chat-v1',
        supported_parameters: ['temperature', 'max_tokens', 'top_p', 'tools']
    }, { provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1' });
    assert.equal(orNonReasoner.capabilities.reasoning, false);
    assert.equal(orNonReasoner.capabilities.reasoningSource, 'upstream');

    const geminiModel = normalizeCatalogModel({
        name: 'models/gemini-2.5-flash-custom',
        thinking: true
    }, { provider: 'gemini' });
    assert.equal(geminiModel.capabilities.reasoning, true);
    assert.equal(geminiModel.capabilities.reasoningSource, 'upstream');

    const customGateway = normalizeCatalogModel({
        id: 'custom-gateway-model',
        thinking_levels: ['minimal', 'low', 'medium', 'high', 'xhigh']
    }, { provider: 'openai' });
    assert.deepEqual(
        customGateway.capabilities.reasoningLevels.map(item => item.value),
        ['minimal', 'low', 'medium', 'high', 'xhigh']
    );

    const sparse = normalizeCatalogModel({
        id: 'gpt-4o-mini',
        owned_by: 'OpenAI',
        input_modalities: ['text', 'image'],
        capabilities: { streaming: true, json: true }
    }, { provider: 'openai' });
    assert.deepEqual(sparse.capabilities, {
        text: true,
        vision: true,
        streaming: true,
        json: true,
        webSearch: undefined,
        nativeWebSearchChat: undefined,
        reasoning: undefined
    });
    assert.deepEqual(extractUpstreamReasoningMeta({ id: 'gpt-4o-mini' }), {});
});

test('Layer 1: ACP native thought levels preserve extended and custom tokens across state, route normalization, and switch RPCs', () => {
    const session = {
        configOptions: [
            {
                id: 'model',
                category: 'model',
                currentValue: 'gemini-3-pro',
                options: [{ value: 'gemini-3-pro', name: 'Gemini 3 Pro' }]
            },
            {
                id: 'thought_level',
                category: 'thought_level',
                currentValue: 'xhigh',
                options: [
                    { value: 'minimal', name: 'Minimal', description: 'Fastest thinking' },
                    { value: 'low', name: 'Low' },
                    { value: 'medium', name: 'Medium' },
                    { value: 'high', name: 'High' },
                    { value: 'xhigh', name: 'Extra High' },
                    { value: 'deep_think', name: 'Deep Think' }
                ]
            }
        ]
    };

    const state = extractAcpRemoteState({}, session);
    assert.equal(state.thoughtLevels.length, 6);
    const customToken = toRouteDepthToken('deep_think');
    assert.equal(customToken, 'custom:deep_think');

    const route = normalizeTaskRoute({
        primary: { profileId: 'acp1', modelId: 'gemini-3-pro' },
        reasoningDepth: customToken
    });
    assert.equal(route.reasoningDepth, 'custom:deep_think');

    const callsCustom = resolveAcpModelSwitchCalls(session, 'gemini-3-pro', customToken);
    assert.deepEqual(callsCustom, [
        { method: 'session/set_config_option', params: { configId: 'thought_level', value: 'deep_think' } }
    ]);

    const discovered = extractDiscoveredAcpModels({}, session);
    assert.equal(discovered[0].capabilities.reasoningLevels.length, 6);

    const profile = resolveModelReasoningProfile({
        provider: 'acp',
        modelId: 'gemini-3-pro',
        acpThoughtLevels: state.thoughtLevels
    });
    assert.equal(profile.source, 'upstream');
    assert.deepEqual(profile.options.map(o => o.value), [
        'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'custom:deep_think'
    ]);
});

test('Layer 2: exact documented and declared protocol contracts; catalog fills gateway tiers without proving execution', () => {
    const gpt = { provider: 'openai-responses', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-5.4' };
    assert.deepEqual(resolveModelReasoningProfile(gpt).options.map(o => o.value), ['auto', 'none', 'low', 'medium', 'high', 'xhigh']);
    assert.deepEqual(buildReasoningOptions({ ...gpt, reasoningDepth: 'xhigh' }).params, { reasoning: { effort: 'xhigh' } });
    const catalog = normalizeReferenceCatalog(JSON.parse(readFileSync(new URL('../assets/reference-models.json', import.meta.url), 'utf8')));
    const ref = findModelReference(catalog, 'gpt-5.4');
    assert.ok(ref);
    const gateway = { provider: 'openai', baseUrl: 'https://example.test/v1', modelId: 'gpt-5.4', reasoningReference: ref };
    assert.equal(resolveModelReasoningProfile(gateway).source, 'catalog');
    assert.ok(resolveModelReasoningProfile(gateway).options.some(o => o.value === 'high'));
    assert.deepEqual(buildReasoningOptions({ ...gateway, reasoningDepth: 'high' }).params, { reasoning_effort: 'high' });
    assert.deepEqual(resolveModelReasoningProfile({ ...gateway, reasoningReference: null }).options.map(o => o.value), ['auto']);
    const qwen = { provider: 'openai', modelId: 'gateway-qwen', capabilities: { reasoning: true, reasoningParam: 'enable-thinking', reasoningLevels: ['off','on'] } };
    assert.deepEqual(resolveModelReasoningProfile(qwen).options.map(o => o.value), ['auto','off','on']);
    assert.deepEqual(buildReasoningOptions({ ...qwen, reasoningDepth: 'on' }).params, { enable_thinking: true });
    assert.deepEqual(buildReasoningOptions({ ...qwen, reasoningDepth: 'off' }).params, { enable_thinking: false });
    const glm = { provider: 'openai', modelId: 'glm-4.6', baseUrl: 'https://api.z.ai/api/paas/v4' };
    assert.deepEqual(buildReasoningOptions({ ...glm, reasoningDepth: 'auto' }).params, {});
    assert.deepEqual(buildReasoningOptions({ ...glm, reasoningDepth: 'off' }).params, { thinking: { type: 'disabled' } });
    const gemini = { provider: 'gemini', modelId: 'gemini-3-flash-preview', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' };
    assert.deepEqual(buildReasoningOptions({ ...gemini, reasoningDepth: 'minimal' }).params, { thinkingConfig: { thinkingLevel: 'MINIMAL' } });
    const budget = { provider: 'gemini', modelId: 'gemini-2.5-pro', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', reasoningDepth: 'high', maxOutputTokens: 2048 };
    assert.deepEqual(buildReasoningOptions(budget).params, { thinkingConfig: { thinkingBudget: 8192 } });
    assert.equal(buildReasoningOptions(budget).maxOutputTokens, 2048);
    const noReasoning = { provider: 'openai', modelId: 'gpt-4o', capabilities: { reasoning: false } };
    assert.equal(resolveModelReasoningProfile(noReasoning).supported, false);
    assert.deepEqual(resolveModelReasoningProfile(noReasoning).options.map(o => o.value), ['auto']);
    assert.throws(() => buildReasoningOptions({ ...noReasoning, reasoningDepth: 'off' }), e => e.code === 'AI_REASONING_UNSUPPORTED');
    assert.equal(normalizeReasoningToken('unsupported'), 'auto');
});

test('Layer 3: per-model custom override persists cleanly, overrides Layer 1/2, and updates request builder + QuickSheet UI', () => {
    const storage = memoryStorage();
    const saved = writeModelReasoningOverride(storage, 'p1', 'my-custom-model', {
        paramStyle: 'enable-thinking',
        levels: 'on'
    });
    assert.deepEqual(saved, { paramStyle: 'enable-thinking', levels: ['on'] });

    const readBack = readModelReasoningOverride(storage, 'p1', 'my-custom-model');
    assert.deepEqual(readBack, saved);

    const req = buildAdaptiveReasoningOptions({
        protocol: 'openai',
        modelId: 'my-custom-model',
        customOverride: readBack,
        reasoningDepth: 'on'
    });
    assert.deepEqual(req.params, { enable_thinking: true });

    writeModelReasoningOverride(storage, 'p1', 'budget-model', {
        paramStyle: 'claude-budget',
        levels: 'low, 12000'
    });
    const budgetOverride = readModelReasoningOverride(storage, 'p1', 'budget-model');
    assert.deepEqual(budgetOverride, { paramStyle: 'claude-budget', levels: ['low', 'budget:12000'] });
    const claudeCustom = buildAdaptiveReasoningOptions({
        protocol: 'claude',
        modelId: 'budget-model',
        customOverride: budgetOverride,
        reasoningDepth: 'budget:12000',
        maxOutputTokens: 1000
    });
    assert.deepEqual(claudeCustom.params, { thinking: { type: 'enabled', budget_tokens: 12000 } });
    assert.equal(claudeCustom.maxOutputTokens, 13000);
    assert.equal(describeReasoningDepth('budget:12000').title, '11.7k');

    // Verify clearing override works via setItem without removeItem
    writeModelReasoningOverride(storage, 'p1', 'budget-model', null);
    assert.equal(readModelReasoningOverride(storage, 'p1', 'budget-model'), null);
});

test('UI QuickSheet renders dynamic model-specific levels and Layer 3 custom override controls', () => {
    class UiEl {
        constructor(tag = 'div', text = '') {
            this.tagName = tag.toUpperCase();
            this.children = [];
            this.dataset = {};
            this.style = { setProperty() {} };
            this.attributes = {};
            this.className = '';
            this._text = text;
            this._listeners = {};
            this.value = '';
            const set = new Set();
            this.classList = {
                add: (...n) => n.forEach(x => set.add(x)),
                remove: (...n) => n.forEach(x => set.delete(x)),
                contains: x => set.has(x),
                toggle: (x, f) => (f ? set.add(x) : set.delete(x))
            };
        }
        get textContent() { return this._text || this.children.map(c => c?.textContent || '').join(''); }
        set textContent(v) { this._text = String(v); this.children = []; }
        append(...items) { this._text = ''; this.children.push(...items.filter(Boolean)); }
        replaceChildren(...items) { this.children = []; this.append(...items); }
        setAttribute(k, v) { this.attributes[k] = String(v); }
        addEventListener(t, fn) { this._listeners[t] = fn; }
        focus() {}
    }
    const find = (node, pred) => [...(pred(node) ? [node] : []), ...(node?.children || []).flatMap(c => find(c, pred))];

    const storage = memoryStorage();
    const sheet = new UiEl('div');
    const card = new UiEl('div');
    const heading = new UiEl('strong');
    const close = new UiEl('button');
    const body = new UiEl('div');
    sheet.querySelector = s => ({ '.md-modal-sheet-card': card, '.md-modal-head strong': heading, '[data-modal-close]': close })[s] || null;

    const doc = {
        readyState: 'loading',
        fonts: { ready: Promise.resolve() },
        getElementById: id => ({ aiModelPickerSheet: sheet, aiModelPickerContent: body })[id] || null,
        createElement: tag => new UiEl(tag),
        createTextNode: txt => new UiEl('#text', String(txt)),
        addEventListener() {}
    };
    const pureCode = readFileSync(new URL('../ai-reasoning-pure.mjs', import.meta.url), 'utf8');
    const uiCode = readFileSync(new URL('../ai-task-settings.js', import.meta.url), 'utf8');
    const root = {
        document: doc,
        ai: {
            cfg: { profiles: [{ id: 'p1', provider: 'openai-responses', baseUrl: 'https://api.openai.com/v1' }] },
            models: [{ profileId: 'p1', id: 'gpt-5.4', provider: 'openai-responses', capabilities: { reasoning: true } }]
        },
        aiModelVisual: {
            resolve: () => ({ iconSrcs: [], mark: 'OA', theme: {} }),
            modelLabelCandidates: m => ({ full: m.id, compact: m.id, custom: false, id: m.id })
        },
        ResizeObserver: class { observe() {} },
        requestAnimationFrame: cb => cb(),
        addEventListener() {},
        dispatchEvent() {}
    };
    root.window = root;
    const pureClean = pureCode.replace(/\bexport\s+(?=const|function)/g, '');
    const sandbox = { URL, window: root, globalThis: root, document: doc, localStorage: storage, AbortController, CustomEvent: class {} };
    vm.runInNewContext(pureClean, sandbox);
    vm.runInNewContext(uiCode, sandbox);

    const savedRoutes = [];
    root.aiTaskSettings.openReasoningMenu(
        { primary: { profileId: 'p1', modelId: 'gpt-5.4' }, reasoningDepth: 'xhigh' },
        root.ai.models,
        next => savedRoutes.push(next)
    );

    const items = find(body, n => n.className?.includes('ai-reasoning-menu-item'));
    assert.deepEqual(items.map(i => i.dataset.reasoningValue), [
        'auto', 'none', 'low', 'medium', 'high', 'xhigh'
    ]);
    items.find(i => i.dataset.reasoningValue === 'low')._listeners.click();
    assert.equal(savedRoutes[0].reasoningDepth, 'low');

    // Reopen QuickSheet and test saving Layer 3 custom override inside it
    root.aiTaskSettings.openReasoningMenu(
        { primary: { profileId: 'p1', modelId: 'gpt-5.4' }, reasoningDepth: 'xhigh' },
        root.ai.models,
        next => savedRoutes.push(next)
    );
    const select = find(body, n => n.className === 'ai-reasoning-custom-select')[0];
    const input = find(body, n => n.className === 'ai-reasoning-custom-input')[0];
    const saveBtn = find(body, n => n.tagName === 'BUTTON' && n.textContent === '保存覆盖')[0];
    select.value = 'openai-responses';
    input.value = 'low, high';
    saveBtn._listeners.click();

    const updatedItems = find(body, n => n.className?.includes('ai-reasoning-menu-item'));
    assert.deepEqual(updatedItems.map(i => i.dataset.reasoningValue), ['auto', 'low', 'high', 'xhigh']);
});
