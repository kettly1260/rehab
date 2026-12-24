import assert from 'node:assert/strict';
import test from 'node:test';
await import(`../ai-model-visual.js?test=${Date.now()}`);
const visual = globalThis.aiModelVisual;
test('resolves common brands and honors explicit icon key', () => {
    assert.equal(visual.resolve({ modelId: 'gpt-5.5', dark: false }).key, 'openai');
    assert.equal(visual.resolve({ modelId: 'claude-sonnet-4', dark: false }).key, 'claude');
    assert.equal(visual.resolve({ modelId: 'gpt-5', iconKey: 'qwen', dark: false }).key, 'qwen');
});
test('unknown unsafe icon keys use a stable generic fallback', () => {
    const value = visual.resolve({ modelId: '<unknown>', iconKey: '<script>', dark: false });
    assert.equal(value.key, 'generic');
    assert.equal(value.iconSrcs.at(-1), 'assets/model-icons/generic.svg');
});
test('fallback order prefers bundled local assets before network fallbacks', () => {
    const sources = visual.iconFallbackSrcs('openai');
    assert.equal(sources[0], 'assets/model-icons/openai.svg');
    assert.match(sources[1], /openai-color\.svg$/);
    assert.equal(sources.at(-1), 'assets/model-icons/generic.svg');
});

test('local compact visuals never depend on network icon fallbacks', () => {
    assert.deepEqual(visual.resolve({ modelId: 'gpt-5.6-sol', local: true }).iconSrcs, ['assets/model-icons/openai.svg']);
    assert.deepEqual(visual.resolve({ modelId: 'mistral-large-latest', local: true }).iconSrcs, ['assets/model-icons/generic.svg']);
});

test('compact labels cover current mainstream model naming families', () => {
    const cases = [
        ['gpt-5-5', '5-5'],
        ['gpt-5.5', '5.5'],
        ['gpt-5.6-sol', '5.6-sol'],
        ['gpt-5.1-codex-max', '5.1-codex-max'],
        ['o3-pro', 'o3-pro'],
        ['claude-opus-4-6-thinking', 'opus-4-6'],
        ['claude-sonnet-4-6', 'sonnet-4-6'],
        ['claude-haiku-4-5', 'haiku-4-5'],
        ['gemini-3.5-flash', '3.5-flash'],
        ['gemini-3.1-pro', '3.1-pro'],
        ['gemini-3.1-flash-lite', '3.1-flash-lite'],
        ['gemini-flash-latest', 'flash-latest'],
        ['gemini-2.5-flash-preview-09-2025', '2.5-flash-preview-09-2025'],
        ['grok-4.3', 'grok-4.3'],
        ['grok-4.5', 'grok-4.5'],
        ['grok-build-0.1', 'grok-build-0.1'],
        ['deepseek-v4-pro', 'v4-pro'],
        ['deepseek-v4-flash', 'v4-flash'],
        ['qwen3.7-max', 'qwen3.7-max'],
        ['qwen3.7-plus-2026-05-26', 'qwen3.7-plus-2026-05-26'],
        ['qwen3.6-flash', 'qwen3.6-flash'],
        ['kimi-k2.7-code', 'kimi-k2.7-code'],
        ['MiniMax-M2.7-highspeed', 'MiniMax-M2.7-highspeed'],
        ['mimo-v2.5-pro', 'mimo-v2.5-pro'],
        ['glm-5.2', 'glm-5.2'],
        ['Doubao-Seed-2.1-Turbo', 'Doubao-Seed-2.1-Turbo']
    ];
    cases.forEach(([id, expected]) => assert.equal(visual.compactModelName({ modelId: id }), expected, id));
});

test('compact labels preserve custom names, namespaces, separators, and unknown families', () => {
    assert.deepEqual(
        visual.modelLabelCandidates({ modelId: 'openai/gpt-5.6-sol' }),
        { full: 'openai/gpt-5.6-sol', compact: '5.6-sol', custom: false, id: 'openai/gpt-5.6-sol' }
    );
    assert.equal(visual.compactModelName({ modelId: 'models/gemini-3.5-flash' }), '3.5-flash');
    assert.equal(visual.compactModelName({ modelId: 'meta-llama/llama-3.3-70b-instruct' }), 'llama-3.3-70b-instruct');
    assert.equal(visual.compactModelName({ modelId: 'gpt_5_5' }), '5_5');
    assert.equal(visual.compactModelName({ modelId: 'gpt-5.5' }), '5.5');
    assert.equal(visual.compactModelName({ modelId: 'gemini pro preview' }), 'pro preview');
    assert.equal(visual.compactModelName({ modelId: 'gpt-5.6-sol', displayName: '论文分析' }), '论文分析');
    assert.equal(visual.compactModelName({ modelId: 'custom-nebula-pro-preview' }), 'custom-nebula-pro-preview');
});

