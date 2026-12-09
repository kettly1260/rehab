// @ts-nocheck
/**
 * Pure DoseV2 domain model, normalization, field-level patching,
 * batch editing preview/commit, and prescription/policy validation.
 * Zero DOM, zero network, zero AI provider dependencies.
 */

export const DOSE_VERSION = 2;
export const EXECUTION_MODES = Object.freeze(['manual-reps', 'paced-reps', 'timed-set', 'repeated-hold']);
export const SIDE_MODES = Object.freeze(['none', 'left-only', 'right-only', 'both-sequential']);
export const LOAD_UNITS = Object.freeze(['kg', 'lb', 'band', 'bodyweight']);
export const SOURCE_KINDS = Object.freeze(['manual', 'prescription', 'routine', 'daily-plan', 'confirmed-ai']);
export const MAX_COMPILE_PHASES_HARD_CAP = 50000;

const EXECUTION_MODE_SET = new Set(EXECUTION_MODES);
const SIDE_MODE_SET = new Set(SIDE_MODES);
const LOAD_UNIT_SET = new Set(LOAD_UNITS);
const CONDITIONAL_CAUTION_RE = /疼痛|痛|不适|酸痛|肿胀|眩晕|停止|暂停|如无|若出现|谨慎|禁忌|避免|禁止|红肿|发炎|doctor|pain|stop|caution|avoid/i;
const HARD_BLOCK_RE = /严禁|绝对禁止|禁止使用|急性期禁用|contraindicated/i;

function deepClone(value) {
    if (value == null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => deepClone(item));
    const out = {};
    for (const [key, val] of Object.entries(value)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        out[key] = deepClone(val);
    }
    return out;
}

function stableHash(input = '') {
    let hash = 2166136261;
    const text = String(input || '');
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
}

let _uidSeq = 0;
export function createStableId(prefix = 'id', seed = '') {
    if (seed) return `${prefix}-${stableHash(seed)}`;
    _uidSeq += 1;
    return `${prefix}-${Date.now().toString(36)}-${_uidSeq.toString(36)}`;
}

function isPresent(value) {
    return value !== undefined && value !== null && value !== '';
}

function parseTriStateNumber(raw, { integer = false, min = 0, allowZero = true, field = 'value' } = {}, issues = [], path = field) {
    if (raw === undefined) return { state: 'undefined', value: undefined };
    if (raw === null || raw === '') return { state: 'null', value: null };
    const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
    if (!Number.isFinite(num)) {
        issues.push({ path, code: 'invalid-number', message: `${field} 必须是有效数字`, raw });
        return { state: 'invalid', value: null };
    }
    if (num < min || (!allowZero && num === 0)) {
        issues.push({
            path,
            code: num < 0 ? 'negative-number' : 'out-of-range',
            message: `${field} 不能${num < 0 ? '为负数' : allowZero ? `小于 ${min}` : `小于或等于 0`}`,
            raw
        });
        return { state: 'invalid', value: null };
    }
    if (integer && !Number.isInteger(num)) {
        issues.push({ path, code: 'non-integer', message: `${field} 必须是整数`, raw });
        return { state: 'invalid', value: null };
    }
    return { state: 'valid', value: num };
}

export function createEmptySideDose(overrides = {}) {
    const base = {
        reps: null,
        repDurationSec: null,
        holdSec: null,
        setDurationSec: null,
        restBetweenRepsSec: null,
        intervalRest: null,
        load: null,
        targetEffort: null,
        ...deepClone(overrides)
    };
    if (base.repDurationIncludesHold === undefined) delete base.repDurationIncludesHold;
    return base;
}

export function createSetSpec(overrides = {}, seed = '') {
    const common = createEmptySideDose(overrides.common || {});
    return {
        setId: String(overrides.setId || createStableId('set', seed)),
        common,
        ...(overrides.leftOverride ? { leftOverride: deepClone(overrides.leftOverride) } : {}),
        ...(overrides.rightOverride ? { rightOverride: deepClone(overrides.rightOverride) } : {}),
        restBetweenSidesSec: overrides.restBetweenSidesSec === undefined ? null : overrides.restBetweenSidesSec,
        restAfterSetSec: overrides.restAfterSetSec === undefined ? null : overrides.restAfterSetSec
    };
}

export function createDoseV2(overrides = {}) {
    const mode = EXECUTION_MODE_SET.has(overrides.mode) ? overrides.mode : 'manual-reps';
    const sideMode = SIDE_MODE_SET.has(overrides.sideMode) ? overrides.sideMode : 'none';
    const sets = Array.isArray(overrides.sets) && overrides.sets.length
        ? overrides.sets.map((s, idx) => createSetSpec(s, overrides.seed ? `${overrides.seed}:set:${idx}` : ''))
        : [createSetSpec({}, overrides.seed ? `${overrides.seed}:set:0` : '')];
    return {
        version: DOSE_VERSION,
        mode,
        sideMode,
        ...(sideMode === 'both-sequential' ? { firstSide: overrides.firstSide === 'right' ? 'right' : 'left' } : {}),
        sets,
        restAfterItemSec: overrides.restAfterItemSec === undefined ? null : overrides.restAfterItemSec
    };
}

function normalizeIntervalRest(raw, issues, path) {
    if (raw === undefined) return undefined;
    if (raw === null) return null;
    if (typeof raw !== 'object') {
        issues.push({ path, code: 'invalid-interval-rest', message: '每 N 次间隔休息格式无效', raw });
        return null;
    }
    const everyRes = parseTriStateNumber(raw.everyReps, { integer: true, min: 1, allowZero: false, field: '每 N 次' }, issues, `${path}.everyReps`);
    const secRes = parseTriStateNumber(raw.seconds, { integer: false, min: 0, allowZero: true, field: '间隔休息秒数' }, issues, `${path}.seconds`);
    if (everyRes.state === 'null' && secRes.state === 'null') return null;
    if (everyRes.state !== 'valid' || secRes.state !== 'valid') {
        if (everyRes.state === 'null') issues.push({ path: `${path}.everyReps`, code: 'missing', message: '请填写每 N 次数量' });
        if (secRes.state === 'null') issues.push({ path: `${path}.seconds`, code: 'missing', message: '请填写间隔休息秒数' });
        return null;
    }
    return { everyReps: everyRes.value, seconds: secRes.value };
}

function normalizeLoad(raw, issues, path) {
    if (raw === undefined) return undefined;
    if (raw === null) return null;
    if (typeof raw !== 'object') {
        issues.push({ path, code: 'invalid-load', message: '负荷格式无效', raw });
        return null;
    }
    const unitRaw = String(raw.unit ?? '').trim().toLowerCase();
    const valRes = parseTriStateNumber(raw.value, { integer: false, min: 0, allowZero: true, field: '负荷数值' }, issues, `${path}.value`);
    if (valRes.state === 'null' && !unitRaw) return null;
    const unit = unitRaw || 'kg';
    if (!LOAD_UNIT_SET.has(unit)) {
        issues.push({ path: `${path}.unit`, code: 'invalid-load-unit', message: `不支持的负荷单位：${unitRaw}`, raw });
        return null;
    }
    if (valRes.state !== 'valid') {
        if (valRes.state === 'null') issues.push({ path: `${path}.value`, code: 'missing', message: '请填写负荷数值' });
        return null;
    }
    return { value: valRes.value, unit };
}

