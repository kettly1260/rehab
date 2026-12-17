import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeCoachUsage } from '../src/features/profile/tide-ai-insights.js';

test('Tide AI usage uses real charged coach records, keeps unknown prices and omits outside periods', () => {
    const entry = (overrides = {}) => ({ role: 'assistant', model: 'gpt', provider: 'openai', at: '2026-12-17T09:00:00',
        tokenUsage: { in: 50, out: 23 }, costUsd: 0.01, ...overrides });
    const api = {
        db: { health: { aiAdviceChat: [
            entry(), entry({ provider: 'other', costUsd: 0 }),
            entry({ at: '2026-12-16T09:00:00', tokenUsage: { in: 5, out: 6 }, costUsd: 0 }),
            entry({ role: 'user' }), entry({ deleted: true }), entry({ tokenUsage: undefined }), entry({ at: '2026-11-30T09:00:00' }),
            entry({ at: '2027-01-01T09:00:00' })
        ] } },
        logicalDateKey: () => '2026-12-17',
        dateFromKey: key => new Date(key + 'T00:00:00'),
        parseHistoryDate: at => new Date(at),
        activeRecords: rows => rows.filter(r => !r.deleted)
    };
    const result = summarizeCoachUsage(api, { findPrice: p => p === 'openai' ? {} : null });
    assert.deepEqual(result.total, { today: 2, week: 3, recent: 3, weekIn: 105, weekOut: 52,
        input: 105, output: 52, knownCost: 0.01, unknown: true });
    assert.equal(result.rows.length, 2);
    assert.equal(result.rows.find(r => r.provider === 'openai')?.unknown, false);
    assert.equal(result.rows.find(r => r.provider === 'other')?.unknown, true);
});