test('Tide model badges match spelling variations without mutating the request ID', () => {
    const cases = [
        ['Gemini 2.5 Flash', 'gemini'],
        ['Ｇｅｍｉｎｉ　２．５　Ｆｌａｓｈ', 'gemini'],
        ['google / Gemini 2.5 Flash', 'gemini'],
        ['models/gemini-2.5-flash', 'gemini'],
        ['models/google/gemini-2.5-flash', 'gemini'],
        ['publishers/google/models/gemini-2.5-flash', 'gemini'],
        ['google-gemini-2.5-flash', 'gemini'],
        ['google_gemini-2.5-flash', 'gemini'],
        ['google:gemini-2.5-flash', 'gemini'],
        ['openrouter/google/gemini-2.5-flash', 'gemini'],
        ['gemini–3.1-pro-thinking', 'gemini'],
        ['Gemma 3', 'gemma'],
        ['mimo-v2.5', 'mimo'],
        ['mimo-v2.5-pro', 'mimo'],
        ['Xiaomi MiMo 2.5 Pro', 'mimo'],
        ['xiaomi/mimo-v2.5-pro', 'mimo'],
        ['GPT OSS 120B', 'openai'],
        ['openai/gpt-oss-120b:free', 'openai'],
        ['OpenAI GPT-5.1-Codex-Max', 'codex'],
        ['DeepSeek V4 Pro', 'deepseek'],
        ['deepseek-ai/DeepSeek-R1-0528', 'deepseek'],
        ['THUDM/GLM-4.5', 'glm'],
        ['zhipuai/autoglm-phone-9b', 'glm'],
        ['moonshotai/Kimi K2.7', 'kimi'],
        ['MiniMax M2.7', 'minimax'],
        ['Qwen/Qwen3.6-32B', 'qwen'],
        ['Anthropic Claude Opus 4.6', 'claude'],
        ['meta-llama/Llama 3.3 70B', 'llama'],
        ['nvidia/llama-3.1-nemotron-70b-instruct', 'nemotron'],
        ['nvidia/llama-nemotron-embed-1b-v2', 'nemotron'],
        ['mistralai/Mixtral-8x7B', 'mistral'],
        ['x-ai/Grok-4.5', 'grok'],
        ['baidu/ernie-4.5-21b-a3b', 'wenxin']
    ];
    for (const [modelId, family] of cases) {
        const row=Object.freeze({modelId, provider:'openai', displayName:'自定义显示名'});
        const badge=visual.modelBadge(row, '');
        assert.equal(badge.icon?.split('/').at(-1), family+'.svg', modelId);
        assert.equal(row.modelId, modelId);
        assert.equal(badge.mono, ['openai','codex','grok','mimo'].includes(family), modelId);
    }
});

test('Tide badge follows explicit choice, then verified canonical identity, not gateway or display name', () => {
    const row = Object.freeze({modelId:'gateway-opaque-42', canonicalId:'xiaomi/mimo-v2.5-pro', provider:'openai', displayName:'Gemini'});
    assert.equal(visual.modelBadge(row,'').icon,'assets/model-icons/mimo.svg');
    assert.equal(visual.modelBadge(row,'qwen').icon,'assets/model-icons/lobe-1.107.0/qwen.svg');
    assert.equal(visual.modelBadge(row,'initials').icon,undefined);
    assert.equal(visual.modelBadge({modelId:'gpt-5', canonicalId:'google/gemini-2.5-flash'},'').icon,'assets/model-icons/lobe-1.107.0/gemini.svg');
    for (const id of ['custom-gemini-2.5-pro','untrusted/gemini-2.5-pro','anthropic/gemini-2.5-pro','models/untrusted/gpt-5','not-gpt-5','geminiproxy','mimosa','command-r','sonar','spark','step-5','ernie']) {
        assert.equal(visual.modelBadge({modelId:id,provider:'openai',displayName:'Gemini 2.5 Flash'},'').icon,undefined,id);
    }
    assert.equal(visual.modelBadge({modelId:'gpt-5',canonicalId:'untrusted/gpt-5'},'').icon,undefined);
});

test('Tide icon inventory is local, complete and SW precache includes every icon', async () => {
    const {readFile} = await import('node:fs/promises');
    const sw=await readFile(new URL('../sw.js',import.meta.url),'utf8');
    for (const family of Object.keys(visual.modelIconChoices).filter(key=>key&&key!=='initials')) {
        const {icon}=visual.modelBadge({modelId:'unknown'},family);
        const svg=await readFile(new URL('../'+icon,import.meta.url),'utf8');
        assert.match(svg,/<svg[\s>]/,family);
        assert.ok(sw.includes("'"+icon+"'"),family);
        assert.ok(!/^https?:/.test(icon),family);
    }
    const mimo=visual.modelBadge({modelId:'mimo-v2.5-pro'},'');
    assert.equal(mimo.pads,'tttt');
    assert.equal(mimo.mono,true);
    assert.equal(visual.modelBadge({modelId:'Gemini 2.5 Flash'},'').mono,false);
});
