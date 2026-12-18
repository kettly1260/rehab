import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const day = '2026-12-18';
const priorDay = '2026-12-17';
const fileSources = ['advice-panel.js', 'coach-context.js', 'advice-attachments.js', 'ai-templates.js'];
const context = vm.createContext({ window: {} });
for (const file of fileSources) {
    const url = new URL('../' + file, import.meta.url);
    vm.runInContext(readFileSync(url, 'utf8'), context, { filename: file });
}

function buildHost() {
    const api = context.window;
    return {
        ...api.advicePanel, ...api.adviceAttachments,
        adviceRange: 'week',
        db: {
            aiPromptPrefs: { advice_general: { customNote: 'PRIVATE_SAVED_PREFERENCE' } },
            history: [{ id: 'PRIVATE_TRAINING', date: day, duration: 60, actions: [{ name: 'PRIVATE_TRAINING' }] }],
            dailyPlans: [{ date: day, title: 'PRIVATE_PLAN', type: 'strength', items: [{ name: 'PRIVATE_PLAN' }] },
                { date: '2026-12-19', title: 'PRIVATE_FUTURE_PLAN', type: 'strength', items: [{ name: 'PRIVATE_FUTURE_PLAN' }] }],
            health: {
                height: 177,
                profile: { age: 347, gender: 'female', conditions: [{ label: 'PRIVATE_CONDITION' }] },
                weights: [{ date: day, weight: 173.27 }],
                reports: [{ periodStart: priorDay, periodEnd: day, summary: 'PRIVATE_REPORT' }],
                exerciseLogs: [{ date: day, name: 'PRIVATE_EXERCISE', minutes: 1 }],
                rehabWeekly: [{ weekStart: day, actions: [{ name: 'PRIVATE_RX' }] }],
                foodLogs: [{ date: day, name: 'PRIVATE_FOOD', cal: 3 }],
                aiAdviceChat: [{ id: 'old-answer', role: 'assistant', at: day, content: 'PRIVATE_PREVIOUS_CHAT' }]
            }
        },
        activeRecords: rows => rows || [],
        sortedWeights() { return this.db.health.weights; },
        adviceRangeStart: () => new Date(priorDay),
        logicalDayStart: () => new Date(day),
        logicalDateKey: () => day,
        parseHistoryDate: value => new Date(value),
        dateFromKey: value => new Date(value),
        dateKey: date => date.toISOString().slice(0, 10),
        getActiveAdviceTemplate: () => null
    };
}

test('a broad question-only request never sends any automatic record, but includes an explicit attachment', () => {
    const api = buildHost();
    const prompt = '请综合分析我的全部记录：EXPLICIT_QUESTION';
    const options = { contextMode: 'none' };
    const messages = api.buildAdviceMessages(prompt, 'test-model', options);
    const outgoing = api.applyAdviceAttachmentsToMessages(messages, [
        { kind: 'text', name: 'own-note.txt', size: 123, text: 'EXPLICIT_ATTACHMENT', status: 'ready' }
    ]);
    const payload = JSON.stringify(outgoing);
    assert.match(payload, /EXPLICIT_QUESTION/);
    assert.match(payload, /EXPLICIT_ATTACHMENT/);
    assert.doesNotMatch(payload, /PRIVATE_|173\.27|177 cm|347/);
    assert.equal(messages.contextEvidence.mode, 'none');
    assert.equal(Object.keys(messages.contextEvidence.counts).length, 8);
    assert.ok(Object.values(messages.contextEvidence.counts).every(count => count === 0));
    const ordinary = JSON.stringify(api.buildAdviceMessages(prompt, 'test-model', { contextMode: 'auto' }));
    for (const mark of ['PRIVATE_REPORT', 'PRIVATE_TRAINING', 'PRIVATE_PLAN', 'PRIVATE_FUTURE_PLAN', 'PRIVATE_FOOD', 'PRIVATE_EXERCISE', '173.27']) {
        assert.ok(ordinary.includes(mark), 'normal mode control must actually carry ' + mark);
    }
});

test('question-only mode never applies a dormant template, demographics, saved preferences or prior conversation', () => {
    const api = buildHost();
    api.getActiveAdviceTemplate = () => ({
        scenario: 'custom', system: 'PRIVATE_TEMPLATE',
        user: 'PRIVATE_TEMPLATE_WITH_DEMOGRAPHICS {weight} {height} {age} {gender} {prompt}'
    });
    const request = api.buildAdviceMessages('EXPLICIT_NEW_QUESTION', 'test-model', { contextMode: 'none' });
    assert.match(JSON.stringify(request), /EXPLICIT_NEW_QUESTION/);
    assert.doesNotMatch(JSON.stringify(request), /PRIVATE_|173\.27|177|347/);
    const ordinary = JSON.stringify(api.buildAdviceMessages('EXPLICIT_NEW_QUESTION', 'test-model', { contextMode: 'auto' }));
    assert.match(ordinary, /PRIVATE_TEMPLATE_WITH_DEMOGRAPHICS 173\.27 177 347 女/);
    assert.match(ordinary, /PRIVATE_PREVIOUS_CHAT/);
});