function normalizeTargetEffort(raw, issues, path) {
    if (raw === undefined) return undefined;
    if (raw === null) return null;
    if (typeof raw !== 'object') {
        issues.push({ path, code: 'invalid-effort', message: '目标用力程度格式无效', raw });
        return null;
    }
    const scale = String(raw.scale || 'RPE').trim() || 'RPE';
    const valRes = parseTriStateNumber(raw.value, { integer: false, min: 1, allowZero: false, field: '目标 RPE' }, issues, `${path}.value`);
    if (valRes.state === 'null') return null;
    if (valRes.state !== 'valid') return null;
    if (scale.toUpperCase() === 'RPE' && valRes.value > 10) {
        issues.push({ path: `${path}.value`, code: 'out-of-range', message: 'RPE 目标范围应在 1–10 之间', raw });
        return null;
    }
    return { scale, value: valRes.value };
}

function normalizeSideDose(raw = {}, isOverride = false, issues = [], path = 'common') {
    const out = {};
    const fields = [
        ['reps', { integer: true, min: 1, allowZero: false, field: '次数' }],
        ['repDurationSec', { integer: false, min: 0.1, allowZero: false, field: '单次总时长' }],
        ['holdSec', { integer: false, min: 0.1, allowZero: false, field: '保持时长' }],
        ['setDurationSec', { integer: false, min: 0.1, allowZero: false, field: '每组持续时长' }],
        ['restBetweenRepsSec', { integer: false, min: 0, allowZero: true, field: '次间休息' }]
    ];
    for (const [key, opts] of fields) {
        const res = parseTriStateNumber(raw?.[key], opts, issues, `${path}.${key}`);
        if (isOverride) {
            if (res.state !== 'undefined') out[key] = res.value;
        } else {
            out[key] = res.state === 'undefined' ? null : res.value;
        }
    }
    if (raw && 'repDurationIncludesHold' in raw) {
        if (typeof raw.repDurationIncludesHold === 'boolean') {
            out.repDurationIncludesHold = raw.repDurationIncludesHold;
        } else if (raw.repDurationIncludesHold !== undefined) {
            out.repDurationIncludesHold = undefined;
        }
    }
    if (!isOverride || (raw && 'intervalRest' in raw)) {
        const ir = normalizeIntervalRest(raw?.intervalRest, issues, `${path}.intervalRest`);
        if (!isOverride) out.intervalRest = ir === undefined ? null : ir;
        else if (ir !== undefined) out.intervalRest = ir;
    }
    if (!isOverride || (raw && 'load' in raw)) {
        const ld = normalizeLoad(raw?.load, issues, `${path}.load`);
        if (!isOverride) out.load = ld === undefined ? null : ld;
        else if (ld !== undefined) out.load = ld;
    }
    if (!isOverride || (raw && 'targetEffort' in raw)) {
        const ef = normalizeTargetEffort(raw?.targetEffort, issues, `${path}.targetEffort`);
        if (!isOverride) out.targetEffort = ef === undefined ? null : ef;
        else if (ef !== undefined) out.targetEffort = ef;
    }
    return out;
}

export function inferModeFromLegacy(input = {}) {
    const rawMode = String(input.mode || '').trim();
    if (EXECUTION_MODE_SET.has(rawMode)) return rawMode;
    if (rawMode === 'hold' || rawMode === 'alt-hold') {
        const reps = Number(input.reps || 0);
        return reps > 1 ? 'repeated-hold' : 'timed-set';
    }
    if (rawMode === 'reps' || rawMode === 'alt-reps') {
        return Number(input.work || 0) > 0 ? 'paced-reps' : 'manual-reps';
    }
    const work = Number(input.work || 0);
    const reps = Number(input.reps || 0);
    if (work > 0 && reps <= 1 && reps !== 0) return 'timed-set';
    if (work > 0 && reps > 1) return 'paced-reps';
    if (reps > 0) return 'manual-reps';
    return null;
}

function legacySideMode(input = {}) {
    if (SIDE_MODE_SET.has(input.sideMode)) return input.sideMode;
    const rawMode = String(input.mode || '').trim();
    if (input.isAlt || rawMode.startsWith('alt-')) return 'both-sequential';
    return 'none';
}

export function computeMissingPaths(dose) {
    const missing = [];
    if (!dose || typeof dose !== 'object') return ['dose'];
    if (!dose.mode || !EXECUTION_MODE_SET.has(dose.mode)) {
        missing.push('mode');
        return missing;
    }
    if (!Array.isArray(dose.sets) || dose.sets.length < 1) {
        missing.push('sets');
        return missing;
    }
    const checkSide = (sideDose, prefix) => {
        if (dose.mode === 'manual-reps') {
            if (!Number.isInteger(sideDose.reps) || sideDose.reps < 1) missing.push(`${prefix}.reps`);
        } else if (dose.mode === 'paced-reps') {
            if (!Number.isInteger(sideDose.reps) || sideDose.reps < 1) missing.push(`${prefix}.reps`);
            if (!(Number.isFinite(sideDose.repDurationSec) && sideDose.repDurationSec > 0)) missing.push(`${prefix}.repDurationSec`);
            if (
                Number.isFinite(sideDose.holdSec) && sideDose.holdSec > 0
                && Number.isFinite(sideDose.repDurationSec) && sideDose.repDurationSec > 0
                && typeof sideDose.repDurationIncludesHold !== 'boolean'
            ) {
                missing.push(`${prefix}.repDurationIncludesHold`);
            }
        } else if (dose.mode === 'timed-set') {
            if (!(Number.isFinite(sideDose.setDurationSec) && sideDose.setDurationSec > 0)) missing.push(`${prefix}.setDurationSec`);
        } else if (dose.mode === 'repeated-hold') {
            if (!Number.isInteger(sideDose.reps) || sideDose.reps < 1) missing.push(`${prefix}.reps`);
            if (!(Number.isFinite(sideDose.holdSec) && sideDose.holdSec > 0)) missing.push(`${prefix}.holdSec`);
        }
    };
    dose.sets.forEach((setSpec, idx) => {
        const common = setSpec.common || {};
        if (dose.sideMode === 'both-sequential') {
            const left = { ...common, ...(setSpec.leftOverride || {}) };
            const right = { ...common, ...(setSpec.rightOverride || {}) };
            checkSide(left, `sets.${idx}.left`);
            checkSide(right, `sets.${idx}.right`);
        } else if (dose.sideMode === 'left-only') {
            checkSide({ ...common, ...(setSpec.leftOverride || {}) }, `sets.${idx}.left`);
        } else if (dose.sideMode === 'right-only') {
            checkSide({ ...common, ...(setSpec.rightOverride || {}) }, `sets.${idx}.right`);
        } else {
            checkSide(common, `sets.${idx}.common`);
        }
    });
    return missing;
}

/**
 * Normalize either a DoseV2 object or a legacy scalar spec/action into DoseV2 + issues + missingPaths.
 */
