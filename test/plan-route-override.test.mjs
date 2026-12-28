// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as aiRoutingPure from '../ai-routing-pure.mjs';
import * as planAiPure from './helpers/plan-ai-pure.mjs';

const planAiSource = readFileSync(new URL('../plan-ai.js', import.meta.url), 'utf8');

function createHarness(options = {}) {
    const promptInput = { value: '保留疼痛反馈，安排轻量训练' };
    const runStreamCalls = [];
    const toastCalls = [];
    const statuses = [];
    let setTaskRouteCalls = 0;
    const ai = {
        call: async () => '',
        runStream: async (...args) => {
            runStreamCalls.push(args);
            return options.runStream?.(...args) ?? '{}';
        },
        setTaskRoute: () => { setTaskRouteCalls += 1; }
    };
    const sandbox = {
        ai,
        console,
        document: {
            getElementById: (id) => id === 'planAiPrompt' ? promptInput : null,
            querySelector: () => null,
            querySelectorAll: () => []
        },
        window: {
            ai,
            actionIdentity: {},
            aiRoutingPure,
            planAiPure,
            searchToolLoop: {
                urlsFromText: value => Object.freeze(String(value || '').match(/https:\/\/[^\s]+/g) || []),
                normalizeUserProvidedUrls: value => Array.isArray(value) ? [...new Set(value)] : []
            },
            planPolicy: { isProtectedPlanTask: () => false },
            toast: { show: (...args) => toastCalls.push(args), sanitize: (error) => String(error?.message || error || '') }
        }
    };
    sandbox.globalThis = sandbox;
    sandbox.toast = sandbox.window.toast;
    vm.createContext(sandbox);
    vm.runInContext(planAiSource, sandbox);
    const data = {
        ...sandbox.window.dataPlanAi,
        _planAiMode: 'today',
        _planAiTypes: ['rehab'],
        _planAiConditionIds: ['condition-knee'],
        _planAiTemporaryConditions: ['上下楼疼痛'],
        _pendingPlanAiPlans: [{ title: '用户编辑中的预览' }],
        db: { dailyPlans: [], history: [], health: {} },
        logicalDateKey: () => '2026-07-12',
        buildPlanAiContext: (mode, prompt) => `${mode}:${prompt}`,
        validatePlanAiPayload: () => ({ ok: true, errors: [] }),
        parsePlanAiPayload: () => ({ ok: true, plans: [{ type: 'rehab', date: '2026-07-12', items: [] }] }),
        previewPlanAiPlans(plans) { this.previewCalls = (this.previewCalls || 0) + 1; this.previewedPlans = plans; },
        setPlanAiPending() {},
        setPlanAiStatus(...args) { statuses.push(args); }
    };
    if (options.realValidation) {
        data.validatePlanAiPayload = sandbox.window.dataPlanAi.validatePlanAiPayload;
        data.parsePlanAiPayload = sandbox.window.dataPlanAi.parsePlanAiPayload;
    }
    if (options.models) ai.models = options.models;
    if (options.resolveTaskConfig) ai.resolveTaskConfig = options.resolveTaskConfig;
    return { data, promptInput, routeCalls: runStreamCalls, statuses, toastCalls, setTaskRouteCalls: () => setTaskRouteCalls };
}

const slot = (date, type) => ({ date, type, title: '合成训练', items: [{
    name: '合成训练动作', category: 'main', spec: { sets: 1, reps: 3, work: 2, repRest: 0, actionRest: 0, mode: 'reps', isAlt: false }
}] });

