// @ts-expect-error TypeScript does not resolve browser query-pinned ESM; bump-version checks the exact URL.
import * as browserReasoning from './ai-reasoning-pure.mjs?v=536';
/** @type {typeof import('./ai-reasoning-pure.mjs')} */
const { normalizeReasoningOverride, toRouteDepthToken } = browserReasoning;

const IMAGE_PROMPT = 'Read the five digits shown in the attached test image. Reply with exactly those five ASCII digits and nothing else.';
const REASONING_PROMPT = 'This is a connection test. Reply with the single word OK.';
const ROUTE_CAP = 45_000;
const IMAGE_OUTPUT = 700;
const REASONING_OUTPUT = 1024;
const MAX_EXPLICIT_PROBE_BUDGET = 16_384;
const LOCAL_BLOCKS = new Set(['AI_MODEL_CAPABILITY_MISMATCH', 'AI_MODEL_DISABLED', 'AI_REASONING_UNSUPPORTED']);
/**
 * @typedef {{ai?:any,profileId?:string,modelId?:string,signal?:AbortSignal}} ProbeTarget
 * @typedef {ProbeTarget & {depth?:string,customOverride?:{paramStyle?:string,levels?:string|string[],wireMap?:Record<string,string>}|null}} ReasoningProbe
 * @typedef {{status:string,code:string,httpStatus?:number,parameterSent?:boolean,sentDepth?:string|null,accepted?:boolean|null,acknowledged?:boolean|null}} ProbeResult
 */
const RETRYABLE_CODES = new Set(['AI_TIMEOUT', 'AI_CANCELLED', 'NETWORK_ERROR', 'AI_OUTPUT_TRUNCATED', 'AI_OUTPUT_BLOCKED']);

function inconclusive(code, extra = {}) {
    return { status: 'inconclusive', code, ...extra };
}

function safeError(error, signal) {
    const httpStatus = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : null;
    if (signal?.aborted) return inconclusive('AI_CANCELLED');
    const known = String(error?.code || '');
    if (LOCAL_BLOCKS.has(known)) return { status: 'blocked', code: known };
    if (httpStatus && [400, 404, 405, 415, 422].includes(httpStatus)) {
        return { status: 'rejected', code: 'HTTP_REJECTED', httpStatus };
    }
    if (httpStatus) return inconclusive(httpStatus === 429 ? 'HTTP_RATE_LIMITED' : 'HTTP_ERROR', { httpStatus });
    return inconclusive(RETRYABLE_CODES.has(known) ? known : 'PROBE_REQUEST_FAILED');
}

function resolveProbeTarget(ai, taskId, profileId, modelId, depth) {
    if (!profileId || !modelId || typeof ai?.resolveTaskConfig !== 'function') return null;
    const effective = ai.resolveTaskConfig(taskId, {
        primary: { profileId, modelId }, fallbackMode: 'manual', fallbacks: [], reasoningDepth: depth,
        network: { mode: 'off' }
    });
    if (!effective || effective.profileId !== profileId || (effective.modelId || effective.model) !== modelId) return null;
    return effective;
}

function probeOptions(effective, taskId, signal) {
    return {
        effective: { ...effective, network: { mode: 'off' } },
        taskId, signal, timeoutMs: ROUTE_CAP, stream: false, capabilityProbe: true,
        allowNativeSearch: false, disableNativeSearch: true, disableNetworkSearch: true,
        requireCompleteOutput: true
    };
}

async function buildSyntheticImage() {
    const value = globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
    const digits = String(10000 + (value % 90000));
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = 500;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('CANVAS_UNAVAILABLE');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 500, 180);
    ctx.font = 'bold 110px Arial, sans-serif';
    ctx.fillStyle = '#000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(digits, 250, 90);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('CANVAS_ENCODER_UNAVAILABLE');
    return { digits, file: new File([blob], 'rehab-capability-probe.png', { type: 'image/png' }) };
}