export function normalizeDose(input = {}, sourceContext = {}) {
    const issues = [];
    if (!input || typeof input !== 'object') {
        const empty = createDoseV2({ mode: 'manual-reps', seed: sourceContext.seed || '' });
        return { dose: empty, missingPaths: computeMissingPaths(empty), issues: [{ path: 'dose', code: 'empty', message: '缺少剂量配置' }] };
    }

    if (input.version === DOSE_VERSION && Array.isArray(input.sets)) {
        const mode = EXECUTION_MODE_SET.has(input.mode) ? input.mode : null;
        if (!mode) {
            issues.push({ path: 'mode', code: 'invalid-mode', message: '执行模式无效或待确认' });
        }
        const sideMode = SIDE_MODE_SET.has(input.sideMode) ? input.sideMode : 'none';
        const sets = input.sets.map((s, idx) => {
            const setId = String(s?.setId || createStableId('set', sourceContext.seed ? `${sourceContext.seed}:${idx}` : ''));
            const common = normalizeSideDose(s?.common || {}, false, issues, `sets.${idx}.common`);
            const leftOverride = s?.leftOverride ? normalizeSideDose(s.leftOverride, true, issues, `sets.${idx}.leftOverride`) : undefined;
            const rightOverride = s?.rightOverride ? normalizeSideDose(s.rightOverride, true, issues, `sets.${idx}.rightOverride`) : undefined;
            const rSide = parseTriStateNumber(s?.restBetweenSidesSec, { integer: false, min: 0, allowZero: true, field: '换边休息' }, issues, `sets.${idx}.restBetweenSidesSec`);
            const rSet = parseTriStateNumber(s?.restAfterSetSec, { integer: false, min: 0, allowZero: true, field: '组间休息' }, issues, `sets.${idx}.restAfterSetSec`);
            return {
                setId,
                common,
                ...(leftOverride && Object.keys(leftOverride).length ? { leftOverride } : {}),
                ...(rightOverride && Object.keys(rightOverride).length ? { rightOverride } : {}),
                restBetweenSidesSec: rSide.state === 'undefined' ? null : rSide.value,
                restAfterSetSec: rSet.state === 'undefined' ? null : rSet.value
            };
        });
        if (sets.length < 1) {
            issues.push({ path: 'sets', code: 'missing-sets', message: '至少需要 1 组' });
        }
        const rItem = parseTriStateNumber(input.restAfterItemSec, { integer: false, min: 0, allowZero: true, field: '动作间休息' }, issues, 'restAfterItemSec');
        const modeExplicit = input.modeExplicit === false ? false : Boolean(mode);
        const dose = {
            version: DOSE_VERSION,
            mode: mode || 'manual-reps',
            modeExplicit,
            sideMode,
            ...(sideMode === 'both-sequential' ? { firstSide: input.firstSide === 'right' ? 'right' : 'left' } : {}),
            sets,
            restAfterItemSec: rItem.state === 'undefined' ? null : rItem.value
        };
        if (!mode) dose.mode = input.mode || 'manual-reps';
        const missingPaths = modeExplicit ? computeMissingPaths(dose) : ['mode', ...computeMissingPaths({ ...dose, mode: 'manual-reps' })];
        return { dose, missingPaths, issues };
    }

    // Legacy scalar input adaptation (zeroes preserved, nulls preserved)
    const mode = inferModeFromLegacy(input);
    const sideMode = legacySideMode(input);
    const setsRes = parseTriStateNumber(input.sets, { integer: true, min: 1, allowZero: false, field: '组数' }, issues, 'sets');
    const setCount = setsRes.state === 'valid' ? setsRes.value : 0;
    const repsRes = parseTriStateNumber(input.reps, { integer: true, min: 0, allowZero: true, field: '次数' }, issues, 'reps');
    const workRes = parseTriStateNumber(input.work, { integer: false, min: 0, allowZero: true, field: '工作时长' }, issues, 'work');
    const repRestRes = parseTriStateNumber(input.repRest, { integer: false, min: 0, allowZero: true, field: '次间休息' }, issues, 'repRest');
    const setRestRes = parseTriStateNumber(input.actionRest, { integer: false, min: 0, allowZero: true, field: '组间休息' }, issues, 'actionRest');
    const itemRestRes = parseTriStateNumber(input.groupRest, { integer: false, min: 0, allowZero: true, field: '动作间休息' }, issues, 'groupRest');
    const switchRestRes = parseTriStateNumber(input.switchRest, { integer: false, min: 0, allowZero: true, field: '换边休息' }, issues, 'switchRest');

    const commonBase = createEmptySideDose({
        reps: mode === 'timed-set' ? null : (repsRes.state === 'valid' && repsRes.value > 0 ? repsRes.value : null),
        repDurationSec: mode === 'paced-reps' && workRes.state === 'valid' && workRes.value > 0 ? workRes.value : null,
        holdSec: mode === 'repeated-hold' && workRes.state === 'valid' && workRes.value > 0 ? workRes.value : null,
        setDurationSec: mode === 'timed-set' && workRes.state === 'valid' && workRes.value > 0 ? workRes.value : null,
        restBetweenRepsSec: repRestRes.state === 'valid' ? repRestRes.value : null,
        load: isPresent(input.weight)
            ? normalizeLoad({ value: input.weight, unit: input.weightUnit || 'kg' }, issues, 'load')
            : null,
        targetEffort: isPresent(input.targetRpe)
            ? normalizeTargetEffort({ scale: 'RPE', value: input.targetRpe }, issues, 'targetEffort')
            : null
    });

    const sets = [];
    const targetLen = Math.max(setCount, 0);
    for (let idx = 0; idx < targetLen; idx += 1) {
        sets.push(createSetSpec({
            setId: createStableId('set', sourceContext.seed ? `${sourceContext.seed}:s${idx}` : ''),
            common: commonBase,
            restBetweenSidesSec: switchRestRes.state === 'valid' ? switchRestRes.value : null,
            restAfterSetSec: setRestRes.state === 'valid' ? setRestRes.value : null
        }));
    }

    const dose = {
        version: DOSE_VERSION,
        mode: mode || 'manual-reps',
        modeExplicit: Boolean(mode),
        sideMode,
        ...(sideMode === 'both-sequential' ? { firstSide: input.firstSide === 'right' ? 'right' : 'left' } : {}),
        sets,
        restAfterItemSec: itemRestRes.state === 'valid' ? itemRestRes.value : null
    };
    const missingPaths = mode ? computeMissingPaths(dose) : ['mode'];
    if (setCount < 1 && !missingPaths.includes('sets')) missingPaths.unshift('sets');
    return { dose, missingPaths, issues };
}

function mergeSideValues(explicitVal, sourceVal, defaultVal, explicitPresent, sourcePresent, defaultPresent, allowDefault) {
    if (explicitPresent && explicitVal !== undefined) return { value: explicitVal, provenance: 'user' };
    if (sourcePresent && sourceVal !== undefined) return { value: sourceVal, provenance: 'source' };
    if (allowDefault && defaultPresent && defaultVal !== undefined) return { value: defaultVal, provenance: 'accepted-default' };
    return { value: null, provenance: 'missing' };
}

