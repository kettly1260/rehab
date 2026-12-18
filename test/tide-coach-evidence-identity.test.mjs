import assert from 'node:assert/strict';
import test from 'node:test';
import { createTideEvidence } from '../src/features/coach/tide-evidence.js';

function setup(timeline = [], recent = []) {
    class Element {
        constructor() { this.children = []; this.textContent = ''; }
        get childElementCount() { return this.children.length; }
        append(...children) { this.children.push(...children); }
    }
    const root = { ownerDocument: { defaultView: {
        searchEvidenceUi: { normalizeSources: value => value || [] }
    }, createElement: () => new Element() } };
    const evidence = createTideEvidence(root, { _adviceVirtualFallbackRecords: timeline, db: { health: { aiAdviceChat: recent } } });
    const text = nodes => nodes.map(node => node.textContent + ' ' + text(node.children)).join(' ');
    return { evidence, read: () => text(evidence.answer(evidence.currentAnswer())) };
}

const latest = { id: 'latest', role: 'assistant', model: '另一条模型', contextEvidence: {
    counts: { history: 53 }, rangeLabel: '另一条范围'
}, searchEvidence: [{ title: '另一条来源', url: 'https://example.invalid' }] };

test('generic evidence may use the latest answer; a selected legacy answer never borrows its evidence', () => {
    const legacy = { id: 'legacy', role: 'assistant', model: '旧回答模型' };
    const { evidence, read } = setup([legacy, latest]);
    assert.match(read(), /另一条模型.*训练记录 53 条.*另一条来源/);
    evidence.select(legacy.id);
    assert.match(read(), /旧回答模型.*未保存内部数据依据.*未引用外部联网资料/);
    assert.doesNotMatch(read(), /另一条|53/);
    evidence.select('');
    assert.match(read(), /另一条模型/);
});

test('unavailable selection is distinct from the empty inspector and never leaks another answer', () => {
    const tombstoned = { id: 'deleted', role: 'assistant', model: '删除前模型' };
    const timeline = [tombstoned, { id: 'pending', role: 'assistant', pending: true },
        { id: 'error', role: 'assistant', error: true }, { id: 'user', role: 'user' },
        { id: 'inactive', role: 'assistant', versionActive: false }, latest];
    const { evidence, read } = setup(timeline, [{ ...tombstoned, deleted: true }]);
    const none = setup();
    assert.match(none.read(), /获得回答后/);
    for (const id of ['missing', 'deleted', 'pending', 'error', 'user', 'inactive']) {
        evidence.select(id);
        assert.match(read(), /这条回答已不可用/);
        assert.doesNotMatch(read(), /另一条|删除前|53/);
    }
    none.evidence.select('missing');
    assert.match(none.read(), /这条回答已不可用/);
});

test('answer details use only saved metadata and leave missing or unpriced metrics explicit', () => {
    const complete = { id: 'complete', role: 'assistant', model: 'saved-model-v1',
        provider: 'openai-responses', taskId: 'advice.vision', reasoningDepth: 'high',
        tokenUsage: { in: 14, out: 8 }, costUsd: 0.000014, at: '2026-12-18T04:00:00Z',
        apiKey: 'never-display', baseUrl: 'https://never-display.invalid' };
    const legacy = { id: 'legacy', role: 'assistant', model: 'old-model',
        tokenUsage: { in: 0, out: null }, costUsd: 0 };
    const { evidence, read } = setup([legacy, complete]);
    assert.match(read(), /saved-model-v1.*2026-12-18 04:00:00Z/);
    assert.match(read(), /openai-responses.*advice\.vision.*high/);
    assert.match(read(), /Token 输入：14 · 输出：8 · 估算费用：\$0\.000014/);
    assert.doesNotMatch(read(), /never-display/);
    evidence.select(legacy.id);
    assert.match(read(), /生成时间：未记录.*供应商：未记录 · 任务：未记录 · 推理：未记录/);
    assert.match(read(), /Token 输入：0 · 输出：未记录 · 估算费用：未记录/);
    assert.doesNotMatch(read(), /\$0|advice\.vision|high/);
});