/**
 * Use only a synthetic image and the exact selected transport. No image, digits or model output escape the result.
 * @param {ProbeTarget} options
 * @returns {Promise<ProbeResult>}
 */
export async function probeImageInput({ ai, profileId, modelId, signal } = {}) {
    const taskId = 'advice.vision';
    try {
        if (signal?.aborted) return inconclusive('AI_CANCELLED');
        const effective = resolveProbeTarget(ai, taskId, profileId, modelId, 'auto');
        if (!effective?.enabled || typeof ai.callVisionTextImage !== 'function') {
            return { status: 'blocked', code: effective?.capabilityState?.status === 'incompatible'
                ? 'AI_MODEL_CAPABILITY_MISMATCH' : 'PROBE_TARGET_UNAVAILABLE' };
        }
        if (effective.provider === 'acp') return { status: 'blocked', code: 'PROBE_TRANSPORT_UNSUPPORTED' };
        let challenge;
        try {
            challenge = await buildSyntheticImage();
        } catch {
            return inconclusive('PROBE_IMAGE_UNAVAILABLE');
        }
        if (signal?.aborted) return inconclusive('AI_CANCELLED');
        const result = await ai.callVisionTextImage(IMAGE_PROMPT, challenge.file, IMAGE_OUTPUT, '', probeOptions(effective, taskId, signal));
        if (signal?.aborted) return inconclusive('AI_CANCELLED');
        return String(result || '').trim() === challenge.digits
            ? { status: 'verified', code: 'IMAGE_MARKER_MATCH' }
            : { status: 'not-verified', code: 'IMAGE_MARKER_NOT_MATCHED' };
    } catch (error) {
        return safeError(error, signal);
    }
}

/**
 * Match only explicit response fields reporting a setting; never infer from latency, output,
 * reasoning-token usage, or a model's textual claims. An echo is not proof of internal depth.
 */
export function compareReasoningResponseEcho(payload, sent) {
    if (!payload || typeof payload !== 'object' || payload.error || !sent) return null;
    const relevant = [
        [sent.reasoning?.effort, payload.reasoning?.effort],
        [sent.reasoning?.max_tokens, payload.reasoning?.max_tokens],
        [sent.reasoning?.enabled, payload.reasoning?.enabled],
        [sent.reasoning_effort, payload.reasoning_effort],
        [sent.enable_thinking, payload.enable_thinking],
        [sent.thinking?.type, payload.thinking?.type],
        [sent.thinking?.budget_tokens, payload.thinking?.budget_tokens],
        [sent.thinkingConfig?.thinkingLevel, payload.generationConfig?.thinkingConfig?.thinkingLevel ?? payload.thinkingConfig?.thinkingLevel],
        [sent.thinkingConfig?.thinkingBudget, payload.generationConfig?.thinkingConfig?.thinkingBudget ?? payload.thinkingConfig?.thinkingBudget],
        [sent.output_config?.effort, payload.output_config?.effort]
    ].filter(([want]) => typeof want === 'string' || typeof want === 'boolean' || Number.isFinite(want));
    if (!relevant.length) return null;
    if (relevant.some(([want, got]) => got != null && want !== got)) return false;
    return relevant.every(([want, got]) => want === got) ? true : null;
}

/**
 * A bounded single request. A validated draft may be tested without persisting it.
 * @param {ReasoningProbe} options
 * @returns {Promise<ProbeResult>}
 */