/**
 * Resolve effective dose following strict precedence:
 * explicit item override > selected source snapshot > user-accepted personal default (never auto-filled for prescription!) > missing.
 */
export function resolveEffectiveDose(item = {}) {
    const isPrescription = item?.sourceRef?.kind === 'prescription';
    const allowDefault = !isPrescription || Boolean(item?.acceptedPersonalDefaults);
    const dose = item?.dose ? deepClone(item.dose) : createDoseV2();
    const sourceDose = item?.sourceSnapshot?.dose || null;
    const defaultDose = item?.exerciseSnapshot?.dose || null;
    const provenance = { ...(item?.fieldProvenance || {}) };
    const issues = [];

    const resolvedSets = (dose.sets || []).map((setSpec, idx) => {
        const srcSet = sourceDose?.sets?.[idx] || sourceDose?.sets?.[0] || null;
        const defSet = defaultDose?.sets?.[idx] || defaultDose?.sets?.[0] || null;
        const nextCommon = { ...(setSpec.common || {}) };
        const keys = ['reps', 'repDurationSec', 'holdSec', 'setDurationSec', 'restBetweenRepsSec', 'intervalRest', 'load', 'targetEffort'];
        for (const k of keys) {
            const cur = nextCommon[k];
            const src = srcSet?.common?.[k];
            const def = defSet?.common?.[k];
            const res = mergeSideValues(
                cur, src, def,
                cur !== undefined && cur !== null,
                src !== undefined && src !== null,
                def !== undefined && def !== null,
                allowDefault
            );
            nextCommon[k] = res.value;
            if (res.provenance !== 'missing') provenance[`sets.${idx}.common.${k}`] = provenance[`sets.${idx}.common.${k}`] || res.provenance;
        }
        const rSide = mergeSideValues(
            setSpec.restBetweenSidesSec, srcSet?.restBetweenSidesSec, defSet?.restBetweenSidesSec,
            setSpec.restBetweenSidesSec !== undefined && setSpec.restBetweenSidesSec !== null,
            srcSet?.restBetweenSidesSec !== undefined && srcSet?.restBetweenSidesSec !== null,
            defSet?.restBetweenSidesSec !== undefined && defSet?.restBetweenSidesSec !== null,
            allowDefault
        );
        const rSet = mergeSideValues(
            setSpec.restAfterSetSec, srcSet?.restAfterSetSec, defSet?.restAfterSetSec,
            setSpec.restAfterSetSec !== undefined && setSpec.restAfterSetSec !== null,
            srcSet?.restAfterSetSec !== undefined && srcSet?.restAfterSetSec !== null,
            defSet?.restAfterSetSec !== undefined && defSet?.restAfterSetSec !== null,
            allowDefault
        );
        return {
            ...setSpec,
            common: nextCommon,
            restBetweenSidesSec: rSide.value,
            restAfterSetSec: rSet.value
        };
    });

    const rItem = mergeSideValues(
        dose.restAfterItemSec, sourceDose?.restAfterItemSec, defaultDose?.restAfterItemSec,
        dose.restAfterItemSec !== undefined && dose.restAfterItemSec !== null,
        sourceDose?.restAfterItemSec !== undefined && sourceDose?.restAfterItemSec !== null,
        defaultDose?.restAfterItemSec !== undefined && defaultDose?.restAfterItemSec !== null,
        allowDefault
    );

    const effectiveDose = {
        ...dose,
        sets: resolvedSets,
        restAfterItemSec: rItem.value
    };
    const missingPaths = computeMissingPaths(effectiveDose);
    if (effectiveDose.mode === 'paced-reps') {
        effectiveDose.sets.forEach((s, i) => {
            if (Number(s.common?.holdSec || 0) > 0 && Number(s.common?.repDurationSec || 0) > 0 && typeof s.common?.repDurationIncludesHold !== 'boolean') {
                issues.push({ path: `sets.${i}.common.repDurationIncludesHold`, code: 'ambiguous-hold', message: '请明确单次总时长是否包含保持时间' });
            }
        });
    }
    return {
        dose: effectiveDose,
        missingPaths,
        issues,
        complete: missingPaths.length === 0 && issues.length === 0,
        fieldProvenance: provenance
    };
}

export function hasPerSetDifferences(dose) {
    const sets = dose?.sets || [];
    if (sets.length <= 1) return false;
    const base = JSON.stringify({ c: sets[0].common, l: sets[0].leftOverride || null, r: sets[0].rightOverride || null, rs: sets[0].restBetweenSidesSec, ras: sets[0].restAfterSetSec });
    return sets.some((s) => JSON.stringify({ c: s.common, l: s.leftOverride || null, r: s.rightOverride || null, rs: s.restBetweenSidesSec, ras: s.restAfterSetSec }) !== base);
}

export function hasSideOverrides(dose) {
    return (dose?.sets || []).some((s) => Boolean(s.leftOverride && Object.keys(s.leftOverride).length) || Boolean(s.rightOverride && Object.keys(s.rightOverride).length));
}

export function hasIntervalRest(dose) {
    return (dose?.sets || []).some((s) => Boolean(s.common?.intervalRest || s.leftOverride?.intervalRest || s.rightOverride?.intervalRest));
}

export function hasLosslessLegacyProjection(dose) {
    if (!dose || dose.version !== DOSE_VERSION) return false;
    if (dose.sideMode === 'left-only' || dose.sideMode === 'right-only') return false;
    if (hasPerSetDifferences(dose) || hasSideOverrides(dose) || hasIntervalRest(dose)) return false;
    if (dose.mode === 'manual-reps') return false;
    const s0 = dose.sets?.[0];
    if (!s0) return false;
    if (dose.mode === 'timed-set' && Number(s0.common?.setDurationSec || 0) > 0) return true;
    if (dose.mode === 'paced-reps' || dose.mode === 'repeated-hold') return true;
    return false;
}

export function projectDoseV2ToLegacyFields(dose, existing = {}) {
    const s0 = dose?.sets?.[0] || {};
    const c = s0.common || {};
    const setsCount = Array.isArray(dose?.sets) ? dose.sets.length : 1;
    let reps = 0;
    let work = 0;
    if (dose?.mode === 'timed-set') {
        reps = 1;
        work = Number(c.setDurationSec || 0);
    } else if (dose?.mode === 'repeated-hold') {
        reps = Number(c.reps || 0);
        work = Number(c.holdSec || 0);
    } else if (dose?.mode === 'paced-reps') {
        reps = Number(c.reps || 0);
        work = Number(c.repDurationSec || 0);
    } else {
        reps = Number(c.reps || 0);
        work = 0;
    }
    return {
        ...existing,
        sets: Math.max(1, setsCount),
        reps,
        work,
        repRest: c.restBetweenRepsSec ?? 0,
        actionRest: s0.restAfterSetSec ?? 0,
        groupRest: dose?.restAfterItemSec ?? 0,
        switchRest: s0.restBetweenSidesSec ?? 0,
        isAlt: dose?.sideMode === 'both-sequential',
        legacyWriteProtected: !hasLosslessLegacyProjection(dose)
    };
}