test('real parser rejects missing selected slot, repairs once using the original range, and only previews full plans', async () => {
    const day = '2026-07-12';
    const harness = createHarness({ realValidation: true, runStream: async (_taskId, messages, _tokens, onToken) => {
        const count = messages.length;
        const text = JSON.stringify({ plans: count === 2 ? [slot(day, 'rehab')] : [slot(day, 'rehab'), slot(day, 'custom')] });
        onToken(text, text, { finishReason: 'stop' });
        return { text, meta: { finishReason: 'stop' } };
    }});
    harness.data._planAiTypes = ['rehab', 'custom'];
    harness.data.buildPlanAiContext = (_mode, _prompt, _types, options) => JSON.stringify(options.targetDates);
    await harness.data.submitPlanAi('today');
    assert.equal(harness.routeCalls.length, 2);
    assert.equal(harness.routeCalls[0][1][1].content, '["2026-07-12"]');
    assert.match(harness.routeCalls[1][1][2].content, /缺:2026-07-12\/custom/);
    assert.equal(harness.data.previewCalls, 1);
    assert.equal(harness.data.previewedPlans.length, 2);
    assert.equal(harness.data.db.dailyPlans.length, 0);
});

test('two incomplete real responses expose missing date/type without raw output or any database/preview change', async () => {
    const harness = createHarness({ realValidation: true, runStream: async () => ({ text: JSON.stringify({ plans: [slot('2026-07-12', 'rehab')] }), meta: { finishReason: 'stop' } }) });
    harness.data._planAiTypes = ['rehab', 'custom'];
    const before = JSON.stringify(harness.data.db);
    const prev = harness.data._pendingPlanAiPlans;
    await harness.data.submitPlanAi('today');
    assert.equal(harness.routeCalls.length, 2);
    assert.equal(harness.data.previewCalls || 0, 0);
    assert.equal(harness.data._pendingPlanAiPlans, prev);
    assert.equal(JSON.stringify(harness.data.db), before);
    assert.equal(harness.promptInput.value, '保留疼痛反馈，安排轻量训练');
    const [, state, details] = harness.statuses.at(-1);
    assert.equal(state, 'error');
    assert.match(details.errors.join(' '), /2026-07-12.*custom/);
    assert.match(details.description, /原计划未修改/);
    assert.equal(details.retry, true);
});

test('stream truncation is not mistaken for valid complete JSON and the one retry uses a larger bounded budget', async () => {
    const dates = Array.from({ length: 7 }, (_, index) => '2026-07-' + (12 + index));
    const text = JSON.stringify({ plans: dates.flatMap(date => ['rehab','custom'].map(type => slot(date, type))) });
    let calls = 0;
    const harness = createHarness({ realValidation: true, runStream: async (_taskId, _messages, _tokens, onToken) => {
        calls++;
        onToken(text, text, { finishReason: 'length', done: true });
        return text; // Real run() historically omitted response finish metadata.
    }});
    harness.data._planAiTypes = ['rehab', 'custom'];
    await harness.data.submitPlanAi('week');
    assert.equal(calls, 2);
    const [first, second] = harness.routeCalls.map(call => call[2]);
    assert.ok(first > 5200 && second > first && second <= 32000);
    assert.ok(harness.routeCalls.every(call => call[4].requireCompleteOutput));
    assert.equal(harness.data.previewCalls || 0, 0);
    assert.match(harness.statuses.at(-1)[2].description, /长度上限.*改成今日计划/);
});

test('known output cap is respected and a nonstream truncation error does not expose partial output', async () => {
    let calls = 0;
    const harness = createHarness({ realValidation: true, models: [{ id: 'm', profileId: 'p', maxOutputTokens: 4096 }], resolveTaskConfig: () => ({ modelId: 'm', profileId: 'p' }), runStream: async () => {
        calls++;
        throw Object.assign(new Error('synthetic private raw response'), { code: 'AI_OUTPUT_TRUNCATED' });
    }});
    harness.data._planAiTypes = ['rehab', 'custom', 'cut', 'bulk', 'maintenance'];
    await harness.data.submitPlanAi('week');
    assert.equal(calls, 2);
    assert.deepEqual(harness.routeCalls.map(call => call[2]), [4096,4096]);
    assert.equal(harness.data.previewCalls || 0, 0);
    assert.match(harness.statuses.at(-1)[2].description, /长度上限/);
    assert.doesNotMatch(JSON.stringify(harness.statuses), /synthetic private raw response/);
});