export async function probeReasoningEffort({ ai, profileId, modelId, depth, customOverride, signal } = {}) {
    const taskId = 'advice.chat';
    const selected = toRouteDepthToken(depth, '');
    let sentDepth = null;
    let acknowledged = null;
    let validResponse = null;
    let acceptedHttpStatus = null;
    if (!selected || selected === 'auto') return { status: 'blocked', code: 'PROBE_EXPLICIT_EFFORT_REQUIRED', parameterSent: false, accepted: false, acknowledged: null };
    try {
        if (signal?.aborted) return inconclusive('AI_CANCELLED', { parameterSent: false, accepted: null, acknowledged: null });
        const effective = resolveProbeTarget(ai, taskId, profileId, modelId, selected);
        if (!effective?.enabled || typeof ai.call !== 'function' || effective.provider === 'acp') {
            return { status: 'blocked', code: 'PROBE_TARGET_UNAVAILABLE', parameterSent: false, accepted: false, acknowledged: null };
        }
        // Keep the actual route, capabilities and keys from the existing resolver.
        // The validated override only affects this diagnostic request, not app state.
        const normalizedOverride = normalizeReasoningOverride(customOverride);
        // Preflight locally where the runtime supplies its canonical planner. Never make
        // a default-only request and imply that it exercised the requested tier.
        const scoped = { ...effective, reasoningDepth: selected, ...(normalizedOverride ? { customReasoningOverride: normalizedOverride } : {}) };
        if (typeof ai._reasoningRequestOptions === 'function') {
            const plan = ai._reasoningRequestOptions(scoped, REASONING_OUTPUT);
            if (!Object.keys(plan?.params || {}).length || plan.effectiveDepth !== selected) {
                return { status: 'blocked', code: 'PROBE_EFFORT_NOT_DISPATCHED', parameterSent: false, accepted: false, acknowledged: null };
            }
            const budget = Math.max(Number(plan.thinkingBudget) || 0, Number(plan.params?.reasoning?.max_tokens) || 0);
            if (budget > MAX_EXPLICIT_PROBE_BUDGET) {
                return { status: 'blocked', code: 'PROBE_BUDGET_LIMIT', parameterSent: false, accepted: false, acknowledged: null };
            }
        }
        const out = await ai.call([{ role: 'user', content: REASONING_PROMPT }], REASONING_OUTPUT, {
            ...probeOptions(scoped, taskId, signal),
            onReasoningDispatch: decision => {
                if (decision?.parameterSent === true) sentDepth = decision.sentDepth || null;
            },
            onReasoningProbeResponse: evidence => {
                validResponse = evidence?.valid === true;
                acknowledged = evidence?.echo === true ? true : evidence?.echo === false ? false : null;
                const http = evidence?.httpStatus;
                if (Number.isInteger(http) && http >= 200 && http < 300) acceptedHttpStatus = http;
            },
            compareReasoningProbeEcho: compareReasoningResponseEcho
        });
        if (signal?.aborted) return inconclusive('AI_CANCELLED', { parameterSent: !!sentDepth, sentDepth, accepted: null, acknowledged: null });
        if (sentDepth !== selected) return inconclusive('PROBE_EFFORT_NOT_DISPATCHED', { parameterSent: !!sentDepth, sentDepth, accepted: null, acknowledged: null });
        if (validResponse === false || (validResponse !== true && (typeof out !== 'string' || !out.trim()))) {
            return inconclusive('PROBE_RESPONSE_UNVERIFIED', { parameterSent: true, sentDepth, accepted: null, acknowledged: null });
        }
        return {
            status: acknowledged === true ? 'acknowledged' : acknowledged === false ? 'mismatch' : 'accepted',
            code: acknowledged === true ? 'EFFORT_ECHO_MATCH' : acknowledged === false ? 'EFFORT_ECHO_MISMATCH' : 'EFFORT_ECHO_MISSING',
            parameterSent: true, sentDepth, accepted: true, acknowledged,
            ...(acceptedHttpStatus == null ? {} : { httpStatus: acceptedHttpStatus })
        };
    } catch (error) {
        const failure = safeError(error, signal);
        return { ...failure, parameterSent: !!sentDepth, sentDepth,
            accepted: failure.status === 'blocked' || failure.status === 'rejected' ? false : null,
            acknowledged: null };
    }
}