export function isDoseV2WriteProtected(record) {
    if (!record || typeof record !== 'object') return false;
    if (record.legacyWriteProtected === true || Number(record.minDoseVersion || 0) >= 2) return true;
    if (record.doseV2 && !hasLosslessLegacyProjection(record.doseV2)) return true;
    return false;
}

/**
 * Field-level immutable patch on a WorkoutItem.
 * - Updating `note` or `name` does NOT touch `dose`, rests, `load`, `targetEffort`, or `sourceRef`.
 * - Updating `sets` array length/reordering preserves existing `setId`s.
 * - Updating common fields checks `overwritePerSet` if per-set differences exist.
 */
export function applyDosePatch(item, patch = {}, scope = {}) {
    const prev = deepClone(item || {});
    const next = deepClone(prev);
    const changes = [];
    const targetScope = scope.target || 'session';
    const overwritePerSet = Boolean(scope.overwritePerSet);
    const targetSetIds = Array.isArray(scope.targetSetIds) ? new Set(scope.targetSetIds) : null;

    if ('note' in patch) {
        if (next.note !== patch.note) {
            changes.push({ path: 'note', before: next.note, after: patch.note });
            next.note = String(patch.note ?? '');
        }
    }
    if ('name' in patch && typeof patch.name === 'string' && patch.name.trim()) {
        if (next.name !== patch.name.trim()) {
            changes.push({ path: 'name', before: next.name, after: patch.name.trim() });
            next.name = patch.name.trim();
        }
    }
    if ('category' in patch) {
        next.category = patch.category;
    }
    if ('phase' in patch) {
        next.phase = patch.phase;
    }

    const dosePatch = patch.dose;
    if (dosePatch && typeof dosePatch === 'object') {
        const curDose = next.dose ? deepClone(next.dose) : createDoseV2();
        if ('mode' in dosePatch && EXECUTION_MODE_SET.has(dosePatch.mode)) {
            if (curDose.mode !== dosePatch.mode) {
                changes.push({ path: 'dose.mode', before: curDose.mode, after: dosePatch.mode });
                curDose.mode = dosePatch.mode;
                curDose.modeExplicit = true;
            }
        }
        if ('sideMode' in dosePatch && SIDE_MODE_SET.has(dosePatch.sideMode)) {
            if (curDose.sideMode !== dosePatch.sideMode) {
                changes.push({ path: 'dose.sideMode', before: curDose.sideMode, after: dosePatch.sideMode });
                curDose.sideMode = dosePatch.sideMode;
                if (dosePatch.sideMode !== 'both-sequential') delete curDose.firstSide;
                else curDose.firstSide = dosePatch.firstSide === 'right' ? 'right' : (curDose.firstSide || 'left');
            }
        }
        if ('firstSide' in dosePatch && curDose.sideMode === 'both-sequential') {
            curDose.firstSide = dosePatch.firstSide === 'right' ? 'right' : 'left';
        }
        if ('restAfterItemSec' in dosePatch) {
            changes.push({ path: 'dose.restAfterItemSec', before: curDose.restAfterItemSec, after: dosePatch.restAfterItemSec });
            curDose.restAfterItemSec = dosePatch.restAfterItemSec;
            next.fieldProvenance = { ...(next.fieldProvenance || {}), 'dose.restAfterItemSec': 'user' };
        }
        if (Array.isArray(dosePatch.sets)) {
            // Explicit full sets array replacement (preserves setId)
            changes.push({ path: 'dose.sets', before: curDose.sets, after: deepClone(dosePatch.sets) });
            curDose.sets = dosePatch.sets.map((s, i) => createSetSpec(s, `${next.itemId || 'it'}:s${i}`));
        } else {
            if (typeof dosePatch.setCount === 'number' && Number.isInteger(dosePatch.setCount) && dosePatch.setCount >= 1) {
                const desired = dosePatch.setCount;
                const prevLen = curDose.sets.length;
                if (desired > prevLen) {
                    const tpl = curDose.sets[prevLen - 1] || createSetSpec();
                    for (let i = prevLen; i < desired; i += 1) {
                        if (targetSetIds && !overwritePerSet) {
                            // adding new set preserves existing sets
                        }
                        const cloned = deepClone(tpl);
                        cloned.setId = createStableId('set');
                        curDose.sets.push(cloned);
                    }
                    changes.push({ path: 'dose.sets.length', before: prevLen, after: desired });
                } else if (desired < prevLen) {
                    curDose.sets = curDose.sets.filter((s, idx) => {
                        if (idx < desired) return true;
                        if (targetSetIds && !targetSetIds.has(s.setId)) return true;
                        return false;
                    });
                    if (curDose.sets.length > desired && !targetSetIds) {
                        curDose.sets = curDose.sets.slice(0, desired);
                    }
                    changes.push({ path: 'dose.sets.length', before: prevLen, after: curDose.sets.length });
                }
            }

            if (dosePatch.common || 'restBetweenSidesSec' in dosePatch || 'restAfterSetSec' in dosePatch) {
                const perSetDiff = hasPerSetDifferences(curDose);
                if (perSetDiff && !targetSetIds && !overwritePerSet) {
                    return {
                        item: prev,
                        changes: [],
                        requiresOverwriteConfirm: true,
                        reason: '当前动作存在逐组差异配置，请确认是否覆盖所有组，或仅修改指定组。'
                    };
                }
                curDose.sets = curDose.sets.map((s, idx) => {
                    if (targetSetIds && !targetSetIds.has(s.setId)) return s;
                    const updated = deepClone(s);
                    if (dosePatch.common && typeof dosePatch.common === 'object') {
                        for (const [k, v] of Object.entries(dosePatch.common)) {
                            updated.common[k] = deepClone(v);
                            next.fieldProvenance = { ...(next.fieldProvenance || {}), [`sets.${idx}.common.${k}`]: 'user' };
                        }
                    }
                    if ('restBetweenSidesSec' in dosePatch) {
                        updated.restBetweenSidesSec = dosePatch.restBetweenSidesSec;
                        next.fieldProvenance = { ...(next.fieldProvenance || {}), [`sets.${idx}.restBetweenSidesSec`]: 'user' };
                    }
                    if ('restAfterSetSec' in dosePatch) {
                        updated.restAfterSetSec = dosePatch.restAfterSetSec;
                        next.fieldProvenance = { ...(next.fieldProvenance || {}), [`sets.${idx}.restAfterSetSec`]: 'user' };
                    }
                    return updated;
                });
                changes.push({ path: 'dose.sets.patch', before: prev.dose?.sets, after: curDose.sets });
            }
        }
        const normalized = normalizeDose(curDose, { seed: next.itemId });
        next.dose = normalized.dose;
        next.validation = { missingPaths: normalized.missingPaths, issues: normalized.issues };
    }

    return {
        item: next,
        changes,
        scope: targetScope,
        requiresOverwriteConfirm: false
    };
}

/**
 * Preview batch edit across multiple WorkoutItems.
 * Only checked fields in `fieldMask` are modified. Zero (0) is an explicit value.
 * Mode-incompatible items are listed explicitly without silent conversion or dropping.
 */