test('known request failures carry safe actionable reasons in persistent status details', async () => {
    for (const [meta, expected] of [[{ status: 429 }, /额度不足/], [{ status: 401 }, /登录凭据/], [{ status: 413 }, /减少一次生成/], [{ code: 'AI_TIMEOUT' }, /等待时间/], [{ code: 'NETWORK_ERROR' }, /检查网络/], [{ code: 'AI_ROUTE_UNAVAILABLE' }, /重新选择/], [{}, /未收到可用/]]) {
        const harness = createHarness({ runStream: async () => { throw Object.assign(new Error('synthetic private URL https://example.test/?token=secret'), meta); } });
        await harness.data.submitPlanAi('today');
        const [, state, details] = harness.statuses.at(-1);
        assert.equal(state, 'error');
        assert.match(details.description, expected);
        assert.doesNotMatch(JSON.stringify(harness.statuses), /example.test|secret/);
        assert.equal(harness.routeCalls.length, 1);
        assert.equal(harness.data.previewCalls || 0, 0);
    }
});

for (const [mode, taskId] of [['today', 'plan.today'], ['week', 'plan.week']]) {
    test(`${taskId} carries routeOverride through submitPlanAi to ai.runStream`, async () => {
        const harness = createHarness();
        const routeOverride = Object.freeze({ profileId: 'backup-profile', modelId: `backup-${mode}` });
        const originalTypes = [...harness.data._planAiTypes];

        await harness.data.submitPlanAi(mode, { routeOverride });

        assert.equal(harness.routeCalls.length, 1);
        assert.equal(harness.routeCalls[0][0], taskId);
        assert.deepEqual(harness.routeCalls[0][4]?.routeOverride, routeOverride);
        assert.equal(harness.promptInput.value, '保留疼痛反馈，安排轻量训练');
        assert.deepEqual(harness.data._planAiTypes, originalTypes);
        assert.equal(harness.setTaskRouteCalls(), 0);
    });
}

test('plan fallback action retries once with safe target and preserves sheet state', async () => {
    const target = Object.freeze({ profileId: 'backup-profile', modelId: 'backup-plan' });
    let requestCount = 0;
    const harness = createHarness({
        runStream: async () => {
            requestCount += 1;
            if (requestCount === 1) {
                const error = new Error('primary failed');
                error.aiFallback = { taskId: 'plan.today', target };
                throw error;
            }
            return { text: '{}', meta: { taskId: 'plan.today', profileId: target.profileId, modelId: target.modelId } };
        }
    });
    harness.promptInput.value = '参考 https://example.com/fallback 制定计划';
    const originalPreview = harness.data._pendingPlanAiPlans;
    const originalTypes = [...harness.data._planAiTypes];
    const originalConditions = [...harness.data._planAiConditionIds];
    const originalTemporaryConditions = [...harness.data._planAiTemporaryConditions];

    await harness.data.submitPlanAi('today');

    assert.equal(harness.data.previewCalls || 0, 0);
    assert.equal(harness.data._pendingPlanAiPlans, originalPreview);
    assert.equal(harness.promptInput.value, '参考 https://example.com/fallback 制定计划');
    assert.deepEqual(harness.data._planAiTypes, originalTypes);
    assert.deepEqual(harness.data._planAiConditionIds, originalConditions);
    assert.deepEqual(harness.data._planAiTemporaryConditions, originalTemporaryConditions);

    const fallbackStatus = harness.statuses.find(([, state, details]) => state === 'error' && details?.actionLabel === '使用备用模型重试');
    assert.equal(harness.toastCalls.some(([, type, config]) => type === 'error' && config?.action === '使用备用模型重试'), false, 'persistent action must not be covered by a duplicate toast');
    const retry = fallbackStatus?.[2]?.onAction;
    assert.equal(typeof retry, 'function');

    const firstRetry = retry();
    const duplicateRetry = retry();
    await firstRetry;
    await duplicateRetry;

    assert.equal(harness.routeCalls.length, 2);
    assert.deepEqual(harness.routeCalls[1][4]?.routeOverride, target);
    assert.equal(harness.routeCalls[0][4]?.userProvidedUrls, harness.routeCalls[1][4]?.userProvidedUrls);
    assert.equal(Object.isFrozen(harness.routeCalls[1][4]?.userProvidedUrls), true);
    assert.equal(harness.data.previewCalls, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(harness.data._lastPlanAiMeta)), {
        taskId: 'plan.today',
        profileId: target.profileId,
        modelId: target.modelId,
        searchEvidence: []
    });
    assert.equal(harness.promptInput.value, '参考 https://example.com/fallback 制定计划');
    assert.deepEqual(harness.data._planAiTypes, originalTypes);
    assert.deepEqual(harness.data._planAiConditionIds, originalConditions);
    assert.deepEqual(harness.data._planAiTemporaryConditions, originalTemporaryConditions);
    assert.equal(harness.setTaskRouteCalls(), 0);
});

