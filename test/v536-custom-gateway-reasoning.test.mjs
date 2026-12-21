import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { findModelReference, normalizeReferenceCatalog } from '../ai-reference-catalog-pure.mjs';
import {
    buildAdaptiveReasoningOptions,
    formatConnectionReasoningInput,
    parseConnectionReasoningInput,
    resolveModelReasoningProfile
} from '../ai-reasoning-pure.mjs';

const catalog = normalizeReferenceCatalog(JSON.parse(await readFile(new URL('../assets/reference-models.json', import.meta.url), 'utf8')));
const context = (modelId, protocol = 'openai-responses', canonicalId = '') => ({
    provider: protocol, protocol, modelId, baseUrl: 'https://relay.example/v1',
    reasoningReference: findModelReference(catalog, modelId, { canonicalId })
});
const tiers = profile => profile.options.map(item => item.value);

test('mixed exact names and explicit alias targets supply different unverified catalog tiers', () => {
    /** @type {[string, string, string, string[]][]} */
    const fixtures = [
        ['GPT-6.3-Astra', 'openai-responses', '', ['low', 'medium', 'high', 'xhigh', 'max']],
        ['my-hydrogen', 'openai-responses', 'google/gemini-4-hydrogen', ['low', 'medium', 'high', 'xhigh']],
        ['DeepSeek-V4-Pro', 'openai', '', ['low', 'high', 'max']],
        ['zhipuai/glm-5.3-flash', 'openai', '', ['low', 'high', 'max']],
        ['kimi-private', 'openai', 'moonshotai/kimi-k3.1-pro', ['low', 'high', 'max']]
    ];
    for (const [id, protocol, canonical, expected] of fixtures) {
        const p = resolveModelReasoningProfile(context(id, protocol, canonical));
        assert.ok(p, id);
        assert.equal(p.source, 'catalog', id);
        assert.deepEqual(tiers(p), ['auto', ...expected], id);
    }
});

test('unknown alias and explicit gateway negative never manufacture options', () => {
    const unknown = context('relay-unknown');
    assert.deepEqual(tiers(resolveModelReasoningProfile(unknown)), ['auto']);
    assert.deepEqual(tiers(resolveModelReasoningProfile({
        ...unknown, customOverride: parseConnectionReasoningInput('high').override
    })), ['auto'], 'an unmapped ID still needs an explicit protocol');
    const known = context('gpt-6.3-astra');
    assert.deepEqual(tiers(resolveModelReasoningProfile({
        ...known, capabilities: { reasoning: false }
    })), ['auto']);
});

test('auto-style editing can inherit a known catalog shape; mapped gateway values survive format and parse', () => {
    const known = context('my-gemini', 'openai-responses', 'google/gemini-4-hydrogen');
    const auto = parseConnectionReasoningInput('low, high').override;
    assert.deepEqual(tiers(resolveModelReasoningProfile({ ...known, customOverride: auto })), ['auto', 'low', 'high']);
    const explicit = parseConnectionReasoningInput('low=Fast, high=Balance_Max', 'openai-responses').override;
    assert.equal(formatConnectionReasoningInput(explicit), 'low=Fast, high=Balance_Max');
    assert.deepEqual(parseConnectionReasoningInput(formatConnectionReasoningInput(explicit), 'openai-responses').override, explicit);
    assert.deepEqual(buildAdaptiveReasoningOptions({ ...known, reasoningDepth: 'high', customOverride: explicit }).params,
        { reasoning: { effort: 'Balance_Max' } });
    assert.ok(parseConnectionReasoningInput('high=Balance_Max').error);
});