export function previewBatchDosePatch(items = [], selectedItemIds = [], fieldMask = {}, values = {}) {
    const selectedSet = new Set(Array.isArray(selectedItemIds) ? selectedItemIds : []);
    const activeFields = Object.keys(fieldMask).filter((k) => Boolean(fieldMask[k]));
    const compatible = [];
    const incompatible = [];
    const untouched = [];

    for (const item of items) {
        if (!selectedSet.has(item.itemId)) {
            untouched.push(item.itemId);
            continue;
        }
        const mode = item?.dose?.mode || 'manual-reps';
        const blockers = [];
        if (fieldMask.reps && mode === 'timed-set') blockers.push('整组计时模式不支持修改次数');
        if (fieldMask.repDurationSec && mode !== 'paced-reps') blockers.push(`${mode} 模式不支持单次总时长`);
        if (fieldMask.holdSec && mode !== 'repeated-hold' && mode !== 'paced-reps') blockers.push(`${mode} 模式不支持保持时长`);
        if (fieldMask.setDurationSec && mode !== 'timed-set') blockers.push(`${mode} 模式不支持整组持续时间`);
        if (fieldMask.intervalRest && mode === 'timed-set') blockers.push('整组计时模式不适用每 N 次间隔休息');
        if (fieldMask.restBetweenSidesSec && item?.dose?.sideMode !== 'both-sequential') blockers.push('单侧/无侧别动作不适用换边休息');

        if (blockers.length) {
            incompatible.push({ itemId: item.itemId, name: item.name || '未命名动作', mode, reasons: blockers });
            continue;
        }
        const commonPatch = {};
        if (fieldMask.reps) commonPatch.reps = values.reps;
        if (fieldMask.repDurationSec) commonPatch.repDurationSec = values.repDurationSec;
        if (fieldMask.holdSec) commonPatch.holdSec = values.holdSec;
        if (fieldMask.setDurationSec) commonPatch.setDurationSec = values.setDurationSec;
        if (fieldMask.restBetweenRepsSec) commonPatch.restBetweenRepsSec = values.restBetweenRepsSec;
        if (fieldMask.intervalRest) commonPatch.intervalRest = values.intervalRest;
        if (fieldMask.load) commonPatch.load = values.load;
        if (fieldMask.targetEffort) commonPatch.targetEffort = values.targetEffort;

        const dosePatch = {
            ...(Object.keys(commonPatch).length ? { common: commonPatch } : {}),
            ...(fieldMask.restAfterSetSec ? { restAfterSetSec: values.restAfterSetSec } : {}),
            ...(fieldMask.restBetweenSidesSec ? { restBetweenSidesSec: values.restBetweenSidesSec } : {}),
            ...(fieldMask.restAfterItemSec ? { restAfterItemSec: values.restAfterItemSec } : {}),
            ...(fieldMask.setCount ? { setCount: values.setCount } : {})
        };
        compatible.push({
            itemId: item.itemId,
            name: item.name || '未命名动作',
            dosePatch
        });
    }

    return {
        activeFields,
        compatible,
        incompatible,
        untouchedCount: untouched.length
    };
}

export function applyBatchDosePatch(items = [], preview = {}, options = {}) {
    const byId = new Map((preview.compatible || []).map((entry) => [entry.itemId, entry.dosePatch]));
    const undoSnapshots = [];
    const nextItems = items.map((item) => {
        const dosePatch = byId.get(item.itemId);
        if (!dosePatch) return item;
        undoSnapshots.push(deepClone(item));
        const res = applyDosePatch(item, { dose: dosePatch }, { overwritePerSet: options.overwritePerSet !== false });
        return res.item;
    });
    return {
        items: nextItems,
        undoSnapshots,
        updatedCount: undoSnapshots.length,
        skippedIncompatible: preview.incompatible || []
    };
}

export function computeConstraintFingerprint(item = {}) {
    const parts = [
        item?.exerciseId || item?.prescriptionActionId || '',
        item?.sourceRef?.sourceRevision || '',
        item?.sourceSnapshot?.dosage || item?.dosage || '',
        item?.sourceSnapshot?.rawDescription || item?.rawDescription || '',
        item?.sourceSnapshot?.coachNote || item?.coachNote || '',
        item?.policy?.blocked ? 'blocked' : '',
        item?.policy?.cautious ? 'cautious' : '',
        item?.policy?.conditional ? 'conditional' : ''
    ];
    return stableHash(parts.join('|'));
}

/**
 * Parse prescription text / object into DoseV2 without ever auto-filling missing values.
 * Handles rest clauses cleanly so "3组，组间休息60秒" NEVER sets holdSec=60.
 */