test('plan JSON repair reuses runtime budget and the original explicit URL authorization', async () => {
    const budgets = [];
    const urlSets = [];
    let modelCalls = 0;
    const harness = createHarness({
        runStream: async (_taskId, _messages, _tokens, _onToken, options) => {
            modelCalls += 1;
            budgets.push(options.searchBudget);
            urlSets.push(options.userProvidedUrls);
            if (modelCalls === 1) {
                options.searchBudget.remaining -= 2;
                options.searchBudget.attempts.push(
                    { kind: 'external', providerId: 'provider-a', status: 'failed' },
                    { kind: 'external', providerId: 'provider-b', status: 'success' }
                );
                return { text: '{"plans":', meta: { taskId: 'plan.today', profileId: 'p1', modelId: 'm1', searchEvidence: [{ url: 'https://example.com/source' }] } };
            }
            assert.equal(options.searchBudget.remaining, 0);
            return { text: '{}', meta: { taskId: 'plan.today', profileId: 'p1', modelId: 'm1' } };
        }
    });
    harness.promptInput.value = '请参考 https://example.com/guide 后安排计划';
    let validations = 0;
    harness.data.validatePlanAiPayload = () => (++validations === 1
        ? { ok: false, errors: ['invalid json'] }
        : { ok: true, errors: [] });

    await harness.data.submitPlanAi('today');

    assert.equal(modelCalls, 2);
    assert.equal(budgets[0], budgets[1]);
    assert.equal(urlSets[0], urlSets[1]);
    assert.equal(Object.isFrozen(urlSets[0]), true);
    assert.deepEqual(Array.from(urlSets[0]), ['https://example.com/guide']);
    assert.equal(budgets[1].remaining, 0);
    assert.equal(JSON.stringify(budgets[1].attempts.map(item => item.providerId)), JSON.stringify(['provider-a', 'provider-b']));
});

test('plan response received after a prescription change cannot create a preview or request repair', async () => {
    let version = 'r1';
    let validations = 0;
    const harness = createHarness({
        runStream: async () => {
            version = 'r2';
            return { text: '{"plans":' };
        }
    });
    const draft = harness.data._pendingPlanAiPlans;
    const statuses = [];
    harness.data.aiPrescriptionRevision = () => version;
    harness.data.checkAiPrescriptionRevision = async (expected) => expected === version ? '' : '处方已更新';
    harness.data.setPlanAiStatus = (message) => statuses.push(message);
    harness.data.validatePlanAiPayload = () => { validations++; return { ok: false, errors: ['invalid json'] }; };
    await harness.data.submitPlanAi('today');
    assert.equal(harness.routeCalls.length, 1);
    assert.equal(validations, 0);
    assert.equal(harness.data._pendingPlanAiPlans, draft);
    assert.equal(harness.data.previewCalls, undefined);
    assert.equal(statuses.at(-1), '处方已更新');
});