export function parsePrescriptionDoseV2(action = {}) {
    if (!action || typeof action !== 'object') {
        return { complete: false, dose: null, missingPaths: ['sets', 'mode'], issues: [], cautionDetected: false, hardBlocked: false };
    }
    const rawObj = [action.doseV2, action.dose, action.spec, action.suggestedSpec, action.defaultSpec, action.prescription]
        .find((v) => v && typeof v === 'object') || null;
    const rawText = [
        typeof action.spec === 'string' ? action.spec : '',
        typeof action.suggestedSpec === 'string' ? action.suggestedSpec : '',
        action.dosage,
        typeof action.reps === 'string' ? action.reps : '',
        action.rawDescription,
        action.coachNote
    ].filter((v) => typeof v === 'string' && v.trim()).join('；');

    const cautionDetected = Boolean(
        action.cautious || action.requiresUserConfirm || CONDITIONAL_CAUTION_RE.test(rawText) || CONDITIONAL_CAUTION_RE.test(action.status || '')
    );
    const hardBlocked = Boolean(action.blocked || HARD_BLOCK_RE.test(rawText));

    if (rawObj && rawObj.version === DOSE_VERSION) {
        const res = normalizeDose(rawObj, { seed: action.id || action.name || '' });
        return {
            complete: res.missingPaths.length === 0 && res.issues.length === 0,
            dose: res.dose,
            missingPaths: res.missingPaths,
            issues: res.issues,
            cautionDetected,
            hardBlocked
        };
    }

    let stripped = rawText;
    const pullNumber = (re) => {
        let found = null;
        stripped = stripped.replace(re, (_, a, b) => {
            if (found === null) found = Number(a ?? b);
            return ' ';
        });
        return found;
    };

    const itemRestSec = pullNumber(/(?:项目间|动作间|项间)\s*休息\s*[:：]?\s*(\d+)\s*(?:秒|s)?|项休\s*[:：]?\s*(\d+)\s*(?:秒|s)?/gi);
    const repRestSec = pullNumber(/(?:次间|单次间)\s*休息\s*[:：]?\s*(\d+)\s*(?:秒|s)?|次休\s*[:：]?\s*(\d+)\s*(?:秒|s)?/gi);
    const switchRestSec = pullNumber(/(?:换边|侧间)\s*休息\s*[:：]?\s*(\d+)\s*(?:秒|s)?/gi);
    const setRestSec = pullNumber(/(?:组间\s*休息|每组\s*休息|组休|间歇)\s*[:：]?\s*(\d+)\s*(?:秒|s)?|(\d+)\s*(?:秒|s)\s*(?:组间\s*休息|组休)/gi);
    const holdMatch = stripped.match(/(?:保持|维持|静止|静蹲|撑)\s*[:：]?\s*(\d+)\s*(?:秒|s(?![a-zA-Z]))/i);
    const holdFromText = holdMatch ? Number(holdMatch[1]) : null;
    if (holdMatch) stripped = stripped.replace(holdMatch[0], ' ');

    const extractUnit = (re) => {
        const m = stripped.match(re);
        return m ? Number(m[1]) : null;
    };
    const setsFromText = extractUnit(/(?<![第前近])(\d+)\s*组/);
    const repsFromText = extractUnit(/(?<![第前近])(\d+)\s*次/);
    const secFromText = extractUnit(/(?<![第前近])(\d+)\s*(?:秒|s(?![a-zA-Z]))/);

    const sets = Number.isInteger(Number(rawObj?.sets)) && Number(rawObj?.sets) >= 1
        ? Number(rawObj.sets)
        : (setsFromText && setsFromText >= 1 ? setsFromText : null);
    const reps = Number.isInteger(Number(rawObj?.reps)) && Number(rawObj?.reps) > 0
        ? Number(rawObj.reps)
        : (repsFromText && repsFromText > 0 ? repsFromText : null);
    const work = Number(rawObj?.work || 0) > 0
        ? Number(rawObj.work)
        : (holdFromText || secFromText || null);

    let mode = rawObj?.mode && EXECUTION_MODE_SET.has(rawObj.mode) ? rawObj.mode : null;
    if (!mode) {
        if (rawObj?.mode === 'hold' || rawObj?.mode === 'alt-hold') mode = (reps && reps > 1) ? 'repeated-hold' : 'timed-set';
        else if (rawObj?.mode === 'reps' || rawObj?.mode === 'alt-reps') mode = work ? 'paced-reps' : 'manual-reps';
        else if (holdFromText && reps) mode = 'repeated-hold';
        else if (holdFromText || (work && !reps)) mode = 'timed-set';
        else if (reps && work) mode = 'paced-reps';
        else if (reps) mode = 'manual-reps';
    }

    const sideMode = legacySideMode(rawObj || (/双侧|左右|每侧|交替/.test(rawText) ? { isAlt: true } : {}));
    const issues = [];
    const load = rawObj?.weight != null && rawObj?.weight !== ''
        ? normalizeLoad({ value: rawObj.weight, unit: rawObj.weightUnit || 'kg' }, issues, 'load')
        : null;
    const targetEffort = rawObj?.targetRpe != null && rawObj?.targetRpe !== ''
        ? normalizeTargetEffort({ scale: 'RPE', value: rawObj.targetRpe }, issues, 'targetEffort')
        : null;

    const rSet = rawObj?.actionRest != null ? Number(rawObj.actionRest) : setRestSec;
    const rRep = rawObj?.repRest != null ? Number(rawObj.repRest) : repRestSec;
    const rSwitch = rawObj?.switchRest != null ? Number(rawObj.switchRest) : switchRestSec;
    const rItem = rawObj?.groupRest != null ? Number(rawObj.groupRest) : itemRestSec;

    const setCount = sets || 0;
    const common = createEmptySideDose({
        reps: mode === 'timed-set' ? null : reps,
        repDurationSec: mode === 'paced-reps' ? work : null,
        holdSec: mode === 'repeated-hold' ? work : null,
        setDurationSec: mode === 'timed-set' ? work : null,
        restBetweenRepsSec: Number.isFinite(rRep) ? rRep : null,
        load,
        targetEffort
    });

    const doseSets = [];
    for (let i = 0; i < setCount; i += 1) {
        doseSets.push(createSetSpec({
            setId: createStableId('set', `${action.id || action.name || 'rx'}:${i}`),
            common,
            restBetweenSidesSec: Number.isFinite(rSwitch) ? rSwitch : null,
            restAfterSetSec: Number.isFinite(rSet) ? rSet : null
        }));
    }

    const dose = {
        version: DOSE_VERSION,
        mode: mode || 'manual-reps',
        modeExplicit: Boolean(mode),
        sideMode,
        sets: doseSets,
        restAfterItemSec: Number.isFinite(rItem) ? rItem : null
    };
    const missingPaths = mode
        ? computeMissingPaths(dose)
        : ['mode', ...(setCount < 1 ? ['sets'] : []), ...computeMissingPaths({ ...dose, mode: 'manual-reps' }).filter((p) => p !== 'sets')];
    if (setCount < 1 && !missingPaths.includes('sets')) missingPaths.unshift('sets');

    return {
        complete: Boolean(mode) && missingPaths.length === 0 && issues.length === 0,
        dose,
        missingPaths,
        issues,
        cautionDetected,
        hardBlocked
    };
}

/**
 * Evaluate independent policy/risk confirmation without trusting AI userConfirmed flags.
 */
export function evaluateItemRiskAcknowledgement(item = {}, localPolicy = {}) {
    const fingerprint = computeConstraintFingerprint(item);
    const hardBlocked = Boolean(
        item?.policy?.blocked
        || localPolicy?.hardBlockIds?.includes?.(item.exerciseId)
        || localPolicy?.hardBlockNames?.includes?.(item.name)
    );
    const requiresRiskConfirm = Boolean(
        hardBlocked
        || item?.policy?.cautious
        || item?.policy?.conditional
        || item?.policy?.riskConfirmRequired
    );
    const ack = item?.localRiskAcknowledgement || null;
    // AI payload userConfirmed=true is NEVER accepted as a local user acknowledgement event.
    const validAck = Boolean(
        ack
        && ack.origin === 'local-user-event'
        && ack.acknowledged === true
        && ack.fingerprint === fingerprint
        && ack.exerciseId === (item.exerciseId || '')
        && (!hardBlocked || localPolicy?.allowHardBlockOverride !== false ? true : false)
    );
    const blockedByHardRule = hardBlocked && localPolicy?.allowHardBlockOverride === false;
    return {
        fingerprint,
        requiresRiskConfirm,
        hardBlocked,
        blockedByHardRule,
        acknowledged: requiresRiskConfirm ? (validAck && !blockedByHardRule) : true
    };
}

export function grantLocalRiskAcknowledgement(item = {}) {
    const fingerprint = computeConstraintFingerprint(item);
    return {
        ...deepClone(item),
        userAcknowledgementRef: `ack-${fingerprint}`,
        localRiskAcknowledgement: {
            origin: 'local-user-event',
            acknowledged: true,
            fingerprint,
            exerciseId: item.exerciseId || '',
            acknowledgedAt: Date.now()
        }
    };
}

export function validateDraft(draft = {}, localPolicy = {}) {
    const items = Array.isArray(draft?.items) ? draft.items : [];
    const blocks = Array.isArray(draft?.blocks) ? draft.blocks : [];
    const maxItems = Number(localPolicy?.maxItems || 200);
    const maxPhases = Number(localPolicy?.maxPhases || MAX_COMPILE_PHASES_HARD_CAP);
    const errors = [];
    const itemResults = [];

    if (items.length > maxItems) {
        errors.push({ code: 'resource-limit-items', message: `条目数量(${items.length})超出单次安全上限(${maxItems})，请拆分为两次训练（不会静默删减必留处方）` });
    }

    const itemById = new Map(items.map((it, idx) => [it.itemId, { it, idx }]));
    const ownedItems = new Set();
    let totalEstimatedPhases = 0;

    for (const block of blocks) {
        if (!block || block.kind !== 'circuit') {
            errors.push({ code: 'invalid-block', blockId: block?.blockId, message: '不支持的循环块类型' });
            continue;
        }
        if (!Number.isInteger(block.rounds) || block.rounds < 1) {
            errors.push({ code: 'invalid-block-rounds', blockId: block.blockId, message: '循环轮数必须为正整数' });
        }
        const ids = Array.isArray(block.itemIds) ? block.itemIds : [];
        let prevIdx = -1;
        for (const id of ids) {
            const ref = itemById.get(id);
            if (!ref) {
                errors.push({ code: 'block-missing-item', blockId: block.blockId, itemId: id, message: '循环块引用了不存在的动作' });
                continue;
            }
            if (ownedItems.has(id)) {
                errors.push({ code: 'block-overlap', blockId: block.blockId, itemId: id, message: '同一动作不能同时属于两个循环块' });
                continue;
            }
            ownedItems.add(id);
            if (prevIdx !== -1 && ref.idx !== prevIdx + 1) {
                errors.push({ code: 'block-non-contiguous', blockId: block.blockId, message: '循环块内动作必须连续排列' });
            }
            prevIdx = ref.idx;
        }
    }

    for (const item of items) {
        const eff = resolveEffectiveDose(item);
        const risk = evaluateItemRiskAcknowledgement(item, localPolicy);
        const setsLen = eff.dose?.sets?.length || 0;
        const maxReps = (eff.dose?.sets || []).reduce((m, s) => Math.max(m, Number(s.common?.reps || 1)), 1);
        totalEstimatedPhases += setsLen * maxReps * 2 + 2;
        itemResults.push({
            itemId: item.itemId,
            missingPaths: eff.missingPaths,
            doseIssues: eff.issues,
            doseComplete: eff.complete,
            risk
        });
        if (!eff.complete) {
            errors.push({ code: 'incomplete-dose', itemId: item.itemId, missingPaths: eff.missingPaths, message: `「${item.name || '动作'}」待补充剂量` });
        }
        if (risk.blockedByHardRule) {
            errors.push({ code: 'hard-blocked', itemId: item.itemId, message: `「${item.name || '动作'}」命中禁止规则，不可执行` });
        } else if (risk.requiresRiskConfirm && !risk.acknowledged) {
            errors.push({ code: 'risk-unconfirmed', itemId: item.itemId, message: `「${item.name || '动作'}」需要独立确认风险限制` });
        }
    }

    if (totalEstimatedPhases > maxPhases) {
        errors.push({ code: 'resource-limit-phases', message: `预计阶段数(${totalEstimatedPhases})过大，拒绝编译（未删减任何处方）` });
    }

    return {
        valid: errors.length === 0,
        errors,
        itemResults,
        pendingCount: itemResults.filter((r) => !r.doseComplete || !r.risk.acknowledged || r.risk.blockedByHardRule).length
    };
}

export function createWorkoutItem(input = {}) {
    const itemId = String(input.itemId || createStableId('item'));
    const norm = input.dose ? normalizeDose(input.dose, { seed: itemId }) : normalizeDose(input.spec || input, { seed: itemId });
    return {
        itemId,
        exerciseId: String(input.exerciseId || ''),
        name: String(input.name || '未命名动作'),
        category: String(input.category || ''),
        phase: String(input.phase || 'main'),
        bodyPart: String(input.bodyPart || ''),
        bodyParts: Array.isArray(input.bodyParts) ? [...input.bodyParts] : [],
        note: String(input.note || ''),
        sourceRef: deepClone(input.sourceRef || { kind: 'manual', sourceId: itemId, sourceRevision: '1' }),
        sourceSnapshot: deepClone(input.sourceSnapshot || {}),
        exerciseSnapshot: deepClone(input.exerciseSnapshot || {}),
        dose: norm.dose,
        fieldProvenance: deepClone(input.fieldProvenance || {}),
        validation: { missingPaths: norm.missingPaths, issues: norm.issues },
        ...(input.policy ? { policy: deepClone(input.policy) } : {}),
        ...(input.localRiskAcknowledgement ? { localRiskAcknowledgement: deepClone(input.localRiskAcknowledgement) } : {}),
        ...(input.actionKey ? { actionKey: input.actionKey } : {}),
        ...(input.canonicalName ? { canonicalName: input.canonicalName } : {}),
        ...(input.prescriptionActionId ? { prescriptionActionId: input.prescriptionActionId } : {}),
        ...(input.sourceActionId ? { sourceActionId: input.sourceActionId } : {}),
        ...(input.progressionGroup ? { progressionGroup: input.progressionGroup } : {}),
        ...(input.progressionLevel != null ? { progressionLevel: Number(input.progressionLevel || 0) } : {}),
        ...(input.chainId ? { chainId: input.chainId } : {}),
        ...(input.taskId ? { taskId: input.taskId } : {})
    };
}

export function createWorkoutDraft(overrides = {}) {
    const context = overrides.context || { kind: 'free' };
    return {
        id: String(overrides.id || (context.kind === 'daily-plan' && context.planId ? `draft-plan-${context.planId}` : 'draft-free')),
        draftId: String(overrides.draftId || overrides.id || (context.kind === 'daily-plan' && context.planId ? `draft-plan-${context.planId}` : 'draft-free')),
        revision: Number(overrides.revision || 1),
        context: deepClone(context),
        items: Array.isArray(overrides.items) ? overrides.items.map((it) => createWorkoutItem(it)) : [],
        blocks: Array.isArray(overrides.blocks) ? deepClone(overrides.blocks) : [],
        executionMode: overrides.executionMode === 'stepwise' ? 'stepwise' : 'continuous',
        updatedAt: Number(overrides.updatedAt || Date.now()),
        deleted: Boolean(overrides.deleted),
        __fieldUpdatedAt: deepClone(overrides.__fieldUpdatedAt || {})
    };
}

const api = {
    DOSE_VERSION,
    EXECUTION_MODES,
    SIDE_MODES,
    LOAD_UNITS,
    SOURCE_KINDS,
    createStableId,
    createEmptySideDose,
    createSetSpec,
    createDoseV2,
    createWorkoutItem,
    createWorkoutDraft,
    inferModeFromLegacy,
    computeMissingPaths,
    normalizeDose,
    resolveEffectiveDose,
    hasPerSetDifferences,
    hasSideOverrides,
    hasIntervalRest,
    hasLosslessLegacyProjection,
    projectDoseV2ToLegacyFields,
    isDoseV2WriteProtected,
    applyDosePatch,
    previewBatchDosePatch,
    applyBatchDosePatch,
    computeConstraintFingerprint,
    parsePrescriptionDoseV2,
    evaluateItemRiskAcknowledgement,
    grantLocalRiskAcknowledgement,
    validateDraft
};

if (typeof window !== 'undefined') {
    window['trainingDosePure'] = api;
}

export default api;
